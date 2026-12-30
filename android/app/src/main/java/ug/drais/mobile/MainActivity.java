package ug.drais.mobile;

import android.app.DownloadManager;
import android.content.ContentValues;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Collections;
import java.util.regex.Pattern;

/**
 * Makes the phone's status bar and navigation bar follow the web app's colours.
 *
 * The web app calls window.DraisNative.setBars(topHex, bottomHex) with the colour it is
 * actually painting at the top and bottom edges of the page (see MobileStatusBarSync.tsx).
 * Icon contrast (light/dark) is derived here from the colour's luminance.
 *
 * Android 15+ (target SDK 35+) forces edge-to-edge: the bars are transparent and the
 * setStatusBarColor APIs do nothing, so there we inset the content by the bar sizes and
 * paint the window background behind the bars instead. Older versions use the colour APIs.
 */
public class MainActivity extends BridgeActivity {

    /** Same as the loading page background, so launch -> loading page -> app has no colour jump. */
    private static final int DEFAULT_COLOR = 0xFF0F172A;
    private static final Pattern HEX = Pattern.compile("^#[0-9a-fA-F]{6}$");

    private final BarsBackground barsBackground = new BarsBackground();

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        window.getDecorView().setBackground(barsBackground);
        applyBars(DEFAULT_COLOR, DEFAULT_COLOR);

        final View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime());
            barsBackground.setInsets(bars.top, bars.bottom);
            if (Build.VERSION.SDK_INT >= 35) {
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            }
            return insets;
        });

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new BarsBridge(), "DraisNative");
            if (opensOnlineDrais()) setUpOnline(getBridge().getWebView());
        }
    }

    /** The released app opens the online DRAIS; a private build carries its own server. */
    private boolean opensOnlineDrais() {
        try {
            getAssets().open("public/online.js").close();
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    /**
     * What a browser does by itself and a WebView does not: show something useful when the
     * connection drops, and save downloaded files.
     */
    private void setUpOnline(WebView web) {
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request.isForMainFrame()) view.loadUrl(getBridge().getLocalUrl() + "/index.html?offline=1");
            }
        });

        web.setDownloadListener((url, agent, disposition, mime, length) -> {
            if (!URLUtil.isNetworkUrl(url)) return; // files made in the page: see FILES_SCRIPT
            try {
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                String cookies = CookieManager.getInstance().getCookie(url);
                if (cookies != null) request.addRequestHeader("Cookie", cookies);
                request.addRequestHeader("User-Agent", agent);
                request.setMimeType(mime);
                String name = URLUtil.guessFileName(url, disposition, mime);
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                if (Build.VERSION.SDK_INT >= 29) request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                else request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
                ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(request);
                toast("Downloading " + name);
            } catch (RuntimeException e) {
                toast("The file could not be downloaded");
            }
        });

        String[] hosts = getBridge().getConfig().getAllowNavigation();
        if (hosts != null && hosts.length > 0 && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(web, FILES_SCRIPT, Collections.singleton("https://" + hosts[0]));
        }
    }

    /** Files a page makes itself (Excel and PDF exports) are blob: links, which only the page can read. */
    private static final String FILES_SCRIPT =
        "(function(){if(!window.DraisNative||!DraisNative.saveFile)return;var kept=new Map();"
        + "var make=URL.createObjectURL.bind(URL),drop=URL.revokeObjectURL.bind(URL);"
        + "URL.createObjectURL=function(o){var u=make(o);if(o instanceof Blob)kept.set(u,o);return u};"
        + "URL.revokeObjectURL=function(u){drop(u);kept.delete(u)};"
        + "function take(a){if(!a||!a.hasAttribute('download')||!kept.has(a.href))return false;"
        + "var b=kept.get(a.href),n=a.download||'DRAIS file',r=new FileReader();"
        + "r.onload=function(){DraisNative.saveFile(n,b.type||'',String(r.result).split(',')[1]||'')};r.readAsDataURL(b);return true}"
        + "var click=HTMLAnchorElement.prototype.click;"
        + "HTMLAnchorElement.prototype.click=function(){if(!take(this))return click.call(this)};"
        + "document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[download]');"
        + "if(take(a))e.preventDefault()},true)})();";

    private void toast(String text) {
        runOnUiThread(() -> Toast.makeText(this, text, Toast.LENGTH_LONG).show());
    }

    private void save(String name, String mime, byte[] data) throws IOException {
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            if (!mime.isEmpty()) values.put(MediaStore.Downloads.MIME_TYPE, mime);
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IOException("no place to save");
            try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new IOException("no place to save");
                out.write(data);
            }
        } else {
            try (OutputStream out = new FileOutputStream(new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name))) {
                out.write(data);
            }
        }
    }

    private void applyBars(int top, int bottom) {
        Window window = getWindow();
        barsBackground.setColors(top, bottom);
        if (Build.VERSION.SDK_INT < 35) {
            window.setStatusBarColor(top);
            window.setNavigationBarColor(bottom);
        }
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setAppearanceLightStatusBars(isLight(top));
        controller.setAppearanceLightNavigationBars(isLight(bottom));
    }

    /** True when the colour is light enough that dark icons are needed on top of it. */
    private static boolean isLight(int color) {
        double lum = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)) / 255.0;
        return lum > 0.6;
    }

    /** Exposed to the page as window.DraisNative. Only accepts strict #RRGGBB values. */
    public class BarsBridge {
        @JavascriptInterface
        public void setBars(String topHex, String bottomHex) {
            if (topHex == null || bottomHex == null || !HEX.matcher(topHex).matches() || !HEX.matcher(bottomHex).matches()) return;
            final int top = Color.parseColor(topHex);
            final int bottom = Color.parseColor(bottomHex);
            runOnUiThread(() -> applyBars(top, bottom));
        }

        /** Saves a file the page made into the phone's Downloads. */
        @JavascriptInterface
        public void saveFile(String name, String mime, String base64) {
            String safe = (name == null ? "" : name).replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
            if (safe.isEmpty() || safe.startsWith(".")) safe = "DRAIS file";
            try {
                save(safe, mime == null ? "" : mime.split(";")[0].trim(), Base64.decode(base64, Base64.DEFAULT));
                toast("Saved to Downloads: " + safe);
            } catch (IOException | RuntimeException e) {
                toast("The file could not be saved");
            }
        }
    }

    /** Window background: top colour behind the status bar, bottom colour behind the nav bar. */
    private static class BarsBackground extends Drawable {
        private final Paint paint = new Paint();
        private int top = DEFAULT_COLOR;
        private int bottom = DEFAULT_COLOR;
        private int topInset = 0;
        private int bottomInset = 0;

        void setColors(int t, int b) { top = t; bottom = b; invalidateSelf(); }
        void setInsets(int t, int b) { topInset = t; bottomInset = b; invalidateSelf(); }

        @Override
        public void draw(@NonNull Canvas canvas) {
            int w = getBounds().width();
            int h = getBounds().height();
            paint.setColor(bottom);
            canvas.drawRect(0, 0, w, h, paint);
            paint.setColor(top);
            canvas.drawRect(0, 0, w, topInset, paint);
        }

        @Override public void setAlpha(int alpha) { }
        @Override public void setColorFilter(@Nullable ColorFilter colorFilter) { }
        @Override public int getOpacity() { return PixelFormat.OPAQUE; }
    }
}
