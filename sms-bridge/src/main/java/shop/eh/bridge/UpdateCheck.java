package shop.eh.bridge;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.security.MessageDigest;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

final class UpdateCheck {
    static final String SIGNER="b5274d30b697720142b1aaaccab4ec4198f8397a3f9dd44133ef789a8cdf7cac";
    private static final String RELEASE="https://github.com/ehsanhabibs/eh-gameshop-node-bot/releases/download/";
    private static final String TAGGED="https://raw.githubusercontent.com/ehsanhabibs/eh-gameshop-node-bot/refs/tags/";
    private static final int MAX_BYTES=24*1024*1024;
    record Release(int code,String version,String sha256,URL url) {}

    static Release check(Context context) throws Exception {
        HttpsURLConnection connection=open(new URL("https://"+BridgeApi.HOST+"/bridge/update"),false);
        try {
            if(connection.getResponseCode()!=200)throw new IOException();
            try(InputStream in=connection.getInputStream()) {
                byte[] body=readBounded(in,4096);
                return parse(new JSONObject(new String(body,java.nio.charset.StandardCharsets.UTF_8)),
                    versionCode(context.getPackageManager().getPackageInfo(context.getPackageName(),0)));
            }
        } finally { connection.disconnect(); }
    }

    static Release parse(JSONObject info,long installed) throws Exception {
        int code=info.getInt("versionCode");
        String name=info.getString("versionName");
        String digest=info.getString("sha256");
        String url=info.getString("url");
        String filename="EH-SMS-Bridge-"+name+".apk";
        boolean published=url.equals(RELEASE+"eh-sms-bridge-v"+name+"/"+filename) ||
            url.equals(TAGGED+"eh-sms-bridge-apk-v"+name+"/sms-bridge/apk/"+filename);
        if(!"shop.eh.bridge".equals(info.optString("packageId")) || !SIGNER.equals(info.optString("signerSha256")) ||
            !name.matches("[1-9]\\d{0,2}\\.\\d{1,3}(?:\\.\\d{1,3})?") || code<1 ||
            !digest.matches("[0-9a-f]{64}") ||
            !published)throw new IOException();
        return code<=installed?null:new Release(code,name,digest,new URL(url));
    }

    static Intent download(Context context,Release release) throws Exception {
        File directory=new File(context.getCacheDir(),"updates");
        if(!directory.isDirectory() && !directory.mkdirs())throw new IOException();
        File apk=new File(directory,"EH-SMS-Bridge-"+release.version()+".apk");
        HttpsURLConnection connection=open(release.url(),true);
        boolean verified=false;
        try {
            if(connection.getResponseCode()!=200 || connection.getContentLengthLong()>MAX_BYTES)throw new IOException();
            MessageDigest hash=MessageDigest.getInstance("SHA-256");
            try(InputStream in=connection.getInputStream();FileOutputStream output=new FileOutputStream(apk)) {
                byte[] block=new byte[8192];
                int total=0;
                for(int size;(size=in.read(block))!=-1;) {
                    total+=size;
                    if(total>MAX_BYTES)throw new IOException();
                    hash.update(block,0,size);
                    output.write(block,0,size);
                }
            }
            if(!release.sha256().equals(hex(hash.digest())))throw new IOException();
            checkArchive(context,apk,release);
            Intent install=new Intent(Intent.ACTION_VIEW)
                .setDataAndType(FileProvider.getUriForFile(context,"shop.eh.bridge.updates",apk),
                    "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            verified=true;
            return install;
        } finally {
            connection.disconnect();
            if(!verified)apk.delete();
        }
    }

    @SuppressWarnings("deprecation")
    private static void checkArchive(Context context,File apk,Release release) throws Exception {
        boolean modern=Build.VERSION.SDK_INT>=28;
        PackageInfo info=context.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(),
            modern?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES);
        if(info==null || !"shop.eh.bridge".equals(info.packageName) || versionCode(info)!=release.code() ||
            !release.version().equals(info.versionName))throw new IOException();
        Signature[] certificates=modern && info.signingInfo!=null?info.signingInfo.getApkContentsSigners():info.signatures;
        if(certificates==null || certificates.length!=1 || !SIGNER.equals(hex(
            MessageDigest.getInstance("SHA-256").digest(certificates[0].toByteArray()))))throw new IOException();
    }

    private static HttpsURLConnection open(URL url,boolean release) throws IOException {
        for(int redirects=0;redirects<=3;redirects++) {
            String host=url.getHost();
            if(!"https".equals(url.getProtocol()) || url.getUserInfo()!=null || (url.getPort()!=-1 && url.getPort()!=443) ||
                (release?!(host.equals("github.com") || host.equals("release-assets.githubusercontent.com") ||
                    host.equals("raw.githubusercontent.com"))
                    :!host.equals(BridgeApi.HOST)))throw new IOException();
            HttpsURLConnection connection=(HttpsURLConnection)url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(12000);
            connection.setReadTimeout(20000);
            connection.setUseCaches(false);
            int status;
            try { status=connection.getResponseCode(); }
            catch(IOException failure) { connection.disconnect();throw failure; }
            if(status<300 || status>=400)return connection;
            String next=connection.getHeaderField("Location");
            connection.disconnect();
            if(!release || next==null)throw new IOException();
            url=new URL(url,next);
        }
        throw new IOException();
    }

    private static byte[] readBounded(InputStream in,int limit) throws IOException {
        java.io.ByteArrayOutputStream output=new java.io.ByteArrayOutputStream();
        byte[] bytes=new byte[1024];
        for(int count;(count=in.read(bytes))!=-1;) {
            if(output.size()+count>limit)throw new IOException();
            output.write(bytes,0,count);
        }
        return output.toByteArray();
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT>=28?info.getLongVersionCode():info.versionCode;
    }

    private static String hex(byte[] bytes) {
        StringBuilder result=new StringBuilder();
        for(byte b:bytes)result.append(Character.forDigit((b>>4)&15,16)).append(Character.forDigit(b&15,16));
        return result.toString();
    }

    private UpdateCheck() {}
}
