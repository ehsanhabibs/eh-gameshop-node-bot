# Gmail Email Status — metadata only

Disabled by default. Node 20 built-in fetch; no additional dependency. The feature never reads message bodies, snippets, attachments or raw messages and never extracts or sends verification codes. No mail content or tokens are persisted by this module.

## Admin configuration

Use the existing approved Google OAuth web client, Gmail API and gmail.readonly scope. Complete applicable Google app verification and security assessment before enabling production access. Obtain a per-mailbox refresh token through an approved Google-hosted consent flow using that client; this module consumes tokens from Railway and does not implement a consent callback or retrieve existing tokens. Do not send tokens in Telegram, GitHub or chat. Each entry must refer to its own directly authorized Gmail inbox, not forwarded messages or a shared central inbox.

Set Railway service variables:
- GMAIL_METADATA_ENABLED=0 (enable with 1 only after authorization and testing)
- GMAIL_OAUTH_CLIENT_ID
- GMAIL_OAUTH_CLIENT_SECRET
- GMAIL_METADATA_MAILBOXES_JSON — JSON object keyed by exact lowercase mailbox email, entry fields refreshToken, sender (exact approved service email), subject (one of the exact safe subjects listed in lib/gmail-metadata.js). Example shape with fake values: {"demo@example.com":{"refreshToken":"REPLACE_PRIVATELY","sender":"notice@example.org","subject":"New login"}}

The subject allowlist intentionally excludes dynamic subjects, including subjects containing verification codes. No raw header strings are returned. The mailbox identity is checked via Gmail profile. Only direct inbox messages with exact single From and To and approved fixed subject in the last 24 hours qualify. More than 20 search matches fails closed. Shared stock across different resellers, unlinked/expired profiles, ambiguous stocks and unconfigured email addresses are unavailable. No credential or personal inbox forwarding is needed.

## Telegram test
In a private reseller chat with a delivered, unexpired order linked to a current stock profile owned exclusively by the reseller, reopen the reseller panel and choose EMAIL STATUS, or use /emailstatus. Enter the account email. A matching notification returns sender, fixed subject and Bangladesh received time, or no matching notification. Try another reseller's email, expired order, shared mailbox and a subject with digits: none should expose mail metadata. Repeat immediately: the 30-second per-user and per-mailbox in-memory cooldown applies to eligible requests. At most two simultaneous provider requests per process; restart resets the limiter. Actual mailbox test requires a properly consented token and matching notification. Proton and other providers are not supported by this module.

Google references: https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get ; https://developers.google.com/identity/protocols/oauth2/web-server ; https://developers.google.com/workspace/gmail/api/auth/scopes
