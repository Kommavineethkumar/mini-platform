# Reader viewer core — design

Date: 2026-11-23. Branch: `worktree-reader-viewer-core`. Status: awaiting approval.

Piece 1 of three in the Reader upgrade. Piece 2 is marking up (highlights, notes,
bookmarks, drawing, forms, saving into the workspace). Piece 3 is reading extras
(themes, figures in reading view, read-aloud, study tools, OCR) plus new features.
Each piece gets its own design and branch.

## Intent

The Mini Reader (`apps/reader`) was ported from a prototype built on the stock
pdf.js viewer (`~/Downloads/pdfjs_clone`). The port kept the reading view, review
and agent actions but dropped most of what makes a PDF viewer a PDF viewer: you
cannot click a link, see thumbnails, rotate a scan, view two pages side by side,
see where a find hit sits on the page, present, print or save a copy. This piece
brings those back, built on our own page view rather than pdf.js's viewer, so the
look stays Mini's and every part is ours to test.

The owner chose to hand-build on pdf.js core (approach B below) and asked that
every platform shortcoming gets a proper workaround rather than a silent gap.

## Goals

1. Page view reaches viewer parity with the prototype for: thumbnails, links,
   rotation, scroll modes, spreads, zoom modes, hand tool, on-page find
   highlights, document properties, presentation, print, save a copy, and a
   shortcuts sheet.
2. Fix the known page-view fault: zoom is computed from page 1's width, so
   documents with mixed page sizes lay out wrong (`PageList.tsx:72`).
3. Every feature the sandbox blocks has a visible fallback and a filed change
   request. Nothing fails silently.
4. Each feature has unit tests for its logic and a real-browser test against a
   real PDF.
5. The Reader stays inside its package budget with no new vendored code.

## Non-goals

- Annotations, forms, notes, bookmarks, writing to the workspace (piece 2).
- Themes beyond today's, study tools, OCR, read-aloud, research panel (piece 3).
- Bundled standard fonts and cMaps. Some CJK and non-embedded fonts keep falling
  back. Revisit with a measured size once pieces 1 and 2 have landed.
- Attachments and optional-content layers panels. Not scheduled; candidates for
  a later piece.
- New agent actions. Existing ones (`reader.goto.v1`, `reader.search.v1`,
  `reader.find.open.v1`, …) keep their ids, inputs and outputs.
- Manifest capability changes. This piece needs none, so no install re-review.

## Anti-goals

- A Reader that looks like stock pdf.js. All chrome uses `@mini/kit` components,
  tokens and icons.
- Any regression in the reading view, review flow, widget or agent actions.
- Jank or memory growth on long documents (the range transport exists so large
  files open fast; the new view must not undo that).
- A help sheet that disagrees with the real shortcuts. The prototype lists R and
  F shortcuts that have no handler.

## Constraints (verified in the repo)

- The app frame is sandboxed without `allow-same-origin` and its `allow` list is
  `clipboard-read; clipboard-write; microphone` (`ui/shell/src/frame/AppFrame.tsx:393`).
  So: opaque origin, no `localStorage`/IndexedDB, no Fullscreen API. The sandbox
  does grant `allow-modals`, `allow-downloads`, `allow-popups`.
- CSP has no `unsafe-eval`; pdf.js runs with `isEvalSupported: false`.
- State lives in `storage.kv`, 1 MiB per value (`crates/mini-caps/src/kv.rs:6`).
- `host.fs` is read-only (`mode: "r"`).
- Package limit 2 MiB; the Reader is about 0.7 MB packed today.
- The vendored `pdf.min.mjs` (4.5.136) already exports `TextLayer`,
  `AnnotationLayer`, `PDFDateString`, `PermissionFlag`. No viewer components
  are vendored and none will be.
- Stack: Preact, strict TypeScript, `@mini/kit`, `@mini/sdk`. Animate only
  opacity and transform. Honour reduced motion and forced colours.
- Existing shortcuts must keep working: `N P [ ] ← → Home End G R T H + - L S
  Esc`, Ctrl/⌘F.

## Approaches

- **A. Vendor pdf.js viewer components** (`pdf_viewer.mjs`). Most features for
  least code, and the editors in piece 2 nearly free. Costs a second vendored
  file, reskinning its CSS, and reverses the vendor README's choice to leave the
  viewer out. Not picked.
- **B. Hand-build on pdf.js core (picked).** No new vendored code, the look is
  fully ours, each part is small and testable. More code to write and maintain,
  and piece 2 will have to wire the annotation editors itself. Picked by the
  owner: we own it, can go beyond the prototype, and can test it thoroughly.
- **C. Port the prototype's full viewer.** Depends on `localStorage`, IndexedDB
  and a service worker, none of which exist in the frame. Ruled out.

## Design

### 1. Structure

`App.tsx` (449 lines) already holds state, prefs, intents, keyboard and find.
The new work goes into a `src/view/` folder with one job per file, and App
shrinks to wiring.

| File | Job |
|---|---|
| `view/layout.ts` | Pure geometry: page sizes + rotation + fit + zoom + scroll mode + spread mode + pane size → page boxes and total extent |
| `view/viewState.ts` | The one owner of view state (page, fit, zoom, rotation, scroll mode, spread mode, tool, presenting) |
| `view/renderQueue.ts` | Render priority, cancellation, canvas budget |
| `view/PageScroller.tsx` | Replaces `PageList.tsx`: virtualised pages, scroll anchoring, zoom and pan gestures |
| `view/PageView.tsx` | One page: canvas, text layer, link layer, marks layer |
| `view/links.ts`, `view/LinkLayer.tsx` | Annotation → link target (pure); the clickable layer |
| `view/find.ts`, `view/MarksLayer.tsx` | Page-text matching (pure); rectangles drawn over the page |
| `view/Thumbnails.tsx` | Sidebar "Pages" tab |
| `view/Presentation.tsx` | Presentation mode |
| `view/print.ts`, `view/save.ts` | Print and save a copy |
| `Properties.tsx`, `Shortcuts.tsx` | Sheets |
| `keys.ts` | The single shortcut table |

`PageList.tsx` is deleted once `PageScroller` replaces it. Only `App.tsx`
imports it (`PageList`, `pageAt`); the reading view and review panel do not.

Before restructuring `App.tsx` and `styles.css`, remove dead code in them and
commit that separately. Dead code here means unused imports, exports, props,
CSS rules and debug logging; nothing that changes behaviour.

### 2. Geometry and zoom

`layout.ts` takes per-page sizes in points and returns CSS boxes. Page sizes are
not all known at open (fetching every page defeats the range transport), so
unknown pages use the nearest known page's size and are corrected as they load.
When a correction moves things, the scroller keeps the current page and the
fraction scrolled into it fixed, so the view does not jump.

Zoom is `fit` × `zoom`. `fit` is a new pref: `width` (the default), `page` or
`actual`. `zoom` is the existing pref and stays a multiplier on top of the fit;
its clamp in `core.ts` widens from 0.5–3 to 0.25–4. A saved pref has no `fit`,
so it reads as `width`, and its `zoom` then means exactly what it means today.
That is why no migration is needed. Prefs live in `storage.kv`, as now.

Ctrl/⌘+wheel and trackpad pinch zoom around the pointer. While zooming, existing
canvases are scaled with a CSS transform; sharp re-render happens once the zoom
settles. Canvas pixel area is capped (lower the device-pixel ratio at high zoom
rather than exceed it) so WebKit does not blank the canvas.

### 3. Scroll modes, spreads, rotation, hand tool

- Scroll modes: vertical (default), horizontal, one page at a time.
- Spreads: none, two-up, two-up with the cover alone. Spreads switch off in
  panes narrower than 640 px (the same breakpoint the reading view uses).
- Rotation: 90° steps, added to each page's own rotation. Saved **per
  document**, because it corrects that file. Scroll mode, spread mode, fit and
  tool are saved as **global prefs**.
- Hand tool: drag to pan; text selection is off while it is on; a click without
  a drag still follows links. Middle-button drag pans in either tool.

Both kinds of saved state go through the existing worker actions as optional
fields (`cleanPrefs` already drops unknown keys and clamps values).

### 4. Links

Our own link layer, not pdf.js's `AnnotationLayer` (that arrives in piece 2 for
forms). `links.ts` turns `page.getAnnotations()` link entries into one of:

| Target | Behaviour |
|---|---|
| Internal destination (explicit or named) | Scroll to the page, and to the position when the destination gives one |
| Named action (next, previous, first, last page) | Navigate |
| `http:` / `https:` URL | Send `open.url` to the Browser app; the URL shows as the link's title |
| `mailto:` | Copy the address, toast "Address copied" |
| Anything else (JavaScript, launch, remote go-to, other schemes) | Not clickable |

The scheme allowlist is the security boundary and is unit-tested.

Contract for piece 2: `LinkLayer` and `links.ts` stay the only path for link
clicks. When pdf.js's `AnnotationLayer` is added for forms and note pop-ups, it
is given the page's annotations with links filtered out, so there is never a
second link path to keep in step.

### 5. Find on the page

Today find searches the reading model and only the reading view shows
highlights. In page view the match must sit where the eye sees it, so page view
searches **page text** (the text items pdf.js gives, as the text layer lays them
out), not the reading model. Each view counts what it shows; the reading view
and the `reader.search.v1` agent action stay on the reading model, unchanged.

- `find.ts`: per page, a folded string plus item offsets; matching returns
  (item, offset) ranges. Uses the same folding as `queries.ts`. Options: match
  case, whole words.
- Rectangles come from the rendered text layer (DOM ranges → client rects →
  page fractions) and are drawn by `MarksLayer`. Storing them as page fractions
  means they survive zoom and rotation, and piece 2's highlights reuse the layer.
- All hits on rendered pages are marked; the current one is emphasised and
  scrolled into view. The count is announced in the existing live region.
- Results arrive page by page as text is extracted, with "searching n of N".

### 6. Thumbnails

A "Pages" tab in the sidebar beside Contents and Results. Thumbnails render
lazily at low priority (one at a time, behind main pages), show the page label,
mark the current page, follow rotation and theme, and are kept in a bounded
cache. Arrow keys move, Enter goes.

### 7. Properties, save a copy, shortcuts

- **Properties** sheet: title, author, subject, keywords, creator, producer,
  created, modified, PDF version, pages, current page size (with a name such as
  A4 and orientation), file size, file name.
- **Save a copy**: blob link with `download`, the pattern already used in
  `apps/agent/src/ui/export.ts`. Ranged documents fetch the rest of the file
  first, with progress and cancel.
- **Shortcuts**: `keys.ts` is one table of key, condition, label and handler.
  The key handler, the shortcuts sheet (`?`) and `aria-keyshortcuts` all read
  it, so they cannot disagree. New keys: `Shift+R` rotate, `Shift+H` hand tool,
  `Shift+P` present, `0` reset zoom, Ctrl/⌘I properties, Ctrl/⌘P print.
  None of these collide with the Reader's existing keys. `docs/CONTRACT.md`
  has no list of keys the shell reserves, so phase 0 checks in the real shell
  that Ctrl/⌘P and Ctrl/⌘I reach the frame. A key the shell keeps for itself
  is dropped from the table; the feature stays reachable from its menu.

### 8. Presentation

One page at a time, fit to the pane, on a dark backdrop, Reader chrome hidden.
←/→, Space, PageUp/PageDown and click move; Esc or a visible button exits;
controls fade after a pause.

*Shortcoming:* the frame cannot go fullscreen. *Workaround:* presentation fills
the pane. The code asks `document.fullscreenEnabled` and uses real fullscreen
when it is true, so it lights up without a Reader change once the shell allows
it. A change request for `fullscreen` on app frames goes in
`docs/CHANGE_REQUESTS.md`.

### 9. Print

Pages are rendered one by one into a print-only container (hidden on screen,
the only thing shown under `@media print`), with progress and cancel, then
`window.print()`, then cleaned up on `afterprint`. A small dialog picks all
pages, the current page or a range, and warns before very large jobs.

*Shortcoming:* nobody has confirmed `window.print()` works from inside the
sandboxed frame in the host webview. *Workaround:* the first step of this part
is a throwaway check on the real host. If it works, ship as described. If it
does not, Print explains that printing is not available here and offers Save a
copy, and a change request for a host print path is filed. Either way this
piece ships; the change request does not hold it up.

### 10. Toolbar and sidebar

```
[≡] [‹] 12 / 340 [›]   [− 110% +▾]   [View ▾]   [Aa]   [⌕]   [⋯]
 │                        │             │                      └ Present · Print · Save a copy
 │                        │             │                        Properties · Keyboard shortcuts
 │                        │             └ Scroll: vertical / horizontal / one page
 │                        │               Spreads: none / two-up / two-up with cover
 │                        │               Rotate left · Rotate right · Hand tool
 │                        └ Fit width · Fit page · Actual size · 50 … 400%
 └ Sidebar tabs: Contents | Pages | Results
```

Existing items in the bar and the More menu stay. Page-view-only controls are
disabled in the reading view.

## Shortcomings and workarounds

| Shortcoming | Workaround in this piece | Follow-up |
|---|---|---|
| No fullscreen in the frame | Pane-filling presentation; uses fullscreen automatically if allowed | Change request to the shell |
| Print unverified in the host webview | Check first; fall back to Save a copy with an explanation | Change request if blocked |
| External links cannot open in the frame | `open.url` to the Browser; scheme allowlist | — |
| Page sizes unknown until loaded | Estimate, correct, keep the scroll anchor | — |
| Canvas size limits at high zoom | Cap pixel area by lowering pixel ratio | — |
| Read-only file access | Save a copy by download | Write access in piece 2 |
| No fonts or cMaps | Unchanged | Measure and decide after piece 2 |

## Testing

- **Unit** (vitest): `layout`, `links`, `find`, `keys`, view-state clamping,
  prefs round-trip.
- **Component**: bar, menus, sheets, thumbnails keyboard, following
  `chrome-shell.test.tsx`.
- **Real browser** (`test/render.browser.cjs`, real Chrome, real pdf.js): new
  synthetic fixtures for mixed page sizes, a rotated page, internal and
  external links, and enough pages for spreads. Assert page box sizes, that a
  find rectangle overlaps its text, that a link click sends the intent, that
  thumbnails paint, and that live canvases stay under the budget on a long
  document.
- **End to end** (`tools/e2e/reader.e2e.mjs`, packed app under the real CSP and
  sandbox): link hand-off, save a copy, presentation, print fallback.
- **Gates each phase**: `pnpm --filter @mini-app/reader typecheck`, `test`,
  `test:browser`; `node tools/binary-budget.mjs` at the end. No linter config
  was found for the Reader; the builder confirms and says so.

## Delivery

Phases of at most five files, each verified and approved before the next:

0. Dead-code cleanup; key table; view-state store (no behaviour change)
1. Geometry and scroller: mixed sizes, fit modes, zoom gestures, rotation
2. Scroll modes, spreads, hand tool
3. Links
4. Find on the page
5. Thumbnails
6. Properties, save a copy, shortcuts sheet
7. Presentation
8. Print (host check first)
9. README, change requests, budget check, end-to-end tests

## Calls I made (correct any of these)

- Own link layer now; pdf.js `AnnotationLayer` waits for piece 2.
- Page view find searches page text; reading view keeps the reading model, so
  the two views can report slightly different counts.
- Rotation is saved per document; the other view settings are global.
- Find options are match case and whole words.
- The new shortcut keys listed in section 7.
- Attachments and layers panels are not in this piece.
- No manifest or agent-action changes in this piece.

## Left to the builder

- Canvas budget numbers, thumbnail size and cache bound, zoom settle delay.
- How to detect at run time that the print dialog did not open.
- Whether the shell already has a pane-maximise command presentation could use.
- Which kit icons fit; missing ones go through a change request, not ad-hoc SVG.
- Exact wording of labels and toasts, following the kit's tone.
