package com.busradar;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

public class InstallReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        AppLog.write(context, "INSTALL_RCV", "Status=" + status + " msg=" + msg);

        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirmIntent = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (MainActivity.isInForeground && confirmIntent != null) {
                try {
                    confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(confirmIntent);
                } catch (Throwable t) {
                    AppLog.write(context, "INSTALL_RCV", "Erro ao abrir confirmação: " + t.getMessage());
                    Updater.prefs(context).edit().putBoolean("pending_manual_install", true).apply();
                }
            } else {
                Updater.prefs(context).edit().putBoolean("pending_manual_install", true).apply();
                AppLog.write(context, "INSTALL_RCV", "Sistema solicitou ação manual em segundo plano; marcado pending_manual_install.");
            }
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            Updater.prefs(context).edit()
                .remove("last_error")
                .putBoolean("pending_manual_install", false)
                .apply();
            MainActivity.notifyUpdateResult(true, "Atualização instalada com sucesso!");
        } else {
            String err = (msg != null && msg.length() > 0) ? msg : ("Erro código " + status);
            Updater.prefs(context).edit().putString("last_error", err).apply();
            MainActivity.notifyUpdateResult(false, err);
        }
    }
}
