# EH SMS AutoVerify

Install new versions as an update to `shop.eh.bridge`. The SMS forwarding settings, Keystore alias and outbox schema are shared with the existing app.

## Read-only admin access

In the bot’s private chat, an administrator can send `/smsadmin`. Paste the 8-hour code into **Settings → Manage read-only access**. Issuing a new code replaces the previous one. `/smsadmin_revoke` invalidates the current code immediately. Use **Payments → Server history & analytics** for provider totals and filters. Open a receipt and choose **Account** or **Activity** for its verified associations and recorded timestamps.

The admin API trusts the current Telegram admin list and stores only a token hash and expiry. Codes do not authorize forwarding, payment settlement, Mini App actions or other bot commands. The SMS webhook credential cannot access these endpoints. The original receipt is shown only from the phone inbox when its identity and supported payment format match. Archived and legacy receipts can have missing fields.

Server history filters use server arrival time. Overview totals use the phone’s local receipt history and the Dhaka calendar day. The current due is the effective reseller balance when details load. Previous due and due after payment come from the confirmed settlement entry. The Account and Activity tabs show recorded delivery timestamps. Server diagnostics distinguishes a recent report, an overdue heartbeat and a device that has never reported.

## GitHub release setup

1. Protect `main` with pull requests and require the `validate` check from Deployment validation. Keep the `sms-autoverify-release` environment restricted to protected branches with `ehsanhabibs` as its required reviewer. Disable Prevent self-review so the owner can approve the signing job they started. Keep administrator bypass disabled.
2. Add the original PKCS#12 key in base64 as the environment secret `ANDROID_KEYSTORE_BASE64` and its password as `ANDROID_KEYSTORE_PASSWORD`. Keep the original encrypted backup in secure storage. The signing alias is `ehbridge`.
3. Increase the Android version name and code and merge the pull request after its automated checks pass. As `ehsanhabibs`, manually run **EH SMS AutoVerify Android** from `main`, then use **Review deployments → Approve and deploy** for the signing job. The job verifies the previous release against its published checksum, checks package and version compatibility, and verifies the original signing certificate and both signature schemes. It compares the APK and manifest downloaded from the draft before publishing. The release also contains an APK verification report.
4. Review the manifest attached to the GitHub Release and update `lib/sms-bridge-release.json` through the normal reviewed merge. After Railway deploys, verify `/bridge/update` returns the new file and that the app can verify the package signature before installation.

CI runs without signing credentials on pull requests and branch pushes. Subsequent releases use the existing protected environment secrets and the owner’s GitHub account.
