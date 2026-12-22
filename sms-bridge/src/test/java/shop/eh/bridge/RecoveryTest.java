package shop.eh.bridge;

import android.app.Application;
import android.content.Intent;
import android.database.MatrixCursor;
import android.provider.Telephony.Sms;
import androidx.work.*;
import androidx.work.testing.WorkManagerTestInitHelper;
import java.io.IOException;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk={35,36})
public class RecoveryTest {
    static final String ROCKET="Tk2,150.00 received from A/C:***111 Fee:Tk.90, Your A/C Balance: Tk133.87 TxnId:1234567890 Date:17-DEC-26 05:10:00 pm.";
    static final String BKASH="You have received Tk 45.00 from 01712345678. TrxID ABCD123456. Thank you.";
    static final String NAGAD="Money Received.\nAmount: Tk 310.00\nSender: 01700000000\nRef: N/A\nTxnID: TESTN123\nBalance: Tk 1091.35\n08/12/2026 10:00";
    final Application app=RuntimeEnvironment.getApplication();

    @Test public void privacyAndStableIdentity() {
        for(String[] pair:new String[][]{{"16216",ROCKET},{"bKash",BKASH},{"NAGAD",NAGAD}}) {
            assertNotNull(Receipt.read(pair[0],pair[1],1,0));
            for(String suffix:new String[]{" OTP 123456"," P.I.N. 1234"," call me"," verification code","\npersonal"})
                assertNull(Receipt.read(pair[0],pair[1]+suffix,1,0));
            assertNull(Receipt.read("friend",pair[1],1,0));
            assertNull(Receipt.read(pair[0],"Please send me money",1,0));
        }
        assertEquals("0f183310e5d289ba907d348721932369d9a0140da10ce7348a98d17e32a31874",
            Receipt.read("16216",ROCKET,1700000000000L,0).id);
    }

    @Test public void rocketFieldSeparatorsDoNotChangeTheOriginalMessage() {
        String variant="Tk2,150.00 received from A/C:***111 Fee: Tk0.00, Your A/C Balance : Tk 2,300.00, TxnId : 1234567890. Date: 17-DEC-26, 05:10:10PM";
        assertEquals(variant,Receipt.read("16216",variant,1,0).text);
        assertNull(Receipt.read("16216",variant.replace("TxnId","PIN"),1,0));
        assertNull(Receipt.read("16216",variant.replace("Date","extra words Date"),1,0));
        assertNull(Receipt.read("16216",variant+" TxnId:123123",1,0));
        assertNull(Receipt.read("16216",variant.replace("1234567890","AA123456"),1,0));
        assertNull(Receipt.read("16216",variant.replace("received from","sent to"),1,0));
    }

    @Test public void rocketFooterIsInertAndOriginalBodyIsPreserved() {
        String suffix=" App https://example.test/download";
        String full=ROCKET+"\n"+suffix;
        Receipt receipt=Receipt.read("16216",full,1700000000000L,0);
        assertNotNull(receipt);
        assertEquals(full,receipt.text);
        assertNotEquals(Receipt.read("16216",ROCKET,1700000000000L,0).id,receipt.id);
        assertNull(Receipt.read("Rocket",full,1,0));
        assertNull(Receipt.read("16216",ROCKET.split(" Date:")[0]+suffix,1,0));
        assertNull(Receipt.read("16216",ROCKET.replace("1234567890","missing")+suffix,1,0));
        assertNull(Receipt.read("16216",ROCKET.replace("received from","sent to")+suffix,1,0));
        for(String addition:new String[]{" OTP 123456"," Verification Code 234"," P.I.N. 1234",
            "?id=1234","#private","/another","22"," call me"," TxnId:1234567891"," অচেনা কথা"})
            assertNull(Receipt.read("16216",full+addition,1,0));
        assertNull(Receipt.read("16216",ROCKET+" App https://name@example.test/download",1,0));
        assertNull(Receipt.read("16216",ROCKET+" App https://example.test/otp",1,0));
        assertNull(Receipt.read("16216",ROCKET+" arbitrary private message",1,0));
    }

    @Test public void unknownFormatsOnlyReportProviderFlags() {
        assertEquals(0,Receipt.unmatchedProvider("friend",ROCKET));
        assertEquals(0,Receipt.unmatchedProvider("16216",ROCKET+" OTP:1234"));
        assertEquals(0,Receipt.unmatchedProvider("16216","Balance Tk 300. TxnId:123456"));
        assertEquals(1,Receipt.unmatchedProvider("bKash",BKASH+" unknown"));
        assertEquals(2,Receipt.unmatchedProvider("Nagad",NAGAD+" unknown"));
        assertEquals(4,Receipt.unmatchedProvider("16216",ROCKET+" unknown"));
    }

    @Test public void missedTriggerOfflineRestartLostAckReplay() {
        MatrixCursor inbox=new MatrixCursor(new String[]{"address","body","date","date_sent"});
        long now=System.currentTimeMillis();
        inbox.addRow(new Object[]{"16216",ROCKET,now,now-1});
        inbox.addRow(new Object[]{"bKash","OTP: 1234",now,now});
        inbox.addRow(new Object[]{"16216",ROCKET+" unmatched",now,now});
        inbox.addRow(new Object[]{"Nagad",NAGAD+" unmatched",now,now});
        Shadows.shadowOf(app.getContentResolver()).setCursor(Sms.Inbox.CONTENT_URI,new org.robolectric.fakes.BaseCursor() {
            public boolean moveToNext(){return inbox.moveToNext();}
            public String getString(int i){return inbox.getString(i);}
            public long getLong(int i){return inbox.getLong(i);}
            public void close(){inbox.close();}
        });
        try(Outbox q=new Outbox(app)) {
            assertEquals(6,q.scan(app));
            assertEquals(1,q.count());
            assertFalse(q.drain(r->{throw new IOException("offline");}));
        }
        try(Outbox q=new Outbox(app)) {
            assertEquals(1,q.count());
            assertFalse(q.drain(r->false));
            assertTrue(q.drain(r->{
                assertEquals(now,r.received);assertEquals(now-1,r.sent);
                assertEquals(ROCKET,r.text);assertEquals("16216",r.from);
                return true;
            }));
            q.put(Receipt.read("16216",ROCKET,now,now-1));
            assertEquals(0,q.count());
        }
    }

    @Test public void receiptDrillDownOnlyReturnsExactValidatedPayment() {
        long now=System.currentTimeMillis();
        Receipt expected=Receipt.read("16216",ROCKET,now,now-1);
        MatrixCursor rows=new MatrixCursor(new String[]{"address","body","date","date_sent"});
        rows.addRow(new Object[]{"16216","OTP: 1234",now,now});
        rows.addRow(new Object[]{"Nagad",NAGAD,now,now});
        rows.addRow(new Object[]{"16216",ROCKET,now,now-1});
        Shadows.shadowOf(app.getContentResolver()).setCursor(Sms.Inbox.CONTENT_URI,new org.robolectric.fakes.BaseCursor(){
            public boolean moveToNext(){return rows.moveToNext();}
            public String getString(int i){return rows.getString(i);}
            public long getLong(int i){return rows.getLong(i);}
            public void close(){rows.close();}
        });
        Receipt found=Inbox.findReceipt(app,expected.id,"Rocket",now);
        assertNotNull(found);
        assertEquals(expected.id,found.id);
        assertEquals(ROCKET,found.text);
        assertNull(Inbox.findReceipt(app,"invalid","Rocket",now));
        assertNull(Inbox.findReceipt(app,expected.id,"Unknown",now));
    }

    @Test public void requiresBoundDurableAck() throws Exception {
        JSONObject reply=new JSONObject().put("ok",true).put("stored",true);
        assertFalse(Sync.acknowledged(200,null,null,reply));
        assertTrue(Sync.acknowledged(200,null,null,reply.put("protocol","eh-inbox-v1")));
        assertTrue(Sync.acknowledged(202,"a","a",reply));
        assertFalse(Sync.acknowledged(503,"a","a",reply));
        assertFalse(Sync.acknowledged(200,"a","b",reply));
        assertFalse(Sync.acknowledged(200,"a","a",reply.put("stored",false)));
    }

    @Test public void probeOnlySendsSandboxFixturesAndChecksAllThree() throws Exception {
        java.util.List<String> names=new java.util.ArrayList<>();
        assertTrue(BridgeApi.probe((route,body,id)->{
            assertEquals("test",route);
            assertTrue(body.getBoolean("testMode"));
            assertTrue(body.getString("text").startsWith("[SANDBOX] "));
            assertFalse(body.has("receiptId"));
            assertNull(id);
            names.add(body.getString("from"));
            return new JSONObject().put("ok",true).put("simulation",true).put("livePaymentChanged",false)
                .put("action","test_auto_verified").put("bridgeProtocol","eh-inbox-v1");
        }));
        assertEquals(java.util.Arrays.asList("bKash","Nagad","16216"),names);
        assertFalse(Sync.enabled(app));
    }

    @Test public void closedByDefaultAndIncompatibleServersNeverEnableForwarding() throws Exception {
        Setup setup=Robolectric.buildActivity(Setup.class).setup().get();
        assertFalse(Sync.enabled(setup));
        assertFalse(BridgeApi.probe((route,body,id)->new JSONObject().put("ok",true)
            .put("simulation",true).put("livePaymentChanged",false).put("action","test_auto_verified")));
        assertThrows(IOException.class,()->BridgeApi.probe((route,body,id)->
            new JSONObject().put("ok",true).put("simulation",true).put("livePaymentChanged",true)
                .put("action","test_auto_verified").put("bridgeProtocol","eh-inbox-v1")));
        assertFalse(Sync.enabled(setup));
        assertFalse(Setup.config(setup).contains("sealed"));
    }

    @Test public void rebootReinstallsPeriodicAndImmediateWork() throws Exception {
        WorkManagerTestInitHelper.initializeTestWorkManager(app);
        Setup.config(app).edit().putBoolean("enabled",true).putString("sealed","test-only").commit();
        new Boot().onReceive(app,new Intent(Intent.ACTION_BOOT_COMPLETED));
        WorkManager wm=WorkManager.getInstance(app);
        for(String name:new String[]{"launch","sweep","watch","upload"})
            assertFalse(name,wm.getWorkInfosForUniqueWork(name).get().isEmpty());
        Sync.stop(app);
        assertFalse(Sync.enabled(app));
        new Boot().onReceive(app,new Intent(Intent.ACTION_BOOT_COMPLETED));
        for(WorkInfo work:wm.getWorkInfosForUniqueWork("sweep").get())assertTrue(work.getState().isFinished());
    }
}
