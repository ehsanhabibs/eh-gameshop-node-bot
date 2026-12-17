package shop.eh.bridge;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.view.View;
import android.widget.*;
import android.graphics.Typeface;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// No network permission, storage, scheduled work, SMS contents or payment actions.
public final class Check extends Activity {
    private final ExecutorService executor=Executors.newSingleThreadExecutor();
    private TextView result;
    private Button scan;
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private TextView label(LinearLayout parent,String text,int size){
        TextView line=new TextView(this);
        line.setTextSize(size);
        line.setTextColor(0xff113e41);
        line.setLineSpacing(dp(4),1);
        line.setText(text);
        line.setPadding(0,dp(8),0,dp(12));
        parent.addView(line);
        return line;
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        ScrollView scroll=new ScrollView(this);
        scroll.setBackgroundColor(0xfff4faf8);
        LinearLayout panel=new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(24),dp(48),dp(24),dp(44));
        scroll.addView(panel);
        setContentView(scroll);
        label(panel,"EH GAMESHOP    /    SMS CHECK  2.1",14).setTypeface(Typeface.DEFAULT_BOLD);
        label(panel,"Rocket রসিদ পরীক্ষা",26).setTypeface(Typeface.DEFAULT_BOLD);
        label(panel,"তিন সেবার গত ৭ দিনের রসিদ গুনবে। Rocket যাচাইয়ের জন্য 16216, +8816216, 8816216, Rocket ও DBBL থেকে আসা ৩০ দিনের বার্তা ফোনেই পরীক্ষা করবে।",17);
        label(panel,"ইন্টারনেটের অনুমতি নেই। কোনো SMS রাখা বা পাঠানো হবে না। পেমেন্টে কোনো পরিবর্তন হবে না।",16);
        scan=new Button(this);
        scan.setText("রসিদ পরীক্ষা করুন");
        scan.setBackgroundColor(0xff00685e);
        scan.setTextColor(0xffffffff);
        panel.addView(scan);
        result=label(panel,"",16);
        result.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        scan.setOnClickListener(v->{
            if(checkSelfPermission(Manifest.permission.READ_SMS)==PackageManager.PERMISSION_GRANTED)runScan();
            else requestPermissions(new String[]{Manifest.permission.READ_SMS},1);
        });
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(code,permissions,grants);
        if(grants.length>0 && grants[0]==PackageManager.PERMISSION_GRANTED)runScan();
        else result.setText("SMS পড়ার অনুমতি পাওয়া যায়নি। কোনো বার্তা পড়া হয়নি।");
    }
    static String counts(int[] values){
        return "গত ৭ দিনে শনাক্ত রসিদ\n\nbKash     "+values[0]+"\nNagad     "+values[1]+"\nRocket    "+values[2];
    }
    private void runScan(){
        scan.setEnabled(false);
        result.setText("পরীক্ষা চলছে…");
        executor.execute(()->{
            int[] values=new int[3];
            try{
                long now=System.currentTimeMillis();
                Inbox.scan(this,now,r->values["16216".equals(r.from)?2:
                    "nagad".equalsIgnoreCase(r.from)?1:0]++);
                RocketReport report=new RocketReport(now);
                report.scan(this);
                finishScan(counts(values)+"\n\n"+report.report());
            }catch(RuntimeException failure){finishScan("ইনবক্স পরীক্ষা করা যায়নি। ফোনের SMS অনুমতি যাচাই করুন।");}
        });
    }
    private void finishScan(String message){
        runOnUiThread(()->{
            if(isDestroyed() || isFinishing())return;
            result.setText(message);
            scan.setEnabled(true);
        });
    }
    @Override protected void onDestroy(){
        executor.shutdownNow();
        super.onDestroy();
    }
}
