# Crunchyroll PIN Automation — Codex handoff

Reference-only branch. Do not deploy or merge this branch into production. Work from the latest production branches instead.

Repository: `ehsanhabibs/eh-gameshop-node-bot`
Runner branch: `railway-crunchyroll-worker` — `scripts/crunchyroll-worker.js`
Bot branch: `main` — `lib/crunchyroll-stock.js`

## Visual evidence and limitations
The source recordings are 226928.mp4 and 226919.mp4. The user provided two recordings; the reviewed handoff contains twelve redacted screenshots. This repository reference contains a written screen-by-screen transcription and a reconstructed visual diagram, not the original raster screenshots. See SCREEN_SEQUENCE.md and WORKFLOW.svg. Ignore accidental clicks and the manual incorrect-password attempt. Do not extract or log credentials. Visual evidence is not the site's HTML DOM or network response.

## Actual workflow
1. Verify account and exact target profile identity. Open the profile picker and choose the requested profile.
2. If the PIN challenge appears (02): click FORGOT PIN. Enter account password (03), Continue. On Create a New PIN, choose YES, LET'S GO! (04). This leads directly to the named Manage Your Profile PIN settings (05); do not navigate through Settings again.
3. If the selected profile opens directly instead, use its avatar menu > Settings > Profile PIN (11–12). The user reports that an already-unlocked session may open a locked profile without asking for its old PIN. Inspect the actual toggle state: do not infer PIN OFF from absence of a challenge. If ON, inspect the real disable-PIN UI and any password confirmation, then ensure OFF before setting a new PIN. The exact ON-to-OFF dialog is not demonstrated by the recordings.
4. Turn the PIN toggle ON, enter account password in the dedicated dialog (06), Continue. Fill the requested four-digit PIN in Create a Profile PIN, and click Submit (07).
5. The recording shows a green toast beginning `Click, Click! Your profile PIN is saved` and the named profile's toggle ON (08). Inspect actual DOM and network response to determine reliable evidence of successful save, including any extra glyph or changing text. Do not require a new PIN challenge in the same cached session and do not merely change a regex again. Toggle ON alone is insufficient to prove the requested digits were saved.
6. After verified success, persist the requested PIN to the correct Stock profile, retain its identity, and release only its resolved automation reservation. Persist each successful profile so a later failed profile does not lose its successful result. Then, if more requested profiles remain, click the top-right avatar and Switch Profile (09), returning to picker (10). Select the next exact target. Do not create duplicate profiles or touch unrelated/customer-assigned profiles.
7. Removal flow observed in the earlier recording: select locked target, Forgot PIN, account password, Continue, Create a New PIN, NO, THANKS. Confirm removal from the correct profile using verified state, not just cached entry. Do not set a new PIN for removal.

## Previously observed production symptoms
- PROFILE_PIN_SAVE_CONFIRMATION_MISSING after visible success; user confirmed two PINs were actually set but Stock PINs were not updated.
- PROFILE_PIN_UNLOCK_NOT_VERIFIED when a cached session reopened a profile without challenge.
- PROFILE_PIN_NOT_CONFIRMED_OFF when direct entry occurred with toggle ON.
- PROFILE_PIN_PASSWORD_RESPONSE_UNCONFIRMED on STK-0008.
- STOCK_JOB_ACTIVE from stale Review jobs blocking sync. Individual retry and cancellation must preserve unresolved profile sale holds without blocking unrelated work. Check latest main and runner branch before editing; other changes may have been merged since these observations.
- Previous runner fixes tried matching the toast with and without its Click, Click! prefix; a live run still returned PROFILE_PIN_SAVE_CONFIRMATION_MISSING. Passing source-level or mocked tests alone is not sufficient.

## Acceptance criteria
- One profile with existing PIN and challenge; one without PIN; one remembered session with PIN ON; multiple requested profiles in one job; partial failure after one successful profile.
- Prove each successful save is persisted to the correct Stock profile. Keep review/sale hold if outcome is uncertain. Never assume a successful save from the toast screenshot alone, never expose secrets, and never mutate a customer-assigned profile.
- Verify real browser DOM/network behavior using authorized test stock and existing safety checks. Preserve admin authorization, claim fencing, profile identity, assignments and reservations.
- Inspect latest repository code and logs before editing. No blind retry or stock PIN overwrite. Run tests and report exact deployment and live-test status; do not claim success just from passing CI.
