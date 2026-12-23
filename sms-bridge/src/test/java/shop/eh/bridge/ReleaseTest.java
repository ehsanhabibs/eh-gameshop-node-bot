package shop.eh.bridge;

import android.app.Application;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.sqlite.SQLiteDatabase;
import androidx.work.WorkManager;
import androidx.work.testing.WorkManagerTestInitHelper;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk={35,36})
public class ReleaseTest {
    private final Application app=RuntimeEnvironment.getApplication();

    @Test public void newReceiptFormsPreserveBodyAndRejectPrivateOrOutgoingText() {
        String[][] samples={
            {"Cash In Tk 1,250.50 from 01XXXXXX567 was successful. Balance Tk 2,200.50. TrxID EHNEW001 at 5:10 PM 17/12/2026. Download App: https://bka.sh/dlwb","125050"},
            {"Cash In successful. Amount: BDT 150. TrxID EHNEW002. Download App https://play.google.com/store/apps/details?id=com.bKash.customerapp","15000"},
            {"You have received Tk 400.00 from TallyPay A/C: **1111. Fee: Tk 0.00. TrxID EHNEW003.","40000"},
            {"You have received Tk 99.01 from A/C: 01XXXXXX567 via NPSB. Balance Tk 799.01. TrxID EHNEW004.","9901"},
            {"NPSB Transfer received: Tk 450.00 from A/C ****4500. TrxID EHNEW005.","45000"}
        };
        for(String[] sample:samples) {
            String text=sample[0];
            Receipt receipt=Receipt.read("bKash",text,123,100);
            assertNotNull(text,receipt);
            assertEquals(Long.parseLong(sample[1]),receipt.amountMinor);
            assertEquals("bKash",receipt.provider);
            assertEquals(text,receipt.text);
            assertEquals(123,receipt.received);
            for(String suffix:new String[]{" P*I*N 1234"," ওটিপি ১২৩৪"," TrxID EXTRA0123"," Call me","?private=1"})
                assertNull(Receipt.read("bKash",text+suffix,123,100));
            if(text.contains(" from "))assertNull(Receipt.read("bKash",text.replace(" from "," to "),123,100));
            assertNull(Receipt.read("friend",text,123,100));
        }
        assertEquals(215000,Receipt.read("16216",RecoveryTest.ROCKET,123,0).amountMinor);
        assertNull(Receipt.read("bKash",samples[0][0].replace("bka.sh","evil.test"),123,100));
        assertNull(Receipt.read("bKash","NPSB Transfer successful: Tk 500. TrxID EHNEW006.",123,0));
    }

    @Test public void nagadBankToWalletReceiptUsesAmountAndRejectsUntrustedForms() {
        String text="Tk 50.00 received from Ac. 2050**********000 via NPSB. \nFrom: Islami Bank Bangladesh PLC\nTxn ID: TEST534E\nBalance: Tk 65.25\n19/11/2026 09:54";
        Receipt receipt=Receipt.read("Nagad",text,123,100);
        assertNotNull(receipt);
        assertEquals("Nagad",receipt.provider);
        assertEquals("TEST534E",receipt.transaction);
        assertEquals(5000,receipt.amountMinor);
        assertEquals(text,receipt.text);
        assertNull(Receipt.read("friend",text,123,100));
        for(String bad:new String[]{text+" OTP 1234",text+" Txn ID: OTHER123",text+" extra text",text.replace("received from","sent to"),text.replace("50.00","50.001"),text.replace("via NPSB","via OTHER")})
            assertNull(Receipt.read("Nagad",bad,123,100));
        assertEquals(2,Receipt.unmatchedProvider("Nagad",text+" extra text"));
    }

    @Test public void proposedBkashBankTemplateStaysSenderRestricted() {
        String text="Tk 50.00 received from Ac. 2050**********000 via NPSB.\nFrom: Example Bank PLC\nTxn ID: TESTBK53\nBalance: Tk 65.25\n19/11/2026 09:54";
        Receipt r=Receipt.read("bKash",text,123,100);
        assertNotNull(r);assertEquals("bKash",r.provider);assertEquals(5000,r.amountMinor);assertEquals("TESTBK53",r.transaction);
        assertNull(Receipt.read("friend",text,123,100));
        assertNull(Receipt.read("bKash",text+" OTP 1234",123,100));
        assertNull(Receipt.read("bKash",text+" Txn ID: OTHER123",123,100));
        assertEquals(1,Receipt.unmatchedProvider("bKash",text+" unknown"));
    }

    @Test public void migrationPreservesQueueAndOpaqueSettingsAcrossRestart() {
        long now=System.currentTimeMillis();
        Receipt r=Receipt.read("16216",RecoveryTest.ROCKET,now,now-10);
        Setup.config(app).edit().putString("sealed","test-ciphertext")
            .putString("iv","test-initialization-vector").putBoolean("enabled",true).commit();
        try(SQLiteDatabase v1=app.openOrCreateDatabase("receipts.db",Context.MODE_PRIVATE,null)) {
            v1.execSQL("CREATE TABLE receipts(id TEXT PRIMARY KEY,sender TEXT,body TEXT,received INTEGER,sent INTEGER,attempt INTEGER DEFAULT 0)");
            v1.execSQL("INSERT INTO receipts VALUES(?,?,?,?,?,?)",new Object[]{r.id,r.from,r.text,r.received,r.sent,2});
            v1.setVersion(1);
        }
        try(Outbox queue=new Outbox(app)) {
            assertEquals(1,queue.count());
            assertFalse(queue.drain(receipt->{throw new java.io.IOException("isolated offline");}));
            assertEquals("retry",queue.dashboard(now-1).history().get(0).outcome());
        }
        try(Outbox queue=new Outbox(app)) {
            assertEquals(1,queue.count());
            assertTrue(queue.drain(1,()->false,receipt->{
                assertEquals(r.id,receipt.id);
                assertEquals(r.text,receipt.text);
                return "review";
            }));
            assertEquals(0,queue.count());
            Outbox.Dashboard pending=queue.dashboard(now-1);
            assertEquals(215000,pending.totals().get(0).received());
            assertEquals(0,pending.totals().get(0).verified());
            queue.updateStatus(queue.statusIds(now-1),new JSONObject().put(r.id,"verified"));
            queue.put(r);
            assertEquals(215000,queue.dashboard(now-1).totals().get(0).verified());
            assertEquals(0,queue.count());
        } catch(Exception failure){throw new AssertionError(failure);}
        assertTrue(Sync.enabled(app));
        assertEquals("test-ciphertext",Setup.config(app).getString("sealed",""));
        assertEquals("test-initialization-vector",Setup.config(app).getString("iv",""));
    }

    @Test public void heartbeatSchedulingIsIndependentAndRemoteCommandsAreBounded() throws Exception {
        WorkManagerTestInitHelper.initializeTestWorkManager(app);
        SharedPreferences prefs=Setup.config(app);
        String id="adee1034-915a-4300-894b-af5b1eb795fa";
        long now=System.currentTimeMillis();
        JSONObject command=new JSONObject().put("type","sync").put("id",id)
            .put("expiresAt",now+TimeUnit.MINUTES.toMillis(10));
        assertFalse(Monitor.acceptCommand(app,prefs,command,now));
        prefs.edit().putBoolean("enabled",true).putString("sealed","test-ciphertext").commit();
        Sync.start(app);
        WorkManager worker=WorkManager.getInstance(app);
        assertFalse(worker.getWorkInfosForUniqueWork("heartbeat").get().isEmpty());
        assertFalse(worker.getWorkInfosForUniqueWork("heartbeatNow").get().isEmpty());
        assertTrue(Monitor.acceptCommand(app,prefs,command,now));
        assertFalse(worker.getWorkInfosForUniqueWork("remoteScan").get().isEmpty());
        // Test WorkManager runs the scan eagerly. Permission is denied in this
        // fixture, so the actual result must be persisted without reading SMS.
        assertEquals(id,prefs.getString("doneId",""));
        assertEquals("permission_denied",prefs.getString("doneState",""));
        assertFalse(Monitor.acceptCommand(app,prefs,command,now));
        assertFalse(Monitor.acceptCommand(app,prefs,command.put("expiresAt",now-1),now));
    }

    @Test public void officialReleaseUpgradesTheInstalledV14App() throws Exception {
        JSONObject manifest=new JSONObject().put("packageId",app.getPackageName())
            .put("versionCode",BuildConfig.VERSION_CODE).put("versionName",BuildConfig.VERSION_NAME)
            .put("signerSha256",UpdateCheck.SIGNER).put("sha256","a".repeat(64))
            .put("url","https://github.com/ehsanhabibs/eh-gameshop-node-bot/releases/download/eh-sms-bridge-v"+
                BuildConfig.VERSION_NAME+"/EH-SMS-Bridge-"+BuildConfig.VERSION_NAME+".apk");
        assertEquals("shop.eh.bridge",app.getPackageName());
        assertEquals(BuildConfig.VERSION_CODE,UpdateCheck.parse(manifest,5).code());
        assertNull(UpdateCheck.parse(manifest,BuildConfig.VERSION_CODE));
    }

    @Test public void updateManifestCanNeverDowngradeOrChangePackageSignerOrHost() throws Exception {
        JSONObject info=new JSONObject().put("packageId","shop.eh.bridge").put("versionCode",3)
            .put("versionName","1.2").put("signerSha256",UpdateCheck.SIGNER)
            .put("sha256","a".repeat(64)).put("url","https://github.com/ehsanhabibs/eh-gameshop-node-bot/releases/download/eh-sms-bridge-v1.2/EH-SMS-Bridge-1.2.apk");
        assertEquals(3,UpdateCheck.parse(info,2).code());
        assertNull(UpdateCheck.parse(info,3));
        assertEquals(3,UpdateCheck.parse(new JSONObject(info.toString()).put("url",
            "https://raw.githubusercontent.com/ehsanhabibs/eh-gameshop-node-bot/refs/tags/eh-sms-bridge-apk-v1.2/sms-bridge/apk/EH-SMS-Bridge-1.2.apk"),2).code());
        assertNull(UpdateCheck.parse(info,4));
        assertThrows(java.io.IOException.class,()->UpdateCheck.parse(new JSONObject(info.toString()).put("packageId","shop.other"),2));
        assertThrows(java.io.IOException.class,()->UpdateCheck.parse(new JSONObject(info.toString()).put("signerSha256","a".repeat(64)),2));
        assertThrows(java.io.IOException.class,()->UpdateCheck.parse(new JSONObject(info.toString()).put("url","https://example.test/app.apk"),2));
    }
}
