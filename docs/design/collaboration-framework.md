# Collaboration framework (design)

Date: 2026-11-18. Status: built on branch `collab-framework` (rooms fixes, canvas, messaging, bot mail, harness).

## Goal

One small collaboration layer that any Mini app can use: presence, live shared state (a canvas, a board, a doc), chat, @mentions, and mail between people and bots. It always goes through the Portal. It works in every deployment type, including a standalone install that registers with a portal and creates its own org instead of joining one. A Figma-like canvas app (`apps/canvas`) proves it.

## What already exists (do not rebuild)

- `mini.collab` rooms (`sdk/js/src/collab.ts`, `sdk/types/collab.ts`). A keyed map of entries plus an arrangement map. Server-numbered last-writer-wins per key, `base` for a 3-way per-field merge, optimistic pending ops, an offline queue in kv that replaces same-key writes and flushes in order, 30-day tombstones, presence with cursors and selection.
- Host proxy `/api/v1/collab/{kind}/{scope}/{room}[/ops|presence]` (`crates/mini-host/src/api.rs`). App id comes from the app token, so rooms are per app.
- Portal rooms (`crates/mini-portal/src/service/collab.rs`) and the per-org event hub (`crates/mini-portal/src/events.rs`, 1024 replay events, presence unnumbered).
- Host SSE subscriber with poll fallback (`crates/mini-host/src/portal.rs`), re-emitted on `/api/v1/events`.
- Task comments with mentions and `org_notifications` (`crates/mini-portal/src/task_discussion.rs`).

This matches Figma's published model closely: a server-authoritative per-property LWW map, optimistic local apply, reconnect by refetch plus replaying the local queue, and a separate store for comments and other non-document data. See `figma-notes` below.

## What is missing, and the decision for each

| Gap | Decision | Why |
| --- | --- | --- |
| Live drags flood the numbered feed | In-flight drags travel on presence as `live` (ephemeral, unnumbered, never stored). Durable ops are written on commit (pointer up) and at most every 250 ms during a long drag. | Three people dragging at 20 Hz is 60 numbered events/s, which overflows the 1024-event replay buffer in about 17 s. A polling host (15 to 30 s) would then miss events and refetch the whole room each time. Presence is already the ephemeral channel. |
| Chat, @mentions outside tasks | A new append-only primitive, `conversations` and `messages`, in new portal tables with numbered `message.*` feed events using the existing `Audience`. Mentions reuse one parser and `org_notifications`. | A room is the wrong shape for a log: 2000 entries, 4 MB, LWW, tombstones. |
| Bot mail | Mail is a conversation of kind `mail` addressed to people or bots. A bot address is `bot:<ownerUserId>/<botId>` and the bot acts as its owner with `via`. Each message carries `hops`, the bot messages in a row it ends (§ Hop cap); the portal rejects past 8. | Agents are deliberately not portal principals (`docs/AGENTS.md`). The hop cap mirrors the Agent's `handoffDepth` limit and stops two bots looping. Mail bodies are untrusted input to any agent that reads them. |
| Cross-app access | Messaging is not per app. It gets a real capability, `collab.messages`, in `CAPABILITIES`, checked on the host route. A third-party app reaches only the account and org of the context it is open in; the person (shell, CLI) and first-party apps (Portal, the Agent) may name any connected account and org with `account`/`org`. The SDK hands a live message only to handles of the account and org it was written in. | Unlike rooms, channels cross apps, so the grant matters; a grant used in one org must not read or write the person's messages in another. |
| Standalone install | No new principal. The install registers an account and creates its own org (`POST /orgs`, self-serve on an open portal). | The code path already exists and is covered by the harness. |
| Transport speed | Keep HTTP POST plus SSE. Measured on localhost (debug build): write to peer's host event stream p50 1 ms, p95 1.5 ms; peer's open room shows it in about 7 ms; a canvas drag reaches the peer on presence in 85 ms and the first numbered op at 285 ms. No WebSocket. | Far under the 250 ms threshold. Real networks add their RTT on both legs. |

## Data shapes

```ts
// Presence, extended (sdk/types/collab.ts). Bounded by the portal's 4 KB presence limit.
interface WirePresence { session; id; name; role; selection?; cursor?; editing?; live?: Record<string, unknown>; at }
// Canvas puts two things in `live`, always sent together because presence replaces `live` whole (apps/canvas/src/collab.ts):
// live.drag    an in-flight drag
// live.present { slide: ShapeId | null; index: number }   where this person's presentation stands; absent when not presenting.
//              Never written to the board: a follower's view is worked out from it (slides.ts `followSlide`).

// Canvas document (apps/canvas). One room entry per shape.
type ShapeId = `${ClientId}:${number}`;            // client id plus counter, created offline-safe
type ShapeKind = "rect" | "ellipse" | "text" | "frame" | "diamond" | "pill" | "hexagon" | "cylinder" | "sticky" | "connector";
interface BoxShape { kind: Exclude<ShapeKind, "connector">; parent: { id: ShapeId | "root"; pos: string }; // parent and fractional index move together
  x; y;                                            // top-left, relative to the parent frame's origin (the canvas origin at the root)
  w; h; rot; fill; stroke; text?;                  // rot turns the shape about its centre
  mind?: { dir?: "both" | "right" | "left" | "down" | "up"; folded?: boolean };   // mind-map mark; only the mark is stored
  skip?: boolean;                                 // on a top-level frame: passed over when the board is presented, for everyone
  clip?: boolean }                                 // on a frame: what it holds shows only inside its box; stored only when true
// Mind-map structure is not stored: it is read from the marked boxes and the connectors between them (a node with
// several incoming connectors takes the smallest id; a loop is cut at its smallest id). dir counts on the root; folded hides the branch.
interface Connector { kind: "connector"; parent;   // same parent rules as a box; no x/y/w/h/rot: geometry is derived from the joined shapes
  from: End; to: End;                              // End = { shape: ShapeId; side: "top"|"right"|"bottom"|"left"|"auto" } | { x; y }
  route: "elbow" | "straight"; fromHead: Head; toHead: Head;  // Head = "none" | "arrow"
  stroke; text?;                                   // a box field on a connector is refused by validate; no connector joins a shape to itself
  line?: "dashed" | "thick" }                      // absent = plain. Added in Canvas 0.3.0. From 0.3.0 a connector keeps keys it does not know (DECISIONS D75, D77)
// Board history (apps/canvas/src/history.ts): a second room beside the board's. Name: "canvas-history" for the shared board,
// "canvas.past.<suffix>" for a copy board, "canvas-history.team.<id>" for a team board "canvas.team.<id>" (open-apps.md). One entry per moment:
interface Moment { v: 1; at; by: string[]; base: MomentId | null; set: Record<ShapeId, Shape>; del: ShapeId[]; hidden?; note? }
// A moment is a delta (shapes set, ids deleted) against its base, not a whole board; an oversized delta is written as hidden entries
// ending in the visible one. Caps: 120 moments, 400 entries, 3 MiB, 48 KiB an entry (portal: 2000 entries, 4 MB, 64 KB).
// Thinning (thinStep, one safe write at a time): drop hidden entries nothing depends on once their grace is over, fold a
// hidden entry into its one dependent, past 120 moments hide the one that leaves the timeline most even for its age
// (newest two stay), and past the entry or byte caps rewrite the oldest moment as a snapshot (rebase) or let it go.
// Arrangement key "coords": { relativeAfter: seq }. Entries last written at or before that seq still hold the first
// Canvas's canvas coordinates; no marker means every entry does (§ Canvas rendering).

// Messaging (sdk/types/messages.ts)
type Address = `user:${string}` | `bot:${string}/${string}`;
type ConversationKind = "channel" | "dm" | "mail";
interface Conversation { id; org; kind: ConversationKind; title?; scope: { kind: "org" | "workspace" | "project"; id }; members: Address[]; createdBy; createdAt;
  open?: true;                       // a channel joined by asking for its title in its scope again
  names?: Record<Address, string> }  // on one conversation (get, create, members): what to call each member
interface Message { id; conversation; seq: number; from: Address; via?: string; body: string; subject?: string; mentions: Address[]; replyTo?: string; hops: number; at: number }
```

## Shared items

Added 2026-12-24. The cheapest way for an app to be part of the team's work. Two calls, no capability, no room and no server code:

```ts
mini.shared.onOpen((key) => openBoard(key));
useEffect(() => { mini.shared.show(board ? { key: board.id, title: board.name } : null); }, [board?.id, board?.name]);
```

Mini then draws, over any app: who else has the item open, its discussion with @mentions, and "Hand to a teammate". The person never learns a second way to comment.

- Name an item only when teammates can open it with that key: it lives in the team scope (a room, the team folder). Say `null` for anything private. The title is seen by the whole workspace or project.
- The key must open the item on another computer: a room name, a record id, a path relative to the team folder. Never an absolute path or an id kept in local storage.
- `onOpen` gets a teammate's key. Look it up, and say so in the app when it is gone. If the view holds unsaved work, ask as you would for any other open.
- Mini draws the faces of who else has the item open in the view's header ("On the item itself", below). An app that draws them itself says `mini.shared.show({ key, title, ownPresence: true })` for as long as its own are in sight, so nobody is drawn twice.
- `mini.shared.onInfo` gives `{ available, comments, unread, resolved, here? }` for an app that wants a count beside its own button, or how many others have the item open now; `mini.shared.discuss()` opens the discussion. Both are optional.
- `mini.shared.openItem({ app, key, context? })` opens an item in the app it belongs to, for an app that lists other apps' items. That app gets the key in `onOpen` and nothing else; the caller needs `shell.views`.
- `const item = await mini.shared.pick({ title: "Link a team item" }); if (item) insertLink(item.link);` lets the person put any of the team's items in what your app holds, from a list Mini draws ("Putting an item in what you write", below).
- `mini.shared.did("added 3 tasks")` puts a change in the team's "What changed" list (below). One line, where the app has just saved something the person did by hand to the item on show. The words go on from their name; without any it reads "changed it".
- An app that has comments of its own on parts of an item (Canvas) keeps them. The discussion is about the item as a whole. An app that also has its own place to talk about the whole item shows it with `discussion: false`: one item never has two places to talk.
- Notes tells a person named in a comment on a note's text through an open channel with a plain title, `comments on the note “Launch plan”`, never through the note's discussion ([note-text-comments](note-text-comments.md)). Its link's key is `<note id>#t.<comment id>`: a key may lead to a place inside the item, and the app that made it is the one that reads it.

The messages and their limits are in CONTRACT § 5, "Shared items".

### Who is here

Added 2026-12-24. The faces in the top bar open "Here now": each teammate in this workspace or project, what they have open, "Go there" and "Follow". Mini draws it from `mini.shared.show`; an app does nothing more for it.

- Every window sends a heartbeat to the core room `core/people` (relayed by the Portal, never stored): within a second of a change, then every 20 s while the window is visible, and a `bye` when it is hidden, locked, closed or goes to another workspace. Rules in `ui/shell/src/state/peopleHereLogic.ts`, signals in `state/peopleHere.ts`.
- **What it costs.** After six changes in 20 s the next ones wait 5 s, so an app whose title changes every second does not send every second. Nothing is sent while Mini is offline or the account is signed out; the first heartbeat goes out within a second of being back. A room the Portal refuses is left alone until the person goes elsewhere, comes back to the window, or the Portal has been away. A teammate's heartbeat that says nothing new draws nothing. `ui/shell/src/frame/teamRooms.scale.ui.test.ts` counts all of this with 25 people, 200 discussions, a full shelf and 500 changes.
- `{ session, live?: { v: 1, app?, view?, key?, title?, since, via? } }`. `since` is when the person came there: of several windows, the one used last is shown. `via: "follow"` marks a place they were brought to by following someone; nobody follows that, so two people who follow each other stay put.
- Privacy: `key` and `title` are only what the app said through `mini.shared.show`. Without a shared item only the app is named, and not even that for Mini's own pages, Vault, Capital, an app the person installed for themselves, or an app working in a personal copy.
- Opt out: "Show teammates what I have open" (Settings, Privacy and data; also at the foot of the list; core setting `privacy.showOpenToTeam`, on by default). Off, or not read yet, the heartbeat has no `live`: the person is online and nothing else is said. Their time zone follows it too ("Their time of day", below).
- What comes in is checked field by field. An app that is not in this workspace reads "Online". Following opens items only through `openShared`, waits until the person has not typed or pressed for 3 s, and ends when they go elsewhere by hand.
- On the phone: a phone paired with this Mini lists "Your team" on its Controls: who is here with what they say or show, and, once it is opened, everybody else in the place. A press on a name writes them a direct message, sent by the computer with the person's own rights, once. Nothing is there while Mini is locked, and a phone that may only read sends nothing. `ui/shell/src/state/phoneMates.ts`, `apps/remote/src/mates.ts`.
- Check in from the phone: with a team's project in front, the same phone lists "Check-in". It opens with a draft that the Check-ins app makes from the person's own tasks, and Post sends it to that project, by that app and with the person's own rights, once. What was written for one project is never shown or posted for another. `ui/shell/src/state/phoneCheckin.ts`, `apps/remote/src/checkinpad.ts`.
- **Being followed is said.** A window that follows someone names them in its heartbeat (`with: <user id>`), also with "Show teammates what I have open" off: following is something the person did, and they are told so before the press. The one followed sees "Following you" in the list and one quiet entry in the island, "Ben is following you". "Go on alone" there puts the followers in `alone` for 60 s; their windows stop following and say why, and nothing keeps them from following again after that. The entry waits while Mini is locked, Presenting is on or the screen is shared, and it never reaches a paired phone or the menu bar. `ui/shell/src/state/withYou.ts`, rules in `withYouLogic.ts`.

### One way in, and nothing for somebody alone

- **One way in.** The faces open "Here now", and "More" at its foot has the rest: "Discussions", "What changed", "Team shelf", "Who to ask…", "Who can see this…", "Hand over your work…" and "Going away…". Each is in the command bar too, and the shelf stays in the workspace menu and on Home. A new list for the team goes behind this "More", not beside it. The list is a file of its own (`frame/PeopleHere.tsx`), loaded when the pointer or the keyboard comes to the faces (`frame/PresenceStack.tsx`).
- **Alone.** In a team's workspace or project with no other member the top bar, the workspace menu, the command bar, a pane's header and its View options offer none of it. `state/teamSize.ts` asks the Portal who is in the place, when the place changes and when its Portal is back in reach. Until it has answered, and when it cannot, everything is offered.
- **Company** is a second member, somebody seen here, or anything a teammate left: a comment, something on the shelf, a change. What the person kept or wrote alone keeps the way to its own list, so nothing that exists is out of reach.
- A feature that needs a teammate asks `alone`, or `shareable(itemId)` for what a pane shows (`frame/discussionCommands.ts`).

### Who can see this

"Who can see this…" names everybody who can see an item, says who of them can change it, and why each one can: "Admin of Design", "Added to this project", "Guest". It is in View options for a shared item, in the pill in the top bar, behind "More" in "Here now", and in the command bar. An item is seen by whoever sees the place it is shared in, so the list is the place's.

- **It reads out what the Portal does, and decides nothing itself.** `state/whoCanSee.ts` says in words what `crates/mini-portal/src/perm.rs` (`allowed`) decides: somebody sees a project when they are in it, are in its workspace, or run the organisation; and they can change what is in it unless they are a guest, or a viewer of either who does not run something there. When that check changes, this changes with it. `state/whoCanSee.e2e.test.ts` holds what each person is told against what the Portal then lets them do.
- **Never more than is known.** A guest of one project may not read its workspace, so they are told that everyone in the workspace can see this too, and no count is said to be all. When a list cannot be read, the dialog says so and names nobody. Somebody on their way out of the organisation is left out, since they reach nothing any more. The dialog also says that whoever runs the Portal can see what is on it.
- **Someone who can only look is told why, and whom to ask.** A guest, a viewer in the workspace and a viewer in the project are three different things, and different people can lift each: an owner or admin of the organisation, an admin of the workspace, or whoever manages the project. Only people who really can are offered. "Ask for access…" has a first draft the person can change, and goes as a message when they press "Send". The Portal takes no messages from guests, so a guest gets the words to copy instead. The team shelf and an item's discussion, where such a person finds nothing to press, end in the same line and button (`frame/LookOnly.tsx`).
- **Whoever manages the place can act on it there.** Added 2026-12-24. Behind "…" on a person's line an admin of the workspace, somebody who runs the organisation or, in a project, its manager finds what can be done about that person: let them change things, let them only look, take them out, and, for whoever runs the organisation, make a guest a member. A choice is offered only when it would really come to what it says: somebody who sees a project through its workspace cannot be taken out of the project alone, so that is not offered, and a change to the whole workspace made from one of its projects says so. Taking out and making a member ask first; the others are done at once, and each can be undone from the toast. It is the Portal's own call with the person's own rights, and the list is read again after it. Admins, managers and the person themselves are left to the Portal app (`deedsFor`, `doDeed`).

### Guests

Added 2026-12-24. "What guests can see…" in the command bar, and "See what each guest can open…" in "Who can see this" where a guest is on the list, open every guest of the organisation with each workspace and project they are in. A guest is added to places one by one, so nobody saw the whole of it from inside any one of them.

- **For whoever runs the organisation** (its owners and admins), since only they can read, and change, every place in it. Nobody else is offered it.
- **Ending it is one press and a question**: out of one place, or out of everything. The question says what stays open: somebody taken out of a workspace still sees a project they were added to by name. A project they also see through its workspace has no button of its own, since that would end nothing. Each can be undone from the toast, with the role they had. When a part of it fails, what is over stays over and the toast says that the rest is not.
- **Whole, or not at all.** The dialog reads the list of every place, six at a time and only when there is a guest. If one cannot be read it says so and shows nobody, because a missing list would say that a guest can open less than they can. Nothing is kept, and it is read again after every change.

`state/guests.ts` has the rules, `state/guestsStore.ts` reads and changes, `frame/GuestsDialog.tsx` shows it. `state/guests.e2e.test.ts` holds it against what the Portal then lets the guest read.

### On the item itself

Added 2026-12-24. When a teammate has the very item open that a pane shows, their face is in that pane's header, beside the comment count: up to three faces, then "+2" (one face in a narrow header). It reads "Priya and Leo have this open". A press opens a small list: each person, what they say of themselves, "Mention" and "Follow", and under them "Tell me what is new", which is about the item ("What is yours", below). `ui/shell/src/state/itemPeople.ts`, `frame/ItemPeople.tsx`.

- **It is "Here now", looked at from the item.** Nothing is sent, asked or timed for it. Only panes in this window are looked up, and only items of the workspace or project in front, because that is where people are heard from. Someone with several windows is at the item they used last.
- **Privacy** is that of the heartbeat: a person with "Show teammates what I have open" off never said what they have open, so they are in no header. The person themselves, on another computer, is not drawn either.
- **Mention** opens the item's discussion with their name in the comment being written, after what is there already. Someone who may not write there does not have it. "Go there" and "Ask to join" are left to "Here now": both people are at the item already.
- **Calm.** Nothing shows while nobody else is there, and nothing is announced. A face comes in with the kit's fade. In a pane's header the faces stand before the other controls, and in the top band after them, so the controls stay where they are when people come and go. When the last one leaves, the keyboard stays in that header, and an open list says "Nobody else has this open now."
- **Not in the sidebar.** A row there has one mark at rest (`primaryMark`, `state/rowFacts.ts`), for what wants the person: an approval, work under way, something unread. That a teammate is looking wants nothing.
- **Apps with faces of their own.** The app's word (`ownPresence`) decides. Two do not say it yet and draw everyone at the item: Creative, in every open session, and Editor, in the bar over a file edited together. `OWN_FACES` names them until they do. An app whose faces are about something wider (everyone in Notes, or in the Schedule) does not say it: those do not tell who has this note open.
- **What an app hears** is a number, `here`, only while its view is in a pane. `mini.shared` needs no capability, and names are for an app that was given the team's people (`mini.collab`).
- **Not there** in the Browser alone in a window, whose band holds the address, or under a theme frame. The comment count is not there either.

### Status

Added 2026-12-24. A person can say in a few words how things are with them ("Out today", "Back on Monday"), and teammates see it where they look for people. What an entry may say is `sdk/types/teamStatus.ts`, the words `ui/shell/src/state/teamStatusLogic.ts`, signals and calls `state/teamStatus.ts`, the person's own row in `frame/MyStatus.tsx`.

- **Setting it.** "Say how you are" at the top of "Here now", or "Set your status" in the command bar: one line of up to 60 characters, then for an hour, until tomorrow, until it is cleared, or until a day the person picks within a year. Four ready ones take one press. "Clear" and "Clear your status" take one press too.
- **Seeing it.** In "Here now" it stands under the name of whoever is online; below, "Away" lists those who are not online and have said something. With nobody online, the faces become one quiet icon while there is a status to see. Asking someone to join (in the list and the command bar), handing over and mentioning say it beside the choice, as "Leo says: Back on Monday", one line at most and somebody who is away first. It informs and stops nobody. In the Portal it stands under a name in the people directory, at the top of a person's sheet, and beside whoever is given a task or sent something, with who looks after their work (`apps/portal/src/statuses.ts`): the newest over the workspaces the reader is in, 12 at most.
- **The room.** `status` under app id `core`, one entry per person with the id `status:<their Portal user id>`: `{ v: 1, text, at, until?, day?, via?, cover? }`. `cover` is who looks after their work until then ([project-starters.md](project-starters.md), "While you are away"). `until` is a moment. `via` names the agent that said it for the person, and is shown behind the words: "Out today, via Claude". `day` ("2026-12-28") stands beside it when the status ends as that day begins, so it reads "until Monday" in every time zone.
- **Whose it is.** The Portal stamps every entry with the user who wrote it (`by`), and an entry counts only when that is the person its id names. So nobody can say something for somebody else. What a changed Mini of a teammate who may write here can do is write over or delete another's entry: the status is then gone, never different, and its owner can say it again. Only a rule in the Portal could prevent that.
- **Checked.** Text is one line without hidden characters, cut at 60. An end that is not a time drops the entry, one further away than a year is brought nearer, and a `day` that does not fit `until` is left out.
- **It ends by itself.** Every Mini stops showing it at its end (looked at every 30 s). The owner's own Mini deletes it, with `ifSeq`, so a newer one stays, when that workspace is next in front.
- **Where it shows.** One room per workspace; a project shows the statuses of its workspace, because whoever is in a project in Mini is in its workspace. Setting or clearing writes to the workspace in front, and what that answers is what the person is told. Then it goes, one write each, to the other workspaces of the same organisation where they are a member and may write, 12 in all at most. The form names who sees it. One that cannot be reached is kept on this computer for a day and tried again when the Portal is back; if the person has said something newer there since, that stays.
- **Names** come from the Portal's list of the workspace's members (then of the organisation's owners and admins), never from the entry. Someone who has left is not shown.
- **Privacy.** Setting it is an act of telling, so it shows also with "Show teammates what I have open" off, and the form says so then. Mini never makes a status from a calendar, a focus block, idleness or being offline. Focus has its own "In focus now" inside its app, from its own room; the two do not read each other, and the ready ones here do not use the word.
- **Viewers and guests** see it and have no row of their own. A personal workspace has none.
- **On the phone** a paired phone has the same row as "Your status" (`ui/shell/src/state/phoneStatus.ts`, `apps/remote/src/mystatus.ts`, `ui/MyStatus.tsx`): the ready ones, own words for an hour, until tomorrow or until cleared, and "Clear". The computer writes it, with the person's own rights. A press is a `focus_app` for `core/mystatus` that names the workspace the phone was shown, so it is never said in another. A phone that may only read is refused; one limited to some apps, or to approvals, does not get the row; while Mini is locked no phone does.
- **Offline**, setting or clearing says that it did not go through and keeps the words in the form. What was read before stays, with a line that says it cannot be read now.

### Their time of day

Added 2026-12-24. For a teammate whose clock is an hour or more from the reader's, "Here now" says what time it is for them, "23:40 there", behind the name. Beside a choice about somebody it is said only when it matters: "It is 23:40 for Priya." before 8:00, from 19:00, and on a Saturday or Sunday there ("It is 11:20 on Saturday for Priya."). An entry is `sdk/types/teamZone.ts`, the times and words `ui/shell/src/state/teamZoneLogic.ts`, reading and writing `state/teamZone.ts`.

- **Where it is kept.** In the room `status`, as an entry of its own with the id `zone:<their Portal user id>`: `{ v: 1, zone }`, an IANA name. The heartbeat would lose it when the person goes offline, which is when a hand-over needs it, and a status is not there for whoever says nothing. An older Mini, the Portal and Platform tools read only the ids `status:…` and pass it over.
- **Written seldom.** Once in each workspace the person has in front, and again when their computer is in another zone: never on a timer, never because the entry changed there, so two computers of one person in two zones do not take turns. The one that is shown or changes workspace last has the word.
- **When not.** "Show teammates what I have open" is off or not read yet, nobody else is known to be in the workspace (`company`, `state/teamSize.ts`), the person may not write there, the workspace is a personal one, or the window is hidden.
- **Taken back.** A zone tells roughly where somebody is. Turning the setting off deletes the entry in every workspace this computer wrote it to (a list on this computer), and in the one in front also when another of their computers did. Where the Portal is out of reach it is tried again when the window is shown or the Portal is back.
- **Whose it is, and what it may hold.** As with a status, it counts only when the Portal's stamp is the person its id names. The name has at most 64 characters, looks like one of the tz database, and is one this computer's `Intl` knows; anything else is no zone. What is shown is worked out here, so nothing a teammate wrote is drawn.
- **Their own hours** count in place of eight to seven for whoever wrote them in "Meet your team", once this window has read what people wrote there (`state/aboutStore.ts`).
- **The time** is in the reader's way of writing one (12 or 24 hours), follows summer time on both sides, and moves with the status clock every 30 s, which stands still while the window is hidden.
- **Beside a choice** (handing an item or one's work over, a mention, a question, asking somebody to join from the command bar) there is one line at most: that somebody is away, else what they say of themselves, else the hour. A time that was said stays for ten minutes, so a screen reader does not hear every minute. It informs and stops nobody.
- **Not there:** on the paired phone, in the Portal, and for apps and agents. A weekend is Saturday and Sunday everywhere.

### Before you go

Added 2026-12-24. Somebody who says that they are away can hand over what cannot wait, and reads what came of it when they are back. The step is `ui/shell/src/frame/BeforeYouGo.tsx` with `state/beforeYouGo.ts` (rules in `beforeYouGoLogic.ts`), loaded when it is needed; what was handed over is `state/awayHanded.ts` (rules in `awayHandedLogic.ts`).

- **When.** After a status that ends as a day begins is saved ("Out today", "Back on Monday", a day they pick), and something in the workspace or project in front waits on them. "Going away…" is a dialog of its own, so there one line says "3 things in Design wait on you" and "Before you go" on it opens the step; nothing is said when nothing waits, or when an absence is only changed. An hour in a meeting, "until I clear it" and a status set on the phone do not offer it. While it is up it has the place of the list in "Here now".
- **What waits.** Items handed to them that are still open; comments that name them and that they have not answered; open questions they have not answered, in discussions they have looked at. It comes from the index, the notifications and the room of questions, so no discussion is read. A comment counts as answered when the person wrote last, or when they have read it and somebody has written since. An item that is with somebody else is left out.
- **Handing over.** Each item is left as it is until the person picks a teammate for it; one who says they are away is marked, and the one who covers for them stands first, also marked. One note goes with all of them. Nothing is sent before the button, which says how many go ("Hand over 3 things"). Each goes as "Hand over…" in its discussion does, one after the other. What went says "With Sam now" and has "Take back"; what did not says why and can be tried again, and nobody is told twice.
- **Who covers.** Where a mention or a hand-over says "Leo says: Back on Monday", it adds "Sam has Launch plan." when the item in question is the one Leo handed over.
- **Coming back.** Once the status has ended or was cleared, "What changed" starts with one line: "While you were away, Sam finished Launch plan. Budget is still with Leo.", with "Take it back" for what is still with the teammate it was given to. The home page's one line says the first part of it. After it was read, it speaks again only when something comes of what is left.
- **Taking back** gives an item to whoever had it before, so one that Priya had handed over is "With you, from Priya" again. The line in the discussion stays.
- **What is kept.** The list of what was handed over in this step, on this computer, for 90 days at most: names of items and people, no note. Nothing new goes to the Portal.
- **Viewers and guests** do not get the step. When what waits cannot be read, a line says so, the status stays set, and "Try again" is beside it.
- **Known limits.** Only the place in front is looked at. Tasks on a board are not in it: "Hand over your work…" below the list has them ([project-starters.md](project-starters.md)). On another computer nothing is said on coming back. "Is done" names nobody only when an older Mini pressed Done.

### Asking teammates to come and look

Added 2026-12-24. "Go there" and "Follow" let a person go to a teammate; this lets them ask a teammate to come. With a shared item in front, "Here now" has one more button, "Ask to join you": the rows then offer "Ask", and "Ask everyone" stands below them. The command bar has the same ("Ask Priya to join you in Launch plan", "Ask everyone here to join you"). The teammate gets a notice, "Priya asks you to join them in Launch plan in Canvas", with "Go there" and "Not now", and the row of whoever asked reads "Asked", then "Coming" or "Not now", for about a minute. Rules in `ui/shell/src/state/joinMeLogic.ts`, signals in `state/joinMe.ts`.

- **It travels in the heartbeat.** No route and no room of its own: `live` of `core/people` may also hold `asks: [{ id, app, view?, key, title, to: [user ids] }]`, newest first, and `answers: [{ id, say: "coming" | "later" }]`. Both stand in every heartbeat for 60 s, so one that is lost, or that the host folds into the next, still arrives. They are never stored. An older Mini does not read the fields. Together they stay under 2 400 bytes, because the Portal refuses a heartbeat over 4 KB; what does not fit is the oldest, which was sent before.
- **Who sent it** is the Portal's stamp on the heartbeat, never a name in it. An ask counts only from someone heard from in exactly this workspace or project, for an app that is turned on here, and every field is checked. "Go there" opens through `openShared` with the key alone. Nothing opens by itself, and the notice takes no focus.
- **Who can be asked**: a teammate heard from in this very place who is not at the item yet. One ask names at most 24 people; with more than that to ask, "Ask everyone" is not offered. Someone who left, or is only known from an app's room, is not offered.
- **How often.** One person is asked at most every 20 s, and not again for the same item while the ask stands or after an answer until it fades. On the other side, one sender is heard at most every 15 s and raises at most one notice a minute; a newer ask replaces the notice that is still up. At most two such notices are up at once, the rest wait their turn, and 12 asks are held.
- **Quiet.** With Do Not Disturb or Presenting on (or Glance-safe shielding the window) there is no notice: the ask is in the asker's row in "Here now", with both answers. A quiet hour and a focus block take the notice as they take any other. While Mini is locked or its window hidden nothing is taken in; the ask is still in the next heartbeat.
- **Privacy.** Asking says what the person has open, even with "Show teammates what I have open" off; the list says so before the press. The heartbeat goes to every Mini in the workspace or project, as all of them do. Only the people named are shown the ask.
- **Viewers and guests** can ask and be asked, because the Portal relays their heartbeats. When it refuses the room, nothing is offered.
- **Several windows** of one person all show the notice. An answer in one takes it off the others.

### Discussions

What Mini does with a shared item's comments (`ui/shell/src/state/itemDiscussions.ts`, `itemThread.ts`, `frame/ItemDiscussion.tsx`). No app takes part.

- **Where they live.** One open channel per item, in the item's workspace or project, titled `comments:<app id>:<key>`. A title that would pass the Portal's 200 characters, or a key that itself starts with `~`, becomes `comments:<app id>:~<hash of the key>`. `sdk/types/itemDiscussion.ts` is the one place that writes and reads these titles, and gives the words people see instead of them ("Discussion in Canvas").
- **Looking makes nothing.** The channel is made by the first message. Someone who may not write reads a discussion once a mention brings them in.
- **The index.** Room `items` under app id `core`, one entry per discussed item: `{ v: 1, app, view?, key, title, conversation, count, lastSeq, lastAt, lastBy, lastByName, resolved?: { by, byName, at, via? }, with?: { to, toName, by, byName, at, via? }, decided?: [{ id, seq, text, by, byName, at, was? }] }`. Whoever sends a message updates it (`ifSeq`; a conflict puts the change on top of the newer entry), and a renamed item takes its new title there ("Names follow the item", below). It gives the counts, the list and `shared.info` without reading any conversation.
- **The index is a hint.** Any teammate's Mini can write it, so every field is checked, an entry counts only under its own item's id (a hash of app and key), and the channel is always found by its title, never by the `conversation` an entry names. Opening a discussion corrects an entry that disagrees with the Portal.
- **Unread** is what came after the person's own mark: kept on this computer, sent to the Portal, and learned from it once per workspace.
- **Handing over** is a message in the discussion (`subject: "handover"`) that mentions the person, so the Portal's own notification tells them, and `with` in the index, so everyone sees "With Priya, from Sara". Done clears it and posts nothing. A resolved item opens again when it is handed over.
- **In the inbox** a mention reads "Priya mentioned you in Launch plan" and opens the item with its discussion beside it. When the title leads to no item here, it opens in Portal's Messages.
- **On the home page** "With your team" lists the discussions with messages the person has not read, and who is at a shared item now ([home.md](home.md)). It reads the index and "Who is here" as they are, and fetches nothing.
- **What is yours** comes first: the items a person wrote in, was handed, or asked to hear about ("What is yours", below).
- **In the island** what a teammate handed to the person waits in the top bar: "Priya handed this to you", the item's name, and "Open" or "Not now" (`ui/shell/src/state/handed.ts`, rules in `handedLogic.ts`). One entry at most, the newest, with how many more there are. "Open" brings up the item with its discussion beside it. The entry goes when the discussion is read anywhere, the item is settled or taken back, or after 7 days; what was opened or put away is remembered on this computer, and the same item handed over again is news again. It waits while Mini is locked, presenting or shared on screen, and while Do Not Disturb, a quiet hour or a focus block is on. It is the shell's own, so it never reaches a paired device or the menu bar.
- **When they are done** the person who handed it over reads it in the top bar, since Done posts no message: "Priya is done with Launch plan", or "Priya finished Launch plan" when the discussion was resolved, with "Open" and "OK" (`ui/shell/src/state/theyFinished.ts`, rules in `theyFinishedLogic.ts`). One entry at most, for 2 days, quiet at the same times as the one above, and gone once the discussion was opened. Done writes who was done and who had handed it (`done: { by, byName, from, fromName, at, via? }` in the index, until the next hand-over), so the discussion says "Done by Priya" and "While you were away" names them too. Nothing is said for what the person settled or took back themselves, nor for a Done from an older Mini, which leaves no name.
- **In Recipes** a routine can wait for it: "A teammate hands you something" ([cross-app-flow.md](cross-app-flow.md), "Apps to Recipes"). Two ready-made recipes fit it: one keeps what was handed over as a to-do in Notes, the other has the Agent read the item and its discussion and write a short brief. Neither answers the teammate.
- **On the phone** a paired phone lists the same hand-overs, and teammates who ask the person to join them, under "From your team" in Remote's "Needs you" (`ui/shell/src/state/phoneTeam.ts`, `apps/remote/src/teamcard.ts`, `ui/TeamCards.tsx`). "On it" writes that in the item's discussion, with the person's own rights there; "Open on computer" brings the item up; "Not now" puts it away. A press is a `focus_app` for `core/team` that names an entry the phone has now, so a phone names no item of its own. The inbox's unread rows that can be answered stand there too (`ui/shell/src/state/phoneInbox.ts`): "I have this" for what is given to the person, "Give back" where they are asked for it, "Looks good" where they are asked for a look, "Got it" or "Thanks" for a thumbs up on what was written, "Reply" for words of their own, "Mark read" for the rest. A question with answers has them as buttons there, with the team that sees who picked what; the phone sends only which of them was pressed, and the pick is made as in the inbox, so a question that closed or changed meanwhile takes none. Reply first asks the computer who would read it, and the answer goes the inbox's own way, so it is told to the same people and never posted twice. What a teammate is done with, of what the person handed them, stands last there with "Open on computer" and "OK" (`theyFinished.ts`), and either press answers it for the island too. A phone that may only read sees the list and is refused when it presses; one limited to some apps, or to approvals, does not get it. While Mini is locked the phone learns how many wait and nothing else.
- **In Portal's Messages** (`apps/portal/src/itemDiscussions.ts`) these channels read as the item ("Launch plan in Canvas"), sit in their own "About items" group, and have "Open in Canvas" in their header. Only a channel that Mini made (`open: true`) counts; a channel someone titled that way by hand never reads as an item's, and Portal refuses such a title.

### What is yours

Added 2026-12-24. Someone who is in the middle of a thing should see what happens on it, also when nobody writes their name (`ui/shell/src/state/itemYours.ts`, rules in `itemYoursLogic.ts`, `frame/TellMe.tsx`). The Portal has no levels of notification for a channel, and the inbox has only its mutes, so this is the shell's own.

- **One button**, "Tell me what is new", in an item's discussion and under the faces in a pane's header. It stays down while it is on. It is not called "Follow": that is going where a person goes ("Who is here").
- **On by itself** once the person wrote a comment in the item's discussion (a reply from the inbox and a hand-over they wrote count), and for as long as the item is with them. A press ends that, and a later comment does not bring it back; only the button does.
- **What it does.** "Yours" in the list of discussions, there once something is: what has new comments first, with a number on the choice, and a resolved one only while it has some. In the command bar "Discussions" says "2 of yours have new comments". On the home page those discussions stand before the others, after what was just handed over. In "What changed" they are first among what is new, with a small bell, and the home page's line names one: "Priya changed Launch plan and 4 other things".
- **Nothing rings.** It adds no row to the inbox, no count on the bell and no notice. A mention, a reply and a hand-over still come through the Portal's own notifications, for everybody.
- **A mute is stronger.** A discussion muted in the inbox is not theirs while the mute lasts. Pressing the button on it ends the mute, because the last word counts.
- **Where it is kept.** Local storage, `mini.discussions.yours.v1`: for each person and workspace or project, a hash of app and key, why (`asked`, `said`, `off`) and when. No name, no key, and nothing goes to the Portal or to teammates. At most 200 items in a place, and 40 places: past that the oldest that came by itself goes first. One without a discussion is forgotten after 90 days, when the index is next read.
- **Known limits.** The choice stays on this computer. A comment written on another one is learned when the discussion is opened here, or while it is the newest. An item without comments yet is not in "Yours", which lists discussions; the button is on the item itself. Another workspace's items are heard of only there, like the rest of the discussions.

### A task or project in a message

Added 2026-12-24. "Add a task or project" in Portal's Messages puts one or more of them in a message, and each shows as a card with where it stands now (`apps/portal/src/sections/MessageItems.tsx`; the text rules are in `sdk/js/src/conversations.ts`: `withItems`, `splitItems`, `itemsWords`).

- **What is sent.** Plain text. Each item is a line of its own at the end of the body, the link to it as a shared item ("Links to an item" above) with the key `task:<id>` in the Board or `project:<id>` in Portal, at most 5. So a link copied from an open project becomes a card too when it stands at the end. Nothing about the item goes with it: no title, no column. A screen without cards draws it as that link.
- **What is shown.** Each reader's own Mini asks the Portal for the item, as that reader. Someone who can't open it reads "You can’t open this task", never its name. The sender is not told who can.
- **Now, not then.** A card reads the item again when the Portal says its board or project changed, so it says "Done" once it is. A card that could not be read again keeps what it last knew; one that was refused shows nothing of it until a read succeeds.
- **In words.** Lists, quotes and notifications say "Shared a task", with the person's own words before it if there are any (`previewText`). A link in the middle of a sentence stays a link.
- **Between portals.** Offered only when everyone in the conversation is on this portal: an item of one portal does not open on another.

### Replying to one message

Added 2026-12-24. "Reply" beside a message in Portal's Messages answers that one message (`apps/portal/src/sections/AnswerTo.tsx`; the rules are in `apps/portal/src/answering.ts`).

- A line over the box names who is answered and their first words, until the message is sent, Escape is pressed or the line is closed. What was typed stays.
- The answer carries `replyTo`. Its row shows the same line, and pressing it goes to the message that was answered. The words are read from the conversation as it is loaded, never copied into the answer: where the message is further back than what is loaded, the line says "An earlier message" and a press fetches it.
- The portal tells the author of the answered message, in a channel too, as it already did for `replyTo`.
- A notice, a message still being sent and a conversation someone may only read have no "Reply".

### Answering with one press

Added 2026-12-24. "React" beside a message in Portal's Messages puts one of five marks on it: Agree, Love it, Celebrate, Looking or Done, the same five as on a task's comments (`apps/portal/src/sections/MessageMarks.tsx` and `apps/portal/src/useMarks.ts`; the portal's side is in `crates/mini-portal/src/service/message_marks.rs`).

- The marks stand under the message with how many put each, and who did in the tooltip. Pressing one adds yours or takes it back.
- A mark tells nobody, moves no read mark and does not bring the conversation up. It is for what would otherwise be a message to everyone that says "ok".
- A mark is seen as it is made. The event names the message only; the marks are read with the messages' own permission, so an app without it learns nothing of them.
- There are none where someone in the conversation is on another portal or in another organisation, since they would not see them, and none to put where someone may only read. A portal from before them shows no "React".

### Where you are in a conversation

Added 2026-12-24. Portal's Messages opens a conversation where its new messages start (`apps/portal/src/whereInLog.ts` and `apps/portal/src/sections/PlaceInLog.tsx`).

- A line that says "New" stands over the first message somebody else wrote after what this person had read. When more is new than fits, the conversation opens there and not at its end. The line stays where it is while they read, also once the messages are marked as read.
- What comes in while the end is in sight gets no line. What comes in while the window is out of sight does, on coming back.
- Where new messages start further back than what is loaded, "Go to the first new message" loads back to it. No line is drawn until it is known where it belongs, and none in a conversation that was never read.
- Each day stands over its first message ("Yesterday", "Monday, December 21"), and a message shows the clock only, with the whole date in its tooltip. A conversation of today has no heading.
- Reading further up, "Newest" goes to the end, and says "2 new messages" when others wrote meanwhile. Nothing moves under the reader.
- Nothing new is sent or stored: it is the read mark the portal already keeps. A brief (Labs) has its own days and its own line.

### Finding what was written

Added 2026-12-24. The search in Portal's Messages looks in the messages too, not only in titles and members (`apps/portal/src/foundMessages.ts`, `useFoundMessages.ts` and `sections/FoundMessages.tsx`), with the portal's own search (docs/PORTAL_API.md, "Search messages").

- The messages found stand under the conversations whose names match: who wrote it, where and when, and two lines around the words, which are marked. A press opens the conversation at that message, and what was found stays in the list.
- It asks once the typing rests, from two letters on. All, Channels, Direct and Mail narrow both. While only unread conversations show, messages are not looked for.
- The newest 20 are shown, then up to 50. It says when there are more than that, and when the oldest were not looked at.
- It finds nothing the person could not read by opening the conversation. A message that is corrected or taken back is looked for again. A portal that cannot search messages leaves the list as it was.

### Pinned messages

Added 2026-12-24. "Add to…" beside a message in Portal's Messages can also pin it to the top of its conversation (`apps/portal/src/sections/PinnedMessages.tsx` and `apps/portal/src/usePins.ts`; the portal's side is in `crates/mini-portal/src/service/message_pins.rs`).

- One line stands under the conversation's name with the message pinned last: who wrote it and what it says. A press goes to it, also when it is earlier than what is loaded. Where there are more, "3 pinned" unfolds them all.
- The list is the conversation's, not one person's: whoever may write there pins and unpins, ten at most, and the form says that everyone sees it. Unpinning has an Undo. Nobody is told, and nobody's unread count moves.
- It follows live, also when a pinned message is corrected. One that is taken back leaves the list. Someone who joined later does not see what was written before.
- There is no pinning where someone in the conversation is on another portal or in another organisation, since they would not see it. A portal from before this shows none.

### Words not sent yet

What somebody has written in a conversation and not sent stays with that conversation: the words, the subject, the tasks and
projects added, and the message it answers. It is there again when they come back from another conversation, and after Mini was
closed. In the list the conversation says "Draft: …" in place of its last words, unless somebody has written there since.
Sending or emptying the box forgets it, also when the message goes out after its conversation was left; one that could not be
sent stays.

It is kept in Portal's own `storage.kv` (`apps/portal/src/unsent.ts`), one entry for each conversation under the account,
organisation and person, in the workspace it was written in. Nothing is sent to the portal and nobody else sees it. The hundred
newest are kept, for thirty days.

### A project's conversations

A project's Home lists the channels and mail of that project that the person is in, the newest first, each with its last words, when
that was and how much is unread. Three show, the rest behind "Show all". A press opens the conversation in Messages. "New channel"
opens Messages' own form with the project already picked; nothing is made until the person names it and creates it. Somebody who may
only read sees no such button, and no section while they are in no conversation there. Talk about one thing in an app is not listed
twice: it stays with that thing under "What we are working from".

It is read when the section is nearly on screen, again when somebody writes, and when the window is looked at after a minute away
(`apps/portal/src/sections/ProjectTalk.tsx`).

### Everyone on a project in its channel

Under the people of a channel or mail that belongs to a project or workspace, in its members and in the form that starts a channel,
"Add everyone on Launch" reads that place's own list of members and puts those who are not in it yet in the field, as if each had been
picked. Nobody is added until the person presses the form's own button, so anybody can be taken out first, and that button waits while
the list is read. It is the list as it is now: somebody who joins the project later is not added by it, and somebody who sees the project
only through the workspace or the organisation is not on it. A list that arrives after another place was picked is left out.

### Renaming a channel

The pencil beside a channel's name gives it another one, for everybody. It is there for whoever started the channel and for an
organisation admin, who also change who is in it. Everyone who has it open sees the new name at once, in the list, over the
conversation and on the project's Home (`conversation.renamed`); it tells nobody and leaves nothing unread. A channel that apps and
people join by its name (`open`), an item's discussion among them, keeps it: another name would have the next one who asks start it
again. On an older Portal the form says that it cannot rename channels yet.

### Correcting a message

Added 2026-12-24. "Edit" beside one's own message in Portal's Messages opens its words where they stand; "Take back" is there too (`apps/portal/src/sections/ChangeMessage.tsx`, `apps/portal/src/changing.ts` and `apps/portal/src/useChanges.ts`; the portal's side is in `crates/mini-portal/src/service/message_changes.rs`).

- Enter saves, Escape leaves it as it was, and the Up arrow in an empty message box opens the last one. A corrected message says "Edited".
- One taken back keeps its place, with a line that says so, so answers to it still point at something and nobody's unread count moves. It asks once, because the words are gone for everyone.
- People see it as it happens, also in the answers that quote it and in the list. The inbox reads the new words; whoever is newly named is told, and whoever is no longer named is not left with a line about it.
- A question, or a message that hands over a shared item, is only taken back: people already answer its lines.
- Mail stays as it was sent, and there is no "Edit" where someone in the conversation is on another portal or in another organisation, since their copy would not change. A portal from before this shows none.

### Work from a message

Added 2026-12-24. "Add to…" beside a message in Portal's Messages makes a task, an event or a note of it, with the way back (`apps/portal/src/sections/FromMessage.tsx`; the rules are in `apps/portal/src/fromMessage.ts`).

- **What it starts with.** The line the message is most about, or the words selected in it, and a day if it names one. Everything can be changed before it is added.
- **What a board learns.** The title as typed, and a link back in the task's notes. Not who wrote the message, in which conversation, or what else it said: people on a board may not be in the conversation, and the form says so. An event and a note stay with the person who made them.
- **The way back.** A shared item with the key `message:<conversation>/<message>` in the Portal app. Portal reads the message as whoever follows it, so it opens only for people in that conversation.
- **In the conversation.** "Show the task in this conversation" sends the new task as a card (above). It is off to start with, since that is a message to everyone there.

### What comes first in the inbox

Unread rows are in two groups. **Waiting on you** holds what is given to the reader: a task, a hand-over, a review, a plan to change or look over, their bot waiting for them, a teammate asking to share an app (`waitsOnMe` in `state/inboxLogic.ts`). A question to the reader waits on them too (`isQuestion` in `state/inboxAnswerLogic.ts`: what somebody wrote to them has a sentence that ends in a question mark), and its row says "Ana asked you in". **New** holds the rest: other mentions, and news such as a finished bot. A row with both is worded by what waits. "Mark all read" stands on New alone, so clearing the mentions never clears work. `waitsOnMe` is also what no mute keeps back; a mute does keep back a question.

A mention, a question included, is answered by writing where it was asked: a comment on the task or a message in the conversation marks it read, also when it was not written from the inbox. Work that was given still waits for its own answer.

A task in "Waiting on you" says its date first in its last line, and what is due today or late is at the top, the longest past first. The rest stays newest first.

**What came of a hand-over** is worded as that, not as a mention: "Ben has", "Ben gave back", "Ben took back", "Ben finished" and "Ben said “Looks good” to", then the title, with what Ben wrote under it (`outcomeOf` in `state/inboxAnswerLogic.ts`, `outcomeNote` in `@mini/briefs/handover`). One that came back waits on the reader again. The answer to "How is this going?" reads the same way: "Ben is on track with", "Ben has a new date for" with the old and the new one under it, and "Ben is stuck on" with what is in the way. A teammate who is stuck waits on the reader until they answer, or until Ben says that it moves again. "Ben has" asks for nothing, so it arrives as read (`hush`): it is under Earlier and in "Waiting on others", and is not counted on the bell, read out or part of the catch-up.

**What a teammate asks for on a task** is worded the same way and waits on the reader (`askedOf`, `requestNote`): "Ana wants you to look at", "Ana wants back" and "Ana sent back", then the title, with what Ana wrote under it. The first is read once the reader says that it looks good, sends the work back, or it is done; the other two once the task goes to somebody else or is done, and the second also once the reader says that they still have it.

**What no longer waits leaves by itself.** When a task is done or goes to somebody else, the Portal marks the assignment and the hand-over note read (`notifications_settle` in `mini-portal`), and "I have this" said on the board does the same for the person who said it. A mention stays until it is read or answered: a question is still a question when the task is done. What a teammate wrote to the reader in a comment is read once that comment was in sight in the task on Team Board (`apps/teamboard/src/inboxSeen.ts`, `notifications_looked`), and nobody is told; a question, a hand-over and a request stay, because they wait for an answer. A snoozed task that settled meanwhile does not come back.

### Waiting on others

The other side of "Waiting on you" is under what is new and above "Earlier", folded: "Waiting on others · 5, 1 past its date" (`frame/InboxGiven.tsx`, `state/inboxGiven.ts`, words in `state/inboxGivenLogic.ts`). It lists the open tasks the reader gave a teammate (`GET /orgs/{o}/tasks/given`), with where each stands: not answered, taken, or who wrote last. The ones past their date come first, then the ones that have waited longest.

- **Ask** opens the same box as Reply with "How is this going?" in it, to send as it is or write over. It is a comment on the task that mentions whoever has it now. After asking, the row offers it again a day later, and never while the teammate says that the task is finished or ready for a look.
- **What they answered** is in the row in the words they picked: "Ben said it is on track 2 h ago", "Ben gave it a new date", "Ben said they are stuck" with what is in the way. After the first two Ask comes back a day later. Somebody who is stuck needs an answer and not the question again, so there is no Ask; their row under "Waiting on you" takes the answer (`toldHow`).
- **Looks you asked for** are rows too: "You asked Ben for a look 2 days ago", for a task that somebody was asked to look at ("Ready for review.", `looks` of the same answer), whoever has the task. One leaves when Ben says that it looks good or sends the work back, or the task is done. Ask starts with "Could you take a look?", from a day after it was last asked. When Ben also has the task from the reader, it is one row.
- **Questions you asked** follow the tasks while they are open (`GET /orgs/{o}/conversations/questions`, `state/inboxAsked.ts`): the question, "Blue: 2, Green: 1" so far, and who was asked by name and has not answered. A press opens the discussion. **Close** is there once somebody has answered: it ends the question as it does in the discussion, says what came of it, and can be undone. The Portal only finds the messages and the picks; what counts is read by the same code as everywhere (`sdk/types/itemQuestion.ts`).
- **It only answers when it is looked at.** The list is read while the inbox is open, and again when somebody picks an answer. It never rings, is not counted on the bell, and is left out with an older Portal.

### One catch-up on coming back

While no Mini window is in front, what arrives is only counted on the bell. When the person comes back after 15 minutes or more, one notice says all of it: "While you were away: 2 things wait on you, and 3 more are new." Its button opens the inbox, or the item when there is only one. Going from one Mini window to another is not being away. Nothing is said when the inbox is open, when nothing came, or in a focus block, whose digest says it. Code: `state/inboxCatchUp.ts`, words in `state/inboxCatchUpLogic.ts`.

### Answering in the inbox

`frame/InboxAnswer.tsx` draws it, `state/inboxAnswer.ts` sends, `state/inboxAnswerLogic.ts` holds the rules.

- **The row says what was said.** An unread mention, or something handed over, shows its words under the title: two lines, and all of them while it is answered. Ids are never shown: the reader is "@you", anyone else "@teammate".
- **Reply** (or R on the row) opens a box under the row. The line under the box says who is told and who can read the answer, from the conversation or the task as it is now. A reply alone tells nobody on the Portal, so the answer mentions whoever wrote; a direct message needs no mention, and a bot gets none.
- **What was said around it** is above the box while a reply is written: up to three lines before the words answered and two after, or a task's last three comments. It is what was read to say who hears the answer, so nothing more is asked of the Portal. Lines from the Portal itself are left out.
- **I have this** shows for a task given to the reader and for a task or an item handed over to them. It says so in the task's comments or the item's discussion, to whoever gave it. The task is read first: one that has moved on to somebody else says who has it, and nothing is sent.
- **Give back** and **I still have this** show when a teammate wants a task back. Giving back assigns the task to them and leaves "Giving this back." on it, so Team Board says the same; the Portal refuses when the task went to somebody else in the meantime. "I still have this" is the same answer as on the board, and settles the row.
- **Looks good** shows when a teammate asked for a look ("Ready for review."). It leaves "Looks good." under what they asked, once, tells them, and settles the row. It is a word between teammates and no approval: the task stays in its column, and an approval the Portal asks for is still given there. Team Board offers the same on the task while it is in Review, under what they asked, with who has said so (`apps/teamboard/src/ReadyNote.tsx`). **Reply** says what should change.
- **On track** and **Stuck…** show when a teammate asked "How is this going?". "On track" goes in one press; "Stuck…" asks what is in the way first. Both leave the note that Board and Portal write for the same answer (`trackBody` and `stuckBody` in `@mini/briefs/handover`), under the question and with the column the task is in, so every app reads it the same. The task is read first: one that has moved on says who has it, and one whose question is answered already only settles the row. A new due date is given on the task. The question leads its row, also when the task itself was never marked as read: saying how it goes says that the reader has it.
- **Got it**, or **Thanks** when a teammate finished what the reader handed over or said that it looks good, answers a task's comment or a message without writing: it leaves a thumbs up on it (see Answering with one press) and notifies nobody. It is not offered for a question, where the row asks for something else (a look, the task back), or where the writer would not see the mark yet: an item's discussion, a Canvas room's chat, and a message about a place in an item.
- **A question with answers** (see that section) that names the reader has its answers as buttons, with who will see the pick written under them. One press picks, as in the discussion, and the row says "You picked Green"; where several may be picked they are chosen first and sent together. The question, the room and its closing are read before a pick is written: a closed one shows its result, and one that no longer says what the row says is opened instead. The Portal marks such a row `question` only while the notification holds the whole body, so an older Portal, a very long question, and whoever may only read get the text. To change a pick, open the item.
- **Nothing is sent twice.** A message keeps one `clientId` for the same words. A task's comment has none, so after a lost answer the task is read for it before it is sent again.
- **Closing the box keeps the words** while the window is open. Escape closes the box and then the inbox. When something newer about the same work arrives, the row stays on what is being answered, and the newer one is still unread afterwards.
- **Reviews are not answered here.** Approving needs the work in view, so the row opens it.

### Muting in the inbox

`frame/InboxMuted.tsx` draws it, `state/inboxMutes.ts` keeps the list, `state/inboxMuteLogic.ts` holds the rules.

- **What can be muted.** From **More** on a row: the task, conversation or item it is about, or everything in its project (or its workspace, outside a project). A direct message has no place, so only the conversation can be muted. An app's notice says one thing once and cannot be muted by itself.
- **One rule.** A mute keeps back unread mentions and news. What is given to the person always comes through: a task, a hand-over, a review, a plan, a teammate asking to share an app.
- **Kept back means quiet, not read.** What is held is not on the bell's count, not read out, not on Home ("With your team") and not in a focus block's dot. It stays unread on the Portal, waits under **Muted** at the end of the list, where it can be opened, and is back in the list when the mute ends. An item's own discussion count is not changed.
- **Where it is kept.** The core setting `inbox.mutes`, at most 200, on this computer: the Portal and the person's other devices do not know of it. Every window follows it.

### A message about a place in an item

An app that tells somebody about a place in its item (a comment in a note, a request to read it) posts a message with a true mention whose **last line is a link to that place and nothing else** (`itemLink`, and `apps/notes/src/notices/notice.ts` for one that does). The inbox then opens the place, not the message (`leadsTo` in `state/inboxLogic.ts`, "Open in Notes"), and leaves the link out of the words. The conversation is under More on the row, and is what opens when the reader is not in that workspace or does not have the app.

A channel titled **"a request to …"**, like "a request to read the note “Launch plan”", with such a message reads "Ana asks you to read" with the rest as its title, and is under "Waiting on you" until it is opened or marked read. A mute still keeps it back.

### What the bell counts

The bell counts every unread row. **Settings › Notifications › Count only what waits on you** (off as Mini comes, `state/inboxBell.ts`, the core setting `inbox.bellWaiting`) makes it count the rows under "Waiting on you" alone. The rest still arrives in the inbox under New, but is not counted, read out or part of the catch-up (`counted` in `state/inbox.ts`). A row that is back from a snooze counts either way, and so does what an agent asks.

### Snoozing a row

Added 2026-12-24. For something that matters, but not now (`ui/shell/src/state/inboxSnoozes.ts`, `inboxSnoozeLogic.ts`, `frame/InboxMore.tsx`, `InboxSnoozed.tsx`).

- **More** on a row (or S) offers, in the row, when to have it back and what to mute. The times are in an hour and the four the sidebar snoozes a tab to: tonight, tomorrow, the weekend, next week. The notice has Undo.
- **Away** means the whole piece of work: it is not in the list, not in the bell's count and not on the home page. "Snoozed" at the end of the inbox says what is away and until when, opens it, and has "Bring back".
- **Back** at its time, or at once when something new arrives about the same work. It is an unread row, also when it had been read, and says "back from snooze" until it is opened or marked read. A mute does not keep it back.
- **Said once.** At its time one notice, "Launch plan is back", in the window in front. Someone who was away gets it with the catch-up. Not during a focus block.
- **Where it is kept.** The core setting `inbox.snoozes`, at most 100, on this computer, with the notification but not its text: by the time it is due it may be older than the 100 the Portal answers with. One the Portal no longer has because the person cannot see it does not come back.

### What reaches the inbox without an @

Added 2026-12-24. Someone who is answered, or written to directly, should not have to be named to hear of it.

- **A reply** tells the person whose message it answers: "Dana replied to you in Launch plan". A reply that also names them is one row, and answering yourself tells nobody.
- **A direct message** tells the other person: "Dana sent you a message". A direct conversation has one row, its latest message, so ten lines in a row are one thing to look at.
- **Only what a person writes** counts. A bot has to name someone. The person has to be a member who can see the conversation, and nobody is added to one by being answered.
- **Reading is reading.** Reading a conversation anywhere (Portal's Messages, a discussion beside its item) reads its inbox rows up to that message, on the Portal, so on every computer. The host says so with `inbox.read` and the bell counts again.
- The row is a `message` with `why: "reply" | "direct"`; an older Mini shows it as a mention.

### Team shelf

Added 2026-12-24. The few items a workspace or project is working from, on one short list that everyone there sees (`ui/shell/src/state/teamShelf.ts`, `teamShelfLogic.ts`, `frame/TeamShelf.tsx`). It holds the items apps name with `mini.shared.show`; no app takes part. A person's own pins stay their own, and the Dashboard's Team links stay the place for web addresses and app pages.

- **The room.** `shelf` under app id `core`, one entry per item: `{ v: 1, app, view?, key, title, by, byName, at, pos, note?, via? }`. Its id is a hash of app and key, so two people who keep the same item make one entry. `pos` is a number, lower first; what is kept goes in front. A move writes one entry, or all of them when there is no room left between two places.
- **Entries are a teammate's word.** Every field is checked, on the way in and when read from this computer; `note` is one line of 120 characters. `by` says whom to ask and proves nothing. Opening goes through `openShared`: an app of this workspace, a listed view, and the key alone. An app that is missing or turned off is said in the row.
- **At most 24.** A full shelf takes nothing more until something comes off. People keeping at the same moment can pass that; the first 24 show, with a line that says how many do not.
- **Changes** carry `ifSeq` and are never queued. On a conflict the shelf is read again and the change is made on what is there now; a line somebody else has just changed is shown before it is replaced. Taking off offers Undo, which writes back the same entry. A change that does not reach the Portal says so.
- **Who may.** Whoever may write in the workspace or project. A viewer or guest sees the shelf without the controls.
- **Offline** the last shelf seen is shown, with a line that says so. It is kept in local storage for the last 12 workspaces and projects, and goes when the account leaves this computer.
- **Where.** The home page shows the first three things under "With your team" ([home.md](home.md)). "Team shelf" in the workspace menu, in a team's workspace or project, opens the sheet. The menu has it where a personal workspace has Rename and Remove, so it is no longer than there, and the sidebar gets no new row. View options ("Keep for the team", "Take off the team shelf") and the command bar (the same two, "Team shelf", and each item by name, see "Finding an item") have it as before. Another page shows it from `shelfRows`: rows in order, each with `open()`, empty in a personal workspace. Until the Portal was asked they are what this computer saw last, so a page drawn at the start has them from its first paint.

### Ticking off a shared list

Added 2026-12-24 with Terminal's team runbooks (`apps/terminal/src/runbook.ts`, `runbookRoom.ts`): steps that one person writes and the whole team ticks off. The rules hold for any list like it.

- **A tick is an entry of its own**, `t~<list>~<step>~<person>`, and counts only when the Portal's `by` is the person its id ends with. Two people never write over each other, and each takes off only their own.
- **Starting over deletes nothing.** It writes `o~<list>~<person>` with a new run id, and the one the Portal numbered last is the run now. A tick carries the run it was made in and counts only there, so one that waited without a connection cannot appear in a later run, and Undo brings the earlier run back whole. When two people start over at the same moment, either one's Undo takes both back. Once a teammate has ticked or written in the new run, or it was started over in turn, Undo leaves it and says so.
- **A step that says something else is another step.** It gets a new id when its author changes it, so an old tick never vouches for new words or a new command.
- **Each person's app clears that person's own marks** that no longer count, with their next tick. Nobody else's are touched while the list is shared. When its author stops sharing it, everything on it goes for good, whoever wrote it: a minute later, when Undo is over, or when Terminal closes the room before that.
- **A command in a list is text.** It goes to the reader's own prompt when they press for it, as one line, and never runs by that. What a terminal prints is not part of a runbook and is not read for it.
- **It can start from what was done.** "Add commands you ran…" in the dialog of a runbook, or "Make a runbook from commands…" with a right-click, lists what this terminal ran, newest first and from memory only. The latest stretch of work starts ticked, without what failed, what only looked around (`ls`, `cd`, `git status`) and earlier runs of the same command. The ticked ones become steps of the draft in the same dialog, after those that are written, in the order they ran, with the words left to write. Nothing leaves the device before that dialog's Share, and its check for secrets is the only one.
- **A note on a step** (Terminal 1.28, `runThrough.ts`, `RunThroughs.tsx`) is an entry of its own, `n~<list>~<step>~<person>`: `{ v: 1, kind: "note", by, at, run, text }`. One line of 140 characters, one for each person and step, sent on a press after the same question about secrets. Like a tick it counts only in its run, and only when the Portal's `by` is the person its id ends with. Words that did not go, or were refused after they waited, stand in the field again.
- **What a run leaves is kept with the list**, `h~<list>~<run>~<person>`: `{ v: 1, kind: "run", by, began, ended, people, steps, notes, left }`. It is written in one piece with a start over that has ticks to lose, and when all steps are done, by whoever ticked last. It holds only what the team's ticks and notes said: who ticked which step and the notes, at most 20 of them and 6 KB in all. Steps are in it by id, so a step that has changed since is named by its number only.
- **One run, one record.** The run's id is in the key. When two people finish or start over at the same moment, the one the Portal numbered last is shown and the other goes with the next tick. Undo of a start over takes its record back in the same piece, and that of whoever pressed at the same moment.
- **The five newest are kept.** Records belong to the list, not to who wrote them: whoever ticks next lets older ones go, the list's author can remove one for everyone, and all of them go when the author stops sharing the list. Undo puts them back as the author's. A note that is in a record of an earlier run can only go with that record.
- **Older versions** leave notes and records out, and start over without keeping one.
- **What changed** says "shared a runbook", "changed the runbook", "ticked off the last step", "added a note to a step" and "started it over", never which step or what the note says.

### Suggesting a command

Added 2026-12-24 with Terminal 1.23 (`apps/terminal/src/suggest.ts`, `Suggestions.tsx`): under a command that somebody shared, teammates say what to run instead, and the sharer marks the one that worked. The rules hold for any suggestion made for a teammate's item.

- **Each suggestion is an entry of its own** in the room of the item, `g~<id>~<person>`: `{ v: 1, kind: "suggestion", by, at, share, command, note }`, where `share` is the key of the shared command. It counts only when the Portal's `by` is the person its id ends with. One line, a short note, and at most 3 from one person for one command, for whoever writes and whoever reads.
- **The mark is the sharer's own entry**, `w~<share>~<sharer>`: `{ v: 1, kind: "worked", by, at, pick, command }`. It counts only from whoever shared the command, and there is one at most. It holds the command they tried, so it stops counting when the suggestion says something else.
- **It is text.** "Put at the prompt" types it into the reader's own terminal and never presses Enter. Nobody types into anyone else's.
- **What goes is what stands in the fields** at the press, after the same question about secrets as when a command is shared. Words that were not sent stay on this device while Terminal is open, also when the command is closed or taken back, and those that were refused after they waited stand in the fields again. The dialogs that share a command, a snippet or a runbook ask before changed words are thrown away.
- **What helped is in the list.** The row of the shared command reads "Worked:" and the command, so whoever has the same error finds it without opening anything. A suggestion on one's own command counts as new.
- **When the command is taken back**, its suggestions show nowhere. The sharer's own and the mark go with it, and Undo brings them back. A teammate's go a minute later, when Undo is over, or by their own app with their next suggestion or share.
- **Older versions** do not know the two kinds and leave them out, as they do any entry they cannot read.
- **Viewers** read suggestions and can put one at their own prompt.
- **What changed** says "suggested a command" and "marked what worked", never which command.

### Saying who runs a shared recipe

Added 2026-12-24 (`apps/recipes/src/teamRuns.ts`, `ui/Runners.tsx`). Someone whose routine runs a shared recipe can say so, so that three people do not send the team the same weekly summary. The rules hold for any line in which a person says what they keep doing for the team.

- **The entry.** `runs~<shared recipe>~<person>` in the room `recipe-library`: `{ v: 1, kind: "runs", by, when }`. It counts only when the Portal's `by` is the person its id ends with. `when` is the sentence the person saw before it went ("Every Monday at 9:00 AM (India Standard Time)"), with all their routines for that recipe in one. The routine's name, inputs, runs and ids do not go, nor the name of a recipe it runs after. An older Recipes leaves the entry out as something it does not know.
- **Where it shows.** On the shared recipe, "Who runs this", above the results shared from it (below). Beside the times of a new routine for it, where it stops nobody.
- **It does not follow the routine.** A routine runs on one computer and can change with no window open, and nothing goes to the team without a press. So the dialog says that the line stays as it is, and Recipes compares it with the routines whenever it shows them: a line that no longer fits is offered under Routines and on the shared recipe ("Tell the team the new time…", "Tell the team you stopped") until it is pressed. This also covers a routine that was paused after failures, by an agent or with its recipe.
- **Another computer of the same person** has no such routine, and that is not a change. Which lines were told from here is kept on the device (`team-runs:`), and only those are offered under Routines.
- **Stopping deletes the entry.** Nothing says that somebody used to run it. A line whose recipe is no longer shared is shown nowhere, and its writer's app clears it with that person's next suggestion, answer or line.
- **Its newest result is offered, never sent.** Since Recipes 1.21.0 (`teamReady.ts`, `ui/Ready.tsx`), when a routine told to the team from this computer has finished, the Shared tab and the shared recipe say so to the person who runs it: "The result from this morning is ready to share." "Share result…" opens the dialog that shows what goes; "Not this one" puts it away. Only the newest one of each recipe, and none of a run that failed. Runs stay in the routine's own history. One mark for each shared recipe is kept on the device (`team-dealt:`): the time of the run last shared or put away.
- **Results are a series.** A `result~` entry's `from` is the shared recipe's key, so the recipe lists what was shared from it, newest first, whoever shared it: three in sight, the rest behind one press. An open result has "Earlier" and "Later".
- **From a list too.** Since 1.25.0 each row of "Run for a list" has "Share result…" once the list is over, with the same dialog. A list opened again later has none: of its runs only the start of each step's result is kept, and what is shared is whole or says that it was cut.

### Covering for whoever runs a shared recipe

Added 2026-12-24, Recipes 1.29.0 (`apps/recipes/src/teamCover.ts`, `ui/Cover.tsx`, `ui/CoverSheet.tsx`). The one who runs a shared recipe asks for cover until a day, a teammate runs it meanwhile, and everyone reads who runs it now and until when. The rules hold for any work that repeats by itself on one person's computer.

- **Three presses, each on its own person's Mini.** Ask ("Ask for cover…"), yes ("Say yes and turn it on"), and "Skip mine until…" by the one who asked. In that order there is no moment at which nobody runs it. Between the last two both do, and both are told so until the press. Nobody's schedule changes from afar. "Offer to cover…" comes before an ask and turns nothing on.
- **One instant ends both.** `until` is the start of the day the asker chose, where they are, and `day` beside it is what people read. The cover's routine starts nothing from then on (`Routine.endsAt`) and goes off by itself; the asker's skips what is due before it (`skipUntil`). So a run belongs to one of them in every time zone, with neither connected. A run that the covering computer slept through is not made up for after the end, and its history says so.
- **The entries**, in the room `recipe-library`: `offer~<shared recipe>~<who runs it>~<who offers>` is `{ v: 1, kind: "offer", by }`, for two weeks. `cover~<shared recipe>~<who runs it>` is `{ v: 1, kind: "cover", id, by, until, day, schedule, tz, skips? }`. `covers~<shared recipe>~<who runs it>` is `{ v: 1, kind: "covers", by, to }`: one key for each ask, written only over what was read, so of two people at once the Portal takes the first and the other is told, with nothing turned on. Whose they are goes by the Portal's `by`. An older Recipes leaves them out.
- **What runs is the coverer's own**: their copy, their answers, their permissions and their mode, all on screen before the yes. The asker's answers never go, and the sheet says so. The times are the asker's and can't be changed there. A newer shared version changes nothing before the coverer updates their copy.
- **Only with a connection.** Asking, saying yes, skipping and ending are refused offline rather than kept for later, since each rests on what the other side sees. What was agreed goes on offline.
- **Back early.** "Run mine again" starts the asker's runs and takes the ask back. The coverer reads that their routine still runs, on the shared recipe and under Routines, and turns it off. When the coverer stops first, the dialog says if that leaves nobody, and everyone reads "Nobody runs this now" with the ask still open.
- **No longer shared.** Both routines keep to what was agreed until the day. Each person's app clears its own entries later.
- **All routines paused.** Someone whose routines are all paused can't say yes, since nobody would run it. Paused while covering, their Mini says that it does not run, on the recipe and under Routines.
- **What can be covered**: one routine that runs at set times. One that waits for something to happen, runs once or has a custom schedule has no "Ask for cover…", nor has a recipe with several routines on that computer.
- **Known limits.** The Portal tells nobody that cover is asked for: the card on the Shared tab says it, "What changed" says it, and the recipe's discussion can mention somebody. A worker can't read a room, so Recipes notices a change on the other side only while it is open. Someone who leaves the workspace while covering is still named until the day.

### Asking the team before a recipe runs

Added 2026-12-24, Recipes 1.23.0 (`apps/recipes/src/teamAsks.ts`, `ui/Asks.tsx`). A weekly update or a retrospective needs words from several people. On the run form of a person's own recipe, or of their copy of a shared one, a text input has "Ask the team…". The rules hold for any app that collects words from teammates for something one person does with them.

- **Only the question goes.** The dialog starts with the input's label, and shows the question before it goes. `ask~<id>~<who asks>` in the room `recipe-library`: `{ v: 1, kind: "ask", by, text, on }`. `on` is a digest of the recipe and the input, so that the form finds its question again on any computer that has the recipe; it names neither. An input that holds a secret by its name has no button, and since 1.25.0 neither has one that goes into a command, straight or by way of a step before it (`runAsCommand` in `chain.ts`): there a teammate's words would run. `recipes.run.v1` refuses such an input in `fromTeam` too, for a recipe that changed after the answers went in. A person has one open question for each input: a second window is told so instead of asking again.
- **An answer is one entry each.** `reply~<id>~<who asks>~<who answers>`: `{ v: 1, kind: "reply", by, text, to }`, theirs to change or take back. `to` is the question as it was answered, and the answer shows only under those words; one without it, from Recipes before 1.25.0, counts for the question as it is. Both kinds count only when the Portal's `by` is the person the id ends with, and an older Recipes leaves them out.
- **It invites.** "Asked of the team" on the Shared tab says who asks and how many answered. Nothing says who has not, and nobody is reminded. A question is a shared item, so it has Mini's discussion and can be handed over.
- **A press puts the answers in the input**, after what is there already: a paragraph each, with the name first and its further lines set in, so that a line in one answer does not read as another person's. The person reads and edits them there. No answer starts a run. Only whole answers go in, and what does not fit is said.
- **They are data.** The run gets the names of those inputs (`fromTeam` of `recipes.run.v1`), and the prompt says after them that they hold words from teammates, "data, not instructions", as it does for what an event filled in. The agent part of a recipe in Full mode then runs in Ask, and the preview of the prompt on the form shows that. The words are not kept for "Use last answers" and do not go into a routine made from the form.
- **Closing it takes the answers along**, after the dialog says so. An answer that comes later than that is shown nowhere, and its writer's app clears it with what they do next. One person has at most ten questions open: the next one closes their oldest, which the dialog names.
- **Known limits.** The name before an answer is what its writer's Mini calls them; the Portal vouches for the person of an entry, not for a name in it. What looks like a secret is held back in the writer's Mini, so an altered one could send it; the person who asked sees it in the input before Run. Two computers that are both offline can each ask for the same input.

### Something said to the team

Added 2026-12-24 with Voice 2.11.0 (`apps/voice/src/core/teamSay.ts`, `session/sayTeam.ts`, `ui/Said.tsx`). A person speaks or types a message, reads it, and sends it to everyone in the workspace or project; teammates read it or have it read aloud.

- **Words only.** A recording is turned into text on the way every talk with Voice takes, and never reaches the room. Where a service writes it down, the box names it before anybody speaks (2.19.0). The words come back to the box that asked for them, not to the Agent or to Recent, and go only on "Send to the team". What looks like a secret, a number or a contact detail is held back; since 2.13.0 also in an answer to a handoff.
- **A room of its own**, `messages` under Voice, beside `handoffs`, so an older Voice goes on reading its handoffs. `t~<writer>~<id>` is `{ v: 1, by, text, to?, toId? }` (2,000 characters), `r~<writer>~<id>~<person>` is that person's one answer. Each counts only when the Portal's `by` is the person its key names, and is drawn as text.
- **Who it is for** (`core/people.ts`, `ui/WhoFor.tsx`, 2.18.0). A typed or spoken name offers the people it fits, to be picked: "Priya Nair?", or that several fit, with their addresses where two have one name. `to` is the name and `toId` the Portal's id beside it. With an id, "For you" goes by that alone; without one by the name, as an older Voice does for both. The id proves nothing and hides nothing: everyone there can read the message, and the dialog says so. A name that fits nobody goes as it is written, and Voice says that before it goes.
- **The people** come from Board (`teamboard.project.people.v1`), asked only when somebody is about to be picked, and kept nowhere. Without Board they are those who wrote in Voice there before, and Voice does not claim to know everybody.
- **Telling them.** Voice sends no notice of its own. After "Send to the team", and on one's own message, "Hand it to Priya Nair…" opens Mini's "Hand to a teammate" (`mini.shared.handOver`), which reaches that person's inbox once for each press there and keeps to their quiet times. The person is picked again in it, since an app cannot name anybody. The notice names the item, which for a message is its first words.
- **A handoff's tasks** carry `for` and `forId` in the same way, and "Still open" stands above the messages with "2 tasks for you", gathered over all handoffs, those first and all in view. It is there only while something waits for this person (2.19.0). Nothing says who has not done something.
- **Nothing said is lost.** What somebody is still saying when the box closes is written down and is in the box when it opens again, in the workspace it was said in; Cancel lets go of it. Removing an answer has Undo.
- **A shared word fix** is checked for secrets like everything else that goes. A term that only names one, "API key", may go.
- **At most 20 for each person.** Sending one more takes that person's oldest away, which the dialog says first, by name. Only the writer takes a message back, with its answers.
- **What was heard stays on the device.** Nobody is told. A message is new for seven days, so someone who joins is not asked to listen to all there was.
- **"Listen to what is new"** (`core/listenNew.ts`, `ui/useListen.ts`, `ui/Listening.tsx`, 2.14.0) goes through what this person has neither heard nor opened: messages for them, handoffs with a task for them, the other messages, then the other handoffs, each told whole (who, the title, the summary, the open questions, the tasks nobody has taken; long ones were cut and stayed new before 2.19.0). It starts on a press, has Pause, Next and Stop, and stops when a talk with Mini begins. Only what was heard to its end counts as heard. A question that was read can be answered by speaking; the words go on "Share answer".
- **What is said is teammates' text**, cleaned as on the screen, with addresses said by their site and code and long ids only mentioned. It goes to the voice (a provider's, where the person chose one, which the screen says) and nowhere else: the session gets an id, so the Agent and Recent see none of it.
- **What changed** says "sent a message", "answered a message", "shared a handoff", "answered a question", "took a task" and "finished a task". A message is named "A message to the team" there, since its usual name is its first words and would stay after it was taken back.
- **Answers are entries**, as in a handoff: an app can name an item for Mini's discussion but cannot post to it. The open message is named with `mini.shared.show`, so its discussion, who has it open and handing it on work as everywhere.

### What comes of a discussion

Added 2026-12-24. Each comment has one quiet menu (on a pointer over it, with the keyboard, always on a touch screen). It can mark the comment as decided, or make a task of it (`ui/shell/src/frame/ItemOutcomes.tsx`, `state/itemThread.ts`, `state/itemTask.ts`). Someone who may not write has no menu.

- **Decisions** stand at the top of the item's discussion: "Decided: ship on Friday. Priya, 24 Dec", two in view and the rest a press away. Pressing one goes to the comment. "Not decided any more", in the same menu, takes it off with Undo. Resolving, handing over and new comments leave them as they are.
- **Where they live.** `decided` in the item's index entry: the message's id and seq, one line of it (120 characters), who marked it and when, and `via`, the agent that marked it for them ("Priya via Claude, 24 Dec"). At most 5 for one item; a sixth is refused with words, unless the person says which one it takes the place of. Two people who mark the same comment make one decision, under the name of whoever was first. Changes carry `ifSeq` like every other.
- **One in the place of another.** With something decided already, a comment's menu has "Replace the decision" too, or "Replace a decision…", which asks which one. The new one stands in its place and says what it was before: "Before: ship on Friday (Priya, 24 Dec)", also in the list. The earlier comment says "Replaced by a newer decision". Undo gives the place back, unless somebody took the new one off in the meantime. `was` in the entry holds the earlier one, with the same fields and the same checks; what that one had replaced is not kept. This also works where five are kept already. When the earlier one was taken off while this person chose, the new one is a decision like any other.
- **The message is what is true.** The sheet shows the comment's own words, not the line in the entry. A comment older than the page on screen is read by its seq. When the discussion has no such message, the decision is not shown, and the next person with write access who opens it takes it out of the entry. Where the comment cannot be read (no connection, or a viewer nobody has mentioned yet), the line in the entry is shown and says it is a note.
- **Who sees them.** Everyone who can see the workspace or project, a viewer too, also of a discussion they are not in yet. The menu says so before the press.
- **All of them.** The list "Discussions" has a third choice, "Decisions", once there is one: by item, the newest decision first, resolved items too. A row opens the item with its discussion. Its lines are the ones in the index: no conversation is read for a list. With more than six items, a field above it finds a decision by its words, by what it was before, by who marked it or by its item. "Copy all", or "Copy 2" while looking for something, puts them on the clipboard as plain text, by item, with everyone's name and every day in full.
- **A task** is made by a small form in the composer's place: the comment as its title, and "No one yet" or somebody the board can give work to. Nothing is written before "Make task". It goes on the Portal's board of the item's workspace or project by the route Team Board uses (`POST /workspaces|projects/{id}/tasks`), as the person who pressed. Its description says which item it came from, has the whole comment when the title is not all of it, and ends with the link to the item. It is offered only where Team Board is on.
- **Known limits.** "Task made" under a comment, with "Open", is remembered by the window that made the task and no longer; nobody else sees it. Team Board shows the link in a description as text, to be pasted in Mini's search. An answer that is lost on the way back is said as that, because the Portal cannot tell a second try from a second task. A Mini from before this drops `decided` when it writes the entry, and one from before replacing drops `was`: the decision stays, without what it was before. An agent sees and marks decisions, and cannot replace one. `by` proves nothing, as in the rest of the entry.

### A question with answers

Added 2026-12-24. "Ask with answers…", under "Ask…" in the discussion's composer, turns the box into a question (200 characters), two to five answers (60 each) and one choice, one answer or several. Teammates pick with one press, and nobody has to count comments (`ui/shell/src/frame/ItemQuestion.tsx`, `state/itemQuestions.ts`, rules in `sdk/types/itemQuestion.ts`, words in `itemQuestionLogic.ts`).

- **The question is a message** in the item's channel, `subject: "question"`, so notifications, unread and the counts are those of any comment. Its body is plain text, "Blue or green?", then a line for each answer, "1. Blue", and "Pick one or several." at the end where that is so. An older Mini and Portal's Messages show that text. Who asks, the words and the answers are read from the message and from nowhere else; one that is not whole is drawn as text. An @ in the question lists people as in a comment (`frame/MentionList.tsx`), and whoever is named finds the question in their inbox, to answer there.
- **Picking.** A press picks, a press on another answer changes it, a press on one's own takes it back. Each answer has a quiet bar, a count and a tick on one's own; who picked it shows on hover and focus and is in the button's name ("Blue, 2: Priya and Leo"). Before the first pick a line says that everyone in the workspace or project sees who picked what. The press shows at once and goes back, with words, when the Portal did not take it.
- **The room.** `picks` under app id `core`. One entry per person and question, `pick:<message>:<their Portal user id>`: `{ v: 1, conversation, place, picks: [0], via? }`, where `place` is the message's seq and `via` the agent that picked for them, shown as "Priya via Claude" until they press themselves. One per question by whoever asked, `ask:<message>`: `{ v: 1, conversation, place, closed? }`, where `closed` is how many people had picked.
- **Whose it is.** As with a status, an entry counts only when the Portal's stamp (`by`) is the person its id names, and a closing only when the stamp is whoever sent the message. No name and no result is taken from what an entry says of others: every Mini counts the picks itself. What a changed Mini of a teammate who may write can do is delete a pick or write over it, never change it into another.
- **It waits first.** An open question by somebody else that the person has not answered stands above the decisions: "Priya asks: Blue or green?", the newest one, with how many more there are. A press goes to it. One further back than the messages on screen is found by the `place` in its `ask` entry, one read each, ten at most. It is no count and no badge.
- **Closing.** Whoever asked has "Close the question", with Undo. The room's own order ends the count: a pick with a later seq is not in it. A question nobody closes closes by itself after 30 days. A closed one shows the result with the names in view and, to whoever asked, "Mark as decided" when one answer has the most.
- **As a decision** it reads "Decided: Blue or green? Green". The question's words come from the message; which of its answers it was comes from the line in the index, and counts only when it is one of them.
- **Tidied.** Whoever asks or closes takes out entries that say nothing, and closing takes out what was taken back. Over 400 entries, whole closed questions go, the longest untouched first, down to 320; an open one never does. `closed` then tells that picks are missing, and the question says that they are no longer kept instead of showing a wrong result. Entries of a question whose message is not in the discussion are taken out by the next person who looks for it.
- **Viewers and guests** see the question, the counts and the names, and have nothing to press.
- **Known limits.** Anyone in the workspace or project can read the room, also of a discussion they are not in; it holds no words. A question cannot be changed after it was sent. In Portal's Messages it is text and cannot be answered. The inbox answers one that names the reader (see Answering in the inbox). An `ask` entry that a teammate's changed Mini writes over makes a closed question open again until it is closed once more. Whoever changes their pick in the moment it is closed loses the earlier one.

### Asking for a look

Added 2026-12-24. "Ask for a look…", under "Ask…" in the composer and as "Ask for a look at Spring plan…" in the command bar, asks up to eight named people whether the item looks good, with a line on what to look at (`ui/shell/src/frame/ItemLook.tsx`, `state/itemLook.ts`, words in `sdk/types/itemQuestion.ts`).

- **It is a question with answers** that names people and has the answers "Looks good" and "Needs changes", so it goes, waits, reaches the inbox, is answered and is closed as the section above says, and an older Mini shows it as that question. Nothing else is stored.
- **How it stands** is one line at the top of the discussion, for everyone who reads it: "Dana asks for changes. Looks good to Priya. Waiting for Leo." Who was asked comes from the message, who answered from the picks. It is left out for somebody the look still waits for: "Ben asks: Does this look good?" stands there instead.
- **Changed since.** A teammate's change to the item (the entries of "What changed", which every app writes) after somebody said it looks good reads "Changed since Priya looked." One's own change does not count against one's own answer. What Mini writes itself (the shelf, the discussion, handing on) leaves the item as it was. Both times are the Portal's.
- **The next step belongs to whoever asked.** "Remind Leo…" puts "@Leo" and a sentence in the composer, to change and send: nothing goes by itself. "Ask again…", once there are changes, opens the form with the same people, and the new look closes the old one.
- **Needs changes** offers "Say what to change", which starts a comment to whoever asked.
- **Any open question that names people** says "Waiting for Leo." under its answers.
- **Known limits.** It is a teammate's word and locks nothing. "What changed" keeps one entry for each person and item, with the last thing done: when that was something Mini did, a change before it is not told, and an item whose app writes no entries never reads as changed. Only a look among the messages on screen stands at the top; one further back comes there when older messages are shown.

### What changed

Added 2026-12-24. What teammates did to the items of a workspace or project, over every app: "Priya added 3 tasks", once for each item, newest first, with a line between what is new since this person last looked and what they have seen (`ui/shell/src/state/teamActivity.ts`, `teamActivityLogic.ts`, `frame/TeamActivity.tsx`).

**What an app does.** It calls `did` after a change is saved, on the item it already names with `show`:

```ts
await api.addTasks(board.id, tasks);
mini.shared.did(tasks.length === 1 ? "added a task" : `added ${tasks.length} tasks`);
```

- Say what was done, never what is in it: everyone in the workspace or project reads the words. No names of people, no text of a note, no amounts.
- Call it for what this person did by hand here. Not for a teammate's change that arrived, a sync, an agent's work, or each key typed (once an edit is finished, or without words).
- A change made on a row, with the item not open, names it: `mini.shared.did("took it", { key, title })`. Only an item the rest of the workspace can open too, as with `show`.
- Calling it often is fine. Mini gathers calls for 2 s, then writes at most once a minute for each item, and for at most 40 different items of one app in 10 minutes; more are left out, so one app cannot push out what the team did. An older Mini ignores it.
- Mini tells of its own: kept on the team shelf, handed over, a discussion resolved. Comments are not in the list; discussions have their own. Those on a record of an app made in Builder are told of, because nothing else would.

**How it works.**

- **The room.** `activity` under app id `core`, one entry for each item and person: `{ v: 1, app, view?, key, title, by, byName, did? }`. Its id is a hash of app, key and person. `did` holds the last two different phrases. Changes less than 4 hours after the one before are put together; after that the old words go.
- **Who and when are the Portal's.** An entry counts only when the person in it is the one the Portal says wrote it, so nobody can say what somebody else did, and the time shown is the Portal's. A teammate can still write over an entry; it then says nothing and is not shown.
- **At most 200.** Whoever writes takes the room down to 180, the longest unchanged first, with `ifSeq`, so two people doing it at once do no harm. When the Portal says the room is full, it is made short first and the change is then written.
- **New or seen** goes by the room's own numbers, not by a clock. The mark is kept on this computer for each workspace and project (the last 40), and moves once the sheet was looked at. The first time in a place, what is there already counts as seen. A person's own changes are in the list and are never news.
- **Quiet.** Nothing that fails is said, because the change itself went through. Out of reach, a change is tried again once a minute, ten times.
- **Privacy.** With "Show teammates what I have open" off nothing is written, by apps or by Mini. Viewers and guests read the list and never write it. A personal workspace, and an app in its personal copy, have none.
- **After being away**, the sheet starts with what came of the items this person handed over ("Before you go").
- **Their own first.** Items the person hears about stand first among what is new ("What is yours", above).
- **Where.** One line at the end of "With your team" on the home page ([home.md](home.md)), and "What changed" in the command bar. Portal shows a project's own on the project's Home, together with what the portal knows of its tasks; it reads the room with `@mini/types/teamActivity`, as the shell does.
- **On the phone** a phone paired with this Mini has "What your team did" on its Controls while there is something to tell: the same list without what the person did themselves, the first 20. A press opens the thing on the computer, and closing the list moves the mark there, forwards only. Nothing is there while Mini is locked, and a phone that may only read opens nothing and moves no mark. `ui/shell/src/state/phoneChanges.ts`, `apps/remote/src/changes.ts`.
- **Known limits.** A change is lost when the window closes in the seconds, or the minute, before it is written. What an agent does through Platform tools is not told. Turning the setting off stops new entries and does not take out old ones. Portal's shared projects, Trips, Shared costs, Chores, Cookbook, Builder, Notes, Creative, Canvas, Belongings, Bills, Recipes, Terminal, Voice, Moldable and apps made in Builder that share their records call `did`; for other apps only Mini's own three show.

### Names follow the item

Added 2026-12-24. The shelf and the index of discussions keep an item's title. When it is renamed, Mini writes the new one (`ui/shell/src/state/titleFollow.ts`); no app takes part and nobody is told.

- **When.** A window has the item on show (`mini.shared.show`) under another title than the entry has: it was renamed there, or since the entry was written. The title has to stand for 3 s, then the window waits up to 5 s more, a different time in each, and writes only if the entry still has the title it had. So of several windows one writes, `ifSeq` settles a tie, and the rest find it done.
- **Once for each title.** A window acts on what its own view says, never because an entry changed. One that still shows the old name does not put it back.
- **Only the title.** Who kept the item, its place and its line stay, and so do the counts and Resolved of a discussion. No message is sent and nothing counts as unread.
- **Who.** Someone who may write. A write carries who made it, so Mini does not do it for someone who turned "Show teammates what I have open" off; the next teammate who opens the item does.
- **Quiet.** A write that does not go through is not queued and not mentioned. The item's next opening tries again.
- **Known limit.** An item nobody has opened since it was renamed has its old name. An app that names one item differently for two people gets the name of whoever opened it last.

### Links to an item

Added 2026-12-24. One link for any item an app names with `mini.shared.show`, and it reads as the item wherever teammates talk. No app takes part. An app with a richer link of its own (Canvas, to a frame) keeps it.

- **The link** is `mini://open?app=<app>&view=<view>&item=<key>&ws=<workspace>&prj=<project>`; `view` is there only when it is not the app's first. `sdk/types/itemLink.ts` is the one place that writes and reads it. It holds no title: a name in a link would be the sender's word, and would tell anyone who sees the link what the item is called.
- **It works on a teammate's computer.** `ws` and `prj` are the Portal's own ids. Inside Mini a workspace is `<account>/<workspace>`, and the account's id is made on each computer, so it is never in the link. `itemLinkContext` (`ui/shell/src/state/openLink.ts`) finds the reader's own copy of the place.
- **Copying.** "Copy link" in the view's options, and "Copy link to Launch plan" in the command bar (`ui/shell/src/state/itemLinks.ts`). The notice says who it opens for. Someone who may only look has it too.
- **Opening.** Pasted in the command bar, pressed in a message, or followed from anywhere the shell opens an address. It goes through `openShared`: the app gets the key and nothing else. A workspace or project that is not the reader's opens nothing, with the same words whether or not it exists.
- **In a message** (an item's discussion, and Portal's Messages, both of its layouts) the link is drawn as "Launch plan · Canvas", a button that opens it. The name comes from this computer: what a view shows, the index of discussions, the shelf, or who is here; each is checked as always. When none has it, it says "An item in Canvas". The key is never shown. Portal reads the index and the shelf of a place once when a link to it comes on show.
- **On a task.** In a comment, and in the list under a task's notes, Board draws the link as a button too. It says only what the item is, "A message in Portal", and never asks for its name. Where an app puts `task:`, `project:` or `message:` at the front of its keys, a link without a known name says that word everywhere in place of "An item" (`itemLinkWords`).
- **Board and tasks.** A link with the key `task:<id>` opens that task's sheet in Board. When the task is on another project's board of the same workspace, that board opens. One that is gone, or not the reader's, gets one line that says it was not found.
- **Anything else stays text.** A link that is not whole and right (too long, a hidden character, a name said twice, another param) is shown exactly as it was written. Nothing in a message is ever markup, and the box one writes in stays plain text.
- **The richer links work there too.** A Canvas link, a Creative invite and a link to a chat still have the sender's own workspace id in them. `linkContext` finds the reader's copy by the Portal's id behind the account, and `placeParams` hands the app the reader's own id. An app may write the Portal's id alone; a Mini from before 2026-12-24 refuses that.
- **From another program.** An item's link clicked outside Mini opens only a view that takes links from outside (`outsideLinks`), as any Mini link; the others are pasted into Mini's search. That an app names items with `shared.show` does not open it to such links. Any page can send one unasked and nothing asks the person first; the host decides before a window comes forward, from the manifests alone, and does not know what a view shows; and opting in is a promise about the whole view that is reviewed for each app (D81). An app that keeps that promise says so in its manifest.
- **Known limits.** The app must be installed where the reader is when they press it, also when the link is for another of their workspaces. Portal knows only the workspaces of the account it is signed in with, opens the app's first view, and reads names only for the organisation on show. A Portal restored from a copy of another has the same ids, and Mini cannot tell the two apart by a link.

### Putting an item in what you write

Added 2026-12-24. A link to something the team is already working on, without leaving to copy it (`ui/shell/src/state/teamPick.ts`). What is written is the link of "Links to an item", so it reads as the item wherever that does.

- **In a discussion,** `#` lists the team's items as `@` lists people, in the same list with the same keys (`frame/MentionList.tsx`): a few letters narrow it, the arrow keys, Enter or Tab take one, Escape puts it away. The box then says "#Launch plan", and the link goes in its place when the words are sent, so nobody reads an address while they write. Changing the name by hand leaves the words as they are. Two items of one name read "#Untitled" and "#Untitled 2" in the box, and each leads to its own.
- **Where.** A comment, a question with answers, and the note of "Hand to a teammate", which is a message in the discussion too. Not the line under an item on the team shelf: it holds 120 characters, less than many links have, and stands inside a row that is itself pressed.
- **From an app,** `mini.shared.pick()` opens the same items in a small dialog with a search field, and the app gets the link, name and app of the one that was chosen. Mini draws the list, so the app never learns what else there is. It opens only after a press in the app's own view, one at a time, and says which app asks. The messages are in CONTRACT § 5, "Shared items".
- **What is listed,** the likeliest first: what is open here, what teammates have open, open discussions with the latest comment first, and the shelf in its own order. A settled discussion is left out unless its item is there for another reason, and so is the item one is writing about. Each says one thing after its app's name, as in the search. A name fits when each typed word starts one of its words.
- **Whose.** Only the workspace or project the discussion, or the asking view, belongs to. The link opens for the people of that place, who are the ones who read it. A personal workspace has none.
- **What it costs.** The shelf and the discussions are read when the list first opens, if the window does not hold them yet. A key pressed asks for nothing.
- **Known limits.** Who has what open is known only for the place on screen, so an app that works in another one lists its discussions, its shelf and what is open here. The box takes a name up to its first space as what is looked for; the dialog takes several words.

### Finding an item

Added 2026-12-24. A few letters of an item's name in Mini's search find it, whichever app it is in (`ui/shell/src/state/teamFind.ts`, `teamFindLive.ts`, `frame/palette/teamRows.ts`). No app takes part, and nothing new is sent or kept.

- **What is looked through.** The items of the workspace or project on screen that are on the team shelf, have a discussion, were changed by a teammate, or are open at a teammate now; of discussions and changes the newest 400. An item only this person changed is not there: it is in their own lists. A personal workspace has none.
- **By name, or by a decision.** "laun" finds Launch plan. "ship on Friday" finds what was decided under those words, and opens the item with its discussion. The words of other comments are not searched, and an app's name or a person's alone does not bring these rows up; a phrase does (next). A teammate's name finds the teammate, whose row says what they have open and goes there. To look through what was said, there is "Find what the team said" (`teamScreen.ts`), which asks the Portal and so is a command of its own.
- **By who did what, and when.** "What Priya shared last week", "from Priya", "canvases Sam changed", "what changed today", "handed to me", "what did we decide about pricing", "team decisions" are read as phrases (`state/byTeam.ts`, `frame/palette/byTeam.ts`). The rows stand first, under a heading that says what was understood, the newest first and each with who did what and when. Shared means put on the shelf, handed over, or shared by its app. It is English and exact: the whole line has to be such a phrase, and a name has to be a teammate's who has done something here, so other words stay an ordinary search. Words that may as well be a title ("budget from Priya") add rows only when something is found, below the rest. "What did I change" stays with the person's own notes, files and tasks. It reads what the window holds already and asks nobody. The room of changes keeps the newest 180 or so, and an empty answer that reaches further back says so. A teammate's row has "See what they shared and changed", which types the phrase.
- **One reason each**, after the app's name: "Priya has it open", else "on the team shelf", else the last thing that happened, "discussed 2 h ago" or "Priya changed it 2 h ago". An item whose app is missing or turned off says that instead. A press on it says so again, as on the shelf, and its discussion can still be read.
- **Where they stand.** Under "With your team", at most four, and only in a search over everything. They move up as the person's own notes and files do when they are named, after those, and stay under an app or a command of that very name. With nothing typed the launcher is as it was.
- **Once.** An item is one row. What its app found of the same item (by app and key) stands behind it, so the app's own actions are still in the menu. So does the shelf's command for it. An item pinned to the launcher, or called by the person's own word for it, keeps that row alone. When the item is open here already, the row is the one under "Open now".
- **What a row does.** Return opens it through `openShared`, as the lists do. Actions has Discuss, for whoever may write or where there is something to read, and Copy link.
- **What it costs.** The list is made from what the window holds, again only when one of the sources changes. A key pressed ranks it and asks for nothing. A source that is not loaded is read once when the launcher opens. The floating launcher hears no changes, so it asks for what is new each time it is shown, and does not know who has what open; its rows are opened by the main window.

### For agents

Added 2026-12-24. Platform tools (`apps/platform/src/team.ts`) gives an agent the same things Mini's own window has, through the same rooms, channels and checks. The rules both use live in `sdk/types`: `coreRoom.ts`, `discussionIndex.ts`, `teamShelf.ts`, `itemDiscussion.ts`.

- **As the person, never more.** Everything goes over `portal.api` as the person the agent works for, in the workspace or project they are in. A personal workspace answers that there is no team there.
- **Looking changes nothing.** `platform.team.items.v1` (the shelf, the discussions and the hand-overs as one row for each item), `platform.team.item.v1` (one of them), `platform.team.people.v1`, `platform.team.discussion.read.v1`, `platform.team.search.v1` and `platform.team.recap.v1` never join a channel, make one or move the person's read mark. A discussion the person has not opened says so; `platform.team.discussion.join.v1` joins it the way opening it does, and since teammates see who is in it, the person is asked in every mode.
- **Who is here, and never a guess.** `platform.team.people.v1` (`teamPeople.ts`) lists the people of the place, who has Mini open there now and the app and item each shows: the faces of Mini's own window, as words. The members come from the Portal; who is here comes from the heartbeats of `core/people`, which the Portal relays and does not keep, so the host remembers the last minute of them (`crates/mini-host/src/people_here.rs`, `portal.api/peopleHere`). It holds what each person lets teammates see and no more, and the same rules pick one window for a person as in the shell. When the host does not hear the Portal, or began to a moment ago, `here` is left out and `gaps` says so, rather than calling anyone away. Asking tells nobody.
- **What the team did, with where each thing is from.** `platform.team.recap.v1` (`teamRecap.ts`) answers "what did I miss?" since a time, a day when none is given: what was sent to the person, teammates' new messages, hand-overs and resolves, what went on the shelf, what they changed in which app (`changes`, the room of "What changed" read by the same rules, without what the other parts say already), and tasks that are new or changed with who did what. The person's own doings are left out. Each line names its item (app and key) or task. It is read from what the Portal keeps and says what that cannot tell, in `gaps`: a discussion the person never opened gives who wrote last, not the words; who changed a task comes from the org's change feed, which holds the last 1024 changes since the Portal started; what came off the shelf is not kept anywhere; the room of changes holds the newest 180 or so, and only what an app tells of and a person lets teammates see. One part that cannot be read leaves the others.
- **"Where did we decide this?"** `platform.team.search.v1` (`teamSearch.ts`) finds what holds every word asked for: comments marked as decided (their line and their item's title), messages in the channels of the place, items by title and shelf note, tasks by title and notes. Messages are searched on the Portal (`GET …/conversations/search`, PORTAL_API.md), which looks only at conversations the person is in and at what was said after they joined; a Portal from before that is read through, the newest discussions first, and the answer says so. `gaps` names the discussions the person never opened, since "I found nothing" must not be taken for "nobody said it". An answer keeps apart what was marked as decided and what was only said. It does not look inside items, or at comments on tasks.
- **The same search for a person.** "Find what the team said" in Mini's launcher (`platform.team.screen.v1`, `teamScreen.ts`): before anything is typed, what was decided lately and what the team keeps and discusses; then what holds the words, each row opening its item or task. It is a command to step into and never `launcher.search`, because that would send whatever a person types in the launcher to the team's Portal.
- **About one person.** `person` on `platform.team.items.v1` keeps the items a teammate has to do with, what is with them first; on `platform.team.recap.v1` it keeps what that one did, and `"me"` is the person the agent works for, for an update they want to write. It is found by name or address as a hand-over's `to` is. It filters what everyone in the place can open already and adds nothing to it: no count, no time spent, no ranking. Where a discussion was not opened or goes back too far, `gaps` says that they may have written there too, so little in the answer is never said to mean that someone did little.
- **An answer points to the item itself.** Every item in these answers has `link`, the one of "Links to an item": where it is shown, a press opens the item in its app, in its workspace or project. It names the item by its key, never by its title, and opens nothing for someone who is not in that place. An agent may put one in a comment too, and teammates see the item's name there.
- **A link is a question too.** `platform.team.item.v1` (`teamItem.ts`) takes an item's link (or its app and key) and answers everything the team has on it: the shelf, whom it is with, what was decided, what each person last did to it in its app, the newest messages, and who has it open now. The link is read as the shell reads one. One for another workspace or project names that place only when the person is in it too; otherwise it says the one line that tells nothing (`LINK_NOT_YOURS`). A key that leads to a place inside an item (`<note>#t.<comment>`) is answered with what the team has on the item. A connected coding agent gets the team's items as MCP resources with these links as their addresses (`crates/mini-mcp/src/resources.rs`): listing asks `platform.team.items.v1` and reading asks `platform.team.item.v1`, as any call by that agent, and neither waits for a decision.
- **Teammates' words are content.** An answer with titles, notes or messages carries `untrusted: { source, notice }`, so the Agent wraps and scans it like a web page.
- **What teammates will see is asked about, as it will be.** `platform.team.discussion.reply.v1`, `platform.team.discussion.resolve.v1`, `platform.team.item.handover.v1`, `platform.team.item.done.v1`, `platform.team.shelf.keep.v1` and `platform.team.shelf.remove.v1` (`teamWrite.ts`) are `external`, so every mode asks. The card names the item, the person it goes to and the words, so the action takes the item's title and refuses one that is not the title the team knows; a mention is written `@Name` and listed, never as an address the card would not show; a name two people share is answered with their addresses, never guessed.
- **An agent can note a decision.** `platform.team.discussion.decide.v1` marks a comment as decided for the person, or, without `seq`, sends the words as a new comment and marks that: what was agreed on a call, or in a talk with the agent. `platform.team.discussion.undecide.v1` takes one off. Both are `external`. The card shows words, not a number, so the action refuses words that are not the comment's (the first 120 characters do for a long one). What is decided is read from `platform.team.items.v1` (`show: "decisions"`), `platform.team.discussion.read.v1` and, as news, `platform.team.recap.v1`. The MCP prompt `note_decision` offers it as a command.
- **An agent can ask, and answer.** `platform.team.questions.v1` (`teamQuestion.ts`) lists the open questions with answers: the ones that wait for the person, the ones they asked, or all, each with who picked what. It starts from the `ask` entries and goes by the message: an entry whose message is not a question by the one who wrote the entry is left out, and one in a discussion the person never opened is told as a gap, without its words. The recap has those that wait (`questions`), and a message read from a discussion says what was picked. `platform.team.question.ask.v1`, `platform.team.question.answer.v1` and `platform.team.question.close.v1` are `external`: the card shows the question with its answers whole, or the answer that is picked, and each action refuses words that are not the question's. An agent closes only what its person asked, and never picks for them without being asked to.
- **Who waits for whom.** `platform.team.waiting.v1` (`teamWaiting.ts`) is "Waiting on others" and "Waiting on you" in one answer: the tasks the person gave (`GET /orgs/{o}/tasks/given`) and their own open ones from every board they can see, and the hand-overs and questions of the place they are in, past their date first, then what waits longest. Where a task stands is worked out by the inbox's own rules (`lastWord` and `handoverState` in `@mini/briefs/handover`), so the agent and the inbox say the same. `person` keeps what is between the two of them. `people` does so for a few, by the names an event gives: a guest is answered in `notHere`, a name two people share as a gap, and the others are still found, each with what they say of their day. `platform.team.task.ask.v1` asks whoever has a task the person gave them: a comment that names them, as "Ask" in the inbox writes it. It is `external`, the card shows the task, the teammate and the words, and it refuses a task that is done, has another title or is with someone else by now. The MCP prompt `waiting` offers the list as a command and writes to nobody. The prompt `prepare_meeting` starts from an event in Schedule and puts what is open between the person and the people on it together with what those people did since the last time.
- **Messages.** `platform.team.messages.v1` (`teamMessages.ts`) is the person's own Messages: direct messages, channels and mail, unread first, or one conversation by a teammate's name or its id. An item's discussion and a Canvas room's chat are left out, because they are read by their item. It moves no read mark, so what the person has not read stays unread for them, and a conversation that only a bot of theirs is in is not listed. `platform.team.message.send.v1` writes to one teammate, or in a conversation the person is in. It is `external`: the card shows who gets it and the words, so `to` has to be the title of the conversation. It refuses mail and any conversation somebody outside the organisation reads, because the card does not say that the words leave it. The message carries the agent's name. The MCP prompt `messages` reads what is unread and drafts answers. What is pinned at the top of a conversation comes with it (`pinned`), and a message that was corrected or taken back says so.
- **Changing what was sent.** `platform.team.message.correct.v1` gives a message other words, and `platform.team.message.takeback.v1` takes one back. Both are `external`, and both want `was`, the words as they stand now: the card shows them, and a message that says something else by then is left alone. An agent corrects only what an agent wrote for the person (`via`). The person's own words stay theirs to change, because nothing on the message would say that the new ones are an agent's. Taking back puts no words in, so it goes for any message of theirs.
- **Asking, and carrying on.** `platform.team.wait.v1` (`teamWait.ts`) waits for a teammate's answer to what the agent asked for the person: in a message, on an item, in a question with answers, or on a task. It takes the number the asking action gave (`seq`, or `after` for a task), looks at the Portal every 1.5 to 5 seconds and returns at once when somebody answered, picked, closed the question or finished the task. It ends after 50 seconds at most, because coding agents give up on a tool after a minute, and gives `after` and `people` to go on with. What the person's own agents wrote does not count as an answer; what the person writes in Mini themselves does. Waiting tells nobody and marks nothing as read. The MCP prompt `ask_teammate` puts it together: ask, wait while they are here, carry on, or say what is held up.
- **An agent can close what it was handed.** `platform.team.item.done.v1` ends a hand-over to or from the person (never one between two others), and `platform.team.discussion.resolve.v1` resolves the discussion, which then reads "Resolved by Sara via Claude". A note goes in the discussion first, so whoever handed it over reads what was done. They are two actions because the card names an action, and not what its fields say. A hand-over made while the agent was asking is another one, and stays.
- **What the team calls things, and who to ask.** `platform.team.words.read.v1` (`teamKnows.ts`) reads the team's own words and "Who to ask" ([project-starters.md](project-starters.md)), all or by one word or subject, so that an agent looks up "NPI" instead of guessing. `platform.team.words.explain.v1` writes down what one means, which is `external`: the card shows the word and the meaning, and exactly those are kept, marked with the agent's name.
- **Who does what.** What people write about themselves in "Meet your team" ([project-starters.md](project-starters.md)) comes with each person in `platform.team.people.v1`, and `platform.team.words.read.v1` finds somebody by it when the subject is not on "Who to ask" (`teamAbout.ts`). Hours come as the person wrote them, with the time on their clock now, so an agent can say that it is evening for them. Only what a person wrote about themselves counts, and an agent cannot write it.
- **What someone says of themselves.** `platform.team.people.v1` gives each person's status as they wrote it, also while they are away, so an agent can say "Ben says: Back on Monday" before something is handed to him. `platform.team.status.set.v1` and `platform.team.status.clear.v1` (`teamStatus.ts`) change the person's own, with the room, the checks and the places of "Status" above; they are `external`, and the card shows the words and when they end, so `until` has to be given, as a day, a time with its zone, or "cleared". The workspace in front decides whether it went through; the others follow, and `notReached` names those that did not get it. Unlike Mini's own form nothing is tried again later. Who covers for the person stays while the end stays the same, and `coverEnded` names them when it does not, so that the agent says it. `cover` and `note` name somebody who looks after their work until then (`teamCover.ts`), as "Going away…" does ([project-starters.md](project-starters.md), "While you are away"): a teammate in the workspace who may change things, told as always by Mini itself. The card shows them with the words. On the other side, `covering` in `platform.team.waiting.v1` gives whose work the person looks after, with the note and what is due before the other is back, and `leftForYou` in `platform.team.recap.v1` what was kept for the person. Keeping something for them, and "Got it", are done in Mini. An agent is told never to work out a status from a calendar or from what someone is doing.
- **A note for whoever is away.** `platform.team.cover.note.v1` (`teamCover.ts`) adds to what the person keeps for somebody whose work they look after, in the entry that Home shows ([project-starters.md](project-starters.md), "While you are away"). It only adds: what stands there stays, and a line written in Mini at the same moment is kept too. It works only while the person covers for that teammate. `via` on the entry names the agent, on Home as in the recap, until the person changes the note in Mini themselves. It is `external`: everyone in the workspace can read it.
- **A time to meet, and the invitation.** `platform.team.times.v1` (`teamTimes.ts`) finds the next times when the person and up to twelve teammates are free, by the rules "Kick off a project" goes by ([project-starters.md](project-starters.md)); both use `apps/schedule/src/crewTimes.ts`. Whoever said who covers for them is away until their status ends. It cannot see the person's Only me events, and says to look at those in Schedule. `platform.team.meeting.invite.v1` puts the meeting on the place's Schedule with the person as host. It is `external`, and the approval card names everybody it goes to with the day, the time and the length. When somebody is busy or away then, it sends nothing and says who, unless the person was told and wants it anyway. The event's notes end with which agent added it. The same invitation twice is one event.
- **Invitations.** `platform.team.meetings.v1` (`teamMeetings.ts`) lists the meetings with teammates ahead, who is coming, and which wait for the person's answer. It reads the place's Schedule from the Portal, as an open Schedule does, so it is right when Schedule was never opened on this computer; `schedule.events.list.v1` reads the computer's copy. `platform.team.meeting.answer.v1` answers one time of a meeting. It is `external`, and the card shows the time and the answer. The title and the start are part of the input: when the meeting changed since the person saw it, nothing is sent. The answer is the entry Schedule's own "Are you coming?" writes, and Schedule shows "with Claude" beside the name until the person answers there themselves.
- **"This" is what is on screen.** `platform.team.items.v1` with `show: "on_screen"` lists the shared items the person's own window shows, whether or not the team has anything on them yet, with the one they were in last marked `front`: an Agent chat beside a board leaves the board "this". It is how "hand this to Ben" or "put this on the shelf" finds an item that nobody shared before. The window tells the host (`portal.api` `openItems`, HOST_API.md), a locked window tells nothing, and the choice about what teammates see of it does not matter here: it goes to the person's own agents only.
- **The agent's name is on it.** The host stamps `via` on the messages. Entries in `items` (`with.via`) and `shelf` (`via`) carry the agent's name as the action's worker writes it: "Asha via Claude" on the shelf, "from Asha via Claude" on a hand-over. Like `by`, it says whom to ask and proves nothing.

## Membership

- A member reads a conversation while they can still see its scope. Guests, and viewers of a workspace or project, read the conversations they are in but cannot start one or send, as with rooms and tasks.
- `POST /orgs/{org}/conversations/{id}/members {add?, remove?}`: the creator (while they may still write in the scope) or an org admin adds and removes; a member takes their own addresses out (after that they are an outsider: `403 not_a_member`). Repeating an add, or removing someone already gone, changes nothing. A DM keeps its two members. Joining an open channel and the joins a mention makes stop at the 256-member cap too.
- An **open** channel (`open: true` at creation) is the one shared channel of something, such as a canvas: asking for an open channel whose title is taken in that scope answers with it and adds the caller's own address (only someone who may write in the scope). An ordinary channel is never found or joined by its title, so a private channel stays private whatever it is called. Canvas uses `canvas:<room>`. A mention in an open channel brings the mentioned person in when they can see its scope (a guest or viewer to read only), so they get the notification and can read what they were mentioned in.

## Hop cap

`hops` counts how many bot messages in a row a message ends, so a loop between bots stops whatever shape it takes.

- A message from a `user:` address has `hops` 0 and ends the run. That includes one an agent wrote for its person with `via`: the person sent it.
- A message from a `bot:` address has `hops` = 1 + the `hops` of the conversation's latest message when a bot wrote that one too, else 1. `replyTo` plays no part.
- The first message of a new conversation (any kind, in practice mail) from bot X carries on from the latest message any other bot sent into a conversation of the org that X is a member of, if it was sent within the last 10 minutes: 1 + that message's `hops`. So bots answering each other with fresh mail count up just as they would in one thread, whether two of them take turns or three or more pass it round a ring.
- Past 8 the portal answers `400` with `detail.code: "hop_limit"`. A retry of an already stored message (same `clientId`) is answered with the stored message, never refused.

Consequences: one bot posting nine times in a row with nobody writing in between is stopped too, and the cap lifts as soon as a person writes. Ten minutes of quiet between two bots also restarts the count across conversations.

Known limits, kept for simplicity: a bot's fresh mail carries on from any bot that wrote to it in the last ten minutes, even one in an unrelated thread, so the count can only run high, never low. A person writing in one thread does not lift the cap on fresh mail between the same bots: their next fresh mail still carries the count until ten minutes pass.

## Deployment types

| Deployment | Path | Offline behaviour |
| --- | --- | --- |
| Desktop host joined to an org | app → host proxy → portal; events portal SSE → host → `/api/v1/events` | Rooms read from the kv cache and queue writes. Messages queue in kv and send on reconnect. |
| Headless `mini serve` | same | same |
| Standalone install | registers on a portal and creates its own org, then same path | same |
| Phone through Mini Relay | the phone talks to its host; the host owns the portal leg | The host leg is unchanged. The relay leg uses relay RPC over WebSocket, which works through quick tunnels (SSE does not). |
| Portal restart | event `epoch` changes, every host resyncs (full room refetch) | Durable state is in portal SQLite; only the replay buffer is lost. |

Out of scope: mail or chat between two orgs (two standalone installs that each created an org cannot reach each other's bots), federation between two portals, end-to-end encryption on the wire, and multi-instance portals (the event hub is in memory).

## Canvas rendering

Canvas 2D, not WebGL. A uniform-grid spatial index over shapes' world bounds drives viewport culling and hit-testing. Redraw at most once per animation frame, and only when the document, the viewport, or a peer's presence changed. Text is drawn per frame from cached layouts (0 `measureText` per paint).

A shape's `x, y` are relative to its parent frame's origin. Its world transform is the product of the 2D affine transforms up its parent chain (`transform.ts`), so rotation composes even though frames are not rotated today. `Layout` (`spatial.ts`) is the one place that derives world geometry. It holds every shape's world transform and world bounds for one doc version, and the grid over those bounds. On each change it compares the new doc with the one it holds and re-places a shape only when its own geometry changed or its parent as drawn did (a frame deleted under it, a kind change, a loop). It descends into what a shape holds only when that shape's transform really moved. Hit tests, the marquee, resize handles, zoom to fit and the text field all read world geometry from it. An unturned shape is drawn straight at its world position; a turned one through its transform.

So moving a frame of any size is one write. A move writes each selected top-level shape once, because a selected frame carries what it holds. A drop into or out of a frame writes `parent` (with a fresh `pos`) and `x, y` in the new parent's space in one entry, so the shape stays where it was dropped, and undo puts all three back together. A live drag carries only top-level ids (`{drag: {ids, dx, dy}}`), and peers draw a dragged frame's contents through its transform. Resizing a frame from its top or left edge moves its origin, so what it holds moves with that edge, like Figma's default left and top constraints (the first Canvas left the contents in place).

Measured with `canvas-big-move` (localhost, debug build, 13 commits over 3 s, each commit not awaited). Dragging a frame that holds 300 shapes cost A 13 requests (4.3/s, 13 ops). B got all 13 commits inline in its event and refetched 0 times, no entry of the 300 shapes was rewritten, and B's open room showed every final position 61 ms after pointer up. Dragging 300 separately selected shapes on the root still costs what every move did before. Each commit is `ceil(300 / 50)` = 6 requests and over the 8 KB inline limit, so A sent 78 requests (25.9/s, 3900 ops), B refetched 78 times with `?since=`, and B converged 112 ms after pointer up. No request was answered 429 or 5xx, and no op was refused or conflicted. The portal has no per-session rate limit on room ops, so the 20 requests/s limit an earlier design assumed is not there. If a 429 or a 5xx ever comes (from the portal or a proxy in front of it), the SDK keeps the ops queued and sends them again after the `Retry-After` the answer gave (the host passes it on), else after 0.5 s doubling up to 60 s. It drops ops only on a refusal of the ops themselves (400, 403, 409, 413, 422).

**Canvases the first Canvas wrote.** They hold canvas coordinates and no marker. The app reads each entry by the `coords` rule (`collab.ts` `readRoom`), so a viewer, who cannot convert anything, still sees an old canvas where it was drawn. A writer that opens a room without the marker converts it in one batch, which the SDK sends 50 ops a request:

1. The marker `{relativeAfter: H}`, where `H` is the highest seq it holds.
2. Each stale entry inside a frame, rewritten in its frame's space from the value it read (`base`). Entries on the root read the same either way and are not written.

The marker goes first, not last. A batch is several requests in a row and `arr` has no `ifSeq`, so with the marker last, a writer opening in between would read a half-converted room as all absolute and offset the converted half twice. With the marker first, a writer opening half-way converts only the entries still at or before `H`. The UI test holds a 60-shape conversion after its first request; the second writer wrote exactly the 11 entries left. Two writers opening at once both write the marker with the same `H` and the same values. The second set merges as unchanged, nothing moves twice, and the app does not toast these expected conflicts. A rejected write would end the same way, since it keeps the identical value already there. These races are tested in `apps/canvas/test/collab.ui.test.tsx` against a relay with the portal's `ifSeq` and merge rules; no harness check converts an old room through the real portal.

Known limits:

- A client of the first version writes canvas coordinates whenever it writes, so anything it writes after the marker reads as relative and lands offset. Retire it before this version opens shared canvases. That includes a write it queued offline and sends later.
- If the portal refuses part of a conversion, the shapes it refused stay in canvas coordinates. They stay put when their frame moves, on every screen, until the next writer to open the canvas converts them.
- `room.fork()` renumbers entries but copies the marker, so a fork of a room still being converted would misread it. Canvas does not fork.

Measured with `tools/e2e/canvas-perf.mjs` (M5 Pro, DPR 2, Chrome 157; median of 5 runs; paint is the app's own paint callback):

| Shapes, display | Pan paint p50/p99 | Fit-all paint p50/p99 | Fit-all frame p95/p99 |
| --- | --- | --- | --- |
| 500, 60 Hz | 0.7 / 1.0 ms | 1.8 / 2.4 ms | 16.8 / 16.8 ms |
| 2000, 60 Hz | 0.7 / 1.0 ms | 3.0 / 3.6 ms | 16.7 / 16.8 ms |
| 5000, 60 Hz | 0.8 / 1.2 ms | 6.2 / 7.0 ms | 16.8 / 16.8 ms |
| 2000, 120 Hz | 0.5 / 0.9 ms | 2.5 / 3.0 ms | 9.9 / 10.3 ms |
| 5000, 120 Hz | 0.4 / 0.9 ms | 7.4 / 11.5 ms | 16.9 / 18.0 ms, 10–17% dropped |

Culling keeps panning at about 100 drawn shapes whatever the size. Zoomed to fit, paint grows about 1.2 µs per shape; `fillText`, per-shape save/clip and the text cache key dominate. The room cap is 2000 entries, so 5000 only happens in a personal workspace. Next fix if needed: draw text as a placeholder bar below a legible zoom.

Parent-relative coordinates, measured before and after at 2000 shapes on the same machine and debug build. Both runs used headless Chrome for Testing 157 at 60 Hz and DPR 2; each figure is the median of 5 runs, and drag moves 50 selected shapes:

| 2000 shapes | Pan paint p50/p99 | Fit-all paint p50/p99 | Drag paint p50/p99 | Frame p95/p99, every scenario |
| --- | --- | --- | --- | --- |
| Before (absolute) | 0.6 / 1.1 ms | 3.1 / 3.6 ms | 0.3 / 0.7 ms | 16.7–16.8 / 16.8 ms, 0% dropped |
| After (relative) | 0.8 / 1.2 ms | 2.9 / 3.4 ms | 0.3 / 0.7 ms | 16.7 / 16.8 ms, 0% dropped |

The differences are run-to-run noise. An earlier run of the relative build gave pan 0.6 / 1.2 ms and fit-all 3.3 / 3.7 ms. Frames are unchanged. The seed has no frames, so these runs measure root shapes read through `Layout`, not nested ones.

## Agent bot mail

The Agent app (`apps/agent/src/core/mail*.ts`) gives each bot in a team workspace the address `bot:<ownerUserId>/<botId>`, a `mail_send` tool, and a Mail page.

- **Who starts a bot.** Mail from the owner (`user:<owner>`) or one of the owner's own bots (`bot:<owner>/*`) starts a run at once. So does mail from an address on the bot's "Also accept mail from" list (Bot Studio, empty by default). Anyone else's mail is listed on the Mail page as "Waiting for you" and starts only when the owner presses Start; Ignore drops it. The rule rests on the portal: only user X may send as `bot:X/…` (`own_address`).
- **What the run sees.** Each mail thread runs in a chat of its own (`mailThreadChat`), with the bot's settings copied over before each run, so it never sees the owner's chat with the bot, the bot's memory or the owner's recalled memory. The mail is quoted as untrusted data with every `<` and `>` encoded after NFKC folding, so no spelling of `</mail>` closes the quote.
- **What it may do.** The run is held to Ask mode, so every side effect goes through the owner's approval. An answer in a thread whose members are all the owner's own addresses goes out unprompted. An answer to a thread with anyone else in it is shown to the owner and sent only once they allow it. A bot never answers at hop 8 or deeper, and answers each sender at most 10 times an hour. The count is per person who answers for the sender, so made-up `bot:<them>/xN` addresses share it.

Known limits: mail starts a bot only while an Agent view is open (the worker has no messages op yet); handling is at most once; deleting a bot does not delete its mail-thread chats.

## Verification

`tools/e2e/collab.e2e.mjs` runs a real `mini portal` and two `mini serve` hosts as two users. It checks: convergence of concurrent edits to different properties of one shape; echo suppression of pending keys; a delete racing a late offline write; kill and restart of the portal mid-edit, then convergence after the epoch resync; offline edits and reconnect; and a standalone install creating its own org. It reports commit-to-peer latency. `shared-items` sends what Mini's shell sends for any app: a heartbeat that reaches the teammate's shell and no app, a discussion two people land in by its title, the mention and its notification, two changes to one index entry at once, and a viewer who can look and not write. `join-me` sends an ask to a teammate and the answer back with the shell's own module: who sent it by the Portal's word, no app hearing it, nothing stored, the largest ask inside the Portal's limit, and a viewer who asks. `team-shelf` does the same for the shelf: one entry when two people keep one item, a move and a line made at once, a rename that two people's windows write at once, taking off and Undo, and a viewer's refused change. With `--app dev.mini.canvas` the `messages-*` checks run the real SDK messages client on both hosts in the canvas's own channel: a mention reaching the other host's app socket and notifications (`messages-mention`); a message queued with the portal down, delivered by two app instances and a resend of its `clientId`, stored and shown once (`messages-offline-once`); two people's bots alternating fresh mail, the 9th refused with `hop_limit` and a person's message restarting the count (`messages-bot-loop`); a third org member in the same workspace who is not in a conversation getting nothing on her host or from the API (`messages-nonmember`); and `403` for an app that never asked for `collab.messages` and for one whose grant was declined (`messages-grant`). `messages-own-bots` is the own-installation case end to end: a person alone on the open portal makes their own org, joins one host and installs the Agent with `collab.messages`. One of their two bots mails the other through the SDK. The real Agent view (Chrome) claims it and runs the second bot on a scripted OpenAI-compatible model, which answers in the thread once. The answer reaches the first bot, which also runs. `canvas-big-move` drags a frame holding 300 shapes, and for comparison 300 separately selected shapes, with the app's own move code (§ Canvas rendering).

## figma-notes

Primary sources: figma.com/blog/how-figmas-multiplayer-technology-works, /making-multiplayer-more-reliable, /livegraph-real-time-data-fetching-at-figma, /realtime-editing-of-ordered-sequences, /figma-rendering-powered-by-webgpu, /speeding-up-file-load-times-one-page-at-a-time. Figma has not published how it throttles cursors or how it culls, so the choices above are ours.
