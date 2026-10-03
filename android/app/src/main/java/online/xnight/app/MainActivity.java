package online.xnight.app;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebSettings;
import android.webkit.WebViewClient;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * XNight Android shell: a full-screen WebView of https://xnight.online with
 * microphone/camera granted (calls, voice) and file upload. On launch it asks
 * the site for the latest native version and, if a newer APK exists, downloads
 * and installs it in-app — updates ship straight from the site, no store.
 */
public class MainActivity extends AppCompatActivity {

    private static final String SITE = "https://xnight.online";
    private static final String UPDATE_FEED = SITE + "/desktop/android/latest.json";
    private WebView web;
    private ValueCallback<Uri[]> filePathCallback;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setDatabaseEnabled(true);

        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
                if (url.startsWith(SITE)) return false;
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> request.grant(request.getResources()));
            }
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                filePathCallback = cb;
                try { startActivityForResult(params.createIntent(), 1001); }
                catch (Exception e) { filePathCallback = null; return false; }
                return true;
            }
        });

        ActivityCompat.requestPermissions(this,
            new String[]{ Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA, Manifest.permission.POST_NOTIFICATIONS }, 1);

        if (b != null) web.restoreState(b); else web.loadUrl(SITE);
        checkForUpdate();
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == 1001 && filePathCallback != null) {
            filePathCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            filePathCallback = null;
        }
    }

    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    @Override protected void onSaveInstanceState(@NonNull Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }

    // --------------------------------------------------------- in-app update
    private void checkForUpdate() {
        new Thread(() -> {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(UPDATE_FEED).openConnection();
                c.setConnectTimeout(8000); c.setReadTimeout(8000);
                if (c.getResponseCode() != 200) return;
                StringBuilder sb = new StringBuilder();
                InputStream in = c.getInputStream();
                byte[] buf = new byte[4096]; int n;
                while ((n = in.read(buf)) != -1) sb.append(new String(buf, 0, n));
                in.close();
                JSONObject j = new JSONObject(sb.toString());
                int latest = j.optInt("versionCode", 0);
                String url = j.optString("url", "");
                String notes = j.optString("notes", "");
                int current = getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
                if (latest > current && !url.isEmpty()) {
                    runOnUiThread(() -> promptUpdate(url, j.optString("versionName", ""), notes));
                }
            } catch (Exception ignored) {}
        }).start();
    }

    private void promptUpdate(String url, String versionName, String notes) {
        new AlertDialog.Builder(this)
            .setTitle("Доступно обновление " + versionName)
            .setMessage(notes.isEmpty() ? "Обновить XNight сейчас?" : notes)
            .setPositiveButton("Обновить", (d, w) -> downloadAndInstall(url))
            .setNegativeButton("Позже", null)
            .show();
    }

    private void downloadAndInstall(String url) {
        new Thread(() -> {
            try {
                File out = new File(getExternalCacheDir(), "xnight-update.apk");
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(15000); c.setReadTimeout(60000);
                InputStream in = c.getInputStream();
                FileOutputStream fo = new FileOutputStream(out);
                byte[] buf = new byte[8192]; int n;
                while ((n = in.read(buf)) != -1) fo.write(buf, 0, n);
                fo.close(); in.close();
                Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", out);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                runOnUiThread(() -> startActivity(i));
            } catch (Exception ignored) {}
        }).start();
    }
}
