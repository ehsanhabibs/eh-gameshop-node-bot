package shop.eh.bridge;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class Receipt {
    final String from, text, id;
    final long received, sent, amountMinor;
    final String provider, transaction;

    private static final String MONEY = "(?:\\d{1,3}(?:,\\d{3}){1,3}|\\d{1,10})(?:\\.\\d{1,2})?";
    private static final String PHONE = "(?:\\+?88)?01[3-9]\\d{8}";
    private static final String TIME = "\\d{1,2}:\\d{2}(?::\\d{2})?(?: [ap]m)?";
    private static final String DATE = "\\d{1,2}[/\\-](?:\\d{1,2}|[a-z]{3})[/\\-]\\d{2,4}";
    // Match the entire message. Unknown fields and free-text references stay local.
    private static final Pattern BKASH = Pattern.compile(
        "(?:you (?:have )?received|payment received|you got|cash ?in(?: received)?)[:=-]? (?:tk\\.?|bdt|৳) ?"+MONEY+
        "(?: from "+PHONE+")?\\.?(?: Ref:? (?:N/A|[a-z0-9-]{1,20})\\.?)?"+
        "(?: Fee:? Tk\\.? ?"+MONEY+"\\.?)?(?: (?:New )?Balance:? Tk\\.? ?"+MONEY+"\\.?)?"+
        " (?:trx ?id|txn ?id|transaction id):? [a-z0-9]{6,24}(?: at (?:"+TIME+" "+DATE+"|"+DATE+" "+TIME+"))?\\.?(?: Thank you\\.)?", 2);
    private static final String CURRENCY = "(?:tk\\.?|bdt|৳) *";
    private static final String ACCOUNT = "(?:(?:TallyPay +)?A/C *[:#]? *[x*\\d-]{3,24}|"+PHONE+"|[x*\\d-]{5,24})";
    private static final String BK_FIELDS =
        "(?:[.,;]? +(?:Ref *[:#]? *(?:N/A|[a-z0-9-]{1,20})|Fee *:? *"+CURRENCY+MONEY+
        "|(?:New )?Balance *:? *"+CURRENCY+MONEY+")){0,3}";
    private static final String BK_TRX = "(?:trx *id|txn *id|transaction id) *[:#]? *[a-z0-9]{6,24}";
    private static final String BK_TIME = "\\d{1,2}:\\d{2}(?::\\d{2})?(?: *[ap]m)?";
    private static final String BK_WHEN = "(?:(?:[.,;]? +(?:at |Date *: *))?(?:"+BK_TIME+" +"+DATE+"|"+DATE+" +"+BK_TIME+"))?";
    private static final String BK_FOOTER =
        "(?:\\.? +Download App *:? *https://(?:(?:bka\\.sh|(?:www\\.)?bkash\\.com)/[a-z0-9/_-]{1,80}"+
        "|play\\.google\\.com/store/apps/details\\?id=com\\.bKash\\.customerapp))?";
    private static final String BK_AMOUNT = CURRENCY+"("+MONEY+")";
    private static Pattern extended(String prefix) {
        return Pattern.compile(prefix+BK_FIELDS+"[.,;]? +"+BK_TRX+BK_FIELDS+BK_WHEN+BK_FOOTER+"\\.?", Pattern.CASE_INSENSITIVE);
    }
    private static final Pattern[] BK_EXTENDED = {
        extended("Cash *In (?:of )?"+BK_AMOUNT+"(?: from "+ACCOUNT+")? (?:is |was )?successful"),
        extended("Cash *In (?:was )?successful *[.:-]? +(?:Amount *: *|of )?"+BK_AMOUNT+"(?: from "+ACCOUNT+")?"),
        // Bank-to-bKash iBanking deposits arrive from the bKash sender ID.
        // The bank name is variable; amount is captured before Fee/Balance fields.
        extended("You have received deposit from iBanking of "+BK_AMOUNT+" from [A-Za-z][A-Za-z .&()'\\-]{0,60}"),
        extended("(?:You (?:have )?received|Payment received|You got|Cash *In received) *[:=-]? *"+BK_AMOUNT+
            " from (?:(?:NPSB(?: Transfer)?)|(?:NPSB +)?"+ACCOUNT+")(?: (?:via|through) NPSB)?"),
        extended("(?:NPSB (?:Transfer|Fund Transfer) received|NPSB Receipt) *[.:-]? +(?:Amount *: *|of )?"+
            BK_AMOUNT+"(?: from "+ACCOUNT+")?"),
        extended("NPSB (?:Transfer|Fund Transfer) successful *[.:-]? +(?:Amount *: *|of )?"+BK_AMOUNT+" from "+ACCOUNT)
    };
    private static final Pattern FIRST_AMOUNT = Pattern.compile("(?:tk\\.?|bdt|৳) *("+MONEY+")", Pattern.CASE_INSENSITIVE);
    private static final Pattern NAGAD = Pattern.compile(
        "Money Received\\. Amount: Tk ?"+MONEY+" Sender: "+PHONE+
        "(?: Ref: (?:N/A|[a-z0-9-]{1,20}))? TxnID: [a-z0-9]{6,24}"+
        "(?: Balance: Tk ?"+MONEY+")?(?: "+DATE+" "+TIME+")?\\.?", 2);
    private static final Pattern WALLET_NPSB = Pattern.compile(
        "Tk *((?:\\d{1,10}|\\d{1,3}(?:,\\d{3}){1,3})(?:\\.\\d{1,2})?) received from Ac\\. *[0-9]{2,10}\\*{2,20}[0-9]{2,8} via NPSB\\. From: *(?:[A-Za-z][A-Za-z .&()'-]{0,60} )?Bank(?: [A-Za-z][A-Za-z .&()'-]{0,60})? Txn ID: *([A-Z0-9]{6,24}) Balance: *Tk *(?:\\d{1,10}|\\d{1,3}(?:,\\d{3}){1,3})(?:\\.\\d{1,2})? \\d{2}/\\d{2}/\\d{4} \\d{2}:\\d{2}", Pattern.CASE_INSENSITIVE);
    // Permit punctuation between specific fields only. Preserve the exact SMS for the server.
    private static final String FIELD = "(?:[.,;] ?| )";
    // The offline report shows one word and a short link after the timestamp.
    // Treat it as inert text, only after a complete dated receipt. No credentials,
    // digits, query parameters, fragment, extra path segments or trailing text.
    private static final String ROCKET_FOOTER =
        "(?:app|download|visit|details|info|more|link|rocket) https?://[a-z]{2,32}\\.[a-z]{2,12}/[a-z]{1,40}";
    private static final Pattern ROCKET = Pattern.compile(
        "Tk ?"+MONEY+" received from A/C ?: ?[0-9*]{1,20} Fee ?: ?Tk\\.? ?"+MONEY+FIELD+
        "(?:Your A/C Balance ?: ?Tk\\.? ?"+MONEY+FIELD+")?"+
        "TxnId ?: ?\\d{6,24}(?:"+FIELD+"Date ?: ?"+DATE+"[,]? ?"+
        "\\d{1,2}:\\d{2}(?::\\d{2})?(?: ?[ap]m)?(?:\\. "+ROCKET_FOOTER+")?)?\\.?",
        Pattern.CASE_INSENSITIVE);
    private static final Pattern PRIVATE = Pattern.compile(
        "otp|pin|password|passcode|verificationcode|securitycode|onetime|ওটিপি|পিন|refund|reversal|failed|declined|cancel|cashout", 2);

    // An unfamiliar template must not silently look like an empty inbox.
    // Return provider flags only; this fallback cannot enqueue any SMS.
    private static final Pattern HAS_TRANSACTION = Pattern.compile(
        "\\b(?:trx|txn|transaction)\\s*id\\s*[:#=-]?\\s*([a-z0-9]{6,24})\\b", Pattern.CASE_INSENSITIVE);
    private static boolean sensitive(String body) {
        String normalized=java.text.Normalizer.normalize(body,java.text.Normalizer.Form.NFKC);
        return PRIVATE.matcher(normalized.replaceAll("[^\\p{L}\\p{M}]", "")).find();
    }

    static int unmatchedProvider(String sender, String body) {
        if(body==null || body.length()>2000 || sensitive(body)
                || !HAS_TRANSACTION.matcher(body).find())return 0;
        String line=body.trim().toLowerCase(java.util.Locale.ROOT).replaceAll("\\s+", " ");
        if("bkash".equalsIgnoreCase(sender) && (line.matches("^(?:you (?:have )?received|payment received|you got|cash ?in|npsb)\\b.*") || line.matches("^tk ?[0-9,.]+ received from ac\\..*\\bnpsb\\b.*")))return 1;
        if("nagad".equalsIgnoreCase(sender) && (line.startsWith("money received") || line.matches("^tk ?[0-9,.]+ received from ac\\..*\\bnpsb\\b.*")))return 2;
        if("16216".equals(sender) && line.matches("^tk\\.? ?[0-9,.]+ received from a/c.*"))return 4;
        return 0;
    }

    static Receipt read(String from, String text, long received, long sent) {
        if (text == null || text.length()>2000 || from==null || received<=0 || sent<0 ||
            text.indexOf('\u001f')>=0 || text.indexOf(0)>=0) return null;
        Pattern rule = "bkash".equalsIgnoreCase(from) ? BKASH :
            "nagad".equalsIgnoreCase(from) ? NAGAD : "16216".equals(from) ? ROCKET : null;
        if (rule == null || sensitive(text)) return null;
        String line=text.trim().replaceAll("\\s+", " ");
        boolean accepted=rule.matcher(line).matches();
        if(!accepted && (rule==NAGAD || rule==BKASH)) accepted=WALLET_NPSB.matcher(line).matches();
        if(!accepted && rule==BKASH) {
            for(Pattern extended:BK_EXTENDED) {
                if(extended.matcher(line).matches()) {
                    accepted=true;
                    break;
                }
            }
        }
        if(!accepted)return null;
        Matcher money=FIRST_AMOUNT.matcher(line);
        Matcher tx=HAS_TRANSACTION.matcher(line);
        if(!money.find() || !tx.find())return null;
        long amount=new java.math.BigDecimal(money.group(1).replace(",", "")).movePointRight(2).longValueExact();
        if(amount<=0)return null;
        String id=tx.group(1).toUpperCase(Locale.ROOT);
        if(tx.find())return null;
        String provider=rule==BKASH?"bKash":rule==NAGAD?"Nagad":"Rocket";
        return new Receipt(from, text, received, sent, provider, id, amount);
    }

    private Receipt(String from, String text, long received, long sent,
                    String provider, String transaction, long amountMinor) {
        this.from=from; this.text=text; this.received=received; this.sent=sent;
        this.provider=provider; this.transaction=transaction; this.amountMinor=amountMinor;
        try {
            byte[] hash=MessageDigest.getInstance("SHA-256").digest(
                (from+"\u001f"+text+"\u001f"+received).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex=new StringBuilder();
            for (byte b:hash) hex.append(Character.forDigit((b>>4)&15,16)).append(Character.forDigit(b&15,16));
            id=hex.toString();
        } catch (Exception impossible) { throw new IllegalStateException(impossible); }
    }
}
