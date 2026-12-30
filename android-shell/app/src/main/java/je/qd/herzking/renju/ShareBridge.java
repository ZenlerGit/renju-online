package je.qd.herzking.renju;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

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
    /** 相册里的文件夹名 */
    private static final String ALBUM_DIR = "群弈五子棋";
    /** Android 9 及以下申请存储权限用的编号 */
    static final int SAVE_PERMISSION_REQUEST_CODE = 7301;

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

    /**
     * 把一张图片原样存进相册（Pictures/群弈五子棋），不经过别的 App 重新编码，动图还是动图。
     * 网页叫 window.RenjuShare.saveImage(编号, base64, mime, 文件名)，结果通过 window.__renjuSave(编号, 结果) 交回：
     * saved 存好了；error 出错；denied 还没有存储权限（Android 9 及以下），已弹出授权，再点一次保存。
     */
    @JavascriptInterface
    public void saveImage(final int id, final String base64, final String mime, final String name) {
        final String ext = extensionOf(mime);
        if (ext == null || base64 == null || base64.isEmpty() || base64.length() > MAX_IMAGE_BASE64) {
            replySave(id, "error");
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                && activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            activity.requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, SAVE_PERMISSION_REQUEST_CODE);
            replySave(id, "denied");
            return;
        }
        final String fileName = (name == null || name.isEmpty() ? "qunyi" : name) + "-" + System.currentTimeMillis() + "." + ext;
        new Thread(new Runnable() {
            @Override
            public void run() {
                String result = writeToAlbum(base64, mime, fileName);
                replySave(id, result);
            }
        }).start();
    }

    private String writeToAlbum(String base64, String mime, String fileName) {
        byte[] bytes;
        try {
            bytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            return "error";
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, fileName);
                values.put(MediaStore.Images.Media.MIME_TYPE, mime);
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/" + ALBUM_DIR);
                values.put(MediaStore.Images.Media.IS_PENDING, 1);
                Uri uri = activity.getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) return "error";
                try (OutputStream out = activity.getContentResolver().openOutputStream(uri)) {
                    if (out == null) return "error";
                    out.write(bytes);
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.Images.Media.IS_PENDING, 0);
                activity.getContentResolver().update(uri, done, null, null);
                return "saved";
            }
            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), ALBUM_DIR);
            if (!dir.isDirectory() && !dir.mkdirs()) return "error";
            File file = new File(dir, fileName);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
            }
            MediaScannerConnection.scanFile(activity, new String[]{file.getAbsolutePath()}, new String[]{mime}, null);
            return "saved";
        } catch (IOException | SecurityException e) {
            return "error";
        }
    }

    private void replySave(final int id, final String result) {
        main.post(new Runnable() {
            @Override
            public void run() {
                webView.evaluateJavascript("window.__renjuSave&&window.__renjuSave(" + id + ",'" + result + "')", null);
            }
        });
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
        if ("image/gif".equals(mime)) return "gif";
        return null;
    }
}
