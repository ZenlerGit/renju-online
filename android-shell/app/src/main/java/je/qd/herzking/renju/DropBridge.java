package je.qd.herzking.renju;

import android.app.Activity;
import android.content.ClipData;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import android.view.DragAndDropPermissions;
import android.view.DragEvent;
import android.view.View;
import android.webkit.WebView;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * 从别的 App 长按图片拖进来（分屏、小窗、中转站）。系统 WebView 从 129 版起自己会把文件交给网页的 drop 事件，
 * 这里只管更旧的：读出图片，交给网页的 window.__renjuDrop(类型, base64)，识谱弹框开着才有这个函数（apps/web/src/appDrop.ts）。
 */
final class DropBridge {
    private static final int WEBVIEW_TAKES_FILES = 129;
    /** 手机照片都在这以内，再大就不读了 */
    private static final int MAX_BYTES = 20 * 1024 * 1024;

    private DropBridge() {
    }

    static void install(final Activity activity, final WebView webView) {
        // 跨 App 拖放从 Android 7 开始有
        if (Build.VERSION.SDK_INT < 24 || webViewMajor() >= WEBVIEW_TAKES_FILES) return;
        webView.setOnDragListener(new View.OnDragListener() {
            @Override
            public boolean onDrag(View v, DragEvent event) {
                if (event.getAction() == DragEvent.ACTION_DRAG_STARTED) {
                    return event.getClipDescription() != null && event.getClipDescription().hasMimeType("image/*");
                }
                if (event.getAction() == DragEvent.ACTION_DROP) take(activity, webView, event);
                return true;
            }
        });
    }

    private static void take(final Activity activity, final WebView webView, DragEvent event) {
        ClipData clip = event.getClipData();
        final Uri uri = clip != null && clip.getItemCount() > 0 ? clip.getItemAt(0).getUri() : null;
        // 只收别的 App 用 content:// 给的，不读本机路径
        final DragAndDropPermissions permission = uri != null && "content".equals(uri.getScheme()) ? activity.requestDragAndDropPermissions(event) : null;
        new Thread(new Runnable() {
            @Override
            public void run() {
                String type = "image/*";
                String base64 = "";
                if (permission != null) {
                    try {
                        String real = activity.getContentResolver().getType(uri);
                        if (real != null && real.matches("image/[\\w.+-]+")) type = real;
                        base64 = Base64.encodeToString(read(activity, uri), Base64.NO_WRAP);
                    } catch (Exception | OutOfMemoryError ignored) {
                        // 交空的，网页提示没拿到图片
                    }
                    permission.release();
                }
                final String js = "window.__renjuDrop && window.__renjuDrop('" + type + "','" + base64 + "')";
                webView.post(new Runnable() {
                    @Override
                    public void run() {
                        webView.evaluateJavascript(js, null);
                    }
                });
            }
        }).start();
    }

    private static byte[] read(Activity activity, Uri uri) throws java.io.IOException {
        try (InputStream in = activity.getContentResolver().openInputStream(uri)) {
            if (in == null) throw new java.io.IOException("empty");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[64 * 1024];
            for (int n; (n = in.read(buf)) > 0; ) {
                out.write(buf, 0, n);
                if (out.size() > MAX_BYTES) throw new java.io.IOException("too big");
            }
            return out.toByteArray();
        }
    }

    /** 系统 WebView 的大版本号，查不到算 0（Android 8 以下查不到，那时的也确实旧） */
    private static int webViewMajor() {
        PackageInfo info = Build.VERSION.SDK_INT >= 26 ? WebView.getCurrentWebViewPackage() : null;
        if (info == null || info.versionName == null) return 0;
        try {
            return Integer.parseInt(info.versionName.split("\\.")[0]);
        } catch (NumberFormatException e) {
            return 0;
        }
    }
}
