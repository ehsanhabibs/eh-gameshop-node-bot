package shop.eh.bridge;

import java.io.*;
import java.net.*;
import java.util.Locale;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLPeerUnverifiedException;
import org.json.JSONException;

// Never include request bodies, raw exception messages, or HTTP headers in a report.
final class ConnectionReport {
    private static String code(Throwable failure){
        for(int i=0;failure!=null && i<8;i++,failure=failure.getCause()){
            if(failure instanceof BridgeApi.Failure)return ((BridgeApi.Failure)failure).code;
            if(failure instanceof BridgeApi.Rejected)return "HTTP"+((BridgeApi.Rejected)failure).status;
            if(failure instanceof UnknownHostException)return "DNS";
            if(failure instanceof SocketTimeoutException)return "TIME";
            if(failure instanceof SSLException || failure instanceof SSLPeerUnverifiedException ||
                failure instanceof java.security.cert.CertificateException)return "TLS";
            if(failure instanceof SecurityException)return "ACCESS";
            if(failure instanceof NoRouteToHostException || failure instanceof ConnectException)return "CONNECT";
            if(failure instanceof SocketException || failure instanceof EOFException)return "RESET";
            if(failure instanceof JSONException)return "JSON";
            if(failure instanceof ProtocolException)return "PROTOCOL";
        }
        return "IO";
    }

    static String explain(String stage,Throwable error){
        String code=code(error);
        String tip;
        switch(code){
            case "DNS": tip="সার্ভারের নাম খুঁজে পাওয়া যায়নি। Wi-Fi ও মোবাইল ডেটা পাল্টে দেখুন।";break;
            case "TIME": tip="সময় শেষ হয়েছে। অন্য নেটওয়ার্কে আবার চেষ্টা করুন।";break;
            case "ACCESS": tip="ফোনের সেটিংসে EH SMS Bridge-এর Wi-Fi ও মোবাইল ডেটা অনুমতি দেখুন।";break;
            case "TLS": tip="নিরাপদ সংযোগ হয়নি। ফোনের তারিখ ও সময় স্বয়ংক্রিয় রাখুন। নিরাপত্তা সতর্কতা এড়িয়ে যাবেন না।";break;
            case "RESET": case "CONNECT": tip="সংযোগ বিচ্ছিন্ন। অন্য নেটওয়ার্কে চেষ্টা করুন।";break;
            case "HTTP401": tip="গোপন মান মেলেনি। ফোনে Authorization-এর মান যাচাই করুন।";break;
            case "HTTP403": tip="সার্ভার অনুরোধটি আটকে দিয়েছে।";break;
            case "HTTP404": tip="সার্ভারে এই রুটটি পাওয়া যায়নি।";break;
            case "HTTP429": tip="অনেকবার চেষ্টা হয়েছে। কিছুক্ষণ পরে আবার পরীক্ষা করুন।";break;
            case "HTTP502": case "HTTP503": case "HTTP504": tip="সার্ভার এখন সাড়া দিতে পারছে না। পরে চেষ্টা করুন।";break;
            case "JSON": case "IDENTITY": case "PROTOCOL": tip="প্রত্যাশিত EH Gameshop উত্তর আসেনি।";break;
            case "LOCAL": tip="ফোনে পরীক্ষার নমুনা শনাক্ত হয়নি।";break;
            case "MATCH": tip="সার্ভারে নমুনাটি মেলেনি।";break;
            case "UNSAFE": tip="সার্ভার পরীক্ষার নিরাপত্তা নিশ্চিত করেনি।";break;
            default: tip=code.startsWith("HTTP3")?"অন্য ঠিকানায় পাঠানোর অনুরোধ প্রত্যাখ্যান করা হয়েছে।":"পরীক্ষা শেষ হয়নি।";
        }
        return String.format(Locale.ROOT,"%s-%s\n%s",stage,code,tip);
    }
    private ConnectionReport(){}
}
