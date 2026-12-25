package je.qd.herzking.renju;

import android.content.Context;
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
 * 每个文件按地址找：手机上有校验值对得上的 → 用；安装包里带了同一份 → 拷出来用；都没有 → 下载、对校验值。
 * 手机上的文件名是 SHA-256 加原来的扩展名，所以换了内容就是另一个文件，下不全的不会被当成好的。
 * 每次打开 App 在后台拉一次清单、按顺序把文件备好、删掉清单里没有的，不提醒用户。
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
    private final File dir;
    /** 安装包里带的文件的校验值 */
    private final Set<String> bundled = new HashSet<>();
    private final ExecutorService syncer = Executors.newSingleThreadExecutor();
    /** 地址 → 那一项 */
    private volatile Map<String, JSONObject> files = new HashMap<>();
    private volatile JSONObject manifest = new JSONObject();

    AssetStore(Context context) {
        this.context = context;
        // 不备份的目录：权重三十来 MB，不占用户的云备份
        dir = new File(context.getNoBackupFilesDir(), "assets");
        try {
            JSONObject b = parse(read(context.getAssets().open(BUNDLE + "manifest.json"), MAX_MANIFEST));
            JSONArray list = b.getJSONArray("files");
            for (int i = 0; i < list.length(); i++) bundled.add(list.getJSONObject(i).getString("sha256"));
            use(b);
        } catch (IOException | JSONException e) {
            // 打包时没带资源：全靠下载
        }
        try (InputStream in = new FileInputStream(new File(dir, "manifest.json"))) {
            use(parse(read(in, MAX_MANIFEST)));
        } catch (IOException | JSONException e) {
            // 还没拉到过网站的清单：用安装包里的
        }
    }

    /** 现在用的清单：网站的，或安装包里的 */
    JSONObject manifest() {
        return manifest;
    }

    /** 手机上已经能用的文件；安装包里带了就先拷出来。要下载的返回 null */
    File cached(String path) {
        JSONObject e = files.get(path);
        if (e == null) return null;
        String sha = e.optString("sha256");
        File f = local(path, sha);
        if (f.isFile()) return f;
        if (!bundled.contains(sha)) return null;
        synchronized (sha.intern()) {
            if (f.isFile()) return f;
            try (InputStream in = context.getAssets().open(BUNDLE + sha)) {
                save(in, f, sha, Long.MAX_VALUE, null);
                return f;
            } catch (IOException ex) {
                return null;
            }
        }
    }

    /** 备好一个文件，要下载就在这个线程里下；清单里没有的、下不下来的抛错 */
    File fetch(String path, Progress progress) throws IOException {
        File f = cached(path);
        if (f != null) return f;
        JSONObject e = files.get(path);
        if (e == null) throw new FileNotFoundException("清单里没有 " + path);
        String sha = e.optString("sha256");
        f = local(path, sha);
        synchronized (sha.intern()) {
            if (f.isFile()) return f;
            for (int i = 1; ; i++) {
                try {
                    download(path, e.getLong("size"), sha, f, progress);
                    return f;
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

    /** 网页要清单里的文件时直接从手机上给，不走网络；手机上没有的返回 null，照常走网络 */
    WebResourceResponse respond(String path) {
        JSONObject e = path == null ? null : files.get(path);
        if (e == null) return null;
        String sha = e.optString("sha256");
        try {
            File f = local(path, sha);
            InputStream in = f.isFile() ? new FileInputStream(f) : bundled.contains(sha) ? context.getAssets().open(BUNDLE + sha) : null;
            if (in == null) return null;
            String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(MimeTypeMap.getFileExtensionFromUrl(path));
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            return new WebResourceResponse(type == null ? "application/octet-stream" : type, null, 200, "OK", headers, in);
        } catch (IOException ex) {
            return null;
        }
    }

    /** 后台拉清单、按顺序把文件备好，再删掉清单里没有的；没网就接着用手机上的 */
    void sync() {
        syncer.execute(() -> {
            byte[] raw;
            try {
                raw = get(MANIFEST_URL);
                use(parse(raw));
            } catch (IOException | JSONException e) {
                return;
            }
            try {
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("不能建目录");
                File part = new File(dir, "manifest.json.part");
                try (OutputStream out = new FileOutputStream(part)) {
                    out.write(raw);
                }
                if (!part.renameTo(new File(dir, "manifest.json"))) throw new IOException("存不了清单");
            } catch (IOException e) {
                // 这次的清单照样用，下次打开再存
            }
            Set<String> keep = new HashSet<>();
            keep.add("manifest.json");
            for (Map.Entry<String, JSONObject> e : files.entrySet()) {
                String sha = e.getValue().optString("sha256");
                keep.add(local(e.getKey(), sha).getName());
                try {
                    fetch(e.getKey(), null);
                } catch (IOException ex) {
                    // 这个没备好，用到时再下，或者下次打开再下
                }
            }
            File[] all = dir.listFiles();
            if (all != null) for (File f : all) {
                String name = f.getName().endsWith(".part") ? f.getName().substring(0, f.getName().length() - 5) : f.getName();
                if (!keep.contains(name)) f.delete();
            }
        });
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

    private File local(String path, String sha) {
        String name = path.substring(path.lastIndexOf('/') + 1);
        int dot = name.indexOf('.');
        return new File(dir, sha + (dot >= 0 ? name.substring(dot) : ""));
    }

    private void download(String path, long size, String sha, File target, Progress progress) throws IOException {
        URL url = new URL(new URL(BuildConfig.HOME_URL), path);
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
            throw new IOException("文件内容对不上");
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
