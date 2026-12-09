package com.busradar;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;

public final class BusNotifier {
    public static final String CHANNEL_ALERTS = "busradar_alerts";

    private BusNotifier() {}

    public static void ensureChannel(Context ctx) {
        if (ctx == null || Build.VERSION.SDK_INT < 26) return;
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (nm.getNotificationChannel(CHANNEL_ALERTS) != null) return;

            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ALERTS,
                "Alertas de Embarque e Chegada",
                NotificationManager.IMPORTANCE_HIGH
            );
            ch.setDescription("Avisos quando o ônibus monitorado estiver chegando na sua parada.");
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[]{0L, 350L, 180L, 350L});
            Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            ch.setSound(sound, attrs);
            nm.createNotificationChannel(ch);
        } catch (Throwable t) {
            AppLog.write(ctx, "NOTIFY", "Erro ao criar canal: " + t.getMessage());
        }
    }

    public static boolean hasPermission(Context ctx) {
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT >= 33) {
            return ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    public static boolean showAlert(Context ctx, int id, String title, String body) {
        if (ctx == null) return false;
        ensureChannel(ctx);
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return false;

            Intent openIntent = new Intent(ctx, MainActivity.class);
            openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getActivity(ctx, id, openIntent, flags);

            Notification.Builder b = (Build.VERSION.SDK_INT >= 26)
                ? new Notification.Builder(ctx, CHANNEL_ALERTS)
                : new Notification.Builder(ctx);

            b.setSmallIcon(R.mipmap.ic_launcher);
            b.setContentTitle(title != null && title.length() > 0 ? title : "BusRadar");
            b.setContentText(body != null ? body : "");
            b.setStyle(new Notification.BigTextStyle().bigText(body != null ? body : ""));
            b.setAutoCancel(true);
            b.setContentIntent(pi);
            if (Build.VERSION.SDK_INT < 26) {
                b.setPriority(Notification.PRIORITY_HIGH);
                b.setDefaults(Notification.DEFAULT_ALL);
            }

            if (hasPermission(ctx)) {
                nm.notify(id, b.build());
            }

            try {
                Vibrator vib = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
                if (vib != null && vib.hasVibrator()) {
                    long[] pat = new long[]{0L, 300L, 150L, 300L};
                    if (Build.VERSION.SDK_INT >= 26) {
                        vib.vibrate(VibrationEffect.createWaveform(pat, -1));
                    } else {
                        vib.vibrate(pat, -1);
                    }
                }
            } catch (Throwable ignored) {}

            return true;
        } catch (Throwable t) {
            AppLog.write(ctx, "NOTIFY", "Erro ao exibir notificacao: " + t.getMessage());
            return false;
        }
    }

    public static void cancel(Context ctx, int id) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(id);
        } catch (Throwable ignored) {}
    }
}
