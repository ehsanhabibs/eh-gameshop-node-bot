package shop.eh.bridge;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.os.Bundle;
import android.text.InputType;
import android.view.WindowManager;
import android.widget.*;
import java.net.URI;

public class Setup extends Activity {
    static SharedPreferences config(Context c) {
        return c.getSharedPreferences("private", MODE_PRIVATE);
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        SharedPreferences prefs=config(this);
        LinearLayout form=new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(40,70,40,20);
        TextView info=new TextView(this);
        info.setText("EH Gameshop • Dedicated payment phone only\n\nWith SMS access this app scans the inbox in the background and sends matching bKash, Nagad and Rocket receipts, including sender, body and time, to the HTTPS server below. Initial recovery covers 7 days. Use only with account owner consent.\n");
        EditText host=new EditText(this), key=new EditText(this);
        host.setHint("HTTPS server origin");
        host.setText(prefs.getString("host",""));
        host.setEnabled(!prefs.contains("host"));
        key.setHint("Webhook secret (leave blank to keep)");
        key.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        key.setSaveEnabled(false);
        Button start=new Button(this);
        start.setText("Allow SMS recovery and sync");
        start.setOnClickListener(v->{
            String origin=host.getText().toString().trim().replaceFirst("/$","");
            String secret=key.getText().toString().trim();
            if(secret.isEmpty())secret=prefs.getString("key","");
            try {
                URI uri=URI.create(origin);
                if(!"https".equals(uri.getScheme()) || uri.getHost()==null || uri.getUserInfo()!=null ||
                    !uri.getPath().isEmpty() || uri.getQuery()!=null || uri.getFragment()!=null ||
                    !secret.matches("[!-~]{16,256}")) throw new IllegalArgumentException();
            } catch(IllegalArgumentException bad) {
                Toast.makeText(this,"Use an HTTPS origin and 16–256 character secret",Toast.LENGTH_LONG).show();
                return;
            }
            prefs.edit().putString("host",origin).putString("key",secret).apply();
            host.setEnabled(false);
            key.setText("");
            if(checkSelfPermission(Manifest.permission.READ_SMS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{Manifest.permission.READ_SMS},1);
            else Sync.start(this);
        });
        form.addView(info); form.addView(host); form.addView(key); form.addView(start);
        setContentView(form);
        Sync.start(this);
    }

    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(code,permissions,grants);
        Sync.start(this);
    }
}
