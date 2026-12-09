package com.busradar;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

public final class WebUpdater {
    public static final String PREFS = "busradar_ota";
    public static final String DEFAULT_REPO = "jhona1234-del/busradar";
    public static final int SHELL_VERSION_CODE = __VERSION_CODE__;
    public static final String SHELL_VERSION_NAME = "__VERSION_NAME__";

    private static final AtomicBoolean BUSY = new AtomicBoolean(false);

    public interface Progress {
        void onProgress(int pct);
    }

    private WebUpdater() {}

    public static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static boolean tryLock() {
        return BUSY.compareAndSet(false, true);
    }

    public static void unlock() {
        BUSY.set(false);
    }

    public static File activeDir(Context ctx) {
        return new File(new File(ctx.getFilesDir(), "web_bundle"), "active");
    }

    public static int getEffectiveVersionCode(Context ctx) {
        SharedPreferences p = prefs(ctx);
        int otaCode = p.getInt("bundle_version_code", 0);
        if (otaCode > SHELL_VERSION_CODE && new File(activeDir(ctx), "index.html").exists()) {
            return otaCode;
        }
        return SHELL_VERSION_CODE;
    }

    public static String getEffectiveVersionName(Context ctx) {
        SharedPreferences p = prefs(ctx);
        int otaCode = p.getInt("bundle_version_code", 0);
        String otaName = p.getString("bundle_version_name", "");
        if (otaCode > SHELL_VERSION_CODE && otaName.length() > 0 && new File(activeDir(ctx), "index.html").exists()) {
            return otaName;
        }
        return SHELL_VERSION_NAME;
    }

    public static InputStream openAsset(Context ctx, String relPath) throws IOException {
        if (relPath == null || relPath.length() == 0) relPath = "index.html";
        if (relPath.contains("..") || relPath.contains("\\") || relPath.startsWith("/")) {
            throw new IOException("Invalid asset path");
        }
        SharedPreferences p = prefs(ctx);
        int otaCode = p.getInt("bundle_version_code", 0);
        if (otaCode >= SHELL_VERSION_CODE) {
            File active = activeDir(ctx);
            File candidate = new File(active, relPath);
            String baseCanonical = active.getCanonicalPath();
            String fileCanonical = candidate.getCanonicalPath();
            if (fileCanonical.startsWith(baseCanonical + File.separator) && candidate.isFile() && candidate.length() > 0) {
                return new FileInputStream(candidate);
            }
        }
        return ctx.getAssets().open(relPath);
    }

    private static HttpURLConnection openHttps(String urlStr, int timeoutMs) throws IOException {
        String current = urlStr;
        for (int hops = 0; hops < 6; hops++) {
            URL u = new URL(current);
            if (!"https".equalsIgnoreCase(u.getProtocol())) {
                throw new IOException("Somente HTTPS permitido para OTA");
            }
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(timeoutMs);
            c.setReadTimeout(timeoutMs);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", "BusRadar/" + SHELL_VERSION_NAME);
            c.setRequestProperty("Accept", "application/vnd.github+json, application/json, */*");
            int code = c.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null || loc.length() == 0) {
                    throw new IOException("Redirect sem Location");
                }
                current = new URL(u, loc).toString();
                continue;
            }
            return c;
        }
        throw new IOException("Muitos redirecionamentos");
    }

    private static String httpsGet(String urlStr, int timeoutMs) throws IOException {
        HttpURLConnection c = openHttps(urlStr, timeoutMs);
        try {
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new IOException("HTTP " + code);
            }
            BufferedReader br = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) {
                sb.append(line).append("\n");
            }
            br.close();
            return sb.toString();
        } finally {
            c.disconnect();
        }
    }

    public static JSONObject checkLatest(Context ctx) {
        SharedPreferences p = prefs(ctx);
        String repo = p.getString("gh_repo", DEFAULT_REPO).trim();
        if (repo.length() == 0) repo = DEFAULT_REPO;
        int currentCode = getEffectiveVersionCode(ctx);

        try {
            String relTxt = httpsGet("https://api.github.com/repos/" + repo + "/releases/latest", 8000);
            JSONObject rel = new JSONObject(relTxt);
            String notes = rel.optString("body", "");
            String releaseUrl = rel.optString("html_url", "https://github.com/" + repo + "/releases/latest");
            JSONArray assets = rel.optJSONArray("assets");
            String verUrl = null;
            String bundleUrl = null;

            if (assets != null) {
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject a = assets.getJSONObject(i);
                    String name = a.optString("name", "");
                    String dl = a.optString("browser_download_url", "");
                    if ("version.json".equals(name)) {
                        verUrl = dl;
                    } else if ("web-bundle.zip".equals(name)) {
                        bundleUrl = dl;
                    }
                }
            }

            if (verUrl == null) {
                return null;
            }

            JSONObject v = new JSONObject(httpsGet(verUrl, 8000));
            int remoteCode = v.optInt("versionCode", 0);
            String remoteName = v.optString("versionName", "");
            int minShellCode = v.optInt("minShellCode", 0);
            String bundleSha = v.optString("bundleSha256", "");

            if (remoteCode > currentCode) {
                JSONObject res = new JSONObject();
                res.put("versionCode", remoteCode);
                res.put("versionName", remoteName);
                res.put("minShellCode", minShellCode);
                res.put("needsApkUpdate", (minShellCode > SHELL_VERSION_CODE) || (bundleUrl == null));
                res.put("bundleUrl", bundleUrl != null ? bundleUrl : "");
                res.put("bundleSha256", bundleSha);
                res.put("releaseUrl", releaseUrl);
                res.put("notes", notes);
                res.put("source", "GitHub");
                AppLog.write(ctx, "OTA", "Nova versao encontrada: v" + remoteName + " (Build " + remoteCode + ")");
                return res;
            }
        } catch (Throwable t) {
            AppLog.write(ctx, "OTA", "Verificacao GitHub falhou: " + t.getMessage());
        }
        return null;
    }

    private static boolean isAllowedWebFile(String name) {
        String lower = name.toLowerCase(Locale.US);
        return lower.endsWith(".html")
            || lower.endsWith(".js")
            || lower.endsWith(".css")
            || lower.endsWith(".json")
            || lower.endsWith(".png")
            || lower.endsWith(".ico")
            || lower.endsWith(".svg")
            || lower.endsWith(".webmanifest");
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (int i = 0; i < children.length; i++) {
                    deleteRecursive(children[i]);
                }
            }
        }
        f.delete();
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (int i = 0; i < bytes.length; i++) {
            sb.append(String.format(Locale.US, "%02x", bytes[i] & 0xff));
        }
        return sb.toString();
    }

    public static void downloadAndApply(Context ctx, JSONObject info, Progress cb) throws Exception {
        String bundleUrl = info.optString("bundleUrl", "");
        String expectedSha = info.optString("bundleSha256", "").trim().toLowerCase(Locale.US);
        int remoteCode = info.optInt("versionCode", 0);
        String remoteName = info.optString("versionName", "");

        if (bundleUrl.length() == 0) {
            throw new IOException("Pacote web-bundle.zip ausente na release.");
        }

        File root = new File(ctx.getFilesDir(), "web_bundle");
        if (!root.exists()) root.mkdirs();
        File zipFile = new File(root, "download.zip");
        File staging = new File(root, "staging");
        File active = activeDir(ctx);
        File backup = new File(root, "backup");

        // 1. Download web-bundle.zip via HTTPS e calcula SHA-256
        HttpURLConnection c = openHttps(bundleUrl, 20000);
        String actualSha;
        try {
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new IOException("Erro HTTP ao baixar OTA: " + code);
            }
            long total = c.getContentLengthLong();
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            InputStream is = new BufferedInputStream(c.getInputStream());
            FileOutputStream fos = new FileOutputStream(zipFile);
            try {
                byte[] buf = new byte[16384];
                long done = 0L;
                int n;
                int lastPct = -1;
                while ((n = is.read(buf)) > 0) {
                    fos.write(buf, 0, n);
                    md.update(buf, 0, n);
                    done += n;
                    if (cb != null && total > 0L) {
                        int pct = (int) Math.min(90L, (done * 90L) / total);
                        if (pct != lastPct) {
                            lastPct = pct;
                            cb.onProgress(pct);
                        }
                    }
                }
                fos.flush();
            } finally {
                fos.close();
                is.close();
            }
            actualSha = toHex(md.digest());
        } finally {
            c.disconnect();
        }

        if (expectedSha.length() == 64 && !expectedSha.equals(actualSha)) {
            zipFile.delete();
            throw new IOException("Falha de integridade SHA-256 no pacote OTA.");
        }

        // 2. Extracao segura com protecao contra zip-slip e extensoes permitidas
        deleteRecursive(staging);
        staging.mkdirs();
        String stagingCanonical = staging.getCanonicalPath();
        ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)));
        try {
            ZipEntry entry;
            byte[] buf = new byte[16384];
            while ((entry = zis.getNextEntry()) != null) {
                if (entry.isDirectory()) {
                    zis.closeEntry();
                    continue;
                }
                String entryName = entry.getName().replace("\\", "/");
                while (entryName.startsWith("/")) entryName = entryName.substring(1);
                if (entryName.contains("..") || !isAllowedWebFile(entryName)) {
                    zis.closeEntry();
                    continue;
                }
                File outFile = new File(staging, entryName);
                String outCanonical = outFile.getCanonicalPath();
                if (!outCanonical.startsWith(stagingCanonical + File.separator)) {
                    zis.closeEntry();
                    continue;
                }
                File parent = outFile.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                FileOutputStream out = new FileOutputStream(outFile);
                try {
                    int n;
                    while ((n = zis.read(buf)) > 0) {
                        out.write(buf, 0, n);
                    }
                } finally {
                    out.close();
                }
                zis.closeEntry();
            }
        } finally {
            zis.close();
            zipFile.delete();
        }

        // 3. Validacao minima do pacote extraido
        File idx = new File(staging, "index.html");
        File appJs = new File(staging, "app.js");
        if (!idx.isFile() || idx.length() < 1000L || !appJs.isFile() || appJs.length() < 1000L) {
            deleteRecursive(staging);
            throw new IOException("Pacote OTA incompleto (index.html ou app.js invalido).");
        }

        // 4. Troca atomica staging -> active
        deleteRecursive(backup);
        if (active.exists() && !active.renameTo(backup)) {
            deleteRecursive(active);
        }
        if (!staging.renameTo(active)) {
            if (backup.exists()) backup.renameTo(active);
            throw new IOException("Nao foi possivel ativar o novo pacote OTA.");
        }
        deleteRecursive(backup);

        prefs(ctx).edit()
            .putInt("bundle_version_code", remoteCode)
            .putString("bundle_version_name", remoteName)
            .putString("just_updated", remoteName)
            .remove("last_error")
            .apply();

        if (cb != null) cb.onProgress(100);
        AppLog.write(ctx, "OTA", "Pacote OTA v" + remoteName + " (Build " + remoteCode + ") aplicado com sucesso!");
    }
}
