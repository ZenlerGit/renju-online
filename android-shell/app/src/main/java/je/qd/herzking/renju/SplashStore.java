package je.qd.herzking.renju;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 手机上存的开屏：网站给的列表（config.json）和里面的文件。
 * 每次打开 App 先用手机上的，再在后台拉新的给下次用；没网就一直用手机上的。
 */
final class SplashStore {
    private static final String URL_BASE = BuildConfig.HOME_URL + "api/home/splash";
    /** 文件名是内容 SHA-256 的前 16 位加扩展名；这版 App 不认识的类型跳过 */
    private static final Pattern FILE = Pattern.compile("[0-9a-f]{16}\\.(png|jpg|webp|gif|mp4|json|lottie)");
    private static final int MAX_CONFIG = 64 * 1024;
    private static final int MAX_FILE = 2 * 1024 * 1024;

    private final File dir;

    SplashStore(Context context) {
        dir = new File(context.getNoBackupFilesDir(), "splash");
    }

    File file(String name) {
        return new File(dir, name);
    }

    /** 现在该放的那条：按后台的顺序，第一个在上架时间内、文件已经下好的；没有就是 null */
    JSONObject current() {
        try (InputStream in = new FileInputStream(file("config.json"))) {
            JSONArray items = new JSONObject(new String(read(in, MAX_CONFIG), StandardCharsets.UTF_8)).getJSONArray("items");
            long now = System.currentTimeMillis();
            for (int i = 0; i < items.length(); i++) {
                JSONObject x = items.getJSONObject(i);
                if (x.optLong("startAt") > now || (!x.isNull("endAt") && x.optLong("endAt") <= now)) continue;
                if (FILE.matcher(x.optString("file")).matches() && file(x.optString("file")).isFile()) return x;
            }
        } catch (IOException | JSONException e) {
            // 还没下过，或者文件坏了：当没有
        }
        return null;
    }

    /** 后台「App 里按两次返回退出后，下次打开放开屏」开着没；还没拉过列表时按开着算 */
    boolean backExit() {
        try (InputStream in = new FileInputStream(file("config.json"))) {
            return new JSONObject(new String(read(in, MAX_CONFIG), StandardCharsets.UTF_8)).optBoolean("backExit", true);
        } catch (IOException | JSONException e) {
            return true;
        }
    }

    /** 在后台拉新的列表和文件，下次打开用 */
    void refresh() {
        new Thread(() -> {
            try {
                byte[] config = get(URL_BASE, MAX_CONFIG);
                JSONArray items = new JSONObject(new String(config, StandardCharsets.UTF_8)).getJSONArray("items");
                if (!dir.isDirectory() && !dir.mkdirs()) return;
                Set<String> keep = new HashSet<>();
                keep.add("config.json");
                for (int i = 0; i < items.length(); i++) {
                    String name = items.getJSONObject(i).optString("file");
                    if (!FILE.matcher(name).matches()) continue;
                    keep.add(name);
                    if (file(name).isFile()) continue;
                    try {
                        byte[] b = get(URL_BASE + "/" + name, MAX_FILE);
                        if (name.startsWith(hash(b))) save(name, b);
                    } catch (IOException e) {
                        // 这个没下下来，下次打开再下
                    }
                }
                save("config.json", config);
                File[] all = dir.listFiles();
                if (all != null) for (File f : all) if (!keep.contains(f.getName())) f.delete();
            } catch (IOException | JSONException | NoSuchAlgorithmException e) {
                // 没网或网站没回应：手机上的接着用
            }
        }, "splash-refresh").start();
    }

    /** 先写到旁边再改名，正式名字的文件一定是完整的 */
    private void save(String name, byte[] b) throws IOException {
        File part = file(name + ".part");
        try (FileOutputStream out = new FileOutputStream(part)) {
            out.write(b);
        }
        if (!part.renameTo(file(name))) throw new IOException("存不了 " + name);
    }

    private static byte[] get(String url, int max) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15_000);
        c.setReadTimeout(20_000);
        try {
            if (c.getResponseCode() != 200) throw new IOException("网站回了 " + c.getResponseCode());
            try (InputStream in = c.getInputStream()) {
                return read(in, max);
            }
        } finally {
            c.disconnect();
        }
    }

    private static byte[] read(InputStream in, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[1 << 14];
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            if (out.size() > max) throw new IOException("太大了");
        }
        return out.toByteArray();
    }

    private static String hash(byte[] b) throws NoSuchAlgorithmException {
        StringBuilder s = new StringBuilder();
        for (byte x : MessageDigest.getInstance("SHA-256").digest(b)) s.append(String.format("%02x", x));
        return s.substring(0, 16);
    }
}
