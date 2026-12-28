package je.qd.herzking.renju;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.graphics.Typeface;
import android.graphics.drawable.Animatable2;
import android.graphics.drawable.AnimatedImageDrawable;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.airbnb.lottie.FontAssetDelegate;
import com.airbnb.lottie.LottieComposition;
import com.airbnb.lottie.LottieCompositionFactory;
import com.airbnb.lottie.LottieDrawable;
import com.airbnb.lottie.LottieResult;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.zip.ZipInputStream;

/**
 * 开屏：盖在网页上面的一层全屏窗口，网页在下面照常加载。
 * 放资源清单里排最前、在上架时间内、手机上已经有文件的那一条（图片、动图、MP4、Lottie），没有就放自带的。
 * 文件和清单都由 AssetStore 管：自带的 3D 落子直接从安装包里放，网站换了开屏，下次打开才放新的。
 * 放什么、多久、能不能跳过都由网站后台定，换开屏不用重新打包。
 */
final class Splash {
    /** 品牌的墨色，和 res/values/styles.xml 里启动窗口的底色一样，接得上 */
    private static final int INK = 0xFF1C1B19;
    private static final int BUILTIN_MS = 1400;
    private static final int FADE_MS = 250;
    /** 读文件、解码最多等这么久，到点还没放出来就进首页 */
    private static final int READY_MS = 2500;
    /** 同一个文件连着这么多次没放完（多半是一放就崩），就不再放它 */
    private static final int MAX_FAILS = 2;

    private final Activity activity;
    private final AssetStore assets;
    private final SharedPreferences prefs;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Dialog dialog;
    private final FrameLayout root;
    private MediaPlayer player;
    private boolean closed;
    /** 正在放后台传的那条（不是自带的） */
    private boolean custom;

    Splash(Activity activity, AssetStore assets) {
        this.activity = activity;
        this.assets = assets;
        prefs = activity.getSharedPreferences("splash", Context.MODE_PRIVATE);
        root = new FrameLayout(activity);
        dialog = new Dialog(activity, R.style.SplashDialog);
    }

    void show() {
        AssetFileDescriptor[] found = {null};
        JSONObject item = current(found);
        String file = item == null ? null : item.optString("file");
        if (file != null && file.equals(prefs.getString("file", "")) && prefs.getInt("fails", 0) >= MAX_FAILS) {
            item = null;
            try {
                found[0].close();
            } catch (IOException ignored) {
            }
        }

        root.setBackgroundColor(item == null ? INK : color(item));
        dialog.setContentView(root);
        dialog.setCancelable(false);
        Window w = dialog.getWindow();
        w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(lp);
        }
        // 画到状态栏底下，但不藏状态栏：藏了下面的网页会先往上顶，开屏完又跳下来
        w.addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        dialog.show();

        if (item == null) {
            builtin();
        } else {
            custom = true;
            boolean same = file.equals(prefs.getString("file", ""));
            prefs.edit().putString("file", file).putInt("fails", same ? prefs.getInt("fails", 0) + 1 : 1).commit();
            main.postDelayed(this::close, READY_MS);
            play(item, found[0]);
        }
        assets.sync();
    }

    /** 按后台的顺序，第一个在上架时间内、文件已经能读（安装包里的或下好的）；没有就是 null。文件放进 file[0] */
    private JSONObject current(AssetFileDescriptor[] file) {
        JSONObject splash = assets.manifest().optJSONObject("splash");
        JSONArray items = splash == null ? null : splash.optJSONArray("items");
        if (items == null) return null;
        long now = System.currentTimeMillis();
        for (int i = 0; i < items.length(); i++) {
            JSONObject x = items.optJSONObject(i);
            if (x == null || x.optLong("startAt") > now || (!x.isNull("endAt") && x.optLong("endAt") <= now)) continue;
            AssetFileDescriptor f = assets.open("/api/home/splash/" + x.optString("file"));
            if (f != null) {
                file[0] = f;
                return x;
            }
        }
        return null;
    }

    /** 结束开屏：淡出，露出下面的网页 */
    private void close() {
        if (closed) return;
        closed = true;
        main.removeCallbacksAndMessages(null);
        if (custom) prefs.edit().putInt("fails", 0).apply();
        root.animate().alpha(0).setDuration(FADE_MS).withEndAction(this::destroy).start();
    }

    /** 立刻收掉（页面关了也走这里） */
    void destroy() {
        closed = true;
        main.removeCallbacksAndMessages(null);
        if (player != null) player.release();
        player = null;
        if (dialog.isShowing()) dialog.dismiss();
    }

    /** 开始放了：从这时算时间，能跳过的显示「跳过」 */
    private void started(JSONObject item) {
        main.removeCallbacksAndMessages(null);
        main.postDelayed(this::close, (long) (item.optDouble("seconds", 3) * 1000));
        if (!item.optBoolean("skippable", true)) return;
        dialog.setCancelable(true);
        dialog.setOnCancelListener(d -> destroy());
        TextView skip = new TextView(activity);
        skip.setText("跳过");
        skip.setTextColor(Color.WHITE);
        skip.setTextSize(14);
        skip.setPadding(dp(16), dp(7), dp(16), dp(7));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0x66000000);
        bg.setCornerRadius(dp(18));
        skip.setBackground(bg);
        skip.setOnClickListener(v -> close());
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.END);
        lp.setMargins(0, dp(48), dp(18), 0);
        root.addView(skip, lp);
    }

    /** 放 file，放出来或放不了之前 file 都会关掉 */
    private void play(JSONObject item, AssetFileDescriptor file) {
        String name = item.optString("file");
        if (name.endsWith(".mp4")) {
            video(item, file);
            return;
        }
        // 解码放后台，放好了再交给界面
        new Thread(() -> {
            try (AssetFileDescriptor f = file) {
                Drawable d = name.endsWith(".json") || name.endsWith(".lottie") ? lottie(f, name.endsWith(".lottie")) : picture(f);
                main.post(() -> {
                    if (!closed) picture(item, d);
                });
            } catch (Throwable e) {
                main.post(this::close);
            }
        }, "splash-decode").start();
    }

    private void picture(JSONObject item, Drawable d) {
        ImageView v = new ImageView(activity);
        v.setScaleType(cover(item) ? ImageView.ScaleType.CENTER_CROP : ImageView.ScaleType.FIT_CENTER);
        v.setImageDrawable(d);
        root.addView(v, match());
        if (d instanceof LottieDrawable) {
            LottieDrawable l = (LottieDrawable) d;
            l.addAnimatorListener(new AnimatorListenerAdapter() {
                @Override
                public void onAnimationEnd(Animator a) {
                    close();
                }
            });
            l.playAnimation();
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && d instanceof AnimatedImageDrawable) {
            AnimatedImageDrawable a = (AnimatedImageDrawable) d;
            a.setRepeatCount(0);
            a.registerAnimationCallback(new Animatable2.AnimationCallback() {
                @Override
                public void onAnimationEnd(Drawable x) {
                    close();
                }
            });
            a.start();
        }
        started(item);
    }

    /** 图片和动图，太大的缩小了读。安卓 9 以下放不了动图，只显示第一帧 */
    private Drawable picture(AssetFileDescriptor file) throws IOException {
        int max = 2 * Math.max(activity.getResources().getDisplayMetrics().heightPixels, 1);
        byte[] bytes = bytes(file);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return ImageDecoder.decodeDrawable(ImageDecoder.createSource(ByteBuffer.wrap(bytes)), (decoder, info, source) -> decoder.setTargetSampleSize(sample(info.getSize().getWidth(), info.getSize().getHeight(), max)));
        }
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
        o.inSampleSize = sample(o.outWidth, o.outHeight, max);
        o.inJustDecodeBounds = false;
        Bitmap b = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
        if (b == null) throw new IOException("图片打不开");
        return new BitmapDrawable(activity.getResources(), b);
    }

    private static int sample(int w, int h, int max) {
        int s = 1;
        while (Math.max(w, h) / s > max) s *= 2;
        return s;
    }

    private static byte[] bytes(AssetFileDescriptor file) throws IOException {
        try (InputStream in = file.createInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private Drawable lottie(AssetFileDescriptor file, boolean zip) throws IOException {
        LottieResult<LottieComposition> r;
        try (InputStream in = file.createInputStream()) {
            r = zip ? LottieCompositionFactory.fromZipStreamSync(new ZipInputStream(in), null) : LottieCompositionFactory.fromJsonInputStreamSync(in, null);
        }
        if (r.getValue() == null) throw new IOException("Lottie 打不开", r.getException());
        LottieDrawable d = new LottieDrawable();
        // 动画画到一半出错只是这一帧不画，不让 App 崩；没带字体的文字用系统字体
        d.setSafeMode(true);
        d.setFontAssetDelegate(new FontAssetDelegate() {
            @Override
            public Typeface fetchFont(String fontFamily) {
                return Typeface.DEFAULT;
            }
        });
        d.setComposition(r.getValue());
        return d;
    }

    /** 放一遍；视频带声音就出声，手机调了静音或振动时不出声 */
    private void video(JSONObject item, AssetFileDescriptor file) {
        TextureView v = new TextureView(activity);
        boolean[] shown = {false};
        v.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override
            public void onSurfaceTextureAvailable(SurfaceTexture st, int width, int height) {
                if (closed || player != null) return;
                player = new MediaPlayer();
                try (AssetFileDescriptor f = file) {
                    player.setDataSource(f.getFileDescriptor(), f.getStartOffset(), f.getLength());
                    player.setSurface(new Surface(st));
                    player.setVolume(0, 0);
                    player.setOnPreparedListener(p -> {
                        fit(v, p.getVideoWidth(), p.getVideoHeight(), cover(item));
                        p.start();
                    });
                    // 有的手机第一帧出得慢，声音和时间却已经在走：等画面出来了，再从头放、出声、计时
                    player.setOnInfoListener((p, what, extra) -> {
                        if (what != MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START || shown[0]) return false;
                        shown[0] = true;
                        p.seekTo(0);
                        AudioManager audio = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
                        if (audio.getRingerMode() == AudioManager.RINGER_MODE_NORMAL) p.setVolume(1, 1);
                        started(item);
                        return true;
                    });
                    player.setOnCompletionListener(p -> close());
                    player.setOnErrorListener((p, what, extra) -> {
                        close();
                        return true;
                    });
                    player.prepareAsync();
                } catch (IOException | RuntimeException e) {
                    close();
                }
            }

            @Override
            public void onSurfaceTextureSizeChanged(SurfaceTexture st, int width, int height) {
                if (player != null) fit(v, player.getVideoWidth(), player.getVideoHeight(), cover(item));
            }

            @Override
            public boolean onSurfaceTextureDestroyed(SurfaceTexture st) {
                return true;
            }

            @Override
            public void onSurfaceTextureUpdated(SurfaceTexture st) {
            }
        });
        root.addView(v, match());
    }

    /** 视频默认会被拉满变形，按原来的比例铺满或完整显示。铺满时顶边对齐，多出来的裁底下，这样收尾能和主页顶上的标志对上 */
    private static void fit(TextureView v, int w, int h, boolean cover) {
        if (w <= 0 || h <= 0) return;
        float sx = (float) v.getWidth() / w;
        float sy = (float) v.getHeight() / h;
        float s = cover ? Math.max(sx, sy) : Math.min(sx, sy);
        Matrix m = new Matrix();
        m.setScale(s / sx, s / sy, v.getWidth() / 2f, cover ? 0 : v.getHeight() / 2f);
        v.setTransform(m);
    }

    /** 自带的开屏：群弈标志和名字 */
    private void builtin() {
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        ImageView icon = new ImageView(activity);
        icon.setImageResource(R.drawable.ic_launcher);
        box.addView(icon, new LinearLayout.LayoutParams(dp(132), dp(132)));
        TextView name = new TextView(activity);
        name.setText("群弈五子棋");
        name.setTextColor(0xFFFBF8F1);
        name.setTextSize(24);
        name.setTypeface(Typeface.DEFAULT_BOLD);
        name.setLetterSpacing(0.12f);
        name.setGravity(Gravity.CENTER);
        name.setPadding(0, dp(18), 0, 0);
        box.addView(name);
        root.addView(box, match());
        icon.setScaleX(0.86f);
        icon.setScaleY(0.86f);
        icon.setAlpha(0f);
        icon.animate().alpha(1).scaleX(1).scaleY(1).setDuration(420).start();
        name.setAlpha(0f);
        name.animate().alpha(1).setStartDelay(260).setDuration(360).start();
        main.postDelayed(this::close, BUILTIN_MS);
    }

    private static boolean cover(JSONObject item) {
        return !"contain".equals(item.optString("fit"));
    }

    private static int color(JSONObject item) {
        try {
            return Color.parseColor(item.optString("color"));
        } catch (RuntimeException e) {
            return INK;
        }
    }

    private static FrameLayout.LayoutParams match() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    private int dp(float v) {
        return Math.round(v * activity.getResources().getDisplayMetrics().density);
    }
}
