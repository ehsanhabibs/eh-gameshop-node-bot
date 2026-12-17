package shop.eh.bridge;

import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

final class BridgeApi {
    static final String HOST="eh-gameshop-node-bot-production.up.railway.app";
    static final String PROTOCOL="eh-inbox-v1";
    static final class Rejected extends IOException {}
    interface Endpoint { JSONObject send(String route,JSONObject body,String id) throws Exception; }

    // No access to Context, provider, or outbox. The only data source is this synthetic fixture.
    static boolean probe(Endpoint server) throws Exception {
        String[][] fixtures={
            {"bKash","You have received Tk 45.00. TrxID EHTESTBK01.","EHTESTBK01","45"},
            {"Nagad","Money Received.\nAmount: Tk 310.00\nSender: 01700000000\nTxnID: EHTESTNG01","EHTESTNG01","310"},
            {"16216","Tk2,150.00 received from A/C:***111 Fee:Tk0.00, Your A/C Balance: Tk2,133.87 TxnId:1234567890 Date:17-DEC-26 05:10:00 pm. App https://example.test/download","1234567890","2150"}
        };
        boolean ready=true;
        for(String[] f:fixtures){
            if(Receipt.read(f[0],f[1],1,0)==null)throw new IOException();
            JSONObject body=new JSONObject().put("testMode",true).put("from",f[0])
                .put("text","[SANDBOX] "+f[1]).put("expectedTransactionId",f[2]).put("expectedAmount",f[3]);
            JSONObject reply=server.send("test",body,null);
            if(!Boolean.TRUE.equals(reply.opt("ok")) || !Boolean.TRUE.equals(reply.opt("simulation")) ||
                !Boolean.FALSE.equals(reply.opt("livePaymentChanged")) ||
                !"test_auto_verified".equals(reply.opt("action")))throw new IOException();
            ready &= PROTOCOL.equals(reply.opt("bridgeProtocol"));
        }
        return ready;
    }

    private final String secret;
    BridgeApi(String secret){this.secret=secret;}

    JSONObject send(String route,JSONObject body,String receipt) throws Exception {
        if(!route.equals("test") && !route.equals("heartbeat") && !route.equals("receipt"))throw new IOException();
        URL endpoint=new URL("https://"+HOST+"/webhook/sms-activity/"+route);
        HttpsURLConnection conn=(HttpsURLConnection)endpoint.openConnection();
        try {
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(7000);
            conn.setReadTimeout(10000);
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Authorization","Bearer "+secret);
            conn.setRequestProperty("Content-Type","application/json");
            conn.setDoOutput(true);
            try(OutputStream out=conn.getOutputStream()){out.write(body.toString().getBytes(StandardCharsets.UTF_8));}
            int status=conn.getResponseCode();
            if(status==401 || status==403)throw new Rejected();
            if(status<200 || status>=300)throw new IOException();
            try(InputStream in=conn.getInputStream()) {
                ByteArrayOutputStream buffer=new ByteArrayOutputStream();
                byte[] block=new byte[1024];
                for(int n;(n=in.read(block))!=-1;) {
                    if(buffer.size()+n>8192)throw new IOException();
                    buffer.write(block,0,n);
                }
                JSONObject reply=new JSONObject(buffer.toString("UTF-8"));
                if(!route.equals("test") && !Sync.acknowledged(status,receipt,conn.getHeaderField("X-Receipt-Id"),reply))
                    throw new IOException();
                return reply;
            }
        } finally { conn.disconnect(); }
    }
}
