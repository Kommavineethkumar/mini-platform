# Reader Viewer Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the Mini Reader's page view thumbnails, links, rotation, scroll modes, spreads, zoom modes, a hand tool, on-page find highlights, properties, presentation, print, save a copy and a shortcuts sheet, hand-built on pdf.js core.

**Architecture:** A new `apps/reader/src/view/` folder replaces `PageList.tsx`. Pure modules (`layout`, `links`, `find`, `docinfo`, `print` ranges, `keys`) carry the logic and are unit-tested; thin Preact components draw from them. Persisted view settings stay where state already lives (global ones in `Prefs`, per-document ones in the session's `DocRecord`); `viewState.ts` only derives a read-only snapshot from them, so nothing is stored twice.

**Tech Stack:** Preact 10, strict TypeScript, `@mini/kit`, `@mini/sdk`, vendored pdf.js 4.5.136 (`TextLayer`, `getAnnotations`), vitest, Playwright-core against real Chrome.

**Spec:** `docs/superpowers/specs/2026-11-23-reader-viewer-core-design.md`

## Global Constraints

- Work only in the worktree `.claude/worktrees/reader-viewer-core`, branch `worktree-reader-viewer-core`. All paths below are relative to `apps/reader/` unless they start with `docs/` or `tools/`.
- A task touches at most 5 files, tests included. After each task: run the gates, report the output, **stop and wait for the owner's approval**.
- Gates for every task: `pnpm --filter @mini-app/reader typecheck` and `pnpm --filter @mini-app/reader test`, both clean. Tasks that say "browser" also run `CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" pnpm --filter @mini-app/reader test:browser`. No linter is configured for the Reader; say so in the report rather than claiming a lint pass.
- **Disk cleanup after every task that builds or runs browser tests:** `rm -rf apps/reader/dist` plus any screenshot folder and any `*.minipkg` the task produced. Preview with `git clean -n -X apps/reader` first; never delete `node_modules` mid-plan and never touch anything outside the worktree.
- No new vendored code. No capability changes in `manifest.json`. Agent action ids, inputs and outputs keep working; only optional input fields may be added.
- UI uses `@mini/kit` components, tokens and icons only. A missing icon goes to `docs/CHANGE_REQUESTS.md`, not ad-hoc SVG. Animate only opacity and transform; honour reduced motion and forced colours.
- No `localStorage`, IndexedDB, `eval`, or Fullscreen API assumptions. State goes through `storage.kv` via the existing worker actions.
- Existing keys keep their meaning: `N P [ ] ← → Home End G R T H + - L S Esc`, Ctrl/⌘F.
- Re-read a file immediately before editing it and again after. Commit subjects: `reader: <imperative>`, at most 70 characters.

## Refinements to the spec (decided while planning)

- `view/viewState.ts` derives view state from `Prefs` and the session; it is not a store. The spec called it "the one owner"; a second store would duplicate `Prefs.zoom` and the session's page.
- The prefs action's input schema in `manifest.json` gains optional fields (`fit`, `scroll`, `spread`, `tool`), and the progress action gains optional `rotation`. Ids and capabilities are unchanged.
- Fit width and fit page are computed **per row**, so every page fits the pane even when sizes are mixed. Actual size is uniform.
- The check that Ctrl/⌘P and Ctrl/⌘I reach the frame moves from phase 0 to Task 19, to share one host run with the print check. Both need the owner to try them once in the desktop app; an automated Chrome run cannot prove what the desktop webview does.
- Save a copy shows an indeterminate "Preparing copy…" with Cancel, not a percentage.
- Find rectangles are recomputed whenever a page's text layer re-renders (zoom settle, rotation).

## Review Focus

1. **A page fails to render** (damaged page object): that page shows "This page could not be shown" with Retry; other pages keep rendering. Test in Task 8.
2. **Another PDF is opened while renders, thumbnails or a print job are in flight:** no canvas, thumbnail or print page from the old document appears in the new one. Test in Task 6 (queue) and Task 8 (browser).
3. **Pane width 0 or resized while hidden:** layout returns finite boxes, never `NaN` or `Infinity`. Test in Task 5.
4. **Link with a disguised scheme** (`JavaScript:`, leading spaces or control characters, `data:`, `file:`): never clickable. Test in Task 11.
5. **Find query that is empty, only spaces, or full of regex characters** (`a.b*(c`): no throw; empty and blank give zero hits; special characters match literally. Test in Task 13.

---

### Task 1: Dead-code cleanup (no behaviour change)

**Files:** Modify `src/App.tsx`, `src/styles.css`.

- [ ] **Step 1:** List candidates. Run `pnpm --filter @mini-app/reader exec tsc --noEmit --noUnusedLocals --noUnusedParameters` for unused locals, imports and parameters. For CSS, for each class selector in `styles.css`, grep `src/` and `test/` for the class name as a string; a class with no hit anywhere is dead.
- [ ] **Step 2:** Remove only: unused imports, locals, props, exports with no importer (grep `src/`, `test/`, `tools/e2e/reader.e2e.mjs`), debug logging, and CSS rules proven dead in Step 1.
- [ ] **Step 3:** Run the gates plus browser tests. Expected: 123 unit tests pass, browser tests pass, unchanged.
- [ ] **Step 4:** Commit `reader: remove dead code before the viewer rework`. If nothing was dead, record that in the report and skip the commit.

### Task 2: One shortcut table

**Files:** Create `src/keys.ts`, `test/keys.test.ts`. Modify `src/App.tsx`.

**Interfaces — Produces:**

```ts
export type CommandId =
  | "next" | "prev" | "first" | "last" | "gotoPage" | "toggleView" | "cycleMode" | "toggleHdr"
  | "sizeUp" | "sizeDown" | "lineHeight" | "toggleSidebar" | "find" | "escape";
export type KeyGroup = "Navigate" | "View" | "Find" | "Tools";
export interface KeyBinding { id: CommandId; keys: string[]; label: string; group: KeyGroup; view?: "page" | "reflow" }
export interface KeyContext { ready: boolean; typing: boolean; view: "page" | "reflow"; presenting: boolean }
export interface KeyLike { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }
export const BINDINGS: readonly KeyBinding[];
export function matchKey(e: KeyLike, ctx: KeyContext): CommandId | null;
export function ariaKeys(id: CommandId): string;   // "Mod+F" → "Control+F Meta+F"
```

Key strings are `[Mod+][Shift+][Alt+]<key>` where `Mod` means Ctrl or ⌘. A binding with no `Mod` does not match when Ctrl, ⌘ or Alt is held, and does not match while `typing` (except `escape` and `find`). While `presenting`, only `escape` matches; presentation handles its own navigation keys.

Later tasks add `CommandId`s and bindings to this file. A command reachable only from a menu has `keys: []`.

- [ ] **Step 1: Failing tests** in `test/keys.test.ts`:

```ts
const ctx = { ready: true, typing: false, view: "page", presenting: false } as const;
const k = (key: string, m: Partial<KeyLike> = {}) => ({ key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...m });
it("keeps every existing key", () => {
  const want: [string, CommandId][] = [["n","next"],["]","next"],["ArrowRight","next"],["p","prev"],["[","prev"],["ArrowLeft","prev"],
    ["Home","first"],["End","last"],["g","gotoPage"],["r","toggleView"],["t","cycleMode"],["h","toggleHdr"],
    ["+","sizeUp"],["=","sizeUp"],["-","sizeDown"],["s","toggleSidebar"],["Escape","escape"]];
  for (const [key, id] of want) expect(matchKey(k(key), ctx)).toBe(id);
  expect(matchKey(k("f", { ctrlKey: true }), ctx)).toBe("find");
  expect(matchKey(k("f", { metaKey: true }), ctx)).toBe("find");
});
it("ignores plain keys while typing, but not Escape or find", () => {
  const typing = { ...ctx, typing: true };
  expect(matchKey(k("n"), typing)).toBeNull();
  expect(matchKey(k("Escape"), typing)).toBe("escape");
  expect(matchKey(k("f", { metaKey: true }), typing)).toBe("find");
});
it("does not fire plain keys with a modifier", () => expect(matchKey(k("r", { metaKey: true }), ctx)).toBeNull());
it("limits view-specific keys", () => expect(matchKey(k("l"), ctx)).toBeNull()); // lineHeight is reflow-only
it("only Escape works while presenting", () => {
  const p = { ...ctx, presenting: true };
  expect(matchKey(k("r"), p)).toBeNull(); expect(matchKey(k("s"), p)).toBeNull(); expect(matchKey(k("Escape"), p)).toBe("escape");
});
it("has no two bindings on the same key in the same view", () => { /* build "key|view" set from BINDINGS; expect no duplicate */ });
it("ariaKeys expands Mod", () => expect(ariaKeys("find")).toBe("Control+F Meta+F"));
```

- [ ] **Step 2:** Run `pnpm --filter @mini-app/reader test keys` — fails, module missing.
- [ ] **Step 3:** Implement `keys.ts`. Before writing `BINDINGS`, read the key handler in `App.tsx` (around lines 286–312) and port every branch one-to-one; if it differs from the table in Step 1, the handler wins and the test is corrected to match it.
- [ ] **Step 4:** In `App.tsx` replace the `if` chain with `matchKey` plus a `commands: Record<CommandId, () => void>` object, and replace hard-coded `aria-keyshortcuts` values passed down with `ariaKeys(id)`.
- [ ] **Step 5:** Gates. Commit `reader: drive shortcuts from one key table`.

### Task 3: View prefs

**Files:** Modify `src/core.ts`, `manifest.json`, `test/core.test.ts`, `test/worker.test.ts`.

**Interfaces — Produces** (all in `core.ts`, which the worker also imports, so no DOM types):

```ts
export type Fit = "width" | "page" | "actual";
export type ScrollMode = "vertical" | "horizontal" | "page";
export type SpreadMode = "none" | "two" | "cover";      // cover = page 1 alone, then 2–3, 4–5
export type Tool = "select" | "hand";
export type Rotation = 0 | 90 | 180 | 270;
// Prefs gains: fit: Fit; scroll: ScrollMode; spread: SpreadMode; tool: Tool
// DEFAULT_PREFS gains: fit "width", scroll "vertical", spread "none", tool "select"
// ZOOM_MIN = 0.25, ZOOM_MAX = 4 (were 0.5 and 3)
// DocRecord gains: rotation?: Rotation
export function cleanRotation(v: unknown): Rotation;     // anything not 0/90/180/270 → 0
```

- [ ] **Step 1: Failing tests** added to `test/core.test.ts`:

```ts
it("a saved pref without the new fields opens exactly as before", () => {
  const p = cleanPrefs({ mode: "dark", zoom: 1.5, view: "page" });
  expect(p).toMatchObject({ mode: "dark", zoom: 1.5, fit: "width", scroll: "vertical", spread: "none", tool: "select" });
});
it("clamps zoom to 0.25–4 and drops bad enum values", () => {
  expect(cleanPrefs({ zoom: 9 }).zoom).toBe(4);
  expect(cleanPrefs({ zoom: 0.1 }).zoom).toBe(0.25);
  expect(cleanPrefs({ fit: "huge", scroll: 3, spread: null, tool: "pen" })).toMatchObject({ fit: "width", scroll: "vertical", spread: "none", tool: "select" });
});
it("cleanRotation", () => { expect(cleanRotation(270)).toBe(270); expect(cleanRotation(45)).toBe(0); expect(cleanRotation("90")).toBe(0); });
```

In `test/worker.test.ts`: saving `{ fit: "page", spread: "cover" }` through `reader.prefs.save.v1` then `reader.prefs.get.v1` returns both values.

- [ ] **Step 2:** Run — fail. **Step 3:** Implement in `core.ts`. In `manifest.json`, add the four fields as optional enum properties to the input schema of `reader.prefs.save.v1` and optional `rotation` (enum 0, 90, 180, 270) to `reader.progress.save.v1`; change nothing else in the manifest.
- [ ] **Step 4:** Gates. Also run whatever validates manifests in this repo (`grep -rn "manifest" package.json tools/*.mjs | head`) and report which command it was. Commit `reader: add fit, scroll, spread and tool prefs`.

### Task 4: Rotation saved per document

**Files:** Modify `src/session.ts`, `src/worker.ts`, `src/api.ts`, `test/session.test.ts`, `test/worker.test.ts`.

**Interfaces — Consumes:** `Rotation`, `cleanRotation`, `DocRecord.rotation` (Task 3).
**Produces:** `DocState.rotation: Rotation` (0 for a new document); `ReaderSession.setRotation(r: Rotation): void`, which updates state, notifies listeners and schedules the existing progress save with `rotation` included.

- [ ] **Step 1: Failing tests.** Session: opening a document whose saved record has `rotation: 90` yields `state.rotation === 90`; `setRotation(180)` calls the save API (fake) with `rotation: 180` after the save delay; opening a different document resets to that document's own rotation. Worker: `reader.progress.save.v1` with `rotation: 270` stores it in the `reader:doc:<hash>` record; an invalid value stores `0`; a call without `rotation` leaves a stored rotation untouched.
- [ ] **Step 2:** Run — fail. **Step 3:** Implement. **Step 4:** Gates. Commit `reader: remember rotation per document`.

### Task 5: Layout geometry and derived view state

**Files:** Create `src/view/layout.ts`, `src/view/viewState.ts`, `test/layout.test.ts`, `test/viewState.test.ts`.

**Interfaces — Produces:**

```ts
// layout.ts
export interface Size { w: number; h: number }
export interface PageBox { page: number; row: number; x: number; y: number; w: number; h: number; scale: number } // scale: CSS px per PDF point
export interface LayoutInput { pages: number; sizes: ReadonlyMap<number, Size>; rotation: Rotation; fit: Fit; zoom: number;
  scroll: ScrollMode; spread: SpreadMode; pane: Size; current: number }
export interface Layout { boxes: PageBox[]; width: number; height: number }
export interface Anchor { page: number; fy: number }   // fy: fraction of the page above the top of the pane, 0..1
export const PAD = 12, GAP = 12, MIN_FIT = 240, MAX_FIT = 1100, CSS_PER_PT = 96 / 72;
export const DEFAULT_SIZE: Size = { w: 612, h: 792 };
export function sizeOf(sizes: ReadonlyMap<number, Size>, page: number): Size;  // nearest known page (ties: lower), else DEFAULT_SIZE
export function rowsOf(pages: number, spread: SpreadMode): number[][];
export function layoutPages(i: LayoutInput): Layout;
export function anchorAt(l: Layout, scrollTop: number): Anchor;
export function scrollTopFor(l: Layout, a: Anchor): number;
export function pageAt(l: Layout, scrollTop: number, scrollLeft: number, pane: Size): number; // page covering the pane's centre
// viewState.ts
export interface ViewState { page: number; pages: number; fit: Fit; zoom: number; rotation: Rotation;
  scroll: ScrollMode; spread: SpreadMode; tool: Tool; presenting: boolean }
export function viewOf(prefs: Prefs, doc: { page: number; pages: number; rotation: Rotation }, pane: Size, presenting: boolean): ViewState;
export function rotated(r: Rotation, dir: 1 | -1): Rotation;
```

Rules: sizes are unrotated points; rotation 90/270 swaps w and h. Per row, `avail = clamp(pane.w − 2·PAD − (cols−1)·GAP, MIN_FIT·cols, MAX_FIT·cols) / cols` is the width each page gets under `width`; `page` also limits by `pane.h − 2·PAD`; `actual` uses `CSS_PER_PT`. Then multiply by `zoom`. Rows are centred in `max(pane.w, row width + 2·PAD)`. In `two`, a lone last page sits in the left slot; in `cover`, page 1 sits in the right slot. `scroll: "page"` returns only the row containing `current`. `horizontal` lays rows left to right, centred vertically. `viewOf`: when presenting → fit `page`, zoom 1, scroll `page`, spread `none`, tool `select`; when `pane.w < NARROW_PX` (640) → spread `none`.

- [ ] **Step 1: Failing tests** (`toBeCloseTo(…, 1)` for fractions):

```ts
const base = { pages: 2, sizes: new Map([[1,{w:612,h:792}],[2,{w:792,h:612}]]), rotation: 0, fit: "width", zoom: 1,
  scroll: "vertical", spread: "none", pane: { w: 824, h: 600 }, current: 1 } as const;
it("fits each page to the pane when sizes are mixed", () => {
  const { boxes } = layoutPages(base);
  expect(boxes.map(b => b.w)).toEqual([800, 800]);
  expect(boxes[0].h).toBeCloseTo(1035.3, 1); expect(boxes[1].h).toBeCloseTo(618.2, 1);
  expect(boxes[1].y).toBeCloseTo(12 + 1035.3 + 12, 1);
});
it("rotation swaps the page", () => expect(layoutPages({ ...base, rotation: 90 }).boxes[0].h).toBeCloseTo(618.2, 1));
it("actual size is 96/72 px per point", () => expect(layoutPages({ ...base, fit: "actual" }).boxes[0].w).toBeCloseTo(816, 1));
it("fit page limits by height", () => { const b = layoutPages({ ...base, fit: "page" }).boxes[0]; expect(b.h).toBeCloseTo(576, 1); expect(b.w).toBeCloseTo(445.1, 1); });
it("zoom multiplies and widens the extent", () => { const l = layoutPages({ ...base, zoom: 2 }); expect(l.boxes[0].w).toBe(1600); expect(l.width).toBe(1624); });
it("caps width at MAX_FIT and centres", () => { const b = layoutPages({ ...base, pane: { w: 2000, h: 600 } }).boxes[0]; expect(b.w).toBe(1100); expect(b.x).toBe(450); });
it("never returns NaN for an empty pane", () => { for (const b of layoutPages({ ...base, pane: { w: 0, h: 0 } }).boxes) for (const v of [b.x,b.y,b.w,b.h,b.scale]) expect(Number.isFinite(v)).toBe(true); expect(layoutPages({ ...base, pane: { w: 0, h: 0 } }).boxes[0].w).toBe(240); });
it("unknown pages borrow the nearest known size", () => expect(sizeOf(new Map([[1,{w:100,h:200}]]), 7)).toEqual({ w: 100, h: 200 }));
it("rows", () => { expect(rowsOf(3, "none")).toEqual([[1],[2],[3]]); expect(rowsOf(3, "two")).toEqual([[1,2],[3]]); expect(rowsOf(4, "cover")).toEqual([[1],[2,3],[4]]); });
it("two-up splits the pane", () => { const s = new Map([[1,{w:612,h:792}]]); const b = layoutPages({ ...base, pages: 3, sizes: s, spread: "two", pane: { w: 1236, h: 600 } }).boxes;
  expect(b[0].w).toBe(600); expect(b[1].x).toBe(12 + 600 + 12); expect(b[2].x).toBe(12); });
it("one-page mode lays out only the current row", () => expect(layoutPages({ ...base, scroll: "page", current: 2 }).boxes.map(b => b.page)).toEqual([2]));
it("anchor survives a size correction", () => { const l1 = layoutPages(base); const a = anchorAt(l1, l1.boxes[1].y + l1.boxes[1].h / 2);
  expect(a.page).toBe(2); expect(a.fy).toBeCloseTo(0.5, 2);
  const l2 = layoutPages({ ...base, sizes: new Map([[1,{w:612,h:1584}],[2,{w:792,h:612}]]) });
  expect(scrollTopFor(l2, a)).toBeCloseTo(l2.boxes[1].y + l2.boxes[1].h / 2, 1); });
// viewState
it("presenting overrides the view", () => expect(viewOf({ ...DEFAULT_PREFS, spread: "two", zoom: 2 }, { page: 3, pages: 9, rotation: 90 }, { w: 900, h: 600 }, true))
  .toMatchObject({ fit: "page", zoom: 1, scroll: "page", spread: "none", tool: "select", rotation: 90, presenting: true }));
it("spreads switch off in narrow panes", () => expect(viewOf({ ...DEFAULT_PREFS, spread: "two" }, { page: 1, pages: 2, rotation: 0 }, { w: 639, h: 600 }, false).spread).toBe("none"));
it("rotated wraps", () => { expect(rotated(270, 1)).toBe(0); expect(rotated(0, -1)).toBe(270); });
```

- [ ] **Step 2:** Run — fail. **Step 3:** Implement both modules. **Step 4:** Gates. Commit `reader: add page layout geometry`.

### Task 6: Render queue

**Files:** Create `src/view/renderQueue.ts`, `test/renderQueue.test.ts`.

**Interfaces — Produces:**

```ts
export interface RenderJob { key: string; priority: number; run(): Promise<void>; cancel?(): void }
export class RenderQueue {
  constructor(concurrency?: number);        // default 2
  request(job: RenderJob): void;            // same key: replaces a pending job, ignored if that key is running
  cancel(key: string): void;                // drops a pending job; calls cancel() on a running one
  reset(): void;                            // cancel everything (document changed)
  readonly pending: number; readonly active: number;
  idle(): Promise<void>;
}
export const THUMB_PRIORITY = 1000;         // jobs at or above this run one at a time and only when no lower job waits
export const MAX_CANVAS_PIXELS = 16_777_216; export const MAX_DPR = 3; export const LIVE_PAGES = 12;
export function outputScale(cssW: number, cssH: number, dpr: number): number; // min(dpr, MAX_DPR, sqrt(MAX_CANVAS_PIXELS / (cssW·cssH)))
```

- [ ] **Step 1: Failing tests:** lowest priority number runs first; never more than 2 active; a re-request with the same key and a new priority reorders it; `cancel` of a running job calls its `cancel`; a job that rejects does not stop the queue; with one thumbnail job running, a second thumbnail waits even if a slot is free, and a main job requested later runs before it; after `reset()` no pending job's `run` is ever called (Review Focus 2); `outputScale(800, 1035, 2)` is `2`, `outputScale(4000, 5176, 2)` is `sqrt(16777216 / 20704000)` ≈ `0.900`.
- [ ] **Step 2:** Run — fail. **Step 3:** Implement. **Step 4:** Gates. Commit `reader: add a prioritised render queue`.

### Task 7: Page view and scroller replace PageList (browser)

**Files:** Create `src/view/PageView.tsx`, `src/view/PageScroller.tsx`. Modify `src/App.tsx`, `src/styles.css`. Delete `src/PageList.tsx`.

**Interfaces — Consumes:** Tasks 3–6. **Produces:**

```ts
// PageView.tsx
export interface PageViewProps { doc: PdfDocument; box: PageBox; rotation: Rotation; live: boolean; label: string;
  queue: RenderQueue; gen: number; onSize(page: number, size: Size): void }
// PageScroller.tsx
export interface PageScrollerHandle { scrollToPage(page: number, pos?: { x?: number; y?: number }): void }
export interface PageScrollerProps { doc: PdfDocument; view: ViewState; labels: string[] | null; gen: number; queue: RenderQueue;
  onPage(page: number): void; onZoom(zoom: number): void; handle(h: PageScrollerHandle | null): void }
```

`App.tsx` creates one `RenderQueue` for the app and calls `queue.reset()` whenever `gen` changes; thumbnails and print later share it.

Behaviour: the scroller owns `sizes` (reset on `gen` change), observes its own pane size, calls `layoutPages`, and mounts a `PageView` only for boxes within one pane-height of the viewport (others are empty boxes of the right size). `PageView` is `live` for the `LIVE_PAGES` nearest the current page; a page that stops being live cancels its job and frees its canvas (`width = 0`). Render priority is the distance from the current page. Canvas backing size uses `outputScale`. When `sizes` changes, restore scroll with `anchorAt` before and `scrollTopFor` after. Keep the existing DOM hooks the tests rely on (`.pages`, `.page`, `data-page`, `data-mini-region`, the canvas `role="img"` label, `.textLayer`). A rejected render (other than a cancellation) shows, inside that page box, the text "This page could not be shown" and a kit `Button` "Retry". `App.tsx` passes `viewOf(...)`, replaces `pageAt(el)` with the scroller's `onPage`, and routes `session.goto` through `handle.scrollToPage`.

- [ ] **Step 1:** Re-read `PageList.tsx` and the three places `App.tsx` uses it; list every behaviour it has (theme and HDR filters, labels, lazy drawing, page tracking) and carry each over.
- [ ] **Step 2:** Implement the two components and the swap; delete `PageList.tsx`; grep `src/`, `test/` and `tools/e2e/reader.e2e.mjs` for `PageList` and `pageAt` and fix every hit.
- [ ] **Step 3:** Gates plus browser tests: every existing unit and browser test passes without loosening an assertion.
- [ ] **Step 4:** Clean up disk. Commit `reader: replace the page list with a layout-driven scroller`.

### Task 8: Fixtures and browser tests for geometry (browser)

**Files:** Modify `test/synth-pdf.ts`, `test/pdf.test.ts`, `test/render.browser.cjs`. Create `test/fixtures/viewer-fixture.pdf`, `test/fixtures/long-fixture.pdf`.

- [ ] **Step 1:** Extend `synthPdf` so a page can carry `size?: [w, h]`, `rotate?: 0 | 90 | 180 | 270`, `links?: { rect: [x1,y1,x2,y2]; uri?: string; destPage?: number; js?: string }[]`, and a deliberately broken content stream (`broken?: true`). Unit-test in `test/pdf.test.ts` that the real pdf.js reads each back (`getViewport` size and rotation, `getAnnotations` subtypes and targets).
- [ ] **Step 2:** Check how the two existing fixture PDFs were produced (`git log --follow -- apps/reader/test/fixtures`) and produce the new ones the same way. `viewer-fixture.pdf`: p1 612×792 with the text "Alpha needle one", an `https://example.com/a` link, a link to page 3 and a `javascript:` link; p2 792×612 with "needle two"; p3 612×792 with `/Rotate 90` and "needle three"; p4 broken; p5 612×792. `long-fixture.pdf`: 300 pages, each with its number as text.
- [ ] **Step 3:** Add browser tests: p1 and p2 boxes have equal CSS width and different heights; after a resize the current page is unchanged; p4 shows "This page could not be shown" while p5 has a painted canvas (Review Focus 1); in `long-fixture.pdf`, after scrolling to page 250, the count of canvases with `width > 0` is at most `LIVE_PAGES` and mounted `.page` elements with children number under 30; opening `viewer-fixture.pdf` straight after starting `long-fixture.pdf` leaves no page element with `data-page` above 5 (Review Focus 2).
- [ ] **Step 4:** Gates plus browser. Clean up disk. Commit `reader: test mixed sizes, bad pages and long documents`.

### Task 9: Zoom menu, gestures and rotation controls

**Files:** Modify `src/Chrome.tsx`, `src/App.tsx`, `src/view/PageScroller.tsx`, `src/keys.ts`, `test/chrome-shell.test.tsx`.

**Produces:** new `CommandId`s `rotateRight` (`Shift+R`), `rotateLeft` (no key), `zoomReset` (`0`), all `view: "page"`. `Bar` gains a zoom control: − / current percent / + and a menu "Fit width", "Fit page", "Actual size", then 50, 75, 100, 125, 150, 200, 300, 400 %; and a "View" popover holding, for now, "Rotate left" and "Rotate right". The percent shown is `round(box.scale / CSS_PER_PT × 100)` of the current page.

Gestures in `PageScroller`: `wheel` with `ctrlKey` (this is also trackpad pinch) calls `preventDefault`, scales by `exp(−deltaY / 300)`, clamps to `ZOOM_MIN..ZOOM_MAX`, keeps the point under the pointer fixed, applies a CSS `transform: scale()` to the pages container at once, and calls `onZoom` 150 ms after the last event, which triggers the sharp re-render.

- [ ] **Step 1: Failing component tests:** choosing "Fit page" calls `onChange({ fit: "page", zoom: 1 })`; choosing "200%" calls `onChange` with `fit: "actual", zoom: 2`; the zoom control and View popover are disabled when `view === "reflow"`; "Rotate right" calls `onRotate(1)`. (The key-table test from Task 2 already fails on any colliding key; explicit assertions for the new keys are added in Task 17c, and the rotation browser test in Task 12.)
- [ ] **Step 2:** Run — fail. **Step 3:** Implement. **Step 4:** Gates plus the existing browser suite. Clean up disk. Commit `reader: add fit modes, zoom gestures and rotation`.

### Task 10: Scroll modes, spreads and hand tool (browser)

**Files:** Create `src/view/pan.ts`, `test/pan.test.ts`. Modify `src/view/PageScroller.tsx`, `src/Chrome.tsx`, `src/styles.css`.

**Produces:**

```ts
// pan.ts
export const DRAG_SLOP = 4;                                    // px before a press becomes a drag
export interface PanState { x: number; y: number; left: number; top: number; dragging: boolean }
export function panStart(e: { clientX: number; clientY: number }, scroll: { left: number; top: number }): PanState;
export function panMove(s: PanState, e: { clientX: number; clientY: number }): { state: PanState; left: number; top: number };
export function shouldPan(tool: Tool, e: { button: number; pointerType: string }): boolean; // hand+primary button, or middle button; never touch
```

The View popover gains kit `Segmented` controls "Scroll: Vertical / Horizontal / One page" and "Spreads: Off / Two pages / Two pages, cover alone" and a `Toggle` "Hand tool". In one-page mode, next/previous move by row, and wheel past the end of a page moves to the neighbouring row. With the hand tool on, the pages get `user-select: none` and a grab cursor; a press that never exceeds `DRAG_SLOP` is left alone so clicks still reach links. The popover changes prefs through the `onChange` it already receives, so `App.tsx` is not touched here; the `Shift+H` key is added in Task 12.

- [ ] **Step 1: Failing tests** for `pan.ts`: a 3 px move is not dragging and returns the starting scroll; a move of (−50, −20) from scroll (100, 200) returns left 150, top 220 and `dragging: true`; `shouldPan("select", {button:0})` false, `("hand", {button:0})` true, `("select", {button:1})` true, any `pointerType: "touch"` false.
- [ ] **Step 2:** Run — fail. **Step 3:** Implement `pan.ts`, wire pointer events with pointer capture, and add the controls.
- [ ] **Step 4:** Gates plus the existing browser suite (the browser tests for modes, spreads and the hand tool are written in Task 12, to keep this task at five files). Clean up disk. Commit `reader: add scroll modes, spreads and the hand tool`.

### Task 11: Link targets and link layer

**Files:** Create `src/view/links.ts`, `test/links.test.ts`, `src/view/LinkLayer.tsx`. Modify `src/view/PageView.tsx`, `src/pdf.ts`.

**Produces:**

```ts
// pdf.ts: PdfPage gains
getAnnotations(): Promise<PdfAnnotation[]>;
export interface PdfAnnotation { subtype: string; rect: [number, number, number, number]; url?: string; unsafeUrl?: string; dest?: unknown; action?: string }
// links.ts
export type LinkTarget =
  | { kind: "dest"; dest: unknown }                       // explicit array or named string, resolved by the caller
  | { kind: "action"; action: "next" | "prev" | "first" | "last" }
  | { kind: "url"; url: string }                          // http or https only, normalised
  | { kind: "mail"; address: string };
export interface PageLink { rect: [number, number, number, number]; target: LinkTarget; title: string }
export const MAX_URL = 2048;
export function safeUrl(raw: unknown): LinkTarget | null;
export function linksOf(annotations: readonly PdfAnnotation[]): PageLink[];
// LinkLayer.tsx
export function LinkLayer(p: { links: PageLink[]; toBox(rect: [number,number,number,number]): { left: number; top: number; width: number; height: number }; onLink(t: LinkTarget): void }): JSX.Element;
// PageViewProps gains: onLink?(t: LinkTarget): void   (no link layer is drawn until Task 12 passes it)
```

`safeUrl` reads `unsafeUrl ?? url`, strips ASCII control characters and surrounding whitespace, parses with `new URL`, and accepts only `http:`, `https:` (→ `url`) and `mailto:` (→ `mail`, address without query). `linksOf` keeps `subtype === "Link"` entries with a finite, non-empty rect and a target; named actions map `NextPage`, `PrevPage`, `FirstPage`, `LastPage`. Each link renders as a kit-styled `<a role="link" tabindex="0">` with the URL or "Go to page" as `title`; Enter and click both call `onLink`. `toBox` comes from the pdf.js viewport (`convertToViewportRectangle`), so rotation is handled.

- [ ] **Step 1: Failing tests** (Review Focus 4):

```ts
it.each(["javascript:alert(1)", "JavaScript:alert(1)", "  javascript:alert(1)", "java\tscript:alert(1)", "\u0001javascript:alert(1)",
  "data:text/html,x", "file:///etc/passwd", "vbscript:x", "blob:https://a/b", "", "not a url", 42, null, "https://" + "a".repeat(3000)])
  ("rejects %s", (u) => expect(safeUrl(u)).toBeNull());
it("accepts and normalises http(s)", () => expect(safeUrl("  HTTPS://Example.com/a b ")).toEqual({ kind: "url", url: "https://example.com/a%20b" }));
it("mailto becomes an address", () => expect(safeUrl("mailto:a@b.co?subject=x")).toEqual({ kind: "mail", address: "a@b.co" }));
it("linksOf keeps only usable links", () => {
  const out = linksOf([
    { subtype: "Link", rect: [10,10,60,30], unsafeUrl: "https://example.com/a" },
    { subtype: "Link", rect: [10,40,60,60], dest: [{ num: 5, gen: 0 }, { name: "XYZ" }, 0, 700, null] },
    { subtype: "Link", rect: [10,70,60,90], action: "NextPage" },
    { subtype: "Link", rect: [10,100,60,120], unsafeUrl: "javascript:alert(1)" },
    { subtype: "Link", rect: [5,5,5,5], unsafeUrl: "https://example.com/zero" },
    { subtype: "Text", rect: [0,0,10,10] } ]);
  expect(out.map(l => l.target.kind)).toEqual(["url", "dest", "action"]);
});
```

- [ ] **Step 2:** Run — fail. **Step 3:** Implement; `PageView` fetches annotations once per page per `gen` and renders `LinkLayer` above the text layer. **Step 4:** Gates. Commit `reader: add a safe link layer`.

### Task 12: Follow links; browser tests for links and modes (browser)

**Files:** Modify `src/App.tsx`, `src/view/PageScroller.tsx`, `src/keys.ts`, `src/styles.css`, `test/render.browser.cjs`.

**Behaviour:** New `CommandId` `toggleHand` (`Shift+H`, `view: "page"`). `PageScrollerProps` gains `onLink(t: LinkTarget): void`. In `App.tsx`: `dest` → resolve with the same `getDestination` / `getPageIndex` path the outline uses, then `handle.scrollToPage(page, pos)`; an unresolvable destination toasts "That link's target is missing"; `action` → the matching command; `url` → `mini.intents.send({ intent: "open.url", data: { url } })`, and if that rejects, copy the URL and toast "Link copied"; `mail` → copy the address and toast "Address copied".

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** Browser tests on `viewer-fixture.pdf`: clicking the page-3 link makes page 3 current; clicking the `https` link records exactly one `open.url` intent with `https://example.com/a` in the mock shell; no element exists over the `javascript:` link's rectangle; with spreads "Two pages" in a 1300 px pane, p1 and p2 share a row (same `top`); in a 600 px pane they do not; in one-page mode exactly one row is mounted; with the hand tool on, dragging 100 px scrolls by 100 px and selects no text, and a plain click on the page-3 link still navigates; `Shift+H` toggles the hand tool; rotate right makes p1's box wider than tall, its text layer still selects "Alpha", and its links still sit over their text.
- [ ] **Step 3:** Gates plus browser. Clean up disk. Commit `reader: follow links and test view modes`.

### Task 13: Page-text matching

**Files:** Create `src/view/find.ts`, `test/find.test.ts`.

**Produces:**

```ts
export interface FindOptions { matchCase: boolean; wholeWord: boolean }
export interface PageItems { strs: string[]; eol: boolean[] }   // pdf.js text items in order, skipping items whose str is undefined
export interface ItemRange { item: number; start: number; end: number }  // offsets into strs[item]
export interface PageMatch { ordinal: number; ranges: ItemRange[]; snippet: string }
export const SNIPPET_PAD = 40;
export function findInItems(items: PageItems, query: string, opts: FindOptions): PageMatch[];
```

Items are joined with nothing between them, plus one space after an item whose `eol` is true. Unless `matchCase`, both sides are folded with the `fold` already exported from `reading/queries.ts`; folding can change lengths, so keep a per-character map back to (item, offset). The query's own leading and trailing whitespace is trimmed and inner runs collapse to one space. Matching is literal (no `RegExp` built from the query). Matches do not overlap. `wholeWord` requires a non-letter, non-digit (Unicode) or the text edge on both sides.

- [ ] **Step 1: Failing tests:**

```ts
const it1 = { strs: ["The Needle in a ", "hay", "stack. NEEDLE again; kneedle no"], eol: [false, false, false] };
it("is case-insensitive by default", () => expect(findInItems(it1, "needle", { matchCase: false, wholeWord: false })).toHaveLength(3));
it("matches case", () => expect(findInItems(it1, "Needle", { matchCase: true, wholeWord: false })).toHaveLength(1));
it("whole words only", () => expect(findInItems(it1, "needle", { matchCase: false, wholeWord: true })).toHaveLength(2));
it("spans items", () => expect(findInItems(it1, "haystack", { matchCase: false, wholeWord: false })[0].ranges)
  .toEqual([{ item: 1, start: 0, end: 3 }, { item: 2, start: 0, end: 5 }]));
it("joins lines with a space", () => expect(findInItems({ strs: ["end of", "line"], eol: [true, false] }, "of line", { matchCase: false, wholeWord: false })).toHaveLength(1));
it("folds diacritics and maps offsets back", () => expect(findInItems({ strs: ["Café crème"], eol: [false] }, "creme", { matchCase: false, wholeWord: false })[0].ranges)
  .toEqual([{ item: 0, start: 5, end: 10 }]));
it("treats special characters literally and never throws", () => {            // Review Focus 5
  expect(findInItems({ strs: ["x a.b*(c y axb"], eol: [false] }, "a.b*(c", { matchCase: false, wholeWord: false })).toHaveLength(1);
  for (const q of ["", "   ", "\\", "[", "(?"]) expect(() => findInItems(it1, q, { matchCase: false, wholeWord: false })).not.toThrow();
  expect(findInItems(it1, "   ", { matchCase: false, wholeWord: false })).toEqual([]);
});
it("ordinals count from 0 and matches do not overlap", () => expect(findInItems({ strs: ["aaaa"], eol: [false] }, "aa", { matchCase: false, wholeWord: false }).map(m => m.ordinal)).toEqual([0, 1]));
```

- [ ] **Step 2:** Run — fail. **Step 3:** Implement. **Step 4:** Gates. Commit `reader: add page-text matching for find`.

### Task 14: Find highlights on the page

**Files:** Create `src/view/MarksLayer.tsx`. Modify `src/view/PageView.tsx`, `src/session.ts`, `src/reading/extract.ts`, `test/session.test.ts`.

**Produces:**

```ts
// session.ts
export interface PageHit { page: number; ordinal: number; snippet: string }
export const MAX_PAGE_HITS = 500;
// ReaderSession gains:
findInPages(query: string, opts: FindOptions): { hits: PageHit[]; searched: number; total: number; truncated: boolean };
// MarksLayer.tsx
export interface MarkRect { x: number; y: number; w: number; h: number; current: boolean }   // fractions of the page box
export function MarksLayer(p: { rects: MarkRect[] }): JSX.Element;
export function rectsFor(textDivs: readonly HTMLElement[], ranges: readonly ItemRange[], pageEl: HTMLElement): Omit<MarkRect, "current">[];
// PageViewProps gains: find: { query: string; opts: FindOptions; current: number | null } | null
```

`extract.ts` already calls `getTextContent()` per page; alongside what it builds, it records that page's `PageItems` (items with `str !== undefined`, `eol` from `hasEOL`), and the session keeps them per page for the open document and drops them on close. `findInPages` runs `findInItems` over the pages recorded so far; `searched` is how many pages that is and `total` the page count. `PageView` runs `findInItems` on its own rendered text layer's strings (`textContentItemsStr`, aligned one-to-one with `textDivs`), so ordinals agree with the session's by construction; `rectsFor` builds a DOM `Range` per `ItemRange` and converts `getClientRects()` to fractions of `pageEl`'s box. Marks are aria-hidden; the count goes to the existing live region.

- [ ] **Step 1: Failing session tests:** after extraction of a three-page synthetic document with "needle" once on pages 1 and 3, `findInPages("needle", …)` returns two hits with pages `[1, 3]`, `searched: 3`, `total: 3`; called before any page is extracted it returns no hits and `searched: 0`; after `close()` it returns no hits; a document with 600 matches returns 500 hits and `truncated: true`.
- [ ] **Step 2:** Run — fail. **Step 3:** Implement. **Step 4:** Gates. Commit `reader: mark find hits on the page`.

### Task 15: Find UI in page view (browser)

**Files:** Modify `src/App.tsx`, `src/Chrome.tsx`, `src/view/PageScroller.tsx`, `src/styles.css`, `test/render.browser.cjs`.

**Behaviour:** `PageScrollerProps` gains `find` (passed to each `PageView`, with `current` set only on the hit's page). In page view the find bar and Results tab use `session.findInPages`; in reading view they keep the reading-model search. The find popover gains two kit toggles, "Match case" and "Whole words" (kept in App state, not saved). Stepping to a hit scrolls its page into view, then centres the current mark once that page's text layer exists. While `searched < total` the bar shows "Searching n of N pages" and re-runs as pages arrive (at most every 250 ms). Mark colours come from kit tokens and are checked in light, dark and sepia, and under forced colours they use `Highlight` / `HighlightText`.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** Browser tests on `viewer-fixture.pdf`: find "needle" reports 3; a mark rectangle on p1 overlaps the bounding box of the text-layer span containing "needle" by at least 80 % of the mark's area; Enter twice makes page 3 current and exactly one mark has the current style; after zoom to 200 % the overlap assertion still holds; switching to reading view still highlights there (existing test unchanged).
- [ ] **Step 3:** Gates plus browser. Clean up disk. Commit `reader: show find results on the page`.

### Task 16: Thumbnails (browser)

**Files:** Create `src/view/Thumbnails.tsx`. Modify `src/Chrome.tsx`, `src/App.tsx`, `src/styles.css`, `test/render.browser.cjs`.

**Produces:** `Thumbnails(p: { doc: PdfDocument; pages: number; current: number; labels: string[] | null; rotation: Rotation; queue: RenderQueue; gen: number; onPick(page: number): void })`. Sidebar tab type becomes `"outline" | "pages" | "results"`, tab label "Pages".

Thumbnails are 120 CSS px wide, drawn through the shared `RenderQueue` at `THUMB_PRIORITY + distance from current`, only for items an `IntersectionObserver` reports near the sidebar viewport; at most 120 painted thumbnails are kept (furthest from the current page are released first). The list is a `role="listbox"` with roving focus (kit `rovingNext`); arrow keys move, Enter and click pick, the current page has `aria-selected="true"` and is scrolled into view when the tab opens. Thumbnails take the same theme filter as pages.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** Browser tests: opening the Pages tab on `viewer-fixture.pdf` paints a canvas for page 1 whose centre pixel region is not blank; p2's thumbnail is wider than tall; clicking thumbnail 3 makes page 3 current and selected; ArrowDown then Enter from thumbnail 1 goes to page 2; on `long-fixture.pdf` scrolled to the end of the list, painted thumbnails number at most 120.
- [ ] **Step 3:** Gates plus browser. Clean up disk. Commit `reader: add page thumbnails`.

### Task 17: Properties, save a copy, shortcuts sheet

Three sub-tasks, each its own commit and approval stop.

**17a — Properties. Files:** Create `src/view/docinfo.ts`, `test/docinfo.test.ts`, `src/Properties.tsx`. Modify `src/App.tsx`, `src/Chrome.tsx`.

```ts
export function paperName(wPt: number, hPt: number): { name: string | null; orientation: "portrait" | "landscape" | "square"; mm: { w: number; h: number } };
export function parsePdfDate(s: unknown): Date | null;     // "D:YYYYMMDDHHmmSS+HH'mm'" and shorter forms
export function formatBytes(n: number): string;            // 1536 → "1.5 KB"
```

Tests: `paperName(595.28, 841.89)` → `{ name: "A4", orientation: "portrait", mm: { w: 210, h: 297 } }`; `(612, 792)` → Letter portrait; `(792, 612)` → Letter landscape; `(612, 1008)` → Legal; `(841.89, 1190.55)` → A3; `(419.53, 595.28)` → A5; `(500, 500)` → `name: null`, `square`; tolerance 2 pt. `parsePdfDate("D:20240229103000+05'30'")` equals `new Date("2024-02-29T10:30:00+05:30")`; `"D:2024"` → 1 Jan 2024 UTC; `"garbage"`, `""`, `42` → `null`. The sheet is a kit `Sheet` with a definition list of the fields in the spec's section 7; an absent value shows "—". In `Chrome.tsx` the More menu gains "Properties" (`onProperties`) and "Save a copy" (`onSaveCopy?`, shown only when the prop is passed, which happens in 17b). Commit `reader: add document properties`.

**17b — Save a copy. Files:** Create `src/view/save.ts`, `test/save.test.ts`. Modify `src/pdf.ts`, `src/session.ts`, `src/App.tsx`.

```ts
// pdf.ts: PdfDocument gains getData(): Promise<Uint8Array>
// session.ts: ReaderSession gains bytes(): Promise<Uint8Array>   (doc.getData(); rejects if no document is open)
export function copyName(name: string): string;
export function saveCopy(bytes: Uint8Array, name: string): void;   // Blob application/pdf → <a download> click → revoke after 60 s
```

Tests: `copyName("report.pdf")` → `"report.pdf"`; `"notes"` → `"notes.pdf"`; `"a/b\\c.PDF"` → `"c.PDF"`; `""` and `"  "` → `"document.pdf"`; a 300-character name is cut to 200 characters keeping `.pdf`. `saveCopy` (happy-dom) creates one anchor with `download` set and a `blob:` href and clicks it. `App.tsx` passes `onSaveCopy`; while `bytes()` is pending a toast shows "Preparing copy…" with Cancel (cancel ignores the result); failure toasts "Could not save a copy". Follow the blob-download pattern in `apps/agent/src/ui/export.ts`. Commit `reader: add save a copy`.

**17c — Shortcuts sheet. Files:** Create `src/Shortcuts.tsx`. Modify `src/keys.ts`, `src/App.tsx`, `src/styles.css`, `test/keys.test.ts`.

New `CommandId`s `shortcuts` (`?`), `properties` (`Mod+I`) and `saveCopy` (no key). Add to `test/keys.test.ts` explicit assertions for every key added so far: `Shift+R` → `rotateRight`, `0` → `zoomReset`, `Shift+H` → `toggleHand`, `Mod+I` → `properties`, `?` → `shortcuts`, and plain `r` and `h` still → `toggleView` and `toggleHdr`. `Shortcuts` renders `BINDINGS` grouped by `group`, each row the `label` and its keys as kit `Kbd`, showing ⌘ on macOS and Ctrl elsewhere via the kit's platform helper. Tests: every `CommandId` appears in `BINDINGS` exactly once; every binding has a non-empty label; rendering the sheet shows one row per binding that has keys. Commit `reader: add a shortcuts sheet`.

### Task 18: Presentation (browser)

**Files:** Create `src/view/Presentation.tsx`. Modify `src/App.tsx`, `src/keys.ts`, `src/styles.css`, `test/render.browser.cjs`.

**Behaviour:** `CommandId` `present` (`Shift+P`, `view: "page"`); More menu "Present". While presenting, App hides the bar and sidebar and renders `Presentation`, which wraps the same `PageScroller` with `viewOf(..., presenting = true)` on a dark backdrop. Keys while presenting: →, ↓, Space, PageDown, Enter and click go forward; ←, ↑, Shift+Space, PageUp go back; Home and End; Esc exits and restores the page the presenter reached. A page indicator "3 / 12" and an "Exit" button are visible, and fade (opacity only) after 2.5 s without pointer movement, never while focused; no fade under reduced motion. On entry, if `document.fullscreenEnabled` is true call `requestFullscreen()` on the root and exit presenting on `fullscreenchange` out; otherwise fill the pane.

- [ ] **Step 1:** Implement. (Task 2's test already pins that only Escape reaches the key table while presenting.)
- [ ] **Step 2:** Browser tests: `Shift+P` hides the toolbar and shows one page fitted inside the pane; → advances; Esc restores the toolbar on the page reached; with `document.fullscreenEnabled` false, nothing throws.
- [ ] **Step 3:** Gates plus browser. Clean up disk. Commit `reader: add presentation mode`.

### Task 19: Print

Two sub-tasks, each its own commit and approval stop.

**19a — host check and print engine. Files:** Create `src/view/print.ts`, `test/print.test.ts`. Modify `src/styles.css`. (Steps 1–3, engine part.)
**19b — print dialog. Files:** Create `src/view/PrintDialog.tsx`. Modify `src/App.tsx`, `src/Chrome.tsx`, `src/keys.ts`, `src/styles.css`. (Step 3, dialog part: More menu "Print", the dialog, the `print` command.)

```ts
export type PrintChoice = { kind: "all" } | { kind: "current" } | { kind: "range"; text: string };
export const PRINT_DPI = 150, PRINT_WARN_PAGES = 100, PRINT_CHECK_MS = 1500;
export function parseRange(text: string, pages: number): { from: number; to: number } | null;
export function pagesFor(choice: PrintChoice, current: number, pages: number): number[] | null;
export function printPages(doc: PdfDocument, pages: number[], rotation: Rotation,
  o: { onProgress(done: number, total: number): void; cancelled(): boolean }): Promise<"printed" | "cancelled" | "unavailable">;
```

- [ ] **Step 1 — host check (throwaway, never committed):** in a scratch build, wire a button to `window.print()` and to log `beforeprint` / `afterprint`. Run it (a) in Chrome under the e2e harness with the real sandbox attributes, and (b) **ask the owner** to open the Reader in the desktop app, press the button, and press Ctrl/⌘P and Ctrl/⌘I, and say what happened. Record both outcomes in the task report. Delete the scratch build and its output.
- [ ] **Step 2: Failing tests:** `parseRange("3-7", 10)` → `{from:3,to:7}`; `"5"` → `{5,5}`; `" 2 – 4 "` (en dash, spaces) → `{2,4}`; `"7-3"`, `"0-2"`, `"3-11"`, `"abc"`, `""` → `null`. `pagesFor({kind:"all"}, 2, 4)` → `[1,2,3,4]`; `current` → `[2]`; range `"2-3"` → `[2,3]`; bad range → `null`.
- [ ] **Step 3:** Implement. `printPages` renders each page at `PRINT_DPI` (through `outputScale` so the canvas cap holds) into a blob-URL `<img>` inside a `.print-root` appended to `body`; screen CSS hides `.print-root`, `@media print` hides everything else and sets `@page { margin: 0 }` with one image per sheet. It listens for `beforeprint`, calls `window.print()`, and returns `"unavailable"` if `beforeprint` has not fired `PRINT_CHECK_MS` after the call returns. It always removes `.print-root` and revokes the URLs, including on cancel, on error, and when the document changes (Review Focus 2). `PrintDialog` (kit `Dialog`): radio "All pages / Current page / Pages", a range field with an inline error, a warning line above `PRINT_WARN_PAGES` pages, progress "Preparing page n of N" with Cancel. On `"unavailable"`: "Printing isn't available here. Save a copy and print it from another app." with a "Save a copy" button. `CommandId` `print` (`Mod+P`) — omitted from `BINDINGS` if Step 1 showed the shell keeps that key; likewise `properties`.
- [ ] **Step 4:** Gates after each sub-task. Clean up disk. Commits `reader: add the print engine` and `reader: add the print dialog`. The outcome of Step 1(b) is carried into Task 20, which files the change request if print is blocked in the desktop webview.

### Task 20: Docs, end-to-end and budget

**Files:** Modify `README.md` (the Reader's), `tools/e2e/reader.e2e.mjs`, `docs/CHANGE_REQUESTS.md`.

- [ ] **Step 1:** Update the Reader README: features, the full keyboard list (generated by reading `BINDINGS`), the limits section (remove the limits this work lifted; add the fullscreen and print notes and the find-count note), and the file map for `src/view/`. Append to `docs/CHANGE_REQUESTS.md`, in that file's existing format: a request that app frames may be granted `fullscreen` (cite `ui/shell/src/frame/AppFrame.tsx:393`); and, only if Task 19's host check found print blocked in the desktop webview, a request for a host print path.
- [ ] **Step 2:** Before running the e2e, read `tools/e2e/lib.mjs` to see how the dev host binary is found. If it needs a cargo build, point `CARGO_TARGET_DIR` at the main checkout's existing `target/` so the worktree does not grow a second multi-gigabyte build; if no existing build is available, stop and ask the owner before building.
- [ ] **Step 3:** Extend `tools/e2e/reader.e2e.mjs` (packed app, real CSP and sandbox): link click produces an `open.url` hand-off; Save a copy triggers a download whose bytes start with `%PDF`; presentation enters and exits; print reaches either the dialog or the "isn't available here" message without an uncaught error; no CSP violation is logged during the run.
- [ ] **Step 4:** Run the gates, the browser suite, `node tools/e2e/reader.e2e.mjs`, `node tools/binary-budget.mjs` (Reader package under 2 MiB; report the before and after sizes) and `node tools/third-party-notices.mjs` (unchanged).
- [ ] **Step 5:** Final disk cleanup: remove `apps/reader/dist`, every `*.minipkg` and screenshot folder this plan produced, and any temp directories the e2e created; report `du -sh` of the worktree before and after. Leave `node_modules` and the worktree itself for the owner to decide at merge time. Commit `reader: document the viewer core and extend the e2e`.
