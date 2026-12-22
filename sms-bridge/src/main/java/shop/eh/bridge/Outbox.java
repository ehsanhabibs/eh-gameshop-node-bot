package shop.eh.bridge;

import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.DatabaseUtils;
import android.database.sqlite.*;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

final class Outbox extends SQLiteOpenHelper {
    record Activity(String id,String provider,long amount,long at,String outcome) {}
    record QueueItem(String provider,long amount,long received,int attempts) {}
    record Total(String provider,long received,long verified,int count) {}
    record Dashboard(List<Total> totals,List<Activity> history,int pending) {}

    Outbox(Context context) {
        super(context,"receipts.db",null,2);
        setWriteAheadLoggingEnabled(true);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE receipts(id TEXT PRIMARY KEY, sender TEXT, body TEXT, received INTEGER, sent INTEGER, attempt INTEGER DEFAULT 0)");
        createActivity(db);
    }

    private void createActivity(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE activity(id TEXT PRIMARY KEY, transaction_key TEXT NOT NULL, provider TEXT NOT NULL, amount INTEGER NOT NULL, received INTEGER NOT NULL, outcome TEXT NOT NULL)");
        db.execSQL("CREATE INDEX activity_received ON activity(received)");
        db.execSQL("CREATE INDEX receipts_pending ON receipts(attempt,received) WHERE body IS NOT NULL");
    }

    @Override public void onUpgrade(SQLiteDatabase db,int oldVersion,int newVersion) {
        if(oldVersion!=1 || newVersion!=2)throw new IllegalStateException("Migration required");
        createActivity(db);
    }

    int scan(Context context) { return scan(context,false); }

    int scan(Context context,boolean force) {
        SharedPreferences prefs=Setup.config(context);
        long now=System.currentTimeMillis();
        long last=Math.min(now,prefs.getLong("lastScan",now));
        long previousFull=prefs.getLong("lastFullScan",0);
        boolean full=force || previousFull<=0 || previousFull>now ||
            now-previousFull>=TimeUnit.HOURS.toMillis(6);
        long since=Math.min(last-TimeUnit.MINUTES.toMillis(30),
            full?now-TimeUnit.DAYS.toMillis(7):now);
        int formatMask=Inbox.scanSince(context,since,this::put);
        SharedPreferences.Editor scanned=prefs.edit().putLong("lastScan",now);
        if(full)scanned.putLong("lastFullScan",now);
        scanned.apply();
        return formatMask;
    }

    void put(Receipt r) {
        SQLiteDatabase db=getWritableDatabase();
        db.beginTransaction();
        try {
            db.execSQL("INSERT OR IGNORE INTO receipts(id,sender,body,received,sent) VALUES(?,?,?,?,?)",
                new Object[]{r.id,r.from,r.text,r.received,r.sent});
            recordActivity(db,r);
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }

    private void recordActivity(SQLiteDatabase db,Receipt r) {
        String key=r.provider+":"+r.transaction;
        db.execSQL("INSERT OR IGNORE INTO activity(id,transaction_key,provider,amount,received,outcome) "+
            "SELECT ?,?,?,?,?,CASE WHEN body IS NOT NULL THEN 'pending' ELSE 'stored' END FROM receipts WHERE id=?",
            new Object[]{r.id,key,r.provider,r.amountMinor,r.received,r.id});
    }

    int count() {
        return (int)DatabaseUtils.queryNumEntries(getReadableDatabase(),"receipts","body IS NOT NULL");
    }

    interface Sender { boolean send(Receipt r) throws Exception; }
    interface Delivery { String send(Receipt r) throws Exception; }

    boolean drain(Sender sender) {
        return drain(20,()->false,r->sender.send(r)?"stored":null);
    }

    boolean drain(int limit,java.util.function.BooleanSupplier stop,Delivery delivery) {
        List<String> ids=new ArrayList<>();
        try(Cursor rows=getReadableDatabase().rawQuery(
                "SELECT id FROM receipts WHERE body IS NOT NULL ORDER BY attempt,received LIMIT ?",
                new String[]{Integer.toString(limit)})) {
            while(rows.moveToNext())ids.add(rows.getString(0));
        }
        SQLiteDatabase db=getWritableDatabase();
        for(String id:ids) {
            if(stop.getAsBoolean())break;
            Receipt receipt;
            try(Cursor row=db.rawQuery("SELECT sender,body,received,sent FROM receipts WHERE id=?",new String[]{id})) {
                if(!row.moveToFirst())continue;
                receipt=Receipt.read(row.getString(0),row.getString(1),row.getLong(2),row.getLong(3));
            }
            if(receipt==null || !id.equals(receipt.id))return false;
            recordActivity(db,receipt);
            db.execSQL("UPDATE receipts SET attempt=attempt+1 WHERE id=?",new Object[]{id});
            db.execSQL("UPDATE activity SET outcome='retry' WHERE id=?",new Object[]{id});
            String outcome;
            try { outcome=delivery.send(receipt); }
            catch(Exception unavailable) { return false; }
            if(outcome==null)return false;
            db.beginTransaction();
            try {
                // Keep the identity for future overlapping scans. Remove the SMS itself only after a durable ACK.
                db.execSQL("UPDATE receipts SET sender=NULL,body=NULL,received=NULL,sent=NULL WHERE id=?",new Object[]{id});
                db.execSQL("UPDATE activity SET outcome=? WHERE id=?",new Object[]{outcome,id});
                db.setTransactionSuccessful();
            } finally { db.endTransaction(); }
        }
        return true;
    }

    JSONArray statusIds(long since) {
        JSONArray ids=new JSONArray();
        try(Cursor rows=getReadableDatabase().rawQuery(
            "SELECT id FROM activity WHERE received>=? AND outcome IN ('review','stored') ORDER BY received DESC LIMIT 80",
            new String[]{Long.toString(since)})) {
            while(rows.moveToNext())ids.put(rows.getString(0));
        }
        return ids;
    }

    void updateStatus(JSONArray requested,JSONObject updates) {
        if(updates==null)return;
        SQLiteDatabase db=getWritableDatabase();
        db.beginTransaction();
        try {
            for(int i=0;i<requested.length();i++) {
                String id=requested.optString(i);
                String state=updates.optString(id);
                if(state.equals("verified") || state.equals("review") || state.equals("duplicate"))
                    db.execSQL("UPDATE activity SET outcome=? WHERE id=? AND outcome IN ('review','stored')",new Object[]{state,id});
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }

    List<QueueItem> recoveryQueue() {
        List<QueueItem> queue=new ArrayList<>();
        try(Cursor rows=getReadableDatabase().rawQuery("""
                SELECT a.provider,a.amount,r.received,r.attempt FROM receipts r
                LEFT JOIN activity a ON r.id=a.id
                WHERE r.body IS NOT NULL ORDER BY r.received DESC LIMIT 50
                """,null)) {
            while(rows.moveToNext())queue.add(new QueueItem(rows.getString(0),
                rows.isNull(1)?-1:rows.getLong(1),rows.getLong(2),rows.getInt(3)));
        }
        return queue;
    }

    Dashboard dashboard(long midnight) {
        List<Total> totals=new ArrayList<>();
        List<Activity> history=new ArrayList<>();
        SQLiteDatabase db=getReadableDatabase();
        // Deduplicate transaction totals independently of receipt identity. An
        // already-settled transaction replay must not inflate money received.
        try(Cursor rows=db.rawQuery("""
                SELECT provider,SUM(amount),SUM(verified),COUNT(*) FROM (
                  SELECT provider,MAX(amount) AS amount,
                    MAX(CASE WHEN outcome='verified' THEN amount ELSE 0 END) AS verified
                  FROM activity WHERE received>=? AND outcome<>'duplicate'
                  GROUP BY provider,transaction_key
                ) GROUP BY provider
                """,new String[]{Long.toString(midnight)})) {
            while(rows.moveToNext())totals.add(new Total(rows.getString(0),rows.getLong(1),rows.getLong(2),rows.getInt(3)));
        }
        try(Cursor rows=db.rawQuery(
            "SELECT id,provider,amount,received,outcome FROM activity ORDER BY received DESC LIMIT 30",null)) {
            while(rows.moveToNext())history.add(new Activity(rows.getString(0),rows.getString(1),
                rows.getLong(2),rows.getLong(3),rows.getString(4)));
        }
        return new Dashboard(totals,history,count());
    }
}
