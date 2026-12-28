# Customer Order Recovery

Private administrator command: `/recovery`. Shows verified customer orders
waiting at least 10 minutes, grouped into review, missing eligible stock,
manual input/work and queue. Refresh edits the current card. No customer data,
credentials, transaction IDs, payment changes, stock allocations or external
provider actions are exposed or initiated by the report.

Existing worker schedules and stock selection stay in place. The payment
receipt sender records a strict durable attempt before sending. A structured
Telegram Rich Message format rejection can fall back to an ordinary receipt;
the owned Free Fire UID button is retained. An explicit 429 is retried only
after the stated wait, up to four total sends. Uncertain network results,
interrupted sends, missing message IDs and legacy pending receipts without
attempt evidence appear in review; there is no blind resend or second payment.
When Telegram returns a message ID but the save fails, the process retries
persistence, not the send. After a restart with only an in-flight marker,
the receipt remains blocked until reviewed. Any legacy receipt must be
reconciled against known message evidence before another delivery is attempted.

Every five minutes the admin alert worker looks for newly reviewed verified
orders less than 24 hours old, stores an alert marker before notifying the
configured private admins and batches at most ten. Older orders remain in
the report without generating a notification flood. Alert failures are
not replayed blindly; the report is the source of current state. A new
review reason may alert after one hour. No auto retry of an assigned account,
provider invitation, PIN change or unknown fulfillment result is added.

Before enabling in production, inspect any legacy pending receipts. Use
fictional test orders and a controlled private test chat to check receipt
fallback, status display, refresh, customer exclusion and admin alert routing.
Do not collect or send real customer credentials, trigger real transactions,
or reuse existing live orders for testing.
