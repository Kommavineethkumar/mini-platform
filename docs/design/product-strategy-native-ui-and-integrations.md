# Product strategy: native UI, accessibility and two integrations (design)

Written 2026-11-11 by the design lane (branch `t3/76b48828`). This is a product and design architecture document: it decides where two outside projects belong in Mini, proposes new apps and Add-ons, and sets the plan for a near-native, accessible, cross-platform interface. It also records the small keyboard and accessibility change that ships with it (§ 9). It does not change a manifest or the contract; every contract change is a numbered change request (RD, CP, NU) for the owner to schedule.

Read with `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (D1-D35), `docs/INTEGRATION.md`, `docs/design/app-kinds.md` (AK1-AK23), `docs/design/mobile-and-cross-platform.md`, `docs/design/onboarding-and-tactile-craft.md` and `developer/ui-guidelines.md`.

What I read for it: those documents; `ui/kit/src/*`, `ui/shell/src` (frame, sidebar, state, styles), `tools/ui-audit.mjs` and `tools/ui-a11y-audit.mjs` (run, § 5.2); the manifests and key sources of Files, Notes, Browser, Team board, Dashboard, Island, Portal, Agent and Recipes; `crates/mini-host/src/personscope.rs` and `crates/mini-caps/src/fs.rs`; `/Users/vineeth-14679/Downloads/pdfjs_clone` (README, `FIXES_LOG.md`, `web/viewer-fast.html` imports, `web/reading-document-model.mjs`, `web/reading-navigation.mjs`, `web/ocr/`, sizes and licence headers); `/Users/vineeth-14679/Documents/Vinny/projects/hourly-capital` (README, `db/schema.ts`, `app/page.tsx`, `app/components/tasks-view.tsx`, `app/api/**`). No web page was fetched for this pass: statements about other platforms that the repository does not already record are marked "not verified".

Three sibling lanes work on the same questions in their own worktrees, and this document is written to line up with them: a Reader prototype (`t3/integrate-pdf-reader`, `apps/reader`), a Capital prototype (`t3/build-capital-mini-app`, `apps/capital`) and the kit and shell polish lane (Lane 2, `t3/agent-bot-studio-polish`). § 2.4, § 3.6 and § 9 say where each should meet this design.

## 0. Decisions at a glance

| Question | Recommendation | The deciding reason |
| --- | --- | --- |
| Where does the PDF reader go? | A new first-party app, **Reader** (`dev.mini.reader`), opened from Files, Browser and Notes through a typed `open.file` intent. Files gets a PDF Quick Look later, as an Add-on that Reader ships into a Files renderer slot (AK21). | Sustained reading is its own job with its own navigation, data and settings; PDF.js is ~2.7 MB of engine that must not ride inside a file manager or a seed app (G1, G6, G8 in § 1.2) |
| What do we take from the clone? | The owner's own reflow engine (`reading-document-model.mjs`), the reading controls, the reading themes and the iOS lessons. Rebuild on an upstream, pinned PDF.js. Do **not** import the parts captured from welib.org | Provenance: the clone's base viewer was captured from a third-party site; Mini is Apache-2.0 and its apps will be publicly downloadable (D14, D35) |
| What blocks Reader today? | `host.fs` reads whole files and refuses anything over **10 MB** (`MAX_READ`, `crates/mini-caps/src/fs.rs`); the clone's own test book is 28 MB. Ranged reads are change request RD2 | Without it Reader cannot open real books |
| Where does hourly-capital go? | A new first-party personal app, **Capital** (`dev.mini.capital`), with presence on the Day sidebar spine, the top bar, the island, the Dashboard and the menu bar. Its task queue runs on Mini's Agent, the personal Team board and external agents over MCP; the hosted queue and the local runner go away | It is a personal ledger with its own loop (plan, close, review); Mini already has the execution half; the shell must not own domain data (D23) |
| How do Capital hours stay private inside an organisation? | Split each record: numbers and categories are "about me" and live in `storage.person`; free text written in an organisation workspace stays in that workspace's local store unless the person marks it as about them. Nothing reaches the portal; sharing is always an explicit copy | `storage.person` already enforces D19 (org-context writes need `aboutMe: true`, no portal endpoint reads it); text can carry the organisation's confidential work, and D19 also forbids that following the person into another organisation |
| Capital's `Cmd/Ctrl+Shift+Space` quick capture? | Do not ship it: it is Voice's default shortcut (`Mod+Shift+Space`, INTEGRATION § Shortcut). Capture is a palette command and a top-bar action; the person may bind a key in Settings (suggested `Mod+Shift+H`, checked for collisions) | Two apps cannot own one chord |
| Liquid Glass and Reflow beyond Reader? | Yes, as platform tokens: material levels (`--mat-*`) and reading tokens (`--read-*`) in `@mini/kit`, with reduced-transparency, contrast and forced-colour fallbacks. No SVG displacement "wobble" | One material system for menus, palette, island, toasts and toolbars over content; readable everywhere |
| Native-feel priorities | Keyboard model parity with native lists and menus (shipped here in part), visible focus that passes WCAG 1.4.11, pointer-adaptive density, safe areas, text size, platform personalities (§ 5) | These are where Mini still reads as a web page |

## 1. How to decide: expand an app, ship an app, an Add-on, a pack, a link or a surface

`app-kinds.md` § 3.1 decides the *kind* of a package (Independence, Ownership and Runtime tests). Product placement needs a step before that: whether to build a package at all, and which existing app's job it belongs to.

### 1.1 The placement ladder

Pick the lowest rung that passes every gate in § 1.2.

| Rung | Placement | Example | Cost |
| --- | --- | --- | --- |
| 0 | A setting or behaviour in an existing app | Notes gets checklists | Lowest: no new package, no new review |
| 1 | A surface of an existing app: widget, status item, sidebar entry, fixed top-bar action, proactive activity (D23) | Files' recent-files widget | Data only; the shell draws it |
| 2 | A pack: data and host-managed artifacts for a host (theme, language, engine, model files) | OCR models for Reader | No Mini JavaScript of its own |
| 3 | An Add-on (`plugin`) in an extension point the host declares (D24, D25) | Reader's Quick Look in Files | Needs the host's point (AK2, AK21) |
| 4 | A link or intent between two independent apps (INTEGRATION) | Reader quotes into Notes | Both apps work alone |
| 5 | A new app: its own views, data and permission review | Reader, Capital | A new owner, a new review, a new place in the Library |
| 6 | Core (shell or host) | Island presenter, layout modes, permissions | Only for cross-cutting chrome and policy |

### 1.2 The gates

| Gate | Question | When the answer is yes |
| --- | --- | --- |
| G1 Job | Does the person do a distinct, repeated job with its own navigation (lists, a detail, history)? | Rung 5 (app); a surface or a setting cannot hold a job |
| G2 Standalone value | Would someone install it alone and get value? (the app-kinds Independence test) | App or service, not Add-on or pack |
| G3 Shape owner | Does one existing app define the shape of what is added? (Ownership test) | Add-on in that app's extension point |
| G4 Data boundary | Is the data owned by someone other than the host app's data owner (the person versus the team, D19)? | Separate package; never an Add-on of the other owner's app |
| G5 Permission delta | Would adding it widen an existing app's grants (Files gaining `net.fetch`, Browser gaining `host.fs`)? | Separate package: a guest never inherits grants, and a trusted app should not grow new ones (app-kinds § 2.5) |
| G6 Size and distribution | Does it add more than ~1 MB or a heavy engine to its host, or to a seed app that stays in the binary (D35: Agent, Browser, Notes; 25 MB binary, 2 MiB per package)? | Separate package or pack, downloaded when used |
| G7 Platform reach | Does it need a capability phones lack (`host.pty`, `host.process`, mobile § 5.1)? | Keep it out of apps meant for phones, or make that part remote-only |
| G8 Isolation and cadence | Would its failures or release rhythm destabilise the host (an engine, a parser of untrusted files)? | Separate package with its own frame and worker |

### 1.3 Anti-patterns

* A new app to get a widget or a toolbar button. Widgets and actions are surfaces of the app that owns the data (rung 1).
* Burying an independent workflow in an existing app to avoid a package (fails G1 and usually G6 and G8).
* An Add-on that wants a screen of its own. That is an install error by design (app-kinds § 3, row 4): split it into an app and an Add-on.
* Two apps writing one store. INTEGRATION rule 7: the owner publishes, the other calls.
* Personal data inside a team app because the team app "already has tasks" (fails G4).

## 2. `pdfjs_clone` → Reader

### 2.1 What the clone is

| Part | Size | Origin and licence | Take it? |
| --- | --- | --- | --- |
| `build/pdf.mjs`, `build/pdf.worker.mjs` (PDF.js core and worker) | 595 KB + 2.1 MB | PDF.js, Apache-2.0 header present; **captured** from welib.org over CDP (README "How it was captured") | Rebuild from an upstream, pinned PDF.js release, so the version, the source and its notices are known |
| `web/viewer.mjs`, `web/viewer.css`, `web/viewer-fast.html` | 662 KB, 118 KB, 357 KB (one inline file with the reflow engine, the glass layers, the themes and the research panel) | Stock PDF.js viewer plus welib's theme code (captured) plus the owner's local enhancements | Port the owner's own enhancements; do not ship the captured viewer or welib's theme code |
| `web/reading-document-model.mjs` | 21 KB | The owner's code, pure (`buildReadingDocumentModel`, `renderReadingDocument`, model version 1) | **Yes**: the heart of Reflow and Academic modes; move it into Reader with unit tests |
| `web/reading-navigation.mjs` | 15 KB | The owner's code, bound to `PDFViewerApplication` and the viewer's DOM | Re-implement on Reader's own state; keep the ideas (chapters, recent locations, back/forward, thumbnails, annotations list) |
| `web/ocr/` (Tesseract.js, core wasm, English data) | 9.4 MB (6.4 MB core, 2.8 MB `eng.traineddata.gz`) | Apache-2.0 (`THIRD_PARTY_LICENSE.md`) | As a pack downloaded on first use (RD7), never in the app package |
| PWA layer (`service-worker.js`, `manifest.webmanifest`, Firebase headers) | small | the owner's | Drop: Mini's host serves and updates packages |
| Research panel (Wikipedia, DuckDuckGo, YouTube) | in `viewer-fast.html` | the owner's | Drop: hand the selection to Browser (`open.url`) or the Agent (`ask.agent`) instead of giving Reader network access |
| Tests (`verify_*.py`, `soak_reflow.py`, `verify_reader_regressions.js`) | small | CDP scripts against a live build | Turn the assertions into vitest fixtures for the document model and Playwright checks in `tools/e2e/` |

What it does well and Mini should keep: page mode that stays on PDF.js's native canvas and text path in the light theme (no always-on filter), Reflow and Academic modes rebuilt from `getTextContent()` (paragraphs, headings by relative size, real page labels, de-hyphenation, running-header removal, code blocks, figures decoded in the worker), adjustable size (14-40 px) and line spacing (1.45, 1.7, 2.0), the "this PDF has no selectable text" state instead of a blank page, reading themes, dismissable reading controls, tap-to-reveal chrome on phones, zoom that pans instead of squeezing, and the iOS lessons (`100dvh`, safe areas, no black gaps between canvases).

### 2.2 Options

| Option | G1 Job | G4 Data | G5 Grants | G6 Size | G8 Isolation | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| A. Expand **Files** with a PDF viewer | fails: Files is a quick, bounded file manager with checkpoints (`files-and-checkpoints.md`: bounded previews, "no native document parser dependencies") | ok | ok | fails: +2.7 MB engine in a 2 MiB-capped package | fails: a parser of untrusted files inside the file manager | No |
| B. Expand **Browser** | fails: reading local books is not browsing | fails: Browser holds history, cookies and the vault | fails: Reader would inherit `host.webview` and `vault` reach | fails: Browser is a seed app (D35) | fails | No. The engines already show web PDFs in tabs (WKWebView on macOS, the Edge viewer in WebView2; WebKitGTK's viewer not verified); Browser hands PDFs to Reader when asked |
| C. An **Add-on** of Files | fails: needs top-level views, which an Add-on cannot have | ok | ok | ok | ok | Only for Quick Look (first page, page count), not for reading |
| D. A new **Reader** app | passes | passes: positions, highlights and preferences are Reader's | passes: read-only `host.fs`, `storage.kv`, no network | passes | passes | Yes |
| **E. D plus intents and a Quick Look Add-on** | passes | passes | passes | passes | passes | **Recommended** |

### 2.3 Recommendation

Ship **Reader** as an app (kind `app`, `dev.mini.reader`), first-party, outside the seed set of D35. Until the CDN of D34 exists it is embedded like the other first-party apps; it should fit the per-package budget once the stock viewer is dropped (estimate: about 1 MB zipped; measure with `node tools/binary-budget.mjs` before it lands). Files, Browser and Notes stay what they are and gain one hand-off each:

| Peer | What it gains | How |
| --- | --- | --- |
| Files | "Open in Reader" on PDFs; later a Quick Look of the first page | sends `open.file`; later `dev.mini.reader.quicklook`, an Add-on in a Files renderer point (needs AK21) |
| Browser | "Open in Reader" for a downloaded PDF | sends `open.file` with the download's path; Reader never fetches URLs itself |
| Notes | Quotes with a link back to the page | Reader sends `create.note {title, text}` whose text carries the quote and a `mini://open?app=dev.mini.reader&view=main&…` link (mobile § 3.2 deep links; on the desktop `POST /api/v1/views/open`). As built, the shell opens such a link when it is pasted into the palette or clicked outside Mini and passes only the params listed for the app in `LINK_PARAMS` (`docs/CONTRACT.md` § 5), which lists none for Reader, so a Reader link with params is refused until Reader is added there |
| Agent | Read the open document, a page range at a time, as untrusted text | Reader actions `reader.text.v1`, `reader.outline.v1`, `reader.search.v1` (side effect `none`, bounded output); "Ask about this page" sends `ask.agent` with a text attachment |

### 2.4 Integration contract and alignment with the Reader prototype

The Reader lane's prototype (`apps/reader` on `t3/integrate-pdf-reader`) already has the right shape: one `main` view in `pane`, `full-page` and `sidebar-panel`, read-only `host.fs` on `${workspace}`, `storage.kv`, a `continue` widget, and actions for library, progress, outline, text, search, citation and reflow. Three changes would align it with this design:

1. **Intent.** It declares a custom `open.pdf`. Prefer one standard `open.file {path, mime?, page?}` with a type filter on the handler (`"types": ["application/pdf"], "extensions": ["pdf"]`), so EPUB, DOCX or image viewers can join later without a new intent each, and the chooser offers only handlers that fit the file (CONTRACT § 3.8 today has `share.file`, and `open.url` with `schemes`). Keep `open.pdf` as an alias for one release (INTEGRATION rule 8). This is RD1.
2. **Widget privacy.** Set `privacy: "private"` on `continue` and give it a `glance` without the title ("Reading · 42%"): a document title can say more than the person wants on a shared screen (app-kinds § 7.4).
3. **Large files.** The prototype will meet the 10 MB `host.fs` cap of § 2.5 on real books.

Data stays where it belongs: the document stays in its folder; Reader keeps only its own records (recent documents, positions, highlights, preferences, a cache of extracted text keyed by content hash) in `storage.kv`, with retention declared (CONTRACT "storage retention"). Reader declares no `net.fetch`.

### 2.5 Blockers in today's contract

| Blocker | Evidence | Change |
| --- | --- | --- |
| Reads over 10 MB fail, and reads are whole-file | `MAX_READ = 10 MiB` and `read_to_end` in `crates/mini-caps/src/fs.rs` | **RD2**: ranged `host.fs/read {offset, length}`, plus an app-token, Range-capable file URL (`GET /api/v1/fs/blob?path=` answering `206` with CORS exposing `Content-Range` and `Accept-Ranges`), so PDF.js loads by range and keeps memory flat. The same grant checks as `read` |
| Files outside the workspace (a PDF in Downloads, a dropped file) | `host.fs` roots are declared at install | **RD3**: a per-file grant from a native open dialog or a drop, kept like an iOS security-scoped bookmark (mobile § 5.1 already plans pickers) |
| PDF.js's worker inside an opaque-origin app frame | App frames are sandboxed without `allow-same-origin` (ARCHITECTURE § Apps); a worker script from the host URL is cross-origin to the frame | **RD0 spike**: load the worker from a `blob:` URL the frame creates (or a `workerPort`), on WKWebView, WebView2 and WebKitGTK; the fallback is PDF.js's main-thread mode, which is slow on big books. Not verified on any of the three yet |
| Untrusted text from PDFs | `reading-document-model.mjs` builds HTML strings and its `escapeHtml` escapes `& < >` but not quotes | Render the model with DOM APIs (`textContent`, `createElement`) or a strict sanitiser; never `innerHTML` of document text. Treat every extracted string as untrusted for the agent too (the same concern as Browser's P0 "page text not flagged for injection" and Agent's P0 "no prompt-injection guard" in `docs/research/apps/README.md`) |
| OCR artifacts are 9.4 MB | `web/ocr/` | **RD7**: a pack whose artifacts the host downloads with `sha256` and `size` (CONTRACT § 3.6), per language |

### 2.6 Keep, rebuild, drop

| Feature | Decision | Notes |
| --- | --- | --- |
| Page mode on native canvas and text layer | Keep | Light theme with no filter, so text stays crisp and selectable |
| Reflow and Academic modes | Keep, move to Reader | Build incrementally around the viewport, not the whole book at once (the clone builds all 306 pages), cache by content hash, resume at the same paragraph |
| Font size and spacing controls | Keep, as kit reading tokens (`--read-size`, `--read-leading`, `--read-measure: 66ch`) | Map Dynamic Type and Android font scale to `--read-size` on phones |
| Nine themes | Reduce to Mini's light and dark plus reading surfaces Sepia, Night (true black) and High contrast | Fewer, tested pairs; contrast checked per theme; under `forced-colors: active` no page filter at all, system colours in Reflow |
| HDR lift | Keep as an opt-in, Reader-only progressive enhancement under `@media (dynamic-range: high)` | Never the default; never on chrome; never the only way to tell states apart |
| Liquid Glass toolbar | Rebuild with kit material tokens (§ 5.8) | Drop the SVG displacement filter (`filter: url(#lg-dist)`): GPU cost and unequal support on WebKitGTK and WebView2 for a barely visible effect |
| Tap-to-reveal chrome | Keep for phones and full-page reading | The hidden toolbar stays reachable by keyboard (focus reveals it) and by screen readers (never `display: none` while reading) |
| Real page labels, recent locations, back and forward | Keep | A pattern other document views can reuse (Editor, Notes) |
| Research panel | Drop | Use Browser and Agent through intents |
| PWA, service worker, Firebase | Drop | Mini serves and updates packages |
| OCR | Pack, explicit | "Make text selectable" runs OCR on request, never on open; progress as an island activity; result cached |

### 2.7 Ideas to borrow platform-wide

| From Reader | Becomes | Used by |
| --- | --- | --- |
| Three-layer glass (backdrop blur and saturate, tint, inset rim) | Material tokens `--mat-thin`, `--mat-regular`, `--mat-chrome` (§ 5.8) | Menus, toasts, palette, island card, sidebar sheet, Reader's toolbar |
| Reading controls and measure | Reading tokens `--read-*` | Notes preview, Browser reader mode, long Agent answers |
| Immersive chrome on phones | A shell pattern for full-page views under 640 px (mobile § 4.1) | Reader, Browser, Notes |
| Location history (back and forward inside a document) | A `history` helper in `@mini/sdk` once a second app needs it | Reader, Editor |
| iOS learnings: `100dvh`, safe areas, canvas sizing gaps | The mobile checklist in § 5.6 | Shell and every app |

### 2.8 Performance, size and mobile

* **Memory.** Range loading (RD2), a small page cache, thumbnails only when the navigator is open, and the worker parked when the view is hidden (developer guidelines: no timers while hidden). Reflow builds the pages near the viewport first.
* **CPU.** OCR and figure decoding run in workers; the island shows progress for anything over a second; Stop is always there.
* **Mobile.** Reflow is the phone reading mode (the reason it was built: canvas text on a 6-inch screen is too small). Reader is a natural phone app: it needs no `host.pty` or `host.process` (G7 passes), and its documents come from the phone's picker (RD3).
* **Size.** No CJK maps or standard fonts in the base package; fetch them with the OCR-style pack mechanism when a document needs them (estimate; measure).

### 2.9 Change requests (Reader)

| ID | Change | Size | Acceptance test |
| --- | --- | --- | --- |
| RD0 | Spike: PDF.js worker in an opaque-origin frame on all three desktop webviews | S | A 300-page PDF renders with the worker on macOS, Windows and Linux; the result is written into this table |
| RD1 | `open.file` standard intent with `types` / `extensions` filters on handlers; `open.pdf` alias for one release | S | Files offers Reader only for `.pdf`; with no handler the chooser says so; an old host ignores the filter |
| RD2 | Ranged `host.fs/read` and a Range-capable, app-token file URL | M | A 300 MB PDF opens; peak memory stays under 200 MB above idle; a read outside the grant is `forbidden`; `206` responses carry `Content-Range` |
| RD3 | Per-file grants from an open dialog or a drop | M | A PDF dropped from Downloads opens; the grant survives restart; revoking it in Settings closes it |
| RD4 | Reader app on upstream PDF.js: page mode, outline, search, positions, light and dark | L | Opens, searches and resumes at the same page after restart; no `net.fetch` declared; PDF.js `isEvalSupported: false` |
| RD5 | Reflow and Academic modes from the owner's document model, DOM-rendered | M | Fixtures from the clone's checks (headings, page labels, code blocks, figures) pass in vitest; no `innerHTML` of document text |
| RD6 | Reading surfaces and controls on kit tokens; forced-colours and reduced-transparency paths | S | Each surface passes 4.5:1 for body text; forced colours removes page filters |
| RD7 | OCR pack (`dev.mini.pack.ocr-eng`, more languages later), explicit "Make text selectable" | M | Nothing downloads until asked; the artifact's `sha256` is checked; a cancelled run leaves no partial text |
| RD8 | Surfaces: private `continue` widget with glance, fixed actions (Reading mode, Text size, Theme), palette commands | S | Presenting hides titles; the glance has no title |
| RD9 | Notes and Agent hand-offs: quote with a link back, "Ask about this page", `reader.text.v1` bounded and marked untrusted | S | A quote in Notes opens Reader at its page; the agent gets at most N KB per call |
| RD10 | Quick Look Add-on in a Files renderer point (after AK21) | M | Files shows the first page and page count with Reader installed, and its normal preview without it |

## 3. `hourly-capital` → Capital

### 3.1 What it is

A private hourly accountability and career-capital system, built as a hosted web app (React Server Components on Cloudflare, D1 through drizzle) with a local runner:

* **Loop.** Plan one outcome for the next hour, classify it into six categories (Learning; Artifact Creation; Opportunity Development; Automation & Leverage; Work & Domain Depth; Reflection & Optimization), mark it as human work, agent work or human oversight, close it with what happened, the evidence, a value score (Lost, Maintenance, Productive, Compounding), focus, energy and interruptions; review the day and seven-day patterns (category, value, output, time of day, interruptions, agent leverage); keep finishable ideas in an opportunity backlog for the next free hour.
* **Execution.** A Codex task inbox (`inbox → queued → running → needs_input → completed | failed | cancelled`, follow-ups resume the same Codex thread). A local runner polls the hosted queue with a hashed `X-Capital-Token` and starts work through the Codex App Server, sandboxed to a projects folder; it can attach a relevance-filtered bundle from Codex, Claude Code, Pi and Hermes histories (off unless `CAPITAL_ALLOW_CONTEXT=1`) and use the Aside Browser skill (off unless `CAPITAL_ALLOW_ASIDE=1`).
* **Principles, worth keeping word for word:** no streaks, no minute-by-minute surveillance, no guilt messages, no single vanity score.

### 3.2 Mapping onto Mini

| Capital | Mini primitive | Change |
| --- | --- | --- |
| Hours, backlog, preferences | Capital's own data: `storage.person` and `storage.kv`, split as in § 3.5 | New app |
| Hosted multi-user database and sign-in | Not needed: the host is local and the person is the only user | Removed |
| Daily timeline | The **Day** sidebar layout: today on a time spine with a Now line (`frame/sidebar/Day.tsx`); Capital adds `shell.sidebar` entries placed by `lastActiveAt`, the current hour `state.active` at the Now line, planned hours under Later | Planned hours need a `plannedAt` field instead of borrowing `snoozedUntil` (CP2) |
| Seven-day analysis | Computed in Capital's worker, shown in its view and its widgets | New app |
| Quick capture shortcut | Palette command and fixed top-bar action; optional person-chosen key | § 3.7 |
| Codex task queue and runner | Mini's Agent (`agent.ask.v1`, `agent.delegate.v1`, run status), the personal Team board's "Run with Agent", external agents over MCP | § 3.6 |
| Context collector over other tools' histories | Not ported: Mini's chats are sealed (D7) and agent memory is designed (D16-D19); attachments are explicit | Removed |
| Aside Browser skill | Mini's Browser agent actions, under Ask mode and D20 | Removed |
| CSV export, JSON backup and restore | Capital actions plus Mini's data export, which covers `app:<id>:*` stores (`personscope.rs`) | New app; an importer for the old backup JSON |

### 3.3 Options

| Option | Verdict | Why |
| --- | --- | --- |
| A. A feature of the shell's Day layout | No | The shell owns chrome, apps own data (D23 surfaces). Day becomes Capital's best *surface* instead (§ 3.4) |
| B. Inside Team board | No | Team board is the team's system of record (D3); hours are personal (G4, D19) |
| C. Dashboard widgets and Island only | No | Close-out, history and review need views (G1); widgets are surfaces of an app that owns the data |
| D. Inside Agent's Tasks view | No | Runs are the agent's record; Capital's ledger is the person's reflection, and many hours have no agent at all |
| E. A generic "Focus" app | No | Focus timers and Do Not Disturb are a service of their own (§ 4); Capital's value is the reflective record |
| **F. A dedicated Capital app with surfaces** | **Yes** | Passes G1 (own loop), G2 (useful alone), G4 (personal data), G7 (works on phones) |

### 3.4 Capital in Mini: views and surfaces

| Surface | What it shows | Rules |
| --- | --- | --- |
| View `main` | Now (plan or close), Today, Review (seven days), Backlog, History, Export | Plain words, no streaks, no scores rolled into one number |
| View `panel` (`sidebar-panel`) | Plan or close the current hour beside any app | The fastest path from the keyboard after the palette |
| Day sidebar spine | Closed hours in their hour slots; the current hour at the Now line; planned hours under Later | Rows are `private`, so Presenting and lock show neutral placeholders |
| Fixed top-bar actions (AK17) | "Plan hour", "Close hour" | Only while Capital is focused (D23) |
| Proactive activity (AK18) | At :55, "Close this hour" with Close and Snooze 10 min | Off until the person turns it on in Capital; `schedule` trigger; priority low; expires after 15 min; Do Not Disturb wins; the band shows glance text only, never the intention |
| Island live activity | "Hour · 18 min left" while an hour runs | Glance only; ended by close |
| Widgets | This hour (top bar, sidebar, Dashboard), Week (Dashboard), Next from backlog (sidebar, Dashboard) | `privacy: "private"`; reflections `secret`; nothing on team dashboards |
| Menu bar or tray (background Mini, D27) | "Hour in progress · 18 min" | Glance, redacted when the OS session is locked |
| Palette | "Plan next hour", "Close this hour", "Add to backlog", "Delegate to Agent" | Searchable by category names |

### 3.5 Privacy inside organisation workspaces (D19)

`storage.person` already does most of what D19 needs: it is local, sealed like every kv value (DP3), readable everywhere, writable from an organisation context only with `aboutMe: true`, usable only by the app itself or its own agent runs, and read by no portal endpoint (`crates/mini-host/src/personscope.rs`). Capital builds on it with one more distinction: **numbers are about the person; free text may be about the organisation.**

| Data | Where | Follows the person into other organisations? | Why |
| --- | --- | --- | --- |
| Hour facets: date, start and end, category, mode, value, focus, energy, interruption count | `storage.person`, written with `aboutMe: true` after a one-time explanation | Yes | They describe the person's time; patterns need every context |
| Hour text (intention, output and evidence, notes, follow-up) written in a local workspace | `storage.person` | Yes | Personal context |
| Hour text written in an organisation workspace | That workspace's `storage.kv`, on this device | No, unless the person marks the entry "about me" | The text can hold the organisation's confidential work; D19 keeps what an organisation taught from following the person |
| Opportunity backlog | The same split | As above | |
| Execution queue (tasks for agents) | The workspace's `storage.kv` | No | It is work in that workspace; external agents act on it under that workspace's rules (§ 3.6) |
| Preferences | `storage.person` | Yes | |

Rules:

* **P1 No portal.** Nothing of Capital's is sent to a portal, audit or analytics. No telemetry (D35 Q6).
* **P2 Sharing is a copy.** "Share to the team board" (`create.task`), "Save week to Notes" (`create.note`) or a share to team memory (D19's explicit step) show a preview and the destination, create a new team-owned record with provenance ("Shared from Capital"), and never link back to the private record.
* **P3 Organisations may block, never read.** In its workspaces an organisation may block the app or turn off proactive alerts (`topbar.proactive`) and sharing; it cannot read, require or report on it. Add an additive manifest field `audience: "person"` (CP6): portal templates may only *suggest* such apps, `orgSettings` is refused, and team dashboard layouts cannot place their widgets.
* **P4 Presentation.** Widgets and rows are `private`; the island, status, menu bar and suggestions get glance text without content; lock and Presenting redact.
* **P5 No surveillance.** Capital never watches apps or windows. At close-out it may *offer* facts from the person's own Activity log ("2 agent runs finished this hour"), and stores them only when the person confirms.
* **P6 Agents read only with intent.** Capital actions that return text are side effect `none` but personal; in an organisation context Mini's agent must not copy their output into team memory or team records without the person's explicit share (D17's quiet saving does not apply to them).
* **P7 Actor tests.** For every Capital action that touches `storage.person`, a test runs it as the user, as Capital itself, as a Mini agent run and as an external agent, and asserts which store it reaches. The Capital prototype's README already notes that a worker invoked by an external agent keeps the external actor, which `storage.person` refuses; this rule turns that into a guarantee instead of a surprise.
* **P8 Retention.** Kept until the person deletes it; Export all, Delete all, and deleting a workspace's text with the workspace.

### 3.6 Execution: from Capital Runner to Mini

| Runner feature | In Mini | Notes |
| --- | --- | --- |
| "Start now" | Delegate to Mini's agent: `agent.ask.v1` or `agent.delegate.v1` with the task text; status from `agent.run.get.v1` and `agent.runs.list.v1` | Runs on the device under the person's mode, rules and approvals (A3); the hour's mode becomes "agent" because the person delegated, not because Mini watched |
| Personal task list for the agent | The personal Team board (`apps/teamboard/src/personal.ts`) and its "Run with Agent" (`handoff.ts`) | Capital sends `create.task` when a backlog idea becomes a commitment; the board stays the owner |
| Codex, Claude Code or Cursor doing the work | External agents connect once (`mini mcp`, request kind `agent_connect`) and pull work: `capital.queue.next.v1` (claim), `capital.queue.update.v1` (status, needs-input question, result summary) | The queue lives in workspace kv, so the external actor can reach it; the ledger stays out of reach (P7). Mini does not start external agents in v1 |
| Runner token, Keychain, HTTPS, polling every five seconds | Not needed: app and agent tokens of the local host | Removed |
| `CAPITAL_PROJECTS_DIR` sandbox | `host.fs` roots and Ask mode | Same intent, enforced by the host |
| Launching Codex App Server automatically | Later, optional: a "Codex bridge" Add-on with a `host.process` allowlist of `codex`, its own review lines and off by default | Only if the owner wants it (Q6) |

### 3.7 The shortcut

Capital's capture key, `Cmd/Ctrl+Shift+Space`, is Voice's default (`Mod+Shift+Space`, INTEGRATION § Shortcut and `@mini/sdk/shortcut`). Capital therefore ships without a global key: capture is the palette command "Plan next hour" and the fixed action, and Settings lets the person bind one (D5's pattern), suggested `Mod+Shift+H`, checked against every registered accelerator before it is saved.

### 3.8 Change requests (Capital)

| ID | Change | Size | Acceptance test |
| --- | --- | --- | --- |
| CP1 | Capital app: views, worker actions, the storage split of § 3.5, retention declarations, CSV and JSON export, an importer for the old `/api/backup` JSON | L | An imported backup shows the same seven-day numbers; an organisation-workspace intention is absent from a local workspace and present again in its own |
| CP2 | Day layout: `plannedAt` on sidebar entries (additive; other layouts ignore it) | S | A planned hour shows under Later with its time; an older shell ignores the field |
| CP3 | Surfaces: widgets, fixed actions, the :55 activity (opt-in), the island live activity, menu bar glance | M | With Do Not Disturb on nothing appears; the band never shows intention text; Presenting redacts |
| CP4 | Execution: Delegate to Agent with live status; `create.task` to the personal Team board | M | A delegated hour shows the run's status and ends with its result summary |
| CP5 | External agents: `capital.queue.next.v1` and `capital.queue.update.v1`; actor tests of P7 | M | An external agent can claim and finish a queued task and cannot read any hour |
| CP6 | Manifest `audience: "person"`: template, `orgSettings` and team-dashboard guards in host and portal | M | A portal template cannot mark Capital `required`; a team layout cannot place its widgets |
| CP7 | Shortcut setting with collision check, palette commands | S | Binding `Mod+Shift+Space` is refused with "used by Voice" |
| CP8 | Weekly review into Notes (explicit) and share-as-copy flows with preview | S | The copy carries provenance and no link back |
| CP9 | Optional Codex bridge Add-on (Q6) | M | Off by default; review lists `host.process: codex`; stopping it ends the Codex process |

## 4. New mini-app and Add-on ideas

Each idea is placed on the ladder of § 1.1. They are candidates; validate each with a small prototype and a data and permission map first.

| Idea | Rung and kind | What it does | Why it compounds | Privacy and limits |
| --- | --- | --- | --- | --- |
| **Reader** | 5, app | § 2 | Files, Browser, Notes and Agent all gain a document hand-off | No network; private widget |
| **Capital** | 5, app | § 3 | Gives the Agent, Team board and Day layout a personal "why" | § 3.5 |
| **Focus** | 5 as a service with surfaces | Focus sessions and quiet hours: one switch that sets Mini's Do Not Disturb, a timer activity in the island, and a `focus.session` link | Capital consumes it (an hour can start a focus session); proactive alerts already honour DND (D23.1) | Local only; never reports who focused |
| **Highlights** | 3, Add-on of Notes | Collects quotes from Reader and Browser into a Notes section with sources | Turns reading into durable notes (Notes stores real Markdown, D2) | Copies with provenance; needs a Notes extension point |
| **Standup** | 3, Add-on of Team board | Drafts a standup from items the person picks: board cards they moved, agent runs they finished, hours they choose to share | The team gets status without anyone tracking anyone | Nothing is included unless picked; posted as a new record |
| **Decisions** | 2, a template pack for Notes plus a Team board field | Decision records (context, options, decision, review date) | Teams get Mini's own D-table habit | Team-owned |
| **Workspace starter templates** | Portal feature (rung 6 for the portal) | An organisation template bundles apps, a team dashboard layout (D4), routines and board columns | One-click team setup on top of D4, D26 and AK22 | Personal apps (`audience: "person"`) can only be suggested |
| **Translate** | 3, Add-on for Reader, Browser and Notes | Translate a selection or a page with the person's model | One model call, three hosts | Sends text only to the configured provider; off for `secret` content |
| **Reading accessibility pack** | 2, theme pack | A dyslexia-friendly reading face (an OFL-licensed one), wider spacing presets, a high-contrast reading surface | Reader, Notes preview and Browser reader mode share it | Data only |
| **Agenda** | 5, app | Calendar read access (CalDAV or a provider, keys in the vault) feeding the Day spine and Capital's "free hour" suggestion | Day becomes a real day; Capital can propose a backlog item when an hour is free | Read-only by default; events stay local |
| **Clipboard history** | 5, app; needs a new `clipboard.watch` capability | Sealed local history with palette search, excluding password fields and vault fills | A native-utility staple (Paste, Raycast) | Off by default; expiry; never on phones where the OS forbids it |

## 5. Near-native UI, accessibility and the cross-platform design system

### 5.1 What "native" means for Mini

1. **Respect the OS.** Accent, font, text size, contrast, motion, transparency and colour scheme come from the system, and Mini's own settings can only add to them.
2. **Keyboard first.** Lists, menus, tabs and dialogs behave like the platform's: arrows, Home and End, typeahead, one Tab stop per composite control, Escape closes, focus returns (developer guidelines "Native feel").
3. **Instant and quiet.** Respond within a frame, animate transform and opacity only, short durations, no layout animation.
4. **Platform personality, one product.** The same components with small platform overlays (§ 5.5), never separate designs.
5. **Measured.** Every rule here has an audit or a test (§ 5.9).

### 5.2 Measured baseline (2026-11-11)

| Check | Result |
| --- | --- |
| `node tools/ui-a11y-audit.mjs` (static heuristics) | 43 findings before this change: unnamed buttons 0, clickable elements without semantics 14, outlines removed without a replacement 4, hard-coded colours in apps 25. After this change: 35; the kit went from 5 to 2 and the shell from 7 to 2 (§ 9) |
| Focus ring (`--focus-ring`: accent at 50 %, 60 % in dark) | With the default blue: about **1.98:1** against white and **2.58:1** against the dark ground, under the 3:1 of WCAG 1.4.11 for a focus indicator. The solid accent gives about 4.0:1 on white. Computed with the WCAG relative-luminance formula |
| `--faint` text | **3.30:1** on white (`#8b8d99`), **3.68:1** on the dark ground (`#6a6c77` on `#0e0f10`): fine for hints and placeholders, not for text that matters (the guidelines already say so; the audit should enforce it) |
| `--muted` text | 6.42:1 on white: passes |
| Keyboard | Menus had arrows but no typeahead; table rows that open something were mouse-only; tabs had no roving Tab stop (Lane 2 adds it) |
| Live regions | The toast stack's polite region was created together with its first toast, which screen readers often miss (fixed, § 9) |
| Mobile readiness | No `viewport-fit=cover`, no safe-area padding in the shell, `vh` in dialogs, menus and the palette, 24-28 px targets everywhere; the mobile design (§ 4 of the mobile document) is not built yet |
| High contrast and forced colours | No `prefers-contrast` or `forced-colors` rules yet in `main`; Lane 2 adds both |

### 5.3 Token architecture

| Layer | Holds | Owner |
| --- | --- | --- |
| Reference | Raw values: greys, accents, the type scale, radii | `tokens.css` |
| Semantic | `--ink`, `--muted`, `--hair*`, `--sel`, `--focus-ring`, meaning colours, materials, reading tokens | `tokens.css` |
| Density | Hit sizes and rows by pointer: `--hit`, `--icon-hit`, `--row`, `--menu-row`, `--field-h`, `--seg-h`, `--field-fs` (fine pointer 24-30 px, coarse 40-48 px; `(pointer: coarse)` or `html[data-pointer="coarse"]`) | Lane 2 added these; the shell adopted them (NU4, § 9.2) |
| Viewport | `--safe-*`, `--dvh`, `--vvh`, `--kb`, `--bottom-inset` | Kit tokens; the shell writes `--kb` and `--vvh` from `visualViewport` (NU5, § 9.2) |
| Platform | `html[data-platform]` and `data-pointer` (Lane 2's `platform.ts`), plus today's `mini-macos`, `mini-windows`, `mini-linux`, `mini-vibrant` | Kit and desktop |
| Person | `data-motion` (exists), contrast (`prefers-contrast` now, an in-app setting later), transparency, text size (`--text-scale`, NU8, shipped § 9.2) | Kit, set by Settings |
| Component | Values private to a part (`--mk-*`, `--onb-*`) | The part |

Rules: apps use semantic tokens only (the audit's hard-coded colour rule enforces it for apps); a component reads density and person tokens instead of media queries of its own; every new token has its light, dark, contrast and forced-colour value in the same change.

### 5.4 Interaction model

| Control | Keyboard | Pointer and touch | State |
| --- | --- | --- | --- |
| Button, icon button | Enter and Space | Press scales to 0.97 in 90 ms, back in 150 ms; none when reduced motion | Shipped |
| Menu | Arrows, Home, End, **typeahead**, Escape, focus back to the opener | Press-drag-release selects (native menus do; not built) | Typeahead shipped here |
| Tabs, segmented control | One Tab stop; arrows, Home, End | Thumb slides; 36-44 px on touch | Lane 2 |
| Table that opens rows | One Tab stop; ArrowUp and ArrowDown, Home, End; Enter or Space opens | Click opens | Shipped here |
| Grid of cards (Library, Dashboard) | One Tab stop; arrows in two dimensions over the cards as laid out, Home and End (Ctrl or ⌘ for the grid's ends), Enter or Space opens; the card's own buttons are its next Tab stops | Long press opens the context menu on touch | Library shipped (NU7, § 9.2; kit `useRovingGrid`); Dashboard next |
| Dialog and sheet | Focus trap, Escape, focus back | Bottom sheet under 560 px on phones | Lane 2 |
| Toasts | Reachable by Tab; Escape dismisses the focused one | Swipe sideways to dismiss | Live region fixed here |
| Sidebar | Arrows; Alt+Arrow to reorder (exists) | Long press (350 ms) to drag; haptic tick (mobile § 4.2) | Mobile NU6 |
| Hover-only controls | Always reachable by focus | Shown when `hover: none` (Launcher, Team board and Browser already do this) | Make it a kit rule |

### 5.5 Platform personalities

| Area | macOS | Windows | Linux | iOS | Android |
| --- | --- | --- | --- | --- | --- |
| Window | Transparent title bar, traffic lights in the shell's bar, vibrancy sidebar (exists) | Keep the native title bar and caption buttons, so Windows 11 Snap Layouts work (custom caption buttons lose them unless the app handles the maximize hit test; not verified here) | Native decorations; client-side when GTK draws them | Full screen, safe areas | Edge to edge, system bars as insets |
| Material | NSVisualEffectView sidebar; CSS blur for floating layers | Opaque or Mica where available (mobile § 2); CSS blur only in floating layers | Opaque: WebKitGTK blur cost and compositor support vary | CSS blur in floating layers | Opaque by default |
| Shortcuts as shown | ⌘ ⌥ ⇧ ⌃ glyphs, no separators | `Ctrl+Shift+K` | `Ctrl+Shift+K` | Hardware keyboard only | Hardware keyboard only |
| Accent | System accent (`AccentColor`, `-apple-system-control-accent`; exists) | System accent where the webview exposes it (not verified for WebView2) | GTK theme accent where exposed (not verified) | System tint | Dynamic colour where exposed (not verified) |
| Text size | Mini setting (NU8); macOS has no global text size for apps | Windows "Text size" (not verified that WebView2 applies it) | GNOME text scaling (not verified) | Dynamic Type mapped to `--fs-body` and `--read-size` (mobile § 4.4) | Font scale mapped the same way |
| Back | ⌘[ in views with history | Alt+Left | Alt+Left | Edge swipe back in stacks | System back and predictive back gesture (not verified per version) |
| High contrast | Increase contrast → `prefers-contrast: more` | Contrast themes → `forced-colors: active` | Desktop high contrast (support in WebKitGTK not verified) | Increase contrast | High-contrast text (not verified) |
| Haptics | None | None | None | `UIImpactFeedbackGenerator` through a bridge message | `navigator.vibrate` or the host bridge |

### 5.6 Responsive shell and mobile

Adopt the mobile design's breakpoints (phone stack under 640 px, tablet 640-1024 px, desktop panes above) and add these shell steps, in order:

1. `viewport-fit=cover` in `ui/shell/index.html`, together with shell padding from `--safe-*` (never one without the other: content would slide under the notch). Done (NU5).
2. `100dvh` with a `100vh` fallback for every full-height surface; a `--kb` keyboard inset from `visualViewport` (mobile § 4.3). Done (NU5): the fallback lives in one token, `--dvh`.
3. The palette as a full-height sheet under 640 px with 44 px options; dialogs and side sheets as bottom sheets (Lane 2 is doing the kit half).
4. A bottom bar and the sheet switcher on phones; the sidebar as a slide-over on tablets (exists as `sidebarSheet` under 800 px).
5. The immersive pattern of § 2.7 for full-page reading and browsing.
6. `tools/shell-shots.mjs` and `tools/ui-audit.mjs` at 390×844 and 820×1180 (mobile M1, M2), with no horizontal scroll at 320 px.

### 5.7 Text size and zoom

The kit's type is in pixels, which browser zoom scales but OS text size does not. Plan: a `--text-scale` multiplier (Settings > General > Text size: 90, 100, 115, 130 %) applied to the type tokens as `calc(13px * var(--text-scale))`, which renders identically at 100 %; fixed heights on text controls become minimum heights so rows grow with the text; on phones the OS size feeds the same variable. Test at 200 % zoom and 130 % text size with no clipped labels (`ui-audit`'s `text-clipped` check). Shipped as NU8 (§ 9.2) for the shell and the kit; app frames follow once a bridge message carries the size.

### 5.8 Materials and motion

| Token | Use | Recipe | Fallbacks |
| --- | --- | --- | --- |
| `--mat-thin` | Menus, toasts | Today's `--float-bg` and `--blur` | `prefers-reduced-transparency`: `--pop` (exists for menus and toasts) |
| `--mat-regular` | Palette, island card, sidebar sheet | Thin plus a stronger tint | The same |
| `--mat-chrome` | Toolbars over content (Reader) | Tint floor high enough that toolbar text keeps 4.5:1 over any page; an inset rim highlight | Opaque `--raised`; forced colours: Canvas with a border |

Motion stays as the guidelines define it (fast 120 ms, base 150 ms, layout 280 ms, entrance 400 ms, one curve). Two additions: the spring curves the onboarding document proposes (`--e-spring-soft`, `--e-spring-snappy`) for sheets and toggles, and a haptic tick on phones for drag start, detents and destructive confirmations.

### 5.9 Verification plan

| Check | Where | Gate |
| --- | --- | --- |
| Static audit | `node tools/ui-a11y-audit.mjs --strict` | CI once the remaining kit and shell findings are fixed or waived in the file with a reason (NU12) |
| Rendered audit | `node tools/ui-audit.mjs` at four desktop sizes, two themes, plus phone and tablet | CI on Linux; manual on macOS and Windows |
| Unit and DOM tests | Every keyboard behaviour has a test (`ui/kit/src/keyboard.test.tsx`, `keys.test.ts`) | Already in `pnpm -r test` |
| Screen readers | VoiceOver (macOS, iOS), Narrator and NVDA (Windows), Orca (Linux), TalkBack (Android): onboarding, palette, a dialog, a menu, a table, toasts | Manual, per release |
| Preferences | Reduced motion, reduced transparency, increased contrast, forced colours, 200 % zoom, 130 % text | Manual, per release; shell-shots variants later |

### 5.10 Change requests (native UI)

| ID | Change | Size | Acceptance test |
| --- | --- | --- | --- |
| NU1 | Focus indicator at 3:1 or more by default (solid accent, or a two-tone ring) | S | Computed contrast at least 3:1 on `--ground`, `--side` and `--raised` in both themes with the default accent; visual sign-off (Q7) |
| NU2 | Increased contrast: `prefers-contrast: more` tokens (Lane 2) and an in-app setting for desktops whose webview does not report the system setting | S | The setting changes hairlines, `--muted` and `--faint` to 4.5:1 |
| NU3 | Forced colours (Lane 2), including controls that replace the outline with a shadow | S | Every focusable kit part shows an outline in forced colours |
| NU4 | Shell adopts the density tokens (sidebar rows, top band, pane headers) | M | No target under 24 px on a fine pointer, none under 40 px on a coarse one (`ui-audit` small-target) |
| NU5 | Safe areas, `viewport-fit=cover`, `dvh`, keyboard inset | S | No content under the notch on an iPhone-sized viewport; the palette sits above the keyboard |
| NU6 | Phone and tablet shell layouts (mobile § 4.1) | L | Mobile M2's checks |
| NU7 | Keyboard model completion: two-dimensional grids for Library and Dashboard cards, Card as a real button where it has no inner controls, Team board keyboard coverage (its research gap) | M | Tab through the Library and the Dashboard with no mouse |
| NU8 | `--text-scale` and a Text size setting; minimum heights on text controls | M | 130 % text with no clipped labels |
| NU9 | Material tokens; the palette, island card and toasts move onto them | S | Reduced transparency makes all of them opaque |
| NU10 | Haptics bridge message for the mobile hosts | S | A drag start ticks on iOS and Android; nothing on desktops |
| NU11 | Platform window rules: native title bar on Windows and Linux, traffic-light inset on macOS (exists), documented in `developer/ui-guidelines.md` | S | Snap Layouts appear on Windows 11 (manual) |
| NU12 | A11y CI gate: `ui-a11y-audit --strict` with in-file waivers | S | CI fails on a new unlabelled button or a removed outline |

## 6. Team collaboration and Portal management

| Topic | Rule |
| --- | --- |
| Personal and team data | Personal data lives in personal stores (`storage.person`, local workspaces); team data in team-owned records (Team board, Notes in a team workspace, team memory). Moving data between them is always an explicit copy with a preview and provenance (P2) |
| Personal apps | `audience: "person"` (CP6): never `required` in templates, no `orgSettings`, no widgets on team layouts. Capital is the first; a Focus service and Clipboard history would be next |
| Reader in teams | Organisations may suggest Reader in templates; a later "share a quote or page as a read-only snapshot" fits the portal's shared snapshots (`portal-realtime-and-gateway.md` § 3) |
| Policy | Organisations get `packs.allow` for model downloads such as OCR (an addition to the AK policy keys) and the existing `apps.allowKinds`, `plugins.*` and `topbar.proactive` |
| Audit | Installs, grants, shares and approvals are audited (PA9); reading and hours are not activity the portal sees |
| Team dashboards | Show only `public` widgets of team apps; the cross-app Team pulse work must exclude personal apps by `audience` |
| Agents in an organisation | External agents act under the organisation's policy in its workspaces; nothing personal is reachable from an external actor (P7) |

## 7. Phased plan

| Phase | Content | Depends on | About |
| --- | --- | --- | --- |
| A (now) | This document; the keyboard change of § 9; Lane 2's kit work merged; RD0 spike; NU1 decision; Reader and Capital prototypes aligned with §§ 2.4 and 3.5 | none | 1 wk |
| B | Reader v1 (RD1-RD6, RD8, RD9); Capital v1 (CP1, CP3, CP4, CP7, CP8); NU4, NU5, NU9 | RD2 for large books | 3-4 wk |
| C | OCR pack (RD7); Capital external agents and `audience` (CP5, CP6); Day `plannedAt` (CP2); Focus service; NU2, NU3, NU7, NU8, NU12 | AK18 for activities (done), AK19 for widgets | 4 wk |
| D | Quick Look Add-on (RD10, needs AK21); phone and tablet shells (NU6, mobile M1-M2); haptics (NU10); team features of § 6; optional Codex bridge (CP9) | AK21, mobile M0 | 6 wk |

## 8. Open questions for the owner

The owner answered all but Q9 on 2026-11-11 (`docs/DECISIONS.md` D36-D38).

1. **Reader's name.** "Reader" next to Browser's "reader mode", or another name? **Resolved (D36):** Reader, `dev.mini.reader`.
2. **Reader distribution before the CDN.** Embed it like the other first-party apps (recommended, if it measures within the package budget), or offer it only from the catalogue? **Resolved (D36):** embedded like the other first-party apps, if it measures within the package budget.
3. **RD2.** Accept ranged `host.fs` reads and a Range-capable app-token file URL? It is the only way to open large books. **Resolved (D36):** yes, ranged reads and `206` streaming, together with RD1's standard `open.file` intent.
4. **Provenance.** Confirm Reader is rebuilt on upstream PDF.js and only the owner's own code is ported from the clone. **Resolved (D36):** upstream Apache-2.0 PDF.js; Reflow ported, Liquid Glass rebuilt on the kit materials.
5. **Capital's name and stance.** Keep "Capital" and the no-streaks, no-score principles as product rules? **Resolved (D37):** both kept.
6. **Codex bridge.** Should Mini ever start an external agent itself (CP9), or only accept agents that connect over MCP? **Resolved (D37):** the built-in Agent and MCP only for now; CP9 is not planned.
7. **Focus ring.** Move to a solid (or two-tone) ring that passes 3:1 by default? It is a visible change to every control. **Resolved (D38):** solid; shipped as NU1 (§ 9.1).
8. **`audience: "person"`.** Accept the manifest field and its portal guards? **Resolved (D37):** accepted for Capital (CP6).
9. **Text size.** Add a Text size setting and the `--text-scale` migration? *Built on request as NU8 (§ 9.2), kept per device; not yet recorded in `docs/DECISIONS.md`.*
10. **Windows title bar.** Confirm native title bars on Windows and Linux (Snap Layouts) rather than a custom bar like macOS's. **Resolved (D38):** native on Windows and Linux, the transparent traffic-light bar on macOS; shipped as NU11 (§ 9.1).

## 9. What this change implements

Scoped to keyboard behaviour so it does not overlap Lane 2, which is doing density, focus rings, forced colours, contrast, small-screen dialogs, the Tabs and Segmented keyboard model, Field descriptions and Sheet semantics in the same files (coordinated by message on 2026-11-11).

| File | Change |
| --- | --- |
| `ui/kit/src/keys.ts` (new) | Pure helpers: `typeaheadChar`, `matchTypeahead` (case- and accent-insensitive, cycles on a repeated letter, keeps the current item while a longer query matches), `createTypeahead` (500 ms buffer), `listStep` (ArrowUp, ArrowDown, Home, End, optional wrap). Exported from `@mini/kit` |
| `ui/kit/src/components.tsx` | `useFocusScope` menus: typeahead over enabled `[role=menuitem]` items (skips `disabled` and `aria-disabled`, leaves fields inside a menu alone, resets on arrow keys). `Table`: rows that open something are one Tab stop with ArrowUp, ArrowDown, Home and End, Enter or Space opens, keys inside a cell's own control stay with it; optional `label` for the table. `Scrim`: `aria-hidden` |
| `ui/kit/src/keyboard.css` (new) | The focused table row's inset ring and selection tint |
| `ui/kit/src/toasts.tsx` | The polite live region stays mounted while empty, so the first toast is announced; it is unnamed (no landmark) while empty |
| `ui/shell/src/frame/{Palette,Launcher,Island,Frame}.tsx`, `frame/voice/IslandHost.tsx` | `aria-hidden` on the five click-to-dismiss scrims; each overlay already closes on Escape |
| `ui/shell/src/styles.css` | The lightbox image used an undefined `var(--bg)`; it now uses `--ground` |
| `tools/ui-a11y-audit.mjs` | The clickable-semantics rule accepts `aria-hidden="true"` surfaces (scrims, decorative ticks), whose keyboard path is elsewhere |
| `ui/kit/src/keys.test.ts`, `ui/kit/src/keyboard.test.tsx` (new) | 21 tests: typeahead and stepping as pure functions; menus, table rows, the toast region and the scrim in a DOM |

Results: `pnpm -r test` passes in all 20 packages (296 files, 3,470 tests, kit 94 of them); `pnpm --filter @mini/kit typecheck` and `pnpm --filter @mini/shell typecheck` pass; the static audit goes from 43 to 35 findings. Remaining kit and shell findings: `Card` with `onClick` (NU7), the menu item's accent background that the audit does not count as a focus replacement (a false positive), the Library's click-catching span around a toggle, and `.onb-step:focus` (a programmatically focused step container).

### 9.1 NU1, NU9 and NU11 (after D38, 2026-11-11)

| Change | Where | Result |
| --- | --- | --- |
| NU1 focus ring | `ui/kit/src/tokens.css` | `--focus-ring` is the accent itself (also for `AccentColor` and `-apple-system-control-accent`), drawn 2 px; fields use a 2 px ring instead of a 50 % tint. Against `--ground`, `--side` and `--raised`: light 4.02, 3.59, 4.02 (was 1.98, 1.90, 1.98); dark 5.26, 5.43, 5.01 (was 2.58, 2.59, 2.54); WebKit's system blue in dark 4.78, 4.93, 4.55. Where relative colours work with the accent the engine uses (checked in a macOS 27 WKWebView), the ring's OKLab lightness is capped at .59 in light and floored at .6 in dark, which lifts pink, orange, yellow, green and graphite from 1.4-2.9:1 to 3.45-4.13:1 on `--side` and holds every sRGB accent at 3:1 or more |
| NU3 foundation | `tokens.css` | Forced colours: the ring is `Highlight`, and `:focus-visible` and fields get a real outline, since forced colours remove shadows |
| NU9 materials | `tokens.css`; `ui/shell/src/frame/native.css` (palette), `ui/shell/src/styles.css` (island card) | `--mat-thin` (menus, toasts), `--mat-regular` (palette, island card), `--mat-chrome` (toolbars), each with a `-filter` and a shared `--mat-rim`; `--float-bg` and `--menu-bg` follow `--mat-thin`. One token-level fallback replaces the per-component ones: `html[data-transparency="reduced"]`, `prefers-reduced-transparency`, `prefers-contrast: more`, `forced-colors` and missing `backdrop-filter` all give solid surfaces with no blur or rim |
| NU11 title bars | `crates/mini-desktop/src/titlebar.rs` (main and pop-out windows), `ui/shell/src/frame/Frame.tsx`, `styles.css`, `voice/IslandHost.tsx` | Decorations stay on everywhere; macOS keeps its transparent, full-size, untitled bar. The top band's 80 px rail inset and the island's safe left apply on macOS only (the same change as Lane 2's, so the two merge) |
| Focus fixes in the shell | `ui/shell/src/frame/intents.css`, `sidebar.css`, `styles.css` | The intent chooser's rows and the top bar's status items had `box-shadow: var(--focus-ring)`, a colour where a shadow belongs, so they showed no focus at all; now 2 px outlines. The sidebar's 70 % ring and the mode chip's 3 px tint use the solid ring |
| Tests | `ui/kit/src/tokens.test.ts`, `contrast.test.ts`, `ui/shell/src/frame/titlebar.ui.test.ts`, `titlebar.rs` tests | The ring and the material tints measured from `tokens.css` (WCAG 2.x, through `contrast.ts`, now exported); the shell rendered as macOS, Windows, Linux and a browser; no window in the desktop crate hides its native controls |

Not covered here: the developer docs site (`tools/build-dev-docs.mjs`) still draws its own 50 % ring; nothing sets `data-transparency` yet (a Settings switch, or the desktop on a WebKit without `prefers-reduced-transparency`, would); and the Windows and Linux builds were not compiled on this machine.

### 9.2 NU4, NU5, NU7 and NU8 (2026-11-11)

Phase B's touch and mobile readiness, on Lane 2's tokens (`32d356b`) and § 9.1.

| Change | Where | Result |
| --- | --- | --- |
| NU4 density | `ui/kit/src/tokens.css`, `tactile.css`; `ui/shell/src/sidebar.css`, `styles.css`, `frame/{native,pop,intents,launcher,widgetView}.css`, `frame/sidebar/inbox-sites.css` | The density tokens follow `(pointer: coarse)` unless `html[data-pointer="fine"]`, and `html[data-pointer="coarse"]`, which a host may set (`platform.ts` writes it from the same query). The kit's few shape changes under a finger key off the attribute, and no shell stylesheet has a pointer query of its own. Sidebar rows, the search pill, app buttons, section headers, the band's island, status items and mode chip, pane-header and pop-out buttons, intent rows, launcher and palette items, Settings rows and the sidebar's widget buttons take the tokens with the design size as their floor: 24-34 px under a mouse (sidebar rows stay 32, pane headers 36, the island 30), 40-48 under a finger. Fixed on the way: Lane 2's coarse 36 px app buttons, mode chip and `--seg-h` are now 40-44; kit buttons are at least as wide as they are tall (a short "Get" was 38 px wide under a finger); the 16 px update badge takes a 24 px press |
| NU5 safe areas and viewport | `ui/shell/index.html`; `ui/shell/src/frame/viewport.ts` (new), `main.tsx`; `tokens.css`; `styles.css`, `sidebar.css`, `frame/launcher.css`, `frame/intents.css`, `pages/settings/surfacePage.css` | `viewport-fit=cover`. The sidebar pads itself clear of the insets and widens by the left one; the band, panes, lightbox and first run keep clear of them. `--dvh` (1dvh, or 1vh on an engine without it) replaces every `vh` in the kit and the shell, in one token, so no declaration is dropped on an older engine. `--kb` and `--vvh` come from `visualViewport` (a pinch zoom is ignored; `env(keyboard-inset-height)` is the fallback), and `--bottom-inset` (the home indicator or the keyboard) keeps the palette, launcher, dialogs, sheets and toasts above the keyboard. Menus fit `--vvh` and clamp to the visual viewport; the focused field is scrolled into view when the keyboard comes up |
| NU7 grids | `ui/kit/src/keys.ts` (`gridStep`), `grid.ts` (`useRovingGrid`, new), `components.tsx` (`Card`, `Button`'s `tabIndex`); `ui/shell/src/pages/library/index.tsx` (`CatalogGrid`), `frame/UpdateButton.tsx`, `styles.css` | `gridStep` is pure: the four arrows, Home and End (Ctrl or ⌘ for the grid's ends), by column count or from measured boxes (rows from vertical centres, the cell below by horizontal centre, right to left mirrored). `useRovingGrid` measures the cells at each key press, so a grid that reflows steps the way it looks. The Library's catalogue is a list of cards with one Tab stop: each card's name is its button (`aria-haspopup="dialog"`, described by the byline and summary), stretched over the card, with the focus ring round the card; Get and Update (named "Get Notes") are the card's next Tab stops. A kit `Card` with `onClick` and no control inside is now a button (role, Tab stop, Enter and Space) |
| NU8 text size | `tokens.css`, `textScale.ts` (new), `components.tsx`; `ui/shell/src/pages/settings/{General.tsx,search.ts,index.tsx}`; every shell stylesheet and 44 shell views | `--text-scale` (1 by default) multiplies every `--fs-*` token, so 1 renders exactly as before. Settings › General › Text size (Small 90 %, Default, Large 115 %, Larger 130 %) writes it on `<html>`, keeps it in `localStorage` per device, follows another window's choice, and leaves a host's own value alone until the person picks one; `settings/appearance` and a search for "text size" lead there. The kit's and the shell's type is on the scale: 116 shell stylesheet sizes became tokens or `calc(… * var(--text-scale))` and 295 inline sizes `var(--fs-*)` or `textPx()`; only counters in fixed badges, the onboarding mark and the voice island's fixed microphone slot keep their size. Buttons, rows, menu items, segmented buttons and pane headers take `min-height`; fields and chips, which apps size down with their own `height`, keep it and take a minimum from their text, so no app's layout changes. Fields use `--field-fs`: 16 px or more under a finger |
| Tests | `ui/kit/src/{keys,density,textScale}.test.ts`, `grid.test.tsx`, `a11y.test.tsx`; `ui/shell/src/frame/{viewport,density}.ui.test.ts`, `pages/tests/{library.grid,textSize,shellLive}.ui.test.ts`; `ui/shell/src/frame/density.browser.mjs` (new, run by hand) | `density.ui.test.ts` works out every shell target's size from the CSS with the kit's fine and coarse token values. `density.browser.mjs` renders the real kit and shell CSS in Chrome under a mouse, under `html[data-pointer="coarse"]` and as a 390 × 844 touch phone with a notch, a home indicator and a keyboard, at 100, 115 and 130 % text: no target under 24 px (mouse) or 40 px (finger), nothing clipped, no control shorter. The sidebar's own Chrome checks (`sidebar-geometry.browser.mjs`, `tools/test-sidebar-rows.mjs`, `tools/test-sidebar-transparency.mjs`) still pass; Lane 2's CSS assertions now check the token rules |

Results: `pnpm -r test` passes in all 20 packages (314 files, 3,667 tests; the kit 176, from 131, and the shell 1,026, from 995); `pnpm -r typecheck` passes; the shell's production build carries `viewport-fit=cover`, the `--dvh` fallback and the scaled type tokens; the static audit goes from 37 to 35 findings. The kit's `Card` with `onClick` and the Library's click-catching span are gone; what remains in the kit and the shell is the menu item's accent background (a false positive), the dialog and sheet containers and their titles, which take focus only from script, and `.onb-step:focus` (the same).

Not covered here: app frames do not follow Text size or get the keyboard inset yet (each needs a `BridgeMessage` and a CONTRACT § 5 entry, outside this lane); the Dashboard's and Team board's grids (`apps/`, outside this lane) can take `useRovingGrid` as it is; under a finger the sidebar's close buttons are still hover-only (the row's context menu has the same commands) and its 14 px disclosure button needs a touch gutter (NU6); `tools/ui-audit.mjs`, which needs a host build, was not run; the phone was emulated in Chrome, not run on iOS or Android.

## 10. Sources

Internal: the documents and files listed at the top. External projects: `/Users/vineeth-14679/Downloads/pdfjs_clone` and `/Users/vineeth-14679/Documents/Vinny/projects/hourly-capital`, read 2026-11-11. Contrast figures are computed with the WCAG 2.x relative-luminance formula from the token values in `ui/kit/src/tokens.css`. Platform behaviour outside the repository's own records is marked "not verified" and should be checked against the platform documentation before it is built.
