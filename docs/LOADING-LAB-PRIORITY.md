# Loading Lab — priority design notes

- Reviewed video: BLUE LINK · TEST. Keep its sequential native link, left spinner, mixed bold completed text, and completion-only frames. Style ID j uses a single native Rich Message table cell, square bar and final envelope emoji 📩. No separate code block.
- Selection (`loadingLabSelections`) is a shortlist; priority (`loadingLabPriority`) is a per-admin ordered subset of up to five demo IDs, stored with the existing MongoDB app state. Rank 1 is highest; change using ↑/↓. Removing priority leaves the ordinary selection; removing selection also removes priority. Actual choices are not hardcoded into this file.
- Tested/cancelled status is separate. Only changed style j needs retesting for this revision; prior review migrations are preserved.
- Future idea (NOT implemented or approved): choose among approved priority styles for real order loading, optionally weighted by rank. Keep production order flows unchanged until explicitly approved.

- Follow-up video showed active links rendered white in the bordered cell. Style j now uses explicit RichTextUrl objects rather than HTML anchors. Client-side blue rendering still needs device verification.

- Investigated Telegram issue #31248 (https://github.com/telegramdesktop/tdesktop/issues/31248): single nonempty table row can strip links on the server. Style j now uses two nonempty rows in one compact bordered table (header/progress and actions); divider may appear. API echo logging reports whether URL survived, not actual client colors. Final envelope line fully bold. Style aa uses italic actions and final envelope, retaining one border.
