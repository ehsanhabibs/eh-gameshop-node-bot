# YouTube Family Invite worker

The bot sends invitations for an existing, open YouTube Family Invite item. The family manager and recipient must meet YouTube's family-plan eligibility rules, including living at the same address. Set up one persistent Chrome session per family manager. Google sign-in and any verification take place in that session.

## Telegram

In the private admin chat, register the sending account:

```text
/invitemanager manager@example.com 0
```

Use the number of accepted members and pending invitations already in Google Family, excluding the manager. Use zero for a fresh family. Manager order is registration order. The bot reserves one slot for a queued, in-flight, verified or unresolved invitation. After five reservations it assigns new jobs to the next registered manager with room.

```text
/invite recipient@example.com
/invitestatus
```

If the same address has several open orders, append the order ID. A Google confirmation completes the order item's invitation step. The recipient still accepts the invitation in Google. If the worker lost the result after clicking Send, inspect Google Family first. Then use:

```text
/invitereview recipient@example.com sent
/invitereview recipient@example.com unsent
```

Send either command after verifying the corresponding outcome in Google. Unsent releases the reserved slot and allows a new command.

## Connect Chrome

In the existing Railway Chrome runner, open an admin dashboard link from `/crlink`. Choose the Crunchyroll Chrome you want to keep the Google session in. Click **Google Family ট্যাব খোলো** and sign in to the registered Google Family Manager there. The runner remembers the first chosen Chrome and can return to it when a Family job is waiting. To view that Chrome, use an admin dashboard link. `/invitestatus` shows when Google account verification is complete.

The dashboard holds new Crunchyroll work during a manual Google Family session. After signing in, use **Google Family শেষ · Crunchyroll কিউ চালাও** to release the hold or let its 20-minute window expire.

When Google displays `Send invitations (4 left)`, the count describes the available slots. The worker accepts the count in the button name and still requires a single usable invitation control. `GOOGLE_INVITE_UNAVAILABLE` is reported before clicking the final Send. For `review` results, confirm the state in Google before retrying.

### Independent desktop worker

Use Node 22 and Google Chrome in a desktop session. Set a new random secret of at least 32 characters as `YOUTUBE_FAMILY_WORKER_TOKEN` in the bot's Railway Variables. Set that same secret in the worker environment. Set `YOUTUBE_FAMILY_BOT_URL` to the bot's HTTPS origin, `YOUTUBE_FAMILY_MANAGER_EMAIL` to the registered sending email and `YOUTUBE_FAMILY_CHROME_DIR` to a separate absolute profile path for that manager.

From the bot checkout, launch the worker:

```bash
npm exec --yes --package=playwright@1.65.1 -- bash -c 'YOUTUBE_FAMILY_PLAYWRIGHT="$(dirname "$(readlink -f "$(command -v playwright)")")" node scripts/youtube-family-worker.js'
```

Sign in through the Chrome window and complete any Google prompts. Use `/invitestatus` to check whether the worker is ready. For another manager, use another persistent Chrome directory and worker process. Keep the worker process running to receive jobs. The existing Crunchyroll worker session is not used. Verify the first eligible invitation on the live Google page before relying on automatic fulfillment.

For a dedicated Chrome session that is already signed in and has local DevTools access enabled, set `YOUTUBE_FAMILY_CHROME_DEBUG_PORT` to its loopback port. The worker opens its own tab in that browser. Keep DevTools bound to localhost.

## Repeat Sandbox tests (isolated manager)

Register a different Google Family account with `/invitemanager TEST_EMAIL 0 test` (use the actual existing member/pending count). This manager never receives production invites. `/invitetest repeat TEST_EMAIL` enables new Sandbox orders only, up to the registered manager's five total slots. In the runner select the registered test manager, open Google Family and sign in to that exact account. A test invitation does not confer Premium. Use your own eligible recipient, do not accept it; admin can cancel queued or sent test invites with the button or `/invitecancel EMAIL ORDER_ID`. Verify any uncertain outcome before retrying. After confirmed cancellation, `/sandbox` restores order/accounting, and a new Sandbox order can be placed without rearming. Only new orders explicitly marked for the active repeat run are eligible; existing manual orders are excluded. Orders over available capacity remain waiting until slots are released. Multiple email items are permitted in repeat mode. `/invitetest off` stops new tests; pending invites still require cleanup. The timer UI uses actual server queue, claim and result events (three stages); it does not simulate Google steps. The original manager's jobs remain separate.
