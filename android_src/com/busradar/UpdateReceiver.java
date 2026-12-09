package com.busradar;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class UpdateReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            AppLog.write(context, "UPDATER", "BusRadar atualizado para v" + Updater.CURRENT_NAME + " (Build " + Updater.CURRENT_CODE + ")");
            Updater.prefs(context).edit()
                .putString("just_updated", Updater.CURRENT_NAME)
                .putBoolean("pending_manual_install", false)
                .remove("last_error")
                .apply();
            UpdateJobService.schedule(context);
        }
    }
}
