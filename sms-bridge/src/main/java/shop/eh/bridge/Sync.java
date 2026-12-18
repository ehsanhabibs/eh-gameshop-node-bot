package shop.eh.bridge;

import android.Manifest;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.SystemClock;
import android.provider.Telephony.Sms;
import androidx.work.*;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;
import org.json.JSONObject;

public class Sync extends Worker {
    private static final ReentrantLock LOCK=new ReentrantLock();
    static final Constraints ONLINE=new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
    private final Context context;
    public Sync(Context c,WorkerParameters params) { super(c,params); context=c; }

    static boolean enabled(Context c) {
        SharedPreferences prefs=Setup.config(c);
        return prefs.getBoolean("enabled",false) && prefs.contains("sealed");
    }

    static boolean canRead(Context c) {
        return c.checkSelfPermission(Manifest.permission.READ_SMS)==PackageManager.PERMISSION_GRANTED;
    }

    static void stop(Context c) {
        Setup.config(c).edit().putBoolean("enabled",false)
            .remove("remoteId").remove("remoteUntil").apply();
        WorkManager wm=WorkManager.getInstance(c);
        for(String name:new String[]{"launch","watch","sweep","upload","retry","heartbeat","heartbeatNow","heartbeatAck","remoteScan"})
            wm.cancelUniqueWork(name);
    }

    static void start(Context c) {
        if(!enabled(c))return;
        WorkManager wm=WorkManager.getInstance(c);
        wm.enqueueUniquePeriodicWork("sweep",ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(Sync.class,15,TimeUnit.MINUTES).build());
        wm.enqueueUniqueWork("launch",ExistingWorkPolicy.KEEP,new OneTimeWorkRequest.Builder(Sync.class).build());
        watch(wm,ExistingWorkPolicy.KEEP);
        wm.enqueueUniqueWork("upload",ExistingWorkPolicy.KEEP,uploadRequest("upload"));
        Monitor.schedule(c);
    }

    private static void watch(WorkManager wm,ExistingWorkPolicy policy) {
        Constraints changed=new Constraints.Builder().addContentUriTrigger(Sms.CONTENT_URI,true)
            .setTriggerContentUpdateDelay(2,TimeUnit.SECONDS).setTriggerContentMaxDelay(10,TimeUnit.SECONDS).build();
        wm.enqueueUniqueWork("watch",policy,new OneTimeWorkRequest.Builder(Sync.class)
            .setConstraints(changed).addTag("inbox").build());
    }

    static void remote(Context c) {
        WorkManager.getInstance(c).enqueueUniqueWork("remoteScan",ExistingWorkPolicy.KEEP,
            new OneTimeWorkRequest.Builder(Sync.class).addTag("remote")
                .setBackoffCriteria(BackoffPolicy.LINEAR,30,TimeUnit.SECONDS).build());
    }

    private void upload(String name,ExistingWorkPolicy policy) {
        WorkManager.getInstance(context).enqueueUniqueWork(name,policy,uploadRequest(name));
    }

    private static OneTimeWorkRequest uploadRequest(String name) {
        return new OneTimeWorkRequest.Builder(Sync.class).addTag(name).addTag("online").setConstraints(ONLINE)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL,30,TimeUnit.SECONDS).build();
    }

    // A retry in exponential backoff never blocks a fresh receipt or a heartbeat.
    private Result later() {
        if(!getTags().contains("upload"))return Result.retry();
        upload("retry",ExistingWorkPolicy.KEEP);
        return Result.success();
    }

    @Override public Result doWork() {
        if(!enabled(context))return Result.success();
        WorkManager wm=WorkManager.getInstance(context);
        if(!LOCK.tryLock())return Result.retry();
        boolean watcher=getTags().contains("inbox");
        boolean rearm=false;
        try {
            if(!enabled(context) || isStopped())return Result.success();
            if(watcher) {
                // Rearm only once this invocation owns the scan. Appending
                // before a backoff can otherwise accumulate orphan watchers.
                watch(wm,ExistingWorkPolicy.APPEND_OR_REPLACE);
                rearm=true;
            }
            boolean online=getTags().contains("online");
            SharedPreferences prefs=Setup.config(context);
            try(Outbox queue=new Outbox(context)) {
                String command=prefs.getString("remoteId","");
                boolean expire=!command.isEmpty() && prefs.getLong("remoteUntil",0)<=System.currentTimeMillis();
                boolean force=!command.isEmpty() && !expire;
                if(!canRead(context)) {
                    if(force || expire)completeCommand(prefs,command,expire?"expired":"permission_denied",queue.count());
                    status("permission_denied",queue.count());
                    return Result.success();
                }
                if(expire)completeCommand(prefs,command,"expired",queue.count());
                boolean scan=!online || force || System.currentTimeMillis()-prefs.getLong("lastScan",0)>60000;
                if(scan) {
                    try {
                        int flags=queue.scan(context,force);
                        prefs.edit().putInt("formatMask",flags).apply();
                    } catch(RuntimeException failure) {
                        if(force)completeCommand(prefs,command,"scan_failed",queue.count());
                        status("scan_failed",queue.count());
                        return rearm?Result.success():later();
                    }
                }
                int pending=queue.count();
                if(force)completeCommand(prefs,command,"scanned",pending);
                if(!online) {
                    status(pending>0?"queued":"ok",pending);
                    watch(wm,ExistingWorkPolicy.KEEP);
                    if(pending>0 || !rearm)upload("upload",ExistingWorkPolicy.KEEP);
                    return Result.success();
                }
                if(pending==0) {
                    status("ok",0);
                    return Result.success();
                }
                BridgeApi api=new BridgeApi(Credential.read(prefs));
                long until=SystemClock.elapsedRealtime()+45000;
                boolean sent=queue.drain(20,()->isStopped() || !enabled(context) || SystemClock.elapsedRealtime()>=until,r->{
                    JSONObject ack=api.send("receipt",new JSONObject()
                        .put("receiptId",r.id).put("from",r.from).put("text",r.text)
                        .put("receivedStamp",r.received).put("sentStamp",r.sent),r.id);
                    String outcome=ack.optString("outcome");
                    return outcome.equals("verified") || outcome.equals("review") || outcome.equals("duplicate")
                        ?outcome:"stored";
                });
                pending=queue.count();
                status(sent?(pending>0?"queued":"ok"):"send_failed",pending);
                if(!sent)return later();
                if(pending>0)upload("upload",ExistingWorkPolicy.APPEND_OR_REPLACE);
                return Result.success();
            } catch(android.database.sqlite.SQLiteException failed) {
                status("database_failed",-1);
                return rearm?Result.success():later();
            } catch(Exception failed) {
                status("send_failed",-1);
                return later();
            }
        } finally {
            LOCK.unlock();
            // The content watcher must finish to release its successor.
            if(rearm && !isStopped() && enabled(context))upload("upload",ExistingWorkPolicy.KEEP);
        }
    }

    private void completeCommand(SharedPreferences prefs,String id,String result,int pending) {
        if(!prefs.edit().remove("remoteId").remove("remoteUntil").putString("doneId",id)
            .putString("doneState",result).putInt("donePending",pending).commit())throw new IllegalStateException();
        Monitor.reportCommand(context);
    }

    static boolean acknowledged(int status,String expected,String actual,JSONObject reply) {
        return status>=200 && status<300 && Boolean.TRUE.equals(reply.opt("ok")) &&
            Boolean.TRUE.equals(reply.opt("stored")) && (expected==null ? BridgeApi.PROTOCOL.equals(reply.opt("protocol")) : expected.equals(actual));
    }

    private void status(String state,int pending){
        SharedPreferences.Editor editor=Setup.config(context).edit().putString("syncState",state);
        if(pending>=0)editor.putInt("pending",pending);
        editor.apply();
    }
}
