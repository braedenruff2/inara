package app.inara;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.View;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * The app is a web page (assets/www) in a WebView; this class gives it what a page can't do by itself, as
 * window.InaraAndroid: saving her stories to a file (Store), the Google Drive backup (Sync), saving a story to
 * Downloads, and updates (Updater). The page saves on every pause; updates install only when she has left the app.
 */
public class MainActivity extends Activity {
    private static final int PICK_SYNC = 1, PICK_RESTORE = 2;
    private WebView web;
    private FrameLayout root;
    private Store store;
    private boolean ownScreenOnTop; // the file picker is open over the app: not a time to install an update
    private volatile boolean visible;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        store = new Store(getFilesDir());
        web = new WebView(this);
        int bg = Color.parseColor("#FBF8F4");
        web.setBackgroundColor(bg);
        root = new FrameLayout(this);
        root.setBackgroundColor(bg);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        // Android 15 draws apps edge to edge: keep the page clear of the status bar, gesture bar and keyboard
        root.setOnApplyWindowInsetsListener((v, in) -> { int[] p = Insets.of(in); v.setPadding(p[0], p[1], p[2], p[3]); return in; });
        setContentView(root);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Bridge(), "InaraAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("file".equals(u.getScheme())) return false;
                try { ownScreenOnTop = true; startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception e) { ownScreenOnTop = false; }
                return true;
            }
        });
        if (saved == null || web.restoreState(saved) == null) web.loadUrl("file:///android_asset/www/index.html");
    }

    private final Updater.Listener updateListener = () -> runOnUiThread(() -> js("window.InaraUpdateState&&InaraUpdateState()"));
    private void js(String code) { if (web != null) web.evaluateJavascript(code, null); }

    @Override protected void onResume() {
        super.onResume();
        visible = true;
        ownScreenOnTop = false;
        Updater.check(getApplicationContext(), false, updateListener);
    }

    @Override protected void onPause() {
        visible = false;
        js("window.InaraSaveNow&&InaraSaveNow()");   // saves her words and backs up to Drive
        super.onPause();
    }

    @Override protected void onStop() {
        super.onStop();
        // install a downloaded update while she's away from the app (it restarts the app; everything was saved on pause)
        if (!isChangingConfigurations() && !ownScreenOnTop && Updater.readyCode(this) > 0 && Updater.mayInstall(this)) installWhenIdle(0);
    }

    /** Installs once the save and Drive backup started on pause have finished (checks every second, up to a minute);
     *  never while she's back in the app. */
    private void installWhenIdle(final int tries) {
        if (web == null) return;
        web.postDelayed(() -> {
            if (visible || Updater.readyCode(this) == 0) return;
            if (Sync.writing.get() > 0 && tries < 60) { installWhenIdle(tries + 1); return; }
            final Context app = getApplicationContext();
            new Thread(() -> Updater.install(app), "inara-install").start();
        }, 1500);
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("window.InaraBack?InaraBack():false", r -> { if (!"true".equals(r)) moveTaskToBack(true); });
    }

    @Override protected void onDestroy() {
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        ownScreenOnTop = false;
        final Uri u = res == RESULT_OK && data != null ? data.getData() : null;
        if (req == PICK_SYNC) {
            boolean ok = u != null && Sync.savePicked(this, u, data.getFlags()).isEmpty();
            js("window.InaraSyncPicked&&InaraSyncPicked(" + ok + ")");
            return;
        }
        if (req == PICK_RESTORE) {
            if (u == null) return;
            final Context app = getApplicationContext();
            new Thread(() -> {
                boolean ok = true; String out;
                try { out = Sync.readUri(app, u); } catch (Exception e) { ok = false; out = e.getMessage() == null ? "unknown error" : e.getMessage(); }
                final String code = "window.InaraRestoreRead&&InaraRestoreRead(" + ok + "," + Json.quote(out) + ")";
                runOnUiThread(() -> js(code));
            }, "inara-restore").start();
            return;
        }
        super.onActivityResult(req, res, data);
    }

    /** What the page can ask the phone to do. */
    final class Bridge {
        @JavascriptInterface public String loadState() {
            // "!ERR ..." tells the page the stories couldn't be read (not the same as a first start with none)
            try { return store.load(); } catch (Exception e) { return "!ERR " + (e.getMessage() == null ? "storage error" : e.getMessage()); }
        }
        @JavascriptInterface public String saveState(String text) { return store.save(text, System.currentTimeMillis()); }
        @JavascriptInterface public String backups() { return store.list(); }
        @JavascriptInterface public String readBackup(String name) { return store.readCopy(name); }
        @JavascriptInterface public String keepCopy(String tag) { return store.keepCopy(tag, System.currentTimeMillis()); }

        @JavascriptInterface public String syncStatus() { return Sync.status(getApplicationContext()); }
        @JavascriptInterface public void syncPick() {
            runOnUiThread(() -> {
                try { ownScreenOnTop = true; startActivityForResult(Sync.pickIntent(), PICK_SYNC); }
                catch (Exception e) { ownScreenOnTop = false; js("window.InaraSyncPicked&&InaraSyncPicked(false)"); }
            });
        }
        @JavascriptInterface public void syncForget() { Sync.forget(getApplicationContext()); }
        @JavascriptInterface public void syncWrite(final String id, final String text) {
            final Context app = getApplicationContext();
            Sync.writing.incrementAndGet();   // counted from now, so an update waits for it
            new Thread(() -> {
                String err = "";
                try { Sync.write(app, text); } catch (Exception e) { err = e.getMessage() == null ? "unknown error" : e.getMessage(); }
                finally { Sync.writing.decrementAndGet(); }
                final String code = "window.InaraSyncDone&&InaraSyncDone(" + Json.quote(id) + "," + err.isEmpty() + "," + Json.quote(err) + ")";
                runOnUiThread(() -> js(code));
            }, "inara-sync").start();
        }
        @JavascriptInterface public void restorePick() {
            runOnUiThread(() -> {
                try { ownScreenOnTop = true; startActivityForResult(Sync.restoreIntent(), PICK_RESTORE); } catch (Exception e) { ownScreenOnTop = false; }
            });
        }

        /** Saves a story as a text file in Downloads. Returns "" or what went wrong. */
        @JavascriptInterface public String saveFile(String name, String text) {
            if (Build.VERSION.SDK_INT < 29) return "needs Android 10 or newer";
            try {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, "Download");
                Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (u == null) return "Downloads isn't available";
                try (OutputStream o = getContentResolver().openOutputStream(u)) {
                    if (o == null) return "Downloads isn't available";
                    o.write(text.getBytes(StandardCharsets.UTF_8));
                }
                return "";
            } catch (Exception e) { return e.getMessage() == null ? "error" : e.getMessage(); }
        }

        /** The bars around the app follow the page's colours. */
        @JavascriptInterface public void setDark(final boolean dark, final String theme) {
            runOnUiThread(() -> {
                int c = Color.parseColor(dark ? "#17141B" : "sepia".equals(theme) ? "#F4ECDD" : "#FBF8F4");
                getWindow().setStatusBarColor(c);
                getWindow().setNavigationBarColor(c);
                if (root != null) root.setBackgroundColor(c);
                if (web != null) web.setBackgroundColor(c);
                if (Build.VERSION.SDK_INT >= 30) {
                    WindowInsetsController w = getWindow().getInsetsController();
                    if (w != null) {
                        int both = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                        w.setSystemBarsAppearance(dark ? 0 : both, both);
                    }
                } else {
                    View d = getWindow().getDecorView();
                    int f = d.getSystemUiVisibility();
                    d.setSystemUiVisibility(dark ? f & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR : f | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
                }
            });
        }

        @JavascriptInterface public String updateStatus() { return Updater.status(getApplicationContext()); }
        @JavascriptInterface public void updateCheck() { Updater.check(getApplicationContext(), true, updateListener); }
        @JavascriptInterface public void updateInstall() {
            final Context app = getApplicationContext();
            runOnUiThread(() -> js("window.InaraSaveNow&&InaraSaveNow()"));
            new Thread(() -> { Updater.install(app); updateListener.onUpdateState(); }, "inara-install").start();
        }
        @JavascriptInterface public void updateAllow() {
            runOnUiThread(() -> {
                try { ownScreenOnTop = true; startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()))); }
                catch (Exception e) { ownScreenOnTop = false; }
            });
        }
    }
}
