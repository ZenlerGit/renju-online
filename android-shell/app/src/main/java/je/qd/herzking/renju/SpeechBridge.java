package je.qd.herzking.renju;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import com.k2fsa.sherpa.onnx.GeneratedAudio;
import com.k2fsa.sherpa.onnx.OfflineTts;
import com.k2fsa.sherpa.onnx.OfflineTtsConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsMatchaModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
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
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 网页用的离线朗读：sherpa-onnx（https://github.com/k2-fsa/sherpa-onnx ，Apache-2.0）把文字合成声音，App 自己放出来。
 * APK 里只带库，语音模型是网站上的 tts/<名字>.zip，网页第一次要念时叫这里下载、解压，存在手机上，以后不再下。
 *
 * zip 里平铺几个文件，config.json 写用哪种模型和各文件名：
 * {"type":"vits"或"matcha", "model", "vocoder"（matcha 才有）, "lexicon", "tokens", "ruleFsts":["number.fst",…], "sid"}
 *
 * 网页上叫 window.RenjuSpeech。结果通过 window.__renjuSpeech(编号, 种类, 文字) 交回去，编号是网页 download 或 speak 时给的：
 * 下载了多少字节是 progress，下完、念完是 done，失败或被打断是 exit。
 */
final class SpeechBridge {
    private static final String FILES_URL = BuildConfig.HOME_URL + "tts/";
    private static final Pattern NAME = Pattern.compile("[a-z0-9-]{1,40}");
    private static final Pattern FILE = Pattern.compile("[A-Za-z0-9_.-]{1,80}");
    private static final int MAX_TEXT = 2000;
    private static final int DOWNLOAD_TRIES = 3;

    private final WebView webView;
    private final Context context;
    private final File root;
    /** 合成和播放都在这一个线程里按顺序做 */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ExecutorService downloader = Executors.newCachedThreadPool();
    /** 每次 stop 加一，念到一半看到它变了就停 */
    private volatile int turn;
    private volatile AudioTrack track;
    private OfflineTts tts;
    private String ttsName;
    private int sid;

    /** 库在 APK 里、系统够新才返回桥，不然返回 null（网页用系统自带的朗读） */
    static SpeechBridge create(Context context, WebView webView) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return null;
        try {
            System.loadLibrary("sherpa-onnx-jni");
        } catch (UnsatisfiedLinkError e) {
            return null;
        }
        return new SpeechBridge(context, webView);
    }

    private SpeechBridge(Context context, WebView webView) {
        this.webView = webView;
        this.context = context.getApplicationContext();
        // 不备份的目录：模型几十 MB，不占用户的云备份
        this.root = new File(context.getNoBackupFilesDir(), "tts");
    }

    /** 这个模型下过没有 */
    @JavascriptInterface
    public boolean has(String name) {
        return NAME.matcher(name).matches() && new File(dir(name), "config.json").isFile();
    }

    /** 下载并解压一个模型，已经有就直接回 done */
    @JavascriptInterface
    public void download(final int id, final String name) {
        downloader.execute(() -> {
            try {
                if (!NAME.matcher(name).matches()) throw new IOException("模型名字不对");
                synchronized (name.intern()) {
                    if (!has(name)) fetch(id, name);
                }
                emit(id, "done", "");
            } catch (Exception e) {
                emit(id, "exit", String.valueOf(e.getMessage()));
            }
        });
    }

    /** 念一段话，念完回 done；speed 1 是正常语速 */
    @JavascriptInterface
    public void speak(final int id, final String name, final String text, final float speed) {
        final int mine = turn;
        worker.execute(() -> {
            try {
                if (mine != turn) throw new IOException("打断了");
                if (text.length() > MAX_TEXT) throw new IOException("太长了");
                if (!has(name)) throw new IOException("模型还没下载");
                load(name);
                GeneratedAudio audio = tts.generate(text, sid, Math.max(0.5f, Math.min(speed, 3f)));
                play(audio.getSamples(), audio.getSampleRate(), mine);
                emit(id, mine == turn ? "done" : "exit", "");
            } catch (Exception e) {
                emit(id, "exit", String.valueOf(e.getMessage()));
            }
        });
    }

    /** 停下正在念的，排着队的也不念了 */
    @JavascriptInterface
    public void stop() {
        turn++;
        AudioTrack t = track;
        if (t != null) {
            try {
                t.pause();
                t.flush();
            } catch (IllegalStateException ignored) {
            }
        }
    }

    /** 换页面时停下；退出 App 时再放掉模型 */
    void stopAll() {
        stop();
    }

    void release() {
        stop();
        worker.execute(() -> {
            if (tts != null) tts.release();
            tts = null;
            ttsName = null;
        });
    }

    private File dir(String name) {
        return new File(root, name);
    }

    private void load(String name) throws Exception {
        if (name.equals(ttsName)) return;
        if (tts != null) tts.release();
        tts = null;
        ttsName = null;
        File d = dir(name);
        JSONObject c = new JSONObject(read(new File(d, "config.json")));
        OfflineTtsConfig config = new OfflineTtsConfig();
        OfflineTtsModelConfig model = config.getModel();
        if ("matcha".equals(c.getString("type"))) {
            OfflineTtsMatchaModelConfig m = model.getMatcha();
            m.setAcousticModel(path(d, c.getString("model")));
            m.setVocoder(path(d, c.getString("vocoder")));
            m.setLexicon(path(d, c.getString("lexicon")));
            m.setTokens(path(d, c.getString("tokens")));
        } else {
            OfflineTtsVitsModelConfig m = model.getVits();
            m.setModel(path(d, c.getString("model")));
            m.setLexicon(path(d, c.getString("lexicon")));
            m.setTokens(path(d, c.getString("tokens")));
        }
        model.setNumThreads(Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors() / 2)));
        model.setProvider("cpu");
        StringBuilder fsts = new StringBuilder();
        org.json.JSONArray list = c.optJSONArray("ruleFsts");
        for (int i = 0; list != null && i < list.length(); i++) {
            if (fsts.length() > 0) fsts.append(',');
            fsts.append(path(d, list.getString(i)));
        }
        config.setRuleFsts(fsts.toString());
        tts = new OfflineTts(null, config);
        ttsName = name;
        sid = c.optInt("sid", 0);
    }

    /** config.json 里只能写模型目录里的文件名 */
    private static String path(File d, String file) throws IOException {
        if (!FILE.matcher(file).matches() || !new File(d, file).isFile()) throw new IOException("模型缺文件 " + file);
        return new File(d, file).getPath();
    }

    private void play(float[] samples, int rate, int mine) throws InterruptedException {
        int min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT);
        AudioTrack t = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build())
                .setAudioFormat(new AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                        .setSampleRate(rate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build())
                .setBufferSizeInBytes(Math.max(min, rate))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build();
        track = t;
        try {
            t.play();
            int chunk = rate / 10;
            for (int at = 0; at < samples.length && mine == turn; at += chunk) {
                t.write(samples, at, Math.min(chunk, samples.length - at), AudioTrack.WRITE_BLOCKING);
            }
            // 写完了还在放缓冲里的，放完再算念完
            while (mine == turn && t.getPlaybackHeadPosition() < samples.length) Thread.sleep(30);
        } finally {
            track = null;
            t.release();
        }
    }

    private void emit(int id, String type, String text) {
        final String js = "window.__renjuSpeech&&window.__renjuSpeech(" + id + ",'" + type + "'," + JSONObject.quote(text) + ")";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    /** 下完对上网站给的校验值再解压；解压到临时目录，全解完才改成正式的名字，所以正式目录一定是完整的 */
    private void fetch(int id, String name) throws Exception {
        if (!root.isDirectory() && !root.mkdirs()) throw new IOException("不能建目录");
        File zip = new File(root, name + ".zip.part");
        // 打进 APK 的模型（assets/tts/<名字>.zip）直接用，不用下载；没有就从网站下
        try (InputStream bundled = bundled(name)) {
            if (bundled != null) {
                try (OutputStream out = new FileOutputStream(zip)) {
                    byte[] buf = new byte[1 << 16];
                    int n;
                    while ((n = bundled.read(buf)) > 0) out.write(buf, 0, n);
                }
            } else {
                for (int i = 1; ; i++) {
                    try {
                        String sum = checksum(name + ".zip");
                        String got = save(id, FILES_URL + name + ".zip", zip);
                        if (!got.equals(sum)) throw new IOException("下载的文件不对");
                        break;
                    } catch (IOException e) {
                        if (i == DOWNLOAD_TRIES) throw e;
                        Thread.sleep(2000L * i);
                    }
                }
            }
        }
        File tmp = new File(root, name + ".part");
        wipe(tmp);
        if (!tmp.mkdirs()) throw new IOException("不能建目录");
        try (ZipInputStream in = new ZipInputStream(new FileInputStream(zip))) {
            byte[] buf = new byte[1 << 16];
            ZipEntry e;
            while ((e = in.getNextEntry()) != null) {
                if (e.isDirectory() || !FILE.matcher(e.getName()).matches()) throw new IOException("模型包里有不认识的文件 " + e.getName());
                try (OutputStream out = new FileOutputStream(new File(tmp, e.getName()))) {
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
            }
        } finally {
            //noinspection ResultOfMethodCallIgnored
            zip.delete();
        }
        if (!new File(tmp, "config.json").isFile()) throw new IOException("模型包里没有 config.json");
        wipe(dir(name));
        if (!tmp.renameTo(dir(name))) throw new IOException("存不了文件");
    }

    /** 打进 APK 的模型包；没打进去就是 null */
    private InputStream bundled(String name) {
        try {
            return context.getAssets().open("tts/" + name + ".zip");
        } catch (IOException e) {
            return null;
        }
    }

    private static void wipe(File d) {
        File[] files = d.listFiles();
        if (files != null) for (File f : files) //noinspection ResultOfMethodCallIgnored
            f.delete();
        //noinspection ResultOfMethodCallIgnored
        d.delete();
    }

    /** 网站上 tts/SHA256SUMS 每行「校验值  文件名」 */
    private static String checksum(String file) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(FILES_URL + "SHA256SUMS").openConnection();
        conn.setConnectTimeout(15_000);
        conn.setReadTimeout(20_000);
        try {
            if (conn.getResponseCode() != 200) throw new IOException("网站回了 " + conn.getResponseCode());
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    String[] cols = line.trim().split("\\s+");
                    if (cols.length == 2 && cols[1].equals(file)) return cols[0];
                }
            }
        } finally {
            conn.disconnect();
        }
        throw new IOException("网站上没有 " + file);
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

    private static String read(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) Math.min(f.length(), 65536)];
            int n = 0;
            while (n < b.length) {
                int r = in.read(b, n, b.length - n);
                if (r < 0) break;
                n += r;
            }
            return new String(b, 0, n, StandardCharsets.UTF_8);
        }
    }
}
