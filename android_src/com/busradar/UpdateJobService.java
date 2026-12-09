package com.busradar;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

import org.json.JSONObject;

import java.io.File;
import java.util.List;

public class UpdateJobService extends JobService {
    public static final int JOB_ID = 4711;

    public static void schedule(Context ctx) {
        try {
            JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js == null) return;
            List<JobInfo> pending = js.getAllPendingJobs();
            if (pending != null) {
                for (int i = 0; i < pending.size(); i++) {
                    if (pending.get(i).getId() == JOB_ID) {
                        return;
                    }
                }
            }
            JobInfo info = new JobInfo.Builder(JOB_ID, new ComponentName(ctx, UpdateJobService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(6L * 60L * 60L * 1000L)
                .setPersisted(true)
                .build();
            int res = js.schedule(info);
            AppLog.write(ctx, "UPDATER_JOB", "Job de atualização agendado (resultado=" + res + ")");
        } catch (Throwable t) {
            AppLog.write(ctx, "UPDATER_JOB", "Erro ao agendar Job: " + t.getMessage());
        }
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        if (!Updater.prefs(this).getBoolean("auto_update", true)) {
            return false;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                if (!Updater.tryLock()) {
                    jobFinished(params, false);
                    return;
                }
                try {
                    JSONObject latest = Updater.checkLatest(UpdateJobService.this);
                    if (latest != null) {
                        if (!Updater.canInstall(UpdateJobService.this)) {
                            Updater.prefs(UpdateJobService.this).edit().putBoolean("needs_install_permission", true).apply();
                            AppLog.write(UpdateJobService.this, "UPDATER_JOB", "Permissão 'Permitir desta fonte' ainda não concedida.");
                        } else {
                            File f = Updater.download(UpdateJobService.this, latest.getString("apkUrl"), null);
                            if (MainActivity.isInForeground) {
                                MainActivity.pendingUpdateApk = f;
                                AppLog.write(UpdateJobService.this, "UPDATER_JOB", "APK pronto; aguardando usuário sair do app para instalar.");
                            } else {
                                Updater.installSilently(UpdateJobService.this, f);
                            }
                        }
                    }
                } catch (Throwable t) {
                    Updater.prefs(UpdateJobService.this).edit().putString("last_error", String.valueOf(t.getMessage())).apply();
                    AppLog.write(UpdateJobService.this, "UPDATER_JOB", "Erro no Job: " + t.getMessage());
                } finally {
                    Updater.unlock();
                    jobFinished(params, false);
                }
            }
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }
}
