# Railway Runner — isolated Codespaces copy

This branch inherits the Railway runner source, including the Dockerfile, Chrome startup, noVNC, gateway UI, memory guard and worker scripts. The gateway uses a local TLS mock API with a fake stock and identity. No live order, invite, profile mutation, credential retrieval or production secret is enabled.

**Keep forwarded port 8080 PRIVATE.** The isolated lab uses GitHub's private port authentication as its outer access boundary. Opening the port in the GitHub-authenticated browser automatically creates a fixture dashboard session. Never make this port public or enter real account credentials. Do not expose 6080, 5901, 9222 or 8443.

For an existing Codespace on this branch, run `git pull --ff-only && bash .devcontainer/update-copy.sh` once to install the current gateway and restart the local desktop. Alternatively rebuild the container. Then open Port 8080 using the Ports panel. No terminal access ticket is needed. Use LIVE DESKTOP or the manual desktop controls on the dashboard.

The original entrypoint is started automatically on attach. This is a runtime/UI integration copy only; the local API intentionally returns no jobs. Real Crunchyroll profile add/sync requires a dedicated test account and a separately isolated job service with additional authentication. Railway stays live.
