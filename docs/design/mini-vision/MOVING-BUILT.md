# Moving day, as built (first step)

Design: [start.html#moving](start.html#moving), flows ONB-19 and ONB-20, PRODUCT.md decision 3.
Behind the **Moving day** lab (Settings › Labs, core key `labs.moving`, off by default).

## What works end to end

- **Settings › General › Move in from another browser** (and a pill on the last first-run step, when the Browser is installed)
  opens the `moving` page.
- **Bookmarks file** source: one bookmarks box. Choose the Netscape HTML file any browser exports. The shell drops the
  embedded icons and hands the text to the Browser app's `browser.bookmarks.import.v1` with `dryRun: true`, which counts
  what would move (new, already here, new folders, over the 1,000 limit). Nothing moves until **Move in** is pressed; then
  the same action imports for real and returns a batch id. **Undo** calls `browser.bookmarks.import.undo.v1`, which
  removes only the bookmarks that import added, and its folders once empty.
- The move (counts, states, batch ids, never addresses or the file) is kept in
  `localStorage["mini.moving.v1." + workspace]`, so Undo survives a reload. The Browser keeps its last 20 import batches
  (ids only) in its own kv key `browser.bookmarkImports`.

Code: `ui/shell/src/state/moving.ts` (pure rules), `state/movingStore.ts`, `pages/moving/`,
`apps/browser/src/worker.ts`, `apps/browser/src/core/bookmarkImport.ts` (`undoBookmarkImport`).

## What is not built

Chrome, Safari and Firefox sources draw all four boxes (bookmarks, history, passwords, cookies) disabled with
"Needs Mini's desktop app to read <browser>'s profile". No counts are shown for them. Passwords also need Vault's sealed
box, which does not exist: the shell never reads, holds or stores a password for this.

Bookmarks are the exception. The Browser app takes a bookmarks file the person chooses, for every browser: Chrome's
`Bookmarks` file, a Firefox `.json` backup, or an HTML export (Safari's export included; Safari's own `Bookmarks.plist`
and Firefox's compressed `.jsonlz4` backup are not read). What stays unbuilt is the profile reader and the three
`/api/v1/import/*` endpoints, and history, passwords and cookies still wait on the desktop reader and Vault.

## Contract the host needs to provide

The pure model already takes these through `Readers` (`state/moving.ts`); wiring a reader means filling them in.

1. **Profile readers** (PARITY B13). `GET /api/v1/import/sources` lists installed browsers and profiles
   `{ id: "chrome" | "safari" | "firefox" | ..., profile, counts: { bookmarks, history, cookiesSites } }`, read only, with
   Full Disk Access on macOS for Safari. `POST /api/v1/import/run { source, profile, boxes: ["bookmarks", "history"], cookieSites: [host] }`
   moves only the named boxes and only the cookies of the listed sites, and returns a batch id per box for undo
   (`POST /api/v1/import/undo { batch }`). Bookmarks can go through the Browser's existing import actions.
2. **Sealed password box** (PARITY PW6, ONB-20). `POST /api/v1/vault/boxes { source }` reads the browser's logins (or a
   CSV the person picks) behind one OS check (Touch ID, Windows Hello, keyring password) and seals them in Vault without
   showing them to the shell. It returns the box id and the list of sites (host names only), which the model holds as
   `sites`. On navigation the Browser asks `GET /api/v1/vault/boxes/match?site=` and, on a first visit, shows the unpack
   bar; `POST .../unpack { site }` moves that one login into Vault and fills it, `POST .../keep { site }` stops the asking.
   The model's `visitAsk` and `answerVisit` are those rules. After 30 days the box asks whether to shred what is left.
