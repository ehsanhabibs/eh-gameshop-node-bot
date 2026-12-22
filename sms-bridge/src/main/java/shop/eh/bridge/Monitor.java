package shop.eh.bridge;

import android.app.ActivityManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.PowerManager;
import androidx.work.*;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;
import org.json.JSONArray;
import org.json.JSONObject;

public class Monitor extends Worker {
    private static final ReentrantLock LOCK=new ReentrantLock();
    private final Context context;

    public Monitor(Context context,WorkerParameters params) {
        super(context,params);
        this.context=context;
    }

    static void schedule(Context context) {
        WorkManager.getInstance(context).enqueueUniquePeriodicWork("heartbeat",ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(Monitor.class,15,TimeUnit.MINUTES)
                .setConstraints(Sync.ONLINE)
                .setBackoffCriteria(BackoffPolicy.LINEAR,1,TimeUnit.MINUTES).build());
        kick(context);
    }

    static void kick(Context context) {
        if(!Sync.enabled(context))return;
        WorkManager.getInstance(context).enqueueUniqueWork("heartbeatNow",ExistingWorkPolicy.KEEP,
            new OneTimeWorkRequest.Builder(Monitor.class).setConstraints(Sync.ONLINE)
                .setBackoffCriteria(BackoffPolicy.LINEAR,1,TimeUnit.MINUTES).build());
    }

    static void reportCommand(Context context) {
        if(!Sync.enabled(context))return;
        WorkManager.getInstance(context).enqueueUniqueWork("heartbeatAck",ExistingWorkPolicy.APPEND_OR_REPLACE,
            new OneTimeWorkRequest.Builder(Monitor.class).setConstraints(Sync.ONLINE)
                .setBackoffCriteria(BackoffPolicy.LINEAR,1,TimeUnit.MINUTES).build());
    }

    @Override public Result doWork() {
        if(!Sync.enabled(context))return Result.success();
        if(!LOCK.tryLock())return Result.retry();
        SharedPreferences prefs=Setup.config(context);
        try {
            if(isStopped() || !Sync.enabled(context))return Result.success();
            String device=prefs.getString("bridgeId","");
            if(device.isEmpty()) {
                device=UUID.randomUUID().toString();
                if(!prefs.edit().putString("bridgeId",device).commit())return Result.retry();
            }
            long now=System.currentTimeMillis();
            String state=Sync.canRead(context)?prefs.getString("syncState","ok"):"permission_denied";
            boolean allowed=state.equals("ok") || state.equals("queued") || state.equals("send_failed") ||
                state.equals("scan_failed") || state.equals("database_failed");
            if(!allowed && !state.equals("permission_denied"))state="ok";
            if(state.equals("queued"))state="ok";
            int pending=prefs.getInt("pending",0);
            JSONArray ids=new JSONArray();
            try(Outbox db=new Outbox(context)) {
                pending=db.count();
                ids=db.statusIds(now-TimeUnit.DAYS.toMillis(14));
            } catch(RuntimeException failure) { state="database_failed"; }

            JSONObject request=new JSONObject().put("deviceId",device).put("build",BuildConfig.VERSION_CODE)
                .put("state",state).put("pending",pending).put("formatMask",prefs.getInt("formatMask",0))
                .put("smsPermission",Sync.canRead(context))
                .put("backgroundRestricted",android.os.Build.VERSION.SDK_INT>=28 && context.getSystemService(ActivityManager.class).isBackgroundRestricted())
                .put("batteryOptimized",!context.getSystemService(PowerManager.class)
                    .isIgnoringBatteryOptimizations(context.getPackageName()))
                .put("lastScan",prefs.getLong("lastScan",0)).put("receiptIds",ids);
            String done=prefs.getString("doneId","");
            if(!done.isEmpty())request.put("commandResult",new JSONObject().put("id",done)
                .put("state",prefs.getString("doneState","scan_failed")).put("pending",prefs.getInt("donePending",0)));

            JSONObject reply=new BridgeApi(Credential.read(prefs)).send("heartbeat",request,null);
            prefs.edit().putString("connection","ok").putLong("lastSuccess",System.currentTimeMillis())
                .putInt("pending",pending).apply();
            try(Outbox db=new Outbox(context)) { db.updateStatus(ids,reply.optJSONObject("outcomes")); }
            catch(RuntimeException ignored) { /* Heartbeat stays valid during local database failure. */ }
            acceptCommand(context,prefs,reply.optJSONObject("command"),System.currentTimeMillis());
            return Result.success();
        } catch(BridgeApi.Rejected failure) {
            prefs.edit().putString("connection","denied").apply();
            return Result.retry();
        } catch(Exception failure) {
            prefs.edit().putString("connection","connect_failed").apply();
            return Result.retry();
        } finally { LOCK.unlock(); }
    }

    static boolean acceptCommand(Context context,SharedPreferences prefs,JSONObject command,long now) throws Exception {
        if(command==null || !Sync.enabled(context))return false;
        String id=command.optString("id");
        long expires=command.optLong("expiresAt",0);
        if(!"sync".equals(command.optString("type")) || !id.matches("[0-9a-f-]{36}") ||
            expires<=now || expires-now>TimeUnit.HOURS.toMillis(1) ||
            id.equals(prefs.getString("doneId","")))return false;
        if(!id.equals(prefs.getString("remoteId","")) &&
            !prefs.edit().putString("remoteId",id).putLong("remoteUntil",expires).commit())return false;
        Sync.remote(context);
        return true;
    }
}
