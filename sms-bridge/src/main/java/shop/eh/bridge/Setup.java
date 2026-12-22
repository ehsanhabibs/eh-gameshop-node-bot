package shop.eh.bridge;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public class Setup extends Activity {
    private static final ZoneId DHAKA=ZoneId.of("Asia/Dhaka");
    private static final DateTimeFormatter TIME=DateTimeFormatter.ofPattern("dd MMM · h:mm a",Locale.ENGLISH).withZone(DHAKA);
    private static final String[] PROVIDERS={"bKash","Nagad","Rocket"};
    private static final int[] BRANDS={0xffD12053,0xffED7024,0xff8B45B5};
    private static final int[] LOGOS={R.drawable.bkash_official,R.drawable.nagad_official,R.drawable.rocket_official};
    private final ExecutorService executor=Executors.newSingleThreadExecutor();
    private final ExecutorService disk=Executors.newSingleThreadExecutor();
    private final SharedPreferences.OnSharedPreferenceChangeListener changes=(prefs,name)->refresh();
    private final Runnable readDashboard=this::readDashboard;
    private EditText key;
    private Button health,test,start,stop,sync,update;
    private TextView status,result,received,verified,net,sms,background,heartbeat,pending,date;
    private LinearLayout form,activity;
    private final TextView[] amounts=new TextView[3];
    private final TextView[] counts=new TextView[3];
    private String checkedKey;
    private boolean checking,dark;
    private int canvas,surface,ink,muted,edge,accent;

    static SharedPreferences config(Context c) {
        return c.getSharedPreferences("private",MODE_PRIVATE);
    }

    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}

    private GradientDrawable fill(int color,int radius,int stroke) {
        GradientDrawable drawable=new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radius));
        if(stroke!=0)drawable.setStroke(dp(1),stroke);
        return drawable;
    }

    private TextView label(LinearLayout parent,String text,int size,int color,int weight) {
        TextView line=new TextView(this);
        line.setTextSize(size);
        line.setTextColor(color);
        line.setLineSpacing(dp(2),1);
        if(weight!=0)line.setTypeface(android.os.Build.VERSION.SDK_INT>=28?
            Typeface.create(Typeface.create("sans-serif",Typeface.NORMAL),weight,false):
            Typeface.create("sans-serif",weight>=650?Typeface.BOLD:Typeface.NORMAL));
        line.setText(text);
        parent.addView(line);
        return line;
    }

    private Button button(LinearLayout parent,String title,boolean primary) {
        Button b=new Button(this);
        b.setText(title);
        b.setAllCaps(false);
        b.setTextSize(14);
        b.setTextColor(primary?0xfff5fffb:ink);
        b.setBackground(new android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(0x30ffffff),
            fill(primary?0xff08735e:surface,13,primary?0:edge),null));
        b.setMinHeight(dp(48));
        b.setPadding(dp(14),dp(10),dp(14),dp(10));
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);
        p.topMargin=dp(8);
        parent.addView(b,p);
        return b;
    }

    private LinearLayout card(LinearLayout parent,int color,int border,int margin) {
        LinearLayout box=new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackground(fill(color,20,border));
        box.setPadding(dp(16),dp(13),dp(16),dp(13));
        LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(-1,-2);
        params.topMargin=dp(margin);
        parent.addView(box,params);
        return box;
    }

    private void section(String text){
        TextView title=label(form,text,19,ink,700);
        title.setPadding(0,dp(23),0,dp(4));
        if(android.os.Build.VERSION.SDK_INT>=28)title.setAccessibilityHeading(true);
    }

    private LinearLayout row(LinearLayout parent) {
        LinearLayout line=new LinearLayout(this);
        line.setGravity(Gravity.CENTER_VERTICAL);
        line.setPadding(0,dp(6),0,dp(6));
        parent.addView(line,new LinearLayout.LayoutParams(-1,-2));
        return line;
    }

    private TextView indicator(LinearLayout parent,String name) {
        LinearLayout line=row(parent);
        TextView text=label(line,name,13,muted,0);
        text.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1));
        TextView value=label(line,"—",13,ink,650);
        value.setGravity(Gravity.END);
        value.setMaxWidth(dp(205));
        return value;
    }

    private int logo(String provider) {
        for(int i=0;i<PROVIDERS.length;i++)if(PROVIDERS[i].equals(provider))return LOGOS[i];
        return R.drawable.bridge;
    }

    private void badge(LinearLayout line,int resource,int shade,int size) {
        ImageView image=new ImageView(this);
        image.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        image.setImageResource(resource);
        image.setBackground(fill(shade,11,0));
        image.setClipToOutline(true);
        LinearLayout.LayoutParams imageParams=new LinearLayout.LayoutParams(dp(size),dp(size));
        imageParams.setMarginEnd(dp(12));
        line.addView(image,imageParams);
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dark=(getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES;
        canvas=dark?0xff0d1816:0xffeff5f1;
        surface=dark?0xff172522:0xfffcfefc;
        ink=dark?0xffedf8f3:0xff142822;
        muted=dark?0xffaec4bb:0xff4c665d;
        edge=dark?0xff2b4038:0xffdce9e1;
        accent=dark?0xff65ddb8:0xff12674e;
        ScrollView scroll=new ScrollView(this);
        scroll.setBackgroundColor(canvas);
        scroll.setFillViewport(true);
        form=new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(dp(18),dp(14),dp(18),dp(24));
        scroll.addView(form);
        scroll.setOnApplyWindowInsetsListener((view,insets)->{
            form.setPadding(dp(18)+insets.getSystemWindowInsetLeft(),dp(14)+insets.getSystemWindowInsetTop(),
                dp(18)+insets.getSystemWindowInsetRight(),dp(24)+insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(scroll);

        label(form,"EH GAMESHOP  •  SMS BRIDGE 1.3",12,accent,750).setLetterSpacing(.095f);
        TextView title=label(form,"Payment Monitoring",27,ink,800);
        if(android.os.Build.VERSION.SDK_INT>=28)title.setAccessibilityHeading(true);
        LinearLayout summary=card(form,0xff104132,0,15);
        date=label(summary,"TODAY  ·  DHAKA",12,0xffb1dfcd,700);
        label(summary,"Received in inbox",15,0xffe1f5ec,500);
        received=label(summary,"৳ —",34,0xffffffff,750);
        verified=label(summary,"৳ — verified by server",14,0xffb9f4de,650);

        LinearLayout breakdown=card(form,surface,edge,10);
        for(int i=0;i<PROVIDERS.length;i++) {
            LinearLayout line=row(breakdown);
            badge(line,LOGOS[i],BRANDS[i],38);
            LinearLayout provider=new LinearLayout(this);
            provider.setOrientation(LinearLayout.VERTICAL);
            line.addView(provider,new LinearLayout.LayoutParams(0,-2,1));
            label(provider,PROVIDERS[i],15,ink,700);
            counts[i]=label(provider,"— receipts",12,muted,0);
            amounts[i]=label(line,"৳ —",15,ink,700);
        }

        section("Bridge status");
        LinearLayout connection=card(form,surface,edge,5);
        net=indicator(connection,"Server");
        sms=indicator(connection,"SMS permission");
        background=indicator(connection,"Background service");
        heartbeat=indicator(connection,"Last heartbeat");
        pending=indicator(connection,"Pending receipts");
        status=label(connection,"",13,accent,500);
        status.setPadding(0,dp(5),0,0);
        sync=button(form,"Sync inbox",true);
        sync.setOnClickListener(v->{
            Sync.start(this);
            result.setText("ইনবক্স স্ক্যানের অনুরোধ দেওয়া হয়েছে। কিউ ও স্ক্যান ফল এখানেই দেখা যাবে।");
        });

        Button diagnostics=button(form,"Payment diagnostics",false);
        diagnostics.setOnClickListener(v->showPaymentDiagnostics());

        section("Payment activity");
        activity=card(form,surface,edge,5);
        label(activity,"রসিদের তথ্য লোড হচ্ছে…",14,muted,0);
        section("Settings and diagnostics");
        LinearLayout settings=card(form,surface,edge,6);
        health=button(settings,"১. সার্ভার পরীক্ষা",false);
        key=new EditText(this);
        key.setHint("SMS_WEBHOOK_SECRET");
        key.setTextColor(ink);
        key.setHintTextColor(muted);
        key.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        key.setSaveEnabled(false);
        key.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        settings.addView(key);
        test=button(settings,"২. কৃত্রিম রসিদ দিয়ে সংযোগ পরীক্ষা",false);
        start=button(settings,"রসিদ পাঠানো চালু করুন",true);
        stop=button(settings,"রসিদ পাঠানো বন্ধ করুন",false);
        update=button(settings,"Check for APK update",false);
        update.setOnClickListener(v->checkUpdate());
        Button power=button(settings,"Android battery settings",false);
        power.setOnClickListener(v->{
            try{startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));}
            catch(ActivityNotFoundException unavailable){startActivity(new Intent(Settings.ACTION_SETTINGS));}
        });
        result=label(settings,"",14,muted,500);
        result.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        label(settings,"পাঠানো চালু করলে শুধু শনাক্ত পেমেন্ট রসিদের মূল বার্তা, প্রেরক ও সময় সার্ভারে যায়।",13,muted,0);
        health.setOnClickListener(v->probe(false));
        test.setOnClickListener(v->probe(true));
        start.setOnClickListener(v->new AlertDialog.Builder(this)
            .setTitle("আসল রসিদ পাঠাবেন?")
            .setMessage("রসিদ পাঠালে অর্ডার বা বকেয়ার হিসাব স্বয়ংক্রিয়ভাবে যাচাই হতে পারে। অনুমোদিত পেমেন্ট ফোনেই চালু করুন।")
            .setNegativeButton("বাতিল",null)
            .setPositiveButton("অনুমতি দিয়ে চালু করুন",(d,i)->{
                if(!Sync.canRead(this))requestPermissions(new String[]{Manifest.permission.READ_SMS},1);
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
    }

    @Override protected void onResume() {
        super.onResume();
        refresh();
        Sync.start(this);
    }

    private void refresh(){
        if(form==null || isDestroyed())return;
        boolean live=Sync.enabled(this);
        SharedPreferences prefs=config(this);
        key.setVisibility(live?View.GONE:View.VISIBLE);
        test.setVisibility(live?View.GONE:View.VISIBLE);
        health.setVisibility(live?View.GONE:View.VISIBLE);
        health.setEnabled(!checking);
        test.setEnabled(!checking);
        key.setEnabled(!checking);
        start.setVisibility(!live && checkedKey!=null && !checking?View.VISIBLE:View.GONE);
        stop.setVisibility(live?View.VISIBLE:View.GONE);
        sync.setVisibility(live?View.VISIBLE:View.GONE);
        long at=prefs.getLong("lastSuccess",0);
        boolean fresh=at>0 && System.currentTimeMillis()-at<=TimeUnit.MINUTES.toMillis(45);
        String connected=prefs.getString("connection",prefs.getString("status",""));
        net.setText(!live?"Forwarding off":"denied".equals(connected)?"Access denied":
            "connect_failed".equals(connected)?"Retrying":"ok".equals(connected)&&fresh?"Connected":
            at>0?"Heartbeat stale":"Waiting for heartbeat");
        boolean permitted=Sync.canRead(this);
        sms.setText(permitted?"Allowed":"Not granted");
        boolean restricted=android.os.Build.VERSION.SDK_INT>=28 &&
            getSystemService(ActivityManager.class).isBackgroundRestricted();
        boolean optimized=!getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(getPackageName());
        background.setText(!live?"Off":restricted?"Restricted":optimized?"Scheduled · battery optimized":"Scheduled");
        heartbeat.setText(at>0?TIME.format(Instant.ofEpochMilli(at)):"—");
        pending.setText(Integer.toString(prefs.getInt("pending",0)));
        String message=switch(prefs.getString("syncState","")) {
            case "permission_denied" -> "Android App Settings থেকে SMS অনুমতি দিন।";
            case "database_failed" -> "কিউ পড়া যায়নি। ফোনে খালি স্টোরেজ পরীক্ষা করুন।";
            case "scan_failed" -> "ইনবক্স স্ক্যান ব্যর্থ। SMS অনুমতি পরীক্ষা করুন।";
            case "send_failed" -> "রসিদ পাঠানো যায়নি। কিউ থেকে আবার চেষ্টা হবে।";
            default -> restricted?"Android সেটিংসে ব্যাকগ্রাউন্ড চালানোর অনুমতি দিন।":
                live&&!fresh&&at>0?"অ্যাপ খুলে নেটওয়ার্ক ও Android ব্যাটারি সেটিংস দেখুন।":"";
        };
        int flags=prefs.getInt("formatMask",0);
        if(live && flags!=0) {
            java.util.List<String> names=new java.util.ArrayList<>();
            for(int i=0;i<3;i++)if((flags & (1<<i))!=0)names.add(PROVIDERS[i]);
            message+=(message.isEmpty()?"":"\n")+"অমিল ফরম্যাট · "+String.join(", ",names);
        }
        status.setText(live?message:"");
        status.setVisibility(live&&!message.isEmpty()?View.VISIBLE:View.GONE);
        form.removeCallbacks(readDashboard);
        form.postDelayed(readDashboard,200);
    }

    private void readDashboard() {
        if(isDestroyed())return;
        disk.execute(()->{
            LocalDate day=LocalDate.now(DHAKA);
            try(Outbox queue=new Outbox(this)) {
                Outbox.Dashboard snapshot=queue.dashboard(day.atStartOfDay(DHAKA).toInstant().toEpochMilli());
                runOnUiThread(()->renderDashboard(day,snapshot));
            } catch(RuntimeException failed) {
                runOnUiThread(()->{
                    if(isDestroyed())return;
                    activity.removeAllViews();
                    label(activity,"রসিদের কিউ পড়া যায়নি। খালি স্টোরেজ পরীক্ষা করুন।",14,muted,500);
                });
            }
        });
    }

    private String money(long amount) {
        return String.format(Locale.ENGLISH,"৳%,.2f",java.math.BigDecimal.valueOf(amount,2));
    }

    private void renderDashboard(LocalDate day,Outbox.Dashboard snapshot) {
        if(isDestroyed())return;
        date.setText("TODAY  ·  "+day.format(DateTimeFormatter.ofPattern("d MMM",Locale.ENGLISH)).toUpperCase(Locale.ENGLISH)+"  ·  DHAKA");
        long total=0,confirmed=0;
        for(int i=0;i<3;i++) {
            String name=PROVIDERS[i];
            Outbox.Total provider=snapshot.totals().stream().filter(t->t.provider().equals(name))
                .findFirst().orElse(new Outbox.Total(name,0,0,0));
            total+=provider.received();
            confirmed+=provider.verified();
            counts[i].setText(provider.count()==1?"1 receipt":provider.count()+" receipts");
            amounts[i].setText(money(provider.received()));
        }
        received.setText(money(total));
        verified.setText(money(confirmed)+" verified by server");
        pending.setText(Integer.toString(snapshot.pending()));
        activity.removeAllViews();
        if(snapshot.history().isEmpty())label(activity,"এখনও কোনো পেমেন্ট রসিদ নেই।",14,muted,0);
        for(Outbox.Activity item:snapshot.history()) {
            LinearLayout line=row(activity);
            int brand=0;
            for(int i=0;i<3;i++)if(PROVIDERS[i].equals(item.provider()))brand=BRANDS[i];
            badge(line,logo(item.provider()),brand,31);
            LinearLayout provider=new LinearLayout(this);
            provider.setOrientation(LinearLayout.VERTICAL);
            line.addView(provider,new LinearLayout.LayoutParams(0,-2,1));
            label(provider,item.provider()+"  "+money(item.amount()),14,ink,650);
            label(provider,TIME.format(Instant.ofEpochMilli(item.at())),11,muted,0);
            String state=switch(item.outcome()) {
                case "verified" -> "Verified";
                case "review" -> "Manual Review";
                case "duplicate" -> "Duplicate Prevented";
                case "retry" -> "Retry";
                case "stored" -> "Awaiting status";
                default -> "Pending";
            };
            TextView pill=label(line,state,11,item.outcome().equals("verified")?accent:muted,650);
            pill.setGravity(Gravity.CENTER);
            pill.setMaxWidth(dp(110));
            pill.setPadding(dp(8),dp(5),dp(8),dp(5));
            pill.setBackground(fill(canvas,9,edge));
        }
    }

    private void showPaymentDiagnostics() {
        SharedPreferences prefs=config(this);
        long scan=prefs.getLong("lastScan",0);
        int mask=prefs.getInt("formatMask",0);
        java.util.List<String> formats=new java.util.ArrayList<>();
        for(int i=0;i<PROVIDERS.length;i++)if((mask&(1<<i))!=0)formats.add(PROVIDERS[i]);
        String summary="Server: "+net.getText()+"\nSMS permission: "+sms.getText()+
            "\nBackground: "+background.getText()+"\nLast heartbeat: "+heartbeat.getText()+
            "\nLast inbox scan: "+(scan>0?TIME.format(Instant.ofEpochMilli(scan)):"—")+
            "\nPending receipts: "+pending.getText()+
            "\nUnrecognized formats: "+(formats.isEmpty()?"None reported":String.join(", ",formats))+
            "\n\nFormat tests use synthetic receipts only. No real payment is changed.";
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Payment diagnostics")
            .setMessage(summary).setNegativeButton("Close",null)
            .setPositiveButton("Run 5 checks",null).create();
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            if(!Sync.enabled(this)){
                dialog.setMessage(summary+"\n\nEnable forwarding after the setup connection test to run authenticated checks.");
                return;
            }
            v.setEnabled(false);
            dialog.setMessage(summary+"\n\nChecking server…");
            executor.execute(()->{
                String[] stage={"SERVER"};
                java.util.List<String> completed=new java.util.ArrayList<>();
                try{
                    BridgeApi bridge=new BridgeApi(Credential.read(prefs));
                    bridge.health();
                    boolean ready=BridgeApi.probeAll(bridge::send,name->{
                        if(!stage[0].equals("SERVER"))completed.add(stage[0]+" ✓");
                        stage[0]=name;
                        String progress=summary+"\n\n"+String.join("\n",completed)+"\n"+name+" …";
                        runOnUiThread(()->{if(dialog.isShowing())dialog.setMessage(progress);});
                    });
                    completed.add(stage[0]+" ✓");
                    String message=summary+"\n\n"+String.join("\n",completed)+
                        (ready?"\n\n5/5 checks passed.":"\n\nServer protocol update required.")+
                        "\nbKash NPSB is a proposed format; real SMS confirmation is pending.";
                    runOnUiThread(()->{if(dialog.isShowing()){dialog.setMessage(message);v.setEnabled(true);}});
                }catch(Exception failure){
                    String message=summary+"\n\n"+String.join("\n",completed)+"\n"+ConnectionReport.explain(stage[0],failure);
                    runOnUiThread(()->{if(dialog.isShowing()){dialog.setMessage(message);v.setEnabled(true);}});
                }
            });
        });
    }

    private void checkUpdate() {
        update.setEnabled(false);
        result.setText("প্রকাশিত APK সংস্করণ দেখা হচ্ছে…");
        executor.execute(()->{
            try {
                UpdateCheck.Release release=UpdateCheck.check(this);
                runOnUiThread(()->{
                    if(isDestroyed())return;
                    update.setEnabled(true);
                    if(release==null){result.setText("এই ফোনে সর্বশেষ সংস্করণ আছে।");return;}
                    result.setText("নতুন সংস্করণ "+release.version()+" আছে।");
                    new AlertDialog.Builder(this).setTitle("EH SMS Bridge "+release.version())
                        .setMessage("সাইনিং সার্টিফিকেট ও APK যাচাই করার পর Android ইনস্টল করার অনুমতি চাইবে।")
                        .setNegativeButton("পরে",null).setPositiveButton("ডাউনলোড",(d,i)->download(release)).show();
                });
            } catch(Exception failed) { updateMessage("আপডেট সার্ভার যাচাই করা যায়নি। পরে চেষ্টা করুন।"); }
        });
    }

    private void download(UpdateCheck.Release release) {
        update.setEnabled(false);
        result.setText("APK ডাউনলোড ও সাইনিং যাচাই হচ্ছে…");
        executor.execute(()->{
            try {
                Intent install=UpdateCheck.download(this,release);
                runOnUiThread(()->{
                    if(isDestroyed())return;
                    update.setEnabled(true);
                    result.setText("সাইন করা APK যাচাই হয়েছে। Android-এর Update বোতাম ব্যবহার করুন।");
                    try { startActivity(install); }
                    catch(ActivityNotFoundException unavailable) { result.setText("এই ফোনে APK ইনস্টলার খোলা যায়নি।"); }
                    catch(SecurityException blocked) { result.setText("Android সেটিংসে EH SMS Bridge থেকে APK আপডেটের অনুমতি দিন।"); }
                });
            } catch(Exception failed) { updateMessage("APK যাচাই ব্যর্থ। ইনস্টল শুরু হয়নি।"); }
        });
    }

    private void updateMessage(String message) {
        runOnUiThread(()->{
            if(isDestroyed())return;
            update.setEnabled(true);
            result.setText(message);
        });
    }

    private void probe(boolean authenticate){
        String token=authenticate?key.getText().toString().trim().replaceFirst("(?i)^Bearer\\s+",""):"";
        checkedKey=null;
        if(authenticate && !token.matches("[!-~]{16,256}")){
            refresh();
            result.setText("KEY-FORMAT\n১৬–২৫৬ অক্ষরের গোপন মান দিন।");return;
        }
        key.setText("");
        checking=true;
        refresh();
        result.setText("সার্ভারের নিরাপদ সংযোগ যাচাই হচ্ছে…");
        executor.execute(()->{
            String[] stage={"SERVER"};
            try{
                BridgeApi api=new BridgeApi(token);
                api.health();
                if(!authenticate){
                    complete(null,"SERVER-OK\nসার্ভার সংযুক্ত। এবার গোপন মান দিয়ে ২ নম্বর বোতাম চাপুন।");
                    return;
                }
                boolean ready=BridgeApi.probe(api::send,name->{
                    stage[0]=name;
                    runOnUiThread(()->result.setText(name+" • পরীক্ষার রসিদ যাচাই হচ্ছে…"));
                });
                complete(ready?token:null,ready?"TEST-OK\n৩/৩ সফল। সার্ভার প্রস্তুত। রসিদ পাঠানো এখনো বন্ধ।":
                    "TEST-UPDATE\n৩/৩ সফল। সার্ভারে ব্রিজের আপডেট বাকি। রসিদ পাঠানো বন্ধ।");
            }catch(Exception failed){complete(null,ConnectionReport.explain(stage[0],failed));}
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
        refresh();
    }
    @Override protected void onDestroy(){
        config(this).unregisterOnSharedPreferenceChangeListener(changes);
        checkedKey=null;
        form.removeCallbacks(readDashboard);
        disk.shutdownNow();
        executor.shutdownNow();
        super.onDestroy();
    }
}
