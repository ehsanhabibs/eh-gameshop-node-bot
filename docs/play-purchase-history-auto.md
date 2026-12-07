# Google Play purchase history automation (opt-in preview)

- /playhistory_auto: private admin-only, one-time, Google-hosted authorization, automated export status checks, temporary browser-only report. No passwords, OTPs, cookies from Google, or customer session handoff.
- /playhistory_auto_cancel: cancel and discard temporary report.
- /playhistory: existing manual export import fallback.

Disabled unless PLAY_HISTORY_AUTO=1 and the following variables are configured:
- PLAY_HISTORY_CLIENT_ID: approved Google OAuth web client ID
- PLAY_HISTORY_CLIENT_SECRET: store only in deployment secrets
- PLAY_HISTORY_REDIRECT_URI: HTTPS application origin plus /playhistory/oauth/callback, registered exactly in Google Cloud

Enable Data Portability API and request only the dataportability.play.purchases scope. Complete Google's required app verification and privacy disclosure for the approved user-facing use case before production. Use eligible organization-owned accounts for testing as required by Google. The API is limited to supported account regions (see Google Account Help); do not bypass eligibility. The app does not verify Google identity or payment settlement. The report belongs to the consenting browser session, not another admin or customer. Use only the account owner's own data. Choose one-time access on Google's consent screen.

No persistent token or report storage; in-memory sessions are capped at 50 minutes and lost on restart. Google export jobs can take longer, in which case the preview fails and the user can use Takeout instead. Requires a single instance for this preview, Node.js 20+, and real Google integration testing. Token revocation is best effort; users can independently revoke access at myaccount.google.com/connections. Do not enable request URL logging for these routes. Implement and review production privacy/deletion disclosures and Google policy compliance before enabling.

Unit tests: node --test tests/play-purchase-history*.test.js
References: https://developers.google.com/data-portability/schema-reference/play
https://developers.google.com/data-portability/user-guide/configure-oauth
https://support.google.com/accounts/answer/14452558
