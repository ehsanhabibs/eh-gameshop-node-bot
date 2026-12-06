# Loading Lab — priority design notes

- Reviewed video: BLUE LINK · TEST. Keep its sequential native link, left spinner, mixed bold completed text, and completion-only frames. Style ID j uses a single native Rich Message table cell, square bar and final envelope emoji 📩. No separate code block.
- Selection (`loadingLabSelections`) is a shortlist; priority (`loadingLabPriority`) is a per-admin ordered subset of up to five demo IDs, stored with the existing MongoDB app state. Rank 1 is highest; change using ↑/↓. Removing priority leaves the ordinary selection; removing selection also removes priority. Actual choices are not hardcoded into this file.
- Tested/cancelled status is separate. Only changed style j needs retesting for this revision; prior review migrations are preserved.
- Future idea (NOT implemented or approved): choose among approved priority styles for real order loading, optionally weighted by rank. Keep production order flows unchanged until explicitly approved.

- Follow-up video showed active links rendered white in the bordered cell. Style j now uses explicit RichTextUrl objects rather than HTML anchors. Client-side blue rendering still needs device verification.
