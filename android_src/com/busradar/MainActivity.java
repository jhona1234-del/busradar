package com.busradar;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity implements LocationListener {
    private static final String VIRTUAL_HOST = "appassets.busradar.local";
    private static final String START_URL = "https://" + VIRTUAL_HOST + "/index.html";

    private WebView webView;
    private LocationManager locationManager;
    private final ExecutorService executor = Executors.newFixedThreadPool(4);
    private static final int PERM_LOC_CODE = 100;
    private static final int PERM_NOTIF_CODE = 101;
    private static final int SAVE_LOG_REQ = 202;

    private String pendingLogToSave = null;
    private volatile boolean pendingOtaReload = false;

    private void sendJs(final String js) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript(js, null);
                }
            }
        });
    }

    public void log(String tag, String msg) {
        AppLog.write(this, tag, msg);
    }

    private String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        return "application/octet-stream";
    }

    private String guessEncoding(String mime) {
        if (mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json") || mime.contains("svg")) {
            return "UTF-8";
        }
        return null;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);

        log("SYSTEM", "BusRadar v" + WebUpdater.getEffectiveVersionName(this)
            + " (shell v__VERSION_NAME__) iniciando no Android " + Build.VERSION.RELEASE + " (SDK " + Build.VERSION.SDK_INT + ")");
        BusNotifier.ensureChannel(this);

        if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            log("PERM", "Solicitando permissoes de localizacao...");
            requestPermissions(new String[]{
                android.Manifest.permission.ACCESS_FINE_LOCATION,
                android.Manifest.permission.ACCESS_COARSE_LOCATION
            }, PERM_LOC_CODE);
        }

        webView = new WebView(this);
        webView.setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                callback.invoke(origin, true, false);
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                String lvl = cm.messageLevel() != null ? cm.messageLevel().name() : "LOG";
                String src = cm.sourceId() != null ? cm.sourceId() : "app";
                if (src.contains("/")) src = src.substring(src.lastIndexOf("/") + 1);
                log("JS_" + lvl, cm.message() + " (" + src + ":" + cm.lineNumber() + ")");
                return true;
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                try {
                    Uri u = request.getUrl();
                    if (u != null && VIRTUAL_HOST.equalsIgnoreCase(u.getHost())) {
                        String path = u.getPath();
                        if (path == null || path.length() == 0 || "/".equals(path)) {
                            path = "index.html";
                        } else if (path.startsWith("/")) {
                            path = path.substring(1);
                        }
                        InputStream is = WebUpdater.openAsset(MainActivity.this, path);
                        String mime = guessMimeType(path);
                        String enc = guessEncoding(mime);
                        Map<String, String> headers = new HashMap<String, String>();
                        headers.put("Cache-Control", "no-store, no-cache, must-revalidate");
                        return new WebResourceResponse(mime, enc, 200, "OK", headers, is);
                    }
                } catch (Throwable t) {
                    log("WEBVIEW_ERR", "Asset ausente: " + t.getMessage());
                }
                return null;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                log("WEBVIEW", "Iniciando carregamento: " + url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                log("WEBVIEW", "Pagina carregada com sucesso: " + url);
                startLocationUpdates();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.getUrl() != null) {
                    log("WEBVIEW_ERR", "Falha de recurso: " + request.getUrl().toString());
                }
            }
        });

        log("WEBVIEW", "Carregando " + START_URL);
        webView.loadUrl(START_URL);
        setContentView(webView);

        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        startLocationUpdates();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pendingOtaReload && webView != null) {
            pendingOtaReload = false;
            log("OTA", "Aplicando pacote OTA pendente ao retomar app...");
            webView.clearCache(true);
            webView.loadUrl(START_URL);
            return;
        }
        sendJs("if (window.onAppResume) { window.onAppResume(); }");
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == SAVE_LOG_REQ && resultCode == RESULT_OK && data != null && data.getData() != null) {
            final Uri uri = data.getData();
            final String txt = pendingLogToSave != null ? pendingLogToSave : "";
            pendingLogToSave = null;
            executor.submit(new Runnable() {
                @Override
                public void run() {
                    try {
                        OutputStream os = getContentResolver().openOutputStream(uri);
                        if (os != null) {
                            os.write(txt.getBytes("UTF-8"));
                            os.flush();
                            os.close();
                            log("LOG", "Arquivo .log salvo em local selecionado pelo usuario.");
                            sendJs("if (window.onNativeLogSaved) { window.onNativeLogSaved(true); }");
                            return;
                        }
                    } catch (Exception e) {
                        log("LOG_ERR", "Erro ao gravar .log: " + e.getMessage());
                    }
                    sendJs("if (window.onNativeLogSaved) { window.onNativeLogSaved(false); }");
                }
            });
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == PERM_LOC_CODE) {
            boolean granted = (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED);
            log("PERM", "Permissao localizacao: " + (granted ? "CONCEDIDA" : "NEGADA"));
            if (granted) {
                startLocationUpdates();
            }
        } else if (requestCode == PERM_NOTIF_CODE) {
            boolean granted = (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED);
            log("PERM", "Permissao notificacoes: " + (granted ? "CONCEDIDA" : "NEGADA"));
            sendJs("if (window.onNotificationPermissionResult) { window.onNotificationPermissionResult(" + granted + "); }");
        }
    }

    public void startLocationUpdates() {
        if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        try {
            if (locationManager != null) {
                Location lastGps = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                Location lastNet = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                Location best = null;
                if (lastGps != null && lastNet != null) {
                    best = (lastGps.getTime() >= lastNet.getTime()) ? lastGps : lastNet;
                } else {
                    best = (lastGps != null) ? lastGps : lastNet;
                }
                if (best != null) {
                    sendLocationToJs(best.getLatitude(), best.getLongitude());
                }
                if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 3000, 5, this);
                }
                if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                    locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 3000, 5, this);
                }
            }
        } catch (Exception e) {
            log("GPS_ERR", "Erro ao iniciar LocationManager: " + e.getMessage());
        }
    }

    public void sendLocationToJs(final double lat, final double lng) {
        sendJs("if (window.onNativeGpsLocation) { window.onNativeGpsLocation(" + lat + ", " + lng + "); }");
    }

    @Override
    public void onLocationChanged(Location location) {
        if (location != null) {
            sendLocationToJs(location.getLatitude(), location.getLongitude());
        }
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    @Override
    public void onProviderEnabled(String provider) {}

    @Override
    public void onProviderDisabled(String provider) {}

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    public class AndroidBridge {
        @JavascriptInterface
        public int getAppVersionCode() {
            return WebUpdater.getEffectiveVersionCode(MainActivity.this);
        }

        @JavascriptInterface
        public String getAppVersionName() {
            return WebUpdater.getEffectiveVersionName(MainActivity.this);
        }

        @JavascriptInterface
        public int getShellVersionCode() {
            return WebUpdater.SHELL_VERSION_CODE;
        }

        @JavascriptInterface
        public String getUpdatePrefs() {
            try {
                SharedPreferences p = WebUpdater.prefs(MainActivity.this);
                JSONObject o = new JSONObject();
                o.put("autoUpdate", p.getBoolean("auto_update", true));
                o.put("ghRepo", p.getString("gh_repo", WebUpdater.DEFAULT_REPO));
                o.put("justUpdated", p.getString("just_updated", ""));
                o.put("lastError", p.getString("last_error", ""));
                o.put("pendingOtaReload", pendingOtaReload);
                o.put("otaMode", true);
                return o.toString();
            } catch (Throwable t) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void setUpdatePref(String key, String value) {
            try {
                SharedPreferences.Editor ed = WebUpdater.prefs(MainActivity.this).edit();
                if ("auto_update".equals(key)) {
                    ed.putBoolean("auto_update", "true".equals(value));
                } else if ("gh_repo".equals(key)) {
                    ed.putString("gh_repo", value == null ? "" : value.trim());
                } else if ("just_updated_ack".equals(key)) {
                    ed.remove("just_updated");
                } else if ("clear_error".equals(key)) {
                    ed.remove("last_error");
                }
                ed.apply();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public void checkForUpdates(final boolean autoDownload) {
            executor.submit(new Runnable() {
                @Override
                public void run() {
                    JSONObject u = WebUpdater.checkLatest(MainActivity.this);
                    sendJs("if (window.onNativeUpdateCheck) { window.onNativeUpdateCheck("
                        + (u == null ? "null" : JSONObject.quote(u.toString())) + "); }");
                    if (u != null && autoDownload && !u.optBoolean("needsApkUpdate", false)
                            && WebUpdater.prefs(MainActivity.this).getBoolean("auto_update", true)) {
                        applyOtaInternal(u, false);
                    }
                }
            });
        }

        @JavascriptInterface
        public void applyOtaUpdate(final String infoJson, final boolean reloadNow) {
            executor.submit(new Runnable() {
                @Override
                public void run() {
                    try {
                        JSONObject info = new JSONObject(infoJson);
                        applyOtaInternal(info, reloadNow);
                    } catch (Throwable t) {
                        String msg = "Erro ao atualizar: " + t.getMessage();
                        sendJs("if (window.onNativeUpdateStatus) { window.onNativeUpdateStatus(false, " + JSONObject.quote(msg) + "); }");
                    }
                }
            });
        }

        private void applyOtaInternal(final JSONObject info, final boolean reloadNow) {
            if (!WebUpdater.tryLock()) return;
            try {
                WebUpdater.downloadAndApply(MainActivity.this, info, new WebUpdater.Progress() {
                    @Override
                    public void onProgress(int pct) {
                        sendJs("if (window.onNativeUpdateProgress) { window.onNativeUpdateProgress(" + pct + "); }");
                    }
                });
                final String verName = info.optString("versionName", "");
                if (reloadNow) {
                    pendingOtaReload = false;
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (webView != null) {
                                webView.clearCache(true);
                                webView.loadUrl(START_URL);
                            }
                        }
                    });
                } else {
                    pendingOtaReload = true;
                    sendJs("if (window.onNativeUpdateReady) { window.onNativeUpdateReady(" + JSONObject.quote(verName) + "); }");
                }
            } catch (Throwable t) {
                WebUpdater.prefs(MainActivity.this).edit().putString("last_error", String.valueOf(t.getMessage())).apply();
                String msg = "Falha na atualizacao OTA: " + t.getMessage();
                log("OTA_ERR", msg);
                sendJs("if (window.onNativeUpdateStatus) { window.onNativeUpdateStatus(false, " + JSONObject.quote(msg) + "); }");
            } finally {
                WebUpdater.unlock();
            }
        }

        @JavascriptInterface
        public void reloadApp() {
            pendingOtaReload = false;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (webView != null) {
                        webView.clearCache(true);
                        webView.loadUrl(START_URL);
                    }
                }
            });
        }

        @JavascriptInterface
        public void openExternalUrl(final String urlStr) {
            if (urlStr == null || !urlStr.startsWith("https://")) return;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(urlStr));
                        startActivity(i);
                    } catch (Throwable t) {
                        log("URL_ERR", "Erro ao abrir link: " + t.getMessage());
                    }
                }
            });
        }

        @JavascriptInterface
        public boolean hasNotificationPermission() {
            return BusNotifier.hasPermission(MainActivity.this);
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            if (Build.VERSION.SDK_INT >= 33 && !BusNotifier.hasPermission(MainActivity.this)) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, PERM_NOTIF_CODE);
                    }
                });
            }
        }

        @JavascriptInterface
        public boolean showNotification(int id, String title, String body) {
            return BusNotifier.showAlert(MainActivity.this, id, title, body);
        }

        @JavascriptInterface
        public void cancelNotification(int id) {
            BusNotifier.cancel(MainActivity.this, id);
        }

        @JavascriptInterface
        public String readNativeLog() {
            return AppLog.readTail(MainActivity.this, 300000);
        }

        @JavascriptInterface
        public void shareLog(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        String body = text != null ? text : "";
                        if (body.length() > 400000) {
                            body = body.substring(body.length() - 400000);
                        }
                        Intent i = new Intent(Intent.ACTION_SEND);
                        i.setType("text/plain");
                        i.putExtra(Intent.EXTRA_SUBJECT, "BusRadar log");
                        i.putExtra(Intent.EXTRA_TEXT, body);
                        startActivity(Intent.createChooser(i, "Compartilhar log"));
                    } catch (Throwable t) {
                        log("LOG_ERR", "Erro ao compartilhar log: " + t.getMessage());
                    }
                }
            });
        }

        @JavascriptInterface
        public void saveLogWithPicker(final String logText) {
            pendingLogToSave = logText != null ? logText : "";
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        String dateTag = new SimpleDateFormat("yyyy-MM-dd_HHmm", Locale.US).format(new Date());
                        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                        intent.addCategory(Intent.CATEGORY_OPENABLE);
                        intent.setType("text/plain");
                        intent.putExtra(Intent.EXTRA_TITLE, "BusRadar_" + dateTag + ".log");
                        startActivityForResult(intent, SAVE_LOG_REQ);
                    } catch (Exception e) {
                        log("LOG_ERR", "Erro ao abrir seletor de log: " + e.getMessage());
                    }
                }
            });
        }

        @JavascriptInterface
        public void log(String tag, String msg) {
            MainActivity.this.log(tag, msg);
        }

        @JavascriptInterface
        public String getLogFilePath() {
            List<File> files = AppLog.targets(MainActivity.this);
            if (files.size() > 0) {
                return files.get(files.size() - 1).getAbsolutePath();
            }
            return "";
        }

        @JavascriptInterface
        public void requestGpsLocation() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    startLocationUpdates();
                }
            });
        }

        @JavascriptInterface
        public void httpGetAsync(final String reqId, final String urlStr) {
            executor.submit(new Runnable() {
                @Override
                public void run() {
                    int code = -1;
                    String body = "";
                    try {
                        URL u = new URL(urlStr);
                        HttpURLConnection conn = (HttpURLConnection) u.openConnection();
                        conn.setConnectTimeout(8000);
                        conn.setReadTimeout(8000);
                        conn.setRequestMethod("GET");
                        conn.setRequestProperty("User-Agent", "BusRadar-Mobile/2.7");
                        code = conn.getResponseCode();
                        InputStream is = (code >= 200 && code < 400) ? conn.getInputStream() : conn.getErrorStream();
                        if (is != null) {
                            BufferedReader br = new BufferedReader(new InputStreamReader(is, "UTF-8"));
                            StringBuilder sb = new StringBuilder();
                            String line;
                            while ((line = br.readLine()) != null) {
                                sb.append(line).append("\n");
                            }
                            br.close();
                            body = sb.toString();
                        }
                    } catch (Exception e) {
                        body = "{\"error\":\"" + e.getMessage() + "\"}";
                    }

                    try {
                        final int fCode = code;
                        final String b64 = Base64.encodeToString(body.getBytes("UTF-8"), Base64.NO_WRAP);
                        sendJs("if (window.onNativeHttpResponse) { window.onNativeHttpResponse('" + reqId + "', " + fCode + ", '" + b64 + "'); }");
                    } catch (Exception ignored) {}
                }
            });
        }
    }
}
