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

    private Inbox() {}
}
