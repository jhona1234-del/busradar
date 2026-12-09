package com.busradar;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public final class Updater {
    public static final int CURRENT_CODE = __VERSION_CODE__;
    public static final String CURRENT_NAME = "__VERSION_NAME__";
    public static final String PREFS = "busradar_prefs";
    public static final String DEFAULT_REPO = "jhona1234-del/busradar";
    public static final String DEFAULT_LAN = "http://192.168.100.179:8000";

    public interface Progress {
        void onProgress(int pct);
    }

    private static volatile boolean busy = false;

    private Updater() {}

    public static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static synchronized boolean tryLock() {
        if (busy) return false;
        busy = true;
        return true;
    }

    public static synchronized void unlock() {
        busy = false;
    }

    public static HttpURLConnection open(String urlStr, int timeoutMs) throws IOException {
        String curUrl = urlStr;
        for (int hop = 0; hop < 6; hop++) {
            URL u = new URL(curUrl);
            HttpURLConnection conn = (HttpURLConnection) u.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", "BusRadar-Updater/" + CURRENT_NAME);
            if (curUrl.contains("api.github.com")) {
                conn.setRequestProperty("Accept", "application/vnd.github+json");
            }
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.length() == 0) {
                    throw new IOException("Redirect sem Location (HTTP " + code + ")");
                }
                curUrl = new URL(u, loc).toString();
                continue;
            }
            if (code >= 400) {
                conn.disconnect();
                throw new IOException("HTTP " + code);
            }
            return conn;
        }
        throw new IOException("Muitos redirecionamentos");
    }

    public static String httpGet(String urlStr, int timeoutMs) throws IOException {
        HttpURLConnection conn = null;
        InputStream is = null;
        try {
            conn = open(urlStr, timeoutMs);
            is = conn.getInputStream();
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) {
                baos.write(buf, 0, n);
            }
            return baos.toString("UTF-8");
        } finally {
            if (is != null) {
                try { is.close(); } catch (Throwable ignored) {}
            }
            if (conn != null) {
                try { conn.disconnect(); } catch (Throwable ignored) {}
            }
        }
    }

    public static JSONObject checkLatest(Context ctx) {
        SharedPreferences p = prefs(ctx);
        JSONObject best = null;
        int bestCode = CURRENT_CODE;

        // a) Rede local
        String lan = p.getString("lan_url", DEFAULT_LAN);
        if (lan != null) {
            lan = lan.trim();
            while (lan.endsWith("/")) {
                lan = lan.substring(0, lan.length() - 1);
            }
        }
        if (lan != null && lan.length() > 0) {
            try {
                String body = httpGet(lan + "/api/version", 2500);
                JSONObject lanJson = new JSONObject(body);
                int code = lanJson.optInt("versionCode", 0);
                if (code > bestCode) {
                    String name = lanJson.optString("versionName", String.valueOf(code));
                    String relPath = lanJson.optString("apkUrl", "/BusRadar.apk");
                    String fullUrl = relPath.startsWith("http") ? relPath : (lan + (relPath.startsWith("/") ? relPath : "/" + relPath));
                    JSONObject cand = new JSONObject();
                    cand.put("versionCode", code);
                    cand.put("versionName", name);
                    cand.put("apkUrl", fullUrl);
                    cand.put("notes", "");
                    cand.put("source", "Rede Local");
                    best = cand;
                    bestCode = code;
                }
            } catch (Throwable e) {
                AppLog.write(ctx, "UPDATER", "Rede local indisponível: " + e.getMessage());
            }
        }

        // b) GitHub Releases
        String repo = p.getString("gh_repo", DEFAULT_REPO);
        if (repo != null) repo = repo.trim();
        if (repo != null && repo.contains("/")) {
            try {
                String relBody = httpGet("https://api.github.com/repos/" + repo + "/releases/latest", 10000);
                JSONObject rel = new JSONObject(relBody);
                JSONArray assets = rel.optJSONArray("assets");
                String apkUrl = null;
                String verJsonUrl = null;
                if (assets != null) {
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject a = assets.optJSONObject(i);
                        if (a == null) continue;
                        String aName = a.optString("name", "");
                        if (aName.toLowerCase().endsWith(".apk") && apkUrl == null) {
                            apkUrl = a.optString("browser_download_url", null);
                        } else if (aName.equalsIgnoreCase("version.json")) {
                            verJsonUrl = a.optString("browser_download_url", null);
                        }
                    }
                }
                int ghCode = 0;
                String ghName = rel.optString("tag_name", "").replaceFirst("^[vV]", "");
                if (verJsonUrl != null && verJsonUrl.length() > 0) {
                    String vBody = httpGet(verJsonUrl, 10000);
                    JSONObject vJson = new JSONObject(vBody);
                    ghCode = vJson.optInt("versionCode", 0);
                    if (vJson.has("versionName")) {
                        ghName = vJson.optString("versionName", ghName);
                    }
                }
                if (apkUrl != null && apkUrl.length() > 0 && ghCode > CURRENT_CODE && ghCode > bestCode) {
                    JSONObject cand = new JSONObject();
                    cand.put("versionCode", ghCode);
                    cand.put("versionName", ghName);
                    cand.put("apkUrl", apkUrl);
                    cand.put("notes", rel.optString("body", ""));
                    cand.put("source", "GitHub");
                    best = cand;
                    bestCode = ghCode;
                }
            } catch (Throwable e) {
                AppLog.write(ctx, "UPDATER", "GitHub check falhou: " + e.getMessage());
            }
        }

        if (best != null) {
            AppLog.write(ctx, "UPDATER", "Atualização encontrada (" + best.optString("source") + "): v" + best.optString("versionName") + " (Build " + best.optInt("versionCode") + ")");
        } else {
            AppLog.write(ctx, "UPDATER", "Nenhuma versão mais nova que v" + CURRENT_NAME + " (Build " + CURRENT_CODE + ").");
        }
        return best;
    }

    public static File download(Context ctx, String apkUrl, Progress cb) throws IOException {
        File cacheDir = ctx.getCacheDir();
        File partFile = new File(cacheDir, "BusRadar_update.part");
        File finalFile = new File(cacheDir, "BusRadar_update.apk");
        if (partFile.exists()) partFile.delete();

        HttpURLConnection conn = null;
        InputStream is = null;
        FileOutputStream fos = null;
        try {
            AppLog.write(ctx, "UPDATER", "Baixando APK de: " + apkUrl);
            conn = open(apkUrl, 25000);
            int totalLen = conn.getContentLength();
            is = conn.getInputStream();
            fos = new FileOutputStream(partFile);
            byte[] buf = new byte[16384];
            int n;
            long downloaded = 0;
            int lastPct = -1;
            while ((n = is.read(buf)) != -1) {
                fos.write(buf, 0, n);
                downloaded += n;
                if (cb != null && totalLen > 0) {
                    int pct = (int) ((downloaded * 100L) / totalLen);
                    if (pct != lastPct && (pct % 5 == 0 || pct == 100)) {
                        lastPct = pct;
                        cb.onProgress(pct);
                    }
                }
            }
            fos.flush();
            fos.close();
            fos = null;
            is.close();
            is = null;
            conn.disconnect();
            conn = null;

            if (finalFile.exists()) {
                finalFile.delete();
            }
            if (!partFile.renameTo(finalFile)) {
                throw new IOException("Falha ao renomear arquivo baixado");
            }
            if (!finalFile.exists() || finalFile.length() < 50000L) {
                throw new IOException("APK baixado inválido ou incompleto");
            }

            PackageManager pm = ctx.getPackageManager();
            PackageInfo info = pm.getPackageArchiveInfo(finalFile.getAbsolutePath(), 0);
            if (info == null || !ctx.getPackageName().equals(info.packageName)) {
                throw new IOException("APK inválido ou não é mais novo");
            }
            long verCode = (Build.VERSION.SDK_INT >= 28) ? info.getLongVersionCode() : (long) info.versionCode;
            if (verCode <= (long) CURRENT_CODE) {
                throw new IOException("APK inválido ou não é mais novo");
            }
            AppLog.write(ctx, "UPDATER", "APK validado: " + info.versionName + " (Build " + verCode + ", " + finalFile.length() + " bytes)");
            return finalFile;
        } finally {
            if (fos != null) {
                try { fos.close(); } catch (Throwable ignored) {}
            }
            if (is != null) {
                try { is.close(); } catch (Throwable ignored) {}
            }
            if (conn != null) {
                try { conn.disconnect(); } catch (Throwable ignored) {}
            }
        }
    }

    public static boolean canInstall(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return true;
        return ctx.getPackageManager().canRequestPackageInstalls();
    }

    public static void installSilently(Context ctx, File apk) throws IOException {
        PackageInstaller pi = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        params.setSize(apk.length());

        int sessionId = pi.createSession(params);
        PackageInstaller.Session session = null;
        try {
            session = pi.openSession(sessionId);
            OutputStream sos = session.openWrite("busradar_update", 0, apk.length());
            FileInputStream fis = new FileInputStream(apk);
            byte[] buf = new byte[16384];
            int n;
            while ((n = fis.read(buf)) > 0) {
                sos.write(buf, 0, n);
            }
            session.fsync(sos);
            fis.close();
            sos.close();

            Intent cbIntent = new Intent(ctx, InstallReceiver.class);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 31) {
                flags |= PendingIntent.FLAG_MUTABLE;
            }
            PendingIntent sender = PendingIntent.getBroadcast(ctx, sessionId, cbIntent, flags);
            session.commit(sender.getIntentSender());
            AppLog.write(ctx, "UPDATER", "Sessão de instalação enviada (id " + sessionId + ")");
        } catch (Throwable t) {
            if (session != null) {
                try { session.abandon(); } catch (Throwable ignored) {}
            }
            if (t instanceof IOException) throw (IOException) t;
            throw new IOException(t.getMessage(), t);
        } finally {
            if (session != null) {
                try { session.close(); } catch (Throwable ignored) {}
            }
        }
    }
}
