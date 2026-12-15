# Twelve screens from the supplied recordings

These are transcriptions of the reviewed visual workflow, not screenshots or a DOM dump. Profile names in recordings are examples; never hardcode them. No passwords, PIN digits, email addresses, or access tokens are included.

| Frame | Recording / approximate time | Visible screen and expected action |
| --- | --- | --- |
| 01 | 226928.mp4 / 6s | Who's going on an adventure? — select the requested profile by its exact verified identity, not by position. |
| 02 | 226928.mp4 / 9s | Enter Your Profile PIN — four fields; FORGOT PIN? below. Use Forgot PIN for a requested change if the challenge appears. |
| 03 | 226928.mp4 / 10s | Enter Account Password modal overlays the PIN challenge. Password, Continue, Cancel. Scope the password field to this modal. |
| 04 | 226928.mp4 / 38s | Create a New PIN prompt. YES, LET'S GO! and NO, THANKS. For change choose YES; for removal choose NO. |
| 05 | 226928.mp4 / 40s | Named Manage Your Profile PIN card, Profile PIN switch OFF. Arrived directly from YES; no second avatar/settings navigation. |
| 06 | 226928.mp4 / 42s | After toggle ON, Step 1 of 2 / Enter Account Password. Password, Continue, Cancel. This is a second password confirmation. |
| 07 | 226928.mp4 / 50s | Step 2 of 2 / Create a Profile PIN. Four digit fields, Submit and Cancel. Fill the requested PIN; submit once. |
| 08 | 226928.mp4 / 65s | Green notification starts Click, Click! Your profile PIN is saved. Named PIN settings card remains; switch ON. Capture reliable fresh save evidence and persist the result. |
| 09 | 226928.mp4 / 71.5s | Top-right avatar menu opens. Switch Profile is visible; choose it after successful completion if more targets remain. |
| 10 | 226928.mp4 / 74s | Who's going on an adventure? picker again. Select the next exact profile. |
| 11 | 226919.mp4 / 46s | Account Settings, Preferences for selected profile; Profile PIN entry in the left settings menu. This is the alternative path when a profile opens directly. |
| 12 | 226919.mp4 / 48s | Named Manage Your Profile PIN card for a different profile, switch OFF. Toggle ON and proceed through the same two-step setup. |

## Important distinction
A lock icon on the picker is not proof a PIN challenge will appear. The user reports remembered access; the same browser may enter the profile directly. Always inspect the actual screen and named settings. The recordings do not demonstrate the existing-ON to OFF confirmation dialog; inspect that live rather than inventing it.

Observed browser routes in earlier review: /profiles/pin-access/<profile-id> for challenge, /account/pin for PIN settings. Modal query names observed in prior analysis: password-required, create-pin-prompt, create-pin. Treat these as clues and verify against the actual current DOM.

## Verification debugging
Instrument immediately before Submit and before waiting for the toast: safe stage logs, sanitized UI diagnostics, origin/path, target identity and authenticated first-party response status/schema. Do not print passwords, PINs, session cookies, request bodies, account emails, or other sensitive data. A toast may appear and disappear between actions, may have multiple text nodes, or may not be represented by the expected locator; these are hypotheses, not proven causes. Inspect actual behavior. Ensure first-party successful save response and exact named profile state, then persist each verified result with appropriate claim fencing and idempotence. Do not treat a cached unlocked session or toggle ON alone as proof of the new PIN.
