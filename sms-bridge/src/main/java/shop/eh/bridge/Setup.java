package shop.eh.bridge;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;
import java.util.Date;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class Setup extends Activity {
    private final ExecutorService executor=Executors.newSingleThreadExecutor();
    private final SharedPreferences.OnSharedPreferenceChangeListener changes=(prefs,name)->refresh();
    private EditText key;
    private Button test,start,stop;
    private TextView status,result;
    private String checkedKey;
    private boolean checking;

    static SharedPreferences config(Context c) {
        return c.getSharedPreferences("private",MODE_PRIVATE);
    }

    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private TextView label(LinearLayout parent,String text,int size){
        TextView line=new TextView(this);
        line.setTextSize(size);
        line.setTextColor(0xff113e41);
        line.setLineSpacing(dp(3),1);
        line.setText(text);
        line.setPadding(0,dp(8),0,dp(10));
        parent.addView(line);
        return line;
    }
    private Button button(LinearLayout parent,String title){
        Button b=new Button(this);
        b.setText(title);
        b.setTextColor(0xffffffff);
        b.setBackgroundColor(0xff00685e);
        parent.addView(b);
        return b;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        ScrollView scroll=new ScrollView(this);
        scroll.setBackgroundColor(0xfff4faf8);
        LinearLayout form=new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(dp(22),dp(42),dp(22),dp(44));
        scroll.addView(form);
        setContentView(scroll);
        label(form,"EH GAMESHOP    /    SMS BRIDGE",14).setTypeface(Typeface.DEFAULT_BOLD);
        status=label(form,"",19);
        status.setTypeface(Typeface.DEFAULT_BOLD);
        label(form,"সার্ভার\n"+BridgeApi.HOST,15);
        label(form,"সংযোগ পরীক্ষায় শুধু তিনটি কৃত্রিম রসিদ যাবে। ইনবক্স পড়া হবে না। নিজের পেমেন্ট ফোনে ওয়েবহুকের গোপন মান দিন। Bearer অংশটি বাদ দিন।",16);
        key=new EditText(this);
        key.setHint("SMS_WEBHOOK_SECRET");
        key.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        key.setSaveEnabled(false);
        key.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        form.addView(key);
        test=button(form,"সংযোগ পরীক্ষা");
        result=label(form,"",16);
        result.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        start=button(form,"রসিদ পাঠানো চালু করুন");
        stop=button(form,"রসিদ পাঠানো বন্ধ করুন");
        stop.setBackgroundColor(0xff903325);
        label(form,"চালু করলে গত ৭ দিন ও পরের নতুন bKash, Nagad ও Rocket রসিদের মূল বার্তা, প্রেরক এবং সময় এই সার্ভারে যাবে। পেমেন্ট স্বয়ংক্রিয়ভাবে যাচাই হতে পারে।",15);
        test.setOnClickListener(v->probe());
        start.setOnClickListener(v->new AlertDialog.Builder(this)
            .setTitle("আসল রসিদ পাঠাবেন?")
            .setMessage("এই ফোনের ইনবক্স থেকে পেমেন্টের SMS পাঠালে অর্ডার বা বকেয়ার হিসাব বদলাতে পারে। পেমেন্ট ফোনের মালিকের অনুমতি থাকলেই চালু করুন।")
            .setNegativeButton("বাতিল",null)
            .setPositiveButton("অনুমতি দিয়ে চালু করুন",(d,i)->{
                if(checkSelfPermission(Manifest.permission.READ_SMS)!=PackageManager.PERMISSION_GRANTED)
                    requestPermissions(new String[]{Manifest.permission.READ_SMS},1);
                else activate();
            }).show());
        stop.setOnClickListener(v->{
            Sync.stop(this);
            config(this).edit().remove("sealed").remove("iv").apply();
            result.setText("বন্ধ হয়েছে। আগের কিউ ফোনে আছে। চলমান অনুরোধ শেষ হতে পারে।");
            refresh();
        });
        config(this).registerOnSharedPreferenceChangeListener(changes);
        refresh();
        Sync.start(this);
    }

    private void refresh(){
        boolean live=Sync.enabled(this);
        key.setVisibility(live?View.GONE:View.VISIBLE);
        test.setVisibility(live?View.GONE:View.VISIBLE);
        test.setEnabled(!checking);
        key.setEnabled(!checking);
        start.setVisibility(!live && checkedKey!=null && !checking?View.VISIBLE:View.GONE);
        stop.setVisibility(live?View.VISIBLE:View.GONE);
        if(!live){status.setText("স্বয়ংক্রিয় পাঠানো বন্ধ");return;}
        SharedPreferences prefs=config(this);
        String message;
        switch(prefs.getString("status","queued")){
            case "ok": message="সার্ভার সংযুক্ত";break;
            case "permission_denied": message="SMS পড়ার অনুমতি নেই";break;
            case "denied": message="গোপন মান মেলেনি। বন্ধ করে আবার পরীক্ষা করুন।";break;
            case "scan_failed": message="ইনবক্স পড়া যায়নি";break;
            case "connect_failed": case "send_failed": message="সংযোগ ব্যর্থ। আবার চেষ্টা হবে।";break;
            default: message="সংযোগের অপেক্ষায়";
        }
        long at=prefs.getLong("lastSuccess",0);
        status.setText(message+"\nকিউতে আছে "+prefs.getInt("pending",0)+
            (at==0?"":"\nশেষ সফল সংযোগ  "+java.text.DateFormat.getDateTimeInstance().format(new Date(at))));
    }

    private void probe(){
        String token=key.getText().toString().trim();
        if(!token.matches("[!-~]{16,256}")){
            result.setText("১৬–২৫৬ অক্ষরের গোপন মান দিন।");return;
        }
        key.setText("");
        checkedKey=null;
        checking=true;
        refresh();
        result.setText("তিনটি পরীক্ষার রসিদ যাচাই হচ্ছে…");
        executor.execute(()->{
            try{
                boolean ready=BridgeApi.probe(new BridgeApi(token)::send);
                complete(ready?token:null,ready?"৩/৩ সফল। সার্ভার প্রস্তুত। রসিদ পাঠানো এখনো বন্ধ।":
                    "৩/৩ সফল। সার্ভারে ব্রিজের আপডেট বাকি। রসিদ পাঠানো বন্ধ।");
            }catch(BridgeApi.Rejected denied){complete(null,"অনুমতি মেলেনি। গোপন মান যাচাই করুন।");}
            catch(Exception failed){complete(null,"পরীক্ষা সম্পূর্ণ হয়নি। নেটওয়ার্ক ও সার্ভার যাচাই করুন।");}
        });
    }

    private void complete(String token,String message){
        runOnUiThread(()->{
            if(isDestroyed() || isFinishing())return;
            checkedKey=token;
            checking=false;
            result.setText(message);
            refresh();
        });
    }

    private void activate(){
        if(checkedKey==null || checkSelfPermission(Manifest.permission.READ_SMS)!=PackageManager.PERMISSION_GRANTED){
            result.setText("SMS অনুমতি বা সফল সংযোগ পরীক্ষা প্রয়োজন।");return;
        }
        try{
            Credential.save(config(this),checkedKey);
            checkedKey=null;
            config(this).edit().putBoolean("enabled",true).putString("status","queued").apply();
            result.setText("স্বয়ংক্রিয় পাঠানো চালু");
            refresh();
            Sync.start(this);
        }catch(Exception failure){
            Sync.stop(this);
            result.setText("নিরাপদে চালু করা যায়নি। আবার পরীক্ষা করুন।");
        }
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code==1)activate();
    }
    @Override protected void onDestroy(){
        config(this).unregisterOnSharedPreferenceChangeListener(changes);
        checkedKey=null;
        executor.shutdownNow();
        super.onDestroy();
    }
}
