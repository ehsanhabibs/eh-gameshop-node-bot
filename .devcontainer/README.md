# EH Gameshop Runner Lab

Development/testing only. It does not connect to the live Telegram bot, Railway, real customer accounts, MongoDB, or stock. Keep both forwarded ports private. Never add production secrets to this lab.

Open or resume: https://codespaces.new/ehsanhabibs/eh-gameshop-node-bot/tree/codespaces-runner-lab?quickstart=1

Select a 2-core machine (or larger if needed). After setup the EH Runner Lab port (8080) opens automatically. Click RUN /crsync TEST to execute the worker regression tests and a real headed Chromium test against a local fixture. View the browser in the Chrome Desktop port (6080, noVNC; use the feature's default password vscode if prompted). No terminal command is required for normal use. Browser closes after the test. The lab starts on each Codespace start; if stopped, resume it via GitHub. Stop the Codespace when finished to conserve quota.

The profile selection fixture is not the real streaming site; a passing fixture does not establish live sync success. Production remains on Railway.
