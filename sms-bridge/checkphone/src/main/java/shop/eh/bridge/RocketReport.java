package shop.eh.bridge;

import android.content.Context;
import android.database.Cursor;
import android.provider.Telephony.Sms;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

// Diagnostic only. Alternate labels are counted here and never become trusted senders.
final class RocketReport {
    private static final Pattern INCOMING=Pattern.compile(
        "^tk\\.?\\s*[0-9,]+(?:\\.[0-9]+)?\\s+received\\s+from\\s+a/c",Pattern.CASE_INSENSITIVE);
    private static final Pattern INCIDENT=Pattern.compile(
        "^tk\\.?\\s*2,?150(?:\\.00?)?\\s+received\\s+from\\s+a/c",Pattern.CASE_INSENSITIVE);
    private static final Pattern PRIVATE=Pattern.compile("otp|pin|password|passcode|verification|onetime|securitycode",Pattern.CASE_INSENSITIVE);
    private final long since;
    private int trusted, alternate, incoming, older, verifiedFormat, olderMatched;
    private boolean extraText;
    private boolean incident, accepted, outside, otherSender;
    private String format;

    RocketReport(long now) { since=now-TimeUnit.DAYS.toMillis(7); }

    void scan(Context context) {
        String[] columns={Sms.ADDRESS,Sms.BODY,Sms.DATE,Sms.DATE_SENT};
        try(Cursor cursor=context.getContentResolver().query(Sms.Inbox.CONTENT_URI,columns,
            "date>=? AND address COLLATE NOCASE IN (?,?,?,?,?)",
            new String[]{Long.toString(since-TimeUnit.DAYS.toMillis(23)),"16216","rocket","dbbl","+8816216","8816216"},
            "date DESC")) {
            if(cursor==null)throw new IllegalStateException();
            while(cursor.moveToNext())inspect(cursor.getString(0),cursor.getString(1),cursor.getLong(2),cursor.getLong(3));
        }
    }

    void inspect(String sender,String body,long received,long sent) {
        boolean allowed="16216".equals(sender);
        if(received>=since){ if(allowed)trusted++; else alternate++; }
        if(body==null || body.length()>2000 || PRIVATE.matcher(body.replaceAll("[^a-zA-Z]","")).find())return;
        String line=body.trim().replaceAll("\\s+"," ");
        if(!INCOMING.matcher(line).find())return;
        if(received>=since)incoming++; else older++;
        boolean matches=Receipt.read(sender,body,received,sent)!=null;
        if(matches){
            if(received>=since)verifiedFormat++; else olderMatched++;
        }
        boolean target=INCIDENT.matcher(line).find();
        if(target && !incident){
            incident=true;
            outside=received<since;
            otherSender=!allowed;
            accepted=matches;
            // Diagnose the timestamp boundary only. Never enqueue a shortened body.
            java.util.regex.Matcher end=Pattern.compile("(?i)\\b(?:am|pm)\\. ").matcher(line);
            if(!matches && end.find()){
                extraText=Receipt.read(sender,line.substring(0,end.end()-1),received,sent)!=null;
            }
            if(!matches)format=shape(line);
        } else if(!matches && format==null)format=shape(line);
    }

    // Output only fixed tokens, no copied text, digits, names or free-form reference.
    static String shape(String line) {
        StringBuilder result=new StringBuilder();
        for(String token:line.toLowerCase(Locale.ROOT).split("(?<=[a-z])(?=[^a-z])|(?<=[^a-z])(?=[a-z])|(?<=\\d)(?=\\D)|(?<=\\D)(?=\\d)")){
            if(result.length()>=170)break;
            switch(token){
                case "tk": case "received": case "from": case "a": case "c": case "fee":
                case "your": case "balance": case "txnid": case "date": case "am": case "pm":
                case " ": case ":": case ",": case ".": case "/": case "-": case ": ":
                case ", ": case ". ": result.append(token);break;
                default: result.append(token.matches("[0-9]+")?"#":"?");break;
            }
        }
        return result.toString();
    }

    String report(){
        String status=!incident?"৩০ দিনে পাওয়া যায়নি":outside?"৭ দিনের বাইরে":
            otherSender?"অন্য প্রেরক":accepted?"শনাক্ত হয়েছে":extraText?"ফরম্যাট মেলেনি (সময়ের পরের অংশ)":"ফরম্যাট মেলেনি";
        return "৳২,১৫০ Rocket • "+status+
            "\n\n৭ দিনে 16216 থেকে সব SMS  "+trusted+
            "\nঅন্যান্য লেবেল থেকে সব SMS  "+alternate+
            "\n৭ দিনে সম্ভাব্য রসিদ  "+incoming+"   •   শনাক্ত  "+verifiedFormat+
            "\n৮–৩০ দিনে সম্ভাব্য রসিদ  "+older+"   •   শনাক্ত  "+olderMatched+
            (format==null?"":"\n\nঅমিলের নমুনা (সংখ্যা ও অচেনা শব্দ বাদ)\n"+format);
    }
}
