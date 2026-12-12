# Browser shell UI performance audit (02-shell-ui)

Scope: `apps/browser` (Preact + `@preact/signals`, not React), built with `defineMiniApp` (vite). Read-only research.
I did not run a fresh build. The numbers below come from the existing `dist/ui` (Dec 4 build), so they may lag the working tree.
Not audited (time ran out), so treat as unverified: `Pages.tsx` (~2000 lines, read only the event switch and `setPage`), `ControlBar.tsx`, `Prompts.tsx`, and the Rust host side.

## Executive summary

1. The UI is Preact + signals. State is a few coarse signals (`tabs`, `pages`, `owners`, `history`) that are replaced wholesale on every change.
2. `pages` is a `Record<tabId, PageInfo>` copied on every host event, including each `progress` tick. Every reader of `pages.value` re-runs, and that includes `Main`, `TabStrip` and the sidebar publisher.
3. `Main()` is one huge component. It reads `activeTab`, `pages`, `blockedTabs` and `incomingPacketRevision` in its body, so a progress tick re-renders the whole shell (toolbar, omnibox wrapper, find bar, menus).
4. The sidebar publisher rebuilds all entries (up to 500) and `JSON.stringify`s each one to diff, on every `pages`/`tabs`/`thumbs` change. It is throttled to 300 ms, but the cost is O(tabs) per burst, and it adds a KV read before each publish.
5. Tab persistence is compare-and-swap with whole-state JSON: `JSON.stringify` before and after, plus a re-read, on each action.
6. History is stored as one array under a single KV key (up to the `cap`). Each flush re-serialises the whole list. The 1200 ms flush timer limits how often, not how big each write is.
7. Omnibox suggest is already throttled (80 ms) and its history grouping is cached per list identity via a WeakMap. This is good, but every new visit or title patch creates a new list, which invalidates the cache and costs an O(5000) regroup on the next typing burst.
8. The main bundle is 450 KB (unminified-gzip unknown), with 25 KB CSS. Walkthrough, PacketDialog, Reader, Identity and Downloads are already lazy, so the remaining startup win is small.
9. CSS is clean. There is no `backdrop-filter`, no `transition: all`, and no animated blur. Animations touch `opacity`, `transform` and `width` (the load bar). The impact there is minor.
10. Host calls go through `mini.kv.*` / `mini.cap` / `mini.request`, with `mini.on` events. A tab switch costs about 1 KV write plus 1 re-read plus a sidebar publish (kv.get + cap upsert). Unmeasured; see the caveats.

## Findings, ranked by user-visible impact

### 1. `pages` signal churn on every host event re-renders the whole shell (progress, title, loading)
- Evidence: `src/pages.ts:112-114`
  ```ts
  const setPage = (tabId, patch) => {
    ...
    pages.value = { ...pages.value, [tabId]: { ...pages.value[tabId], loading: ..., ...patch } };
  ```
  `src/pages.ts:1927`: `case "progress": ... setPage(tabId, { progress: ... })`.
  `Main.tsx:130-131`: `const info = tab ? pages.value[tab.id] : undefined;` is read in the component body.
  `TabStrip.tsx:17` reads `owners.value` and `tabs.value` during render, and it has no memo.
- Cost: each progress tick copies an object of N entries (O(open webviews)) and wakes every subscriber. Pages with a noisy `progress` stream (tens per second) re-render `Main` and `TabStrip` at that rate. I did not measure the actual event rate.
- Fix:
  - (a) Coalesce `progress` through one rAF per tab, only publishing when the rounded value changes by at least 1%.
  - (b) Split `pages` into a per-tab signal map (`pageSignal(tabId)`), so only the component reading that tab's signal updates.
  - (c) Move `LoadBar`'s progress read out of `Main` (it already reads in its own component, so keep it there).
- Effort: S for (a), M for (b). Risk: low for (a). For (b), many call sites use `pages.value[...]` (grep before touching).

### 2. `Main()` subscribes to too much
- Evidence: `Main.tsx:106-136` reads `incomingPacketRevision.value`, `activeTab.value`, `pages.value`, `blockedTabs.value` and `readerFor()` (which reads `tabs.value`, `pages.value` and `readers.value`) in the render body.
- Cost: a title or favicon change on a background tab does not touch `activeTab`, but `readerFor` and `pages.value` still make `Main` re-render when any tab's page entry changes.
- Fix: pull derived values into `computed()` signals (`activeInfo`, `activeReader`, `covered`), and let Preact signals bind them directly to text/attributes where possible. Split the toolbar, find bar and menus into leaf components that read their own signals.
- Effort: M. Risk: medium (this file has many tests: `Main.*.test.ts`).

### 3. Sidebar publisher does O(tabs) work plus a KV round-trip per burst
- Evidence: `src/sidebar.ts:93-96` (effect reads `tabs`, `pages`, `owners`, `audible`, `tabMuteStatus`, `siteIcons`, `thumbs`, `engineList`, `siteRules`, `currentEngine`), then `publishNow` (`:61-76`):
  ```ts
  const latestOwners = await mini.kv.get<Owners>(KV.owners)...
  if (latestOwners && JSON.stringify(latestOwners) !== JSON.stringify(owners.value)) ...
  const next = currentEntries();
  const d = diffEntries(sent, next);   // JSON.stringify per entry
  ```
  `core/sidebar.ts:143-158`: `buildEntries` sorts copies of the entries and calls `s.tabs.find` inside the thumbnail loop. That loop is O(n²).
- Cost: with 300 tabs, each publish builds 300 entries, runs 300 `JSON.stringify` calls (thumbnails can be 10s of KB each, and they are inside the stringified entry), and does an O(n²) lookup. The effect fires on every `pages` change, so a loading page re-triggers it every 300 ms, even though progress is not in the entry.
- Fix:
  - (a) Make the effect depend on a `computed` of only the fields entries use (`loading` set, `audible`, titles/urls), so progress ticks do not trigger it.
  - (b) Build a `Map` by id in `buildEntries` instead of `find`.
  - (c) Hash thumbnails by identity (skip stringifying a data URL already sent).
  - (d) Do the owners read on a timer or event, not per publish.
- Effort: S for (a) and (b), M for (c) and (d). Risk: low to medium (diff semantics are tested in `core/sidebar` tests).

### 4. Whole-state JSON for tab persistence and compare-and-swap
- Evidence: `src/state.ts:45-47` `writeTabs` runs `mini.kv.cas` over `JSON.stringify(x)`. The `saveTabs` retry loop (`TAB_WRITE_ATTEMPTS`) re-reads (`readSavedTabs`), recombines (`combineTabs`) and rewrites. `dispatch` queues through `enqueue` and publishes after each action.
- Cost: every action (activate, navigate title patch) serialises the full tab list (all tabs with titles and urls) at least twice (compare and write), and re-reads from the host. Cost grows with tab count. A tab switch is one full CAS round-trip, and then the sidebar publisher runs another.
- Fix: debounce non-structural actions (`activate`, title patches) into one trailing write (e.g. 250 ms) while writing structural ones (open/close) immediately. Keep the in-memory state authoritative, so the UI never waits on the write.
- Effort: M. Risk: medium. The multi-instance conflict logic depends on this, so cover it with the existing `state.persistence` tests.

### 5. History is one whole-array KV value; the suggest cache is invalidated by every visit
- Evidence: `state.ts:~165-190`: `flushHistory` does `list = recordVisit(list, ...)` per visit, then `mini.kv.set(KV.history, list)`. `core/history.ts:27` copies the array on each `recordVisit` (`[...list, entry]`). `allHistory = computed(() => mergeHistory(history.value, hostHistory.value))` (`state.ts:23`) re-sorts everything: `.sort(...)` at `hostHistory.ts:57`, O(n log n) per change.
  `core/suggest.ts:90-100`: `historyPages` caches by list identity (`WeakMap`), so a new list means regrouping up to `HISTORY_SCAN_MAX = 5000` entries, with `addrOf(h.url)` parsing per entry.
- Cost: not on every keystroke. The first keystroke after any visit or title patch pays the O(5000) URL parse. That is a few ms to tens of ms and I did not measure it. It also happens exactly when the user opens a page and starts typing.
- Fix: keep an incremental index (append and update), or compute `historyPages` in an idle callback after each history change. Store history in chunks, or append-only, so a flush does not rewrite the whole value.
- Effort: M. Risk: low to medium.

### 6. Omnibox: already throttled; small leftovers
- Evidence: `Omnibox.tsx:15-29` `useThrottled` at `SUGGEST_MS = 80`; `:46-52` `useMemo`. `suggest()` returns at most `limit` rows after sorting every candidate (`suggest.ts:144`).
- Cost: low. The `useMemo` dependency list includes `tabs.value` and `bookmarks.value`, so a title tick on any tab re-runs `suggest` while the box is open and edited. There is no cancellation, but the work is synchronous and short.
- Fix: depend on a tab "signature" (ids and titles) rather than `tabs.value` identity. Optionally use a top-k selection instead of a full sort.
- Effort: S. Risk: low.

### 7. Unvirtualised lists
- Evidence: `TabStrip.tsx:17-24` renders every shown tab (`key={t.id}`, no windowing). History page and suggestions: capped at the suggest `limit`. I did not read the history page component.
- Cost: matters only for hundreds of tabs. The in-pane strip is hidden when the shell draws its own bar (`hostedBar`), and the shell sidebar is a host component outside this audit.
- Fix: window the strip (or `content-visibility: auto` on chips) only if profiling at 200+ tabs shows a problem.
- Effort: M. Risk: low.

### 8. Startup bundle
- Evidence (existing `dist/ui/assets`): `index-*.js` 450 KB, `collab` 47 KB, `layout-edit.iife` 41 KB, `layoutEdit` 30 KB, `agentActions` 29 KB, CSS 25 KB, `Walkthrough` 18 KB, `PacketDialog` 12.5 KB. Lazy chunks exist for Walkthrough, PacketDialog, Reader, Identity, Downloads (`ui/lazy.tsx`, `Main.tsx:1-20`).
- Cost: parse and execute of about 450 KB JS before the first paint. I did not measure it, and I did not check whether `collab`, `agentActions` and `elementPop` are loaded eagerly. They are separate chunks, so check whether they are prefetched at startup.
- Fix: run `vite build --mode analyze` or use rollup-plugin-visualizer to see what is in the 450 KB, and defer worker-only or agent-only code (`agentActions`, `collab`) until first use. Check that `registerAgentActions` in `main.tsx` does not pull it in.
- Effort: S (analysis) to M. Risk: low.

### 9. CSS and animations (low impact, mostly good)
- Evidence: `styles.css` is 323 lines. It has no `backdrop-filter`, no `transition: all`, and no animated `filter: blur`. The one `filter: blur(4px)` is a static state on `.starter-pin-ic[data-on="0"]` (`:232`). Hover transitions are on `background-color` and `color` (`:13`). `.loadbar span` transitions `width` (`:84`), which is layout-affecting, but on a 2 px element.
- Cost: negligible. The `agent-ring` and `ab-pulse` keyframes animate `box-shadow`, which repaints on every frame; they only run while an agent is active (the `ab-pulse` rule is `animation: a...` at `:104`, and I did not read the keyframes).
- Fix: change the load bar to `transform: scaleX()` with `transform-origin: left`, and animate the agent pulse with an `opacity` or `transform` pseudo-element.
- Effort: S. Risk: low.

### 10. Timers and polling
- Evidence: `Main.tsx` runs a 60 s fallback `setInterval` (invalidate), a 5 s presence heartbeat (`kv.get` and conditional `kv.set` of `KV.focus`), and a sleep timer. `pages.ts:1296-1329` runs several `setInterval`s. `LoadBar.tsx:14` uses `setInterval(tick, 150)` while loading.
- Cost: low individually. The presence heartbeat is one KV round-trip every 5 s per visible instance.
- Fix: replace the heartbeat with an event-based approach if the host supports it, and use `requestAnimationFrame` (or CSS) for the load bar.
- Effort: S to M. Risk: low.

### Host communication (as read)
- The UI talks to the host through the SDK (`mini.kv.get/set/cas`, `mini.cap`, `mini.request`, and `mini.on("webview.event" | "storage.changed" | ...)`). There is a `storage.changed` subscription that triggers `live.invalidate()`, which re-reads tabs, so the instance's own writes can come back as a refresh.
- Round-trips per action (by reading, not measured):
  - New tab: `openTab` dispatches, then `saveTabs` does `kv.get` x2 and `kv.cas`, then a webview create via capability, then a sidebar publish (`kv.get` owners and `cap upsert`), plus an echoed `storage.changed` that runs `refreshTabs`. That is roughly 5-7 calls.
  - Tab switch: about 1 CAS write chain plus a sidebar publish.
- I did not read the transport (the SDK, or the Rust side), so I can't say whether it is fetch, postMessage or WebSocket.

## Rearchitecture proposal

1. One external store with selector subscriptions. Replace `pages: Record<id, PageInfo>` with `Map<id, Signal<PageInfo>>` plus a `pageIds` signal. Add `computed` selectors (`activeInfo`, `tabChipModel(id)`, `sidebarEntry(id)`). Components then subscribe to the field they draw, so a progress tick re-renders only the `LoadBar`.
2. An event coalescer at the single host-event entry (`onWebviewEvent`). Buffer `progress`, `title` and `favicon` per tab and flush once per animation frame (progress also quantised to 1%). Pass `navigated`, `loaded` and `closed` through immediately, because they carry ordering.
3. A per-entry sidebar publisher. Keep `Map<id, {rev, json}>` and bump `rev` only from the selectors that feed an entry, so a publish touches only dirty tabs and never re-stringifies thumbnails.
4. A write-behind persistence layer. In-memory state is authoritative and `activate`/title patches go to a trailing 250 ms write. Structural changes write immediately. History moves to an append log (or chunked keys) so a flush is O(new visits).
5. Split `Main` into leaf components (toolbar, address bar, find bar, menus), each reading its own signals. Window `TabStrip` only if 200+ tabs shows a problem in profiling.

Do first (small, safe): coalesce `progress` by rAF (#1a), narrow the sidebar effect's dependencies (#3a), use a Map in `buildEntries` (#3b), make suggest memo keys signature-based (#6).
Then measure with the browser profiler at 50, 200 and 500 tabs before the larger refactors.
