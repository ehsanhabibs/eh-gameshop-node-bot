package shop.eh.bridge;

import android.content.Context;
import android.database.Cursor;
import android.provider.Telephony.Sms;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

final class Inbox {
    static int scan(Context context,long previousScan,Consumer<Receipt> accept) {
        return scanSince(context,previousScan-TimeUnit.DAYS.toMillis(7),accept);
    }

    static int scanSince(Context context,long since,Consumer<Receipt> accept) {
        int formatMask=0;
        String[] columns={Sms.ADDRESS,Sms.BODY,Sms.DATE,Sms.DATE_SENT};
        try(Cursor rows=context.getContentResolver().query(Sms.Inbox.CONTENT_URI,columns,
                "date>=? AND address COLLATE NOCASE IN (?,?,?)",
                new String[]{Long.toString(since),"bkash","nagad","16216"},"date ASC")) {
            if(rows==null)throw new IllegalStateException();
            while(rows.moveToNext()) {
                Receipt r=Receipt.read(rows.getString(0),rows.getString(1),rows.getLong(2),rows.getLong(3));
                if(r!=null)accept.accept(r);
                else formatMask |= Receipt.unmatchedProvider(rows.getString(0),rows.getString(1));
            }
        }
        return formatMask;
    }

    // Read-only drill-down: select only an exact known receipt identity. No forwarding or queue mutation.
    static Receipt findReceipt(Context context,String id,String provider,long received){
        if(id==null||!id.matches("[0-9a-f]{64}")||received<=0)return null;
        String sender=switch(provider==null?"":provider){
            case "bKash" -> "bkash";
            case "Nagad" -> "nagad";
            case "Rocket" -> "16216";
            default -> null;
        };
        if(sender==null)return null;
        String[] columns={Sms.ADDRESS,Sms.BODY,Sms.DATE,Sms.DATE_SENT};
        try(Cursor rows=context.getContentResolver().query(Sms.Inbox.CONTENT_URI,columns,
                "date=? AND address COLLATE NOCASE=?",new String[]{Long.toString(received),sender},null)){
            if(rows==null)return null;
            while(rows.moveToNext()){
                Receipt r=Receipt.read(rows.getString(0),rows.getString(1),rows.getLong(2),rows.getLong(3));
                if(r!=null&&r.received==received&&r.provider.equals(provider)&&r.id.equals(id))return r;
            }
        }
        return null;
    }

    private Inbox() {}
}
