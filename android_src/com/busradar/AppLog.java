package com.busradar;

import android.content.Context;
import android.os.Environment;
import android.util.Log;

import java.io.File;
import java.io.FileWriter;
import java.io.RandomAccessFile;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

public final class AppLog {
    private static final long MAX_LOG_BYTES = 2000000L;

    private AppLog() {}

    public static List<File> targets(Context ctx) {
        List<File> list = new ArrayList<File>();
        if (ctx == null) return list;
        try {
            File extDir = ctx.getExternalFilesDir(null);
            if (extDir != null) {
                list.add(new File(extDir, "BusRadar_log.txt"));
            }
        } catch (Throwable ignored) {}
        try {
            File docsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS);
            if (docsDir != null && (docsDir.exists() || docsDir.mkdirs())) {
                list.add(new File(docsDir, "BusRadar_log.txt"));
            }
        } catch (Throwable ignored) {}
        return list;
    }

    public static synchronized void write(Context ctx, String tag, String msg) {
        try {
            String timestamp = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US).format(new Date());
            String line = "[" + timestamp + "] [" + tag + "] " + msg;
            Log.d("BusRadar", line);

            List<File> files = targets(ctx);
            for (int i = 0; i < files.size(); i++) {
                File f = files.get(i);
                try {
                    if (f.exists() && f.length() > MAX_LOG_BYTES) {
                        File old = new File(f.getParentFile(), "BusRadar_log.old.txt");
                        if (old.exists()) {
                            old.delete();
                        }
                        f.renameTo(old);
                    }
                    FileWriter fw = new FileWriter(f, true);
                    fw.write(line + "\n");
                    fw.close();
                } catch (Throwable ignored) {}
            }
        } catch (Throwable ignored) {}
    }

    public static String readTail(Context ctx, int maxBytes) {
        try {
            List<File> files = targets(ctx);
            for (int i = 0; i < files.size(); i++) {
                File f = files.get(i);
                if (f.exists() && f.length() > 0) {
                    RandomAccessFile raf = null;
                    try {
                        raf = new RandomAccessFile(f, "r");
                        long len = raf.length();
                        long start = Math.max(0L, len - (long) maxBytes);
                        int toRead = (int) (len - start);
                        byte[] buf = new byte[toRead];
                        raf.seek(start);
                        raf.readFully(buf);
                        return new String(buf, "UTF-8");
                    } finally {
                        if (raf != null) {
                            try { raf.close(); } catch (Throwable ignored) {}
                        }
                    }
                }
            }
        } catch (Throwable ignored) {}
        return "";
    }
}
