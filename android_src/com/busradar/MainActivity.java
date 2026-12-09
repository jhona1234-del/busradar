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
import android.provider.Settings;
import android.util.Base64;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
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
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity implements LocationListener {
    private static MainActivity currentInstance = null;
    public static volatile boolean isInForeground = false;
    public static volatile File pendingUpdateApk = null;

    private WebView webView;
    private LocationManager locationManager;
    private final ExecutorService executor = Executors.newFixedThreadPool(4);
    private static final int PERM_CODE = 100;
    private static final int SAVE_LOG_REQ = 202;
    private String pendingLogToSave = null;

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

    public static void notifyUpdateResult(final boolean ok, final String message) {
        final MainActivity act = currentInstance;
        if (act != null) {
            act.log("UPDATER", (ok ? "OK: " : "ERR: ") + message);
            String safeMsg = message == null ? "" : message.replace("'", "\\'").replace("\n", " ");
            act.sendJs("if (window.onNativeUpdateStatus) { window.onNativeUpdateStatus(" + ok + ", '" + safeMsg + "'); }");
        }
    }

    public void log(String tag, String msg) {
        AppLog.write(this, tag, msg);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        currentInstance = this;
        requestWindowFeature(Window.FEATURE_NO_TITLE);

        log("SYSTEM", "BusRadar v__VERSION_NAME__ iniciando no Android " + Build.VERSION.RELEASE + " (SDK " + Build.VERSION.SDK_INT + ")");
        UpdateJobService.schedule(this);

        if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            log("PERM", "Solicitando permissoes de localizacao...");
            requestPermissions(new String[]{
                android.Manifest.permission.ACCESS_FINE_LOCATION,
                android.Manifest.permission.ACCESS_COARSE_LOCATION
            }, PERM_CODE);
        } else {
            log("PERM", "Permissao de localizacao ja concedida.");
        }

        webView = new WebView(this);
        webView.setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setRenderPriority(WebSettings.RenderPriority.HIGH);
        settings.setEnableSmoothTransition(true);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                log("GEO", "Geolocalizacao solicitada por: " + origin);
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
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                log("WEBVIEW", "Iniciando carregamento: " + url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                log("WEBVIEW", "Pagina carregada com sucesso: " + url);
                startLocationUpdates();
            }

            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                log("WEBVIEW_ERR", "Erro (" + errorCode + "): " + description + " na URL: " + failingUrl);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.getUrl() != null) {
                    log("WEBVIEW_ERR", "Falha de recurso: " + request.getUrl().toString());
                }
            }
        });

        log("WEBVIEW", "Carregando file:///android_asset/index.html");
        webView.loadUrl("file:///android_asset/index.html");
        setContentView(webView);

        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        startLocationUpdates();
    }

    @Override
    protected void onResume() {
        super.onResume();
        isInForeground = true;
        sendJs("if (window.onAppResume) { window.onAppResume(); }");
    }

    @Override
    protected void onStop() {
        super.onStop();
        isInForeground = false;
        final File pending = pendingUpdateApk;
        if (pending != null && pending.exists()
                && Updater.prefs(this).getBoolean("auto_update", true)
                && Updater.canInstall(this)) {
            pendingUpdateApk = null;
            executor.submit(new Runnable() {
                @Override
                public void run() {
                    try {
                        Updater.installSilently(getApplicationContext(), pending);
                    } catch (Throwable t) {
                        AppLog.write(getApplicationContext(), "UPDATER", "Erro ao instalar em background: " + t.getMessage());
                        Updater.prefs(getApplicationContext()).edit().putString("last_error", String.valueOf(t.getMessage())).apply();
                    }
                }
            });
        }
    }

    @Override
    protected void onDestroy() {
        if (currentInstance == this) {
            currentInstance = null;
        }
        super.onDestroy();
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
        if (requestCode == PERM_CODE) {
            boolean granted = (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED);
            log("PERM", "Resultado da permissao: " + (granted ? "CONCEDIDA" : "NEGADA"));
            if (granted) {
                startLocationUpdates();
            }
        }
    }

    public void startLocationUpdates() {
        if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            log("GPS", "Aviso: Sem permissao de localizacao ainda.");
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
                    log("GPS", "Localizacao rapida em cache encontrada: " + best.getLatitude() + ", " + best.getLongitude());
                    sendLocationToJs(best.getLatitude(), best.getLongitude());
                }

                if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    log("GPS", "Assinando provedor GPS...");
                    locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 3000, 5, this);
                }
                if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                    log("GPS", "Assinando provedor REDE...");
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
            log("GPS_UPDATE", "Coordenadas: " + location.getLatitude() + ", " + location.getLongitude() + " (precisao: " + location.getAccuracy() + "m)");
            sendLocationToJs(location.getLatitude(), location.getLongitude());
        }
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    @Override
    public void onProviderEnabled(String provider) {
        log("GPS", "Provedor ativado: " + provider);
    }

    @Override
    public void onProviderDisabled(String provider) {
        log("GPS", "Provedor desativado: " + provider);
    }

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
            return __VERSION_CODE__;
        }

        @JavascriptInterface
        public String getAppVersionName() {
            return "__VERSION_NAME__";
        }

        @JavascriptInterface
        public String getUpdatePrefs() {
            try {
                SharedPreferences p = Updater.prefs(MainActivity.this);
                JSONObject o = new JSONObject();
                o.put("autoUpdate", p.getBoolean("auto_update", true));
                o.put("lanUrl", p.getString("lan_url", Updater.DEFAULT_LAN));
                o.put("ghRepo", p.getString("gh_repo", Updater.DEFAULT_REPO));
                o.put("canInstall", Updater.canInstall(MainActivity.this));
                o.put("pendingManualInstall", p.getBoolean("pending_manual_install", false));
                o.put("justUpdated", p.getString("just_updated", ""));
                o.put("lastError", p.getString("last_error", ""));
                return o.toString();
            } catch (Throwable t) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void setUpdatePref(String key, String value) {
            try {
                SharedPreferences.Editor ed = Updater.prefs(MainActivity.this).edit();
                if ("auto_update".equals(key)) {
                    boolean enabled = "true".equals(value);
                    ed.putBoolean("auto_update", enabled);
                    ed.apply();
                    if (enabled) {
                        UpdateJobService.schedule(MainActivity.this);
                    }
                    return;
                } else if ("lan_url".equals(key)) {
                    ed.putString("lan_url", value == null ? "" : value.trim());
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
                    JSONObject u = Updater.checkLatest(MainActivity.this);
                    sendJs("if (window.onNativeUpdateCheck) { window.onNativeUpdateCheck(" + (u == null ? "null" : JSONObject.quote(u.toString())) + "); }");
                    if (u != null && autoDownload && Updater.prefs(MainActivity.this).getBoolean("auto_update", true)) {
                        if (!Updater.tryLock()) return;
                        try {
                            File f = Updater.download(MainActivity.this, u.getString("apkUrl"), new Updater.Progress() {
                                @Override
                                public void onProgress(int pct) {
                                    sendJs("if (window.onNativeUpdateProgress) { window.onNativeUpdateProgress(" + pct + "); }");
                                }
                            });
                            pendingUpdateApk = f;
                            String verName = u.optString("versionName", "");
                            sendJs("if (window.onNativeUpdateReady) { window.onNativeUpdateReady(" + JSONObject.quote(verName) + "); }");
                            if (!isInForeground && Updater.canInstall(MainActivity.this)) {
                                pendingUpdateApk = null;
                                Updater.installSilently(getApplicationContext(), f);
                            }
                        } catch (Throwable t) {
                            notifyUpdateResult(false, "Falha no download: " + t.getMessage());
                        } finally {
                            Updater.unlock();
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public void installUpdateNow(final String apkUrl) {
            executor.submit(new Runnable() {
                @Override
                public void run() {
                    if (!Updater.canInstall(MainActivity.this)) {
                        openInstallPermissionSettings();
                        notifyUpdateResult(false, "PERMISSION_REQUIRED");
                        return;
                    }
                    if (!Updater.tryLock()) {
                        notifyUpdateResult(false, "Download já em andamento...");
                        return;
                    }
                    try {
                        File file = pendingUpdateApk;
                        if (file == null || !file.exists() || file.length() < 50000L) {
                            file = Updater.download(MainActivity.this, apkUrl, new Updater.Progress() {
                                @Override
                                public void onProgress(int pct) {
                                    sendJs("if (window.onNativeUpdateProgress) { window.onNativeUpdateProgress(" + pct + "); }");
                                }
                            });
                        }
                        pendingUpdateApk = null;
                        Updater.installSilently(MainActivity.this, file);
                    } catch (Throwable t) {
                        notifyUpdateResult(false, "Erro ao instalar: " + t.getMessage());
                    } finally {
                        Updater.unlock();
                    }
                }
            });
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
        public boolean canInstallPackages() {
            return Updater.canInstall(MainActivity.this);
        }

        @JavascriptInterface
        public void openInstallPermissionSettings() {
            if (Build.VERSION.SDK_INT >= 26) {
                Intent i = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName())
                );
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            }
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
                        conn.setRequestProperty("User-Agent", "BusRadar-Mobile/1.6");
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
