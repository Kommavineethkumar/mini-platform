# Cross-app flow: Browser page to Agent to Editor (Prompt 3)

One flow, proved on the real `mini` binary by `tools/e2e/cross-app.e2e.mjs`, and the rule that private state never travels in it.

## Steps

| # | Step | App that owns it | What crosses |
|---|------|------------------|--------------|
| 1 | The person opens a page in a tab and chooses "Ask the Agent about this page" (page menu or the Browser's "…" menu) | Browser (`apps/browser/src/integrations.ts` `sharePageAction`) | nothing yet; the page is read only now, only for this action, and never for a private tab |
| 2 | The Browser sends the `ask.agent` intent (CONTRACT § 3.8) | Browser, delivered by the host (`crates/mini-host/src/intents.rs`) | the payload below |
| 3 | The shell's intent chooser lists the installed apps whose manifest handles `ask.agent`; the person picks one, or "Always use this" | Shell (`ui/shell/src/frame/IntentChooser.tsx`) | the choice only; the shell never sees more than the sender's data it is asked to deliver |
| 4 | The Agent opens with the prompt filled in and the page as a labelled attachment; nothing is sent until the person sends | Agent (`apps/agent/src/core/launch.ts` `parseLaunch`) | prompt, attachments |
| 5 | The person sends. The page text goes to the model as data marked untrusted | Agent | the attachment text, framed as untrusted data |
| 6 | The model asks to write a file. The write waits in Requests until the person allows it | Host permission system (`editor.write.v1`) | the path and content, to the person, for approval |
| 7 | The person opens the result in the Editor from the run's step ("Open <path> in Editor") | Agent (`apps/agent/src/ui/common.tsx` `openInEditor`), Editor (`dev.mini.editor`) | `{ path, line?, column? }` |
| 8 | The Editor shows the file's text | Editor | nothing |

A proposed change reviewed in the Editor before it is applied is a separate hand-off (`editor.open.v1` with `review`, `sendReviewToEditor`); `tools/e2e/change-set.e2e.mjs` (XA-02) proves it, including deny.

## Payload fields

**Browser to Agent** (`ask.agent`): `prompt` (string); `attachments[]`, each `{ kind: "page", title, url, text }`. `text` is the page's visible text up to 4000 characters, or the person's selection. Nothing else: no profile, engine, cookie, history, tab id or webview id.

**What the Agent keeps** (`Launch`): `prefill`, `attachments[]` (`kind`, `label`, `text`, `url`, `excerpt`), `send`, `source`; `mode` and `recipe` only when valid. Any other field of the hand-off is dropped.

**Agent to Editor** (open): `{ app: "dev.mini.editor", view: "main", params: { path, line?, column? } }`.

**Browser to Editor** (selected text): `params.draft = { text, title, sourceUrl }`.

**Browser to Notes** ("Kept about this page"): `params = { url, title }`, nothing else. Notes reads them as untrusted text (`apps/notes/src/about/match.ts` `aboutSubject`): only the known fields, cut to size, and `url` must be http(s).

**Browser research packet** (to a Portal project): `type`, `version`, `title`, `revision`, `entries[]` of `{ url, title, note?, excerpt? ... }`; private pages are left out and only named in a left-out list by site.

## Private state

- A private tab is never handed to another app. `sharePageAction` refuses before it reads the page (`Private pages are not shared with other apps.`). Research packets already left private tabs out (`buildPacket`, reason `private`).
- The tests build the payloads with the real functions and check exact key lists and the absence of marker strings: `apps/browser/src/integrations.private.test.ts` and `apps/agent/test/launch.test.ts` ("private launch state"). Each was shown to fail when a leak was added: the private-tab guard removed (7 failed), an extra `profile` field in the attachment (1 failed), the packet's private check removed (1 failed), `parseLaunch` returning its input fields (2 failed), a `conversation` field in the Editor open (1 failed).
- Fixed in fix round 1: `shareData` and `teammateShare` return nothing for a private tab, "Share page…" is disabled, the Reader's ask and the drag payload (`tabDrag.ts`) refuse a private tab; tests in `core/share.test.ts` and `tabDrag.private.test.ts`.
- Not driven end to end: a private tab has no engine in the preview shell (`apps/browser/src/pages.ts:115`), so `cross-app.e2e.mjs` cannot open one; those guards are proved by unit tests only (open-items.md).

### Every place the Browser sends tab data out (found by grep; fix round 2)

| Exit (file:line) | What is sent | To whom | How a private tab is excluded | Test |
|---|---|---|---|---|
| `integrations.ts:14` `sharePageAction` (Ask Agent, Notes, Editor, Voice, Recipe: `:16`, `:26`, `:28`, `:29`) | URL, title, selection, page text (to Notes: `{capture: {url, title, selection \| text, textCut?, app, prefer}, kinFrom?, kinPage?}`, up to 20,000 characters of page text, shown in Notes' "Save to Notes" sheet and saved only when the person presses Save there) | the chosen app, `ask.agent`, Notes' `capture` view (`openView`), `dev.mini.editor`, Voice, Recipes | refuses before reading the page (`:14`), toast | `integrations.private.test.ts` |
| `core/share.ts:6` `shareData` and `ui/Main.tsx:375-378` `sharePage` (`share.url`) | URL, title, 2000-char Reader excerpt | the app the person picks in the chooser | `shareData` returns null for a private tab (`:8`); `sharePage` toasts | `core/share.test.ts` |
| `core/share.ts:41` `teammateShare` (menu item in `ui/Main.tsx`) | link and excerpt | a teammate, through the Portal | returns null for a private tab | `core/share.test.ts` |
| `core/share.ts:19` `askParams` and `ui/Main.tsx:383-386` (Reader's ask) | Reader article (URL, title, text) | `dev.mini.agent` | returns null for a private tab; toast | `core/share.test.ts` |
| `core/share.ts:133` `buildPacket`, `:182` `packetShare`, `ui/PacketDialog.tsx:45` | URL, title, note, excerpt | a Portal project | candidate with `private` is excluded (`:145`), named only as "private page" | `core/packet.test.ts` |
| `tabDrag.ts:11-16` `startTabDrag` | tab id, instance, and for a normal tab URL and title (`text/plain`, `text/uri-list`) | any app that can read the drag data, and the shell (`setTabDrag`) | private: URL and title are empty in the payload, no `text/*` entries (fix round 2) | `tabDrag.private.test.ts` |
| `tabDrag.ts:21` `dropTab` / shell `state/tabDrop.ts` `parseTabDrag` | only ids and instance are used | the Browser itself, the shell | nothing private to exclude (it reads ids, not text); the payload has none | `tabDrag.private.test.ts` |
| `ui/frame/sidebar/dnd.ts:81` `startDrag` (shell) and `core/sidebar.ts:102-128` | sidebar entry: address, title, icon, thumb, group | the shell's sidebar, stored on disk | private tab publishes "Private tab", no address, icon, thumbnail or group; the shell row is `redacted` | `core/sidebar.test.ts:39` |
| `worker.ts:25`, `:81`, `:94`, `:106` (widgets, snooze wake) | open-tabs list | the dashboard widgets | `!t.private` filters | `worker.test.ts`, `widgets.test.ts` |
| `core/history.ts:15` `recordVisit` and `worker.ts:122` `browser.history.search.v1` | visited addresses | the host's history, other apps by the action | `opts.private` is never recorded | `core/history.test.ts` |
| `walkthroughRoom.ts:91` `share` and `ui/Walkthrough.tsx:198` | step URL, title, highlight | the teammates in the room | the highlight is skipped for a private tab; the room opens steps in a non-private identity (`:56`) | `walkthroughRoom.test.ts`, `ui/Walkthrough.test.tsx` |
| `keptAbout.ts` `openKeptAbout` ("Kept about this page" in the page menu and the "…" menu, `ui/PageActions.tsx`) | URL (no fragment; no query when it looks like it carries a secret) and title, as view params | `dev.mini.notes`, view `about` in the sidebar panel | refuses before the address or title is read, same toast; `keptAboutParams` returns null for a private tab | `keptAbout.private.test.ts` |
| `worker.ts` `browser.kept.list.v1` and `browser.kept.about.v1` (`kept.items` v1, rows built in `core/kept.ts`) | stored bookmarks: title (else the host), the host as the Bookmarks page shows it, folder name, date added, and the address in `open.params.url`; with Labs' Gathered highlights on, highlighted pages: title, the first highlight's text (list) or each highlight's text (about), how many. Never history, open tabs, a reader's note beside a highlight or where a page came from | any app or agent that calls the action (Notes' shelf and "Kept about this"); highlight rows only to the person and Notes (`dev.mini.notes`), never to an agent run, a guest agent or another app | the worker never reads private tabs (`KV.private`); a bookmark saved from a private tab is marked `private` (`ui/Main.tsx` `saveBookmark`, `core/bookmarks.ts`) and left out; a private tab never keeps a highlight (`highlights.ts`); only plain http(s) addresses without user info leave, re-checked for `open` | `worker.kept.test.ts`, `core/kept.test.ts` |

Any exit not in this table was not found by grep for `intents.send`, `openView(`, `setData(`, `writeText`, `ctx.cap(` and `kv.set`. Whoever adds an exit adds a row and a test.

## What the script drives, and what stood in

Real: the Mini shell in Chrome, the Browser, the intent chooser, the Agent, Requests, the host's permission check, the file on disk, the Editor. Stood in: the model. A local OpenAI-compatible server (the same one `change-set.e2e.mjs` uses) answers with a `editor.write.v1` call and then a text; nothing else is faked.
