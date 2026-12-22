package shop.eh.bridge;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Read-only activity client. Its key and storage are independent of forwarding. */
final class AdminApi {
    private static final String PATH="/api/sms-autoverify/admin";
    private static final String ALIAS="eh-sms-admin-v1";
    private static final int MAX_REPLY=128*1024;
    private final String token;

    AdminApi(String token) {
        if(!validToken(token))throw new IllegalArgumentException("Invalid admin access code");
        this.token=token;
    }

    static boolean validToken(String token) {
        return token!=null && token.matches("av_[A-Za-z0-9_-]{43}");
    }

    static SharedPreferences settings(Context context) {
        return context.getSharedPreferences("autoverify_admin",Context.MODE_PRIVATE);
    }

    static boolean configured(Context context) {
        return settings(context).contains("sealed");
    }

    static AdminApi from(Context context) throws Exception {
        return new AdminApi(Credential.read(settings(context),ALIAS));
    }

    void connect(Context context) throws Exception {
        request("/session");
        Credential.save(settings(context),token,ALIAS);
    }

    static void disconnect(Context context) {
        settings(context).edit().remove("sealed").remove("iv").apply();
    }

    JSONObject detail(String id) throws Exception {
        if(id==null||!id.matches("(?:SMS-[0-9]{1,16}-[a-f0-9]{6}|[a-f0-9]{64})"))throw new IOException();
        return request("/payments/"+id);
    }

    JSONObject diagnostics() throws Exception { return request("/diagnostics"); }

    JSONObject payments(String provider,String status,int days,int offset) throws Exception {
        return request("/payments?days="+days+"&offset="+offset+
            (provider==null?"":"&provider="+URLEncoder.encode(provider,"UTF-8"))+
            (status==null?"":"&status="+URLEncoder.encode(status,"UTF-8")));
    }

    private JSONObject request(String relative) throws Exception {
        HttpsURLConnection connection=(HttpsURLConnection)new URL("https://"+BridgeApi.HOST+PATH+relative).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(12000);
            connection.setRequestProperty("Authorization","Bearer "+token);
            connection.setRequestProperty("Accept","application/json");
            int status=connection.getResponseCode();
            if(status!=200)throw new Unavailable(status);
            try(InputStream stream=connection.getInputStream();ByteArrayOutputStream body=new ByteArrayOutputStream()){
                byte[] block=new byte[4096];
                for(int n;(n=stream.read(block))!=-1;){
                    if(body.size()+n>MAX_REPLY)throw new IOException("Reply too large");
                    body.write(block,0,n);
                }
                return new JSONObject(new String(body.toByteArray(),StandardCharsets.UTF_8));
            }
        } finally { connection.disconnect(); }
    }

    static String message(Exception error) {
        if(error instanceof Unavailable){
            int status=((Unavailable)error).status;
            if(status==401||status==403)return "Admin access expired or was revoked. Get a new code with /smsadmin.";
            if(status==404)return "The server has no record for this receipt.";
        }
        return "The server could not provide these details. Try again.";
    }

    static final class Unavailable extends IOException {
        final int status;
        Unavailable(int status){this.status=status;}
    }
}
