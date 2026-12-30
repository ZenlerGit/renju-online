package je.qd.herzking.renju;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import android.database.Cursor;
import android.os.Environment;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.DownloadListener;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * 极简 WebView 壳：启动直达线上站点，网站更新后 App 自动同步更新。
 */
public class MainActivity extends Activity {
    private static final String HOME_URL = BuildConfig.HOME_URL;
    private static final String HOST = Uri.parse(HOME_URL).getHost();
    private static final int FILE_CHOOSER_REQUEST_CODE = 1001;
    private static final int CAMERA_PERMISSION_REQUEST_CODE = 1002;

    private WebView webView;
    private AssetStore assets;
    private EngineBridge engine;
    private Splash splash;
    private SpeechBridge speech;
    private ValueCallback<Uri[]> filePathCallback;
    private WebChromeClient.FileChooserParams pendingParams;
    private Uri cameraPhotoUri;
    private ShareBridge share;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#F5F2EB"));
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#F5F2EB"));
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " RenjuApp/" + appVersionCode()); // 网页靠它认出在 App 里，不显示「下载到本地」；后面的数字是版本号，网页据此要求旧版更新
        s.setAllowFileAccess(true);

        assets = new AssetStore(this);
        webView.setWebViewClient(new WebViewClient() {
            /** 资源清单里的文件从手机上给，不走网络 */
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return "GET".equals(request.getMethod()) && HOST.equals(uri.getHost()) ? assets.respond(uri.getPath()) : null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (HOST.equals(uri.getHost())) {
                    return false; // 站内链接继续在 App 内打开
                }
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                // 整页跳转后，上一页开的引擎没人管了
                if (engine != null) engine.stopAll();
                if (speech != null) speech.stopAll();
            }
        });

        engine = EngineBridge.create(this, webView, assets);
        if (engine != null) webView.addJavascriptInterface(engine, "RenjuEngine");
        share = new ShareBridge(this, webView);
        webView.addJavascriptInterface(share, "RenjuShare");
        webView.addJavascriptInterface(new BackBridge(), "renjuBack");
        speech = SpeechBridge.create(this, webView, assets);
        if (speech != null) webView.addJavascriptInterface(speech, "RenjuSpeech");

        DropBridge.install(this, webView);

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                String path = Uri.parse(url).getPath();
                if (path != null && path.endsWith(".apk")) {
                    // 新版安装包：App 里下载，下完直接弹系统安装界面
                    File old = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), UPDATE_APK);
                    if (old.exists()) old.delete();
                    DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                    DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url))
                            .setTitle("群弈五子棋")
                            .setMimeType("application/vnd.android.package-archive")
                            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                            .setDestinationInExternalFilesDir(MainActivity.this, Environment.DIRECTORY_DOWNLOADS, UPDATE_APK);
                    updateDownloadId = dm.enqueue(req);
                    Toast.makeText(MainActivity.this, "开始下载，下完会弹出安装", Toast.LENGTH_SHORT).show();
                    return;
                }
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                    startActivity(intent);
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "无法打开系统浏览器下载文件", Toast.LENGTH_SHORT).show();
                }
            }
        });

        IntentFilter done = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(updateDone, done, Context.RECEIVER_EXPORTED);
        else registerReceiver(updateDone, done);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                    filePathCallback = null;
                }
                filePathCallback = callback;
                pendingParams = params;

                if (needsCameraOption(params) && !hasCameraPermission()) {
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_PERMISSION_REQUEST_CODE);
                    return true;
                }
                openFileChooser(params);
                return true;
            }
        });

        webView.loadUrl(LinkRouter.startUrl(getIntent()));

        // 系统回收后恢复的不算重新打开
        if (savedInstanceState == null) {
            splash = new Splash(this, assets);
            splash.show();
        }
    }

    private boolean hasCameraPermission() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M
                || checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean needsCameraOption(WebChromeClient.FileChooserParams params) {
        if (params == null) return true;
        String[] types = params.getAcceptTypes();
        if (types == null || types.length == 0) return true;
        for (String t : types) {
            if (t == null || t.isEmpty() || t.startsWith("image/") || t.equals("*/*")) {
                return true;
            }
        }
        return false;
    }

    private void openFileChooser(WebChromeClient.FileChooserParams params) {
        Intent contentIntent = null;
        if (params != null) {
            try {
                contentIntent = params.createIntent();
            } catch (Exception ignored) {
            }
        }
        if (contentIntent == null) {
            contentIntent = new Intent(Intent.ACTION_GET_CONTENT);
            contentIntent.addCategory(Intent.CATEGORY_OPENABLE);
            contentIntent.setType("image/*");
        }

        List<Intent> extraIntents = new ArrayList<>();
        cameraPhotoUri = null;
        if (needsCameraOption(params) && hasCameraPermission()) {
            Intent takePicture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            if (takePicture.resolveActivity(getPackageManager()) != null) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, "renju_" + System.currentTimeMillis() + ".jpg");
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri != null) {
                    cameraPhotoUri = uri;
                    takePicture.putExtra(MediaStore.EXTRA_OUTPUT, uri);
                    extraIntents.add(takePicture);
                }
            }
        }

        Intent chooser = Intent.createChooser(contentIntent, "选择图片或拍照");
        if (!extraIntents.isEmpty()) {
            chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, extraIntents.toArray(new Intent[0]));
        }

        try {
            startActivityForResult(chooser, FILE_CHOOSER_REQUEST_CODE);
        } catch (ActivityNotFoundException e) {
            cleanupCameraPhoto();
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(null);
                filePathCallback = null;
            }
            pendingParams = null;
        }
    }

    private void cleanupCameraPhoto() {
        if (cameraPhotoUri != null) {
            try {
                getContentResolver().delete(cameraPhotoUri, null, null);
            } catch (Exception ignored) {
            }
            cameraPhotoUri = null;
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CAMERA_PERMISSION_REQUEST_CODE && filePathCallback != null) {
            openFileChooser(pendingParams);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != FILE_CHOOSER_REQUEST_CODE || filePathCallback == null) {
            return;
        }

        Uri[] results = null;
        if (resultCode == RESULT_OK) {
            if (data != null && data.getClipData() != null) {
                ClipData clip = data.getClipData();
                results = new Uri[clip.getItemCount()];
                for (int i = 0; i < clip.getItemCount(); i++) {
                    results[i] = clip.getItemAt(i).getUri();
                }
                cleanupCameraPhoto();
            } else if (data != null && data.getData() != null) {
                results = new Uri[]{data.getData()};
                cleanupCameraPhoto();
            } else if (cameraPhotoUri != null) {
                results = new Uri[]{cameraPhotoUri};
                cameraPhotoUri = null;
            }
        } else {
            cleanupCameraPhoto();
        }

        filePathCallback.onReceiveValue(results);
        filePathCallback = null;
        pendingParams = null;
    }

    /** 从外面点链接进来，App 已经开着 */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String link = LinkRouter.urlFor(intent);
        if (link != null) webView.loadUrl(link);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (share != null) share.onResume();
    }

    /** 退不回去时第一下返回的时间：两秒内再按一下才退出 */
    private long backAt;

    /** 网页当前页有上一层（网页每次换页时告诉这里） */
    private volatile boolean canUp;

    /** 网页的层级返回：有上一层就让网页往上跳，不看浏览历史 */
    private final class BackBridge {
        @JavascriptInterface
        public void setCanUp(boolean v) {
            canUp = v;
        }
    }

    /**
     * 有上一层就让网页往上跳（页面层级见 apps/web/src/backTree.ts）。已经到最外层：后台开着「按两次返回退出后放开屏」时，
     * 提示再按一次，两秒内再按就关掉页面，下次打开从头来、放开屏；关着就和按 Home 一样只切到后台，下次打开接着看，不放开屏。
     */
    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode != KeyEvent.KEYCODE_BACK) return super.onKeyDown(keyCode, event);
        if (canUp) {
            webView.evaluateJavascript("window.__renjuUp && window.__renjuUp()", null);
            return true;
        }
        if (!assets.backExit()) {
            moveTaskToBack(true);
            return true;
        }
        long now = System.currentTimeMillis();
        if (now - backAt > 2000) {
            backAt = now;
            Toast.makeText(this, "再按一次退出", Toast.LENGTH_SHORT).show();
            return true;
        }
        finish();
        return true;
    }

    private static final String UPDATE_APK = "renju-update.apk";
    private long updateDownloadId = -1;

    /** 新版安装包下完：拿到文件（Android 7 以上用 DownloadManager 给的 content 地址）交给系统安装器 */
    private final BroadcastReceiver updateDone = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
            if (id == -1 || id != updateDownloadId) return;
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            Uri apk = Build.VERSION.SDK_INT >= 24 ? dm.getUriForDownloadedFile(id) : null;
            if (apk == null) {
                Cursor c = dm.query(new DownloadManager.Query().setFilterById(id));
                if (c != null && c.moveToFirst()) apk = Uri.parse(c.getString(c.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI)));
                if (c != null) c.close();
            }
            if (apk == null) return;
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(apk, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                startActivity(install);
            } catch (ActivityNotFoundException e) {
                Toast.makeText(MainActivity.this, "无法打开安装界面", Toast.LENGTH_SHORT).show();
            }
        }
    };

    private int appVersionCode() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
        } catch (PackageManager.NameNotFoundException e) {
            return 0;
        }
    }

    @Override
    protected void onDestroy() {
        unregisterReceiver(updateDone);
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        cleanupCameraPhoto();
        if (engine != null) engine.stopAll();
        if (splash != null) splash.destroy();
        if (speech != null) speech.release();
        super.onDestroy();
    }
}
