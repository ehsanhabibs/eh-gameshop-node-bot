# EH Gameshop Widget Test Edition — Migration inventory
Source baseline: main commit b77f1dd5b58ee032a608ea3c352172f2d33d3cb6 (v1.2.16). Production is not modified. All new designs experimental, not locked. Source: index.js portalCatalog/start, reseller-system.js, config/preview-templates.json, docs/LOCKED_UI_STANDARDS_RICH_MESSAGES.txt, docs/README-MAIN-BOT-BN.txt.

## Phase 1 implemented: /shoplab
- Nine default product names, categories, package labels and descriptions from portalCatalog. Prices are illustrative, not live catalogue values. No production database access.
- Browse/category filtering, product details, quantity and total, sample checkout/payment method, local order list with pending verification, back and same-message navigation.
- YouTube manual activation, VPN provider/duration and Free Fire Player UID flows explicitly pending. No actual transaction ID, real payment, credentials, delivery, or order submission. No cross-widget or persistent database state yet.
- Form control probe failed on user's client; do not rely on native input/checkbox/select/textarea. Use button-based interaction; arbitrary text via chat or Mini App. Verify actual API behavior before connecting query or persistent state.

## Pending parity inventory (not implemented)
- Customer: real configured catalogue/variants using independent test fixture; special product flows; order search; payment verification and delivery timeline/details; support; chat text entry; profile/expiry.
- Reseller: home, shop/cart, order history, purchase report, account statement/due clearance, support, rate tier/special pricing, credit and status, auto/manual simulated delivery and SLA.
- Admin: stock center/category/accounts, add/update, lifecycle/renewal/replacement, customer linking, account/profile reminder, order review/manual verification, reports, reseller management (started users/add UID/list/status/rate tier/special prices), due requests, support inbox, YouTube requests, product/category/VPN management, preview studio.
- All screens require independent test data, appropriate role authorization, back navigation and synchronization tests. No production credentials or data. Preserve production Rich Message first, in-place navigation and live status synchronization standards; experimental widget test edition is separate. Production adoption only on explicit approval after API availability and migration testing.
