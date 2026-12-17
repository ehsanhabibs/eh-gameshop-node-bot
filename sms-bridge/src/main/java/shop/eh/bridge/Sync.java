package shop.eh.bridge;

import android.Manifest;
import android.content.*;
import android.provider.Telephony.Sms;
import androidx.work.*;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

public class Sync extends Worker {
    private static final Object LOCK=new Object();
    private static final Constraints ONLINE=new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
    private final Context context;
    public Sync(Context c,WorkerParameters params) { super(c,params); context=c; }

    static void start(Context c) {
        if(!Setup.config(c).contains("host"))return;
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
        WorkManager wm=WorkManager.getInstance(context);
        if(getTags().contains("inbox"))watch(wm,ExistingWorkPolicy.APPEND_OR_REPLACE);
        synchronized(LOCK) {
            boolean online=getTags().contains("online");
            try(Outbox queue=new Outbox(context)) {
                String state="ok";
                int formatMask=0;
                if(context.checkSelfPermission(Manifest.permission.READ_SMS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)state="permission_denied";
                else try { formatMask=queue.scan(context); } catch(RuntimeException failure) { state="scan_failed"; }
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
                if(!sent || !state.equals("ok"))return later();
                if(pending>0)upload("upload",ExistingWorkPolicy.APPEND_OR_REPLACE);
                return Result.success();
            } catch(Exception failed) { return later(); }
        }
    }

    static boolean acknowledged(int status,String expected,String actual,JSONObject reply) {
        return status>=200 && status<300 && Boolean.TRUE.equals(reply.opt("ok")) &&
            Boolean.TRUE.equals(reply.opt("stored")) && (expected==null ? "eh-inbox-v1".equals(reply.opt("protocol")) : expected.equals(actual));
    }
    private boolean post(JSONObject json,String receipt) throws Exception {
        SharedPreferences prefs=Setup.config(context);
        URL endpoint=new URL(prefs.getString("host","")+"/webhook/sms-activity"+(receipt==null?"/heartbeat":"/receipt"));
        HttpsURLConnection conn=(HttpsURLConnection)endpoint.openConnection();
        try {
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(7000);
            conn.setReadTimeout(10000);
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Authorization","Bearer "+prefs.getString("key",""));
            conn.setRequestProperty("Content-Type","application/json");
            conn.setDoOutput(true);
            try(OutputStream out=conn.getOutputStream()) { out.write(json.toString().getBytes(StandardCharsets.UTF_8)); }
            int status=conn.getResponseCode();
            if(status<200 || status>=300)return false;
            try(InputStream in=conn.getInputStream()) {
                ByteArrayOutputStream buffer=new ByteArrayOutputStream();
                byte[] block=new byte[1024];
                for(int n;(n=in.read(block))!=-1;) {
                    if(buffer.size()+n>8192)return false;
                    buffer.write(block,0,n);
                }
                return acknowledged(status,receipt,conn.getHeaderField("X-Receipt-Id"),
                    new JSONObject(buffer.toString("UTF-8")));
            }
        } finally { conn.disconnect(); }
    }
}
