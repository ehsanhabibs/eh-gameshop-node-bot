package shop.eh.bridge;

import org.junit.Test;
import static org.junit.Assert.*;

public class RocketReportTest {
    private static final long NOW=1700000000000L;
    private static final String EXAMPLE="Tk2,150.00 received from A/C:***111 Fee:Tk.90, Your A/C Balance: Tk133.87 TxnId:1234567890 Date:17-DEC-26 05:10:00 pm.";
    @Test public void redactedShapeAndCounts() {
        String receipt=EXAMPLE.replace("Tk.90","Tk0.00").replace("Tk133.87","Tk2,133.87")+" App https://example.test/download";
        assertEquals("tk#,#.# received from a/c?# fee:tk#.#, your a/c balance: tk#,#.# txnid:# date:#-?-# #:#:# pm. ? ???.?/?",
            RocketReport.shape(receipt));
        RocketReport report=new RocketReport(NOW);
        for(int i=0;i<17;i++)report.inspect("16216",i<4?receipt:"Other service notice",NOW-i,0);
        for(int i=0;i<9;i++)report.inspect("16216",receipt,NOW-86400000L*8-i,0);
        String output=report.report();
        assertTrue(output.contains("শনাক্ত হয়েছে"));
        assertTrue(output.contains("সব SMS  17"));
        assertTrue(output.contains("রসিদ  4   •   শনাক্ত  4"));
        assertTrue(output.contains("রসিদ  9   •   শনাক্ত  9"));
        assertFalse(output.contains("example"));
        assertFalse(output.contains("1234567890"));
    }
    @Test public void successfulDetection() {
        RocketReport report=new RocketReport(NOW);
        report.inspect("16216",EXAMPLE,NOW,0);
        assertTrue(report.report().contains("শনাক্ত হয়েছে"));
        assertFalse(report.report().contains("1234567890"));
    }
    @Test public void originalWindow() {
        RocketReport report=new RocketReport(NOW);
        report.inspect("16216",EXAMPLE,NOW-86400000L*8,0);
        assertTrue(report.report().contains("৭ দিনের বাইরে"));
    }
    @Test public void otherLabelsDoNotBecomeTrusted() {
        RocketReport report=new RocketReport(NOW);
        report.inspect("Rocket",EXAMPLE,NOW,0);
        assertTrue(report.report().contains("অন্য প্রেরক"));
        assertNull(Receipt.read("Rocket",EXAMPLE,NOW,0));
    }
    @Test public void templateOnly() {
        RocketReport report=new RocketReport(NOW);
        report.inspect("16216",EXAMPLE+" personal reference 998877",NOW,0);
        assertTrue(report.report().contains("সময়ের পরের অংশ"));
        String shape=RocketReport.shape(EXAMPLE+" personal reference 998877");
        assertFalse(shape.matches(".*[0-9].*"));
        assertFalse(shape.contains("personal"));
        assertTrue(shape.contains("txnid"));
        assertTrue(shape.contains("balance"));
    }
    @Test public void noOtp() {
        RocketReport report=new RocketReport(NOW);
        report.inspect("16216",EXAMPLE+" OTP:654321",NOW,0);
        assertFalse(report.report().contains("txnid"));
        assertFalse(report.report().contains("654321"));
    }
}
