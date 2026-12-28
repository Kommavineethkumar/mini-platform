# How Mini apps work together

Status: decided 2026-11-07 (owner decision D6: the top bar serves many things, not only voice). Applies to every first-party and third-party app. The wire details live in [CONTRACT.md](CONTRACT.md) (§ 2 manifest, § 3.11 island activities, § 5 bridge, § 7 events); this page is the *why* and the rules every integration must follow.

Mini apps are installed, updated, disabled and crashed **independently**. Voice 2.0 may sit next to Island 1.0 today and Island 1.4 next month, or next to no Island at all. Nothing an app does for another app may depend on the other being there, being recent, or being alive.

## The rules

1. **Host-mediated only.** Frames never talk to each other: no `postMessage` between app frames, no shared `BroadcastChannel`, no shared storage keys, no direct URLs. Everything goes through the host (Rust: `notify`, capabilities) or the shell (`link.*`, `island.*`). The shell is the only party that sees both sides, so it is the only party that can check them.
2. **Declare it.** An app that offers an interface lists it under `provides`; an app that uses one lists it under `consumes` (with a semver range, and `optional: true` when it can live without). Both are in the manifest, validated at install (`mini-contract`), and shown at install review. An interface that is not declared does not exist for the broker.
3. **Negotiate at runtime.** The manifest says who *may*; a `link.hello` handshake says who *is*. A consumer is told `up` only after the chosen provider answered `link.open` in time, with the provider's version and the feature list they share. `down` always carries a reason.
4. **Validate at the boundary.** The host and the shell check every message that crosses (`parseActivityCall`, `parseLinkMessage`): shape, length, finite numbers, enums, byte limits. A malformed message is dropped (or answered with an error) and never forwarded. Receivers still ignore unknown fields.
5. **Degrade, never break.** Every consumer has a defined behaviour for each way the other side can be absent, listed below. "The other app is not installed" is a normal state, not an error to show.
6. **Time-box everything.** Opening a link, calling across it and a heartbeat all have a timeout. A silent provider is treated as gone.
7. **No shared mutable state.** The provider owns its state and *publishes* snapshots; the consumer renders the last snapshot and sends *calls*. There is no "set this field in the other app" and no state both sides write. Activities are owned by the app that started them; only that app can update or end them, and a press is delivered back to that app only.
8. **Evolve additively.** Within a major version fields and features are only added; readers ignore what they do not know and fill what is missing. A breaking change is a new major: ship it under a new id (for example `voice.session2`) next to the old one for at least one release, so both consumers keep working.
9. **Test the mix.** Every link has a contract test that runs the real consumer code against the real provider code in the version combinations that can exist in the wild: old caller / new host, new caller / old host, provider absent, consumer absent, provider crashed mid-session.

## Vocabulary

| term | meaning |
| --- | --- |
| **link** | a named, versioned interface between two apps, e.g. `voice.session`, `island.activities` |
| **provider** | the app that offers a link (owns the state and the behaviour) |
| **consumer** | the app that uses it |
| **broker** | the shell module (`ui/shell/src/state/islandLink.ts`) that matches them and relays |
| **presenter** | whoever draws island activities: the Island app, or the shell's built-in island when the app is absent |
| **activity** | one entry in the island (CONTRACT § 3.11) |

## Manifest

```jsonc
"provides": [ { "id": "voice.session", "version": "1.0.0", "features": ["level-signal"] } ],
"consumes": [ { "id": "voice.session", "range": "^1.0.0", "optional": true, "features": [] } ]
```

* `id`: lowercase dotted, at most 64 characters. `version`: full semver. `features`: short lowercase tokens (at most 16) for optional parts, so a minor version bump is not needed to say "I also do X".
* `range`: `*` or up to four space-separated comparators with **full** versions (`^1.0.0`, `~1.2.3`, `>=1.2.0 <2.0.0`, `=1.0.0`). Short forms such as `^1` are rejected: a range that means something different in two parsers is how mixed versions break.
* At most 16 of each. A host that does not know these keys ignores them (the fields are optional); the shell then falls back to the table of first-party apps it knows (`INFERRED`).
* `satisfies(version, range)` exists twice, in Rust (`mini-contract::range_matches`) and in TypeScript (`@mini/sdk/link`), and both are checked against `sdk/js/contract/link-ranges.cases.json`.

## Runtime handshake

All messages carry `mini: 1`. App → shell:

| message | meaning |
| --- | --- |
| `link.hello {link, role: "provider", version, features}` | I serve this link |
| `link.hello {link, role: "consumer", range, features}` | I want this link |
| `link.bye {link, role}` | I am done (or about to unload) |
| `link.ping {link, role}` | still here (every 3 s; 10 s of silence = stale) |
| `link.publish {link, kind: "state", data}` | provider snapshot, at most 8 KB of JSON |
| `link.publish {link, kind: "signal", data: number[]}` | 1 to 16 finite numbers, merged to one message per animation frame |
| `link.call {id, link, name, args}` | consumer asks the provider to do something (args at most 4 KB) |

Shell → app: `link.status {link, state: "up"|"down", peer?: {appId, version, features}, reason?}`, `link.data {link, kind, data}` (state and signal, consumers only), `link.result {re, ok, output?|error}` and, to a provider, the commands `link.open`, `link.close`, `link.call` (answered like any command within 2.5 s).

Reasons a link is down: `no_provider` (nothing installed that provides it), `disabled` (installed but turned off), `incompatible` (versions do not overlap), `missing_features` (a required feature is absent), `timeout` (the provider did not answer `link.open`), `stopped` (the provider's app was stopped), `crashed` (its frame went silent), `no_handler` (it does not implement this call), `refused` (it said no). The broker keeps the most specific reason and retries with a growing delay, trying another provider first.

Choice of provider when several fit: the highest version, then the lower app id (stable, and an update never flips it silently back and forth).

Limits and rates are in `LINK_LIMITS` (`sdk/js/src/link.ts`); the broker also caps publishes and calls per second per frame.

## Fallbacks

| situation | what happens |
| --- | --- |
| Island app not installed or disabled | the shell's built-in island presents the same activities (compact + expanded, actions work); Voice's own `main` view shows a voice indicator; the legacy `notify/island` call keeps working |
| Island app older than the shell wants | features it does not list are not used (no expanded card, say); the rest works |
| Island app crashes or hangs | after 10 s without a ping the broker marks the link down (`crashed`) and the built-in island takes over at once; when the app comes back and says hello again, it takes over again |
| Voice not installed / disabled | Island's voice surface is hidden and its Voice controls do not render; every other activity is unaffected. The old `dev.mini.voice-island` is retired by the migration |
| Voice older (1.x without a feature) | features are negotiated: Island draws the level meter only if `level-signal` is in the shared list |
| Voice crashes mid-session | the consumer gets `down (crashed)`, drops the voice surface and keeps the last words for a moment; the recording activity Voice published is ended by the host when its app stops |
| host older than the app (no `notify/activity`) | the client falls back to `notify/island {state, text, progress}`, which every host has; the app loses actions and the expanded card, nothing else |
| host newer than the app (an app that only knows `notify/island`) | the shell shows the old call as a basic activity (the reserved id `@island`, kind and priority from the state) in every presenter |
| a call to an app that does not implement it | `no_handler`, never a hang |
| a malformed message | dropped at the boundary, counted, and the sender's next valid message works as normal |

## What the shell does for the island (D6)

* **Activities** are registered in the shell (one registry, pure code in `@mini/sdk/activities`): at most 3 visible, ordered by priority, running before ended, then the earliest start; the rest sit behind a count. The host only validates and routes (`notify/activity` → the app-scoped event `island.activity`), so a restarted host loses nothing the shell does not also hold, and a restarted shell is refilled by the apps that start again.
* **The top-bar takeover** (the whole bar, or the full stage) is a capability of the **Island** app, not Voice. Voice is the provider of the *voice activity*; Island decides how to show it. The shell honours `island.mode` from `dev.mini.island` (and, until the migration is done, `dev.mini.voice-island`).
* **Audio level** flows Voice → shell → Island as a `signal` of one number. See "Level signal" below.
* **Input** flows the other way as `link.call`: `start`, `press`, `release`, `orb`, `done`, `mute`, `retry`, `end`, `stopSpeaking`, `say`, `keep` (the closing countdown's Keep listening). `start` with `{call: {id, title, kind}}` calls a bot or a chat, and `{call: {}}` the main Agent (feature `calls`; an older Voice starts an ordinary session). Voice stays the only party that touches the microphone and the model.
* **A text read aloud** in Voice's own view shares the one voice with the session. That view says so with `reading` (`{id, on, at, of}`) and the state carries the id in `reading` ("" when nothing is read; an older Voice never sets it). When a talk begins, `voice.stop.v1` is called or another view reads, the id goes and the view stops; Mini's own words wait up to 300 ms for that. While it reads there is an ordinary activity, `voice.reading` ("Reading aloud", with Stop), which never says what is read. `reading` is one of the calls Voice answers to its own view only (`apps/voice/src/core/ownCalls.ts`).

### Level signal

Source: the shell's microphone bridge (`mic.level`, CONTRACT § 5) at 25 Hz by default, or up to 60 Hz when the app asks for it with `levelHz` (10 to 60). Voice asks for 60. Voice republishes each value with `link.publish {kind: "signal"}`; the broker keeps only the newest value per link and relays at most once per animation frame (`schedule` is `requestAnimationFrame`, with a 50 ms timer for a window that is not painting). The consumer draws from the last value on its own frame, so a slow consumer never builds a queue and a hidden window costs nothing. Measured numbers are in "Measurements" at the end.

## Shortcut

The voice shortcut is the person's, set in Settings, never the app's. It is an accelerator string with physical key codes (`Mod+Shift+Space`, `Ctrl+Alt+Shift+Super+KeyM`; `Mod` is Command on macOS and Control elsewhere, written ✦ for the four-modifier chord). The default is `Mod+Shift+Space`, which types no character in a focused field. Rules (`@mini/sdk/shortcut`): a modifier is required except for F-keys; Windows rejects F12 and the Office-launcher chords (`Ctrl+Shift+Alt+Win` with W, T, Y, O, P, D, L, X, N or Space); chords on the Windows key and Shift-only or Option-only chords are accepted with a warning. The recorder shows the physical keys, not the typed character, and there is no "Caps Lock as Hyper" remapper.

Inside the shell the key works while the shell has the keyboard (press and release, so hold-to-talk works). For a *global* shortcut the shell sends `{type: "shortcut.register", name: "voice", accelerator}` to the desktop; the desktop answers `__MINI_SHELL__.shortcutResult({name, ok, reason})` (a refusal reverts the saved setting and tells the person) and reports `__MINI_SHELL__.globalShortcuts({supported, reason})`, with `supported: false` on a Wayland-only session where registering succeeds but never fires, so the shell says so instead of leaving a dead key. Key release is reported on macOS, Windows and X11, so hold-to-talk can be global there.

## Installing and removing Island

The Island app needs no permission (`capabilities: []`) and no restart. The shell watches the apps list: as soon as `dev.mini.island` is installed and enabled with its `bar` view, it mounts the view; the built-in island stays for the moment the app needs to load and say `link.hello`, then the app's pill replaces it. Removing or disabling the app, or 10 s without a ping, brings the built-in island back at once. A toast says what happened: the first time, what the island shows; on removal, that the built-in island is back. Settings > General > "Top-bar island" shows which one is active (`state/islandChoice.ts`). The retired Voice Island keeps the band only while neither Island nor Voice is installed.

## One app, several installs

An app can be installed for the person (Personal), for a workspace or project, and by the organisation (portal). The host (`GET /api/v1/apps`) returns **one row per app id** with `installs`: one entry per scope that applies in the current context (`scope`, `version`, `enabled`, `required`, `source`, `active`). The shell shows one Library entry per app id with a badge per scope and its version ("Organisation Acme 1.3.0", "Personal 1.2.0"); catalog entries of the same package (built-in and portal) are merged into one card.

**Which install runs:** the most specific scope that applies here, among the *enabled* installs: project, then workspace, then organisation, then personal. A switched-off install never hides a working one. Only that install runs and is launched; the others stay installed and take over when it is removed, disabled or the context changes (a personal copy runs outside the organisation's workspaces). Uninstalling, disabling or updating one scope never touches another: grants, tokens-of-the-last-install and package files go only when the last install is removed. The list for views and launchers is `dedupedApps()` in `ui/shell/src/state`.

**Which copy counts as the real one** is decided by where it came from, not by what its manifest says: for an id in Mini's namespace (`dev.mini.*`) a copy that did not come from the bundled catalogue is never installed from a portal or a file (CONTRACT § 1), and among enabled copies the first-party one runs first whatever the scope. A developer-mode link of such an id is allowed but marked `firstParty: false` and does not take over the island.

## An app's own things in the person's other places

An app sees one workspace or project at a time. To let a person find what they made in another one, ask `mini.places.count()` whether there is another place, show one button, and call `mini.places.read("<room>")` when they press it (CONTRACT § 5, "This app's own room in the person's other places"). Open what they pick with `openView({context, params})`; the app then runs there with that place's own rights.
Never read before the press, check every value as data from outside, and drop the answer when the list closes. Draw `failed` places as "could not be read now" and show nothing at all when the count is 0.
The shell answers only the apps and rooms listed in `ui/shell/src/state/elsewhere.ts` (Creative's `sessions` today). Adding one is a deliberate step with a review: the app learns which other workspaces, projects and organisations the person has.

To let a person take something to another place, call `mini.places.take({view, params, carries, what})` when they press for it (CONTRACT § 5, "Taking something to another place"). They choose the place in Mini's own dialog and your `view` opens there with `params`: show what came, and add it only on their press. Say `carries: "words"` whenever anything a person wrote goes along; a team's words stay in its organisation. The app never learns which place was chosen. Only for the apps listed in `ui/shell/src/state/takeTo.ts` (Creative today).

You need nothing for "Another project…" in the "Send to…" window (Labs): Mini opens your view for `share.text`, `share.url` or `create.event` in the other project. Its `data` has the words alone, with no `back`, and `from` may name an app that is not there (CONTRACT § 3.8, "To another project").

To let a person bring something from another place, call `mini.places.look(context, "<room>")` for the one place and thing they picked (CONTRACT § 5, "Looking into one room of another place"), show what may be brought, and add only what they tick. The shell refuses a team's room outside its organisation. Apply your own rules about what is hidden from this person before you show anything.

## `linked.items`: an interface consumed by action

Status: v1, 2026-12. For app authors: [developer/linked-items.md](../developer/linked-items.md); the design is [design/item-links.md](design/item-links.md) and the parsers are `@mini/sdk/linked`. It works as `kept.items` below does: an app declares it and answers one read-only worker action, `<ns>.linked.items.v1`, which says what the items of some keys are called. Platform tools is the one consumer, with `actions.invoke` narrowed to `*.linked.items.v1`. An app that is absent, off, slow or refuses costs the rows of its own items and nothing else.

## `kept.items`: an interface consumed by action

Status: v1, 2026-12. The full page for app authors is [developer/kept-items.md](../developer/kept-items.md); the shapes and parsers are `@mini/sdk/kept`.

Notes is the one place where a person sees what every app keeps (notes, clips, Agent memory and skills, Browser bookmarks). Each app keeps owning and storing its things (D41, D19); Notes only shows rows and opens them in the owner's own view.

**It is not a frame link, and that is on purpose.** A frame link (`voice.session`, `island.activities`) needs both apps' frames alive, and the shell relays between them. The questions Notes asks ("what do you keep about this page?") must be answered when the provider has no window open, from its **worker**, and under the **provider's** own rules. So the provider declares the interface the usual way and answers two read-only worker actions; the consumer calls them through the dispatcher (`actions.invoke`). The host checks the call (grant, the target's rules, input), runs it in the provider's worker with the consumer as the actor, and logs it. There is no `link.*` handshake and no broker.

```jsonc
// provider (Agent, Browser, Reader, Articles)
"provides": [ { "id": "kept.items", "version": "1.2.0", "features": ["list", "about", "item"] } ]
// actions `<ns>.kept.list.v1`, `<ns>.kept.about.v1` and, optional, `<ns>.kept.item.v1`: "sideEffect": "none", "handler": "worker"

// consumer (Notes)
"consumes": [ { "id": "kept.items", "range": "^1.0.0", "optional": true } ],
"capabilities": [ { "id": "actions.invoke", "reason": "…", "actions": ["*.kept.list.v1", "*.kept.about.v1", "*.kept.item.v1", /* and Notes' run ids */] } ]
```

How the rules above apply:

1. **Host-mediated:** every call goes through `actions.invoke`; frames never meet.
2. **Declared:** `provides` / `consumes` as above. The consumer's `actions.invoke` is narrowed to the action tails (`mini_contract::invoke_scope`), so for `kept.items` the grant the person gives reaches these reads without naming any provider. Notes' list also names the exact ids of a note that runs (`recipes.note.*`, `moldable.notebook.*`, runs-RN1 to RN4), so its grant reaches those too and nothing else. A tail reaches only actions with `"sideEffect": "none"`: the host refuses a tail match on anything else (`action_not_declared`), so an action that changes something must be named by its exact id.
3. **Negotiated at runtime:** the consumer finds providers in the action catalogue (`actions.invoke` op `list`: enabled apps that apply in the current context) by the action ids, read-only and worker-handled (`findKeptProviders`). The action id carries the major version (`.v1`); a v2 ships new ids beside the old.
4. **Validated at the boundary:** `parseKeptList`, `parseKeptAbout`, `parseKeptSubject` drop, cut and cap (developer/kept-items.md has the table). Rows are labelled with the app the consumer asked, never an app named in the data.
5. **Degrade:** see the table below.
6. **Time-boxed:** 2.5 s per call; the consumer shows its own content at once and each provider's as it answers.
7. **No shared state:** the consumer keeps answers in memory for seconds, never on disk, and never returns them from its own actions (`notes.about.v1`, `notes.list.v1`, `notes.search.v1` stay Notes-only), so no agent or app can read another app's kept things through Notes.
8. **Additive:** unknown fields are dropped at the boundary; optional fields can be added within v1. 1.1 adds one optional read-only action, `<ns>.kept.item.v1` (feature `item`): one row's fuller plain text and a few labelled facts, asked only when the person opens that row in Notes' sources rail; the consumer's narrowed `actions.invoke` lists `*.kept.item.v1` too, and a provider without it shows the row alone.
9. **Tested in the mix:** `apps/notes/test/kept.contract.test.ts` runs the real Notes client against fake providers built to the spec (absent, disabled, slow, failing, refusing, asking, malformed, oversized, two at once); `apps/notes/test/kept-contract.ts` takes a real provider's raw reply.

| situation | what happens |
| --- | --- |
| no provider installed, or switched off | not in the catalogue: nothing is called, nothing is shown |
| provider uninstalled between the catalogue read and the call | `not_found`: that provider shows nothing |
| provider slow | after 2.5 s it shows nothing; a late answer is dropped |
| provider fails, or a rule denies the call | that provider shows nothing; Notes' own sections and other providers are untouched |
| a rule the person made says *ask* | the call is `pending` (one request in Requests); Notes stops calling that app for the life of its view |
| answer malformed or oversized | bad rows and sections dropped, text cut, counts capped; nonsense shows nothing |
| consumer on an older host (no `actions` narrowing) | the narrowing key is ignored and `actions.invoke` is unnarrowed; everything else works |
| host older than `actions.invoke/list` | no catalogue: no providers, Notes shows its own sections only |

## `dates.items`: the days an app knows, beside the person's events

Status: v1, 2026-12, part of Labs (Schedule, "Dates from your apps"). The full page for app authors is
[developer/dates-items.md](../developer/dates-items.md); the shapes, limits and parsers are `@mini/sdk/dates`.

A trip, a bill, a chore or a birthday has a day, and Schedule is where a person looks at days. Each app keeps its things and
answers one read-only worker action, `<ns>.dates.list.v1` with `{ from, to }`, consumed by action for the same reasons as
`kept.items`: no window needs to be open, the provider's own rules apply, and the host logs the call. Trips, Bills, Chores,
Keep in touch, Cookbook, Shared costs (the costs that come every month), the Portal (project target dates and milestones), Canvas (what stands on a board's timelines) and the Reader (dates circled in PDFs, with its Labs switch on) provide it; Schedule consumes it, `optional`.

What is different from `kept.items`:

1. **Picked, not found.** Schedule lists the providers, and asks only those the person switched on.
2. **Only the person.** A provider answers Schedule itself or the person, and refuses every other app and every assistant,
   also one that works for either (`mayReadDates`). Schedule never returns another app's dates from its own actions, never
   writes them to a schedule and never keeps them: `schedule.events.list.v1` is as it was. Both sides have a test for it.
3. **No amounts, codes or addresses.** A calendar is often on a shared screen. A provider gives a name and a day.
4. **A press goes home.** Each date says a view and params of the provider's own app; Schedule opens that app, whatever an
   answer says.
5. **A team's own apps stand there for everyone.** The shared records of an app made in Builder can be put on the team's Schedule
   by anyone who may change it, without the Labs switch, and moved from there: [design/made-app-links.md](design/made-app-links.md).
6. **Home asks too, for apps that are not from Mini.** With the Labs switch "Your work across workspaces" on, Home asks them as the
   person for the next seven days and lists what is theirs. In a team's workspace that is only what says `yours: true`.

| situation | what happens |
| --- | --- |
| no provider installed | the picker says which apps have dates |
| a picked app is removed or switched off | its dates go; it stays picked and comes back with the app |
| a provider is slow (4 s), fails or answers nonsense | what was read before stays, and the picker says it did not answer |
| a date is malformed | that one is dropped, never moved to another day |
| one app has many dates on a day | in a week or month its first two, then "3 more from Chores"; a single day shows all |

## `work.here`: a frame link for who is working somewhere now

Status: v1.2, 2026-12, part of Trail (Labs). The full rules are in [design/trail.md](design/trail.md), "Who is there now"; the
shapes and parsers are `@mini/sdk` `workHere.ts`. Unlike `kept.items` it is a frame link on purpose: who is in a room is known
only to a frame that has the room open, and nobody should be put in a room just to be asked. Canvas provides
`work.here.canvas`, Creative `work.here.creative` (one id per provider, because the broker binds a consumer to one provider per
link); Canvas, Creative and Builder consume both, `optional`. One call, `here` with `{ back }`; the answer is `{ count, hues, at }`,
at most three presence colours and never a name or id. No provider, `down`, an error or a timeout all read as nobody.
`ui/shell/src/state/workHereMixed.test.ts` runs the real broker with the real provider helper and parser.

## `work.feedback`: a frame link for what people said about work Builder sent out

Status: v1.11, 2026-12, part of Trail (Labs). The full rules are in [design/trail.md](design/trail.md), "Feedback comes home"; the
shapes and parsers are `@mini/sdk` `workFeedback.ts`. Canvas provides `work.feedback.canvas`, Creative `work.feedback.creative`
(one id per provider, as for `work.here`); Builder consumes both, `optional`, Canvas consumes `work.feedback.creative`,
`optional`, for 1.6's `talk`, 1.10's `talk-live` and 1.11's `review-live`, and Creative consumes `work.feedback.canvas`, `optional`, for 1.7's `boards`. One call, `notes` with `{ project }`; the answer is
`{ notes: [{ id, text, part?, at, resolved?, answered?, answers? }], place: { title, back } }`, text only, at most 50 notes and 8 KB.
Providers read their own stored rooms with presence off, so nobody is put in a room to be asked; a slow read answers with the
last answer. No provider, `down`, an error or a timeout all read as nothing came back.
1.1 (feature `answered`) adds a second call, `answered` with exactly `{ project, id, done }` (`parseWorkFeedbackAnswer`): Builder's
Done on a note marks that comment or card "Changed in Builder" where it was written, and `done: false` takes the mark back. The
answer is `{ ok }` and nothing else; a note that carries the mark comes back with `answered: true`. The consumer keeps `^1.0.0`:
a 1.0 provider answers the unknown call with nothing, which reads as not marked, and Builder's own Done still holds.
1.2 (feature `update`) adds `update` with exactly `{ project, outline }`, the outline being the app's name and the words of its
headings, buttons and fields (`{ title, groups: [{ title, items }] }`, title 120, 8 groups, 40 items each, words cut;
`parseWorkFeedbackUpdate`, `fitWorkOutline`): Canvas brings the board that app was put on up to date in place, as one Undo step,
dimming parts no longer in the app instead of deleting them; Creative tells the newest review session started from that app what
changed, in one card written by no person ("What changed in <app>", never touching people's cards). The answer is
`{ ok, added, gone }`, counts only, from either. Builder asks each place it sent the app to and that is behind, with one press, and
only a provider that says `update`; anything else reads as that app not being open, and a place it never sent to is never asked.
1.3 (feature `ask`) adds `ask` with exactly `{ project, question }`, the question one line of 1 to 140 characters
(`parseWorkQuestion`, `parseWorkFeedbackQuestion`; strict: a line break, a tab or a control character refuses it rather than
being cut or joined). Creative puts it in the newest review session started from that app as one card written by no person
(`fromApp: { app: "builder", at, ask: true }`) and answers `{ ok: true, id }`, `id` an opaque hash of that card, or `{ ok: false }`
for no such session, a view-only or ended one, or three questions there still without an answer. A note that answers it (a card
right under it in its lane, or stacked on it) comes back from `notes` with `answers: <that id>`; the question itself never does.
Canvas serves the same call on `work.feedback.canvas` (its manifest and the catalog say `1.12.0` with `answered`, `update`, `ask`,
`screen`, `made`, `boards`, `talk-key`, `talk-board`, `board`; 1.9's `talk-board` with exactly `{ key }` answers which board holds the frame
that talk is about, `{ ok: true, board: { name, back } }`, `{ ok: true }` or `{ ok: false }`, asked by Creative's "Where this session is"):
it opens one comment thread with no author (`fromApp: { app: "builder", at, ask: true }`) on that project's newest arrival on the
shared board, pinned to the arrival's heading, and answers `{ ok: true, id }`, `id` an opaque hash of the board and the thread,
or `{ ok: false }` for no arrival, a view-only board, Board history, presenting, or three questions there still open. Each reply
in that thread comes back from `notes` as a note with `answers: <that id>`, its words only (no name, no person id), and
`resolved: true` once the thread is resolved; the question itself never does. Builder offers each place only when its provider
says `ask` (`asks(app)` and `question(project, question, app)` on the consumer source), so an older Canvas or Creative simply is
not offered; the consumer still keeps `^1.0.0`.
1.4 (feature `screen`, Canvas and Creative) lets `update` carry `screen` beside the outline: exactly `{ project, outline, screen }`, the
screen being the app's parts in page order, at most 40, each exactly `{ k, t }` with `k` one of `heading`, `button`, `field` and
`t` cut to 60 characters (`parseWorkScreenStrict`; any other key, kind or empty list refuses the call; `readWorkScreen` reads the
same shape gently from a hand-off; `compareWorkScreens` compares two screens part for part, as Builder's Sketch panel and Creative's
peek do). Canvas keeps a board drawn as a sketch of the screen in step part by part ("A sketch of the
screen" in [design/trail.md](design/trail.md)). `fitWorkUpdate` cuts the words of both to fit the link, and leaves the screen out
rather than send half of one. Builder sends it only to a place that says `screen`; a provider that does not serve it refuses
an update that carries it. Creative serves 1.4 too (its manifest and the catalog say `1.4.0` with `answered`, `update`, `ask`,
`screen`): it keeps the screen beside the outline in the review session's room (`o:builder`, read strictly, dropped by an update
without one) and shows the session a small read-only sketch of the app ("The screen in the session" in
[design/trail.md](design/trail.md)); a new screen alone writes no card and answers 0 new, 0 gone.
1.5 (feature `made`, Canvas only) adds `made` with exactly `{ frame, project, name }` or `{ frame, board, project, name }`
(`parseWorkFeedbackMade`; strict: any other key, a frame that is not the board's ids, a name with a line break or control
character, or over 120 characters, or args over 1 KB refuse it). A screen drawn on a board went to Builder with "Make an app from
this"; once the app is built, Builder says which frame became it, the frame and board as the hand-off's way back named them.
Canvas checks the frame is one shape on that board and a frame, keeps it as that app's sketch (as if Builder had drawn it, so
`notes` and `update` treat it the same) and answers `{ ok }`; a frame not there, not a frame, a board not open here or an empty
frame answer `{ ok: false }`. Builder sends it once, only to a Canvas that lists `made` (`made(m)` on the consumer source answers
`made`, `refused` or `absent`), and the consumer still keeps `^1.0.0` ("The sketch knows its app" in
[design/trail.md](design/trail.md)).
Creative serves 1.5 too (its manifest and the catalog say `1.5.0` with `answered`, `update`, `ask`, `screen`, `made`), with its
own `made`: exactly `{ sketchKey, project, name }` or `{ sketchKey, project, name, screen }` (`parseWorkFeedbackReviewMade`;
`sketchKey` 16 letters and digits, the name as for Canvas's `made`, `screen` as strict as `update`'s; any other key or args over
4 KB refuse it; `fitWorkReviewMade` cuts the screen's words to fit, else leaves it out). A sketch reviewed in a Creative session
carried a random key from Canvas; the app made from it carries the same key to Builder, and once the app is built Builder tells
Creative, which finds the session started with that key on this device and keeps the app there as a review session from Builder
keeps it, so `notes`, `update` and `ask` reach it as one of that app's sessions. The answer is `{ ok }`; no such session here, a
view-only one or another key answers `{ ok: false }`. Builder sends it once, only to a Creative that lists `made`
(`reviewMade(m)` on the consumer source answers `made`, `refused` or `absent`), and the consumer still keeps `^1.0.0` ("The review
follows the sketch into the app" in [design/trail.md](design/trail.md)).
1.6 (feature `talk`, Creative only; its manifest and the catalog say `1.6.0` with `answered`, `update`, `ask`, `screen`, `made`,
`talk`; Canvas's still say `1.5.0`) adds `talk` with exactly `{ key }` (`parseWorkFeedbackTalkAsk`; the key 16 letters and digits,
any other key or field refuses it): the random key a Canvas "Talk it over" carried ("Pick the talk up again"). Creative looks up
which session that key started on this device and answers `{ ok: true, started: false }` when none was, or it is no longer listed
in this workspace; else `{ ok: true, started: true }`, with `cards` and `done` when it could read the session (with presence off):
how many cards people wrote about a part of the screen there are, and how many are done (in the kind's settled lane, a review's
Works well, or marked "Changed in Builder"). Counts only, whole numbers, `done` at most `cards`, at most 1000; `{ ok: false }` when
it cannot tell or is late. `parseWorkFeedbackTalk` reads exactly those shapes and anything else as no answer. Canvas asks once when
the list "Saved sketch and current frame" opens, only a Creative that lists `talk` (`talk(key)` on the consumer source answers
`none`, `started` or `absent`), and with no answer keeps what it showed before ("How the talk is going" in
[design/trail.md](design/trail.md)).
1.7 (feature `boards`, Canvas only; its manifest and the catalog say `1.7.0` with `answered`, `update`, `ask`, `screen`, `made`,
`boards`; Creative's still say `1.6.0`) adds `boards` with exactly `{ session }` (`parseWorkFeedbackBoardsAsk`; a Creative session's
id as its way back carries it, any other key or field refuses it). Canvas finds that session's arrivals in its Trail book (the
newest per board, only the shared board of its current workspace or project and this workspace's copies on this device, left out
when the board is open there and the arrival is gone) and answers `{ ok: true, boards: [{ name, older?, back }] }`: at most 8,
newest first, the board's name one line of at most 120, `older` a boolean only when Canvas can tell (by the card ids kept with
the arrival, `mini.canvas.sessioncards.v1`, against Creative's cards now over `work.cards.creative`, asked only then and given up
before the call's deadline), and `back` a Canvas link to the arrival's frames (`go`, with `board` for a copy), words only, at most
512 characters of JSON. `{ ok: false }` when it cannot tell or is late. `parseWorkFeedbackBoards` reads exactly those shapes and
anything else as no answer; Creative reads each `back` again by its own rule before it opens anything. Creative asks when a session
opens and when its "Where this session is" panel opens, only a Canvas that lists `boards` (`boards(session)` on the consumer source
answers `known` or `absent`), and with no answer shows what it showed before ("Where this session is" in
[design/trail.md](design/trail.md)). No card words, names, ids of people or votes travel either way.
1.8 (Canvas feature `talk-key`, Creative feature `talk-back`; both manifests and the catalog say `1.8.0`, Canvas's list ending in
`talk-key`, Creative's in `talk`, `talk-back`) lets Builder show the talk about the frame an app was made from. Builder calls
`talk-key` on Canvas with exactly `{ project }` (`parseWorkFeedbackTalkKeyAsk`); Canvas answers `{ ok: true, key }` with the
16-letter key of the newest talk about the frame it keeps as that app's sketch, `{ ok: true }` for none, or `{ ok: false }`
(`parseWorkFeedbackTalkKey`). Builder then calls `talk` on Creative with exactly `{ key, back: true }` (`parseWorkFeedbackTalkArgs`),
only when Creative lists `talk-back`; a started talk's answer then also carries `back`, the session's way back, words only, as a
`notes` answer's. A reply carries `back` only when asked, so Canvas's 1.6 `talk` sees no change, and a Creative without the feature
refuses `back`. Builder asks when the app's working screen opens and when its "Where this app is" panel opens ("The talk in Where
this app is" in [design/trail.md](design/trail.md)). Only the project id and the talk key travel out; no card words, names, ids of
people or votes come back.
1.10 (Creative feature `talk-live`; both manifests and the catalog say `1.10.0`, Creative's list ending in `talk`, `talk-back`,
`talk-live`) says whether anyone is in a talk right now. Canvas (the frame's made mark) and Builder ("Where this app is") call
`talk-live` on Creative with exactly `{ key }` (`parseWorkFeedbackTalkLiveAsk`), only when Creative lists `talk-live`; Creative
answers `{ ok: true, here }` with `here` a whole number 0 to 999 (people in that talk's session now, one per person, counted from
a session room it already has open on that device), `{ ok: true }` when it cannot tell (no such talk, or the session is not open
there: Creative never opens a room to look, which would put the person in it), or `{ ok: false }`. `parseWorkFeedbackTalkLive` reads
exactly those keys and anything else as no answer; `workTalkLiveHere` gives the count to show, 1 or more, else nothing. It is a
separate read-only call rather than a flag on `talk`, because `talk` reads the session's cards and `talk-live` is asked again while
a mark is on screen (every 30 s, on focus, never while hidden). With no count, the asker shows nothing more and never says nobody
is there ("Live across apps" in [design/trail.md](design/trail.md)). Only the talk key travels out and only the count comes back:
no names, ids, colours or presence entries.
1.11 (Creative feature `review-live`; both manifests and the catalog said `1.11.0` then and say `1.12.0` now, Creative's list ending in `talk-live`,
`review-live`) says the same of the review a sketch was sent to before it was built. Canvas (the frame's made mark and Where this
frame went's review row) calls `review-live` on Creative with exactly `{ sketch }`, the sketch's 16-letter key it sent the review
with; Builder (the review session's row in "Where this app is") with exactly `{ sketch, session }`, the key kept with the app's
sketch and the session its row names from Creative's own `notes` answer (`parseWorkFeedbackReviewLiveAsk`), only when Creative lists
`review-live`. Creative answers as for `talk-live`, read by the same `parseWorkFeedbackTalkLive`: a count only from the session this
device's record started with that key, still listed, open here, whose kept sketch carries the same key; with `session`, only when it
is that session; else `{ ok: true }`. A call of its own, not a second shape of `talk-live`, because the two keys name different
things in different records, so each has its feature ("Live across apps", "Live in the review too", in
[design/trail.md](design/trail.md)). Only the sketch's key (and, from Builder, a session id Creative gave it) travels out; only the
count comes back.
`ui/shell/src/state/workFeedbackMixed.test.ts` runs the real broker with the real provider helper and parser.

## `coding.lastrun`: a frame link for the errors of the last run

Status: v1.3, 2026-12, part of "Errors from your last run, in the code" (Labs) and of "From your work" in the Agent. The shapes and
parsers are `@mini/sdk/last-run` (`sdk/js/src/lastRun.ts`). Terminal provides it. The Editor consumes it, `optional`, only while its
switch `labsRunErrors` is on; the Agent, `optional`, only while its Add menu is open. Terminal refuses any other consumer (`refused`). It follows its sessions for it only while the link is open: with nobody there it
reads nothing and loads nothing, and the state it leaves behind is `{ v: 1, run: null }`.
The state is one run: the last command, of all sessions of that view, that failed and named places in files, and what came of it
when the same command ran again (running, fewer errors left, passed). A finished check of `tsc -w` counts as a run when the errors
read are as many as tsc says it found. At most 40 places with 160 characters each, fewer where 8 KB would not hold them; the counts
are always the whole ones. A command Terminal did not keep is `null`, and what looks like a secret is covered in the command and in
every message, whatever the person's own setting for the screen is.
One call, `again` with `{ id }`, the id of the run in the state. It **never runs anything**: `terminal.last.run.v1` takes only the
person's own press, and a link call is an app's word. The provider brings that session forward and puts the run's own command at its
prompt, only when the shell is connected, idle, at an empty prompt and in the folder the command ran in; the person presses Enter.
The answer is `{ ok: true }` or `{ ok: false, say }` with the reason in plain words. No provider, `down` or a timeout: the marks of
the run that is known stay, and the list does not offer it.
1.1 adds a second call, `read` with `{ id }`, answered only to the Agent, which asks for `^1.1.0` and calls it when the person presses
"Last errors in Terminal". The answer is `{ ok: true, title, text, ran? }`, the very attachment of Terminal's "Ask the Agent about it"
(`askLastIntent`: secrets covered, at most 40,000 characters), or `{ ok: false, say }`. `again` stays the Editor's alone. For a run that
runs again or watches, and when no answer comes, the Agent uses the places the state names and says that the full output is not there.
1.2 adds an optional field to the state, `run.tests`, when the command ran tests (`ui/kit/src/testResults.ts` reads vitest, jest,
`node --test`, pytest, `cargo test` and `go test`): `{ failed, list: [{ name, path, line?, words?, passed? }], whole }`. `failed` is the
runner's own count. `list` holds at most 40 tests that failed, `name` being the groups and the test's own name with ` > ` between them;
after only those ran again (or the whole command) and passed, the same tests with `passed`. `whole` names files of which every test ran,
so one that is not in `list` passed; it is empty whenever the list is not complete. A test whose file is not known by its full path is
left out. The Editor keeps asking for `^1.0.0`: without the field it shows no results beside tests. An older Editor ignores the field.
1.3 adds errors of a command that keeps running (`apps/terminal/src/serverErrors.ts`: Vite, Next, webpack, esbuild, Node, nodemon, tsx,
uvicorn, Flask, Django, Rails, Go and cargo watch): a run with `watching`, `exit: 1`, no `tries` or `left`, and `server: true` when the
command said where it serves. `endedAt - took` is when the program last took in the files, so a file written after that is another text.
When the errors go, the state is the run told before them, or `null`. The call `dismiss` with `{ id }`, the Editor's alone, says that the
person has seen them. An older Editor shows such a run as one of a watch mode.
1.3 also adds the call, `ended` with `{ command, cwd, exit, endedAt }`, from the Editor alone, about a command it ran itself ("Run and fix").
It runs nothing. While "What to do after a command fails" is on in Terminal, a pass has Terminal remember how the project's files are
(`apps/terminal/src/since`), and a failure is answered with `{ passedAt, changed, since? }`: when the command last passed, in either
app, how many files are different since (`null`: not known), and those files as `show.changes` takes them (`@mini/sdk/since-pass`).
Anything else is answered with `null` (an older Terminal: `{ ok: false }`), and nothing is said.
`ui/shell/src/state/lastRunMixed.test.ts` runs the real broker with both sides of the shapes.

## `coding.values`: a frame link for the values that added lines print

Status: v1.0, 2026-12, part of "See a value when it runs" (Labs, `labsSeeValue` in the Editor). The shapes and parsers are
`@mini/sdk/shown-values` (`sdk/js/src/shownValues.ts`). Terminal provides it; the Editor consumes it, `optional`, only while its switch is
on, and Terminal refuses any other consumer. While nobody is there Terminal reads and loads nothing for it.
A line that the Editor added prints `mini:` with four letters or digits, and a value. Terminal reads finished lines from its own screen
and publishes `{ v: 1, runs, places }`, at most every 300 ms: the last four commands, and for each mark the newest run that printed it,
how often it did, and the last value. The marks are the whole address. What a program prints names no file and no line, so all it can do
is put words beside a line that already holds that mark. At most 200 places, 20 values each, 300 characters a value, shorter where many
places share the 8 KB of a state. What looks like a secret is covered before it is published. One call, `list` with `{ id, run }`, answers
`{ ok: true, values }`, newest first. Nothing is kept on disk.

## `editor.front`: a frame link for the file in front in the Editor

Status: v1.0, 2026-12, part of "From your work" in the Agent's Add menu. The shape and parser are `@mini/sdk/editor-front`
(`sdk/js/src/editorFront.ts`). The Editor provides it (`apps/editor/src/frontLink.ts`), the Agent consumes it, `optional`, only while
its Add menu is open, and so does Terminal, only while its tab menu or its profiles menu is open, for "New tab in the Editor's folder"
(`apps/terminal/src/editorFolder.tsx`: it uses the folder alone); the Editor refuses any other consumer and tells nothing while nobody asks.
The state is `{ v: 1, file }`, `file` exactly `{ path, name, line, selection?: { from, to }, unsaved? }` or `null`. `path` is relative to
the workspace folder. It holds none of the file's words: the Agent reads the saved file with `editor.read.v1` when the person presses, and
says so when there are edits that are not saved. `null` for a draft, a file from outside the folder, one that is not text and one that may
hold passwords or keys by its path (`maySecret`; the Agent checks that again). No calls. With two Editor panes the shell picks one.
The mixed test is in `ui/shell/src/state/lastRunMixed.test.ts`.

## `coding.checks`: a frame link for how a fix went

Status: v1.0, 2026-12. The shapes and parsers are `@mini/sdk/coding-checks` (`sdk/js/src/codingChecks.ts`). Terminal provides it, the
Agent consumes it, `optional`, only while "Run … again to check the fix" is on screen; Terminal refuses any other consumer.
The state is `{ v: 1, checks: [{ chat, command, folder, running, last }] }`, at most 8, `last` being `{ startedAt, endedAt, exit, errors }`
or null: only commands the Agent named itself, each beside the chat id it gave (with "Put in Terminal", or by `follow`). Nothing else
that ran is told. Calls: `follow { chat, command, cwd?, session, since }` keeps the command for a session that is open, without showing,
typing or running anything; `result { chat }`, on the person's press on "Add the result", answers with the words and the attachment
"Tell the Agent it still fails" would hand over, or `{ ok: false, say }` once another command ran there. Without Terminal the line stays
as it was. `ui/shell/src/state/codingChecksMixed.test.ts` runs the real broker with the manifests both apps ship.

## `agent.changes`: a frame link for putting one file back to before a run

Status: v1.0, 2026-12. The shapes and parsers are `@mini/sdk/agent-changes` (`sdk/js/src/agentChanges.ts`). The Agent provides it
(`apps/agent/src/changesLink.ts`), the Editor consumes it, `optional`, only while a review is on screen that a chat opened with
`show.changes` and `run`; the Agent refuses any other consumer. Every call names `{ chat, run, path }` as that hand-off did, and
anything else is answered `{ is: "no" }`.

| call | what it does |
| --- | --- |
| `check` | says how the file stands (`there`, `back`, `changed`, `no`) and changes nothing |
| `before` | answers with its text from before the run and `seen`, a mark of the text it would replace; only for a file that changed since, never for one that may hold passwords or keys, at most 400,000 characters |
| `back` | puts it back, on the person's press in the Editor; a file that changed since only with the `seen` they compared with |
| `again` | undoes that |

The Agent does the writing, by the rules of Undo under a reply: the same copies, the same check, the same asking, the same Undo, and
the chat then names the file as put back. The last commit is not asked, so what the person had not committed before the run stays. A rule
that makes Mini ask first can take longer than a call may: the answer is then `waiting`, and the state `{ v: 1, n, failed? }`, which
counts what was done, says when it is over. No provider or `down` (the chat was closed, an older Agent): the review has no such button.

## `ask.agent` with `reply`: an answer the sender takes back

Status: 2026-12, no link: two intents (CONTRACT § 3.8). An app that asks the Agent for a commit message adds
`reply: { intent: "commit.message", ref? }` to the data of `ask.agent`. The Agent keeps the sender the host stamped with that message,
and only in that chat its newest finished answer has "Use as commit message"; the press sends `commit.message { text, ref }` to the
sender with `replyTo`. The Agent knows no other intent here: a new kind of answer needs its own words on the button and its own rule
for what of the answer is taken (`apps/agent/src/core/commitMessage.ts`). The Editor sends it from Review and commit and handles the
answer. An older Agent ignores `reply`, and the answer is copied by hand. The full table is in
[design/cross-app-flow.md](design/cross-app-flow.md).

## `editor.saved`: a frame link for "a file was saved"

Status: v1.0, 2026-12. The parser and the listener are `@mini/sdk/editor-saved` (`sdk/js/src/editorSaved.ts`). The Editor provides it
(`apps/editor/src/saved.ts`). Terminal consumes it, `optional`, only while a command repeats ("Run again when you save", Labs;
`apps/terminal/src/repeatSaves.ts`), and so does the Browser, only while a page is open that the person chose "Refresh when files are
saved" for (`apps/browser/src/refreshOnSave.ts`: pages of this computer alone); the Editor refuses any other consumer. The state is
`{ count, at, path? }`: how many files this view of the Editor has written, when the last one was (Unix ms), and its place in the
workspace folder, left out when its name says it may hold passwords or keys (`.env`, `*.pem`, `.ssh/`). Never what is in a file. No
calls. A consumer takes the first state after the link comes up as where the count stands; a save is a higher count with an `at` after
the consumer began to listen. With several views of the Editor open, the link holds one of them. No provider or `down`: Terminal still
has the host's watch on the command's own folder, and the Browser refreshes nothing.

## `editor.camein`: a frame link for how much came in with a pull

Status: v1.0, 2026-12, part of "What came in after a pull" (Labs, `labsAfterPull` in Terminal). The shapes, the parsers and the one call
are `@mini/sdk/came-in` (`sdk/js/src/cameIn.ts`). The Editor provides it (`apps/editor/src/camein/`), because it may read git and
Terminal may not; Terminal consumes it, `optional`, once after a pull, a merge or a change of branch, and the Editor refuses any other
consumer. No state. The call `between` takes `{ folder, from, to, tip?, paths, examples }`: the repository, the two commits, and what
Terminal wants to know about (at most 40 paths and 4 lists of settings such as `.env.example`). The answer is
`{ files, commits, changed, names }`: how many files differ, how many commits came in (`null` when there are too many to count), which of
the paths differ, and which setting names are new in the lists. Never a line of a file or a value. No provider or `down`: Terminal says
only what git printed itself, and offers what the files on disk say.

"See them" is the intent `show.changes` with `between: { folder, from, to, tip? }`, which the Editor shows read only, and `open.file`
with `settings: { example, names? }` opens the person's `.env` with the names that are missing in it.

## `coding.site`: a frame link for the page a command serves

Status: v1.0, 2026-12. The shapes and parsers are `@mini/sdk/coding-site` (`sdk/js/src/codingSite.ts`). Terminal provides it
(`apps/terminal/src/siteLink.ts`), the Editor consumes it, `optional`, for "See your site beside" in its More menu; Terminal refuses any
other consumer. The state is `{ v: 1, site: { url, label } | null }`: the address a running command printed for its own server, which
Terminal's bar shows as "Running at localhost:5173" already. Only this computer's own names count (`localhost`, `*.localhost`,
`127.x.x.x`, `[::1]`), and an address with a sign-in, a query or a part after `#` is never told, since those can carry a key. When
several sessions serve, the one in front is told of. No calls, and nobody checks that the server answers. No provider or `down`: no row.

## `coding.page`: a frame link for the page being built
Status: v1.1, 2026-12 (1.1 added what a save changed), part of "Your page, checked as you save" (Labs). The shapes and parsers are `@mini/sdk/site`
(`sdk/js/src/site.ts`). The Browser provides it, the Editor consumes it, `optional`, only while its switch `labsYourPage` is on; the
Browser refuses any other consumer (`refused`). No page is read and nothing is loaded for it until the link is open.
The state is `{ v: 1, sites }`: at most four pages served from this computer that are open in the Browser, the one used last first.
Never a private tab, an agent's tab or a page from anywhere else. Each has its tab's id, its host and path (never what follows a
`?`), when it last loaded or took in new code (`at`), and the errors it has had since then: the words, without a stack and with
what looks like a secret covered, and the file and line they come from, as the page's own server says through its source maps. At
most 20 errors with 200 characters each, fewer where 8 KB would not hold them; `total` counts all.
Two calls. `check` with `{ save, files }` says that these files were just written: the Browser looks whether each page took them in
by itself, loads a page again that uses one of them and does not, and says what became of it in `after: { save, what }` (`updated`,
`loaded`, `same`, or `waits` when something is typed into the page, which is then left as it is). `show` with `{ id }` brings that
tab forward. Both answer `{ ok }` at once; nothing of the page is in the answer. No provider, `down` or a timeout: the Editor shows
nothing.
Two more since 1.1. `before` (no arguments) says that the person began to change a file: the Browser takes a picture of the page used
last and keeps it in memory. After the next save that a page takes in, `after.look` says whether it looks otherwise (`changed` or
`same`; what moves by itself is left out), and `after.sight` that the page was in sight, where the Browser then rings the part on the
page itself. `picture` with `{ id }` answers that part before and after as two small pictures (`parseSitePicture`), or `{ ok: false }`.
A provider of 1.0 does not know them, answers `{ ok: false }` and sends no `look`: the Editor then shows words only. `ui/shell/src/state/siteMixed.test.ts` runs the real broker with both sides of the shapes.

## `coding.look`: a frame link for what the Agent did to the page being built

Status: v1.0, 2026-12, part of "Your page after a change" (Labs). The shapes and parsers are `@mini/sdk/page-look`
(`sdk/js/src/pageLook.ts`). The Browser provides it, the Agent consumes it, `optional`, only while its switch `labsPageAfter` is on;
any other consumer is `refused`. It is for the person's eyes: the Agent's window draws it, and neither a model nor a tool gets it.
`hold` with `{ key }` (a run's id) says that a run begins: the Browser keeps in memory how the two pages from this computer used
last look. `turn` with `{ key, files }` says that it ended and wrote these files: each page that took the code in, by itself or by
being loaded again (never one with something typed into it), is compared. `picture` with `{ key }` answers the part that is otherwise
before and after, and `show` brings the page forward. The state is `{ v: 1, looks }`, one for each key that has something to say:
`key`, `address` (host and path), `look` (`changed` or `same`), `errors` (a count, never their words) and `at`. Six keys are kept, those that
say something longest, and all of it goes when the Agent closes the link. Private tabs, agents' tabs and pages from anywhere else are never in it. A page
that did not take the code in is not spoken of. No provider, `down` or a timeout: the Agent shows nothing.
`ui/shell/src/state/lookMixed.test.ts` runs the real broker with both sides of the shapes.

## `work.cards`: a frame link for the cards a session has now

Status: v1.0, 2026-12, part of Trail (Labs). The full rules are in [design/trail.md](design/trail.md), "New cards from the
session"; the shapes and parsers are `@mini/sdk` `workCards.ts`. Creative provides `work.cards.creative`; Canvas consumes it,
`optional`. One call, `cards` with exactly `{ back }` (`parseWorkCardsAsk`), the session's way back, re-checked by Creative's own
rule; the answer is `{ lanes: [{ title, cards: [{ id, text }] }], at }`, lane titles and card words only, at most 8 lanes, 40
cards a lane, 150 in all, titles 120 and words 500 characters, within 8 KB (`fitWorkCards`, `parseWorkCards`, which never throw).
Each `id` is an opaque hash (`workCardId`), never a room entry id or a person's id; never names, votes, vote order, reactions,
anything a veil hides, or cards Builder wrote. Creative reads its own stored room with presence off; a slow read answers with the
last answer. No provider, `down`, an error or a timeout all read as nothing new. `ui/shell/src/state/workCardsMixed.test.ts` runs
the real broker with the real provider helper and parser.

## `work.glance`: a frame link for a live window on a session

Status: v1.0, 2026-12, part of Live windows (Labs, off by default). The full rules are in
[design/live-windows.md](design/live-windows.md); the shapes and parsers are `@mini/sdk` `workGlance.ts`. Creative provides
`work.glance.creative` (feature `watch`) only while its `labsLiveWindow` switch is on; Notes consumes it, `optional`. `glance`
takes exactly `{ session }` (`parseGlanceAsk`) and answers a `WorkGlance`: `{ session, title, kind, lanes: [{ title, count }],
latest: [{ id, text, lane }], last?, here?: { count, hues }, at }`, at most 8 lanes, the newest 5 cards, words 140 and titles
120 characters, at most 3 hues (`fitWorkGlance`, `parseWorkGlance`, which never throw). `watch` takes exactly `{ sessions }`,
at most 4 (`parseWatchAsk`), answers `{ ok }`, and keeps those rooms open for 45 seconds; renew it every 20 seconds. The state
Creative publishes is `{ v: 1, glances }` (`glanceState`, `parseGlanceState`, which drops a bad glance and keeps the rest),
within 8 KB. Each card `id` is an opaque hash (`cardIdOf`); never names, votes, reactions, drafts, stacks or cards an app
wrote. Rooms opened to read have presence off; `here` comes only from a session screen open on that device. Only a session
listed in the workspace answers. No provider or `down` reads as "Open Creative to watch it live", over the last window kept.

## `work.together`: a frame link for building an app together

Status: v1.1, 2026-12 (1.1 added the `credit` feature), part of "Build an app together" (Labs, off by default). The full rules
are in [design/creative-build-together.md](design/creative-build-together.md); the shapes and parsers are `@mini/sdk`
`workTogether.ts`. Builder provides `work.together.builder` 1.1.0 (features `build`, `stop`, `credit`) only while its
`labsTogether` switch is on; Creative consumes
it, `optional`, only on the device of the person whose Builder builds for a session. `build` takes exactly `{ turn, ask, session,
by, fresh }` (`parseTogetherBuild`: a 8–24 letter turn word, the ask at most 1200 characters, the session's title 120 and the
steerer's first name 60, words only) and answers `{ ok: true }` or `{ ok: false, reason }` (`busy`, `off`, `refused`); Creative
calls it only after that person pressed Build it. `stop` takes exactly `{ turn }` and answers `{ ok }`. The state Builder publishes
is `{ v: 1, phase, turn?, app?, steps?, step?, doing?, screen?, at }` (`fitTogetherState`, `parseTogetherState`, which never
throw): only about the turns a session sent, and only `{ v: 1, phase: "idle", at }` while another app is open in Builder; words
only (step names, one line of what it is changing, the app's parts as work.feedback's `WorkScreen`), never code, files, keys or
other apps. No provider or `down` reads as "Open Builder beside". Creative copies the state into the session's room for everyone
else (at most once a second).
`credit` (1.1) takes exactly `{ turn, names }` (`parseTogetherCredit`: the session's last built turn, and one to 24 first names,
each at most 60 characters, words only, none twice; refused whole otherwise, never cut) and answers like `build`. Creative sends it
only from the bench person's device, on that person's own press of Finish, and only when the provider's features (the link's
`peer.features`) include `credit`: Creative's range stays `^1.0.0`, and a 1.0 Builder simply gets no credit. Builder keeps the
names with the app that turn built (on that device), and says them in one line on the app's working screen.
Builder keeps, on its device, which app each session builds (by the session's title, at most 12 sessions), so a change from one
session never goes into another session's app; a session it does not know gets a new app. While the person at Builder has a yes to
give, `doing` says "Waiting for a yes in Builder". A turn that was going when Builder closed or loaded again is published once as
`stopped`, 15 seconds after it was last seen going, so the session does not wait on it.

## `voice.words`: a frame link for the words a person taught Voice

Status: v1, 2026-12. The shapes, the parser and the engine that uses them are `@mini/sdk/dictation`.

A person keeps their names, snippets and writing styles in one place: Voice, under "Words and snippets". Voice uses them on everything it hears. The Agent's message box takes dictation from the device instead, so it asks for them when somebody starts to dictate.

* The state is only `{ v, n }`: `n` goes up when something changed. No word is in it.
* The call `get` answers `{ fixes, team, terms, snippets, style }`, with the style picked for the app that asks. Voice answers `dev.mini.agent` and refuses every other app; another app that listens by itself is added in `apps/voice/src/words/share.ts`.
* Without Voice the words stay as they were heard.

## Taking files dropped on your app

A person can drag files out of Files and drop them on another app that is open beside it (Labs, "Drag a file into another app"). To
take them, say so while what your view shows can hold a file, and stop when it cannot. That is all: Mini draws the drop area, says
in its own words what will happen, offers the same row in Files' menu for people without a mouse, and calls you once, on the drop.

```tsx
useEffect(() => {
  if (!board) return;                                        // nothing open: the pointer says no by itself
  return mini.files.take({
    says: "board",                                           // "Add to this board"
    accept: ["picture", ".csv"],                             // left out: any file, no folder
    onFiles: ({ files, at }) => {                            // [{ path: "Trip/sea.png", name: "sea.png", kind: "picture" }]
      if (shared) return { ok: false, reason: "Other people see this board, so your file was not added to it." };
      place(files, at);                                      // `at`: where they were let go, in your view; none from the menu
      return { ok: true };
    },
  });
}, [board?.id]);
```

* **You get a path, not the file.** Read it with what your app may read already (`host.fs` with `${workspace}`, or `files.picture.read.v1`
  for a picture), when you need it. Do not ask for a new capability for this, and do not copy a file that is in the workspace already:
  keep its path. An app that cannot read the workspace folder answers with a plain sentence.
* **A path is the person's own business.** It must never reach a shared board, a shared note or a room. Refuse in one sentence, or keep
  the name alone. `linkedFile` and `withoutFilePlaces` in `apps/notes/src/files/model.ts` show both ways.
* **Offer Undo** for what you added, and say what you did; the shell only speaks for you when you answer `{ ok: false, reason }`.
* **An app that opens files** with an `open.file` intent in its manifest gets "Open here" with no code at all.
* `says` can be "note", "message", "board", "card", "event" or "here". A new kind of place is a new word in `sdk/types/fileDrop.ts`
  and its label in `ui/shell/src/state/fileCarry.ts`, so that every app says the same thing in the same way.
* Try it in a test without a drag: keep what you pass to `mini.files.take` and call its `onFiles` (`apps/notes/test/file-drop.ui.test.tsx`).

The wire is CONTRACT § 5, "Files dropped on a view".

## Adding an integration

1. Write the interface down: state shape (snapshot, small), calls, signal if any, features. Put the pure parsing in `@mini/sdk` so provider, consumer and tests import one copy.
2. Add `provides` / `consumes` to the manifests. Make the consumer `optional` unless the app is meaningless without it.
3. Implement the provider with `mini.link.provide` and the consumer with `mini.link.consume`; draw from `status` (`up`/`down` + reason) and never assume `up`.
4. Write the fallback for every row of the table above that applies, and a test for each.
5. Add the cases to the shared JSON fixtures if the rule is a pure function that Rust and TypeScript must agree on.
6. Run the mixed-version tests (below) with the previous released version of each side.

## Contract tests

The principle is consumer-driven: the consumer states what it relies on, the provider is checked against exactly that, and a combination is deployable only if every needed pair has passed (Pact's matrix and `can-i-deploy`).

* **Shared fixtures** (`sdk/js/contract/*.cases.json`): `link-ranges` (range parsing and matching), `island-activities` (accepted and rejected `notify/activity` calls with the exact error), `shortcut` (accelerators), `activity-triggers` (proactive top-bar activities, AK18: manifest checks, the decision order with Do Not Disturb, mute, consent, intervals, coalescing and limits, expiry, and the presentation for who is looking). Both the Rust crates and the TypeScript packages run every case, so the two languages cannot drift.
* **Real-module shell tests** (`ui/shell/src/state/islandMixed.test.ts`) wire the real broker, registry and SDK client with fake frames and run the matrix: old caller (only `notify/island`), a new app on an old host (no `/api/v1/app-events`: `mini.activities.trigger` shows its `fallback` as a `notify/island` line), Island absent, Voice absent, Island old/new feature sets, provider crash and recovery, malformed messages, timeouts.
* **Provider tests** in each app (`apps/voice` session provider, `apps/island` voice feed) assert the published state against the interface type and ignore unknown fields.
* **Rule for CI**: when a contract changes, keep the previous version's cases in the fixture; they must still pass.

## What we took from elsewhere

| source | what it taught | where it shows up |
| --- | --- | --- |
| [Apple HIG: Live Activities](https://developer.apple.com/design/human-interface-guidelines/live-activities) and [ActivityKit](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities) | Compact, minimal and expanded presentations of one entry; several activities share the island; update only when the content changes; alert rarely; one simple action; end right away and keep a short summary; animations stay short; show an innocuous summary for private content; the app starts, updates and ends, the system presents | `compact` / `expanded`, three visible at once, `final` + `dismissAfterMs`, `staleAt`, at most 3 actions, no transcript in activities |
| [Android Live Updates](https://developer.android.com/develop/ui/views/notifications/live-update) | For ongoing, user-started, time-sensitive work only; no custom views (so behaviour is the same across versions and vendors); a status chip with a width cap and text only if it fits; placeholder text when an estimate is unknown; do not repost what the person dismissed | typed `kind`s instead of free layout, `compact.text` at most 24 characters, indeterminate progress when `progress` is absent, only the owner updates or ends an entry, and an entry the person closed is not resurrected by a later update (only a new `start` brings it back) |
| [Windows taskbar progress](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-itaskbarlist3-setprogressstate) | A small fixed set of states (normal, indeterminate, paused, error, none); with several sources, state priority decides which is shown; it is a summary and the window must show the detail; not drawn in high contrast | `progress` null = indeterminate, `priority`, `tint: warn/danger`, the card shows rows and words, never colour alone |
| [Windows widget providers](https://learn.microsoft.com/en-us/windows/apps/develop/widgets/widget-providers) | The host calls the provider; the provider may be started and released at any time, so it must restore state and must not assume it stays running | the shell owns the registry; an app that restarts simply starts its activities again; the provider heartbeat |
| [VS Code activation events](https://code.visualstudio.com/api/references/activation-events), [contribution points](https://code.visualstudio.com/api/references/contribution-points) and [extension manifest](https://code.visualstudio.com/api/references/extension-manifest) | Declare what you contribute in the manifest so the host can wire it up without running your code; activate lazily; `extensionDependencies` for hard needs; `engines.vscode` cannot be `*` | `provides` / `consumes` in the manifest, `optional`, ranges that cannot be `*` for a hard dependency in review, the `session` view that activates only when the link needs it |
| [Android intents and intent filters](https://developer.android.com/guide/components/intents-filters) | A request names an action, not a component; the system resolves it; when nothing matches the caller must handle "no handler"; filters are not a security boundary | links are named by interface, never by app id; `no_provider` / `no_handler` are normal outcomes; the host checks permissions and ownership, not the manifest declaration alone |
| [Android content providers](https://developer.android.com/guide/topics/providers/content-provider-basics) | Clients never call the provider directly: a resolver looks up the authority and dispatches; callers must handle null and empty results; access is granted per permission | the broker is the resolver; activity actions go back to the owner only; every call has a result or an error |
| [Pact](https://docs.pact.io/) and [can-i-deploy](https://docs.pact.io/pact_broker/can_i_deploy) | Contract by example, written from what the consumer actually uses; the provider is verified against it; deploy only if the matrix of tested version pairs passes | shared case files, consumer-driven mixed-version tests, "keep the previous cases" rule |
| [Semantic Versioning](https://semver.org/) and npm [peerDependencies](https://docs.npmjs.com/cli/v10/configuring-npm/package-json#peerdependencies) | Major = breaking; a dependent states a range, not an exact version; the host resolves one copy instead of each nesting its own | `version` / `range` with full versions, one provider chosen per link, `features` for optional parts instead of a minor bump per option |

## Measurements

`node tools/island-signal-bench.mjs` runs the real shell (served from `ui/shell/dist`), the real Voice and Island packages and headless Chrome (Linux, a fake microphone, a 60 Hz compositor, 8 s per run). It stands in for Voice's speech engine only: the Voice frame publishes the `voice.session` "listening" state, which puts the Island in its takeover so it draws the orb, and republishes the signal the way Voice's provider does. Everything after that `postMessage` is the real code. Measured 2026-11-07:

| run | source | relayed to the Island | interval p50 / p95 / p99 | from a source message to the relayed one (upper bound) | long tasks (shell, Island) |
| --- | --- | --- | --- | --- | --- |
| real microphone, `levelHz: 60` | 58.8 Hz | **58.3 Hz** (548 of 553) | 16.7 / 20.7 / 34.8 ms | p50 9.9, p95 16.3 ms | 0, 0 |
| faster than the display | 243 Hz | **58.9 Hz** | 16.6 / 20.5 / 27.8 ms | p50 2.1, p95 4.9 ms | 0, 0 |

So the channel carries the full 60 Hz microphone meter with at most one frame of delay, and a source faster than the display is thinned to the display rate (the shell's `requestAnimationFrame` ran at 60 Hz) instead of queueing. The default source rate without `levelHz` is 25 Hz, which is relayed as is; it was not measured separately.

Running it: `PACKAGES` must be the catalogue embedded in the binary (the host counts a package as first party only when it is byte-identical to one of them, and the shell mounts Island and Voice's session only for first-party apps; the bench fails with that reason otherwise), so build the binary with `MINI_LOCAL_PACKAGES=<dir>` for a fresh catalogue. `MIC=synthetic` replaces Chrome's fake microphone with a WebAudio tone at `getUserMedia`, which headless Chrome on macOS needs (it never answers for the fake device).

The first run of this bench found a defect that is fixed: signals shared the 150-a-second cap with state, so a 250 Hz source was cut off for the last 400 ms of every second (a 400 ms gap in the meter, 41 Hz on average). Signals now have their own cap (1000 a second, only an abuse guard) because they are merged to one per frame whatever the source does. `islandLink.test.ts` ("thins a signal source faster than the display …") keeps it fixed. The unit tests (`ui/shell/src/state/islandLink.test.ts`, `sdk/js/test/link.test.ts`) assert the one-per-frame rule itself.
