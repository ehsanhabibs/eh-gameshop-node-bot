# Order Recovery (admin report only)

Private administrator command: `/recovery`. Lists verified customer orders waiting at least ten minutes, including orders with unknown verification time. Review, Stock, Manual and Queue show possible reasons, not confirmed delivery failures. It shows eight orders per page plus total counts. Each uniquely identified order has OPEN, which edits the same message into current diagnostics. Back restores the report page; Refresh re-reads saved data. The OPEN ORDER MANAGEMENT button uses the existing authenticated Mini App deep link, not a new delivery action. Test, sandbox and reseller orders are excluded.

The report is diagnostic only. It does not change any payment, receipt, delivery, stock, provider or retry behavior, and does not start scheduled alerts or send customer messages. In particular a pending receipt is reported without attempting to resend it. The current receipt worker remains unchanged. No account credentials, payment transaction IDs, or customer identifiers are shown.

Test with fictional records: private-admin access, other users and group exclusion, classification, read-only data, Rich card fallback, and same-message refresh. Production viewing requires an admin to open the private bot.
