package shop.eh.bridge;

import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

final class BridgeApi {
    static final String HOST="eh-gameshop-node-bot-production.up.railway.app";
    static final String PROTOCOL="eh-inbox-v1";
    static final class Rejected extends IOException {
        final int status;
        Rejected(int status){this.status=status;}
    }
    static final class Failure extends IOException {
        final String code;
        Failure(String code){this.code=code;}
    }
    interface Transport { HttpsURLConnection open(URL url) throws IOException; }
    interface Endpoint { JSONObject send(String route,JSONObject body,String id) throws Exception; }

    // No access to Context, provider, or outbox. The only data source is this synthetic fixture.
    static boolean probe(Endpoint server) throws Exception {
        return probe(server,stage->{});
    }
    static boolean probe(Endpoint server,java.util.function.Consumer<String> progress) throws Exception {
        return probeFormats(server,progress,false);
    }
    static boolean probeAll(Endpoint server,java.util.function.Consumer<String> progress) throws Exception {
        return probeFormats(server,progress,true);
    }
    private static boolean probeFormats(Endpoint server,java.util.function.Consumer<String> progress,boolean bank) throws Exception {
        String[][] fixtures={
            {"bKash","You have received Tk 45.00. TrxID EHTESTBK01.","EHTESTBK01","45"},
            {"Nagad","Money Received.\nAmount: Tk 310.00\nSender: 01700000000\nTxnID: EHTESTNG01","EHTESTNG01","310"},
            {"16216","Tk2,150.00 received from A/C:***111 Fee:Tk0.00, Your A/C Balance: Tk2,133.87 TxnId:1234567890 Date:17-DEC-26 05:10:00 pm. App https://example.test/download","1234567890","2150"}
        };
        java.util.List<String[]> checks=new java.util.ArrayList<>(java.util.Arrays.asList(fixtures));
        if(bank){
            checks.add(new String[]{"Nagad","Tk 50.00 received from Ac. 2050**********000 via NPSB.\nFrom: Example Bank PLC\nTxn ID: TESTNG53\nBalance: Tk 65.25\n19/11/2026 09:54","TESTNG53","50","NAGAD-NPSB"});
            checks.add(new String[]{"bKash","Tk 50.00 received from Ac. 2050**********000 via NPSB.\nFrom: Example Bank PLC\nTxn ID: TESTBK53\nBalance: Tk 65.25\n19/11/2026 09:54","TESTBK53","50","BKASH-NPSB"});
            checks.add(new String[]{"bKash","You have received deposit from iBanking of Tk 75.00 from City Bank. Fee Tk 0.00. Balance Tk 2,280.06. TrxID EHTESTIB01 at 02/01/2027 02:17","EHTESTIB01","75","BKASH-IBANKING-CITY"});
            checks.add(new String[]{"bKash","You have received deposit from iBanking of Tk 125.50 from Eastern Bank PLC. Fee Tk 0.00. Balance Tk 2,405.56. TrxID EHTESTIB02 at 02/01/2027 02:18","EHTESTIB02","125.50","BKASH-IBANKING-OTHER"});
        }
        boolean ready=true;
        for(String[] f:checks){
            progress.accept(f.length>4?f[4]:"16216".equals(f[0])?"ROCKET":f[0].toUpperCase(java.util.Locale.ROOT));
            if(Receipt.read(f[0],f[1],1,0)==null)throw new Failure("LOCAL");
            JSONObject body=new JSONObject().put("testMode",true).put("from",f[0])
                .put("text","[SANDBOX] "+f[1]).put("expectedTransactionId",f[2]).put("expectedAmount",f[3]);
            JSONObject reply=server.send("test",body,null);
            if(!Boolean.TRUE.equals(reply.opt("simulation")) || !Boolean.FALSE.equals(reply.opt("livePaymentChanged")))
                throw new Failure("UNSAFE");
            if(!Boolean.TRUE.equals(reply.opt("ok")) || !"test_auto_verified".equals(reply.opt("action")))
                throw new Failure("MATCH");
            ready &= PROTOCOL.equals(reply.opt("bridgeProtocol"));
        }
        return ready;
    }

    private final String secret;
    private final Transport transport;
    BridgeApi(String secret){this(secret,url->(HttpsURLConnection)url.openConnection());}
    BridgeApi(String secret,Transport transport){this.secret=secret;this.transport=transport;}

    void health() throws Exception {
        JSONObject reply=request("/health",null,null);
        if(!Boolean.TRUE.equals(reply.opt("ok")) || !"EH Gameshop".equals(reply.opt("service")))
            throw new Failure("IDENTITY");
    }

    JSONObject send(String route,JSONObject body,String receipt) throws Exception {
        if(!route.equals("test") && !route.equals("heartbeat") && !route.equals("receipt"))throw new IOException();
        if(body==null || secret==null || secret.isEmpty())throw new Failure("LOCAL");
        return request("/webhook/sms-activity/"+route,body,receipt);
    }

    private JSONObject request(String path,JSONObject body,String receipt) throws Exception {
        HttpsURLConnection conn=transport.open(new URL("https://"+HOST+path));
        try {
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("Accept","application/json");
            if(body!=null){
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Authorization","Bearer "+secret);
                conn.setRequestProperty("Content-Type","application/json; charset=UTF-8");
                conn.setDoOutput(true);
                byte[] payload=body.toString().getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(payload.length);
                try(OutputStream out=conn.getOutputStream()){out.write(payload);}
            }
            int status=conn.getResponseCode();
            if(status==401 || status==403)throw new Rejected(status);
            if(status<200 || status>=300)throw new Failure("HTTP"+status);
            try(InputStream in=conn.getInputStream()) {
                ByteArrayOutputStream buffer=new ByteArrayOutputStream();
                byte[] block=new byte[1024];
                for(int n;(n=in.read(block))!=-1;) {
                    if(buffer.size()+n>8192)throw new Failure("PROTOCOL");
                    buffer.write(block,0,n);
                }
                JSONObject reply=new JSONObject(buffer.toString("UTF-8"));
                if(body!=null && !path.endsWith("/test") && !Sync.acknowledged(status,receipt,conn.getHeaderField("X-Receipt-Id"),reply))
                    throw new IOException();
                return reply;
            }
        } finally { conn.disconnect(); }
    }
}
