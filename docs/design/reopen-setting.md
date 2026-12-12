# Reopen windows and tabs

Settings → General stores `general.reopenWindowsAndTabs` in the host profile’s existing SQLite settings table through `/api/v1/settings`. A missing key means on. The desktop reads the same store. Editor receives the boolean in its own app settings through the shell’s existing iframe handshake.

“Prior windows and tabs closed” governs automatic reopening. On an off launch the main shell skips its saved layout and first-app fallback. A separately configured start page still opens. Desktop skips saved pop-outs, and a manually opened Editor skips its saved files and cursor. Explicit file opens and draft handoffs still work. The toggle takes effect on restore and leaves live windows and terminal sessions alone.

Turning it on resumes ordinary restore from the latest saved state. An off session can replace an older layout or Editor tab list as the user works.
