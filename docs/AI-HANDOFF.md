# EH Gameshop project handoff

Give the next AI this guide and both GitHub branch ZIPs. The main branch contains the complete Telegram selling bot and Mini App. The railway-crunchyroll-worker branch contains the production Chrome worker and its Railway build files. Treat the two ZIPs as separate source trees. For fixes, work from the current branch HEAD and compare it with the deployed commit in Railway.

- [Main bot and Mini App source ZIP](https://github.com/ehsanhabibs/eh-gameshop-node-bot/archive/refs/heads/main.zip)
- [Railway Chrome runner source ZIP](https://github.com/ehsanhabibs/eh-gameshop-node-bot/archive/refs/heads/railway-crunchyroll-worker.zip)

## Start here

| Component | Branch | Entry points |
| --- | --- | --- |
| Telegram bot, Express API, Mini App | `main` | `index.js`, `reseller-system.js`, `Public/`, `lib/telegram-command-menu.js` |
| Stock and Crunchyroll jobs | `main` | `lib/crunchyroll-stock.js`, `lib/stock-purchase-cycles.js`, `tests/crunchyroll-stock.test.js` |
| Chrome desktop and hosted queue dispatcher | `railway-crunchyroll-worker` | `Dockerfile`, `hosted-worker/entrypoint.sh`, `hosted-worker/start.js`, `hosted-worker/gateway.js` |
| Crunchyroll actions, sign-in, and crash recovery | `railway-crunchyroll-worker` | `scripts/crunchyroll-worker.js`, `hosted-worker/account-profile.js`, `hosted-worker/chrome-storage.js` |

The bot owns admin authorization, Stock, job persistence, reservations, Telegram timelines and final outcomes. MongoDB stores bot state. The worker uses headful Chrome and Playwright over local CDP to operate the normal Crunchyroll UI. The gateway exposes the protected Chrome dashboard and noVNC views. Railway mounts the runner volume at `/data`. Its account directories are associated with the normalized email, so a new Stock cycle can reuse the saved Chrome session. Live browser state and bot database records are separate.

## Everyday Telegram commands

Send each block as one message from the private admin chat. Substitute the active Stock's email and exact profile names. Check the preview before using Confirm.

Stock and Crunchyroll together:

```text
/pradd account@example.com
Nova
Mira
```

```text
/prrmv account@example.com 2 4
```

```text
/ren account@example.com
2 Nova
4 Mira
```

```text
/rep account@example.com
2 Nova
4 Mira
```

Crunchyroll only. Each target must match exactly once in the verified live account. For these commands the account must still resolve to an active Crunchyroll Stock.

```text
/crlive account@example.com add
Nova
Mira
```

```text
/crlive account@example.com delete
Kenzo
Neko
```

```text
/crlive account@example.com rename
Kenzo to Nova
Neko to Mira
```

```text
/crlive account@example.com replace
Kenzo to Nova
Neko to Mira
```

- `/crhelp` shows current copy-ready examples. `/repstatus` shows the runner and jobs across Stocks. Add an email or Stock ID for one Stock. Use the original job card to cancel queued work or request verification on a review.
- `/crlink account@example.com` prepares that account and returns its protected dashboard link. A saved session can continue straight to account verification. When automatic login is needed, the worker uses the current password from active Stock. When the site requires approval, approve through Crunchyroll's normal email flow and send `/crlink account@example.com approved`. For an expired link, send `/crlink account@example.com retry`.
- Existing active Crunchyroll Stocks already provide the account list. Update changed passwords in the bot's Stock Center. Add a missing account as a Crunchyroll Stock there. Each account keeps its own saved Chrome session. If the bot and site disagree after a previous crash, consult the original job and verify the live result before adjusting Stock or confirming another job.

## Job lifecycle and invariants

1. The bot previews the exact action. Admin confirmation creates a queued job and reserves applicable Stock slots.
2. The gateway polls the bot dispatch endpoint. It wakes the worker for approved work and switches the Chrome account directory when required. A login or profile-selection hold on one account allows other eligible jobs to dispatch.
3. The worker verifies the signed-in email in Crunchyroll Account Settings before claiming or executing edits. It then verifies the live profile and its identity. A live-only change can use an exact target name even when Stock is empty or has different names.
4. The worker verifies each result and sends fenced progress and result messages. The bot checks the claim and current Stock plan before applying a Stock update. Live-only commands leave Stock unchanged. The final Telegram timeline remains available.
5. After a tab crash, reopen the Chrome tab and read the verified account and target before deciding whether a step already succeeded. Previously verified steps must survive batch recovery. Add and replacement must avoid duplicate profiles. A Delete removes watch history and saved lists, so verify the exact identity before retrying. A 401 may trigger one logout and sign-in with authorized stock credentials, followed by a check and bounded retry. Honor email approval and other security prompts. If the result is ambiguous, move to review and expose verification or cancellation in Telegram.

## Troubleshoot

| Symptom | First check |
| --- | --- |
| Telegram says `queued` | Check `/repstatus`, bot `CR_QUEUE_STATE`, Railway runner status, then trace `dispatch → queue → claim`. A running desktop alone cannot claim a job. |
| `WAITING_FOR_CRUNCHYROLL_MATCHING_PROFILE` | The browser is at the Crunchyroll profile picker, before email verification. Exact Stock roster matching here used to deadlock live-only jobs. The scoped worker now resolves eligible live picker names, reports profile-selection holds to Telegram and still requires email and target verification before edits. If a usable profile requires manual access, use the site's normal profile picker. |
| `WORKER_STOPPED` with a Chrome error | Read the runner deploy logs near the first failure. New status codes distinguish renderer loss, debugger connection failures, navigation errors and timeouts. A generic code alone does not establish the underlying error. Check Chrome and runner health separately. |
| `WORKER_KEY_CHECK_FAILED` | Verify the two Railway services are pointing to the correct bot origin and have matching authorized bridge configuration. Verify the scoped key's account is active without printing the key. Check storage for failed writes. |
| `SITE_DELETE_AUTH_REQUIRED` or a repeated 401 | Inspect the recorded site result and whether a fresh sign-in was verified. Review remaining targets before retrying. |
| `CHROME_TAB_RECOVERY_FAILED` | Inspect the logged stage and the live profile state before sending a new command. Check Railway memory, volume, browser logs and crash-recovery status. |
| Low or full Chrome storage | Read free space on `/data`. Inspect generated cache sizes first. The runner automatically cleans or relocates allowed Chrome caches and distinguishes a low-space warning from a critical threshold. A volume wipe removes browser sessions and runner state. Obtain the owner's approval before a wipe. |
| Inactive Stock after a new cycle | Locate the new active Stock by the current email. Queue new work using that account and avoid reassigning an old job to a different identity. |

## Local checks and deployment

Use Node 22. On the bot branch run:

```bash
npm install --no-package-lock
npm run check
npm test
```

On the runner branch run:

```bash
npm ci --prefix hosted-worker
node --check hosted-worker/gateway.js
node --check scripts/crunchyroll-worker.js
node --test tests/hosted-worker-*.test.js
```

For a browser regression, use an isolated Chrome profile, a mocked job endpoint and fixture accounts. Cover the step where the previous failure occurred. Use the production bot logs only to verify real deployment or the result of an already authorized job.

Railway production builds the bot service from `main` and the runner service from `railway-crunchyroll-worker`. An update to both sides must keep the dispatch protocol compatible during rollout. Before pushing, check the current remote commit and Railway source branch. After pushing, verify that the running deployment has the intended commit and check the runtime logs. The runner's `/ready` endpoint is desktop readiness, so a verified worker and completed job need separate evidence.

The bot's `.env.example` lists baseline setup placeholders. Configure `BOT_TOKEN`, `ADMIN_IDS`, `WEB_APP_URL`, `MONGODB_URI` and `MONGODB_DB` on the bot. For hosted Crunchyroll access, use the bot's `CRUNCHYROLL_WORKER_TOKEN` secret and the matching `CRUNCHYROLL_PROFILE_PIN_BRIDGE` on both services. Set `CRUNCHYROLL_BOT_URL` on the runner to the bot's HTTPS origin. Gateway-issued keys scope workers to the current Stock and email. Configure any authorized primary-profile PIN in the runner's private variables. Keep Chrome's debugging connection private to the runner. Use separate credentials for a test deployment. GitHub archives contain tracked source and example configuration. Railway variables, MongoDB contents, browser cookies and real account passwords stay in their respective services.

## Prompt to paste into the next AI

> Read AI-HANDOFF.md and both source trees first. My project is the EH Gameshop Telegram bot and its separate Railway Chrome runner. For the issue I describe, identify the failing lifecycle step using the current jobs, logs and deployed source revisions. Find and test the underlying code path before making changes. Preserve private-admin approval, exact account and profile verification, recovery without duplicate edits, and persistent Telegram results. Report the exact tests, commits and deployment state, and distinguish a verified job result from browser readiness.
