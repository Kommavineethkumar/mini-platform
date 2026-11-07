# Notes: maturity research

Scope: `apps/notes` (the Notes app: plain-text notes in `storage.kv`, pinned notes in the sidebar and as a widget).
Researched 2026-11-07. Read-only: no code, config or test was changed, and the test suites were not run.
Priority: **P0** blocks daily use or loses work. **P1** expected by users of the category. **P2** delight.

## 1. Current state

### 1.1 Surface
- `apps/notes/manifest.json`: id `dev.mini.notes` 1.0.0, category `productivity`. One view `main` (pane default; full-page and sidebar-panel also allowed). Roles: desktop and server.
- Actions: `notes.create.v1` (local), `notes.list.v1` (none), `notes.search.v1` (none), `notes.update.v1` (local), `notes.delete.v1` (destructive, asks by default), `notes.widget.pinned.v1` (none).
- Widget "Pinned notes" in sizes s, m, l.
- Intents: `share.url` and `share.text` (create a note from a mapped template), and `create.note`.
- Capabilities: `storage.kv`, `shell.sidebar`. Setting: `sort` (recent or title). No other settings.

### 1.2 What works today

| Area | Behaviour | Where |
| --- | --- | --- |
| Model | one `note:<id>` key per note: id, text, pinned, createdAt, updatedAt | `src/core.ts`, `src/worker.ts` (`kv`) |
| Title and preview | first non-empty line with Markdown markers stripped, up to 80 characters; preview is the next text | `src/core.ts` (`titleOf`, `previewOf`) |
| Sorting | pinned first, then recent or title (`sort` setting, live) | `src/core.ts` (`sortNotes`), `src/App.tsx` |
| Search | every word must match in title or text; title hits rank first; pinned gets a bonus; snippet around the match | `src/core.ts` (`searchNotes`, `snippetFor`) |
| Autosave | edits save 700 ms after typing; flushed on hide, context change and pagehide; Cmd+S saves now | `src/App.tsx` (`onInput`, `flush`, `onHide`) |
| Search debounce | 160 ms before `notes.search.v1` is called | `src/App.tsx` |
| Keys | Cmd+N new note; Cmd+S save | `src/App.tsx` (key handler) |
| Delete | confirm dialog; permanent; toast "Note deleted" | `src/App.tsx`, `src/worker.ts` |
| Copy | copies the note text | `src/App.tsx` (`copyText`) |
| Pinning | pin changes republish the sidebar (`shell.sidebar` `set`) | `src/worker.ts` (`publishPinned`) |
| Sidebar | pinned notes, up to 50, newest first, with an Unpin action | `src/core.ts` (`sidebarEntries`), `src/App.tsx` |
| Widget | "Pinned notes" list with open targets that deep-link to a note | `src/core.ts` (`pinnedWidget`) |
| Share intents | Save to Notes from a shared URL or text; a template keeps title, URL and excerpt | `manifest.json` `intents` |
| One code path | the UI calls the same actions as the agent, through `mini.typed` | `src/api.ts` |
| Limits | 200,000 characters per note; list limit 500; search limit 200 | `src/core.ts` |

### 1.3 Gaps confirmed in code
- The editor is a plain `<textarea>` (`src/App.tsx` line 243). There is no Markdown rendering, no checkboxes, no links.
- Delete is permanent (`notes.delete.v1`, `src/worker.ts`). No trash, no undo beyond the toast.
- `notes.list.v1` and `notes.search.v1` read every note: `kv.all` lists keys and then does one `get` per note (`src/worker.ts`). That is N+1 host calls per list or search, and a search runs on each debounced keystroke.
- No tags, folders, smart folders, links or backlinks, attachments, locking, export or import.
- Nothing can start a new note from outside Notes except the share and `create.note` intents. The shell palette has no contribution point in CONTRACT (grep finds none).
- No keyboard navigation of the list; no Escape to clear search.
- The sidebar shows only pinned notes.

### 1.4 Tests (not run for this research)
- 19 cases in 4 files: `test/core.test.ts` (67 lines), `test/worker.test.ts` (72), `test/widgets.test.ts` (43), `test/sidebar.test.ts` (39). They use `test/fake-ctx.ts` (27 lines).
- No test covers `src/App.tsx` (autosave timing, search debounce, delete flow).

## 2. Mature references

| Product | What makes it feel mature (2025-26) | Source |
| --- | --- | --- |
| Obsidian | Plain Markdown files kept locally; links and backlinks; graph view; canvas; a large plugin system; end-to-end encrypted sync; publish to the web | [obsidian.md](https://obsidian.md/) |
| Apple Notes | Tags; smart folders; checklists; pinned notes; locked notes; Quick Note; search; attachments; document scanning; Math Notes; sharing and collaboration | [support.apple.com](https://support.apple.com/guide/notes/welcome/mac) |
| Bear | Markdown with tables, footnotes and math; nested tags with rename; search and replace, including inside attachments; encryption and app lock; wiki links and backlinks; a web clipper; callouts; widgets, Siri and Shortcuts; an x-callback URL API; migration from Evernote, Apple Notes and Obsidian | [FAQ](https://bear.app/faq/) |
| Craft | Documents made of blocks; tasks inside documents with a Tasks view; collections that work as databases; publish and share; MCP and API integrations; AI writing | [craft.do](https://www.craft.do/) |

What makes these feel mature:
- Text is portable: Markdown or files the person can open elsewhere. Obsidian's files are the strongest case.
- Checklists and tasks are first-class (Apple Notes, Craft, Bear).
- Organisation is layered: tags, folders or smart folders, links and backlinks.
- Capture is instant from anywhere (Apple Notes Quick Note; Bear's URL scheme and widgets).
- Deletion is recoverable; locking exists for sensitive notes.

Interaction details worth matching:
- A new note has focus at once, and the first line is the title with no separate field (Mini already does this).
- Save is invisible while typing and visible on failure: a small saved or error state, not a dialog.
- Search is as-you-type, shows a snippet, and clears with Escape.
- Pinned notes stay at the top of every list and of the sidebar, and unpin from the same menu.
- Copy, share and export sit one step away from the note, not in a settings page.

## 3. Original Mini and Aside equivalents

Neither the original Mini nor Aside has a Notes app. The nearest equivalents are:

| Feature | Original Mini (README, PARITY H9) | Aside (ASIDE_PARITY, docs) | Mini today |
| --- | --- | --- | --- |
| Personal notes | "Besides your notes": `memory.md` read into every prompt; `remember` and `forget`; `recall` of past tasks; memory history; retention 30 or 90 days, or forever | memory with review and retention controls (memory help page, as summarised in ASIDE_PARITY) | a notes app, separate from agent memory (memory missing) |
| Task files | task folder with a file list and previews | task detail page lists files and previews (tasks help) | none in Notes |
| Share to notes | not in original | share and intents not documented | `share.url` and `share.text` intents |

So for Notes, the parity target is the category (Obsidian, Apple Notes, Bear, Craft) and the agent memory feature (G7 in the agent file), not a Mini or Aside notes feature.

## 4. Gap list

| # | Gap | Why it matters | Pri | Size | Acceptance criterion | Host or contract dependency |
| --- | --- | --- | --- | --- | --- | --- |
| G1 | Delete is permanent | One slip loses a note; category expects a trash | P1 | M | Delete moves a note to "Recently deleted" for 30 days; Restore brings back text and pin state; a purge runs at open; agent deletes keep the destructive ask | kv only |
| G2 | No Markdown preview or checklists | Users expect headings, lists, links and tick boxes (Apple Notes, Bear, Craft) | P1 | M | A preview renders headings, lists, links and `- [ ]` boxes; ticking a box edits the text through `notes.update.v1`; links open in the Browser via the `open.url` intent | none; reuse the approach of `apps/agent/src/ui/markdown.tsx` (copy, not import) |
| G3 | Every list and search reads every note | Slow at a few hundred notes; a search runs on each debounced keystroke | P1 | S | With 2,000 notes, `notes.list` and `notes.search` make at most two kv calls (one index read, one value read when needed) and return within 100 ms in a worker test | none; keep a `notes.index` key of summaries, updated on every write |
| G4 | No tags | Category expectation (Apple Notes, Bear); a second axis beside pins | P1 | M | `#tag` in text is parsed; the list filters by tag; `notes.list.v1` accepts `tag`; tags are listed with counts | none |
| G5 | No quick capture from outside Notes | Capture should not need a window switch (Apple Notes Quick Note; Bear) | P1 | S-M | A palette command, hotkey or Dashboard widget button opens a new note with focus | core: shell palette has no app contribution point (CONTRACT silent); the Dashboard widget item action works now |
| G6 | No export or import | Lock-in concern; Obsidian and Bear migrations | P1 | M | "Export all" writes one `.md` file per note into a folder the person picks; "Import folder" creates notes from `.md` files; export then import keeps the text byte for byte | `host.fs` write outside the app folder (install review) or `share.file` (base64, 2 MB limit) |
| G7 | No links between notes or backlinks | Core of Obsidian and Bear | P2 | M | `[[title]]` links open the note; each note lists notes that link to it | none |
| G8 | No attachments or images | Expected by Apple Notes and Bear | P2 | L | An image pasted into a note is stored and shown in preview | Blob storage (kv value sizes); decision needed |
| G9 | No locking or encryption | Sensitive notes (Apple Notes, Bear) | P2 | M | A locked note needs a passphrase or biometric unlock to read | vault cap; decision (PARITY decision 9) |
| G10 | No smart folders or saved searches | Organisation at scale | P2 | M | A saved search with tags and words lists matches and updates live | `notes.list` with filters |
| G11 | Sidebar shows pinned notes only | A recent-notes list is expected | P2 | S | Sidebar shows pinned notes, then the five most recent | shell.sidebar (already used) |
| G12 | No keyboard list navigation or search focus | Keyboard users | P2 | S | Cmd+F focuses search; Escape clears it; Up and Down move through the list | none |
| G13 | Checklists and tasks not shared with the Team board | Duplicate task lists | P2 | M | A `- [ ]` line can be sent to the Team board with `create.task` | `create.task` intent exists (CONTRACT 3.8) |
| G14 | Agent cannot see a note except by pasting | "Ask about this note" needs a path | P2 | S | A note button "Ask the agent" sends the note as a text attachment via `ask.agent` | `ask.agent` intent exists |

No P0 gap was found in Notes. Autosave flushes on hide, context change and pagehide (`src/App.tsx`), which the editor app lacks. The top items are P1.

## 5. Quick wins (each under a day)
1. Undo toast after delete: keep the last deleted note in memory for 10 s with a Restore button (G1, interim).
2. Single index key `notes.index` for list and search (G3); the largest cost reduction for the least code.
3. Cmd+F to focus search, Escape to clear, Up and Down to move through the list (G12).
4. "Ask the agent about this note" through the `ask.agent` intent (G14).
5. Export one note as `.md` through the `share.file` intent, base64 under 2 MB (G6, part).
6. Show word count and last-edited time in list rows (no contract change).
7. Tick boxes for `- [ ]` lines in the plain text: a click on the leading box edits the line (G2, first step without preview).
8. Tag parsing and a tag filter in the list, client side only, before any index change (G4, first step).

## 6. Open questions for the owner
1. Format: stay plain text, or add Markdown preview and checklists (G2)? This decides export and share too.
2. Storage: keep one kv key per note, or write real Markdown files into the workspace so other tools can open them (Obsidian's model)?
3. Scope: personal notes only, or shared notes through the portal or the Team board?
4. Delete (G1): is a 30-day "Recently deleted" wanted, or is permanent delete with confirm the intent?
5. Quick capture (G5): a palette command, a global hotkey (PARITY lists a palette hotkey as P1), or a Dashboard widget? Palette contributions need a contract decision.
6. Encryption (G9): notes stay plaintext in `storage.kv` (PARITY decision 9), or some notes lock?
7. Relation to agent memory: keep separate, or let memory entries appear as notes the person can edit?
