# EH Gameshop — private standalone Codespaces Runner

Open port 8080 in your GitHub-authenticated browser. Keep this port PRIVATE at all times: GitHub private forwarding is the outer access boundary. Do not expose 6080, 6081, 5901, 5902, 9222 or 8443.

For an existing Codespace on this branch, apply the update once: `git pull --ff-only && bash .devcontainer/update-copy.sh`. Open the same 8080 bookmark directly. No terminal ticket or new workspace is required.

The original Railway Chrome runtime is retained. The dashboard has direct interactive Chrome, read-only live desktop, account selection with separate local Chrome profiles, a real read-only Crunchyroll profile scanner (after normal manual sign-in), RAM and storage, cache maintenance, and Chrome restart. Account names are local associations, not login proof. Sign in directly on the official service page. Profile changes can be made manually in Chrome. Local account sessions and the local profile scan do not write to Telegram stock or production orders.

Railway remains unchanged. Automatic live Telegram jobs, production credentials, production stock reconciliation and automated profile add/rename are not connected to this standalone copy. Codespaces may suspend when idle; data within its container is not a substitute for durable backup. Rebuilding/deleting the Codespace can lose local browser data. Stop it when finished to conserve quota.

## Dashboard maintenance

After the one-time terminal update, use UPDATE & RESTART on the private dashboard for supported runtime source updates. The updater fetches only the fixed Codespaces branch, validates and installs the allowlisted runtime files, and restores the old files if installation fails. It does not modify Chrome profile directories. Changes to the container image or bootstrap scripts still require a separate maintenance step. VIEW LOGS shows redacted local status, not raw browser logs or remote terminal access.

Codespaces is for development and testing, not live customer order hosting. No live queue, production secrets, or automatic customer-triggered wakeups are enabled. Stop the Codespace when it is not required; respect the platform's idle/lifetime and billing limits.
