# Trail

Labs, off by default, one switch per app: Canvas `labsTrail` ("Where work has been"), Creative `labsTrail` ("Where work has
been in Creative"), Builder `labsTrail` ("Where work has been in Builder"), all in Settings › Labs. It rides on the hand-offs
in [cross-app-flow.md](cross-app-flow.md) ("Canvas, Creative and Builder"); it adds no new menu item and no new format.

## The idea

A reference keeps its source. Work in Mini moves: a Creative session becomes a board, part of that board becomes an app, the
app goes back to Creative for feedback. Each hand-off already knows the one stop before it ("From Canvas: Launch board", with
Open in Canvas). Trail lets the work remember every stop, so at each one a quiet line shows the whole path:

    [Creative · Spring launch] › [Canvas · Launch board] › Builder · Launch tracker

Each earlier chip opens the work there again, through that app's own way back, checked again by the app that shows it. The
last chip is where you are and is not a button.

## What a person sees

- **Canvas.** The notice after something lands on a board shows the path in place of "From Creative: <title>", with the count
  under it and Undo beside it. The sender's own chip is the way back, so the separate "Open in Creative" goes. A first hop (no
  stop before the sender) keeps today's notice.
- **Creative.** The "Start a session about this" sheet shows the path in place of its "From Canvas" line. Once started, the
  session shows the path under its title, also after Creative is closed and opened again (today's origin note lasts only while
  Creative stays open).
- **Builder.** Start's note shows the path in place of "From Canvas: <name>". After Make it, the new app keeps the path, so
  coming back to the app from a later stop shows where it has been. On the working screen everything Trail knows about the app
  is **one calm strip** under its name (`ui/AroundThisApp.tsx`):

      [Creative · Spring launch] › [Canvas · Launch board] › Builder · Tally   4 notes · Sent an older version to the board · Update

  The path is on the left. On the right is at most one thing to do, by priority: when this device sent the board or the review
  session an older version of the app, "Sent an older version to the board" (or "to the review session", or both) and
  **Update**; else, when notes
  came back, "4 notes" and **Read**, which opens the list; else nothing. The other item stays a plain count ("4 notes" still opens
  the list, as a quiet word, never a second action). What a press did ("Marked done." with Undo, "Updated: board 3 new; session
  told.", or which place gave no answer) is said in the strip's one polite live region, in the same line, never as a row of
  its own. On a narrow window the strip wraps to two lines at most, the path first. Nothing shows while there is nothing to say.

A chip whose name is the same as the one before it says only its app ("Creative · Spring launch › Canvas"), so a board
named after its session does not read twice. A long path stays on one line and starts scrolled to its newest stops; Left,
Right, Home and End move between the chips. The chips arrive a beat apart, left to right, like a path being walked; with
reduced motion (Settings, else the system) they simply appear, and a hidden frame never animates.

**One calm line (polish).** The three things Builder learned to say (the path, the notes that came back, an older version
somewhere) were first three quiet lines stacked under the app's name, each with its own type, spacing, motion and wording. They
are now one strip with one look: every word in the Trail chips' meta size and muted colour, the kit's spacing, a faint dot
between items, the accent only on the one action (the kit's link button), and one motion: the chips and the notes' app marks
arrive a beat apart, everything else simply fades; with reduced motion or in a hidden frame nothing moves. The marks this lane
put in the other apps use the same words: "Changed in Builder · <app>" on a board's comment (already so) and on a session's card,
and the "From Builder" foot of Builder's card in a review session, which now carries Builder's icon like a chip.

## The payload

An optional `trail` as the hand-off's last key: the stops before the sender, oldest first, at most six (the oldest dropped).
Each stop is exactly `{ from, title, at, back? }`: the app (`canvas`, `creative` or `builder`), the name the work had there
(cut to the hand-offs' 120-character title limit), when it left (ms), and the view params that open it there again. The
sender itself is never in `trail`; it is the hand-off's own `from`, `title` and `back`.

The receiver reads it strictly (`readTrail` in `ui/kit/src/trailModel.ts`, with each app's own `checkBack`): anything but a
list is no trail, unknown keys are dropped, a bad stop is left out, and a stop whose `back` the receiver would not open is
left out whole, because a chip that opens somewhere other than where its app said is worse than no chip. A bad trail never
refuses the hand-off itself. Each app checks a `back` with the rule it already uses for that app: a Canvas link (`go`, maybe
`board`, as `links.ts` takes it), a Creative session (an id, a title and a kind, as `parseParams` opens it), a Builder app
(`projectParam`).

Nothing about people travels: no names, ids, votes, cards or code. Only each stop's app, name, time and way back.

## Keeping it

The receiver adds the sender as the last stop and keeps that path on this device with what it made, in its own `mini.kv`, the
newest 40:

- Canvas: `mini.canvas.trails.v1`, by board and hand-off, with the ids of the top-level shapes the arrival put down. A later
  "Make an app from this" or "Start a session about this" whose selection is (or sits inside) one of those shapes carries the
  newest such path on.
- Creative: `mini.creative.trails.v1`, by the session started from the hand-off.
- Builder: `mini.builder.trails.v1`, by the app Make it made. The path waits with the prompt until Make it; a prompt that is
  never made keeps nothing.

The path is per person and per device on purpose: a session is shared, but where one person's work came from is theirs.

## Off

An app whose lab is off reads no `trail` (a hand-off with one works exactly as today), keeps nothing and sends no `trail`.
Turning a lab off hides the line at once; turning it on again shows what was kept.

## Who is there now

Part of the same lab, with no switch of its own. When an earlier stop is a place where other people are working right now, a
Creative session someone is in or the board someone has open in Canvas, its chip shows them: a small dot per person in their
presence colour and shape (at most three, then "+N"), and its words say it plainly, "2 people are in this session now" or
"1 person is on this board now", as the chip's tooltip and accessible name. Pressing it opens the stop through its way back as
before; with people there it reads "Join them in Creative: Spring launch". When people arrive where nobody was, the dots step
in a beat apart, like Doorway's arrivals; when the last one leaves they fade. With reduced motion, or in a hidden frame, they
simply appear and go.

**How it asks.** A frame link (docs/INTEGRATION.md), `work.here` v1, relayed by the shell. The shell binds a consumer to one
provider per link id, so each app that can answer has its own id with the same shape: Canvas serves `work.here.canvas`,
Creative serves `work.here.creative`; Canvas, Creative and Builder consume both (Builder keeps no room, so it only asks). The
one call is `here` with `{ back }`, the stop's way back as Trail keeps it; the provider reads it again by its own rule (Canvas
links, Creative sessions) and answers `{ count, hues, at }` for the people other than the person asking, one per person
however many windows they have, from the presence its frame already holds (`freshPresence`, so the same freshness rules as
the room itself). `sdk/js/src/workHere.ts` holds the parsers, the provider helper and the consumer source;
`useTrailHere` in `ui/kit/src/trail.tsx` asks.

- **Only what is already open.** Canvas answers for the shared board when that is what it has open; Creative for the
  sessions it has open. Neither opens a room just to look, because joining a room puts the person in it. A copy board lives
  on one device, so nobody else is ever on it. Anything else is answered with nothing.
- **Gently.** A trail asks only while it is mounted and its frame is on screen: at once, every 20 s (the presence heartbeat)
  and when the window gets focus. Hidden, it asks nothing and closes its links. Each ask waits at most 2.5 s; no provider, an
  error or a timeout reads as nobody, without a word on screen.
- **Lab off.** An app whose `labsTrail` is off neither serves the link nor asks.
- **Nothing else leaves.** A count and at most three colours. No names, ids, sessions, cursors, selections or votes, the same
  rule as the hand-offs, and nothing is stored: each answer is drawn and dropped.
- **No new permission.** A link needs no capability; the manifests declare it under `provides` and `consumes`
  (`optional`), as every link must. The Agent gains nothing.

## Feedback comes home

Part of the same lab, with no switch of its own. Work that left Builder comes back with what people said about it. A person
sends an app from Builder to Canvas ("Send to…", Put on a board: a frame for its headings, buttons and fields) or to Creative
(Get feedback in a session: a Review session). People comment on those frames, or add cards to the session. Back in Builder, on
that app's working screen, the strip under its name says what came back: "4 notes" (read out as "4 notes came back: 3 from the
board, 1 from the review session") with **Read**. Pressing it opens a short list. Each note shows its words, where it came from (a chip, "Canvas · Launch
tracker" or "Creative · Review: Launch tracker", that opens it there through the re-checked way back) and, for the board, the
part it is on (the sticky's or frame's words, "On Sign up"). Each note has one primary action, **Change this**, which puts a
plain change request in the chat box ("On “Sign up”: make it say Join free") and waits: the model runs only when the person
sends it. **Done** ticks a note off for this app on this device, so it does not come back; **Not now** sets it aside until
Builder is opened again. A thread resolved on the board does not come back either. New notes step in a beat apart, the way
people arrive through a Doorway; with reduced motion, or in a hidden frame, they simply appear. Escape closes the list and gives
Read (or the count) the focus back; after Done or Not now the next note keeps the focus.

**How it asks.** A frame link, `work.feedback` v1, relayed by the shell, with one id per provider as for `work.here`: Canvas
serves `work.feedback.canvas`, Creative `work.feedback.creative`; Builder consumes both (`optional`). The one call is `notes`
with `{ project }`, the Builder project the hand-off's `back` named, read again by the provider. The answer is
`{ notes: [{ id, text, part?, at, resolved? }], place: { title, back } }`: at most 50 notes, text cut to 500 characters, a
part's label to 80, and the whole answer within the link's 8 KB state size (`LINK_LIMITS.stateChars`; the newest notes that
fit). `id` is an opaque hash of where the note is kept, never a room entry's id. `sdk/js/src/workFeedback.ts` holds the parsers,
the provider helper (`serveWorkFeedback`) and the consumer source (`workFeedbackSource`).

- **What each provider reads.** Trail's book on its own device tells it what came from that project: Canvas the arrivals on
  the shared board of the current workspace whose sender was that Builder project (and the frames they put down), Creative the
  sessions started from it that are listed in this workspace (the newest three). Canvas reads the board's comments room;
  Creative each session's room. Neither needs the room on screen: a provider uses the room its pane already has open, or opens
  one just to read it with presence off (`presenceMs: 0`) and closes it, so reading never shows the person on the board or in
  the session. A copy board has no comments, so it is never read.
- **Only text.** Canvas sends each comment thread's words, the words of the sticky or frame it is pinned to, when it was
  written and whether it was resolved; never who wrote it, a reply, a person's or a thread's id. Creative sends each card's
  words and when it was written; never who wrote it, a vote, a count of votes, the vote order or a reaction, so a session whose
  votes are hidden gives away nothing a veil hides. The place is the name the work had there and its way back (Canvas: a link
  to the arrival's frames; Creative: the session), which Builder checks again with `readBack` before its chip opens anything.
- **Gently.** Builder asks only while the lab is on and the app's working screen is on screen: when it opens, when the window
  gets focus, and every 60 s while it has focus. Off screen it asks nothing and closes its links. Each ask waits at most 2.5 s;
  a provider that reads a stored room more slowly answers with its last answer and keeps the new one for the next ask. No
  provider, an error or a timeout reads as nothing came back, without a word on screen.
- **Kept.** Builder keeps only the notes ticked off: `mini.builder.feedback.v1`, by project, the newest 40 apps and 200 notes
  each. Nothing a provider answers is stored.
- **Lab off.** An app whose `labsTrail` is off neither serves the link nor asks. The arrivals and sessions a provider can find
  are the ones kept with Trail on, so an app sent while Canvas's or Creative's lab was off brings nothing back.
- **No new permission.** A link needs no capability; the manifests declare it under `provides` and `consumes`. The Agent gains
  nothing: it neither serves nor asks, and Change this only fills the box.

## Closing the loop

Part of the same lab, with no switch of its own. The person who left a comment on the board, or a card in the review session,
learns that the app changed. When the person in Builder presses **Done** on a note, Builder tells the app the note came from,
and that app marks the comment thread or the card with one quiet line, "Changed in Builder · Launch tracker" (the Builder app's
name when the hand-off kept one, else just "Changed in Builder"). Everyone who can see the board or the session sees it. It is
not a resolution: the thread stays open until the people who wrote it resolve it. When the mark arrives while the thread or the
card is on screen, it fades in once; with reduced motion (the Settings choice, else the system's), or in a hidden frame, it
simply appears.

Back in Builder, Done leaves a few words in the strip's live region, "Marked done.", with **Undo** for five seconds (longer while the
pointer or the focus is on it). Once the app says it marked the note, the line adds "Canvas will show it was changed." (or
Creative). Undo brings the note back, takes it off this device's Done list and takes the mark off where it was written. A note
that already carries the mark, from this device or another, counts as done and is not shown.

- **How it asks.** `work.feedback` 1.1 adds one call on the same links, `answered`, with exactly `{ project, id, done }`; `id` is
  the opaque id `notes` gave. The provider looks for that id only among the notes that project sent out (the same arrivals or
  sessions `notes` reads), so nothing else on the board or in a session can be reached. The answer is `{ ok: true }` when the
  board or session now says what was asked, `{ ok: false }` otherwise, and nothing more. A provider says it has the call with
  the link feature `answered`; Builder keeps asking for `^1.0.0`, so an older Canvas or Creative still serves `notes`, answers the
  unknown call with nothing, and Builder keeps its own Done without a word.
- **Where the mark is kept.** One field on the thread or the card, as resolved is kept on a thread and a label on a card:
  `changed: { at, app? }`, merged field by field so it never undoes a reply, a resolve or an edit made at the same time. Taken
  back, it is `null`. It holds when and the app's name, never who pressed Done; the rooms' validators refuse a mark with any
  other key. One mark per thread or card: Done again changes nothing.
- **Without being seen.** A provider writes through the room its pane already has open, or opens one just for this with
  presence off and closes it. A board or session that is view only for this person is not marked, and Builder says nothing.
- **Lab off.** As for `notes`: an app whose `labsTrail` is off does not serve the link, so nothing is marked; Builder with the
  lab off shows no notes and asks nothing. A mark already written stays on the thread or card for everyone.

## Keeping the board and session in step

An app put on a board or into a review session keeps changing in Builder, while the board and the session still show it as it was
sent: people comment on parts that are gone and never see new ones. So when what Builder would send now (the app's name and the
words of its headings, buttons and fields) differs from what a place was sent last time, the strip under the app's name names only
the places that are behind, in Builder's own words of what it sent (Say only what was confirmed): "Sent an older version to the
board", "Sent an older version to the review session" or "Sent an older version to the board and the review session" (the full
sentence, "This app has changed since it was last sent to the board.", is its tooltip), with one button, **Update**
(read out as "Update the board", "Update the review session" or "Update the board and the review session"). It is the strip's one
action whenever it shows; notes that came back then wait as a plain count. Nothing shows when the app was
never sent to either, when neither is behind, or with the lab off.

One press brings every place that is behind up to date, side by side. On the board, Update works in place, as one change:

- A part still in the app keeps its sticky exactly as it is: where it sits, its colour, its comments and any words people wrote
  over it.
- A new part becomes a sticky at the end of its frame (the frame grows to fit, laid out as the arrival was); a group the app did
  not have before gets its own frame beside the others. New stickies light up briefly and fade; with reduced motion (the Settings
  choice, else the system's), or in a hidden frame, they simply appear.
- A part no longer in the app is never deleted: its sticky is dimmed and says "Not in the app now" (also read out in Layers). If
  the part comes back, the mark goes.
- The app's name on the board changes with it, unless someone wrote over it.
- The person on that board sees "Updated from Builder: 3 new, 1 not in the app now" with **Undo**, which takes all of it back in
  one step. Everyone else just sees the board change.

In the review session nobody's card is touched. The session hears what changed as one card that no person wrote:

- Its words are "What changed in Shop", then "New: Checkout, Coupon field" and "Not in the app now: Gift wrap", each list short
  and cut ("and 3 more"). Its foot says "From Builder" where a card names its writer, and it sits in the first lane.
- While nobody has taken that card up (no vote, no reaction, not stacked, labelled, edited or moved), the next update replaces
  its words, so the session keeps one fresh card rather than a pile. Once people have taken it up, the next update adds a new
  card and leaves theirs as it is. If the app goes back to what the session was first shown, an untouched card goes away.
- Its words are measured from what the session was first shown, so the card always says what is different from what people
  are judging; the counts Builder hears are what changed since the session was last told.
- The card arrives with a gentle fade for the people looking at the session; with reduced motion, or in a hidden frame, it
  simply appears. The person with that session open in Creative sees "Builder added what changed in Shop." with **Undo**, which
  takes the card (or its earlier words) back in one step, unless someone has taken it up meanwhile.
- Only the newest review session started from that Builder app is told. A session that is view only for this person or has
  ended is refused, and nothing changes in it. A session started before this milestone (so with nothing kept about what it was
  shown) is told quietly the first time: Creative keeps the outline and adds no card, and the next change is the first it tells.

Back in Builder the strip's live region says what the answers said for five seconds and goes: "Updated: board 3 new, 1 not in the
app now; session told." for both, "Board updated: 3 new, 1 not in the app now." or "Review session told: 2 new." for one ("The
review session already has this version." when Creative answers that nothing changed). When a place gave no answer (not open,
older, its lab off, late) it says so in the kit's words, after what did go: "Canvas board not confirmed", "Creative review not
confirmed" ("Board updated: 1 new. Creative review not confirmed."), with what to do ("Canvas didn't answer. Open it and press
Update again.") as the words' tooltip and read out after them; or it says that Canvas or Creative would not change it (a
view-only board or session, the board's history, presenting, an ended session). Those words stay, with Update, for the place
that did not go, and the next press asks only that place. While a press is on its way, Update reads "Updating…" (read out
"Updating the board") and is `aria-disabled`, so the focus stays on it and a second press asks nothing.

- **How it asks.** `work.feedback` 1.2 has a third call, `update`, on both `work.feedback.canvas` and `work.feedback.creative`,
  with exactly `{ project, outline }` where the outline is `{ title, groups: [{ title, items }] }`: words only, the title at most
  120 characters, at most 8 groups and 40 items each, every item cut to fit (`parseWorkFeedbackUpdate`). Builder cuts the words
  further when the whole call would not fit the link (`fitWorkOutline`), and Canvas matches a cut item by its start. The answer
  is `{ ok, added, gone }`, counts only. A provider says it has the call with the link feature `update`; Builder keeps `^1.0.0`
  and asks only an app that says so, so an older Canvas or Creative is simply "not open", and Builder never names a place it did
  not send the app to.
- **What the session was shown.** Get feedback in a session carries the outline on the hand-off (one optional `outline` field,
  sent only with Builder's lab on and read only with Creative's on). Creative keeps it in the session's shared state as one
  entry, `o:builder`: the outline it was last told, the outline it was first shown, the id of its card and that card's words.
  Text only, under 10,000 characters, and the session's validator refuses any other key; it names no person.
- **How the card is kept.** A card normally carries its writer. This one carries `fromApp: { app: "builder", at }` instead and
  no writer at all; the validator refuses a card with both, a `fromApp` with any other key or app, and a card with neither.
  Feedback that comes home to Builder skips these cards, since they are Builder's own words.
- **Which board.** Canvas changes only the newest arrival from that Builder app on the shared board, found in Trail's book. It
  keeps, on this device, which stickies it put down for each arrival and their words (`mini.canvas.instep.v1`, ids and the app's
  own words, newest 20 arrivals), so a sticky someone added to the frame is never taken for one of the app's.
- **Where the mark is kept.** One field on the sticky, as the "Changed in Builder" mark is kept on a thread: `notInApp: { at }`,
  when and nothing else; the board's validator refuses a mark with any other key. Taken back, the field is gone.
- **Kept in Builder.** What was last sent to each place, per app, on this device (`mini.builder.boards.v1` for boards,
  `mini.builder.sessions.v1` for review sessions, the outline only, newest 20 apps each). Sending there and a successful update
  set it, so each place is only asked when it differs. (Each entry also keeps when it was sent and when Updates were confirmed,
  times only, for the story: The story so far, Every step has its moment.)
- **Lab off.** Canvas or Creative with its `labsTrail` off does not serve the link and changes nothing; Builder with the lab off
  shows no line, keeps nothing, sends no outline and asks nothing.

## A sketch of the screen

A list of stickies sorted by kind tells people what an app has, not what it looks like. With Trail on in both Builder and
Canvas, Put on a board draws the app as a plain sketch of its screen instead, so people comment on something that reads like
the app:

- The app's name and the "From Builder · <day>" line sit on top as before. Below them is one frame, **Screen**, about as wide as
  a phone, with the app's parts stacked top to bottom in the order they appear on the page, evenly spaced.
- A heading is plain text. A button is a box in the accent colour with its label inside, as wide as its label needs. A field is
  an outlined box with no fill and its label inside, the full width. Fills and strokes are the board's own colour names, so the
  sketch reads well in light and dark; every box is sized to its words, so no label runs out of its box. Nothing moves.
- The notice says "1 frame with 7 parts is on the board." with **Undo**; the whole sketch is one step, selected and fitted, like
  the stickies were.
- Comments on a part come home to Builder with that part's words, as a comment on a sticky does; a comment on the frame comes
  home as "Screen". Ask the board pins its question to the app's name above the sketch, else the frame.
- **Kept in step.** Update works on a sketch the same way: a part still in the app keeps its box, a part no longer in it is
  dimmed with "Not in the app now" and never deleted, and a new part is added where it sits on the page (the parts below move down
  to make room), and the frame grows. If people have put their own shapes inside the frame, or moved a part of the sketch,
  nothing of the sketch moves: new parts go at the bottom. Update never undoes a move people made. People's shapes and comments are never touched, and it is one Undo step.
- **How it travels.** The hand-off gains one optional field, `screen`: the parts in page order, at most 40, each exactly
  `{ k, t }` with `k` one of `heading`, `button`, `field` and `t` the part's words, cut to 60 characters. Builder sends it only
  with its lab on, beside `groups`, which stay, so a Canvas with the lab off, or an older one, still draws the stickies. Canvas
  reads it only with its lab on and only from Builder; an unknown kind or a part with any other key is left out, and nothing
  left means no sketch.
- **How the update asks.** `work.feedback` 1.4 (feature `screen`) lets `update` carry the same `screen` beside the outline,
  read strictly (any other key refuses the call). Canvas's manifest and the catalog say `1.4.0` with `answered`, `update`, `ask`
  and `screen` (since 1.5.0 also `made`, The sketch knows its app); Builder sends it only when the board's Canvas says `screen`, and cuts the words of both to fit the link (or
  leaves the screen out rather than send half of one). An update without a screen still works on a sketch: its words are
  matched whatever their kind, and new parts go at the bottom.
- **What Canvas keeps.** The in-step record (`mini.canvas.instep.v1`) gains an optional `sketch`: the frame and, for each part,
  its id, kind and words (and, optionally, `gone`, `board` and `moved`, below). Records from before read as they did.
- **Lab off.** Either app with its `labsTrail` off: the stickies, exactly as before.

## Changes drawn on the sketch come home

Part of the same lab, with no switch of its own. People do not only comment on a sketch of the screen; they draw on it. They drag
a button above a field, write a new label over a button, add a box for a "Search" field, or take a part off. That is design
feedback too, so it comes home to Builder with the comments, one note per change, in plain words:

- **Added.** A text or a box with words inside the Screen frame that the app did not put there: "Added a field to the screen:
  “Search”" (an outlined box), "Added a button to the screen: “Cancel”" (an accent box), or "Added to the screen: “Your
  launches”" (a text). Empty shapes and sticky notes are left out; a sticky is a remark, and comes home as one when someone
  comments.
- **Renamed.** A part of the app's whose words people changed: "Renamed “Save” to “Save draft”".
- **Taken off.** A part of the app's that is deleted, or moved out of the frame: "Taken off the screen: “Delete”".
- **Moved.** A part people moved against the app's page order, read top to bottom: "Moved “Save” above “Name”", or, at the
  bottom, "Moved “Delete” below “Save”". Only the fewest moves that explain the new order are told (the parts outside the longest
  run still in the app's order; when two runs are as long, the parts edited last are the ones that moved), each against its new
  neighbour. More than four read as one note: "Changed the order of the screen: 5 parts moved, now “Save”, “Name”, …".

A part Update dimmed as "Not in the app now" is never news, whatever people do to it: the app already left it.

In Builder these are just notes, in the same list, with the same Change this, Done and Not now. They name their parts in their
own words, so they carry no "On …" part, and Change this puts "From the board: Moved “Save” above “Name”" in the chat box.

- **What they are measured from.** The in-step record (`mini.canvas.instep.v1`, its `sketch`): what Canvas drew, and what
  Update last made it. Update now keeps it as the app has it: each part's words are the app's, so a part people renamed keeps its
  old words until the app takes the new ones up; the parts are in the app's page order; a part people drew that the app now has,
  with the same kind and words, becomes one of the app's (only an update that carries the page order can say so); and the parts
  dimmed as not in the app now are listed (`gone`). So once Builder takes a change up and the person presses Update, the board
  and the record agree, and the note goes by itself. An Update for something else leaves a change the app has not taken up as
  news. When the frame holds only the sketch, still stacked, and nobody has moved a part, Update also lays the column out in the
  app's page order, so a reorder made in Builder shows on the board. Otherwise it reorders nothing and keeps the order it left
  the board in (`board`) and the moves people made that the app has not taken up (`moved`): a move is news only where people
  made the board differ from the app, never where the board kept still while the app reordered, and it goes once the app's
  page order puts the part where they put it.
- **From any board.** Canvas reads the shapes of the shared board it has open; with another board, a copy or nothing open, it
  opens the shared board's room just to read it, with presence off (`presenceMs: 0`), and closes it, as it does for the comments
  (`apps/canvas/src/boardRead.ts`), so nobody is shown on the board and nothing is written or kept. A room that is not live
  within the wait, of another scope, or whose access was removed brings the comments only. Only the newest arrival from that
  app is compared, the one Update keeps in step.
- **What leaves.** The words of the shapes and the kind of change. Never who drew it, a cursor, a vote or a shape's id. Each
  note's id is an opaque hash of the arrival, the kind of change, the shapes involved and the words, so it holds across reads and
  Builder's Done and Not now hold; a new edit of the same part is a new note. Its time is the shape's last write as the board's
  room keeps it, or, for a part that is gone, when the app left Builder, so it does not move between reads.
- **Limits.** The same as for comments: at most 50 notes, text 500 characters, the answer within 8 KB. Comments come first;
  changes take the room that is left, the newest first.
- **Done.** There is no thread to mark, so nothing on the board changes. Canvas keeps the note's id on this device
  (`mini.canvas.sketchdone.v1`, ids only, the newest 200) and the note comes back with `answered: true`; it answers `answered`
  with `{ ok: false }`, so Builder's line says "Marked done." and promises nothing Canvas will show. Undo takes the id off. Only
  an id that is a change on the sketch now can be kept.
- **The board behind on order alone.** Builder used to count a board behind only when the outline (the name and the parts by
  kind) changed, so a reorder offered no Update. It now keeps the page order sent beside the outline (`mini.builder.boards.v1`,
  optional `screen`) and, when only that changed, asks whether the board's Canvas takes the page order (`work.feedback` 1.4
  feature `screen`, `workFeedbackSource().screens()`); only then is the board behind. An older Canvas, which draws stickies by kind,
  is not offered an Update that would change nothing. Builder asks once when it matters, and again on focus while the answer is no.
- **No new interface.** The note's shape is the one 1.1 gave (`{ id, text, part?, at, resolved?, answered? }`); no version bump.
- **Lab off.** Canvas with its `labsTrail` off serves nothing, so nothing comes home.

## The screen in the session

Part of the same lab, with no switch of its own. People in a review session write cards about a Builder app they may not have in
front of them. With Trail on in Builder and Creative, the session gets the same picture a board does:

- Under the session's title, beside where it came from, one quiet line: **The app's screen** (with Builder's icon), a button that
  is closed at first. Pressed, it opens a small card shaped like a phone with the app's parts top to bottom in the order they
  appear on the page: a heading as text, a button as a small filled pill in the accent colour, a field as an outlined box with its
  label inside like a placeholder. The app's name sits small on top. It is only a picture: nothing in it can be typed in, and a part
  can be pressed only to write a card about it (A card about a part, below). A screen reader hears each part with its kind ("Button: Add one"), and the card is named "Sketch of Tally".
- Open or closed is remembered for that session on this device, so a sketch someone opened stays open when they come back.
- When the person in Builder presses **Update**, the session's screen is the app's screen now, and the open sketch shows it.
  What is marked as changed is measured for each person from what they last saw (Since you last looked, below). Nothing moves.
- **Since you last looked.** Each reviewer sees what changed since *they* last looked, not only since the latest update. The
  screen this person last saw is kept per session on this device only (`creative.screenPeek.seen.v1.<session>`, read strictly
  like the room's screen; nothing is sent). It counts as seen once the sketch has been open for 1.5 seconds with the page and
  Mini's frame shown, or when they press **Seen**. Against it: a part with the same kind and words is the same part wherever
  it is (moves alone don't count; a repeated label matches once); of the rest, the same kind at the same place among parts of
  that kind (the second button then and now) is a rename; what is left now was added and what is left from before was taken
  off. An added part carries "New"; a renamed part shows its new words with the old ones struck small beside them ("Save
  ~~Submit~~"); parts taken off are listed at the end under a small **Taken off**, struck and muted. Closed, the line says
  "3 changes since you looked", and a quiet **Seen** beside it clears the marks. Screen readers hear "Button: Save, renamed
  from Submit" and "Field: Due date, taken off", and the count is part of the line's name. The marks stay while someone is
  reading them, until Seen, their next visit, or a new screen. The first look (nothing kept) marks nothing.
- It shows only in a review session, only with Creative's lab on, and only when Builder sent a screen. A session started before
  this, or from an app with no headings, buttons or fields, looks exactly as before.

- **How it travels.** Get feedback in a session carries `screen` beside `outline` (Builder's lab on): the same parts, shape and
  limits as Put on a board sends (`screenOf`: at most 40, each exactly `{ k, t }`, words cut to 60). Creative reads it with its
  lab on, only from Builder and only for a review session, strictly: a part with any other key, an unknown kind or no words
  leaves the whole screen out (`arrivalScreen`).
- **How the update asks.** Creative now serves `work.feedback` 1.4 with the feature `screen` (its manifest and the catalog say
  `1.4.0` with `answered`, `update`, `ask` and `screen`), so `update` may carry `{ project, outline, screen }`. Builder sends the
  screen to each place that says `screen` (the source decides per place) and keeps what it sent with the session's outline
  (`mini.builder.sessions.v1`), so a change of page order alone puts the session behind too, only when its Creative says
  `screen`. Creative does what Update always did (the "What changed" card, measured on the outline) and keeps the new screen;
  a new screen alone changes no card and answers 0 new, 0 gone.
- **Where it is kept.** In the session's own room, in the same entry as the outline (`o:builder`), one optional field
  `screen`: text only, read strictly by the room's validator (a part of a known kind with words on one line of at most 60, at
  most 40 parts, no other key), and the whole entry still under 10,000 characters (a screen that would not fit is left out). An
  update without a screen drops it, so the sketch never shows an older screen than the outline. Undo of an update puts the
  earlier screen back with the rest. Entries without it read as before.
- **Lab off.** Builder with its lab off sends no screen; Creative with its lab off reads none, does not serve the link, and shows
  no line. A screen already kept stays in the session's room and shows again when the lab is turned on.

## A card about a part

Part of the same lab, with no switch of its own. A comment on the board's sketch comes home to Builder with the part it is on ("On
“Save”: …"), but a card in the review session came home with no part, so Builder could not say what it was about. Now the sketch
in the session is also where a card about one part starts:

- **Press a part.** In the opened sketch (The screen in the session), each heading, button and field is a real button, reached
  with Tab and named for what it does, "Write a card about the button “Save”". Pressing it brings the person to the add field of
  the review's **To change** lane ("What to change, and why.": feedback on one part is a change to it; a kind without that lane
  would use its first lane, where every new card starts), on a narrow window switching to that lane, and gives the field the focus.
  Above the field one small, quiet chip says **About: Button “Save”**, and the field reads "Add a change, about the button “Save”".
  Nothing is written: the person writes the card and posts it as any other (Enter, or the + button). The chip's x, or Escape on
  an empty field, takes the part off before posting; pressing another part changes it. Posted, the chip goes with the card.
- **On the card.** The card keeps the part and shows the same chip, plain text in the muted meta type, so everyone in the session
  sees what it is about. It is not a button: the sketch is one press away above.
- **How many.** A part that cards are about shows a small count beside it in the sketch, "2" (read out as "2 cards about this"),
  once per part when an app repeats a label. It counts cards, never votes or people, and every card in a session is seen by
  everyone in it (hidden votes hide votes, not cards), so it gives nothing away.
- **Only where the person can write.** A session that is view only for this person, or whose live session has ended, keeps the
  sketch a picture: no part can be pressed, though the counts still show.
- **Coming home.** `notes` gives such a card's note `part`, the part's words (at most 60, within the note's 80), so Builder shows
  "On Save" beside it and Change this fills the box with "On “Save”: Call it Save draft". The note shape is unchanged (`part` was
  already optional), so `work.feedback` keeps its version.
- **How the card is kept.** One optional field on the card, `about: { k, t }`: the part's kind (`heading`, `button` or `field`) and
  its words, exactly as the kept screen has them, one line of at most 60 characters. The room's validator refuses an `about` with
  any other key, kind or length, and one on a card an app wrote (`fromApp`). Cards without it read as before; an older Creative
  ignores the field. Edits, moves, labels, Undo and Catch up keep the card whole, so the part stays with it.
- **Only the app's words.** The part is the app's own words; nothing about who wrote the card, voted or reacted travels with it.
- **Lab off.** Creative with its `labsTrail` off shows no sketch, no chip on a card that has a part, and keeps no part on a new
  card. A part already kept stays on the card and shows again when the lab is turned on.

## New cards from the session

A brainstorm, meeting or review put on a board with **Put on a board** keeps growing after it was sent, while the board still
shows the session as it was at that moment. So, while that board is open in Canvas, Canvas asks the session for its cards now
and, when some are new since they were sent, says so in one quiet line in the place the arrival note shows: "3 new cards in
Spring launch · Bring them in". There is no "Not now": the line is quiet, and goes once the cards are brought in.

- **Bring them in** adds each new card as a sticky at the end of its lane's frame, the frame growing to fit and laid out as the
  arrival was; a lane the board did not have (an empty lane is left out when a session is put on a board) gets its own frame
  beside the others. It is one change: the new stickies light up briefly and fade (with reduced motion, the Settings choice,
  else the system's, or in a hidden frame, they simply appear), and the notice "Brought in 3 cards from Spring launch", with
  where they went ("At the end of Ideas and Shortlist"), has **Undo**, which takes all of it back in one step and offers the
  cards again.
- **People's work is never touched.** A sticky someone added to a frame, moved out of it, or wrote over stays exactly as it is;
  the new ones go below everything in the frame. A card taken out of the session stays on the board with no mark, since people
  may have moved it on; only new cards are ever offered.
- **Offered once.** The ids of the cards the board has are remembered, so a card brought in is not offered again, and a card the
  session still has is never new.
- **When it asks.** On open, when the window gets focus, and every 60 s while the board is on screen and focused, only for the
  shared board on screen and only for the newest arrival of each session on it (at most three sessions; the line names one at a
  time, the newest arrival with new cards). A board that is view only for this person, its history, or presenting: no line and
  nothing asked.

- **How it asks.** A new link, `work.cards` 1.0 (`sdk/js/src/workCards.ts`), provided by Creative as `work.cards.creative`
  and consumed by Canvas, `optional`. One call, `cards`, with exactly `{ back }`, the session's way back as the arrival's last
  stop kept it, which Creative re-checks by its own rule (`checkBack`) and against the sessions it lists. The answer is
  `{ lanes: [{ title, cards: [{ id, text }] }], at }`: lane titles and card words only, at most 8 lanes, 40 cards a lane and 150
  in all (the newest), titles 120 and words 500 characters, within the link's 8 KB
  (`fitWorkCards`, `parseWorkCards`). Each `id` is an opaque hash of the session and the card (`workCardId`), never a room entry
  id or a person's id. The cards come in the order they were written, never by votes.
- **What it never carries.** Names, ids of people, votes, vote counts or order by votes, reactions, anything a veil hides, and
  the cards Builder wrote (`fromApp`). Creative reads its own stored room with presence off (`apps/creative/src/cardsLink.ts`),
  as it does for Feedback comes home, so nobody is put in a room to be asked.
- **Which cards were sent.** Put on a board carries, with Creative's lab on, one optional `cards` field on the hand-off: for each
  group, the ids of the cards it shows, in order. Canvas, with its lab on, keeps them with the arrival on this device
  (`mini.canvas.sessioncards.v1`: the arrival's frames by lane and the card ids, newest 20 arrivals) beside Trail's book, which
  stays as it is. An arrival from before this (no ids) is matched by its words, the label word ("Idea: ") and the vote count
  aside.
- **Lab off.** Creative with its `labsTrail` off does not serve the link or send ids; Canvas with it off keeps nothing, asks
  nothing and shows no line. No new Labs entry.

## Ask the board and the session

Feedback came home one way: the person building the app could read what the review session and the board said, but could not ask
either anything without leaving Builder. Now they can put one question ("Should sign-up come before the tour?") to the review
session, the board, or both at once, and the answers come back under that question.

- **Where.** At the top of the notes list (opened from the strip's **Read**, or its count), one small field with **Ask**. Enter
  sends; Escape clears what was typed, and on an empty field closes the list as Escape does anywhere in it. One line, at most 140
  characters. Nothing new in the strip itself and no new toolbar item. The field shows only when the app has a place that takes
  questions: a review session (Creative answered `notes` for it) whose Creative says it takes questions, or a board (Canvas
  answered `notes` for it) whose Canvas says so. Before any note came back, the strip's one action is **Ask** (lowest priority:
  Update, then Read, then this; its accessible name says where, "Ask the board and the review session"); it opens the same place
  with just the field, the focus in it, and "No notes yet.".
- **Which place.** With one place the field simply says which: "Ask the board…" or "Ask the review session…". Only when both take
  questions do two quiet toggles stand before the field, **Board** and **Review session** (a group named "Where to ask", each a
  pressed or unpressed button in the strip's muted meta type), both on at first, and the field reads "Ask the board and the
  review session…". The last one on cannot be turned off ("Ask at least one place"): a question has to go somewhere. The choice
  lasts while the app is open. An older Canvas (before 1.3) or Creative that does not say it takes questions is simply not
  offered.
- **Waiting.** Questions sent from here that nothing has answered yet stand under the field as "Waiting for answers", with their
  words (from `mini.builder.asks.v1`) and where they went, "On the board", "In the review session" or "On the board and in the
  review session" (one row for a question asked in both places), so the person sees their question went somewhere; once an
  answer comes back the question heads its answers instead, and it is marked answered so it never reads as waiting again.
- **After sending.** One press asks each chosen place. The strip's one live region says "Asked on the board and in the review
  session. Answers will come back here." (or "Asked on the board. …", "Asked in the review session. …") for a few seconds, the
  field clears and keeps the focus. A place that did not take it is named after what went, in plain words, as the in-step line
  does: "The board can't take a question now.", "Canvas didn't answer. Open it and try again.", "The review session can't take a
  question now.", "Creative didn't answer. Open it and try again." (what Builder saw, never "isn't open", which claims what no
  answer said); when nothing went, what was typed stays. Builder keeps the
  questions it asked on this device, the newest ten per app (a question asked in both places is two; `mini.builder.asks.v1`,
  newest 40 apps, with `to: "canvas"` on one asked on the board), only to head their answers.
- **In the session.** The question arrives as one card no person wrote, its words the question and its foot "Question from
  Builder" with Builder's icon, the way the "What changed" card says "From Builder". It goes in the review's **Questions** lane
  ("Anything that is not clear yet."): that is where people already look for what is open, and an answer added below it reads as
  one, whereas the first lane ("Works well") would put a question among praise. A session of a kind without a Questions lane
  gets it in its first lane, where every new card starts. It fades in once for the people looking at the session; with reduced
  motion (the Settings choice, else the system's), or in a hidden frame, it simply appears. The person with that session open in
  Creative sees "Builder asked: Should sign-up come before the tour?" with **Undo**, one step, until someone takes the question
  up (a vote, a reaction, a stack, an edit or an answer). People can vote on it like any card; votes never leave.
- **Answers.** People answer by adding cards the normal way. A card counts as an answer when it sits right under the question in
  its lane, in the order the cards were written (after the question, and before the next question from Builder in that lane), or
  is stacked on it (Card stacks, Labs); a card stacked on an answer answers the same question. Builder's own cards never answer.
  `Answer` on the question's own card (docs/apps/creative.md) answers it too, and that answer comes home the same way.
- **Coming home.** `notes` marks a note that answers a question with `answers: <the question's id>`; the question card itself is
  never a note. Builder groups those notes under the question in the list, "Should sign-up come before the tour? · 2 answers",
  oldest answer first, the group standing where its newest answer would; each answer keeps its place chip ("Creative · Review:
  Launch tracker", "Canvas · Launch board"), Change this, Done and Not now. A question asked on another device, or no longer among
  the ten kept, heads its answers as "An earlier question". A question asked in both places heads the answers from both.
- **Limits.** Only the newest review session started from that app is asked. A view-only session, or one whose live session
  has ended, is refused, as is a fourth question while three from Builder there still have no answer.
- **How it asks.** `work.feedback` 1.3 adds `ask` on `work.feedback.creative` with exactly `{ project, question }`, read strictly
  (`parseWorkFeedbackQuestion`: one line, not empty, at most 140 characters; a line break or control character refuses it rather
  than being cut). The answer is `{ ok: true, id }`, `id` an opaque hash of the session and the card (`questionId`, never a room
  entry id), or `{ ok: false }`. Creative says it has the call with the link feature `ask`; Builder keeps `^1.0.0` and shows the
  field only for a Creative that says so (`workFeedbackSource().asks("creative")`), so an older Creative simply has none.
- **How the card is kept.** `fromApp: { app: "builder", at, ask: true }` and no writer; the validator refuses `ask` with any value
  but `true`, any other key in `fromApp`, and a card with both a writer and an app. It is written through the room the session
  screen has open, or one opened just for this with presence off and closed after.
- **Lab off.** Creative with its `labsTrail` off does not serve the link, so Builder shows no field; Builder with the lab off asks
  nothing and keeps nothing.

On the board:

- **Where it lands.** On the shared board, at that project's newest arrival (as Keeping the board and session in step finds it in
  Trail's book): a new comment thread on the arrival's first frame, pinned to its heading (the text that reads the app's title,
  else its first text that is not the "From Builder · …" line), or to the frame itself. A comment thread is where a board already
  holds questions and replies, and the heading is what the question is about; a sticky would be one more thing to move and would
  not take replies.
- **How it reads.** The thread has no writer. Its header reads "Question from Builder" with Builder's icon, in the muted meta type
  the "Changed in Builder" mark and the kit's trail chips use; its words are the question; the reply field says "Reply to
  Builder". It fades in once for the people looking at the board; with reduced motion (the Settings choice, else the system's),
  or in a hidden frame, it simply appears. The person with the board open sees Canvas's quiet notice "Builder asked: Should
  sign-up come before the tour?" with **Undo**, one step; once someone has replied, Undo says "Someone already replied, so the
  question stays." and leaves it.
- **Answers.** People answer by replying in the thread the normal way. Each reply comes home as a note with `answers: <the
  question's id>` (an opaque hash of the board and the thread, `boardQuestionId`), its words only: no name, no person or room id.
  The question itself is never a note. Resolving the thread on the board is respected: its answers come with `resolved: true`, as
  any resolved note does, and Builder leaves them out. A Canvas review revision reply and Mini's own receipts are not answers.
- **Limits.** Only the newest arrival from that app on the shared board is asked. A view-only board, Board history, or presenting
  is refused (`{ ok: false }`), as is a fourth question while three from Builder there are still open (not resolved); a board
  with no arrival from that project, or with nothing to pin to, is refused too.
- **How it asks.** `work.feedback.canvas` 1.3 serves `ask` with the same `{ project, question }`, read as strictly, and the
  same answer; Canvas's manifest and the catalog said `1.3.0` with `answered`, `update` and `ask` (`1.4.0` with `screen` since A sketch of the screen). Builder asks it only when
  Canvas says so (`workFeedbackSource().asks("canvas")`, `question(project, q, "canvas")`); consumers keep `^1.0.0`.
- **How the thread is kept.** `fromApp: { app: "builder", at, ask: true }` and no `author`; the thread validator refuses any
  other key in `fromApp`, `ask` with any value but `true`, `fromApp` on a reply, and a thread with both an author and an app (the
  same rule as the `changed` mark). It is written with the board's comment room (`ifSeq: 0`); Undo deletes it only while it is
  unchanged and has no reply.
- **Lab off.** Canvas with its `labsTrail` off does not serve the call, so Builder offers only the session.

## Point at the part

Part of the same lab, with no switch of its own. A note that came home about one part of the app ("On “Save”: make it bigger", a
comment on the board's sketch or a card about a part) says which part, but the person still had to find Save in the app. Now,
while such a note in the list is under the pointer, or one of its buttons has the keyboard focus, the live app beside the chat
outlines that part: a soft ring in Mini's accent around every heading, button or field that has those words. Moving off the note,
or the focus leaving it, takes the ring away; so do closing the list, Change this, Done and Not now.

- **What matches.** The app's headings (h1 to h3), buttons and fields, named exactly as `partsOf` names them (the words a board's
  sketch and a session's screen were made from: one line, cut to 60 with "…"), and compared exactly. An app that repeats a label
  has each one outlined. A note whose part the app no longer has shows nothing extra: the note already says what it was about.
  A paragraph that happens to say "Save" is not a part and is never outlined.
- **Calm.** The ring appears, goes or glides; when the part is off screen the app scrolls it into view, smoothly only when motion
  is allowed (Settings, else the system, and the frame's own system setting too). Nothing is added to the note's row: the "On
  Save" it already shows is enough (Simple first).
- **The outline stays on the part.** While a note points, the frame watches the app (a MutationObserver on the body, a
  ResizeObserver on the matched parts) and re-finds and re-places the outline on the next frame, at most once a frame, so a
  re-render, a reflow or a replaced button never leaves it in the wrong place. Changes inside Mini's own overlays are ignored, so
  it never feeds on itself. A part that goes away fades out (simply goes, without motion) and comes back with its words; a part
  that is not there yet appears when it does. Moving from one note to the next while an outline shows, or within 300 ms of it
  going, the first outline glides to the new part (transform and opacity only, 150 ms ease-out) and any others appear; without
  motion it simply moves. Clearing, or the next note, disconnects every observer.
- **Not while building.** While a change is being written the stage shows its own progress, and no ring is drawn or kept.
- **What crosses into the app's frame.** One command on the preview's channel, `point-at`, with exactly the part's words (or
  none, to clear), whether smooth scrolling is allowed, and Mini's accent as a checked colour (`#rgb`, `#rrggbb` or `rgb(r, g, b)`).
  The frame reads it strictly (any other key, type or length is dropped) and only from its parent. The words are compared with
  the page's parts, never put into it as markup or a selector. The overlay (`[data-mini-pointat]`) takes no clicks, is the only
  thing it adds to the page, and is removed when cleared; Show where it changed and Watch it work leave it out of what they note.
  It is left out of the smoke run and of installed packages.
- **Lab off.** With Builder's `labsTrail` off, the script is not in the preview and nothing is sent.

Code: `apps/builder/src/core/pointAt.ts` (the matching rule `partWords`/`findParts`, the command `pointAtMessage`/`readPointAt`,
the colour check, and the frame script `bootPointAt`; the frame runs the same functions from their source text), `core/preview.ts`
(`buildAppDoc` option `pointAt`), `ui/usePreview.ts`, `ui/PreviewPane.tsx` (`AppStage` `pointAt`), `ui/AroundThisApp.tsx`
(`onPoint`), `ui/App.tsx`. Tests: `apps/builder/test/pointAt.test.tsx`.

## Make an app from a sketch

Part of the same lab, with no switch of its own. A sketch of the screen went one way: Builder drew an app on a board. Now a person
can go the other way and draw the screen first. On a board they put a frame and, inside it, a text for a heading, a box in the
accent colour for a button and an outlined box for a field, the same look A sketch of the screen uses; with that one frame
selected, **Make an app from this** sends Builder the screen as well as the words.

- **What reads as a screen.** Exactly one frame selected, every shape directly inside it a text or a box (`kindOfShape`: a text is
  a heading, a box filled with the accent a button, any other box a field), and at least one with words. Any frame qualifies,
  also a "Screen" Builder put there earlier, so a sketch people changed goes back with their changes. A frame holding a sticky, a
  line, an image or another frame is a board of ideas and goes as it always did. A part Update dimmed as "Not in the app now" is
  left out.
- **The prompt.** The same head, then the parts in order, in place of "It should cover": "In this order, top to bottom:" and one
  line each, "- Heading “Tally”", "- Field “Name”", "- Button “Add”". Whole lines only, within Builder's 2000 characters; what does
  not fit ends as "- and 3 more parts".
- **On Start.** Under the note that says where the words came from, a small quiet card, **Sketched on the board · 4 parts**: the
  parts top to bottom, a heading as text, a button as a small accent pill, a field as an outlined box with its label inside, the
  same picture the review session shows. It is only a picture, a list a screen reader reads as "Heading: Tally", "Button: Add".
  A long sketch shows its first six parts and **Show all 12** opens the rest in place. The parts arrive a beat apart, top to
  bottom, the way the Trail chips walk a path; with reduced motion (the Settings choice, else the system's), or in a hidden frame,
  they simply appear. Dismissing the note takes the card with it; the words stay in the box.
- **After Make it.** The new app keeps the sketch on this device. Once the app is built, its headings, buttons and fields
  (`partsOf`) are compared with the sketch's the way the Sketch panel compares them (`core/sketchDiff.ts`, below): by kind and
  words, case and the punctuation around them aside, counting repeats, then a part the app gave other words in its place counts as
  in the app, so the note and the panel give one answer. While any sketched part is missing, the notes list has **one** note from the board, "From the sketch: 2 parts aren't in the
  app yet: Button “Export”, Field “Due date”", with its chip opening the board. Its one action is **Add them** (in place of
  Change this), which puts a plain request in the chat box and waits: "Add the parts from the sketch that aren't in the app yet,
  where the sketch has them: a button “Export” after the button “Add”, and a field “Due date” after the button “Export”." Each
  part's place is the part before it in the sketch (else the one after it). The note counts in the strip like any other, Done
  keeps it away for that app on this device (the same Done list as every note; nothing is told to Canvas, since nothing was
  written there) and Not now for this visit. It goes by itself once the app has every sketched part. The strip gains no action.
- **How it travels.** The hand-off from Canvas gains one optional field, `screen`, after `prefill`: exactly the shape Builder's
  own sketch uses (at most 40 parts, each `{ k, t }`, `k` one of `heading`, `button`, `field`, `t` cut to 60). Canvas sends it only
  with its lab on (`apps/canvas/src/sketchToApp.ts` `selectionScreen`, `handoff.ts` `sketchPrefill`); Builder reads it only with
  its lab on and only from Canvas (`readPromptArrival` with `{ screen }`, `readWorkScreen`: a part with any other key or kind is
  left out, and a bad screen is no screen, never a refusal).
- **Kept.** `mini.builder.sketches.v1`, `{ v: 1, projects: [{ project, at, title, screen, back? }] }`, newest 20 apps, read
  strictly (a bad project, time, name or screen drops the record; a way back Builder would not open is left off). Only the board's
  words and its way back: no names, ids of people, votes or comments.
- **Lab off.** Canvas with its `labsTrail` off sends no screen and the prompt as before; Builder with its lab off reads none,
  shows no card, keeps nothing and shows no note.

## The sketch knows its app

Part of the same lab, with no switch of its own. Make an app from a sketch sent a person's own frame to Builder, but until now the
two forgot each other once the app was made: the frame stayed a drawing, and Put on a board drew the app again beside it as a
second "Screen". Now the frame a person drew and the app made from it stay one thing.

- **Builder says which frame became which app.** Once the app made from a sketch is built and named (the app exists, its project
  is known, nothing is building), Builder tells Canvas once over `work.feedback.canvas`: `made` (1.5, feature `made`) with
  exactly `{ frame, board?, project, name }`, the frame and board as the hand-off's way back named them, the app's name one line
  of at most 120 characters. Builder offers it only to a Canvas that lists `made`; an older or absent Canvas reads as no answer,
  quietly, and is tried again the next time the app is opened. An answer, kept or refused, marks the sketch `told: true` in
  `mini.builder.sketches.v1` (read as exactly `true`, else as not told; older records read as before), so it is never sent twice.
  Nothing shows in Builder either way.
- **Canvas keeps the frame as the app's sketch.** It checks the frame is one shape on that board and a frame (else `{ ok: false }`:
  no such frame, not a frame, a board that is not open here, or a frame with nothing in it), then writes what a "Screen" Builder
  drew would have left: an entry in Trail's book against the frame whose last stop is the app (its name and way back), and an
  in-step record whose `sketch` holds the frame and each text or box in it by kind and words, top to bottom
  (`apps/canvas/src/sketchMade.ts`). So the changes people draw on it come home, comments on it reach that app, and Update keeps it
  in step, all unchanged. Told twice, the record already kept stays, so changes drawn since are still measured from it. The shared
  board is read with presence off when it is not open; a copy board only while it is the board open here.
- **The frame itself says so, for everyone.** Canvas also writes the fact on the frame in the board, one optional field on frames
  only: `madeIn: { app: "builder", name, at }`, the app's own name (one line, at most 120 characters) and when, checked strictly
  (any other key, a field on anything but a frame, or a name off those rules is refused; `validMadeIn` in
  `apps/canvas/src/model.ts`). No project id and nothing about any person is in the board. It is one update op on the frame: on the
  board open here, through its edits as one step of Undo, as Keeping the board in step writes (mid-gesture, with its history open
  or presenting, the one field goes straight to the room, merged); when the shared board is not open here, through its room opened
  once with presence off, merged over the frame as stored; on a board this person can only view, not at all
  (`apps/canvas/src/madeIn.ts`). Told again with the app's new name, the field follows it. A copy of the frame never carries it:
  Duplicate, Pour, bringing shapes back from the board's history as a copy, and a copy of the whole board all leave it off, since a
  copy is not what the app was made from. Exports draw shapes only, so the mark is never in a picture.
- **The mark.** Just below the frame's bottom-left corner, a quiet pill: Builder's icon and **Made in Builder · Tally**, in the
  muted meta type of the "Changed in Builder" mark. It is a real button named for what it does ("Made in Builder · Tally, open it in
  Builder") that opens the app in Builder through its way back (`{ project }`), checked again by Builder. It follows the frame
  through a pan, a zoom or a drag, placed by the board's draw loop beside the comment markers. A mark that arrives while the board
  is on screen fades up once, the way comment markers drop in; with reduced motion (the Settings choice, else the system's), or in
  a hidden frame, it simply appears; marks already there when the board opens do not move; print leaves it out. Everyone on the
  board sees it, read from the frame's `madeIn`. Only the device Builder told knows the app's project (Trail's book), so only there
  is it the button; anywhere else it is the same pill as plain words ("Made in Builder · Tally"), with no pointer, hover or press.
  Deleting the frame takes the mark with it, and taking the field off (the board's Undo of that step) takes the mark away.
- **One frame, not two.** When Builder later puts that app on the board (Put on a board) and this board already keeps a sketch for
  it (one a person drew, or a "Screen" Builder drew earlier), Canvas brings that frame in step, as Update does, instead of drawing
  a second: new parts at their place in page order, gone ones dimmed "Not in the app now", a person's moves never undone, one Undo
  step. The frame is selected and brought into view; when nothing changed, the notice says "Its sketch on the board already shows
  it as it is now." A sketch someone deleted, or a copy board, is drawn anew as always.
- **What travels.** Only the board's own ids for the frame, the copy board's name, the project and the app's own name: never who
  drew the frame, a cursor, a vote or a comment. Of these, only the app's name and when go into the board for others to see.
- **Lab off.** Builder with its `labsTrail` off tells nothing; Canvas with its lab off does not serve `made`, shows no mark and
  draws an arrival as before.

## Where this app is

Part of the same lab (Builder `labsTrail`), with no switch of its own. Builder knows, from its own books and the `work.feedback`
answers, every place an app it made has gone: the board it was put on, the review session it was sent to, the sketch it was
made from. The strip under the app's name says at most one thing about all of that. This gathers it in one quiet place, without
adding to the strip:

- **The app's own chip.** The last chip of the path ("… › Builder · Tally") becomes a button once Builder knows at least one
  place, named "Where Tally is" (it says whether its panel is open). An app that came from no hand-off but was sent somewhere
  shows that one chip on its own, since there is no other way in. With no place known, or the lab off, the chip stays plain
  words and nothing opens. Left, Right, Home and End reach it like the other chips.
- **The panel.** Pressed, it opens a small panel under the chip, the kit's Popover as a dialog named "Where Tally is": the focus
  moves to its first action and goes back to the chip when it closes; Escape or a press outside closes it. One row per place,
  always in this order: the board, the review session, the talk about the differences (when there is one, see The talk in Where
  this app is), the sketch. Each row is the app's mark (Canvas or Creative), the place's
  name there ("Launch board", "Spring launch review", the sketch's name; "The board" or "The review session" until that place
  has answered), its state in a short phrase, and exactly one action:
  - the state: "Sent this version" or "Sent an older version" (what this device sent there, from Builder's own books, never a
    claim about what that place shows now; only where this device sent the app, so there is something to compare; else "Sent
    here"), then "3 notes" from there, else "1 question waiting" there; the sketch says "Sketched here" and
    its own note ("· 1 note") while the app lacks parts it has;
  - the action: **Update** where this device sent that place an older version, which does what the strip's Update does for that place only;
    else **Open**, through the re-checked way back, which closes the panel; else nothing, when Builder has no way back to it yet.
    The button stays the same element when Update turns into Open, so the focus stays on the row (a row left with no action
    hands the focus to the panel).
- **Update says what it did, in its row.** While an Update is on its way, its button reads "Updating…" (read out "Updating the
  board") and every Update in the panel is `aria-disabled`, so the focus stays and a second press does nothing. When it is done,
  the row says the result under its state in a polite live region of its own ("Updated", "Canvas board not confirmed", "Canvas
  couldn't update the board"), and the strip's live region says it too, even while the other place is still behind. Once
  Builder's books say the place has this version, the row's state reads "Sent this version" and its action becomes Open (or
  none). The words stay while the panel is open; a failed one keeps its Update for another try.
- **Notes from one place.** A row's notes count ("3 notes") is a quiet link, the kit's muted link button in the state's own
  words, named "3 notes from Launch board"; it is not a second action (each row still has one). Pressed, it closes the panel and
  opens the strip's notes list showing only that place's notes, under one line naming it ("Notes from Launch board", which takes
  the focus) with a "Show all notes" link that clears it. While it shows one place, the question field and the questions still
  waiting step aside. The strip's own Read always means every note: pressed while one place's show, it shows them all. The
  filter is view state only: closing the list, Change this or Show all clears it, it is never kept, and when the last note from
  that place leaves, the list shows all again. A count of questions waiting stays plain words.
- **Motion.** The panel fades and scales in as every kit popover does; its rows arrive a beat apart, like the Trail chips. With
  reduced motion (the Settings choice, else the system's), or in a hidden frame, nothing moves. Kit tokens only; the action is
  the kit's link button in the accent, as the strip's own.
- **Nothing new travels or is kept.** It reads only what Builder already has: the books of what was sent to the board and the
  session (`mini.builder.boards.v1`, `mini.builder.sessions.v1`), the last `notes` answers (their names and ways back), the
  questions asked here (`mini.builder.asks.v1`) and the sketch (`mini.builder.sketches.v1`). No new link call, no new key. (The
  talk's row, added later, asks two small things; see The talk in Where this app is.)
- **Lab off.** No button and no panel; the working screen shows no strip at all.

Code: `apps/builder/src/core/whereItIs.ts` (which places, their state and their one action), `ui/WhereItIs.tsx` (the panel, drawn
by the kit's `TrailWhere` since One look, and `useWhereItIs`, which gives the kit Trail's `here.open`), `ui/kit/src/trail.tsx` (`TrailHereOpen`:
the last chip as a button), with `sentTo` and `update(only)` (which answers each place's result) in `ui/BoardInStep.tsx`, `answers` in `ui/FeedbackHome.tsx`,
and the `notesFrom` place filter of the notes list in `ui/AroundThisApp.tsx` (with `notesFrom`, `stateParts` and `rowUpdated` in
`core/whereItIs.ts`). Tests:
`apps/builder/test/whereItIs.test.ts`, `whereItIs.ui.test.tsx`, `ui/kit/src/trail.test.tsx`.

## The board's sketch since you looked

Part of the same lab (Canvas `labsTrail`), with no switch of its own and no new Labs entry. Builder's Update keeps a sketch of an
app's screen on a board in step (Keeping the board and session in step, A sketch of the screen), and the person with the board in
front of them sees "Updated from Builder: 2 new, 1 not in the app now". But an Update often runs while that person is away:
Canvas hidden behind another app, or parked by the shell. Coming back, the board had simply changed. This is the board's
counterpart of Since you last looked in the review session (`apps/creative/src/peekSince.ts`):

- **The line.** On coming back to the board, one quiet line in the board's notice place, where "3 new cards in Spring launch ·
  Bring them in" shows: Builder's icon and "Builder changed 3 parts of “Screen” since you looked · **Show me**", with a Dismiss.
  It names the frame by its own name, so a sketch someone drew and made into an app reads as theirs ("of “Sign-up idea”"). One
  frame at a time; the next frame with changes, if any, takes the line once this one is seen. It waits behind every other notice,
  so the arrival's own note or an Undo always comes first.
- **Show me.** Brings the frame into view, gently (the board's usual ease; with reduced motion, the Settings choice, else the
  system's, it jumps), and draws a soft accent halo around every part that changed, the way new parts light up after an Update:
  the parts added, a renamed part and the dimmed part it replaced, and the parts taken off. The halo comes up, holds about three
  seconds and fades. With reduced motion it is a still outline that stays until the next press, key or scroll. A screen reader
  hears the line, then each change: "Field “Date”, new. Button “Sign in”, renamed from “Log in”. Button “Delete”, taken off."
  The focus goes to the board.
- **All at once, not one by one.** A sketch is about as wide as a phone and fits on one screen, so every changed part is in view
  together once the frame is. Stepping through them would add a mode, keys to learn and a way out of it, for three or four parts
  the eye takes in at a glance; one move, one halo, gone by itself, is the calmer choice.
- **What counts as seen.** A sketch frame that has been on screen for 1.5 seconds with Canvas shown (the same moment as the review
  session's sketch); pressing Show me; Dismiss. The line already up stays while someone may be reading it, until Show me, Dismiss
  or the next return. The first look at a frame keeps what the board shows then and marks nothing.
- **Only what Builder did.** Builder changes a sketch in three ways only: it adds a part, dims one as "Not in the app now", or
  lifts the dim when the part comes back. It never rewrites a part's words or deletes a shape. So the parts are compared by the
  board's own ids against the in-step record (`mini.canvas.instep.v1`, its `sketch`), which knows which shapes are the app's and
  the app's words for them: words people wrote over a part keep the app's words here, so their edit is never news; a part people
  deleted, moved out of the frame or drew themselves is left out; and a shape people had drawn in the frame that the app later took
  up is not news either. What is left is read with the review session's rule: the same kind and words is the same part; of the
  rest, a part added and a part taken off of the same kind at the same place among the parts of that kind (the second button then
  and now) were renamed, "Log in" to "Sign in"; the rest were added or taken off. A rename is one change.
- **Where it is kept.** On this device only (`mini.canvas.sketchseen.v1`): per board and frame, the app's parts as last seen, each
  its id, kind and the app's words, and the ids of the other shapes with words in the frame then; the newest 40 frames. Read
  strictly: another version, an unknown key, an id, kind or word off the rules drops the entry, and with nothing kept the next
  look is a first look. Nothing is sent and nothing is written into the board: the halo is drawn over the board's picture by its
  draw loop (`halo` beside `light`), never into the doc, and other people on the board see nothing of it.
- **When it looks.** When a board opens here and has loaded, and when Canvas is shown again after being hidden. Not
  with Board history open, while presenting, or for a sketch this device does not keep in step (another device's
  arrival).
- **Lab off.** Nothing is kept, nothing is looked at, and no line shows.

Code: `apps/canvas/src/sketchSince.ts` (the rule `sinceSeen`, `appView`, `heldSketches`, the kept record `readSeen`/`keepSeen`,
the words and the halo's curve), `SketchSinceLine.tsx` (`useSketchSince`, `SketchSinceLine`, `clearOnNextTouch`), `useDrawLoop.ts`
(`halo`), `BoardView.tsx` (the notice place) and `App.tsx` (Show me). Tests: `apps/canvas/test/sketchSince.test.tsx`.

## Review a sketch before it's built

Part of the same lab (Canvas and Creative `labsTrail`), with no switch of its own and no new Labs entry. Make an app from a sketch
lets a person draw a screen on a board and send it to Builder. Often they want people to look at it first. Until now, **Start a
session about this** on that frame sent its words to Creative as starting cards of a brainstorm, "Tally", "Name", "Add", which say
what is on the screen but not how it looks, and land among ideas as if they were ideas. Now the session gets the sketch itself:

- **What reads as a screen.** The same rule as Make an app from a sketch (`selectionScreen`): exactly one frame selected, every
  shape directly inside it a text or a box, at least one with words. Anything else goes as it always did: a brainstorm with the
  words as cards.
- **A review, with no starting cards.** The person is reviewing a design, so the sheet in Creative opens on **Review** (they can
  still choose another kind) and says "The session starts with the sketch from the board and no cards. People add what they
  think once it is open." The parts are not also sent as cards: the sketch already shows every part, in place and in order, and
  cards of bare labels would be noise in "Works well" that people would have to delete before they wrote anything. An empty
  review with the sketch open is the calmer start: one thing to look at, and the next step is pressing a part to say something.
- **In the session.** Under the title, the same quiet line and small phone-shaped card as The screen in the session, with
  Canvas's icon and the plain words **Sketched on the board** (the app's is "The app's screen"); its name is the frame's
  ("Sketch of Sign-up idea"), its title "A sketch of Sign-up idea as drawn on the board". It is open the first time, since the
  sketch is what the session is about, and stays as the person left it once they close or open it (`creative.screenPeek.<session>`,
  now `"0"` for closed as well as `"1"` for open; the app's screen still starts closed). It shows in whichever kind the person
  started, because they chose to review this sketch, whereas the app's screen shows only in a review.
- **The same as for an app.** A part is pressed to write a card about it, which starts in **To change** with the part's chip (A
  card about a part); a part shows how many cards are about it; Since you last looked marks what changed for each person. Only
  where the person can write, as before.
- **Sent again.** Sending the frame again offers a new session with the screen as it is then; nothing links the two sessions yet.
  The kept entry is written whole, so writing it again replaces it.
- **How it travels.** The hand-off to Creative gains one optional field, `screen`, after `cards`: the parts in page order, exactly
  the shape and limits Make an app from a sketch sends (at most 40 `{ k, t }`, words cut to 60), with `kind: "review"` and
  `cards: []`. Canvas sends it only with its lab on and only for a frame that reads as a screen (`toCreative`). Creative reads it
  only with its lab on, only from Canvas and only for a review (`arrivalSketch`, `readWorkScreen`: a part with any other key or
  kind is left out, and a bad screen is no screen, never a refusal). An older Creative, or one with its lab off, ignores the
  field and starts an empty review.
- **Where it is kept.** In the session's own room, under its own id `sketch`, one entry `{ t: "sketch", from: "canvas", title,
  screen, at }`: the frame's name on one line of at most 120, the parts read as strictly as the app's screen under `o:builder`,
  and the time. The room's validator refuses any other key, another source, a person, and the entry under any other id; the id
  holds nothing else. Sessions without it read as before. If a session ever held both, the app's screen is shown.
- **Only the board's words.** The frame's name and its parts. No person, no shape id, no comment, no vote.
- **Lab off.** Canvas with its `labsTrail` off sends a brainstorm with the words as cards, exactly as before. Creative with it off
  reads no sketch, keeps none and shows none; a sketch already kept stays in the session's room and shows again when the lab is
  turned on.
- **Next.** When that sketch later becomes an app, the review session follows it: see The review follows the sketch into the
  app, below.

Code: `apps/canvas/src/handoff.ts` (`toCreative` with `screen`), `App.tsx` (`sendSelection`); `apps/creative/src/sketchSession.ts`
(`arrivalSketch`, `sketchEntry`, `keptSketch`, `keepSketch`), `model.ts` (`SketchEntry`, `SKETCH_ID`, `isSketchEntry`),
`ScreenPeek.tsx` (`peekView`, `SKETCH_PEEK_LABEL`, open the first time), `App.tsx` and `StartOffer.tsx`. Tests:
`apps/canvas/test/sketchToReview.test.tsx`, `apps/creative/test/sketchSession.test.tsx`.

## The review follows the sketch into the app

Part of the same lab (Canvas, Creative and Builder `labsTrail`), with no switch of its own and no new Labs entry. A person can
draw a screen, have people review the sketch in a Creative session, and then make the app from the same frame. Until now the
review stayed behind: its cards never reached the app, and the app's own review started empty. Now the sketch's review session
becomes the app's review session.

- **A key, not a session.** Canvas never learns which session Creative started from its hand-off (the person may start it, not
  start it, or pick another kind). So "Start a session about this" on a frame that reads as a screen sends one more field,
  `sketchKey`: 16 random letters and digits, made fresh for each send, that say nothing about the board, the frame or anyone.
  Canvas keeps on this device which frame on which board got which key (`mini.canvas.sketchreviews.v1`,
  `{ v: 1, reviews: [{ board, frame, sketchKey, at }] }`, the newest 40, one per frame; read strictly, a bad entry dropped).
  Sending the frame for review again gives it a new key, so the newest review is the one that follows.
- **Carried by the sketch.** "Make an app from this" on the same frame then adds `review: { sketchKey }` to Builder's hand-off,
  only when the device has a key for that frame. Builder reads it only with its lab on, only from Canvas and only with a sketch,
  exactly `{ sketchKey }` (anything else is no review, never a refusal; `readSketchReview`), and keeps it with the sketch it keeps
  for the new app (`review` in `mini.builder.sketches.v1`; older records read as before).
- **Creative keeps the key with the sketch.** Creative reads `sketchKey` only with its lab on, only from Canvas and only for a
  review, keeps it on the session's `sketch` entry (one optional field, exactly 16 letters and digits; entries without it read as
  before), and notes on this device which session the key started (`mini.creative.sketchreviews.v1`, the newest 40, read strictly).
- **Builder tells Creative once.** Once the app is built and named, beside telling Canvas `made`, Builder tells Creative `made`
  over `work.feedback.creative` (1.5, feature `made`) with exactly `{ sketchKey, project, name, screen? }`: the key, the app, its
  name on one line of at most 120, and its parts in page order as Update sends them (cut to fit when long, dropped when they still
  do not). Only a Creative that lists `made` is asked; an older or absent one is no answer, quietly, and is tried again the next
  time the app is opened. An answer, taken or refused, marks the sketch `reviewTold: true`, so it is never sent twice.
- **The session becomes the app's.** Creative finds the session by the key: noted on this device, listed in this workspace, and
  its `sketch` entry carrying the same key, so a key alone reaches nothing else. It writes what a review started from Builder
  keeps (`o:builder`): the app's name, its parts by kind as the outline ("Headings", "Buttons", "Fields", as Builder describes a
  sketched app) and its screen. A session open here is written through its room; else its room is opened once with presence off.
  No such session, a view-only one, or another key: `{ ok: false }`, nothing changes. Told again for the same app, nothing is
  written again, so an Update made since is never undone. Creative then notes the session as that app's, so every path that finds
  "the sessions from that Builder app" finds it too (`linkedBook`): Feedback comes home reads its cards as notes, cards written
  about a part of the sketch come home as notes about that part, and Update and Ask the session reach it. The session's own trail
  is left as it was: it came from the board.
- **A place of the app's.** Taken, Builder records the session as a place the app was sent to, exactly as Get feedback does
  (`sessions`, the outline and screen as told), so Where this app is lists it and Update keeps it in step.
- **In the session.** The peek's line becomes "The app's screen", open as the sketch was, in whichever kind the session is. Inside
  the open card, one small control, **The app** / **The sketch**, shows the sketch as drawn on the board again. It is view state
  for this visit, never kept; Since you last looked follows the app's screen only. A session with only one of the two shows no
  control.
- **What travels.** A random key, the app's project and name, its parts' words. Never a person, a card, a vote or a board id.
- **Lab off.** Canvas makes and sends no key and keeps none, and Make an app from this carries no `review`. Creative keeps no
  key and does not serve `made`. Builder reads no review and tells nothing.

Code: `apps/canvas/src/sketchReview.ts` with `toCreative` and `toBuilder` in `handoff.ts` and `sendSelection` in `App.tsx`;
`apps/creative/src/reviewFollows.ts` (`arrivalSketchKey`, `followSketch`, `linkedBook`), `sketchSession.ts`, `model.ts`
(`SketchEntry.sketchKey`), `ScreenPeek.tsx` (`PEEK_SIDES`), `feedbackLink.ts`, `sessionInStep.ts` and `askLink.ts`;
`apps/builder/src/core/reviewFollows.ts`, `core/arrivedSketch.ts`, `core/handoff.ts`, `ui/reviewHome.ts` (`useTellReviewMade`);
`sdk/js/src/workFeedback.ts` (`WorkReviewMade`, `parseWorkFeedbackReviewMade`). Tests: `apps/canvas/test/sketchReview.test.tsx`,
`apps/creative/test/reviewFollows.test.tsx`, `apps/builder/test/reviewMade.test.tsx`, `sdk/js/test/workFeedback.test.ts` and
`ui/shell/src/state/workFeedbackMixed.test.ts`.

## The sketch beside the app

Part of the same lab (Builder `labsTrail`), with no switch of its own and no new Labs entry. The "From the sketch" note says what
a sketch has that the app lacks, but not how the two line up. An app made from a sketch now gets one quiet **Sketch** toggle in the
preview's own bar (after Compare, before Data; the bar stays within its six controls, so it needs no "More"). It opens a narrow
panel beside the live app, "The sketch", with one line on top ("4 of 6 sketched parts are in the app; 1 has other words.") and
the sketch part for part in page order, each row its words over its kind and state: **In the app**; renamed, "Sketch: Log in ·
App: Sign in"; **Not in the app yet**, with one action, **Add it**, which puts the "From the sketch" note's Add them request for
that one part in the chat box and waits; then, under a hairline, what only the app has, **Added in the app**. A row the app has
outlines that part in the preview while it is under the pointer or has the focus (Point at the part, by the app's own words), and
the outline goes on leave, blur or close. Opening moves the focus into the panel; Escape, Close or the toggle shut it and give the
focus back to the toggle. It fades and slides in over the kit's layout duration (140 ms, opacity and transform only); with reduced
motion, or in a hidden frame, it simply appears. Matching (`core/sketchDiff.ts`, since What the app changed from the sketch the SDK's `compareWorkScreens`) is two plain passes: the same kind and words
first (case, space and the punctuation around them aside, as the note matches, repeats counted), then, of what is left, the same
kind in order, only between the app places of the sketched parts around it that were already matched, so a part is never paired
across one both have. Both lists are read strictly (exactly `{ k, t }`, a known kind, words cut to 60; a sketch of 1 to 40 parts):
anything malformed shows nothing rather than half a sketch. No sketch, an empty one, an app not built yet, or the lab off: no
toggle; nothing new is read or kept. Code: `apps/builder/src/core/sketchDiff.ts`, `ui/SketchBeside.tsx` and `SketchBeside.css`, the
`beside` slot of `AppStage` in `ui/PreviewPane.tsx`. Tests: `apps/builder/test/sketchDiff.test.ts`, `sketchBeside.test.tsx`.

## What the app changed from the sketch

Part of the same lab (Creative `labsTrail`, with Builder's for the panel), with no switch of its own and no new Labs entry. A
review session that began on a board sketch keeps the app made from it too (The review follows the sketch into the app), and the
peek's open card shows one or the other with **The app** / **The sketch**. People had to compare the two by eye. Now:

- **One line** under the control, the same on both sides, in plain words: "The app keeps 4 of 6 sketched parts, 1 with other
  words, and adds 1 part that isn't in the sketch." ("The app keeps all 6 sketched parts." when they agree.)
- **A quiet mark** after the words of each part that differs, small and muted: on the app's side "Sketch: Log in" for a part with
  other words and "Not in the sketch" for one the sketch never had; on the sketch's side "Not in the app yet" and "App: Sign in".
  The words are Builder's panel's ("Sketch: Log in · App: Sign in"), not "New" or "was", which Since you last looked already uses
  for changes since this person looked; on a part that has a mark of that, it comes first and the sketch's mark shows once it is
  Seen. Marks are words, never colour alone, and a screen reader hears each right after the part ("Button: Sign in, in the
  sketch: Log in"), also in a pressable part's name. Pressing a part still starts a card about it.
- **One answer everywhere.** The matching moved from Builder into the SDK (`compareWorkScreens` in
  `sdk/js/src/workScreenCompare.ts`, with `workWordsKey` and `readWorkParts`): the same two passes as The sketch beside the app,
  pure and deterministic, kinds and words only, both lists read strictly. Builder's `core/sketchDiff.ts` keeps its API and its
  words and delegates to it, so the panel, the "From the sketch" note and the session never disagree; `arrivedSketch.ts` and
  `sketchDiff.ts` no longer import each other.
- **Nothing kept, nothing sent.** It is read from the two screens the session already keeps, each time it is drawn.
- **No sketch, only one of the two, or the lab off:** nothing changes.

Code: `sdk/js/src/workScreenCompare.ts`; `apps/creative/src/peekCompare.ts` (`peekCompare`, `compareSummary`, `markText`,
`markNote`), `ScreenPeek.tsx` and `ScreenPeek.css`; `apps/builder/src/core/sketchDiff.ts`. Tests: `sdk/js/test/workScreenCompare.test.ts`,
`apps/creative/test/peekCompare.test.tsx`, `apps/builder/test/sketchDiff.test.ts`.

## The board remembers the sketch

Part of the same lab (Canvas `labsTrail`), with no switch of its own and no new Labs entry. A frame a Builder app was made from
says so ("Made in Builder · Tally", The sketch knows its app), and Update and Put on a board then keep that frame in step with the
app: new parts go in, gone ones are dimmed. Little by little the board stops showing what was first drawn. Now the frame keeps it:

- **Kept once, on the board.** When Canvas first marks a frame as made, the same update op also writes one optional field on the
  frame, `sketched`: its parts as drawn then, `[{ k, t }]` in page order (the texts and boxes with words directly in it, top to
  bottom, a part dimmed as not in an app left out; `k` heading, button or field, as Make an app from this reads them), 1 to 40
  parts, each cut to 60 characters (`sketchedFrom` in `sketchMade.ts`, `madeInOps` in `madeIn.ts`). Kinds and words only, no
  ids, no person. It is never rewritten: not by a new name for the app, not by Update or Put on a board, and a frame marked before
  this milestone simply has none (no line, nothing invented). Undo of the mark takes both away; Undo of an Update leaves it.
- **Read strictly.** `readSketched` (`model.ts`) reads exactly a list of 1 to 40 `{ k, t }`, a known kind and words of one line,
  1 to 60 characters with no space at either end. Anything else is read as none, and the rest of the frame stands: the board's
  validator does not refuse a frame for it (a connector carrying it is refused, as with the other box fields). A copy of the
  frame (Duplicate, Pour, from the board's history, a copy board) leaves it off with `madeIn` (`withoutMadeIn`).
- **The line.** Beside the made mark, one quiet pill in the same look, "Keeps 4 of 6 sketched parts" (", adds 1" when the app has
  parts the sketch did not): the kept parts against the parts the frame shows now (dimmed ones left out), with the SDK's
  `compareWorkScreens`, so it gives the answer Builder's Sketch panel and Creative's peek give. While the frame still shows exactly
  the sketch, there is no line. It is a real button ("Keeps 4 of 6 sketched parts, compare the sketch with the app").
- **The list.** Pressed, it opens the kit's Popover as a dialog, "The sketch and the app": one sentence ("The app keeps 4 of 6
  sketched parts, 1 with other words, and adds 1 part that isn't in the sketch."), the sketch's parts in order, each its words over
  its kind and state ("Field · Not in the app yet", "Sketch: Log in · App: Sign in" over "Button · Other words in the app"),
  then, under a hairline, what only the app has ("Added in the app"). States are words, never colour alone. It reads, with one
  action at the end, Talk it over (below), so a board this person can only view, or a device Builder never told (where the mark is
  words only), shows it too. The
  focus moves into the panel; Escape or a press outside closes it and gives the focus back to the line. Kit tokens only; the panel
  moves as every kit pop-up does, and with reduced motion it simply appears. Print leaves the line out.
- **Lab off.** No line and no list; nothing new is read. `made` is not served, so nothing new is written either.

Code: `apps/canvas/src/sketchKept.ts` (`keptCompare`, `keptLine`, `keptSummary`), `KeptLine.tsx` and `sketchKept.css`, with
`readSketched` in `model.ts`, `madeInOps`/`withoutMadeIn` in `madeIn.ts` and `sketchedFrom` in `sketchMade.ts`. Tests:
`apps/canvas/test/sketchKept.test.ts` and `sketchMade.test.tsx`.

## Talk over the differences

Part of the same lab (Canvas and Creative `labsTrail`), with no switch of its own and no new Labs entry. "Saved sketch and current frame"
says how the app now differs from what was first drawn, but a list on a board is read by one person at a time. The people who
drew the sketch and the people who built the app need to talk the differences over. Now the list leads straight there:

- **One action.** Under the list, after a hairline, one quiet button (the kit's ghost button, small, Creative's icon): **Talk it
  over**. It shows only when there is a difference, so a frame that still shows exactly its sketch (no line at all) and a list with
  nothing to talk over have none. Pressed, it closes the list and does what **Start a session about this** does for that one frame
  (`sendSelection` in `App.tsx`, the same outline, way back, Trail and `toCreative`): Creative offers a review with the frame's parts
  as they are now as its sketch ("Sketched on the board"), and with first cards seeded from the differences.
- **The cards, in plain words.** One per difference, in the list's order (the sketch's parts, then what only the app has), at most
  12; each is about its part, so it shows that part's chip ("About: Field “Due date”") as any card about a part does:
  - not in the app yet: "Not in this frame now: the field “Due date”", about the sketched part;
  - other words: "Sketch said “Log in”, this frame says “Sign in”", about the app's part;
  - added in the app: "Only in this frame: the button “Export”", about the app's part.
  Words only: no names, ids or votes.
- **On the sheet.** Creative's "Start a session about this" sheet lists them under "Cards about what differs, in To change", each
  ticked like any starting card, so the person can leave any out before Start session.
- **In the session.** They are ordinary cards, written by the person who started the session, in the lane a card about a part
  starts in (a review's **To change**; another kind's first lane), each keeping its part (`about`). People react to, move, vote on,
  stack and answer them as any card. The notice says "3 cards from Canvas added to To change." The session is the board's, not
  the app's: nothing tells Builder about it, so its cards do not come home as notes (a later step could link it as The review
  follows the sketch into the app does).
- **A new session the first time.** Start a session about this always offers a new session, also for a frame sent for review
  before (it makes a new sketch key each time, The review follows the sketch into the app). Talk it over did too at first; it now
  picks an earlier talk about the same frame up again (Pick the talk up again, below). It sends no sketch key at all: the app is already made, so there is no later app for this review to follow
  into, and the frame's key from an earlier review stays as it was.
- **How it travels.** One optional field on the hand-off to Creative, after `screen`: `seeded: { v: 1, cards: [{ text, part? }] }`,
  `text` the card's words (Creative's card limit, 500 characters), `part` exactly `{ k, t }` (`heading`, `button` or `field`, one
  line of at most 60), with `kind: "review"`, `cards: []` and `screen` as for any sketch (`toCreativeTalk` in
  `apps/canvas/src/talkOver.ts`). Creative reads it only with its lab on, only from Canvas and only for a review
  (`arrivalSeeds` in `apps/creative/src/talkOver.ts`), strictly: anything but exactly `{ v: 1, cards }` is no seeded cards; a card
  with another key, no words, words over the limit or a part that does not read as a card keeps one (`isCardAbout`) is dropped on
  its own; at most 12 are kept. A bad `seeded` never refuses the hand-off. An older Creative, or one with its lab off, ignores the
  field and starts the empty review with the sketch, as before. A later version of the field would be a new `v`, which this one
  reads as none.
- **Lab off.** Canvas with its `labsTrail` off shows no line, so no action. Creative with it off reads no seeded cards and adds
  none.

Code: `apps/canvas/src/talkOver.ts` (`talkCard`, `talkCards`, `toCreativeTalk`), `talk` in `sketchKept.ts` `keptCompare`,
`KeptLine.tsx` (the action), `MadeMark.tsx` and `sendSelection` in `App.tsx`; `apps/creative/src/talkOver.ts` (`readSeedCard`,
`readSeeded`, `arrivalSeeds`, `seededNotice`), `StartOffer.tsx` (the list on the sheet), `App.tsx` and the starting cards in
`Session.tsx`. Tests: `apps/canvas/test/talkOver.test.tsx`, `sketchMade.test.tsx`; `apps/creative/test/talkOver.test.tsx`.

## Pick the talk up again

Part of the same lab (Canvas and Creative `labsTrail`), with no switch of its own and no new Labs entry. Pressing **Talk it over**
twice for the same frame used to start two Creative sessions with the same cards, and the first talk was lost. Now the second press
picks the first talk up.

- **On the board.** Once a frame was talked over from this device, "Saved sketch and current frame" ends with a quiet line in the
  muted meta type (at first "This frame was talked over in Creative."; now only what Creative confirms, see How the talk is going
  and Say only what was confirmed), and the action becomes:
  - **Open the talk** when this frame differs in no way not already sent (also when it no longer differs at all). It opens the same
    session in Creative and adds nothing.
  - **Add 2 new differences** ("Add 1 new difference") when some differences are new: their card words were not among the cards
    already sent for this talk (compared by words, case and spacing aside). It opens the same session and adds just those.
  The button keeps its place and look, and its title says what it does. The line is words, not colour; the list closes as before.
- **How Canvas reaches the session.** Canvas never learns which session Creative started, so it does what The review follows the
  sketch into the app does with its sketch key. The first Talk it over for a frame makes a fresh random key (16 letters and
  digits, saying nothing about the board, the frame or anyone) and sends it as `talk: { v: 1, key }`; Creative, starting the
  session, notes on this device which session that key started (`mini.creative.talks.v1`). A later press sends the same key with
  `add`, the words of the cards to add: `add: []` for Open the talk, `add: ["…"]` for the new differences. `seeded` still carries
  every difference.
- **In Creative.** A hand-off whose key it knows, for a session still listed in this workspace, opens that session in place of the
  start sheet and adds the seeded cards whose words `add` lists, each still about its part, in To change, at most 12, and none whose
  words a card in the session already has. The notice says "1 card from Canvas added to To change." as for a new talk.
- **When the talk is gone.** A key Creative does not know, a session deleted or not listed in this workspace, or a record that
  cannot be read: the start sheet is offered as before, with every difference, and the new session is noted against the same key,
  so the next press opens it. An older Creative, or one with its lab off, ignores `talk` and starts a new session with every card.
- **Kept on this device.** Canvas keeps `mini.canvas.talks.v1`: `{ v: 1, talks: [{ board, frame, key, sent, at }] }`, the newest
  40, one per board and frame, `sent` the words of every card sent for the talk (at most 48, the newest last), noted once the
  hand-off went. Creative keeps `mini.creative.talks.v1`: `{ v: 1, talks: [{ key, session, at }] }`, the newest 40. Both are read
  strictly: another version, an unknown key or a field off the rules drops the entry. Words and keys only; nothing new travels to
  other people. (The talk travels with the board, below, now also puts the key alone on the frame and on the session's listing.)
- **Read strictly.** `talk` is exactly `{ v: 1, key }` or `{ v: 1, key, add }`, the key 16 letters and digits, `add` at most 12
  lines of words of at most 500 characters; anything else is no talk (a new session, never a refusal). Only from Canvas, only for a
  review, only with the lab on.

Code: `apps/canvas/src/talkAgain.ts` (`talkAction`, `newTalkCards`, `talkAgainIn`, the record), `KeptLine.tsx` (the line and
the action), `MadeMark.tsx` (reads the record), `talk` on `toCreativeTalk` and `sendSelection` in `App.tsx`;
`apps/creative/src/talkAgain.ts` (`arrivalTalk`, `seedsToAdd`, `unseenSeeds`, the record), `App.tsx` (opens the talk again) and
the starting cards in `Session.tsx`. Tests: `apps/canvas/test/talkAgain.test.tsx`; `apps/creative/test/talkAgain.test.tsx`.

## How the talk is going

Part of the same lab (Canvas and Creative `labsTrail`), with no switch of its own and no new Labs entry. "This frame was talked over
in Creative." used to show as soon as the hand-off went, even when the person closed Creative's start sheet without starting a
session, and the board never learned how the talk went. Now the list asks.

- **When.** Once each time "Saved sketch and current frame" opens for a frame talked over from this device: never on a render,
  never on a timer. Nothing extra shows while it waits, and the button works at once, as it did.
- **Started.** Creative has a session for the talk, still listed in this workspace: the quiet line says how it is going,
  "Review started in Creative · 3 of 5 cards done", "· all 5 cards done" or "· 1 of 1 card done", and the action stays **Open the
  talk** or **Add 2 new differences**. A session Creative cannot count now, or with no cards left, says "Review started in
  Creative". The line is words in the muted meta type, plain text inside the dialog; no colour, no new motion.
- **Never started.** Creative has no session for the key (the start sheet was closed), or the session is deleted or in another
  workspace: the list is as before the talk, **Talk it over** and no line. It sends the same key, so the session it starts is
  noted against it and found next time, and `seeded` carries every difference, so the start sheet offers them all.
- **No answer.** Creative not there, older, its lab off, or no answer in time (and while the ask is on its way): "Creative review not
  confirmed", with the same action as Pick the talk up again.
- **Which cards, and done.** The session's cards people wrote about a part of the screen (`about`): the talk's seeded cards are
  exactly such cards, and a card with no part is a remark (often "Works well") rather than a difference, so counting every card
  would call remarks done. A card an app wrote is never counted. Done means settled where the session can say so: in the lane its
  kind keeps what is settled, in the lane it shows in (a review's Works well, a build's Done, a brainstorm's Decided; a meeting has
  none), or marked "Changed in Builder". A difference moved out of To change into Works well is agreed; one in Questions is not yet.
- **How it travels.** `work.feedback.creative` 1.6, feature `talk`: Canvas calls `talk` with exactly `{ key }` (16 letters and
  digits); Creative answers `{ ok: true, started: false }`, `{ ok: true, started: true }` or `{ ok: true, started: true, cards, done }`,
  whole numbers, `done` at most `cards`, at most 1000, or `{ ok: false }` when it cannot tell. Read strictly on both sides
  (`parseWorkFeedbackTalkAsk`, `parseWorkFeedbackTalk`): anything else is no answer. Creative reads its device record
  (`mini.creative.talks.v1`) and the session's room, the one open here or one opened just to read with presence off. Only the key
  goes to Creative; only counts come back: no words, names, ids, votes or people. Canvas asks only a Creative that says `talk`.
- **Lab off.** Canvas with its `labsTrail` off shows no line, so nothing is asked; Creative with it off serves nothing.

Code: `apps/canvas/src/talkGoing.ts` (`talkedLine`, `talkProgressWords`, `useTalkAsk`), `KeptLine.tsx` (asks when the list opens),
`MadeMark.tsx` and `App.tsx`; `apps/creative/src/talkAgain.ts` (`talkProgress`, `DONE_LANE`) and `feedbackLink.ts`
(`readTalkStatus`, served as `talk`); `sdk/js/src/workFeedback.ts` (1.6). Tests: `apps/canvas/test/talkGoing.test.tsx`;
`apps/creative/test/talkGoing.test.tsx`; `sdk/js/test/workFeedback.test.ts`.

## Polish: one look for the comparisons

Canvas's kept sketch, Builder's Sketch panel and Creative's peek now show a comparison the same way. Each surface keeps its own
words (Canvas: "this frame", "the saved sketch"; Builder and Creative: "the app").

- **Words, then meta.** A row is its words (at most two lines, the whole words in a `title` and for screen readers), then its
  kind and state in one quiet line. Creative's phone sketch keeps its own layout, with the mark after the part's words.
- **A mark that is not colour alone.** The state line starts with a small mark whose shape says the state: a dot (same), a
  ring (other words), a dashed ring (not there yet), a diamond (only on one side). It uses kit colours only (`--muted`,
  `--accent-text`, `--warn-ink`) and is drawn with borders, so it keeps its shape in forced colours (`CanvasText` there).
- **Narrow and empty.** Rows wrap at about 260 px; Canvas's panel narrows to fit the window. With nothing to compare, each surface
  says so in one calm sentence instead of showing an empty list.
- **Parts with no words.** One rule in `compareWorkScreens`: a part whose words are empty, spaces or only punctuation (an icon
  button read as "", "+", "…") is left out on both sides. It is never same, renamed, missing or added, and it is not counted.
  `readWorkParts` keeps such a part in its place (as "" when it is empty), so `at` and `appAt` still point into the lists as read.
  A sketch with no part with words compares as nothing. Builder's "From the sketch" note uses the same answer.

Code: `sdk/js/src/workScreenCompare.ts` (`hasWorkWords`); `apps/canvas/src/KeptLine.tsx`, `sketchKept.css`;
`apps/builder/src/ui/SketchBeside.tsx`, `.css`; `apps/creative/src/ScreenPeek.tsx`, `.css`, `peekCompare.ts` (`markState`).
Tests: `sdk/js/test/workScreenCompare.test.ts`, `apps/canvas/test/keptLineEmpty.test.tsx`, `apps/builder/test/sketchDiff.test.ts`,
`sketchBesideEmpty.test.tsx`, `apps/creative/test/peekCompare.test.tsx`.

## Where this frame went

Part of the same lab (Canvas `labsTrail`, with Creative's for opening a review again), with no switch of its own and no new Labs
entry. Under one frame made into an app, a person could meet the made mark, the "Keeps 4 of 6 sketched parts" line and its list,
the talk's progress inside that list, and, nowhere at all, the review the sketch had in Creative before it was built: each reached
its own way. Now the made mark is the frame's one way in, the board's counterpart of Builder's Where this app is:

- **When.** Only once this device knows the frame went somewhere besides the app: its sketch was sent for review from here, or its
  differences were talked over from here. Otherwise the mark is exactly as before: it opens the app, or it is words. The saved
  sketch is listed in the panel but never turns the mark into one by itself, since it is the board's own and the line beside the
  mark already says it.
- **The mark.** The same pill in the same place, "Made in Builder · Tally", now a button named "Made in Builder · Tally, see where
  this frame went" that says whether its panel is open. Nothing new is drawn under the frame.
- **The panel.** The kit's Popover as a dialog, "Where this frame went": the focus moves to the first row's action and goes back
  to the mark when it closes; Escape or a press outside closes it. One row per place, always in this order, each the place's app
  (Builder, Creative, or this board), its name in words, its state in a short phrase and at most one action:
  - the app: "Tally" · "Made from this frame" · **Open** (Builder, as the mark did); where this device does not know the app, the
    row is words with no action, as the mark is there;
  - the review of the sketch: the name it was offered under ("Sign-up idea"; "Review of the sketch" for one sent before names were
    kept) · "Sketch sent for review" · **Open**;
  - the talk: "Talk about the differences" · "3 of 5 cards done" once Creative says so (asked once each time the panel opens,
    as the kept list asks, How the talk is going), "Review started in Creative" when it confirms a start without counts, else "Creative review not confirmed" · **Open** (read out "Open the talk about the differences in Creative", as Builder's talk row; it said "Open the talk" before One look), which opens it and adds nothing. A talk
    Creative says was never started is no place, and its row leaves;
  - the saved sketch: "The saved sketch" · the kept line's words ("Keeps 4 of 6 sketched parts") · **Compare**, which closes the
    panel and opens the existing "Saved sketch and current frame" list in its place, so the list is never drawn twice; closing it
    gives the focus back to the mark.
  Rows only for places this device knows. States are words, never colour alone. The panel fades in as every kit pop-up does, and
  its rows arrive a beat apart (One look), not with reduced motion.
- **The kept line stays.** "Keeps 4 of 6 sketched parts" beside the mark is the board's own news that the frame no longer shows
  what was drawn, seen by everyone on the board; taking it away would hide that behind a mark whose words do not change. It still
  opens its list as before.
- **Open the review.** Canvas never learns which session Creative started, so Open sends the frame's sketch to Creative again
  with the sketch key it first went with (The review follows the sketch into the app). Creative, finding that key in its record
  (`mini.creative.sketchreviews.v1`) for a session still listed in this workspace, opens that session in place of the start sheet
  and writes nothing (`reviewSessionIn`). A key it does not know, or a session gone, is offered as a new review, as before, and
  the new session is noted against the same key, so the next Open finds it and an app made later still carries that review.
- **Kept.** Canvas's record of sketches sent for review (`mini.canvas.sketchreviews.v1`) may keep one more field, `title`: the
  name the review was offered under, one line of at most 120. Entries without it read as before; a name off the rules drops the
  entry, as any field does. Nothing else is kept and nothing new travels.
- **Words only.** The app's name, the review's name as offered, counts. No people, ids or votes.
- **Lab off.** No mark at all, so no panel; Creative with its lab off reads no key and offers a new session.

Code: `apps/canvas/src/frameWhere.ts` (which rows, their order, states and action; `whereOpens`), `FrameWhereMark.tsx` and
`frameWhere.css` (the mark as the way in, and the panel through the kit's `TrailWhere`), `MadeMark.tsx` (reads the record, chooses the mark), `KeptLine.tsx`
(`openRef`), `sketchReview.ts` (`title`, `reviewTitle`, `sketchReviewEntry`, `readSketchReviewsIn`, `onSketchReviewKept`),
`talkAgain.ts` (`talkAgainIn` with `open`), `sendSelection` in `App.tsx`; `apps/creative/src/reviewFollows.ts`
(`reviewSessionIn`) and `App.tsx`. Tests: `apps/canvas/test/frameWhere.test.ts`, `frameWhere.ui.test.tsx`;
`apps/creative/test/reviewOpen.test.tsx`.

## Where this session is

Part of the same lab (Creative `labsTrail`), with no switch of its own and no new Labs entry. Builder has Where this app is and
Canvas Where this frame went, but a review session in Creative had no one place that says where it connects: the board it came
from was a chip in its path, the Builder app it reviews only showed in the sketch's line, the app a sketch's review followed into
was in a record nobody saw, and the frame a talk is about was nowhere. Now the session's own chip is its one way in:

- **The session's own chip.** The last chip of the path under the session's title ("… › Creative · Spring launch") becomes a
  button once this device knows at least one place the session connects to, named "Where Spring launch is" (it says whether its
  panel is open). A session with no path but such a place (a review that followed a sketch into an app, its path no longer kept)
  shows that one chip on its own, as Builder does. With nothing known, or the lab off, the chip stays plain words and nothing
  opens. Left, Right, Home and End reach it like the other chips.
- **The panel.** Pressed, it opens a small panel under the chip, the kit's Popover as a dialog named "Where Spring launch is":
  the focus moves to its first Open and goes back to the chip when it closes; Escape or a press outside closes it. It fades in as
  every kit pop-up does, and its rows arrive a beat apart (One look), not with reduced motion. One row per place, always in this order, each the
  place's app mark (Canvas or Builder), its name in words, its state in a short phrase and at most one action:
  - the board: the newest Canvas stop of the path, "Launch board" · "This session started here" (or "The sketch came from here"
    for a review of a sketch, "The work was here before" for an earlier stop) · **Open**; then each board the session was put on
    that Canvas names ("Design team" · "Older version on the board" · **Update**, below);
  - the Builder app: the app the session reviews, by the name Builder last told the session ("Tally" · "Reviewing this app"), or
    the app a sketch's review followed into ("Made from the reviewed sketch"), else a Builder stop of the path ("This session
    started here", "The work was here before"); then, when some are, "· 2 cards changed in Builder", the cards marked by Closing
    the loop · **Open**;
  - the frame a talk is about (Talk over the differences): the board stop that sent the talk, by the name the frame had, "The
    frame this talk is about · 3 of 5 cards done" (counted as How the talk is going counts) · **Open**, which opens the board at
    the frame. That stop is the talk's row, not a board row, so the same place is never listed twice. On a device whose path does
  not know that board, the row is the board Canvas names for the talk's key instead (The talk finds its board everywhere, below).
  Rows only for places this device knows: a stop of the session's path (Trail's book) or the app a sketch's review followed into
  (the session's listing, else `mini.creative.sketchreviews.v1`; Every device knows where the app came from, below); a talk is known by `mini.creative.talks.v1` or by the key on the session's listing; a board
  the session was put on, or the board a talk's frame is on when the path does not know it, by Canvas's answer. What the session's room says (the sketch, the
  app Builder last described, the marks, the cards about a part) only gives those rows their words; it never makes a row. A stop
  with no way back is a row of words with no action. Open goes through the way back as it was kept, checked again by Creative's
  rule then, the same press as the path's own chips; Open closes the panel first.
- **The boards it was put on.** Which boards show a session is Canvas's to know: a "Put on a board" from the session is kept in
  Canvas's Trail book with the session's way back as its last stop, and New cards from the session keeps beside it the ids of the
  session's cards that arrival put down (`mini.canvas.sessioncards.v1`). So Creative asks Canvas, on this device, with the
  session's id and nothing else (`boards`, below), and each board in the answer is a row in the board position, after the board
  the session came from: the board's name ("Design team", the workspace's or project's name for its shared board; "Copy of the
  board" for a copy), "Shows this session" · **Open** (or "Older version on the board" · **Update**, which also readies the new cards), which opens the board at the arrival's
  frames, through the way back Canvas gave, read again by Creative's own rule for a Canvas link (a way back it would not open
  leaves the row out). A board that is also the board the session came from (the same shared board, or the same copy) is that
  one row, its state saying both: "This session started here · Older version on the board". Older means the session now has a
  card that arrival does not, the same comparison as New cards from the session; where Canvas cannot tell (an arrival kept before
  card ids were, or Creative's cards not in time), the row says only "Shows this session".
- **Update goes through Canvas.** Creative has no way to bring a board in step itself: Put on a board draws the session a second
  time, and the in-step path for a session's new cards is Canvas's own "3 new cards in Spring launch · Bring them in" line on that
  board. So an older row offers **Update**, which opens the board with that line ready (Update from the session, below), and Put
  on a board, which the session's menu already has, is not repeated here.
- **When it asks.** Once when the session opens (so a board can make the chip a button on its own, the only place this device
  knows) and once each time the panel opens (so what it says is current). Never on a timer. Nothing waits for the answer: the chip
  and the panel work at once with what is known; an answer to an earlier ask, or for another session, is dropped; no answer
  (Canvas not there, older, its lab off, late) keeps each board Canvas named before as a row with its Open, saying "Canvas board
  not confirmed" in place of what Canvas said then (no Update, since nobody confirmed it is older); with none named before, nothing
  shows, exactly as before. The link rests after each ask.
- **How it travels.** `work.feedback.canvas` 1.7, feature `boards`: Creative calls `boards` with exactly `{ session }` (the id the
  session's way back carries). Canvas answers `{ ok: true, boards: [{ name, older?, back }] }`: at most 8, newest first, one per
  board (its newest arrival of the session), the name one line of at most 120, `older` a boolean only when Canvas can tell, `back`
  a Canvas link (`go`, the arrival's frames still on the board, and `board` for a copy). `{ ok: false }` when it cannot tell. Only
  boards Creative can open from here: the shared board of Canvas's current workspace or project and this workspace's copies on
  this device; a board open in Canvas whose arrival is gone (undone or deleted) no longer shows the session. To tell older, Canvas
  asks Creative for the session's cards (`work.cards.creative`, the same ask the board makes) only when some arrival kept card ids,
  and gives up on it before the call's deadline. Read strictly on both sides (`parseWorkFeedbackBoardsAsk`, `parseWorkFeedbackBoards`):
  anything else is no answer. Creative asks only a Canvas that says `boards`. No card words, names, ids of people or votes.
- **Nothing else travels or is kept.** Besides the answer above, it reads only what Creative already has: the path, the two
  records above and the session's room as it is open. Nothing from Canvas's answer is stored. Words only: the places' names and
  counts of cards. No people, ids or votes.
- **Lab off.** Creative with its `labsTrail` off: no path, so no button and no panel; nothing is read or asked. Canvas with its lab
  off does not serve the link, so the panel is as before.

Code: `apps/creative/src/sessionWhere.ts` (`sessionWhere`: which rows, their order, state and action, the boards merged with the
board the session came from; `sessionFacts`: what the room says), `SessionWhereChip.tsx`
(`useSessionWhere`, which gives the kit Trail's `here.open`, asks Canvas `boards`, and the panel; `boardsOf`), mounted in
`Session.tsx` under the title; `apps/canvas/src/sessionBoards.ts` (`sessionBoards`, `readSessionBoards`) served from
`apps/canvas/src/feedbackLink.ts`; `sdk/js/src/workFeedback.ts` (1.7). Tests: `apps/creative/test/sessionWhere.test.ts`,
`sessionWhere-ui.test.tsx`; `apps/canvas/test/sessionBoards.test.tsx`; `sdk/js/test/workFeedback.test.ts`.

## Update from the session

Part of the same lab (Creative and Canvas `labsTrail`), with no switch of its own and no new Labs entry. A board row in "Where
this session is" that says "Older version on the board" used to offer Open, which left the person to find Canvas's quiet "3 new
cards in Spring launch · Bring them in" line on their own, or to wait up to a minute for it. Now that row offers **Update**, and
the board opens ready:

- **In Creative.** The older row's one action is **Update** (read out as "Update Design team in Canvas"; its title, "Opens Design
  team in Canvas, ready to bring in the session's new cards"). It is the same press as Open, through the same way back and
  Creative's same check, with one small hint added to Canvas's link. A row that shows the session as it is keeps Open, and so
  does any row when Creative cannot name the session. The board the session came from, when it is also older, offers Update
  through its own way back.
- **In Canvas, new cards.** The next look New cards from the session makes at that board (at once when the board is already
  open, or as soon as the board Update opens is ready) asks that session first. Its usual line shows straight away, "1 new card
  in Spring launch · Bring them in", the focus moves to Bring them in, and the board's status line says "1 new card in Spring
  launch. Nothing changes on the board until you press Bring them in." Nothing changes on the board until the person presses it;
  Bring them in then works exactly as it always does, one step of Undo. The focus moves once: a later look keeps the line and
  leaves the focus where the person put it.
- **In Canvas, nothing new.** When Creative answered and this board already has every card, the same place says "This board
  already shows the session's cards" for six seconds, with no button, and the status line says it too. A press in Creative is
  never met with silence when Canvas knows the answer.
- **In Canvas, cannot tell.** When the session is no longer on that board (its arrival undone or deleted), Creative did not
  answer, or the board is view only, in its history or presenting, nothing is said: the board simply opens as Open leaves it. A
  quiet guess ("nothing new") would be wrong as often as right, so the calmer honest outcome here is no outcome.
- **Motion.** None of its own: the line comes and goes as the board's notices do (no fade with reduced motion), and the focus
  moves without scrolling the board.
- **How it travels.** One view param beside Canvas's link (`{ go, board? }`): `inStep`, exactly `{ v: 1, session }`, the
  session's id as Creative asks `boards` with it and as Canvas's Trail book already keeps it with the arrival. No new id. Canvas
  reads it strictly (`readInStepHint`): only beside a link that reads as one, `v` exactly 1, no other key, the session an id as
  `work.feedback` reads one; anything else is no hint and the link opens as it is. The hint is acted on only for 15 seconds after
  it came, only for the board its link opens, and only once. Nothing is stored and nothing else travels: no card words, names,
  ids of people or votes.
- **Older Canvas, lab off.** An older Canvas does not know the param and opens the board as Open would. Canvas with its lab off
  ignores the hint. Creative with its lab off has no panel.

Code: `apps/creative/src/sessionWhere.ts` (`updateOf`, `inStepHint`), `SessionWhereChip.tsx`; `apps/canvas/src/sessionUpdate.ts`
(`readInStepHint`, `wantedFirst`, `useInStepHint`), with `findNews` in `apps/canvas/src/App.tsx` and the line's focus in
`SessionNews.tsx`. Tests: `apps/creative/test/sessionWhere.test.ts`, `sessionWhere-ui.test.tsx`; `apps/canvas/test/sessionUpdate.test.tsx`.

## The talk in Where this app is

Part of the same lab (Builder, Canvas and Creative `labsTrail`), with no switch of its own and no new Labs entry. A frame can be
made into an app in Builder and also talked over in Creative ("Talk it over" on the board), but Builder never knew about the talk:
someone looking at the app could not see that its frame was being talked over, or open that talk. Now Where this app is shows it.

- **The row.** One more row, in Creative: **Talk about the differences** (the same name Canvas gives it in Where this frame went),
  its state, and one action, **Open** (read out "Open the talk about the differences in Creative"), which opens that session in
  Creative through Builder's re-checked way back and closes the panel. The state is how the talk is going, in the words the board
  uses: "1 of 4 cards done", "All 4 cards done", "1 of 1 card done", or "Review started in Creative" while Creative cannot count (the same words Canvas uses). The talk's cards
  stay in Creative (they are the board's talk, not the app's notes), so the row has no notes count. With no way back the row says
  where the talk is and offers nothing.
- **Order.** Always the board, the review session, the talk, the sketch: the two Creative sessions read together, and the talk sits
  just before the sketch it compares the app with, the same order Canvas's Where this frame went keeps.
- **When.** Asked once when the app's working screen opens, so the row is already there when the panel opens, and once each time
  the panel opens, so it is current; never on a timer or a render. Only for an app made from a sketch that Canvas was told about
  (The sketch knows its app): only then can Canvas tell which frame. Nothing shows while it asks; the row arrives with the answer.
- **No talk, no row.** No talk about that frame, a talk Creative never started (the start sheet was closed) or no longer has, or
  no answer from Canvas or Creative (not there, older, their lab off, late) before any answer: no row, and the panel is as before.
  No answer after Creative named the talk keeps the row and its Open, so a slow link does not make the row flicker away, but the
  state says "Creative review not confirmed" rather than the counts it had.
- **How it travels.** `work.feedback` 1.8, two strict additions, both words only:
  - Canvas, feature `talk-key`: Builder calls `talk-key` with exactly `{ project }`, the app's Builder project id that Canvas
    already keeps with the frame (Canvas's Trail book files an app's sketch under the board and project, The sketch knows its app).
    Canvas answers `{ ok: true, key }` with the key of the newest talk about that very frame from this device, `{ ok: true }` when
    there is none, or `{ ok: false }` when it cannot tell. The key is the opaque 16-letter talk key Canvas and Creative already use.
  - Creative, feature `talk-back`: `talk` may also be asked as exactly `{ key, back: true }`, and a started talk's answer then
    carries `back`, the session's way back (`session`, `title`, `kind`), read with the same words-only check as a `notes` answer's
    way back. A Creative without the feature is asked as before and refuses `back`; a reply carries `back` only when it was asked
    for, so Canvas's own `talk` (How the talk is going) sees exactly the 1.6 answer.
  - Read strictly on both sides (`parseWorkFeedbackTalkKeyAsk`, `parseWorkFeedbackTalkKey`, `parseWorkFeedbackTalkArgs`,
    `parseWorkFeedbackTalk`); anything else is no answer. Only the project id goes to Canvas and only the talk key goes to Creative;
    only the key, counts and the session's way back come back: no card words, names, ids of people or votes. Nothing new is kept.
- **Why this route.** Builder already holds the app's project, and Canvas already files the frame under it, so one small question
  to Canvas finds the talk without a new hand-off, a new record or a key that travels further. Asking Creative's existing `talk` for
  its way back, instead of handing Creative the key to open, keeps Open on Builder's one checked way back, the same as every other row.
- **Motion and contrast.** The row arrives like the others (a beat apart; nothing moves with reduced motion). In forced colours the
  marks and words take the system's colours and a waiting Update reads as GrayText rather than by opacity alone.
- **Lab off.** Builder with its lab off has no panel and asks nothing; Canvas or Creative with it off serves nothing, so no row.

Code: `apps/builder/src/core/whereItIs.ts` (`askTalk`, `talkOf`, `talkState`, the talk row in `wherePlaces`), `ui/talkHome.ts`
(`useTalkHere`), `ui/WhereItIs.tsx` (`onShow`) and `App.tsx`; `apps/canvas/src/talkAgain.ts` (`talkKeyFor`, `readTalkKeyIn`, served
as `talk-key` in `feedbackLink.ts`); `readTalkStatus` in `apps/creative/src/feedbackLink.ts`; `sdk/js/src/workFeedback.ts` (1.8).
Tests: `apps/builder/test/whereItIs.test.ts`, `whereItIs.ui.test.tsx`; `apps/canvas/test/talkKey.test.ts`;
`apps/creative/test/talkGoing.test.tsx`; `sdk/js/test/workFeedback.test.ts`; `ui/shell/src/state/trailEndToEnd.test.ts`.

## Say only what was confirmed

Part of the same lab (Canvas, Creative and Builder `labsTrail`), with no switch of its own and no new Labs entry. Each app's Trail
panel says where shared work went, and some of those lines speak of another app: whether a review started in Creative, which boards
in Canvas show a session. A line that said "Talked over" after the person had closed Creative's start sheet, or that went on showing
an answer from minutes ago after the other app had closed, told the person something nobody had confirmed. Now every line comes from
one of three sources, and says which by its words:

- **This app.** What this app did or made itself, or keeps on this device: "Sketch sent for review", "Sent this version", "This
  session started here". These are said in the words of what was done, never as a claim about what the other app shows now.
- **Confirmed.** What the other app answered to the latest ask: "Review started in Creative", "3 of 5 cards done", "Shows this
  session". Only that answer's words, and only for the place it was asked about.
- **Not confirmed.** When the other app gave no usable answer (not there, older, its lab off, late), a line about it says so plainly,
  the app's name first: "Creative review not confirmed", "Canvas board not confirmed". The row keeps its one action (Open, Open the
  talk), since opening still goes through the other app's own check; a remembered answer is never shown as if it were current, and
  an Update that only an answer could justify becomes Open. Where nothing was ever confirmed and this app knows nothing itself,
  there is no row, as before.

**One vocabulary.** The words for another app's state live in one place, `ui/kit/src/trailSaid.ts`, and all three apps import them,
so the same situation reads the same in each: `TRAIL_REVIEW_NOT_CONFIRMED` ("Creative review not confirmed"),
`TRAIL_REVIEW_STARTED` ("Review started in Creative"), `TRAIL_BOARD_NOT_CONFIRMED` ("Canvas board not confirmed", from
`trailNotConfirmed(app, what)`), `trailCardsDone` ("3 of 5 cards done", "All 5 cards done", "all 5 cards done" after a " · ") and
`trailReviewGoing` ("Review started in Creative · 3 of 5 cards done"). The kept list's line used to read "Talked over in Creative ·
3 of 5 cards done"; it now reads "Review started in Creative · 3 of 5 cards done", because "talked over" claims the talk is finished,
which Creative never says, and so the line grows from the start line rather than changing its words when counts arrive. Builder's
talk row said "Started"; it now says "Review started in Creative", the words Canvas uses for the same answer.

| App, panel | Line | Source |
| --- | --- | --- |
| Canvas, Where this frame went | app · "Made from this frame" | This app: the frame's made mark, written when Builder told the board it made the app |
| | review · "Sketch sent for review" | This app: this device sent it, or the frame carries the review's key on the board (The review travels with the board) |
| | talk · "3 of 5 cards done", "All 5 cards done" | Confirmed: Creative's answer for this opening |
| | talk · "Review started in Creative" | Confirmed: Creative says started, nothing to count |
| | talk · "Creative review not confirmed" | No answer yet (also while asking) or none; its Open stays |
| | saved sketch · "Keeps 4 of 6 sketched parts" | This app: the board's own comparison |
| Canvas, Saved sketch and current frame | "Review started in Creative · 3 of 5 cards done" | Confirmed: Creative's answer for this opening |
| | "Review started in Creative" | Confirmed, nothing to count |
| | "Creative review not confirmed" | No answer yet or none; the action stays |
| Canvas, `boards` answer (Creative's board rows) | the board's name, `older` | This app: Canvas's Trail book on this device; `older` only when Creative's cards came in time; a board not open here is not checked |
| Canvas, Update from the session | "This board already shows the session's cards" | Confirmed: Creative answered and the open board has every card; when it cannot tell, nothing is said |
| Creative, Where this session is | board · "This session started here", "The sketch came from here", "The work was here before" | This app: the session's path on this device |
| | board · "Shows this session", "Older version on the board" | Confirmed: Canvas's answer to the latest ask |
| | board · "Canvas board not confirmed" | No answer to the latest ask, for a board Canvas named before; Open (never Update) |
| | app · "Reviewing this app" | This app: what Builder last told the session, kept in its room |
| | app · "Made from the reviewed sketch" | This app: the app the session's listing names (`made`, written when Builder told Creative `made`), else this device's record of it |
| | app · "· 2 cards changed in Builder" | This app: the session's own cards |
| | talk · "The frame this talk is about · 3 of 5 cards done" | This app: the session's path on this device, and its own cards |
| | talk, its name and "The frame this talk is about" where the path does not know the board | Confirmed: Canvas's `talk-board` answer to the latest ask; the counts are the session's own cards |
| | talk · "Canvas board not confirmed · 3 of 5 cards done" | No answer to the latest ask, for a board Canvas named before; Open stays |
| Builder, Where this app is | board, session · "Sent this version", "Sent an older version" | This app: what this device sent there (it was "Shows this version", a claim nothing confirmed) |
| | board, session · "Sent here" and the place's name | Confirmed: that place's latest `notes` answer |
| | "3 notes", "1 question waiting" | This app: notes that came back, questions asked here |
| | talk · "1 of 4 cards done", "All 4 cards done" | Confirmed: Creative's answer to the latest ask |
| | talk · "Review started in Creative" | Confirmed, nothing to count |
| | talk · "Creative review not confirmed" | No answer to the latest ask, for a talk named before; Open stays |
| | sketch · "Sketched here" | This app: the sketch kept with the app |
| | a row's "Updated", "Canvas couldn't update the board" | Confirmed: that Update's own answer |
| | a row's "Canvas board not confirmed", "Creative review not confirmed" | No answer to that Update; Update stays |
| Builder, the strip under the app's name | "Sent an older version to the board", "… to the review session", "… to the board and the review session" (tooltip "This app has changed since it was last sent to the board.") | This app: what this device sent there, against the app now (it was "Older version on the board", tooltip "The board shows an older version.", a claim nothing confirmed) |
| | "Board updated: 3 new, 1 not in the app now.", "Review session told: 2 new.", "Updated: board …; session told." | Confirmed: that Update's own answers |
| | "The review session already has this version." | Confirmed: Creative answered that nothing changed |
| | "Canvas couldn't update the board. …", "Creative couldn't tell the review session. …" | Confirmed: that place refused |
| | "Canvas board not confirmed", "Creative review not confirmed" (tooltip "Canvas didn't answer. Open it and press Update again.") | No answer to that Update (not there, older, its lab off, late); the one Update stays, for that place only |
| Builder, Ask the board and the session | "Canvas didn't answer. Open it and try again.", "Creative didn't answer. …" | This app: no answer came (it was "Canvas isn't open", a claim) |

**When an answer counts.** Canvas asks Creative each time its panel or list opens, and shows "Creative review not confirmed" until the
answer comes, since its talk row exists by this device's record alone. Builder's talk row and Creative's board rows exist only because
the other app answered: the answer to the latest ask counts until a later ask goes unanswered, and then the row says it is not
confirmed. Nothing new travels or is kept; no answer is stored.

**No new ask over the link.** Builder's strip says what it sent, never what the board or the session holds, and asks nothing to
say it: Canvas keeps what it put down per arrival (`mini.canvas.instep.v1`), not the outline Builder sent, so a words-free "same
version?" check would mean a new `work.feedback` call on both apps for a line that is already true as Builder's own act. What the
other app holds is said only from the answers an Update already gets.

Code: `ui/kit/src/trailSaid.ts`; `apps/canvas/src/talkGoing.ts` (`talkedLine`), `frameWhere.ts` (`talkState`), `talkAgain.ts`
(`TALKED_LINE`); `apps/creative/src/sessionWhere.ts` (`boardsAfter`, `boardsConfirmed`), `SessionWhereChip.tsx`;
`apps/builder/src/core/whereItIs.ts` (`talkAfter`, `talkState`, `SHOWS_THIS`, `SHOWS_OLDER`, `rowUpdated`), `ui/talkHome.ts`,
`core/inStep.ts` (`behindShort`, `behindWords`, `inStepSaid`, `absentHint`), `ui/AroundThisApp.tsx`, `core/ask.ts`. Tests:
`ui/kit/src/trailSaid.test.ts`, `apps/canvas/test/talkGoing.test.tsx`, `frameWhere.test.ts`, `apps/creative/test/sessionWhere.test.ts`,
`sessionWhere-ui.test.tsx`, `apps/builder/test/whereItIs.test.ts`, `whereItIs.ui.test.tsx`, `inStep.test.tsx`, `aroundThisApp.test.tsx`,
`ask.test.tsx`, and `ui/shell/src/state/trailEndToEnd.test.ts` (the main pass checks the strip's sent and confirmed words; the "other
app not there" pass, its not-confirmed words).

## The talk travels with the board

Part of the same lab (Canvas, Creative and Builder `labsTrail`), with no switch of its own and no new Labs entry. Pick the talk up
again kept its link per device: Canvas noted board and frame against the talk key (`mini.canvas.talks.v1`), Creative noted the key
against the session (`mini.creative.talks.v1`). A collaborator on another device saw no talk, pressed **Talk it over** again and
started a second session; "Open the talk" or Builder's Open on another device could not find the session. Now the two ends of the
link live on what the board and the list of sessions already sync to everyone in the workspace.

- **On the board.** A made frame talked over in Creative carries `talk: { key }` (model.ts), the opaque 16-letter key and nothing
  else: no card words, no session, no person, no time. It is written straight into the board's room, merged like the made mark and
  not a step of Undo, once the hand-off went, and only when the frame carries no talk yet, so the first key the board holds stays.
  Only a frame takes it; a copy of the frame (Duplicate, Pour, history, a copy of the board) leaves it off, with the made mark.
  Read strictly (`frameTalkKey`): anything but exactly `{ key }` is no talk, and never makes the board refuse the frame.
- **In the list of sessions.** A session started from a talk is listed with `talk: "<key>"` beside its title and kind (Creative's
  `sessions` room, the one Home lists), read strictly (`talkKeyOf`). A session found only by this device's record (started before
  this) gets the key on its listing when it is opened again here, merged, so other devices find it from then on.
- **Read in this order.** Canvas: the key the frame carries on the board, else this device's record (`talkHere`). Creative: the
  session listed with the key, else the one this device's record names, only while it is listed here (`talkSessionOf`). This holds
  for the list's action, Where this frame went, `talk {key}` (How the talk is going), `talk-back`, the hand-off's `talk.key`, and
  Canvas's `talk-key` answer to Builder, which reads the frame's key from the shared board open here or, as the comments are, from
  its room opened just to read with presence off. So Builder's talk row now shows on the device that made the app even when the
  talk was started on another one.
- **Two keys.** When two people pressed Talk it over before the board synced, the board's key wins: the frame holds one key (the
  room settles two first writes at once the same way for everyone), and a device whose own record names another key follows the
  board's; its session stays listed in Creative. When two sessions are listed with one key (two people started the same talk before
  the list synced), the earliest listed one, by when it was made and then its id, is the talk on every device. Nothing starts a
  third: a press always sends the key the board holds.
- **What stays on this device, and why.** The words of the cards sent for a talk (`sent`, used for "Add 2 new differences") stay in
  `mini.canvas.talks.v1`. Putting them on the board would copy the talk's card words to everyone on the board, and Creative's
  `talk` answer is counts only, so "new" cannot be worked out from the session's cards without sending card words back across apps.
  So a device that knows the talk only from the board cannot tell which differences were sent: its action is **Open the talk**, which
  adds nothing (a card people took out of the session never comes back), and pressing it notes the differences the frame shows then
  as seen, so one that turns up later reads as "Add 1 new difference" there too. The device that sent the cards still offers any it
  did not send. `seeded` still carries every difference, so a Creative that cannot find the session offers them all.
- **Say only what was confirmed.** A key on the board is what the board says, not Creative's word: the list's line and the talk row
  in Where this frame went still come only from Creative's answer for that opening ("Review started in Creative · 3 of 5 cards done"),
  and say "Creative review not confirmed" when there is none. A talk Creative says was never started is still no place.
- **Lab off.** Canvas with its lab off shows no talk and writes no key; Creative with it off lists no key and reads none. An older
  build ignores both fields and goes on using its device record.
- **Not covered here.** Creative's "Where this session is" still built its talk row from the session's Trail path, which only the
  device that started the talk keeps, so on another device that row was missing. The talk finds its board everywhere, below, closes
  that.

Code: `apps/canvas/src/talkAgain.ts` (`frameTalkKey`, `talkHere`, `talkAction`, `talkAgainIn`, `markTalkInRoom`, `talkOps`,
`madeFramesFor`, `talkKeyFor`, `readTalkKeyIn`), `talk` and `FrameTalk` in `model.ts`, `withoutMadeIn` in `madeIn.ts`, `talkBoardsOf`
in `feedbackLink.ts`, `MadeMark.tsx`, `KeptLine.tsx` and `sendSelection` in `App.tsx`; `apps/creative/src/talkAgain.ts` (`talkKeyOf`,
`talkSessionOf`, `talkSessionHere`, `listTalkOn`), `talk` on `SessionInfo` in `model.ts`, `readTalkStatus` (`sessions`) in
`feedbackLink.ts` and `App.tsx` (the listing, the reopen, the served pane). Tests: `apps/canvas/test/talkTravels.test.tsx`,
`apps/creative/test/talkTravels.test.tsx`, and step 5b of `ui/shell/src/state/trailEndToEnd.test.ts` (a second device with kv of
its own on the same board and list of sessions).

## The talk finds its board everywhere

Part of the same lab (Canvas and Creative `labsTrail`), with no switch of its own and no new Labs entry. After The talk travels with
the board, a session started from **Talk it over** carries its talk key on its listing, so any device finds it. But Creative's "Where
this session is" row for the talk ("The frame this talk is about", with its board and a way back) was still built from the session's
Trail path, which is kept per device: on another device the row was missing. Now the talk finds its board on every device.

- **When Creative asks.** Only for a session whose listing carries a talk key (`talk`, read strictly) and whose path on this device
  does not know the board (no path, or a path not sent from a board). Creative asks Canvas at the same two moments it asks `boards`:
  once when the session opens, so the talk alone can make the session's chip a button (on another device it is often the only place
  known), and once each time the panel opens, so what it says is current. Never on a timer or a render. An answer to an earlier ask,
  or for another session or key, is dropped. Where the path does know the board, nothing is asked and the path's stop is the talk's
  row, as before; the listing's key also marks a session as a talk where this device's own record does not.
- **What Canvas answers.** Which board it can read here holds a frame carrying that key, read the way `talk-key` and `boards` read:
  the shared board of the current workspace or project, open here or its room opened just to read with presence off, so nobody is
  shown on the board; a frame carrying the key is the answer (of two, against the rules, the lowest id, the same on every device).
  Else this device's own record of the talks it sent (`mini.canvas.talks.v1`), for a board Creative can open from here (the shared
  board, or this workspace's copy of it on this device): the board's key wins, so a frame there that carries another key, or is gone
  from a board read here, is no answer; a board not read here is taken as still holding it, as `boards` takes one. The answer is the
  board's name in words (the workspace's or project's name for its shared board, "Copy of the board" for a copy) and Canvas's own
  way back to the frame (`go`, and `board` for a copy).
- **The row.** One row, in the talk's place (last, after the board and the app): the board's name, "The frame this talk is about ·
  3 of 5 cards done" (the counts are the session's own cards, as before), and one action, **Open** (read out "Open the frame this talk
  is about, on Design team in Canvas"), which opens the board at the frame through Canvas's way back, read again by Creative's own rule
  for a Canvas link (a way back it would not open is no answer). No new button, panel or switch.
- **Say only what was confirmed.** The row's name and "The frame this talk is about" are Canvas's answer to the latest ask. With no
  answer since (Canvas not there, older, its lab off, late), a board Canvas named before for this same session and key keeps its row
  and its Open, and says the kit's "Canvas board not confirmed" in place of "The frame this talk is about" (`talkBoardAfter`). With
  none named before, there is no row. Canvas saying no board here holds the key is an answer too: no row.
- **How it travels.** `work.feedback.canvas` 1.9, feature `talk-board`: Creative calls `talk-board` with exactly `{ key }`, the
  opaque 16-letter talk key. Canvas answers `{ ok: true, board: { name, back } }`, `{ ok: true }` when no board it can read holds the
  key, or `{ ok: false }` when it cannot tell. Read strictly on both sides (`parseWorkFeedbackTalkBoardAsk`,
  `parseWorkFeedbackTalkBoard`): the board exactly `{ name, back }`, the name one line of at most 120, the way back words only;
  anything else is no answer, and a handler that gives more is answered `{ ok: false }`. Creative asks only a Canvas that says
  `talk-board`. Both manifests and the catalog say `1.9.0`.
- **Nothing else travels or is kept.** Only the key goes to Canvas; only the board's name and Canvas's way back come back: no frame
  name or contents, card words, people or ids beyond what the way back carries. Creative reads the listing's key from the list of
  sessions App already has open (`keepSessionListing`, `listedTalkKey`); nothing new is stored on either side.
- **Older Canvas, lab off.** A Canvas without `talk-board` is not asked, and the panel is as before. Canvas with its lab off serves
  nothing, so no row (or, for a board named before, "Canvas board not confirmed"). Creative with its lab off has no panel and asks
  nothing.

Code: `apps/creative/src/talkBoard.ts` (`keepSessionListing`, `listedTalkKey`, `talkBoardOf`, `talkBoardAfter`), `talkStopOf` and the
talk row in `apps/creative/src/sessionWhere.ts`, the ask in `useSessionWhere` (`SessionWhereChip.tsx`), the listing in `App.tsx`;
`apps/canvas/src/talkBoard.ts` (`talkBoard`, `frameWithTalk`, `readTalkBoard`) served as `talk-board` from
`apps/canvas/src/feedbackLink.ts` (`talkBoardPane`); `sdk/js/src/workFeedback.ts` (1.9). Tests: `apps/creative/test/talkBoard.test.ts`,
`sessionWhere-ui.test.tsx` ("The talk finds its board everywhere"); `apps/canvas/test/talkBoard.test.ts`;
`sdk/js/test/workFeedback.test.ts` (1.9); step 5b of `ui/shell/src/state/trailEndToEnd.test.ts` (device B, a shell of its own, sees
the talk row with the board's name and Open, to the same frame as device A's row) and its second pass (not confirmed, no row).

## Arrive where you were sent

Part of the same lab (Canvas, Creative and Builder `labsTrail`), with no switch of its own and no new Labs entry. Until now the app
that received Trail work just showed it: a hand-off felt like a page switch. Now the thing that arrived settles into its new room
with one shared, calm moment from the kit (`TrailArrive`), so it reads as one piece of work moving between rooms.

- **What moves.** The arrived thing lifts the last `--motion-shift` into place while it grows the last few percent of its size, on
  the kit's settling curve (`--dur-settle`, `--ease-settle`). A ring in the sender's tint lands with it on the same curve, holds
  so the eye finds it, then breathes out by as much as it settled in and clears: one clock, `--dur-loop-slow`, in percent of it,
  as Unfold keeps its parts in step. A beat after the landing (`--dur-settle`) one quiet line arrives at the thing's top-left corner
  (under it when there is no room above), the place's name a beat after that (`--dur-base`), the way the trail's chips are walked:
  **From Canvas · Launch board**, the sender's icon in its tint, the app in ink, the place muted. It stays about four seconds and
  fades (`--dur-slow`). Every time is a kit token; the apps add no number.
- **Where it plays.** Canvas: what Put on a board from Creative or Builder put down, what Builder's Update brought in or back, and
  the session's new cards brought in; the board is painted, so the ring is placed where the shapes are drawn and follows the view
  as it eases to them, a pan or a zoom (`apps/canvas/src/trailArrive.ts`). Builder: Start's prompt box, when Make an app from this
  filled it (`apps/builder/src/ui/trailArrive.ts`). Creative: the session a hand-off started (Review the sketch, Talk it over, Get
  feedback in a session), or the talk or review it opened again; the whole screen arrived, so the ring lights the inside of the
  window's edge and the line sits at its foot (`apps/creative/src/trailArrive.ts`).
- **The words.** "From" the sender's app name and the place's name as the hand-off already carries it (its title). Nothing else
  travels for it.
- **Once, quietly.** It plays once per arrival (the hand-off's id; one key per update), never on a re-render; each app already
  takes a hand-off once per device, so a reload brings none back. It never takes focus or a pointer. The line is said once, politely
  ("From Canvas: Launch board"), except in Canvas, whose own notice already says it aloud. A hidden window skips it, and one hidden
  while it plays ends it; it does not wait to be seen.
- **Reduced motion and forced colours.** Nothing moves: no lift, the ring is drawn still and fades, the line fades in and out
  (Settings, else the system). Motion off makes the fades instant. Forced colours: the ring is a `Highlight` outline and the line a
  `CanvasText` bordered pill.
- **Lab off.** Nothing is played, in any of the three apps.

Why it goes beyond a highlight. A highlight says "this changed"; this says "this came from there". The ring is in the sender's tint
(Mini has no colour per app, so each app's is the kit hue nearest its own icon: Canvas indigo, Creative violet-pink, Builder blue),
the line is the trail's next chip written out at the thing itself, and the motion is the opening's own vocabulary at a smaller scale:
the thing rises the last bit into place and lands, as Unfold's flower lands, and the ring then opens out and clears the way Unfold's
warm layer opens into the window. On a whole screen the ring lights the window's edge from the inside, as the opening's glass lights
where it meets the window. The same moment in all three apps makes the three rooms feel like one house.

Not covered here. The cards a session was seeded with live in Creative's session screen, which this change does not touch, so they
are ringed with the whole screen and not one by one. (A way back that only opened an app in Builder carried no sender and no place,
so it had no moment: Leave as one motion, below, closes that gap.)

Code: `ui/kit/src/trailArrive.tsx` (`TrailArrive`, `trailArriveWords`, `trailArriveSaid`) and `trailArrive.css`;
`apps/canvas/src/trailArrive.ts` (`boardArrived`, `arrivedOnScreen`) with the three arrival points in `App.tsx`;
`apps/builder/src/ui/trailArrive.ts` (`promptArrived`, `promptBox`) in `ui/App.tsx`; `apps/creative/src/trailArrive.ts`
(`sessionArrived`, `sessionScreen`) in `App.tsx`. Tests: `ui/kit/src/trailArrive.test.tsx`, `apps/canvas/test/trailArrive.ui.test.tsx`,
`apps/builder/test/trailArrive.test.tsx`, `apps/creative/test/trailArrive-ui.test.tsx`.

## Leave as one motion

Part of the same lab, with no switch of its own. Arrive where you were sent gave the receiving app its moment; the app that sent the
work still just switched away, so a hand-off read as half a motion: nothing, then a landing. Now the departure has the mirror of
the arrival, from the same kit, and the way back says where it came from too, so the moment plays in both directions.

- **What moves (`trailSendOff`, `ui/kit/src/trailLeave.ts`).** One clock, `--dur-settle` on `--ease-settle`: the arrival's landing
  (the first 14% of its `--dur-loop-slow`, about one `--dur-settle`) played the other way. In its first 40% a ring in the *receiving*
  app's tint gathers in from just outside the thing (by as much as the arrival's ring breathes out, `2 - --motion-settle-sm`) to its
  edge, while the thing dips as a press does (`--press-scale`). Then the thing lifts the first `--motion-shift` up and settles back,
  and the ring goes up and out with it (`--motion-shift`, `--motion-settle`) and clears. The thing ends where it was, so a hand-off
  that did not go leaves nothing moved. Every time and distance is a kit token; the apps add no number.
- **It never waits.** The app calls it at the press and sends at once; nothing waits on it, so the hand-off is exactly as fast as
  before. It plays on the leaving window while the other app opens: in two panes the person sees the ring leave one and land in the
  other; in one pane the shell hides the leaving window and the send-off ends with it (a hidden window never plays it). When the
  hand-off does not go (the other app is not installed or is turned off), the app takes it down at once (`cancel`), before its notice.
- **Where.** On the thing sent, where the app knows its box: Canvas rings the selection or frame sent where it is drawn (`rect`).
  Otherwise on the control the person pressed: the kit notes a press (a click on a button, link, menu row or tab, in the capture
  phase, before a menu closes over its row) with the control's box at that moment, so a row in a menu that closes still has its ring
  where it was, and a button still there dips and lifts. With no box (a shortcut with nothing to ring), nothing plays. The kit
  only notes presses in an app that turned it on (`armTrailSendOff`, called when that app's Trail is on, and by the first send-off):
  an app with Trail off has no listener and measures nothing on its clicks. Before that, the focused control stands in.
- **Once, quietly.** Once per press: the press is used up by the first send-off, so a second call for the same press plays nothing.
  It never takes focus or a pointer, and says nothing: the arriving app says where the work came from.
- **Reduced motion and forced colours.** Nothing moves: no dip, no lift, the ring is drawn still and fades. Motion off makes it
  instant. Forced colours: a `Highlight` outline.
- **Wired at** (each behind its app's `labsTrail`): Canvas: Make an app from this, Start a session about this, Talk it over and
  Where this frame went's talk Open (`sendSelection`, ringed on the selection), the landed notice's way back, the made mark's Open
  and Where this frame went's app Open (`openBack`), and a Trail chip's Open (`openStop`). Builder: Send to… › Put on a board and Get feedback in a session (`sendApp`), and
  every way back (`openBack`: Start's Open in, the path's chips, Where this app is's Open, notes). Creative: the offer's way back
  (`App.tsx openBack`) and Where this session is's Open and Update (`SessionWhereChip.tsx`). Not wired: Put on a board, Make an app
  from this (the session and a card), and the session's path chips and origin Open live in Creative's session screen
  (`Session.tsx`), which this change does not touch; they switch apps as before, and the other app still plays its arrival.

**The way back says where it came from.** A way back (`{ project }`, `{ go, board? }`, `{ session, title, kind }`) now carries one
optional key beside its own params when it is opened: `from: { app, place }`, the app that opened it and the place's name there as
that app already shows it (Canvas: the board's name, as its title shows it; Builder: the open app's name; Creative: the session's
title). It is added only at the open (`withTrailFrom`), never kept in a stop, a book or a record, and each app's own way-back rule
(`readBack`, `checkBack`) is unchanged. Builder adds none on Start, where no app is open; Creative's offer adds none, as no session is
open yet.

- **Read strictly (`readTrailFrom`).** A record with exactly `app` (a known app, not the receiver itself) and `place` (a string,
  made one line and cut to 80 characters with "…"). A missing, extra or wrong field, a string `from` (Builder's shell already uses
  `from: "suggestion"`), an empty place or one over 2,000 characters is no `from`. Words only: nothing about people, no id, no link.
- **Plays the arrival.** Builder (the app's working screen, ringed from the window's edge), Canvas (around the shapes the link opens,
  said aloud, since no notice says it there) and Creative (the session's screen) play Arrive where you were sent's moment with
  "From Creative · Spring launch", once per open.
- **Backward compatible.** An older app that does not know `from` reads its own keys and opens the way back as before. A way back
  from an older app, with no `from`, opens as before and plays nothing. A way back has no id, so a layout restored with its params
  on a reload can play the quiet line once more; nothing else is replayed.

Why the mirror, and why upward. The arrival rises the last `--motion-shift` into place; the departure lifts the first
`--motion-shift` out. Read across the two apps, the work makes one continuous upward motion: it leaves one room rising and arrives
in the next still rising, as Unfold's icon rises into the window. The ring is in the receiving app's tint, so the colour that
gathers around the thing here is the colour that lands around it there: the person sees where it is going before it goes. The
send-off is the arrival's landing played backwards on the same clock, so the two halves feel like one gesture, and it is short
because the person asked to go: an arrival holds so the eye can find the thing; a departure must never hold the person back.

Code: `ui/kit/src/trailLeave.ts` (`trailSendOff`) and `trailLeave.css`; `ui/kit/src/trailModel.ts` (`TrailFrom`, `readTrailFrom`,
`withTrailFrom`); `apps/canvas/src/trailArrive.ts` (`backArrived`, `boardPlace`), `apps/builder/src/ui/trailArrive.ts` (`backArrived`,
`appPlace`, `workScreen`), `apps/creative/src/trailArrive.ts` (`backArrived`), wired in each app's `App.tsx` and Creative's
`SessionWhereChip.tsx`. Tests: `ui/kit/src/trailLeave.test.ts`, `apps/canvas/test/trailLeave.ui.test.tsx`,
`apps/builder/test/trailLeave.test.tsx`, `apps/creative/test/trailLeave-ui.test.tsx`, and the way backs with `from` in
`ui/shell/src/state/trailEndToEnd.test.ts` (read on the other side, and covered by its privacy check).

## Live across apps

Part of the same lab (each app's `labsTrail`), with no switch of its own and no new Labs entry. The place that started a talk in
Creative (Canvas's made mark under the frame, Builder's "Where this app is") said how the talk was going, but not whether anyone
was in it. Now it says so, quietly, while it can be seen: a small dot in Creative's tint and "Live in Creative · 3 here". The review
the sketch had before it was built says the same, on its own row (Live in the review too, below).

- **What shows.** On Canvas, the frame's made mark gains the dot and "3 here" after "Made in Builder · Tally", and its name reads
  "Made in Builder · Tally, Live in Creative · 3 here, see where this frame went"; in Where this frame went the talk's row says
  "Live in Creative · 3 here" under how the talk is going. In Builder, the talk's row in Where this app is says the same under its
  state. One person is "1 here". The words are the kit's (`trailLiveHere`, `trailLiveShort` in `trailSaid.ts`), so both apps say it
  the same way.
- **Live in the review too.** The review of the sketch ("Sketch sent for review" in Where this frame went; the review session's row
  in Where this app is, once the review followed the sketch into the app) says it the same way, under its own state: "Live in
  Creative · 2 here". Each row says its own count. The mark has room for one dot and one count, never two: it shows the talk's when
  people are in the talk (the newer conversation, about the frame as it is now), else the review's, and its name says that one
  count in the same words; the panel's rows say which place each is.
- **A count only.** Never a name, face, colour, id, card or vote: who is there is the session's business; the board and the app only
  learn that the talk is live, and how many. The count is one per person, however many windows or devices they have: by their id,
  or by their connection when a peer has none. The person on the device Creative answers from counts while their session screen is
  on screen there (a hidden frame sends no heartbeat, so the others no longer see them either). At most 999.
- **Say only what was confirmed.** A count of 1 or more shows. 0, no answer (Creative closed, older, its lab off, late), a session
  Creative cannot see, or a talk Builder could not confirm at its latest ask: nothing more shows, and nothing ever says nobody is
  there, because missing is not a fact. Creative can count only from a session room it already has open on that device: it never
  opens a room to look, which would put the person in it. So the line shows when the talk's session is open in Creative on the same
  device (two panes, or Creative left open in the background), and says nothing otherwise.
- **When it asks.** Only while it could be seen: Canvas while the mark is on the board and the board is on screen, Builder while
  its panel is open. At once, then every 30 s (a glance, not a roster, so slower than presence's own 20 s heartbeat), when the
  window gets focus (at most every 2 s) and when the panel opens. Nothing while hidden: a hidden frame drops its count and asks
  again when it shows. An answer to an earlier ask, for another talk, or after the mark went, is dropped (`useTrailLive`).
- **Quiet.** The dot settles in once as the line appears and one ring breathes out from it on the kit's settling curve, then it is
  still: it never loops, and a new count only changes its words. With reduced motion, motion off or a hidden frame it simply
  appears. The dot is a border, so it keeps its shape in forced colours (CanvasText). The words carry the meaning, never the colour
  alone. It is not a live region: a count that changes every half a minute would talk over the person; it is read when reached, in
  the mark's name or the row.
- **How the review is asked.** By the sketch's key, the 16 random letters and digits Canvas sent the sketch for review with (The
  review follows the sketch into the app), which already says nothing about the board, the frame or anyone. Canvas keeps it with
  the frame on this device (`mini.canvas.sketchreviews.v1`), and the mark now carries it from that record to the ask (never shown);
  Builder keeps it with the app's sketch (`review` in `mini.builder.sketches.v1`) and asks only once Creative was told the app was
  made from it (`reviewTold`). Creative finds the session as Where this frame went's Open does, by this device's record
  (`mini.creative.sketchreviews.v1`), only while it is listed in this workspace, and counts only when that session's room is open
  here and its kept sketch carries the same key, so a key alone reaches nothing else. Builder's review row names the newest session
  from the app, which is the sketch's review only until a later "Get feedback in a session" starts another, so Builder adds the
  session its row names (from Creative's own `notes` answer) and Creative counts only when the sketch's review is that session;
  otherwise it cannot see, and the row says nothing more.
- **How it travels.** `work.feedback.creative` 1.10, feature `talk-live`: Canvas and Builder call `talk-live` with exactly `{ key }`,
  the talk's 16-letter key (Builder has it from Canvas's `talk-key`, 1.8). Creative answers `{ ok: true, here }`, `here` a whole
  number 0 to 999, `{ ok: true }` when it cannot tell, or `{ ok: false }`; read strictly on both sides (`parseWorkFeedbackTalkLiveAsk`,
  `parseWorkFeedbackTalkLive`): extra keys, a fraction, a negative or anything over 999 is no answer, and a provider handler's own
  number is rounded and clamped before it goes. A separate call, not a flag on 1.6's `talk`: `talk` reads the session's cards (opening
  its room with presence off when it is not open), which is too much to repeat every half a minute; `talk-live` only looks at a room
  already open, so it is cheap. Only a Creative that lists `talk-live` is asked; an older one keeps the line away.
  The review's count is `work.feedback.creative` 1.11, feature `review-live`: Canvas calls `review-live` with exactly `{ sketch }`,
  Builder with exactly `{ sketch, session }`; the answer is `talk-live`'s, read by the same parser (`parseWorkFeedbackReviewLiveAsk`,
  `parseWorkFeedbackTalkLive`). A call of its own rather than `talk-live` taking a second shape: a talk's key and a sketch's key
  name different things found in different records, and a Creative that answers one need not answer the other, so each has its
  feature and an older Creative (1.10) keeps the review's line away while still answering the talk's.
- **Lab off.** Canvas or Builder with `labsTrail` off asks nothing; Creative with it off serves nothing, so nothing shows.

A review sent from another device was not covered here: Canvas kept the sketch's key on the device that sent it, and Creative's record
of which session the key started was that device's too. The review travels with the board, below, puts both on what the board and
the list of sessions already sync, so the review's line shows on any device that has the review open in Creative. Nobody watched it
in a running Mini.

Code: `ui/kit/src/trailLive.tsx` (`useTrailLive`, `TrailLive`) and `trailLive.css`, `trailSaid.ts` (`trailLiveHere`, `trailLiveShort`);
`sdk/js/src/workFeedback.ts` (1.10, `talkLive` on the consumer, `workTalkLiveHere`; 1.11, `reviewLive`,
`parseWorkFeedbackReviewLiveAsk`); `apps/creative/src/talkAgain.ts` (`talkLiveCount`) and `feedbackLink.ts` (`readTalkLive`, served
as `talk-live`; `readReviewLive`, served as `review-live`); `apps/canvas/src/talkGoing.ts` (`useTalkLive`, `useReviewLive`),
`frameWhere.ts` (`liveOf`, `talkLiveOf`, `reviewLiveOf`, `whereLabel`), `FrameWhereMark.tsx`, `frameWhere.css`, `MadeMark.tsx` and
`App.tsx`; `apps/builder/src/core/whereItIs.ts` (`askTalkLive`, `askReviewLive`, `reviewKeyOf`, `reviewLiveAt`, `liveOn`),
`ui/talkHome.ts`, `ui/reviewHome.ts` (`useReviewLive`), `ui/WhereItIs.tsx` and `ui/App.tsx`.
Tests: `ui/kit/src/trailLive.test.tsx`, `trailSaid.test.ts`; `sdk/js/test/workFeedback.test.ts`; `apps/creative/test/talkLive.test.tsx`,
`reviewLive.test.tsx`;
`apps/canvas/test/frameWhere.test.ts`, `frameWhere.ui.test.tsx`; `apps/builder/test/whereItIs.test.ts`, `whereItIs.ui.test.tsx`; and
`ui/shell/src/state/trailEndToEnd.test.ts` (both passes, steps 6c and 6d, and its privacy check over the answers).

## The review travels with the board

Part of the same lab (Canvas, Creative and Builder `labsTrail`), with no switch of its own and no new Labs entry. The review a sketch
was sent to before it was built kept its link per device, as the talk did before The talk travels with the board: Canvas noted board
and frame against the sketch's key (`mini.canvas.sketchreviews.v1`), Creative noted the key against the session
(`mini.creative.sketchreviews.v1`). A collaborator on another device saw no review row under the frame in Where this frame went,
could not open the review, saw no live count, and "Make an app from this" there carried no review, so Builder's review row never
showed for an app made on that device. Now the two ends of the link live on what the board and the list of sessions already sync.

- **On the board.** A frame whose sketch was sent for review carries `review: { sketch }` (model.ts `FrameReview`), the sketch's
  random 16-letter key and nothing else: no title, no session, no person, no time. It is written straight into the board's room,
  merged and not a step of Undo, once the hand-off went, as the talk's key is. Only a frame takes it; a copy of the frame (Duplicate,
  Pour, history, a copy of the board) leaves it off, so a copy never opens the original's review. Read strictly (`frameReviewKey`):
  anything but exactly `{ sketch }` with a key `WORK_SKETCH_KEY` accepts is no review, and never makes the board refuse the frame.
- **Which key the board holds.** Not the first, as for the talk. A review is sent again on purpose: "Start a session about this"
  makes a fresh key each time, and the newest review is the one that follows the sketch into the app (The review follows the sketch
  into the app). So a fresh send puts its key on the frame over any other (two at once are settled by the board's own room, the same
  answer for everyone). Opening the review again from Where this frame went never changes it: it puts its key only on a frame that
  carries none (a review sent before this, known only to that device's record), so other devices find it from then on.
- **In the list of sessions.** A session started about a sketch is listed with `review: "<key>"` beside its title and kind
  (Creative's `sessions` room), read strictly (`reviewSketchOf`); a listing rewritten when the session is opened again keeps it. A
  session found only by this device's record gets the key on its listing when it is opened again here (`listReviewOn`), merged.
- **Read in this order.** Canvas: the key the frame carries on the board, else this device's record (`reviewHere`, `sketchReviewIn`),
  for the review row in Where this frame went, its live count, Open and the key "Make an app from this" hands Builder. Creative: the
  sessions listed with the key and the one this device's record names, only while listed here; of several, the earliest listed, by
  when it was made and then its id, the same on every device (`reviewSessionOf`, sharing `earliestListed` with the talk). This holds for
  Open (App.tsx), `review-live` and Builder's `made` (`followSketch`), so an app made on another device than the one that sent the review
  still takes the review over, and that device notes the session as the app's. Builder needs nothing new: its sketch record gets the
  board's key in the hand-off, Creative there now answers `made`, so Where this app is lists the review session with Open and asks its
  live count, as on the device that sent the review.
- **What stays on this device, and why.** The name the review was offered under (`title`) stays in `mini.canvas.sketchreviews.v1`:
  it is the frame's words at that moment, and the board already shows the frame's words now. So a device that knows the review only
  from the board names it "Review of the sketch", as a review kept before names were. Which app a session became the review of
  (`made`) stayed in `mini.creative.sketchreviews.v1`; its way back now also rides on the listing (Every device knows where the app
  came from, below). Nothing about who sent it, who is in it or what they wrote is shared.
- **Say only what was confirmed.** A key on the frame is what the board says: the review row reads "Sketch sent for review" on every
  device, never a word from Creative, and the live count still comes only from Creative's answer, for a room open on that device.
- **A key alone reaches nothing else.** Before Creative writes the app into a session or counts who is in it, the session's own
  `sketch` entry must carry the same key, so a key copied onto another listing finds nothing to write and nothing to count.
- **Older data and lab off.** A frame or listing without the field behaves exactly as before, from the device record. Canvas with its
  lab off writes no key and reads none; Creative with it off lists none and reads none. An older build ignores both fields.

Builder on a third device, which neither sent the review nor made the app, had no review row in Where this app is, and Creative's
"Made from the reviewed sketch" stayed on the devices that kept Builder's `made`: Every device knows where the app came from, below,
closes both. Nobody watched it in a running Mini.

Code: `apps/canvas/src/sketchReview.ts` (`frameReviewKey`, `reviewHere`, `sketchReviewIn` with the board's key, `markReviewInRoom`,
`reviewOps`), `review` and `FrameReview` in `model.ts`, `withoutMadeIn` in `madeIn.ts`, `MadeMark.tsx`, `frameWhere.ts` and
`sendSelection` in `App.tsx`; `apps/creative/src/reviewFollows.ts` (`reviewSketchOf`, `reviewSessionOf`, `reviewSessionHere`,
`reviewSessionFor`, `listReviewOn`, `followSketch`), `review` on `SessionInfo` and `earliestListed` in `model.ts`, `readReviewLive` in
`feedbackLink.ts` and `App.tsx` (the listing, the reopen). Tests: `apps/canvas/test/reviewTravels.test.tsx`,
`apps/creative/test/reviewTravels.test.tsx`, and step 6e of `ui/shell/src/state/trailEndToEnd.test.ts` (device B: the review row and
Open from the board's key, the same session in Creative, the live count there, and an app made on B whose Where this app is lists the
review and counts it), with the shared fields walked in its privacy check.

## One look

Part of the same lab (each app's `labsTrail`), with no switch of its own and no new Labs entry. Canvas's "Where this frame went",
Creative's "Where this session is" and Builder's "Where this app is", with Builder's strip, were built over many milestones and
drifted: three copies of the same CSS, Tab kept in one panel and closing the other two (so a keyboard could not reach their second
row), rows that arrived a beat apart in one and stood still in two, a tooltip on some actions and not others, a talk's action that
read "Open the talk" in one app and "Open" in another, Builder's heading "Where this app is" over a panel named "Where Tally is",
and a waiting Update whose GrayText in forced colours lost to the link button's own LinkText. Now one kit piece draws all three.

- **One row.** `[app mark] Name / state / (Live in Creative · 3 here) / (what its press did)   Action`. The app mark is a picture
  (`aria-hidden`; the words say where), in the muted ink. The name is one line, cut with "…", the whole name in its `title`. The
  state is the muted meta words, tabular figures; Builder's notes count sits in it as a quiet link, never a second action. The live
  line is the kit's `TrailLive`, the same in every row. A row whose press answers (Builder's Update) has a polite live region of its
  own, in the meta words, a result that did not work in the warning ink and its words saying so. At most one action, the kit's link
  button in the accent, one word on screen ("Open", "Update", "Compare"), its whole name read out and in its tooltip (or a hint
  where the tooltip says more, as Creative's Update). Spacing, sizes and colours are kit tokens only, so dark mode and theme packs
  restyle it.
- **One panel.** The kit's Popover as a modal dialog under what opened it, at 300, narrower on a narrow window (`trailWhereAt`),
  named as that button says it ("Where Tally is", "Where Spring launch is", "Where this frame went"), the same words as its quiet
  heading. The focus moves in to the first row's action, past a quiet link before it (else to the panel); Tab stays in the panel;
  Up and Down move between rows (each row's action, else its first control; wrapping), Home and End to the first and last; Escape
  or a press outside closes it and the focus goes back to what opened it. When the control that had the focus goes (a row leaves,
  an action turns to words), the panel takes the focus. With no row left it closes itself.
- **Waiting.** An action that cannot be pressed now only looks so (`aria-disabled`, the focus stays on it), the one doing the work
  says "Updating…" and its cursor waits; in forced colours it reads as GrayText. The same class, `mini-trail-act`
  (`trailActClass`), is on Builder's strip's Update, so the strip and the panel wait alike.
- **One motion.** The panel fades and scales in as every kit popover does; the rows arrive a beat apart, like the Trail chips
  (opacity and a small shift). Reduced motion (Settings, else the system), motion off or a hidden frame: nothing moves.
- **One vocabulary.** The talk's row is "Talk about the differences" with its Open read out "Open the talk about the differences
  in Creative" in Canvas and Builder (`TRAIL_TALK_NAME`, `TRAIL_TALK_OPEN` in `trailSaid.ts`). Every state still follows Say only
  what was confirmed; no line's words changed but the action's.
- **Kept per app.** What each place is and says (`frameWhere.ts`, `sessionWhere.ts`, `core/whereItIs.ts`), what opens it, Canvas's
  made mark and its live dot, and each panel's class (`frame-where`, `session-where`, `bd-where`) and action class
  (`frame-where-act`, `session-where-act`, `bd-where-act`) for its own tests. Nothing new travels or is kept, and no button was added.

Code: `ui/kit/src/trailWhere.tsx` (`TrailWhere`, `TrailWhereRow`, `TrailWhereAction`, `trailWhereAt`, `trailActClass`) and
`trailWhere.css`, `trailSaid.ts` (`TRAIL_TALK_NAME`, `TRAIL_TALK_OPEN`); used by `apps/canvas/src/FrameWhereMark.tsx`,
`apps/creative/src/SessionWhereChip.tsx`, `apps/builder/src/ui/WhereItIs.tsx` and the strip's Update in `ui/AroundThisApp.tsx`.
Tests: `ui/kit/src/trailWhere.test.tsx`, and each panel's own UI tests (`apps/canvas/test/frameWhere.ui.test.tsx`,
`apps/creative/test/sessionWhere-ui.test.tsx`, `apps/builder/test/whereItIs.ui.test.tsx`).

## Every device knows where the app came from

Part of the same lab (Creative and Builder `labsTrail`), with no switch of its own and no new Labs entry. After The review travels
with the board, the review of a sketch was found on every device, but which app it became the review of was not: Creative kept that
in `mini.creative.sketchreviews.v1` (`made`) on the device that heard Builder's `made`. So on a third device, which neither sent the
review nor made the app, Builder's Where this app is had no review row (Creative there answered `notes` for the app with nothing),
and Creative's Where this session is had no "Made from the reviewed sketch" row.

- **On the listing.** Once Builder's `made` makes a session the app's review (The review follows the sketch into the app), the
  session's listing in Creative's list of sessions (the `sessions` room, which every device in the workspace syncs) carries
  `made: { project }` beside `review`: Builder's own way back to the app, its random project id, and nothing else. No app name (the
  session's room already holds what Builder told it, the app's name among it), no person, no card, no vote. Read strictly
  (`listedMadeOf`): anything but exactly `{ project }` with a project Creative's rule for a Builder way back accepts is no app, and
  never makes the listing unreadable. A listing written again when the session opens keeps it, with the keys.
- **Which app.** The newest app made from the sketch, as on any one device ("a later app made from the same sketch takes the session
  over"): `made` from another app replaces it, merged over the listing as stored (`listMadeOn`); two at once are settled by the
  list's room, the same answer for everyone. Told again for the same app, a listing with none (a review followed before this) is
  filled in once; a list this person can only view is left alone and this device's record still knows.
- **Where this session is.** The app the listing names wins over this device's record (`madeHere`), so every device shows the same
  row: its name is what Builder last told the session's room, else this device's record for that same app, else "The app"; its
  state "Made from the reviewed sketch"; Open through the listing's way back, checked again by Creative's rule. With it, a session
  with no path on that device makes its chip a button on its own.
- **Builder's Where this app is.** Nothing new is asked. Builder already asks Creative `notes` for the open app; Creative now finds
  "the sessions from that Builder app" by the listing too (`linkedBook` with the list of sessions), so on the third device it answers
  with the review session, and Builder lists it as a place that answered: "Sent here" (it was not sent from this device) and Open.
  The listing only adds: a device whose own record names another app for the session (it followed the sketch into its own app
  before a later one took the listing) still finds the review for its app, exactly as before.
- **Why this route.** Builder keeps its apps on each device (`builder:projects:v2` and its books are kv, not a room), so there is
  no synced app record to put the sketch's key on. Creative already holds the one fact both rows need, the session and the app it
  became the review of, and its list of sessions already syncs, so one words-free field there serves both apps through the
  existing `notes` ask. No new `work.feedback` call and no version bump.
- **Still per device.** The review row's live count on the third device: Builder asks `review-live` by the sketch's key, which only
  the Builder that made the app keeps (from the hand-off), so the row says nothing more there, never "nobody". Ask the session and
  Update from Builder on that device still find sessions by Creative's own record only, and Builder's sketch row ("Sketched here")
  is still the made device's alone.
- **Older data and lab off.** A listing without the field behaves exactly as before, from this device's record. Creative with its
  lab off writes no app on a listing and reads none; an older build ignores the field.

### A place's name in a sentence

The apps name a place they know no name for: Builder's "The board" and "The review session" before the place answered, Canvas's
"The board" and "Copy of the board", Canvas's "Review of the sketch", Creative's "Session" and "The app", and "Untitled app". Each
was written to stand alone as a row's name, and so read wrongly in the middle of a sentence read out: "Open The board in Canvas",
"3 notes from The review session", "Open Copy of the board in Canvas". Now those names start lower-case there ("Open the board in
Canvas", "Notes from the review session", "Open copy of Launch board in Canvas"), and a name a person gave keeps its case ("Open
Launch board in Canvas", "Open The Board Room in Canvas"). One rule in the kit, `trailPlaceInSentence` with `TRAIL_PLACE_DEFAULTS`
in `trailSaid.ts`: only those exact names, and Canvas's own "Copy of " before a copied board's name, change. A row's name on screen
stays as it was. Used by Builder's actions and notes lines, Creative's Open, Update and the talk's Open, and Canvas's Open of the app.

Code: `apps/creative/src/reviewFollows.ts` (`listedMadeOf`, `listMadeOn`, `madeHere`, `linkedBook` and `readLinkedBook` with the list
of sessions, `followSketch` with `list`), `made` on `SessionInfo` in `model.ts`, `readSessionFeedback` and `sessionsAsked` in
`feedbackLink.ts`, `SessionWhereChip.tsx` (`keptFor`), `sessionWhere.ts` (`MADE_APP`), `listedSession` in `talkBoard.ts` and
`App.tsx` (the served pane's `list`, the listing kept when written again); `apps/builder/src/core/whereItIs.ts`; `ui/kit/src/trailSaid.ts`
(`trailPlaceInSentence`, `TRAIL_PLACE_DEFAULTS`), with `apps/canvas/src/frameWhere.ts`. Tests: `apps/creative/test/appEverywhere.test.ts`,
`sessionWhere-ui.test.tsx`; `apps/builder/test/whereItIs.test.ts`; `apps/canvas/test/frameWhere.test.ts`; `ui/kit/src/trailSaid.test.ts`;
and step 6f of `ui/shell/src/state/trailEndToEnd.test.ts` (device C, with kv of its own: Builder's review row from Creative's answer
there, Creative's app row and its Open), with `made` walked in its privacy check.

## The story so far

Part of the same lab (each app's `labsTrail`), with no switch of its own and no new Labs entry. One look shows where a piece of work
is now; it did not say how it got there. Under the rows of each "where" panel, a quiet section "How it got here" now tells that
story: the cross-app steps this frame, session or app went through, each a short sentence, built only from the records the panel
already reads.

```
How it got here                                          (collapsed until opened)
  ●  Live in Creative · 3 here                        Open
  │  Talk about the differences
  ○  Differences sent to Creative to talk over        Open
  │  Creative review not confirmed · 4 minutes ago
  ○  App made in Builder · Tally                      Open
  │  Yesterday
  ○  Sketch sent to Creative for review               Open
```

The reference is "Version History with Activity Timeline" by Never Before Seen (Dribbble): an Activity panel listing events top to
bottom, each a small round tinted icon on a thin vertical line, one sentence and a quiet relative time under it. What we kept: one
sentence per step, a small node on a thin line, a quiet time under the words, newest first. What we did differently, and why:

- **The line is the hand-off.** In the reference the line only joins rows. Here each node is tinted by the app the step happened in
  (Canvas `--peer-6`, Creative `--peer-3`, Builder `--peer-1`, as Trail's chips already are), and the line from a step down to the
  one before it is a gradient between the two apps' tints, so the moment work crossed from Canvas to Creative is something you can
  see. A line within one app is quieter (the same tint, lower opacity): only a hand-off is drawn at full strength.
- **Newest first.** The section sits under "where it is now", so the story continues from there: the current step (filled node with
  a soft ring of its tint, the words in the full ink, `aria-current="step"`) is next to the rows it explains, and the oldest step is
  at the bottom. The reference reads the same way. A live step ("Live in Creative · 3 here") is on top, and only when Creative
  counted one or more people (the same count as the rows); none, unknown or a lab off is no step, never "nobody".
- **Only recorded times.** A step shows "4 minutes ago" only when a record carries when it happened: a Trail stop's `at` (when the
  work left that place), Canvas's made mark (`madeIn.at`), this device's records of the review and the talk it sent (only for the
  key the frame carries now) and of the sketch it sent to Builder, Creative's record of the app made from the reviewed sketch
  (`made.at`), Builder's kept sketch (`at`), and Builder's books of what it sent to the board and the review session (`sentAt`,
  `updatedAt`; Every step has its moment, below). Creative keeps none for the boards Canvas names, Builder none for the talk (Canvas
  started it), and a live count is "now" by its words; those steps have no time, and the story never invents one. An untimed step
  is placed by what it follows (`rank`), after the latest timed step before it. Times use `Intl.RelativeTimeFormat` in the document's language ("Yesterday",
  "Vor 5 Minuten"), "Just now" under a minute, with the whole date in the `<time>`'s `title` and `dateTime`; they are read again at
  most once a minute while the section is open, and not while the frame is hidden.
- **Say only what was confirmed.** A step is there only for what the app did or what the other app confirmed: a talk Creative says
  was never started is no step (as it is no row); a talk or board the latest ask did not confirm keeps its step with the kit's words
  under it ("Creative review not confirmed", "Canvas board not confirmed"). No person's name, no card's words, no votes: a step's
  words are an app, a place's name and a count.
- **A way back.** Each step whose place can be opened has the panel's own action ("Open", its whole name read out and in its
  tooltip), through the same handler as the row: Canvas's `press`, Creative's `onOpen` with its `from`, Builder's re-checked way back.
  A step with nothing to open (a Creative stop seen from Creative, the review Builder was only told about) has no action.
- **Calm by default.** A disclosure at the bottom of the panel, not a second view and not a toolbar button: the panel stays one
  place with one heading (SIMPLE_FIRST: no new toolbar entry, nothing added to a nav or a menu), and a person who only wants "where"
  never sees more. Closed by default, and remembered per panel on this device (`mini.trail.story.v1` in local storage: `frame`,
  `session`, `app`; nothing else is kept, and a frame where storage throws keeps it for the session). With fewer than two steps
  there is no story to tell and no section.
- **Keys.** The toggle and every step with an action join the panel's row keys: Up and Down move between rows, the toggle and the
  steps (wrapping), Home and End to the first and the last; Tab stays in the panel. A step's action is a place to go, as a row's
  is, so a keyboard reaches it the same way; a step without one is not a stop, so the keys never land on words that do nothing.
- **Screen readers.** An ordered list named "How it got here, newest first"; each item reads its full sentence, its note and its
  time; the line and the node are `aria-hidden`.
- **Motion.** The toggle arrives as the last row does, and the steps a beat apart after it, with the rows' own keyframe (opened
  by a press, the steps start at once); the line draws down from its node (`scaleY`), and a live node settles in. Reduced motion
  (Settings, else the system), motion off or a hidden frame: nothing moves (the panel's `data-still`).
- **Looks.** Kit tokens only (spacing, ink, `--hair`, `--raised`, the peer tints), so dark mode and theme packs restyle it. A long
  sentence is one line cut with "…", the whole of it in its `title`. Forced colours: nodes in CanvasText, the current node filled
  CanvasText, the line in GrayText, words in CanvasText.

The steps, per panel:

| Panel | Steps (oldest to newest) | Times from |
| --- | --- | --- |
| Where this frame went (Canvas) | Sketch sent to Creative for review; Sketch sent to Builder (only where this device kept when); App made in Builder · name; Differences sent to Creative to talk over (with "Creative review not confirmed" until Creative confirms it started); live talk or review | review, talk and sent-to-Builder records on this device (same key; the send before the app was made), made mark |
| Where this session is (Creative) | each stop of its path ("Sent from Launch board to Builder", the last "Sketch sent from … for review" or "Differences sent from … to talk over"); the talk's board when Canvas named it; App made in Builder from the reviewed sketch · name; Put on each board Canvas names | path stops, the made record for that same app |
| Where this app is (Builder) | each stop of the trail it came with ("Sketch sent from … to Builder" for its sketch); Sketch sent to Creative for review; Put on the board; Sent to the review session in Creative; each confirmed Update there ("Updated Launch board in Canvas", "Updated the review session in Creative"); Talk about the differences started in Creative; live talk or review | trail stops, the kept sketch, the books of what this device sent (`sentAt`, `updatedAt`) |

Not a step, on purpose: "Drawn on Launch board" (a shape keeps no time of its own, so no app knows when a frame was drawn; the story
says when it was sent on instead, which Canvas did itself), and an Update that got no answer or was refused (the strip and the row say
so in the moment; kept as history it would be a passing result dressed as a fact). Creative's panel has no live step: the session is
open there, so its own presence says who is here, and it needs no new record: its steps are the path's stops, which carry their own
times, and the boards Canvas names, which are Canvas's to date. Nothing new travels between the apps, no SDK or protocol change, and no
button was added.

### Every step has its moment

The first story left three gaps: Builder kept no time for the board and the review session it sent the app to, Builder's Update had
no step (its result was a passing answer with no record), and Canvas had no step for the moment the sketch left the board for
Builder. Each is now filled by a small record on the device that did the thing, written only once it is confirmed, holding times and
the ids the app already filed the work by, never a name or a card's words. Nothing travels between the apps.

- **Builder, sent and updated.** Builder's books of what it last sent each app to each place (`mini.builder.boards.v1` for the board,
  `mini.builder.sessions.v1` for the review session, per app by its project id) keep two more fields on each entry: `sentAt`, when
  this device sent the app there (Put on a board or Get feedback in a session, once `sendTo` said it went; or when Creative answered
  `made` and the sketch's review session became the app's), and `updatedAt`, the times an Update there was confirmed, oldest first,
  the newest 3. Only the place's own answer "updated" is kept (`keepUpdated`); an Update with no answer, or refused, keeps nothing.
  A new send to the place starts its times over, since the Updates kept were of what was sent before. Read strictly (`readBoards`):
  a `sentAt` off the rules is no time, an `updatedAt` that is not a list of times is none, a time before the send is dropped; the
  entry itself is never lost for its times, and a book without them (an older Builder, another device) reads as before, untimed.
- **Builder's steps.** "Put on Launch board" and "Sent to the review session in Creative" carry `sentAt`; each confirmed Update is a
  step of its own, "Updated Launch board in Canvas", "Updated the review session in Creative" (the row's own "Updated" after an
  Update, with the place named as its row names it), dated by `updatedAt` and opening the place as the row does. The talk stays
  untimed: Canvas started it from the board and Builder only heard of it later, so the one time Builder could keep (when it first
  heard) would date the start wrongly.
- **Canvas, sent to Builder.** A frame keeps no created or changed time, so "drawn" is not knowable. What Canvas knows is its own
  act: Make an app from this sent one frame drawn as a screen to Builder, and the send went. It keeps when, on this device, in
  `mini.canvas.sketchsent.v1`: `{ v: 1, frames: [{ board, frame, at }] }`, the board's key and the frame's id (as the review record
  files them) and the times, oldest first, the newest 3 per frame, the newest 40 frames. Read strictly (`readSketchSent`): another
  version, an unknown key, or a board, frame or time off the rules drops the entry. The step, "Sketch sent to Builder", tinted
  Builder's, sits between the review and the app; it has no action (the app it went to is the next step's Open). A frame can go to
  Builder more than once and the made mark names the newest app, so the story shows the latest send at or before the mark's own
  time (`sentBefore`), the latest with no time on the mark, and none when every kept send came after the app was made. Nothing kept
  (another device, an older Canvas, the lab off) is no step.
- **Lab off.** No time is kept with a send or an Update in Builder (the books are not written with the lab off), and Canvas keeps
  no send. Old data is today's story.

Code: `ui/kit/src/trailStory.tsx` (`TrailStory`, `TrailStoryStep`, `trailStoryOrder`, `trailAgo`, `trailStoryOpen`,
`keepTrailStoryOpen`) and `trailStory.css`, with the `story` prop and the row keys in `trailWhere.tsx`; `apps/canvas/src/frameWhere.ts`
(`frameStory`, `STORY_SENT`), `FrameWhereMark.tsx` and `MadeMark.tsx` (the times), `sketchSent.ts` (`readSketchSent`, `keepSketchSent`,
`sentBefore`, `keepSketchSentIn`, written by `sendSelection` in `App.tsx`); `apps/creative/src/sessionWhere.ts` (`sessionStory`) and
`SessionWhereChip.tsx`; `apps/builder/src/core/whereItIs.ts` (`appStory`, `storyUpdated`), `core/inStep.ts` (`sentAt`, `updatedAt`,
`keepSent`, `keepUpdated`, `sentTimesFor`), `ui/BoardInStep.tsx` (`times`), `ui/WhereItIs.tsx` and the trail, sketch and times passed
in `ui/App.tsx`. Tests: `ui/kit/src/trailStory.test.tsx`; `apps/canvas/test/frameStory.test.ts`, `frameStory.ui.test.tsx`,
`sketchSent.test.ts`, the send kept in `sketchReview.test.tsx` and read on a board in `frameWhere.ui.test.tsx`;
`apps/creative/test/sessionStory.test.ts`, `sessionStory-ui.test.tsx`; `apps/builder/test/appStory.test.ts`, `appStory.ui.test.tsx` and
the times kept (confirmed Updates only) in `inStep.test.tsx`.
The end-to-end test is unchanged: the steps are built in each app from the same records it already walks (and checks for names), and
nothing new crosses between the apps.

## The board comes back

A session put on a board goes on living there: people add stickies to its frames and drag cards from one frame to another. With
the lab on in both apps, Creative shows that under the session's title and brings it back in one step.

- **Asking.** Creative asks Canvas `board` (`work.feedback.canvas` 1.12, feature `board`) with only the session's id: when the
  session opens, when the window comes back into focus, and each minute while it has the focus. Only a Canvas that lists `board`
  is asked. No answer keeps what was last known.
- **Canvas's answer.** The stickies in that session's newest arrival's frames, on the newest board Canvas can read now: the board
  open here (shared or a copy), else the shared board read once without being seen (`boardRead.ts`, presence off). A copy that
  is not open is not read. Each note is its words as a card carries them (one line, without the label word and vote count), the
  frame's name now, an opaque id (board and sticky, hashed) and when it was last written; newest first, at most 120, fitted to
  8 KB. Nothing else: no names of people, votes, colours or other shapes; nothing is kept.
- **What changed.** Creative compares by words with its own people's cards (never an app's card): a sticky whose words no card
  has is new, in the lane its frame is named for (the first lane when the frame was renamed to something that is not a lane); a
  card's words in a frame named for another lane is a move. Two notes alike come once. What this device has seen of the session's
  cards (hashed words) is remembered, so a card deleted or rewritten here is not offered back from the board; what the person
  did not tick is set aside and not offered again (`mini.creative.boardback.v1`, a few sessions' worth, this device only).
- **The line.** "From the board · 2 new cards and 1 card moved" with "Bring them in", which opens a small sheet: the new cards as
  the stickies they were, under "New in Ideas", and each move as its words and "Moved to Shortlist", all ticked. "Bring in 3"
  writes the ticked ones in one batch (new cards by the person who brings them in, a millisecond apart so they keep the board's
  order) and offers it back with Undo as one step; "Not now" changes nothing. Someone who can only look sees no line.
- **Motion.** The line's Canvas mark drops in like a sticky put down when what it says changes; the sheet's notes settle in one
  after another with a slight tilt that straightens under the pointer; the new cards drop into their lanes and a moved card glows
  once where it lands. None of it with reduced motion or while the window is hidden.
- **Lab off.** Either app's `labsTrail` off: nothing is asked or served, and no line shows.

Code: `apps/canvas/src/sessionBack.ts` (`arrivalNotes`, `readSessionBack`) served from `apps/canvas/src/feedbackLink.ts`
(`sessionBackPane`); `apps/creative/src/fromBoard.ts` (`boardBackPlan`, `bringInOps`, what is remembered), `BoardBack.tsx` and
`boardBack.css` (`useBoardBack`), mounted in `Session.tsx` under the title; `sdk/js/src/workFeedback.ts` (1.12). Tests:
`apps/canvas/test/sessionBack.test.tsx`; `apps/creative/test/fromBoard.test.ts`, `boardBack-ui.test.tsx`;
`sdk/js/test/workFeedback.test.ts`.

## Choices

- **On the hand-off, not beside it.** The earlier "Carry" attempt had its own format, intent and menu items. Trail is one
  optional field on the hand-offs that already exist, so the three apps keep one way to send work and one way back.
- **Chips, not a sentence.** A path is read left to right and each step is a place to go; a chip is the smallest thing that is
  both a name and a button.
- **Re-checked at every stop.** Each app trusts only its own rules for a way back, the same as for today's single `back`.

## Files

`ui/kit/src/trail.tsx` (the component and `useTrailHere`), `trailModel.ts` (the pure part), `trail.css`, `trailArrive.tsx` and `trailArrive.css` (Arrive where you were sent), `trailLeave.ts` and `trailLeave.css` (Leave as one motion), `trailSaid.ts` (the shared
words for another app's state, Say only what was confirmed), `trailLive.tsx` and `trailLive.css` (Live across apps), `trailWhere.tsx` and `trailWhere.css` (One look: the one panel and row of the three "where" panels, and the waiting look of a Trail action), `trailStory.tsx` and `trailStory.css` (The story so far: "How it got here" under those panels, with `frameStory` in `apps/canvas/src/frameWhere.ts`, `sessionStory` in `apps/creative/src/sessionWhere.ts` and `appStory` in `apps/builder/src/core/whereItIs.ts`; Every step has its moment: `apps/canvas/src/sketchSent.ts` and the times in `apps/builder/src/core/inStep.ts`); `apps/canvas/src/trail.ts`,
`apps/creative/src/trail.ts`, `apps/builder/src/core/trail.ts`; `sdk/js/src/workHere.ts` (the `work.here` link);
`sdk/js/src/workFeedback.ts` (the `work.feedback` link), `apps/canvas/src/feedbackLink.ts`, `apps/creative/src/feedbackLink.ts`,
`apps/builder/src/ui/AroundThisApp.tsx` (the one strip under the app's name, which draws all of Builder's Trail lines);
`apps/builder/src/core/feedback.ts` and `ui/FeedbackHome.tsx` (Feedback comes home, and Closing the loop with
`apps/canvas/src/ChangedMark.tsx` and `apps/creative/src/ChangedMark.tsx`); `apps/canvas/src/boardInStep.ts`,
`apps/creative/src/sessionInStep.ts`, `apps/builder/src/core/inStep.ts` and `ui/BoardInStep.tsx` (Keeping the board and session
in step); `apps/canvas/src/screenSketch.ts` (A sketch of the screen); `apps/creative/src/ScreenPeek.tsx` and `ScreenPeek.css` (The
screen in the session), `peekSince.ts` and `usePeekSince.ts` (Since you last looked); `apps/creative/src/aboutPart.ts`, `AboutChip.tsx` and `AboutChip.css` (A card about a part); `apps/builder/src/core/pointAt.ts` (Point at the part); `apps/canvas/src/sketchChanges.ts` (Changes drawn on the sketch
come home); `sdk/js/src/workCards.ts`, `apps/creative/src/cardsLink.ts`, `apps/canvas/src/sessionInStep.ts` and `SessionNews.tsx`
(New cards from the session); `apps/creative/src/askLink.ts`, `apps/canvas/src/askLink.ts`, `AskedMark.tsx` and `askedMark.css`,
`apps/builder/src/core/ask.ts` and `ui/AskSession.tsx` (Ask the board and the session); `apps/canvas/src/sketchToApp.ts`,
`apps/builder/src/core/arrivedSketch.ts`, `ui/ArrivedSketch.tsx`, `ArrivedSketch.css` and `ui/sketchHome.ts` (Make an app from a
sketch); `apps/canvas/src/sketchMade.ts`, `madeIn.ts`, `MadeMark.tsx` and `madeMark.css`, with `madeArgs` in `apps/builder/src/core/arrivedSketch.ts`
and `useTellMade` in `ui/sketchHome.ts` (The sketch knows its app); `apps/builder/src/core/whereItIs.ts` and `ui/WhereItIs.tsx`
(Where this app is); `apps/canvas/src/sketchSince.ts` and `SketchSinceLine.tsx` (The board's sketch since you
looked); `apps/creative/src/sketchSession.ts` with `toCreative` in `apps/canvas/src/handoff.ts` (Review a sketch before it's
built); `apps/canvas/src/sketchReview.ts`, `apps/creative/src/reviewFollows.ts`, `apps/builder/src/core/reviewFollows.ts` and
`ui/reviewHome.ts` (The review follows the sketch into the app); `sdk/js/src/workScreenCompare.ts` and
`apps/creative/src/peekCompare.ts` (What the app changed from the sketch); `apps/canvas/src/sketchKept.ts`, `KeptLine.tsx` and
`sketchKept.css` (The board remembers the sketch); `apps/canvas/src/talkOver.ts` and `apps/creative/src/talkOver.ts` (Talk over the
differences); `apps/canvas/src/talkAgain.ts` and `apps/creative/src/talkAgain.ts` (Pick the talk up again, and The talk travels with the board);
`apps/canvas/src/talkGoing.ts` with `readTalkStatus` in `apps/creative/src/feedbackLink.ts` (How the talk is going);
`apps/canvas/src/frameWhere.ts`, `FrameWhereMark.tsx` and `frameWhere.css` with `reviewSessionIn` in `apps/creative/src/reviewFollows.ts` (Where this
frame went); `apps/creative/src/sessionWhere.ts`, `SessionWhereChip.tsx`, with `apps/canvas/src/sessionBoards.ts`
(Where this session is); `apps/creative/src/talkBoard.ts` and `apps/canvas/src/talkBoard.ts` (The talk finds its board everywhere); `apps/canvas/src/sketchReview.ts`
and `apps/creative/src/reviewFollows.ts` (The review travels with the board, and Every device knows where the app came from, with
`apps/creative/src/sessionWhere.ts` and `SessionWhereChip.tsx`); `trailPlaceInSentence` in `ui/kit/src/trailSaid.ts` (A place's name
in a sentence);
`apps/canvas/src/sessionUpdate.ts` (Update from the session); `apps/builder/src/ui/talkHome.ts` with
`talkKeyFor` in `apps/canvas/src/talkAgain.ts` (The talk in Where this app is); the Labs
entries `trailcanvas`, `trailcreative`, `trailbuilder` in `ui/shell/src/state/labs.ts`. Tests: `ui/kit/src/trail.test.tsx`,
`apps/canvas/test/trail.test.ts` and `trail.ui.test.tsx`, `apps/creative/test/trail.test.ts` and `trail-ui.test.tsx`,
`apps/builder/test/trail.test.tsx`, `sdk/js/test/workHere.test.ts`, `ui/shell/src/state/workHereMixed.test.ts` (the real broker);
for Feedback comes home `sdk/js/test/workFeedback.test.ts`, `apps/canvas/test/feedbackLink.test.tsx`,
`apps/creative/test/feedbackLink.test.tsx`, `apps/builder/test/feedback.test.tsx` and `ui/shell/src/state/workFeedbackMixed.test.ts`;
for Keeping the board and session in step `apps/canvas/test/boardInStep.test.tsx`, `apps/creative/test/sessionInStep.test.tsx`,
`apps/creative/test/session-told.test.tsx` and `apps/builder/test/inStep.test.tsx`; for A sketch of the screen
`apps/canvas/test/screenSketch.test.tsx`; for The screen in the session `apps/creative/test/screenPeek.test.tsx`, `peekSince.test.tsx`,
`sessionInStep.test.tsx`, `session-told.test.tsx`, `apps/builder/test/handoff.test.tsx` and `inStep.test.tsx`; for A card about
a part `apps/creative/test/aboutPart.test.tsx` and `apps/builder/test/feedback.test.tsx`; for Point at the part `apps/builder/test/pointAt.test.tsx`; for Changes drawn on the sketch come home `apps/canvas/test/sketchChanges.test.tsx` and
`apps/builder/test/inStep.test.tsx`; for New cards from the session
`sdk/js/test/workCards.test.ts`, `apps/creative/test/cardsLink.test.tsx`, `apps/canvas/test/sessionInStep.test.tsx` and
`ui/shell/src/state/workCardsMixed.test.ts`; for Ask the board and the session `apps/creative/test/askLink.test.tsx`, `session-told.test.tsx`,
`apps/canvas/test/askLink.test.tsx` and `apps/builder/test/ask.test.tsx`; for Make an app from a sketch
`apps/canvas/test/sketchToApp.test.tsx` and `apps/builder/test/arrivedSketch.test.tsx`; for The sketch knows its app
`apps/canvas/test/sketchMade.test.tsx`, `apps/canvas/test/madeIn.test.ts`, `apps/builder/test/sketchMade.test.tsx`, `sdk/js/test/workFeedback.test.ts` and
`ui/shell/src/state/workFeedbackMixed.test.ts`; for Where this app is `apps/builder/test/whereItIs.test.ts` and
`whereItIs.ui.test.tsx`; for The board's sketch since you looked `apps/canvas/test/sketchSince.test.tsx`; for Review a sketch before it's built
`apps/canvas/test/sketchToReview.test.tsx` and `apps/creative/test/sketchSession.test.tsx`; for The review follows the sketch
into the app `apps/canvas/test/sketchReview.test.tsx`, `apps/creative/test/reviewFollows.test.tsx`,
`apps/builder/test/reviewMade.test.tsx`, `sdk/js/test/workFeedback.test.ts` and `ui/shell/src/state/workFeedbackMixed.test.ts`; for Talk
over the differences `apps/canvas/test/talkOver.test.tsx` and `apps/creative/test/talkOver.test.tsx`; for How the talk is going
`apps/canvas/test/talkGoing.test.tsx`, `apps/creative/test/talkGoing.test.tsx` and `sdk/js/test/workFeedback.test.ts`; for Where this
frame went `apps/canvas/test/frameWhere.test.ts`, `frameWhere.ui.test.tsx` and `apps/creative/test/reviewOpen.test.tsx`; for Where this
session is `apps/creative/test/sessionWhere.test.ts`, `sessionWhere-ui.test.tsx`, `apps/canvas/test/sessionBoards.test.tsx` and
`sdk/js/test/workFeedback.test.ts`; for Update from the session `apps/canvas/test/sessionUpdate.test.tsx` and the two Where this
session is tests in Creative; for The talk in Where this app is `apps/canvas/test/talkKey.test.ts`, the Where this app is and How
the talk is going tests and `sdk/js/test/workFeedback.test.ts`; for the one strip `apps/builder/test/aroundThisApp.test.tsx`; for One look `ui/kit/src/trailWhere.test.tsx`; for The talk travels with the board `apps/canvas/test/talkTravels.test.tsx` and
`apps/creative/test/talkTravels.test.tsx`; for The talk finds its board everywhere `apps/canvas/test/talkBoard.test.ts`,
`apps/creative/test/talkBoard.test.ts`, `sessionWhere-ui.test.tsx` and `sdk/js/test/workFeedback.test.ts`; for Live across apps
`ui/kit/src/trailLive.test.tsx`, `apps/creative/test/talkLive.test.tsx`, the Where this frame went and Where this app is tests and
`sdk/js/test/workFeedback.test.ts`; for The review travels with the board `apps/canvas/test/reviewTravels.test.tsx` and
`apps/creative/test/reviewTravels.test.tsx`; for Every device knows where the app came from `apps/creative/test/appEverywhere.test.ts`,
`sessionWhere-ui.test.tsx` and `apps/builder/test/whereItIs.test.ts`; for A place's name in a sentence `ui/kit/src/trailSaid.test.ts`; for The story so far `ui/kit/src/trailStory.test.tsx`,
`apps/canvas/test/frameStory.test.ts`, `frameStory.ui.test.tsx`, `apps/creative/test/sessionStory.test.ts`, `sessionStory-ui.test.tsx`,
`apps/builder/test/appStory.test.ts` and `appStory.ui.test.tsx`; for Every step has its moment `apps/canvas/test/sketchSent.test.ts`,
`sketchReview.test.tsx`, `frameWhere.ui.test.tsx`, `frameStory.test.ts`, `frameStory.ui.test.tsx`, `apps/builder/test/inStep.test.tsx`,
`appStory.test.ts` and `appStory.ui.test.tsx`.

End to end: `ui/shell/src/state/trailEndToEnd.test.ts` walks the whole chain once with the three apps together: a frame drawn as a
screen to Builder, the sketch reviewed before it's built, the review following it into the app, the board kept in step (and what it
kept), Talk it over twice, the talk on a second device (The talk travels with the board, and its board found there in Creative's Where this session is), how the talk is going, the talk in Builder's Where this app is (and opening it), where the session is,
Update from the session, who is in the talk now (Live across apps: unseen until Creative has the session open, then a count), and the review on a second
device (The review travels with the board), and the review and its app on a third device (Every device knows where the app came
from). A second pass runs the asking side with nobody serving the link and checks that each app's rows say
"Creative review not confirmed" or "Canvas board not confirmed" in the same words, and that nothing claims the other app's state
(Say only what was confirmed). Each app's real link and pure code
runs in its own frame on the real SDK link client, with the shell's real broker between them and the apps' own manifests; only the host
(kv, rooms, opening views, time) is faked, and the few lines of glue that live in an app's component are repeated around the same
functions. It also checks that nothing which crossed between the apps (link messages, calls, answers, hand-offs) carries a person's
name, id, presence or votes.

Not seen running in a live Mini yet: the tests drive each app with a faked host, and the link with fake frames.
