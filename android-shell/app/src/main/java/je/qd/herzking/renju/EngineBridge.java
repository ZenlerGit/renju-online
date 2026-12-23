package je.qd.herzking.renju;

import android.content.Context;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * 网页用的原生 Rapfi：把 APK 里带的引擎当子进程跑，网页送命令，引擎的输出按行交回网页。
 * 系统 WebView 开不了跨源隔离，网页版引擎在里面只能单线程；子进程能用满手机的核。
 * 这里只是管道，协议都在网页的 apps/web/src/engine/host.ts。
 *
 * 引擎权重不在 APK 里，网页要用时叫这里从网站下载，存在手机上，以后不再下。
 *
 * 网页上叫 window.RenjuEngine。结果通过 window.__renjuEngine(编号, 种类, 文字) 交回去，编号是网页 start 或 download 时给的：
 * 引擎输出一行是 line，引擎退出是 exit；下载了多少字节是 progress，下完是 done，下载失败是 exit。
 *
 * 子进程管道的做法参考半步五子棋的 NativeEnginePlugin（MIT，Copyright (c) 2026 gugujiao953-ship-it）。
 */
final class EngineBridge {
    /** 和网站上 public/rapfi/ 的目录名是同一个版本，网页对不上就不用原生引擎 */
    private static final String VERSION = "250615";
    private static final String FILES_URL = BuildConfig.HOME_URL + "rapfi/" + VERSION + "/";
    private static final int DOWNLOAD_TRIES = 3;
    /** Rapfi 有些命令能读写文件（换模型、存数据库），所以只放行对局分析要用的，参数只能是数字 */
    private static final Pattern COMMAND = Pattern.compile("(START|RESTART|END|BEGIN|TURN|BOARD|YXBOARD|DONE|YXNBEST|YXSTOP|YXHASHCLEAR|YXSHOWFORBID|YXBLOCK|YXBLOCKRESET)?[-\\d., ]*|INFO \\w+[-\\d., ]+");

    private final Context context;
    private final WebView webView;
    private final File binary;
    private final File dir;
    /** 启动、送命令、关闭都在这一个线程里按顺序做，不卡网页 */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    /** 不同的权重文件可以同时下，用户等着要的不用排在后台预下载的后面 */
    private final ExecutorService downloader = Executors.newCachedThreadPool();
    private Process process;
    private int processId;

    /** 这台手机能用原生引擎才返回桥，不能就返回 null（网页照旧用网页版引擎） */
    static EngineBridge create(Context context, WebView webView) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null;
        String dir = context.getApplicationInfo().nativeLibraryDir;
        File fast = new File(dir, "librapfi-engine-dotprod.so");
        File binary = fast.canExecute() && cpuHasDotprod() ? fast : new File(dir, "librapfi-engine.so");
        return binary.canExecute() ? new EngineBridge(context, webView, binary) : null;
    }

    private EngineBridge(Context context, WebView webView, File binary) {
        this.context = context;
        this.webView = webView;
        this.binary = binary;
        // 不备份的目录：权重三十来 MB，不占用户的云备份
        this.dir = new File(context.getNoBackupFilesDir(), "engine-" + VERSION);
    }

    @JavascriptInterface
    public String info() {
        try {
            return new JSONObject().put("version", VERSION).put("cores", Runtime.getRuntime().availableProcessors()).toString();
        } catch (JSONException e) {
            return "";
        }
    }

    /** 下载一个权重文件，已经有就直接回 done。只下校验表里有的文件 */
    @JavascriptInterface
    public void download(final int id, final String name) {
        downloader.execute(() -> {
            try {
                // 同一个文件叫了几次也只下一份：后来的等前一个下完
                synchronized (name.intern()) {
                    fetch(id, name);
                }
                emit(id, "done", "");
            } catch (Exception e) {
                emit(id, "exit", String.valueOf(e.getMessage()));
            }
        });
    }

    /** 启动引擎，正在跑的先关掉。config 是引擎的 config.toml，里面只能写文件名，不能写路径 */
    @JavascriptInterface
    public void start(final int id, final String config) {
        worker.execute(() -> {
            kill();
            try {
                if (config.length() > 8192 || config.indexOf('/') >= 0 || config.indexOf('\\') >= 0) throw new IOException("配置不合法");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("不能建目录");
                try (OutputStream out = new FileOutputStream(new File(dir, "config.toml"))) {
                    out.write(config.getBytes(StandardCharsets.UTF_8));
                }
                final Process p = new ProcessBuilder(binary.getPath()).directory(dir).redirectErrorStream(true).start();
                process = p;
                processId = id;
                new Thread(() -> read(id, p), "engine-reader").start();
            } catch (Exception e) {
                emit(id, "exit", "原生引擎启动失败：" + e.getMessage());
            }
        });
    }

    /** 送一条或几条命令（换行分开） */
    @JavascriptInterface
    public void send(final int id, final String text) {
        worker.execute(() -> {
            if (process == null || processId != id) return;
            for (String line : text.split("\n")) {
                if (!COMMAND.matcher(line).matches()) {
                    emit(id, "line", "ERROR 不支持的命令 " + line);
                    return;
                }
            }
            try {
                OutputStream in = process.getOutputStream();
                in.write((text + "\n").getBytes(StandardCharsets.UTF_8));
                in.flush();
            } catch (IOException e) {
                // 引擎已经退出，读输出的线程会通知网页
            }
        });
    }

    @JavascriptInterface
    public void stop(final int id) {
        worker.execute(() -> {
            if (processId == id) kill();
        });
    }

    /** 换页面或退出 App 时关掉引擎 */
    void stopAll() {
        worker.execute(this::kill);
    }

    private void kill() {
        if (process != null) process.destroyForcibly();
        process = null;
    }

    private void read(int id, Process p) {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) emit(id, "line", line);
        } catch (IOException e) {
            // 被关掉时会断开，下面照样通知
        }
        int code = -1;
        try {
            code = p.waitFor();
        } catch (InterruptedException ignored) {
        }
        emit(id, "exit", "原生引擎退出了（" + code + "）");
    }

    private void emit(int id, String type, String text) {
        final String js = "window.__renjuEngine&&window.__renjuEngine(" + id + ",'" + type + "'," + JSONObject.quote(text) + ")";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    /** 下完先对校验值再改成正式的名字，所以正式名字的文件一定是完整的 */
    private void fetch(int id, String name) throws Exception {
        String sum = checksum(name);
        File target = new File(dir, name);
        if (target.isFile()) return;
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("不能建目录");
        File part = new File(dir, name + ".part");
        for (int i = 1; ; i++) {
            try {
                String got = save(id, FILES_URL + name, part);
                if (!got.equals(sum)) throw new IOException("下载的文件不对");
                if (!part.renameTo(target)) throw new IOException("存不了文件");
                return;
            } catch (IOException e) {
                if (i == DOWNLOAD_TRIES) throw e;
                Thread.sleep(2000L * i);
            }
        }
    }

    /** 把网址的内容存成文件，边下边报进度，返回 SHA-256 */
    private String save(int id, String url, File file) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(15_000);
        conn.setReadTimeout(20_000);
        conn.setRequestProperty("Accept-Encoding", "identity");
        try {
            if (conn.getResponseCode() != 200) throw new IOException("网站回了 " + conn.getResponseCode());
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(file)) {
                byte[] buf = new byte[1 << 16];
                long total = 0;
                long reported = 0;
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    sha.update(buf, 0, n);
                    total += n;
                    if (total - reported >= 256 * 1024) {
                        reported = total;
                        emit(id, "progress", String.valueOf(total));
                    }
                }
            }
            StringBuilder hex = new StringBuilder();
            for (byte b : sha.digest()) hex.append(String.format("%02x", b));
            return hex.toString();
        } finally {
            conn.disconnect();
        }
    }

    /** 校验表是打包时从网站的 public/rapfi/ 里带进来的 SHA256SUMS，每行「校验值  文件名」 */
    private String checksum(String name) throws IOException {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(context.getAssets().open("engine/SHA256SUMS"), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                String[] cols = line.trim().split("\\s+");
                if (cols.length == 2 && cols[1].equals(name)) return cols[0];
            }
        }
        throw new IOException("没有这个文件 " + name);
    }

    /** NEON DotProd 指令（ARMv8.2 起），引擎的神经网络用它快很多；没有这种指令的 CPU 跑那一份会崩 */
    private static boolean cpuHasDotprod() {
        try (BufferedReader reader = new BufferedReader(new FileReader("/proc/cpuinfo"))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.startsWith("Features")) return line.contains("asimddp");
            }
        } catch (IOException ignored) {
        }
        return false;
    }
}
