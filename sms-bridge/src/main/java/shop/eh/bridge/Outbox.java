package shop.eh.bridge;

import android.content.Context;
import android.database.Cursor;
import android.database.DatabaseUtils;
import android.database.sqlite.*;
import android.provider.Telephony.Sms;
import java.util.concurrent.TimeUnit;

final class Outbox extends SQLiteOpenHelper {
    Outbox(Context context) { super(context,"receipts.db",null,1); }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE receipts(id TEXT PRIMARY KEY, sender TEXT, body TEXT, received INTEGER, sent INTEGER, attempt INTEGER DEFAULT 0)");
    }
    @Override public void onUpgrade(SQLiteDatabase db,int oldVersion,int newVersion) {
        throw new IllegalStateException("Migration required");
    }

    void scan(Context context) {
        long now=System.currentTimeMillis();
        long since=Math.min(now,Setup.config(context).getLong("lastScan",now))-TimeUnit.DAYS.toMillis(7);
        String[] columns={Sms.ADDRESS,Sms.BODY,Sms.DATE,Sms.DATE_SENT};
        try(Cursor rows=context.getContentResolver().query(Sms.Inbox.CONTENT_URI,columns,
                "date>=? AND address COLLATE NOCASE IN (?,?,?)",
                new String[]{Long.toString(since),"bkash","nagad","16216"},"date ASC")) {
            if(rows==null)throw new IllegalStateException();
            while(rows.moveToNext()) {
                Receipt r=Receipt.read(rows.getString(0),rows.getString(1),rows.getLong(2),rows.getLong(3));
                if(r!=null) put(r);
            }
        }
        Setup.config(context).edit().putLong("lastScan",now).apply();
    }

    void put(Receipt r) {
        getWritableDatabase().execSQL("INSERT OR IGNORE INTO receipts(id,sender,body,received,sent) VALUES(?,?,?,?,?)",
            new Object[]{r.id,r.from,r.text,r.received,r.sent});
    }
    int count() {
        return (int)DatabaseUtils.queryNumEntries(getReadableDatabase(),"receipts","body IS NOT NULL");
    }
    interface Sender { boolean send(Receipt r) throws Exception; }
    boolean drain(Sender sender) {
        boolean ok=true;
        try(Cursor rows=getReadableDatabase().rawQuery(
                "SELECT id,sender,body,received,sent FROM receipts WHERE body IS NOT NULL ORDER BY attempt,received LIMIT 20",null)) {
            while(rows.moveToNext()) {
                String id=rows.getString(0);
                Receipt r=Receipt.read(rows.getString(1),rows.getString(2),rows.getLong(3),rows.getLong(4));
                getWritableDatabase().execSQL("UPDATE receipts SET attempt=attempt+1 WHERE id=?",new Object[]{id});
                try {
                    if(r!=null && id.equals(r.id) && sender.send(r)) {
                        // Keep just the identity so an overlapping scan cannot enqueue it again.
                        getWritableDatabase().execSQL("UPDATE receipts SET sender=NULL,body=NULL,received=NULL,sent=NULL WHERE id=?",new Object[]{id});
                    } else ok=false;
                } catch(Exception failed) { ok=false; }
            }
        }
        return ok;
    }
}
