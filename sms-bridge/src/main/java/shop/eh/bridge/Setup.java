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
import org.json.JSONArray;
import org.json.JSONObject;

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
    private LinearLayout form,activity,header,nav;
    private ScrollView scroll;
    private final LinearLayout[] pages=new LinearLayout[4];
    private final TextView[] navLabels=new TextView[4];
    private final int[] pageIcons={R.drawable.tab_overview,R.drawable.tab_payments,R.drawable.tab_diagnostics,R.drawable.tab_settings};
    private final String[] pageNames={"Overview","Payments","Diagnostics","Settings"};
    private TextView systemState,scanStatus,adminState;
    private int selectedPage=0,providerFilter=0;
    private Outbox.Dashboard lastDashboard;
    private final TextView[] amounts=new TextView[3];
    private final TextView[] counts=new TextView[3];
    private String checkedKey;
    private boolean checking,dark;
    private int canvas,surface,ink,muted,edge,accent;
    private TextView receiptCount,verifiedShare,queueMetric;
    private ChannelChart channelChart;
    private final TextView[] filterChips=new TextView[4];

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
        line.setIncludeFontPadding(false);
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
        b.setTextSize(13);
        b.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        b.setStateListAnimator(null);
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

    private void section(LinearLayout parent,String text){
        TextView title=label(parent,text,18,ink,700);
        title.setPadding(0,dp(20),0,dp(6));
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
        String theme=config(this).getString("displayTheme","system");
        dark="dark".equals(theme)||("system".equals(theme)&&(getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES);
        canvas=dark?0xff090b0f:0xfff4f5f7;
        surface=dark?0xff14171d:0xffffffff;
        ink=dark?0xfff0f2f5:0xff18212d;
        muted=dark?0xffa5aebb:0xff576372;
        edge=dark?0xff282d36:0xffe1e5eb;
        accent=dark?0xff70ddb0:0xff08735e;
        if(android.os.Build.VERSION.SDK_INT>=27&&!dark){
            View decor=getWindow().getDecorView();
            decor.setSystemUiVisibility(decor.getSystemUiVisibility()|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        LinearLayout root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(canvas);
        root.setOnApplyWindowInsetsListener((view,insets)->{
            root.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(root);
        header=new LinearLayout(this);
        header.setOrientation(LinearLayout.VERTICAL);
        header.setPadding(dp(20),dp(16),dp(20),dp(12));
        root.addView(header,new LinearLayout.LayoutParams(-1,-2));
        label(header,"EH GAMESHOP   /   PAYMENT INTELLIGENCE",10,accent,750).setLetterSpacing(.10f);
        TextView title=label(header,"EH SMS AutoVerify",25,ink,750);
        title.setPadding(0,dp(7),0,dp(6));
        if(android.os.Build.VERSION.SDK_INT>=28)title.setAccessibilityHeading(true);
        systemState=label(header,"Checking bridge status…",12,muted,500);
        scroll=new ScrollView(this);
        scroll.setFillViewport(true);
        root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        form=new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(dp(18),dp(2),dp(18),dp(20));
        scroll.addView(form);
        for(int i=0;i<pages.length;i++){
            pages[i]=new LinearLayout(this);
            pages[i].setOrientation(LinearLayout.VERTICAL);
            form.addView(pages[i],new LinearLayout.LayoutParams(-1,-2));
        }
        nav=new LinearLayout(this);
        nav.setPadding(dp(5),dp(5),dp(5),dp(5));
        nav.setBackground(fill(surface,22,edge));
        LinearLayout.LayoutParams navParams=new LinearLayout.LayoutParams(-1,-2);
        navParams.setMargins(dp(12),dp(5),dp(12),dp(8));
        root.addView(nav,navParams);
        for(int i=0;i<pages.length;i++){
            final int index=i;
            TextView tab=new TextView(this);
            tab.setGravity(Gravity.CENTER);
            tab.setText(pageNames[i]);
            tab.setTextSize(12);
            tab.setMinHeight(dp(54));
            tab.setPadding(dp(2),dp(6),dp(2),dp(6));
            tab.setCompoundDrawablePadding(dp(3));
            tab.setCompoundDrawablesRelativeWithIntrinsicBounds(0,pageIcons[i],0,0);
            tab.setContentDescription(pageNames[i]);
            nav.addView(tab,new LinearLayout.LayoutParams(0,-2,1));
            navLabels[i]=tab;
            tab.setOnClickListener(v->selectPage(index));
        }
        LinearLayout overview=pages[0],payments=pages[1],diagnosticsPage=pages[2],settingsPage=pages[3];
        LinearLayout summary=card(overview,0xff122b30,0,4);
        GradientDrawable heroGradient=new GradientDrawable(GradientDrawable.Orientation.TL_BR,
            new int[]{0xff142d35,0xff10251f,0xff143c32});
        heroGradient.setCornerRadius(dp(24));
        heroGradient.setStroke(dp(1),0xff31554b);
        summary.setBackground(heroGradient);
        summary.setPadding(dp(20),dp(18),dp(20),dp(18));
        date=label(summary,"TODAY  ·  DHAKA",11,0xffb5d9cb,700);
        date.setLetterSpacing(.06f);
        label(summary,"Received in inbox",13,0xffd1e4dd,500).setPadding(0,dp(14),0,dp(6));
        received=label(summary,"৳ —",38,0xfff6fffb,750);
        received.setFontFeatureSettings("tnum");
        verified=label(summary,"৳ — verified by server",13,0xff90dfb9,650);
        verified.setPadding(0,dp(12),0,dp(10));
        channelChart=new ChannelChart(this);
        summary.addView(channelChart,new LinearLayout.LayoutParams(-1,dp(14)));
        label(summary,"Share by payment channel",10,0xffb5d9cb,500).setPadding(0,dp(7),0,0);
        LinearLayout metrics=row(overview);
        metrics.setPadding(0,dp(12),0,0);
        receiptCount=metric(metrics,"Receipts");
        verifiedShare=metric(metrics,"Verified value");
        queueMetric=metric(metrics,"Pending queue");

        section(overview,"Payment channels");
        LinearLayout breakdown=card(overview,surface,edge,6);
        for(int i=0;i<PROVIDERS.length;i++) {
            LinearLayout line=row(breakdown);
            badge(line,LOGOS[i],BRANDS[i],38);
            LinearLayout provider=new LinearLayout(this);
            provider.setOrientation(LinearLayout.VERTICAL);
            line.addView(provider,new LinearLayout.LayoutParams(0,-2,1));
            label(provider,PROVIDERS[i],15,ink,700);
            counts[i]=label(provider,"— receipts",12,muted,0);
            amounts[i]=label(line,"৳ —",15,ink,700);
            final int filter=i+1;
            line.setOnClickListener(v->{providerFilter=filter;selectPage(1);if(lastDashboard!=null)renderActivity(lastDashboard);});
        }

        Button viewPayments=button(overview,"View payment activity  ›",false);
        viewPayments.setOnClickListener(v->{providerFilter=0;selectPage(1);if(lastDashboard!=null)renderActivity(lastDashboard);});
        section(diagnosticsPage,"System health");
        LinearLayout connection=card(diagnosticsPage,surface,edge,5);
        net=indicator(connection,"Server");
        sms=indicator(connection,"SMS permission");
        background=indicator(connection,"Background service");
        heartbeat=indicator(connection,"Last heartbeat");
        pending=indicator(connection,"Pending receipts");
        scanStatus=indicator(connection,"Last inbox scan");
        status=label(connection,"",13,accent,500);
        status.setPadding(0,dp(5),0,0);
        sync=button(diagnosticsPage,"Sync inbox",true);
        sync.setOnClickListener(v->{
            Sync.start(this);
            Toast.makeText(this,"Inbox scan requested",Toast.LENGTH_SHORT).show();
        });

        Button queue=button(diagnosticsPage,"Recovery queue  ›",false);
        queue.setOnClickListener(v->showRecoveryQueue());
        Button server=button(diagnosticsPage,"Server diagnostics  ›",false);
        server.setOnClickListener(v->showServerDiagnostics());
        Button diagnostics=button(diagnosticsPage,"Run payment format diagnostics",false);
        diagnostics.setOnClickListener(v->showPaymentDiagnostics());

        section(payments,"Payment history");
        Button serverHistory=button(payments,"Server history & analytics  ›",false);
        serverHistory.setOnClickListener(v->showServerHistory());
        label(payments,"DEVICE INBOX  ·  LATEST 30",11,muted,700).setPadding(0,dp(13),0,0);
        LinearLayout filters=row(payments);
        String[] filterNames={"All","bKash","Nagad","Rocket"};
        for(int i=0;i<filterNames.length;i++){
            final int filter=i;
            TextView chip=new TextView(this);
            chip.setText(filterNames[i]);chip.setTextColor(ink);chip.setTextSize(12);
            chip.setGravity(Gravity.CENTER);chip.setMinHeight(dp(44));
            LinearLayout.LayoutParams fp=new LinearLayout.LayoutParams(0,-2,1);fp.setMarginEnd(dp(3));
            filters.addView(chip,fp);
            filterChips[i]=chip;
            chip.setBackground(fill(surface,10,edge));
            chip.setOnClickListener(v->{providerFilter=filter;if(lastDashboard!=null)renderActivity(lastDashboard);});
        }
        activity=card(payments,surface,edge,5);
        label(activity,"Loading receipt activity…",14,muted,0);
        section(settingsPage,"Admin access");
        LinearLayout admin=card(settingsPage,surface,edge,5);
        adminState=label(admin,"",13,muted,500);
        Button manage=button(admin,"Manage read-only access  ›",false);
        manage.setOnClickListener(v->showAdminAccess());
        section(settingsPage,"Appearance");
        LinearLayout appearance=card(settingsPage,surface,edge,5);
        label(appearance,"Color theme",14,ink,650);
        label(appearance,"Choose a dashboard theme independent of your phone setting.",12,muted,400).setPadding(0,dp(5),0,dp(5));
        Button themeButton=button(appearance,"Theme  ·  "+theme,false);
        themeButton.setOnClickListener(v->{
            String[] values={"system","dark","light"};
            AlertDialog choose=new AlertDialog.Builder(this).setTitle("Appearance")
                .setSingleChoiceItems(new String[]{"Follow system","Obsidian dark","Porcelain light"},
                    "dark".equals(theme)?1:"light".equals(theme)?2:0,(dialog,index)->{
                    config(this).edit().putString("displayTheme",values[index]).apply();
                    dialog.dismiss();recreate();
                }).setNegativeButton("Cancel",null).create();
            showCaptureAware(choose,false);
        });
        section(settingsPage,"Privacy & display");
        LinearLayout privacy=card(settingsPage,surface,edge,5);
        Switch capture=new Switch(this);
        capture.setText("Screenshot protection");
        capture.setTextColor(ink);
        capture.setTextSize(14);
        capture.setMinHeight(dp(48));
        capture.setChecked(config(this).getBoolean("protectScreenshots",false));
        privacy.addView(capture,new LinearLayout.LayoutParams(-1,-2));
        label(privacy,"Off allows screenshots and recordings of payment screens. Hide personal and financial details before sharing. Credential entry remains protected.",12,muted,400);
        capture.setOnCheckedChangeListener((button,checked)->{
            config(this).edit().putBoolean("protectScreenshots",checked).apply();
            applyCapturePolicy();
        });
        section(settingsPage,"Forwarding & updates");
        LinearLayout settings=card(settingsPage,surface,edge,6);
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
        selectPage(Sync.enabled(this)?0:3);
        config(this).registerOnSharedPreferenceChangeListener(changes);
        refresh();
    }

    private TextView metric(LinearLayout parent,String name){
        LinearLayout tile=new LinearLayout(this);
        tile.setOrientation(LinearLayout.VERTICAL);
        tile.setBackground(fill(surface,16,edge));
        tile.setPadding(dp(10),dp(13),dp(8),dp(13));
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(0,-2,1);
        if(parent.getChildCount()>0)p.setMarginStart(dp(6));
        parent.addView(tile,p);
        TextView value=label(tile,"—",21,ink,750);
        value.setFontFeatureSettings("tnum");
        label(tile,name,10,muted,500).setPadding(0,dp(5),0,0);
        return value;
    }

    private final class ChannelChart extends View {
        private final android.graphics.Paint paint=new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        private final long[] values=new long[3];
        ChannelChart(Context context){super(context);setContentDescription("Payment channel distribution: loading");}
        void update(long[] amounts){
            System.arraycopy(amounts,0,values,0,values.length);
            setContentDescription("Payment channel distribution: bKash "+money(values[0])+", Nagad "+money(values[1])+", Rocket "+money(values[2]));
            invalidate();
        }
        @Override protected void onDraw(android.graphics.Canvas c){
            super.onDraw(c);
            float w=getWidth(),h=getHeight();
            if(w<=0||h<=0)return;
            android.graphics.RectF track=new android.graphics.RectF(0,0,w,h);
            paint.setColor(0xff39544d);c.drawRoundRect(track,h/2,h/2,paint);
            double total=0;for(long n:values)total+=Math.max(0,n);
            if(total<=0)return;
            android.graphics.Path clip=new android.graphics.Path();
            clip.addRoundRect(track,h/2,h/2,android.graphics.Path.Direction.CW);
            c.save();c.clipPath(clip);
            float x=0;
            for(int i=0;i<values.length;i++){
                float width=(float)(w*(Math.max(0,values[i])/total));
                paint.setColor(BRANDS[i]);c.drawRect(x,0,Math.min(w,x+width),h,paint);x+=width;
            }
            c.restore();
        }
    }

    private void selectPage(int page){
        boolean changed=selectedPage!=page;
        selectedPage=page;
        for(int i=0;i<pages.length;i++){
            pages[i].setVisibility(i==page?View.VISIBLE:View.GONE);
            navLabels[i].setTextColor(i==page?accent:muted);
            navLabels[i].setCompoundDrawableTintList(android.content.res.ColorStateList.valueOf(i==page?accent:muted));
            navLabels[i].setTypeface(Typeface.DEFAULT,i==page?Typeface.BOLD:Typeface.NORMAL);
            navLabels[i].setBackground(fill(i==page?(dark?0xff192b25:0xffe4f2eb):surface,10,0));
            navLabels[i].setSelected(i==page);
        }
        applyCapturePolicy();
        scroll.scrollTo(0,0);
        if(changed&&pages[page].isLaidOut()){
            pages[page].setAlpha(.75f);
            pages[page].animate().alpha(1f).setDuration(140).start();
        }
    }

    @Override protected void onResume() {
        super.onResume();
        refresh();
        Sync.start(this);
    }

    private void refresh(){
        if(form==null || isDestroyed())return;
        refreshAdminAccess();
        boolean live=Sync.enabled(this);
        SharedPreferences prefs=config(this);
        key.setVisibility(live?View.GONE:View.VISIBLE);
        applyCapturePolicy();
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
        long scanned=prefs.getLong("lastScan",0);
        scanStatus.setText(scanned>0?TIME.format(Instant.ofEpochMilli(scanned)):"—");
        systemState.setText(net.getText()+"   ·   "+(permitted?"SMS access allowed":"SMS access needed"));
        systemState.setTextColor(live&&fresh&&permitted&&"ok".equals(connected)&&!restricted?accent:muted);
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
        long total=0,confirmed=0,number=0;
        long[] channelAmounts=new long[3];
        for(int i=0;i<3;i++) {
            String name=PROVIDERS[i];
            Outbox.Total provider=snapshot.totals().stream().filter(t->t.provider().equals(name))
                .findFirst().orElse(new Outbox.Total(name,0,0,0));
            total+=provider.received();
            confirmed+=provider.verified();
            number+=provider.count();channelAmounts[i]=provider.received();
            counts[i].setText(provider.count()==1?"1 receipt":provider.count()+" receipts");
            amounts[i].setText(money(provider.received()));
        }
        received.setText(money(total));
        verified.setText(money(confirmed)+" verified by server");
        receiptCount.setText(Long.toString(number));
        verifiedShare.setText(total>0?String.format(Locale.ENGLISH,"%.0f%%",100d*confirmed/total):"—");
        queueMetric.setText(Integer.toString(snapshot.pending()));
        channelChart.update(channelAmounts);
        pending.setText(Integer.toString(snapshot.pending()));
        lastDashboard=snapshot;
        renderActivity(snapshot);
    }

    private String outcomeText(String outcome){
        return switch(outcome){
            case "verified" -> "Verified";
            case "review" -> "Manual review";
            case "duplicate" -> "Duplicate prevented";
            case "retry" -> "Retry";
            case "stored" -> "Awaiting status";
            default -> "Pending";
        };
    }

    private void renderActivity(Outbox.Dashboard snapshot){
        activity.removeAllViews();
        for(int i=0;i<filterChips.length;i++)if(filterChips[i]!=null){
            boolean active=i==providerFilter;
            filterChips[i].setTextColor(active?accent:muted);
            filterChips[i].setSelected(active);
            filterChips[i].setBackground(fill(active?(dark?0xff192b25:0xffe4f2eb):surface,12,active?accent:edge));
        }
        java.util.List<Outbox.Activity> filtered=snapshot.history().stream()
            .filter(item->providerFilter==0||PROVIDERS[providerFilter-1].equals(item.provider())).collect(java.util.stream.Collectors.toList());
        label(activity,providerFilter==0?"ALL CHANNELS":PROVIDERS[providerFilter-1].toUpperCase(Locale.ROOT),11,muted,700).setPadding(0,dp(3),0,dp(8));
        if(filtered.isEmpty())label(activity,"No matching recent receipts.",14,muted,0);
        for(Outbox.Activity item:filtered) {
            LinearLayout line=row(activity);
            int brand=0;
            for(int i=0;i<3;i++)if(PROVIDERS[i].equals(item.provider()))brand=BRANDS[i];
            badge(line,logo(item.provider()),brand,31);
            LinearLayout provider=new LinearLayout(this);
            provider.setOrientation(LinearLayout.VERTICAL);
            line.addView(provider,new LinearLayout.LayoutParams(0,-2,1));
            label(provider,item.provider()+"  "+money(item.amount()),14,ink,650);
            label(provider,TIME.format(Instant.ofEpochMilli(item.at())),11,muted,0);
            String state=outcomeText(item.outcome());
            TextView pill=label(line,state,11,item.outcome().equals("verified")?accent:muted,650);
            pill.setGravity(Gravity.CENTER);
            pill.setMaxWidth(dp(110));
            pill.setPadding(dp(8),dp(5),dp(8),dp(5));
            pill.setBackground(fill(canvas,9,0));
            line.setMinimumHeight(dp(64));
            line.setOnClickListener(v->showReceipt(item));
            line.setContentDescription(item.provider()+" "+money(item.amount())+" "+state+". Open details");
        }
    }

    private ScrollView detailView(LinearLayout body) {
        ScrollView view=new ScrollView(this);
        view.setFillViewport(true);
        view.setBackgroundColor(canvas);
        view.addView(body);
        return view;
    }

    private LinearLayout detailBody() {
        LinearLayout panel=new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(18),dp(8),dp(18),dp(18));
        panel.setBackgroundColor(canvas);
        return panel;
    }

    private void applyCapturePolicy() {
        // Keep credential entry protected even when capture is enabled elsewhere.
        boolean credentialEntry=selectedPage==3&&!Sync.enabled(this);
        if(config(this).getBoolean("protectScreenshots",false)||credentialEntry)
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    private void showSecure(AlertDialog dialog) {
        showCaptureAware(dialog,false);
    }

    private void showCaptureAware(AlertDialog dialog,boolean credentialEntry) {
        if(dialog.getWindow()!=null){
            if(credentialEntry||config(this).getBoolean("protectScreenshots",false))
                dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else dialog.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
        dialog.show();
    }

    private boolean requireAdminAccess() {
        if(AdminApi.configured(this))return true;
        showAdminAccess();
        return false;
    }

    private void refreshAdminAccess() {
        if(adminState!=null)adminState.setText(AdminApi.configured(this)?"Read-only code stored on this phone":
            "Connect an admin code to view server-side order and account details.");
    }

    private void showAdminAccess() {
        LinearLayout body=detailBody();
        label(body,"In the bot’s private admin chat, send /smsadmin. Paste the 8-hour code here.",14,ink,500);
        EditText input=new EditText(this);
        input.setHint("Admin access code");
        input.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        input.setSaveEnabled(false);
        input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        input.setImeOptions(android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        body.addView(input);
        TextView feedback=label(body,"",13,muted,500);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Read-only admin access").setView(detailView(body))
            .setPositiveButton("Connect",null).setNegativeButton("Close",null)
            .setNeutralButton("Remove from phone",(d,i)->{AdminApi.disconnect(this);refreshAdminAccess();}).create();
        showCaptureAware(dialog,true);
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view->{
            String token=input.getText().toString().trim();
            if(!AdminApi.validToken(token)){feedback.setText("Use the code issued by /smsadmin.");return;}
            input.setText("");
            feedback.setText("Checking access…");
            view.setEnabled(false);
            executor.execute(()->{
                try{
                    new AdminApi(token).connect(this);
                    runOnUiThread(()->{if(isDestroyed())return;refreshAdminAccess();if(dialog.isShowing())dialog.dismiss();});
                }catch(Exception failed){
                    runOnUiThread(()->{if(dialog.isShowing()){feedback.setText(AdminApi.message(failed));view.setEnabled(true);}});
                }
            });
        });
    }

    private void showServerHistory() {
        if(!requireAdminAccess())return;
        LinearLayout content=detailBody();
        label(content,"RECEIPTS BY CHANNEL",11,accent,750).setLetterSpacing(.08f);
        label(content,"Server history uses the time each receipt reached the server.",13,muted,500);
        Spinner provider=filter(content,new String[]{"All providers","bKash","Nagad","Rocket"});
        Spinner status=filter(content,new String[]{"All outcomes","Verified","Manual review","Duplicate prevented"});
        Spinner days=filter(content,new String[]{"Last 7 days","Last 24 hours","Last 30 days"});
        Button reload=button(content,"Refresh receipts",false);
        LinearLayout results=card(content,surface,edge,9);
        Button more=button(content,"Load more",false);
        more.setVisibility(View.GONE);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Server payments").setView(detailView(content))
            .setNegativeButton("Close",null).create();
        showSecure(dialog);
        int[] request={0}, next={-1};
        String[] filters={null};
        java.util.function.IntConsumer load=offset->{
            final int p=provider.getSelectedItemPosition(),st=status.getSelectedItemPosition(),d=days.getSelectedItemPosition();
            if(p<0||st<0||d<0)return;
            String active=p+":"+st+":"+d;
            if(offset==0&&active.equals(filters[0]))return;
            filters[0]=active;
            final int ticket=++request[0];
            if(offset==0){
                results.removeAllViews();
                label(results,"Loading server receipts…",13,muted,500);
            }
            more.setVisibility(View.GONE);
            executor.execute(()->{
                try{
                    String[] statuses={null,"verified","review","duplicate"};
                    JSONObject data=AdminApi.from(this).payments(p==0?null:PROVIDERS[p-1],statuses[st],new int[]{7,1,30}[d],offset);
                    runOnUiThread(()->{
                        if(!dialog.isShowing()||ticket!=request[0])return;
                        if(offset==0)showServerTotals(results,data,p);
                        JSONArray receipts=data.optJSONArray("items");
                        if(offset==0&&(receipts==null||receipts.length()==0))label(results,"No server receipts match these filters.",14,muted,500);
                        if(receipts!=null)for(int i=0;i<receipts.length();i++){
                            JSONObject item=receipts.optJSONObject(i);
                            if(item!=null)addServerReceipt(results,item);
                        }
                        next[0]=data.isNull("nextOffset")?-1:data.optInt("nextOffset",-1);
                        more.setVisibility(next[0]>=0?View.VISIBLE:View.GONE);
                    });
                }catch(Exception failure){
                    runOnUiThread(()->{
                        if(dialog.isShowing()&&ticket==request[0]){
                            if(offset==0)results.removeAllViews();
                            label(results,AdminApi.message(failure),13,muted,500);

                        }
                    });
                }
            });
        };
        reload.setOnClickListener(v->{filters[0]=null;load.accept(0);});
        more.setOnClickListener(v->{if(next[0]>=0)load.accept(next[0]);});
        AdapterView.OnItemSelectedListener changed=new AdapterView.OnItemSelectedListener(){
            @Override public void onItemSelected(AdapterView<?> parent,View view,int position,long id){load.accept(0);}
            @Override public void onNothingSelected(AdapterView<?> parent){}
        };
        for(Spinner spinner:new Spinner[]{provider,status,days})spinner.setOnItemSelectedListener(changed);
    }

    private Spinner filter(LinearLayout parent,String[] entries) {
        Spinner spinner=new Spinner(this);
        ArrayAdapter<String> adapter=new ArrayAdapter<>(this,android.R.layout.simple_spinner_item,entries);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        spinner.setAdapter(adapter);
        spinner.setMinimumHeight(dp(44));
        parent.addView(spinner,new LinearLayout.LayoutParams(-1,-2));
        return spinner;
    }

    private void showServerTotals(LinearLayout box,JSONObject data,int provider) {
        box.removeAllViews();
        label(box,"CHANNEL TOTALS  ·  ALL OUTCOMES",11,accent,750).setLetterSpacing(.055f);
        JSONArray totals=data.optJSONArray("totals");
        if(totals!=null)for(int i=0;i<totals.length();i++){
            JSONObject item=totals.optJSONObject(i);
            if(item==null||(provider!=0&&!PROVIDERS[provider-1].equals(item.optString("provider"))))continue;
            indicator(box,item.optString("provider")).setText(money(item.optLong("verifiedMinor"))+" verified");
            label(box,item.optInt("verifiedCount")+" verified · "+item.optInt("receivedCount")+" received · "+
                money(item.optLong("receivedMinor"))+" received",12,muted,0).setPadding(0,0,0,dp(8));
        }
        if(!data.optBoolean("complete",false))label(box,"The server returned a limited archive range. Totals may be incomplete.",12,muted,500);
    }

    private void addServerReceipt(LinearLayout box,JSONObject data) {
        String provider=data.optString("provider"),key=data.optString("id");
        long amount=data.isNull("amountMinor")?-1:data.optLong("amountMinor",-1);
        long at=stamp(data,"receivedAt");
        TextView entry=label(box,provider+"   "+(amount<0?"Amount unavailable":money(amount))+"   "+outcomeText(data.optString("status"))+
            "\n"+(at>0?time(at):displayDate(data,"ingestedAt")+" · server received")+"   ›",13,ink,650);
        entry.setPadding(0,dp(12),0,dp(12));
        String receipt=data.isNull("receiptId")?key:data.optString("receiptId",key);
        entry.setOnClickListener(v->showReceipt(new Outbox.Activity(receipt,provider,amount,at,data.optString("status")),key));
    }

    private void showRecoveryQueue() {
        LinearLayout body=detailBody();
        label(body,"Receipts stored on this phone and waiting for a durable server acknowledgement.",13,muted,500);
        TextView loading=label(body,"Reading device queue…",14,ink,500);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Recovery queue").setView(detailView(body))
            .setNegativeButton("Close",null).create();
        showSecure(dialog);
        disk.execute(()->{
            try(Outbox db=new Outbox(this)){
                int total=db.count();
                var queue=db.recoveryQueue();
                runOnUiThread(()->{
                    if(!dialog.isShowing())return;
                    loading.setText(total==0?"Queue is clear":total+" pending · "+queue.size()+" shown");
                    String current=syncReason(config(this).getString("syncState",""));
                    if(!current.isEmpty())label(body,current,13,muted,500);
                    for(Outbox.QueueItem item:queue){
                        LinearLayout cell=card(body,surface,edge,7);
                        label(cell,(item.provider()==null?"Payment receipt":item.provider())+
                            (item.amount()<0?"":"  ·  "+money(item.amount())),14,ink,700);
                        label(cell,time(item.received())+"  ·  Attempts "+item.attempts(),12,muted,500);
                    }
                });
            }catch(RuntimeException error){
                runOnUiThread(()->{if(dialog.isShowing())loading.setText("Local database unavailable. Check device storage.");});
            }
        });
    }

    private static String syncReason(String state) {
        return switch(state){
            case "send_failed" -> "Last upload failed. The queue will retry.";
            case "scan_failed" -> "Last inbox scan failed. Check SMS permission.";
            case "database_failed" -> "The local queue could not be read. Check device storage.";
            case "permission_denied" -> "SMS permission is off.";
            default -> "";
        };
    }

    private void showServerDiagnostics() {
        if(!requireAdminAccess())return;
        LinearLayout body=detailBody();
        TextView status=label(body,"Loading the last server heartbeat…",14,muted,500);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Server diagnostics").setView(detailView(body))
            .setNegativeButton("Close",null).create();
        showSecure(dialog);
        executor.execute(()->{
            try{
                JSONObject report=AdminApi.from(this).diagnostics();
                runOnUiThread(()->{
                    if(!dialog.isShowing())return;
                    status.setText("Last report recorded by the server");
                    indicator(body,"Last heartbeat").setText(displayDate(report,"lastHeartbeatAt"));
                    indicator(body,"Pending at heartbeat").setText(value(report,"pending"));
                    indicator(body,"Worker state").setText(value(report,"state").replace('_',' '));
                });
            }catch(Exception failure){runOnUiThread(()->{if(dialog.isShowing())status.setText(AdminApi.message(failure));});}
        });
    }

    private static long stamp(JSONObject obj,String key) {
        try{return Instant.parse(obj.optString(key)).toEpochMilli();}
        catch(RuntimeException invalid){return 0;}
    }

    private String time(long stamp) {
        return stamp>0?TIME.format(Instant.ofEpochMilli(stamp)):"Unavailable";
    }

    private String displayDate(JSONObject data,String key) {
        return time(stamp(data,key));
    }

    private static String value(JSONObject data,String key) {
        return data.isNull(key)?"Unavailable":data.optString(key,"Unavailable");
    }

    private void moneyField(LinearLayout panel,String name,JSONObject data,String key) {
        double amount=data.optDouble(key,Double.NaN);
        indicator(panel,name).setText(Double.isFinite(amount)?money(Math.round(amount*100)):"Unavailable");
    }

    private void renderAccount(LinearLayout body,JSONObject data) {
        JSONObject account=data.optJSONObject("account"),order=data.optJSONObject("order"),due=data.optJSONObject("settlement");
        if(account!=null){
            indicator(body,"Account type").setText(value(account,"kind"));
            indicator(body,"Account name").setText(value(account,"name"));
            indicator(body,"Account ID").setText(value(account,"id"));
        }else label(body,"No verified account is linked to this receipt.",13,muted,500);
        if(order!=null){
            indicator(body,"Order").setText(value(order,"id"));
            indicator(body,"Order status").setText(value(order,"status"));
            if(!order.isNull("deliveryStatus"))indicator(body,"Delivery status").setText(value(order,"deliveryStatus"));
            JSONArray products=order.optJSONArray("products");
            if(products!=null)for(int i=0;i<products.length();i++){
                JSONObject product=products.optJSONObject(i);
                if(product!=null)indicator(body,value(product,"name")).setText(value(product,"status"));
            }
            if((products==null||products.length()==0)&&!order.isNull("product"))indicator(body,"Product").setText(value(order,"product"));
        }
        if(due!=null){
            indicator(body,"Due clearance").setText(value(due,"id"));
            moneyField(body,"Previous due",due,"previousDue");
            moneyField(body,"Payment received",due,"paid");
            moneyField(body,"Due after this payment",due,"dueAfterPayment");
            moneyField(body,"Current due",due,"currentDue");
            JSONObject last=due.optJSONObject("lastPayment");
            if(last!=null){moneyField(body,"Last payment",last,"amount");indicator(body,"Last payment date").setText(displayDate(last,"at"));}
        }
    }

    private void showReceipt(Outbox.Activity item){
        showReceipt(item,item.id());
    }

    private void showReceipt(Outbox.Activity item,String serverKey){
        if(isDestroyed())return;
        LinearLayout container=new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(dp(18),dp(8),dp(18),dp(16));
        container.setBackgroundColor(canvas);
        LinearLayout hero=card(container,surface,edge,2);
        TextView headline=label(hero,outcomeText(item.outcome()).toUpperCase(Locale.ROOT),11,
            item.outcome().equals("verified")?accent:muted,700);
        headline.setLetterSpacing(.07f);
        label(hero,item.amount()<0?"Amount unavailable":money(item.amount()),31,ink,750).setPadding(0,dp(8),0,dp(8));
        label(hero,item.provider()+"  ·  "+time(item.at()),13,muted,500);
        LinearLayout tabs=row(container);
        LinearLayout body=card(container,surface,edge,6);
        ScrollView detailScroll=new ScrollView(this);
        detailScroll.addView(container);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Transaction details")
            .setView(detailScroll).setNegativeButton("Close",null).create();
        showSecure(dialog);
        final Receipt[] receipt={null};
        final JSONObject[] remote={null};
        final String[] remoteMessage={AdminApi.configured(this)?"Loading server details…":"Connect read-only admin access in Settings."};
        final boolean[] loading={true};
        final int[] activeTab={0};
        Runnable render=()->{
            body.removeAllViews();
            String current=remote[0]==null?item.outcome():remote[0].optString("status",item.outcome());
            headline.setText(outcomeText(current).toUpperCase(Locale.ROOT));
            headline.setTextColor("verified".equals(current)?accent:muted);
            if(activeTab[0]==0){
                indicator(body,"Channel").setText(item.provider());
                indicator(body,"Receipt status").setText(outcomeText(current));
                indicator(body,"SMS received (Dhaka)").setText(time(item.at()));
                if(remote[0]!=null){
                    indicator(body,"Server verified (Dhaka)").setText(displayDate(remote[0],"verifiedAt"));
                    indicator(body,"Server received (Dhaka)").setText(displayDate(remote[0],"ingestedAt"));
                    if(!remote[0].isNull("reviewReason"))indicator(body,"Review reason").setText(value(remote[0],"reviewReason"));
                    if(receipt[0]==null){
                        indicator(body,"Payment time in SMS").setText(value(remote[0],"paymentDateText"));
                        indicator(body,"Transaction ID").setText(value(remote[0],"transactionId"));
                    }
                }
                if(receipt[0]!=null){
                    Receipt r=receipt[0];
                    indicator(body,"Transaction ID").setText(r.transaction);
                    indicator(body,"Sender").setText(r.from);
                    indicator(body,"Transfer network").setText(java.util.regex.Pattern.compile("\\bNPSB\\b",2).matcher(r.text).find()?"NPSB":"Not stated");
                    if(r.sent>0)indicator(body,"SMS sent (Dhaka)").setText(DateTimeFormatter.ofPattern("dd MMM yyyy · HH:mm:ss",Locale.ENGLISH).withZone(DHAKA).format(Instant.ofEpochMilli(r.sent)));
                    java.util.regex.Matcher bank=java.util.regex.Pattern.compile("(?im)^From: *([^\\r\\n]{1,90})$").matcher(r.text);
                    if(bank.find())indicator(body,"Origin bank").setText(bank.group(1).trim());
                    java.util.regex.Matcher balance=java.util.regex.Pattern.compile("(?i)\\b(?:New |Your A/C )?Balance *:?[ ]*Tk\\.? *([0-9,]+(?:\\.[0-9]{1,2})?)").matcher(r.text);
                    if(balance.find())indicator(body,"Balance in SMS").setText("৳"+balance.group(1));
                    java.util.regex.Matcher dateTime=java.util.regex.Pattern.compile("(?i)(?:\\d{1,2}[/\\-](?:\\d{1,2}|[a-z]{3})[/\\-]\\d{2,4}[ ,]+\\d{1,2}:\\d{2}(?::\\d{2})?(?: *[ap]m)?|\\d{1,2}:\\d{2}(?::\\d{2})?(?: *[ap]m)? +\\d{1,2}[/\\-](?:\\d{1,2}|[a-z]{3})[/\\-]\\d{2,4})").matcher(r.text);
                    indicator(body,"Payment time in SMS").setText(dateTime.find()?dateTime.group():"Not stated");
                }else label(body,loading[0]?"Looking up the matching receipt…":"Original receipt unavailable in phone inbox.",13,muted,500);
            }else if(activeTab[0]==1){
                label(body,"Customer / reseller",15,ink,700);
                if(remote[0]!=null)renderAccount(body,remote[0]);
                else label(body,remoteMessage[0],13,muted,500);
            }else if(activeTab[0]==2){
                if(remote[0]==null)label(body,remoteMessage[0],13,muted,500);
                else {
                    JSONArray events=remote[0].optJSONArray("timeline");
                    if(events!=null)for(int i=0;i<events.length();i++){
                        JSONObject entry=events.optJSONObject(i);
                        if(entry!=null)indicator(body,value(entry,"label")).setText(displayDate(entry,"at"));
                    }
                    long elapsed=remote[0].optLong("verificationDelayMs",-1);
                    if(elapsed>=0)indicator(body,"Server arrival to verification").setText(String.format(
                        Locale.ENGLISH,"%.2f s",elapsed/1000.0));
                    else indicator(body,"Verification duration").setText("Unavailable");
                }
            }else{
                label(body,"ORIGINAL PAYMENT SMS",11,muted,700).setLetterSpacing(.06f);
                label(body,receipt[0]!=null?receipt[0].text:loading[0]?"Looking up the matching receipt…":"Original receipt unavailable. It may have been deleted or SMS access is off.",14,ink,400).setTextIsSelectable(false);
            }
        };
        String[] tabNames={"Details","Account","Activity","SMS"};
        for(int i=0;i<tabNames.length;i++){
            final int index=i;
            TextView tab=new TextView(this);
            tab.setGravity(Gravity.CENTER);tab.setMinHeight(dp(44));tab.setTextSize(12);
            tab.setText(tabNames[i]);tab.setTextColor(i==0?accent:muted);
            tabs.addView(tab,new LinearLayout.LayoutParams(0,-2,1));
            tab.setOnClickListener(v->{
                activeTab[0]=index;
                for(int n=0;n<tabs.getChildCount();n++)((TextView)tabs.getChildAt(n)).setTextColor(n==index?accent:muted);
                render.run();
            });
        }
        render.run();
        if(AdminApi.configured(this))executor.execute(()->{
            JSONObject data=null;String error=null;
            try{data=AdminApi.from(this).detail(serverKey);}catch(Exception failure){error=AdminApi.message(failure);}
            JSONObject result=data;String message=error;
            runOnUiThread(()->{if(!isDestroyed()&&dialog.isShowing()){
                remote[0]=result;remoteMessage[0]=message;render.run();
            }});
        });
        disk.execute(()->{
            Receipt found=null;
            try{if(Sync.canRead(this))found=Inbox.findReceipt(this,item.id(),item.provider(),item.at());}
            catch(RuntimeException ignored){}
            Receipt matched=found;
            runOnUiThread(()->{if(!isDestroyed()&&dialog.isShowing()){receipt[0]=matched;loading[0]=false;render.run();}});
        });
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
                    new AlertDialog.Builder(this).setTitle("EH SMS AutoVerify "+release.version())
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
                    catch(SecurityException blocked) { result.setText("Android সেটিংসে EH SMS AutoVerify থেকে APK আপডেটের অনুমতি দিন।"); }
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
