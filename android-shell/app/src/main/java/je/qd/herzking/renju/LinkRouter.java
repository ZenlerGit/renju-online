package je.qd.herzking.renju;

import android.content.Intent;
import android.net.Uri;

/**
 * 从外面点进 App 的链接：换成 App 里 WebView 要打开的网址。
 *
 * 认两种：
 * - 本站的 https 链接（Android App Links，网站上放了 /.well-known/assetlinks.json 并验证通过后，点链接直接进 App）
 * - 自定义协议 qunyi://open/路径?参数（浏览器里的「在 App 中打开」按钮用它，测试包是 qunyitest://）
 *
 * 只打开本站的页面：WebView 里挂着引擎和分享的接口，别的网站不能进来。
 */
final class LinkRouter {
    private static final Uri HOME = Uri.parse(BuildConfig.HOME_URL);

    private LinkRouter() {
    }

    /** 启动时打开的网址：从链接进来就是那一页，不然是首页 */
    static String startUrl(Intent intent) {
        String link = urlFor(intent);
        return link != null ? link : BuildConfig.HOME_URL;
    }

    /** 不是从链接进来、或者不是本站的，返回 null */
    static String urlFor(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return null;
        Uri uri = intent.getData();
        if (uri == null) return null;
        String scheme = uri.getScheme();
        if ("https".equals(scheme) && HOME.getHost().equals(uri.getHost()) && HOME.getPort() == uri.getPort()) {
            return uri.toString();
        }
        if (BuildConfig.APP_SCHEME.equals(scheme) && "open".equals(uri.getHost())) {
            String path = uri.getEncodedPath();
            if (path == null || path.isEmpty()) path = "/";
            if (!path.startsWith("/") || path.startsWith("//")) return null;
            return HOME.buildUpon().encodedPath(path).encodedQuery(uri.getEncodedQuery()).fragment(null).build().toString();
        }
        return null;
    }
}
