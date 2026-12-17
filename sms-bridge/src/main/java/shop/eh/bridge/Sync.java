package shop.eh.bridge;

import android.Manifest;
import android.content.*;
import android.provider.Telephony.Sms;
import androidx.work.*;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

public class Sync extends Worker {
    private static final Object LOCK=new Object();
    private static final Constraints ONLINE=new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
    private final Context context;
    public Sync(Context c,WorkerParameters params) { super(c,params); context=c; }

    static boolean enabled(Context c) {
        SharedPreferences prefs=Setup.config(c);
        return prefs.getBoolean("enabled",false) && prefs.contains("sealed");
    }
    static void stop(Context c) {
        Setup.config(c).edit().putBoolean("enabled",false).apply();
        WorkManager wm=WorkManager.getInstance(c);
        for(String name:new String[]{"launch","watch","sweep","upload","retry"})wm.cancelUniqueWork(name);
    }
    static void start(Context c) {
        if(!enabled(c))return;
        WorkManager wm=WorkManager.getInstance(c);
        wm.enqueueUniquePeriodicWork("sweep",ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(Sync.class,15,TimeUnit.MINUTES).build());
        wm.enqueueUniqueWork("launch",ExistingWorkPolicy.KEEP,new OneTimeWorkRequest.Builder(Sync.class).build());
        watch(wm,ExistingWorkPolicy.KEEP);
    }
    private static void watch(WorkManager wm,ExistingWorkPolicy policy) {
        Constraints changed=new Constraints.Builder().addContentUriTrigger(Sms.CONTENT_URI,true)
            .setTriggerContentUpdateDelay(2,TimeUnit.SECONDS).setTriggerContentMaxDelay(10,TimeUnit.SECONDS).build();
        wm.enqueueUniqueWork("watch",policy,new OneTimeWorkRequest.Builder(Sync.class)
            .setConstraints(changed).addTag("inbox").build());
    }
    private void upload(String name, ExistingWorkPolicy policy) {
        WorkManager.getInstance(context).enqueueUniqueWork(name,policy,
            new OneTimeWorkRequest.Builder(Sync.class).addTag(name).addTag("online").setConstraints(ONLINE)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL,30,TimeUnit.SECONDS).build());
    }
    // A retry in exponential backoff must never block a fresh receipt or heartbeat.
    private Result later() {
        if(getTags().contains("retry") || !getTags().contains("online"))return Result.retry();
        upload("retry",ExistingWorkPolicy.KEEP);
        return Result.success();
    }
    @Override public Result doWork() {
        if(!enabled(context))return Result.success();
        WorkManager wm=WorkManager.getInstance(context);
        if(getTags().contains("inbox"))watch(wm,ExistingWorkPolicy.APPEND_OR_REPLACE);
        synchronized(LOCK) {
            if(!enabled(context) || isStopped())return Result.success();
            boolean online=getTags().contains("online");
            try(Outbox queue=new Outbox(context)) {
                String state="ok";
                int formatMask=0;
                if(context.checkSelfPermission(Manifest.permission.READ_SMS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)state="permission_denied";
                else try { formatMask=queue.scan(context); } catch(RuntimeException failure) { state="scan_failed"; }
                status(state.equals("ok")?"queued":state,queue.count());
                if(!online) {
                    watch(wm,ExistingWorkPolicy.KEEP);
                    upload("upload",ExistingWorkPolicy.KEEP);
                    return Result.success();
                }
                if(state.equals("ok") && queue.count()>0 &&
                    !post(new JSONObject().put("state",state).put("formatMask",formatMask).put("pending",queue.count()),null))return later();
                if(state.equals("ok") && !queue.drain(r->!isStopped() && post(new JSONObject()
                    .put("receiptId",r.id).put("from",r.from).put("text",r.text)
                    .put("receivedStamp",r.received).put("sentStamp",r.sent),r.id)))state="send_failed";
                int pending=queue.count();
                boolean sent=post(new JSONObject().put("state",state).put("formatMask",formatMask).put("pending",pending),null);
                status(sent?state:"connect_failed",pending);
                if(!sent || !state.equals("ok"))return later();
                if(pending>0)upload("upload",ExistingWorkPolicy.APPEND_OR_REPLACE);
                return Result.success();
            } catch(BridgeApi.Rejected denied) {
                status("denied",-1);
                return later();
            } catch(Exception failed) {
                status("connect_failed",-1);
                return later();
            }
        }
    }

    static boolean acknowledged(int status,String expected,String actual,JSONObject reply) {
        return status>=200 && status<300 && Boolean.TRUE.equals(reply.opt("ok")) &&
            Boolean.TRUE.equals(reply.opt("stored")) && (expected==null ? BridgeApi.PROTOCOL.equals(reply.opt("protocol")) : expected.equals(actual));
    }
    private void status(String state,int pending){
        SharedPreferences.Editor editor=Setup.config(context).edit().putString("status",state);
        if(pending>=0)editor.putInt("pending",pending);
        if(state.equals("ok"))editor.putLong("lastSuccess",System.currentTimeMillis());
        editor.apply();
    }
    private boolean post(JSONObject json,String receipt) throws Exception {
        if(!enabled(context) || isStopped())return false;
        BridgeApi api=new BridgeApi(Credential.read(Setup.config(context)));
        api.send(receipt==null?"heartbeat":"receipt",json,receipt);
        return true;
    }
}
