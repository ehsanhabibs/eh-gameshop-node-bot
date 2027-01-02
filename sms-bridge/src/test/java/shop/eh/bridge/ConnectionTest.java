package shop.eh.bridge;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLHandshakeException;
import org.json.*;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk={35,36})
public class ConnectionTest {
    private static final String SECRET="isolated-fake-secret";

    static class Reply extends HttpsURLConnection {
        final ByteArrayOutputStream data=new ByteArrayOutputStream();
        final int status;
        final String reply;
        Reply(URL url,int status,String reply){super(url);this.status=status;this.reply=reply;}
        public OutputStream getOutputStream(){return data;}
        public InputStream getInputStream(){return new ByteArrayInputStream(reply.getBytes(StandardCharsets.UTF_8));}
        public int getResponseCode(){return status;}
        public void connect(){}
        public boolean usingProxy(){return false;}
        public void disconnect(){}
        public String getCipherSuite(){return "TEST";}
        public Certificate[] getLocalCertificates(){return null;}
        public Certificate[] getServerCertificates(){return null;}
    }

    @Test public void healthNeverSendsAuthOrMessages() throws Exception {
        Reply[] request=new Reply[1];
        String body=new JSONObject().put("ok",true).put("service","EH Gameshop").toString();
        new BridgeApi(SECRET,url->request[0]=new Reply(url,200,body)).health();
        Reply r=request[0];
        assertEquals("https://"+BridgeApi.HOST+"/health",r.getURL().toString());
        assertEquals("GET",r.getRequestMethod());
        assertFalse(r.getInstanceFollowRedirects());
        assertNull(r.getRequestProperty("Authorization"));
        assertEquals(0,r.data.size());
        assertFalse(r.getUseCaches());
    }

    @Test public void sandboxOnlySendsThreeAuthenticatedFixtures() throws Exception {
        java.util.List<Reply> requests=new java.util.ArrayList<>();
        String body=new JSONObject().put("ok",true).put("simulation",true).put("livePaymentChanged",false)
            .put("action","test_auto_verified").put("bridgeProtocol","eh-inbox-v1").toString();
        BridgeApi api=new BridgeApi(SECRET,url->{
            Reply response=new Reply(url,200,body);
            requests.add(response);
            return response;
        });
        java.util.List<String> stages=new java.util.ArrayList<>();
        assertTrue(BridgeApi.probe(api::send,stages::add));
        assertEquals(java.util.Arrays.asList("BKASH","NAGAD","ROCKET"),stages);
        assertEquals(3,requests.size());
        for(Reply request:requests){
            assertEquals("POST",request.getRequestMethod());
            assertEquals("/webhook/sms-activity/test",request.getURL().getPath());
            assertEquals("Bearer "+SECRET,request.getRequestProperty("Authorization"));
            assertFalse(request.getInstanceFollowRedirects());
            JSONObject data=new JSONObject(request.data.toString("UTF-8"));
            assertTrue(data.getBoolean("testMode"));
            assertTrue(data.getString("text").startsWith("[SANDBOX] "));
            assertFalse(data.has("receiptId"));
        }
    }

    @Test public void fullDiagnosticsChecksSevenSyntheticReceiptsIncludingBankAgnosticIBanking() throws Exception {
        java.util.List<String> stages=new java.util.ArrayList<>();
        java.util.concurrent.atomic.AtomicInteger count=new java.util.concurrent.atomic.AtomicInteger();
        assertTrue(BridgeApi.probeAll((route,body,id)->{
            assertEquals("test",route);assertNull(id);assertTrue(body.getBoolean("testMode"));
            assertTrue(body.getString("text").startsWith("[SANDBOX] "));count.incrementAndGet();
            return new JSONObject().put("ok",true).put("simulation",true).put("livePaymentChanged",false)
                .put("action","test_auto_verified").put("bridgeProtocol","eh-inbox-v1");
        },stages::add));
        assertEquals(7,count.get());
        assertEquals(java.util.Arrays.asList("BKASH","NAGAD","ROCKET","NAGAD-NPSB","BKASH-NPSB","BKASH-IBANKING-CITY","BKASH-IBANKING-OTHER"),stages);
    }

    @Test public void classifiedFailuresNeverPrintResponseOrExceptionText() throws Exception {
        for(int code:new int[]{301,401,403,404,429,502,503,504}){
            BridgeApi api=new BridgeApi(SECRET,url->new Reply(url,code,SECRET));
            IOException failure=assertThrows(IOException.class,api::health);
            String message=ConnectionReport.explain("SERVER",failure);
            assertTrue(message.startsWith("SERVER-HTTP"+code));
            assertFalse(message.contains(SECRET));
        }
        Throwable[] failures={new UnknownHostException(SECRET),new SocketTimeoutException(SECRET),
            new SSLHandshakeException(SECRET),new SecurityException(SECRET),new JSONException(SECRET),
            new IOException(SECRET,new ConnectException(SECRET))};
        String[] codes={"DNS","TIME","TLS","ACCESS","JSON","CONNECT"};
        for(int i=0;i<codes.length;i++){
            String message=ConnectionReport.explain("BKASH",failures[i]);
            assertTrue(message.startsWith("BKASH-"+codes[i]));
            assertFalse(message.contains(SECRET));
        }
    }
}
