package shop.eh.bridge;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.regex.Pattern;

final class Receipt {
    final String from, text, id;
    final long received, sent;

    private static final String MONEY = "(?:\\d{1,10}|\\d{1,3}(?:,\\d{3}){1,3})(?:\\.\\d{1,2})?";
    private static final String PHONE = "(?:\\+?88)?01[3-9]\\d{8}";
    private static final String TIME = "\\d{1,2}:\\d{2}(?::\\d{2})?(?: [ap]m)?";
    private static final String DATE = "\\d{1,2}[/\\-](?:\\d{1,2}|[a-z]{3})[/\\-]\\d{2,4}";
    // Match the entire message. Unknown fields and free-text references stay local.
    private static final Pattern BKASH = Pattern.compile(
        "(?:you (?:have )?received|payment received|you got|cash ?in(?: received)?)[:=-]? (?:tk\\.?|bdt|৳) ?"+MONEY+
        "(?: from "+PHONE+")?\\.?(?: Ref:? (?:N/A|[a-z0-9-]{1,20})\\.?)?"+
        "(?: Fee:? Tk\\.? ?"+MONEY+"\\.?)?(?: (?:New )?Balance:? Tk\\.? ?"+MONEY+"\\.?)?"+
        " (?:trx ?id|txn ?id|transaction id):? [a-z0-9]{6,24}(?: at (?:"+TIME+" "+DATE+"|"+DATE+" "+TIME+"))?\\.?(?: Thank you\\.)?", 2);
    private static final Pattern NAGAD = Pattern.compile(
        "Money Received\\. Amount: Tk ?"+MONEY+" Sender: "+PHONE+
        "(?: Ref: (?:N/A|[a-z0-9-]{1,20}))? TxnID: [a-z0-9]{6,24}"+
        "(?: Balance: Tk ?"+MONEY+")?(?: "+DATE+" "+TIME+")?\\.?", 2);
    // Permit punctuation between specific fields only. Preserve the exact SMS for the server.
    private static final String FIELD = "(?:[.,;] ?| )";
    private static final Pattern ROCKET = Pattern.compile(
        "Tk ?"+MONEY+" received from A/C ?: ?[0-9*]{1,20} Fee ?: ?Tk\\.? ?"+MONEY+FIELD+
        "(?:Your A/C Balance ?: ?Tk\\.? ?"+MONEY+FIELD+")?"+
        "TxnId ?: ?\\d{6,24}(?:"+FIELD+"Date ?: ?"+DATE+"[,]? ?"+
        "\\d{1,2}:\\d{2}(?::\\d{2})?(?: ?[ap]m)?)?\\.?", Pattern.CASE_INSENSITIVE);
    private static final Pattern PRIVATE = Pattern.compile(
        "otp|pin|password|passcode|verificationcode|securitycode|onetime|refund|reversal|failed|cancel|cashout", 2);

    static Receipt read(String from, String text, long received, long sent) {
        if (text == null || text.length()>2000 || from==null || received<=0 || sent<0 ||
            text.indexOf('\u001f')>=0 || text.indexOf(0)>=0) return null;
        Pattern rule = "bkash".equalsIgnoreCase(from) ? BKASH :
            "nagad".equalsIgnoreCase(from) ? NAGAD : "16216".equals(from) ? ROCKET : null;
        if (rule == null || PRIVATE.matcher(text.replaceAll("[^A-Za-z]", "")).find() ||
            !rule.matcher(text.trim().replaceAll("\\s+", " ")).matches()) return null;
        return new Receipt(from, text, received, sent);
    }

    private Receipt(String from, String text, long received, long sent) {
        this.from=from; this.text=text; this.received=received; this.sent=sent;
        try {
            byte[] hash=MessageDigest.getInstance("SHA-256").digest(
                (from+"\u001f"+text+"\u001f"+received).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex=new StringBuilder();
            for (byte b:hash) hex.append(Character.forDigit((b>>4)&15,16)).append(Character.forDigit(b&15,16));
            id=hex.toString();
        } catch (Exception impossible) { throw new IllegalStateException(impossible); }
    }
}
