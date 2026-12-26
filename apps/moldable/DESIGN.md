# Moldable — UI design spec

## 1. Mental model + first run
- Everything is an **object**: run a script, get an object, look at it.
- Every object has **views** (tabs); Raw and Meta always exist.
- No view answers your question? **Write a small view**. It is saved as a tool and appears wherever it matches.

First run: Play, pre-filled script (orders array), dismissible non-modal card above it, one thing at a time:
1. "Open an example view" (the page's one primary button): a ready `defineView` takes the script's place and runs, so a chart is open after one press. A script of the person's own stays under More, Earlier scripts.
2. "Now make it yours": change one word in the script, Run and inspect, and the chart follows.
3. "That view is yours. It is kept in Tools."
- Beside it: `Load sample notebook` (one click: 3 linked pages, 2 examples), `Skip`.

## 2. Information architecture
- Nav (kit `Tabs`, in order): Play `zap`, Notebook `book`, Examples `check`, Code `folder`, Tools `puzzle`; trailing `IconButton` `search` opens Spotter.
- **Inspector is not a nav item**: a dock shared by all surfaces, collapsed until first inspect.
- **Spotter**: modal `Dialog`, top-centred, max 560px.
- **Debugger**: inline, replaces the failing script's result strip.

Breakpoints (container width):

|Width|Nav|Inspector dock|
|---|---|---|
|<640|icon + label, icons only (`aria-label` + tooltip) under 520|full layer over surface, `Back` button, one pane|
|640–1023|icon + label|bottom 45%, resizable, 2 panes|
|≥1024|icon + label|right 56%, resizable, 3+ panes|

## 3. Surfaces

|Surface|Regions|Primary|Secondary|Empty copy|Error copy|
|---|---|---|---|---|---|
|Play|editor; result strip|Run|Run and inspect; More: Run and print, Clear result|"Write a script, then press Run."|"Script stopped: {message}. Line {n}."|
|Inspector|breadcrumb; panes|activate item|Close pane (Alt+W); pane More: Keep this pane open (Alt+P), Close other panes; view tabs fold after 5 into "More views"|"Run something and inspect it to see it here."|"This view failed. Showing Raw instead."|
|Notebook|page list + search (2+ pages); page; backlinks (only when a page links here)|New page|Add text/script/example, Run page; page More: Duplicate page, Copy as markdown, Keep in Notes, Import markdown…, Delete page; snippet More: Move up/down, Duplicate, Delete snippet (then Undo)|"No pages yet. Create one or load the sample."|"Page '{name}' does not exist. Create it?"|
|Notebook in a team|two groups in the page list: Only you, Shared with {team}; "{name} is writing here" on a snippet's edge; Discuss (Mini's own discussion, once it can be opened)|New page|New shared page; own page More: Share a copy…; shared page More: Keep my own copy, Copy as markdown, Keep in Notes, Remove for everyone…|"Nothing shared yet."|"The shared pages could not be opened." + Try again; "{name} removed “{page}”" + Keep a copy (the message takes the keyboard, not a button); a link to a page that is not here: "That page is no longer shared"; "Line {n} of snippet {n} looks like a secret, so this page cannot be shared."|
|Pinned results (shared page)|under a snippet, newest first: who, when, "for an older version of this snippet", "waiting for a connection"; the newest open, the others folded; still drawings, a chart with its table|Pin this result… (under a result of the script as it is now), then Replace my pin…|Compare with mine / Hide mine (once the reader has a result); own pin: Remove my pin|nothing is shown|"Pinned results, and how the page ran for others, could not be opened." + Try again; "Row {n} looks like a secret, so this result cannot be pinned."|
|How it ran (shared page)|a quiet line at the top: "Ran for Kim", "Snippet 3 failed for Sam: {first line of the error}", with several people "Failed for Sam. Ran for Kim and Lee"; when, "for an older version", "waiting for a connection"; folded inside, each person's own line|Share how it ran… (beside what came of one's own Run page, until a script changes)|Go to snippet {n}; own line: Remove how it ran for me|nothing is shown|"Pinned results, and how the page ran for others, could not be opened." + Try again; "The error of snippet {n} looks like it holds a secret, so this cannot be shared."|
|Question (shared page)|what is asked; the answer in a field or a list; "Last changed by Kim, 5 min ago. Scripts read the answer as budget."|Save the answer (once something was typed), then Undo|Add snippet: Question for the team… (a dialog: Question, The answer is, Name in scripts); snippet More: Move up/down, Change the question… (the same dialog, filled in: Save the question, then Undo), Delete question|"No answer yet"|"This question asks for a number, like 1200 or 3.5."; "{name} answered this first, so your answer, “{answer}”, was not kept."; "{name} changed or answered this question first, so your change was not saved. It is now …"; in the dialog: "The answer there now, {answer}, does not fit this question any more. Saving takes it off.", "{n} snippets on this page read the answer as {name}. Saving does not change them, so write {new name} there afterwards."; "Scripts do not get this answer. {why}"; under a result: "Made with an older answer: “{question}” was {n} when this ran, and it is {n} now. …"|
|Changed since you last looked (shared page)|a quiet line at the top: "Priya changed 2 snippets and added 1 since Monday. 1 was removed."; opened: "Changed by Priya" on each snippet (a press shows before and after by line, "+" and "−"), "Added by Priya", the removed ones with their words|Show changes / Hide changes, Mark as seen|Go to snippet {n}; Put this back (then Undo), not for a viewer; Show the newest (when it changed again meanwhile)|nothing is shown|"{name} changed this snippet again, so nothing was put back."; "Line {n} looks like a secret, so it was not put back."; "It was too long to keep on this device as you last saw it."|
|Examples|toolbar; list (status, name, time, depends on); detail|Run all|Row icons: Run, Inspect result (once passed); Failed only (once something failed)|"No examples yet" + Open Notebook|"{n} failed. First: {name} — {message}."|
|Code|`Segmented` Files/Outline/Imports/History; symbol search; content|Inspect file (with a file open)|More: Size map, Copy path, Open in Play|"No workspace folder yet" + Set up a folder|"Could not read {path}."|
|Tools|list (switch, title, applies to); editor; preview|New view (templates in its menu) while empty, then Save|editor More: Duplicate, Delete view|"No views yet. Start from a template."|"View turned off after an error: {message}."|
|Tools in a team|two groups in the list: Only you, Shared with {team} (name, who shared it, "newer version" or "you have a copy"); a shared view to read: about, script with wrapped lines, Discuss|Add a copy, then Open my copy, or Update my copy when there is a newer version|own view More: Share with {team}…, Stop sharing…; own view after a change: Share the new version…|"Nothing shared yet."|"The shared views could not be opened." + Try again; "Line {n} looks like a secret, so this cannot be shared."; "That view is no longer shared"|
|A view used together|a shared view opened in the place of its script: a line, things to press with who chose them, one field, a drawing|Open together (needs a copy that is on)|Show the script; author and who looks after the team: Clear what the team put in…; in the share dialog: Use it together; in the own view: a try that only its author sees|"Nothing here yet."|"What the team put in this view could not be opened." + Try again; "You are offline. Your changes wait for a connection."; "“{words}” did not reach the team: someone changed the same thing first, or it was refused."; "You can see this, but not change it. Your access is view only."|
|Spotter|input; grouped results|open result|Mod+Enter inspects|"Search pages, examples, views, files, actions."|"No matches."|
|Debugger|message; frames; locals; source with marked line|Inspect local|More: Copy error, Inspect error (Run is the toolbar's)|—|"Stopped after {n} steps. The script may loop forever."|

## 4. Inspector detail
- Pane min 320px, default 400px, last flexes. One horizontal scroller, scroll-snap; newest pane scrolled into view.
- Activating an item in pane N replaces all unpinned panes right of N with one new pane. Max 8 panes; oldest unpinned drops.
- Breadcrumb: one button per pane; overflow collapses the middle into a `Popover` menu.
- Panes scroll vertically; tab row sticky, scrolls horizontally.
- Tab order: custom views (priority desc, then title A–Z), Raw, Meta.
- Default tab: first custom view, else Table for a list of records, else Raw. A manual choice is remembered per object type and wins.
- Lists: 200 rows, then "Show more".
- Keyboard: view is one tab stop; arrows move inside; Enter inspects and moves focus to the new pane.

## 5. Keyboard

|Keys|Action|
|---|---|
|Mod+K|Spotter (only when focus is inside the app)|
|Mod+Enter|Run|
|Mod+Shift+Enter|Run and inspect|
|Mod+P|Run and print (result inline)|
|Alt+1…5|Switch surface|
|Alt+Left/Right|Previous/next pane|
|Alt+W, Alt+P|Close pane, keep the pane open (pin; in the pane's More)|
|F6, Shift+F6|Cycle regions: nav, surface, dock|
|Esc|Close Spotter/popover; else leave editor|
|Arrows, Home, End|Move within tabs, lists, trees, tables|
|Enter, Space|Activate, toggle|

- Focus order = DOM = visual: nav, toolbar, content, breadcrumb, panes.
- Roving tabindex in composites. No single-letter shortcuts.
- Editor: Tab indents; Esc then Tab leaves (in `aria-description`).

## 6. Accessibility contract
- Nav, view tabs: `tablist/tab/tabpanel`.
- Panes: `region`, label "{name}, pane {i} of {n}".
- List view, page list, debugger frames: `listbox/option`; current source line `aria-current`.
- Tree view, file tree: `tree/treeitem` with `aria-expanded`, `aria-level`.
- Table view, examples: native `table`; sort headers are buttons with `aria-sort`.
- Raw: `treegrid` (name, value, type).
- Spotter: `combobox` + grouped `listbox`, `aria-activedescendant`, result count announced.
- Run result: `role="status"` ("Done in 12 ms."); errors `role="alert"`.
- Focus restore: overlays return to opener; closed pane → left neighbour; deleted row → next row; Run keeps focus in editor.
- Reduced motion (kit `data-motion`): no transitions or smooth scroll.
- Colour never alone: statuses show icon + word; graph nodes have text labels, selection a 2px ring, edge kinds differ by dash.
- Text ≥4.5:1, marks ≥3:1; `--focus-ring` always visible; targets ≥28px.
- graph, treemap, bars: `Chart|Table` `Segmented`; Table is the same data, inspectable (graph: from, to, kind; treemap: path, size; bars: label, value). SVG `role="img"` with one-line summary.

## 7. Visual language
- Compact: rows `--row`, text `--fs-sm`, metadata `--fs-meta`; code and values `--mono`.
- Focused pane `--raised` + 2px `--accent` top edge; others `--ground`; dividers `--hair`.
- Selected `--sel`; hover `--hover`.
- Kit `Pill`: pass `--ok-ink`/`--ok-wash`, fail `--danger-ink`/`--danger-wash`, running `--progress-ink`/`--progress-wash`, not run `--muted`.
- Graph: node `--fill`, stroke `--hair3`, label `--ink`, edge `--muted`, selected `--accent`. Bars/treemap: `--accent`, values in text.
- Error line: `--danger-wash` + `warn` icon.
- Motion: pane entry, dock open only; `--dur-fast` (≤150ms).

## 8. Copy
Say object, view, tool, example, page; never phlow, gtView.
- "Run"
- "Run and inspect" — tooltip "Open the result as an object you can explore"
- "Run and print" (in Play's More)
- "New view"
- "A view is a custom tab for a kind of object."
- "Run all examples"
- "Keep this pane open" (pin)
- "Search everything" (Spotter)

## 9. Build order (`apps/moldable/src/ui/`)
1. `App.tsx` — nav, breakpoints, shortcuts, dock state.
2. `ViewHost.tsx` — one ViewSpec; `{spec, onInspect(value)}`; Chart/Table switch.
3. `BasicViews.tsx` — text, code, list, table, tree.
4. `ChartViews.tsx` — graph, bars, treemap SVG + `toTable(spec)`.
5. `Pane.tsx` — tabs, default-tab rule, pin/close; `{object, views, pinned, focused}`.
6. `Inspector.tsx` — pane stack, breadcrumb.
7. `Editor.tsx` — textarea; `{value, onChange, errorLine}`.
8. `ResultStrip.tsx` — live region, printed value.
9. `Debugger.tsx` — `{error, onInspect}`.
10. `Playground.tsx`
11. `Coach.tsx`
12. `Notebook.tsx`
13. `Examples.tsx`
14. `Tools.tsx` — preview via `ViewHost`.
15. `Coder.tsx` — imports reuse graph view.
16. `Spotter.tsx` — `{sources, onOpen, onInspect}`.
17. `Pins.tsx`, `PinResult.tsx` — results pinned to a shared page, and the copy before it goes; drawn by `StillView.tsx`.
18. `PageRuns.tsx` — how a shared page ran for people, and what goes before it is told.
19. `PageNews.tsx` — what teammates changed on a shared page since this person last looked.
20. `QuestionView.tsx`, `AskTeam.tsx` — a question on a page with its answer, and the dialog that adds or changes one.
