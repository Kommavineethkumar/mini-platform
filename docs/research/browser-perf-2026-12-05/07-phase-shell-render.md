# Phase: shell render storm, sidebar publish, recordGen (plan #3, #4, #14)

Scope: `apps/browser/src/{pages.ts, ui/Main.tsx, ui/TabStrip.tsx, sidebar.ts, core/sidebar.ts}` plus two new modules.
Polling and session restore in `pages.ts` were not touched (left for the lifecycle phase).

## #3 `pages` render storm
- **No-op guard.** `setPage` builds the next record and writes `pages` only when `samePageInfo` (shallow, a missing
  field counts as `undefined`) says something changed.
- **Progress gate** (`src/progressGate.ts`). Host `progress` events go through `createProgressGate`: a write happens
  only when the value moved by at least `PROGRESS_STEP` (5 %) or reached 1, and at most once per animation frame
  (all pending tabs are written inside one `batch()`). Any other `progress` write (load start or end, a snapshot)
  cancels the pending tick, so a stale tick can never land late. `closeOwnedPage` cancels it too.
- **Narrow selectors** (`src/pageSelectors.ts`). `stableComputed` keeps its previous value while a comparator says
  nothing changed. `activeShellPage` is the active page without `progress`; `activeLoad` holds only what the load bar
  needs. Main reads these instead of `pages`, and the load bar is its own `ActiveLoadBar` leaf, so a progress tick
  re-renders that bar only.
- **TabStrip.** The strip and each `TabChip` are `memo`'d, and groups are looked up in a Map, so a change to one tab
  re-renders that chip only.
- **`tabMuteStatus`** (in `pages.ts`) reads `pages` but used to return a new record every time, which woke the
  publisher and the strip on every tick. It now returns the previous record while the statuses are equal.

## #4 Sidebar publish
- The publisher effect follows `pagesShape` (wvId, engine, loading per tab) rather than `pages`, so progress, titles
  and timestamps no longer schedule a publish.
- `core/sidebar.ts`: Map indexes for tabs and groups replace the `find` calls in `buildEntries`. In the thumbnail
  budget, `diffEntries` keeps a `SentEntry { body, thumb }` per entry: the body is serialised without the thumbnail,
  and the thumbnail is compared by reference, so a large data URL is never stringified again.
- The owners map is read from KV only on a full resync or when the cached copy is older than `OWNERS_FRESH_MS`
  (3 s); otherwise the in-memory `owners` signal is used. `publishStats.ownerReads` counts the reads.

## #14
- `closeOwnedPage` now does `recordGen.delete(tabId)`.

## Tests
`progressGate.test.ts` (quantise, per-frame coalescing, cancel); `pages.test.ts`: `samePageInfo`, a repeated
event and a sub-step progress tick leave `pages` as it was, and `activeShellPage` keeps its identity while
`activeLoad` follows progress; `sidebar.test.ts`: publish only on entry-relevant changes, owner-read caching, and
`tabMuteStatus` identity; `core/sidebar.test.ts`: the thumbnail stays out of the serialised body, an unchanged
thumbnail sends nothing, and a changed one sends the entry. While doing this I found that `sidebar.test.ts` leaked `owners` between tests; `beforeEach` now
resets it.

## Verification (apps/browser)
- `npx tsc -p tsconfig.json --noEmit`: clean.
- `npx vitest run`: 87 files / 1268 tests pass, 1 skipped (baseline was 83 / 1231; the rise includes tests other
  agents added at the same time).
- `node tools/lint-ratchet.mjs`: FAIL repo-wide (biome a11y/noNonNullAssertion/noExplicitAny/… and clippy counts
  went up). Lint counts for every file touched in this phase match HEAD, so none of the increase comes from this phase.
