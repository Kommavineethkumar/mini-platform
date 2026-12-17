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

## Canvas, Creative and Builder

Three apps that make things together hand work to each other with one press. The same words and the same icon name each
destination in all three: **Put on a board** (Canvas, `note`, the sticky note), **Make an app from this** (Builder, `puzzle`), **Start a session
about this** and **Get feedback in a session** (Creative, `users`). Each is `mini.ui.openView({ app, view: "main", params })`
with the work under one key, `handoff`; each sender asks `GET /api/v1/apps?context=current` first, as Schedule's "Join in
Mini" does, and says in words when the other app is not installed or is turned off. Opening another app's view needs
`shell.views`: Canvas had it, Creative and Builder declare it for these hand-offs.

Every hand-off carries `v: 1`, `id` (16 random letters and digits), `at` (when it was sent, ms), `from`, `title` and, where the
source can be opened again, `back` (the view params that open it: Creative `{ session, title, kind }`, Canvas `{ go, board? }`,
a link to the frame or shapes, Builder `{ project }`). The receiver reads only the fields below, cuts them to its limits, drops a
`back` it cannot use, refuses in plain words what it cannot read or what was sent more than 10 minutes ago (view params come
back with a restored layout), and acts on an `id` once: the ids it has acted on are kept in its own `mini.kv`
(`mini.canvas.handoffs.v1`, `mini.creative.handoffs.v1`, `mini.builder.handoffs.v1`, the last 20). Nothing is made or started
in the receiving app without the person: Canvas puts what came on the board as one step of its Undo with an Undo in the notice;
Builder fills its prompt box and waits for Make it; Creative offers a sheet and waits for Start session.

| Exit (file) | Entry points | What is sent (`params.handoff`, exact keys) | To | Private state left out | Tests |
|---|---|---|---|---|---|
| `apps/creative/src/handoff.ts` `toCanvas`, `Session.tsx` `putOnBoard` | session More; recap foot | `v, id, at, from: "creative", title, about, groups[{ title, items[] }], back` - a group per lane, a note per card: label word, text, and "N votes" only when votes show; most votes first only when votes show; at most 40 a lane, 150 in all | Canvas (`readBoardArrival`, `arrivalOps`) | who wrote or voted, ids of people, `mine`; while votes are hidden no count and the written order (`veil` and the `veiled` flag both) | `apps/creative/test/handoff.test.ts`, `handoff-ui.test.tsx`; `apps/canvas/test/handoff.test.ts`, `handoff.ui.test.tsx` |
| `apps/creative/src/handoff.ts` `toBuilder` with `sessionPrefill` or `cardPrefill`, `Session.tsx` `makeApp` | session More; recap foot; a card's More | `v, id, at, from: "creative", title, prefill, back` - `prefill` is a sentence and the cards as an outline, the lanes that say what to build first (Decided, To build, To change, Actions), at most 40 lines and 2000 characters | Builder (`readPromptArrival`) | as above | `apps/creative/test/handoff.test.ts`, `handoff-ui.test.tsx`; `apps/builder/test/handoff.test.tsx` |
| `apps/canvas/src/handoff.ts` `toBuilder` (`selectionOutline`, `builderPrefill`), `App.tsx` `sendSelection` | More (with a selection only); command menu | `v, id, at, from: "canvas", title, prefill, back?` - a name (the one selected frame's, else a leading title text, else "Ideas from the board") and the words of the selected shapes in reading order, without the heading of a board that arrived from another app (its "From Creative · <day>" line and what it was) or a vote count on a note's last line | Builder | other shapes, comments, people's cursors, the board's id unless it is a copy (`board` in `back`, as links do) | `apps/canvas/test/handoff.test.ts`, `handoff.ui.test.tsx`; `apps/builder/test/handoff.test.tsx` |
| `apps/canvas/src/handoff.ts` `toCreative`, `App.tsx` `sendSelection` | More (with a selection only); command menu | `v, id, at, from: "canvas", title, kind: "brainstorm", cards[], back?` - at most 30 cards of 500 characters | Creative (`readSessionArrival`, `StartOffer.tsx`) | as above | as above; `apps/creative/test/handoff.test.ts`, `handoff-ui.test.tsx` |
| `apps/builder/src/core/handoff.ts` `toCreative`, `ui/App.tsx` `sendApp` | working screen More, "Send to…" (an html app only) | `v, id, at, from: "builder", title: "Review: <app name>", kind: "review", cards: [], back?` | Creative | the app's code, its data, later turns, the model | `apps/builder/test/handoff.test.tsx`; `apps/creative/test/handoff.test.ts` |
| `apps/builder/src/core/handoff.ts` `toCanvas`, `ui/App.tsx` `sendApp` | working screen More, "Send to…" | `v, id, at, from: "builder", title, about?, groups[{ title, items[] }], back?` - the app's name, the person's first ask, and its headings, buttons and fields (`partsOf`) | Canvas | as above | `apps/builder/test/handoff.test.tsx`; `apps/canvas/test/handoff.test.ts` |
| the way back: Canvas `App.tsx` `openBack`, Creative `App.tsx` `openBack` and `Session` `origin`, Builder `ui/App.tsx` `openBack` | "Open in Creative", "Open in Canvas", "Open in Builder" beside the origin | the `back` params as the source sent them, re-checked | the source app | nothing but those params | the UI tests above |
| Trail (Labs, each app's `labsTrail`, off by default): `withTrail` (`ui/kit/src/trailModel.ts`) on every send above; read by `apps/canvas/src/trail.ts` `boardTrail`, `apps/creative/src/trail.ts` `sessionTrail`, `apps/builder/src/core/trail.ts` `promptTrail` | the same entry points, with the sender's lab on | `trail?` as the last key: at most 6 of `{ from, title, at, back? }` in that order, `from` one of `"canvas"`, `"creative"`, `"builder"`, `title` cut to 120, `at` ms; the stops before the sender (the sender itself is never in it); left out when what is sent did not itself arrive by a hand-off, or the lab is off | Canvas, Creative, Builder | people's names, ids, votes, cards, code, anything but each stop's app, name, time and way back | `ui/kit/src/trail.test.tsx`; `apps/canvas/test/trail.test.ts`, `trail.ui.test.tsx`; `apps/creative/test/trail.test.ts`, `trail-ui.test.tsx`; `apps/builder/test/trail.test.tsx` |
| Trail's way back: each chip of the path (kit `Trail`) | the chips in the arrival note, under a session's title, under an app's name | a stop's `back`, re-checked by the receiver's own rule for that app (Canvas links, `parseParams`-style sessions, `projectParam`), else the stop is left out | that stop's app | nothing but those params | as above |
| Trail's who is there now (Labs, the same `labsTrail`): `work.here.canvas` (`apps/canvas/src/trail.ts` `boardHere`) and `work.here.creative` (`apps/creative/src/trail.ts` `sessionHere`), served with `serveWorkHere` (`sdk/js/src/workHere.ts`) through the shell's link broker | an earlier chip of a trail on screen, asked by `useTrailHere` (`ui/kit/src/trail.tsx`) at once, every 20 s and on focus, only while the frame is on screen | answer to the call `here` (args `{ back }`, re-checked by the provider's own rule): `{ count, hues, at }`, `hues` the presence colours 0-7 of at most 3 people; only for the shared board or a session that app has open, from the presence it already holds; nothing with the provider's lab off | the app showing the trail (Canvas, Creative, Builder) | names, ids, sessions, cursors, selections, votes, what anyone is doing, the person asking themselves; nothing is stored | `sdk/js/test/workHere.test.ts`, `ui/shell/src/state/workHereMixed.test.ts`, `ui/kit/src/trail.test.tsx`; the Trail tests above |
| Feedback comes home (Labs, the same `labsTrail`): `work.feedback.canvas` (`apps/canvas/src/feedbackLink.ts` `readBoardFeedback`) and `work.feedback.creative` (`apps/creative/src/feedbackLink.ts` `readSessionFeedback`), served with `serveWorkFeedback` (`sdk/js/src/workFeedback.ts`) through the shell's link broker | Builder's working screen for an app that was sent out, asked by `useFeedbackHome` (`apps/builder/src/ui/FeedbackHome.tsx`) on open, on focus and every 60 s while focused, only while on screen | answer to the call `notes` (args `{ project }`, re-checked by the provider): `{ notes[{ id, text, part?, at, resolved? }], place: { title, back } }`, at most 50 notes, text ≤ 500, part ≤ 80, the answer within 8 KB; `id` an opaque hash; Canvas: the comment threads on the frames that project's arrivals put on the shared board, with the sticky's or frame's words as `part`; Creative: the cards of the sessions started from that project; read from the app's own rooms with presence off; nothing with the provider's lab off | Builder (shows the notes; "Change this" fills the chat box and waits) | authors' names and ids, replies, room entry ids, votes, vote counts and order, reactions, anything a veil hides; nothing the provider answers is stored (Builder keeps only the keys of notes ticked off) | `sdk/js/test/workFeedback.test.ts`, `ui/shell/src/state/workFeedbackMixed.test.ts`, `apps/canvas/test/feedbackLink.test.tsx`, `apps/creative/test/feedbackLink.test.tsx`, `apps/builder/test/feedback.test.tsx` |
| Keeping the board and session in step (Labs, the same `labsTrail`): `update` on `work.feedback.canvas` (`apps/canvas/src/boardInStep.ts`) and `work.feedback.creative` (`apps/creative/src/sessionInStep.ts` `updateSession`); Builder's Get feedback in a session also carries `outline` | Builder's working screen when the app changed since it was put on a board or sent to a session: one line, one Update (`apps/builder/src/ui/BoardInStep.tsx`), asking each place that is behind | args exactly `{ project, outline }` (`{ title, groups: [{ title, items }] }`, words only, within 4 KB); answer `{ ok, added, gone }`; Canvas adds and dims stickies in that arrival's frames; Creative adds or refreshes one card with `fromApp: { app: "builder", at }` and no author in the newest session from that project, and keeps what it was told under `o:builder` in the session's room; a view-only, ended or missing place answers `ok: false`; nothing with the provider's lab off | Canvas (the board), Creative (the session) | names, ids, votes, cards, code: only the app's own words; the card never names a person | `sdk/js/test/workFeedback.test.ts`, `ui/shell/src/state/workFeedbackMixed.test.ts`, `apps/canvas/test/boardInStep.test.tsx`, `apps/creative/test/sessionInStep.test.tsx`, `session-told.test.tsx`, `apps/builder/test/inStep.test.tsx` |
| New cards from the session (Labs, the same `labsTrail`): `work.cards.creative` (`apps/creative/src/cardsLink.ts` `readSessionCards`), served with `serveWorkCards` (`sdk/js/src/workCards.ts`); Put on a board also carries `cards` (`apps/creative/src/handoff.ts` `toCanvas`) | a Canvas board with an arrival from a Creative session, asked by `useSessionNews` (`apps/canvas/src/sessionInStep.ts`) on open, on focus and every 60 s while on screen and focused; one quiet line, "3 new cards in <session> · Bring them in" | args exactly `{ back }` (the session's way back, re-checked by Creative); answer `{ lanes: [{ title, cards: [{ id, text }] }], at }`, at most 8 lanes, 40 cards a lane, 150 in all, titles 120, words 500, within 8 KB, `id` an opaque hash; the hand-off's `cards` is the shown cards' ids per group; nothing with either app's lab off | Canvas (adds the new cards at the end of their lane's frame, a new lane in a new frame, one Undo step; keeps the ids on this device, `mini.canvas.sessioncards.v1`) | names, ids of people, room entry ids, votes, vote counts and order, reactions, anything a veil hides, Builder's cards; cards taken out of the session are never removed or marked | `sdk/js/test/workCards.test.ts`, `ui/shell/src/state/workCardsMixed.test.ts`, `apps/creative/test/cardsLink.test.tsx`, `apps/canvas/test/sessionInStep.test.tsx` |

**Arriving.** Canvas puts a title text on a line of its own, one text under it with "From Creative · <date>" and the `about`
line, and a frame per group that has items (an empty lane is left out) side by side, with a sticky note per item, to the right of everything on the board (never on it), selects it, fits it in view and shows "From
Creative: <title>" with Undo, the way back and Dismiss; a view-only board, a board in its history, presenting, or one without
room says so and adds nothing. Builder opens Start with the prompt box filled in and focused and a note "From Canvas: <name>"
that can be dismissed. Creative shows the "Start a session about this" sheet over its list of sessions (never over a session
that is open, which stays as it was and comes back on Cancel): where it came from, the title, the kind
(Brainstorm unless the sender said), and the starting cards, each ticked; after Start session the cards kept go into the first
lane and the session's header says "From Canvas: <name>" with the way back for as long as Creative stays open (it is not kept
with the session).

**Trail (Labs).** With an app's `labsTrail` on, a hand-off it sends carries `trail`: the stops the work passed through before
the sender, oldest first, at most six. The receiver, with its own `labsTrail` on, reads it strictly (unknown keys dropped, each
stop's `back` checked again by the rule it already uses for that app, a bad stop left out, never refusing the hand-off for it),
adds the sender as the last stop and keeps that path on this device with what it made: Canvas against the shapes the arrival
put down (`mini.canvas.trails.v1`), Creative with the session it started (`mini.creative.trails.v1`), Builder with the app
Make it made (`mini.builder.trails.v1`). Its arrival note becomes a line of chips when the path has a stop before the sender,
and a later send from that thing carries the path on. With the lab off nothing of it is read, kept or sent. An earlier chip
also shows who is working there right now, as dots in their colours and a count in words, when the app that stop belongs to
has that board or session open (`work.here`, "Who is there now" in [trail.md](trail.md)). And what people said about an app
Builder sent out, the comments on its frames and the cards in its review session, comes back to that app's working screen
(`work.feedback`, "Feedback comes home" in [trail.md](trail.md)). Done on a note there goes back too: the comment or card shows
"Changed in Builder" to everyone who can see it ("Closing the loop" in [trail.md](trail.md)). When the app changes after it was
put on a board or sent for feedback in a session, its working screen offers one Update for both: the board is brought up to date
in place (new parts added, parts no longer in the app dimmed rather than deleted), and the review session gets one card no person
wrote, "What changed in <app>" ("Keeping the board and session in step" in [trail.md](trail.md)). With Builder's lab on, Get
feedback in a session also carries `outline` (the app's name and the words of its headings, buttons and fields, as `update`
sends it) so the session starts knowing what it was shown; Creative, with its lab on, keeps it in that session's room. A board a
session was put on also offers the cards added in that session since, in one quiet line, and brings them in at the end of their
lane's frame ("New cards from the session" in [trail.md](trail.md)). See
[trail.md](trail.md).

## What the script drives, and what stood in

Real: the Mini shell in Chrome, the Browser, the intent chooser, the Agent, Requests, the host's permission check, the file on disk, the Editor. Stood in: the model. A local OpenAI-compatible server (the same one `change-set.e2e.mjs` uses) answers with a `editor.write.v1` call and then a text; nothing else is faked.
