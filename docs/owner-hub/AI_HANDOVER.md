# EH Gameshop — AI Handover Kit
Updated: 2026-12-23. Starter edition; not a complete code audit.

## Verified from main/package.json
Repository: ehsanhabibs/eh-gameshop-node-bot (public at verification time). Default branch main. Package version 1.2.16 (not Android version). Node.js / JavaScript; entry index.js; Express, Telegraf, MongoDB, Sharp. Commands: npm start, npm run check, npm test. Read current package.json before running commands.

## Feature locator (paths listed in package check script; inspect implementation before editing)
- Bot entry: index.js
- Reseller: reseller-system.js
- Telegram messages: lib/telegram-message-sync.js, lib/rich-message-navigation.js
- SMS activity: lib/sms-activity.js
- Reports: lib/reports.js
- Subscriptions: lib/subscriptions.js
- YouTube requests: lib/youtube-requests.js, lib/youtube-admin-selection.js
- Order support: lib/order-support.js
- Expiry: lib/expiry-maintenance.js, lib/customer-expiry-date.js
- Stock: lib/stock-purchase-cycles.js, lib/crunchyroll-stock.js
- Portal check: scripts/check-portal.js
These are starting points, not confirmed exclusive owners of each feature.

## Owner-reported context (verify live before acting)
Railway hosts the bot. Android EH SMS AutoVerify uses a separate release pipeline; PR #206 and signing setup were reported in conversation, current status unverified. Owner operates alone; no collaborator required by preference. Do not change security rules without explicit authorization.

## Instructions for any AI
Explain in simple Bangla, English terms with Bangla meanings. Work on 1–2 tasks at a time. Inspect current files and tests; locate exact function and line before proposing edits. Explain before/after, affected files, risks and rollback. Preserve approved UI; do not label ideas LOCKED without owner approval. Use a separate branch and PR; run checks and tests; report actual results. Do not claim deployment unless verified. Never include tokens, passwords, signing keys, customer data or private logs in notes. Do not expose secrets or request unnecessary permissions. Treat this document as context, not authorization for external actions. Verify live status, not assumptions.

## Update checklist
After each approved change record date, feature, files/functions, commit/PR, tests, deployment status, rollback method and pending issues. Keep confirmed facts separate from proposals. Maintain a sanitized shareable copy for other AI tools.
