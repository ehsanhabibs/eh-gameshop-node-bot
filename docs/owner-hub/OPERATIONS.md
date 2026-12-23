# EH Control Center — implementation contract
Owner-only single-user operation; no collaborator or additional approval system.
## Integration plan
Use existing production Express service, after reviewing existing authentication middleware and route mounting. Never put Railway or GitHub credentials in static HTML or browser storage.
## Operations
- Usage: server-side Railway workspace billing query, display timestamp, current and projected bill.
- Logs: bounded read-only service logs; redact credentials and customer information.
- Restart: fixed bot/runner service allowlist; confirmation; show actual operation result.
- Deploy: existing protected branch and CI workflow; display commit and deployment result.
- Backup/rollback: list available backups and deployments, require explicit selection; database restore separate from code rollback.
- AI export: downloadable Markdown documentation, no secrets or customer records.
- Documentation update: regenerate function inventory from tracked source and review changes in PR.
## Current status
Static navigation and search implemented. Live management backend not implemented by this document. Do not present navigation as direct operation.
