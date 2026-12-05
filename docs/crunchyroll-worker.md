# Crunchyroll profile replacement

Update the existing stock through **Update Email / ID** when the Crunchyroll login email changes. The stock ID remains the same. The button uses the current stock email and the browser worker independently reads the signed-in email from Crunchyroll.

## Enable the worker

Set the server secret `CRUNCHYROLL_WORKER_TOKEN` on the Telegram host. Use a random secret of at least 32 characters and keep it out of Git and Telegram. In the private Telegram admin chat, send `/crlink account@example.com` to get a worker key scoped to that stock and its current email. Use that key as `CRUNCHYROLL_WORKER_TOKEN` in the Codespace. Set `CRUNCHYROLL_BOT_URL` to the bot's HTTPS origin and `CRUNCHYROLL_CHROME_DIR` to the absolute path of the signed-in Chrome profile directory, such as `$HOME/.local/share/crunchyroll-account-2`.

In that Chrome, enable remote debugging at `chrome://inspect/#remote-debugging`. Keep one Crunchyroll tab open and enter a profile so Account Settings → Email is accessible. Keep the Chrome debugger local. Run this from the bot checkout in the Codespace and accept Chrome's permission prompt.

```bash
npm exec --yes --package=playwright@1.65.1 -- bash -c 'node scripts/crunchyroll-worker.js "$(dirname "$(readlink -f "$(command -v playwright)")")"'
```

## Send a replacement

Use **Replace Profiles** on an active Crunchyroll stock card in the private admin chat, or use one of these commands.

```text
/rep account@example.com 2 New Profile Name
/rep account@example.com 2,3,4,5 Kiro Mika Sora Shio
/rep account@example.com all Raix Kiro Mika Sora Shio
/ren account@example.com 2 New Display Name
/ren account@example.com 2 Current Crunchyroll Name -> New Display Name
/ren account@example.com Current Crunchyroll Name to New Display Name
/ren account@example.com Current One to New One; Current Two to New Two
```

Numbers refer to the stock card's displayed slot numbers. Use `|` between multi-word names when selecting several slots. For `all`, the first new name goes to the primary profile and the other four follow the stock slot order. Confirm the preview to queue the job. The same Telegram message shows the steps as the worker opens, changes, and verifies profiles. A queued job can be cancelled from its Telegram message until the worker claims it.

For a live Crunchyroll profile that is missing from Stock, use `/ren email Current Name to New Name`. Add more pairs with `;`. The worker requires an exact, unique current-name match on Crunchyroll. These live-only renames leave Stock unchanged. If a profile is listed in Stock, keep using its slot number. The older `name: Current -> New` form remains accepted.

The worker checks the live account email and target names before changing profiles. Sync the displayed stock profile list before the first run if it still shows old names. Replacement blocks reservations and linked customers or orders with active or unknown expiry. A verified replacement releases expired links and archives the previous Stock slot under its original ID, so historical orders keep their reference. A profile deletion removes its Crunchyroll watch history and saved lists. For explicitly numbered slots, a replacement can also reconcile an existing live profile with Stock when the old name is gone and the requested new name already exists. Rename changes the name in place and preserves the profile, PIN and customer link. The current worker script is required to claim these jobs.

A verified result updates the same stock slots. A failed preflight releases the reservations. A failure after sending a change request marks the job for review and retains the reservations because the live account may have changed. Inspect Crunchyroll before releasing those reservations manually. Jobs in review are never replayed automatically.

For a numbered slot whose Stock name differs from the live name, use `2 Current Crunchyroll Name -> New Name` with either action. The preview shows both names before the worker verifies the live target. Use the latest worker script.
