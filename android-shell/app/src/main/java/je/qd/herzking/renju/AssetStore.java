package je.qd.herzking.renju;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.os.ParcelFileDescriptor;
import android.webkit.MimeTypeMap;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * App 用到的文件（开屏、引擎权重，以后的皮肤、音效包）都放在这里，规格见 docs/规划-资源管理.md。
 * <p>
 * 清单：网站 /api/assets 给的，拉到就存在手机上（manifest.json）；一次都没拉到过就用安装包里的 bundle/manifest.json。
 * 每个文件按地址找：安装包里带了同一份（SHA-256 一样）→ 直接读包里的，不拷出来；手机上下过 → 用；都没有 → 下载、对校验值。
 * 包里的文件不压缩（build.gradle 的 noCompress），所以能拿到它在安装包里的位置直接读。
 * 手机上的文件名是 SHA-256 加原来的扩展名，所以换了内容就是另一个文件，下不全的不会被当成好的。
 * 每次打开 App 在后台拉一次清单、按顺序把文件备好（标了 lazy 的用到才下）、删掉清单里没有的，不提醒用户。
 * 下载地址是清单项的 url（文件放在私有存储、带签名的临时地址时由服务器写上），没写就是网站上的 path。
 * 要下载之前先拉一次网站的清单（每次打开 App 只拉一次）：App 更新后手机上存的还是旧清单，换上新的才知道新安装包里已经带了。
 * 下下来和清单的校验值对不上的，这一版（这个校验值）不再下。
 */
final class AssetStore {
    private static final String MANIFEST_URL = BuildConfig.HOME_URL + "api/assets";
    private static final String BUNDLE = "bundle/";
    private static final Pattern SHA = Pattern.compile("[0-9a-f]{64}");
    private static final Pattern PATH = Pattern.compile("/[\\w./-]+");
    private static final int MAX_MANIFEST = 256 * 1024;
    private static final int TRIES = 3;

    interface Progress {
        void bytes(long loaded);
    }

    private final Context context;
    /** bad：下下来对不上校验值的那些校验值 */
    private final SharedPreferences prefs;
    /** 这次打开 App 拉过网站的清单没有（拉没拉到都算） */
    private volatile boolean tried;
    private final File dir;
    /** 安装包里带的文件：校验值 → 包里的文件名 */
    private final Map<String, String> bundled = new HashMap<>();
    private final ExecutorService syncer = Executors.newSingleThreadExecutor();
    /** 地址 → 那一项 */
    private volatile Map<String, JSONObject> files = new HashMap<>();
    private volatile JSONObject manifest = new JSONObject();

    AssetStore(Context context) {
        this.context = context;
        prefs = context.getSharedPreferences("assets", Context.MODE_PRIVATE);
        // 不备份的目录：权重三十来 MB，不占用户的云备份
        dir = new File(context.getNoBackupFilesDir(), "assets");
        try {
            JSONObject b = parse(read(context.getAssets().open(BUNDLE + "manifest.json"), MAX_MANIFEST));
            JSONArray list = b.getJSONArray("files");
            for (int i = 0; i < list.length(); i++) {
                JSONObject e = list.getJSONObject(i);
                bundled.put(e.getString("sha256"), BUNDLE + e.getString("sha256") + ext(e.getString("path")));
            }
            use(b);
        } catch (IOException | JSONException e) {
            // 打包时没带资源：全靠下载
        }
        Map<String, JSONObject> inBundle = files;
        try (InputStream in = new FileInputStream(new File(dir, "manifest.json"))) {
            use(parse(read(in, MAX_MANIFEST)));
        } catch (IOException | JSONException e) {
            // 还没拉到过网站的清单：用安装包里的
        }
        // 存的网站清单比安装包旧（App 刚更新、还没拉到新清单）：手机上没有、安装包里有同一个地址的，先用安装包里的
        Map<String, JSONObject> next = new LinkedHashMap<>(files);
        for (Map.Entry<String, JSONObject> e : next.entrySet()) {
            JSONObject packed = inBundle.get(e.getKey());
            if (packed != null && !bundled.containsKey(e.getValue().optString("sha256")) && downloaded(e.getKey()) == null) e.setValue(packed);
        }
        files = next;
    }

    /** 现在用的清单：网站的，或安装包里的 */
    JSONObject manifest() {
        return manifest;
    }

    /** 后台「App 里按两次返回退出后，下次打开放开屏」开着没；清单里没写按开着算 */
    boolean backExit() {
        JSONObject splash = manifest.optJSONObject("splash");
        return splash == null || splash.optBoolean("backExit", true);
    }

    /** 安装包里带的、和清单里同一份的文件：在安装包里的位置；没带返回 null。用完要关 */
    AssetFileDescriptor inApk(String path) {
        JSONObject e = files.get(path);
        String name = e == null ? null : bundled.get(e.optString("sha256"));
        if (name == null) return null;
        try {
            return context.getAssets().openFd(name);
        } catch (IOException ex) {
            return null;
        }
    }

    /** 能马上读的文件：安装包里的，或手机上下好的；要下载的返回 null。用完要关 */
    AssetFileDescriptor open(String path) {
        AssetFileDescriptor a = inApk(path);
        if (a != null) return a;
        File f = downloaded(path);
        if (f == null) return null;
        try {
            return new AssetFileDescriptor(ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY), 0, f.length());
        } catch (IOException ex) {
            return null;
        }
    }

    /** 手机上下好的文件；没下过返回 null */
    File downloaded(String path) {
        JSONObject e = files.get(path);
        if (e == null) return null;
        File f = local(path, e.optString("sha256"));
        return f.isFile() ? f : null;
    }

    /** 这次打开 App 还没拉过网站的清单就当场拉一次（在这个线程里）；拉不到接着用手上的 */
    void settle() {
        if (tried) return;
        synchronized (this) {
            if (tried) return;
            try {
                refresh();
            } catch (IOException | JSONException e) {
                tried = true;
            }
        }
    }

    /**
     * 下载一个文件（在这个线程里），下过的马上返回。先 settle，所以安装包里带了的要在这之后用 inApk 拿，不会白下。
     * 清单里没有的、安装包里带了的、下不下来的、这一版对不上校验值的抛错
     */
    File fetch(String path, Progress progress) throws IOException {
        settle();
        File f = downloaded(path);
        if (f != null) return f;
        JSONObject e = files.get(path);
        if (e == null) throw new FileNotFoundException("清单里没有 " + path);
        String sha = e.optString("sha256");
        if (bundled.containsKey(sha)) throw new IOException("安装包里有 " + path);
        if (prefs.getStringSet("bad", new HashSet<>()).contains(sha)) throw new IOException("网站上的 " + path + " 和清单对不上");
        f = local(path, sha);
        synchronized (sha.intern()) {
            if (f.isFile()) return f;
            for (int i = 1; ; i++) {
                try {
                    download(e.optString("url", path), e.getLong("size"), sha, f, progress);
                    return f;
                } catch (Mismatch ex) {
                    Set<String> bad = new HashSet<>(prefs.getStringSet("bad", new HashSet<>()));
                    bad.retainAll(shas());
                    bad.add(sha);
                    prefs.edit().putStringSet("bad", bad).apply();
                    throw ex;
                } catch (IOException | JSONException ex) {
                    if (i == TRIES) throw ex instanceof IOException ? (IOException) ex : new IOException(ex);
                    try {
                        Thread.sleep(2000L * i);
                    } catch (InterruptedException stop) {
                        throw new IOException("停了");
                    }
                }
            }
        }
    }

    /** 用完不再要的下载文件（语音模型包解压以后）删掉；清单里还有它，下次用到会再下 */
    void drop(String path) {
        File f = downloaded(path);
        if (f != null) f.delete();
    }

    /** 网页要清单里的文件时直接从安装包或手机上给，不走网络；都没有的返回 null，照常走网络 */
    WebResourceResponse respond(String path) {
        AssetFileDescriptor a = path == null ? null : open(path);
        if (a == null) return null;
        try {
            String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(MimeTypeMap.getFileExtensionFromUrl(path));
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            return new WebResourceResponse(type == null ? "application/octet-stream" : type, null, 200, "OK", headers, a.createInputStream());
        } catch (IOException ex) {
            return null;
        }
    }

    /** 后台拉清单、按顺序把安装包里没有的文件下好，再删掉手机上用不着的；没网就接着用手机上的 */
    void sync() {
        syncer.execute(() -> {
            try {
                refresh();
            } catch (IOException | JSONException e) {
                return;
            }
            Set<String> keep = new HashSet<>();
            keep.add("manifest.json");
            for (Map.Entry<String, JSONObject> e : files.entrySet()) {
                String sha = e.getValue().optString("sha256");
                if (bundled.containsKey(sha)) continue;
                keep.add(local(e.getKey(), sha).getName());
                if (e.getValue().optBoolean("lazy")) continue;
                try {
                    fetch(e.getKey(), null);
                } catch (IOException ex) {
                    // 这个没下下来，用到时再下，或者下次打开再下
                }
            }
            File[] all = dir.listFiles();
            if (all != null) for (File f : all) {
                String name = f.getName().endsWith(".part") ? f.getName().substring(0, f.getName().length() - 5) : f.getName();
                if (!keep.contains(name)) f.delete();
            }
        });
    }

    /** 拉网站的清单换上，存到手机上；存不下这次照样用，下次打开再存 */
    private synchronized void refresh() throws IOException, JSONException {
        byte[] raw = get(MANIFEST_URL);
        use(parse(raw));
        tried = true;
        try {
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("不能建目录");
            File part = new File(dir, "manifest.json.part");
            try (OutputStream out = new FileOutputStream(part)) {
                out.write(raw);
            }
            if (!part.renameTo(new File(dir, "manifest.json"))) throw new IOException("存不了清单");
        } catch (IOException e) {
            // 这次的清单照样用
        }
    }

    /** 换成另一份清单。认不出的项跳过，所以一份坏清单最多让 App 少几个文件 */
    private void use(JSONObject m) throws JSONException {
        JSONArray list = m.getJSONArray("files");
        Map<String, JSONObject> next = new LinkedHashMap<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject e = list.optJSONObject(i);
            if (e == null) continue;
            String path = e.optString("path");
            if (PATH.matcher(path).matches() && !path.contains("..") && SHA.matcher(e.optString("sha256")).matches() && e.optLong("size") > 0) next.put(path, e);
        }
        files = next;
        manifest = m;
    }

    /** 下全了但和清单的校验值对不上：网站上的文件和清单不一致，重下也一样 */
    private static final class Mismatch extends IOException {
        Mismatch() {
            super("文件内容和清单对不上");
        }
    }

    /** 现在清单里的所有校验值 */
    private Set<String> shas() {
        Set<String> out = new HashSet<>();
        for (JSONObject e : files.values()) out.add(e.optString("sha256"));
        return out;
    }

    private File local(String path, String sha) {
        return new File(dir, sha + ext(path));
    }

    /** 地址最后一段从第一个点开始的部分，比如 .bin.lz4；手机上和安装包里的文件名都带上它 */
    private static String ext(String path) {
        String name = path.substring(path.lastIndexOf('/') + 1);
        int dot = name.indexOf('.');
        return dot >= 0 ? name.substring(dot) : "";
    }

    /** from 是完整地址，或网站上的地址 */
    private void download(String from, long size, String sha, File target, Progress progress) throws IOException {
        URL url = new URL(new URL(BuildConfig.HOME_URL), from);
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        c.setConnectTimeout(15_000);
        c.setReadTimeout(20_000);
        c.setRequestProperty("Accept-Encoding", "identity");
        try {
            if (c.getResponseCode() != 200) throw new IOException("网站回了 " + c.getResponseCode());
            try (InputStream in = c.getInputStream()) {
                save(in, target, sha, size, progress);
            }
        } finally {
            c.disconnect();
        }
    }

    /** 先写到旁边、对上校验值再改名，所以正式名字的文件一定是完整、对的 */
    private void save(InputStream in, File target, String expect, long max, Progress progress) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("不能建目录");
        File part = new File(dir, target.getName() + ".part");
        MessageDigest sha;
        try {
            sha = MessageDigest.getInstance("SHA-256");
        } catch (Exception e) {
            throw new IOException(e);
        }
        try (OutputStream out = new FileOutputStream(part)) {
            byte[] buf = new byte[1 << 16];
            long total = 0;
            long reported = 0;
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > max) throw new IOException("文件比清单里的大");
                out.write(buf, 0, n);
                sha.update(buf, 0, n);
                if (progress != null && total - reported >= 256 * 1024) {
                    reported = total;
                    progress.bytes(total);
                }
            }
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : sha.digest()) hex.append(String.format("%02x", b));
        if (!hex.toString().equals(expect)) {
            part.delete();
            throw new Mismatch();
        }
        if (!part.renameTo(target)) throw new IOException("存不了文件");
    }

    private static JSONObject parse(byte[] b) throws JSONException {
        return new JSONObject(new String(b, StandardCharsets.UTF_8));
    }

    private static byte[] get(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15_000);
        c.setReadTimeout(20_000);
        try {
            if (c.getResponseCode() != 200) throw new IOException("网站回了 " + c.getResponseCode());
            try (InputStream in = c.getInputStream()) {
                return read(in, MAX_MANIFEST);
            }
        } finally {
            c.disconnect();
        }
    }

    private static byte[] read(InputStream in, int max) throws IOException {
        try (InputStream x = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[1 << 14];
            int n;
            while ((n = x.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > max) throw new IOException("太大了");
            }
            return out.toByteArray();
        }
    }
}
