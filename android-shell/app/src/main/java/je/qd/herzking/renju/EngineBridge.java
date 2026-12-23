package je.qd.herzking.renju;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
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
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * 网页用的原生 Rapfi：把 APK 里带的引擎当子进程跑，网页送命令，引擎的输出按行交回网页。
 * 系统 WebView 开不了跨源隔离，网页版引擎在里面只能单线程；子进程能用满手机的核。
 * 这里只是管道，协议都在网页的 apps/web/src/engine/host.ts。
 *
 * 网页上叫 window.RenjuEngine。输出通过 window.__renjuEngine(编号, 'line' | 'exit', 文字) 交回去，编号是网页 start 时给的。
 *
 * 子进程管道的做法参考半步五子棋的 NativeEnginePlugin（MIT，Copyright (c) 2026 gugujiao953-ship-it）。
 */
final class EngineBridge {
    /** 和网站上 public/rapfi/ 的目录名是同一个版本，网页对不上就不用原生引擎 */
    private static final String VERSION = "250615";
    private static final String ASSET_DIR = "engine";
    /** Rapfi 有些命令能读写文件（换模型、存数据库），所以只放行对局分析要用的，参数只能是数字 */
    private static final Pattern COMMAND = Pattern.compile("(START|RESTART|END|BEGIN|TURN|BOARD|YXBOARD|DONE|YXNBEST|YXSTOP|YXHASHCLEAR|YXSHOWFORBID|YXBLOCK|YXBLOCKRESET)?[-\\d., ]*|INFO \\w+[-\\d., ]+");

    private final Context context;
    private final WebView webView;
    private final File binary;
    /** 启动、送命令、关闭都在这一个线程里按顺序做，不卡网页 */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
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
    }

    @JavascriptInterface
    public String info() {
        try {
            return new JSONObject().put("version", VERSION).put("cores", Runtime.getRuntime().availableProcessors()).toString();
        } catch (JSONException e) {
            return "";
        }
    }

    /** 启动引擎，正在跑的先关掉。config 是引擎的 config.toml，里面只能写文件名，不能写路径 */
    @JavascriptInterface
    public void start(final int id, final String config) {
        worker.execute(() -> {
            kill();
            try {
                if (config.length() > 8192 || config.indexOf('/') >= 0 || config.indexOf('\\') >= 0) throw new IOException("配置不合法");
                File dir = new File(context.getNoBackupFilesDir(), "engine-" + VERSION);
                copyWeights(dir);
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

    /** 权重打包在 APK 里，引擎要按文件读，第一次用时复制出来；大小对得上就不再复制 */
    private void copyWeights(File dir) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("不能建目录");
        for (String name : context.getAssets().list(ASSET_DIR)) {
            File target = new File(dir, name);
            try (AssetFileDescriptor fd = context.getAssets().openFd(ASSET_DIR + "/" + name)) {
                if (target.length() == fd.getLength()) continue;
                File part = new File(dir, name + ".part");
                try (InputStream in = fd.createInputStream(); OutputStream out = new FileOutputStream(part)) {
                    byte[] buf = new byte[1 << 16];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
                if (!part.renameTo(target)) throw new IOException("写不了 " + name);
            }
        }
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
