package je.qd.herzking.renju;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * 网页用的系统分享：网页上叫 window.RenjuShare，弹出安卓自己的分享面板（微信、QQ、保存图片都在里面）。
 * 网页把它包成标准的 navigator.share（apps/web/src/appShare.ts），各处分享按钮不用分 App 和浏览器。
 *
 * 结果通过 window.__renjuShare(编号, 结果) 交回网页：面板关掉、回到 App 是 done，打不开是 error。
 * 安卓不告诉 App 用户最后选没选、发没发，所以回到 App 就算 done。
 *
 * 图片按 FileProvider 的标准做法：写进缓存目录，给出 content:// 地址并临时授权读。
 */
final class ShareBridge {
    private static final String AUTHORITY_SUFFIX = ".share";
    /** 海报和对局图都在 1MB 上下，留足余量；再大就是出错了 */
    private static final int MAX_IMAGE_BASE64 = 12 * 1024 * 1024;

    private final Activity activity;
    private final WebView webView;
    private final Handler main = new Handler(Looper.getMainLooper());
    /** 已经弹出面板、等用户回到 App 的那次分享 */
    private int pending;

    ShareBridge(Activity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
    }

    /** 分享文字和链接。返回 false 表示没法分享（网页退回复制链接） */
    @JavascriptInterface
    public boolean share(final int id, final String title, final String text, final String url) {
        final Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, joinText(text, url));
        if (title != null && !title.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, title);
        main.post(new Runnable() {
            @Override
            public void run() {
                open(id, send, title);
            }
        });
        return true;
    }

    /** 分享一张图片（PNG / JPEG / WebP），base64 不带 data: 前缀 */
    @JavascriptInterface
    public boolean shareImage(final int id, String base64, String mime, final String title, String text) {
        String ext = extensionOf(mime);
        if (ext == null || base64 == null || base64.isEmpty() || base64.length() > MAX_IMAGE_BASE64) return false;
        final Uri uri;
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            File dir = new File(activity.getCacheDir(), "share");
            if (!dir.isDirectory() && !dir.mkdirs()) return false;
            // 每次一个新文件名：有的 App 按地址缓存图片，同名会发出上一张
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File file = new File(dir, "qunyi-" + System.currentTimeMillis() + "." + ext);
            FileOutputStream out = new FileOutputStream(file);
            try {
                out.write(bytes);
            } finally {
                out.close();
            }
            uri = FileProvider.getUriForFile(activity, activity.getPackageName() + AUTHORITY_SUFFIX, file);
        } catch (IllegalArgumentException | IOException e) {
            return false;
        }
        final Intent send = new Intent(Intent.ACTION_SEND);
        send.setType(mime);
        send.putExtra(Intent.EXTRA_STREAM, uri);
        // 微信发图时不带文字，别的 App（QQ、短信）会把文字一起带上
        if (text != null && !text.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, text);
        send.setClipData(ClipData.newRawUri("", uri));
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        main.post(new Runnable() {
            @Override
            public void run() {
                open(id, send, title);
            }
        });
        return true;
    }

    /** MainActivity.onResume 调：分享面板关掉、回到 App 了 */
    void onResume() {
        if (pending == 0) return;
        int id = pending;
        pending = 0;
        reply(id, "done");
    }

    private void open(int id, Intent send, String title) {
        Intent chooser = Intent.createChooser(send, title == null || title.isEmpty() ? "分享到" : title);
        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            activity.startActivity(chooser);
            pending = id;
        } catch (ActivityNotFoundException e) {
            reply(id, "error");
        }
    }

    private void reply(int id, String result) {
        webView.evaluateJavascript("window.__renjuShare&&window.__renjuShare(" + id + ",'" + result + "')", null);
    }

    private static String joinText(String text, String url) {
        String t = text == null ? "" : text;
        if (url == null || url.isEmpty() || t.contains(url)) return t;
        return t.isEmpty() ? url : t + "\n" + url;
    }

    private static String extensionOf(String mime) {
        if ("image/png".equals(mime)) return "png";
        if ("image/jpeg".equals(mime)) return "jpg";
        if ("image/webp".equals(mime)) return "webp";
        return null;
    }
}
