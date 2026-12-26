# Live windows

Labs, off by default, one switch per app: Creative `labsLiveWindow` ("Live windows") and Notes `labsLiveWindow` ("Live windows
in Notes"), both in Settings › Labs. Both must be on. Stream 56 of the Creative streams: a live Creative session inside another
Mini app, as a small window you can glance at or hop into. Notes is the first host; a Canvas board and a chat are next.

## The idea

A session link pasted into a note is today a line of text. A meeting note should show the meeting: which lanes are filling,
the cards that just landed, who is in the room, and one press to join. Embeds elsewhere are screenshots or iframes that look
alive only while you look straight at them. Mini already knows the session, so the note can show it as it happens, while the
note stays a plain Markdown file.

## What a person sees

- **In Creative.** A session's More menu has `Copy a live window` (next to `Put on a board`). It copies the session's own
  invite link and says `Copied. Paste it on a line of its own in a note to watch this session live there.`
- **In Notes.** In preview and split view, a line that holds only a Creative session link draws as a window:
  - The session's kind and title, with a breathing dot while it is live.
  - One bar per lane, filling with that lane's share of the cards, and the count rolling up as cards arrive.
  - The newest card as a one-line ticker (it rises into place), and up to four before it under `Before that`.
  - Who is there, as up to three presence colours and a count, only when this device has the session open.
  - `Hop in`, which opens the session in Creative beside the note.
- **Its status line** reads `Live now` while cards landed in the last two minutes, `Live · last card 4 min ago`,
  `Live · no cards yet`, or, with Creative not running, `Seen 10 min ago` over the last window this device saw, dimmed.
  A link never seen here shows `A Creative session. Hop in to see it, then it shows here live.`
- **The note itself does not change.** The window is how the line is drawn; the file still holds the link, and write mode
  shows the link.

## Motion

- A card arriving drops a small mark into its lane's bar, which then fills to its new share; the ticker's new line rises
  into place. The count rolls (the kit's `RollingCount`, as on the doorway).
- The live dot breathes slowly; once nothing has landed for two minutes it stops.
- Under reduced motion nothing moves: bars and counts change in place and the ticker swaps.

## How it works

Notes cannot join Creative's rooms (rooms are scoped by app), so Creative serves a frame link, `work.glance.creative` 1.0.0
with feature `watch` (`@mini/sdk` `workGlance.ts`, contract in [INTEGRATION.md](../INTEGRATION.md)):

1. Notes finds the session lines (outside code fences, at most four per note, each once) and asks `glance` for each.
2. While the note is shown, Notes asks `watch` for those sessions and renews it every 20 seconds. Creative keeps those rooms
   open for 45 seconds after the last renewal and publishes `{ v: 1, glances }` on every change, at most four times a second.
3. Notes keeps the last window per session in its own storage (`livewin.v1.<session>`, at most once every 5 seconds), so a
   note opened with Creative closed still shows what it last saw.

## Privacy

- A note looks with presence off: watching never shows you in the session, and opens no room a session screen did not.
- What leaves Creative: the title and kind, each lane's title and card count, the newest five cards' words and lanes under an
  opaque id. Never a name, a vote or vote count, a reaction, a private draft, a stack, or a card an app wrote.
- Who is there is a count and three colours, as `work.here` sends them, and only when this device has the session open.
- Only a session listed in this workspace answers. A link to another workspace's session, or to one this person cannot see,
  stays an unseen window.

## Past the reference

The reference prototype ("Apps made together") shows live work on its own screen. Here the live session reaches into the
places people already keep their notes, with the same motion language, a snapshot that keeps the note useful offline, and
a watch that costs nothing once the note is closed.

## Not yet

- A Canvas board and a chat as hosts (same link, a new consumer each).
- Not yet seen in a running Mini: the window was built and tested in unit tests only.
