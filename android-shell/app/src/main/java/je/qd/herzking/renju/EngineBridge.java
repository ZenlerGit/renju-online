package je.qd.herzking.renju;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.os.Build;
import android.system.ErrnoException;
import android.system.Os;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.IOException;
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
 * 引擎权重由 AssetStore 管（安装包里带一份，网站有新版就换），网页要用时叫这里备好：
 * 安装包里的直接读包里那一段（同名链接指向安装包，旁边 <文件>.range 写「起点 长度」，引擎打了补丁认它，见 scripts/rapfi-android/build.sh），
 * 下载的就链到下好的文件。
 *
 * 网页上叫 window.RenjuEngine。结果通过 window.__renjuEngine(编号, 种类, 文字) 交回去，编号是网页 start 或 download 时给的：
 * 引擎输出一行是 line，引擎退出是 exit；下载了多少字节是 progress，备好是 done，备不好是 exit。
 *
 * 子进程管道的做法参考半步五子棋的 NativeEnginePlugin（MIT，Copyright (c) 2026 gugujiao953-ship-it）。
 */
final class EngineBridge {
    /** 和网站上 public/rapfi/ 的目录名是同一个版本（core 的 ENGINE_VERSION），网页对不上就不用原生引擎 */
    private static final String VERSION = "250615";
    private static final String FILES_PATH = "/rapfi/" + VERSION + "/";
    /** Rapfi 有些命令能读写文件（换模型、存数据库），所以只放行对局分析要用的，参数只能是数字 */
    private static final Pattern COMMAND = Pattern.compile("(START|RESTART|END|BEGIN|TURN|BOARD|YXBOARD|DONE|YXNBEST|YXSTOP|YXHASHCLEAR|YXSHOWFORBID|YXBLOCK|YXBLOCKRESET)?[-\\d., ]*|INFO \\w+[-\\d., ]+");

    private final AssetStore assets;
    /** 安装包的路径，App 更新后会变 */
    private final String apk;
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
    static EngineBridge create(Context context, WebView webView, AssetStore assets) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null;
        String dir = context.getApplicationInfo().nativeLibraryDir;
        File fast = new File(dir, "librapfi-engine-dotprod.so");
        File binary = fast.canExecute() && cpuHasDotprod() ? fast : new File(dir, "librapfi-engine.so");
        return binary.canExecute() ? new EngineBridge(context, webView, binary, assets) : null;
    }

    private EngineBridge(Context context, WebView webView, File binary, AssetStore assets) {
        this.assets = assets;
        this.apk = context.getApplicationInfo().sourceDir;
        this.webView = webView;
        this.binary = binary;
        // 引擎的工作目录：config.toml 和指向 AssetStore 里权重的链接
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

    /** 备好一个权重文件，手机上有就直接回 done。只给资源清单里有的文件 */
    @JavascriptInterface
    public void download(final int id, final String name) {
        downloader.execute(() -> {
            try {
                if (name.indexOf('/') >= 0) throw new IOException("文件名不合法");
                String path = FILES_PATH + name;
                // 先换上网站的新清单再看安装包：App 更新后手机上存的旧清单不认得新安装包里的权重
                assets.settle();
                AssetFileDescriptor packed = assets.inApk(path);
                if (packed != null) {
                    try {
                        link(name, new File(apk), packed.getStartOffset() + " " + packed.getLength());
                    } finally {
                        packed.close();
                    }
                } else {
                    link(name, assets.fetch(path, n -> emit(id, "progress", String.valueOf(n))), null);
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

    /** 引擎按 config.toml 里的文件名在工作目录里找权重：放一个同名链接指向 target；range 不是 null 时只读 target 的这一段 */
    private void link(String name, File target, String range) throws IOException {
        File l = new File(dir, name);
        File r = new File(dir, name + ".range");
        synchronized (this) {
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("不能建目录");
            if (range == null) {
                r.delete();
            } else {
                try (OutputStream out = new FileOutputStream(r)) {
                    out.write(range.getBytes(StandardCharsets.UTF_8));
                }
            }
            try {
                if (Os.readlink(l.getPath()).equals(target.getPath())) return;
            } catch (ErrnoException e) {
                // 还没有链接，或者是个普通文件
            }
            l.delete();
            try {
                Os.symlink(target.getPath(), l.getPath());
            } catch (ErrnoException e) {
                throw new IOException("链不上 " + name, e);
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
