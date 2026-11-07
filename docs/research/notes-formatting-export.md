# Notes: Markdown files, formatting and export — research and proposal

Scope: the Notes app (`apps/notes`, plain text in `storage.kv`, one key per note) and decision D2 (`docs/DECISIONS.md`): notes become real `.md` files that other tools can open, alongside Mini's index, with every useful formatting and export option checked. It closes or depends on the gaps in `docs/research/apps/notes.md`: G2 (Markdown preview and checklists), G4 (tags), G6 (export and import), G7 (links), G8 (attachments), G9 (locking).
Researched 2026-11-08. Research and proposal only: no code, config or test was changed, and nothing was committed.
"Measured" means read from the npm registry, a release listing or a file on the research date. "Not checked" or "Not stated" means the vendor page read here did not say, so the cell is left open rather than guessed.

## 1. Summary

| Question | Proposal |
| --- | --- |
| Portable core | CommonMark 0.31.2 plus GFM tables, task lists, strikethrough, footnotes and `<!-- -->` comments. Every mainstream editor reads this. |
| Extended set | Math with `$` and `$$`, Mermaid fences, `> [!NOTE]`-style alerts, `==highlight==`, and YAML front matter. Most tools read these. |
| Obsidian set | `[[wikilinks]]`, `![[embeds]]`, `[!type]` callouts with fold markers, `#tags`, `%%comments%%`, and block IDs. Mini renders them; other tools show plain text. |
| Storage | The `.md` file is the text of record. A kv index holds ids, derived titles, pins, trash and a summary index. Files are re-read to rebuild the index. |
| Editor | CodeMirror 6 in source mode, with live-preview decorations (rendered tables, checkboxes, math, images). Not a WYSIWYG editor, because WYSIWYG rewrites Markdown on save. |
| Export | Markdown folder (exact bytes), portable Markdown (Obsidian syntax rewritten), HTML (self-contained), PDF (the built-in engine's print API), DOCX (generated in the UI, or pandoc as an optional helper), plain text, rich-text copy, share. |
| Import | Folder of `.md` files (Obsidian vaults included), Bear Markdown or Textbundle, Apple Notes Markdown or PDF, Notion Markdown and CSV, Evernote ENEX. |

## 2. Formatting options and where they work

"Yes" means the vendor page read here documents it. "No" means the page or spec states the feature is absent. "Not checked" or "Not stated" means the page did not say.

| Feature | Syntax | GitHub | Obsidian | Typora | iA Writer | VS Code preview | Bear | Apple Notes | Mini tier |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CommonMark core | headings, lists, code, links, images | Yes (GFM is based on CommonMark) | Not checked | Not checked | Not checked | Yes (markdown-it, CommonMark) | Not checked | Import only | 1 |
| Tables | pipes and `---` row | Yes (GFM 0.29) | Not checked | Yes | Yes | Not stated | Yes (per `notes.md`) | Native table, not Markdown | 1 |
| Task lists | `- [ ]`, `- [x]` | Yes | Not checked | Yes | Yes | Not stated | Not checked | Native checklists | 1 |
| Strikethrough | `~~text~~` | Yes | Not checked | Not checked | Not checked | Not stated | Not checked | Not checked | 1 |
| Footnotes | `[^1]`, `[^1]: text` | Yes (not in wikis) | Yes, plus inline `^[text]` | Yes | Yes | Not stated | Yes (per `notes.md`) | Not checked | 1 |
| HTML comments | `<!-- text -->` | Yes (hidden) | Not checked | Not checked | Not checked | Not checked | Not checked | Not checked | 1 |
| Alerts | `> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION` | Yes (five fixed types) | Yes (`> [!type]` is a callout) | Not checked | Not checked | Not checked | Not checked | Not checked | 2 |
| Math | `$x$`, `$$x$$` | Yes (renders with MathJax) | Yes (MathJax) | Yes (opt-in) | Yes (KaTeX) | Yes (KaTeX) | Yes (per `notes.md`) | Math Notes is separate | 2 |
| Mermaid | ```` ```mermaid ```` | Yes | Yes | Not stated | Not checked | Yes (built in) | Not checked | Not checked | 2 |
| Highlight | `==text==` | Not documented | Yes | Yes (opt-in) | Yes | Not stated | Not checked | Not checked | 2 |
| Emoji | `:smile:` | Yes | Not checked | Yes | Not checked | Not stated | Not checked | Native emoji | 2 |
| Front matter | `---` YAML block at the top | Not checked | Yes (typed properties) | Yes | Yes (metadata block) | Not stated | Not checked | Not checked | 2 |
| Wikilinks | `[[Note]]`, `[[Note#Heading\|alias]]` | Only in GitHub wikis | Yes | Not stated | Not covered | Not stated | Yes (per `notes.md`) | Not checked | 3 |
| Embeds | `![[Note]]`, `![[image.png\|300]]` | Not checked | Yes | Not stated | Not covered | Not stated | Not checked | Not checked | 3 |
| Block IDs | `^id` at a paragraph end; `[[Note#^id]]` | Not checked | Yes, but not on Obsidian's help page (see sources) | Not stated | Not covered | Not stated | Not checked | Not checked | 3 |
| Tags | `#tag` | Literal text | Yes | Not stated | Not covered | Not stated | Yes (per `notes.md`) | Native tags (per `notes.md`) | 3 |
| Comments | `%%text%%` | Not checked | Yes | Not stated | Not covered | Not stated | Not checked | Not checked | 3 |
| Relative links | `[text](./a.md)` | Yes (`/`, `./`, `../`) | Not checked | Not checked | Images only from the Library | Not checked | Not checked | Not checked | 1 |
| Raw HTML | `<sub>`, `<sup>`, `<br/>` | Documented subset (sub, sup, ins, br, picture, a) | Yes | Not checked | Not checked | Not checked | Not checked | Not checked | 1, limited |

Notes on this matrix:

- The wikilink, embed, block-ID, tag and comment rows show where Obsidian's own syntax stops. Writing them in a file keeps the text; other tools show it as plain text. That is acceptable, but it must be a known loss.
- Math is the main portability trap. GitHub and Obsidian render with MathJax, while VS Code and iA Writer use KaTeX. Mini should document the KaTeX subset it renders and warn when a formula uses a macro outside it.
- The `$` delimiter collides with prices. GitHub's guidance escapes `\$` inside math and uses `<span>$</span>` outside it. Mini should use the same escapes.
- Obsidian's callouts and GitHub's alerts share the first line, `> [!type]`. A GitHub alert is a valid Obsidian callout, so the Tier 2 alert syntax is also Tier 3 syntax.
- Obsidian's block references are described in community sources, not in Obsidian's help page ([forum thread](https://forum.obsidian.md/t/theres-nothing-on-help-obsidian-md-describing-block-ids-and-references/54396/1000)). Treat the syntax as stable in practice but unspecified.
- iA Writer reads images only from locations in its Library, which limits attachment folders outside it.

## 3. Syntax tiers (proposal)

| Tier | Contents | Promise | Degrades to |
| --- | --- | --- | --- |
| 1 Portable | CommonMark 0.31.2, GFM tables, task lists, strikethrough, footnotes, relative links and images, HTML comments, a limited HTML subset | Renders the same in GitHub, VS Code, Typora and iA Writer | Nothing lost |
| 2 Extended | Math (`$`, `$$`, ```` ```math ````), Mermaid fences, alerts, `==highlight==`, YAML front matter with typed properties (text, list, number, checkbox, date) | Mini renders all of it. Other tools render most of it. | Math shows as source; diagrams show as code |
| 3 Obsidian | `[[wikilinks]]` with heading and alias, `![[embeds]]` with width, `[!type]+/-` callouts, `#tags`, `%%comments%%`, `^block-ids` | Mini parses and renders all of it, and never rewrites it unless the person edits that text | Plain text. The source stays in the file. |

Rules for all tiers:

1. Mini writes only the bytes the person changed. Unknown syntax is kept verbatim.
2. Front matter edits touch only the keys Mini owns. Other keys, comments and order are preserved.
3. A rendered view is never the stored form. The stored form is the file.
4. Each tier is a parser flag and a renderer flag. Tier 3 can be turned off without changing any file.

## 4. Editing UX

| Option | Model | Licence | Size (npm, unpacked) | Keeps the source bytes | Fit for Mini |
| --- | --- | --- | --- | --- | --- |
| Plain textarea (today) | Text only | n/a | n/a | Yes | Lacks everything in § 2 |
| CodeMirror 6 with live-preview decorations (recommended) | Source text, with widgets drawn over it | MIT | `@codemirror/view` 1.26 MB, `@codemirror/state` 0.44 MB | Yes | Already used by `apps/editor`; source is the document |
| Milkdown (ProseMirror with remark) | WYSIWYG Markdown | MIT | `@milkdown/core` 0.20 MB | No: output is re-serialised | Good for rich editing; a bad fit for byte-for-byte export |
| Tiptap (ProseMirror) | WYSIWYG with extensions | MIT | `@tiptap/core` 3.33 MB | No | Heavier; same re-serialisation issue |
| ProseMirror alone | Low-level editor kit | MIT | `prosemirror-model` 0.53 MB | No | Would need custom Markdown parsing and rendering |

Recommendation: CodeMirror 6 in source mode. Render tables, checkboxes, math, images, Mermaid and callouts as decorations on lines the cursor is not on (the Obsidian Live Preview pattern). The raw text is always what is saved, so the exported and stored bytes match. Show a rendered preview in a side pane for export checks.

## 5. Parsing, rendering and highlighting libraries

| Job | Library | Licence | Size (npm, unpacked) | Use |
| --- | --- | --- | --- | --- |
| Editing parser | `@lezer/markdown` (the parser under `@codemirror/lang-markdown`) | MIT | 0.46 MB | Incremental parse for decorations and folds |
| Export and tests parser | `micromark` 4.0.3 with `mdast-util-gfm` | MIT | 0.21 MB; 22 KB | Canonical CommonMark and GFM output for HTML and tests |
| Wikilinks | `mdast-util-wiki-link` | MIT | 29 KB | Tier 3 parsing for export |
| Alternative parser | `markdown-it` 15.0.3 | MIT | 2.06 MB | What VS Code uses; a fallback for HTML export |
| Math rendering | KaTeX 0.19.1 (as listed on npm) | MIT | 4.05 MB, mostly fonts | Lazy-loaded on first math block |
| Diagrams | Mermaid 12.3.0 | MIT | 123.6 MB | Lazy-loaded on first diagram. Its size is the strongest argument for lazy loading. |
| Code highlighting | Shiki 4.6.0 (TextMate grammars) | MIT | 0.60 MB plus grammars | Lazy per language |
| Code highlighting (alternative) | highlight.js 11.12.0 | BSD-3-Clause | 5.5 MB (all languages) | Not recommended: too large unless trimmed |
| HTML to Markdown | Turndown 7.2.5 | MIT | 0.19 MB | ENEX and Notion HTML import |
| DOCX generation | docx 9.15.3 | MIT | 20.5 MB | Generated in the UI on demand |
| PDF generation (library route) | pdf-lib 1.17.1 or jsPDF 4.2.1 | MIT | 19.5 MB or 30.2 MB | Not recommended: the print engine gives better output (§ 8) |
| Static helper | pandoc | GPL (version not stated on pandoc.org) | Not measured (standalone Linux binary) | Optional DOCX and EPUB helper, run through `host.process` |

## 6. Storage layout

| Item | Proposal | Reason |
| --- | --- | --- |
| Text of record | One `.md` file per note, in a notes folder in the workspace (default `Notes/`, to confirm) | Other tools open it; Obsidian's model |
| File name | Title slug plus the first 6 characters of the id, for example `shopping-list-7f3a2c.md` | Stable across renames within a folder; readable |
| Identity | A front matter key `id` (for example `mini-id: 7f3a2c...`) | Survives a rename made outside Mini |
| Timestamps | File modification time, and `created` in front matter only if the person sets it | Avoids editing files just to pin them |
| Pins, sort, trash, last open | kv (`notes.index` and per-note state) | Pinning does not touch the file |
| Index | `notes.index` in kv: id, path, title, preview, tags, size, mtime, content hash | Serves G3 (two kv calls per list or search) |
| Rebuild | Walk the folder when the index is missing, or when a file's mtime or size differs from the index | The files are the truth; the index is a cache |
| Attachments | `Notes/attachments/` (or a per-note folder), relative links `![](attachments/x.png)` | Keeps exported folders complete |
| Encoding and line endings | UTF-8; keep the BOM and CRLF or LF as found (editor G10) | Byte-for-byte round trip |
| Size | 200,000 characters per note (today's limit in `notes.md`) | Unchanged |
| Locked notes | Not `.md`. A locked note is stored encrypted, with a placeholder `.md` or none | Plaintext `.md` cannot be locked (G9); see § 10 |

Capability change. Notes write files, so the app needs `host.fs` with roots `${workspace}/Notes` and mode `rw`, which needs install review (CONTRACT § 3). Today the app uses only `storage.kv`.

Atomic saves are not possible with the current `host.fs` ops. The contract lists read, write, list, stat, mkdir, remove and watch, with no rename. Without rename, a crash during a write can leave a truncated file. Propose a `rename` op (open question 2).

## 7. Conflict handling with external edits

| Case | Detection | Action |
| --- | --- | --- |
| External edit, editor clean | Hash of the file differs from the last saved hash, on window focus or a `watch` event | Reload silently; keep the cursor position |
| External edit, unsaved edits | Same | Banner: Load disk version, Keep mine, or Compare. Same pattern as the Editor app's dirty tabs. |
| Deleted outside Mini | `watch` delete event | Keep the text in memory; banner: Restore to file or Discard |
| Renamed or moved outside Mini | `id` in front matter | Re-index by id and update the path |
| Sync conflict copies (for example `note (conflicted copy).md`) | File name pattern | Show as separate notes; never merge automatically |
| Save failure (disk full, permission) | Write error | Keep the buffer; show an error state; retry; never truncate the old file |
| Two Mini windows | Hash check before each save | Last save wins only if the hash matches; otherwise the conflict banner |
| Agent edit (`notes.update.v1`) | Same path as the UI | Agent writes go through the same hash check |

Autosave keeps today's 700 ms delay and flushes on hide, context change and page hide (`notes.md` § 1.2). Keep the previous text for a few days so a bad save can be restored, as G17 proposes for the Editor app.

## 8. Export matrix

| Format | What survives | Built with | Licence | Size | Runs in | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Markdown folder with `attachments/` | Exact bytes of every note | Copy files | n/a | n/a | Core | Byte-for-byte round trip (G6 acceptance test) |
| Portable Markdown | Tier 1 and 2 as is; Tier 3 rewritten: wikilinks become relative links, embeds become images, `[!type]` becomes GitHub alerts where the type matches | `unified` with `remark-gfm` and `mdast-util-wiki-link` | MIT | 22 KB + 29 KB + 146 KB (`unified`) | UI | Writes new files; originals untouched. Loses block IDs and comments, which it reports. |
| HTML, self-contained | Layout of Tier 1 and 2; images base64 if asked (Bear offers the same option); math as KaTeX output or MathML | micromark with rehype, or `markdown-it` | MIT | 0.21 MB (micromark) or 2.06 MB (markdown-it) plus KaTeX CSS and fonts | UI | Mermaid needs a rendered SVG; run Mermaid in the UI and paste the SVG |
| PDF | The rendered page, as printed | Built-in engine's print API: `WKWebView.createPDF` on macOS, `PrintToPdfAsync` on Windows WebView2; Linux and the Chromium pack not checked | Platform | None added | Built-in engine or Chromium pack | `host.webview` has `capture` (PNG) but no print op today (CONTRACT § 3.6). Propose `print`. |
| DOCX | Expected: headings, lists, tables, links, images, bold and italic (to spike); math and Mermaid not as native objects | `docx` library in the UI, or pandoc through `host.process` | MIT; pandoc GPL | 20.5 MB unpacked for `docx`; pandoc not measured | UI or helper | Bear Pro exports DOCX (verified); Notion and Apple Notes do not (verified) |
| Plain text | Text only; links keep their text | Strip Markdown in the UI | n/a | n/a | UI | Lossy by design |
| Copy as rich text | `text/html` and `text/plain` on the clipboard | Clipboard API | n/a | n/a | UI | Apple Notes has "Copy as Markdown" as a precedent (verified) |
| Share | `share.file` (base64, 2 MB limit, `notes.md` G6) or `share.text` | Existing intents | n/a | n/a | Core | Use for single notes; folder export needs a file picker |
| Print | The PDF route | System print dialog | Platform | None | Built-in engine | Notion relies on browser printing too (verified) |

Export asks for a folder, not a file, when the result is more than one note. Export and import must round-trip the bytes of Tier 1 and Tier 2 files exactly.

## 9. Import matrix

| Source | Format | What maps | What needs handling | Mini strategy |
| --- | --- | --- | --- | --- |
| Mini or any folder of `.md` (including Obsidian vaults) | Markdown | All tiers, as text | Attachment paths; `.obsidian/` folders are skipped | Copy the tree; index it. Read-only check of links. |
| Bear | Markdown or Textbundle (free tier) | Text and tags; Textbundle carries assets | Tags are `#tags` in text (Bear's "keep tags" preference) | Import as-is; the Textbundle assets folder is copied |
| Apple Notes | Markdown or PDF per note (verified: File > Export To) | Text and headings | Attachments not checked; PDF is read-only (not reversible) | Import Markdown only; warn for PDF |
| Notion | Markdown and CSV zip (verified) | Pages as Markdown; databases as CSV with a Markdown file per subpage | Callouts export as HTML; images sit in folders next to pages | Convert HTML callouts; keep CSV as a table note |
| Evernote | ENEX (XML) | `en-todo` becomes `- [ ]` or `- [x]`; `en-media` resolves to an image by its MD5 hash; tables kept | `en-crypt` cannot be read without its key; tag handling not checked against the ENEX format | Map ENML to HTML, then to Markdown with Turndown. Keep encrypted blocks as a placeholder. |
| Apple Notes (ENEX route) | Not an export: Apple's export options are PDF and Markdown (verified). Apple Notes does import ENEX. | n/a | n/a | Use the Evernote route for ENEX files |

ENML rules (from Evernote's documentation): the root is `en-note`, tags are lower case and closed, `id` and `class` attributes are not allowed, styling is inline only, and `en-media` must carry the resource's MIME type and MD5 hash ([ENML](https://dev.evernote.com/doc/articles/enml.php)).

## 10. Open questions for the owner

| # | Question | Why it matters |
| --- | --- | --- |
| 1 | Notes folder: inside the workspace (default `Notes/`), or a separate folder the person chooses? | A workspace may be a code repository; notes would appear in its git status |
| 2 | Add `rename` to `host.fs` (CONTRACT change)? | Atomic saves need it; § 6 |
| 3 | Locked notes (G9) must be encrypted. Encrypted notes cannot be `.md` files. Is that acceptable? | D7 encrypts chats and terminal text at rest; notes are not named there, and plaintext `.md` contradicts a lock |
| 4 | Pin state in the file (`pinned: true`, typed checkbox) or only in kv? | Pins in the file are portable; pins in kv keep files untouched |
| 5 | Comments (review threads) are not Markdown. Store them in a sidecar kv record, or allow a `.comments.json` next to the note? | Other tools cannot read comments |
| 6 | Trash: a 30-day "Recently deleted" in kv (G1), or the OS trash? | Deleting a file on disk is permanent unless the OS trash is used |
| 7 | Should the Tier 3 syntax be on by default, or only in Obsidian-compatible mode? | Affects how a note looks in other apps and in Mini |

## 11. Sources

- CommonMark 0.31.2: https://spec.commonmark.org/0.31.2/
- GFM spec 0.29-gfm: https://github.github.com/gfm/
- GitHub basic syntax: https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax
- GitHub math: https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/writing-mathematical-expressions
- GitHub diagrams: https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams
- Obsidian syntax: https://obsidian.md/help/syntax
- Obsidian advanced syntax (math, Mermaid, embeds): https://obsidian.md/help/advanced-syntax
- Obsidian properties: https://obsidian.md/help/properties
- Block IDs are not on Obsidian's help page: https://forum.obsidian.md/t/theres-nothing-on-help-obsidian-md-describing-block-ids-and-references/54396/1000
- VS Code Markdown: https://code.visualstudio.com/docs/languages/markdown
- Typora Markdown reference: https://support.typora.io/Markdown-Reference/
- iA Writer Markdown guide: https://ia.net/writer/support/basics/markdown-guide
- Bear export: https://bear.app/faq/export-your-notes/
- Apple Notes import and export: https://support.apple.com/en-gb/guide/notes/not201900c07/mac
- Notion export: https://www.notion.com/help/export-your-content
- Evernote ENML: https://dev.evernote.com/doc/articles/enml.php
- Pandoc: https://pandoc.org/ and https://pandoc.org/installing.html
- Microsoft WebView2 `CoreWebView2.PrintToPdfAsync`: https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/winrt/microsoft_web_webview2_core/corewebview2#printtopdfasync
- Apple `WKWebView.createPDF`: https://developer.apple.com/documentation/webkit/wkwebview/createpdf(configuration:completionhandler:) (the page read here returned metadata only; the API shape is unverified)
- Chrome DevTools `Page.printToPDF`: https://chromedevtools.github.io/devtools-protocol/ (the anchor read here did not render; unverified)
- Package sizes and licences: the npm registry (`npm view`), read 2026-11-08.
- Repository: `docs/DECISIONS.md` D2 and D7; `docs/research/apps/notes.md` G1 to G9 and § 1.2; `docs/CONTRACT.md` §§ 3 (`host.fs`), 3.6 (`host.webview`).
