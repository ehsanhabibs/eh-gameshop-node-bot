# Railway Runner — isolated Codespaces copy

This branch inherits the production Railway runner source, including the actual Dockerfile, Chrome startup, noVNC, gateway UI, memory guard and worker scripts. It is NOT connected to the live bot. Its gateway uses a local TLS mock API with a fake stock and identity. No real order, invite, profile mutation, credential retrieval or production secret is enabled. Keep port 8080 PRIVATE. Do not expose 6080, 5901, 9222 or 8443.

Create a Codespace on this branch. The Railway Dockerfile is used to build the devcontainer. The original entrypoint is started automatically on attach. Run `bash .devcontainer/start-copy.sh` in the terminal to display the private first-use dashboard link. Open it in the GitHub-authenticated browser. Use the dashboard's manual Chrome / LIVE DESKTOP controls. A blank Chrome tab is normal on initial start.

This is a runtime/UI integration copy only. The local API is intentionally read-only and returns no jobs. It does not test real Crunchyroll profile add/sync yet. Do not enter production credentials. The stock is fixture@example.test. Real account testing needs a dedicated test account and isolated job service. Railway stays live.

The local access ticket is single-use until the mock API restarts; if you have already used it, open the dashboard root in the same browser session. Stop the Codespace when done to conserve quota.
