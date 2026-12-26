# Hub ideas outside Labs: what is built

The design hub's app-level and shell ideas that are not in the Labs ranking queue (BUILD.md). Each section says what works,
where its switch is, and what is still missing. Nothing here has been run in a live Mini yet; checks are typecheck and the
shell test suite.

## Cairn, with Hand-off as its settings page (`mobile.html#cairn`, `settings.html#handoff`)
- Switch: Settings › Labs › Cairn (`labs.cairn`), off by default.
- Mini drafts a dashed two-line stone when you leave a pane (30 s on it, then 20 s away), when that pane closes, or when
  the window hides. Template sentences, no model. Private, locked and Presenting rows never draft.
- Stones list from the palette ("Stones", "Leave a stone here") or a sidebar chip: Keep, Edit, a time (in an hour,
  6 this evening, 9 tomorrow), Not what I was doing, Take this stone down, Reopen. Reopen dissolves the stone; "Put the
  stone back" works for 10 minutes. Drafts go at midnight.
- Settings › Hand-off: Keep my stones (`cairn.keepStones`, off), the kept stones, Mini Relay's paired devices with Revoke.
- Missing: sending a kept stone to the phone (no channel yet, the page says stones stay on this Mac), "when something
  happens" triggers, scroll position inside a pane (ROOMS-SPEC gap G2).
- Code: ui/shell/src/state/cairn.ts, cairnStore.ts, frame/Cairn.tsx, pages/settings/Handoff.tsx.

## Journal (`sidebar.html#journal`)
- Switch: Settings › Labs › Journal (`labs.journal`), off by default. Once on, "Mini · Journal" is a sidebar layout.
- Entries come from room switches, arrangement changes, views opening and pane titles, one per room visit; a stop under
  20 s is dropped; a private pane leaves a gap. Addresses keep origin and path only. Local, per workspace.
- Reopen, Redo, Into a note (the Notes app's Create a note action, or copy), Keep (1, 7 or 30 days), Not this (with Draft
  again). Drafts dissolve at midnight. Keep my entries (off) in the header and in Settings › Privacy and data.
- As it was (second step): beside Reopen (which still shows a room as it is now), "As it was" first shows a plain line in the
  entry and changes nothing: what will open ("Opens the 11:25 desk from Writing: Browser at github.com/mini/pull/12 and Notes
  side by side.") and "Not restored:" in short sentences: private tabs and windows are never reopened (and a pane that was
  private stays empty), apps not installed here stay out, views already open are moved and keep what they show now, apps
  without the Tape open fresh rather than on what they showed, a room arranged differently since is left alone, and pages load
  live at the top. Only its own "Reopen as it was" button acts (Not now closes it). A room that still keeps the entry's
  arrangement is entered; otherwise the arrangement goes back through Desk Tape's restore path (`savedLayoutFor`, then
  `replaceLayout`), from the Tape's moment for that time when Tape is on and kept one (same workspace, room, time and apps in
  the same columns; what each view was given comes back, cut as Tape cuts it), else from the entry, with a fresh Browser pane
  given the address it showed. The room on screen is left first so its autosave keeps it, and no room's stored arrangement is
  rewritten. One undo step: the toast's Undo and Undo layout change are the same step. Gaps offer nothing; the entry and the
  tape hold nothing private, so nothing private can come back. No new switch: it is part of `labs.journal` and reads the tape
  only while `labs.tape` is on.
- Missing: scroll positions and selections (ROOMS-SPEC G2), a Browser pane's other tabs (only the front address is recorded),
  putting a room back into the room itself as it was (it would rewrite the room, so the desk opens outside it), no per-pane
  diaries. Not yet looked at in a running Mini.
- Code: ui/shell/src/state/journal.ts (`asItWasPlan`, `tapeMomentFor`, `entryColumns`, `sameArrangement`), journalStore.ts
  (`asItWasFor`, `reopenAsItWas`), frame/sidebar/Journal.tsx and journal.css (`.jr-asit`), pages/settings/PrivacyJournal.tsx.
  Tests: state/journal.test.ts, state/journalAsItWas.test.ts, frame/sidebar/journal.ui.test.ts.

## Mise en place (`start.html#mise`, replaced The next thing)
- Switch: Settings › Labs › Mise en place (`labs.mise`), off by default.
- Two local sources, no model. Schedule's Up next rows (its `next` widget, read once a minute while the lab is on): an
  event starting in the next 30 minutes, or up to 10 minutes ago, gets its desk. A room whose name the event's title
  carries is that desk; otherwise Schedule beside Notes opened on a search for the title. And rooms you keep opening at
  this hour: visits within 45 minutes of now on two of the same weekday or three of any day in the last five weeks.
- The first empty pane (the shell's new tab) shows a dashed card: "Set the desk for Design review", "Because your 10:00
  Design review starts in 12 minutes.", Rooms' small miniature, the apps it opens, and Set it up, Not now, Never for this.
  The palette lists the same desks ("Set the desk for …").
- Set it up goes through `replaceLayout` (or enters the room): one undo step, the old views parked, not closed. The toast
  and the palette offer Put it back for 10 minutes while the panes are still the ones it set; a room is left first so its
  autosave keeps the room as set. Not now lasts until the moment ends; Never for this is per event title or per room, with
  an Undo. Answers stay in localStorage (`mini.mise.v1`). Nothing is offered while locked or presenting.
- It only arranges panes: it never runs the Agent, sends, edits or acts before you press. Entering a room does load that
  room's pages, as entering it by hand does.
- Missing: the editable rule (press the because line, drag a pane onto it), "Load page" for web panes, recents, review
  queue and Agent activity as sources, opening at a position inside a pane (ROOMS-SPEC G2), and the Dashboard as a surface.
- Code: ui/shell/src/state/mise.ts, miseStore.ts, frame/MiseCard.tsx, frame/miseCommands.ts.

## The next thing (`start.html#next`, CRITIQUE row "start | The next thing")
- Switch: Settings › Labs › The next thing (`labs.nextthing`), off by default. Built as its own lab although the hub marks it
  superseded by Mise en place.
- One suggestion at a time on the page, whichever labs are on (`suggesting` in state/nextThingStore.ts): a meeting about to
  start, then the season the schedule offers, then Mise en place's desk for a usual room, then the next thing. The palette
  says the same one. After any of them is turned away nothing but a meeting is suggested for ten minutes. The season chip
  in the top bar keeps its offer either way. Tests: frame/emptyPaneOneSuggestion.ui.test.ts.
- One thing, one row on that page (`listedAbove` in state/deskHourStore.ts): the tab or stone the card names, and the kept stone
  in the day's list, are not in "Pick up where you left off" as well, and the season's quiet line gives way to its row in the
  day's list. Tests: frame/homeStartLabs.ui.test.ts, with every "Start page and history" lab on.
- The first empty pane (the shell's start page) shows one dashed card, never a list: the single next thing, a because line
  and what the press opens ("Nothing is sent or run."). The palette has the same one row ("The next thing: …") and Not now.
- Local signals only, no network and no model; each source is read only while its own lab is on. Strongest first: a
  Schedule event in the next 30 minutes (or up to 10 minutes late; private events never) opens its room, or Schedule beside
  Notes searched for the title; a Cairn stone left in an editing pane in the last 12 hours (kept: 7 days) is picked up; a
  room you keep opening near this hour (Mise en place's habit rule); an arrangement you keep having near this hour, from
  Tape's moments and Journal's entries, put out again; the tab Gravity says you keep coming back to (weight 3 or more,
  left 30 minutes or more; never pinned or private). Mise en place's "Never for this" rules hold here too.
- The press opens or arranges through the shell's own paths, one undo each: entering the room, `replaceLayout` (toast with
  Undo), Cairn's reopen, Tape's put back, Journal's reopen, or activating the sidebar tab. Done is not offered again for
  that moment. Not now hides it for the moment, counts against it (each recent one lowers it; three in 14 days and it is not
  offered until they age out) and starts a 10-minute quiet in which only a meeting can appear; the toast has Undo. Answers
  stay in localStorage (`mini.nextThing.v1`). Nothing is offered while locked or presenting.
- Missing: the Dashboard app as a surface (it is an app page, not the shell's empty pane), review queue, agent runs and
  recents as sources (the old hub mock had them), number keys from the start page, and a Settings row to forget answers.
- Code: ui/shell/src/state/nextThing.ts, nextThingStore.ts, frame/NextThingCard.tsx, frame/nextThing.css,
  frame/nextThingCommands.ts; tests nextThing.test.ts and frame/nextThing.ui.test.ts.

## Rewind the desk, and Tape with the time ribbon as its folded form (`shell.html#rewind-desk`, `sidebar.html#tape`)
- Switch: Settings › Labs › Tape (`labs.tape`), off by default. Its own record, not Half-remembered's: Tape keeps each
  pane's address and has its own retention and redaction rule (PRODUCT.md, "Stored history raises privacy cost").
- A moment is structure, never pixels: the split, which app and view stood in each column and the dock, and each pane's
  address (scheme, host and path; no sign-in, query or fragment). Noted once the desk has stood 5 s; a title change is
  not a new moment, an address change is. Kept on this device for 30 days, at most 600. A private pane is a blank; while
  Mini is locked or Presenting every pane is a blank and the room and workspace names are left off. Forget this hour and
  Forget today (palette, Tape, Rewind the desk, Settings › Privacy and data), and Forget the tape.
- Rewind the desk (palette): the kit's RewindScrubber over the last day's moments and the desk now, opened one step back,
  with the moment drawn as a diagram (panes and addresses). "Put the desk back like this" applies it through the
  saved-layout path with one undo step; blanks stay empty. It says it is not a time machine for documents.
- Tape (a sidebar layout under Labs): the film, newest first, with the legend of what is and is not on it. Hover or Enter
  turns the panes into a diagram of that moment, Enter again puts the desk back, Escape comes back, arrows move. Fold to
  ribbon goes back to the layout you had; the time ribbon at the sidebar foot (today's hours, a mark per moment) unfolds it.
- Missing: scroll and selection inside a pane (the shell does not know them), reloading each page at its address on
  step in (open views keep their own page), pinned-page pixels, scrubbing by dragging the ribbon, pop-out positions, the
  run and everything scopes of Fork the moment.
- Code: ui/shell/src/state/deskTape.ts, deskTapeStore.ts, frame/DeskTape.tsx, frame/sidebar/Tape.tsx, frame/tapeCommands.ts,
  pages/settings/PrivacyTape.tsx.

## Fork the moment, desk scope (`frontier.html#fork-moment`, `shell.html#rewind-desk`, CRITIQUE "Time travel")
- Switch: Settings › Labs › Fork the moment (`labs.fork`), off by default. It reads only Tape's record, so it also needs
  Tape (`labs.tape`) on; while Tape is off its Labs row says "Needs Tape on too, which is off, so it does nothing yet"
  (`Lab.alsoNeeds`, `labWaitsOn`). It records nothing of its own.
- Rewind the desk gets "Fork from here" under the scrubber (off for "The desk now" and for a moment whose panes were all
  private). It opens a new Room named "Fork of <room> at <time>" (the room the moment stood in, else "the desk"), laid out
  at the moment's split, with fresh views: a page reopens at its address in a view of its own (the Browser's `url` param
  with `fresh: true`; the tab's own routing params, like `tabId`, are dropped), a core page as it was, anything else as it
  is now (its current saved version). With `fresh` the Browser opens a new tab in that view even when a tab elsewhere already
  has the address, so the fork never takes that tab from the desk you left or sends you to it; a later document of the view
  finds its own tab again by owner and address (apps/browser/src/viewHandoff.ts `applyFresh`). Without `fresh` the Browser
  is unchanged. A private pane, or one from while Mini was locked or
  Presenting, stays empty, and so does an app that is not installed. Params that could start something (replay, resume,
  autorun and the like) are dropped, so no agent step is run again and nothing is replayed. Replay is untouched.
- The desk you are on is left as it is: its room is saved as it is, its views are parked (not closed), one undo step goes
  back. From no room, the desk's arrangement is kept with the fork so the branch can draw it and go back to it.
- Rooms shows the branch while you are in a fork you have not kept: the desk you left and the fork side by side as two
  small screens, how each pane came back, the note of each pane that could not be put back, and Keep fork, Back and Close
  fork (Close goes back first, then deletes the fork with the usual ten-second Undo). A kept fork is an ordinary room whose
  row still says where it came from. Each pane that opened as it is now wears "As it is now" in its header; where the
  classic header is not drawn (a pack frame's own pane head, or a pane alone on the stage) it is a thin band under the head
  with the reason written out. An empty column says why it is empty, under any frame.
- The command bar lists, only when they apply: "Fork from here" while Tape's scrubber is on an earlier moment that can be
  forked (Rewind the desk's scrubber while it is open, else the Tape frame the panes show; Tape on too), and "Keep fork",
  "Back to <room>" (or "Back to the desk"; left out once that desk is gone) and "Close fork" while you are in a fork you
  have not kept. They run the same code as the buttons. Rewind's dialog sits above the command bar, so while it is open the
  row is reached by a shortcut or the menu; `rewindPick` in state/deskTapeStore.ts says where its scrubber stands.
- Saved at once: making, keeping and closing a fork each write the rooms straight away (`flushRooms`), and a room change still waiting
  for its autosave is written when the window is hidden or goes away (state/roomsStore.ts `saveRoomsNow`).
- The same moment again: the second fork is "Fork of Research at 2:20 PM (2)" (no two rooms get one name), and Rewind the desk says
  the moment was forked before and offers "Open that fork" beside "Fork from here".
- Missing: the run and everything scopes (an agent-log prefix: CRITIQUE's "moment" needs an append-only agent log, which
  Mini does not keep), scroll and selection inside a pane, the address's query (the tape never keeps it), archived copies of
  pages, a "Fork from here" button on the Tape sidebar's own frames, and the command bar drawn above Rewind the desk.
- Code: ui/shell/src/state/forkMoment.ts, forkMomentStore.ts, frame/ForkBranch.tsx, frame/forkBranch.css,
  frame/forkCommands.ts; `openNewRoom` in state/roomsStore.ts, `Room.fork` in state/rooms.ts; "Fork from here" in
  frame/DeskTape.tsx; the band in frame/Panes.tsx `Pane`; `fresh` in apps/browser/src/viewHandoff.ts. Tests
  forkMoment.test.ts, forkMomentStore.test.ts, frame/forkBranch.ui.test.ts, frame/forkMore.ui.test.ts,
  apps/browser/src/viewHandoff.test.ts.

## Shortcuts page and the Hyper key (`settings.html#hyper`, SET-04)
- Settings › Shortcuts is on by default: every action in the bar's catalog by area, Find an action, Record with conflicts
  resolved while you press (Move it here with Undo, or Pick another), reset one or all. Keys live in core setting
  `shortcuts`; the frame's key handler reads them first. System, text editing and Browser keys are explained, never taken.
- A launcher row can have a key (`row:<row id>`): own commands and rows with an alias or a pin are listed under Launcher, and
  "Set a keyboard shortcut" in a row's Actions menu opens this page recording one for it.
- Hyper is behind Settings › Labs › Hyper key (`labs.hyper`), off: a Hyper layer (Hyper+1 to 6 for panes and more), Caps
  Lock is Hyper inside the window, and the Hyper map that lights each chord on the part it acts on.
- Missing: system-wide capture on any OS, keys while focus is inside an app frame, apps' own actions beyond "Open <app>".
- Code: ui/shell/src/state/shortcutsModel.ts, shortcuts.ts, frame/HyperMap.tsx, pages/settings/Shortcuts.tsx.

## Glass where it is real, and Dusk (`settings.html#looks`, SET-10)
- On by default (information and a safety floor only). Appearance › Look shows "Glass on this machine": true glass,
  frosted sidebar, Mica or a tinted solid, with the reason when Reduce transparency or a low battery forces tinted. Mini's
  own Reduce transparency and a low battery now turn Liquid Glass off, as the system setting already did.
- Fog (`appearance.glass.fog`, auto) and a live contrast meter for the faintest chrome text. Fog clears or thickens each
  chrome panel to keep 4.5:1 once the desktop sends a wallpaper sample (`backdrop` grid); until then glass stays at
  today's worst-case floor.
- Dusk (apps/theme-dusk) is recoloured to plum with a sea glass teal accent in both themes, never amber.
- Missing: the native wallpaper sampler, Glass as a choice on machines without macOS 26, Dusk's floating rail and pill band.
- Code: ui/shell/src/state/glassCapability.ts, glassFog.ts, pages/settings/LiquidGlass.tsx.

## The data receipt (`settings.html`, story.html's last scene)
- On by default (lab `labs.receipt`, can be turned off): Settings › Privacy and data › Today's data receipt, and the palette
  command "Show today's data receipt". It only shows what Mini kept today; every Forget is an explicit press.
- Lines that forget through each store's own path: browsing history today (the same call as Delete browsing data, range
  today), layouts Half-remembered keeps, Journal entries, Cairn stones, app use counts. A line that can be undone goes at
  once with Undo; one that can't asks first. The activity log is counted but not forgettable, and says why.
- Kept inside apps, with a button to open the app: Look again page text, downloads, Agent memory. Cookies and site data are
  listed without a button, saying no clear path exists yet.
- End-of-day note "Your data receipt is ready" behind `receipt.dailyNote`, off.
- Missing: "Left this computer", the week view and Forget all, counts for the app-kept lines.
- Code: ui/shell/src/state/receipt.ts, receiptSources.ts, receiptNote.ts, pages/settings/PrivacyReceipt.tsx.

## Moving day (`start.html#moving`)
- Switch: Settings › Labs › Moving day (`labs.moving`), off by default. Opens from Settings › General › Move in from another
  browser, or from the last first-run step.
- Works: the bookmarks file box. Pick a Netscape bookmarks file, the Browser counts it (dry run), Move in imports it, Undo
  removes only what that import added (new Browser actions `browser.bookmarks.import.v1` and `.undo.v1`).
- Chrome, Safari and Firefox boxes show that they need Mini's desktop app to read the profile. Passwords stay sealed and
  the shell never reads one. Host contract for profile readers and the sealed box: MOVING-BUILT.md.

## Accessibility that previews (`settings.html#access`)
- Switch: Settings › Labs › Accessibility that previews (`labs.a11ypreview`), on by default (works end to end in the shell,
  needs nothing new from the host, never touches the Agent). Off, Appearance › Look keeps the old rows.
- On, Settings › Appearance gets an Accessibility group. Motion, Text size, Reduce transparency and Increase contrast move
  there from Look (the same settings and keys, not copies), joined by two new settings, Bigger targets
  (`appearance.targets`: `html[data-targets]`, finger-sized hit tokens under a mouse, wins over Compact) and Colour filter
  (`appearance.colorFilter`: greyscale on the root, so panes and app frames follow), and by Check colour vision
  (red-, green- or blue-blind simulation, Machado 2009 matrices as SVG filters). That check is a look and is never kept.
- Each choice first repaints the real shell (this page, sidebar, panes; app frames follow motion through the shell's
  `motion` message) without storing anything. A bar lists the changes, the numbers measured on a sample of the real UI
  before and after (body text px, secondary text and border contrast ratios, button height, animation length) and a
  one-minute countdown. Apply keeps it through the existing setters (localStorage and core settings, as before); Put back,
  Escape, leaving the page or the minute running out keep nothing. After Apply, "Put back how it was" (in the page for
  10 minutes and on the toast) restores only what that Apply changed.
- With the lab off, Bigger targets and Colour filter rows appear in Look only while they are on, so they can always be
  turned off. index.html applies both before the first paint.
- Missing: text size and bigger targets do not reach app frames (no `textSize`/`targets` message yet, only motion does);
  forced colours cannot be set in-app and is not imitated; reduce transparency and the colour filter show no number; no
  side-by-side two-pane miniature as in the hub mock (the real shell is the preview); not run in a live Mini, so the
  cost of a root filter over app frames in WebKit is unmeasured.
- Code: ui/shell/src/state/a11yPreview.ts (pure), a11yPreviewStore.ts, appearance.ts (targets, colour filter),
  pages/settings/AccessibilityPreview.tsx, a11yPreview.css, styles.css (data-targets, data-filter, data-vision).

## Downloads land (`browse.html#downloads-land`)
- Switch: Settings › Labs › Downloads land (the Browser app's own setting `labsDownloads`, like Look again and Ask from
  where it asked, because it lives inside the Browser), off by default.
- When a download this Browser pane started finishes, a card lands in a strip under the page of that pane (in the pane's
  flow, so it never covers a native page): the file's kind, name, size and site. Up to three cards sit side by side; the
  oldest settles onto the shelf after 20 s, never while the pointer or focus is on the strip. Failed, cancelled, blocked
  and reloaded downloads never land.
- A card can be dragged into another pane or app: it carries the file's location (`text/uri-list` as a file:// URL,
  `text/plain`, and `application/x-mini-download` with name and location), never the address it came from. Every drag has
  buttons: Open (PDFs only, through the existing `open.file` intent to Reader, only on a press), Copy location, Put on the
  shelf. Nothing is ever opened or run on its own.
- One press takes a finished download into the person's work: a copy goes in the workspace's folder (in the folder of the
  project the page belongs to, else in `downloads`, or `PDFs` for a PDF as Reader has it, said under the button before the press; another folder can be typed) and
  opens in the app for it: a table in Tables, a PDF in Reader, text or code in Editor, anything else shown in Files. A file
  that can run is only shown. The next press opens the same copy. The download itself stays where it was saved. The same
  button is on the rows of the Downloads list. A PDF link opens in Reader by itself as before (Settings › Browser › PDF links),
  from this copy. An older Mini, without `keepDownload`, keeps the buttons it had.
- The shelf: recent finished downloads (7 days, at most 8), opened from the strip or from Shelf in the Downloads list.
  Taking one off the shelf keeps it in the Downloads list and the file where it was saved; only its id is stored
  (`browser.downloadShelf`, never for private downloads).
- Missing: a list to pick the folder from (the Browser may not list the workspace's folder, so its path is typed), the
  project's folder while the sidebar is not in that project (the shell tells the Browser of the project it is in only),
  dragging to Finder or the system file manager as a real file
  (needs an OS drag from the host), pinning a card "beside its link" in the page, and handing a file to the Agent inbox.
  Not yet tried in a running Mini, where a drop onto another app's pane depends on the engine passing HTML drags between
  frames.
- Code: apps/browser/src/core/landing.ts (rules), landing.ts (live state), ui/Landing.tsx (strip and cards), the Shelf
  button in ui/Downloads.tsx, `downloadChanges` and `openDownloadInReader` in live.ts; core/keepDownload.ts, keepDownload.ts and ui/KeepDownload.tsx
  (the copy), `keepDownload` in crates/mini-host/src/engines/kept_downloads.rs and crates/mini-caps/src/keep.rs; Labs entry in ui/shell/src/state/labs.ts.

## Seasons (`start.html#seasons`)
- Switch: Settings › Labs › Seasons (`labs.seasons`), off by default.
- The person names up to six seasons (Settings › General › Seasons, the season chip's "Edit seasons…", or the palette's
  "Edit seasons"; the editor is the `seasons` core page). Empty, it starts from Work (weekdays 9:00 to 18:00) and Weekend
  (Friday 18:00 to Sunday night), or makes one from what is on now. Each season brings, all optional: a room it enters, the
  rooms it places at the top of the Rooms list, what Mini opens when it starts (`general.startPage`, never where the
  organisation fixed it), and Do Not Disturb while it is on. Its schedule is up to six times (weekdays, from, to, past
  midnight allowed); where two overlap, the higher season in the list wins.
- Always says which season is on and why: a chip in the top bar with the name (never colour alone), the because line
  behind it ("Because your schedule has Work on weekdays 9:00 to 18:00.", "Because you chose it at 9:12. It stays until
  Friday 18:00, when your schedule brings Weekend."), and a quiet line in the first empty pane.
- The schedule asks first: when a season's time comes the chip, the empty pane and one toast offer it ("It is Friday
  18:10. Your schedule has Weekend on Fridays from 18:00.") with Change and Not now (Not now holds for that stretch).
  While the start page shows another suggestion, the chip's own words hold the offer back and its menu still has it. The
  person can let it change without asking; it then changes and says so, with Go back. A season chosen by hand, or gone
  back to, holds until the schedule's next change. Nothing is offered or changed while locked or presenting.
- Changing season: the room through `enterRoom` (one undo step, old views parked, not closed), the pins through
  `placeRooms` (new in roomsStore, model `placeExactly` in rooms.ts), the start page and Do Not Disturb (timed to the
  schedule's next change) through core settings. Each change records what it changed; Go back (toast, chip menu, editor,
  palette) puts exactly that back once: the panes only while they are still the ones it set, Do Not Disturb only if a
  season turned it on (turning it off by hand hands it back to the person).
- Kept on this device only: `localStorage["mini.seasons.v1"]` plus the two local core settings. Nothing is sent, loaded
  or run.
- Missing: the window tint per season, the browser identity and agent memory per season (both need their apps), the
  calendar as a schedule source, switching workspace with a season (a season's rooms apply only in its own workspace,
  and say so elsewhere), and per-app quiet rules (it uses Mini's one Do Not Disturb).
- Code: ui/shell/src/state/seasons.ts, seasonsStore.ts, frame/SeasonChip.tsx, frame/SeasonCard.tsx,
  frame/seasonsCommands.ts, pages/seasons/.

## Glance-safe: One glance, four audiences, with Glance-safe lock as a surface (`command.html#glance`, `shell.html#glance-lock`)
- Switch: Settings › Labs › Glance-safe (`labs.glance`), off by default. One audience model, as CRITIQUE.md asks: the lock-screen
  concept is a surface of it (the away card), not a second idea.
- Four audiences, loudest first: Just you, Someone beside me, Sharing or presenting, Away. Mini uses the quietest of what you set and
  what it notices, so noticing something can only hide more. Noticed by itself: Mini is locked (away), Presenting is on (sharing),
  no input in Mini's window for 2, 5 (default), 10 or 15 minutes or never (away, until the next input). Set by you: someone beside
  you, and sharing when another app shares the screen (Mini can't see that; picking Sharing turns Presenting on, picking anyone else
  turns it off). A `__MINI_SHELL__.screenShared(bool)` slot is ready for the desktop; nothing sends it yet.
- What steps down, in-window: notices in the Tide from an app, or carrying a request's words, become "Chat sent a notice"; request
  notices and the island's "Needs you" lines say only "Agent is asking you something" and are never answered in place (Review only);
  sidebar rows lose subtitle, thumbnail and chart label beside you, and while sharing their titles become the site or kind except
  the row on screen; away, every title. Anything but "just you" also sets the shared privacy step (`audienceContext.presenting`), so
  private sidebar rows, widgets, Mise, the menu bar popover and the notch island step down exactly as they do for Presenting.
- The chip at the top of the window always shows the audience; one tap goes back to Just you, or from Just you to the last quieter
  audience you picked. Its arrow lists all four with what each changes and why Mini is where it is ("Noticed" or "You set").
  Palette: "Who's looking: …". Settings › Privacy and data › Who's looking: the switch, the away time and the plain note on what is
  noticed and what is manual. Stepping away covers the window with the time and counts only until you press I'm back (the pointer
  alone doesn't lift it). Everything is local: two preferences in localStorage (`mini.glance.v1`), nothing sent.
- Missing: native notifications follow the host's own Presenting rule, not "beside" or idle away; screen-capture detection needs the
  desktop; typing inside a native page doesn't reach the shell, so a long spell of it can read as away; pages you open yourself
  (Requests, the review card), the runtime switcher's thumbnails and palette previews are not changed; per-widget levels from the
  hub's lock mock are not built (widgets use the existing private/secret marks). Not yet looked at in a running Mini.
- Code: ui/shell/src/state/glanceSafe.ts, glanceSafeStore.ts, frame/GlanceSafe.tsx, frame/glanceCommands.ts,
  pages/settings/PrivacyGlance.tsx.

## Quiet hour (`frontier.html#quiet-hour`)
- Switch: Settings › Labs › Quiet hour (`labs.quiet`), off by default. Not a second Do Not Disturb: starting an hour turns Mini's one
  Do Not Disturb (`dnd.until`) on for the same time, so the host keeps enforcing it for app alerts, and adds the account at the end.
  Do Not Disturb already on for at least as long is left alone; ending early puts it back as it stood; turning Do Not Disturb off by
  hand (or the lab off) ends the hour, and the account says why it ended.
- Start: top bar Controls › Quiet hour… (30 min, 1 hour, 90 min), or "Start a quiet hour" in the command bar. While it runs the band
  chip reads "Quiet · 3:00 PM · 3 held" in place of the Do Not Disturb chip; pressing it ends the hour now.
- What is held: every new notice (toast) unless it answers your own click or key press in the last 3 s (it comes through, with that
  reason); the missed-notices line stays down and anything that would have collected in it goes into the account; agent requests
  that arrive during the hour are left out of the toast stack and the island's "Needs you" line. A request is never answered or
  declined for you: it stays pending on the Requests page. One comes through only when it names a task and its app's island says it
  is working ("It holds up a task that is running in Agent, which cannot go on without your answer"). Requests already waiting
  when the hour began are not counted.
- The account ("While you were quiet") opens when the hour ends, and again from Controls or "What the last quiet hour held":
  a headline in plain words, "Came through" (each with its reason), "Held back" (time, from whom, what; a held notice's action, such
  as Undo, only while it would still have been good; each held request's fate read back from the host: still waiting with Review,
  answered or declined elsewhere, or ran out), and "Held by Do Not Disturb", the host's own per-app count of alerts it held over the
  hour (it keeps a count, never the words; if the count can't be read the account says so instead of claiming none). Glance-safe
  shortens app words in it as everywhere. Session only: nothing persisted, nothing sent.
- Missing: the frontier's watch and voice companion (the break-through list and haptics) and Shutter's shared focus contract; a
  reload during the hour loses the account (Do Not Disturb still runs out on time); clicks inside app frames and native pages don't
  reach the shell, so an app's own toast answering an in-app click is held; the break-through rules are fixed rather than chosen per
  hour; the layout is not frozen. Not yet looked at in a running Mini.
- Code: ui/shell/src/state/quietHourModel.ts, quietHour.ts, quietSignals.ts, frame/QuietHour.tsx, frame/quietHour.css,
  frame/quietCommands.ts; the gate in state/store.ts (`setToastGate`), held requests in frame/Overlays.tsx and store `islandEntries`.

## Zoom out to the desk (`shell.html#zoom-desk`)
- Switch: Settings › Labs › Zoom out to the desk (`labs.zoomout`), off by default. Built on Rooms (ROOMS-BUILT.md): the desk is the
  rooms of the active workspace, so it is most useful once you have saved two or more rooms.
- ⌘⇧D (Ctrl+Shift+D), or the palette's "Zoom out to the desk", zooms the window out: the room on screen shrinks from filling the
  window to its card, and every room lies beside it as a card drawing its panes at their split, the dock under them. While no room
  is current, the screen itself is a card ("On screen, not a room") with "Save as room". The key is new in the Shortcuts table
  (`zoomout.toggle`), on no one else's chord (the test checks the reserved list per OS); it is read by physical key and taken before
  the Browser's ⌘D, and only while the lab is on.
- Zoom into a room: click it, Enter, or ⌘/Ctrl-wheel (a trackpad pinch) over it. That enters the room the way Rooms does (one undo
  step, old views parked). Clicking a pane zooms in with that pane focused. Escape or "Back in" returns to the window as it was.
- Move a pane: drag it onto another room, or Tab to it, press M, choose a room with the arrows and press Enter. A column becomes a new
  column at the right of the other room (or fills an empty slot); a docked pane goes to a free dock. The pane keeps its view, its
  params (the page) and the tabs the room remembered for it. Refused with a sentence when the other room already has three columns
  or the room would be left with no pane. When either room is on screen the panes follow at once.
- One undo: the move's toast, the desk's "Undo move", ⌘Z on the desk, the palette's "Undo the last desk move" and the shell's own
  "Undo layout change" each put back both rooms and, if the panes changed, the panes, in one step. (`layoutUndoTaps` in
  state/store.ts lets a change that touched more than the panes undo the rest with the same step.)
- Pictures are honest, not live: native pages cannot be drawn inside the shell, so the room on screen shows the pictures the desktop
  already takes of its pages while a full-window overlay is up (state/occlusion.ts), matched to panes by where they sit. A room you are
  not in shows the picture from when the desk last saw it, with its age ("a picture from 4 minutes ago"), or a labelled card (app,
  the tab's title, its site). Apps drawn inside Mini's own page, the browser shell and private panes always get the card. Pictures are
  kept in memory only (at most 12), never written anywhere, and dropped on lock, Presenting, Glance-safe, a workspace switch or the lab
  turning off; while Presenting or someone may be looking none are shown. The desk says this in its legend line.
- The key inside an app: ⌘⇧D is one of the lab keys an app frame forwards while its lab is on (`LAB_KEYS`, frame/labKeys.ts; "Keys that
  reach the shell" below), and on Windows and Linux a Browser page hands it over too. The Terminal (split) and the Agent (changes) keep
  it for themselves while the keyboard is in them. The Browser's ⌘D (bookmark) and the Canvas' (duplicate) are not taken with Shift.
- Missing: the native macOS menu has no key equivalent for ⌘⇧D, so on a Mac it does nothing while the keyboard is in a web page (the
  palette works everywhere); pop-out windows, saved layouts and the launcher strip
  from the hub's mock are not on the desk (only rooms and the screen); drag-to-merge a pop-out onto the window's edge; reordering panes
  inside a room on the desk; a live or periodically refreshed thumbnail (needs ScreenCaptureKit / Graphics Capture / PipeWire in the
  host); Ctrl-scroll to zoom out from the window itself (native pages and app frames take the wheel). Not yet looked at in a running
  Mini: the zoom animation, the card grid and the drop highlight are unseen.
- Code: ui/shell/src/state/zoomDesk.ts, zoomDeskStore.ts, frame/ZoomDesk.tsx, frame/zoomDesk.css, frame/zoomCommands.ts; small
  hooks in state/roomsStore.ts (`setRoomsState`, `showOnScreen`) and state/store.ts (`layoutUndoTaps`).

## Ambient rim (`command.html#ambient`)
- Switch: Settings › Labs › Ambient rim (`labs.rim`), off by default. Display only: it reads state the shell already has and changes
  nothing the Agent may do; nothing is sent.
- A thin, still line in the header of the pane where something is happening, so you can tell which pane is busy without reading. One
  colour and glyph per kind: working (the agent's orange, the agent mark), waiting on you (blue, a hand), listening (green, a microphone). The word also joins the pane's accessible name ("Browser, Waiting on you"). When a pane has
  several, waiting on you wins, then listening, then working. The focused pane of several is dimmed.
- What lights which pane (state/rim.ts `rimByPane`): an app's island state (needs, listening, working) lights every pane of that app;
  live activities of kind agent, progress and download light it as working, recording as listening (ended ones, timers, media and
  calls do not); the Browser pane whose tab the Agent holds (`toolbar.state.agent`, Visible hands' pane) is working; each pending
  request lights one pane, the app it is about (for the Agent's own requests, the Browser tab its hands are in), else the asker's;
  the app the microphone bridge records for, and the Agent pane Voice's words go to (Talk and point's target) while Voice listens.
- Drawn in shell chrome only: a flat line along the bottom edge of the pane's own header, so it is whole at any width and never lands on a
  page, native or not, with the glyph after the header's words (in a theme frame's own head the glyph stands on the line). A view alone
  on the stage has no header, so the top bar's bottom edge carries its line, with the glyph beside the view's name. Until December 24,
  2026 it was a pulsing ring with an inner glow; the page covered all of it but the header, so a split showed a glowing half frame.
- Only ever quieter: out while Mini is locked, Presenting is on, Glance-safe says sharing or away, or Voice holds the whole stage;
  someone beside you gets Whisper whatever you chose. Strength is Whisper (default) or Clear, from the palette ("Ambient rim: clear"),
  kept in `localStorage["mini.rim.v1"]`. Nothing moves; forced colours draw a solid system-colour line with the glyph.
- Missing: the light does not reach the pane body (the frame layer and native pages sit above the shell, and the seams are 1 px), so
  the header is all there is to draw on; the Agent's side column has the app's own header, which says Working itself, and no line; click-the-glow-to-jump is the header's usual press (it focuses the pane), with no own target;
  window full screen does not put it out (the hub lists it as a trade-off; it would hide the feature for people who live in full
  screen); the strength has no Settings row, only the palette; two panes of one app both light for an app-level state, because the
  island says only which app; the Tide's ranking is not shared yet (CRITIQUE.md asks for one glance model). Not yet looked at in a
  running Mini.
- Code: ui/shell/src/state/rim.ts, rimStore.ts, frame/Rim.tsx, frame/rim.css, frame/rimCommands.ts; wired in frame/Panes.tsx (Pane)
  and frame/TopBand.tsx (solo view).

## Typeset Reader (`browse.html#typeset-reader`; CRITIQUE row: Safari Reader, Instapaper, Readwise Reader margin notes, Tufte CSS)
- Switch: Browser app setting `labsTypeset` (Settings › Labs › Typeset Reader), off by default. It lives entirely in the Browser,
  on top of its existing Reader (`core/reader.ts`) and the kept highlights of Gathered highlights (`highlights.ts`); no new app,
  store or permission.
- Reading: with the switch on, Reader reads the page with `typeset: true`, still on this device from the snapshot the Browser
  already takes. Footnotes (a short `<sup>`/`doc-noteref` link to an anchor in a footnotes or references list, Wikipedia's
  `cite_note` included) and sidenotes or margin notes written into the text (Tufte CSS `.sidenote`, `.marginnote`) are moved out
  of the text into notes, each keeping where it was referenced; backlinks and the emptied list go. Figures (a `<figure>` with a
  picture and caption, or a lone picture at least 240 by 120) are kept in reading order. Pictures are drawn in the page from what
  it has already loaded into a canvas and handed back as JPEG data: URLs (no picture is fetched; at most 24, 1400 px a side,
  about 6 MB in all); a picture the page will not give up (from another site without CORS, or not loaded yet) keeps its caption
  and description. The page's language is read for hyphenation. The article's text keeps its notes after the body, so sharing
  and "Ask the agent" still get them.
- The page: a measure of 66 characters, one rhythm (the body's line height) that every heading, margin and note sits on, a modular
  scale (major third) from the Reader's text size, book indents, a drop cap with a small-caps first line, old-style figures,
  justified and hyphenated text only where the page states a language that hyphenates (a "Justify text" box in Reader settings
  turns it off), and the system serif (ui-serif / New York, Iowan, Charter, Cambria, Noto Serif). In a pane 50 em wide or more the
  margin opens and notes float into it beside the paragraph that first references them, Tufte-style, so they never overlap; in a
  narrower pane they sit under their paragraph like footnotes. Reference numbers are buttons ("Note 3") that light and focus
  their note; their labels are drawn by CSS so selections still measure the article's own text. Wide landscape figures span the
  text and the margin.
- Zoom (second step): the tab's zoom (Cmd + and Cmd −, the Zoom row and chip) now scales the typeset page; before, it zoomed only
  the hidden page behind Reader. `zoomedScale` multiplies the Reader's text size by the zoom, so every step, the rhythm, the measure
  (66 `ch`) and the margin (12 body sizes) grow together. The margin opens only while the text keeps at least 45 characters a line
  beside it at that size (`marginFits`, about 770 px at 100 percent, close to the old 50 em rule, and wider in step when zoomed in;
  measured with a ResizeObserver, since a container query can't read the body size), so zooming in folds the notes under their
  paragraphs instead of squeezing the text, and your margin notes stay beside their passage. Pinch to shorten (the Reader's other
  `zoom`, Browser setting `labsZoom`) now works in Typeset too, as in the plain Reader: the length switch, a pinch, highlights
  kept word for word, a private tab asks first; at Full the notes and margin are untouched. Both stay behind their own switches.
- Your notes: select text and the colour bar also offers "Add a margin note" (it marks the passage yellow and opens a note in the
  margin); pressing a mark offers "Margin note". A margin note is the highlight's thought, kept in the Browser's `storage.kv`
  with the other highlights, never from a private tab (a private tab is typeset but nothing is marked). Hovering or focusing a
  margin note lights the passage it speaks about; pressing it edits it. Highlights now work with either Gathered highlights or
  Typeset Reader on. With Gathered highlights on too, the rail (copy, Notes, All reading, the Agent) opens from the page's corner.
- Pages and a book spread (follow-up): Reader settings › Layout offers Scroll (still the default) or Pages, kept with the other
  Reader settings in the Browser's storage on this device, so each device remembers its own. With Pages the article is laid out
  in CSS columns, one column a page, a whole number of lines tall so every page ends on the rhythm (`pageGeom`). A pane wide
  enough for two pages of at least 50 characters a line shows a two-page spread that turns two pages at a time; a narrower one
  shows one page. A page wide enough keeps its own margin for the notes (each piece of text leaves it free and the notes float
  into it); a narrower page puts them under their paragraph. The bar under the pages reads "Page 3 of 11" (or "Pages 3–4 of
  11"), with previous and next, a "Go to page" box, the length switch (with Pinch to shorten on) and the highlights rail button
  (with Gathered highlights on), so they can be reached from any page. Keys on the focused page: Right, Down, Page Down and
  Space turn forward, Left, Up, Page Up and Shift+Space turn back, Home and End go to the ends; a wheel or swipe turns one view
  at a time. The view remembers the place in the text (a block and how far into it the page starts, `anchorAt`), not the page
  number: a resize, the tab's zoom, the text size, the length switch or a margin note being written lays the pages out again and
  turns to the page that now holds the same text (`pageOfAnchor`); switching between Scroll and Pages keeps the block too.
  Focus moving onto another page (Tab, a note's reference) and a highlight opened from the rail turn to it. The pages are
  clipped, never scrolled, so nothing can leave them half-turned. A turn the reader asks for slides (`--dur-slow`); a relayout
  never moves, and with reduced motion (the system setting or Mini's own) no turn moves either. Find in page: while the typeset
  page is shown, the Browser's find bar searches the article you are reading (`typesetFind.ts`, case ignored, starting at your
  place) instead of the web page behind Reader, marks the match with the CSS Custom Highlight API where the engine has it, and
  turns to its page (or scrolls to it). Highlights, margin notes, zoom and the length switch work as on the scrolling page.
- Not built: the hub's agent summary in the margin (it would ask the Agent; nothing here does), the same typesetting in the Reader app's PDF Reading view (APP-READER-05 has its own document model
  in apps/reader/src/reading; sharing would mean moving the scale and CSS into ui/kit), pictures from other sites that refuse a
  canvas, and per-language hyphenation tuning beyond the browser's own `hyphens: auto`. The plain Reader still ignores the tab's
  zoom (only Typeset was in scope); the narrow-pane ragged-right rule is still a container query in root ems. Shortened text (Short,
  One line) has no notes, since the passages they belong to are gone until Full. Not yet looked at in a running Mini.
- Not built for pages: page breaks are the engine's column breaks (headings kept with what follows, figures and code kept whole),
  so there is no widow and orphan tuning beyond CSS, no running heads or folios on the page itself (the number is in the bar),
  and no page-turn gesture beyond the wheel and keys. Pages and the spread have only been checked with a stand-in layout in tests
  (jsdom lays nothing out), not yet in a running Mini; a long note floated into a page's margin near the foot of a page may be
  pushed to the next page by the engine. Find in the plain Reader still searches the page behind it.
- Code: apps/browser/src/core/reader.ts (`TYPESET_FETCH_SCRIPT`, `takeNotes`, `placeNotes`, figures), core/typeset.ts (scale,
  `zoomedScale`, `marginFits`, justify rule, pieces, note placement), core/typesetPages.ts (`pageGeom`, `pageCount`, `pageAtX`,
  `keyTurn`, `pageLabel`, `jumpPage`, `anchorAt`, `pageOfAnchor`, `findMatches`, `nextMatch`), ui/Typeset.tsx (`pageZoom`, `zoom`,
  pages, keys, find), typesetFind.ts (the find bar's hook, used in ui/Main.tsx `runFind`), ui/Reader.tsx (`paged`, Layout), the
  `.reader.typeset` rules in ui/styles.css, pages.ts `fetchArticle`, highlights.ts `typesetOn`; Labs entry in
  ui/shell/src/state/labs.ts. Tests: core/reader.typeset.test.ts, core/typeset.test.ts, core/typesetPages.test.ts,
  ui/Typeset.test.tsx, ui/TypesetPages.test.tsx, ui/Main.typeset.test.ts, settings.typeset.test.ts, pages.test.ts.

## Fifteen seconds (`start.html#fifteen`; CRITIQUE row: mad-libs onboarding forms, Arc's first-run)
- Switch: Settings › Labs › Fifteen seconds (`labs.fifteen`), off by default. With it off, setup's Welcome is unchanged.
- Built on the existing first run, not instead of it: Welcome keeps Get started and Quick start, and adds "Or say it in
  one sentence": "I mostly use Mini for [shipping software / running a team / writing and research / just looking
  around], I'd like the agent to [ask me / show me a plan / just read, never act] before acting, and my day starts at
  [5:00 to 11:00]."
- Set me up shows the four choices as plain sentences, each with its own Undo (Put back returns it), a small sketch of
  the first room's panes at their widths, and the seconds so far. Changing a blank changes the choices on the spot and
  says what changed. Nothing is written while choosing.
  - First room: Shipping (Editor and Terminal, Editor wider), Team (Team Board and Notes), Writing (Notes and Browser) or
    Looking around (Browser alone), placed at the top of Rooms and entered when setup finishes. Apps that are not in the
    starter pack, or not installed by then, are left out.
  - Start page: where you left off (so the room comes back) for shipping and writing, the Dashboard otherwise; never
    where the organisation fixed it.
  - Quiet hours: a "Quiet hours" season with Do Not Disturb from thirteen hours after the day starts until it starts
    again, every day. Seasons asks before each change, as it always does; the line says when it turns Seasons on.
  - Starting leash: `agent.mode` is the stricter of the answer (Ask, or Read) and what is set now, so it is never Full
    and never looser than today's default; "show me a plan" also starts the Agent's composer in Plan when that is
    stricter. A guard (`neverWider`) refuses any write that would widen either.
- That's it saves the answers (`localStorage["mini.fifteen.v1"]`) and goes to setup's last step, which installs the
  starter pack as Quick start does (no model is connected, no account made, no terms accepted). Its summary lists "From
  your sentence:" lines; its button applies the kept choices and opens the room. A toast says how many seconds it took
  and offers Put it back for ten minutes, which undoes exactly what was set (room off the list, season removed, start
  page, mode, composer and the Seasons switch back as they were).
- Missing: the hub's live rearranging of the real window behind the question per answer (setup's window has nothing
  open yet; the sketch stands in for it), the model question ("with Ollama / my key / no model yet"), a per-answer
  10-second undo timer (an Undo stays until That's it instead), and making the first room the first season. Not yet
  looked at in a running Mini.
- Code: ui/shell/src/state/fifteen.ts (model), fifteenStore.ts (apply, Put it back), pages/onboarding/Fifteen.tsx, the
  Welcome and Done hooks in pages/onboarding/index.tsx, `leaveOnboardingInPlace` in pages/common/shell.ts, and two quiet
  season helpers in seasonsStore.ts. Tests: state/fifteen.test.ts, state/fifteenStore.test.ts,
  pages/tests/onboarding.fifteen.ui.test.ts.

## Intent tiling (`shell.html#intent-tiling`)
- Switch: Settings › Labs › Intent tiling (`labs.intenttile`), off by default.
- Type what you are about to do ("compare these two flights", "write the reply while reading the thread", "debug with
  agent below", "just the browser") in the field at the top of the band's Arrange menu, or in the palette ("Arrange for …",
  shown only when the words read as an arrangement). The preview shows a glyph of the panes, one because sentence that
  names the word behind each choice ("Because “write” gives Notes the most space and “thread” keeps Browser “Re: launch
  thread” beside it."), the line-by-line reasons, and two alternatives (Even split, the other view leads). Nothing moves
  until Arrange.
- Local and deterministic: a small rule-based reader (no model, no network). Clauses split at while / with / beside /
  and / commas. Each clause finds, in order: an open view whose title has your word (a named app keeps it to its own
  views), "these two" / "both" / "this" (the columns on screen, the focused view), a named app, then the verb's usual app
  (write → Notes, read → Browser, code → Editor, run → Terminal, ask → Agent, plan → Schedule). "compare" / "even" split
  evenly, "just" leaves one view, "below" docks its clause; otherwise the view you write or code in leads at 2:1 and takes
  the focus. A sentence that is a room's name ("the launch brief room") enters the room. Private panes are never matched
  by title or quoted. No on-device model API exists in the shell, so there is no ranker.
- Arrange is one undo step through `replaceLayout` (or `enterRoom`). Nothing is closed: views that do not fit stay open
  as hidden columns (as Restore default layout does), the sidebar panel stays. At most three columns, fewer when the
  window is narrow, each left-out view named. Undo arrangement: the toast, the palette for 10 minutes, and "Why it looks
  like this" in the Arrange menu while the panes are still the ones the words made (a room is left first so its autosave
  keeps the room as it was). It may open an app's view you named; it never runs the Agent, sends, edits or loads a page.
- Missing: the "agent call only for fuzzy phrases" fallback from the hub (deliberately not built: it would send words off
  the device), a vocabulary for left/right/above placement and sizes ("a third"), a pane's own content beyond its title,
  pressing a because line to change that one decision, and the because record reused for agent-made changes (PRODUCT.md).
- Code: ui/shell/src/state/intentTile.ts (pure), intentTileStore.ts, frame/IntentTile.tsx (in frame/LayoutPicker.tsx),
  intentTile.css, frame/intentTileCommands.ts.

## Policy you can read (`portal.html#policy`; CRITIQUE row: Intune/Okta policy descriptions, Cedar natural-language, Google Workspace admin)

Labs id `policyread`, the Portal app's own setting `labsPolicyRead`, off by default. The hub marks this concept superseded by
Dry-run the past; this builds its readable half (the sentences that Dry-run the past keeps as its draft), not the replay.

- One sentence table (apps/portal/src/policyRead.ts) turns every key of every policy area in `FIELDS` (apps/portal/src/policy.ts)
  into a plain sentence written to the person it applies to ("Mini opens on the Dashboard for everyone."), with "For you" where
  the effect is not already plain ("Your start page is fixed by your organisation and shows a lock in Settings › General.") and
  who enforces it from the existing `ENFORCEMENT` map ("Enforced by the app on members' devices." / "Not enforced yet."). Each
  high-risk agent rule is its own sentence. A lock marks only what the organisation set away from Mini's default. A malformed
  stored value reads as the default, as the editor does. A key without its own words still reads as "Title: value." (a test
  checks every shipped key has words).
- For every member, Portal › Home gains "What your organisation sets": the published policy (`GET /orgs/{o}/policy`, which any
  member may read and Home already loaded) as sentences, only what differs from Mini's defaults unless "Show Mini's defaults too",
  each with where it comes from ("Acme · Dashboard policy v3, published … by Priya Nair") and the enforcement line. Drafts are
  never shown to members.
- For admins, Portal › Policies gains "What members will read" above the form: the same sentences rebuilt on every keystroke from
  the form on screen, each changed line marked Tighter, Looser, Changed or New against the version in force (or Mini's defaults
  when nothing is published), with "Was: …" and a count; a removed rule stays as a "Removed: …" line so a loosening never just
  vanishes. It reads only: it adds no request, and editing the form still changes only the form until the editor's existing Save
  draft or Publish (unchanged; a UI test checks no request is sent while editing).
- Not built: the hub's dot-grid of who a change reaches and the 30-day replay (that is Dry-run the past), sentences that compile
  back to rules (the form stays the editor), the same reading in the shell's own Settings (Settings › Accounts and the locked rows
  could show these sentences, but the table lives in the Portal app; sharing it would mean moving it to ui/kit), and wording for
  per-app org settings (App settings). Seen in a running Mini against a throwaway portal (tools/e2e/labs-app-misc.e2e.mjs):
  off shows no sentences; on, Home says what the organisation sets and the admin's editor rewrites as fields change
  without sending anything; off again removes them. The member-only view was not seen live.
- Code: apps/portal/src/policyRead.ts, sections/PolicyRead.tsx, wired in sections/Home.tsx and sections/Policies.tsx; manifest
  setting in apps/portal/manifest.json; Labs entry in ui/shell/src/state/labs.ts (`PORTAL_APP`), search words in
  pages/settings/search.ts. Tests: apps/portal/src/policyRead.test.ts, policyread-ui.test.tsx, ui/shell/src/state/labs.ui.test.ts.

## Kind failures (`settings.html#kind`; CRITIQUE row: Apple HIG error copy, Stripe/Mailchimp voice, Windows Copilot "fix it" buttons)

Labs switch: core setting `labs.kind` ("Kind failures"), off by default. With it off every error toast and card reads exactly
as before (tested against the old text and markup, with Pre-mended on and off).

- One catalogue for the whole shell, `ui/shell/src/pages/common/kindFailures.ts`: `kindFailure(e)` reads a HostError (code,
  status, detail), a network TypeError, an Error, or the shell's own sentence for one (what `explain` and `humanError` say, so
  pages that hand ErrorState only words still find the kind), and returns ① what happened in plain words, ② what is safe (only
  where it holds for every failure of that kind, e.g. a refused session or a rule: "Nothing was changed."; never for a full disk
  or a timeout), ③ the one thing to do, at most one fix, and the code with the system's own words for Details. 22 kinds: lost
  session, host, offline, storage, locked, timeout, rate limit, rule, forbidden, grant, declined, expired, not found, conflict,
  invalid, no model, key, upstream, app, unsupported, internal, unknown. A host or app message leads only when it is plain
  (`plainEnough`: short, no code, path, stack, URL or "os error"); otherwise a sentence of ours leads and theirs goes behind
  Details.
- Extends Pre-mended rather than copying it: the full-disk / host-down / network patterns are now one `classifyMessage` in
  fixPlanners.ts that both `failureNote` and the catalogue use, and a lost link on a card that retries by itself uses
  `failureNote`'s exact words. A staged fix from a planner still comes first on a card.
- The fixes, each only re-running, reconnecting or opening a page: Try again (only when the caller hands over its retry),
  Reload the window (lost host session), open Settings at the section that decides (Models for no model or a refused key,
  Agent and access for a rule, Diagnostics, System Monitor's doorway, for disk use), or the app's Library page for a grant
  (only when the error names the app). Nothing spends, sends, signs in, deletes, changes a rule or security setting, or lets
  the agent do more; the person makes any change on the page that opens. The shell registers how fixes run
  (`wireKindFixes` → `runKindFix` in store.ts, called from Frame.tsx); an app drawing ErrorState on its own has no runner and
  so offers only Try again.
- Toasts: `failToast(e, { lead?, retry? })` in store.ts replaces the shell's 50 error toasts: 46 `toast(explain(e), { icon: "warn" })`
  calls, three with a lead such as "Could not remember that: ", and the Overlays decide path. On: "Mini lost its connection to its own host on this
  computer, so it could not do that. Nothing was changed. Reload the window to reconnect." with a "Reload the window" button.
  The Overlays decide path still says `decideRefusal`'s words first.
- Cards: ErrorState takes `cause` (useLoad now keeps the raw error beside its words, and the shell's pages pass it); with the
  lab on it draws the kit's ErrorCard with the catalogue's words, `data-kind`, the blocked tone for rules, grants, forbidden and
  locked, and the fix as the one action when trying again cannot help.
- A portal 429 (Pre-mended's STA-18 "slow down" card): `classifyMessage` also reads `portalSlowDown`'s words (as "limit",
  via `slowDownWait`), and the catalogue maps it, or a `rate_limited` HostError, to its rate-limit kind. With the lab on the
  card is the same warning card as Pre-mended's: the catalogue's ① ("The service asked Mini to slow down for a moment."),
  Pre-mended's ② and ③ with the countdown ("Mini will try again in 12 seconds."), and "Try again now"; `autoRetry={false}`
  callers get no promise of a try of their own. Pages also keep Pre-mended's `safe=` beside `cause=`.
- Not built: the ✦ agent offer ("I can save it to your Desktop") — it would need the model and would let the agent act; the
  remaining STA flows that are not shell errors (Browser's own page-load errors, DNS pages inside apps); a copy review of the 22
  kinds; and nothing has been looked at in a running Mini yet. Tests: pages/tests/kindFailures.test.ts,
  pages/tests/errorState.kind.ui.test.ts, state/failToast.ui.test.ts.

## Patch cables (`frontier.html#patch-cables`; CRITIQUE row: Yahoo Pipes, Node-RED, Quartz Composer, Shortcuts. No browser has done it.)
- Switch: Settings › Labs › Patch cables (`labs.cables`), off by default.
- With two or more app panes on screen, each pane header shows its ports: a filled dot per output, a ring per input.
  Drag from a dot to a ring to plug a cable in, or press the dot (Enter or Space) to pick a cable up and then press a
  ring; fitting rings light, Escape puts it down. Only these presses plug a cable: no app message and nothing the Agent
  does can. One output can feed two inputs; at most six cables; a pane lent view only (Passing paper) takes no cable.
- A small, honest set of ports, each something the apps already expose. Outputs: "Selected text" in any app pane (the
  `selection` report every SDK frame sends; a private tab's is never reported, so it never crosses), and Schedule's "Next
  event" (its read-only widget action, asked at plugging and every minute). Inputs: Notes' "New line" (one line at the end
  of the note open in that pane, through the same path as typing, so it saves like any edit) and the Agent's "Message
  draft" (in the message box after what is there, `source: "cable"`, which the Agent never sends even if asked).
- While plugged in and both panes are on screen, a selection crosses once it has stayed the same for 0.9 s (never the
  same text twice in a row) and the next event crosses when it changes. Each landing runs a bead along the drawn cable
  (none under reduced motion; it glows once) and is listed: the count in the middle of the cable opens the list with Undo
  per crossing, Hold / Let it go on, and Unplug; Settings › Labs shows every cable, live or parked, with the same
  controls. A hidden pane parks its cables until it shows again. Rate limits: 1.5 s between crossings, 20 in five
  minutes, then the cable is held until you let it go on. With Living seams on, each landing is on the seam's ledger as
  kind "cable" (never the words). Everything is in this window's memory only; turning the lab off unplugs and forgets it.
- The rules, held in code: a cable carries text between apps on this device only. Notes refuses a cable in a team
  workspace (its notes leave the device), on a view-only note, in Trash and during a conflict; the Agent only ever gets
  a draft and nothing is run or approved; nothing writes into a web page's form.
- Bridge: shell → app commands `cable.in {text, from, port}` and `cable.undo {text, port}`, answered `{ok}` or
  `{ok: false, reason}` (CONTRACT § 5 "Patch cables"). No manifest change and nothing from the Rust host.
- Missing: typed ports declared in manifests (the hub's "url-list", "table", "number series"), the dashed cable with one
  agent step to convert a mismatch, a Browser input (deliberately not built: it would write into a page), cables that
  survive a reload, a cable drawn over native pages (it passes under a page between its ports; its ends, count and list
  are in the headers' row), ports in theme packs' own pane heads, ink gestures to plug and cut, and a look in a running Mini.
- Code: ui/shell/src/state/cables.ts (pure), cablesStore.ts, frame/CablePorts.tsx, frame/CableLayer.tsx, frame/cables.css,
  pages/settings/LabCables.tsx; the selection hook in frame/AppFrame.tsx; apps/notes/src/cables.ts and its handler in
  App.tsx; apps/agent/src/core/cable.ts, `cableIn` / `cableUndo` in ui/controller.ts, the take-back in ui/Composer.tsx.

## Engine as a lens (`browse.html#engine-lens`): built, then taken out on 24 Dec 2026
- The person who runs Mini found the ring and the engine's name on the address too much to look at for something they rarely ask.
  The Labs switch (`labsLens`), the ring, its panel and the `lens` field of `toolbar.state` are gone. A saved `labsLens` is ignored.
- What shows an engine now: nothing at rest while every open tab uses one engine. While open tabs use two, a tab that is not in the
  engine new tabs open in has a small hollow dot in the sidebar (Settings › Appearance › Row details, "Browser engine dot", on by
  default; `state/rowFacts.ts` `usesTwoEngines`, `.sb-eng`). It is the last of a row's marks: anything else the row has to say wins.
- Where to look for it: "Opened in Chromium" in the tooltip of a sidebar tab and of the address, whenever the tab is not in the usual
  engine; and the Browser's More › How Mini browses, which names this tab's engine, switches it, and keeps one for a site.

## Co-pilot terminal (`browse.html#copilot-terminal`; CRITIQUE row: Warp AI, Amazon Q (Fig) ghost text, fish autosuggest, Copilot CLI)
- Switch: Terminal app setting `labsCopilot` (Settings › Labs › Co-pilot terminal), off by default. It lives entirely in the
  Terminal app; no new store, permission or host change. Labs entry `copilot` in ui/shell/src/state/labs.ts (`TERMINAL_APP`).
- What it does: as you type at a prompt, a grey ghost after the cursor completes the line, first from your own command history
  in Terminal (newest first; the same filtered list as the history picker, so secret-looking lines are never in it, and it is
  kept only in memory unless "Remember command history" is on, in Terminal's own storage on this device), then from a built-in
  catalogue of 76 common commands, each with a plain explanation (git, ls/cd, npm/pnpm, cargo, docker, ...). → fills the ghost in as typed keys; it is
  never a newline, so Enter is always the person's, and → without a ghost is the shell's own key. Under the cursor row (above it
  on the last row) one plain line says what the command will do ("From your history: Shows which files changed ...").
- Risk: a heuristic per command, quote-aware, through `sudo`/`env`/`X=1` prefixes and across `&&`, `;` and pipes. Danger: rm -r/-rf,
  force push, `git reset --hard`, `git clean -f`, `git checkout -- .`, `git branch -D`, dd `of=`, mkfs/wipefs/diskutil erase, a
  redirect onto /dev/sd*, chmod 777, `find -delete`, curl/wget piped into a shell, the fork bomb, docker prune, kubectl delete,
  terraform destroy, DROP/TRUNCATE in psql/mysql, rsync --delete, PowerShell Remove-Item -Recurse -Force. Caution: plain rm,
  `--force-with-lease`, kill -9, shutdown, npm/cargo publish, scp/rsync to another host (names the host). Danger turns the line
  red with "Check this before Enter:" and marks the risky part inside the line (wavy underline in the ghost, a red rule under
  the cells of what was already typed); caution is amber. The words say what to check, never that a line is safe.
- Where it stays quiet: unless the screen row really ends with what was typed (so it waits for the echo, and an echo-off
  prompt shows nothing), after any edit Terminal cannot follow (Tab completion, arrows, Ctrl+R), at a "Password:"-style prompt,
  in full-screen programs (alternate screen), while scrolled back, while reconnecting, in a hidden pane, when the cells the
  ghost would cover are not empty (fish's own autosuggestion or a right prompt wins), or when the ghost would not fit the row.
- Nothing is sent anywhere: no network and no model; it reads the screen and the keys already typed, and only → sends text.
- Not built: the hub's agent-proposed multi-line plans (accept line by line with Tab, "Run accepted"); suggestions in the
  Editor's terminal pane and in agent tasks; feeding a selection via Ask Agent into the next suggestion; per-shell PowerShell
  rules beyond a few; a setting to remap accept; word-by-word accept. Terminal has no private-session idea, so there is no
  private case to hide history from (history stays on this device either way). Seen in a running Mini (tools/e2e/labs-app-misc.e2e.mjs): no
  suggestion while off; on, a grey suggestion with its reason, Right arrow takes it and nothing runs until Enter; off
  again removes it; a command run in the session is offered again and said to be from history. The destructive-command
  warning is covered by tests only; test/*.browser.cjs were not run.
- Code: apps/terminal/src/copilot.ts (catalogue, tokenizer, `riskOf`, `explain`, `suggest`, `copilotView`), copilotOverlay.ts
  (drawing; text only, never markup), live.ts (`refreshCopilot`, → in `input`), linetrack.ts (`current`), settings.ts and
  manifest.json (`labsCopilot`), App.tsx (`copilotHistory` hook), the `.copilot` rules in styles.css. Tests:
  apps/terminal/test/copilot.test.ts, copilot.ui.test.ts; ui/shell/src/state/labs.ui.test.ts.

## Capital in plain sentences (`apps.html#capital-sentences`; CRITIQUE row 2/3/5: Apple Screen Time summary text, Health summaries, Monarch AI recaps)
- Switch: Capital app setting `labsCapitalWords` (Settings › Labs › Capital in plain sentences), off by default. It lives entirely
  in Capital; Labs entry `capitalwords` in ui/shell/src/state/labs.ts (`CAPITAL_APP`, now also named in `LAB_APP_NAMES`). No new
  capability, action, store or host change.
- What Capital is: despite the name, Capital keeps *hours* (planned and closed-out hours by category, work mode, time of day,
  outputs, interruptions), not money. So the sentences are about time, as the hub mock-up has it ("Change the hours on the left").
- What it does: on 7-Day Patterns, above the KPI tiles, up to five plain sentences say what changed since the seven days before
  and what stands out: how many hours were closed (count or percent change), the category that clearly leads, the category that
  moved by two or more hours, the fullest day, the part of the day most hours started in (60% or more), how many hours ended with
  a written output, interruptions against the week before, and how many hours the Agent ran or you oversaw. Rules are ranked so
  the most important five are kept, then shown in a natural reading order, "how much" first. With nothing closed in two weeks it
  says there is nothing to describe yet.
- Grounded: every number in a sentence is a button. Pressing it opens that sentence's "Why this sentence?" (the rule in one line
  and a real table of the figures it rests on, this week and the week before) and lights the matching row of the table below
  (closed hours, outputs, interruptions, a category, a day, a work mode or a part of the day). Tests check that each number in a
  sentence is one of its figures and that each figure equals the table's value.
- Tone: past tense facts only; never advice, grades, praise or scolding, and no single score (the self-rated value of an hour is
  never summarised). A test runs 60 generated weeks against a list of banned words ("should", "only", "too", "score",
  "consider", ...) and exclamation marks. The existing recommendation line under it is unchanged.
- Private: worked out in the Capital view from the hours it already loaded (`twoWeeks` = `weeklyAnalytics` for today and for
  today−7); no network, no model, no new worker call; it never writes a record. It is shown on the Patterns page alone: the two
  `private` widgets and the agent-callable `capital.analytics.weekly.v1` are untouched, so the sentences never appear where
  Capital's numbers are marked private. Capital has no in-app "hide numbers" mode to honour.
- Follow-up, the Sentences / Numbers switch (same `labsCapitalWords` switch, off by default): beside the page title, the kit's
  segmented control (`Segmented`, label "Show": Both, Sentences, Numbers; arrow keys, Home and End move it). Both is the default
  and is the page as before; Sentences shows the sentences alone (the recommendation line, tiles and lists go with the numbers);
  Numbers shows the page as it is with the lab off. The choice is remembered on this device only, in Capital's own localStorage
  (`capital.labsCapitalWords.view`); anything unreadable or unknown reads as Both, and a blocked store keeps it for the visit.
- Narrow pane: when Capital's frame is 639px wide or less (`(max-width: 639px)`, followed live as the pane is resized), Both puts
  the sentences first and folds the numbers under a "Show the numbers" disclosure ("Hide the numbers" when open); the switch
  still works (Numbers shows them in full, Sentences shows none). The mock's other half, the table appearing only when there
  is width, is this fold.
- Sentence-to-row links: each sentence has a "Show rows" toggle (`aria-pressed`; a click on the sentence's words does the
  same) that lights every row of the numbers the sentence was built from at once (`sentenceRows`: each figure's `ref`, once),
  scrolls the first into view, unfolds the numbers in a narrow pane, and says "Lit in the numbers: Learning, Closed hours." in a
  polite status line. Pressing it again, another sentence or Escape clears it; a number still lights its own one row. With
  Sentences alone there are no rows on screen, so the toggle is not offered.
- Not built: a sentence in the widgets (they are private); comparing more than the week before; other languages (the templates
  are English); remembering whether the fold was open. The app catalog (packages/catalog.json) still carries the setting's
  older description until the next repack. Seen in a running Mini (tools/e2e/labs-app-misc.e2e.mjs): off shows figures only;
  on, a sentence above the figures whose number opens what it rests on; off again removes it (the e2e does not yet press the
  switch, the fold or Show rows).
- Code: apps/capital/src/sentences.ts (pure rules and templates, `sentenceRows`), src/wordsView.ts (the switch's choices, the
  device store and the layout per choice and width), src/PlainSentences.tsx (Show rows, the status line), PatternsView.tsx (the
  switch, the narrow fold, `data-ref` rows and the lit rows), App.tsx (setting followed live), the `.cw-*` rules in
  src/styles.css, manifest `settings`. Tests: test/sentences.test.ts, test/ui.sentences.test.tsx, test/wordsView.test.ts,
  test/ui.wordsview.test.tsx.

## The day as a river (apps hub, Labs `river`, Schedule's own `labsRiver`, off by default)

CRITIQUE row 3/3/4 ("Sunsama, Morgen, Fantastical timeline, Reclaim. River is a skin."): the river alone adds nothing, so
this build puts the value in words and in one safe write.

- Where: Schedule gets a fourth view, River, beside Week, Day and Agenda, only while the lab is on (followed live from
  Schedule's settings; turning it off drops back to Day). It shows one day, with the usual previous/next day and Today.
- The river: one vertical channel, 8 AM to 6 PM widened to whole hours for early or late events and for now. Events are
  stones (the kind's colour, side by side where they overlap, a lock on Only me ones); they open the usual event dialog and
  are never dragged, resized or deleted from the river. Free time is open water, each stretch labelled in plain words from
  what is still ahead: "45 minutes free before Design review", "2 hours free after Standup", "10 hours free, nothing
  planned". Where events overlap, the banks pull in and it says "1:1 and Design review overlap for 30 minutes". "Now" is a
  marker that drifts down (a short transition) as the 30-second clock moves. The free list and the overlaps are repeated as
  text beside the river, so a pane or a screen reader gets the same answer.
- Planning: the side lists open Team board tasks with a due date (the tasks Schedule already reads for "Tasks due"): due
  that day, then overdue, then due within a week. Drag one into open water, or pick it and press "Plan here" in a stretch
  (the keyboard path). It becomes an hour (or up to the next stone) starting on the quarter hour of the drop, never before
  now, as an ordinary `build` event with nobody else on it and a note saying the River planned it. It is written only
  where it stays on this device: the Only me room, or the schedule itself when it is a local workspace; with neither, the
  River says so and plans nothing. "Undo" removes that block, only if it is still the version that was written.
- Safety: no invite, notice or mail; no accepting or declining; no change to any existing event; nothing new leaves the
  device (the Team board read is Schedule's existing overlay read).
- Motion: the decorative flow in the water stops under prefers-reduced-motion, Mini's reduced motion setting and in a
  hidden frame; the drift of now is a transition only where motion is welcome.
- Not built at first (see the follow-up below for buoys, the river across and the next two islands): a week of rivers; Focus and Capital times in the
  river (they stay in Day/Week); choosing a block length other than an hour; touch long-press drag (pick + Plan here works
  on touch). Seen in a running Mini (tools/e2e/labs-app-misc.e2e.mjs, a personal workspace): off, on, stones, free time
  in words, Plan here, Undo, off again; and in a team workspace of a throwaway Portal, where the planned block is an
  Only me block and Undo takes it back. Not seen live: the narrowing, and the drag (the script uses pick + Plan here). On a local schedule the hint says "a block on this schedule, which stays on this
  device", since there is no Only me room there. A stretch shorter than 15 minutes offers no Plan here.
- Code: apps/schedule/src/river.ts (window, open water, narrows, words, `planSpan`, `taskBlock`, `planTarget`,
  `riverTasks`), RiverView.tsx, App.tsx (the River view, `planTask`, `undoPlanned`), manifest.json (`labsRiver`), the
  `.river-*` rules in styles.css; ui/shell/src/state/labs.ts and pages/settings/search.ts. Tests:
  apps/schedule/test/river.test.ts, river.ui.test.tsx; ui/shell/src/state/labs.ui.test.ts.

### Follow-up: buoys, the river across and the next two islands (same lab, still off by default)

- Check-ins as buoys: Schedule has no check-in item of its own and this build adds no new source, so a check-in is
  Schedule's shortest kind of event: one that lasts ten minutes or less (`BUOY_MINUTES`; events are at least five). It sits
  on the river as a buoy (a small bell marker at its start, in the bank beside the stones), not as a stone: it does not
  break open water ("6 hours 45 minutes free after 1:1 with Ama" still reads as one stretch past a 12:30 check-in), never
  narrows the river, and is not an island. Each buoy is a button named "Check-in: Post check-in at 12:30 PM, 10 minutes",
  and the side list gains a "Check-ins" heading. The river never moves or changes a buoy; like a stone, pressing it opens
  the usual event dialog. A check-in belongs to the day it starts on.
- The river across: "River runs: Down | Across" at the top of the side list (a tab strip, arrow keys move it). Across, time
  runs left to right at 2px a minute, the hours sit above, lanes of overlapping stones stack, the banks of a narrowing are
  top and bottom, buoys float along the bottom edge and "now" is an upright line. Dropping a task reads the drop's left
  offset instead of its top. The choice is kept in `storage.kv` under `schedule:riverLayout` on this device only. A narrow
  pane (560px or less, the same width the pane layout already uses) always runs down and does not offer the choice.
  Planning (drag, or pick and Plan here) and Undo are the same code in both directions. The decorative flow runs sideways
  across and stops under the same reduced-motion, Mini-setting and hidden-frame rules (rules for `.river-view.across`
  outrank the one that names the sideways flow); now's drift is a transition of top or left only where motion is welcome.
- The next two islands: just now, the next two islands of today (events that are not check-ins; the one running now
  counts as the first) and the water between them in words: "45 minutes free before Design review", "Design review and
  1:1 with Ama overlap for 30 minutes", "30 minutes free between …", "… starts right after …", "Nothing after … today", or
  "No islands left today. The rest of the river is yours." It is about now whatever day the river shows. In a narrow
  pane it comes first and the whole day (tasks, Plan here, the river) is behind "Show the whole day"; an island opens the
  usual dialog. Schedule already has a widget, so while the lab is on the Up next widget becomes "Next two islands" (the
  worker reads `labsRiver` from its settings): its rows are the two islands, marked private as before, and its words
  name no event ("45 minutes free before the next island", "30 minutes free between them"), so nothing more shows while
  Mini is locked or shared. With the lab off the widget is Up next, unchanged.
- Safety: nothing new is written except the layout choice on this device; no new source is read; the widget reads the
  same local keys as before.
- Not built here (flags and the gallery preview came in the next follow-up): calling
  events check-ins by anything but their length (a 15-minute standup is an island); a check-in from the Check-in app's
  own recurring checks (that would be a new source for Schedule); the compact form at another width than 560px.
  packages/catalog.json is not repacked here.
- Code: apps/schedule/src/river.ts (`isBuoy`, `buoysOf`, `buoyLabel`, `parseLayout`, `layoutFor`, `LAYOUT_KEY`,
  `nextIslands`, `islandsWords`), RiverView.tsx (buoys, the across geometry, `NextIslands`), App.tsx (the remembered
  direction, today's occurrences), widgets.ts (`islandsWidget`), worker.ts, manifest.json (setting and widget wording),
  the `.river-buoy`, `.river-view.across`, `.river-compact` and `.river-isle` rules in styles.css; the Labs sentence in
  ui/shell/src/state/labs.ts and search words in pages/settings/search.ts. Tests: apps/schedule/test/river.test.ts
  (buoys, layout, islands, motion across), river.ui.test.tsx (buoy name and dialog, across with Plan here and Undo, the
  remembered direction, the narrow pane, keyboard direction, drop across), widgets.test.ts (the islands widget and the
  worker's switch).

### Follow-up: due dates as flags and the widget's gallery preview (same lab, still off by default)

- Due dates as flags (the sketch's second marker row): the Team board tasks Schedule already reads for "Tasks due" (the
  same `teamboard.tasks.list.v1` answer; nothing new is read) that are due on the day the river shows (today, on today's
  river) stand on the bank as flags: on the left bank down the pane, on the top bank across, at the time they are due.
  A due date that also says a time (`2024-02-05T15:00`, with a space, seconds or a zone) keeps it (`dueMinuteOf` in
  overlays.ts; a zone is turned into local time and kept only while it stays on the same local day; midnight reads as a
  date alone, since many tools write a bare date that way); a date alone stands at the end of the river. Like a buoy, a
  flag is a point: it never breaks open water or narrows the river and is not an island; a flag with a time widens the
  window to its hour, one at the end of the day never does. Finished tasks (the board's last column) are not flags.
- A flag is a button named "Due: Ship the docs at 3 PM" or "Due: Write the release notes by the end of the day". It is
  read-only on the river: pressing it (click, Enter or Space) only picks that task for Plan here, the same pick as the
  side list's (both show it pressed; pressing again lets it go). On a day that has passed it stays reachable and named
  but marked unavailable (`aria-disabled`) and picks nothing. The side list now says "Due at 3 PM" for a task with a time.
  Nothing about a flag moves, so there is nothing for reduced motion to stop (a test holds every `.river-flag` rule to
  no animation or transition).
- The widget's gallery preview: while the lab is on, the Widget Gallery (and an app's Library page) previews Schedule's
  Up next card as "Next two islands", with the worker's own words ("45 minutes free before the next island", "30 minutes
  free between them") and the private row still marked private. The card keeps the widget's own name; only its preview
  follows the lab. The shell reads Schedule's `labsRiver` the way Settings › Labs does (`readLab`), only when Schedule is
  installed; a Library card for a Schedule that is not installed shows Up next as declared. The preview is static: no
  action is run to draw it.
- Safety: unchanged. No new source, no new write: a flag picks, it never changes a task or an event; the gallery reads
  one app setting on this device.
- Not built: dragging a flag itself into open water (drag the task from the list, or pick the flag and choose Plan here);
  flags for overdue tasks or for tasks due later in the week (they stay in the side list); flags in the narrow pane's
  compact form (they are in the whole day behind "Show the whole day"); the gallery does not follow the lab live while it
  is open (it reads it again each time it loads). Not seen in a running Mini.
- Code: apps/schedule/src/overlays.ts (`dueMinuteOf`, `dueMinute`), river.ts (`RiverTask.at`, `flagsOf`, `flagLabel`,
  `flagReach`), RiverView.tsx (flags, the due time in the list), the `.river-flag` rules in styles.css, manifest.json
  (setting wording); ui/shell/src/state/widgetsModel.ts (`withLabPreviews`, `ISLANDS_PREVIEW`, `previewTitle`),
  pages/widgets/Gallery.tsx (reads the lab, draws `previewTitle`); the Labs sentence in state/labs.ts and search words in
  pages/settings/search.ts. Tests: apps/schedule/test/overlays.test.ts (due times), river.test.ts (flags, their names,
  the window, no motion), river.ui.test.tsx (flags down and across, their names, focus, picking for Plan here and
  planning, the passed day); ui/shell/src/state/widgetsModel.test.ts and pages/tests/widgets.ui.test.ts (the preview
  with the lab on and off).

## Memory as a notebook (`agent.html`; CRITIQUE row: ChatGPT/Claude memory manager. Injection hold is a good detail, not a new idea.)

Labs id `notebook`, Agent's own setting `labsNotebook` (manifest.json, settings.ts), `{kind:"app"}` switch in
ui/shell/src/state/labs.ts. Off by default.

- No new store: the Agent already keeps typed memory items with scope, author, source (chat, run, sites read, guard flag)
  and a Suggested state (core/memory). The notebook is a re-skin of that with provenance first, plus two narrowing controls.
- Agent › Memory opens on a **Notebook** tab while the lab is on. Each line shows "Your words" or "Inferred", then who
  (You wrote this / You rewrote this; the agent first inferred it / The agent inferred this / The agent tidied this /
  Another tool wrote this / Carried over from the agent's older notes) and where (which chat, when, what sites the run had
  read). Lines can be edited (an edit makes the line the person's own words), struck out, restored or forgotten; strike and
  keep offer Undo.
- **Struck out**: a struck line stays on the page, crossed out, and is never put in front of the agent, with the lab on or
  off (the old Remembered tab marks it "Struck out: not used").
- **Waiting for you** (the injection hold): with the lab on, a line whose words came from outside the person (the run had
  read a web page, or results from another tool such as a file read; another tool wrote it through the CLI or MCP; the
  injection guard flagged the run) or that reads like an instruction (the memory screen's rules, the guard's scan, a few
  extra "you must…"/"ignore previous…" patterns, and links/addresses/trust-granting) waits there with Keep and Forget, beside
  the existing proposals. Something the person typed or rewrote is never held. Finished tasks are held only when flagged or
  instruction-like (their text is the person's own request). Keeping lifts the hold and leaves the provenance as it was.
- The hold is enforced in the engine (`MemoryEngine.usable`), on every read that reaches the agent: the prompt's core and
  recall blocks, the one-pager (a page drawn from a held line no longer validates), `agent.memory.recall.v1`,
  `agent.memory.files.v1` (files and their history), the Customs border check and the tidy pass's pool. The sheet still
  shows the person everything. Runs in the UI, the worker and bots all read it from `memoryConfig.hold`.
- **Show what the last answer used**: with the lab on, a run records on itself the ids of the notes it was shown
  (`run.memory.ids`, local only); the toggle lights up those lines.
- It only narrows: no new memory writes, nothing sent anywhere, no permission widened. The one new piece of provenance is
  `source.tools` (up to 3 action ids of other tools the run had read when it saved a note), recorded on new saves from
  the worker beside the existing `source.web`.
- Not built: team/shared memory (the hub's "editing a line from someone else is not allowed"); scope chips beyond what the
  old sheet already shows; a pane-beside-chat layout (it lives in the Memory sheet); per-line "used" for notes the agent
  pulled in mid-run with its recall tool (only what the run was shown at the start is recorded); recording `tools` for task
  records and for saves made in the UI loop (the worker's remember action is where agent saves happen); a Markdown-folder
  export specific to the notebook (the existing Export applies). Not yet looked at in a running Mini.
- Code: apps/agent/src/core/memory/notebook.ts (model: `heldReason`, `usableNote`, `readsLikeInstruction`, `saidBy`,
  `whereWords`, `notebookPage`, `toolsRead`), engine.ts (`usable`, `strike`, `keepHeld`, `tools` provenance), config.ts
  (`hold`), types.ts (`struck`, `cleared`, `Source.tools`), loop.ts (`run.memory.ids`), worker.ts (`tools` in `caller`),
  ui/Notebook.tsx, MemorySheet.tsx, controller.ts (`strikeMemory`, `keepHeldMemory`), the `.nb-*` rules in agent.css. Tests:
  apps/agent/test/memory-notebook.test.ts, memory-notebook-ui.test.tsx; ui/shell/src/state/labs.ui.test.ts.

## The door (`start.html#door`; CRITIQUE row: MDM enrolment screens, Slack Connect invites, Android work-profile consent)
- Switch: core setting `labs.door` (Settings › Labs › The door), off by default. Off, the invite form in Settings › Accounts ›
  Connect a portal and the Join step of setup read and behave exactly as before ("Join and register" joins at once; a UI test
  checks no preview is read). No host or Rust change, no new permission.
- What it does: on an invite form, the main button reads Continue (Enter does the same). A form with mistakes goes to the
  existing submit, which only shows them. Otherwise Mini reads the invite preview the portal already serves to anyone holding
  the link (`GET {portal}/portal/v1/invites/{token}/preview`: a plain GET with no credentials, the token only, to the same
  portal address the join uses) and shows the door: a door picture with the organisation's name on the plaque (and Guest under
  it for a guest), who invited you, your role and Portal's own one-line description of it, the invite's note and expiry, then
  three equal columns, They can manage, They can see, They can't see, each line with where it comes from. Not now goes back to
  the form with what was typed and joins nothing. Accept and step inside calls the form's own `go()`, the same
  `api.connectAccount` call with the same body the old button sent, on that press only. A failed join goes back to the form
  with the existing error. In Settings a good join ends in a lobby (the organisation's workspaces from Mini's own list, its
  required apps in that workspace, and its policy in force as plain sentences from Policy you can read's table, via the host's
  existing `GET /api/v1/policy` for that workspace), and Done or closing finishes as before (toast, refresh). In setup the next
  step, Your organisation, is the lobby, unchanged.
- Where the lists come from (state/door.ts): Portal's role matrix (apps/portal/src/perms.ts `PERMISSIONS`, imported, not
  copied), so "Owners and admins can change your role or remove you", who decides your agent's high-risk requests, who
  publishes team skills, who reads the audit log, and every cell the matrix marks `policy` for your role ("Whether you may
  publish (submit) an app"); Portal's policy areas (apps/portal/src/policy.ts `AREAS`); the invite's workspaces and projects;
  and what Mini's join itself sends (name, email, the computer's name, system and Mini version). They can't see names only what
  Mini can stand behind: the Personal workspace (only events in organisation workspaces go to its audit log, as Settings ›
  Accounts already says) and, for non-guests, the matrix's "nobody sees another team's inputs or results" for shared compute.
  Every list ends with a plain "Not known yet" line: which rules this organisation actually set cannot be read before joining
  (Portal shows its policy only to members), the audit log's retention is part of that policy, and Portal publishes no list
  of what an organisation cannot see. Guests get a shorter list only where the matrix says an item does not apply to guests
  (the AI Gateway, shared compute, policy cells). An unreadable preview still shows the door with the portal's host, says why,
  and keeps every role-dependent line (nothing is left out that Mini cannot rule out).
- Not built: the door from a `mini://` invite link or a first-run team step opening in the main pane (it shows where the
  invite form is today); the sidebar's lock marks during the lobby (they come with the existing refresh on Done); a door for
  "Sign in" to an organisation you already belong to; focus moving to the field a failed join names after coming back from the
  door (the error shows, focus stays at the top). The preview read is a new request to the portal, made only on the person's
  press of Continue, carrying only the invite token: if that should need a yes of its own, it is the one network call to look
  at. Not yet looked at in a running Mini.
- Code: ui/shell/src/state/door.ts (preview parsing and read, `doorModel`, `lobbyModel`), pages/settings/Door.tsx
  (`useDoorGate`, `DoorPanel`, `LobbyPanel`, `DoorButtons`), door.css; wired in pages/settings/Accounts.tsx (`ConnectDialog`,
  `ConnectFields` takes `onSubmit`) and pages/onboarding/index.tsx (`Account`); `api.policyIn` in api/client.ts; Labs entry,
  signal and search words. Tests: state/door.test.ts, pages/settings/door.ui.test.ts, pages/tests/onboarding.door.ui.test.ts,
  state/labs.ui.test.ts.

## Dashboard that writes itself (`apps.html`; CRITIQUE row 2/3/4: Windows Widgets suggestions, Android Smart Stack, Google Discover)

- Labs: `dashwrite`, a core switch (`labs.dashwrite`), off by default. It needs both halves: the shell holds the signals (app
  opens, Rooms, Schedule, Gravity) and the Dashboard owns its layout, so it cannot be the Dashboard's own setting.
- What it does: a "Written for you" row above the Dashboard's grid shows up to two ghost widgets (the widget's own static preview,
  faded, in a dashed card) with a because line of at most 80 characters ("You open Schedule most mornings") and Add, Not now and
  Why?. Why? lists what Mini noticed ("Opened yesterday at 9:04", "Entered the room Writing Monday at 9:10", "An event today at
  14:00", "Went back to one of them today at 9:00"), says it was worked out on this device, and has "Forget what it noticed".
  Add places the widget through the Dashboard's ordinary `store.place`; a line "Added Up next from Schedule. Undo, for 10 min"
  stays in the row, and Undo takes the tile off and counts as a Not now. Not now hides a proposal for two weeks; the second Not
  now for the same one hides it for good. It also offers, at most one at a time, to remove an app widget, own widget or pinned
  action that nobody has pressed in three weeks while the Dashboard was on screen on at least five of those days ("Not pressed in
  4 weeks, on 9 days you had the Dashboard open"); Remove has the same ten-minute Undo, which puts the tile back where it was
  with its title, size, settings and look. Built-in widgets (greeting, clock...) are for glancing at and are never offered.
  Nothing is added, removed or moved without a press. Hidden while editing, locked or Presenting; nothing on a dashboard the
  organisation fixed; nothing offered twice when the AK10 Suggested shelf already shows the same widget.
- Where the hints come from (shell, state/dashWrite.ts + dashWriteStore.ts, pure model plus store): its own record of app opens
  (app id and time only, in localStorage `mini.dashWrite.v1`, four weeks, kept only while the lab is on and usage counting is on,
  fed from the existing `recordOpen` tap); the host's AK10 usage counters for an app the record has not caught yet; Rooms'
  visits (an app in a room you entered on 3+ days in two weeks); Schedule's "Up next" rows, read through the widget runtime for
  start times only (2+ events in the coming week); Gravity's weights (2+ tabs of one app you keep going back to, only with Gravity
  on, never a pinned, private or redacted row, never a title). One hint per app, strongest rule's because line, every rule's
  evidence. Sent to the Dashboard frame as bridge `dashwrite {on, hints}` on load, on `suggestions.watch` and on every change;
  `on` is false (and nothing is noticed) while the lab is off, Mini is locked, Presenting or in Do Not Disturb, the organisation's
  `dashboard.proactive` is off, or the person chose "Don't suggest from my usage". The Dashboard's "Forget what it noticed" sends
  `dashwrite.clear`, accepted only from the Dashboard, which deletes the record of opens.
- The Dashboard's half (apps/dashboard/src/core/dashWrite.ts, dashWriter.ts, ui/WrittenForYou.tsx): picks the widget for a
  hinted app (one listing the Dashboard, not on it yet, not a Library widget), keeps per workspace in its kv (`dashwrite.v1`)
  when each tile was first counted and last pressed (a pointer press or Enter/Space in a tile, Grid.tsx), the days the Dashboard
  was on screen, and the Not now answers. The tally is kept only while the lab is on; Forget clears it and keeps Not now answers.
  New `store.restore(inst, index, custom)` puts a removed tile back for Undo.
- No network, no model: everything is counts and times on this device; the words carry app names, room names, days, times and
  counts, never an item of an app's data.
- Toggle what you did this week (follow-up, same switch): under Why? every line a suggestion rests on is a real switch
  (kit `Toggle`, `role="switch"`, named by the line's words, in a list headed "What you did this week"). Switch one off and
  the card is worked out again in place: each rule behind the hint (opens, room, schedule, gravity, counted) stands while one
  of its lines is on, its strength is cut to the share still on, and its because line says how many still count ("You opened
  Schedule on 2 days that still count"); the strongest rule left gives the card's because line, and proposals are re-ranked.
  With every line off the suggestion is set aside; the row keeps "1 suggestion is set aside because of lines you switched
  off" with "Count everything again", and a card with a line off has its own "Count everything again". A status line in the
  row (`role="status"`) says what changed ("Not counting “Opened Monday at 8:58”. Up next now rests on 2 lines. Now: ...");
  when a card goes, focus moves to that line. The rewritten because line fades in once, not under reduced motion; the switches'
  knobs do not slide then either. A widget's removal offer lists the days the Dashboard was on screen as switches and counts
  only the days left on; below five it is withdrawn. Switched-off lines are kept per line in the Dashboard's tally
  (`dashwrite.v1` `off`, line id to when, per workspace, on this device, 60 days, 300 at most); Forget clears them with the
  tally, since each names a moment. Nothing new is read: the shell now sends each hint's rules as `parts` (because line, a
  because line for "some still count", score, lines) with line ids that name the moment, not the words
  (`opens:<app>:<time>`, `room:<room>:<time>` shared by every app in that room, `event:...`, `gravity:...`, `counted:<app>`,
  and `day:<date>` for the Dashboard's own days), so a line switched off stays off as "yesterday" becomes "Tuesday". Code:
  sdk/types/suggestions.ts `DashWritePart`, `DashWriteLine`; ui/shell state/dashWrite.ts `partsOf`; apps/dashboard
  core/dashWrite.ts `rework`, `setLines`, `countAgain`, `setAside`, `dayLineId`; dashWriter.ts `setLine`, `countAgain`,
  `status`; ui/WrittenForYou.tsx `Lines`; styles.css `.dw-lines`, `.dw-line`, `.dw-aside`, `.dw-status`. Tests: the same
  test files, "the lines behind a hint" and "toggle what you did this week".
- Not built: org policy for this lab beyond `dashboard.proactive`; folding the row into The next thing (CRITIQUE suggests
  it; the next thing stays one suggestion on the start page and this stays on the Dashboard); "looked at" is measured by
  presses, not by time on screen, so a widget you only glance at can be offered for removal (Not now twice stops that for the
  tile). The switches sit under Why? on each card, not as one "This week you" chip row above the grid as in the mock: only
  lines behind a card shown are listed (a line behind a hint that proposes nothing is not), and only the lines that fit in a
  hint's six are switches (the opens rule's total, "N opens on M days", stays a plain fact in the shell's evidence and is not
  shown as a switch). Switched-off lines are per workspace, like the rest of the tally. Not yet looked at in a running Mini.
- Code: ui/shell/src/state/dashWrite.ts, dashWriteStore.ts (wired in frame/Frame.tsx, posted from frame/AppFrame.tsx), usage.ts
  `openTaps`, bridgeMsg.ts `dashwrite.clear`, sdk/types/suggestions.ts `DashWriteHint`, sdk/types/index.ts bridge messages; Labs
  entry, signal and search words. apps/dashboard/src/core/dashWrite.ts, dashWriter.ts, ui/WrittenForYou.tsx, bridge.ts
  `onDashWrite`, store.ts `restore` and `writer`, ui/Grid.tsx press, styles.css `.dw-*`. Tests: ui/shell state/dashWrite.test.ts,
  dashWriteStore.test.ts, bridgeMsg.test.ts, labs.ui.test.ts; apps/dashboard test/dashWrite.test.ts, written-for-you.test.tsx.

## Materials, not themes, with Theme from a photo (`settings.html#materials`; CRITIQUE row 2/2/3: Android Material You, Arc themes, Chrome theme from photo)
- Switch: Settings › Labs › Materials, not themes (`labs.materials`), off by default. With it off the root carries no material
  and Quick Style is exactly as before, whatever was chosen earlier.
- Quick Style (⌘⇧L, Ctrl+Shift+L elsewhere) gets a Material tray right under Looks: Plain, Paper, Slate, Linen (and Your
  photo once one is applied), one radio group with one tab stop. Each swatch is a slab of its material (plane, texture, "Aa"
  in its ink). Press one, or use the arrow keys, and the whole chrome takes it at once; drag one onto the window and it
  previews while it is over the window (the window gets a focus-ring outline), a drop keeps it, letting go over the panel or
  pressing Escape keeps nothing. Every change has Undo for ten seconds, in the tray (a status line) and on the toast.
- A material colours the chrome only: the continuous plane (sidebar, top band, the gutter round the panes, the floating
  sidebar sheet) and the pane heads. App content keeps the kit's tokens and the accent. Materials are a second axis beside
  Light and Dark: each has a light and a dark face and the theme picks which. The person's sidebar tint still washes over it.
- Glass stays a look, not a material: while Liquid Glass draws the window the material rules step aside and the tray says so,
  pointing at Settings › Appearance › Look.
- Tokens: `--material-<paper|slate|linen>-<plane|head|ink|ink2|muted|faint|hair|sel|grain>` in ui/kit/src/tokens.css (light in
  `:root`, dark in `.dark`), mapped onto `--chrome-*` by `:root[data-chrome-material="…"]`; the chrome reads only `--chrome-*`
  (frame/materials.css). Textures are CSS gradients drawn in `--chrome-grain` (paper grain, slate streak, linen weave), no image
  assets. Every built-in pair is tested at 4.5:1 (text) in both modes, including the faintest text over the texture and text on
  the selected row (state/materials.test.ts parses tokens.css).
- Theme from a photo (a panel under the tray): drop a photo or choose one. It is drawn into a 64 px canvas on this device (a blob
  URL revoked at once, never uploaded), its main colour and its most colourful well-covered colour are taken, and a light and a
  dark chrome palette are derived in OKLCH (the photo's hue, calm chroma). Twelve pairs are checked per mode (text, labels,
  secondary and faintest text on the sidebar, over the texture, on the selected row and on a pane head at 4.5:1; the selection
  mark on the sidebar and the selected row at 3:1). A failing pair is nudged (lightness away from the ground, losing a little
  colour); the table shows Pair, Ratio, Needs and Result ("Passes", "Nudged from 3.2:1", "Fails") for Light or Dark, and says how
  many pairs were nudged. Apply theme stays off and says why: "Pick a photo.", a file that is not a picture, a photo too large
  (40 MB) or with too little opaque area, or a pair that would need more than the nudge allows ("… would lose the photo's
  colour, so this photo cannot apply"). Only the derived colours are kept (`localStorage["mini.material.v1"]`), re-checked when
  read back (anything that is not a plain colour, or any failing pair, is refused) and written as `--chrome-*` custom properties
  in one stylesheet (`#mini-material-photo`).
- Reduced motion: the plane changes at once (no transition). Increase contrast (Mini's or the system's): no texture, and the
  quiet inks become the label ink. Forced colours: system colours, no texture. Materials are opaque, so Reduce transparency
  changes nothing.
- Runtime and pop-out windows (follow-up): their bar wears the chosen material too, with its light and dark faces as in the
  main window, over the same plane, gutter and pane heads (`.shell .pop-bar` joins the ink rules in frame/materials.css, Increase
  contrast included). Such a window does not follow every lab: it reads `labs.materials` alone from the core settings, again on
  each `settings.changed` for labs (state/labs.ts `followCoreLab`), and the choice from this device's storage, following the
  main window through the `storage` event (state/materialsStore.ts `wireMaterialsInWindow`, called by `RuntimeWindow` and
  `PopWindow`). Liquid Glass still wins where it draws the window (`data-material="liquid"` reaches every window). With the lab
  off the window carries no material, exactly as before.
- Settings › Appearance › Material (follow-up): the same tray, next to Look (after Glass on this machine) in the Look group,
  only while the lab is on. One shared component (frame/MaterialTray.tsx `MaterialTray`, which Quick Style's `MaterialSection`
  now wraps) and one live state: one radio group with one tab stop, arrows, Home and End, drag onto the window (over the tray
  itself nothing previews), Theme from a photo, and the same ten-second Undo, in whichever tray is open and on the toast. Glass's
  note shows while Glass draws the window ("… once Look is Classic again"). Each place has its own element ids, so both trays
  can be on screen at once; the Settings tray carries its own button and note styles (materialTray.css `.mt-set`), tokens only,
  because the Look panel's stylesheet loads only with that panel. Settings search: "Material", "Chrome material", "Slate",
  "Linen" find the row.
- Not built: a material per Look or per Auto rule; before-first-paint apply (the lab switch is read from core settings, so a kept material
  appears a moment after start); a drag over an app's frame or a native page does not preview (those surfaces do not pass drag
  events to the shell), the drop must land on shell chrome; dropping a photo file depends on the desktop letting file drops reach
  the webview (Choose a photo… always works). Not yet looked at in a running Mini, so the textures' paint cost is unmeasured.
- Code: ui/shell/src/state/materials.ts (pure: pairs, checks, OKLCH, photo reading, derivation and nudging, storage, apply),
  state/materialsStore.ts (choice, preview, Undo, wire, `wireMaterialsInWindow`), frame/MaterialTray.tsx + materialTray.css
  (the shared tray and photo panel), frame/readPhoto.ts (canvas read), frame/materials.css (the chrome rules, the windows' bar
  included); tokens in ui/kit/src/tokens.css; wired in frame/QuickStyle.tsx, pages/settings/Appearance.tsx (`MaterialSetting`),
  frame/Frame.tsx (`wireMaterials`), frame/PopWindow.tsx (`wireMaterialsInWindow`), state/labs.ts (`followCoreLab`) and
  main.tsx (CSS). Tests: state/materials.test.ts, state/materialsStore.ui.test.ts, frame/materialTray.ui.test.ts,
  frame/quickStyle.ui.test.ts, frame/runtimeWindow.materials.ui.test.ts, pages/settings/materialSetting.ui.test.ts,
  pages/settings/search.test.ts, state/labs.ui.test.ts.

## Focus dims the world (`apps.html#focus-dim`)
- Switch: Settings › Labs › Focus dims the world (`labs.focusdim`), off by default. The receiving half only (CRITIQUE.md: it owns
  the notification hold, and Quiet focus is its "one pane lit" setting). Shutter's other half is not built and must not be: no
  status, no "heads-down" sign, no knocks; nothing is sent to anyone.
- Start: top bar Controls › Focus block… opens a sheet (which pane stays lit, 25/50/90 min, the "How dark the rest goes" dial
  20 to 90, default 62, and "One pane lit", which dims the sidebar too); "Start a focus block…" or "Focus on this pane" in the
  command bar; or a block started in the Focus app (it follows that timer: starts, pauses, resumes and ends with it, lighting the
  pane beside the timer; "Dim when the Focus app starts a block" turns that off). The choices stay on this device. While it runs
  the band chip reads "Focus · 3:25 PM · 2 held"; one press on it ends the block now (a Focus app block is finished there too, as
  its own Finish early does; if that fails the digest says the timer may still be running). "Light this pane instead" moves the
  light mid-block; moving the dial moves a running block's scrim.
- The scrim: a black layer at the dial's strength over each dimmed pane (its chrome) and over its app frame in the frame layer, a
  hairline in your colour on the lit pane. It never takes a press: a dimmed pane still works. It fades in, and not at all under
  reduced motion (Mini's own setting or the system's); forced colours draw it as Canvas. A lit pane that closes lifts the scrim.
- The hold reuses Quiet hour's rules and gate (store `setToastGate` now keeps one gate per owner, the first to take a notice keeps
  it, so a notice is never held twice when both run): a notice is held for the digest unless it answers your own click in the
  last 3 s; the missed-notices line stays down; inbox arrivals are not read out. Requests that arrive, and inbox mentions of you
  and reviews waiting for you, pass through as a still soft dot on the chip (its label says how many wait), never a toast, the
  island's "Needs you" line or a banner; other inbox rows wait silently. Nothing held is answered, approved or declined: a request
  stays pending on the Requests page, and the dot goes out when it is answered elsewhere or the row is read.
- The digest ("While you were focused") opens when the block ends and again from Controls or the command bar: a headline in
  plain words, "Waited for you" (each request's fate read back from the host: still waiting with Review, answered elsewhere, ran
  out), "Held" and "Came through", each row one press to open (a request's review, an inbox row, the pane that raised a notice)
  and a held notice's action only while it would still have been good. Glance-safe shortens app words in it. Session only.
- Focus app: its worker now writes its island line on pause ("Focus · paused"), resume ("Focus · 20m left") and cancel (rest), so
  the island no longer shows a stale running timer after those, and Mini can follow it.
- Missing: Mini's Do Not Disturb is not turned on (Quiet hour does that), so app alerts the host shows outside the window are not
  held; native browser pages are drawn above the shell, so no scrim reaches them; the hub's Focus mode (SHL-27) is still its own
  switch; a reload during a block loses the block and its digest; the break-through rules are fixed. Not yet looked at in a
  running Mini.
- Code: ui/shell/src/state/focusDimModel.ts, focusDim.ts, focusDimSignals.ts, frame/FocusDim.tsx, frame/focusDim.css,
  frame/focusDimCommands.ts; the scrim in frame/Panes.tsx and frame/layer/FrameLayer.tsx; the hold in state/store.ts
  (`setToastGate`, `islandEntries`), frame/Overlays.tsx and state/inbox.ts; apps/focus/src/worker.ts. Tests:
  state/focusDimModel.test.ts, state/focusDim.ui.test.ts, frame/FocusDim.ui.test.ts, apps/focus/test/worker.test.ts.

## System Monitor as a pond (apps hub, Labs `pond`, System Monitor's own `labsPond`, off by default)

CRITIQUE row 3/1/4 ("Activity Monitor with a screensaver skin"): the picture alone adds nothing, so this build leads with a
sentence and keeps every number one press away.

- Where: System Monitor's Diagnostics page (full page, pane, window and the Settings › Diagnostics page). While the lab is on
  (followed live from System Monitor's settings) the page header gets Pond / List / Numbers and opens on Pond; Numbers is
  the unchanged page. Off, nothing changes.
- Data: only what the page already reads from host.metrics: the process groups (Mini itself, web pages, browser engines, app
  helpers, terminals, other helpers) with their memory, processor and process rows, the computer's memory, and the short
  history the view keeps. There are no per-pane or energy numbers in host.metrics, so the pond has none.
- The pond: one creature per group. Size is memory (against the biggest part), rings are processor use averaged over the
  last half minute (0 to 3, faster when busier), and a part not using the processor is a resting stone. A part is heavy
  when it holds more memory than Mini's shipped default for its kind (500 MB Mini, 1 GB web pages, 1.5 GB an engine,
  400 MB a helper, 1 GB terminals) or a quarter of the computer's memory, kept the processor over 50% of one core for the
  last half minute, or grew by 200 MB and half again within the history window. Heavy parts sink and glow warm. Places
  across the pond are steady per part. At most 12 are drawn (heavy ones always); List has all.
- Words: a sentence leads before the picture: "Calm. Mini is using 12% of one processor core and 640 MB of memory;
  Chromium engine holds the most, 350 MB.", or the culprit first ("Web pages are using 1.4 GB of memory, more than Mini
  expects.") with a "Show Web pages" button and a line saying the comparison is with shipped defaults, not this
  computer's history. Pointing at or focusing a creature shows what it is using, whether that is more than expected and
  why that kind of part gets heavy; each creature is a button whose label is that sentence. A status region announces
  only when which parts are heavy changes.
- Pressing a creature opens its numbers: memory, processor now and over the half minute, processes, its memory trend
  and its process rows (the same rows as the Processes table), with "Show all numbers", which goes to Numbers and
  focuses that part's row. No new action: nothing in the pond quits, kills, suspends or throttles; Refresh and Copy
  diagnostics stay in the header and the cache buttons (with their existing confirmation) stay under Numbers.
- List: the same pond as text, heaviest first, each part's sentence and a Numbers button.
- Motion: rings and a gentle drift only; both stop (rings hidden, a still pond) under prefers-reduced-motion and Mini's
  reduced motion setting. Forced colours draw creatures in system colours.
- Not built: the drain (drag to suspend or quit) and press-and-hold to throttle from the hub sketch, on purpose: the app
  has no such actions and this build adds none; a learned per-part "usual" from a week of history (it uses shipped
  defaults and says so); the one-second test; the three-creature compact sidebar form. No network, no model. Seen in a
  running Mini (tools/e2e/labs-app-misc.e2e.mjs): off, the pond with its List and Numbers, off again. With the
  system asking for reduced motion, nothing in the pond animates and the ripples are gone.
- Code: apps/sysmon/src/core/pond.ts (`pondLab`, `pondOf`, thresholds and words), ui/Pond.tsx (`PondSection`, picture,
  list, `CreatureDetail`), ui/Diagnostics.tsx (the view switch and the focused row), ui/App.tsx, main.tsx, manifest.json
  (`labsPond`), the `.pond*` rules in styles.css; ui/shell/src/state/labs.ts and pages/settings/search.ts. Tests:
  apps/sysmon/test/pond.test.ts, pond.ui.test.tsx; ui/shell/src/state/labs.ui.test.ts.

## Lanes, as a state of Rooms (`sidebar.html#lanes`, CRITIQUE row "sidebar | Lanes" and its consolidation note)
- Switch: Settings › Labs › Lanes (`labs.lanes`), off by default. Built as a way to show the room you are in, not a second
  sidebar: with the lab on, the current room's header in the Rooms sidebar gets a Lanes toggle; with it off, Rooms draws exactly
  as before (a room's stored lanes are kept but never drawn, and every lanes action does nothing).
- Lanes on: the room's items (the rows Rooms lists for it: pane tabs, its stack's tabs, notes and runs moved in) sit in a few
  named horizontal lanes, Reading, Doing and Waiting to start, at most five. Each lane is a band with its name, a count, Open and
  a menu (Open side by side, Rename, Move up, Move down, Add a lane, Remove lane); items are chips that wrap. Drag a chip to
  another lane or before another chip, or from the keyboard: Alt+Up/Down to the lane above or below, Alt+Left/Right within its
  lane, the arrows to move between chips and lanes, Enter to show it, the context-menu key for its row menu. F2 and Alt+Up/Down on
  a lane's name rename and move it. Items placed nowhere (new tabs, a removed lane's items) are at the end of the first lane.
- A chip that moves zips across to where it landed (the kit's FLIP at `--dur-slow`) and keeps a soft ring for a moment; the
  lanes settle in when turned on. Reduce Motion (the system setting or Mini's own) turns all of it off.
- Nothing opens or closes when an item changes lane. Moving between lanes, removing a lane and turning lanes on all go through
  `updateRoom`; moves between lanes and removing a lane toast an Undo for ten seconds that only acts while the lanes are still as
  that change left them. The lanes are saved on the room itself (`Room.lanes`, in `mini.rooms.v1.<workspace>`), so they follow
  the room across windows and go when it is deleted (its Undo brings them back). Items are kept by app id and the app's own id,
  never by title or address; private rows are never placed.
- Open on a lane puts its first items, as many as the window has panes for, side by side in equal columns through
  `replaceLayout` (one step of Undo layout change, and a toast with Undo that only acts while the panes are unchanged). Views that
  leave the screen stay open as hidden columns; a Browser tab that shares a view with another item of the lane moves into a view
  of its own (as Kin's Open beside); an app with one view shows one of its items. The toast says how many stayed in the lane.
- Palette (lab on, in a room): Show this room as lanes, Show this room as a list, Open lane: <name> for each lane with items,
  Add a lane.
- Another room's lanes, read only (follow-up): Show its lanes in a room row's menu, or L on the row, draws that room's lanes
  under the rooms list (Escape or Done hides them; entering or deleting the room closes them). Only what the shell keeps about
  the room is used (state/lanesPeek.ts): the open rows Rooms would list for it, the items it remembers that are not open now by
  the title it saved with them (dimmed, "not open"), the room's own lane placements (or everything in the first lane for a room
  never shown as lanes), and from its saved arrangement which pane each item was in. What it does not keep is said under the
  lanes rather than made up: a stack whose tabs are not open, panes that keep only their latest seven tabs, items saved with no
  title, a room that keeps no items. Nothing can be moved, renamed or opened side by side there. Pressing an item enters the
  room first (`enterRoom`, its arrangement back as left), then brings the item up; an item that is not open is said to be so.
- The rail (follow-up): with the sidebar collapsed to a rail (as Dusk sets it) and the room you are in shown as lanes, the
  rail's icons come in the room's lanes, each a small group under its name (empty lanes left out), then the other tabs under
  Other. Every tab is still there and opens with the same press; with lanes off the rail is the flat list it always was.
- A hallway tab dropped onto a lane (follow-up): it goes into the room and that lane in one move, one write, the same result
  as dropping it on the room's row and then moving it (a test checks the two match), with one toast whose Undo takes both
  back, only while the room's lanes are as the drop left them. A tab taken from another room goes back there too while that
  room is unchanged. A private tab is refused; an item already in the room only changes lane.
- Missing: lanes do not change with the screen the way the hub's first mock did (one lane per pane, zipping into one timeline
  on merge) — the build follows the CRITIQUE's "a Rooms state" note and the brief's named lanes instead; a tab cannot be
  dropped onto another room's read-only lanes (drop it on that room's row); the rail shows lanes only for the room you are in;
  opening a lane while in a room is taken into the room's arrangement by autosave like any other change of panes. No new
  permission, nothing leaves the device. Not yet looked at in a running Mini.
- Code: ui/shell/src/state/lanes.ts (model), state/lanesPeek.ts (another room as lanes), state/lanesStore.ts (actions,
  `dropIntoLane`, `togglePeek`, `openPeekItem`), frame/sidebar/Lanes.tsx (`Lanes`, `LanesPeek`, `RailLanes`) and lanes.css,
  frame/lanesCommands.ts; `Room.lanes` and its parse in state/rooms.ts; the toggle, the row menu and L in
  frame/sidebar/Rooms.tsx; the rail in frame/Sidebar.tsx. Tests: state/lanes.test.ts, state/lanesPeek.test.ts,
  frame/sidebar/lanes.ui.test.ts.

## The desk at this hour (`start.html#desk`; CRITIQUE row 3/1/4: macOS dynamic wallpaper, Momentum new-tab, iOS StandBy)
- Switch: Settings › Labs › The desk at this hour (`labs.deskhour`), off by default. A skin of The next thing, as CRITIQUE's
  consolidation asks, not a second suggestion engine.
- It was first built as the hub draws it: a room with a window, a beam of light, a wooden desk, a plant for the Agent, a mug and
  sticky notes. In a running Mini the scene took most of the window and pushed the useful part into a small cluster in the
  middle, so it is now the home page (`docs/design/home.md`) in the light of the hour, and what stood on the desk is a list.
- The light: a thin wash of the hour's colour at the top of the page (`HourLight`) and the sun or moon on an arc beside the
  greeting, with the time (`HourArc`). It follows this device's clock only (`nextClock`): morning (5:00), afternoon (12:00),
  evening (17:00), night (21:00). The sun crosses from 6:00 to 20:00 and the moon from 20:00 to 6:00.
- The day's list ("Today", `DeskToday`), each at most once, in this order: the pane the Ambient rim lights most (with the rim
  on); today's next Schedule event, then up to three more (`MAX_LATER`) from the read Mise en place or The next thing already
  makes (neither on: only the next one); a break when one is due (90 minutes at the desk, `BREAK_AFTER_MIN`, or 20 minutes after
  a focus block of 25 or more; pressing it counts again from now, with Undo); the stone kept most lately with Cairn; the season
  on now. A private event is "A private event". Each is one button that opens or goes; nothing runs on its own.
- The next thing is worked out even if its own switch is off (`nextThingWanted`) and shows as its card on the page; the list
  leaves out the meeting or the stone that card already is. The Agent's state, once the plant, is in the page's own "Right now".
- Nothing with a title shows while Mini is locked or you are presenting (the light stays). Reduced motion: the light stands at one
  place per part of the day (`--dh-sx`, `--dh-still-at`). Increased contrast and forced colours: no wash, the arc in full ink.
- Missing: dragging the hour (the hub's demo slider) is not offered, since the hour comes from the clock.
- Code: ui/shell/src/state/deskHour.ts (model: `deskObjects`, `dueToday`, `stepStretch`, `breakDue`), deskHourStore.ts
  (`deskScene`, `deskBreak`, `takeBreak`, `wireDeskHour`, wired in frame/Frame.tsx), frame/DeskHour.tsx, frame/deskHour.css, drawn
  by frame/Home.tsx. Tests: state/deskHour.test.ts, frame/deskHour.ui.test.ts, frame/deskHourObjects.ui.test.ts.

## Spoken commands (was the lab "Say it, see it"; `command.html#chips`)
- **Out of Labs, on for everyone with the Voice app.** Settings › General › Spoken commands turns it off; the key is still
  `labs.sayit`, so whoever had turned the lab off keeps it off. Open it with ⇧⌘. (Ctrl+Shift+.), the microphone in the command bar, or
  "Say a command". Where the older notes below differ, these come first.
- **Every app's actions.** An action's fields are read from its input schema (`state/sayItFields.ts`): text, day, clock time, moment,
  number, yes or no, one of a list, and a thing with an id, which is found by name with the same app's own list action. A part that is
  missing is asked for; an action whose required input is a list or an object opens the command bar's form. Apps also open by the
  everyday words of `state/appWords.ts` ("my calendar") or with a letter wrong, and Mini's pages and settings by name.
- **Sentences** (`state/sayItRead.ts`): up to five steps ("… and then …"), with words Mini did not understand named; two or three close
  readings are listed to press or pick by "the second one"; "make it Friday" and "change the title to …" change a part; "what can I
  say" lists examples for the apps installed; the heard words can be edited or typed.
- **What runs when** (`state/sayItStore.ts`): opening an app or page, or an action that only reads, runs after 1.6 s with Wait, if every
  word was heard surely. A local change waits for a yes: "do it" in a later turn, Return or the button.
- **What asks first** (`state/sayItRisk.ts`): anything declared external or destructive, or with a card, `asks` or sealed data that says
  so, and anything whose id, title, preview or description reads like deleting, sending, sharing, inviting, publishing, paying or
  approving, whatever it declares; also Mini's own commands that throw away, share or end the session. No spoken yes and no Return runs
  it. A yes shows a question in the bar with every value the action will be given, who gets it first; only a press on its button goes
  ahead, half a second after it came up at the earliest, and exactly what it showed runs. Each such step of several asks for itself, and
  the host's own approval still follows. `state/sayItGate.test.ts` holds this for every action of every app.

### The first version
- Switch: Settings › Labs › Say it, see it (`labs.sayit`), off by default. Core, because the words land in the command bar; it needs
  the Voice app and builds on it rather than beside it: Voice still holds the microphone and recognises speech exactly as before
  (Web Speech, or a recording sent to the speech provider the person already chose). Nothing new is sent anywhere.
- Open it with the microphone at the right of the command bar's field, or "Say a command" in the command bar. The bar becomes its
  spoken mode in the same shape: the words show as Voice hears them (live with Web Speech; with a recording they come when you
  stop), and under them, as they come, what Mini understood as one action: "Open Notes beside Browser", "Start a 25-minute focus
  block", one of Mini's own commands ("Undo layout change") or an app's action. The parts Mini filled in are chips you can change
  (app, where, length, which command); a part Mini guessed (not said, or a near tie) has a wavy underline and says so to a screen
  reader. A dashed panel while it forms, solid once the words are final.
- Nothing runs until the person confirms: "do it" (or "go ahead", "yes") said in the next turn (the bar listens on for it), Return,
  or the button. "Cancel" / "never mind" closes it. Anything that would reach another person, spend, delete, send data out or is
  one of the Agent's own actions never runs from here: confirming opens it in the command bar's own review (its form, its second
  press for what sends or deletes, then the host's approval). Words nothing in Mini fits become a draft in the Agent's message box
  ("Ask the Agent: …"), never sent. A local action with nothing to fill in (the Focus block) goes through the palette's action path,
  so the host still asks where its rules say to.
- Voice side: a new shell command `voice.sayit {on}` (sdk/types/sayIt.ts). While on, Voice publishes the words as `heard` in its
  `voice.session` state and rests in "ready": no Agent hand-off, no headless ask, nothing said aloud. Off again when the bar closes,
  and forgotten when Voice's session ends, so ordinary voice goes to the Agent as before. Only the Voice app's own session frame is
  told; the retired Voice Island app (which would send the words on) never is. `{on, recorded: true}` is the menu bar window's talk (D159):
  the words come from a recording made there, never from the browser's recogniser.
- Matching is a few word rules on this device (state/sayIt.ts): number words and "half an hour", "open/launch/show <app> [beside/
  next to <pane>]", focus phrases, then Mini's command list and the apps' actions scored by how much of what was said their names
  explain. Talk and point (`labs.talkpoint`) is unchanged; marks made during a spoken command are dropped, not sent.
- Undo for 10 minutes (follow-up): what a confirmed plan ran is kept in this window's memory for ten minutes. Its steps with a known
  reverse, by Tab for the desk's rules (state/deskTabUndo.ts), can be taken back from the bar's Done line (reopen the bar: "Done:
  Open Notes." with Undo and the minutes left), the command bar ("Undo what I said", listed only while there is something to undo)
  or by saying "undo that" / "take that back" in the bar. The reverses: an action whose answer carried the app's own `undo` hint,
  one of the same app's actions that passes Tab's `refusal` (so an undo that sends, deletes, archives, posts or approves is
  refused, both when it is kept and again against the catalog just before it runs); and a pane Say it opened that was not on the
  desk and took no other pane's place, closed while it is still that pane and not made private (Tab's "a page it opened in a tab
  of its own", for the panes Say it opens). Everything else is named as a step that can't be undone (Mini's own commands keep
  their own undo; an action whose app gave none). Reverses run last step first, action ones through `api.invoke`, so rules and
  approvals apply; one that waits for approval stops Undo there and says so. Used once; gone after ten minutes, when the lab goes
  off, or once it ran. A review or a draft ran nothing from Say it, so it leaves nothing to undo.
- ⌘Z (Ctrl+Z elsewhere) for that Undo (follow-up): while the Done line offers Undo, the key runs it, once, by Tab for the desk's
  rule (frame/DeskTab.tsx `deskTabUndoKey`: the key alone, no Shift or Alt, not a held key). It is left alone while the keyboard
  is in an editable field (the bar's own chips included, where ⌘Z undoes typing), while the command bar is open (its ⌘Z stays
  its own one undo), while another dialog or menu is up, or in an app frame (frame/SayItBar.tsx `sayUndoBlocked`). The spoken
  bar is itself a dialog, but the Done line lives in it, so the bar does not count as "another dialog". The Done line names the
  key.
- Missing: verbs that need an object in an app ("move the standup note to Friday's folder", "remind me…") until apps publish such
  forms; a hands-free auto-run for sure, harmless plans; undo of Mini's own commands from here; Set up by talking (`labs.setuptalk`) is a typed Builder chat and is not voice, so
  nothing is shared with it. Not yet looked at in a running Mini with a real microphone.
- Code: sdk/types/sayIt.ts; apps/voice/src/controller.ts (`setSayIt`), apps/voice/src/session/boot.ts; ui/shell/src/state/sayIt.ts
  (pure model), state/sayItUndo.ts (Undo's pure part), state/sayItStore.ts (runtime, followed through state/islandWire.ts),
  frame/SayItBar.tsx + sayIt.css, frame/sayItRun.ts (real catalog, steps and reverses, wired in Frame.tsx; plain actions run
  through commands.ts `runDispatchedAction`), frame/sayItCommands.ts, the microphone in frame/Palette.tsx. Tests:
  apps/voice/test/sayit.test.ts, state/sayIt.test.ts, state/sayItUndo.test.ts, frame/sayIt.ui.test.ts, frame/sayItUndo.ui.test.ts,
  state/labs.ui.test.ts.

## Apps that grow (`portal.html`, "Apps that grow"; CRITIQUE row 2/2/4)
- Switch: Settings › Labs › Apps that grow (`labs.grow`), off by default. Core, because it lives in the shell's Library and sidebar.
  With it off nothing is noted and Library › Installed is the usual table.
- What Mini notes, on this device only (localStorage `mini.grow`): per app id, day buckets of opens, focused seconds and widget
  uses for the last 30 days, when it was last used, when Mini first saw it installed, and a "Not now" until. No titles, pages or content. Opens
  come from the same `recordOpen` the host already counts (AK10), through `openTaps`; focus time is credited every 15 s to the app
  whose view has focus while Mini's window is in front (at most 60 s a tick, so sleep never counts). Nothing is noted while Mini is
  locked or when Settings › Privacy › "Suggest widgets from how I use Mini" (the host's own usage counting) is off. Nothing is sent anywhere: not to the host beyond what it already counted, and not to the
  Portal (the hub's admin org-wide view is out of scope and not built).
- Growth from widget use: a sidebar widget expanded, its Details sheet opened, or one of its buttons run (and not denied) is a widget
  use, told to this device's listeners through `recordWidgetUse` / `widgetTaps` (state/usage.ts; nothing goes to the host, which keeps
  no widget counter, and nothing while counting is off). Four widget uses count as one open (`GROW.widgetsPerOpen`), and a use is use:
  an app kept only for its widget does not fade, wilt or get "Remove it?", and a use lifts a "Not now". A widget's "Open app" or a
  top-bar chip opens the app, which already counts as an open. The sentence names it ("…opened it 3 times, used it for about 10
  minutes and used its widgets 4 times in the last 30 days"; once a widget was used, "you haven't used it or its widgets in 2 weeks").
  Days written before this read back unchanged (a widget count is stored only once there is one).
- Library › Installed gets Garden | List (Garden first, the choice remembered). Each app is a tile whose size (Small, Medium,
  Large, Very large) follows opens plus focused minutes (5 minutes count as an open) over 30 days; the host's own 7-day counters
  are used when they say more. Unused for 2 weeks a tile fades (icon half grey); for 6 weeks it wilts (grey, dashed, the icon
  droops). Every tile carries one sentence saying why, which is also the tile button's description ("Medium because you opened it
  5 times and used it for about 20 minutes in the last 30 days.", "Small and wilted because you haven't opened it in 7 weeks.").
  Apps with no window to open neither grow nor wilt, and say so.
- "Weeks from now" (the hub's slider): a 0 to 8 week slider above the garden (kit `Range`, "Now", "1 week", "3 weeks"). Past now
  it previews the tiles if use goes on as it is (`projectTile` in state/grow.ts, `growPreview` in growStore.ts): the days the app
  was used in the last 30 are spread evenly over the days Mini watched, each with that window's average opens, minutes and widget
  uses, starting after its last use; an app not used in the window stays unused, so it fades and wilts on the live clock; the host's
  counters are taken as they are. A note says "Preview: the garden in 3 weeks if you keep using your apps as you do now… Nothing is
  changed or removed.", the list's name says "(preview)", the tiles keep the live order, each says "Would be medium in 4 weeks if you
  keep using it as you do now, about one day a month." / "Would be small and wilted in 2 weeks if it stays unopened: unused for 7
  weeks by then.", and no tile offers removal. Back to now (or leaving the page) shows the live garden. It reads the record only:
  nothing is noted, stored or sent. Updates never reset growth; a fresh install (or a return after a
  removal) keeps its size but starts its idle clock; turning the lab off and on later never counts the gap as unused. Start over
  deletes the record.
- A wilted app (not required by the organisation, not a developer copy) shows "You haven't opened this in N weeks. Remove it?" with
  Remove… and Not now (quiet for six weeks, or until the app is used). Remove… opens the app's settings and its usual Uninstall
  confirmation (`askUninstall` in AppSettings.tsx); only the person's confirm there uninstalls, with Keep my data / Delete my data
  as always. Nothing is removed, turned off or hidden on its own.
- Sidebar: each app button carries a tiny mark under it, one to four steps wide, greyed when wilted, and its tooltip says the tile's
  sentence; the accessible name stays the app's name.
- Reduced motion (system or `data-motion="reduced"`): no transitions on size or wilting. Forced colours: no grey filter, the nudge
  gets a border.
- Missing: the hub's org-wide admin view (needs an aggregate endpoint and is deliberately not built); widget use inside the
  Dashboard app (its own frame) and on the lock screen (nothing is noted while locked) does not count; the sidebar size marks do
  not follow the preview. Not yet looked at in a running Mini (only in happy-dom).
- Code: ui/shell/src/state/grow.ts (model), state/growStore.ts (recorder, wired in frame/Frame.tsx), pages/library/Garden.tsx,
  pages/library/index.tsx (Garden | List), pages/library/AppSettings.tsx (`askUninstall`), library.css, frame/Sidebar.tsx +
  sidebar.css (size mark), state/usage.ts (`recordWidgetUse`, `widgetTaps`), frame/sidebar/Widgets.tsx (where a widget use is
  told). Tests: state/grow.test.ts, state/growStore.test.ts, pages/tests/library.grow.ui.test.ts (incl. "weeks from now"),
  pages/tests/widgets.ui.test.ts (widget use told), frame/sidebarGrow.ui.test.ts, state/labs.ui.test.ts.

## The org at a glance (`portal.html#floor`; CRITIQUE row 3/2/2: Gather.town, Teams Org Insights, Datadog service map)

Labs id `floor`, the Portal app's own setting `labsFloor`, off by default (it reads only existing Portal routes, but has not been
looked at against a real portal with a few hundred people yet). Seen in a running Mini against a throwaway portal with one
admin and one team (tools/e2e/labs-app-misc.e2e.mjs): off shows Numbers only; on, the plan, List and Numbers; off again.

- Where: for admins and approvers, Portal › Overview opens on the plan, with Floor plan / List / Numbers in the header; Numbers is
  the Overview as it was. Everyone else (members, developers, guests), who cannot open Overview, gets "<Org> at a glance" on
  Home with Floor plan / List. The chosen view is kept while the app is open. Off, nothing changes and none of its calls are made.
- The plan (apps/portal/src/floor.ts, pure): teams (workspaces) are rooms; people stand in the rooms of the teams they are in
  (a lead has a ring, you have a dashed outline; someone in two teams stands in both); team bots are small figures drawn with
  their own BotAvatar face, and the Run desk's shared runs that are in flight or waiting are figures in the working or
  needs-you state; shared compute pools and the AI Gateway are fixtures along the wall. Live state: a square count on a person
  with agent requests waiting, a room's "N waiting" / "N running" pills and border, a room over (or near) its AI Gateway budget
  with a bar and an "Over budget" pill, compute jobs per team, a fixture that needs a look (no runner online, draining, month
  over budget). Rooms that need a look come first; what belongs to no team stands in a "Not in a team" lobby, last.
- A sentence leads ("3 teams, 14 people, 4 agents. Design is over budget; 2 requests waiting in Design and Platform; 1 agent
  run going."), announced politely when it changes. List says every room, person, agent and fixture in words, each opening
  where the plan does. Every figure is a button whose label is its sentence plus where it opens.
- Pressing: a room opens Workspaces on that team; a person opens People, or Approvals on their request (approvers), or My
  requests (your own); a bot opens Team bots; a run the Run desk; a pool Shared compute; the gateway AI Gateway. No new action:
  nothing here allows, denies, pauses, invites or edits.
- Data and roles: only the calls the Portal's own sections already make, each only where the role may make it, and the model
  filters again: every workspace for those who may open Workspaces & projects, otherwise the viewer's own; the people directory
  except for guests (as People); pending agent requests, everyone's for those who may open Approvals and otherwise only the
  viewer's own; team bots; the Run desk's list (already scoped by the server); compute pools except for guests; the AI Gateway
  (and so budgets) only for those who may open it. Anything in a team the viewer cannot see is left off, not put in the lobby.
  A part that fails to load is left off; only the teams are required. Nothing new is collected or sent.
- Motion: running agents use BotAvatar's own ring, which stops under reduced motion; a waiting count pops once, only when
  motion is welcome, and not under Mini's reduced motion setting. Forced colours draw rooms and fixtures with system borders.
- Follow-up, the draft-rule tray (same switch): an admin who may already dry-run policy drafts (`policies.edit`, the check
  Policies › Preview impact uses; approvers, who may open Overview, do not get it) has a "Draft rules" tray beside the plan (under
  it in a narrow pane), in Floor plan and List. A tray rule is the Policies rule editor's draft shape (`RiskRule`: action, applies
  to, decision, goes to, SLA), checked with the editor's own `validate`, read with Policy you can read's `ruleSentence`; up to 5,
  kept only on screen. Drop one on a team by dragging its chip onto a room (or a team in the List) with pointer events (mouse, pen,
  touch; a 6px move starts a drag, Escape or letting go outside a team puts it down and says "Nothing ran"), or from the keyboard:
  pressing the chip picks the rule and moves focus to the Team list, then Dry-run on <team> (a Rule list appears with two or more).
  Every result, and the status line, says the rule was not saved, published or applied and nobody was told.
- What the dry run does today, honestly: nothing can evaluate a tray rule against a team's past yet, so the evaluator the tray
  ships with (`portalTeamDryRun`) makes no call and answers "could not be dry-run against <team>'s past yet" with what is missing.
  The Portal's only dry-run evaluator, the Agent policy impact preview (`policyImpact.ts`, `crates/mini-portal/src/policy_preview.rs`),
  (1) evaluates the organisation's saved draft, never a rule handed to it, so using it would mean saving the tray rule as the draft;
  (2) runs fixture teams and synthetic work orders, not the past (Dry-run the past, BUILD row 19, is not built); (3) its `?team=`
  filter narrows to those fixture teams, not real workspaces. So scoping its results to a team on the client would not be honest.
- Counts-only dots and the list beside them are built for the answer a team-scoped replay will give (`TeamDryRun` "counted":
  allowed / asked / refused, a window, lines by kind of action, an `estimated` flag for a rule that loosens), and drawn only from an
  answer an evaluator returned for the team it was asked about (`acceptDryRun`). A room gets one row of dots per outcome, its length
  the outcome's share (at least one when not zero), each outcome its own shape as well as colour, with the count beside it; a count
  under 3 reads "fewer than 3". The panel beside the plan has the sentence, the counts, the lines and a Clear. Tested with a
  test evaluator; in the app they appear only once Portal has such an evaluator.
- Still needed (Rust host, not touched here): a side-effect-free endpoint that takes a rule (or draft) in the body, a team and a
  window, replays that team's audit rows with the evaluator Publish uses, and answers the counts above. Then `portalTeamDryRun`
  calls it through `api` and "Open the full replay" (the mock's link to Dry-run the past) can follow.
- Not built: keeping the same selection across the plan and a table (Overview has no table of teams to share a selection with);
  "Dry-run here" buttons on each room while a rule is held (the Team list is the keyboard way). Not yet looked at in a running
  Mini (happy-dom tests only), so a very large org (many rooms, 24+ people per room, "+N more, in the list") needs a look.
- Code: apps/portal/src/floor.ts (model), sections/Floor.tsx (data hook, plan, list, Home section), sections/floor.css,
  sections/Overview.tsx and sections/Home.tsx; the tray in apps/portal/src/floorDryRun.ts (model) and sections/FloorTray.tsx;
  manifest setting in apps/portal/manifest.json; Labs entry in ui/shell/src/state/labs.ts (`PORTAL_APP`), search words in
  pages/settings/search.ts. Tests: apps/portal/src/floor.test.ts, floor-ui.test.tsx, floorDryRun.test.ts,
  floor-tray-ui.test.tsx, ui/shell/src/state/labs.ui.test.ts.

## Recipes by doing (`agent.html#recipes-by-doing`; CRITIQUE row 2/4/2)
- Switch: Settings › Labs › Recipes by doing (`labs.recdo`), off by default. Core, not the Recipes app's own Labs setting, because
  the recording happens in the shell (the command bar, the desk, the top bar); it needs the Recipes app, which it saves to.
- "Record a recipe" in the command bar starts a recording. It is offered only in the main window, with Recipes installed and the
  classic top bar on screen, because the recording pill lives in the top bar, which no page ever covers: "Recording a recipe · N so
  far", a red pill with a dot and the word Recording (not colour or motion alone), Stop, and a cross that throws it away. A frame
  style, full skin or the launcher strip hides that bar, so Record is not offered there, and a recording on when the bar goes is
  stopped (as is one on when Mini locks; turning the lab off throws it away).
- What is recorded, only between Record and Stop and only in memory: app actions the person runs from the command bar (the window's
  bar and the standalone bar) or presses on the top bar's action buttons (follow-up: state/topbarActions.ts → `noteTopbarAction`,
  the same rules), with what they typed, and only if the host ran them or queued them for approval; pages opened in
  Browser (address bar, link, sidebar), one step per pane with redirects merged; panes and apps opened. That is the honest subset:
  the host's activity rows carry no inputs, so actions done inside an app's own screen are not seen, and shell commands are not
  recorded. Never recorded: a private tab or view, Mini's own pages, Recipes' own actions, any field that is or looks like a
  password, card number (by name, schema hints or a Luhn check), security code or one-time code (the whole step is left out and the
  draft says so), an address's sign-in part or token-like query values. Nothing is sent and nothing runs during or after recording.
- Stop shows "Here is what Mini understood": one card per thing done, in order. Highlighted values are chips; pressed it is an input
  (`{name}`, asked at each run with the recorded value as default), not pressed it is fixed. A card can be taken out. Opening a pane
  shows as a dashed "not a step" card, because a recipe cannot open panes yet. External or deleting steps say they need Full mode.
- Generalising is local rules in state/recdo.ts, no model: a value used in more than one place, or one that looks like an address,
  date, amount or email, or that was typed into a title, query, name or similar field, starts as an input; a choice from a fixed
  list and everything else starts fixed. A value found inside a longer one (a vendor in a note's title) is linked so one input fills
  both; a capitalised word or number repeated across steps becomes a "Repeated value". Recipes' own limits apply (10 steps, 8
  inputs), and the draft says what it left out.
- Save sends the ordinary recipe to Recipes' own `recipes.save.v1` through the host's action path (rules and approvals apply): a new
  id each time, Ask mode, recorded on that date. Nothing runs; it runs later from Recipes through `recipes.run.v1`, unchanged, where
  Ask mode skips steps that send out or delete unless the person sets the recipe to Full.
- A top-bar press that went through the strip's confirm step (a `destructive` or `external` action, or one that declares
  `confirm`) is kept as a step that asks again: its card says so, and the recipe saves it with Recipes' new step mark `ask: true`.
  Recipes (apps/recipes) runs such a step only with the person's yes for that run: Run in its own view lists the steps that ask
  first and offers "Run it too", "Run without it" or Cancel, and passes the confirmed step indexes (`recipes.run.v1` `confirmed`),
  which the worker takes only from the person or Recipes' own view; an agent, another app, the scheduler or a routine never
  confirms one, so it is skipped and the run says "it asks you first, and was not confirmed for this run". The editor keeps the
  mark ("Ask me first, every run"). A press cancelled at its confirm ran nothing and is not recorded.
- Command-bar steps the same way (follow-up): a run that went through the bar's own confirm (its second press, for an action
  that sends out or deletes or for a pasted line; the bar's one undo when that asks; the phone fan's confirm) is recorded with
  `ask: true` too: frame/Palette.tsx `runConfirmed` and frame/PhoneShell.tsx pass `asked` to frame/paneRun.ts `runAction`, the
  standalone bar sends `asked: true` in its `palette.dispatch` payload (frame/commands.ts `handlePaletteDispatch`, which takes
  only `true`, and that can only make a step ask more), and state/recdoStore.ts `noteRecdoAction` keeps it. Tab for the desk
  hears such a run as one that asked first, so it is not offered again as a move. A run with no confirm records as before.
- Missing: actions done inside an app's own screen in apps that do not describe them yet (the follow-up below added
  `mini.actions.did`, wired in Notes and Focus); shell commands and pane opens as steps (Recipes has no step kind for them); recording in pop-out windows, under frame styles and
  in full skin (needs a pill those surfaces carry); a model pass for naming and generalising; a ring on the pane being recorded.
  Not yet looked at in a running Mini.
- Code: ui/shell/src/state/recdo.ts (pure model), state/recdoStore.ts (recording, desk watching, save, wiring in Frame.tsx),
  frame/Recdo.tsx + recdo.css (pill in TopBand.tsx, review mounted in FrameOverlays.tsx), frame/recdoCommands.ts, the hooks in
  frame/Palette.tsx and frame/commands.ts. Tests: state/recdo.test.ts, frame/recdo.ui.test.ts, state/labs.ui.test.ts,
  apps/recipes/test/recorded-by-doing.test.ts (a recorded recipe saved and run through the real worker, an asked step only on the
  person's yes), apps/recipes/test/ask-step.test.tsx (Run asks about it first).

### Recipes by doing, the follow-up: actions done inside an app's own screen
- Same switch (`labs.recdo`), still off by default. No new permission, nothing stored or sent, nothing runs.
- An app may now say that the person just ran one of its own declared actions from its own screen: `mini.actions.did(name,
  input)` in `@mini/sdk` (sdk/js/src/actionDid.ts), app → shell `{mini:1, type:"action.did", action, input}`. Only the action's id
  and the same input it would take through `invoke`; `mini.actions.did` returns false before `ready()` and for an id that is not an
  action id or input that is not plain JSON data (at most 16 KB, 8 deep, no `__proto__`-style keys). The check is shared:
  `@mini/types/actionDid` (`parseActionDid`, used by the SDK and by the shell's state/bridgeMsg.ts, and `checkActionInput`).
- The shell keeps it (state/recdoStore.ts `noteAppDid`, called from frame/AppFrame.tsx) only while a recording is on in this
  window (the lab on, Mini not locked), only from that app's own frame while it is on screen (who sent it comes from the frame,
  never from the message, so an app can only describe its own actions), only for an action that app's manifest declares (and
  the app enabled), and only when the input passes that action's own input schema, read strictly: a schema keyword the checker
  does not know (`$ref`, `oneOf` …) refuses rather than guesses, and an action with no input schema takes only `{}`. Anything else
  is dropped without a word. Tab for the desk does not hear it.
- It is then recorded as a command-bar step is (state/recdo.ts `captureAction`): never a password, card or code field (the step is
  left out and the draft says so), never Recipes' own actions. Since the shell cannot see whether the app's screen asked first,
  `appStepAsks` records as a step that asks again at every run (`ask: true`) any action that sends out (`external`), deletes
  (`destructive`) or says neither `none` nor `local`, one whose top-bar entry declares a `confirm`, and one whose id or title
  reads like it sends, posts, deletes, pays, submits or approves (the same wide word list Tab for the desk never suggests, now
  kept in state/recdo.ts `NEVER` and shared with state/deskTab.ts). Such a step is never saved as one that skips the question.
- Wired in two bundled apps, where the person plainly runs a declared, local action from the app's UI: Notes' "Create this note?"
  dialog (a `[[link]]` to a missing note) describes `notes.create.v1 {text}` once the note is made; Focus's Start describes
  `focus.session.start.v1 {title, minutes}` once the block started (never the `expectedWorkspace` guard). Schedule has no
  declared action to add an event, so it is not wired.
- Missing: Notes' ordinary new note (it is created by the first pause in typing and then updated, so there is no one press to
  describe as `notes.create.v1`); other apps; a rate limit of its own (a recording keeps at most 40 events anyway, and every card
  can be taken out before Save). Not yet looked at in a running Mini.
- Code: sdk/types/actionDid.ts, sdk/js/src/actionDid.ts (`mini.actions.did`), ui/shell/src/state/bridgeMsg.ts,
  frame/AppFrame.tsx, state/recdoStore.ts `noteAppDid`, state/recdo.ts `appStepAsks`; apps/notes/src/App.tsx, apps/focus/src/App.tsx.
  Tests: sdk/js/test/actionDid.test.ts, ui/shell/src/frame/recdoApp.ui.test.ts, state/recdo.test.ts, frame/bridgeTypes.test.ts,
  apps/notes/test/notes2.ui.test.tsx, apps/focus/test/ui.test.tsx.

## From sentence to app (`portal.html#sentence`; CRITIQUE row 2/4/3: Replit Agent, Lovable, GPT builder, Shortcuts "describe")

- Switch: Settings › Labs › From sentence to app (`sentenceapp`), off by default. It lives entirely in Builder, so the switch is
  Builder's own setting `labsSentenceApp` (like Set up by talking and First look); without Builder installed it stays off.
- Open it with "From a sentence" beside Builder's "Describe what to build" bar. One sentence (or one of the hub's three examples:
  Timer, Snippets, Standup bot) and Form it. The app is made exactly the way "Draft with Agent" makes it: Builder's own reading
  (`planFromPrompt`), or, when Agent is installed, the same read-only dry-run `agent.ask.v1` question (`agentPrompt`) checked field
  by field (`parseAgentPlan`), then `applyPlan`. No new call, no new provider, nothing generated beyond Builder's blueprints.
- "What I heard" shows the sentence again with each phrase that made something marked. On the right, "Your app" lists the app part
  by part as it forms (What you see: top bar alert, its page, Dashboard widget, palette action, schedule, agent skill, bot pack;
  What it does: its actions; What it can touch: each capability in the install review's own words), with the real running preview
  under it. Hover or focus a phrase and the parts it made light; hover or focus a part and the words that made it light. A part no
  word asked for is marked "with <blueprint>". Phrases Builder could not make ("posts one summary", "asks everyone", "at 09:30"
  on a blueprint with no schedule) are struck through and listed under "What Builder could not make", each with a plain reason.
  The word-to-part reading is local rules over the made draft (core/sentenceApp.ts `readSentence`), the same for any blueprint
  choice, so it also explains an agent-made plan.
- Publish… is one review sheet: what it can touch (the install review's sentences and the app's reasons, marking what Mini grants
  without a prompt) and who gets it. Only the options Builder really has are live: Just me (the default), which on Submit writes
  the app's folder to `exports/<slug>/` in the workspace with Ship's own writer (core/exportFolder.ts, now shared with Ship; it stops
  and asks before writing over an existing app folder) or saves a .zip when files are not available, then opens the app in
  Builder (the previous project stays saved under its own blueprint). My project, A workspace and Whole org are shown but off,
  each saying who publishes and approves there (Workshop and a project maintainer; Library › Publish and a workspace or org admin).
  Nothing is written, opened, installed or sent before Submit, and nothing leaves the device.
- Missing: lighting parts inside the running preview itself (it is a sandboxed frame, so the part list beside it lights instead);
  submitting to the project's Workshop from the sheet (the Workshop needs a visual project and a fixture run, which a sentence app
  does not have yet); publishing to a workspace or the organisation from Builder; adding a capability a phrase asks for but the
  blueprint lacks (Builder only says so). Not yet looked at in a running Mini.
- Code: apps/builder/src/core/sentenceApp.ts (forming, parts, reading, sheet options), core/exportFolder.ts, ui/SentenceApp.tsx,
  App.tsx (switch and mode), styles.css (`.sa*`), manifest.json (`labsSentenceApp`); `SIGNALS` exported from core/scaffold.ts so the
  words that chose the blueprint light its page. Shell: state/labs.ts, pages/settings/search.ts. Tests: apps/builder/test/
  sentenceApp.test.ts, sentenceApp.ui.test.tsx, ui/shell/src/state/labs.ui.test.ts.

## One surface (`apps.html#one-surface`; CRITIQUE row 3/5/2: Notion databases, Tana supertags, Obsidian Bases)
- Switch: Settings › Labs › One surface (`labs.surface`), off by default. Core, because it spans apps. With it off, Notes, Canvas
  and the Team board behave exactly as before: no strip, no "Also on", no column question, and nothing is linked.
- Built: Notes ↔ Canvas ↔ Team board, one object shown up to three ways. Above an open note, "Put on a canvas" places the same
  note on the canvas open beside it (or opens Canvas beside first) as a sticky, and "Put on a board" places it as a card on the
  Team board's personal board (or opens the Team board beside first), in the column the person picks there ("Put this note on
  your board?", To Do / Doing / Done, "Put on board" or "Not now"). Each is a live reference, not a copy. Edit it in any place
  and the others follow. The note shows "Also on: Launch canvas, Personal board" with "Open on Launch canvas" and "Open on
  Personal board", and offers whichever "Put on …" it is not on yet; a selected linked sticky shows "Also on: Notes, Personal
  board" with "Open in Notes" and "Open on Personal board"; a linked card shows "Also on: Notes, Launch canvas" on its face, and
  its sheet shows the same line with "Open in Notes" and "Open on Launch canvas". "Make a separate copy" in any place takes
  that place out and keeps every text as it is; the other two stay linked to each other.
- Follow-up (same switch): the Team board's Table view shows "Also on: Notes, Launch canvas" under a linked card's title, and
  the Timeline view shows a link mark on a linked bar or unscheduled chip (its label and tooltip say where else it lives) and
  the line under the task in the narrow dated list, as the Board view's cards already did. From the note's own side, an
  "Also on…" button beside History opens a menu of the places the shell offers (`surfaceTargets` in the shared types): "Open
  on Launch canvas" where it already is, "Put on a canvas" / "Put on a board" where it is not, each greyed with the reason
  when the note cannot take part. From the other side, a selected sticky shows "Put in Notes" (beside "Also on" when it is
  linked only to a card), and so does a card's sheet; Notes takes it as a new note on this device, the same object, and says
  so ("Launch plan is in Notes now…"). Notes refuses in words when its open notes are a team's or view only, so nothing
  reaches a team; a team board offers no "Put in Notes" at all. Undo of deleting a linked sticky on the canvas brings it back
  linked: the shell holds the place a delete left for 30 minutes (`HOLD_MS`), the canvas sends `surface.restore` for that
  very sticky, and it rejoins at the revision it last showed, so a note typed in meanwhile reaches it next. While held, the
  note shows nothing linked (and offers both places again); an Undo after the hold ran out, or of anything else, brings the
  sticky back unlinked and says so. The delete's words now end "Undo puts it back, linked as before."
- Deleting never deletes elsewhere, and says so first: Notes' delete dialog says "It stays on Launch canvas and Personal board,
  which no longer follow this note."; the card's delete dialog says "It is removed from this board only. Notes and Launch canvas
  keep it, and no longer follow this card." and the toast "Task deleted. Still in Notes and Launch canvas."; deleting a linked
  sticky says "Removed from this board only. It is still in Notes and Personal board, which no longer follow this sticky." A
  card deleted elsewhere (an agent's `teamboard.tasks.delete`, say) leaves the object the next time the board reads itself.
- How: the shell keeps which items are one object (keyed by a stable `obj_` id, with a revision per object and per place, at
  most one item per app) in this device's storage; each app keeps its own item as always and follows the object's text with a
  three-way merge, so a change made in one place is never overwritten by an older one from another, and the note, sticky or
  card being edited is left alone until it is saved (a card: until its sheet closes). One "Put on …" at a time: a second waits
  until the first is taken ("It is still on its way to Canvas."). Because the Team board asks the person first, the shell waits
  up to two minutes for a take (the board closes its question at 100 seconds) and the new card joins at the revision it was
  offered, so a note typed in meanwhile reaches the card next and is never undone. A card's title is the note's first line
  with words (200 characters at most; the rest of a longer line starts the notes, no word lost) and its notes are the lines
  below, as written; a card that shows the object's text reads as exactly that text, so the board's own tidying (a trimmed
  title, a blank first line left out) is never sent back as an edit. Text longer than a sticky holds (4000 characters) is
  refused, never cut. No new network calls, no manifest change, nothing from the Rust host, and nothing an agent can call (the
  shell → app commands `surface.state` and `surface.take` stay shell-only).
- Two places changed at once, clearly apart (different lines with an untouched line between them, or one line with at least three
  untouched words between the two changes): Mini joins them, every place follows the joined text, and one toast says so once
  ("Your note and its sticky both changed, so Mini joined them.") with Undo, which puts the choice between the two versions
  back. It uses the word-by-word laying together that Baton uses in Notes, moved to the shared types (`textMerge.ts`), under
  stricter rules because nobody looks at the result first. The shell knows what each place wrote from by keeping the text each
  place that is behind last showed, on this device, forgotten with the lab. When the open note takes a joined text, the caret
  stays with the words it was at.
- Two places changed at once in the same or neighbouring words or lines (or joined text over 4,000 characters, or while a choice
  already waits): both versions are kept. The newest shows everywhere; the shell keeps the one it overtook and says
  so once ("“Launch plan” was changed in two places at once. Both versions are kept: open it to choose one."), and the note, the
  selected sticky and the card's sheet show one line with one press, "Choose a version", which opens both whole ("Shown now",
  "From Launch canvas"; the kit's `VersionsPrompt`). A renamed workspace renames its canvas in every "Also on"; a deleted
  workspace, note, sticky or card leaves it, also when its app was closed. A linked note or card that grows past 4,000
  characters says so on its own side and on the others.
- Rules held in code: only notes and boards on this device take part. The Team board takes part only with its personal board
  (a local workspace's, kept in `storage.kv` on this device); in an organisation's workspace the board is a team's, so it
  answers the take with "This is your team's board, and a linked card stays on this device. Only your personal board, in a
  local workspace, can hold one." and Notes' button says team boards are not offered. Team notes and team canvas boards stay
  refused as before; not a view-only note or board, Trash, a conflict, a copy of a board or a full canvas, each refused in
  words. A linked card's title and notes are recorded as written by `external:One surface`, never as the owner's own words, so
  a bot assigned that card waits for its owner to start it (no new agent power). Only the app that has an item in an object can
  change, open from or leave it, and the shell takes the app from the sending frame, never from the message. Turning the lab
  off forgets every link.
- Bridge: app → shell `surface.hello / put / edit / seen / unlink / restore / open`, shell → app commands `surface.state` and
  `surface.take` (CONTRACT § 5 "One surface").
- Missing: a card whose column follows a status (skipped: it needs a status rule on notes and stickies that does not exist),
  organisation boards and team workspaces (refused on purpose: nothing reaches a team), picking among several boards (Team
  board keeps one board on this device, the local workspace's personal board, so the person picks it by the Team board they
  open and picks the column), dragging a note across panes to place it, keeping the link through a restore of a deleted note
  from Trash or an undone card delete (only the canvas's Undo asks to rejoin; a note or card brought back is unlinked and can be put
  again), a sticky and a card put on each other directly (each goes by way of Notes, or the note's "Also on…"), links that
  survive turning the lab off, an agent edit reaching the other places before the
  app it edited is next open (an agent's edit to a linked card does reach the note and sticky once the board reads it, as an
  agent's edit to a linked note already reached the canvas), and a look in a running Mini.
- Code: sdk/types/oneSurface.ts (`surfaceTargets`, `SURFACE_PUT_WORDS`), textMerge.ts (`joinTexts`); sdk/js/src/oneSurface.ts (`mini.surface`);
  ui/shell/src/state/oneSurface.ts (pure: `leave` with a held delete, `restored`, `expire`), state/oneSurfaceStore.ts (wired in
  frame/Frame.tsx), state/bridgeMsg.ts; apps/notes/src/surface.ts (`takeRefusal`) and App.tsx (the "Also on…" menu, taking a
  sticky or card); apps/canvas/src/surface.ts and App.tsx ("Put in Notes", the Undo's restore); apps/teamboard/src/surface.ts
  (pure), BoardSurface.tsx (`useBoardSurface`, the column question, the sheet's strip and "Put in Notes"), Board.tsx,
  TableView.tsx, TimelineView.tsx, TaskSheet.tsx, styles.css. Tests: sdk/js/test/oneSurface.test.ts, textMerge.test.ts, state/oneSurface.test.ts,
  state/oneSurfaceStore.ui.test.ts, apps/notes/test/surface*.ts(x), apps/canvas/test/surface*.ts(x),
  apps/teamboard/test/surface.test.ts, surface.ui.test.tsx and surface-views.ui.test.tsx.

## Moldable by talking (apps hub, Labs `moldtalk`, Moldable's own `labsMoldTalk`, off by default)

CRITIQUE row 3/4/2 ("Claude Artifacts, Replit/Lovable, Retool AI. Accept-per-hunk diff of a UI is new"). The honest home is the
Moldable app's own views: a saved view (a tool) already turns a live object into a view spec, so a change to "the app's UI" is a
change to that spec, previewed on the same value the Tools surface already previews.

- Switch: Settings › Labs › Moldable by talking, which is Moldable's own manifest setting `labsMoldTalk` (`{kind:"app"}`, new
  `MOLDABLE_APP` constant in ui/shell/src/state/labs.ts), off by default. main.tsx follows it live (`mini.on("settings")`).
- Where: Moldable › Tools, under a view's preview: "Say what to change", with up to three suggestions built from the view's own
  columns, items or nodes (each one checked to be understood). A request such as "Put the due date first and make overdue rows
  red" becomes one proposed change per part (here a Layout change and a Style change). Each shows a one-line summary and a
  small, still Before and After of the part it touches, drawn in the view's own shape: a table, a list, a bar chart, or a
  tree's lines (a mark shows what it marks, a filter what it would hide, a group its headers). Accept and Reject are per change;
  nothing is saved until a change is accepted. Pieces it could not use are listed with the reason ("no column in this view is
  called that", "the view already looks like that", "a tree keeps its own order", "only a table groups its rows under
  headers", "none of the changes I know fits it") and what that kind of view does understand.
- Accepted changes are data on that one tool (`Tool.changes`, saved with the tool in storage.kv), applied in order to what its
  `build` returns (core/session.ts `registerView`). "Changes made by talking" lists them with an Undo each; it stays visible with
  the lab off, so an undo is always in reach. Changes survive Duplicate and redefining the view from Play. A change a kind of
  view cannot take (a column move on a list, say, if the tool returns a list for some value) is skipped for that view.
- A name that fits several columns ("put the date first", with a start and an end date), a value that is in several, or a late
  date or a number with no column named: Moldable asks "which column do you mean?" with one button per column, and the one
  picked becomes the proposed change. A whole name is never asked about.
- A change that contradicts an accepted one (another sort, another first N, the opposite of a filter, the same rows in another
  colour, the same column first and then last, another group, another currency) says which one it takes the place of, replaces
  it when accepted, and its Undo brings the old one back where it was (core/moldReplace.ts; `Change.replaced`, up to 5 back).
  Changes that add up (two columns hidden, "over 50" and "under 100") are both kept.
- What a change can be (core/molds.ts):
  - Tables: move a column first or last, hide or rename a column, sort rows, group rows by a column, hide rows or show only rows
    (a value in the table, overdue / before today, older than N days, over or under a number, "where X is Y", "where X is over
    N"), mark rows red, orange or green with a word beside the colour (colour is never the only sign; `tone`/`note` on rows,
    drawn by BasicViews' `RowNote`), and show only the first N rows.
  - Groups' own order: "groups by size" / "largest groups first" / "smallest groups first" / "groups A to Z" / "groups Z to A"
    (`groupOrder` change, spec `groupOrder`; ties by value A to Z, the empty value always last; A to Z is the default, so it is
    stored as no order). It needs the rows grouped ("the rows are not grouped yet: group them by a column first"), except in the
    same request: "Group by owner, largest groups first" is one change, a `group` carrying its `order`. Previewed with the headers
    in their new order ("the groups go by size, largest first: Maya (2), Dev (1)").
  - Bars in cells: "show amounts as bars", "draw total as a small bar", "bars in the total column" (`bars` change, a Style part)
    draws a number column with a small bar before each number, scaled to the largest number in the view after the other changes
    (spec `bars: [{column, max}]`, `cellBar`). The number stays as text and the bar is `aria-hidden`; forced colours draw it in
    CanvasText. It follows a rename, goes with a hidden column, is drawn once if asked twice, and says why it cannot be ("\"owner\"
    does not hold numbers", "it does not say which column to draw as bars", "only a table draws bars in its cells", "it is a bar
    chart already"). Previewed before and after like the others and accepted on its own (BasicViews `Cell`, used by TableView and
    the still previews).
  - Group by is real now: rows sit under a header per value (`<tbody>` per group, `th scope="rowgroup"`: "owner: Maya, 2 rows"),
    groups A to Z with an empty value last. The spec carries `groupBy`, each row its `group` and the table `groups` (each group's
    size in the whole view, so a header counts right in a preview or before "Show more"). A grouped table stays grouped: a later
    sort sorts within each group (also the header-click sort), a limit counts in group order, a rename of the column follows,
    hiding the column keeps the groups. "Group by" used to be a sort; a stored sort from before stays a sort.
  - Number formats: "show total in dollars" (or euros, pounds, yen), "with two decimals", "round the total", "with commas"
    (`format`, a Style part). Only how the number is written changes: it still sorts, compares and draws bars as the same number.
    "As currency" asks for the currency in words rather than guess one.
  - Lists (read as `item` and `detail`): sort (A to Z, by the detail), hide or show only items (a value, "named …",
    "containing …", over or under a number on the detail), mark items with a tone and a word, show only the first N.
  - Bar charts (read as `label` and `value`; the unit's words name the value too): sort (highest first, A to Z), hide or show only
    bars, colour bars by a rule ("colour bars over 100 red", "make the late bar orange") with the word drawn after the value in
    the chart (`mo-bar-note`), in its summary ("2 marked") and in its Table twin, show only the top N.
  - Trees (read as `name` and `detail`): open to a depth ("open two levels", "expand to depth 3", "expand everything" up to 8,
    "collapse all"; spec `open`, which TreeView opens until a screenful is shown), hide nodes by a rule with everything under them
    ("hide nodes named test", "containing …"), mark nodes with a tone and a word. Changes to a tree are lazy (children are read
    only when the tree opens them), and understanding or previewing reads at most 500 nodes, 6 levels deep, and says so when it
    stops there. A tree takes no sort, no first N and no "show only" (it would hide the nodes above), and says why.
- Safety: the rules are local and fixed: no model, no network, no new capability, and no agent involvement. A change is never
  code: stored changes are checked against the known shapes (`cleanChanges`, now also `group` and `expand` with depth 0 to 8) and
  anything else is dropped, so nothing in a stored change can run or reach another app's code or data. The Agent's tools and
  actions are unchanged.
- Model path, not built: Moldable has no agent or model path today. Builder's (`agent.ask.v1`, read mode, dry run) would need
  `actions.invoke` added to Moldable's manifest, a new permission for every install, so it was left for a decision. The proposal
  format (`Change` with a `Mold`) is what a model would have to return, checked by the same `cleanChanges`.
- The hub's ⌘/Ctrl+Shift+K shortcut is deliberately not bound: it is taken twice already. The shell reserves Mod+Shift+K as a
  global key (sdk/types/shellKeys.ts `SHELL_KEYS`; with labs.bar the bar for the whole window, otherwise ⌘K, forwarded from any app
  frame), and Moldable's own App.tsx opens Spotter on ⌘/Ctrl+K with or without Shift. Binding it would change one of those; a
  different key needs a decision. The talk box stays one Tab stop under the view's preview.
- Missing: other cell styles from the hub's sketch (only bars); graph and treemap views (they say so); hiding a list's detail;
  a shortcut to the talk box (above); the chat docked in the Inspector pane. Not looked at in a running Mini.
- Code: apps/moldable/src/core/molds.ts (rules, apply, previews, checks, `cellBar`, `orderWords`), ui/MoldTalk.tsx (`MoldTalk`,
  `StillView`, `TalkedChanges`), ToolPreview, ToolEditor, Tools, BasicViews (`RowNote`, `GroupHead`, `Cell`, TableView groups and
  bars, ListView and TreeView marks, TreeView `open`), ChartViews (bar tones and words, `toTable`), core/views.ts (`Tone`,
  `GroupOrder`, row `tone`/`note`/`group`, table `groupBy`/`groups`/`groupOrder`/`bars`, tree `open`), core/session.ts, services.ts (`Labs`), main.tsx, manifest.json (`labsMoldTalk`), styles.css,
  surfaces.css; ui/shell/src/state/labs.ts, pages/settings/search.ts. Tests: apps/moldable/test/molds.test.ts,
  test/ui-moldtalk.test.tsx, ui/shell/src/state/labs.ui.test.ts.

## The web, rewritten for you (`frontier.html#rewritten-web`; CRITIQUE row 3/4/3: Arc Boosts, Safari Reader, Perplexity Pages)
- Switch: Browser app setting `labsRewrite` (Settings › Labs › The web, rewritten for you), off by default. It lives entirely in
  the Browser's Reader (plain and Typeset); no new app, store, permission or provider.
- In Reader, "Rewrite for me" (a button at the page's corner, and "Rewrite it for me" in Reader settings) opens the rewrite in
  front of the article. The person picks Shorter, Plainer or For a goal (and types the goal), then presses Rewrite; nothing is
  sent before that press. "Show original" puts the untouched article back in one press ("Show rewrite" returns), Close forgets it.
- The model path is exactly Pinch to shorten's: `mini.condense.text` (`condense/text`, the Browser's existing `condense`
  capability) with the article's text blocks, level `short`, kind `article`. The host never takes instructions from an app, so a
  goal never reaches the model: the sentences that match the goal's words go as `keep` (at most 20, the host keeps them word for
  word) and the goal itself stays on the device. Plainer is always local: the host can shorten but not reword, and the view says so.
- Grounding (`core/rewrite.ts` `ground`): every sentence of the model's answer is matched against the page's sentences (content
  words with light stems, stop words out): the fewest sentences, at most three, holding at least 75% of its words, preferring the
  ones after the last match. A sentence is not grounded when too few of its words are in the page, when a number in it is not in
  its sources, or when it says "not" and its sources don't (or the other way round). Grounded sentences make the rewrite, each
  with a mark (¶3) naming its source paragraph and a label quoting the source; hovering the sentence or focusing its mark lights
  the source sentences in "The original" beside it (a strip at the bottom in a narrow pane). Sentences Mini can't ground are never
  part of the rewrite: they sit, struck through, under "N sentences Mini couldn't find in the page", with why.
- "What I dropped" lists the original passages no grounded sentence uses (consecutive sentences of one paragraph), each with why
  ("Left out of the rewrite", "Not among the main points", "Doesn't mention ‘…’", "A long sentence (31 words)"), its paragraph
  and its words, and a Restore that puts it back where it stood in the page (splitting a paragraph of the rewrite if need be),
  marked "Restored from the original", with Drop again. A running line says how many of the page's words are shown.
- No model: when the condense call fails (no model set up, an error), the same ask is made on this device and says so; for the rest
  of the session only local rewrites are offered ("Try my model again" asks once more). The person can also tick "Only on this
  device". Local modes only keep the page's own sentences: Shorter keeps about a third of the words by a centrality and position
  score, Plainer keeps sentences of 25 words or fewer without stacked asides or many long words, For a goal keeps the sentences
  that mention the goal's words (two of them once one would match most of the page), with the headings above what is kept.
- Never on a private tab: the button only says "Mini never rewrites a private tab", nothing opens, and the store refuses to open or
  run one even if asked (tested). Nothing is saved: the rewrite is in memory, keyed to Reader's own copy of the article, so a
  reload, leaving Reader or another page forgets it; no storage is written (tested).
- Defaults taken: grounding thresholds (75% coverage, three sources); the source mark shows paragraph numbers; local Shorter's
  third. Not built: the hub's checklist and table shapes and its servings edit (marked edits need a model path that takes a task,
  which `condense` deliberately doesn't); per-site shapes kept as rules; scroll sync with a source pane; the Reader app's PDF
  Reading view (its only model path is handing a page to the Agent, which returns no text to ground). Grounding is lexical: a
  faithful paraphrase in other words is set apart as unchecked rather than shown, which is the safe side. Not yet looked at in a
  running Mini with a real model.
- Code: apps/browser/src/core/rewrite.ts (sentences, grounding, local modes, `makeRewrite`, `withRestored`), src/rewrite.ts
  (per-tab state in memory), ui/Rewrite.tsx, the `.rw-*` rules in ui/styles.css, ui/Main.tsx (the entry and the view),
  ui/Reader.tsx (`onRewrite`); setting in core/types.ts, state.ts and manifest.json; Labs entry in ui/shell/src/state/labs.ts.
  Tests: core/rewrite.test.ts, rewrite.test.ts, ui/Rewrite.test.tsx, ui/Main.rewrite.test.ts, settings.rewrite.test.ts,
  ui/shell/src/state/labs.ui.test.ts.

## Rooms on a tablet (`mobile.html#tablet-rooms`; CRITIQUE row 1/3/3: iPadOS Stage Manager, Split View and Slide Over)
- Switch: core `labs.tabletrooms` (Settings › Labs › Rooms on a tablet), off by default. Shell only: no Rust, no native code,
  no new app, storage key or permission. With it off `tabletMode` is false at every width and pointer, so the panes, their
  breakpoints, `maxPanes`, the band and the Rooms sidebar are exactly as before (tested at 640, 800 and 1366 px, mouse and touch).
- The mode (`state/tabletRooms.ts` `tabletModeFor`, `tabletMode` in store.ts): the lab is on and the window is 640 to 1024 px
  wide, or the main pointer is a finger (`(pointer: coarse)`, followed as a convertible switches) at 640 px or wider. A wide
  window with a mouse is never in it, so nothing changes at desktop widths. While it is on, `html[data-tablet-rooms]` lifts
  the kit's hit-target tokens (`--hit`, `--hit-sm`, `--icon-hit`, `--row`, `--menu-row`, `--seg-h`) to 44 px, and every
  control the mode adds is at least 44 px.
- Two panes and a slide-over (`frame/Panes.tsx`): in the mode a split may hold three columns (`maxPanes` is 3), two stand side
  by side and never stack (Panes writes `data-tablet` instead of `data-cols`, so the reflow rules leave them alone; 2 x 280 px
  and the rail fit from 640 px), and the third waits on the trailing edge as a slide-over. Shut, its pane is not drawn and a
  tab on the edge names it ("Slide over Terminal"); out, it lies over the right pane (its frame rides on a new frame-layer
  stack, `over`, z 5) with a bar of Pin in left, Pin in right and Close. Pin in swaps it into that side of the split in one
  undo step and the pane it replaces waits in the slide-over, so two always stand side by side. Escape, Close, or focusing a
  side-by-side pane puts it back; the tab gets the focus back. A three-pane room from the desktop folds this way and says so
  when entered ("Entered Ferry, 2 panes side by side and Terminal in the slide-over"); its miniature's third cell says "in the
  slide-over".
- The Rooms sheet (`frame/TabletRooms.tsx`): a Rooms button in the top band (only in the mode) and the palette's "Show rooms as
  cards" open a modal bottom sheet of room cards, each drawn with the Rooms miniature, named for assistive tech by the room,
  its panes and "you are here". The room you are in takes the focus; arrows (rows aware), Home and End move between cards, Tab
  goes round inside, Escape, Done, the scrim or a drag down on the grabber close it and give the focus back. A card enters its
  room; "Save this screen" saves the panes as a room. It closes by itself when the window leaves the mode.
- Swipes (`installSwipes`): on the shell's own surfaces, two fingers travelling level the same way, or one finger along the
  bottom 24 px of the window, at least 80 px and twice as far across as down: left is the next room, right the previous one
  (`stepRoom`, the palette's Next and Previous room). Never on a field, a dialog, a grip, the sheet or the slide-over, never
  with a mouse, and not at all outside the mode.
- Reduced motion: the slide, the sheet's rise and the bar's fade are off (`data-motion="reduced"` and the system setting).
- Palette: Show rooms as cards, Show or hide the slide-over, Pin the slide-over in on the left / right (listed only in the mode).
- Defaults taken: the slide-over is `min(max(280px, 42%), 420px)` wide; an edge swipe is the bottom edge (the iPadOS app
  switcher's), so the left and right edges stay the page's back gesture and the slide-over's tab.
- Not built, or not checked: a swipe over a page now reaches the shell too, unless the app takes it (see "The shell at phone
  widths: computer-only panes and swipes over apps" below; an app built against an older SDK still keeps its touches); while the slide-over is out it holds the overlay like other shell
  overlays, so native pages show as pictures until it goes back in; no landscape/portrait rail switch (the hub's portrait
  overlay rail); no iPadOS scenes or Android freeform mapping (needs a mobile host). Not yet looked at in a running Mini or on
  a touch screen: the slide-over's frame placement and the sheet's look are unseen.
- Code: ui/shell/src/state/tabletRooms.ts (pure), state/tabletRoomsStore.ts, frame/TabletRooms.tsx, frame/tabletRooms.css,
  frame/tabletRoomsCommands.ts; changes in state/store.ts (`coarsePointer`, `tabletMode`, `maxPanes`), state/roomsStore.ts (the
  enter announcement), frame/Panes.tsx, frame/layer/FrameLayer.tsx and geometry.ts, frame/sidebar/Miniature.tsx (the cell's
  label), frame/TopBand.tsx, frame/FrameOverlays.tsx, frame/Frame.tsx, frame/commands.ts; Labs entry in state/labs.ts.
  Tests: state/tabletRooms.test.ts, frame/tabletRooms.ui.test.ts, frame/layer/geometry.test.ts, state/labs.ui.test.ts.

## Say it, land it (`mobile.html`, Companion; core Labs `sayland`, off by default)
- Switch: core lab `labs.sayland` (signal `labSayLand`, Settings › Labs › Say it, land it), off by default. It gates both ends:
  with it off the Mac publishes no Room digest, so the phone shows no Capture tab (only a note saying where to turn it on, while
  older captures still wait), and a capture that reaches the Mac anyway is ignored.
- Phone (apps/remote): a Capture tab beside the controls when the phone is paired. The person types, or presses Speak when the
  browser offers on-device speech (`processLocally`, checked with `SpeechRecognition.available`); speech that might go to a
  provider is never used, and the source tag says which ("Speech: on this phone" or "Typing (your keyboard's mic works too)").
  What Mini understood shows as chips: Heard (only when speech was unsure and offered alternatives), Where (a Room, or "What is
  open on the Mac"), To ("A line in Notes", or "A draft question for the Agent" when the words say ask or compare), When (today,
  tomorrow, a weekday). An unsure chip is marked and must be settled before "Send to the Mac" wakes up; a line under the chips
  says where it will land and why ("Will land in Garden › Notes, because you said “garden”", or "“seeds” is in its recent items").
- Room matching is local (`sayland.ts` `scoreRooms`): words against Room names (whole name 1, part of it by share) and the titles
  of each Room's recent items (0.1 a word, at most 0.3); a match is sure at 0.5 with a 0.25 lead. No network call is made.
- Queue: every capture is kept on the phone (`mini.remote.<session>.sayland`, at most 20, never dropping one still to land). The
  link tag says "offline: captures wait here"; each item reads Waiting, Sent, Waiting for <Room>, Landed, Held (with the Mac's
  reason) or Undone, with Undo and Clear. Waiting items go when the link is live; a Sent item not acknowledged in 30 s goes again
  and the Mac drops the repeat by id.
- A link (added 2026-12-24): a thought that is only an http(s) address is kept whole (up to 2,000 characters, no capital, no date, no
  Room guessed from its words). When the computer's Browser is installed the digest says `can: ["open"]`, and the phone offers
  "Open on your computer" first; pressing it sends `to: "browser"`, and the shell opens that address as a tab in the Browser, once,
  and says so. The shell refuses `to: "browser"` for anything but a web address. An older computer never says `can`, so there it
  stays a line in Notes.
- Wire: the only path is the existing relay link. The Mac publishes a small digest (`core.sayland` status item: Room names, the
  current Room, up to 30 recent-item words a Room, results of the last 12 captures; no words while the Mac is locked, private
  entries never). The phone sends a core `focus_app` command (`viewId: "sayland"`, `openIfClosed: false`), which the host already
  passes to the shell as `remote.command` without opening anything. No Rust changes.
- Mac (ui/shell `saylandStore.ts`): a capture for the Room that is open lands at once; one for another Room waits in an inbox and
  says so in a toast with "Go to <Room>", landing when that Room is entered. Landing uses the patch-cable call `cable.in` on the
  Room's Notes (a line appended; Notes refuses in a team workspace, a view-only note, Trash or a conflict, and the reason goes back
  to the phone) or the Agent (the text is put in the composer as a draft and never sent; no run starts). The pane glows for 2.4 s
  (`data-sayland`, outline, still under reduced motion), a toast offers Undo (`cable.undo`), and the result shows on the phone.
- Defaults taken: Notes unless ask or compare is said; the date lands as "(Fri, Dec 11)" after the line; a Room matched by recent
  words alone is unsure. Not built: widget, share sheet and lock-screen entries; the hub's Who chip (no contacts store); a Mac-side
  list of waiting lines beyond the toast; the "Say it, see it" chip code is shell-only, so the phone has its own small chip model.
  Not yet tried on a real phone against a running Mini.
- Code: apps/remote/src/sayland.ts (digest, understanding, chips, queue, wire), src/ui/speech.ts, src/ui/sayLandQueue.ts,
  src/ui/Capture.tsx, src/ui/Mobile.tsx (tab), src/model.ts and protocol.ts (digest from status items), the `.sl-*` rules in
  src/styles.css; ui/shell/src/state/sayland.ts (inbox, results, parse), saylandStore.ts, remoteSyncModel.ts and remoteSync.ts
  (publish, route), frame/Panes.tsx and frame/sayland.css (glow); Labs entry in state/labs.ts, labSignals.ts, settings search.
  Tests: apps/remote/test/sayland.test.ts, capture.test.tsx, ui.test.tsx; ui/shell/src/state/sayland.test.ts,
  saylandStore.ui.test.ts, remoteSync.test.ts, labs.ui.test.ts.

## Phone as a remote hand (`mobile.html#remote-hand`, core Labs `remotehand`, off by default)
- Switch: core lab `labs.remotehand` (signal `labRemoteHand`, Settings › Labs › Phone as a remote hand), off by default. It
  gates both ends: with it off the Mac publishes no hand status, so the phone shows no Hand tab, and a move or click that reaches
  the Mac anyway is ignored.
- Phone (apps/remote): a Hand tab beside the controls once paired. A pad turns the phone into a trackpad (drag moves, a short tap
  clicks, the moves are sent at most every 80 ms); keyboard: focus the pad, the arrows move (Shift further), Enter or Space
  clicks. Under the pad the Mac's answer to the phone's own last click: Clicked, Caret placed, or why it was refused. "Unpair this
  phone" takes the cursor away and forgets the pairing at once. The pad is inert while offline or while the Mac is locked.
- Mac (ui/shell): the person's own second cursor, in their colour (`--progress`, never a guest's violet), labelled with the
  phone ("Your phone · Android Chrome"), fading after 5 s still; aria-hidden. A refusal shows beside it and is announced.
- The rule, enforced in the shell and never on the phone: the remote hand can refuse an agent request but can never approve one,
  and never presses a control that sends, pays, deletes, allows, grants, signs or submits. Before a click is dispatched the shell
  finds what is under the point and runs the shared `handVerdict` (sdk/types/remoteHand.ts): it refuses every approval card verb
  but Don't allow, anything marked `data-mini-hand="refuse"`, danger controls, submits, file pickers, toggles, selects and
  sliders (they could widen a mode or a permission), links that leave Mini, nested pages, and any control whose name allows,
  approves, grants, sends, pays, deletes, signs, submits or the like. The phone reads "“Allow once” needs your hand on the Mac."
  Refuse, Don't allow and Cancel work. In an app frame the shell asks first (`hand.at` → `hand.target`) and presses only if
  its own check passes (`hand.press` with the target's signature); the frame's SDK checks again and presses nothing if the
  target changed; and the kit's ApprovalCard ignores every decision but deny while a remote press is being dispatched. The
  shell's own Trust card (frame/ApprovalCard.tsx, the review dialog) is marked too: the card carries `data-mini-approval` and
  each offer sits in a box that draws nothing (`.ac-verb`, `data-decision`), so Allow once, Allow for this task, Always for
  this… and Connect are refused and Don't allow / Don't connect are pressed even at high risk, where Don't allow is drawn as a
  danger button. Last, the shell's host client (api/client.ts) refuses, while a remote press is dispatched, every call that
  answers yes to the agent or widens what it may do (`decide` other than deny, leash accept, rules, trust lines, installs, MCP
  servers, model providers; `HandHeldError`). Something the hand does not recognise as a control (a div with a click handler)
  is still refused when its own short name says a risky verb or it is drawn as danger. While a press is dispatched
  `window.open` opens nothing, so a click never hands a link to another app. The window caption (close, zoom) is marked refuse,
  so the hand never reaches the OS.
- Wire: the existing relay link and pairing only. The phone sends a core `focus_app` (`viewId: "remotehand"`,
  `openIfClosed: false`); the Mac answers in its shell state as a `core.remotehand` status item. No new route, host op or
  Rust change; nothing leaves the device beyond what the paired link already carries. Only a phone paired at full scope
  can send core commands; the agent cannot send remote commands at all.
- Missing: the host rebuilds the Remote snapshot on each `focus_app`, so moves are throttled to 80 ms (a dedicated pointer op
  in the host would be smoother); a phone paired with selected apps only cannot use it; the Mac learns of an unpair from the
  phone's leave or the 5 s fade (the host already rejects the unpaired phone's commands); an unlabelled div with a click handler
  is not recognised as a control (it is refused only by its own words or a danger mark); the host-client guard and the
  `window.open` guard catch only what a click sets off at once (a handler that waits first is caught only by the verdict, which
  runs before any press); an app frame's own requests to open links are not held during a press; checkboxes (Notes to-dos) are refused on purpose; the Browser's web pages are refused (nested);
  the label is the phone's browser, not the pairing's device name; not yet tried on a real phone against a running Mini.
- Code: sdk/types/remoteHand.ts (target, verdict, signature, press, parsers), sdk/js/src/hand.ts (`listenHand`, wired in
  mini.ts), ui/kit/src/parts/approvalCard.tsx (the press guard), apps/remote/src/remotehand.ts and ui/Hand.tsx (pad, wire,
  digest), ui/Mobile.tsx (tab), model.ts, protocol.ts, styles.css; ui/shell/src/state/remoteHand.ts and remoteHandStore.ts,
  frame/RemoteHand.tsx and remoteHand.css, Frame.tsx (mount), WindowCaption.tsx (refuse mark), frame/ApprovalCard.tsx and
  approvalCard.css (the Trust card's marks), api/client.ts (`HandHeldError`), state/remoteSync.ts and
  remoteSyncModel.ts (wire), bridgeMsg.ts, labs.ts, labSignals.ts, settings search.ts; docs/CONTRACT.md "The remote hand".
- Tests: sdk/js/test/remoteHand.test.ts (the verdict on a kit-like approval card, pressAt never dispatching on Allow, the frame
  refusing a `hand.press` on Allow even with a matching signature), ui/shell/src/state/remoteHandStore.ui.test.ts (the real kit
  ApprovalCard in the shell: a remote click on Allow once never decides, Don't allow decides deny, every grant verb refused; in a
  frame no `hand.press` is ever sent for Allow once; locked, lab off, stale moves, the cursor), ui/kit approvalCard.test.tsx (the
  press guard), ui/shell/src/frame/remoteHandTrust.ui.test.ts (the shell's own Trust card in the review dialog: Allow once,
  Allow for this task, Always for this… and Connect refused, Don't allow and Don't connect pressed; the host client refusing
  every yes and every widening call during a remote press), apps/remote/test/remotehand.test.tsx and ui.test.tsx,
  remoteSync.test.ts, labs.ui.test.ts, popups.audit.test.ts.

## Pocket Mini: one-thumb ⌘K (`mobile.html#pocket-mini`, Labs `pocket`, Remote's own `labsPocket`, off by default)

CRITIQUE row 2/2/4 ("iOS AssistiveTouch, Material speed-dial FAB, Samsung Edge Panel"). The hub says to try it first inside the
Companion's own command bar, so it lives in Remote's phone view (apps/remote, `Mobile.tsx`), above or inside its command strip.

- Switch: Settings › Labs › Pocket Mini, which is Remote's own manifest setting `labsPocket` (`{kind:"app"}`, new `REMOTE_APP`
  constant in ui/shell/src/state/labs.ts), off by default. Remote reads it live: inside Mini from `mini.on("settings")`, on a paired
  phone from Remote's own entry in the snapshot (`readSettings` in src/ui/state.ts).
- Where: the phone remote (a paired phone, or Remote at phone width inside Mini). One ⌘K button sits under the thumb, floating just
  above the command strip on the thumb's side. Pressing it fans out, on an arc the thumb already sweeps, up to three commands and
  then "Search <app>", always the last stop. The search stop opens a bottom sheet listing every command the bar offers for that app
  with a search field that takes the keyboard (Enter runs the first match).
- Which commands (src/pocket.ts `pocketCommands`): only the ones the Touch Bar already offers for the app Remote follows, in this
  order: the person's pins for that app, the app's shown top-bar actions, one-tap actions, actions that need input, then the app's
  hidden top-bar actions. A top-bar action that runs the same action with the same input as an earlier row is left out. Every
  press goes through the bar's own `launch`, so a form opens first where input is needed and a destructive, external or
  "confirm" action asks once first, exactly as on the bar; the feedback keys (`tb:<id>`, `act:<id>`) are the bar's, so the
  spinner and check are shared. No new actions, nothing new sent, nothing new for the Agent.
- The fan follows the pane: it reads `ctl.target.app`, which already follows the desktop's active app, then its focused view (the
  top view of a stack, the focused pane of a split), or the app the person pinned Remote to. If that app changes while the fan or
  the sheet is open, they close (rather than change under the thumb) and a screen-reader line says so.
- Hands and dock: two small toggles at the top of the open fan. "Left hand" mirrors the arc and moves the button to the left;
  "Dock to bar" puts the button inside the command strip at the thumb's end, so it covers nothing. Both are kept on this device
  only (`localStorage` `mini.remote.pocket`), like the strip-mode choice.
- Back: while the fan or its sheet is open, one history entry stands for it, so the browser's or the system's back closes it first
  (on Android, the system back; on iOS, the browser's own back). Closing it another way takes that entry off. No edge swipes.
- Keyboard and screen reader: the button names the app ("Commands for Notes") and carries `aria-expanded`/`aria-controls`; the
  fan is a named group (a `fieldset`) of buttons with roving focus, landing on the first stop; each stop has a description of what
  pressing it does ("Runs at once", "Asks once before it runs", "Asks for details first", "Every command for Notes, 2 more").
  Arrow keys move round the arc the way it bends (Up and Right towards search for a right thumb, mirrored for a left one), wrap
  at the ends, Home and End jump; Escape closes and returns focus to the button. Reduced motion drops the fan's animation.
- Defaults taken: three commands plus search (four stops, as in the hub); arc radius 168 px from 168° to 100°; a right thumb,
  floating, until the person changes it.
- The shell at phone widths, since built as its own core lab (`phoneshell`, see "The shell at phone widths" below): the run
  path was lifted out of `Palette.tsx` into `frame/paneRun.ts`, and the shell now has its own fan of the focused pane's
  commands, which runs through it. This Remote fan is unchanged and still follows the desktop from the phone.
  Not built here: a native host (Companion app) placement above the home indicator and Android three-button navigation. Not
  looked at on a real phone or in a running Mini. (Ranking by use and the run's Pause/Stop on the fan came in the follow-up
  below.)
- Follow-up, ranking by use (src/pocket.ts `rankCommands`, `recordPocketUse`, `normalizePocketUse`; src/ui/pocketUse.ts): pins
  always lead, in the person's order; after them the fan's stops (and the search sheet's rows) go by how often this person
  pressed each command for that app from the fan, its search sheet or the bar's own buttons, most first, ties and uncounted
  ones in the order above, so with no counts nothing moves. Counted only while `labsPocket` is on, on this device only
  (`localStorage` `mini.remote.pocket.use`): per app, the bar's own key (`tb:<id>`, `act:<id>`) and a number, nothing else (no
  inputs, no times; anything else in storage is dropped when read). Capped: 24 apps, 48 commands per app, a count of 500 (at the
  top every count for that app halves, so the order holds and old habits fade); past a cap the least used goes. "Forget what I
  use" at the foot of the search sheet clears every count, says so to a screen reader, and the fan is back in its usual order.
  Use never promotes into the first place a command that asks first (destructive, external, or the app's own confirm) or whose
  action the app didn't describe: if use alone would put one there, the most used of the others (or the one that was first
  anyway) takes it; a pin the person put first stays first. Every command keeps its own ask wherever it lands, through the bar's
  `launch` as before.
- Follow-up, the run's Pause and Stop on the fan (`runStops`, `runStopKey`, `arcRadius`): while a run is live for the followed
  app (the same `liveStatus(...).run` the strip reads), the fan's first stops are "Pause run" and "Stop run", calling the strip's
  own `pauseRun`/`stopRun` with its feedback keys (`run:<id>:pause`, `run:<id>:stop`), so the spinner and check are shared. The
  strip's Stop is one press with no confirm step, so the fan's is too (the hub mock's "asks once before stopping" was not
  added, to keep exactly the strip's rule). They only narrow: once the run is paused the fan offers Stop alone, since the strip's
  Pause turns into Resume and the fan never resumes or approves; the strip keeps its own controls. With run stops the fan has
  five stops (two commands beside Pause and Stop, three beside Stop alone, then search), and the arc widens to 254 px so each
  stop still rises a pill's height above the last and the short run pills stay on a 390 px screen. They are stops like the
  others: roving focus, arrow keys, a description ("Pauses the agent's run. Runs at once; Resume stays on the bar"), reduced
  motion drops their animation. Run stops are not counted towards the order. If the run ends while the fan is open its stops
  go and the keyboard stays on a stop.
  Tests: apps/remote/test/pocket.test.ts (ranking, the destructive rule, counts and caps, run stops, the wider arc) and
  test/pocket.ui.test.tsx (order from fan, sheet and bar presses, nothing counted with the switch off, the forget control, a
  destructive action held back and still asking, Pause and Stop by press and keyboard, no Resume when paused, the run ending).
- Code: apps/remote/src/pocket.ts (commands, fan, arc points, arrow keys, search match, prefs), src/ui/Pocket.tsx (`Pocket`,
  `PocketSheet`, `usePocketPrefs`, `useBackCloses`), src/ui/Mobile.tsx (placement in the strip), the `.pocket*` rules in
  src/styles.css, src/ui/state.ts (`labsPocket`), manifest.json; ui/shell/src/state/labs.ts, pages/settings/search.ts.
  Tests: apps/remote/test/pocket.test.ts, test/pocket.ui.test.tsx, test/model.test.ts (manifest settings),
  ui/shell/src/state/labs.ui.test.ts.

## The night crew (`frontier.html#night-crew`; CRITIQUE row 2/3/3: Devin, Cursor background agents, Manus, Copilot agent)
- Switch: Settings › Labs › The night crew. It lives entirely in the Agent, so the switch is the Agent's own setting
  `labsNightCrew` (manifest, `core/settings.ts`), off by default; no core signal. With it on, the Agent's palette offers
  "Open the night crew" (view `nightcrew`); with it off that view only says how to turn it on.
- Three named colleagues with roles: Wren (researcher, reads anything the Agent may read), Tally (bookkeeper, reads sheets,
  files and notes), Ode (scribe, reads notes and files, writes the draft on its card). A board of cards kept on this device
  (the Agent's own store, key `nightcrew:board`): Queue, Working, Done, Needs you. Tasks go to whoever their words suggest
  (the hub's rule) or to the one picked; a queued card can be moved to someone else. Each colleague can be put on or off duty.
- The budget is one number for the night in tokens (the unit each run already counts and limits, `Run.tokens` and
  `tokenBudget`), never money, split evenly between those on duty and shown as a meter per colleague. Each card's run gets its
  colleague's remaining share as its `tokenBudget`, on a platform without `askBudget`, so the loop itself stops it at the
  budget (`reason: "budget"`); the card then says "Stopped at a checkpoint: …'s share of … tokens ran out on this card", keeps
  what it had, and the rest of that colleague's cards wait with "Not started: … share is used". Capped cards go again next night.
- Nothing runs until the person presses Run the night; there is no timer that starts work (the only interval is a heartbeat
  that marks a running night as alive). Stop the night aborts one signal shared by every colleague's run: all stop at once
  and their cards go back to the queue. A night whose view closed is found later (no heartbeat for 90 s) and its working
  cards go back to the queue, saying so; nothing restarts by itself. A second window sees the night running and only looks.
- Never more than the person already allows (`core/nightcrew.ts`): each run's mode is `stricterMode(person's mode, "read")`;
  its actions are the read-only ones (`sideEffect: "none"`) of its role that the person's rules neither deny nor hold; the
  person's deny and ask rules go with it (an allow is dropped, it could only matter for a write); memory is off for its
  runs (neither used nor kept); no plan, worktree or research steps. Its platform lists and invokes only those actions and has no `ask`,
  `askBudget`, mail, work, background commands or worktrees; a request for a yes that reached the host anyway is withdrawn at
  once and read as a no. A `beforeToolCall` hook (hooks only tighten, core/gate.ts) lets through its own reads and the loop's
  checklist, and denies everything else (writes, sends, deletes, hand-offs, sub-agents, questions to the person).
- Anything that needs a yes is not done: a denied call, a withdrawn request or a "Question:" line in the colleague's reply
  becomes a question card in Needs you; Ode's finished drafts add a "Read the draft" card ("Nothing was sent; sending it is
  yours"). The standup on the right: "Overnight: N done, M need you", tokens used of the budget, how the night ended if it
  did not run to the end, Needs you first (questions, then drafts, then stopped tasks), then one line per colleague. Each
  card's chat opens beside the board. Nothing is sent, posted or messaged.
- Run path: the engine's `runTurn` with the Agent view's own platform and `runOptions()` for a new run (the same path as
  Playbooks and the chat Schedules), narrowed by `crewRunOptions`, `crewPlatform` and `crewHooks`; each card runs in a chat of
  its own (`Controller.nightCrewHost`). The colleagues work side by side, each through its own cards in order.
- Missing: lending a pane to the crew (agents write to no pane at all, so "never a pane you did not lend them" holds by
  having nothing to lend yet); writes the person already allows without asking (Tally's own sheet tab, Ode's notes) are left
  out on purpose; a headless `mini serve` night; a night that goes on with the Agent view closed; a model-written standup;
  cards moved by drag; the Commons board shared with people. Not yet looked at in a running Mini with a real model.
- Code: apps/agent/src/core/nightcrew.ts (crew, board, narrowing, `runNight`, standup), ui/nightCrewDesk.ts (load, save,
  run, Stop, heartbeat), ui/NightCrew.tsx and the `.nc-*` rules in ui/agent.css, the `nightcrew` view in main.tsx and
  manifest.json, `nightCrewHost` in ui/controller.ts, the palette entry in ui/CommandPalette.tsx; Labs entry in
  ui/shell/src/state/labs.ts and search words in pages/settings/search.ts. Tests: apps/agent/test/nightcrew.test.ts (the
  model and the night through the real loop), test/nightcrew-ui.test.tsx (the view, Stop, the palette, the controller's
  host), ui/shell/src/state/labs.ui.test.ts.

## Chrome on demand (`shell.html#chrome-on-demand`; CRITIQUE row 2/2/2: Arc and Safari compact modes, Chrome's full-screen reveal)
- Switch: Settings › Labs › Chrome on demand (`labs.chromeond`, signal `labChromeOnDemand`), off by default. Once parked because
  Snap Layouts needs the maximize button and people who cannot hover lost the chrome; this build keeps the window's buttons and
  gives four ways back that need no hover.
- Pace, per pane: a pane's View options › "Band steps aside…" offers Never, After 8 s, After 20 s, After 1 min, and the command bar
  has "Band steps aside in this pane: …" for the focused pane. Every pane starts at Never. The choice is kept by layout item id
  in this device's localStorage (`mini.chromeond.v1`, at most 200 panes, oldest dropped); setting a pane says so once in a toast.
- When: one second of typing or reading in the focused pane at a time; a stretch of work keeps going across pauses up to 5 s for
  typing and 15 s for reading (a reader pauses to read), and once it is as long as the pane's pace the band settles. Only the
  focused pane counts: focus carries the rule, a new pane starts from nothing, and focus moving to a pane set to Never brings the
  band back. Activity comes from the shell's own pages (keys in a pane's field, paging keys, the wheel and a finger over a
  pane, never a page scrolling itself; the sidebar and the palette never count) and from app frames: while the lab is on the shell sends `shell.chrome {watch: true}` (and with
  every frame's `init`), and the SDK runtime (`installChromeWatch`, sdk/js/src/shellKeys.ts) answers `shell.busy {act}` with only
  `type` or `read`, at most once a second each, plus `f6` or `alt` for the ways back pressed in the frame. No key, character,
  position or page content leaves the frame; every listener is passive, so the app keeps every key and scroll. With the lab off
  a frame has no listener and nothing is sent. Nothing leaves the device.
- The seam: the shell carries `data-chrome="seam"`; the band box shrinks to an 8 px drag strip, its controls are transparent and
  take no pointer, and the stage moves up into the room (resume strip and docked band too). The band stays in the document and
  in the accessibility tree (no `display: none`, `visibility: hidden`, `aria-hidden` or `inert`), and keyboard focus reaching it
  brings it back. A grip hangs from the middle of the seam ("Show the top bar", F6 and Alt as its shortcuts), taller and wider
  on touch (`--hit-sm`).
- The window's buttons: macOS draws its traffic lights itself; with no sidebar under them (rail or hidden) a tab of the shell's
  plane stands behind them in the corner. Windows (frameless): the shell's caption buttons move to a corner tab at the right, at
  32 px high, still the same elements, so maximize keeps its place. Linux: the window manager's title bar is outside the window
  and untouched.
- Ways back: the grip (press, or a swipe down of 14 px on it), F6 (the shell's or forwarded by a frame; it also puts focus on the
  band's first control), a tap of Alt on Windows and Linux (down and up within 500 ms with no other key; held Alt stays the app's),
  the pointer within 6 px of the top edge (not over the corner tab), focus reaching the band, and "Show the top bar" in the
  command bar. By itself: when the island has something to say (a request, an activity, a live microphone, Voice), when the layout
  editor is on, when the lab goes off; no stepping aside while any of those holds, under a skin or the launcher strip, or where a
  theme's frame draws its own chrome.
- Reduced motion: the grip does not slide in and the band does not fade; it is a seam at once and back at once.
- Missing: pages drawn natively by the Browser (its web views, outside the SDK frame) do not report reading, so a Browser pane counts
  its own bar and Reader but not scrolling a page; the macOS tab covers about 80 by 40 px of the stage's corner when the sidebar is
  hidden; the Alt tap is not offered on macOS (⌥ is Option there); no live announcement when the band steps aside or returns (the
  band never leaves the tree, so a screen reader sees no change). Not yet looked at in a running desktop window on each platform.
- Code: ui/shell/src/state/chromeOnDemandModel.ts (pace, runs, prefs), state/chromeOnDemand.ts (store, `wireChromeOnDemand` in
  Frame), frame/ChromeSeam.tsx and frame/chromeOnDemand.css (seam, grip, tabs, ways back, `shell.busy`), frame/ChromeMenu.tsx (View
  options rows), frame/chromeCommands.ts (palette), Frame.tsx (`data-chrome`), AppFrame.tsx (`shell.chrome` with `init`),
  ViewActions.tsx; state/bridgeMsg.ts (`shell.busy`); sdk/types/shellKeys.ts (`ChromeAct`, `chromeActOfKey`), sdk/types/index.ts,
  sdk/js/src/shellKeys.ts and mini.ts. Labs entry in state/labs.ts, signal in state/labSignals.ts, search words in
  pages/settings/search.ts. Tests: state/chromeOnDemandModel.test.ts, frame/ChromeSeam.ui.test.ts, state/bridgeMsg.test.ts,
  frame/bridgeTypes.test.ts, state/labs.ui.test.ts, sdk/js/test/shellKeys.test.ts.

## Circle it: ink commands (`mobile.html`, "Ink commands"; core Labs `circleit`, off by default)
- Switch: core lab `labs.circleit` (signal `labCircleIt`, Settings › Labs › Circle it), off by default. Arrows and scribbles
  build on Patch cables (`alsoNeeds: "cables"`); with cables off Settings says "Arrows and scribbles need Patch cables on too,
  which is off; the rest works.", and loops and strikes still work.
- What it does: a pen stroke is read as a command on the structure under it, never as drawing. A loop around a paragraph or list
  item in Notes asks "Pick this paragraph?"; a strike through one asks "Cut this list item?"; an arrow that starts on a Notes
  block and ends on another pane asks "Plug “…” into Agent?" (a live Patch cable from Notes' Selected text to that pane's input,
  with the block carried across once); a scribble back and forth across a seam asks "Unplug this cable?". Nothing acts before
  Do it; Not that, Escape or OK leaves everything as it was. A cut, a plug and an unplug each offer Undo (uncut, unplug and
  take the crossing back, plug back in). A stroke Mini cannot read says "Not read as a command" for a moment and changes nothing.
- The classifier (ui/shell/src/state/circleit.ts) is small, deterministic and on the device. It checks the start and the end
  first (which pane, which seam), then the shape: a stroke that ends on another pane is always an arrow, however flat; a scribble
  turns along the seam axis at least three times while crossing it; a loop closes near its start, winds at least 1.6π and
  encloses at least 40% of its box; a strike is flat and wide within one pane; anything else is nothing.
- Pen only: the SDK (sdk/js/src/ink.ts) listens only while the shell has sent `ink.watch {on: true}`, only for trusted
  `pointerType: "pen"` presses with the main button, and never on a control (buttons, links, fields other than a textarea,
  roles, `data-ink="off"`); it forwards points only, batched, as `ink.stroke`. A short pen tap on a field still places the caret.
  Mouse and touch are never read. The shell's own window has the same rule (frame/CircleIt.tsx).
- Without a pen: the command bar offers "Pick the paragraph at the cursor" and "Cut the paragraph at the cursor" while a Notes
  pane is focused, which ask the same question with the same Do it. Each prompt names its typed twin.
- The prompt: a non-modal dialog (role dialog, labelled and described), announced (assertive while it asks), keyboard focus on
  Do it while it asks and on Undo after, Escape is Not that, focus goes back to the pane after. Reduced motion and forced
  colors handled; the trace is aria-hidden.
- Notes (apps/notes/src/ink.ts, inkView.ts): blocks mirror the preview's markdown blocks (paragraph, item, heading, code, table,
  quote, rule), found by point in the preview (`data-block-line`) or the editor (line bands), or at the cursor. A cut goes
  through the same path as typing, refuses on a view-only note, in Trash or during a conflict, and refuses when the block changed
  since it was read; uncut puts it back only in the same note.
- Wire: `ink.watch` and `ink.stroke` (sdk/types), and the shell-only commands `ink.at`, `ink.pick`, `ink.cut`, `ink.uncut`
  (docs/CONTRACT.md "Ink commands"). No Rust change, no host op. Nothing leaves the device; nothing widens what an app or the
  Agent may do; a cable plugged by an arrow is the same as one plugged by the ports and keeps every cable rule.
- Missing: not yet tried with a real pen against a running Mini, and pen behaviour per engine is unverified (WebKit's stylus
  scrolling, Chromium's pen text selection); the tap-through caret uses `caretPositionFromPoint` where it exists; blocks in
  Notes and the Editor only (see the follow-up below; other apps' structure is not read); the Browser takes no input, so an
  arrow into it only says so; pages the Browser draws natively sit above the trace; no palm rejection beyond pen-only. (Asking
  the Agent about a block, ⌘Z and a cable that follows its block were closed by the follow-up below.)
- Code: sdk/types/ink.ts (messages, parser, control selector), sdk/types/index.ts, sdk/js/src/ink.ts and mini.ts;
  apps/notes/src/ink.ts, inkView.ts, markdown.tsx (`data-block-line`), App.tsx (handlers); ui/shell/src/state/circleit.ts
  (classifier), circleitStore.ts (prompt, proposals, `wireCircleIt`), frame/CircleIt.tsx and circleIt.css, circleItCommands.ts,
  commands.ts, Frame.tsx, AppFrame.tsx (`ink.watch` at init), state/bridgeMsg.ts, labs.ts (`alsoNeedsFor`), labSignals.ts,
  pages/settings/Labs.tsx, pages/settings/search.ts.
- Tests: sdk/js/test/ink.test.ts; apps/notes/test/ink.test.ts and ink.ui.test.tsx; ui/shell/src/state/circleit.test.ts,
  circleitStore.ui.test.ts, frame/CircleIt.ui.test.ts, state/labs.ui.test.ts, frame/bridgeTypes.test.ts.
- Follow-up (the gaps above, same switch, still off by default):
  - Ask the Agent: a loop's prompt offers "Ask the Agent about this". On that press only, the shell reads the block
    (`ink.pick {select: false}`) and opens the Agent with `view.params {prefill, source: "ink"}`: "About this, from my note:"
    and the block quoted line by line (at most 4000 characters), as the person's own draft. The Agent treats `"ink"` like
    `"cable"` and `"customs"`: a draft only, never sent, whatever the hand-off says (apps/agent/src/core/launch.ts
    `DRAFT_ONLY`). Nothing is picked or selected by asking.
  - Undo after: a cut, plug or unplug's Undo stays offered for 30 s (`UNDO_KEEP_MS`) after its prompt closes or another
    prompt takes its place: a small Undo where the prompt was (never takes the keyboard), "Undo the last pen command" in the
    command bar, and ⌘Z (Ctrl+Z) in the shell's own window while the focus is not in a text field, editable area or an app's
    frame. Not while another question is up (it is answered first). Turning the lab off forgets it.
  - Following cable: an arrow now plugs a Patch cable from the paragraph itself (output port `"block"`, which only an arrow
    plugs and which is drawn from the pane's Selected text port). Notes follows the paragraph through each edit
    (`ink.follow`, `ink.follow.read`, read only; one edited stretch per edit, so text moving above it and words changing in
    it are both followed); the shell looks every 2 s while the cable is live, carries a change once two looks agree, and
    first takes back what the cable carried last, so the Agent's draft (or the note's line) holds the paragraph as it is now.
    A deleted paragraph unplugs its cable. All JS (shell + Notes), no Rust; every cable rule (rate gate, hold, view-only,
    never sent) holds.
  - The Editor: loops and strikes (and their typed twins, and Ask the Agent) work on the Editor's paragraphs (runs of lines
    up to an empty line; a single one is a "line"), through CodeMirror's own hit-test (`posAtCoords`); a cut is one CodeMirror
    change, so the Editor's own ⌘Z undoes it too. Arrows still start in Notes only.
  - Code: ui/shell/src/state/circleitStore.ts (alt press, kept Undo, `inkUndoKey`, `INK_BLOCK_APPS`, block cable),
    frame/CircleIt.tsx and circleIt.css (`.ink-alt`, `.ink-undo`), frame/circleItCommands.ts (`circleit.undo`),
    state/cables.ts (`"block"`, `portAnchor`), state/cablesStore.ts (`carryBlock`, `pollBlocks`), frame/CableLayer.tsx;
    apps/notes/src/ink.ts (`followRange`, `blockForRange`), inkView.ts (`follow`, `read`, `track`), App.tsx;
    apps/editor/src/ink.ts (new), App.tsx; apps/agent/src/core/launch.ts.
  - Tests: ui/shell/src/state/circleitStore.ui.test.ts, frame/CircleIt.ui.test.ts, state/cables.test.ts;
    apps/notes/test/ink.test.ts and ink.ui.test.tsx; apps/editor/test/ink.test.ts; apps/agent/test/launch.test.ts.
  - Still missing: ⌘Z while the focus is inside an app's frame is that app's own (frames do not forward ⌘Z), so after the
    prompt closes and focus goes back to the pane, the small Undo or the command bar is the way; the small Undo sits under
    pages the Browser draws natively; an arrow from the Editor (a following cable from a file) is not offered; a following
    cable whose take-back fails because the person edited the draft adds the new words after it rather than replacing; two
    separate edits that reach Notes as one change (a sync from elsewhere) are followed as one stretch, which can lose the
    paragraph; still untried with a real pen against a running Mini.

## Baton (`moonshots.html`, the grounded set: one writer per pane with agent edits held and rebased; core Labs `baton`, off by default)

While the person types in a note they hold the pen. An edit the Agent makes to that same note is held beside it instead of
landing under their cursor; a marker says how many wait; when they stop typing for a moment (1.5 s) or press the marker, the held
edits are rebased onto what they wrote since. Edits that still fit are listed to Take one at a time or Take all; edits that touch
lines they changed are shown as clashes with both versions ("Yours" and "The Agent's", Keep mine or Use the Agent's), never merged
on their own. One Undo puts back the last take. "Hand to the Agent" is an explicit press: the Agent's edits then go straight into
the open note; the person's first keystroke takes the pen back.

- Where it lives: Notes only, for notes on this device (a personal workspace). A team note already settles a second writer through
  the room's conflict notice. The Editor is left out: an agent's file change already arrives as a proposed diff that is approved in
  the Agent (review.ts), and edits made outside the Editor reach it as "changed on disk" with no way to tell the Agent from a
  terminal, so there is nothing to hold cleanly.
- How the pane knows it was the Agent: the Notes worker stamps a note `editedBy: "agent"` when `notes.update.v1` (or a revision
  restore) is called with `ctx.actor` of kind `agent` or `external`, and drops the stamp for anyone else's write. The open pane
  follows `storage.changed` for that note's key (and checks again when the window gets focus), reads the note with `mini.kv.get`,
  and acts only on a stamped text it has not seen. Its own saves and other writers' are left as before.
- Held, not applied: the person's text is saved back over the Agent's at once, so the note is theirs; the worker always keeps an
  agent's text in History when anyone else writes over it (it skips the usual one-revision-per-burst gap), so an edit that was
  held and never taken is not lost, even if the pane closes. The held list (at most 40 per note) is also kept on this device
  beside the note (see the follow-up below).
- Rebase: line-based. Each Agent write is diffed against the text it was most likely made on (of the pane's last save and the
  Agent's own last write here, the one it differs from least), giving hunks; each hunk is laid onto the person's latest text by
  diffing that same base against it. A hunk whose lines the person left alone is clean and placed where those lines are now; one
  that shares a line with the person's change, or inserts at either edge of it, is a clash; one the note already says is dropped
  quietly. Taking applies through the same path as typing, so it saves like any edit.
- What it never does: nothing the Agent could not already do becomes possible (it already writes notes through
  `notes.update.v1`); Baton only holds and orders its edits. Nothing is sent anywhere: the shell only tells Notes frames the
  switch, as the command `baton.state { on }` (with `init` while the lab is on, and to every Notes frame when it changes).
- Missing: the Agent is not told that its edit is being held (it sees the note as the person left it); no Editor support (see
  above). Not yet tried in a running desktop window with a live Agent run. (The word-level review, the kept list and the History
  label were added in the follow-up below.)
- Code: apps/notes/src/baton.ts (diff, rebase, take, the baton's state, words), batonLab.ts (the switch, listened for from
  main.tsx before the first render), BatonPanel.tsx (the strip and the review), App.tsx (holding, the revert save, the pause, the
  presses), styles.css; core.ts (`editedBy`, `byAgent`, `stampWriter`) and worker.ts (the stamp and the kept revision). Shell:
  ui/shell/src/state/baton.ts (`wireBaton` in Frame.tsx, `postBatonTo` in AppFrame.tsx), Labs entry in state/labs.ts, signal in
  state/labSignals.ts, search words in pages/settings/search.ts. Tests: apps/notes/test/baton.test.ts, baton.ui.test.tsx,
  ui/shell/src/state/baton.test.ts, state/labs.ui.test.ts.

### Baton follow-up: word by word, a list that survives a reload, and History says "held"

Same switch (`labs.baton`), still off by default; the Agent may do nothing new, and nothing is sent anywhere.

- Word by word: when a held edit shares lines with the person's change, the stretch is laid together line by line with a word
  diff (`mergeLine`/`mergeLines` in sdk/types/textMerge.ts: words, the spaces between them and each mark are the units; an LCS diff of each
  side against the line as it was, insertions and deletions slid right so the same change seen from two texts sits in one
  place). Two changes to different words merge; the same change made by both counts once. It stays a clash, with both versions,
  when both changed the same words, when one added words right beside the other's change, when both added the same words in two
  places, or when either added or removed a line in that stretch. A merged edit is listed as one that fits, shown as "Yours" and
  "Together" with "You and the Agent changed different words here, so both are kept.", and is taken only on a press (Take, or
  Take all). So two Agent edits to different words of one line now take one after the other, and an Agent edit to words the
  person did not touch on a line they changed fits. No model: the same texts always give the same answer.
- Kept with the note: the held list is written to Notes' own storage on this device, one key per note (`held:<noteId>`, each
  text stored once, at most 40 edits and 512 KB, the oldest left out first), only by the open pane and only for notes in a
  personal workspace. It is removed once nothing waits (every edit taken, dropped, or already in the note), and the worker
  removes it when the note is deleted for good. Opening the note, or turning the lab on, reads it back (an Agent write held
  while it is read joins it); the pane writes nothing for a note until it has read that note's list, so it never overwrites
  it. The Agent's last write is kept with it, so the next one is measured from the right text after a reload. No action reads
  or writes the key, so the Agent never sees it. Leaving a note or turning the lab off now says the edits wait with that note.
- History: a version whose text is an Agent's write with an edit still held ends its summary with "held, from the Agent"
  (`HELD_FROM_AGENT`, `revisionTimeline`'s optional held texts in core.ts; the RewindScrubber's summary line is the place for
  it). Once taken or dropped it is a plain version again.
- Left: the Agent is still not told its edit is held (out of scope); an Agent write overwritten by a second Agent write within
  the History gap has no version of its own, so it carries no label; a change that adds or removes lines beside the person's
  change is still reviewed by lines.
- Code: apps/notes/src/baton.ts (`diffHunks`, `wordsOf`, `mergeLine`, `mergeLines`, `packHeld`, `unpackHeld`, `heldKey`,
  `heldTexts`), App.tsx (`batonKeep`, `batonActs.load`, the History label), BatonPanel.tsx, styles.css, core.ts
  (`revisionTimeline`), worker.ts (`forgetHeld`); Labs sentence in ui/shell/src/state/labs.ts. Tests: apps/notes/test/baton.test.ts,
  baton.ui.test.tsx.

## Tab for the desk (`moonshots.html`, the grounded set: "Tab for the desk, finish what you just did across apps")
- Switch: Settings › Labs › Tab for the desk (`labs.desktab`), off by default. Core, because the move it repeats can cross apps
  (a page in one pane, a line in Notes) and only the shell sees both.
- When the person has just done the same move twice, Mini shows the third as a faint ghost (dashed, italic, half-tone) at the foot
  of the pane it would land in: "Tab for the desk", the step in words with the value that moves on ("Add a line with “Row 5”",
  "Open ex.com/issues/43 in Browser"), "Tab to finish, Esc to ignore", Finish and Ignore buttons, and "One move, then it stops.
  It repeats only what you did, and never sends, deletes, posts or approves." Tab does exactly one move, visibly ("Done: …" stands
  where the ghost was for 2.5 s before the next ghost may appear), and stops. A held Tab does nothing more: a key repeat is
  ignored and Tab must come up before it counts again, so each move is its own press. Esc ignores that move for good (a new move
  is offered again). Keys are taken only while a ghost shows, without modifiers, and never while the command bar, a dialog or a
  text field has the keyboard; when the keyboard is in a pane (the app keeps its keys) the hint says to use the buttons, and the
  command bar lists "Finish the repeated move" and "Ignore the repeated move".
- What a move is: the shortest run of 1 to 3 steps that the last steps show twice in a row, the same apps' same actions with the
  same fields and pages in the same Browser pane, the second time within 5 minutes and both within 15. A value is carried on only
  the way the person carried it, by local rules and no model: the same again; a number by the same step; a day (YYYY-MM-DD) by the
  same number of days; the one number inside a text or an address (`Row 9`, `Row 10`; `/issues/41`, `/issues/42`; `?page=2`),
  leading zeros kept; a letter (a, b, c / A, B, C, same case, same step, never past z) or a weekday (Mon, Tue / Monday, Tuesday,
  written the same way, round the week), alone or as the one word that changed in a text (`Part A`, `Part B`; `Standup Mon`,
  `Standup Tue`); or the next row of a list the shell already shows (an app's sidebar rows, by address or title, never a
  private or redacted row), and nothing past its end. Anything else, or a move where nothing moved on, is not offered.
- Where it learns from: the shell's own record, not a recorder of its own. Recipes by doing's hook for actions run from the
  command bar (`noteRecdoAction`) now hands every action to taps (`tapActionsSeen`), and its desk watcher (which pages opened in
  which Browser pane) is now a factory (`createDeskWatch`) that both use; both are the same `RecEvent`s, so a password, card or
  code field, a private tab or view and an address's sign-in part never reach it (a step that held a secret, or that did not run,
  breaks the move). Only `ok` runs count. The log is the last 12 steps, in memory only: gone with the window, forgotten when the
  lab goes off, when Mini locks and while presenting; nothing is written to storage. No pop-out windows.
- Never suggested (state/deskTab.ts `refusal`, checked when the move is found and again just before each step runs): an action
  whose side effect is `external` or `destructive`, or whose id or title says send, mail, message, reply, forward, share, post,
  publish, comment, delete, remove, trash, clear, archive, approve, allow, grant, accept, confirm, sign, submit, pay, buy, order,
  subscribe, invite, merge, deploy, install and the like; a page whose path or query reads like one of those, or that is not
  http(s). A move with any such step is not offered at all.
- Doing it: an action goes through the host's ordinary action path (`api.invoke`), so rules and approvals apply; one that waits for
  approval stops the move there with a Review toast. A page opens in the same Browser pane through the shell's own open path
  (`openView` with that pane as `instance` and `{url}`), the way the palette's links do. "In panes you already used": a page
  needs its Browser pane still on the desk and not private, an action needs a pane of its app on the desk.
- Over a native page (a Browser web view) the ghost is a small liftable box (`desk-tab` in `LIFTABLE_REASONS`, `.desktab` in
  `OVERLAY_BOX_SELECTOR`) and holds occlusion by Living seams' at-rest rule: only where the desktop lifts the shell over live
  pages (macOS), never while something that needs pictures holds, so a page is never frozen into a picture for as long as a ghost
  shows.
- Missing: copy and paste between panes (the shell sees only that a crossing happened, never what, so "copy a row's value, paste
  it into the next line" works only when both halves are app actions run from the command bar or the top bar); actions done
  inside an app's own screen (the same gap as Recipes by doing); on Windows and Linux a ghost over a native page sits under the
  page (use the command bar). Top-bar steps, letters and weekdays, and Undo came in the follow-up below. Seen in a
  running Mini (`tools/e2e/labs-round15-b.e2e.mjs`, headless Chrome): off leaves no ghost and no command bar rows; the ghost
  after the same save twice; Tab staying with an app frame and with the ghost's own buttons; one Tab, one move, a held Tab no
  more; Esc ignoring; a reload forgetting the log; off taking a standing ghost away. Not live: a move that waits for approval,
  the lab going off or Mini locking mid-run, a pop-out window (unit tests only), and the lift over a native page (headless
  Chrome has no native web view). Notes' open pane lists the new note only when its frame next takes the focus.
- Code: ui/shell/src/state/deskTab.ts (pure model), state/deskTabStore.ts (log, taps, the press, `wireDeskTab` in Frame.tsx),
  frame/DeskTab.tsx + deskTab.css (the ghost, mounted in FrameOverlays.tsx), frame/deskTabCommands.ts (command bar rows,
  registered in commands.ts); `tapActionsSeen` and `createDeskWatch` in state/recdoStore.ts; Labs entry in state/labs.ts, signal
  in state/labSignals.ts, search words in pages/settings/search.ts. Tests: state/deskTab.test.ts, frame/deskTab.ui.test.ts,
  state/labs.ui.test.ts, frame/popups.audit.test.ts (the ghost registered), and the Recipes by doing tests unchanged.

### Tab for the desk, the follow-up: top-bar steps, letters and weekdays, Undo
- Same switch (`labs.desktab`), still off by default; nothing new is stored, sent or widened.
- Top-bar action buttons are steps. A press of the focused app's strip (`pressTopbarAction`, state/topbarActions.ts) is handed,
  with its input and result, to the same taps the command bar feeds (`noteTopbarAction` in state/recdoStore.ts, only while the
  lab is on), named as the app's own action, so a move can mix a command-bar run and a top-bar press, and Tab repeats it through
  the ordinary action path. A press that went through the strip's confirm step (a declared `confirm`, or a destructive or external
  action) is never repeated without that step: it breaks the move. A recipe recording keeps to the command bar, as before.
- Letters and weekdays are sequences (`nextWord` in state/deskTab.ts; see "What a move is" above).
- Undo of a finished move (state/deskTabUndo.ts, pure; `undoDeskTab` in state/deskTabStore.ts). Right after Tab finishes, the Done
  line offers Undo (a button, ⌘Z or Ctrl+Z while the line shows, and "Undo the repeated move" in the command bar) only when every
  step of the move has a reverse the shell knows: a page Tab opened in a tab of its own is closed again (the Browser's own Close
  tab, `sidebar.close`, on the one new tab at that page, or the one new tab of that pane; never a tab that was already open, nor
  one since made private, pinned or handed to an agent), and an action whose answer carries the app's own `undo` (CONTRACT "Undo
  from the bar", checked by the bar's `undoOf`) runs that undo, but only when the app lists it and it passes the same `refusal`
  as every step Tab runs. So an undo that deletes, sends or approves is never run by Tab: Notes' undo of a new note (Move to
  Trash) is refused, and that move says it can't be undone. Otherwise the Done line says "It can't be undone: …" and offers
  nothing. Reverses run last step first, each checked again just before it runs; an action's goes through the host's ordinary
  path, so approvals apply. The line with Undo stands for 8 s (`UNDO_MS`) instead of 2.5 s, and goes as soon as the person runs
  another action; ⌘Z is taken only while it shows, never from a text field, a pane, the command bar or a dialog. After an Undo
  the log starts afresh, so the move just taken back is not offered again.
- Passing paper as steps: not built, by the brief's own condition. Passing paper (`labs.paper`) passes whole panes to a Room, a
  window or a person and logs that in What crossed; it never moves text between panes or tells the shell what text crossed, so
  there is no give or copy between panes for Tab to hear. Nothing reads the system clipboard.
- Not seen in a running Mini yet (unit and UI tests only): the top-bar press, Undo by ⌘Z, and the close of a real Browser tab.
- Code: state/deskTab.ts (`nextWord`), state/deskTabUndo.ts, state/deskTabStore.ts (`deskTabUndo`, `undoDeskTab`, `closeTab`
  dep), state/recdoStore.ts (`noteTopbarAction`, `ActionHow`), state/topbarActions.ts, frame/DeskTab.tsx (`deskTabUndoKey`, the
  Done line's Undo), frame/deskTabCommands.ts (`desktab.undo`). Tests: state/deskTab.test.ts, state/deskTabUndo.test.ts,
  frame/deskTabUndo.ui.test.ts, and the earlier ones unchanged.

## Standing in the Commons, the flat fallback (`frontier.html#standing-room`; the hub's "Bets worth placing": prove it flat first)
- Switch: Settings › Labs › Standing in the Commons (`labs.commons`, signal `labCommons`), off by default. Shell only: no Rust,
  no headset, no network. The palette's "Stand in the Commons" opens it (listed only while the lab is on and the shell is not in
  a focused layout mode), and so does its own key, ⌘⇧H (Ctrl+Shift+H; `commons.toggle`, which also goes back); "Back to the
  panes", the same key, Escape (unless a field, menu, dialog or drag owns it) and the lab going off or Mini locking close it.
  "Commons: stand the cards in an Arc" (a Ring, a Wall) opens it standing that way.
- What it is: the stage shows the panes on screen (the visible columns left to right, then the dock; hidden columns are not on
  screen, so not here) as cards standing around you, and where you face is the focused pane. It is not a second layout: Panes
  draws `frame/Commons.tsx` in place of the columns and only reads `layout`; turning calls `focusView`, the shell's one focus
  signal that ⌘K, pane commands and everything "in this pane" already follow. Going back draws the columns from the same,
  untouched layout (the test checks the layout object is the same one), with the pane you last faced still focused.
- The pane in front is live: it is the real `Pane` (header, Ambient rim, Focus dims, lent band, locks), so its app frame is
  placed over it by the frame layer like any pane's, and native Browser pages follow its box. The other panes are named cards
  on the dial (app icon, app, the tab's live title; the picture Zoom out to the desk last took, where it took one), never
  live: their frames stay mounted and running out of sight, as a hidden column's do, and come back as they were. The legend
  says so.
- Arrangements (state/commons.ts): an Arc (40° apart), a Wall (14° apart) or a Ring (the whole turn shared), centred on
  straight ahead; changing it keeps the focused pane in front. You face a card within half the gap to its neighbour (at most
  24°); past that you stand between cards, and the line says the focus stays on the pane that had it (the shell always has
  one, so nothing claims the agent is listening to no pane). The dial flattens the space: the middle is in front of you, a
  Ring's edges are behind you, an Arc and a Wall spread over the part in front (±120°, ±60°) with a card further round waiting
  at the edge. Nearer cards are larger and brighter; cards behind you are dashed and say "behind you".
- Turning: the Turn slider (1°), Left/Right (or Up/Down) on the dial to the next card (an Arc or a Wall stops at its ends, a
  Ring goes round), Shift+arrow 5°, Home/End, a click on a card, or a drag across the dial that pulls the world round (a card
  under the pointer stays under it) and settles on the nearest card when you let go. Each card is a pressed/unpressed button
  named with its bearing ("Browser, 40° to your right"); the slider's value text names the card faced. Focus moved from
  elsewhere (a click in the live pane, the palette, an app) turns you to face that pane.
- Motion: cards swing to their places with the kit's slow duration; while dragging, across the seam behind you, and with motion
  reduced (Mini's setting or the system's) they jump. Forced colours draw cards with system borders.
- Who else is here: only what the shell already knows on this device. Other open windows of this Mini that said they are in
  the same Room (Passing paper's window record, `mini.passingPaper.windows.v1`, so only while Passing paper is on and you are in
  a Room) and your own phone's cursor while it is moving (Phone as a remote hand). Shown as chips, "Also here: Main window and
  Your phone · Pixel"; nothing when no one is known. Pair and Doorway carry no presence the shell can read (Doorway lives in
  Canvas), so they add nothing; no network is invented.
- Missing: the headset view and pane textures (the hub's bet: webviews as textures at 90 fps) are not attempted; the dial is a
  flat projection, not a perspective scene; "the agent listens" is only as true as the focused pane already is for each feature.
  The follow-up below closed the diptych, the per-Room keeping, the key and the pictures. Seen in a running Mini (`tools/e2e/labs-round15-b.e2e.mjs`, headless Chrome): off
  has no way in; the cards on an Arc with the focused pane live in front; the arrow keys turning and moving the focus; a Ring's
  card behind you; no swing with motion reduced; Escape (from the Turn slider too) and a reload going back to the panes; off
  taking the view down. Not live: "who else is here" (needs a second window in the same Room, or a paired phone), the drag,
  and a narrow window (unit tests only).
- Code: ui/shell/src/state/commons.ts (pure), state/commonsStore.ts, frame/Commons.tsx, frame/commons.css,
  frame/commonsCommands.ts; the switch in frame/Panes.tsx; palette in frame/commands.ts; Labs entry in state/labs.ts, signal in
  state/labSignals.ts, search words in pages/settings/search.ts. Tests: state/commons.test.ts, frame/commons.ui.test.ts,
  state/labs.ui.test.ts.
- Follow-up (the builders' gaps), behind the same switch:
  - A split pair turns together as one card (a diptych). The pair is the one the shell already remembers (state/pair.ts: two
    views opened side by side by Pair's drag or an app's "Open beside" menu), and only while it is shown as that split; any
    other two columns stay two cards (which two of three columns would be "the pair" is not ours to guess). `cardGroups` in
    commons.ts; the card holds both halves with a seam and stands wider; facing it brings both panes in front, live, side by
    side, with the focus on the half that last had it (a click in the other half moves the focus without turning you); the
    line says "Facing Notes and Browser, a split pair that turns together. Notes is the focused pane: …".
  - Kept per Room on this device: `localStorage["mini.commons.rooms.v1"]` holds, per Room id (or `screen` out of any Room),
    the arrangement, the turn (to 0.1°) and when; at most 40 places, oldest dropped; read defensively (`parseKept`), followed
    across windows (the storage event). Turning, a drag let go, a click, a new arrangement and a focus moved from elsewhere keep
    it; a drag in progress does not write. Coming in never moves the focus by itself (`openingYaw`): the kept turn comes back
    when it faces the focused pane's card, stands between cards, or the focused pane has no card; otherwise you face the
    focused pane. Entering another Room while the view is up stands as that Room was left. Reset (a button in the view's bar,
    and the palette's "Commons: stand the cards as at first here" while something is kept) forgets it for that Room only and
    stands an Arc facing the focused pane.
  - Its own key: ⌘⇧H (Ctrl+Shift+H), `commons.toggle`. Checked against the shell's key table (DEFAULT_KEYS, the Hyper layer,
    SHELL_KEYS), the reserved list (system, text editing, the Browser), the macOS menu's key equivalents and every app's key
    handlers: nothing uses it (⌘H alone is macOS's Hide; Linux's Ctrl+Shift+U was avoided for IBus). In DEFAULT_KEYS and the
    Shortcuts catalog (group Layout), so Settings › Shortcuts can move it; matched by physical key in frame/Frame.tsx
    (`isCommonsKey`), only with the lab on and no palette, launcher or layout editor up. Shown on the palette entry and in the
    Labs sentence. From inside an app too (follow-up, "Keys that reach the shell" below): while the lab is on the shell tells
    every frame to forward it (`shell.keys`), and the frame's SDK sends it back by name (`shell.labkey`); no app uses it.
  - Pictures: a card shows the picture Zoom out to the desk already took of that pane (state/zoomDeskStore.ts `deskPictures`,
    memory only, same Room and place, same app and view, never a private pane, none while locked, Presenting or Glance-safe);
    nothing new is captured for the Commons, so without one the card is today's named card. The legend says what a picture is
    while any card shows one.
  - Tests: state/commons.test.ts (the pair grouping, keeping, `openingYaw`, the pair's line), frame/commons.ui.test.ts (the
    diptych live in front and turning as one, a pair in one pane is no diptych, per-Room keeping and Reset, another window's
    keeping followed, the kept turn never moving the focus, the key and toggle, pictures shown and hidden),
    state/shortcutsModel.test.ts (the key is nobody else's, can be moved, is listed). Not looked at in a running Mini.

## Pointer tail (`command.html`, "Pointer tail" and "One island (for an unfocused window)"; core Labs `pointertail`, off by default)
- Switch: core lab `labs.pointertail` (signal `labPointerTail`, Settings › Labs › Pointer tail), off by default. Search finds it
  by "Pointer tail", "Status at the pointer", "Unfurl the status" and "Stop and Steer".
- What it does: while the window is focused and the pointer is a mouse or pen, the island's status moves to a small tail 16 px
  beside the pointer (flipped at the window's edges), or under the caret's line while the person types (above it when there is
  no room; never over it). It shows what is running: Agent runs (each run named, from the sidebar's run rows), downloads,
  timers, voice and the other island activities, braided as up to three coloured strands with "+N" when several run, the top
  one named. After 3 s of stillness, or when the pointer leaves the window, it parks at the edge of the pane the work is in,
  nearest the work. While the pointer moves towards it, it stops following, so it can be caught.
- Unfurl: press and hold the tail (450 ms, 8 px slop), Shift+Esc anywhere (also inside an app's frame, unless the app took
  it), or "Unfurl the pointer tail" in the command bar. It becomes the kit's menu (Popover: above frames, holding occlusion so
  a page the Browser draws natively steps aside; arrow keys, typeahead; Escape, Tab or a press elsewhere folds it): each
  running thing with Stop (the sidebar run row's own Stop), Steer… for Agent runs, the
  actions an activity declared (routed as the island routes them), Open, and Review for a waiting approval. Steer opens a
  one-line box (role dialog, labelled, focus trapped, holding occlusion while open, up to 2000 characters) that sends the line through the Agent's own
  `agent.run.steer.v1`, invoked as the person like any other action, so grants and approvals apply as before; a steer that
  needs an approval says "This needs your approval. Open Requests to decide."; a run that already ended says so. Escape in the
  box goes back to the menu, with focus on that run's Steer.
- The tail approves nothing: a waiting approval is a mark whose only press (Review) opens the shell's normal approval card.
- The island: with the lab on and the tail showing, the built-in island hides its status pill; the voice button, the
  "Mic in use" chip and the screen-reader live region stay. When the Island app presents the island, its docked pill steps
  aside the same way (laid out unseen, inert and aria-hidden, frame/voice/IslandHost.tsx) and the shell's quiet Voice pill
  stands in for it; an open island card stays. Unfocused window, touch, coarse pointer or tablet mode: the island
  is the status as before and the tail is not drawn. The folded tail is aria-hidden; screen readers keep the island's live
  region. The tail takes no pointer but its own.
- Reduced motion: no trailing, it jumps. Forced colors handled.
- Frames: the shell cannot see the pointer over an app's frame, so the SDK (sdk/js/src/tail.ts) listens only while the shell
  has sent `tail.watch {on: true}` and forwards positions only as `tail.at` (pointer at most every 32 ms, the caret's box,
  pointer out, Shift+Esc); never text, keys or a password field's caret; touch and synthetic events ignored
  (docs/CONTRACT.md "Pointer tail"). No Rust change, no host op. Nothing leaves the device; nothing widens what an app or the
  Agent may do.
- Follow-up (same lab): Open, in the unfurled tail, lands where the island card's Open does: in the pane that owns the entry
  (the focused pane when it is the app's, else the app's first pane) or, with none open, split beside the focused pane, and
  only then opens the entry or the run's chat there (`openItem` → `landThen`, `state/islandControlsStore.ts`); Review (an
  approval) and Mini's own entries open as before. The tail names the app pane the top entry belongs to ("in Browser";
  `whereOf` in `state/pointerTail.ts`), also while parked, and each menu row names it too; not when the label already says
  it (an app's own line, "Agent run" from the Agent), nor for an approval. The name is inside the pill, which keeps its size
  limit (the line gives way first), and the measured size still keeps the tail off the caret's line.
- Shift+Esc no longer leaks: frames are asked (`tail.watch`) only while the tail can show here (`tailWatched`: the lab on,
  not a coarse pointer, not tablet mode), and told to stop when that ends, so in tablet mode or on touch a frame neither
  reports positions nor takes Shift+Esc. An unfocused window does not stop the watch (a frame there gets no keys).
- Missing: not yet tried against a running Mini window; the folded tail sits under a page the Browser draws natively (the menu and the Steer box make
  it step aside), and the caret in native fields would need the host's accessibility API (Rust, out of scope); frames on an SDK that predates `tail.watch` give no pointer or
  caret, so the tail parks over them; Stop has no Undo; Steer is for Agent runs only (other runs have Stop and Open). The tail
  names the app, not which of two panes of the same app.
- Code: sdk/types/tail.ts (messages, parser), sdk/types/index.ts, sdk/js/src/tail.ts and mini.ts, sdk/js/package.json;
  ui/shell/src/state/pointerTail.ts (pure model: items, braid, follow, caret, park, reaching), state/pointerTailStore.ts
  (signals, hold, Stop, Steer, listeners, `wirePointerTail`), state/islandPresented.ts (shared with the island),
  frame/PointerTail.tsx and pointerTail.css, frame/pointerTailCommands.ts, frame/commands.ts, frame/Island.tsx, Frame.tsx,
  AppFrame.tsx (`tail.watch` at init), state/bridgeMsg.ts, labs.ts, labSignals.ts, pages/settings/search.ts.
- Tests: sdk/js/test/tail.test.ts; ui/shell/src/state/pointerTail.test.ts, frame/pointerTail.ui.test.ts,
  state/labs.ui.test.ts, frame/bridgeTypes.test.ts, frame/popups.audit.test.ts (the Steer box registered in FIXED).

## Cue sheet (`apps.html#cue-sheet`; core Labs `cuesheet`, off by default)
- Switch: Settings › Labs › Cue sheet (`labs.cuesheet`, signal `labCueSheet`), off by default. Shell only: no Rust, no network
  of its own, nothing shared. It shows only inside a Room, with the lab on and Mini unlocked: a group at the foot of the sidebar
  (Previous, "Cue 2/5 · title", Next) and a sheet that opens from it. Palette: "Open the cue sheet", "Next cue", "Previous
  cue", "Add a cue from this desk", "Close the cue sheet", "Put my desk back" (listed only while the lab is on and you are in a
  Room).
- A cue is an arrangement: the desk (a bundle `SavedLayout`, captured with `captureLayout` as Mise en place does), the app
  objects it brings up (a Team board card, a Canvas sticky, a note, Check-ins) and what the Agent is told for that cue (a
  brief). "Add a cue from this desk" keeps the panes as they are now and the objects their views show; "Use the desk as it is
  now" re-takes a cue's desk; a search over Team board cards and notes (the read-only cross search) adds more objects.
- Running it: Next cue / Previous cue apply the cue's desk with `bundleLayout` + `replaceLayout` (one undo step, as Mise en
  place) and then hand each object to a view of its app that the cue's desk already has (Team board `taskId`, Canvas
  `surfaceShape`, Notes `noteId`); an object never opens a pane the cue did not keep. The desk before the first cue is kept,
  and Close offers "Put my desk back". The Room's own layout autosaves as usual while a meeting runs.
- Scrub: a slider over the cues reached in this meeting shows a replay (the cue as it was then, "As briefed then: …", and the
  minutes written under it); the desk itself does not move while scrubbing, and Next/Previous wait until "Back to live".
- Its own key: ⌘⇧G (Ctrl+Shift+G; `cuesheet.go` in DEFAULT_KEYS, movable in Settings › Shortcuts like the others). In a Room
  the first press opens the sheet, each press after steps to the next cue; while a replay shows it says to go back to live
  first, and with no cues it says so. Not used by any other default, reserved chord or test (frame/cueSheetKey.ui.test.ts checks
  the lists). Listed in the ⌘/ sheet and in the palette ("Cue sheet: open, then next cue") while the lab is on.
- Looking ahead: a second slider over the cues not reached yet ("Look ahead") shows, for the cue under it, which panes it would
  open, which it keeps as they are, which apps are not installed here, and which of today's panes it would park, in words and
  as a list beside the miniature (`cuePreview`, `previewWords`; the same rules `bundleLayout` applies). The desk does not move;
  "Go to this cue" goes, "Done looking" closes it.
- Minutes: a plain list written per cue. Each line can name its source (one of the cue's objects); pressing the line opens the
  source (re-targeting the app's view already on the desk, otherwise opening it beside). Lines can be edited and dropped.
- The Agent: "Hand the brief to the Agent" opens the Agent panel with the brief in its message box and does not send it.
  "Draft minutes with the Agent" is the only call, made only on that press: `agent.ask.v1` in read mode, review, dry run, with a
  prompt that says to only read. Its answer becomes at most five draft lines under the cue, each with Keep, Edit or Drop; only
  Keep puts a line in the minutes (marked as kept from the Agent's draft). Lasso already calls the same action on a press. The
  cue's text goes to whatever model the person's Agent uses, as with any Agent question; nothing else leaves the device.
- Kept on this device: `mini.cuesheet.v1.<workspace>`, one sheet per Room (at most 60 sheets, 24 cues, 200 minutes).
- Follow the host: not built. The Team board does have a live path (org boards' presence room and the portal's change feed),
  but sending cues over it would put this sheet on other people's Minis, which needs the owner's yes; the sheet stays the
  person's own.
- Missing: Follow the host (above); Check-ins has no deep link to one check-in and holds no votes (votes live in Canvas's
  workshop), so a Check-ins object opens the app itself and "a Check-ins vote" is a Canvas sticky for now; scrubbing replays the
  sheet, not the real desk. ⌘⇧G now reaches the shell from inside an app while the lab is on (follow-up, "Keys that reach the
  shell" below), except in the Terminal and the Editor, which use it for their own Find and keep it. Not yet looked at in a
  running Mini.
- Code: ui/shell/src/state/cueSheet.ts (pure), state/cueSheetStore.ts, frame/CueSheet.tsx, frame/cueSheet.css,
  frame/cueSheetCommands.ts; wired in frame/Sidebar.tsx, frame/FrameOverlays.tsx, frame/Frame.tsx, frame/commands.ts; Labs entry
  in state/labs.ts, signal in state/labSignals.ts, search words in pages/settings/search.ts. Tests: state/cueSheet.test.ts,
  frame/cueSheet.ui.test.ts, frame/cueSheetKey.ui.test.ts, state/labs.ui.test.ts, frame/popups.audit.test.ts. The key is in
  state/shortcutsModel.ts and frame/Frame.tsx, its ⌘/ row in frame/Overlays.tsx.

## Rooms that drift (`rooms-spec.html#later`, "Beyond v1: rooms that drift"; core Labs `drift`, off by default)
- Switch: Settings › Labs › Rooms that drift (`labs.drift`, signal `labDrift`), off by default. Shell only: no Rust, no model,
  nothing sent. The Recency or Pull choice is kept on this device (`localStorage["mini.rooms.order.v1"]`, followed across
  windows); with the lab off the list is in Recency order whatever was kept.
- Where: the Rooms sidebar layout. Above the other rooms (once there are two or more), "Order by Recency | Pull" as two
  pressed/unpressed buttons in a fieldset; Recency is always one press back. The palette has "Order rooms by pull" and "Order
  rooms by recency" (only the one you are not in, only with the lab on and Rooms in the sidebar). Hidden while presenting or
  while Mini is locked, and the list is in Recency order then.
- What pulls (state/drift.ts `pullFacts`), only from what the shell already holds: a pending, unexpired approval request (an
  Agent run's request goes to the room holding that run or its chat; any other app's goes to a room only when exactly one room
  shows that app, never a guess between two), a run row waiting on you (`kind: "run"`, agent, not loading) that no approval
  already counts, a row with something unread (a reply) that is not the chat of a run already counted, a Schedule event that
  names the room (Mise en place's `titleFitsRoom`) from an hour before it starts until 15 minutes after, taken only from the
  events Mise en place or The next thing already read (Drift reads nothing new), and the room's own visits today. Private and
  redacted rows, and private events, are never read; the facts are counts, never a row's title.
- Order (`pullOrder`): rooms that need you first (approvals and runs, then the soonest thing due, then replies), then rooms you
  came back to at least 3 times today, then the rest; Recency decides between equals. Placed (pinned) rooms keep their slots.
  Each row that moved up from its Recency place says why in one line under its summary ("Waiting on you: 1 approval, 1 reply",
  "Design review starts in 10 minutes", "You came back 4 times today"), and its name says "Moved up: …". Rows pushed down by
  them carry no line.
- Never under the pointer (frame/sidebar/DriftOrder.tsx): the order is worked out when the list is opened (or Pull is picked)
  and then held (`holdOrder`: drawn rows keep their order, a gone room leaves, a new one goes in at its fresh place) while the
  pointer or the keyboard focus is on the list. Once both have been away for 20 seconds, or the window was hidden and shown
  again, it follows the pull again until you come back. Keyboard order is the drawn order (the listbox walks the same array);
  Alt+Up/Down in Pull places the rooms above and the moved room as they show (`placeInView`), so they stay put from then on.
- Motion (follow-up): rows whose place changes slide there (frame/sidebar/DriftOrder.tsx `useDriftMotion`, the kit's
  `useFlip` with the layout duration, `--dur-layout`), whether Pull was picked, the list was taken afresh or a room was placed
  with Alt+Up/Down; none with motion reduced, by Mini's setting or the system's (`useFlip` checks both). The row with the
  keyboard focus keeps it while it moves (the focused element is noted as the render starts and given back, without scrolling,
  if moving it in the page dropped it and the focus has not gone elsewhere). Only with the lab shown; rows take part by
  `data-flip-key`. Tests: frame/sidebar/rooms.drift.ui.test.ts (the slide from the old place, none with either reduced motion,
  none with the lab off, the focus staying on a room moved twice by Alt+Down, the focus not pulled back from elsewhere).
- Not done: "a reply in a pane" is the app's own
  unread mark on its rows, so an app that does not publish one pulls nothing; the due item needs Mise en place or The next
  thing on (their Schedule read); an approval from an app shown in two rooms pulls neither; not looked at in a running Mini.
- Code: ui/shell/src/state/drift.ts (pure), state/driftStore.ts, frame/sidebar/DriftOrder.tsx, frame/sidebar/Rooms.tsx (the list
  draws in DriftOrder's order), frame/sidebar/rooms.css, frame/roomsCommands.ts; Labs entry in state/labs.ts, signal in
  state/labSignals.ts, search words in pages/settings/search.ts. Tests: state/drift.test.ts, state/driftStore.test.ts,
  frame/sidebar/rooms.drift.ui.test.ts, state/labs.ui.test.ts.

## The extension-shaped hole (`browse.html#extensions`, v1 only; PRODUCT.md BRW-19: "no extension engine in v1, but ship the designed v1 answer")
- Retired on 2026-12-24 (the owner's choice): the dashed piece, its panel and the switch `labsExtHole` are gone. The Extensions page keeps the list.
- Switch: Browser app setting `labsExtHole` (Settings › Labs › The extension-shaped hole), off by default. It lives entirely in the
  Browser; no host change, no new capability. Mini still runs no extension code: nothing is installed, loaded or run, and v2 (an
  extension as a guest under the four-cell card) is not built.
- The hole: with the switch on, a tab showing a Chrome Web Store listing (`chromewebstore.google.com/detail/…`, or the older
  `chrome.google.com/webstore/detail/…`) or a Firefox Add-ons listing (`addons.mozilla.org/<locale>/firefox/addon/<slug>`) gets a
  dashed piece in the Browser's own bar, after the Look again chip; in the shell's top band the same piece is a page item
  (`exthole`, puzzle icon) whose press opens the same panel. Not on a store's home, search or category page, not on http, and not
  while the Agent drives the tab.
- Reading the listing: only when the person presses the piece, the Browser runs one short script in the page it already shows
  (pages.ts `evalIn`): the page's title, its Open Graph title and description, its meta description and the text of its category
  links, each capped. No request to the store or anything else, nothing kept; the answer counts only if the page is still the same
  listing. A page that will not run it (the browser preview's cross-site frame) falls back to the tab's title or the address's slug,
  and the panel says it couldn't read the listing.
- Matching: a curated local table of 15 kinds (core/extHole.ts `KINDS`), keyed on words and common names in the listing's name
  (weight 3), categories (2) and description (1), least score 2; no model. Ad and tracker blockers -> X-ray (with the third-party
  cookie block, and "Mini does not hide ads"); password managers -> Vault; tab managers -> tab sleeping and Snooze (More); readers
  -> Reader; dark mode -> Reader's dark theme, and Settings › Appearance; clippers -> Save Page/Selection to Notes (More);
  read-later -> Bookmarks, and the Read later digest recipe; highlighters -> Gathered highlights; download managers -> Downloads
  land; page monitors -> Look again, and the Watch a web page recipe; summarisers -> The web, rewritten for you, and the Summarise
  this page recipe; user-agent and "open in another browser" -> How Mini browses (More); translators -> nothing yet, said plainly.
  Coupon finders, cashback and wallets are refused on purpose: named in the extension's name they win outright, and otherwise any
  hit wins unless another kind scores higher; the panel says nothing in Mini changes prices, tries codes at checkout or pays.
- The panel: one sentence on what the extension does (the kind's words, or the listing's own first sentence quoted when nothing
  matched), then up to two offers ("Mini already does this", "A Labs idea does this", "A recipe does this") with Use this, and a
  footer: nothing on this page installs here. Use this only opens or points: Vault or Recipes open in a pane (a recipe is shown,
  never run), Bookmarks opens in a new tab, More / Site information / Downloads / the lens open as the Browser's own popups, and
  Reader or an on lab says where to look. A Labs idea that is off says so and its button reads "Open Settings › Labs", which opens
  Settings at that lab's row; it is never turned on from here. After Use this the piece is filled (solid, with the offer's name)
  until "Take it out" or the tab leaves the listing.
- Not built: v2 (guests); the hub's "top 200" map is a table of kinds plus common names, so a listing that names none of them gets
  "No built-in for this yet"; Edge Add-ons and other stores; recipes the hole makes ("Make the recipe" in the hub) — it only opens
  existing built-in recipes; the filled state is per tab in memory, not the hub's "Undo for 30 days". Not yet looked at in a
  running Mini against the real store pages (their meta tags and category links are assumed from their current shape).
- Code: apps/browser/src/core/extHole.ts (pure: listing addresses, read script, cleaning, the kinds table, matching, sentences),
  src/extHole.ts (`extHoleOn`, `holeLink`, `readHole`, fill/empty, pruning), ui/ExtHole.tsx (`HolePiece`, `HolePanel`), Main.tsx
  (`exthole` menu, the piece, the band item), core/toolbar.ts (`EXT_HOLE_ITEM`), the `.xh-*` rules in ui/styles.css; manifest
  setting `labsExtHole`; Labs entry in ui/shell/src/state/labs.ts and search words in pages/settings/search.ts. Tests:
  core/extHole.test.ts, extHole.test.ts, ui/ExtHole.test.tsx, ui/Main.exthole.test.ts, core/toolbar.test.ts,
  settings.extHole.test.ts, ui/shell/src/state/labs.ui.test.ts.

## One island as a controller (`command.html#island`, "One island (for an unfocused window)"; core Labs `islandcc`, off by default)
- Switch: core lab `labs.islandcc` (signal `labIslandControls`, Settings › Labs › One island as a controller), off by default.
  Search finds it by "One island as a controller", "Island controls", "Control centre" and "Pause all".
- What it does: the island is a controller, not only a status light. A click (or a short Enter, or Space) still opens the card
  with every entry, as before. A press and hold of 500 ms (8 px slop), or a held Enter while the island has focus, turns the
  island into a small control centre in the island's own place in the top band, at the island's height, so it never reaches
  down over a pane header. The hint "Hold for controls" shows beside the island while it has keyboard focus or is being
  pressed (and is its `aria-describedby`); the island's tooltip says it; the card gains a line saying so and a Controls
  button; the command bar has "Open the island controls". A long press on touch does not open the system menu.
- The controls, each one of the shell's own switches, used exactly as its own button uses it (no new state):
  Mic (starts the shell's voice capture, `startVoice`; stops the microphone the way the "Mic in use" chip does; left out when
  no voice app is there and nothing holds the microphone), Do Not Disturb (Mini's one Do Not Disturb, `state/proactive.ts`,
  on until turned off; while a quiet hour holds it the switch only shows it, and the hour's own chip ends it), Presenting
  (the Presenting switch, `state/audience.ts`) and Pause all. Pause all asks each working Agent run (from the sidebar's run
  rows; not runs waiting on the person, not other apps' runs) to pause through the Agent's own `agent.run.pause.v1`, invoked
  as the person like any other action, so grants and approvals apply as before. It then reads "Resume all": one press resumes
  exactly the runs paused here that are still live. A run that was already paused elsewhere (the action answers `paused`) is
  not counted, so it is never resumed from here; a pause that needs an approval is not counted either, and says so. Nothing
  is approved, answered or stopped. The list of runs paused here is session memory only.
- Open: with the lab on, Open on a card entry lands in the pane that owns it (the focused pane when it is the app's, else the
  app's first pane) or, with none open, splits beside the focused pane, and only then asks the app to open the entry
  (`openPlan`, `landThen`). Each entry already names its app.
- Keyboard: the control centre is a toolbar (arrow keys, Home, End); focus starts on the first control; Escape, Close or a
  press anywhere else folds it back into the island and focus returns to the island. A live region says what each press did.
- With the Pointer tail (labs.pointertail): both draw the island's one list (`state/islandPresented.ts`). A press on the island
  of an unfocused window focuses the window, which hands the status to the tail; while the island is pressed or the control
  centre is open, the island keeps its place, and the tail takes over once it is let go or folded. With the tail showing, the
  command bar opens the control centre in the band. When the Island app presents the island, its docked pill steps aside
  (inert, aria-hidden, `frame/voice/IslandHost.tsx`) while the control centre has the island's place.
- Where it lives: `ui/shell/src/state/islandControls.ts` (model), `state/islandControlsStore.ts` (store, deps injectable),
  `frame/IslandControls.tsx` + `frame/islandControls.css` (view), `frame/Island.tsx` (press and hold, hint, card footer,
  Open), `frame/islandControlsCommands.ts` (palette), `frame/voice/IslandHost.tsx` (the app pill steps aside).
  Tests: `state/islandControls.test.ts`, `frame/IslandControls.ui.test.ts`.
- The Island app's own pill (follow-up): while the lab is on, the shell's `island.state` says `hold: true`, and the Island
  app's pill (`apps/island/src/model/hold.ts`, `ui/Dock.tsx`) times a press and hold, or a held Enter, by the shell's own rule
  (`ISLAND_HOLD` in `@mini/sdk/island`, which `CC_HOLD_MS`/`CC_SLOP` now come from) and says only how the press goes:
  `island.hold {phase: start | held | end}`, a gesture with no position, key or entry (`mini.island.hold()`, sdk/types,
  CONTRACT § 5 "Island takeover"). The shell acts on it only from the presenting `bar` frame and only with the lab on
  (`appHold` in `state/islandControlsStore.ts`, via `frame/voice/IslandHost.tsx`): `start` keeps the pill in place while
  pressed (it does not step aside for the Pointer tail mid-press), `held` opens the control centre, `end` lets go; a press
  whose end never comes is let go after 2 s. The click that ends a hold (or a drag) does not also open the app's card; with
  the lab off the pill is a click as before. The idle "Mini" pill becomes a button whose only press is the hold. When the
  controls fold, focus returns to the Island app's frame (its pill keeps its own focus inside).
  Tests: `apps/island/test/hold.test.ts`, `sdk/js/test/island.test.ts`, `state/bridgeMsg.test.ts`, `frame/IslandControls.ui.test.ts`.
- Not built: per-platform surfaces (the notch, the Windows/Linux float, the tray) are the host's and were not touched. The
  Island app's pill press is tested through its model and handlers (the app has no DOM test environment); its browser test
  (`apps/island/test/ui.browser.mjs`, needs Chrome) was not extended.

## The run on the phone (`mobile.html#live-run`, "The run as a Live Activity"; core Labs `runcard`, off by default)
- Built as the Companion's web version only. The native iOS Live Activity, the island and the Android ongoing notification need a
  native host that does not exist yet, so the card lives inside Remote on the paired phone (apps/remote), not on the lock screen.
- Switch: core lab `labs.runcard` (signal `labRunCard`, Settings › Labs › The run on the phone), off by default. It gates both
  ends, the same way Phone as a remote hand is wired: with it off the Mac asks the Agent nothing, publishes no cards, and ignores a
  Stop or Steer that reaches it anyway; the phone then shows no card.
- Phone (apps/remote): a pinned card above Controls for each running Agent run (at most 6): "Agent · <pane or app>", the current
  step as the headline, a progress bar and percent, "Step 3 of 5" (or "Waiting for your approval on the Mac"), and the plan's steps
  with the current one marked (`aria-current="step"`). Stop is two presses on purpose: Stop opens "Stop “<run>”? Edits so far stay
  on the Mac." with Keep running and Stop run. Steer opens three fixed chips (Skip this step; Slower, ask me first; Wrap up now) and
  the line "Open Mini to steer in your own words." There is no text box. Under the card the Mac's answer to this phone's own last
  press: sent, stopping, ended, refused, or "That steer needs your approval first. Decide on the Mac; nothing was approved here."
  Nothing on the card approves anything. The buttons are inert offline.
- Mac (ui/shell): while the lab is on, in the desktop shell (not a Relay session), the store keeps a card for each live Agent run
  the sidebar lists (the same rows Pointer tail and the sidebar's Stop use). While at least one is live it asks the Agent every
  3 s through its read-only `agent.run.get.v1 {card: true}`; with no live run it asks nothing. A card is replaced only when a
  step, the state or the words change, so the phone's card moves only on a step change. "Where" is the app whose action the run
  used last, called "<App> pane" when that app is open in a pane.
- From the phone, over the existing link (`focus_app core/runcard`, `openIfClosed: false`), and taken only when the host marked
  it as from a paired phone (`via: "paired"`), in the desktop shell, for a run on a card now, once per press id:
  Stop is the run's sidebar row's own Stop (`sidebar.action {action: "stop"}`); Steer sends the chip's own fixed words (never
  words from the phone) through the Agent's existing `agent.run.steer.v1`, invoked as the person like any command-bar action, so
  rules and approvals still apply; the press's id is the steer id, so a retry or a second Mini window delivers it once. A
  pending (approval) answer is told to the phone as such.
- What crosses to the phone: the run's title, the pane or app name, step titles (from an approved plan, else the model's
  checklist) with their states, and counts. No page text, file content, tool input or output. A run that may not share (walled in
  a Room, a private tab, Incognito: the Agent's `runMayShare`, now in core/run-card.ts), a private sidebar row, or any run while
  Mini is locked and hides widgets when locked, goes as "A private run" with counts only. No new route, host op or Rust change.
- Agent (apps/agent): `agent.run.get.v1` takes `card: true` and adds `card` (title, from, steps, current, done, total, waiting,
  lastAction as an action id, private), built by core/run-card.ts; at most 12 steps, a window around the current one.
- Missing: the native Live Activity / ongoing notification and lock-screen surfaces (no native host); headless runs the sidebar
  does not list (CLI, routines) get no card; a run with neither a plan nor a checklist shows counts with no step titles; the Mac
  polls (one read-only invoke per live run every 3 s) instead of hearing run changes pushed; each open Mini window keeps its own
  cards and asks on its own; a phone paired with selected apps only cannot send core commands, so its card has no working
  Stop or Steer (the host refuses them); "Undo for 10 min" from the hub mock is not offered (Stop keeps edits, it does not undo
  them); not yet tried on a real phone against a running Mini.
- Code: apps/agent/src/core/run-card.ts, worker.ts (`agent.run.get.v1`), manifest.json, ui/sidebar.ts (re-export);
  apps/remote/src/runcard.ts (wire, digest, chips, words), ui/RunCards.tsx, ui/Mobile.tsx, model.ts, protocol.ts, styles.css
  (`.rc-*`); ui/shell/src/state/runCard.ts (model), runCardStore.ts (store), remoteSync.ts and remoteSyncModel.ts (wire, publish),
  labs.ts, labSignals.ts, pages/settings/search.ts. Tests: apps/agent/test/run-card.test.ts and lane-f5.test.ts;
  apps/remote/test/runcard.test.tsx; ui/shell/src/state/runCardStore.ui.test.ts, remoteSync.test.ts, labs.ui.test.ts.

## A street, not a store (`portal.html`, "A street, not a store")
- Switch: Settings › Labs › A street, not a store (`labs.street`, signal `labStreet`), off by default. Core, not the Portal's own
  app setting: the Library it changes is the shell's page (ui/shell/src/pages/library), not a Portal section, so the Portal app
  could not draw it; Apps that grow is built the same way. With it off Library › Apps is the usual grid.
- Library › Apps gets Walk the street | Plain list (the street first; the choice kept on this device in localStorage
  `mini.street.view`). Plain list is the usual card grid, so it is always one press away. Updates and Installed are unchanged.
- The layout is worked out from the catalogue the Library already loads (`api.catalogWithStatus`), after the Library's own search,
  scope and kind filters. The high street is every listing from a connected portal scoped to one of your organisations, workspaces
  or projects, sorted by name, under a sky band named after the organisation ("Halcyon Works high street"). Each shop has an awning
  in its own hue (the grid's `appHue`) and a brass plaque: "Approved by Halcyon Works", "Approved for Design", "Required by …".
  Everything else stands in its maker's lane, grouped by publisher and by where it comes from (Comes with Mini, Listed on a
  connected portal, Listed for you only), so a portal listing whose publisher says "Mini" never joins Mini's built-in lane.
- A boarded-up shop is a version the portal operator blocked (`blocked` on the catalogue entry): planks over the front, a red lamp,
  and a door that says "Version 1.0.0 was blocked by your portal's operator on …", that an installed copy keeps working, and that
  the portal doesn't say why, so ask an admin. That is all the Portal sends (who blocked it and why are never sent), so nothing more
  is claimed. A copy the organisation rolled back is "Closed for now" and says which version it stays on.
- Press a shop, or walk to it with the arrow keys (one Tab stop; arrows step in walking order, Home and End go to the ends) and
  press Enter, to walk up to its door: name and maker, where it stands, the listing's summary, what it can touch (the listing's
  capabilities as plain sentences, sensitive ones marked; when the listing doesn't say, it says the install review lists them
  first), and Add…, Update…, Settings and More about it. Esc (or Back to the street) steps back to the same shop. Add… is the
  Library's own Get, which opens the usual install review (who is it for, then what it may reach); Update… is the Library's
  Update; More about it opens the usual detail sheet. Nothing is approved, requested, installed or sent from the street, and
  apps the catalogue does not list stay out of reach as today.
- In a half-width pane (a container query at 560px) the high street and the lanes fold to a single column. With reduced motion
  (system or Mini's own setting) the door does not "walk up" and shops do not animate. Every colour and size comes from the kit's
  tokens; the illustration is CSS shapes (gradients for the sky, awnings, planks and the road), with no images.
- Not built: the hub's "Ask … to add it" request button for apps the organisation has not approved (no new request path; the
  install review and the Portal decide as they do today); reading why a version was blocked (the Portal does not send it);
  per-version block checks for apps not installed here (the detail sheet still does that on open); curated lane order or lane
  art beyond the maker's name. Not yet looked at in a running Mini against a real portal.
- Code: ui/shell/src/pages/library/streetModel.ts (pure: places, plaques, lanes, boarded and closed reasons, walking order, the
  remembered view), Street.tsx (`StreetView`, the door), the `.street` / `.st-*` rules in library.css, the switch in index.tsx;
  Labs entry in ui/shell/src/state/labs.ts and labSignals.ts, search words in pages/settings/search.ts. Tests:
  pages/library/streetModel.test.ts, pages/tests/library.street.ui.test.ts, state/labs.ui.test.ts.

## The shell at phone widths (`mobile.html#phone-shell`, "Phone-sized shell: a Room is the unit", with Pocket Mini's fan in the shell; core Labs `phoneshell`, off by default)

- Switch: core `labs.phoneshell` (Settings › Labs › The shell at phone widths), off by default. Shell only: no Rust, no native
  code, no new app, permission or action; the one thing kept is which hand, on this device (`localStorage`
  `mini.phoneshell.hand`). With it off `phoneMode` is false at every width, so the panes, the pane switcher, the sidebar rule
  and the overlays are exactly as before (tested at 390 px with it off, and at 520, 800 and 1366 px with it on).
- The run path, lifted (`frame/paneRun.ts`, `frame/PaneField.tsx`): `runAction` (the run as the person through the host, and
  what the toast says: done with the action's own message, waiting for approval with Review, the host's refusal, a failed call;
  the bar's one undo and recent answers ride on it as before), `undoFromToast`, `planRun` (marks missing required fields,
  waits for the second press for a pasted line and, when asked, for an action that sends data out or deletes, else runs),
  `ownCommands` (the pane's own commands as the bar leads with them), `paneActions` (the same for a surface that is not the
  palette: pins first, then most used, then catalog order, capped at the bar's 8), `fullAction` (the host's full row for a slim
  one), and the confirm step's words (`confirmWhy`, `runsAsLine`). The form field is `FieldInput`, moved as it was. The palette
  uses all of these with no change in behaviour: its test files (frame/palette*, 33 files, 313 tests) pass unchanged.
- The mode (`state/phoneShell.ts` `phoneModeFor`, `phoneMode` in store.ts): the lab is on and the window is narrower than
  `PHONE_BREAKPOINT`, 520 px. Rooms on a tablet starts at 640, so the two never meet; between them the shell is as it always
  was. While it is on, `html[data-phone-shell]` lifts the kit's hit-target tokens to 44 px, as the tablet mode does.
- One pane at a time (`frame/Panes.tsx`): always one pane, full width and height, in the room's order: its columns left to
  right, then its dock, which in this mode is a step of its own and drawn alone when it is in front. Nothing is written back.
  The strip above it (`PhoneStrip` in `frame/PhoneShell.tsx`, in the pane switcher's place and look, so frames skin it the same
  way) holds Sidebar, Previous pane, the room's panes by name (the one in front reads "Notes · 1 of 2", named "Notes, pane 1 of
  2"), Next pane and Rooms. The arrows, ← → on a pane's name, a two-finger swipe or one along the bottom edge (Rooms on a
  tablet's `installSwipes`, so never on a field, a dialog, a grip or the sheet, never with a mouse) step to the neighbour and
  focus it; the film stops at either end and says so. Escape on a pane's name goes back to the home screen (the mock's
  "Esc goes back to Rooms").
- The home screen (`frame/PhoneHome.tsx`, `phoneHome` and its functions in state/phoneShellStore.ts, the words in
  state/phoneShell.ts): the mode opens on it (the mock's "On a phone Mini opens to the Rooms miniature"), each time the
  window comes into the mode. A card for each room, one to a row: the room's miniature (Rooms' own `Miniature`), its name,
  "You are here" on the room you are in, its panes by name in the order the strip steps through them ("Browser · Notes ·
  Terminal"), and, while Cairn (`labs.cairn`) is on, its stones: those drafted or kept from a pane of the same app and
  view as one of the room's, narrowed by address when both the stone and the room's pane have one (`stonesInRoom`). Two
  are drawn (a draft dashed and marked Draft, as in the stones list), the rest counted; the card's name says how many and
  how many are drafts. Pressing a card enters the room with Rooms' own `enterRoom` (one undo step, nothing closed) and
  shows its first pane, not the one it was left on, with the focus on its name in the strip (`enterFromHome`). The strip's
  Rooms button and Escape on a pane's name come back (`goPhoneHome`), with the focus on the room you are in. "Back to
  {room}" (or "Back to the panes") leaves it for the pane on screen; with no rooms it can save the panes as one, and with
  nothing open it offers the sidebar. Up, Down, Home and End move between cards; Tab stays inside it (a modal dialog named
  Rooms). While it is up the commands button is not drawn and pane swipes do nothing; native pages step aside as for any
  overlay. It only reads rooms and stones: it keeps, sends or changes neither.
- Entering a room keeps all its panes: in the mode a split holds three columns (`maxPanes` in store.ts, as Rooms on a
  tablet already does), shown one at a time. Before this, entering a three-pane room at a phone width folded it to one
  column, so its other panes were not there to step through.
- The sidebar is always tucked away in the mode (`sidebarMode` is hidden, also for a pack whose narrow rule keeps the
  rail) and the strip's Sidebar button opens it as the existing sheet. Rooms on a tablet's sheet is no longer opened in the
  mode; the home screen takes its place.
- The approval card as a sheet over the pane (frame/Overlays.tsx `ActionReview`, frame/phoneShell.css): in the mode the
  review dialog gets `ac-phone-sheet` (the kit's `Dialog` takes an extra class now) and rises from the bottom edge over
  the pane, its four cells two by two. It is the same dialog with the same card, the same buttons from the same matrix,
  the same 500 ms hold on a grant, the same initial focus and the same decision sent the same way; only where it sits
  changes. Reduced motion fades it in. When it goes (a decision, Escape, Close) the dialog gives the focus back to what
  had it; when that is gone (a toast's Review button that left with its toast), `phoneFocusBack` puts it on the pane's
  name in the strip, or on the home screen's card when that is up. A question (kind `question`) is not an approval card
  and stays the kit's dialog.
- Panes that need a computer: since added as the manifest's optional `needsComputer` (see "The shell at phone widths:
  computer-only panes and swipes over apps" below). No bundled app sets it: each has a narrow layout or works as one
  column, so every pane stays a step. Before that, `roles` (only `desktop` or `server`) and the capabilities
  carried no per-device availability, so nothing was left out.
- The commands fan (`PaneFanMount`, `PaneFan`): a round button at the bottom right, clear of the safe area and the keyboard
  (`--bottom-inset`), named for the pane's app ("Commands for Notes"). Closed, it takes no focus and listens for no keys, so
  an app's frame keeps the keyboard. Open, focus lands on the first stop; the fan is a named group of up to three of the pane's
  own commands (`paneActions`) and then "All commands for Notes", which opens the bar (the palette, anchored over the pane when
  the bar's lab is on) and puts the fan away. Each stop says what pressing it does ("Runs at once", "Asks once before it runs",
  "Asks for details first"). Arrow keys go round the arc the way it bends, wrapping, Home and End jump; Escape backs out of a
  form or confirm step, then closes and gives the button the focus. A command with a required field opens its form first (the
  palette's fields); one that sends data out or deletes always waits for a second press on its own Run button, named as in the
  palette ("Share the note sends data out of Mini through Notes. Run it?"); every run goes through `runAction`, so the host
  decides and its answer is said. If the pane changes while it is open, it closes rather than change under the thumb. "Left
  hand" in the fan moves the button to the bottom left and mirrors the arc. On Mini's own pages it offers only the bar.
- Nothing new is allowed: the fan lists only actions the catalog lists for the pane's app, runs them as the palette does, and
  asks for the second press on every risky action (the palette asks only with the bar's lab on), so it never skips a confirm.
- Reduced motion: the stops, the panel and the scrim appear in place (`data-motion="reduced"` and the system setting). Every
  colour, size, radius and shadow is a kit token, so light and dark both follow the theme.
- Defaults taken: 520 px for the breakpoint (a large phone in portrait is 430; a small tablet in split view is about 500); the
  fan's arc is Pocket Mini's (radius 190 px, 168° to 105°, four stops); a right thumb until the person changes it.
- Not built, or not checked: a native sheet for the approval card (this one is the shell's own dialog placed as a sheet; Face ID or a fingerprint on
  Allow needs a phone host); leaving a room drafting a stone on its card (stones are drafted as Cairn already drafts them,
  when you leave a pane); the iPhone left-edge back swipe and Android
  system back to Rooms (needs a mobile host); while the fan is closed its button sits under native pages (they are drawn above the shell), and while it is
  open it holds the overlay so they show as pictures. Not yet looked at in a running Mini or on a real phone.
- Code: ui/shell/src/frame/paneRun.ts and frame/PaneField.tsx (the lifted path, used by frame/Palette.tsx), state/phoneShell.ts
  (pure), state/phoneShellStore.ts, frame/PhoneShell.tsx, frame/phoneShell.css; changes in state/store.ts (`phoneMode`,
  `sidebarMode`), state/tabletRoomsStore.ts and frame/TabletRooms.tsx (the sheet in either mode), frame/Panes.tsx,
  frame/FrameOverlays.tsx, frame/Frame.tsx; Labs entry in state/labs.ts, state/labSignals.ts, pages/settings/search.ts.
  Tests: frame/paneRun.test.ts, state/phoneShell.test.ts, frame/phoneShell.ui.test.ts, state/labs.ui.test.ts, and every
  frame/palette*.test.ts unchanged.

## Keys that reach the shell, and two confirm/undo gaps (follow-up to the Cue sheet, the Commons, Recipes by doing and Say it)
- No new switch: each part works only behind its lab's existing one (`labs.cuesheet`, `labs.commons`, `labs.recdo`,
  `labs.sayit`). Nothing new is sent off the device and nothing may do more without asking.
- ⌘⇧G and ⌘⇧H from inside an app. Keyboard focus in an app frame keeps every key from the shell's window, so the cue sheet's
  and the Commons' keys did nothing there. They are not reserved shortcuts (`SHELL_KEYS` stays as it was): like Glide's chord,
  they belong to the shell only while their lab is on. sdk/types/shellKeys.ts adds `LAB_KEYS` and `labKeyOf` (by physical key,
  ⌘ with no Control on a Mac, Ctrl with no ⌘ elsewhere, Shift, no Alt). The shell tells each frame which of them it keeps now,
  `shell.keys {keys}` (frame/labKeys.ts: right behind every new document's `init` through `onFrameReady`, and to each ready
  frame whose own list changed), and the frame's runtime (sdk/js/src/shellKeys.ts `installLabKeys`, wired in sdk/js/src/mini.ts)
  listens only for those, on the window in the bubble phase so the app's own handlers come first and a key it took is left
  alone, and posts the name only, `shell.labkey {combo}` (checked in state/bridgeMsg.ts). The shell runs the lab's command under
  the same rules as its own handler: only while the lab is on, the key still runs that command (Settings › Shortcuts can move
  it, and then it is not forwarded), and no command bar, launcher or layout editor is up. With both labs off no frame is told
  anything and nothing listens.
- Apps that use the key keep it. Every app's key handlers were read: ⌘⇧G (Ctrl+Shift+G) is the Terminal's Find previous on a
  Mac and Find next elsewhere (apps/terminal/src/keys.ts), and the Editor's Find previous (CodeMirror's search keymap,
  apps/editor/src/cm.ts). Neither is ever told to forward it (frame/labKeys.ts `APPS_KEEP`), and one that sends it anyway is
  ignored; ⌘⇧H reaches the shell from both. No app uses ⌘⇧H (the Reader's Shift+H has no ⌘).
- Recipes by doing: a command-bar step that went through the bar's own confirm is recorded with `ask: true` (its section above).
- Say it: ⌘Z while its Done line offers Undo (its section above).
- Code: sdk/types/shellKeys.ts, sdk/types/index.ts (`shell.keys`, `shell.labkey`), sdk/js/src/shellKeys.ts, sdk/js/src/mini.ts,
  ui/shell/src/frame/labKeys.ts (wired in Frame.tsx), state/bridgeMsg.ts; frame/paneRun.ts, frame/Palette.tsx,
  frame/PhoneShell.tsx, frame/commands.ts, state/recdoStore.ts, state/deskTabStore.ts (comment); frame/SayItBar.tsx; the four
  Labs sentences in state/labs.ts. Tests: sdk/js/test/shellKeys.test.ts (`labKeyOf`, `installLabKeys`, `shell.keys` in a real
  SDK), frame/labKeys.ui.test.ts (which frames are told what, the Terminal and the Editor left alone, a moved key, the rules on a
  forwarded key, and a real SDK frame end to end), state/bridgeMsg.test.ts, frame/bridgeTypes.test.ts, frame/recdo.ui.test.ts,
  frame/palette.flows.ui.test.ts, frame/phoneShell.ui.test.ts, frame/sayItUndo.ui.test.ts.
- Not done: a key moved in Settings › Shortcuts to another chord is not forwarded from apps (only the default chords are known
  to a frame); an app built against an older SDK does not forward these keys until it is rebuilt; the macOS window's native menu
  has no entries for them. Not yet looked at in a running Mini.

  (pure), state/phoneShellStore.ts, frame/PhoneShell.tsx, frame/PhoneHome.tsx, frame/phoneShell.css; changes in
  state/store.ts (`phoneMode`, `sidebarMode`, `maxPanes`), state/tabletRoomsStore.ts and frame/TabletRooms.tsx (the sheet in
  either mode), frame/Panes.tsx, frame/Overlays.tsx (`ActionReview`), frame/FrameOverlays.tsx, frame/Frame.tsx, and the
  kit's `Dialog` (an optional extra class); Labs entry in state/labs.ts, state/labSignals.ts, pages/settings/search.ts.
  Tests: frame/paneRun.test.ts, state/phoneShell.test.ts, frame/phoneShell.ui.test.ts, frame/phoneHome.ui.test.ts,
  state/labs.ui.test.ts, and every frame/palette*.test.ts and frame/approvalCard.ui.test.ts unchanged.

## The shell at phone widths: computer-only panes and swipes over apps (follow-up to "The shell at phone widths")
- No new switch: both parts work only behind the existing core labs, the first behind `labs.phoneshell`, the second behind
  `labs.phoneshell` or `labs.tabletrooms`, each only at its widths. No new permission, nothing sent off the device, and nothing
  may do more: a pane left out is only not stepped to, and a swipe only moves between panes or rooms.
- A manifest flag, `needsComputer` (optional boolean; CONTRACT § 2 "Needs a computer", `Manifest` in sdk/types/index.ts, the
  rules in sdk/types/needsComputer.ts, refused by the build check `checkManifest` when not a boolean). The shell counts only an
  explicit `true`. With the lab on under 520 px, such panes are left out of the strip's steps and the swipes
  (state/phoneShell.ts `phoneStepsFor`, state/phoneShellStore.ts `phonePanes` and `needsComputerItem`), a line under the strip
  says which, why and how to see them (`awayLine`, for an app named Lathe: "Lathe needs a computer (a large screen and a keyboard), so it is left out
  here. Make the window wider, or open this room on a computer, to see it.", a `role="note"` of two lines at most, its full text
  in the tooltip; the pane starts under it, `.panes[data-away]`), a room's card on the home screen names it "Lathe (on a
  computer)", and the focus never stays on it (so the fan and the bar act on the pane on screen). Nothing is closed or written:
  a wider window shows it where it was. With the flag unset, the lab off or 520 px and wider, nothing changes (tested).
- Which bundled app sets it, decided per app from its UI: none. Moldable came closest (its inspector is a sideways chain of
  400 px panes, `.mo-pane`, `min-width: 320px`, beside 260 px and 220 px columns) and was flagged in the first cut of this
  build, but it does work narrow: under 640 px its inspector takes the whole pane with a Back button (`layoutFor` in
  apps/moldable/src/ui/App.tsx, `Inspector.tsx`), a container rule puts `.sf-tools`, `.sf-files`, `.sf-outline` and `.sf-nb`
  in one column (apps/moldable/src/ui/surfaces.css), and the tab labels fold to icons. The Terminal fits its grid to any width
  and takes typing from an on-screen keyboard; Files, Editor, Canvas, Builder, Creative, Dashboard and the rest have narrow or
  touch rules (`@media (max-width: …)`, `@container`, `pointer: coarse`) or work as one column. A test keeps the bundled list
  empty; the shell's tests use made-up apps.
- Swipes over an app's frame. While either touch shell is on at its widths the shell tells every frame to watch,
  `shell.swipes {watch}` (frame/frameSwipes.ts: to each new document right behind `init` through `onFrameReady`, and to every
  ready frame when that changes, as lab keys are told, frame/labKeys.ts), and the frame's SDK runtime (sdk/js/src/swipes.ts
  `installSwipeWatch`, wired in sdk/js/src/mini.ts) follows touch events with passive bubble-phase listeners and says only the
  direction, `shell.swipe {dir}` (checked in state/bridgeMsg.ts). One rule for what a swipe is, at both ends:
  `classifySwipe` moved to sdk/types/swipes.ts (state/tabletRooms.ts re-exports it). Touch events, not pointer events, in the
  frame: a page with the default `touch-action` gets `pointercancel` as soon as the browser pans, which would drop every swipe.
- The app keeps first claim: a touch it `preventDefault`ed (start, move or end), one that starts in a field, an editable area,
  a slider, a scrollbar, a separator, a dialog or a menu, one that starts in an element that scrolls sideways
  (`overflow-x: auto|scroll` with more than it shows, e.g. a carousel or a wide table), one during which something scrolled
  sideways, a cancelled touch and a synthetic one (`isTrusted` false) are all left alone and nothing is sent.
- The shell hears it only from a frame on screen and does what the same swipe on its own surfaces does: in the phone mode the
  pane in front steps (`phoneSwipe`, also used by `installSwipes` now: not while the fan or the home screen is up); in the
  tablet mode a pane side by side or the dock moves to the next or previous room (`swipeRooms`; not from the slide-over, which
  keeps its touches, not while the Rooms sheet is up or a pane is dragged). Swipes from frames less than 300 ms apart are
  dropped (`FRAME_SWIPE_GAP_MS`), so an app that sends messages faster than a person can swipe gets no further.
- Labs sentences: both entries say swipes work over an app unless the app uses that swipe itself; the phone one says an app
  that needs a computer is left out, with a line. Settings search: "Apps that need a computer", "Swipe over an app".
- Not done: the Rust host does not keep `needsComputer` yet (crates were out of bounds for this build): `mini-contract`'s
  `Manifest` has no such field, so app rows do not carry it and in a running Mini nothing is left out yet; a third-party
  install with the field is refused as an unknown top-level field. It needs the field in `Manifest` (and `validate`),
  `KNOWN_FIELDS`, the JSON Schema (`sdk/types/manifest.schema.json`, regenerated) and the slim app row. An app built against an
  older SDK keeps its touches until rebuilt. A frame counts a one-finger edge swipe within 24 px of its own bottom, as it cannot
  see where it sits; on a phone the pane reaches the window's bottom, but on a tablet a pane above the dock does not, so there
  a level one-finger drag along its bottom also moves rooms (the shell could tell each frame whether its bottom is the window's). Not looked at on a real phone, tablet or in a running Mini: whether a mobile
  browser still delivers `touchend` after it pans a page sideways is assumed, not seen.
- Code: sdk/types/needsComputer.ts, sdk/types/swipes.ts, sdk/types/index.ts (`needsComputer`, `shell.swipes`, `shell.swipe`),
  sdk/js/src/swipes.ts, sdk/js/src/mini.ts, sdk/js/src/vite.ts; ui/shell/src/frame/frameSwipes.ts (wired in Frame.tsx),
  state/bridgeMsg.ts, state/phoneShell.ts, state/phoneShellStore.ts, state/tabletRooms.ts, frame/Panes.tsx,
  frame/PhoneShell.tsx, frame/PhoneHome.tsx, frame/phoneShell.css; state/labs.ts (two sentences), pages/settings/search.ts;
  docs/CONTRACT.md (§ 2 "Needs a computer", § 5 "Pane and room swipes over an app"),
  developer/manifest.md (the field's row). Tests: sdk/js/test/swipes.test.ts (the rule, the watch, the app's claim, a real
  SDK, the field and the build check), ui/shell/src/frame/computerOnly.ui.test.ts, frame/frameSwipes.ui.test.ts (with a real
  SDK frame), state/phoneShell.test.ts, state/bridgeMsg.test.ts, frame/bridgeTypes.test.ts.

## Drop files to paste paths (FLOWS.md APP-TERM-12, `browse.html`; Terminal's own Labs switch `labsTermDrop`, off by default)

- What it does: drag one or more files over a terminal pane and a dashed cue says "Drop to paste path" ("paths" for several,
  "Drop to paste text" for text). Drop them and their paths are pasted at the prompt, each quoted for that session's shell and
  separated by spaces, never followed by Enter, and the pane dropped on takes the keyboard so the person can edit or run it. A
  short line says "Path pasted, quoted for the shell" (or how many, and how many items were left out). Paths only: a dropped
  File's contents are never read (no FileReader, no `text()`), nothing is uploaded or sent anywhere, and the agent gets nothing.
- Where paths come from: a native `path` on the dropped File (hosts that expose one), every `file://` line in `text/uri-list`
  (WebKitGTK, and Mini's own drags such as a finished download from the Browser, which carry a file URL), or text made only of
  `file://` URLs. A path with a control character is left out (the paste path would strip it, changing the path).
- Quoting (`quoteFor`), from the program the host reports for the session (`PtySession.shell`, now kept on `SessionView`):
  sh, bash, zsh and other sh-like shells get single quotes (`'` closed, escaped, reopened; a leading `-` or `=` is quoted too);
  fish escapes `\` and `'` inside single quotes; PowerShell doubles quotes, the curly single quotes too, and uses backslashes on
  drive and share paths; cmd double-quotes when needed and leaves out a path with a `"`. No shell reported: PowerShell on
  Windows, sh-like elsewhere. Plain words (`/usr/local/bin/node`) stay bare; spaces, quotes, `$`, globs and accents get quotes.
- Same paste path as Cmd+V: the text goes through `LiveSession.pasteText`, so it is sanitised, wrapped in bracketed paste when
  the shell turned it on, and a multi-line text drop without bracketed paste gets the usual "Paste N lines?" question. Dropped
  plain text (or a link's text) is just a paste, with nothing more said. A drop with no file path on this computer (a picture
  from a page, a file the engine gives no path for) pastes nothing and says so in one line. An ended or disconnected shell
  pastes nothing and says so. Listeners are in the capture phase, so xterm's hidden textarea never takes a dropped text as
  typed input. Keyboard users already have paste; the cue is visual only (`aria-hidden`).
- Off by default, as its own Terminal setting (`labsTermDrop`, also in Settings › Labs › Drop files to paste paths, search
  words in pages/settings/search.ts), not a core switch: it lives entirely inside Terminal, like Co-pilot terminal. It is not on
  by default because the flow does not fully work without the Rust host: WebKit on macOS and WebView2 on Windows give a page a
  dropped Finder or Explorer file with no path (only a name), so the headline case (drag from Finder) pastes nothing there
  until the host hands the native path over (wry's drag-drop handler); and a Terminal running on a server (the manifest allows
  the `server` role) would be given this computer's paths, which the app cannot tell today. With it off, drags over a terminal
  are left alone, as before.
- Not built: the native path from the host for OS drops (crates were out of bounds); a drag source in the Files app (its rows are
  not draggable and it only knows workspace-relative paths) or on the Mini desktop; telling a remote Terminal apart. Not yet
  tried in a running Mini, so which engines pass a path, and whether drags reach the Terminal's frame from another app's
  frame, are not seen.
- Code: apps/terminal/src/drop.ts (pure: `readDropped`, `dragLabel`, `shellKind`, `quoteFor`, `dropPlan`), live.ts (drag
  listeners, the `.drop-cue`, `accepting`, the `onDropped` hook), App.tsx (`dropInto`), sessions.ts (`shell`), settings.ts and
  manifest.json (`labsTermDrop`), styles.css (`.drop-cue`, tokens only); ui/shell/src/state/labs.ts (entry `termdrop`, last),
  pages/settings/search.ts. Tests: apps/terminal/test/drop.test.ts (reading drops, each shell's quoting, what is pasted and
  said), drop.ui.test.ts (a real pane: cue, drop, bracketed paste, the multi-line question, switch off), drop-app.ui.test.tsx
  (the app: the pane dropped on takes the keyboard, the session's shell, the lines said); ui/shell/src/state/labs.ui.test.ts.

## No folder yet in Files (flow APP-FILES-07, `browse.html#flow=APP-FILES-07`; CONTRACT § 3.12, the no-folder reason)
- What: Files opened in a workspace with no folder used to show the host's raw message in an error banner over an empty tree
  (browse.md: Missing). It now shows an empty state that says why in one plain sentence, read from the host's refusal
  (`forbidden`, `detail.reason: "no_workspace_folder"`, as the host gives it, wrapped by a worker action in `detail.detail`, or
  the host's unchanged message from an older host). Three cases read differently: a local workspace that never had a folder
  ("This workspace doesn't have a folder yet, so Files has nothing to show."), one whose folder Files listed before and that is
  now gone ("The folder this workspace used was moved, renamed or removed, so Files can't find it."; Files remembers per
  workspace in its own `storage.kv`, key `files.folderSeen`, that it once listed the folder), and a team workspace that
  has no folder on this computer yet (`detail.unboundWorkspace`, or a workspace id that is not `local:`; D104). All three
  offer **Choose folder**, which uses the existing folder pick: Settings › Workspaces, now opened straight on that
  workspace's dialog ("Choose a folder for <name>") with focus on the folder field. While the state shows, Files looks again
  every 3 s while its view is on screen (`mini.activeInterval`, which also runs when the view comes back), and when the window
  gets focus, so once a folder is saved the tree loads without a reload, the first file previews as on open, and a toast says
  "Files is showing this workspace's folder". Nothing of the empty tree (filter, New file, checkpoints) is offered meanwhile.
  Opening a file by path in such a workspace shows the same state. Other errors show as before.
- Access: kit `EmptyPanel` (tokens only, no new CSS) as a `region` named by its level-2 heading; focus lands on Choose folder;
  `announce` speaks the same title and sentence that are shown, and the button's name is its visible label.
- Shipped on by default, no Labs entry: it is a core flow, needs nothing from the Rust host (the reason is already in
  `mini-caps/src/roots.rs`), sends nothing off the device (the one stored value is a yes on this device), adds no action or
  capability, and gives the agent nothing new. Choose folder only opens Settings; the person types and saves the folder there.
- Code: apps/files/src/noFolder.ts (pure: `noFolderReason`, `noFolderView`, `isTeamWorkspace`, `chooseFolderTarget`),
  apps/files/src/App.tsx (detection in `loadFolder`/`openFile`, the retry effect, the empty state);
  ui/shell/src/pages/settings/workspacesLogic.ts (`folderPickFrom`: params `{section: "workspaces", edit, focus: "folder", n}`,
  `n` makes each press a new opening) and pages/settings/Workspaces.tsx (opens the dialog once per press, focuses the folder
  field, Enter saves, toast "Folder set for <name>"; a team id opens its own folder dialog, D104; unknown ids open nothing).
- Tests: apps/files/test/no-folder.test.ts (reading the reason in its three shapes, other refusals ignored, the three cases
  each one sentence and different), apps/files/test/no-folder.ui.test.tsx (never, gone, gone while open, team,
  focus and spoken text, Choose folder's target, the tree loading on the next look, a file opened by path, other errors
  unchanged), ui/shell/src/pages/tests/workspaceFolderPick.ui.test.ts (`folderPickFrom`, the dialog on the folder field, saving,
  a closed dialog staying closed, a team workspace's folder).
- Left: the mock's step 3 is a native folder chooser ("~/harbour selected"); Mini has none, so the folder is typed as a path in
  the existing dialog. A folder chosen in another window is found on the next look (up to 3 s), not at
  once: the shell sends apps no event when a workspace's folder changes. Not yet looked at in a running Mini.

## App blocked by an admin or yanked (`portal.html`, flow LIB-23; core Labs `libblocked`, off by default)

- Switch: Settings › Labs › Blocked or yanked, in words (`labs.libblocked`, signal `labLibBlocked`), off by default. Core, not
  the Portal app's own setting: the card it changes is the shell's Library (pages/library). With it off the Library is exactly
  as before (the operator's block is a bare Blocked pill on the card and a notice in the detail sheet).
- What was already on main: the host marks an installed copy whose version the portal operator blocked everywhere
  (`blocked: {version, blockedAt}`, `updates::blocked_installed`, from the Portal catalogue's `blockedVersions`); the card had a
  Blocked pill and no Get; the detail sheet says so from the versions list; the Installed tab says it keeps working; the street
  boards the shop up; an organisation's rollback says which version it stays on. The Portal app's Catalog lets an admin block a
  listing and the operator block or unblock a version.
- Built: with the lab on, a blocked or yanked app's card says Blocked or Yanked, then one line in words: who did it and when
  ("Blocked by your portal’s operator on 3 Dec 2026."), the admin's note when one is sent, and in place of Get what that means
  for a copy here ("Your copy (1.0.0) keeps working, but it can’t be installed again. The portal doesn’t say why: ask your
  admin."). Update stays when a newer version moves the copy off the blocked one, and the line says so. The line is read with the
  card's name (`aria-describedby`). The detail sheet shows the same words and offers no Install; the Installed tab's line under
  the app carries them. A development copy is never the blocked package and says nothing.
- Three sources, read in this order, and nothing shows without one: (1) the host's `blocked` (sent today; the Portal never sends
  who blocked a version or why, so the words say "your portal's operator" and ask you to ask an admin); (2) `listingBlock`
  `{decidedBy:{name}, decidedAt, note, scopeName}`, an organisation, workspace or project admin's block of a listing, in the
  shape a Portal listing already has (PORTAL_API.md, `decide {decision: "block"}`); (3) `withdrawn` `{version, status:
  "yanked"|"blocked", by, at, reason}`, a version the app index marks yanked or blocked (app-distribution.md § 5.4, D35). (2) and
  (3) are documented but not sent by today's host, so they are guarded: absent or malformed fields show nothing.
- Enforcement: none on the client. Today's host keeps a blocked copy running and only refuses to install it again (the Portal
  answers 403 to its download), so the words say exactly that and never claim a copy was stopped or rolled back.
- Why off by default: only the operator's version block reaches the shell today. An organisation's listing block never does
  (`GET /catalog` lists approved listings only, so a blocked listing simply disappears), and a yanked version needs the CDN index
  (design only, D34/D35). The flow's "installed copy stops or rolls back" is not done by the host for any of the three.
- Left (host or Portal, crates were out of bounds): the catalogue (`GET /catalog`, mini-portal `service/packages.rs`) would need
  to include the caller's blocked listings with `decidedBy` name, `decidedAt` and `note` (or a `listingBlock` on the entry of
  the same package), and the host to pass it through `updates::decorate`; the app index's per-version `status` and `minSafe`
  (DIST7) and a `withdrawn` on the entry; who blocked a version everywhere is in the audit log but never sent, so the card cannot
  name the operator; the host does not disable an installed copy on `status: "blocked"` or `minSafe` as app-distribution.md
  § 5.4 designs, nor roll it back, so the card does not say so. The street (labs.street) still uses its own boarded-up words
  for the operator's block and does not read (2) or (3). Not looked at in a running Mini against a real portal.
- Code: ui/shell/src/pages/library/blockLine.ts (pure: the three sources, who and when, the line, the Installed tab's note),
  BlockWords.tsx, index.tsx (`CatalogCard`, the Installed tab's `noteOf`), AppDetail.tsx, library.css (`.lib-block`);
  state/labs.ts and labSignals.ts, pages/settings/search.ts. Tests: pages/library/blockLine.test.ts,
  pages/tests/library.libblocked.ui.test.ts, state/labs.ui.test.ts.

## Flow APP-READER-12: the Reader's Keyboard shortcuts sheet, with Find a shortcut (`browse.html#flow=APP-READER-12`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Partial" was right about the one gap): the Reader app's sheet
  (apps/reader/src/Shortcuts.tsx) is drawn from the same key table the handler matches (`BINDINGS` and `matchKey` in
  apps/reader/src/keys.ts), grouped Navigate, View, Find, Tools, each key as the platform writes it (⌘F or Ctrl+F) with a
  spoken form beside it. ? opens it with or without a document, More → Keyboard shortcuts and the start screen's button open
  it, ? typed into a field does nothing (`matchKey` drops a plain key while typing), and the kit `Sheet` closes on Escape and
  gives focus back to what had it.
- Built: the missing step, "find a binding". A "Find a shortcut" field heads the sheet and takes focus when it opens; it keeps
  the rows whose label, group, view ("Page view") or keys, drawn ("⌘F", "Ctrl+F", "→") or said ("Command F", "question mark"),
  hold every word typed. A one-character word is a key, not the start of a word, so "p" finds what P does and "command i" finds
  Properties alone. Rows keep their group headings; a live line says how many it found, and shows "No shortcut matches …"
  when none. The query starts empty each time the sheet opens. Matching is `findBindings` in keys.ts, beside the table, so the
  search cannot drift from the keys either. Keys typed into the field stay in the field: the Reader's keys are already off
  while the sheet is up.
- On by default: it is part of an app that already shipped, needs nothing from the Rust host, sends nothing anywhere and gives
  the agent nothing, so there is no Labs entry.
- Not done, on purpose: the shell's Settings → Shortcuts page lists Mini's own actions and "Open <app>" per app, not keys
  inside apps, so the Reader's keys are not listed there (the brief asked for that only if the page lists app keys). The
  brief named the groups Reading, Pages, Highlights and notes, Find; the Reader's table has no highlight or note keys, so its
  own groups stay. The Browser's Typeset Reader (apps/browser/src/ui/Typeset.tsx) turns pages with the arrows, Page Up and
  Down, Space and Home and End through `keyTurn` in core/typesetPages.ts; that is another app, not APP-READER-12, and has no
  sheet yet.
- Code: apps/reader/src/keys.ts (`findBindings`, `VIEW_NAME`), apps/reader/src/Shortcuts.tsx, apps/reader/src/styles.css
  (`.shortcuts-find`, `.shortcuts-none`). Tests: apps/reader/test/keys.test.ts (findBindings: words, groups, views, keys as
  drawn and said per platform, one-character keys, keyless rows never found), test/shortcuts.test.tsx (the field, focus,
  rows equal to findBindings group by group, the live count and the empty line, Escape), test/app-keys.test.tsx (the whole App:
  ? opens with focus in the field, Escape closes and gives focus back to More, keys typed in the field do nothing in the Reader,
  ? in another field opens nothing, More → Keyboard shortcuts, the query empty again on reopening).

## Flow ONB-22: First-run hints (`start.html#flow=ONB-22`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Missing" was right): no hint, coachmark or seen state. Rehearsal (labs.rehearse, off by
  default) offers "the faster way next time" inside its own list, which is not this flow.
- Built: the first time the person opens or closes the sidebar with the top bar's button, splits with the top bar's 2 or 3
  pane buttons or a theme frame's split button, or opens search with the sidebar's search pill, the rail's search button or
  a theme frame's search button, a one-line hint shows the faster key: "Show or hide the sidebar with ⌘\", "Split into two
  panes with ⌘2", "Open search from anywhere with ⌘K". The key is read from the shortcuts model by command (`keyFor` on
  `toggleSidebar`, `layoutColumns.2`, `togglePalette`), so a key moved in Settings › Shortcuts is the key shown, and a command
  left with no key shows no hint. It stands beside its control and off pane bodies and an open palette (`placeHint` tries
  below, right, above, left and takes the first side that covers nothing; when none is free it takes the side that covers
  least and holds occlusion while it does). It goes when the person uses the key or gesture (⌘\, ⌘S on macOS, ⌘⌥\, ⌘K, ⇧⌘K,
  ⌘2/⌘3, Ctrl+Alt+\, a moved key or Hyper chord through the shortcuts dispatch, or a Browser tab dropped on a pane edge),
  presses its close button, or after 8 seconds (held while the pointer or focus is on it). One shows at a time; another
  waits its turn. Each is marked seen once it is on screen, so it shows at most once on this device, and a key used before
  any slow use retires its hint without it ever showing. Settings › General › Don't show tips turns them all off. It never
  takes focus, is announced once through the shell's polite announcer ("Tip: show or hide the sidebar with Command
  Backslash."), has a named close button, fades in without the slide under reduced motion, and shows nothing while Mini is
  locked, presenting or shielded by Glance-safe (one on screen goes, and the ones waiting are dropped).
- On by default: it fully works in the shell, needs nothing from the Rust host (memory is this device's localStorage,
  `mini.firstHints`), sends nothing anywhere and gives the agent nothing.
- Code: ui/shell/src/state/firstHintsModel.ts (pure: hints, memory, verdict, the line, `placeHint`), state/firstHints.ts
  (signals, queue, timer, `slowUse`/`fastUse`, `wireFirstHints`), frame/FirstHint.tsx and firstHint.css (the chip), the hooks
  in frame/TopBand.tsx, frame/Sidebar.tsx, frame/frames/actions.tsx (`useSplit`, `openPalette`), frame/frames/tint/TintFrame.tsx,
  frame/Frame.tsx (keys, mount, wire), frame/Panes.tsx (tab drop), state/shortcuts.ts (`keyRunTaps`),
  pages/settings/General.tsx and search.ts. Tests: state/firstHintsModel.test.ts, frame/firstHint.ui.test.ts,
  pages/tests/firstHints.wiring.ui.test.ts, frame/popups.audit.test.ts (registered).
- Not done: the mock's "shown up to 3 times, fading after 8 seconds" became shown once, as the brief asks; there is no "Show
  tips again" button (the brief asks for the one switch). Splitting from the frame menu's pane items, "Open beside" and the
  palette's commands is not counted as a slow use (no control stays on screen to stand by). The hint's occlusion reason is not
  in `LIFTABLE_REASONS`, so in the rare case it must cover a native page the page is shown as a snapshot rather than lifted.
  Not looked at in a running Mini window.

## Flow UPD-07: Data location and uninstall (`settings.html#flow=UPD-07`; on by default, no Labs entry)

- What was there on main: nothing of the flow in About or Privacy. The host already reports the profile folder in
  `GET /api/v1/status` (`profile`, which is `$MINI_HOME` when set, else the platform's usual place, per
  `default_profile_dir` in crates/mini-host/src/lib.rs), and Developer showed it as a bare value. It also reports the log
  folder (`GET /api/v1/diagnostics/logs` → `dir`) and can open that folder (`POST /api/v1/diagnostics/logs/reveal`). It has no
  route that opens the profile folder and none that deletes data.
- Built: Settings › About › Where your data lives. The profile folder as the host reports it, with Copy path and one line on
  where it came from: the usual place for the platform, or "not the usual place, so it was chosen when Mini started, with
  MINI_HOME or --profile" (the host does not say whether MINI_HOME is set, so the page never claims it). The log folder, with
  Copy path and Show in folder through the existing reveal route. "Uninstalling Mini" says the installers' uninstall and moving
  the app away both keep the folder. "Deleting your data" says there is no Delete data button, gives plain steps to remove the
  folder by hand for macOS, Windows or Linux (read from the folder's own path where it can, else the shell's platform; over
  Relay, words that fit macOS and Linux both), and says what is lost. With no path reported, the section says so and shows no
  path. Privacy and data has a "Where your data lives" line at the top, in every protection state, whose Show in About opens
  the section and lights it; Settings now lights a row named by a route change too, not only by a search pick. Search finds
  "where your data lives", "data folder", "profile folder", "MINI_HOME", "log folder", "uninstall" and "delete data".
- On by default: it uses only what the host already reports, needs nothing new from the Rust host, sends nothing off the
  device (Copy path writes to the local clipboard; the log folder is read from the local host) and gives the agent nothing.
- Code: ui/shell/src/pages/settings/dataLocationModel.ts (the words: `folderOs`, `isUsualPlace`, `profileSource`,
  `removeSteps`), AboutData.tsx (`DataLocation`), About.tsx (mounts it), Privacy.tsx (`DataLocationLink`), index.tsx (the
  route-row jump), search.ts. Tests: dataLocationModel.test.ts (11), aboutData.ui.test.ts (12: the reported path, its source,
  Copy path and its failure, Show in folder only on the log row and its error, no log row, uninstall and no Delete button, no
  path, Relay, Privacy's link, the route-row jump; the log folder is not asked for when no profile path was reported), search.test.ts (the About rows are indexed).
- Left: the host routes this page waits on. (1) A shell-only route that opens the profile folder, so the profile row gets Show
  in folder. (2) A delete-data route; when it exists, Delete data needs a typed confirmation naming the folder and saying what is
  lost (the mock's "Delete everything Mini kept?"). (3) A field in status saying whether MINI_HOME (or --profile) chose the
  folder, so the page can say it rather than infer "not the usual place". (4) The folder's size, which the mock shows and the
  shell has no route for.

## Flow PTL-15: Workspaces for a member (`portal.html#flow=PTL-15`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Missing" was stale): a member who is not an organisation admin already got
  `MemberWorkspaces` in apps/portal/src/sections/WorkspacesHome.tsx, with Mine (role chip, people and project counts, Open) and
  Available, and Request access through the Portal's `POST /workspaces/{ws}/access-requests` for the workspaces that
  `GET /orgs/{org}/workspace-access` names, with "Request goes to …", a toast, one write per press and a read-only retry when the
  access read fails. Opening a workspace shows the shared detail view, where admin controls already depended on the role.
- Built (the gaps): a sent request now reads as pending, chip "Pending" and "Pending with Priya Nair" (or "… a workspace admin"),
  from this page's own request or the Portal's `available[].request`. It can be withdrawn: Withdraw (named "Withdraw your request
  to join <name>") asks first, then uses the Portal's existing `POST …/access-requests/{id}/withdraw` (the client already in
  myRequests.ts, shared with My requests); the row goes back to Needs access with Request access, and a request the admins
  already decided (409) says so and rereads both lists, so an approval shows under Mine. The request id comes from the POST's
  reply or the access read (`AccessOption.requestId`); a Portal that names no id gets no Withdraw button. Each row says what the
  workspace is for, how many people and projects it has and who leads it, from what the workspace list already returns
  (`workspaceFacts`: description, counts, lead). A workspace the list shows without a role for the member gets Request access
  and Withdraw on its own row instead of a second row. Its lists are named for screen readers ("Workspaces you are in",
  "Workspaces you can ask to join"); every control is a native button.
- Left as the API has it, not added: for a workspace the member cannot see, `workspace-access` gives only its name, slug and up to
  three approver names, on purpose (PORTAL_API.md: "Counts, projects and members stay hidden"), so those rows show who decides
  but not what the workspace is for or how many are in it. Showing that would need a Portal change and a privacy decision; this
  flow does not make one.
- On by default, no Labs entry: a core flow, needs nothing from the Rust host (the Portal routes and the server code exist and
  are tested in crates/mini-portal/tests/workspace_access.rs), sends nothing new off the device (the same two Portal calls My
  requests and this page already made, only when the member presses), and gives the agent nothing.
- Code: apps/portal/src/sections/WorkspacesHome.tsx (`workspaceFacts`, `askState`, `MemberWorkspaces`),
  apps/portal/src/workspaceAccess.ts (`requestId` on `AccessOption` and from `requestWorkspaceAccess`, `pendingWords`).
- Tests: apps/portal/src/workspaces-home-ui.test.ts (pending after a request and after a reload, withdraw after confirming and
  asking again, a cancelled withdrawal sends nothing, withdrawing a request just sent with the returned id, a decided request's
  409 rereads both lists, description, counts and lead, Request access on a listed workspace without a duplicate row, list and
  button names, the loading line, no admin controls for a member who opens a workspace) and
  apps/portal/src/workspace-access-ui.test.ts (`pendingWords`, `requestId` kept only for a pending request with an id).
- Also left: not looked at in a running Mini. The mock's "Requested ✓" reads "Pending" here, as in My requests.

## Add-on performance warning (`portal.html`, flow LIB-15, DECISIONS D32; core Labs `addonperf`, off by default)

- What was there on main (BUILD.md's "Missing" was right): no add-on frame count, no Add-ons section in an app's settings, no
  note in the Library and no way to open System Monitor on an app's add-ons. The Library's sheet already listed an app's
  add-ons under "Works with", and an app's Enabled switch (`api.enable`) was the only way to turn one off.
- Built: when three or more add-on frames are open at once in one host app, a quiet warning (`role="note"`, not announced)
  says how many are running there ("3 add-ons are running in Editor at once", or "4 add-on frames from 2 add-ons …") and that
  each uses its own memory and processor time. It shows in two places: the host's Library sheet (`AppDetail`), with a Turn off
  button per add-on, and the host's settings under a new Add-ons section (`AppSettings`), which lists every add-on installed
  for that host with its open frames and its Enabled switch. Both turn an add-on off through the same `api.enable(id, false)`
  path Library › Installed uses (it has no confirm of its own); a managed add-on cannot be turned off there. "Open System
  Monitor" (shown only while System Monitor is installed and on) opens Diagnostics with view params
  `{ addOns: { host, hostName, apps: [{ id, name }] } }`: System Monitor opens on Numbers (also with its pond lab on), says
  which add-ons, marks their parts of Mini in Processes in colour and in words, brings the first into view, and says plainly
  when Mini reports no separate numbers for them. Below three nothing shows, and nothing is ever refused.
- The count is the shell's own bookkeeping: frame/bridge.ts mirrors its registry of live frames (item id → app id) into
  state/liveFrames.ts, a leaf signal, on each register and unregister. A frame counts for a host when its app's kind is
  `plugin` and its manifest `extends` that host; the slim app rows leave `extends` out, so the add-ons' own manifests are read
  from the local host (`GET /apps/{id}`), once per installed version. Nothing is measured anew, nothing leaves the device, and
  the agent gets nothing new. The count is per window, as D32 says.
- Off by default (core Labs `addonperf`): the shell does not mount add-on frames in a host's slots yet. That is AK21 (plugin
  UI slots, a sandboxed frame per add-on with its own token and CSP), which needs the Rust host, so today only an add-on's own
  settings page is ever a mounted add-on frame and the warning cannot be reached in a running Mini. Turn it on by default once
  AK21 mounts slot frames through `registerFrame`; the count needs no change.
- Code: ui/shell/src/state/addOnLoad.ts (`hostLoad`, `addOnWarning`, `monitorParams`, `refreshAddOnHosts`), state/liveFrames.ts,
  frame/bridge.ts (`noteLiveFrames`), pages/library/AddOnLoad.tsx (`AddOnWarningNote`, `HostAddOns`), AppDetail.tsx,
  AppSettings.tsx, index.tsx; state/labs.ts + labSignals.ts (`labAddonPerf`), pages/settings/search.ts; apps/sysmon/src/core/addOns.ts,
  ui/Diagnostics.tsx, ui/App.tsx, main.tsx, styles.css (`.addon-mark`).
- Tests: ui/shell/src/state/addOnLoad.test.ts (who counts for which host, the words at and below three, the hand-off, reading
  `extends` once per version and dropping removed apps), frame/bridge.liveFrames.test.ts (the mirror follows register and
  unregister), pages/library/addOnLoad.ui.test.ts (appears at the third frame, quiet, nothing with the lab off, the System
  Monitor link and its params, Turn off and its error, the settings section's rows and switch), state/labs.ui.test.ts;
  apps/sysmon/test/addOns.test.tsx (the hand-off read strictly, rows marked, the note and closing it, Numbers with the pond on).
- Left: AK21 itself; an Add-ons order and pause reasons in the settings section (app-kinds.md § 5.1) wait for plugin pausing
  (§ 4.2); a pop-out window counts its own frames, and the Library in the main window does not see them.

## Flow TAB-08: Snooze a tab, pick your own time (`sidebar.html#flow=TAB-08`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Partial" was right): a row's snooze menu (its moon button, or the row menu's
  Snooze…) with Tonight, Tomorrow Morning, This Weekend and Next Week (`snoozeChoices`), each sending
  `sidebar.snooze {id, until}` to the Browser, which keeps any time from a second to 366 days ahead (`validSnoozeUntil`),
  wakes the tab and toasts "… snoozed until …". No way to pick a time of one's own.
- Built: a fifth choice, "Pick a time…", after a separator. It opens a small panel in the menu's place: the kit's DateField
  and TimeField (the browser's own inputs, so their keyboard, picker and the person's 12- or 24-hour clock come with them),
  starting at tomorrow 9:00; the chosen moment said back in the person's clock and zone ("Friday, December 11, 9:00 AM
  GMT+5:30, in 17 hours", from `Intl`) and "Your time zone: …"; Snooze, Cancel and Back (to the four choices). Snooze with a
  time that has passed (or this very minute) shows "That time has already passed. Pick a later one." as an alert under the
  fields, marks them invalid and keeps the panel open; an empty field says "Choose a date and a time." and a time more than a
  year away "Pick a time within a year." (the Browser would drop it). Editing a field takes the line away; nothing flashes
  while a time is typed digit by digit. A good time closes the panel and goes through the very `sidebar.snooze {until}`
  command the four choices use (optimistic snooze, Browser toast, wake). Escape or a press outside closes it without
  snoozing. The snoozed row now says a picked time's clock in Later and in the Inbox: "Tonight 18:30", "Tomorrow 14:15",
  "Nov 7 16:00" (the bare "Tonight", "Tomorrow" and "Nov 7" stay for the menu's own 8 PM / 10 PM and 9:00 mornings).
- The panel is a kit `Popover` with the new `role="dialog"` (ui/kit): labelled "Snooze <title> until", the first field takes
  focus, arrow keys and letters stay with the fields (a menu would take them), Tab stays inside (`modal`). The peeked
  sidebar treats focus in it as focus in a menu, so it does not slide away while a time is picked.
- On by default: it fully works in the shell and the Browser's existing snooze path, needs nothing from the Rust host, sends
  nothing off the device and gives the agent nothing.
- Code: ui/shell/src/state/snoozePick.ts (pure: field values, `defaultPick`, `parsePick`, `checkPick`, `pickWords`,
  `pickAhead`, `zoneName`), frame/sidebar/SnoozePicker.tsx + snoozePick.css, frame/sidebar/rows.tsx (`SnoozeMenu` `onPick`,
  `MenuAt.pick`), frame/Sidebar.tsx (menu → picker, peek focus), state/sidebarModel.ts (`snoozeLabel`), ui/kit/src/components.tsx
  (`Popover` `role="dialog"`).
- Tests: ui/shell/src/state/snoozePick.test.ts (values, default across a year's end, February 30, past, this minute, a
  year, empty, words and zone, how far ahead), state/sidebarModel.test.ts (a picked time's clock; the 9:00 morning case now
  built in local time so it holds in any zone), frame/sidebar/snoozePick.ui.test.ts (from a Day row's moon through the menu
  to the picker and the snooze command, the passed line and recovering from it, empty and too far, Cancel and Back, the
  fifth item only with a picker, the row's "Snoozed until Tomorrow 14:15"), ui/kit/src/popover.test.tsx (a dialog popover:
  label, first field focused, arrows and letters left to the field).
- Left: the mock's Agent-suggested time from the calendar ("after your 5:30 call") and the Undo on the snooze toast are not
  part of this flow (the toast is the Browser's). The Browser's own snooze menu (apps/browser `SNOOZE_PRESETS`) still has
  three presets and no picker. Not looked at in a running Mini window: whether WebKit's native date pop-up blurs the window
  (which would close the panel) is untested; typing in the fields works either way. BUILD.md's TAB-08 row still says
  "Partial".

## Flow TAB-14: Tabs lens, filter by typing (`sidebar.html#flow=TAB-14`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Missing" was stale): a "Filter tabs" search field at the top of the Tabs lens that hid
  rows whose title did not contain the text (case-folded, not accent-folded), kept the order, listed sunk tabs that matched
  (Gravity) and showed "N of M tabs match" in a status line drawn only while typing. Not there: matching by site, accents,
  rows folded into Earlier (they stayed in the fold, unfiltered and uncounted), a "No tabs match" line, the mock's clear
  button, Escape, arrow keys and Enter.
- Built: a row matches when every word typed is in its title or its site (the `example.com` the row shows, no `www`, not the
  path), ignoring case and accents ("cafe" finds "Café", "GITHUB" finds github.com). A row the shell redacted is found only by
  its placeholder title. Matches keep their order (recency, or weight with Gravity on); rows folded into Earlier that match
  list after the others, dimmed, and the Earlier fold steps aside while filtering; sunk tabs that match still come last. The
  line under the field reads "3 of 12 tabs match" or "No tabs match"; it is one polite, atomic live region that is always in
  the list (empty and visually hidden with no query), so a screen reader hears each new count. Escape clears the field, a
  second Escape leaves it for the row in front (else the first row); ↓ moves into the matches, ↑/↓ step through the rows of
  the Tabs lens, ↑ on the first row or Escape on a row while filtering goes back to the field, Enter in the field opens the
  first match and Enter on a row opens that row. A small "Clear filter" button shows while there is text (the platform's
  own search cancel mark is hidden so there is one). Alt+↑/↓ still move a row, and a kin thread keeps its own keys. Typing
  anywhere else, the search pill and ⌘K are unchanged (TAB-28): the field takes no global keys.
- On by default: it fully works in the shell, needs nothing from the Rust host, keeps nothing (the query lives in the list's
  own state and clears when the person leaves the Tabs lens), sends nothing anywhere and gives the agent nothing.
- Code: ui/shell/src/state/tabFilter.ts (pure: `foldText`, `queryWords`, `haystackOf`, `tabMatches`, `filterLens`,
  `filterLine`), frame/sidebar/Thread.tsx (`tabsView`: the field, the count line, Earlier hits; `listKey`, `filterKey`,
  `openFirst`, `clearFilter`), frame/sidebar/thread.css (`.sb-filter-x`, `.sb-filter-n`).
- Tests: state/tabFilter.test.ts (folding, words, site and redacted rows, groups kept in order, the line),
  frame/sidebar/thread.ui.test.ts ("the Tabs lens filter (TAB-14)": title and site with accents, Earlier searched, the polite
  count and "No tabs match", Escape twice, the clear button, arrow keys in and out, Enter in the field and on a row, the field
  only in the Tabs lens and the pill and palette left alone). frame/sidebar/gravity.ui.test.ts now counts the Earlier row in
  "2 of 4 tabs match" and tells the Gravity announcement apart from the count line.
- Left: the Day and Stacks lenses have no filter (the flow is the Tabs lens only); snoozed rows under Later are not
  searched; BUILD.md's TAB-14 row still says Partial. Not looked at in a running Mini window.

## Flow TAB-30: Notes and Recipes put items in the sidebar (`sidebar.html#flow=TAB-30`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Notes and Recipes publish nothing" was stale for Notes): the shell side (rows under
  their app, subtitles, sparks, `sidebar.activate` to the app) and the Terminal, Team board and Agent publishers. Notes
  already published its pinned notes (with Pins as places and Kin), but only those, and only after a change to a pinned
  note. Recipes declared no `shell.sidebar` and published nothing.
- Built, Notes: besides the pinned notes, the worker publishes a handful (5) of recently edited notes that are not pinned,
  titles only (no preview, no menu, no kin): of the 10 most recently edited live notes, the unpinned ones, newest first, so
  the indexed window read gives the same rows as the whole library. It republishes after every create, edit, pin, trash,
  restore and delete, so the rows follow the list; one note never has two rows (a pinned note is only in the pinned rows).
  Picking a row opens the note through the existing `sidebar.activate` handler. Its rows stay private (the app declares
  `privacy: "private"`), so the lock screen and Presenting show placeholders.
- Built, Recipes: the manifest declares `shell.sidebar` with private rows (auto-granted, no review). The worker publishes one
  row per recipe (`recipe:<id>`, kind `item`): recipes running now first (`state.loading`, "Running"), then up to 5 run
  lately, from manual runs and recipe routines' runs, with a fixed word for how it went ("Ran", "Partly done", "Did not
  finish", "Handed to the Agent"); never inputs, outputs, prompts or summaries. A skipped run, a heartbeat routine and a
  deleted or hidden recipe have no row. A run is marked under `running:<runId>` from the start of its steps and the mark is
  dropped at its end whatever happens; it publishes at the start and after the run is remembered, and after a recipe is
  saved (a new title) or deleted, or a recipe routine deleted. A mark older than 30 minutes is not shown and is dropped, and
  a view that opens settles a row the host still keeps as Running from such a run. Picking a row opens the recipe in the
  main view's detail (the sidebar panel hands it to the main view).
- On by default: it fully works end to end with the existing `sidebar.set` call and contract (no sdk or CONTRACT change),
  needs nothing from the Rust host (`shell.sidebar` is auto-granted once declared; the bundled refresh picks up the changed
  manifest), sends nothing off the device and gives the agent nothing new (no new action).
- Clearing: like Terminal, Team board and Agent, the rows are not cleared when a view closes. The host keeps each app's rows
  per workspace by design (CONTRACT § 3.4, so they show before the app loads) and purges them on uninstall; what must not
  outlive its moment, a running recipe, is cleared when its run ends.
- Code: apps/notes/src/core.ts (`recentEntries`, `RECENT_IN_SIDEBAR`, `RECENT_WINDOW`), src/worker.ts (`publishSidebar`),
  manifest.json (the reason); apps/recipes/src/sidebar.ts (pure: `recipeEntries`, `rowId`, `recipeOfRow`, `isLive`,
  `outcomeWord`), src/worker.ts (`execute` with the running mark, `publishSidebar`), src/core.ts (`KEY.running`),
  src/ui/sidebarRows.ts (`useSidebarRows`, `settledRows`), src/ui/App.tsx, src/ui/Sidebar.tsx, manifest.json.
- Tests: apps/notes/test/sidebar.test.ts (recent rows: titles only, a handful, the window, ties; the worker keeps them in
  step through edit, pin, trash, restore and delete), test/places.ui.test.tsx (a recent row opens its note), and the
  sidebar expectations in test/indexed-list.test.ts and test/large-library.test.ts (pinned then recent rows, same as a
  full read); apps/recipes/test/sidebar.test.ts (rows, order, one per recipe, stale marks, no run text; the worker shows
  Running during the steps and the outcome after, clears the mark on a throw, routines, deletes, a missing sidebar never
  fails a run, private rows), test/sidebar-rows.ui.test.tsx (main view and panel open the recipe, stale Running settled).
- Left: the mock's "edited 2 min ago" and Recipes' "25 min · 2 ingredients missing" subtitles are not shown (a relative time
  goes stale in a stored row; the shell's Day layout places rows by `lastActiveAt`). packages/catalog.json keeps the old
  Notes and Recipes manifests until the next app pack. A routine deleted from the Recipes view (which deletes its history
  itself) leaves its recipe's row until the next publish. Not looked at in a running Mini window.

## Flows ENG-07 and ENG-08: Engine per site in Settings, and the old-engine warning (`browse.html#flow=ENG-07`, `#flow=ENG-08`; ENG-08 on by default, ENG-07 list behind labs.enginesites, off)

- What was there on main: ENG-07's rule store, menu items ("Always open {host} in …", "Stop opening {host} in …") and lookup
  order (tab choice → site rule → default) in the Browser (apps/browser/src/engines/model.ts, registry.ts; the rules live in
  the Browser's own storage.kv under `browser.siteEngines`, per workspace). Nothing in Settings read them, so a rule could only be
  removed while on that site. ENG-08's host half: the engine row carries `stale` (`ok`/`warn`/`refused`), `staleDays` and
  `warning` (past 21 days behind upstream Chrome), and past 42 days `available: false` with the refusal in `reason`
  (crates/mini-host/src/engines/er1.rs, engines/mod.rs). The shell never read `stale`, `staleDays` or `warning`; a refused pack
  showed only as a grey "Not available" row.
- Built, ENG-07: Settings › Browser engine › Engine per site lists every rule by site ("harbourline.example · Opens in
  Chromium"), with Remove for each, and one plain line when there are none (how to add one from the site menu). A rule whose
  engine is no longer listed keeps its id and says the engine is not on this computer any more, so it can still be removed.
  Settings reaches the same store the menus write: it mints a Browser token (`POST /apps/dev.mini.browser/token`, the route
  frames already use) and calls `storage.kv` as the Browser (`api.capAs`). Remove is a compare-and-swap against the value just
  read, so a rule the Browser saved at the same moment is kept (three tries, then a plain error, never an overwrite; a plain set
  on a host without compareExchange). The Browser now re-reads its rules on `storage.changed` for that key in its workspace, so
  open tabs follow at once. Search finds "engine per site", "site engine rules" and "always open this site in".
- Built, ENG-08: the engine row shows the host's own count as a chip ("23 days behind"; "Refused · 44 days behind") and the
  host's sentence in a warning banner with one plain line of what to do (past 21 days: it still starts, Mini stops starting an
  engine more than 42 days behind, look in Library › Updates; past 42: look for an update, or make Built-in the default) and See
  updates (Library › Updates). A refused row shows the host's reason once, in that banner, instead of the grey line. The default
  engine reads "Update soon" or "Refused", and a refused default gets a card with See updates and Use Built-in. The switch dialog
  repeats the warning for a stale pack. No age is worked out in the shell: without the host's `staleDays` the chip has no
  number, and without the host's words nothing shows.
- On by default: it uses only routes the host already has, sends nothing off the device (the rules and the engine list are read
  from the local host), and gives the agent nothing: the list is person-only Settings UI, no action or capability was added.
- Lab: the ENG-07 list sits behind Labs › "Engine per site, in Settings" (`labs.enginesites`, off). To share one store with the
  Browser's site menu, Settings takes a Browser token and reads and edits the Browser's own storage as the Browser. The data stays
  on the device, but the shell acting inside an app's private storage is a new pattern, so it waits for a look before it ships on.
  With the lab off nothing is read. The ENG-08 warning is on for everyone.
- Code: ui/shell/src/pages/settings/engineSites.ts (`readSiteRules`, `siteRuleRows`, `browserRulesIo`, `removeSiteRule`),
  engineLogic.ts (`stalenessOf`, `stalePill`, `staleAdvice`), engine.tsx (`SiteRulesGroup`, the row banner and chip, the default
  card, the dialog note), api/client.ts (the stale fields on `EngineInfo`, `capAs`), search.ts; apps/browser/src/engines/registry.ts
  (`rulesChangedElsewhere` and the `storage.changed` listener).
- Tests: ui/shell/src/pages/settings/engineSites.test.ts (17: reading and listing rules, removal with and without
  compare-and-swap and under a concurrent save, the Browser token and kv calls, the stale words and chips, no invented age),
  engineSites.ui.test.ts (11: the list, Remove, the empty line, a gone engine, read and remove errors, the warn and refused rows,
  the refused default and Use Built-in, the dialog), search.test.ts (the new anchors), pages/tests/engines.ui.test.ts (fixtures
  now answer the rules read); apps/browser/src/engines/registry.test.ts (re-read on the store's change, and only for its own key,
  app and workspace).
- Left: no in-place "Update Chromium" (the shell has no engine-update route; See updates opens Library › Updates); no Undo after
  Remove (re-add from the site menu); the list shows the current workspace's rules (the store is per workspace) and refreshes
  when Settings opens, not while a Browser adds a rule; over Relay `capAs` is not relayed, so the list says it could not read
  the rules; screen 74's "this call needs Chromium" banner is not part of these flows.

## Flow SHL-25: Start in the strip (`shell.html#flow=SHL-25`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Partial" was right): the logic. `resolveStage` returns `launcher-strip` when the window
  has no panes and `startInStrip` is on (ui/shell/src/state/stageModeModel.ts), and `wireStageMode` reads the core setting
  `shell.startInStrip` when the window starts (state/stageMode.ts) and asks the desktop for the 300 px strip. Nothing in
  Settings could set it, and the host emits no `settings.changed` for a core-settings save, so the stage reads it once, at start.
- Built: Settings › General has a Window group with the mock's row, "Start in the launcher strip", whose one line says "Open
  Mini as a 300 px strip when it has no panes to restore. From the next start." Its "?" says what the strip is, that a window
  that restores panes opens in full, and names the setting. The switch reads `shell.startInStrip` flat or nested (anything but
  `true` is off) and writes it through the same read-modify-write as every core setting (`useCoreSettings().save`), keeping a
  nested `shell` object's other keys; a failed save is said on the page and the switch stays where the host has it. Settings
  search finds "Window", "Start in the strip", "Start in the launcher strip", "Launcher strip", "Strip" and "Open as a strip"
  and lights up the row (`start-in-strip`).
- On by default: it fully works with what the host already stores (any dotted key is accepted by `PUT /api/v1/settings`), needs
  nothing new from the Rust host, sends nothing off the device and gives the agent nothing (a person-only Settings row; no
  action or capability added). The setting itself stays off until the person turns it on.
- Code: ui/shell/src/pages/settings/General.tsx (the Window group), search.ts (words and the row anchor).
- Tests: ui/shell/src/pages/settings/startInStrip.ui.test.ts (9: the row, its line and help, flat and nested reads, non-true is
  off, on and off writes, nested shape kept, a failed save, and a fresh start after the switch went on or off opening an empty
  window as the strip or in full through `wireStageMode`), search.test.ts (the new anchors; the row-index check covers the row).
- Left: the change applies from the next start, not at once (the host sends no `settings.changed` for a core-settings save, and
  turning it on while Settings is open would have no empty window to change anyway). The mock's second row, "Show the
  restored-session strip", is SHL-28's and is not a setting today, so it is not here. The mock calls the place Settings ›
  Window; it is a Window group inside General rather than a section of its own. The window's last position and screen
  (the mock's third step) are the desktop's, not checked here. Not looked at in a running Mini window.

## Flow TAB-27: Resize, collapse and rail, the hover reveal (`sidebar.html#flow=TAB-27`; on by default, no Labs entry)

- What was there on main (BUILD.md's "no hover/reveal/peek" was stale): with the sidebar hidden, an 8 px strip at the left
  edge (`.sb-edge`) waited 150 ms and slid the sidebar sheet over the panes with no scrim and without moving focus; it left
  with the pointer, Escape closed it, opening something from it closed it, the rail peeked the same way, reduced motion
  turned the slide into a fade, Settings › Appearance › "Sidebar hover reveal" turned it off, and ⌘⌥\ ("Peek at sidebar")
  stayed the keyboard way in. Not there: any stop while presenting, locked or under Glance-safe; a press on the edge (the
  mock's "hover or press"); putting the peek away when a row was picked (activating a tab row focused its pane and left the
  sheet over it); a right-hand edge for right-to-left layouts.
- Built: the pointer peek (edge and rail) is off while Mini is locked, while Presenting is on and while Glance-safe shields
  the window; the edge goes away and a peek already showing, or on its way, is put away. The keyboard shortcut still opens
  the sheet then, as it is a deliberate act. A left press on the edge reveals at once and keeps focus where it was. Picking
  a row in a pointer peek (activate, or a "Back to" place) puts it away; a sheet opened by a click or the keyboard keeps its
  own behaviour. With `dir="rtl"` on the document the edge is on the right and the peek slides in from the right (still a
  fade under reduced motion). The edge is `aria-hidden`: it is a pointer affordance, the shortcut is the accessible way.
  The setting's line and Settings search ("edge reveal", "sidebar peek") say so.
- On by default: it fully works in the shell, needs nothing from the Rust host, keeps only the existing
  `mini.sidebarHoverReveal` preference, sends nothing off the device and gives the agent nothing.
- Code: ui/shell/src/state/sidebarPeekModel.ts (pure: `edgeRevealBlock`, `peekEdge`, `PEEK_DELAY_MS`),
  state/sidebarPeek.ts (`sidebarPeeking`, `edgeRevealBlocked`, `edgeRevealOn`, `putPeekAway`, `currentPeekEdge`),
  frame/Frame.tsx (the edge and the peek timer, press and gating), frame/Sidebar.tsx (`data-edge` on a peek sheet),
  frame/sidebar/commands.ts (a picked row puts the peek away), sidebar.css (`.sb-edge[data-edge="right"]`,
  `.sidebar.sheet[data-edge="right"]`, `sb-in-end`), pages/settings/Appearance.tsx, search.ts, layoutEdit/partRegistry.ts.
- Tests: state/sidebarPeekModel.test.ts (4: each block and its order, the edge by direction, the delay),
  frame/sidebarPeek.ui.test.ts (20: the delayed overlay with no scrim and focus kept, a quick pass does nothing, leaving,
  Escape with focus outside, press and right press, picking a row through `sidebarCommand`, the setting, lock, Presenting and
  Glance-safe each removing the edge and closing a peek, a reveal on its way stopped, the shortcut while presenting, no rail
  peek while presenting, coming back, right-to-left, the stylesheet). The existing frame/sidebarResize.ui.test.ts and
  frame/rail.ui.test.ts still cover the edge, the rail peek and focus handling.
- Left: the direction is read when the edge or sheet draws, so switching `dir` while the sidebar is hidden shows on the next
  draw; Escape pressed inside an app frame does not reach the shell (frames are separate documents), so there the pointer or
  the shortcut puts the peek away; frames (theme packs) that draw their own chrome have no edge, as before; BUILD.md is
  generated and its TAB-27 row still says Partial until the gap report is updated. Not looked at in a running Mini window.

## Flow AGT-11: the Agent's Tasks page gaps (`agent.html#flow=AGT-11`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Partial" was right): in-progress runs with Pause, Take over and Stop, "Waiting for a free
  slot (N of M slots in use)", recent runs and the 7-day bars. Missing were the header's 7-day use, Remove on a queued row, the
  "Opened … in a pane · Undo" toast and the flow's section titles.
- Built: the header reads "Running 2 · queued 1 · 7-day use 61%" (the limit moved to the In progress title, "up to 3 at once",
  and the header's tooltip). 7-day use is `sevenDayUse` on the days the bars already draw: each day's runs against the busiest
  day's, averaged (how full the bars are; the tallest is 100%); nothing new is measured. A queued row that waits in this
  Agent view has Remove: it takes the run out of the queue before it starts through the composer's own Cancel path
  (`AgentSession.stop` while it waits for a slot), so its message is held first in its chat's queue, unsent. Only a session
  still waiting is touched (`waitingSession`), never a running run. The row becomes "Removed from the queue …" with Undo
  (back in line for a free slot, at the end of the line) and Dismiss; Undo shows only while that message is still the held
  first message (`canUndoRemoveWaiting`) and the Undos go when the Tasks page closes. A row queued in another Agent pane
  says so ("remove it there") and has no Remove, since each view keeps its own slots. Trace (open the run in a pane) now asks
  the shell to name it: `openView` takes an optional `undoName` (CONTRACT § 5), and the shell toasts "Opened “Tidy
  Downloads” in a pane" with Undo when the open put a new pane on screen; Undo puts the panes back only while that pane is
  still there and no other layout change was recorded since (`openViewUndoable`). Section titles are the mock's, as small
  capitals headings (kit `.cap`): In progress, Queued for a slot, Last 7 days, then Recent; the header also stopped counting
  this view's own queued runs twice.
- On by default: it fully works in the Agent and the shell, needs nothing from the Rust host, sends nothing new off the device,
  and gives the agent nothing new (Remove only narrows what will run; Undo puts back only what the person queued).
- Code: apps/agent/src/ui/Tasks.tsx (header, `Group`, `QueuedRow`, `RemovedRow`), ui/uiState.ts (`sevenDayUse`,
  `RemovedQueued`, `queueRemoved`), ui/controller.ts (`ownsWaiting`, `canRemoveWaiting`, `removeWaiting`,
  `canUndoRemoveWaiting`, `undoRemoveWaiting`, `forgetRemovedWaiting`), ui/common.tsx (`openRunInPane`), ui/agent.css;
  sdk/types/index.ts and sdk/js/src/ui.ts (`undoName`), ui/shell/src/state/bridgeMsg.ts (parse), state/store.ts
  (`openViewUndoable`), frame/AppFrame.tsx; docs/CONTRACT.md. Tests: apps/agent/test/tasks-page.test.tsx,
  ui/shell/src/state/openUndo.test.ts, state/bridgeMsg.test.ts (undoName), frame/routing.ui.test.ts (the bridge path).
- Left: Remove is not offered for a run queued in another Agent pane (it would need a cross-pane stop by chat, which does not
  exist for runs that have no run id yet). Undo of a Remove puts the run at the end of the line, not back in its old place.
  The pane toast has no Undo when the run view was already open and only re-focused (its iframe already took the new run).
  The mock's "Open" button keeps its shipped label, Trace. 7-day use is relative to the busiest day, not to any limit (the
  agent has no weekly limit to measure against). Not looked at in a running Mini window.

## Flow AGT-23: Fork or branch a chat, the message menu and Compare branches (`agent.html#flow=AGT-23`; on by default, no Labs entry)

- What was there on main: forking a chat at a message (`core/branch.ts` `forkConversation`, a local copy into a new chat,
  the source left as it is), branches inside a chat, the "Forked from" badge and branch bar, and the "◀ 1/2 ▶" stepper on a
  message with versions. Fork was a bare icon on your messages and a "Fork from here" link under an answer, and both forked
  at once. Missing were the ⋯ menu, a confirm card and Compare branches.
- Built, the ⋯ menu: every message of yours and every finished answer has a "More actions" ⋯ button (a menu, Escape or a
  press outside closes it, focus goes back to the button) with Copy (the message, or the answer's reply text, to the
  clipboard, with a toast) and Fork from here (waits, with the reason, while a run is going or queued). It replaces the
  separate fork icon and footer link; Branch and Edit & resend are unchanged.
- No Delete: the Agent has no way to take one message out of a chat (branching and forking keep every turn, by design), so
  the menu leaves Delete out rather than invent one.
- Built, the Fork card: Fork from here opens a small card in the menu that says what the new chat takes, counted with the
  same cut the fork makes (`forkPreview`): "A new chat takes the history up to this message and its reply: 2 messages, 2
  answers.", what comes along (project, pinned items, Plan or Review mode, memory off), that a shared worktree means file
  changes show in both, that only the open branch is copied, and "This chat stays as it is. Nothing is sent and the agent
  does not run." A cut inside summarised turns says so and has no Fork button. Fork / Cancel.
- Built, Compare branches: "Compare branches" in the branch bar (a fork, or a chat with branches) and in the palette (also
  from a chat that has forks) shows the open thread beside another one from where they split: the chat it was forked from,
  the branch it started from, another branch, or a chat forked from it (a picker when there is more than one). A line says
  where they part; each side lists what came after (your messages, the answers' text, notes). Read-only: no composer, no
  switch, nothing written; "Back to chat" or Escape returns. The split is found by item ids, which a fork and a branch keep.
- On by default: it is a core flow that fully works end to end in the Agent app, needs nothing from the Rust host, sends
  nothing off the device (Copy writes to the local clipboard; forking stays the local copy it was) and gives the agent
  nothing new (no new action, nothing runs).
- Code: apps/agent/src/core/branch.ts (`forkPreview`), src/ui/MessageMenu.tsx (menu, `forkCardLines`), src/ui/run/compare.ts
  (`compareChoices`, `splitThreads`, `loadBranchCompare`), src/ui/BranchCompare.tsx, src/ui/Chat.tsx (menu on messages,
  Compare button in `BranchBar`, the compare view), src/ui/parts.tsx (`RunHooks.menu` in the run footer),
  src/ui/controller.ts (`branchCompareChoices`, `loadBranchCompare`), src/ui/CommandPalette.tsx (`chat.compare`),
  src/ui/uiState.ts (`branchCompare`), src/ui/agent.css.
- Tests: apps/agent/test/fork-compare.test.ts (what the fork keeps matches what it copies, the card's sentences, refusals,
  compare choices, split, read only), test/fork-menu-ui.test.tsx (menu items and no Delete, Copy, blocked while running,
  card and Cancel, Fork makes the copy and sends nothing, Compare from a fork and from a branched chat, Back, Escape, palette),
  and the fork steps of test/ui-v2-workspace.test.tsx now go through the menu and the card.
- Left: no Delete (above). The compare view shows answers as their reply text, not steps or tool calls, and does not line
  up turns across the two sides. A run opened on its own (the Run view) has no ⋯ menu, only the thread does. The hub mock's
  one-line summaries per side are not written (that would need the model). Not looked at in a running Mini window.

## Flow SRC-15: Frecency and pinned results in the palette (`command.html#flow=SRC-15`; on by default, no new Labs entry)

- Already on main (LABS-BUILT, "The bar knows the pane, the remaining search flows"): frecency counts from the host's usage
  counters rank similar matches (`state/rank.ts`), pinned results lead the bar under "Pinned" in the order they were pinned
  (all of them with nothing typed, only strong matches while typing), the detail's "Pin to the top" / "Unpin from the top"
  button, and the quiet "Used N times on this device" line beside it (`frame/palette/pins.ts`). Kept on this device
  (`mini.palette.pins`, ids only), up to 9.
- Built, the row menu: a right click on a pinnable row (command, page, app, view, action), or the menu key or Shift+F10 on the
  selected one, opens a kit `Popover` menu at the row with one entry, "Pin “Title” to the top" or "Unpin “Title”", showing
  the pin key. Choosing it pins or unpins and the selection follows the row; focus comes back to the field, so the keys go
  on working. Typing puts an open menu away. Rows that cannot be pinned (a sum, clipboard, snippets) keep the ordinary
  right click.
- Built, the pin key: ⌘⇧P (Ctrl+Shift+P elsewhere) pins or unpins the selected row, read from the physical key, and the
  window never sees it. The ⌘/ sheet lists "Pin or unpin the selected result" and "Open the selected result's menu" under
  Palette while the bar lab is on. The chord is held by nothing in the shell, the Hyper layer or the palette.
- Built, Settings › General › Pinned in the command bar: the pins in pin order by the bar's own titles (read from the
  palette's list, loaded with its module), each with Unpin; Unpin all with two or more; a pin whose result is not listed
  now shows the name in its id and "Not in the bar right now", and can still be taken off. Found by search ("pinned
  results", "unpin", "palette pins").
- On by default: the flow follows "The bar knows the pane" (labs.bar, already on by default), where pinned results have always
  lived; it fully works in the shell, needs nothing from the Rust host, sends nothing off the device (pins are ids in this
  device's storage, the counts are the host's existing local ones) and gives the agent nothing new. No new Labs entry.
- Code: ui/shell/src/frame/palette/pins.ts (`unpinPalette`, `clearPalettePins`, `PIN_KEY`, `isPinKey`, `isRowMenuKey`,
  `pinMenuLabel`, `pinName`), frame/Palette.tsx (`flipPin`, the row menu, the keys), frame/Overlays.tsx (`PIN_ROWS`),
  pages/settings/PalettePins.tsx, pages/settings/General.tsx, pages/settings/search.ts.
- Tests: frame/palette/barRows.test.ts (unpin one or all, the pin key, the menu key, the menu wording, Settings names),
  frame/palette.flows.ui.test.ts (SRC-15: the pin key pins and unpins and the window never sees it; Shift+F10 menu pins; a
  right click on a pinned row offers Unpin; unpinnable rows keep the ordinary right click and typing puts the menu away;
  with the lab off neither key does anything), pages/settings/palettePins.ui.test.ts (pin order and titles, Unpin, Unpin
  all, the group in General only with the lab on, the ⌘/ sheet rows, no chord clash), pages/settings/search.test.ts.
- Left: pins and the menu are in the window's bar only, not the floating palette (as before), and only while "The bar knows
  the pane" is on. The mock's "Hide from recents" entry and its weekly usage chart are not built (the host keeps day counts,
  and there is no hide list). "Used N times" shows for actions and apps, the ids the host counts. BUILD.md's SRC-15 row still
  says Partial. Not looked at in a running Mini window.

## Flows SHL-15 and SHL-19: rename a saved layout, and Undo after delete or apply (`shell.html#flow=SHL-15`, `#flow=SHL-19`; on by default, no Labs entry)

- What was there on main: saved layouts applied, pinned, updated and deleted from the band's layout picker and the sidebar;
  `renameSavedLayout` existed with no control for it; Delete removed a layout with no way back; applying a saved or received
  layout went into the layout history (Undo layout change) but its toast offered no Undo; a bundle that skipped an app said
  only how many ("One app in … was skipped"), and a received one said it twice.
- Built, Rename: a Rename button on each row of Saved layouts turns the row into a field holding the name. Enter (or the
  Rename button) saves; Escape cancels and leaves the picker open, with focus back on that row's Rename. An empty name
  ("A layout needs a name. Type one, or press Escape to keep the old one.") or one another saved layout has, letter case
  aside ("Another saved layout is already called “Review bench”. Pick a different name."), is refused in words under the
  field (an alert, tied to the field with aria-describedby). So the field can own Escape inside a menu, the kit's popup
  manager now leaves Escape to an element marked `data-own-escape` (ui/kit/src/popup.ts `OWN_ESCAPE`); every other Escape
  still closes the menu.
- Built, Delete with Undo: Delete in the picker and in a pinned layout's sidebar menu removes it at once and says
  "Deleted “Name”." with Undo for 10 seconds, which puts it back as it was (same id, name, pin, contents and place in the
  list). Undo never evicts another layout when the list has filled up since; it says so instead.
- Built, Apply with Undo: applying a saved layout (picker, sidebar, palette, Quick Style) or a received one (Shared with me)
  says "Applied “Name”." or "Applied Tomas Reyes’s “Review bench”." with Undo for 10 seconds. Undo puts the arrangement from
  before back only while nothing has changed since: the panes are still exactly what the layout made and no other layout
  change was recorded; otherwise it says "The panes changed since, so nothing was put back." A layout that changed nothing
  has no Undo. A received layout's sidebar and top bar keep their own Undo toast, as before. A team layout applying itself
  (fixed, or Use team layout) gets no panes-only Undo, since its follow choice and other parts go with it.
- Built, skipped apps named: the same toast names each app a bundle could not open ("Notes and Terminal aren’t installed
  here, so they were skipped."), from the app's manifest name or, when it is not installed, from its id. A received layout's
  "N panes skipped" note is no longer repeated in a second toast.
- On by default: it is a core flow that fully works in the shell, needs nothing from the Rust host, sends nothing off the
  device (saved layouts stay in this device's storage; nothing new goes to the Portal) and gives the agent nothing new.
- Code: ui/shell/src/state/savedLayouts.ts (`renameProblem`, `renameSavedLayoutChecked`, `restoreSavedAt`,
  `deleteSavedLayoutUndoable`, `restoreSavedLayout`, `showApplied`, `undoApplied`, `appLabelFromId`, `skippedSentence`),
  state/sharedLayouts.ts (`applyBundle(d, from)`, `applyArrangementNow` through `showApplied`), frame/LayoutPicker.tsx
  (`RenameField`, Rename and Delete buttons), frame/layoutPicker.css (`.lp-rename`), frame/sidebar/PinnedLayouts.tsx (Delete
  with Undo), ui/kit/src/popup.ts (`OWN_ESCAPE`).
- Tests: ui/shell/src/state/layoutNamesUndo.test.ts (refusals, restoring a place, naming skipped apps, rename, Delete and
  its Undo, a full list, Apply and its Undo, Undo refused after a move or a close, no Undo when nothing changed, a received
  layout naming its sender and a skipped app once), ui/shell/src/frame/layoutNames.ui.test.ts (Rename with Enter, refusals
  under the field, Escape keeps the picker open, Delete and Undo from the picker and the sidebar, Apply and Undo from the
  picker and from Shared with me), ui/kit/src/popup.test.ts (the Escape opt-out), and the skipped-app expectation in
  state/savedLayouts.test.ts now reads the named sentence.
- Left: the mock's "Install Terminal first?" step (applying a layout that needs a missing app offers to install it) is not
  built; the layout still applies without that app and now names it. The picker keeps its row of icon buttons rather than
  the mock's ⋯ menu, and the sidebar's menu has no Rename yet. Recipe launches still count the apps they left out. Not looked
  at in a running Mini window.

## Flows SRC-13 and SRC-06: Quit while work is running, and confirming risky bar rows (`command.html#flow=SRC-13`, `#flow=SRC-06`; on by default, no Labs entry)

- What was there on main: Quit Mini in the bar quit at once. A risky action (one that sends data out or deletes) had a
  confirm step in its form, but only with the lab "The bar knows the pane" on and never in the floating palette; commands
  of Mini's own that throw something away (Forget this hour or today's tape, Cancel recording, Clear Clipboard History) and
  quick verbs ran on the first press.
- Built, SRC-13: choosing Quit Mini in the window's bar while an Agent run, a download or an app's tracked job is running
  opens the shell's confirm dialog: "Quit Mini?", "Two things are still running. Quitting stops them.", one line for each
  (as the island names it, at most five, then "and N more"), Cancel and a danger Quit anyway. Only Quit anyway quits; with
  nothing running Quit quits at once as before. What counts is only what the shell already knows: the island's list and the
  sidebar's live runs, merged as the Pointer tail merges them; approvals, timers, media, voice and plain notices are left out.
- Built, SRC-06: the confirm step is the core flow, in every bar, whatever the lab says, and in the floating palette too
  (its 680 px window hides the detail, so the detail comes up over the foot of the list while it asks). The same one-line
  step ("… Run it?", its own button, Back; Escape backs out; moving or typing puts it away) now also covers a command or
  system command the shell already marks as throwing something away (`commandRisky`, the mark voice uses), naming what it
  does from its own line and that it may not be undone, a quick verb whose action sends data out or deletes (Add a board
  task: the Board's create action is `external`), and a search hit's own Run (a recipe, a bot) when its action is risky.
  Ordinary rows run as before. Confirms only add a step; nothing new can run.
- On by default: both are core flows that fully work end to end in the shell, need nothing from the Rust host (Quit still
  sends the same `menubar.action quit`), send nothing off the device and give the agent nothing new.
- Code: ui/shell/src/state/quitAsk.ts (`runningWorkFrom`, `quitQuestion`, `quitOrAsk`), frame/palette/quit.ts
  (`quitFromBar`, loaded on the press so the bar's chunk keeps its old module graph; if it cannot load, Quit quits as before), frame/palette/barRows.ts (`commandAsks`, `commandAskSentence`), frame/Palette.tsx (`runSystem`, the `ask`
  step, `confirmRisky: true`, Escape), frame/palette/bar.css (`.pal-detail.asking`), state/store.ts (`confirmDlg.list`),
  frame/Overlays.tsx (`ConfirmDialog` list).
- Tests: ui/shell/src/state/quitAsk.test.ts, frame/palette/barRows.test.ts (`commandAsks`, `commandAskSentence`),
  frame/palette.confirms.ui.test.ts (quit at once, ask with Cancel and Quit anyway, timers and media are not work, the
  floating palette; Clear Clipboard History, a tape command, Back, Escape, moving rows, lab off, floating palette), and two
  tests updated for the new behaviour: palette.flows.ui.test.ts (with the lab off a risky action now asks) and
  palette.omni.ui.test.ts (Add a board task asks before it runs).
- Left: the floating palette cannot see what runs in the window (activities reach the main window only), so its Quit still
  quits at once; asking there would need the host to pass the running list or bring the main window forward. Quit from the
  menu bar popover and the app menu (⌘Q) is the host's and does not ask. The clipboard scope's own "Clear clipboard
  history" buttons still clear on the press. BUILD.md's two rows still say Partial (that file is generated). Not looked at
  in a running Mini window.

## Flows ACC-10 and ACC-22: say which workspace you switched to, and a New tab start page (`start.html#flow=ACC-10`, `#flow=ACC-22`; on by default, no Labs entry)

- Found on main: Next and Previous workspace were already palette commands with default keys (Ctrl+Shift+] and
  Ctrl+Shift+[ on every platform, plus Alt+Shift+Arrow outside text fields and a two-finger swipe on the sidebar), and
  the keys were in Settings › Shortcuts. Missing: anything after the switch said where you landed; the ⌘/ sheet named the
  keys only as fixed words; the switcher menu had no Next or Previous. Settings › General › Start page had no New tab, and
  the organisation-locked row read "Your organization decides…".
- Built, ACC-10: every step (key, palette, switcher menu, swipe) goes through `stepWorkspace`, which, once the switch has
  landed, raises one toast that names the workspace now open, which way the step went and the key that goes back, as the
  mock writes it: "Atlas · Next workspace. Press Ctrl+Shift+[ to go back." (⌃⇧[ on a Mac). The key is the person's own
  binding now, and the sentence is left out when they removed it. Quick steps replace the toast rather than stack one per
  workspace; a failed switch says only why (the existing failure toast). Toasts sit in a polite live region, so a screen
  reader hears it without being cut off. The switcher menu gains Next workspace and Previous workspace (with their keys,
  only when there is more than one workspace), and the ⌘/ sheet lists both by their keys as they are now. The mock's
  ⌃⌥←/→ is kept as Ctrl+Shift+[/]: Ctrl+Alt+Arrow is already pane arrangement.
- Built, ACC-22: the start page choice gains New tab (after the Dashboard, only when the Browser is installed). At start it
  opens the Browser and asks it for a blank tab, as ⌘T does (the frame's `browser.newTab` command). Choosing any start page
  says "Saved. Mini opens there next time." Locked by an organisation, the row reads as the mock has it: "Set by your
  organisation", "Your admin chose this. You can still open a new tab any time.", and beside it a lock with the
  organisation and its choice ("Fieldwork Studio · Dashboard").
- On by default: a core flow that fully works in the shell, needs nothing from the Rust host (the host already stores any
  start page string, and keeps refusing a change while the organisation locks it), sends nothing off the device and gives
  the agent nothing new.
- Code: ui/shell/src/state/workspaceStepModel.ts (`switchedWords`, `backCommand`), state/workspaceStep.ts (the toast),
  frame/sidebar/WorkspaceMenu.tsx (Next and Previous), frame/Overlays.tsx (sheet rows), state/startPage.ts (`NEW_TAB_START`,
  `startLabel`, `lockedStartLine`, the `newtab` target), state/store.ts (`openNewTabStart` at boot),
  pages/settings/General.tsx (the option, the Saved toast, the locked copy), pages/settings/search.ts ("New tab start page").
- Tests: state/workspaceStep.test.ts and state/startPage.test.ts (the words, the option order, the target, the locked
  line); frame/workspaceSwitch.ui.test.ts (palette Next and Previous with the toast, an organisation's workspace, the polite
  region, replacing, a moved and a removed key, a failed switch, one workspace, the switcher menu, the ⌘/ sheet);
  pages/tests/settings.live.test.ts (New tab offered and saved with the toast, none without the Browser, the locked copy);
  state/storeBootstrap.test.ts (New tab opens the Browser and asks for a blank tab; nothing without the Browser);
  frame/palette.keyboard.ui.test.ts now expects the two workspace keys on the ⌘/ sheet; search.test.ts the new words.
- Left: the native menu bar (Rust host) has no Next or Previous workspace item; the menu here is the sidebar's switcher.
  The host's `home` (a fresh profile with no Dashboard, or an organisation's `newtab` over a Dashboard choice) still opens
  nothing extra and reads as New tab; making it open a blank tab too would change a fresh profile's first start, so it is
  left. The mock's New tab line ("A search field and the next few things you might do") belongs to ACC-23's start page,
  not built here. Not looked at in a running Mini window.

## Flow SRC-10: Clipboard history, the safe parts (`command.html#flow=SRC-10`; on by default, no Labs entry)

- Found on main: the desktop host keeps the last 50 text copies in memory (polled only while Mini is in front or the
  palette is shown) and pushes them to the palette and the main window; the Clipboard scope lists them, Enter copies the
  text again, and Clear Clipboard History (scope button, detail button, system command) clears the history and the
  pasteboard. Nothing was ever left out, and there was no way to turn the history off.
- Built, keep secrets out: every push goes through `parseClipboard`, which drops a copy the desktop marks as concealed or
  transient (`concealed`, `transient`, or pasteboard `types` such as `org.nspasteboard.ConcealedType`) and a copy that a
  conservative check reads as a secret: a one-time code (4 to 8 digits, or "123 456") in a short text beside a code cue
  ("verification code", "OTP", "your code is", "PIN"), a private key block (PEM, OpenSSH, PGP, PuTTY), a token of a known
  shape (GitHub, GitLab, Slack, AWS key id, Google API key, Stripe, Anthropic, OpenAI, npm, SendGrid, a signed JWT, a
  Bearer header), a password or secret written as `name: value` / `NAME=value` with a digit in the value (or a long one),
  and a web address carrying a password. Ordinary text, short numbers, sentences about passwords and type annotations
  (`token: string`) are kept. Nothing filtered is logged or stored: only how many copies of the latest push were left out
  is counted, in memory, and the Clipboard scope says "2 copies that looked like passwords, codes or keys were not kept."
  The desktop sends no concealed mark today, so on this build the text check is what works; a password that looks like an
  ordinary word is still kept, and Settings says so.
- Built, Keep clipboard history: Settings › Privacy and data › Clipboard history (desktop app only) has the switch (on,
  as Mini has always behaved) and Clear history. Off clears the history and what is copied now (the host's existing
  `clipboard.clear`) and drops every later push, in the main window and the floating palette; on again saves the moment,
  and copies made before it (which the host kept in memory while off) are never shown. The choice is the core setting
  `clipboardHistory` (`{ keep, from }`); a window lists nothing until it has read it, so an Off never flashes copies. The
  main window reads it at start and on `settings.changed`; the floating palette reads it afresh (past the settings cache)
  each time it is shown. With it off the Clipboard scope says "Clipboard history is off" with Turn on, as the mock has it
  (the mock's opt-in is kept as an on-by-default switch, per BUILD.md). Settings search finds "Keep clipboard history",
  "Clear clipboard history", "Clipboard" and "Pasteboard".
- On by default: what was built fully works in the shell, needs nothing from the Rust host (it uses the pushes and the
  `clipboard.clear` message that were already there), sends nothing off the device and gives the agent nothing new; it
  only shows less than before.
- Code: ui/shell/src/state/clipKeep.ts (`secretReason`, `markedConcealed`, `keepable`, `parseClipKeep`, `heldLine`),
  state/desktopBridge.ts (`parseClipboard`, `clipboardKeep`, `clipboardHeld`, `shownClipboard`, `applyClipboardKeep`),
  state/clipKeepStore.ts (`loadClipKeep`, `wireClipKeep`, `setKeepClipboard`), frame/Frame.tsx (wire),
  frame/Palette.tsx (the off banner, the left-out line), frame/palette.css (`.pal-clip-held`),
  pages/settings/PrivacyClipboard.tsx, pages/settings/Privacy.tsx, pages/settings/search.ts.
- Tests: ui/shell/src/state/clipKeep.test.ts (what is and is not a secret, the mark, the choice, the line),
  state/clipKeepStore.test.ts (read, offline, fresh read, `settings.changed`, off clears and saves, on starts from now, a
  failed save, a read in flight), state/desktopBridge.test.ts (left out and counted, nothing shown until read, off, on
  again, Clear and lock), frame/palette.clipboard.ui.test.ts (rows and the left-out line, off with Turn on, read afresh on
  show), pages/settings/privacyClipboard.ui.test.ts (desktop only, switch, off, Clear), pages/settings/search.test.ts.
- Left: Enter still copies rather than pastes into the front app, and copies are watched only while Mini is in front;
  both need the Rust host. The host itself still reads every copy and keeps the last 50 in its memory (cleared on lock and
  Clear) even when they are filtered or the switch is off; the shell only never shows or keeps them. A host-side change
  would read the pasteboard's concealed and transient types (and skip them before storing), stop polling while the switch
  is off, and offer a clear that leaves what is copied now in place (today turning the switch off empties the pasteboard
  too, as Clear does). Copies from Mini's own Vault go through the system clipboard with no mark the shell can see, so a
  Vault password is kept unless it looks like a secret; the Vault telling the shell, or the host marking its copies, is
  left. BUILD.md's row still says Partial (that file is generated). Not looked at in a running Mini window.

## Flow SRC-11: Snippets, emoji and symbols (`command.html#flow=SRC-11`; on by default, no Labs entry)

- Already on main: the palette's Snippets and Emoji scopes, three built-in snippets, a "New snippet" form kept on this device
  (`mini.palette.snippets.v1`), `{date}`, `{time}`, `{datetime}` and `{clipboard}`, twelve symbols, and every pick copied.
- Built, blanks: any other `{name}` in a snippet (a letter, then up to 31 letters, digits, spaces, `_` or `-`; at most 8 per
  snippet; JSON braces and `{ x }` stay as written) is asked for before the snippet is used, in a small form in place of the
  list: one field per blank, a live preview of the text as it will land, Back or Escape to the list, Return to use it.
- Built, `{clipboard}` from the history only: it fills from the newest entry of the clipboard history the shell already holds
  (`clipboardHistory`), never a read of the system clipboard. With nothing in the history it becomes one of the blanks.
- Built, symbols: a static list in the repo of 352 entries (arrows, maths, currency, typography, keyboard and media keys,
  the Greek alphabet with variant forms, and 30 emoji), each with a name, aliases people type ("->", "ne", "alt", "rupee"),
  its group and its code point, all searchable ("greek small pi", "U+2192"). The Emoji scope lists them all; the All scope
  shows at most five strong matches for two or more typed characters, so they never crowd out apps and actions. The row
  reads "→ Right arrow" over "Arrows · U+2192". The twelve old names are kept.
- Built, insert at the cursor: the palette notes where the keyboard was when it opened. A snippet or symbol picked then goes
  in at that caret (replacing a selection there) when it was a text field of Mini: a field on one of the shell's own pages is
  filled in place (its caret kept, since the palette's field takes the selection), and an app's pane is asked with
  `command text.insert {text}` (CONTRACT § 5, "Inserting text at the cursor"), which the SDK answers by itself for every app.
  Otherwise, or when the field would not take it (a password field, a read-only one, an older app), it is copied as before.
  The toast says which: "Inserted → at the cursor." or "Copied →"; "Inserted “Meeting follow-up” at the cursor." or
  "Copied “Meeting follow-up”.". The floating palette (its own window) still copies, quietly, as before.
- On by default: the flow works end to end in the shell and the SDK, needs nothing from the Rust host, sends nothing off the
  device (text goes into Mini's own field or the clipboard; `{clipboard}` now reads less than before) and gives the agent
  nothing new: `text.insert` can be declared by no manifest, so the host never routes it, and the SDK refuses one that
  carries an invocation, a task or an actor. No new Labs entry.
- Code: ui/shell/src/frame/palette/content.ts (`snippetFields`, `expandSnippet`, `latestClipboard`, `snippetPlaceholders`),
  frame/palette/symbols.ts (`SYMBOLS`, `symbolMatches`, `codePoint`), frame/palette/insert.ts (`caretSpot`, `putAtCaret`,
  `deliverText`), frame/palette/SnippetFill.tsx, frame/Palette.tsx (`pickSnippet`, `finishSnippet`, `deliver`, `symbolItem`),
  frame/palette.css (`.pal-fill`); sdk/types/textInsert.ts (`TEXT_INSERT`, `insertAtCaret`, `isTypingField`, shared),
  sdk/js/src/textInsert.ts and sdk/js/src/mini.ts (the SDK's own answer); docs/CONTRACT.md.
- Tests: frame/palette/content.test.ts (blanks, device placeholders, the clipboard history, the symbols list and its search),
  frame/palette/insert.test.ts (where the caret was, a shell field, a pane's answer, copy and the toasts),
  frame/palette.snippets.ui.test.ts (the Emoji scope, the All scope's few matches, a symbol inserted into a focused textarea,
  copied with no field or a password field, a pane asked with no task or actor and copied when it says no, the blanks form
  with preview, Insert and Copy, Escape and Back, `{clipboard}` asked or filled), frame/palette.ui.test.ts (the clipboard
  placeholder reads the history, never the system clipboard), sdk/js/test/textInsert.test.ts (the check, caret and selection
  handling, editable regions, password and read-only fields refused, a run's call refused, an app's own handler wins).
- Left: typing a snippet or symbol into other apps on the computer (outside Mini) needs the Rust host to post keystrokes or
  paste into the front app, and is not built; neither is the floating palette inserting into Mini's main window. Snippets
  cannot be edited or deleted from the palette yet (only added), and there is no `{cursor}` placeholder. Web pages shown by
  the Browser's native engine are not reached by `text.insert` (the SDK cannot see them), so a pick there is copied.
  BUILD.md's SRC-11 row still says Partial. Not looked at in a running Mini window.

## Flow AGT-02: Ask and watch a run, the live step and the run footer (`agent.html#flow=AGT-02`; on by default, no Labs entry)

- Already on main: streaming, the step list with tool names, the island's live line (platform/common.ts `islandText`) and
  a footer under a finished run with its time, tokens and model. Missing were the two parts below.
- Built, the live row: the sidebar's row for a running run names the step it is on, the same title the step list shows and
  the island carries, as one line of plain words shortened to 48 characters with an ellipsis ("Comparing 212 rows…").
  Between steps, before the first one, or when the Agent has no copy of the run, it says "Working…" as before; waiting
  and interrupted rows keep "Needs your approval" and "Interrupted". The title goes on the Agent's existing sidebar
  channel (`mini.sidebar.set`), only for a run the person started (not a bot's trigger, webhook or handoff, not a
  sub-agent) that may share what it does (`runMayShare`: not walled in a Room, a private tab or Incognito).
- Built, the footer: under a finished run the existing footer now leads with "4 steps · 3.3 s · nothing changed on your
  Mac", then the tokens and model as before. What changed comes only from the run's record: files written (`Run.files`,
  each counted once), tabs opened (`browser.open`, `browser.tab.new`), messages sent (`send_publish` steps), actions on
  pages (browser clicks and typing; moving or scrolling a page does not count), memories saved, and any other write that
  took effect; sub-agent runs are counted when their records are loaded. Simulated, refused, failed and blocked steps are
  left out. "Nothing changed" is said only when the record shows none and nothing in it is unknown; a local agent's own
  work, a write whose effect is unknown (`unsettled`, cut off or stopped) or a sub-task whose record is not here makes it
  "changes not known", or the counted changes plus "maybe more".
- On by default: it lives entirely in the Agent app, needs nothing from the Rust host, sends nothing new off the device
  (the step title already reaches the shell through the island), and gives the agent nothing new.
- Code: apps/agent/src/ui/run/summary.ts (`liveStepTitle`, `liveRowTitle`, `runChanges`, `changesLine`,
  `runSummaryLine`), ui/sidebar.ts (`chatEntries` takes the runs; `publishSidebar` passes them), ui/parts.tsx
  (`RunFooter`).
- Tests: apps/agent/test/run-summary.test.ts (the step title, shortening, plain words, the fallbacks, person-started and
  shareable runs only, the sidebar row and its update through `publishSidebar`; each kind of change, what does not count,
  the unknown cases, sub-agent runs; the footer line), apps/agent/test/run-footer.test.tsx (the footer in the thread, with
  the time said once and none while the run is going).
- Left: the mock's "Receipt ready" chip after the answer is not part of this. Not looked at in a running Mini window.

## Flow AGT-09: Pause, cancel and take over a run, the Halted safely card (`agent.html#flow=AGT-09`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Partial" was right): Pause, Resume, Take over, Hand back and Stop as separate inline
  buttons on a Tasks row and in the run page's header, and the composer's "Paused / You took this run over" note. A stopped
  run said only "Stopped." (or "Stopped at the cost budget." / "Stopped at the token budget." / "Reached the step limit").
- Built: (1) The Halted safely card under a stopped run in the thread, and on the run page in place of the old one-line
  limit note. It says why it halted (the person's stop or which limit, from `Run.reason`), what it finished last ("It
  finished “Move invoice-0912.pdf” and stopped before the next step."), and counts what was left from the run's own record:
  an approved plan it carried out, else the model's checklist, else the last parallel batch of sub-agents ("5 of 11
  checklist items are done; 6 are left.", the first three open items listed). Where nothing can be counted it names the step
  it stopped at ("It finished step 3 of 4, … It was stopped during step 4, …"). "What went through" lists the changes that
  did go through (`changesMade`, so reads, simulated and unsettled steps are not claimed). The title drops "safely" and a
  warning line is added when a changing step was cut off half way, did not settle, or was stopped while it waited for an
  approval someone may still give (that step's own error, from core/loop.ts, is quoted). The card keeps Retry, or Continue
  on a step-limit stop, and adds "Look at where it stopped" (the trace in a pane). A paused or taken-over run shows the same
  card while it holds ("… is holding before the next step"), with Resume or Hand back, and Stop, as the mock's last screen.
  (2) A going run's Tasks row has one menu (Control, or "Resume…" / "Hand back…" while it holds) with Pause / Cancel pause /
  Resume, Take over / Hand back and Stop, each with one help sentence under it; Stop also stays on the row, as the AGT-11
  mock draws it. The menu is the kit `Popover` (arrow keys, Home, End, Escape, Tab out); every item calls the control the
  row always had, and the palette's Stop (mod+.) and the sidebar's Stop run are unchanged. The run page header keeps its
  inline buttons.
- On by default: it fully works inside the Agent, needs nothing from the Rust host, sends nothing new off the device, and
  gives the agent nothing new (the card only reads the run; the menu only regroups the existing controls).
- Code: apps/agent/src/ui/halted.ts (`haltedSummary`, `haltedBatch`, `haltedWhy`), ui/HaltedCard.tsx, ui/parts.tsx
  (`RunBody`, `PausedActions`), ui/RunView.tsx, ui/runControls.ts (`runControls`), ui/Tasks.tsx (`RunMenu`), ui/agent.css.
  Tests: apps/agent/test/halted.test.ts (the words and the menu's controls), test/halted-ui.test.tsx (card in the thread and
  on the run page, the row menu), test/ui-wave2.test.tsx (Retry and Continue now found in the card).
- Left: the card cannot say "files" or "moved" as the mock does: it counts the plan, checklist or batch in their own words,
  and changes by step title. A run that keeps no plan, checklist or batch has nothing to count as left, so the card names the
  step it stopped at instead. A sub-agent's own steps are not looked into (a stopped delegate does not by itself drop
  "safely"). The Tasks list's Recent rows have no card (a run summary does not carry the reason or steps); open the chat or
  the trace. The run page header keeps inline buttons rather than the row menu. Not looked at in a running Mini window.

## Flows ONB-15 and SHL-22: Replay the welcome tour, and Restore default layout with a confirm (`start.html#flow=ONB-15`, `shell.html#flow=SHL-22`; on by default, no Labs entry)

- What was there on main: Settings › General › Welcome tour had a "Replay" button that opened first-time setup again (the
  onboarding page, with its questions); there was no tour of its own. "Restore default layout" and "Undo layout change"
  were palette commands; Restore acted at once and its toast's Undo was the only way back.
- Built: (1) Replay tour. The row now reads "A short walk through the sidebar, palette and agent, in first run's steps.
  Nothing is changed or reinstalled." with a "Replay tour" button, and the palette lists "Replay tour". Both start a tour
  over the shell as it is: one card per step of a first run on the personal path (welcome, workspace, team, engine, apps,
  model, taken from `FLOWS.me` so the two cannot drift apart), each saying what that step set and where it lives now, with
  a ring round the part of the shell it is about when that part is on screen (the command bar's button, the workspace
  name, the sidebar's apps, the agent's button). "Tour · 2 of 6", Close, Back, Next and Done; Escape or Close ends it at
  any step. It asks none of first run's questions, has no fields, saves nothing (no setting, no first-run progress, no
  onboarded flag, no layout change, nothing installed), and ends where it began, with focus back on what had it.
  First-time setup itself is still in the palette as "Welcome to Mini". (2) In the palette, "Restore default layout" now
  asks one line first: "Put the panes back to the default? Undo stays in the toast.", with Restore and Back (Escape backs
  out of the line, as for every confirm step in the bar). Restore runs the same restore as before, toast and Undo
  included. With the panes already the default there is nothing to ask and it says so as before; a palette in its own
  window, which cannot see the main window's panes, always asks. "Undo layout change" runs at once, as before. The
  window menu's command by name is unchanged (it acts at once, the toast's Undo still the way back).
- On by default: both parts fully work in the shell, need nothing from the Rust host, send nothing off the device and give
  the agent nothing new (the tour only shows cards; the confirm only adds a question in front of an existing command).
- Code: ui/shell/src/state/welcomeTour.ts (`TOUR_CARDS`, `TOUR_STEPS`, `moveTour`, `startTour`, `stepTour`),
  frame/WelcomeTour.tsx + welcomeTour.css (the card and ring, held over native pages), frame/tourCommands.ts (palette
  "Replay tour", registered in commands.ts), frame/FrameOverlays.tsx (mount), pages/settings/General.tsx (the row);
  frame/paneCommands.ts (`COMMAND_QUESTIONS`, `commandQuestion`), state/store.ts (`layoutIsDefault`), frame/Palette.tsx
  (the ask step takes a command's own question and button, with no "Run it?").
- Tests: state/welcomeTour.test.ts (steps equal first run's, no questions, moves, nothing stored, focus back),
  frame/welcomeTour.ui.test.ts (the Settings row starts it in place with no navigation and no save, Next/Back through every
  step, Done, Escape and Close at any step, the ring, the palette command), frame/restoreAsk.ui.test.ts (the line, Restore
  and the toast's Undo, Back, Escape, Undo layout change at once, nothing to ask at the default; bar lab on and off),
  frame/paneCommands.ui.test.ts (`commandQuestion`), frame/palette.preview.ui.test.ts (Return now asks, Restore commits),
  frame/popups.audit.test.ts (the tour's card registered for occlusion).
- Left: the mock's toast "Starting the tour. Nothing will be reinstalled." is said on the card instead ("Nothing is changed
  or reinstalled by this tour."). The org and portal paths' extra first-run steps (account, managed, portal) are not
  toured; the tour follows the personal path. The card sits at the foot of the window rather than beside what it points
  at. The mock's layout-history list (last 4 changes) and Redo in the toast are not part of this. Not looked at in a
  running Mini window.

## Flow TAB-31: Keyboard reorder in the sidebar, lifted state and Escape to cancel (`sidebar.html#flow=TAB-31`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Partial" was right): `keyMove` in frame/sidebar/dnd.ts, Alt+↑/↓ on a row's button
  moves it past its neighbour in the same list (`data-sibs`) and announces "Moved X above Y" or "X is already first/last".
  Each press is sent to the app at once (`sidebar.move`), so there was no lifted state and no Escape to cancel. Space on a
  row opened it, as Enter does.
- Built: Space on a row lifts it (the mock draws no move handle, so the row itself is the handle): the row is ringed in the
  accent (`.kb-lifted`) and "Picked up X, position 2 of 4. Use the up and down arrows to move it, Space or Enter to drop it,
  Escape to cancel." is said politely. ↑/↓ (and Home/End; Alt with an arrow does the same while lifted) move a placeholder,
  the same drop hairline a pointer drag shows, among the rows a drag could also place it among (same app and kind, not
  redacted), each step said as "X, moved to position 1 of 4" ("back at", "already first/last" at the ends). Space or Enter
  drops it and only then sends one `sidebar.move`, with the same `{order, groupId?}` a pointer drop there sends
  ("Dropped X at position 1 of 4, above Y."); dropping where it started sends nothing. Escape puts it back and sends nothing
  ("Move cancelled. X is back at position 2 of 4."), and the Escape goes no further (Commons, the Tabs lens filter and Kin
  do not also take it). Tabbing or clicking away from the lifted row, starting a pointer drag, or the row going away cancels
  the lift. Space's keyup is eaten so the lift never also opens the row; Enter on a row that is not lifted still opens it.
  Alt+↑/↓ stays the one-step quick move. Focus stays on the moved row: after a keyboard move (lifted or quick) the row takes
  focus back for a moment if the app's reorder moved its node and focus fell to the page. Pointer drag is unchanged.
- On by default: a core flow that fully works in the shell, needs nothing from the Rust host (it sends the same
  `sidebar.move` the existing drag and Alt+arrow moves send), sends nothing off the device and gives the agent nothing.
- Code: ui/shell/src/frame/sidebar/dnd.ts (keyboard section: `sbKeyLift`, `liftList`, `liftRow`, `liftTo`, `liftDrop`,
  `liftArgs`, `keyLift`, `keyLiftUp`, `keyLiftBlur`, `cancelKeyLift`, `keepFocusOn`, `restoreRowFocus`; `startDrag` cancels a
  lift), frame/sidebar/rows.tsx (`EntryRow`: the keys, the hairline from either drag, focus kept, `aria-keyshortcuts` adds
  Space), sidebar.css (`.sb-item.kb-lifted`), frame/sidebar/Thread.tsx (comment only: the Tabs lens already leaves keys that
  come taken).
- Tests: frame/sidebar/dnd.ui.test.ts ("keyboard lift (TAB-31)": the list a row is lifted among, the placeholder and its
  ends, the args a drop sends; on rendered rows: Space, arrows, the hairline, one move on Space, the words said, Enter drops
  without opening, Home/End and Alt+arrows while lifted, Escape sends nothing and stops there, dropping in place, blur and
  pointer drag cancel, a row alone, focus given back after the app's reorder); frame/sidebar/thread.ui.test.ts (a lifted row
  in the Tabs lens keeps the arrows and Escape from the lens's own keys).
- Left: the placeholder is the hairline, not a gap the rows open up for it (the rows only move once the app republishes after
  the drop). A row is lifted within its own list only: not into a folder or another app's list (the pointer drag and its
  folder drop still do that). Lanes' chips (Rooms) keep their own keys. Not looked at in a running Mini window or with a real
  screen reader; BUILD.md's TAB-31 row still says Partial.

## Flow AGT-04: Steer or queue during a run, asked at the moment (`agent.html#flow=AGT-04`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Partial" was right): steering and queueing both worked, through the `how` the
  composer passes to `send` (session.ts queues a message for the next turn or hands it to the running turn). The Agent
  setting `followUp` (queue, the default, or steer) chose one without asking, Alt+Enter did the other, and the chips under
  the box ("Queued:" / "Steers next:") could flip, edit, reorder or remove a waiting message.
- Built: a message sent while a run is going (Enter or the send button) now puts a choice inline at the composer, above the
  box: the message quoted on one line, then "Steer now" ("The agent stops its current reply and takes this in at once.")
  and "Queue for next" ("This run carries on as it is; your message is sent when it is done."), each help line under its
  button, and a footer naming Esc, Alt+Enter and the setting. It is a `fieldset` with a legend; the keyboard starts on
  Steer now, the arrow keys and Home/End move between the two, Enter or Space picks, a held (repeating) Enter never picks,
  and Escape (on the choice or back in the box) takes the choice down with the words still in the box and the caret at
  their end. An edit to the words, or the run ending, also takes it down; nothing is sent until a button is pressed.
  Alt+Enter steers without asking (from the box or from the choice). `/` commands that only change something here
  (`/model`, `/pin`, `/export`, `/goal` …, and `/schedule`) are never held behind the question; a message, a template, a
  skill and `/plan …` with words are. The chips after the choice are unchanged. The setting gains `ask` (Ask each time),
  now the default, beside `queue` (always queue) and `steer` (always steer); a saved Queue or Steer keeps working as
  before, with Alt+Enter flipping it. The run's own default (`AgentSettings.followUp`, used by sends that come with no
  answer, such as a starter chip) stays `queue` while the setting asks. Manifest 1.14.0 -> 1.15.0.
- On by default: it fully works inside the Agent, needs nothing from the Rust host (the setting is a manifest enum the
  shell already renders), sends nothing new off the device, and gives the agent nothing new (both answers are the
  existing steer and queue paths).
- Code: apps/agent/src/ui/steerAskModel.ts (`sendWhileRunning`, `needsHow`, `runningWords`, `STEER_ASK_OPTIONS`),
  ui/SteerAsk.tsx (the choice), ui/Composer.tsx (`sendText`'s `chosen`, `pickHow`, `backToBox`), core/settings.ts
  (`FollowUpChoice`, `followUpChoice`), ui/controller.ts (`followUpDefault` returns the setting), ui/Panel.tsx and
  ui/shadesModel.ts (running placeholders), ui/agent.css (`.ag-steer-ask`), manifest.json (`followUp`). Tests:
  apps/agent/test/steer-ask.test.tsx (the setting, the model, and the choice in the composer: both answers, keyboard,
  Escape, Alt+Enter, the send button, a run ending, commands, Always queue / Always steer), test/ui-wave2.test.tsx (with
  the real controller: Queue for next lands as a "Queued:" chip, Steer now reaches the run as a steer; the /skill
  follow-up test now answers the choice).
- Left: the Settings row shows the enum's raw values (ask, queue, steer) because the shell's generated settings field has
  no option labels; the description spells them out as Ask each time, always queue and always steer. The choice offers no
  "always do this" shortcut on the spot. Not looked at in a running Mini window.

## Flow AGT-18: What this run received, sizes and the summary card (`agent.html#flow=AGT-18`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Partial" was right): the context review above the composer (Prompt 35) with each
  item's kind, why it is included, revision, scope and size in bytes, Remove / Put back (struck through and dimmed),
  "Review again" for a stale draft, the launch gate, and the Inspector's "What this run received" record. No token sizes
  and no summary card.
- Built: (1) Every reviewed item carries `tokens`, measured with the Agent's own `estimateTokens` (core/compact.ts, the
  estimate the context meter uses) on what the run actually sends: the text after secrets are redacted, an attachment's text
  cut where `userContent` cuts it (40,000 characters, 60,000 for a skill), and a picture counted as a picture rather than by
  its base64 length. The review shows it on each row ("about 9.1k tokens") and in the header total over the kept items
  ("4 of 5 items · about 10.8k tokens"), always with "about" and a tooltip saying it is an estimate. Removing an item adds
  "Removed items are not sent. Saved memory, notes and files are unchanged." The launch gate copies each item's size onto the
  run's record, so the Inspector's "What this run received" shows "Sent (6) · about 11k tokens" and a size on each line.
  (2) The summary card the mock draws before the run starts: "This run will receive 6 items · about 12.4k tokens", a line of
  what kinds they are and how many were removed ("2 attachments · 1 memory note · 1 removed, not sent"), and "Review
  below", which scrolls to the review and puts focus on it. A stale draft adds "Changed since review: review again before it
  runs". It is the last thing in the thread of an open chat; a new chat has no thread yet (the hero hides it), so there it
  sits just above the review in the composer. It is built only from the open review state and reads, fetches and sends
  nothing; a review that could not be built (no message yet) shows no card.
- On by default: it fully works inside the Agent, needs nothing from the Rust host, sends nothing new off the device, and
  gives the agent nothing new (sizes are worked out locally from what the review already loaded; the card only reads it).
- Code: apps/agent/src/core/context-review.ts (`ContextItem.tokens`, `attachmentSize`, sizes on `ConsumedContext.sent`),
  ui/contextSummary.ts (`reviewRows`, `runSummary`, `summaryHeadline`, `summaryDetail`, `kTok`, `tokenText`,
  `sentTokens`), ui/RunSummaryCard.tsx (`RunSummaryCard`, `goToReview`), ui/ContextReviewPanel.tsx, ui/Chat.tsx,
  ui/Composer.tsx. Tests: apps/agent/test/context-summary.test.tsx (estimates on real items, redaction, pictures, the cut,
  sizes on the record, the summary words, the panel, the card and Review below, and the card in a whole Chat with a real
  controller, in a new chat and in a thread, with nothing sent).
- Left: sizes are estimates (3.5 characters a token, a fixed size per picture), not the provider's tokenizer, so they can
  differ from the bill; the mock's own kind words ("File", "Note", "Mail draft") are not used, the review's existing kinds
  are. A review saved before this change has no sizes until "Review again"; the card then shows the count without a total.
  The message itself and the system prompt are not counted (the mock counts items only). The mock's last screen, "Running
  with 6 items…" in the thread once launched, is not added: the run's own live step shows instead. Not looked at in a
  running Mini window.

## What needs you, first (sidebar attention order; core Labs `attention`, off by default)

- Switch: Settings › Labs › What needs you, first (`labs.attention`, signal `labAttention` in state/labSignals.ts), off by
  default. Shell only: no Rust host, SDK or CONTRACT change, no new capability, nothing sent anywhere and no model asked.
  The Labs registry entry is the integrator's; until it lands the signal exists and the Lab is not listed.
- What was there: the Tabs and Stacks lists order rows by recency (or by weight with Gravity), and "unread" is whatever the
  app publishes in `state.unread`. The shell neither set nor cleared it, so an app could drop the mark while the person was
  looking at another window, and a run waiting on an approval sat wherever its time put it.
- Built: four classes per row, most demanding first. `needs`: a run that is not loading (the Agent's "Needs your approval"),
  a tab whose permission card waits (the `asking` badge), a row a pending, unexpired approval request names, and the chat
  above a run that waits. `unseen`: a row the shell latched because it finished working, or its app marked it unread, and
  the person has not looked at it since. `working`: `state.agent`, or `state.loading` on a run, chat, session or task (a
  plain tab that is loading a page is not work). `idle`: everything else, in the order it has today. Inside a class the
  newest attention time comes first. Private and redacted rows are always idle and never recorded.
- The unseen latch: a small ledger of row keys and times (never titles) in `localStorage` under `mini.sidebar.unseen.v1`,
  one per device, shared by every window. A latched row keeps the existing Unread dot and the word "unread" in its label
  after its app cleared the mark. It clears only when the row was really seen: the row is on screen (a visible column,
  the dock or the sidebar panel), Mini's window is visible and focused, Mini is not locked, and the person pressed, typed,
  scrolled or touched in the last two minutes. The window coming to the front on its own proves nothing. Keys are never
  dropped because their row is missing (another workspace or a detached window's scope lists other rows); they leave by
  being seen, by age (14 days unseen, 24 hours working) or by the 200-key cap.
- Where it shows: the Thread layout's Tabs and Stacks lenses and the Stacks layout. Tabs: after Gravity's weight sort, so
  attention tiers first and weight or recency inside the idle tier; a tab folded into Earlier today or sunk to Later comes
  back onto the list while it calls for the person. Stacks: the pile holding the most demanding row first, and that row
  first inside its pile and among the loose tabs. The Day lens is a timeline and keeps its order.
- Never under the pointer: while the pointer is over the sidebar's list, the focus is inside it or a sidebar row is being
  dragged, drawn rows keep the class they had; the order follows again 1.5 s after all three have left. Rows new to the
  list take their class at once.
- Locked or presenting: every row reads as idle, the order is today's, and nothing is counted as seen.
- Known limits: "on screen" is read from the layout, so a row counts as seen when its app's pane is visible even if a
  palette or sheet covers it or the message is scrolled out of view. Input inside an app frame reaches the shell only as a
  window blur with the document still focused, which counts once as presence; someone typing in a pane for more than two
  minutes without touching the shell reads as away, and a row finishing in another visible pane keeps its dot until the
  next press in Mini's own chrome. It fails toward "still unread". The palette, the Island and the Inbox are not reordered.
- Code: state/attention.ts (classes, the ledger step, the lifts; pure), state/attentionStore.ts (the ledger in storage,
  scans, the seen gate, `attendedEntries`, `attentionLookup`), state/threadModel.ts (`onScreenKeys`),
  frame/sidebar/attentionHold.ts (the hold), frame/sidebar/Thread.tsx and Stacks.tsx (the lifts), frame/Sidebar.tsx (wiring).
  Tests: state/attention.test.ts, state/attentionStore.test.ts, state/threadModel.test.ts,
  frame/sidebar/attention.ui.test.ts.

## Flows TAB-33 and TAB-11: closed tabs in Earlier today, and scrubbing the time ribbon (`sidebar.html#flow=TAB-33`, `#flow=TAB-11`; closed tabs behind Labs › "Closed tabs in the sidebar", off; the ribbon scrub on for everyone)

- What was there on main (BUILD.md's "Partial" was right): older rows folded into "Earlier today" / "Earlier" in every
  layout, but the Browser published only live tabs, so closed ones were never in the fold. The Thread layout's Day lens drew
  a read-only ribbon of tabs touched per hour behind the Now marker, with no scrubbing, no "what was open then" and no
  restore. The Browser kept a ring of the last 20 closed tabs (never private, agent or blank) for Shift+Cmd+T only.
- Built, Browser: the ring also keeps when each tab was opened (`openedAt`), and its part closed today is published on the
  `shell.sidebar` channel the Browser already uses, as `closed:` entries (kind `tab`, title, address, icon, group, opened
  and closed times, subtitle "Closed", one "Reopen tab" action), within the host's 500-entry limit. `sidebar.activate` on
  one, its Reopen action, or `activate` with several ids reopens them through Shift+Cmd+T's own path (`reopenClosed`: the
  group made again once, scroll restored, the newest in front) and takes exactly those records out of the ring, so a
  second press opens nothing twice. Close, snooze, move and other actions on a closed entry are refused. A close in another
  Browser view is picked up when the tab list changes.
- Built, shell: `entries` (what every layout, the palette, Tidy and other readers use) leaves `closed:` rows out;
  `closedRows` has them, after the same privacy and Glance-safe step. (1) TAB-33: the Earlier fold of the Thread layout's
  Day lens, its Tabs lens, the Browser (Arc) layout and the Day layout lists them under "Closed today", newest first, with
  their closing time; the fold now shows when only closed tabs exist, and its name counts them ("Earlier today, 2 stacks,
  3 closed"). A click reopens one (the row leaves at once). The Tabs filter finds them too, after the open matches, and
  Enter reopens the first when it is a closed tab. (2) TAB-11: the ribbon counts closed tabs at the hour they closed, in
  their stack's colour, and is a slider ("Go back through today"): drag it, or ←/→ (and ↓/↑), PageUp/PageDown by three
  hours, Home for the first hour, End or Escape for now. Scrubbed to a past hour, the list (beads, fold, tray and Later step
  aside) shows "Open at 10:00 AM": tabs opened before the hour ended that are still open (a click goes to them) and tabs
  open during it that closed since, each with Restore; "Reopen this hour" sends one `activate` with every closed id of the
  hour and comes back to now; Back to now and Escape anywhere in the list return too, as do closing the ribbon or another
  lens. The slider's value says the hour, how many tabs were open and how many closed since.
- Behind a Labs switch, off: "Closed tabs in the sidebar" (core setting `labs.closedtabs`, appended at the end of LABS).
  Why: the closed entries (titles and addresses of tabs the person closed today) go out on the `shell.sidebar` channel, and
  a remote shell paired through the relay reads that same list, so turning this on newly shows closed tabs on that other
  device. That waits for the owner to look at it, so it is off by default and the lab's sentence says so. How: the switch
  is a core setting the Browser cannot read, so the shell tells Browser frames whether it is on (frame/closedTabsBrowser.ts,
  the same path as Pre-mended's `labs.premended`: a `labs.closedtabs {on}` command on every change, and to a new Browser
  document once it is ready while the lab is on). The Browser (apps/browser/src/closedTabsLab.ts) publishes `closed:`
  entries only while it heard `on: true`, so a Browser that never hears the switch publishes none and does not even read
  the ring for them; turning it off removes the ones already published from the host, and a `closed:` id asked for while
  it is off reopens nothing. The shell hides them itself too (`closedRows` is empty while the lab is off), so with the lab
  off no layout shows a closed row or "Closed today", the ribbon counts none, the Tabs filter finds none and a past hour
  offers no Restore or "Reopen this hour". Shift+Cmd+T and the closed ring are unchanged either way. The ribbon scrub
  (TAB-11) stays on for everyone: with the lab off, scrubbing to an hour lists what was still open then from live tabs only.
  Otherwise it would qualify for on: it needs nothing from the Rust host (the host already stores any `tab` entry; the
  `closed:` id prefix is the only marker) and gives the agent nothing new (`GET /api/v1/sidebar` is shell-only, and closed
  rows are kept out of `entries`, so Tidy and every other agent hand-off never see them).
- Code: apps/browser/src/core/closed.ts (`openedAt`, `closedIds`, `closedToday`, `takeClosed`), core/sidebar.ts
  (`closedEntries`), tabActions.ts (`closedList`, `reopenClosed`), sidebar.ts (publishing, `closedCommand`), closedTabsLab.ts (the lab word);
  ui/shell/src/frame/closedTabsBrowser.ts (telling the Browser), state/sidebarHistory.ts (closed rows, `openAtHour`, `scrubKey`, `scrubAtPoint`), state/sidebar.ts
  (`closedRows`), state/threadModel.ts (ribbon counts), frame/sidebar/ClosedTabs.tsx + history.css, Thread.tsx (`Ribbon`,
  the hour view, the folds), Arc.tsx, Day.tsx, thread.css. Tests: apps/browser/src/core/closedSidebar.test.ts,
  sidebar.test.ts ("today's closed tabs in the sidebar", with the lab on and off), features.test.ts ("Reopen from the core
  sidebar"); ui/shell/src/state/sidebarHistory.test.ts, frame/sidebar/thread.history.ui.test.ts (lab on, and "with the
  Closed tabs lab off"), frame/closedTabsBrowser.ui.test.ts, state/labs.ui.test.ts.
- Left: the Browser's full history (visits) is not in the fold, only the closed ring (20 tabs, today's part); a tab closed
  before this change has no opening time, so it counts as open only from its close. Restore reopens a tab as a new tab
  (opened now), so it leaves the past hour's list rather than staying drawn there; the mock's "restored as a room with its
  old split" is not built (tabs come back in their group, not their panes). The past hour is a flat list with a stack dot
  per row, not grouped under stack headers as drawn. Rooms, Lanes, Sites and Stacks lenses have no Earlier fold and are
  unchanged. Two Browser views closing tabs at the same moment can briefly publish different rings until the next change of
  the tab list. Not looked at in a running Mini window. Whether closed tabs may reach a
  paired remote shell (and so whether the lab can turn on by default) waits for the owner; the Browser cannot yet tell the
  local shell's list from the relay's, so the lab gates both.

## Flow ACC-08: remove a local workspace, keep or delete its data (`start.html#flow=ACC-08`; on by default, no Labs entry)

- What was there on main: Settings › Workspaces could create, rename and set a folder (no change here); a row's Delete
  asked one yes or no ("Its saved layout is removed. Files in its folder are not touched.") and called the host's
  `DELETE /api/v1/local/workspaces/{id}`, which deletes the workspace, its saved layout and the apps installed only for it
  (their own data stays). There was no choice about the data and no way back. Its line "Apps installed just for this
  workspace stay installed for you" did not match what the host does; it now says they are uninstalled.
- What the host offers, and so what "its data" means here: the DELETE above, a layout read and write, and create. There is
  no host call that moves a folder to the Trash, so the mock's "Remove it and delete the files (moves the folder to the
  Trash)" is not built; nothing in this flow deletes anything the host did not already delete, and `crates/` is unchanged.
- Built, the remove step: the row menu says Remove…, and the dialog "Remove “Name”?" asks "Choose what happens to its
  data." with two cards. "Remove it, keep its data" (chosen first): "Mini keeps its name, folder and layout on this Mac, so
  you can add it back in Settings › Workspaces." "Remove it and delete its data": "Its layout is deleted and it cannot be added
  back." Under both: files in its folder are not touched, and apps installed only for it are uninstalled (their own data
  stays). Delete needs a second confirm: a field "Type “Name” to delete its data" ("This cannot be undone."); the button
  ("Remove and delete data") stays off until the name is typed as it is. The only local workspace still cannot be removed.
- Built, keep and Undo: keep copies the name, folder and layout (the one on screen when it is the open workspace) into this
  device's storage first, and only then asks the host to remove it; if the host refuses, the copy is taken back out and the
  dialog says why. The toast "Removed “Name”. Its data is kept on this Mac." has Undo, which adds it straight back (and
  opens it again if it was open).
- Built, Removed, kept on this Mac: a group under the workspaces lists each kept one ("Removed today · <folder>") with Add
  back and a menu with Forget it (with Undo). Added back, it is a new local workspace with the same name, folder and layout;
  a name another workspace has now becomes "Name 2", and a folder that is gone is left out, both said in the toast. Up to 20
  are kept, oldest dropped first. The data receipt lists them ("Removed workspaces kept to add back", with Forget), and
  Settings search finds Remove workspace, Delete workspace, Removed workspaces and Add back a workspace.
- On by default: it is a core flow that works end to end with host calls that already exist, needs nothing new from the
  Rust host, sends nothing off the device (the kept copies are in this device's localStorage) and gives the agent nothing.
- Code: ui/shell/src/state/keptWorkspaces.ts (pure: `parseKept`, `withKept`, `keptEntry`, `addBackName`,
  `deleteConfirmed`, the words), state/keptWorkspacesStore.ts (`removeLocalWorkspace`, `addBackWorkspace`, `forgetKept`,
  `restoreKept`, `forgetAllKept`), state/store.ts (`readWorkspaceLayout`, `writeWorkspaceStoredLayout`),
  pages/settings/Workspaces.tsx (`RemoveWorkspaceDialog`, `KeptWorkspaces`), state/receiptSources.ts
  (`keptWorkspacesSource`), pages/settings/search.ts.
- Tests: ui/shell/src/state/keptWorkspaces.test.ts (parsing, the list, names, the typed confirm, the words) and
  ui/shell/src/pages/settings/workspacesRemove.ui.test.ts (against a fake host: the two choices and their sentences; keep
  copies first and lists it; Undo adds it back with folder and layout; removing the open workspace and Undo opening it
  again; delete refused until the name is typed, then keeping nothing; a refused removal keeping no copy; the only
  workspace; Add back and Open; a taken name and a gone folder; Forget with Undo; the receipt line and its Forget);
  state/receiptSources.ui.test.ts now lists the new source.
- Left: deleting the files in the folder (moving it to the Trash) needs a host call that does not exist. A workspace added
  back gets a new id, so what other stores keep under the old id (its journal, for one) does not follow it, and apps that were installed only for it are not reinstalled. The kept copies live in this window's
  storage, so a Relay browser or another device does not see them. Not looked at in a running Mini window.

## Flow AGT-22: Go back in a chat, and undo what the agent changed (`agent.html#flow=AGT-22`; on by default, no Labs entry)

One way for everyone since Agent 1.55.0. It replaces the "Checkpoints" panel, which was files only and spoke of rewinding,
turns and checkpoints; the Replay lab keeps its scrubber and world view, over the same path. Words people see: Undo, Redo, Go
back, Saved point. Never rewind, turn, checkpoint or run.

- Undo what one reply changed: under a reply, "2 files and 1 note · Undo · Review". Undo asks once. Then the line reads
  "Undone · Redo", also after a reload. Review lists what goes back, what is removed and what stays, and can replace a file
  changed since when its box is ticked. The run details ("Changes you can undo") use the same control.
- Go back to an earlier point: "Go back to before this…" in the menu of any message of the person's, **More > Go back** in the chat
  (their messages, newest first, each with what its reply changed), or the command bar ("Go back in this chat…"). All open one
  window (`ui/GoBack.tsx`), which only reads until Go back is pressed. In this order: what changes, each with a ticked box
  (files, notes, and changes their app can undo itself, in that app's words); what was changed again later, which stays unless
  ticked; what stays and why; what can't be undone (sent or posted, commands that ran, work another assistant did by itself,
  done on websites, changes in Mini with no undo).
- Going back can be undone: the note over the message box and the list have Undo until the next message is sent, also after a
  reload. The messages that left are kept as another version of the chat, and the words of the message gone back to return to
  an empty message box.
- The person's own edits: every file is read again and compared with what the agent left. One changed since is left alone and
  named. If they choose to replace it, their version is kept first (`FileSnapshot.mineRef`) and Undo or Redo brings it back;
  when it can't be kept (over 256 KB) it is not replaced.
- Whose press it is: these changes go out as the Agent app's own call, with no `task` (`byThePerson` in `core/going-back.ts`),
  because the person pressed a button after seeing the list. With a task the host took them for the agent's work and asked about
  each file, and an approval given later never ran the change. A rule with `actorKind: "any"` or an app rule still decides; one that
  asks is waited for. One Undo, Redo or Go back runs at a time in a chat.
- What is kept: the last 20 replies that changed something (a reply that changed nothing gives way first), at most 40 copies a
  reply. Over that the versions in between go first, so a file never goes back to the middle of a reply; then whole files, which
  the window names. Files written with the Files app count as the Editor's do. A file the agent made goes to Trash through
  Files, a note through Notes; undoing brings the note back out of Trash and writes the file again.
- "Save this point" names where the chat is now (`Conversation.marks`, at most 50, on this device), and the list goes back to it.
- Left: the tabs that were open at a point are not brought back. What an outside assistant (Claude Code, Codex) changes by itself
  and what a command changed have no copy and are listed as staying. A part of a chat that was summarised can't be gone back into.
- Code: apps/agent/src/core/{going-back,snapshots,rewind-files,replay,replay-to-step-apps,checkpoints,branch}.ts,
  ui/{GoBack,Checkpoints,Replay,RunReceipt}.tsx, ui/replayModel.ts, ui/controller.ts. Tests: apps/agent/test/going-back.test.ts,
  checkpoints.test.ts, checkpoints-ui.test.tsx, replay.test.tsx, replay-turn-apps.test.tsx. Looked at in a running Mini window on
  Linux.

## Flows TAB-25 and TAB-22: the Sites fold, and agent presence in the sidebar (`sidebar.html#flow=TAB-25`, `#flow=TAB-22`; on by default, no Labs entry)

- What was on main: Sites showed a tile grid, the chosen site's tabs under a heading that folded (`site:<host>` in the fold
  store), and every other site's tabs mixed into "Everything else". An agent row had the zap mark and an agent-coloured
  spinner; AGT-02 had already made the Agent's run row title the step it is on ("Comparing 212 rows…", else "Working…",
  "Needs your approval" while it waits). A "What needs you, first" lift existed only behind the Attention lab.
- Built, TAB-25: every site is its own group, the chosen site first, each with its heading, count ("2 tabs") and chevron.
  A heading folds and unfolds on click, Enter or Space, Left folds and Right unfolds; it carries `aria-expanded`, and
  `aria-controls` names its rows while they are shown. The fold is remembered per site in the existing fold store
  (`site:<host>`, local). Rows with no site stay under "Everything else".
- Built, TAB-22: (1) a live line. A row whose child is a going or waiting run of the same app (the Agent's chat) draws the
  run's title under its own title in the agent ink and the run is not drawn a second time; the row keeps the run's spinner,
  says the step in its accessible name, and its menu offers the run's own actions (Stop run) after its own. A run drawn
  alone in a flat list (Thread, Inbox, Sites' Everything else) leads with its subtitle (the chat) and puts the step under
  it; never for a redacted row. (2) The "Needs you" ring: while the run waits on the person (`kind: "run"`, `state.agent`,
  not `loading`, the rule drift.ts and attention.ts already use) the row takes an agent-wash fill with an inset ring and a
  ring round its icon that pings, and holds still under reduced motion; its name ends "needs you". (3) It floats: `present` lifts a waiting
  run and its chat to the top of a flat list and `tree` lifts a node that waits to the top of its list and of its siblings,
  stable, everything else in its order. Kit tokens only (`--agent`, `--agent-ink`, `--agent-wash`, `--agent-line`,
  `--dur-loop-slow`).
- Changed on 2026-12-24, at the person's ask (the sign took too much room): the second line, the wash and ring round a waiting
  row, the Agent's badge on the icon and the run card above the footer are gone. A run is one 16 px mark at the end of its
  chat's row (frame/sidebar/RunMark.tsx): a turning ring, a raised hand, or a warning sign for one that was interrupted or
  failed out of sight. The step is in the row's tooltip and spoken name, and in the top bar's activity. Lists that do not nest
  (Tabs, Day, Groups, To do, Rooms) no longer give the run a row beside its chat (`presentFlat`).
- On by default: it reads only what apps already publish, needs nothing from the Rust host, sends nothing and gives the
  agent nothing new.
- Code: ui/shell/src/state/agentRow.ts (`isLiveRun`, `isWaitingRun`, `liveRunOf`, `runAlone`, `liveLineOf`, `waitsOnYou`,
  `floatWaiting`, `floatWaitingEntries`), state/sidebarModel.ts (`present`, `tree`), frame/sidebar/rows.tsx (`EntryRow`,
  `EntryMenu`, `MenuAt.run`), frame/sidebar/Sites.tsx (`SiteGroup`, `siteFoldKey`), sidebar.css.
- Tests: ui/shell/src/state/agentRow.test.ts (10: going and waiting, the live line from a child run and for a run alone,
  what is left alone, the float in flat lists, lineage lists and the Browser layout's Chats and runs),
  frame/sidebar/agentRow.ui.test.ts (6: the line once, other children kept, the ring, the run's actions in the menu, a run
  alone, ordinary, interrupted and redacted rows), frame/sidebar/inbox-sites.ui.test.ts (3 new: every site its own group,
  arrow keys, the fold kept across draws); state/sidebarModel.test.ts's fixture run is now marked `loading` (it is a going
  run, not a waiting one).
- Left: the 2 px progress hairline. No published field carries progress: the host's sidebar store drops unknown `state`
  fields (crates/mini-host/src/sidebar.rs), and the only progress the Agent knows is tool steps against the step cap
  (`island` progress), which is a limit, not progress. It needs a contract field the host keeps, then the Agent's row and a
  hairline in `EntryRow`. Also not built: the stack pulse (Thread's live pile card already says "agent working"), a
  "Needs you · N" section heading, and the float does not hold still under the pointer as the Attention lab's lift does.
  Not looked at in a running Mini window.

## Flow TAB-07: Tidy loose tabs with a review step (`sidebar.html#flow=TAB-07`; on by default, no Labs entry)

- Already on main: the "N loose tabs" tray with a Tidy button in the Thread and Stacks sidebars, which handed the loose
  tabs to the Agent app as a prompt (`tidyPrompt`, plus Kin's sets by tab id with that lab on). Missing for the flow: a
  proposal, a review step, accept all or edit, and an Undo.
- Built, the proposal: Tidy now opens a review card under the loose tray with stacks proposed on the device, with no model
  call. The rule is fixed and tested: loose Browser tabs (no stack, not pinned, private, hidden or in the agent's hands)
  on one site make a stack named after the site; of the rest, the title word most tabs share (three letters or more, not
  a filler word) makes a stack named by every word its tabs share, and again until no two tabs share one; the rest stay
  loose. At most 20 stacks of 60 tabs, as the Browser takes in one call.
- Built, the review: each stack's name is a text box; untick a tab to leave it loose; drop a whole stack (Keep brings it
  back); a line counts what moves and what stays loose; a name that matches an existing stack says it adds to it. Cancel
  or Escape closes the card and nothing moves.
- Built, Group all and Undo: "Group all" runs the Browser's own `browser.tabs.group.v1` as the person through the host
  (`api.invoke`, like a palette action), sending stack names, colours and tab ids only. The Browser's answer says which
  tabs moved; the toast "Tidied 4 tabs into 2 stacks" offers Undo for ten seconds, which asks the Browser for its tab list
  and takes out only the tabs still in the stack Tidy put them in (an emptied stack goes with them), naming any moved
  since. A refusal keeps the card open with the Browser's words; an approval the host asks for shows the usual Review toast.
- Kept: "Ask the agent to tidy" on the card is the old hand-off, unchanged.
- On by default: it fully works in the shell and the Browser with actions that already exist, needs nothing new from the
  Rust host, sends nothing off the device and gives the agent nothing new.
- Code: ui/shell/src/state/tidyProposal.ts (`proposeTidy`, `tidyable`, `titleWords`, the edits, `keptStacks`,
  `groupInput`, `movedFrom`, `undoBatches`), ui/shell/src/frame/sidebar/tidyApply.ts (`openTidy`, `groupAll`, `undoTidy`,
  `tidyLoose` moved here from Stacks.tsx), ui/shell/src/frame/sidebar/TidyReview.tsx and tidy.css, wired into Stacks.tsx and
  Thread.tsx. Tests: ui/shell/src/state/tidyProposal.test.ts (the rule, names, limits, edits, the call's input, what moved,
  Undo's batches) and ui/shell/src/frame/sidebar/tidyReview.ui.test.ts (the card in both layouts, editing, Group all and
  Undo through a mocked host, a refusal, an approval, the agent hand-off); thread.kinLoose.ui.test.ts now reaches the agent
  through the card.
- Left: the mock's "tabs fly into stacks" motion; a stack proposed into an existing stack by its words (today only a name
  that matches one joins it); keeping Kin's sets together in the local proposal (the agent hand-off still carries them);
  Undo after the toast is gone. Not looked at in a running Mini window.

## Flows AGT-06 and AGT-25: review report chips, and the "Done in the worktree" card (`agent.html#flow=AGT-06`, `#flow=AGT-25`; on by default, no Labs entry)

- Already on main: the review report card (findings by severity, Critical / Warning / Suggestion / Praise, each finding
  with a prompt offering a fix button), the worktree thread dialog, and in the Inspector's Changes pane, Create PR (after a
  commit there) and "Remove worktree…" (with "Also delete the branch"). Missing: the count chip row that filters the
  findings, the vision's button wording, and any card in the thread when a worktree run is done.
- Built, AGT-06: the counts over a review report are a row of toggle chips, "1 critical · 2 warnings · 3 suggestions"
  (the shipped severity names kept). Pressing one shows only that severity's findings, pressing it again (or "Show all")
  shows them all. The row is a named group ("Show findings by severity"); each chip is a button with `aria-pressed`;
  Left/Right/Up/Down, Home and End move between chips; a status line reads "Showing 2 warnings of 6 findings." and the list
  is named "Findings: warnings". A filter whose severity leaves the report is dropped. The fix button reads "Ask for the
  fix" (named "Ask for the fix: <title>"), then "Asked for the fix", as before.
- Built, AGT-25: when the last run of a worktree thread finishes (`done`) and nothing runs on it, the thread ends with a
  card "Done in the worktree · N files changed" that names the branch, its base and folder, and the changed files (commits
  since the base commit, then edits not committed, each once; the first 8 named, the rest counted). It offers Review
  changes (opens the Changes pane), Create PR (held until everything is committed, then the same `gitCreatePR` push the
  Changes pane uses, on the person's click) and "Remove worktree…" (the same confirm, "Also delete the branch", and
  `removeWorktree` call). Nothing shows when the worktree has no changes.
- Not offered: Merge into the base branch, and a separate Discard. host.git (sdk/js/src/git.ts) has no merge operation,
  so a merge would need the Rust host; the card says a PR brings the work into the base branch, and removing the worktree
  with its branch is the discard. No new permission: every git write is one the Changes pane already makes.
- On by default: both parts work fully inside the Agent, need nothing from the Rust host, send nothing new off the device
  (Create PR's push is the existing one, on a click) and give the agent nothing new.
- Code: apps/agent/src/ui/PlanReviewCards.tsx (`ReviewCard` filter, `severityCount`, `filterLine`), apps/agent/src/ui/
  WorktreeDoneCard.tsx (`WorktreeDoneCard`, `worktreeDone`, `showsWorktreeDone`), apps/agent/src/ui/Chat.tsx (renders the
  card after the thread's items), apps/agent/src/ui/agent.css (`.ag-wt-done*`, `.review-count-dot`).
  Tests: apps/agent/test/review-card-filter.test.tsx (counts, filter and Show all, keys, fix label, dropped filter, words),
  test/worktree-done-card.test.tsx (files, no card without changes, more count, Create PR held then pushed once, Remove
  confirm, no merge, no base), test/ui-v2-workspace.test.tsx ("AGT-25 · Done in the worktree", card in the thread; the
  fix test renamed), test/review-card-single-fix.test.tsx (new label).
- Left: Merge into the base branch (needs a host.git merge op in crates/mini-caps); a Repository field in the worktree
  dialog (BUILD.md); the card is not dismissible on its own (it goes when the worktree is removed). Not looked at in a
  running Mini window.

## Flows ONB-18 and ACC-14: preview a bookmarks file's folders before import, and name a recipe before saving it (`start.html#flow=ONB-18`, `#flow=ACC-14`; on by default, no Labs entry)

- Was on main: ONB-18's import (Browser start page on a fresh install, and the Bookmarks page header) read the file and
  merged it at once, with only a summary afterwards. ACC-14's palette command "Save this workspace as a recipe" saved at
  once under an auto-name (rename later from the layout menu); launching a recipe already asked for input and confirmed.
- Built, ONB-18: after the file is picked it is parsed on this device as text (nothing in it is loaded, run or sent) and a
  dialog shows its folder tree in file order, a browser's own folders (Bookmarks bar) included, each with how many new
  bookmarks it holds, plus "Not in a folder"; a line says how many are new, already here and left out (not web addresses).
  Everything starts ticked. Unticking a folder leaves it out with everything inside it (its subfolders show unticked and
  locked). The footer says what Import will bring in; the 1,000 cap applies to what is still ticked, so leaving out a big
  folder makes room for the rest. Import merges only the ticked bookmarks through the same merge as before and shows the
  existing summary; Cancel or Escape imports nothing ("Nothing imported"). A second file is not read while the preview is
  open. The folders still land as before: a container's contents unfiled, a nested folder joined to its outer one (the
  dialog says so).
- First run: not offered there. The shell's first run (FirstRunChoice) only offers apps to open and has no slot for an
  import, so it is left as it is; the Browser's start page on a fresh install still offers the import.
- Built, ACC-14: the palette's (and the native menu's) "Save this workspace as a recipe" opens a name dialog, prefilled
  with the name it would have got by itself (its apps, "Agent + Notes"), selected so typing replaces it. Enter saves,
  Escape or Cancel saves nothing. An empty name, or one another saved layout has (letter case aside), is refused in
  words and the dialog stays. With nothing open, the command says so instead of opening the dialog. The layout menu's own
  "Save as recipe" already takes its name from the menu's name box and is unchanged.
- On by default: both work fully in the web UI, need nothing from the Rust host, send nothing new off the device and give
  the agent nothing new.
- Code: apps/browser/src/core/bookmarkImport.ts (`ImportedBookmark.path`, `importFolderTree`, `flattenImportTree`,
  `selectImport`, `LOOSE_KEY`), apps/browser/src/ui/ImportPreview.tsx (`ImportPreviewDialog`, `importPreviewLine`,
  `importChoiceLine`), apps/browser/src/ui/Pages.tsx (`ImportBookmarksButton`), apps/browser/src/ui/styles.css (`.imp-*`);
  ui/shell/src/state/savedLayouts.ts (`recipeSaveOpen`, `suggestRecipeName`, `recipeNameProblem`, `openRecipeSave`,
  `saveRecipeNamed`), ui/shell/src/frame/RecipeSaveDialog.tsx, frame/commands.ts (`saveRecipe`), frame/FrameOverlays.tsx.
- Tests: apps/browser/src/ui/ImportPreview.test.tsx (tree and counts, unticking with subfolders, the cap on what is left,
  the words, the dialog's ticks, Import, Cancel and Escape), apps/browser/src/ui/Pages.test.tsx (the button through the
  preview: Cancel imports nothing, an unticked folder stays out; the existing import tests now go through Import);
  ui/shell/src/frame/RecipeSaveDialog.ui.test.ts (prefilled and selected, Enter saves the typed name, Escape and Cancel,
  empty and taken names, nothing open), frame/palette.keyboard.ui.test.ts (the command opens the dialog, saves nothing).
- Left: the Browser's agent action `browser.bookmarks.import.v1` (Moving day) still imports the whole file; it has no
  folder choice. The preview does not open a folder to list its bookmarks, and two same-named sibling folders are one row
  (the import merges them by name anyway). Not looked at in a running Mini window. BUILD.md's two rows still say Partial.

## Flows BRW-06, BRW-16, BRW-17 and BRW-18: zoom per site, the bookmark sheet, rename in the manager, ⌘Y and deleting a range (`browse.html#flow=BRW-06`, `#flow=BRW-16`, `#flow=BRW-17`, `#flow=BRW-18`; on by default, no Labs entry)

- Was on main: zoom lived on the tab (⌘+ ⌘− ⌘0, the chip, the menu's Zoom row) and was forgotten by the next site. ⌘D on
  an unsaved page already opened a name-and-folder sheet (Enter saves, Escape cancels), but the name was not selected and
  ⌘D (or the star) on a saved page removed it at once. The Bookmarks page had folders, move, delete and import, but no
  rename and no search. History had search, the You/Agent filter, remove one row and Delete all, but no key and no range.
- Built, BRW-06: a zoom change on an ordinary tab is kept for its site (host name, the layout store's `siteKey`) in the
  Browser's own store (`browser.siteZoom`, at most 500 sites, oldest change dropped first) and reaches the site's other
  ordinary tabs; a tab that moves to a site opens at that site's zoom (100% where none is kept). A restored tab keeps its
  own zoom unless its site has one kept. Reset (⌘0, the zoom chip, the menu's percent) puts the site back to 100% and
  forgets it. Private and agent tabs neither read nor write the store: their zoom stays on the tab, as before.
- Built, BRW-16: the sheet's name opens selected, so typing replaces it. On a saved page ⌘D or the star (now labelled
  "Edit bookmark") opens the same sheet as "Edit bookmark", with the bookmark's name and folder filled in, Save, Cancel and
  Remove.
- Built, BRW-17: Rename (pencil) on each bookmark and each folder turns the name into a field, selected; Enter or leaving
  the field saves, Escape puts it back, a blank name saves nothing. A folder name another folder has (letter case aside) is
  refused in words. "Renamed “A” to “B”." with Undo stands above the list until the next rename. A search field finds
  bookmarks by name or address within the chosen folder.
- Built, BRW-18: ⌘Y on a Mac, Ctrl+H elsewhere, opens History (the open History tab if there is one); the menu's History
  row shows the key. Checked first: ⌘H is the system's Hide on a Mac and Ctrl+Y is Redo in every text field elsewhere
  (`reservedChords`), neither key was bound in Main.tsx, the shell's `browserShortcutCommand`, `DEFAULT_KEYS` or the
  manifest; Mod+Shift+H (Commons) has Shift. On a Latin layout the letter counts, on another the physical key, so ⌘Z on a
  German keyboard stays Undo. Clear history now asks "Delete: Last hour / Today / Everything" (a range with no pages is
  greyed), then a confirm that names the count ("Delete 12 pages from the last hour?"; "400+" when the page holds only the
  host's newest 400). The last hour and today go through Delete Browsing Data with `since` (the host's history and the
  Browser's list in every workspace, plus visits still waiting to be saved or mirrored); Everything is the old Delete all.
  Undo: shown only when the host said it deleted none of the rows, and it puts back the Browser's own entries; the host's
  sealed rows cannot come back, so after an ordinary range deletion there is no Undo, and Everything has none.
- On by default: all four work fully in the web UI, need nothing from the Rust host (the range uses the existing
  `/api/v1/data/clear-browsing` `since`), send nothing new off the device and give the agent nothing new.
- Code: apps/browser/src/core/siteZoom.ts, apps/browser/src/siteZoom.ts (`zoomTab`, `applySiteZoom`, `startSiteZoom`),
  core/types.ts (`KV.siteZoom`), ui/Main.tsx (zoom calls, `browser.history`, the History key, the edit sheet);
  ui/BookmarkDialog.tsx (`editing`), core/toolbar.ts (star title); core/bookmarks.ts (`renameBookmark`, `renameFolder`),
  ui/RenameField.tsx, ui/Pages.tsx (`BookmarksPage` rename, Undo and search; `HistoryPage` ranges); core/history.ts
  (`HistoryRange`, `rangeStart`, `countSince`, `rangeConfirm`, `rangeDone`, `restoreEntries`, `isHistoryShortcut`),
  state.ts (`clearHistorySince`, `restoreHistory`); tools/e2e/browser.e2e.mjs (the bookmark step presses Save).
- Tests: apps/browser/src/core/siteZoom.test.ts, src/siteZoom.test.ts (siblings follow, arriving on a site, Reset,
  private and agent tabs, a restored tab), src/core/historyRange.test.ts (ranges, words, Undo merge, the key on each
  platform and layout), src/history.host.test.ts (last hour on host and here, Cancel, Undo, waiting visits, greyed ranges;
  the Delete all tests now pick Everything), src/ui/Pages.test.tsx (rename with Enter and Undo, Escape, folder name taken,
  search), src/ui/BookmarkDialog.test.tsx (selected name, edit with Remove), src/ui/Main.shortcuts.test.ts (⌘Y or Ctrl+H,
  ⌘D on a saved page), src/core/toolbar.test.ts.
- Left: the shell does not know the History key: with focus outside the Browser's frame (the shell's own
  `browserShortcutCommand`, the native app menu and the ⌘/ sheet's reserved list) ⌘Y and Ctrl+H do nothing yet. Zoom is
  per host, not per project profile. Undo after a range deletion is rare (only when the host held none of the rows). Not
  looked at in a running Mini window. BUILD.md's four rows still say Partial.

## Flows SRC-20 and SRC-21: search this workspace grouped by app, and the Agent's skills as palette rows (`command.html#flow=SRC-20`, `#flow=SRC-21`; on by default, no Labs entry)

- Was on main: "Search this workspace…" (palette command, keyboard command) only opened the palette in its "All" scope,
  where the workspace's tabs, Editor files, chats, notes, files, tasks, recipes and bots sat under their kinds ("Open
  tabs", "Agent chats") among commands and apps, with nothing saying what was searched. Skills reached the Agent only
  through its composer's "/" and "@" and the hero chips; neither the Agent's own ⌘K palette nor the shell's listed them.
- Built, SRC-20: opened as "Search this workspace" (`openWorkspaceSearch(q, true)`; the command and the palette row), the
  palette is scoped: a line under the field says "Scoped to <workspace>" with a "Search everything" button, the field
  reads "Search <workspace>", and the list holds only what the workspace's apps found, grouped under each app's name with
  its icon and count ("Browser, 2 results" to a screen reader). Within an app the rows keep the order the palette lists
  them in anyway (by kind, then as the app answered), so the keyboard, ⌘1–9 and Return walk them as before; apps come in
  the order of their first row. With fewer than two characters it says what it can search; while the search is on its
  way, "Searching <workspace>…"; with nothing found, "Nothing in <workspace> matches …". "Search everything" widens to
  the whole palette (commands, apps, pages, the ask, the web) with the same text and the same workspace results under
  their kinds; picking another scope widens too. Other workspaces are never searched (P8: a result only opens in the
  workspace it came from). The scope ends when the palette closes, by any route. Opened any other way (⌘K, a pasted call
  line, the native menu) the palette is unchanged; the Reel lab steps aside while scoped.
- Built, SRC-21: with the Agent's pane focused, the shell's palette asks that pane for its skills (`palette.skills`) and
  lists them under "Skills in Agent": `/name`, the one-line description and where it comes from ("from your skills
  folder"). With nothing typed the first five lead (after the pane's own commands when the bar lab lists them); typing
  finds a skill by name or description, a name match leading and any other match waiting before the ask; a matching
  skill counts as a match for SRC-18's no-results line. Choosing one closes the palette, gives the keyboard back to the
  Agent pane and asks it to start the skill (`palette.skill {name}`): `/name ` goes at the start of its message box with
  the draft after it, exactly as picking it from "/" does, and nothing is sent. A refusal is a toast in the Agent's
  words. The Agent's own ⌘K palette lists the same skills under "Skills" (`Skill: /name`, description and source) and
  starts them the same way; its field now says "Search commands, chats, bots and skills".
- New app commands: no existing command listed skills or put `/name` at the start of the box (`palette.ask` sends, and
  `view.params`'s prefill goes after the draft and is marked as handed in), so the Agent answers two new shell → app
  commands, documented in CONTRACT.md § 5 "Skills in the palette". They are not catalog actions: only the shell sends
  them, the model gets no new tool and sees nothing new, and nothing leaves the device.
- On by default: both work fully in the web UI, need nothing from the Rust host, send nothing new off the device and give
  the agent nothing new.
- Code: ui/shell/src/state/store.ts (`paletteScoped`, `openWorkspaceSearch(query, scoped)`), frame/commands.ts
  (`workspaceSearch`), frame/palette/scope.ts (`groupByApp`, `scopedLabel`, `scopeGroupLabel`, `scopedEmpty`),
  frame/palette/agentSkills.ts (`parseSkills`, `skillRows`, `placeSkills`, `loadPaneSkills`, `startPaneSkill`),
  frame/Palette.tsx, frame/palette.css (`.pal-scoped*`, `.pal-sec-app`, `.pal-sec-count`);
  apps/agent/src/core/paletteSkills.ts (`PALETTE_SKILLS`, `PALETTE_SKILL`, `skillsForPalette`, `skillNameOf`,
  `withSkill`), ui/controller.ts (`startSkill`, `paletteSkills`), ui/uiState.ts (`prefill.skill`), ui/Composer.tsx (the
  prefill effect), ui/CommandPalette.tsx (the Skills rows), main.tsx (the two handlers).
- Tests: ui/shell/src/frame/palette/scope.test.ts (grouping and order, the words, reading the pane's answer, skill rows
  and where they go), frame/palette.scoped.ui.test.ts (scoped label, placeholder, groups with icon and count, keyboard
  order, no ask or commands, widening, empty and nothing-found lines, the scope ending on close, a plain open unscoped;
  skill rows for a focused Agent, starting one, a refusal's toast, none for another app or while scoped);
  apps/agent/test/palette-skills.test.tsx (the `palette.skills` answer, the name read from the input, `/name` leading the
  draft, `startSkill` only for a listed skill and sending nothing, reading skills again for the shell, the composer
  putting the skill first, the Agent's own ⌘K rows).
- Left: the floating palette (the global hotkey) has no focused pane, so it shows no skills (its "Search this
  workspace…" opens the scoped search in the main window). Skills of an Agent pane that is not focused are not listed. Not looked at in a running Mini
  window. BUILD.md's two rows still say Partial.

## Flows AGT-43, AGT-28 and AGT-27: bot version history in plain words, the tidy setting, held suggestions (`agent.html#flow=AGT-43`, `#flow=AGT-28`, `#flow=AGT-27`; on by default, no Labs entry)

- Found on main: AGT-43's history list, Restore (a new version) and the field-name summary line; AGT-28's Files, History,
  "Tidy now" and "Undo this tidy", and the tidy setting itself, `memoryDream` (Apply / Propose / Off, default Apply), on
  the Agent's settings page only; AGT-27's Suggested tab with Save / "No thanks", and the run's injection-guard mark on
  what was learned while a page tried to instruct the agent (`source.flagged`, which already turns such a save into a
  suggestion).
- Built, AGT-43: each history row has Open, which shows that version on its own, read-only: per changed part, a red
  Removed card and a green Added card in plain words (the old and new text; for lists only the items that went and came;
  access, limits and first words in words), then everything the version holds, and "Restore this version". The restored
  row (the bot is on a restore and the version before it is still kept) carries Undo, which restores that version, again
  as a new version. The success text is "Restored as a new version, so it can be undone."; after Undo, "Undone: the bot
  is back as it was, as a new version." Both wait for a run to finish, as Restore did.
- Built, AGT-28: History in the Memory sheet holds a Tidying select (Apply, Propose, Off) under "Tidy now". It writes the
  same `memoryDream` setting, so the sheet and the settings page are one choice; the History line and "Tidy now" follow
  at once, and a failed write says so and goes back. Apply stays the default and is not behind a lab: it is today's
  behaviour (the shipped default), so the select gives the agent nothing new; moving it behind a lab would change what
  every existing install does.
- Built, AGT-27: a suggestion whose `source.flagged` is set is held in red under Suggested ("Held: a page tried to
  instruct"), with its source ("Source: northwind.example, not you.", the pages the run had read); "No thanks" is the
  primary button and Save opens a confirm ("Save this anyway?", Cancel focused) before it keeps it. No new detection.
- On by default: all three work in the web UI, need nothing from the Rust host, send nothing new off the device and give
  the agent nothing new.
- Code: apps/agent/src/core/bot-history.ts (`versionDiff`, `versionFacts`), apps/agent/src/ui/bots/History.tsx
  (`Changes`, `OpenVersion`, Undo), apps/agent/src/ui/MemorySheet.tsx (`TidySetting`, `heldSuggestion`, `heldSource`),
  apps/agent/src/ui/agent.css (`.bs-version-*`, `.mem-tidy-setting`, `.mem-item.held`).
- Tests: apps/agent/test/bot-history.test.ts (Removed / Added words, lists, limits, reordering, what a version holds),
  apps/agent/test/bot-history-studio.test.tsx (open a version, restore from it, Undo on the restored row, no Undo after
  another change, waits for a run, the new success text), apps/agent/test/memory-sheet.test.tsx (the Tidying select,
  its write and the History line, a failed write; the held row, its source, Save behind the confirm, No thanks).
- Left: the chat card "1 memory is waiting for your yes" that AGT-27's mock opens with is not built (whether the run's reply mentions it
  is not checked here). Versions are named by their time, not numbered as in the mock. Not looked at in a
  running Mini window. BUILD.md's three rows still say Partial.

## Flows ONB-02 and ONB-14: Welcome's path cards, and the Dashboard's Setup checklist (`start.html#flow=ONB-02`, `start.html#flow=ONB-14`; on by default, no Labs entry)

- What was there on main: Welcome had two buttons, Quick start (the default) and Get started; the choice of path was the
  Team step's radio list after the workspace name. The Dashboard's checklist ("Get your dashboard ready") had four
  Dashboard steps: ask, widgets, customize and requests, and opened no Settings page.
- Built, ONB-02: Welcome now shows the three paths as cards in one radio group: For me is the lead card (larger, two rows
  tall where there is room, "Recommended"), with Join my organisation and Set up a team portal beside it. For me starts
  chosen and open, so Quick start is still the primary action and Enter still runs it. The arrow keys, Home and End move
  the choice (roving tabindex, aria-checked follows) without opening; Enter, Space or a click opens the chosen card in
  place with its short detail and buttons (one card open at a time); Enter on an open card runs its first button. For me
  holds Quick start and Get started; the other two hold Continue, which starts that path (workspace name, then the Team
  step with that path already chosen). The Team step, Fifteen seconds and the look picker are unchanged.
- Built, ONB-14: the checklist ("Finish setting up", "You're set up" when done) has the vision's five steps, each opening
  its Settings row through the shell's existing `core` settings view: Save your recovery key (Privacy, recovery-key),
  Connect a model (Models, providers), Choose a browser engine (Browser engine, default-engine), Invite your team
  (Accounts, connect-portal) and Try the agent (the Ask box, or the Agent's panel, as the old ask step did). Ticks come
  only from state the Dashboard already reads: the team step from the SDK's workspace context (an account or org), the
  agent step from `agent.runs.list.v1` runs, agent activity, or an ask made from here. The recovery key, model and engine
  are shell-only host reads (`need_shell`), so those three never tick on the Dashboard; their detail says which Settings
  page shows it. Dismiss is unchanged. The gallery still records that it was opened; the old widgets, customize and
  requests steps are gone from the card (Edit, the gallery and Needs you still do those things).
- On by default: both work fully in the web UI, need nothing from the Rust host, send nothing new off the device and give
  the agent nothing new.
- Code: ui/shell/src/pages/onboarding/logic.ts (`WELCOME_PATHS`, `moveChoice`), pages/onboarding/index.tsx (`Welcome`,
  `begin(start)`), pages/onboarding/onboarding.css (`.onb-bento`, `.onb-path*`); apps/dashboard/src/core/setup.ts
  (`setupSteps`, `agentTried`, `SetupStep.known` and `.open`), apps/dashboard/src/ui/Setup.tsx, apps/dashboard/src/store.ts
  (`orgWorkspace`).
- Tests: ui/shell/src/pages/tests/onboarding.express.ui.test.ts (the cards and lead, arrows/Home/End without opening,
  Enter, Space and click open in place, Enter on an open card continues, Join's Continue reaches the Team step with Join
  chosen, Quick start still the default), pages/tests/flows.test.ts (`WELCOME_PATHS`, `moveChoice`);
  apps/dashboard/test/tactile.test.tsx (five steps and their pages, ticks from org, runs, activity and asks, the three
  unreadable steps never tick, each Open, Ask, the gallery flag, Dismiss), tools/e2e/dashboard.e2e.mjs (title).
- Left: model, engine and recovery key cannot tick from the Dashboard until the host lets an app read them (or the shell
  sends them over the bridge). Invite your team ticks on being in a team workspace; who was invited is not readable.
  Finished items show ticked rather than collapsing, and Settings › General has no "bring the checklist back". Not looked
  at in a running Mini window. BUILD.md's two rows still say Partial.

## Flows AGT-47, AGT-48 and AGT-49: the bot's Memory tab, the fleet's simple chips with Next run, bot mail tabs (`agent.html#flow=AGT-47`, `#flow=AGT-48`, `#flow=AGT-49`; on by default, no Labs entry)

- What was there on main: the working memory inspector (edit, add, delete keys) was a card at the end of Bot Studio's
  Behaviour tab; the Fleet listed every bot with a detailed state chip (Circuit open, Needs attention, Recovering,
  Paused, On demand, Healthy) and a strip of counts, with no filter and no next run; the Mail page was one list per bot,
  held mail had Start / Ignore and no Delete.
- Built, AGT-47: a sixth Studio tab, Memory, after Activity, holding the same `MemoryInspector` with all its behaviour
  (locked while a run is going, confirm before delete). Behaviour no longer has the card.
- Built, AGT-48: a chip row Needs you / Idle / Scheduled with counts that filters the fleet list (press again to show
  every bot; an empty filter says so, with Show every bot). Needs you: an open circuit, dead letters, a run waiting or
  failed, or a session waiting. Scheduled: a switched-on schedule gives a next time. Idle: the rest (on demand, paused,
  only woken by events). Each row keeps its detailed state chip and sub-line, and gains a "Next run" column read from the
  bot's own schedule triggers (the roster's `nextRunAt`), or a dash. The counts strip is unchanged.
- Built, AGT-49: the Mail page has Inbox / Answers / Held tabs with counts. Inbox is every mail and portal notice,
  Answers the mail the bot answered, Held the mail waiting for the owner. Held mail has "Start it", Ignore (kept: it
  records the mail as ignored and shows it so) and Delete. Delete marks the record deleted (it stays as a marker, so
  the watcher never takes the message again, and it shows on no tab); an Undo line on the page puts it back to waiting
  while it is still as the delete left it. Nothing is deleted on the portal.
- On by default: all three work in the web UI, need nothing from the Rust host, send nothing new off the device and give
  the agent and bots no new permission or tool.
- Code: apps/agent/src/ui/uiState.ts (`BotStudioTab` "memory"), ui/BotStudio.tsx (`STUDIO_TABS`, `MemoryTab`);
  ui/bots/Fleet.tsx (`fleetGroup`, `fleetNextRun`, `FLEET_GROUPS`, `FleetHome`), ui/bots/actions.ts (`loadFleet` returns
  `FleetBot` with its triggers), ui/bots/bot-studio.css; core/mail.ts (`deleteBotMail`, `restoreBotMail`, `mailTabsOf`,
  reason "deleted"), ui/controllerMail.ts (`remove`, `restore`), ui/controller.ts (`deleteMail`, `restoreMail`),
  ui/MailView.tsx, ui/agent.css.
- Tests: apps/agent/test/bot-flows-agentbots.test.tsx (groups, next run text, chips filter and keep row states, empty
  filter; tabs per record, delete marker and undo in the store, Mail page tabs and counts, Start it / Ignore / Delete,
  Undo and its failure, deleted mail on no tab), test/bot-mail-ui.test.tsx (delete held mail with the real controller,
  not taken again on Check now, Undo holds it again), test/bot-studio-tabs.test.tsx (six tabs, Memory holds the
  inspector, Behaviour no longer does), plus tab counts in ui-v2/ui-v3-bot-studio and bot-studio-words tests.
- Left: the Answers tab lists the answered mail, not the answer texts (the record keeps only reply ids). Undo is on the
  page only, not on a shell toast, and is lost when the page is left (the record can still be restored by code). The
  vision's "Paused until you review" after an import is not built. Not looked at in a running Mini window. BUILD.md's
  three rows still say Partial.

## Flows AGT-53, AGT-55 and AGT-56: connect an external agent per client, a connected agent's detail, Activity per agent (`agent.html#flow=AGT-53`, `#flow=AGT-55`, `#flow=AGT-56`; on by default, no Labs entry)

- What was there on main: Settings › Connected agents had one copy block each for Claude Code, generic stdio JSON and the
  HTTP endpoint; the table (Agent / Kind / Status / Last seen, Disconnect with confirm) had no detail. Activity's Who filter
  was All / Agent / You / Apps / Mini, with built-in and external agents in one Agent group.
- Built, AGT-53: "Connect an agent" is a tab strip, Claude Code / Codex / Cursor / Any client, each block built from the same
  command (`mini mcp --name …`) and endpoint, in the formats docs/EXTERNAL_AGENTS.md gives: `claude mcp add …` plus its
  `--transport http` form with a `<agent token>` placeholder; Codex's `~/.codex/config.toml` table; Cursor's `mcp.json`;
  generic stdio JSON and the HTTP endpoint. A settings search for a row opens its tab. Below the tabs, "What it can use once
  you connect it" counts and lists the four core tools and one tool per action you may call here (`notes__create__v1`),
  from the action catalog the shell already reads.
- Built, AGT-55: a row opens a sheet: status, connected, last seen, calls this week (this agent's action rows of the last
  seven days in the local log, "or more" when the read hit its 1,000-row limit), the token (kept by Mini, never shown;
  none once disconnected), what it can use, and its pane scopes (your allow rules with `constraints.agent` for it, by app,
  place and end). "Show its calls in Activity" opens Activity on that agent; Disconnect... opens the same confirm.
- Built, AGT-56: Who is a select: Anyone, You, Mini's agent, each external agent by name (from the log and the connected
  list; two with one name show their id), Apps, Mini. `who=ext:<id>` in the route opens on one agent; the old `agent`
  value still means every agent. Export JSON exports what the filter shows, as before.
- On by default: read-only views over the agent list, rules, catalog and activity log already on the device; nothing from
  the Rust host, nothing new off the device, nothing new for the agent.
- Code: ui/shell/src/pages/settings/mcp.ts (`mcpHelp`, `MCP_CLIENTS`, `clientForRow`, `CORE_TOOLS`, `toolName`),
  settings/connectedAgentModel.ts (`paneScopes`, `agentTools`, `weekCalls`, `callsWord`, `tokenWords`), settings/Agents.tsx
  (tabs, tool list, `AgentDetail`), settings/search.ts (words); pages/activity/logic.ts (`ActorFilter`, `externalAgents`,
  `whoOptions`, `readWho`, `actorMatches`), pages/activity/index.tsx.
- Tests: ui/shell/src/pages/settings/connectedAgentModel.test.ts, settings/agents.connect.ui.test.ts (tabs and blocks,
  search lands on its tab, tool list, the panel's calls, token and scopes with no secret on screen, Activity link,
  disconnected agent), pages/tests/activity.test.ts (per-agent filter, names, route param),
  pages/tests/activity.who.ui.test.ts (the select, Mini's agent, one agent, the link).
- Left: whether a token is in use over HTTP: the host does not record which transport an agent used (stdio `mini mcp` and
  `/mcp` both reach it as the agent's token, task `mcp_…`), so the panel says so instead of guessing; it needs a host field
  (last transport per agent). The Codex and Cursor blocks follow the repo's docs, not checked against those clients here.
  The "wants to connect" card stays on the Requests page. Not looked at in a running Mini window. BUILD.md's three rows
  still say Partial.

## Flows VOI-02, VOI-06, VOI-11 and VOI-13: closing countdown, Voice's status card and history actions, the switch sheet, Settings › Menu bar (`command.html#flow=VOI-02`, `#flow=VOI-06`, `#flow=VOI-11`, `#flow=VOI-13`; on by default, no Labs entry)

- What was there on main: an open session closed after 90 s of silence with only a notice afterwards; Voice's history rows had only
  Open Agent and the provider and shortcut lived on its Settings tab; Voice Island's replacement was a toast with a Switch button that
  ran the switch silently; the popover's Customize… opened a dialog and Settings had no Menu bar section.
- Built, VOI-02: the idle stop is now 75 s of quiet, then a 15 s countdown. Voice publishes `closesAt` on `voice.session` (an added
  field) while it counts down; Voice's own view shows "Closing in N s", a draining bar and Keep listening (the new `keep` call, which
  starts the silence clock again), and the Island app's bar and stage show the same words and button. Speech, any press or Keep
  listening clears it. A polite live region says it when it starts and at 10 and 5 s, not every second; the bar is left out when
  motion is reduced (system setting or Mini's own).
- Built, VOI-06: a status card on the Live view with status, provider and shortcut, each with a Change link that opens Voice's Settings
  tab on that row. History rows now carry Mini's answer (`reply`, an added field); Replay speaks it again through the existing `say`
  call (the same spoken-reply path, so "Spoken replies" and the chosen voice apply, and why it was not spoken is said), and Stop
  (`end`) shows only on the row of the session that is still open.
- Built, VOI-11: "Switch to Voice and Island?" is a sheet (modal dialog) that says what moves (shortcut, provider, spoken replies and
  the other settings kept, history not carried over) and what is installed. Switch shows "Moving your settings" with each step as it
  starts (`runMigration` reports steps and the settings it carried), then the result with the settings kept, or why it stopped. It
  cannot be closed while a step runs. The quiet retire (both new apps already there) is unchanged.
- Built, VOI-13: Settings › Menu bar (General group; aliases `menu-bar`, `tray`, `popover`; search words land on Widgets, Quick actions
  or Activities and status) holds the dialog's controls and Reset to default. The popover's Customize… now opens it in the main window;
  the dialog still works and shares the same body.
- On by default: all four work in the web UI, need nothing from the Rust host, send nothing new off the device (Replay speaks a reply
  through the same provider that spoke it the first time) and give the agent nothing new. The `voice.session` changes are additive
  (version stays 1.0.0); an older Voice sends no `closesAt` or `reply`, and an older Voice refuses `keep`, which the callers ignore.
- Code: sdk/js/src/voiceSession.ts (`closesAt`, history `reply`, `keep`, `closingSeconds`); apps/voice/src/controller.ts (`onQuiet`,
  `keep`, `closesAt`), core/liveBits.ts, session/provider.ts, ui/LiveBits.tsx (`ClosingCountdown`, `StatusCard`, `HistoryList`),
  ui/Main.tsx, styles.css; apps/island/src/ui/Voice.tsx (`useClosingIn`); ui/shell/src/state/islandMigration.ts (`MIGRATION_STEPS`,
  `CARRIED_SETTINGS`, `stepsFor`, `MigrationWatch`), state/islandSwitch.ts, frame/voice/migration.ts (`runSwitch`, `closeSwitch`),
  frame/voice/SwitchSheet.tsx and switchSheet.css, frame/FrameOverlays.tsx; frame/MenubarCustomize.tsx (`MenubarCustomizeBody`,
  `MenubarReset`), pages/settings/MenuBar.tsx, pages/settings/index.tsx, pages/settings/search.ts, state/glanceBoot.ts; docs/CONTRACT.md
  and docs/INTEGRATION.md (the added fields and call).
- Tests: apps/voice/test/controller.test.ts (75 s then 15 s, countdown set and cleared, Keep listening, busy), test/provider.test.ts
  (reply kept per request, `closesAt` published, `keep` forwarded), test/live-bits.test.tsx (countdown ticks, polite marks, Keep
  listening; status card links; Replay through `say` with its outcome; Stop only on the open session); sdk/js/test/voiceSession.test.ts;
  ui/shell/src/state/islandMigration.test.ts (steps and carried keys), frame/voice/switchSheet.ui.test.ts (ask, steps, result,
  failure, not closable mid-switch), pages/settings/menuBar.ui.test.ts (section, saves, reset, Customize… route, search),
  pages/settings/search.ui.test.ts (nav count, aliases).
- Left: the shell's built-in island (when the Island app is not installed) shows only "Listening", not the countdown. The Island app's
  countdown has no vitest test (its face is covered by the browser test only, which was not extended). Replay of a request made in an
  earlier Voice run is not possible (history lives in memory, as before). The switch sheet is shown once per run, like the toast was;
  "Not now" has no way back until Mini restarts. Not looked at in a running Mini window. BUILD.md's four rows still say Partial.

## Flows BRW-21, BRW-23 and BRW-24: selection shortcuts on right-click, Page layout from Page actions, and the link chooser (`browse.html#flow=BRW-21`, `#flow=BRW-23`, `#flow=BRW-24`; on by default, no Labs entry)

- What was there on main: right-click on selected text offered only "Ask Agent about Selection" (Summarize, Translate and
  Explain lived only in the Lasso card). The site layout editor started only from the shell (⇧⌘E, palette "Edit layout",
  then picking the Browser pane in the scope bar); Page actions showed "Page layout: N edits" and Revert only once a site
  had edits. A link sent from another app (`open.url` intent) went through the shared intent chooser, which showed even when
  only one app could open it and remembered "Always use this" for every link alike, with no place in Settings to change it.
  Only the Browser declares web links (`http`, `https`); the Editor declares `file` links only, so a two-app chooser for a
  web link appears only once another installed app declares web links (the tests use such an app).
- Built, BRW-21: the selection's right-click menu (and Page actions when it has selected text) lists Summarize, Translate
  and Explain Selection under Ask. Each sends `lasso.run {action, text, url, title, rect}` to the shell, which opens the
  Lasso card on that text at once and runs the card's own shortcut through `runLasso`: the person's edited prompt if they
  kept one, the answer in the card (or in the Agent when they chose that, or when the card is turned off), the same errors.
  The shell takes the message only from the first-party Browser's frame while it is on screen; private and agent tabs offer
  none (the Lasso never reads them).
- Built, BRW-23: Page actions always shows "Change This Site's Layout…" on a page that can be edited (an ordinary web tab),
  with "(N edits)" and "Revert This Site's Layout" once there are edits. It sends `layoutEdit.siteEdit`; the shell starts
  the same edit mode as ⇧⌘E already in Pane scope on that Browser pane (scope bar skipped), from the Browser's frame only
  and only while not editing. Save per site and Reset are unchanged.
- Built, BRW-24: links keep the existing route (`mini.intents.send open.url` → shell `sendIntent` → host delivery). A link
  only one app can open opens there at once; with more, the chooser names them with "Open", and "Always use this" is
  remembered per kind of link (`intents.defaults["open.url:web" | ":mail" | ":file"]`; an older plain `open.url` choice
  still counts). Settings › General › "Links from other apps" names the app per kind and has "Ask every time" for each.
- On by default: all three work fully in the web UI, need nothing from the Rust host, send nothing new off the device and
  give the agent nothing new (the same Lasso prompts and Agent hand-off; the same intent delivery).
- Code: apps/browser/src/selectionLasso.ts, ui/PageActions.tsx, ui/PageContextMenu.tsx, siteLayoutLive.ts (`editSite`);
  sdk/types/index.ts (`lasso.run`, `LASSO_RUN_ACTIONS`), sdk/types/layoutEdit.ts (`layoutEdit.siteEdit`);
  ui/shell/src/state/bridgeMsg.ts, state/lasso.ts (`lassoActionFor`, `runLassoOn`), frame/AppFrame.tsx,
  frame/layoutEdit/frameLink.ts, state/intents.ts (`linkKind`, `defaultKey`, `rememberedChoice`, `opensDirectly`,
  `linkChoices`), frame/IntentChooser.tsx, pages/settings/LinkApps.tsx, General.tsx, search.ts; docs/CONTRACT.md.
- Tests: apps/browser/src/ui/PageActions.flows.test.tsx, siteLayoutLive.test.ts; ui/shell/src/state/lasso.menu.test.ts,
  state/intents.test.ts, frame/intentChooser.links.ui.test.ts, frame/layoutEdit/frameLink.ui.test.ts,
  frame/bridgeTypes.test.ts, pages/settings/linkApps.ui.test.ts, pages/settings/search.test.ts.
- Left: no installed Mini app besides the Browser declares web links, so the web-link chooser is only seen in tests. The
  chooser's "Always use this" for links lives in Settings; a choice cannot be set there directly (only cleared, then made
  in the chooser). The mock's "Opened in Personal" identity note (BRW-24's third frame) is not part of this. Not looked at
  in a running Mini window. BUILD.md's three rows still say Partial.

## Flows AGT-03 and AGT-30: "Add to this message" with an attached total, and the "/" list's Save last run, chips and sources (`agent.html#flow=AGT-03`, `#flow=AGT-30`; on by default, no Labs entry)

- What was there on main: the composer's + menu was headed "Add context" and listed "Image or screenshot…", each source the
  installed apps can read (This page, Terminal output, File by path, Browser screenshot) and the @ and / helpers, in one
  flat list. Attachments showed as chips with no total. The "/" list grouped commands, templates and skills with each
  skill's description only; skill sources were shown only in the palette and the run view; "Save as recipe" sat only in
  the run view (there is no separate save-as-skill action in the Agent).
- Built, AGT-03: the menu is headed "Add to this message" with three rows. Attach files… opens the path form (only when an
  app can read files); Add context lists This page, Terminal output and the @ and / helpers; Add an image opens the disk
  picker at once, or, when Browser can take a screenshot, a choice of disk or Browser screenshot. Back returns to the three
  rows. Images could already be attached (paste, drop, picker), so the row is always there. Under the composer, while
  anything is attached: "N attached · about X tokens", summed from `attachmentTokens`, the same estimate the run's
  context review (AGT-18) gives each attachment, with the same "estimated" note.
- Built, AGT-30: in the "/" list each skill names where it comes from ("from your skills folder", "from your team
  (org)"). When a team skill can be typed, All / Mine / Team chips sit over the list (Mine is every skill that is not a
  team skill; Mine and Team show skills only). When the open chat's last run has finished, a "Save last run as skill…" row
  sits under the list (for "/" or a start of "/save"), reachable with the arrow keys; it runs the run view's Save as
  recipe (`saveRecipe`) on that run, with the same toast words, and clears the "/".
- On by default: all of it works in the web UI, needs nothing from the Rust host, sends nothing new off the device (the
  save is the same `recipes.save.v1` the run view already calls) and gives the agent nothing new.
- Code: apps/agent/src/ui/Composer.tsx (`AttachPicker`, `SlashMenu`, the composer's slash state), ui/composerAdd.ts,
  ui/RunView.tsx (`saveRunMessage`), core/context-review.ts (`attachmentTokens`).
- Tests: apps/agent/test/composer-add.test.tsx; test/ui-wave2.test.tsx (image picker through "Add an image").
- Left: the row is labelled "skill" as the vision has it, but saves a recipe, as the run view's control does; a real
  save-as-skill (writing a skill file) does not exist. The mock's "Team" pill on each team row and the "New" chip on the
  save row are not drawn (the source label says it). Not looked at in a running Mini window. BUILD.md's two rows still
  say Partial.

## Flows AGT-08 and AGT-17: the run page's step count and receipt, and the inspector's Rules and Health tabs (`agent.html#flow=AGT-08`, `#flow=AGT-17`; on by default, no Labs entry)

- Already on main: the run page's step list, trace on a shared axis, "What it can touch" panel, a big "N of M" with a
  progress bar, and a receipt that was a prose line over the run's Activity rows; the inspector beside the thread with
  Run, Plan, Changes, Files, Timeline, Context (model context, pinned context and the chat's and workspace's permission
  rules, editable) and Bot (bots only). Missing: the reach line, a Reversible chip and table, a Rules tab and a Health tab.
- Built, AGT-08: a finished run's big number is its step count ("4 steps"); a run still going keeps "N of M" and the
  bar. Under it, one line counted from the run record: "3 reads · 1 write in Mini · 0 outside Mini", then only the counts
  there are of simulated (dry run), not allowed, failed, going and not classified steps. The classification
  (`ui/runReach.ts`, `stepReach`) uses the risk the gate recorded on each tool step (`Step.risk`; for an older record the
  same pure `classifyActionRisk`): read → read; write_local → in Mini; write_external and send_publish → outside Mini;
  destructive and credential → by the action's declared side effect (`external`, or a `browser.`/`mcp.` action, is
  outside; `local`/`destructive` is in Mini). The loop's own tools (ask, delegate, plan, review, handoff, surface) count as
  steps but not as reads or writes. Not classified: a local agent's report (`kind: "agent"`, work Mini did not run), a
  step with no action, and a destructive or credential step whose side effect is not known.
- Built, AGT-08 receipt: a chip, Reversible (nothing changed, or only things in Mini with the run's checkpoint kept), Not
  reversible (any write reached outside Mini) or Can't tell (still going, a step not classified, a failed step that
  reached for outside Mini, or in-Mini writes with no checkpoint), its reason in one line, then a short table: Started
  (and finished), Cost and tokens, Steps, Changed, Left Mini, and when there are some, Allowed for this task and Not
  classified. The Activity rows and "Open in Activity" stay below it, unchanged.
- Built, AGT-17: two new tabs after Context. Rules lists "rules that applied in this run": the run does not record which
  rule decided a call, so each recorded tool call is checked again with the pure rules engine (`evaluatePermissionRules`,
  the gate's own choice: action, stored input, the site of a `url` in it) against the chat's rules and the workspace's
  (`ui/inspectorTabs.ts`, `rulesThatMatched`); nothing is re-run. Each rule shows its decision, how many calls it decides
  and which actions, and whether it is this chat's (or bot's) or every chat's. Below: the calls the run recorded as stopped
  by a rule, in its own words; the actions allowed for this task (`Run.grantsUsed`); and the Trust ledger lines that let
  calls run without a card (the existing `useTrustMarks` over the run's Activity rows), each opening in Settings. It says
  what it cannot know: a rule changed since shows as it is now, calls whose input names no site are not checked against
  site rules, and Mini's own rules are not listed. The rule editor stays in Context.
- Built, AGT-17 Health (every chat, not only bots): Healthy / Needs a look, then Model (the chat's, or the bot's own; "no
  longer offered" when the loaded list lacks it), Provider ("set up", or the picker's own reason it cannot be used),
  Fallback, Last error (the run's, or its latest failed attempt's), Slots (in use, waiting for a slot) and This chat
  (running or idle, messages queued) (`healthOf`). It never says "reachable" or a latency: nothing is probed. The Bot tab
  is kept for a bot's own record.
- On by default: read-only views over the run record and state the window already holds; need nothing from the Rust host,
  send nothing new off the device (the Rules tab reads the same Activity rows the run page already reads, through the
  host on the device) and give the agent nothing new.
- Code: apps/agent/src/ui/runReach.ts (`stepReach`, `runReach`, `reachLine`, `runReversibility`, `receiptRows`),
  ui/inspectorTabs.ts (`rulesThatMatched`, `healthOf`), ui/RunView.tsx (header and receipt), ui/Inspector.tsx (`RulesTab`,
  `HealthTab`, the tab list), ui/uiState.ts (`InspectorTab` gains `rules`, `health`).
- Tests: apps/agent/test/run-reach.test.ts (classification, counts, line, reversibility, table), test/inspector-tabs.test.ts
  (matched rules, specificity, workspace, site rules, recorded denials; health rows and states), test/agent-inspector-flow
  .test.tsx (run page header, live N of M, receipt chip and table with Activity rows kept, Not reversible; Rules tab, empty
  Rules, Health with no call made), test/ui-v2-workspace.test.tsx (tab lists).
- Left: the run record does not store which rule decided each call or the browser's site for a call without a `url`, so
  the Rules tab works from today's rules (storing the matched rule id on `Step` in core/gate.ts would make it exact); Mini's
  own (host) rules are not readable here. Health shows no model latency or reachability (that would need a probe). The
  vision's "Changed files" tab name stays "Changes", and Files and Timeline stay. BUILD.md's two rows still say Partial.
  Not looked at in a running Mini window.

## Flows AGT-07 and AGT-20: the task graph as node boxes, the change set as a table (`agent.html#flow=AGT-07`, `#flow=AGT-20`; on by default, no Labs entry)

- What was there on main: the Plan tab's task graph card had per-node status, Approve / Reject, Retry, Run, Stop, Park for
  handoff and the "at a glance" counts, drawn as one vertical list. The change set card had the Not atomic pill, the
  cut-off and held-elsewhere banners, per-file outcome pills and Show in Editor / Approve and write / Reject / Revert what
  was written, with the write set as list rows ("edit +n −n").
- Built, AGT-07: the graph is drawn as boxes in dependency layers, left to right, with a connector between layers
  (`layoutGraph`: a node sits one layer after the furthest node it depends on; a layer is ordered by the rows of what it
  depends on; missing dependencies and loops are tolerated). Each box shows its title, status (its edge takes the status
  tone), kind, a "Waits on “…”" line naming the unfinished steps it depends on, the existing plain-words reason where it
  adds something (blocked, waiting on your decision, failed), its result and its own actions. The graph is one tab stop:
  arrow keys move along the arrows between layers and up and down a layer, Home / End to the first and last box, Tab
  into a box's buttons. A Graph / List switch in the header shows the earlier list (same actions) for narrow panes and
  screen readers. A review node's Reject is now "Don’t allow" (the vision's word, same action).
- Built, AGT-20: the write set is a File / Change / Outcome table (kit `Table`, labelled "Write set") under a one-line
  summary ("Edit 3 files", "Create 1 file and edit 2 files"); Change is "Edit +4 −4" or "Create +12"; Outcome is "Not
  written yet" until a record, then the outcome pill and its reason. The Not atomic pill, the explanation, both banners
  and today's actions stay; Reject is now "Don’t allow". "Approve and write" and "Revert what was written" keep their
  words: the vision's "Allow for this task" and "Revert all" would promise something else.
- On by default: presentational only. It works fully in the web UI, needs nothing from the Rust host, sends nothing new
  off the device and gives the agent nothing new; every action calls the same controller method as before.
- Code: apps/agent/src/ui/taskGraphLayout.ts (`layoutGraph`, `stepLayout`), ui/TaskGraphCard.tsx (`NodeGraph`,
  `NodeBody`), core/task-graph.ts (`waitsOn`), ui/changeSetRows.ts (`changeSetSummary`, `changeCell`),
  ui/ChangeSetCard.tsx, ui/agent.css (`.tg-*`); tools/e2e/change-set.e2e.mjs follows the table and the new label.
- Tests: apps/agent/test/task-graph-boxes.test.tsx (layout, keys, waitsOn, boxes, actions, list switch),
  test/change-set-ui.test.tsx (table, summary, labels), test/task-graph-app.test.tsx (existing card tests).
- Left: the change set never moves files (a proposal only creates or edits), so there is no "Move 12 files" summary;
  the vision's "Retry the last" and "Keep" and the "Dry run · proposes N writes" intro card are not built (new actions,
  out of scope). Connectors run between layers; a dependency that skips a layer is named in its box's Waits line, not
  drawn as its own arrow. The view choice is not remembered between openings. Not looked at in a running Mini window.
  BUILD.md's two rows still say Partial.

## Flows SHL-30, TAB-05 and VOI-16: the sidebar as a sheet in a narrow window, Make a stack, and the locked widget note (`shell.html#flow=SHL-30`, `sidebar.html#flow=TAB-05`, `command.html#flow=VOI-16`; on by default, no Labs entry)

- What was there on main: BUILD.md's SHL-30 row was stale. Under 800 px (`NARROW_W`, state/packLayout.ts) `sidebarMode`
  is already "hidden" and the top band's sidebar button, Mod+\ and the palette open it as the `sidebarSheet`; Escape and the
  scrim close it and `useFocusScope` takes focus in and back; panes cap at one under 1100 px (`maxPanesFor`). What was
  missing: the sheet stayed open over the rail when the window widened past 800 px, the button did not say the sheet was
  open, and no test held the flow. TAB-05: a stack is a Browser tab group; the row menu offered "Add to new group" ("Group
  N" around one tab), "Move to …" and "Remove from group"; Kin's "Stack N tabs" (labs.kin) groups a pulled thread under a
  name the Browser picks. No way to name a stack or pick its tabs, and no multi-selection in the sidebar. VOI-16: widgets on
  the lock screen were inert and said nothing when pressed; the shell's toasts sit under the lock screen, inert.
- Built, SHL-30: crossing from narrow to 800 px or wider puts a sheet left open away (a pointer peek keeps its own rules),
  so the sidebar is back at the side as the rail; the top band's button carries `aria-expanded` while the sidebar is hidden.
- Built, TAB-05: Cmd- or Ctrl-click on a Browser tab a stack may take (open, not private, pinned, grouped or agent-driven)
  picks it instead of opening it (an outline, and ", picked" in its label); a plain click or Escape on a row lets the picks
  go. The row menu offers "Make a stack…" or, on one of two or more picked rows, "Make a stack of N tabs…". The dialog asks
  for the name, prefilled and selected (the site the tabs share, else "Stack N"), and lists the tabs to tick, the picked
  ones ticked (at most 15). The Browser's new `sidebar.action {action: "stack:make", with, name}` puts them in one new group
  under that name through the same `createGroup` / `setGroup` actions as Kin's stack and answers its id; the toast "Made the
  stack "Reading" with 2 tabs." offers Undo for ten seconds through the existing `kin:unstack:<groupId>`, which acts only
  while the stack still holds exactly those tabs. Only tab ids and the name cross to the Browser.
- Built, VOI-16: a press on a widget on the lock screen shows "Locked: unlock Mini to open anything here." in a note on the
  lock screen itself (a polite live region), once per burst of presses (presses under 1.5 s apart are one burst); it goes
  after 3 s. Nothing on a widget became pressable.
- Auto-lock default (not changed): the host's `auto_lock` (crates/mini-host/src/protect.rs) answers `idleMinutes: 0` (no
  idle lock) by default, and lock on sleep is on only when Mini has no OS keystore slot (passphrase only). The vision's
  5 minutes is not the default.
- On by default: all three work fully in the web UI and the Browser, need nothing from the Rust host, send nothing new off
  the device and give the agent nothing new.
- Code: ui/shell/src/frame/narrowSheet.ts, frame/Frame.tsx, frame/TopBand.tsx; state/makeStack.ts,
  frame/sidebar/MakeStack.tsx, frame/sidebar/rows.tsx, frame/FrameOverlays.tsx, sidebar.css;
  apps/browser/src/core/sidebar.ts (`MAKE_STACK_ACTION`, `groupPlan`); state/lockWidgets.ts (`pressLockedWidget`,
  `startsBurst`), frame/LockWidgets.tsx, frame/lockWidgets.css.
- Tests: ui/shell/src/frame/narrowSheet.ui.test.ts, state/makeStack.test.ts, frame/sidebar/makeStack.ui.test.ts,
  frame/lockPress.ui.test.ts; apps/browser/src/core/makeStack.test.ts.
- Left: the vision's swipe to open the sheet and its colour or emoji for a new stack are not built (the Browser picks the
  group's colour); renaming a stack in place still has no sidebar command. Picking works in the rows drawn by the shared
  `EntryRow`; rows a layout draws its own way (a pile's header, Thread's own rows) do not pick. Not looked at in a running Mini window. BUILD.md's three rows still say Partial.

## Flows ENG-03 and ENG-06: what a switch moved and skipped, and "Always open this site in …" on the engine question (`browse.html#flow=ENG-03`, `#flow=ENG-06`; on by default, no Labs entry)

- What was there on main (BUILD.md's "Partial" was right for both): ENG-03's host half is complete. `POST /api/v1/engines/switch`
  starts the new engine first and answers `cookies: {moved, skipped}` (skipped counts cookies the new engine refused, and a whole
  profile's list when it could not be added), `notMoved` (the kinds of site storage that never move) and `warnings`
  (crates/mini-host/src/engines/mod.rs `switch`). The shell read only `moved`, and only when it was above 0
  (`switchToast`). ENG-06: the Browser's question before a site rule opens a tab in another engine (pages.ts `needsAsk`, only
  when a rule exists and "Ask before opening a tab in another engine" is on) offered "Open in Chromium" for this tab and "Open
  here"; nothing let the person say "always, stop asking" for a site.
- Built, ENG-03: after a switch Settings › Browser engine shows one line under the default engine (`role="status"`), from the
  host's own counts and shown also when nothing moved: "Switched to Chromium. Moved 412 cookies; 9 skipped. Not moved: local
  storage, IndexedDB, service workers and cache." / "No cookies moved; 12 skipped." The toast now says "Default engine is now
  Chromium. Open tabs keep their engine." (the mock's last step). Use Built-in says "Cookies were not carried over." (it asks
  for none). Nothing is worked out in the shell: a count the host does not send is said to be missing ("Mini did not say how
  many were skipped"). First run's switch-when-downloaded toast uses the same line.
- Built, ENG-06: the question now has three answers: "Open in Chromium once" (this tab, as before), "Always open this site in
  Chromium" and "Stay here" (was "Open here"). Always saves the site rule with the same `saveRule` the site menu uses (under the
  host whose rule applied, so a parent-domain rule is not duplicated), so it shows in Settings › Engine per site (ENG-07) and in
  the site menu's "Stop opening … in …", and records the answer in the Browser's own storage.kv (`browser.siteEnginesAlways`,
  host -> engine, per workspace). That site then opens there without asking, in every tab. The answer counts only while the same
  rule still names the same engine: removing the rule (site menu or Settings) or pointing it at another engine drops it, and the
  question comes back. A toast says how to undo it. Not offered in a private tab (nothing about a private tab is kept); a failed
  save opens the tab there once and says the question will come back.
- On by default: both use only what the host already does (no Rust change); the counts are read from the local host's answer
  and the answer is kept in the Browser's local storage, so nothing new leaves the device; the agent gets nothing (no action or
  capability was added; the question is person-only Browser UI). ENG-07's list and ENG-08 behave as before.
- Code: ui/shell/src/pages/settings/engineLogic.ts (`switchResultLine`, replacing `switchToast`), engine.tsx (the result line,
  the toggle's help), engineLive.ts (the watcher's toast); apps/browser/src/engines/model.ts (`ruleHostOf`, `alwaysFor`,
  `staleAlways`), engines/registry.ts (`alwaysRules`, `loadAlways`, `alwaysOpen`, `alwaysSite`; `saveRule` and `loadRules` drop
  answers whose rule changed; the `storage.changed` listener re-reads the answers), core/types.ts (`KV.siteEnginesAlways`),
  pages.ts (`askFor`, `alwaysEngine`), ui/PageNotes.tsx (`EngineAskNote`, `PageNote`'s third button), ui/Main.tsx, main.tsx.
- Tests: ui/shell/src/pages/tests/engines.test.ts (the line's wording: moved and skipped, nothing moved, none asked for, a
  missing count, unknown storage kinds; the watcher), engines.ui.test.ts (the line after a switch, and when nothing moved);
  apps/browser/src/engines/model.test.ts (rule host, when the answer counts, stale answers), engines/registry.test.ts (Always
  saves both, a changed or removed rule drops the answer, a refused save claims nothing, re-read on another view's write),
  pages.engines.test.ts (Always opens now and no question in another tab, the question back once the answer goes, a private
  tab keeps nothing), ui/PageNotes.engineAsk.test.tsx (the three buttons, none in a private tab).
- Left: the mock's "Cookies moved" step is a line, not a separate card with "Save setting" (the host saves the setting in the
  same call); the host gives no per-site count ("for 38 sites") or reason for a skip ("expired or from private tabs"), so neither
  is shown. The vision's "This site works best in Chromium" question for a site with no rule (compatibility hints) is not built:
  nothing in the repo knows which sites need which engine. No "Undo for 30 days" (remove the rule instead). Settings' ENG-07
  list does not say which rules skip the question. Not looked at in a running Mini window. BUILD.md's two rows still say Partial.

## Flows ACC-03, ACC-04, ACC-06 and ACC-11: the invite card, what joining did, suggested apps with Add or Skip, the team kit's version (`start.html#flow=ACC-03`, `#flow=ACC-04`, `#flow=ACC-06`, `#flow=ACC-11`; on by default, no Labs entry)
- Found on main: The door (Labs, `labs.door`, off) already reads the portal's invite preview before Accept and shows a lobby
  with the required apps after it. With the lab off there was no card before Join, no line for what the template installed,
  the Managed step listed only Required apps, suggested apps were never offered (the host keeps them, `core:suggestions`,
  and marks catalog entries `suggested`, but the shell never showed them), and Publish as a team kit had no version.
- Built, ACC-03: in the connect form (Settings › Accounts › Connect a portal, and first run's account step) an invite shows
  a "Your invite" card from the pasted text alone: the portal's host, marked "from the invite link" when it came from the
  link. An invite link carries the portal and a one-time code only, so the organisation, the role and the inviter have no
  row; the card says plainly that Mini shows them once you join. Nothing is fetched for it. With The door on, the door shows
  instead. After joining, first run's Managed step says "You joined Acme as Member." (contexts tree) and what the template
  installed, from the host's existing `catalog.changed` event `{workspace, installed, suggested}` (sent when it applies the
  template on opening the workspace): "Your organisation's template installed Agent and Team board.", or that it installed
  no new apps, after a short "Applying…" wait.
- Built, ACC-04 and ACC-06: beside Required apps, "Suggested apps" lists the template's suggested apps not on this Mac
  (catalog `suggested` mark, or the event's list), each with Skip (pressed by default) and Add. Add opens the existing
  install flow (Library's `InstallFlow`: who it is for, then the permission review); closing it leaves the app skipped.
  Under the list, "Sidebar updated: N apps added (…)" counts the template's installs and the apps added. Outside first run
  (joined from Settings, then the workspace opened), the main window says the template line once per workspace in a toast,
  with Review opening the same list in a dialog; the workspaces already told are kept on this device
  (`mini.joinApps.offered.v1`).
- Built, ACC-11: Portal's `POST /orgs/{org}/kits` takes no version (it numbers versions itself), so the publish dialog shows
  the version Portal will assign, read-only, under the kit's name: latest + 1 for a name already published, 1 for a new
  one, from the same kit list the browse dialog reads. It says why it cannot be typed, that an unchanged republish keeps
  the old number, and that a retracted name continues its numbering. The request body is unchanged.
- On by default: all four work fully in the shell, need nothing from the Rust host, send nothing new off the device (the
  card fetches nothing; the catalog and kit list are reads the Library and the browse dialog already make; an app installs
  only through the existing flow on the person's Add) and give the agent nothing new.
- Code: ui/shell/src/state/orgJoin.ts (model), state/orgJoinStore.ts (event tap, offered memory), pages/common/JoinApps.tsx
  (`JoinResult`, `SuggestedApps`, `JoinAppsDialog`, `JoinAppsMount`), pages/settings/Accounts.tsx (`InviteCardView`),
  pages/onboarding/index.tsx (Managed step), frame/FrameOverlays.tsx; state/kitActions.ts (`nextKitVersion`,
  `kitVersionText`), frame/KitDialogs.tsx.
- Tests: ui/shell/src/state/orgJoin.test.ts, pages/common/JoinApps.ui.test.ts, frame/KitDialogs.ui.test.ts (version).
- Left: the organisation, role and inviter before Accept by default (the link does not carry them; reading them is a new
  request to the portal, which The door makes behind its lab); the order and copy of first run's org step (ACC-04's third
  gap); a typed version for kits (needs a Portal API field). The template's installs are reported only when the host's
  event arrives; a join whose template has nothing to install or suggest sends no event, and the line then says no apps
  were installed. Not looked at in a running Mini window. BUILD.md's four rows still say Partial.

## Flows AGT-57 and AGT-26: choose the agent harness, and the memory sheet's tabs (`agent.html#flow=AGT-57`, `agent.html#flow=AGT-26`; on by default, no Labs entry)

- What was there on main: AGT-57: external agents were turned on one by one ("Enable in Agent" under Agent providers, or
  the toggle under Detected on this Mac) and their models then appeared in the Agent's picker; nothing said which engine
  runs new chats, or offered the built-in loop as one choice among them. The presets (Claude, Codex, Pi, Antigravity,
  OpenCode, Hermes) were already there, Pi included; BUILD.md's "no Pi" was stale. AGT-26: tabs Remembered / Suggested /
  Tasks / Faded / Files / History, icon-only Pin / Edit / Forget, and Move scope already there as a "Move to…" list over
  the store's four scopes (chat, project, workspace, person). AGT-27/28's held suggestions and Tidying are kept as they were.
- Built, AGT-57: Settings › Models › Agent harness, a choice of Mini's built-in loop and each registered agent, each with
  one line on what it is (Claude Code asks before each tool call, Codex only past its sandbox, Pi runs without tools, an ACP
  agent's plan and requests show in Mini's cards; a registration that did not come from a detected agent reads as "an agent
  on this Mac", since the host does not say how it is started). Choosing writes the Agent's own `defaultModel` setting: a
  registration's first model (or the one already chosen), or for the built-in loop your first provider's default (else an
  environment key's model). A registration that is off asks the same question as "Enable in Agent" and turns it on with
  the same `allowTurns` call. One with no models yet, or unreachable, cannot be chosen and says why; in an organisation's
  workspace external agents cannot be chosen (the host lists them only in personal ones). "Set up another" opens the
  Register agent provider dialog with a preset filled in, and that dialog now says what the command will run as. The open
  Agent applies a new default model to the composer at once and reads the model list again. Settings search finds it.
- Built, AGT-26: tabs in the vision's order and words where the meaning is the same: Items (was Remembered), Episodes
  (was Tasks: finished tasks), Suggested, then Faded, Files and History, which the vision has no word for. Items can be shown
  by type: All, Facts, Preferences, Procedures, with counts. Pin / Unpin, Edit and Forget carry their words beside the icon
  and keep their accessible names ("Pin: <text>"). Move scope is the list "Move scope…" with This chat, This project, This
  workspace and Everywhere (the person scope, offered only where memory can follow you).
- On by default: both work fully in the web UI over host endpoints that already exist, need nothing from the Rust host,
  send nothing new off the device (an agent receives the conversation only once you enable it, as before) and give the
  agent nothing new.
- Code: ui/shell/src/pages/settings/harnessLogic.ts, AgentHarness.tsx, Models.tsx (presets moved to harnessLogic.ts,
  Register dialog opened with a preset), SettingsUi.tsx (`Choice` can be disabled), search.ts, api/client.ts
  (`detectedId`); apps/agent/src/ui/controller.ts (settings listener), MemorySheet.tsx, Notebook.tsx, agent.css.
- Tests: ui/shell/src/pages/settings/harnessLogic.test.ts, agentHarness.ui.test.ts, search.test.ts;
  apps/agent/test/memory-sheet-tabs.test.tsx, default-model-setting.test.ts, memory-notebook-ui.test.tsx.
- Left: the vision's "shared plan and approvals" preview per engine in the chat is not built (the cards are the host's
  and already shared). The harness kind of a registration made by hand is not known, so it gets the general line. The
  vision's Export sheet with a format choice is not changed (Export and JSON buttons stay). Not looked at in a running Mini
  window. BUILD.md's two rows still say Partial.

## Flows AGT-64, AGT-65 and AGT-67: Delete in a routine row's menu, Run again with the failed step, and the event trigger picker (`agent.html#flow=AGT-64`, `#flow=AGT-65`, `#flow=AGT-67`; on by default, no Labs entry)

- What was there on main: the Routines tab of Recipes (an Agent app, `category: agent`) had per-row Pause / Resume (a
  toggle), Run now, Edit and an expandable history with each run's summary. Delete was only in the edit sheet, with no
  confirm and no Undo. A failed run showed a Failed pill and a one-line summary; the button still read Run now. The event
  trigger was a select of four known event names plus "Another event…" for a typed name (the datalist had already gone).
- Built, AGT-64: each routine row has a "More for …" menu (Run now or Run again, Pause or Resume, Edit, Delete…). Delete…
  asks in a dialog titled with the routine's name ("Delete “Weekly vendor check”?"; it stops running, its history goes,
  its recipe stays). On Delete routine, `api.deleteRoutine` reads the stored routine and its whole history, then removes
  it as the sheet's delete does; the toast "Deleted “…”" offers Undo (`command toast.action`), which calls
  `api.restoreRoutine`: the routine is scheduled again as it was (a paused one stays paused) and its history written back.
  Only the latest delete can be undone, once; a failed delete says why and offers no Undo.
- Built, AGT-65: `runFailure` reads the run record for the first step that failed or was refused (number, label, action,
  its error), else the run's own error; a mode's skipped steps and a hand-off are not failures. A row whose last run failed
  shows "Run again" (same `recipes.routine.run.v1` as Run now); opened, it shows "Step 2 failed: Read folder", the reason,
  the action name, and Run again and Edit inputs above the history. Rows that did not fail keep Run now.
- Built, AGT-67: the event trigger shows what the routine waits for in words ("Team board · A task is assigned") with
  Choose an event or Change. That opens a picker of the known events grouped by app (from the event's first part), each
  in words with its name, and a search over words, name and app. A searched name that is not listed but looks like an
  event can be used as is, and "Another event…" opens the free-text field as before; No event clears it. Both routine
  sheets (recipe and chat) use it. No routine can wait for anything it could not wait for before.
- On by default: all three work fully in the web UI with the host calls Recipes already makes (`schedule` set/remove, kv),
  need nothing from the Rust host, send nothing new off the device and give the agent nothing new.
- Code: apps/recipes/src/core.ts (`runFailure`, `KNOWN_EVENTS`, `EVENT_LABELS`, `eventApp`, `eventChoice`, `eventGroups`,
  `looksLikeEvent`), src/ui/api.ts (`deleteRoutine`, `restoreRoutine`, `DeletedRoutine`), src/ui/App.tsx (row menu,
  confirm, Undo, failure card), src/ui/parts.tsx (`EventTrigger`), src/ui/styles.css (`.rc-fail*`, `.rc-evt*`).
- Tests: apps/recipes/test/routine-row-flows.ui.test.tsx (confirm and Cancel, delete with Undo once, failed delete, the
  api's delete and restore, `runFailure`, Run again and the failed step, the row menu, event groups and search, picking,
  free text, No event).
- Left: no app manifest declares the events it sends (the manifest schema has no field for it), so the picker is built
  from the known list; an app that starts sending a new event needs it added there or typed in. The island activity "A
  routine did not finish" was already there and is unchanged; the vision's "1 failed" count on the tab and the heartbeat
  view after an event fires are not built here. The edit sheet's own Delete keeps its old behaviour (no confirm, no
  Undo). Not looked at in a running Mini window. BUILD.md (generated) still has the old notes for the three rows.

## Flows VOI-01, VOI-04 and VOI-05: voice rim, barge-in and per-step narration, microphone help (`command.html#flow=VOI-01`, `#flow=VOI-04`, `#flow=VOI-05`; rim, barge-in and microphone help on by default; per-step narration behind the new lab "Narrate each step", off)

- What was there on main: no rim of any kind while Voice listened (the Ambient rim lab lights a listening pane, not the window); Mini's
  spoken reply or narration stopped only once a new recording had started (after the host was asked for speech providers), and
  narration was one line ("On it."); a denied or missing microphone showed one sentence and Try again.
- Built, VOI-01: a thin rim inside the window's edge while Voice listens with the microphone on (frame/voice/VoiceRim.tsx, mounted by
  the island host). It follows Voice's published `voice.session` through the existing `voiceLive` signal, so it goes out when Voice
  stops listening, is muted, thinks or ends. Kit tokens only (the listening colour `--ok`, `--dur-*`), never takes the pointer, fades
  in and breathes, still under Reduce Motion (system or Mini's own), a solid `Highlight` ring in forced colours. It stays lit when the
  window is not focused: the design does not dim it, and a live microphone should stay visible.
- Built, VOI-04 barge-in: pressing the Talk shortcut or the orb while Mini speaks (a reply, a narration line, another app's `say`)
  stops the speech at once, before the microphone is asked for, and what the person says is the next turn. Speech detected by the
  microphone cannot interrupt: Voice never listens while Mini speaks (it stops speaking first), so there is no detection to hook into.
- Built, VOI-04 per-step narration (Labs): a "How much to say" choice, One line (the default, as before) or Each step, in Voice's
  settings and Settings › Voice, shown only while the lab is on. With it, while Voice waits on a headless run it asks
  `agent.run.get.v1` for the run's card (the plan's step titles and the current one; no words for a run that may not share) and says
  the current step's title when it changes: one sentence, at most 60 characters, at least 4 s apart, never over a line still being
  spoken, at most 6 a run. A press cuts it short like any speech.
- Built, VOI-05: the host has no op to open the system's privacy pane (the desktop's `openExternal` opens only http and https links,
  `system.launchApp` only launches an app), so there is no Open System Settings button. The message names the exact place for the
  system Voice runs on (macOS, Windows, Linux) and says "Mini can't open these settings for you."; Voice's card lists the steps in
  order (allow: privacy pane, turn on Mini, reopen if asked, Try again; missing: plug in, check Sound › Input, or pick another input
  device). Retry and Choose input device stay. The steps travel on `voice.session` as an added `error.steps` (bounded, additive).
- On by default: the rim, barge-in and the microphone help work in the web UI, need nothing from the Rust host, send nothing new off
  the device and give the agent nothing new. Behind the lab "Narrate each step" (Voice's own setting `labsNarrateSteps`, last in
  LABS, off): the step titles are new text spoken through the voice the person speaks with, and when that is a speech provider they
  leave the device as text.
- Code: ui/shell/src/frame/voice/VoiceRim.tsx, voice.css, IslandHost.tsx; apps/voice/src/controller.ts (`bargeIn`, `narrateStep`,
  `speakAside`), core/narration.ts (`stepLine`, `currentStep`, `StepNarration`), core/errors.ts (`osOf`, `micSteps`, `explainMic`),
  core/settings.ts (`narration`, `labsNarrateSteps`, `narratesSteps`), core/types.ts, platform/host.ts (`getRun` with `card`),
  session/provider.ts, ui/Main.tsx (`ErrorSteps`, How much to say), styles.css, manifest.json; sdk/js/src/voiceSession.ts
  (`error.steps`); ui/shell/src/state/labs.ts (`stepnarrate`, `VOICE_APP`), pages/settings/search.ts, Voice.tsx, voiceModel.ts;
  docs/CONTRACT.md (the added field).
- Tests: apps/voice/test/voicetalk.test.ts (barge-in on shortcut, orb and during narration; one line by default, lab off, lab on with
  steps spaced out, private runs and narration off; step lines and rate limits; OS steps for denied, missing, busy and grant; steps
  published), test/error-steps.test.tsx; sdk/js/test/voiceSession.test.ts (steps bounded); ui/shell/src/frame/voice/voiceRim.ui.test.ts
  (lit only while listening, Voice only, reduced motion); state/labs.ui.test.ts (the lab, last, off, search words);
  pages/settings/settingsUi.ui.test.ts (the two prefs).
- Left: live words still need Web Speech (VOI-01's other gap). No ducking: speech stops, it does not fade. The rim is not drawn over
  native pages, which the desktop draws above the shell. The Island app shows the message, not the numbered steps. Per-step
  narration covers headless answers only (a hand-off to the Agent panel ends at "Sent to Agent"). Not looked at in a running Mini
  window. BUILD.md is generated from the gap reports, so its three rows still say Partial.

## Flows LIB-02, LIB-03 and LIB-07: Open on an installed app's page, Confirm and Installing before the installed screen, the Updates tab as a list with Update all (`portal.html#flow=LIB-02`, `#flow=LIB-03`, `#flow=LIB-07`; on by default, no Labs entry)

LIB-01 needed nothing here: its tabs, search and kind chips were already on main.

- Already there: the app page's primary button already read Install (BUILD.md still says "Get"). The scope picker, the permission
  review and, with "What it can touch" (on by default), the installed screen with Open and what it can reach were there too.
- Built, LIB-02: an installed app's page now has Open as its primary button, if the app is on and has a screen. An update waiting
  keeps Update to x.y.z first.
- Built, LIB-03: a fresh install from the catalogue now has a Confirm step after "Who is this for?". It reads "Install Terminal
  Buddy 0.9.2 for Just me.", with the listing's permissions in one sentence. If the listing asks for nothing to allow, the button is
  Install for <scope>. If it asks for something, the button is Continue and the usual review follows. Nothing is asked of the host
  before that press, and Back returns to the scope. While the host installs (after the Confirm step's Install, or the review's),
  an Installing step names the app, version and scope with a progress bar. The host sends no progress events for an install, so the
  bar runs without a value. A failure returns to the step that started it, with the error. The installed screen now also lists
  what the install added: screens, actions, a background worker, settings and widgets, from the installed manifest. A file install
  has no version from the catalogue, so it goes straight to the review as before.
- Built, LIB-07: the Updates tab is now a list. Each row shows the name, "0.9.2 → 1.0.0", a "+ <access>" pill for each permission
  the catalogue says it adds (or No new access), the notes, the update icon, and Update (Review when it adds access). Update all
  runs the same one-click update as the icon, one app at a time, only for updates that add nothing. A line names the ones that
  wait for their own review. If the host opens a review anyway, Update all stops there. A failed update shows on its row, and the
  closing toast is the failure toast.
- Left out: the Verified publisher pill and the per-version Signed pill. The catalogue and the Portal's versions list carry no
  verified-publisher or signature field (only sha256, size, scan and blockedAt), so showing either would claim something the data
  does not say. Per-version notes: the Portal keeps notes only for the current listing, which the page already shows under that
  version. The CLI dialog's title (LIB-06) and the kind chips' names (LIB-01) are not part of this change.
- On by default: it all works in the web UI over the calls the Library already makes (install, confirm, updateApp), needs nothing
  from the Rust host, sends nothing new off the device and gives the agent nothing new.
- Code: ui/shell/src/pages/library/installSteps.ts (`askedOf`, `needsConsent`, `confirmCopy`, `addedLines`, `updateRow`,
  `versionMove`, `updateAllPlan`, `updateAllNote`, `updateAllSummary`), InstallFlow.tsx (Confirm step, `InstallingDialog`,
  What it added on `ReadyDialog`), AppDetail.tsx (Open), UpdatesList.tsx, index.tsx (version and asks on Get, the list on Updates),
  library.css (`.lib-upd-name`).
- Tests: ui/shell/src/pages/tests/library.installSteps.test.ts (Confirm words with and without a review to follow or known asks,
  asks from the manifest, what it added, rows, the plan and its note, the summary and its failure tone);
  library.libstore.ui.test.ts (Confirm before any host call, Back, Installing while the host works, installed screen with what it
  added and Open, the review kept, a failure back on Confirm; Install, Open and Update on the app page; Updates rows, Review, Update
  all only for updates that add no access, stop at a review, failure toast).
- Left: no real progress until the host sends install events. Update all leaves the review-needing updates to their rows. Not
  looked at in a running Mini window. BUILD.md is generated from the gap reports, so its rows still say Partial.

## Flows LIB-10, LIB-13, LIB-24 and LIB-27: probation note, paused widgets, the source on each card, the offline catalogue (`portal.html#flow=LIB-10`, `#flow=LIB-13`, `#flow=LIB-24`, `#flow=LIB-27`; on by default; Roll back behind the new lab "Roll back a new version", off)

- What was there on main (BUILD.md was partly stale): LIB-13's "Off · stopped, widgets paused" line under a turned-off app in
  Library › Installed (`installedOffLine`, logic.ts) and LIB-27's "You're offline." banner (OfflineNote.tsx) had shipped. The
  host keeps a new version on probation for 24 hours and restores the old one when a start fails; the shell reported only a
  failed start (frame/AppFrame.tsx) and never read the probation list. A turned-off app's sidebar widget showed an empty body.
  Cards named no source, and a failed catalogue read was a bare error with nothing saved.
- Built, LIB-10 (state/probation.ts, pages/library/ProbationNotes.tsx): GET /updates' `probation` list is kept in a signal
  (state/updates.ts). When an app's view first says ready, the shell reports `api.started(app, true)` once per installed copy
  (sha256 + installedAt) for a copy on probation or installed within a day; a failed report is tried on the next start and can
  never break the frame. Library › Installed shows one note per app on probation: "Updated, trying it out." with "Terminal Buddy
  1.0.0 is new. Mini is trying it out for 18 more hours and keeps the version before it ready, in case it fails to start."
- Behind a Labs switch, off: "Roll back a new version" (core `labs.librollback`, appended at the end of LABS, with its signal,
  labs.ui test and Settings search words). It adds Roll back to that note, with a confirmation; on yes the shell calls
  `api.rollBackApp(app)` (`POST /apps/{id}/rollback`, the person's own request) and says "<app> is back on <version>.", or why
  the host refused. The update history and the activity log say the person rolled it back, no update error is kept, and
  `auto-safe` does not put that version in again. On a host without the request it says that rolling back needs a newer Mini;
  it never reports the version as failing to start. (Until 2026-12-24 it did, through `api.started` with ok false.)
- Built, LIB-13 (frame/sidebar/Widgets.tsx, `pausedByAppOff` in state/widgetsModel.ts): a sidebar widget whose app is off
  keeps its tile, its subtitle reads "Paused", the body says "<widget> is paused while <app> is off.", and the existing status
  line keeps Turn on. A widget that is gone (not just off) is not called paused.
- Built, LIB-24 (pages/library/savedCatalog.ts, the card in pages/library/index.tsx): each card ends with a source pill,
  "Built in" for Mini's catalogue or the portal's host name, then one pill for every other source offering the same package
  ("Also offered by …"), since `dedupeCatalog` keeps one entry.
- Built, LIB-27 (savedCatalog.ts, CatalogSources.tsx): after every good catalogue read the card words of each source (no
  manifests, capabilities or installed state; 400 per source, 8 contexts) are saved in this device's localStorage under
  `mini.library.savedCatalog`, per context; a source the read did not return keeps its earlier copy, a disconnected portal's
  copy is dropped. A source is offline when the browser is offline (every portal), when the host could not check an app
  installed from that portal (`uncheckedUpdates`), or when the host does not answer at all (every source). While one is,
  Library › Apps lists each source: "2 built-in apps. They still list and install.", "Offline. Showing what was saved on 2 Dec."
  or "Offline. Nothing from it was saved on this device yet.", with Try again. The saved apps of an offline source join the
  grid marked Offline in place of Get (Get from elsewhere says, with the failure tone, it can't be installed while offline).
  With no host answer and a saved list, the grid shows it instead of the error; with nothing saved, the error stays.
- Nothing new leaves the device and the agent gets nothing new: the saved list is a copy of what the host already gave this
  shell, and `started` goes to the local host.
- Tests: state/probation.test.ts, pages/library/savedCatalog.test.ts, pages/tests/library.libhealth.ui.test.ts, two cases in
  pages/tests/widgets.ui.test.ts, state/labs.ui.test.ts.
- Left: a probation progress card with crash counts and the "failed probation, you are back on 0.9.2" Updates notice (the host
  sends no crash count; its update error already says a rollback happened); a rollback request of the person's own (host);
  detecting a portal that is down while the network is up when no installed app comes from it (needs the host to report
  which portals it read); the Dashboard app's own tile for a turned-off app still shows its error text; a Catalog sources view.

## Flows NTF-03, NTF-05 and NTF-06: Requests filters and requester rows, Approve or Deny on the Dashboard answered in place, the expired notice (`command.html#flow=NTF-03`, `#flow=NTF-05`, `#flow=NTF-06`; on by default, no Labs entry)

- Checked on main first. The "probable bug" in BUILD.md was already fixed: `routeRequestId` (pages/requests/logic.ts) reads
  `params.request` before `id` and `sub`, with a test. NTF-06's notice was already built (state/requestLapsed.ts, Tide round
  thirty-six): a request this window showed as waiting that lapses leaves "A request from Release bot expired: …" with Show in
  Requests, under Tide, which is on by default. So nothing new was built for NTF-06.
- Built, NTF-03: the Requests list has a row of chips under its heading, All plus App, Agent and Status, each with a count. Chips
  of different kinds combine; pressing a chosen one lets it go. A chip counts what it would show with the other chips as they are,
  a kind is offered only where it can narrow the list (two or more values, or one is chosen), and the chips start empty with each
  tab and when a route opens one request. "Nothing matches these filters" has Show all. Each row now leads with who asked: the
  app's own icon, or the agent's avatar (`BotAvatar`, seeded by the agent's app or the outside agent), the kind's tile only for
  Mini or you, and shows the risk the request already carries ("Medium risk") under its kind or status pill.
- Built, NTF-05: Approve or Deny on the Dashboard's Needs you row (and its a and d keys) no longer takes the person to the Requests
  page. The shell sees Mini's own Dashboard open `core/requests` with a request and a decision, and when this window lists that
  request as waiting for the person (not a question, not routed to admins, not expired) it raises Mini's own approval card over the
  Dashboard instead (`answerInPlace`, frame/AppFrame.tsx). The card answers through `decideShown`, the same path as the Requests page.
  The route's decision is never sent by itself: an app's openView is not the person, so the person still presses on Mini's card.
  The Dashboard does not hear `request.decided` for another app's request, so it reads its waiting list again every 2 s for at most
  3 minutes and redraws Needs you once that request has gone (`Store.watchAnswer`): the row clears in place. Any other app, or a
  request this window does not list, still opens the Requests page as before.
- No Undo: no decision can be taken back once the host has it (the asker is told at once; an "Always" rule is removed in Settings ›
  Permissions), so none of these answers offers one.
- Left out: "Tell the agent" (NTF-06) is not turned on: it sends the agent a new message. It stays behind the existing lab "Requests
  wait for an answer" (labs.tidesnooze, off). The notice's button keeps its wording, Show in Requests, as requestAnswered.ts uses.
- On by default: everything here works in the web UI, needs nothing from the Rust host, sends nothing new off the device (the
  Dashboard reads only the waiting list it already reads) and gives the agent nothing new.
- Code: ui/shell/src/pages/requests/logic.ts (`requestApp`, `requestAgent`, `requestStatus`, `requestChips`, `filterRequests`,
  `toggleFacet`, `rowLead`), pages/requests/route.ts (`routeRequestId`, `decidable`, `routeDecision`, `answerInPlace`: a
  types-only leaf, so AppFrame can import it without the page's logic; a static import of logic.ts from AppFrame made
  src/importOrder.ui.test.ts hang), pages/requests/index.tsx (chips, `RowLead`, row risk, `NoMatch`), frame/AppFrame.tsx (openView); apps/dashboard/src/store.ts (`watchAnswer`, `ANSWER_POLL_MS`, `ANSWER_WATCH_MS`),
  src/ui/builtins.tsx (Needs you).
- Tests: ui/shell/src/pages/tests/requests.test.ts (facets, counts, combining, row lead, route decision, `answerInPlace` and its
  wiring), pages/tests/requestsFilters.ui.test.ts (chips on the page, combining and All, avatars and icons, risk on rows);
  apps/dashboard/test/needsyou.test.tsx (Allow once and Don't allow send the decision and watch until the row clears, stops on its
  own, Open watches nothing).
- Left: the Requests page itself does not read `params.decision` when it is opened instead (another app, or a request this window
  did not list); the person picks there as before. Not looked at in a running Mini window. BUILD.md is generated from the gap
  reports, so its three rows still say Partial.

## Flows BLD-03, BLD-04, BLD-07 and BLD-08: example chips, the Saved · Reloaded pill, Problems · N, sample events with a dry run (`portal.html#flow=BLD-03`, `#flow=BLD-04`, `#flow=BLD-07`, `#flow=BLD-08`; on by default, no Labs entry)

- What was there on main (BUILD.md's rows were stale): the draft sheet already said Accept and Discard; ⌘S / Ctrl+S already saved
  at once and rebuilt the preview at once, with a "Saved ⌘S" pill in the header and a separate "Reloaded in N ms" pill on the
  preview (the 260 ms debounce while typing stays); the check panel was already headed "Problems · N" with "Repair all safe ones"
  running each row's own safe fix (test/problems-repair.test.tsx). Built only the gaps below.
- Built, BLD-03: the hub's three example chips (Timer, Snippets, Standup bot) under "Describe what to build". A press puts the
  sentence in the box and focuses it; nothing is drafted until Draft is pressed. The examples moved to core/examples.ts and are
  shared with From sentence to app and Rapid (re-exported from core/sentenceApp.ts), so the describe bar does not load that module.
- Built, BLD-04: after a save, once the rebuilt preview has loaded, the header pill reads "Saved · Reloaded in N ms ⌘S". Only the
  rebuild the save asked for counts (usePreview's `saveReload`); the next edit takes the pill away as before.
- Built, BLD-08: "Sample events" in the bot simulator: a mention (worded with the bot's first starter), the pack's own schedule (its
  scheduleHint, else the hub's "weekday 09:30") and "task assigned", each with Send. Send takes the same path as a typed message
  (the walk moved to core/simulate.ts unchanged) and adds what woke the bot (or that the pack has no trigger of that kind, or that
  the trigger is off). Each bot turn shows "Actions it took", built from the same walk: woke on, stopped at a condition, wrote an
  answer, replied or handed off, each outward one marked "dry run, nothing sent". Nothing is run, posted or handed to anyone and no
  model is asked.
- On by default: all of it is Builder UI over what Builder already computes; it needs nothing from the Rust host, sends nothing new
  off the device and gives the agent nothing new.
- Not built: syntax highlighting in the code editor. Builder has no highlighter among its dependencies (CodeMirror and Lezer are the
  Editor app's), and the brief allows no new package, so the editor stays a plain textarea.
- Code: apps/builder/src/ui/DraftBar.tsx, ui/App.tsx, ui/PreviewPane.tsx, ui/usePreview.ts, ui/BotSimulator.tsx, core/examples.ts,
  core/simulate.ts, core/sentenceApp.ts, styles.css.
- Tests: apps/builder/test/builder-polish.test.tsx (chips fill the box and draft nothing, then Accept and Discard; sample events from
  the pack; the dry run's actions for a mention, an off trigger, a missing trigger, a handoff and a failed condition; the simulator
  UI with Send and the typed path), test/save.test.tsx (the Saved · Reloaded pill, ⌘S reloads with no change).
- Left: no streaming "Writing files…" list or permissions summary in the draft sheet (BLD-03); the mock's people-and-time lines in
  the dry run ("asked 4 people") would need a real run and are not invented. Not looked at in a running Mini window. BUILD.md is
  generated from the gap reports, so its four rows still say Partial.

## Flows SET-05, SET-09 and NTF-08: find a binding by name or keys, top bar items in Settings, Do Not Disturb with a length (on by default, no Labs entry)
- What was there on main: the Mod+/ sheet already had a Find field, but it matched names only, and its groups were a hand-written
  table. Settings › Appearance › Top bar had the island row only; the band had no Search entry at all. Do Not Disturb was a toggle in
  Settings and 1 hour / 4 hours / until off in the Controls menu, with no banner.
- Built, SET-05: the sheet's groups are built from the command registry where it carries keys (the shortcut model's default and
  Hyper bindings, `EXTRA_COMMANDS`, and the palette's own carried shortcuts, read lazily through `loadCommands`). A hand-written row
  that names a default binding keeps its wording and moves to that command's group; hand rows the registry lacks (Copy and call,
  pins, cue sheet, more) stay. A command with no key says "No key", a person's own binding shows, a lab command shows only while its
  lab is on. Find matches every word of a name, or, when the query looks like keys ("ctrl alt \\", "⌘⇧P", "Mod+K"), the chords in
  every form (symbols, spelled, spoken, Mod as Cmd or Ctrl).
- Built, SET-09: three rows in Settings › Appearance › Top bar: Search entry (a "Search ⌘K" chip that opens the bar; off by default,
  since the band never had one), Relay chip and Voice button (both on, as before). Hiding the Relay chip moves Mini Relay into the
  Controls menu; hiding the Voice button leaves the microphone-in-use sign. Kept on this device like the other layout prefs
  (`mini.topbar.search`, `.relay`, `.voice`), and found by Settings search.
- Built, NTF-08: Do Not Disturb with a length, in Settings › Notifications and the Controls menu alike: For 1 hour, Until this evening
  (6:00 pm, offered while at least half an hour of the day is left), Until tomorrow (8:00 am), Until I turn it off. While it runs, a
  banner in Settings says "Do Not Disturb is on until 6:00 PM" (in this computer's clock) with Turn off; the band chip and menu say the
  same. It writes only the existing `dnd.enabled` / `dnd.until` core settings, which the host already reads.
- Not built: the "Approvals always show" tag. Approvals do not come through Do Not Disturb: the host gives approval notifications
  high priority, and with Follow Do Not Disturb on only urgent ones pass (crates/mini-host/src/delivery.rs). Saying otherwise would be
  false; making them pass needs a Rust change.
- On by default: all three work in the web UI, need nothing from the Rust host, send nothing new off the device and give the agent
  nothing new.
- Code: ui/shell/src/state/shortcutsSheetModel.ts (`buildSheet`, `filterSheet`, `looksLikeKeys`, `keyForms`), shortcutsModel.ts
  (`groupOf` exported), frame/Overlays.tsx (`ShortcutsSheet`, `useRegistry`, `LAB_KEYED`); state/store.ts (`topbarSearchEntry`,
  `topbarRelayChip`, `topbarVoiceButton`), frame/TopBand.tsx (`BandSearch`, `relayInMenu`, the DND menu and chip), frame/Island.tsx,
  pages/settings/Appearance.tsx, search.ts; state/proactiveModel.ts (`dndChoices`, `eveningEnd`, `tomorrowEnd`, `dndEndText`,
  `dndPatchUntil`), proactive.ts (`setDndUntil`), pages/settings/TopbarAlerts.tsx (`DndSetting`).
- Tests: state/shortcutsSheetModel.test.ts, frame/shortcutsSheet.ui.test.ts (groups from the registry, find by keys and name, person
  binding, No key, a lab command); pages/tests/topbarItems.ui.test.ts, pages/relay/indicator.test.ts (rows, kept, search, the band
  following each); state/proactive.test.ts and pages/tests/dndLength.ui.test.ts (the choices and their ends, the words, the banner and
  Turn off, only the two settings written).
- Left: the vision's own rebinding of ⌘B and ⌘\ was not changed. An Island app that draws its own voice pill is not hidden by the
  Voice button row. Not looked at in a running Mini window. BUILD.md is generated from the gap reports, so its rows still say Partial.

## Flows LIB-04, LIB-05, LIB-08 and LIB-09: Don't allow on Requests, the Library ⋯ menu and Catalog sources, a dropped package's size, update progress and failure in words, the update review as the vision words it (`portal.html#flow=LIB-04`, `#flow=LIB-05`, `#flow=LIB-08`, `#flow=LIB-09`; on by default, no Labs entry)

- Built, LIB-04: the Requests page's refusal button reads "Don't allow", as the approval card already does (`DONT_ALLOW` in
  pages/requests/logic.ts); the limits note says so too. Words only: the same decisions, in the same order.
- Built, LIB-05: the Library header's row of buttons became a ⋯ menu after Search: Install from file…, Publish…, Catalog sources,
  then My listings and Developer settings. Catalog sources opens a dialog listing every source (built-in, each portal) with where it
  stands, Try again on one that is offline, and Accounts… to connect a portal. A drop on Install from file that carries the file says
  its name and size ("notes-1.0.0.minipkg · 2.0 KB"). The "publisher not verified" note, "(not verified)" beside the publisher and
  Install anyway now show for every file install, not only with the "What it can touch" lab on: a file is not checked against a
  signed catalogue, and the review carries no signature, so Mini can't say who made it.
- Built, LIB-08: under an installed app's Library card and on its Updates row, a line says "Updating Terminal Buddy to 1.0.0…"
  while the update runs, a visible "Update failed · Retry" pill with the reason and "You are still on 0.9.2." after a failed try
  (Retry is the same one-click update as the icon), and an "Updated" mark with "0.9.2 → 1.0.0" for ten minutes after it worked,
  whether it went by the icon, the Updates list or a review (`recentUpdates`, `noteUpdated` in state/updates.ts).
- Built, LIB-09: an update that asks for more reads "Terminal Buddy 1.0.0 needs more", "Added access is marked", with Keep current
  (which says "Still on 0.9.2. Nothing was installed. 1.0.0 stays in Updates until you accept it."), Update without new access and
  Accept and update, and the update icon is marked Needs review, with the "What it can touch" lab off too. The lab still adds the
  map, the diff in words and the four cells. Same three actions as before.
- Not built: "Choose file…". Neither the SDK nor the host has a file picker that returns a path, and the engine's own file input
  gives a name without one, so the path field stays. "Never offers Always for a push" and the "In ~/Projects/atlas · uses the
  network to reach github.com" line (LIB-04) change what is offered and need data the request does not carry; the request toast's
  Deny and Approve are the Trust lane's and were left. The "updated" badge and failure pill are not on the sidebar entry or the
  launcher tile, where the 16px icon keeps its tip. The probation sentence after Accept and update is the existing Installed note
  (LIB-10), not a new line in the dialog.
- On by default: all of it is words and layout over what the host already returns; it needs nothing from the Rust host, sends
  nothing new off the device and gives the agent nothing new.
- Code: ui/shell/src/pages/library/LibraryMenu.tsx, CatalogSources.tsx (`CatalogSourcesDialog`), index.tsx, FileDialog.tsx,
  drop.ts (`packageLine`, `baseName`, the File kept beside a path), UpdateStatus.tsx, UpdatesList.tsx, InstallFlow.tsx
  (`ReviewDialog`), library.css; ui/shell/src/state/updatesModel.ts (`updateStatus`, `UPDATED_FOR_MS`), updates.ts;
  frame/UpdateButton.tsx, frame/UpdateReview.tsx; pages/requests/logic.ts, index.tsx.
- Tests: pages/tests/library.libreview.ui.test.ts (the menu and its rows, the page's bar, Catalog sources, the update line's three
  states, Retry, the note from a review); pages/library/drop.test.ts and fileDialog.ui.test.ts (name and size);
  frame/touchUpdate.ui.test.ts and pages/tests/library.installFlow.touch.ui.test.ts (the LIB-09 words and the file note with the lab
  off); pages/tests/requests.test.ts and requestsRefusal.ui.test.ts (Don't allow).

## Library polish: app detail gaps, add-on foot, Themes shelf, widget look, one Don't suggest (LIB-11, LIB-14, LIB-16, LIB-20, LIB-21)

- Built, LIB-11: Library › Installed says under each app with screens how often it was opened, "Opened 31× in the last 7 days",
  with a small bar against the most-opened app, read from Mini's own local counters (`GET /api/v1/usage`, counts only, on this
  computer). An app not opened once in that window, and installed longer than it, reads "Not opened in the last 7 days" with
  Remove…, which opens that app's usual Uninstall confirmation (nothing is removed without its press; never for a required app).
  With counting off nothing is said. The per-row Enabled switch, Revoke, settings, actions, Data, Updates and uninstall were there.
- Built, LIB-14: an add-on's card in the catalogue ends with "Adds to Editor" (its `extends` hosts, named from the installed apps or
  the catalogue, else by id). Its details draw the host app as a box with the parts the add-on fills, one per contribution
  (`contributes[point]`), named by the host's own `extensionPoints[].ui.slot` (Panel, Toolbar item, Renderer…) when the host is
  known, else "Part of the screen" or "Behind the scenes"; a host that is not installed says so.
- Built, LIB-16: a Themes chip after Packs filters the catalogue to theme packs and shows them as a shelf. Each card draws a small
  window (sidebar, ground, a card, an accent button) in the pack's own colours for the light or dark Mini is in, read from the
  manifest's `pack.theme` with the theme file's own checks (`parseThemePack`); a rail pack draws a rail. An installed pack offers
  "Use this theme", which goes through Appearance's own `switchPack` (the wipe lab included); the chosen one says In use; one not
  installed offers Get (the usual install review). A theme pack's details show the preview in light and in dark.
- Built, LIB-20: each Widget Gallery card has Glass / Flat beside its size. Both are the one shipped preset (`glass`): Flat draws it
  opaque, as Reduce transparency does. It changes the preview only; a placed widget follows Mini's look.
- Built, LIB-21: the shelf's two refusals are one "Don't suggest" button with a menu, in the gallery's shelf and the Dashboard's:
  "This one" (new `neverThis` op: that suggestion never again, kept in the ledger as `refused`, the app's others stay), and "From my
  usage" on a usage card (as before: no usage suggestions, counters off and cleared) or "From <app>" on an app's card (as before).
- On by default: everything above works in the web UI, needs nothing from the Rust host, sends nothing new off the device and gives
  the agent nothing new. No Labs switch.
- Not built: LIB-11 "Clear data" (the host has no op that empties an app's storage and keeps the app; only uninstall with purge),
  and "Undo" on the uninstall toast (no op puts a removed app back without a new install review; that is LIB-12). The "What it can
  touch" map was already built behind Labs › Touch and is unchanged. LIB-14's host "Add-ons" settings list with per-add-on toggles
  exists as the add-on performance lab (AddOnLoad.tsx); no host app mounts add-on slots yet (runtime slot work, AK21). LIB-20's Flat
  as a choice that sticks to a placed widget needs a second preset id, mirrored in Rust (`WIDGET_PRESET_IDS`), and a style field
  in `dashboard.tile.add.v1`; so the picker is a preview.
- Code: ui/shell/src/pages/library/installedUse.ts, InstalledUseLine.tsx; addOnSlots.ts, AddOnParts.tsx (`AddsToFoot`,
  `AddOnDiagram`); ThemeShelf.tsx (`entryPack`, `themeOffer`, `ThemePreview`, `ThemeShelf`); logic.ts (`theme` kind filter,
  `isThemePack`); index.tsx and AppDetail.tsx (wiring); library.css; pages/widgets/Gallery.tsx (`PREVIEW_LOOKS`, `PreviewCard`
  `look`), frame/widgetView.css; pages/widgets/Suggested.tsx (`DontSuggest`), apps/dashboard/src/ui/Suggested.tsx;
  sdk/types/suggestions.ts (`neverThis`, `dontSuggestChoices`); state/suggestionsModel.ts (`neverThis`, `refused`), suggestions.ts.
- Tests: pages/tests/library.polish.ui.test.ts (usage line and Remove…, add-on foot and diagram, Themes chip, shelf, Use this
  theme and In use, details preview, Glass/Flat, the Don't suggest menu); state/suggestionsModel.test.ts (`neverThis`, storage);
  pages/tests/updates.test.ts (chip list); apps/dashboard/test/suggested.test.tsx (one button, the menu, the ops sent).
- Left: not looked at in a running Mini window. BUILD.md is generated from the gap reports, so its rows still say Partial.

## Flows SET-31, UPD-03, SET-23, SET-25 and SET-19: About build rows and Copy version, the manual Updates row, whose visits to delete, the restore report, the mic test (`settings.html#flow=SET-31`, `#flow=UPD-03`, `#flow=SET-23`, `#flow=SET-25`, `#flow=SET-19`; on by default, no Labs entry)
- What was there on main: About had the version in its header, a "View desktop releases" link, Mini updates (check now, check
  automatically), Where your data lives and the licences. Delete browsing data already had the time range (hour, day, 7 days, all) and
  "Cleared N visits." in the row's sub line. Restore already showed the Added / Skipped / Changed report as a table with counts
  (`restoreRows`, tested in pages/tests/privacy.model.test.ts), so SET-25 needed nothing new; BUILD.md was stale there. Voice had
  device, engine, noise, autosend, wake, voice, rate, narrate and a speak preview, with no mic test.
- Built, SET-31: a "This build" group at the top of About: Version ("Mini 1.4.2") with Copy version, Build (the first 12 characters of
  the embedded shell's SHA-256 the host already reports as `shellBuild`, the platform, "development build" when `dev`), Host
  ("mini-host 1.4.2 · API v1 · the desktop app", from `version`, `api`, `role`) and Engine (the engine new pages open in, from
  `GET /api/v1/engines` read without the catalogue, with its version and a count of other packs; hidden when the host lists none).
  Copy version writes the same lines, with the full build id, to the clipboard and says "Copied the version and build."; nothing is
  sent. `HostStatus` gained the optional `api`, `shellBuild` and `dev` the host already sends.
- Built, UPD-03: an Updates row "How updates install": "Updates are manual today…" with Open release page, which is the newer
  version's own page when the host found one, else the release list About already linked (`VITE_MINI_RELEASE_REPO`); a build with no
  release page says so and offers no link. The header's duplicate "View desktop releases" link was dropped.
- Built, SET-23: "Whose visits" (Mine and the agent's / Only the agent's), the two things the host's clear op takes (`since`,
  `agentOnly`). With Only the agent's the range is hidden, since the op then deletes every agent visit whatever the range, and the
  confirm asks "Delete all of the agent's browsing history?". A "What is deleted" row says Browsing history; its help says cookies and
  site data are kept by the engine and cannot be deleted from here yet. The result is its own status line from the op's count
  ("Cleared 1,284 visits.", "Cleared 1 visit.", "Nothing to delete: no visits matched.").
- Built, SET-19: "Test the microphone" under Input device. Test opens the chosen device through a new `openLevelMeter` in
  frame/micCapture.ts (getUserMedia and an analyser only, no MediaRecorder) and shows the level as a bar; Stop, leaving the page or
  30 seconds let the microphone go. Heard text shows only when the window's speech recognition says it runs on this device for
  Voice's language (`SpeechRecognition.available({langs, processLocally: true})` is "available", or the older `availableOnDevice`) and
  the instance takes `processLocally` (or `mode = "ondevice-only"`); otherwise the panel says heard text needs on-device recognition
  and shows the level alone, so no audio goes anywhere new. A refused or missing microphone is said in the panel.
- Not built: cookie and site-data kinds (no host op; would need a Rust change). The listening-mode setting (Hold / Tap / Always):
  Voice has no such mode, only the shortcut's hold-or-quick-press behaviour and the existing "When a session starts" and "After Mini
  answers" settings, so nothing was added. The "Restore later" saved card with size (SET-25's second gap): the backup's done line
  already gives the file name and size. A build number beyond the shell hash: the host reports none.
- On by default: every part works in the web UI with what the host already returns, needs nothing from the Rust host, sends nothing
  new off the device (clipboard only; the release link existed; mic audio stays local) and gives the agent nothing new.
- Code: ui/shell/src/pages/settings/aboutModel.ts, About.tsx (`BuildRows`, `ManualUpdates`), privacyModel.ts (`CLEAR_WHO`,
  `clearBody`, `clearQuestion`, `clearWarning`, `clearedLine`, `CLEAR_KINDS`, `CLEAR_NOT_COVERED`), Privacy.tsx (`ClearHistory`),
  micTestModel.ts (`localRecognizer`, `levelPercent`, `micError`, `micTestLanguage`), Voice.tsx (`MicTest`), frame/micCapture.ts
  (`openLevelMeter`), search.ts (words and rows), api/client.ts (`HostStatus`).
- Tests: pages/settings/aboutModel.test.ts (rows, copy text, release page, search words), aboutBuild.ui.test.ts (rows rendered, Copy
  to the clipboard with no request, clipboard refusal, no engines, the Updates row and its link), clearHistoryWho.ui.test.ts (bodies,
  result words, no cookie kind, the agent-only clear), micTestModel.test.ts (meter maths, errors, language, on-device only),
  micTest.ui.test.ts (meter, no heard text without local recognition, heard text with it, release on Stop and unmount, refusal).
- Left: not looked at in a running Mini window; the mic test was not tried against a real microphone. BUILD.md is generated from the
  gap reports, so its rows still say Partial.

## Flows SET-11, SET-34, SET-35 and SET-37: Your packs, typed fields in an app's settings, a lock for settings your organisation sets, Settings at phone width (`settings.html#flow=SET-11`, `#flow=SET-34`, `#flow=SET-35`, `#flow=SET-37`; on by default except SET-34, which is behind the new lab "JSON and number ranges in app settings", off)
- Built, SET-11: under Appearance › Theme pack, a "Your packs" list. Its first row takes a theme.json dropped on it (dashed, lit
  with the accent while a file is held over it) or picked with Choose file; the file goes through the same checks as before and a
  refused file lists every reason. Each of your packs is a row, "Studio Warm (yours)", with "Checked: contrast 4.8:1" (the weakest
  ink, ink2 and muted on any of its surfaces, and on-accent on accent, in light and dark, rounded down) and "In use" when chosen, and
  Use, Save as a file and Remove. Add and Remove moved from the picker row into the list; Save as a file stays there for built-ins.
- Built, SET-34 (lab): in Library › an app › Settings, a setting declared `"type": "json"` is a monospaced JSON box whose parse
  error shows as you type and blocks Save, and is saved as the value it parses to; a number with `min` and/or `max` says "2 to 60"
  (or "2 or more", "60 or less") beside its description and is refused outside it ("Enter a number from 2 to 60.").
- Built, SET-35: a shared lock for any settings row (`Setting`'s `lock`): the row keeps its control in view, dimmed inside a
  disabled fieldset, and a lock line under its words, "Set by your organisation · Acme IT", with who and when only when known. The
  policy names only the organisation whose rules are in force (its name comes from the active context), and nothing says when a rule
  was set, so "when" is never shown today. Applied to the rows org policy already covers: Notifications › Show details,
  Background's three switches and Developer mode. The start page row (flow ACC-22) and the org rules table keep their own copy.
- Built, SET-37: at 440px of Settings or less (the existing third-pane and phone breakpoint), Settings drills down: opened with no
  section named it shows the section list alone, full height, each row with a chevron, search included; picking a section shows it
  alone under a "‹ Settings" button, which has the keyboard; the button (or Escape outside a field) goes back to the list with
  that section's row focused. A link that names a section opens on it. Wider, nothing changes.
- On by default: SET-11, SET-35 and SET-37 work in the web UI, need nothing from the Rust host, send nothing new off the device and
  give the agent nothing new. SET-34 is behind the lab because it was built before the host could carry it. Since 2026-12-24 the
  manifest schema takes a setting of type json and `SettingDef` keeps `min` and `max`, and the host checks both on save
  (CONTRACT § 2 "Settings"). With the lab off a json setting is named but not edited, and the form never sends it.
- Code: ui/shell/src/pages/settings/ThemePacks.tsx, packContrast.ts (`packWeakestContrast`, `contrastLine`), SettingsUi.tsx
  (`Setting` `lock`, `OrgLock`, `orgLockText`, `activeOrgName`), settingsUi.css, Notifications.tsx, Background.tsx, Developer.tsx,
  index.tsx (`data-drill`, the back bar, focus), styles.css (the 440px drill-down), search.ts; pages/library/typedFields.ts,
  AppSettings.tsx (`SettingField` `typed`); state/labs.ts and labSignals.ts (`labTypedFields`).
- Tests: pages/settings/setForms.ui.test.ts (drop and list, refused file, Use, the contrast line; the JSON box and the range hint
  with the lab on and off; the lock line, who and when, the disabled control; list first, drill in and back);
  pages/library/typedFields.test.ts; state/labs.ui.test.ts; pages/settings/layout.browser.mjs updated for the drill-down at 390px
  (not run here: no Chrome in this environment).
- Left: SET-11's live preview of a dropped pack (the picker already previews the chosen pack). SET-35's policy-note panel ("Read
  why"), "who" finer than the organisation and "when" (the policy carries neither), and the org banner on Privacy (another lane
  owns Privacy's data rows). SET-34: no bundled app declares a json setting or a range yet.

## Flows SYN-04, SYN-05, SYN-07, SYN-10 and SYN-11: Relay devices, session details, chip menu, last connected, follow host apps (on by default, no Labs entry)
- What was there on main: Remembered devices listed with scope, dates and an immediate Forget; Paired devices with Revoke; the top-bar
  chip went straight to the Relay page; the environment badge showed the link state; Follow host apps was set only from the Remote app.
- Built, SYN-04: Forget asks first ("Forget My iPhone?", danger, a failure shows in place). Each remembered device shows Connected or
  Not connected, read from the session list (a session a remembered device opened carries its label and `remembered`); when two
  devices share a label, or the list cannot be read, no state is shown rather than a guess.
- Built, SYN-05: a Tunnel details row while the tunnel runs: kind, transport, hostname (named), live streaming (`supportsSse`) and the
  gateway port, from the saved settings and status. Sessions keep their paired, last seen and expiry times.
- Built, SYN-07: pressing the Relay chip opens a menu: "Relay is running" (or starting / has an error), the paired sessions by name and
  access (loaded when it opens), and Relay settings…. Hiding the chip still moves Relay into Controls.
- Built, SYN-10: while a remote environment's link is down, the badge adds "Last connected 3:10 pm. What you see may be out of date."
  from the host's `lastConnectedAt` (in the rail, in its tooltip).
- Built, SYN-11: in a shell over a Relay session, Settings › Mini Relay shows a "Follow host apps" switch that sends the existing
  `set_relay_follow` command for its own session; a refusal puts the switch back and says so.
- On by default: UI over host data and commands that already exist; nothing from the Rust host, nothing new off the device, nothing
  new for the agent.
- Code: ui/shell/src/pages/relay/Devices.tsx, FollowHostApps.tsx, index.tsx, model.ts (`deviceOnline`, `tunnelReadout`);
  frame/RelayIndicator.tsx; frame/EnvironmentMenu.tsx, state/environments.ts (`currentView`, `lastConnectedNote`); api/client.ts
  (`setRelayFollow`); pages/settings/search.ts.
- Tests: pages/relay/rememberedDevices.test.ts, relayFlows.test.ts, relay.test.ts, indicator.test.ts; frame/environmentMenu.test.ts.
- Left: Reconnect for a remembered device or a remote environment (no host op; a device signs back in itself and the environment link
  retries on its own); browser and IP per session, tunnel edge and latency, and an availability history (the host does not report
  them); per-session Follow host apps on the host computer (the host reports the follow state only for the latest Relay shell); green,
  amber and grey chip dots. Not looked at in a running Mini window. BUILD.md is generated from the gap reports, so its rows still say
  Partial.

## Flows PTL-01, PTL-09, PTL-16, PTL-17, PTL-24 and PTL-48: Portal home, shared items, team bots, compute and live updates (on by default, no Labs entry)
- What was there on main: Home already had the organisation summary card (People / Workspaces / Your role) and the Approvals
  "N waiting" card (HomeSummary.tsx), so BUILD.md's PTL-01 row was stale on those; the Live dot in the sidebar footer already
  re-keyed on each coalescer flush (`liveAt`), with no words.
- Built, PTL-01: one "What needs me" card under the summary: approvals waiting (for someone who may open Approvals), overdue and
  due-this-week tasks assigned to you, unread mentions and review or assignment rows from the inbox, at most six with "N more
  below". A task an unread assignment points at is listed once. Each row opens where it is dealt with: the Team board task, the
  message in Messages, or Approvals. It reads the same notifications route the Mentions inbox reads, refreshed on task changes.
- Built, PTL-16: each team bot card says "Owner Aiko Tanaka · Platform can use" (or "Everyone in <org> can use"; the owner is
  left out when the portal does not name one) with a You can use pill. The portal lists only bots you may see, so every listed bot
  is one you can use.
- Built, PTL-17: a strip above the pools: runners online of all runners in owned and granted pools (drained or offline ones not
  counted), this team's jobs running and queued ("…" until the jobs are read, never a false 0), and the team. Shown only when there
  is at least one pool.
- Built, PTL-24: on Overview, a row "2 listings, 1 agent request · Oldest waiting 2 days" with a Needs approvers pill that opens
  Approvals, from the pending requests and listings the page already reads; and, for a server operator only, a health row from the
  existing /admin/health report naming its components ("… · All reporting · Healthy", or which need attention) that opens Server.
  No one else makes that call or sees the row.
- Built, PTL-48: "Updated just now" beside Live, from the coalescer's last flush, ageing to "Updated 30 s ago", "2 min ago" and
  "1 h ago" on a 10 s tick that runs only while the shell shows the Portal (`mini.activeInterval`); nothing before a change arrives.
- On by default: all of it is Portal UI over client calls and server routes that already exist (reads only); it needs nothing from
  the Rust host, sends nothing new off the device and gives the agent nothing new.
- Left out, PTL-09: "Pin to your Dashboard" with Pinned ✓ and a toast. No existing call lets an app put an item on the Dashboard
  (`widget.place` is accepted only from the Dashboard, `widgets.suggest` suggests one of the app's own widgets, and the portal's
  snapshot pin pins to a project home); it needs a new shell or host call.
- Left out: PTL-16's Request pill and request flow (no route to request a bot); PTL-01's check-in rows (the portal keeps no due
  date for check-ins); PTL-17's "runners busy" (a granted pool's runner brief does not say) and one Jobs table; PTL-24's health
  row for org admins who are not operators, the plan card and the sidebar badge step; PTL-48's polling and offline strip.
- Code: apps/portal/src/whatNeedsMe.ts, sections/WhatNeedsMe.tsx, sections/Home.tsx; bots.ts (`botAccessLine`),
  sections/TeamBots.tsx; compute.ts (`computeSummary`), sections/Compute.tsx (`ComputeStrip`); overviewRows.ts,
  sections/Overview.tsx; live.ts (`updatedWords`), LiveUpdated.tsx, app.tsx.
- Tests: apps/portal/src/whatNeedsMe.test.ts, teambots-access.test.ts, compute-summary.test.ts, overviewRows.test.ts,
  live-updated.test.ts. BUILD.md rows updated through docs/design/mini-vision-gap/portal-flows-checked.md and gen-build-data.py.
  Not looked at in a running Mini window.

## Flows PTL-26, PTL-27, PTL-35, PTL-36, PTL-38, PTL-41, PTL-44 and PTL-49: Portal admin gaps (`portal.html#flow=PTL-26` and the rest; on by default, no Labs entry)
- What was there on main: a role change asked first only when an owner was involved; Offboard had no preview of what moves and no
  done note; members could not see their own AI spend (Gateway is an admin section); Unblock version, the operator's Block a package
  version form, the "A new member gets" template preview and most "Suggested" wording were already built.
- Built, PTL-26: every role change asks "Make Dana Okafor an approver?", says what the new role lets them do and, for a step down,
  what they lose.
- Built, PTL-27: "What moves" cards in the offboard sheet (workspaces, apps, devices, reports), counted from the people directory,
  devices and listings the client already reads, worded as the portal's offboarding acts; a source that fails says so. After the
  confirm, the Offboarding page keeps a Done (or Scheduled) note.
- Built, PTL-35: "My AI spend today" on My requests, with a bar against the daily allowance and who else sees the spend, from the
  Gateway view every member can read; the same line under "Your spend today" on Gateway.
- Built, PTL-36 and PTL-49: the listing sheet says "suggested (members choose)"; saving a template says "New members get …, and are
  offered …".
- Built, PTL-38: "See audit" on a decided device opens the Audit log filtered to that device's device actions over all time (the
  Audit log now takes action, target and range from the page location).
- Built, PTL-41: a Peers table under the federation settings, from the saved allow list, with Covers and Policy columns that apply
  deny-over-allow as the portal does.
- On by default: UI over existing client calls and server routes; nothing from the Rust host, no new server route, nothing new off
  the device, nothing new for the agent.
- Code: apps/portal/src/perms.ts (`roleChangeReview`), sections/Members.tsx, offboardPreview.ts, sections/Offboarding.tsx,
  sections/MyAiSpend.tsx (`MyAiSpend`, `Meter`), sections/MyRequests.tsx, sections/Gateway.tsx, templatepreview.ts
  (`templateSummary`), sections/Catalog.tsx, sections/Devices.tsx, sections/Audit.tsx, federation.ts (`peerRows`),
  sections/FederationSettings.tsx.
- Tests: perms.test.ts, member-paging-ui.test.ts, offboardPreview.test.ts, offboard-preview.ui.test.tsx, my-ai-spend.ui.test.tsx,
  templatepreview.test.tsx, template-actions.test.tsx, version-block-ui.test.ts, device-audit-link.ui.test.tsx, federation.test.ts,
  federation-peers.ui.test.tsx.
- Left: the last-owner rule explained before the change (the portal's refusal is shown); bots and tasks cards (the portal's
  offboarding moves neither); a monthly own spend (the portal reports a member's own spend per day) and the vision's "Only you see
  your own spend", which would be untrue; a disk-encrypted device attribute; the federation Delivery column and Test action; the
  operator Storage column; a template version number. Each needs a server field or route. Not looked at in a running Mini window.

## Flows BLD-01, BLD-10, BLD-11, BLD-13, BLD-14, BLD-18 and BLD-20: Builder start, local install, dev reload log, publish, listings, pilot gate (on by default, no Labs entry)
- What was there on main: the six starters in Compose; Install / Update in Mini for visual drafts, through the shell's ordinary install
  review; Link folder with a Dev pill; Publish in four steps with a typed path, the permission summary and a Submit confirm; My listings
  with status chips, counts and "Sent back"; staged rollouts with pilot checks and a reviewed promotion; the "Open visual Builder"
  palette row with an "Open the Builder" confirm (BUILD.md had these as missing or partial; they were already built).
- Built, BLD-01: Compose › New… opens "What are you making?" (App, Add-on, Theme, Widget), then "Name your …" with Create. App and
  Widget open as a new project from the starters (the open one is saved first and kept); the six starters stay in Compose. Add-on and
  Theme are not made in Builder: the sheet gives `mini app new <name> --kind plugin --for dev.mini.editor`, or points to Settings ›
  Appearance › Add theme.json….
- Built, BLD-10: Ship's "Install on this computer" row (Local pill). The shell's own review for a Builder build installs for you alone:
  "Add Focus timer 0.1.0?" · "Local build · just you", then "Installed locally · Not signed", installed on this computer only, not
  signed, not shared, and "When you're happy, use Library › Publish." A code project says to export and build first.
- Built, BLD-11: Settings › Developer shows "<name> · linked", the Dev pill, the folder, Reload, and a reload log. The log is fed only
  by reloads Mini already knows of: Link and Reload pressed there (timed by the round trip) and the host's `apps.changed` "installed"
  for that app, which arrives when `mini app dev` links the folder again after a save (our own press's echo is not logged twice). The
  host has no watcher of its own and names no file, so lines never say which file changed, and the page says so.
- Built, BLD-13: Publish step 1 lists the package paths used here before (Publish, and Install from file), newest first, kept in this
  window's localStorage only, to choose from or type over; the outcome points to Library › My listings.
- Built, BLD-14: My listings has Resubmit… on a sent-back row; it opens Publish titled "Resubmit X" with the approver's note and warns
  when the chosen package is still the version that was sent back.
- Built, BLD-18: each pilot row has a Works pill ("✓ Works", "Reports a problem", "Not reported yet") and each pilot rollout a gate card
  ("2 of 2 pilots report it works · Gate open"), read from the pilot checks the rollout already carries. An open gate whose rollout the
  Portal has not cleared says so; promoting still takes the reviewed confirm.
- BLD-20: no change; see Left.
- On by default: UI over client calls, host events and Portal answers that already exist; nothing from the Rust host, nothing new off
  the device (the package list stays in localStorage), nothing new for the agent.
- Code: apps/builder/src/core/kinds.ts, ui/StartNew.tsx, ui/Compose.tsx, ui/App.tsx, ui/Ship.tsx (`LocalInstall`), styles.css;
  ui/shell/src/pages/library/InstallFlow.tsx (`local`, `LOCAL_BUILD`, `LocalDoneDialog`), frame/BuilderDialog.tsx,
  pages/settings/devReloadLog.ts, pages/settings/Developer.tsx, pages/library/recentPackages.ts, PublishDialog.tsx, MyListings.tsx,
  index.tsx, library.css; apps/portal/src/pilotGate.ts, sections/StagedRollouts.tsx, portal.css.
- Tests: apps/builder/test/startNew.test.tsx, localInstall.test.tsx; ui/shell/src/pages/tests/library.localBuild.ui.test.ts,
  devReloadLog.ui.test.ts, library.publishChoose.ui.test.ts; apps/portal/src/pilotGate.test.tsx.
- Left: Builder making an add-on or a theme (no generator for either; it points to where they are made); installing a code project
  from Builder (it needs a build step); file names and host-side reload times in the dev log (the host has no file watcher of its own);
  Withdraw in the shell's My listings; people counts and per-workspace progress bars on a pilot (the Portal does not return them);
  BLD-20's "Prepared for you" package and "Open X in the Builder?" confirm (nothing hands the Builder a package, and an agent-prepared
  one would give the agent something new). Not looked at in a running Mini window. BUILD.md rows for these flows say what is now true.

## Flows SET-15, SET-29, SET-33, SET-39, SYN-09 and UPD-06: Auto rules on app and workspace, the Host and shell summary, a package drop zone, the refused-frame note, the pane's environment tag, restored tabs and What's new (`settings.html#flow=SET-15`, `#flow=SET-29`, `#flow=SET-33`, `#flow=SET-39`, `#flow=SYN-09`, `#flow=UPD-06`; on by default except SET-39, which is behind the new Browser lab "This site does not allow embedding", off)

### SET-15: Auto rules on the focused app and the workspace (on by default)
- What: an Auto Look rule can now switch on "Focused app" (an installed app) or "Workspace" (local or an organisation's), beside
  time, display and window width. The editor lists the apps and workspaces the shell already has; a saved target that is gone shows
  as "(not here now)". The main window re-checks the rules when the focused app or the active workspace changes.
- Code: ui/shell/src/state/autoLook.ts (conditions, parse, label), autoLookRuntime.ts (focused app and workspace in the context, the
  re-check), autoLookTargets.ts (the pick lists), frame/AutoLook.tsx (the editor).
- Tests: state/autoLookAppWs.test.ts, frame/AutoLook.appWs.ui.test.ts.
- Left: nothing from the flow.

### SET-29: Host and shell summary with Copy diagnostics (on by default)
- What: Settings › Diagnostics opens with "Host and shell": the host's version, role, uptime, relay and portal states (re-read every
  5 seconds while the page is open, "Not answering" when it fails) and this window's panes, app frames, apps on, script heap (where
  the engine reports it) and engine. Copy diagnostics copies a plain report of versions, counts and settings flags; never a path,
  address, profile, workspace or account name. A refused clipboard gets an error toast.
- Code: ui/shell/src/pages/settings/diagnosticsReport.ts (pure lines and report), DiagnosticsSummary.tsx, Diagnostics.tsx; search
  words in pages/settings/search.ts.
- Tests: pages/tests/diagnosticsSummary.ui.test.ts; settings/search.test.ts.
- Left: host CPU and memory (the shell has no route for them; System Monitor reads them through its own capability).

### SET-33: Install from file with a drop zone, Choose… and a preview (on by default)
- What: Settings › Developer › Install from file has a drop zone and Choose…. Mini reads the .minipkg in the page (manifest and
  SHA-256, stored or deflated zip entries) and shows its name, version, id, publisher "(not verified)", "No signature · publisher not
  verified · asks for N permissions" and the permissions it asks for; Review and install then runs the usual install review with the
  package's bytes. A typed path is previewed with the host's existing package preview first (an older host without it goes straight
  to the review, as before). Nothing installs before the review.
- Code: ui/shell/src/pages/settings/packageRead.ts (reading, checks, preview), PackageDrop.tsx, packageDrop.css, Developer.tsx.
- Tests: pages/tests/packageDrop.ui.test.ts, developerInstallFile.ui.test.ts.
- Left: a signature check. Packages carry no signature Mini can verify, so the preview says so rather than showing one.

### SET-39: "This site can't be shown here" (on by default; out of the Browser lab "This site does not allow embedding")
- What: when the Browser shows pages in a frame (Mini opened in a web browser by `mini serve`), a site that refuses to be shown inside
  another page gets a note in place of the blank frame, naming the site, with Open in a new tab and, where the host has one, the engine
  that shows it here (Switch to Chromium, Download Chromium). The refusal is the site's own and is never worked around.
- How it knows: a refused frame can't be read in Mini's panes. Once the frame has loaded, the Browser asks that address for its headers
  through the host (`net.fetch`: `HEAD`, no cookies, public addresses only) and reads `X-Frame-Options` and `frame-ancestors` as a browser
  does for an ancestor with an opaque origin (Chromium refuses `frame-ancestors *` there too). It keeps to the organisation's blocked sites at
  every address it is sent on to, and never asks for a private or an agent's tab. Only yes, no or unsure is kept, in memory. No clear answer claims nothing: the banner under
  the page then offers Open in a new tab.
- Open in a new tab goes through the shell (`open.outside`, CONTRACT § 5), so the new tab is free of the pane's sandbox.
- Code: apps/browser/src/core/frameRefused.ts (rules), frameRefused.ts (per-tab state, the question), ui/FrameRefusedNote.tsx, pages.ts
  (`onFrameLoad`), ui/Main.tsx; ui/shell/src/state/openOutside.ts; setting `labsFrameRefused`, whose key stays, so off stays off.
- Tests: apps/browser/src/core/frameRefused.test.ts, frameRefused.test.ts, ui/FrameRefusedNote.ui.test.ts, ui/Main.toolbar.test.ts;
  ui/shell/src/state/openOutside.ui.test.ts; sdk/js/test/openOutside.test.ts; tools/e2e/browser-frame-refused.e2e.mjs.
- Left: a link followed inside the frame to a site that refuses (nobody knows its address), sites on the person's own network, and the
  once-printed token link of `mini serve` (not looked at).

### SYN-09: "· on <environment>" in the pane header (on by default)
- What: in a window bound to a remote environment, each pane header carries "· on studio-mac" with a link glyph, in the warning tone
  while the link is down; its tooltip says the window is bound to that environment. Compact headers keep it for screen readers only.
  A local window shows nothing.
- Code: ui/shell/src/state/environments.ts (`paneEnvironmentTag`, `paneEnvironment`), frame/Panes.tsx (`PaneEnvTag`), styles.css.
- Tests: frame/paneEnvironment.ui.test.ts.
- Left: per-view routing was not traced: the whole window is served by the bound environment, so every pane carries the tag.

### UPD-06: restored tabs and What's new after an update (on by default)
- What: the restored-session strip adds the count of restored tabs (the sidebar's tab rows of the apps that came back). After Mini
  relaunches on a new version, the strip offers "What's new in <version>" (or a toast does, when the strip does not show): a dialog
  with the new and previous version and which apps came back on a new version. The versions last seen are kept on this device only;
  the first start records them and says nothing.
- Code: ui/shell/src/state/resumeModel.ts (`restoredTabCount`, `resumeSummary`), store.ts (the restored app ids), frame/ResumeStrip.tsx,
  state/whatsNew.ts, frame/WhatsNew.tsx, frame/Frame.tsx.
- Tests: state/whatsNew.test.ts, frame/whatsNew.ui.test.ts; existing resumeModel and resumeFocus tests.
- Left: unsaved-draft counts (apps don't tell the shell about unsaved drafts; that needs an app protocol) and release notes text
  (none ships with the build; the note lists versions only).

- Not looked at in a running Mini window.

## Flow AGT-50: Bot takes work from boards, only tasks tagged #… and at most N at once (`agent.html#flow=AGT-50`; on by default, no Labs entry)

- What was there on main: Bot Studio's Can take work and May assign work, the per-source work rules (Starts on its own /
  Waits for my Start / Never, results go out or wait), and the Work page with Start, Post report and Turn down. Missing was
  the flow's rule "Only tasks tagged #invoice, max 3 at once".
- Built: Bot Studio's Work rules card has "Tasks from boards": "Only tasks tagged" (a tag such as `#invoice`, one word,
  any case, saved on Enter or when the field loses focus; empty takes any task) and "At most" (Any number, or 1 to 20 at
  once). Both save with the rows (`checkRules` checks and keeps them; a stored value that is not valid is no limit) and only
  ever hold work back. In `runTask` (`boardHold`): a board task that would start on its own but has no `#tag` in its title
  or notes moves to waiting for the owner's Start (checked again after the claim, so an edit that removes the tag counts);
  with "at most N", when N of the bot's tasks are already running (the portal's own list of the owner's open work,
  `GET …/work?owner=me`, an existing read), one more goes back to the queue, deferred a minute; when that list cannot be
  read it holds back too. The owner's own Start is never held by either. The Work page says why: "Not tagged #invoice, so
  it waits for your Start."
- On by default: it fully works in the Agent's worker and view, needs nothing from the Rust host or the portal (no new
  route; the tag lives with the bot's other work rules on this device), sends nothing new off the device (one existing
  read of the owner's own work list, only when a limit is set) and gives the agent nothing new (both limits only narrow
  what starts on its own).
- Code: apps/agent/src/core/work.ts (`BoardLimits`, `normTag`, `atOnceOf`, `taskHasTag`, `boardHold`, `resolveRules`,
  `checkRules`), src/core/work-run.ts (`runTask`), src/ui/WorkView.tsx (`WorkRulesEditor` "Tasks from boards", `untagged`
  on the Work page), src/ui/controllerWork.ts (each bot's tag on the Work page), src/ui/uiState.ts (`WorkBotView.tag`),
  src/ui/agent.css. Tests: apps/agent/test/work-board-limits.test.ts (tags as written, checks, Start never held, a tagged
  task runs, an untagged one waits and Start runs it, the at-once limit counts only this bot's other running tasks, holds
  back when the count is unknown, no read without a limit), test/work-view.test.tsx (the Studio fields save with the rows,
  a bad tag is refused, clearing it, the Work page's reason).
- Left: boards have no tag field, so a tag is `#word` in the task's title or notes. The limit applies to board tasks only
  (not mail, schedules or triggers) and is checked when a task is about to start, so two devices starting at the same
  moment can briefly go one over. A task held by the limit is tried again a minute later rather than started the moment a
  slot frees. Not looked at in a running Mini window.

## Flow AGT-74: Research mode, the cited report (`agent.html#flow=AGT-74`; on by default, no Labs entry)

- What was there on main: the composer's Research toggle (more steps, a prompt that asks for several sources and a list of
  them), and source chips under any answer from the pages a run read (`extractSources`). Missing were the separate
  research store and the cited report view.
- Built: a finished Research run with an answer and at least one http(s) source shows a "Report · Cited · N sources" card
  under the answer in place of the chips: the pages the run read, numbered in the order it read them (title and site, each
  opening the page; the first five, then "Open all N sources"), Copy report (the answer, then "Sources" with one numbered
  line per page) and Save to Notes (a new note through Notes' own `notes.create.v1`, as Stream saves one, with the shell's
  error toast when Notes is missing or Mini refuses, and the button back for another try). Other runs keep the chips.
- On by default: it fully works in the Agent view, needs nothing from the Rust host, sends nothing new off the device (the
  sources are the ones the run already kept; Copy goes to the local clipboard and Save to the local Notes app, both on the
  person's press) and gives the agent nothing new (no new action or prompt; it is only how the answer is shown).
- Code: apps/agent/src/ui/researchCite.ts (`citedSources`, `isResearchReport`, `reportText`), src/ui/ResearchReport.tsx,
  src/ui/parts.tsx (the report in place of `Sources` for such a run), src/ui/agent.css. Tests:
  apps/agent/test/research-report.test.tsx (numbering and dedupe, only http(s), when a run is a report, the copied text,
  the card under the answer and no chips, Save to Notes with the report text, the error toast and retry, chips for other
  runs).
- Left: the separate research store (the raw pages still go into the run's context; keeping them out needs a change to the
  loop's context handling and a store of its own) and the live "41 sources, 12 read in full" progress card. The answer's
  own [n] markers are the model's and are not linked to the list, since the model's numbering need not match the order the
  pages were read. Not looked at in a running Mini window.

## Agent flows round 40: AGT-11, AGT-23 (already built), and AGT-19, AGT-75 to AGT-78 (left out)

- AGT-11 (Tasks page) and AGT-23 (Fork or branch a chat) were already built on main (their sections above); only their
  BUILD.md rows were stale and now read Shipped.
- AGT-19 (Review a diff): Accept file and Ask for changes in the Editor's review would approve or steer a run from another
  app; that touches the approval card and needs a new Editor to Agent message, so it is left out.
- AGT-75 (Watchers): a watch on a schedule fetches pages on its own (new traffic off the device) and a selector diff needs
  the Browser's compare action changed: left for a round that puts it behind Labs.
- AGT-76 (Agent over Slack, Telegram, Discord) needs a relay or pairing service (new server routes) and sends chats off the
  device; AGT-77 (Computer use) needs the Rust host; AGT-78 (shared compute for team bots) needs portal routes to send bot
  work through the pool and a per-bot budget. None was built.

## Browser flows, part A (round 40: BRW-02, 04, 07, 08, 10, 11, 19)

### BRW-02: "Ask Mini: …" in the address list (on by default)
- What: words that read as a question (they end in "?", or open with a question word such as why, how, what, is, can and run to
  three words or more) get an "Ask Mini: <question>" row at the top of the suggestions, with the Agent's mark, above any page that
  merely matches the words; the web search stays as the last row. A plain Enter takes that row, so the question asks Mini instead of
  searching; moving the highlight onto another row goes there. The footer says "↵ ask Mini". The same row and rules hold in the
  Browser's own field and in the field the shell draws in the top band. ⌘↵ asks from any text, as before.
- Where: apps/browser/src/core/suggest.ts (`looksLikeQuestion`, `askRow`), core/omnibox.ts (`enterPick`, `resolveCommit`),
  ui/Omnibox.tsx, ui/Main.tsx (band commit), ui/shell/src/frame/BrowserBand.tsx (`enterWord`, row icon).
- Tests: apps/browser/src/core/askRow.test.ts; ui/shell/src/frame/browserBand.ui.test.ts ("BRW-02 …").
- Left: asking opens the Agent with the question in its composer (the existing ⌘↵ hand-off); it does not answer at once. ⌥↵ "ask
  in the background" is not built: the Browser could only do it by invoking `agent.ask.v1` through `actions.invoke`, a new path for
  the Agent to run on, so it was left for a decision. ⌥↵ on the row asks the same way.

### BRW-04: page actions fold into ⋯ under 1000 px (on by default)
- What: in the shell's top band, a window under 1000 px (the compact and tight tiers) folds every page item (Bookmark, Reader,
  zoom and the rest) into the ⋯ menu instead of keeping the ones that happen to fit, as docs/design/browser-chrome-in-topbar.md
  § 4b says. From 1000 px they show as before, fitted to the measured room. The pill stays capped at 380 px and the rooms are
  measured from the island's centre, so the island keeps its place.
- Where: sdk/types/toolbar.ts `fitBand`. Tests: ui/shell/src/state/toolbarModel.test.ts ("BRW-04 …").

### BRW-07: Reader on ⇧⌘R and in the top bar (on by default)
- What: ⇧⌘R (Ctrl+Shift+R) toggles Reader, as in other browsers; ⌥⌘R still does where the shell or the Browser sees the key. The
  native App menu's "Toggle Reader" carries ⇧⌘R, so it works while a native page has the keyboard (the menu is the shell's, sent to
  the desktop app as before; no host change). The Reader button is in the top band by default (placement stays the person's to
  change in Customize); Reader settings (font, size, Paper/Sepia/Night) was already there. ⇧⌘R is listed among the Browser's
  reserved keys in Settings › Shortcuts.
- Where: apps/browser/src/core/toolbar.ts (Reader `default: "band"`, shortcut), ui/Main.tsx (keys), ui/shell/src/frame/browserKeys.ts
  (the Browser's keys, moved out of Frame.tsx so they can be tested), state/nativeAppMenu.ts, state/shortcutsModel.ts.
- Tests: ui/shell/src/frame/browserKeys.test.ts, state/nativeAppMenu.test.ts, apps/browser/src/core/toolbar.test.ts.
- Left: the "Reader closed · original page" toast. ⌥⌘R no longer comes from the native menu while a page has focus.

### BRW-19: the Extensions page, mini://extensions (on by default)
- What: an own page of the Browser that says Mini doesn't run browser extensions, how a store listing gets its one-sentence answer
  (the extension-shaped hole, a Labs idea; with it off the page says so and opens Settings › Labs at its row, never turning it on),
  and what in Mini does the job of each common kind of extension (Built in, Labs or Recipe), then the kinds with nothing yet and
  the kinds refused on purpose (coupon finders, wallets). Read from the Browser's own table; nothing is fetched, installed or kept.
- Where: apps/browser/src/ui/ExtensionsPage.tsx (lazy), core/extHole.ts `insteadRows`, core/url.ts (`extensions` internal page,
  title), core/icon.ts, ui/common.tsx, ui/Main.tsx, `.xh-list` in ui/styles.css.
- Tests: apps/browser/src/ui/ExtensionsPage.test.tsx.
- Left: v2 (an extension as a guest with the four-cell card and dated grants) needs an engine that loads extensions and grant
  plumbing in the host. The hole itself stays behind its Labs switch (not yet looked at against the live store pages). No menu
  item leads to the page yet; it opens by its address.

### BRW-11: private tab (traced; nothing new built)
- Traced: the agent cannot see a person's private tab (apps/browser/src/agentGuard.ts `pickTab` refuses it, worker.ts
  `browser.tabs.list.v1` leaves it out, core/share.ts hands nothing of it to another app; tests agent.test.ts, automation.test.ts,
  integrations.private.test.ts), and the private start page says so ("Kept from the agent").
- Left: a private window (the Browser keeps one tab list for all its views; a window of only private tabs needs a window-scoped tab
  set) and the "Close private tab? Close and erase" confirm (whether one tab's data is erased on close depends on the host's store).

### BRW-08 print / PDF and BRW-10 picture in picture: left out
- Both need the host: a print and PDF-export op on the page's web view (WKWebView `printOperation` / `createPDF`, WebView2
  `PrintToPdf`), and PiP driven on the page's video (a script in the page has no user gesture to start it). No changes in crates/.

## Flows BRW-22, BRW-26, BRW-29, BRW-31 and BRW-33: Lasso a region, a tab per walkthrough page, tabs that wake where they were, a saved-login offer, PDF links to Reader (`browse.html#flow=BRW-22` and the rest; on by default, no Labs entry)

All five finish with existing client calls (`capture`, `ask.agent`, `vault.list`/`vault.fill`, `open.file`, the download list);
nothing new leaves the device and the agent gets nothing it could not get from the shell's own area picker. BRW-20 (content
blocking) and BRW-32 (passkeys) were checked again and left Missing: both need the native host (request filtering; the passkey
entitlement and WebAuthn delegation), and round 40 allows no Rust changes.

### BRW-22: Lasso a region (on by default)
- What: More › "Lasso a region…" (in the pane's menu and the band's) pictures the page as it is, lays that picture over the page
  with "Drag to lasso · Esc cancels", and after a drag shows "Region selected · 62×34%" with Ask about it (one Agent draft with the
  picture and the page's title and address), Copy image and Cancel. Private and agent tabs are refused; the pictures stay in memory
  and go when the tab changes. Failures use the error toast.
- Code: apps/browser/src/core/regionLasso.ts (rules, the ask), src/regionLasso.ts (phases, capture, crop, ask, copy),
  ui/RegionLasso.tsx, ui/Main.tsx (menu and layer), core/toolbar.ts (`menu:lassoRegion`), styles.css.
- Tests: core/regionLasso.test.ts, regionLasso.test.ts, ui/RegionLasso.test.tsx, core/toolbar.test.ts.
- Left: Copy text (OCR) needs on-device text recognition from the host. No ⇧⌘L shortcut: the shell's Look panel has that key.

### BRW-26: Walkthrough follower, a tab per shared page (on by default)
- What: the follower's view opens each new page the presenter shares in its own tab; stepping back to a page already opened returns
  to that tab (and to the step's anchor) instead of replacing the page in one tab. A closed tab gets a new one.
- Code: apps/browser/src/core/walkthrough.ts (`stepTab`), ui/Walkthrough.tsx (`openStep`, `FollowNavigation.pages`).
- Tests: core/walkthrough.test.ts (stepTab), ui/Walkthrough.test.tsx (updated for a tab per page).
- Left: the invite does not "arrive"; the follower pastes the code. Delivering it needs a server push to that person.

### BRW-29: Tabs wake where they were (on by default)
- What: the 3-minute default was already on main. A tab put to sleep now keeps how far its page was scrolled and wakes there, with a
  quiet "Woke up · back where you left it" (or "the page loaded again" when there was nothing to restore). The tab strip marks a
  sleeping tab with "ᶻᶻ" (Asleep), as the sidebar already did.
- Code: apps/browser/src/core/sleepWake.ts, pages.ts (`sleepTab`, `noteWaking`, `restorePageScroll`), ui/TabStrip.tsx, styles.css.
- Tests: core/sleepWake.test.ts, pages.test.ts (two BRW-29 tests), ui/TabStrip.test.tsx.
- Left: the "freed 142 MB" figure: the host reports no per-page memory.

### BRW-31: Use a saved login when a sign-in field has focus (on by default)
- What: while a username or password field has focus on the page in front, "Use saved login" shows beside the address and in the
  band. It lists the site's saved logins (`vault.list`, asked per use by the host) and fills the pick with `vault.fill`, so the
  password goes from Vault to the page and the Browser never holds it; "Not now" stops the offer on that page. The page is asked only
  which kind of field has focus (new-password and one-time-code fields are left alone).
- Code: apps/browser/src/core/loginOffer.ts (field script, rules), src/loginOffer.ts (poll, offer signal, dismiss),
  ui/LoginOffer.tsx (chip and panel), core/toolbar.ts (`vaultLogin`), ui/Main.tsx, main.tsx, styles.css.
- Tests: core/loginOffer.test.ts, loginOffer.test.ts, ui/LoginOffer.test.tsx, core/toolbar.test.ts.
- Left: the offer to save a new login: reading a typed password into the Browser would put the secret in app memory; it needs a
  host-side capture from page to Vault.

### BRW-33: PDF links open in Reader (on by default)
- What: when a page's PDF finishes downloading, the Browser opens it in Reader through the existing `open.file` intent ("Opening
  X in Reader"), or offers "Open in Reader", or only keeps it, as the new Browser setting "PDF links" says (reader, ask or keep;
  default reader). Private and agent tabs only keep the file.
- Code: apps/browser/src/core/pdfLinks.ts (rules), src/pdfLinks.ts (download listener), main.tsx; setting `pdfLinks` in
  manifest.json, core/types.ts, state.ts.
- Tests: core/pdfLinks.test.ts, pdfLinks.test.ts.
- Left: PDFs the page engine shows inline never become downloads; handing those over needs the host to see the response type.

- Not looked at in a running Mini window.

## Flow TAB-03: Undo when a tab closes (`sidebar.html#flow=TAB-03`; on by default, no Labs entry)

- What was there on main: closing a tab from the strip, ⌘W or the sidebar dropped it into the Browser's closed ring (20 kept;
  private, agent and blank tabs never recorded) and ⇧⌘T brought the newest back. Nothing said a tab had closed and there was
  no Undo.
- Built: in the Browser, ⌘W, the strip's ×, middle-click and the refused-frame "Close tab" say "Closed “Title”." with Undo
  for 10 seconds (`closeTabWithUndo`). Undo reopens that very tab from the ring (not merely the newest), with its address,
  title, group (recreated if gone), pin, profile and scroll, through the same `reopenClosed` that ⇧⌘T uses. In the shell, a
  sidebar row's ×, its menu's Close and the Inbox's Done get the same toast: the Browser's answer to `sidebar.close` now
  carries `undo: "undoClose"`, and the toast's Undo sends `sidebar.action {action: "undoClose", id}` (the pattern
  `undoPlace` already uses). A private or redacted tab gets no toast. An Undo that can no longer be done (the tab is already
  back, or left the ring) is said as an error (`toastError` in the Browser; a `conflict` answer in the shell).
- On by default: the shell and the Browser already had everything it needs; no Rust host change, nothing new leaves the
  device, nothing new for the agent.
- Code: apps/browser/src/closeUndo.ts, tabActions.ts (`closeTab` returns whether it was recorded, `undoCloseTab`,
  `UNDO_CLOSE_ACTION`), sidebar.ts (`undo` on close, `undoClose` action), ui/Main.tsx, ui/TabStrip.tsx, duplicate.ts;
  ui/shell/src/frame/sidebar/closeUndo.ts, sidebar/rows.tsx, Inbox.tsx, frames/actions.tsx.
- Tests: apps/browser/src/ui/Main.closeUndo.test.ts, apps/browser/src/sidebar.test.ts (undo of a close),
  ui/shell/src/frame/sidebar/closeUndo.ui.test.ts.
- Left: closing several tabs at once (a group, "Close others") still has no Undo. Not looked at in a running Mini window.

## Flow SHL-07: the Agent as the sidebar panel (`shell.html#flow=SHL-07`; on by default, no Labs entry)

- What was there on main: the Agent's `panel` view (slot `sidebar-panel`) could be dragged or moved to the side panel, but
  the band's Agent button always opened the Agent as a pane.
- Built: the band's Agent button (and the frame menu's) opens the Agent as the single sidebar panel when the sidebar shows in
  full (not the rail, a sheet, a detached or locked sidebar, nor a runtime window) and no other app holds the panel; otherwise
  as a pane, as before. It reads "Close agent panel" while the Agent is in either place, and a second press closes it there
  (`agentPanelStep`, `agentPanelOpen`). The sidebar reports whether it has room (`sidePanelRoom`).
- On by default: a shell-only placement choice; no Rust host change, nothing sent, nothing new for the agent.
- Code: ui/shell/src/state/agentPanel.ts, state/store.ts (`toggleAgentPanel`, `agentPanelOpen`), frame/Sidebar.tsx,
  frame/TopBand.tsx, frame/FrameMenu.tsx.
- Tests: ui/shell/src/state/agentPanel.test.ts, ui/shell/src/frame/agentPanel.ui.test.ts.
- Left: the mock's "current task" summary at the top of the panel belongs to the Agent app's own view. Not looked at in a
  running Mini window.

## Flow SHL-32: ask before closing the window quits Mini with work running (`shell.html#flow=SHL-32`; on by default, no Labs entry)

- What was there on main: the Rust host decides what closing the main window does (hide when background Mini is on, allowed
  and its icon shows, or pop-outs remain; else quit). Quitting from the menu already asked first when work was running
  (SRC-13); closing the last window did not.
- Built: Mini's own close controls on the main window (the Windows caption ×, ⇧⌘W, the Close window command, the sidebar
  menu's Close window, the window switcher's close) first read `GET /api/v1/background` and, when closing would quit Mini
  (`closeQuits`) and work is running (`runningWorkFrom`, as SRC-13), ask "Close Mini?" ("Closing this window quits Mini. One
  thing is still running, and quitting stops it.") listing that work, with "Close anyway". When it hides instead, or the
  answer is unknown within 1.5 s, or nothing runs, it closes at once as before. Runtime windows close as before.
- On by default: it only reads a setting the shell already reads and asks in the shell; no Rust host change, nothing sent,
  nothing new for the agent.
- Code: ui/shell/src/state/closeAsk.ts, frame/closeWindow.ts (lazily loaded), frame/closeMain.ts, frame/Frame.tsx,
  frame/WindowCaption.tsx, frame/Sidebar.tsx, frame/RuntimeSwitcher.tsx, state/commands.ts.
- Tests: ui/shell/src/state/closeAsk.test.ts, ui/shell/src/frame/closeWindow.ui.test.ts.
- Left: the OS's own close (macOS red button, Alt+F4, a native title bar's ×) goes straight to the Rust host, which would
  need to ask the shell first; not built (no Rust changes in this lane). Not looked at in a running Mini window.

## Flow SHL-02: a Mini update icon in the top band (`shell.html#flow=SHL-02`; on by default, no Labs entry)

- What was there on main: the host checks for a newer Mini on a schedule; the shell showed it as a toast and in Settings ›
  About, with per-app update marks in the sidebar, but nothing in the band.
- Built: while a newer Mini is known (`appUpdate.available`), the band's right side shows one update icon, "Mini 1.5.0 is
  available. Open About", which opens Settings › About where the release link is. It goes away once the status says none.
  (Round 41, UPD-04: the icon now opens a small sheet instead; see "Update and demo flows" below.)
- On by default: it reads a status the shell already holds; no Rust host change, nothing new fetched or sent, nothing for
  the agent.
- Code: ui/shell/src/frame/AppUpdateBand.tsx, frame/TopBand.tsx.
- Tests: ui/shell/src/frame/AppUpdateBand.ui.test.ts.
- Left: the band's collapse order and the focus/pressed styling still differ from the mock. Not looked at in a running Mini
  window.

## Flow SHL-15: Rename a pinned layout from the sidebar (`shell.html#flow=SHL-15`; on by default, no Labs entry)

- What was there on main: Rename only in the band's layout picker; the sidebar's pinned-layout menu had Apply, Update, Unpin
  and Delete.
- Built: the full sidebar's pinned-layout menu has Rename…, which turns the row into the picker's own name field
  (`RenameField`, now exported): Enter saves, Escape keeps the old name, an empty or taken name is refused under the field;
  leaving it puts focus back on that row's ⋯ button. The rail has no room for a field, so its menu has no Rename.
- On by default: same storage and checks as the picker's Rename; no Rust host change, nothing sent, nothing for the agent.
- Code: ui/shell/src/frame/sidebar/PinnedLayouts.tsx, frame/LayoutPicker.tsx.
- Tests: ui/shell/src/frame/layoutNames.ui.test.ts ("Rename from the sidebar").
- Left: the "Install … first?" step when a layout needs a missing app (needs the install review flow wired into apply).

## Flows checked and left: SHL-01, SHL-19, SHL-25, SHL-33, SHL-34, TAB-08, TAB-14

- TAB-08, TAB-14, SHL-25 and SHL-19 were already built on main (sections above); their BUILD.md rows were stale and now say so.
- SHL-01 Snap Layouts on Maximize needs the Rust host to answer the Windows hit-test: not built.
- SHL-33 keeps Cmd+Shift+\ for Focus mode (moving it is a product call); splitting from the Browser works by Ctrl/Cmd+Alt+\,
  the row menu and the Omnibox.
- SHL-34 ⌘N new window is not built: the Browser keeps one active tab for all windows, so a second Browser window would mirror
  the first until it has per-window state.

## Flows TAB-18, TAB-19, TAB-20 and TAB-21: today's strip and All tabs in Rooms, Lanes by pane, Journal's Everything, Tape's passing chip; rows checked for TAB-27, TAB-30 and ONB-22 (`sidebar.html#flow=TAB-18`, `#flow=TAB-19`, `#flow=TAB-20`, `#flow=TAB-21`, `#flow=TAB-27`, `#flow=TAB-30`, `start.html#flow=ONB-22`; on by default, no new Labs entry)

- What was there on main (BUILD.md's "Missing" was stale for all four concepts): Rooms (an opt-in sidebar layout), Lanes as
  named lanes in a room (`labs.lanes`), Journal (`labs.journal`) and Tape with the time ribbon (`labs.tape`) were all built in
  earlier rounds. TAB-27's hover reveal, TAB-30's Notes and Recipes rows and ONB-22's first-run hints were built too (their own
  sections above); their rows only needed the gap report brought up to date, and this round changed no code for them.
- Built, TAB-18 (Rooms): each other room's row carries a thin strip of when you were in it today, on one strip of today's hours
  shared by every row so they line up, in the room's colour, and said in the row's name ("Here today 9:00 AM to 9:40 AM.").
  Stays come from what Rooms already keeps (`Room.visits`, the last 30 entries): a stay ends at the next room you entered, now,
  or after 90 minutes, because leaving a room for no room is not recorded; back-to-back entries read as one stay. All tabs (a
  button under the rooms, or the palette's "All tabs of every room") replaces the rooms with one list of every tab of every
  room and the hallway, newest first, each row saying its room; picking a row brings it up as anywhere in the sidebar; Rooms,
  Escape or "Show rooms again" go back. The flattened state is per window and not stored.
- Built, TAB-19 (Lanes, inside `labs.lanes`): beside the named Lanes toggle, By pane shows the room you are in as one lane per
  pane, left to right as the panes stand, then the dock, the side panel and "Also in this room" (a stack's tabs, notes moved in),
  each lane that pane's own trail, newest first and named "Left pane · Browser". Zip merges the lanes into one timeline, newest
  first, each row keeping its pane mark; Unzip and By pane go back. Palette: "Show this room by pane", "Zip the pane lanes",
  "Show this room as a list". Nothing is stored; turning the lab off puts the list back.
- Built, TAB-20 (Journal, inside `labs.journal`): Everything, a toggle beside Keep my entries, shows every tab, page and note in
  the entries as plain rows, newest first, one row per app and address (or title); a press opens it (the address in the Browser,
  else the app's view). Gaps and panes with neither a title nor an address never become rows.
- Built, TAB-21 (Tape, inside `labs.tape`): while the film scrolls, a chip at its top says the time of the first frame still in
  view ("Yesterday 4:10 PM" for another day), and goes 1.2 s after the film stops. It is `aria-hidden`: each frame already says
  its time.
- On by default, no new Labs entry: each part fully works in the shell, needs nothing from the Rust host, reads only what the
  shell already keeps on this device, sends nothing off it and gives the agent nothing. The Rooms parts show wherever Rooms is
  the sidebar layout; the Lanes, Journal and Tape parts are part of those flows and show only while their existing labs are on.
- Code: ui/shell/src/state/roomsToday.ts (`todayStrips`, `staysWords`, `allTabs`), state/roomsStore.ts (`roomsFlat`,
  `setRoomsFlat`), frame/sidebar/Rooms.tsx (`RoomRow` strip, `AllTabs`, By pane and Zip), rooms.css, frame/roomsCommands.ts;
  state/paneLanes.ts, state/lanesStore.ts (`paneLanesMode`, `setPaneLanes`), frame/lanesCommands.ts, frame/commands.ts;
  state/journal.ts (`everythingRows`), state/journalStore.ts (`openJournalPane`), frame/sidebar/Journal.tsx, journal.css;
  frame/sidebar/Tape.tsx (`usePassing`), tape.css.
- Tests: state/roomsToday.test.ts, frame/sidebar/rooms.allTabs.ui.test.ts, frame/sidebar/lanes.byPane.ui.test.ts (and the
  palette row list in lanes.ui.test.ts), frame/sidebar/journal.everything.ui.test.ts, frame/sidebar/tape.passing.ui.test.ts.
- Left: pulling the Rooms list down past its top to flatten (the button and palette do it); Lanes zip by a button, not by
  merging panes on screen, and there are no pane lanes outside a room; dragging Tape's folded ribbon to scrub, and reloading
  pages at their scroll and selection on step in (the shell does not know them); ONB-19, ONB-20 and ONB-21 (profile import,
  password import, default browser) need the Rust host and were left out. Not looked at in a running Mini window.

## Flows ACC-10, ACC-22, LIB-06, LIB-17 and VOI-08, with ACC-05, ACC-24, LIB-15, LIB-23 and VOI-18 checked: workspace steps, start page, incoming install heading, launcher number keys, talk shortcut Save (`start.html#flow=ACC-10`, `#flow=ACC-22`, `portal.html#flow=LIB-06`, `#flow=LIB-17`, `settings.html#flow=VOI-08`; on by default, no new Labs entry)

Round 40. Main's code was read first: two rows were stale and only needed their BUILD.md rows corrected; three flows had gaps that
could be built in the UI with existing host calls. Nothing here needs the Rust host, sends anything new off the device or gives the
agent anything new, so all of it is on by default.

### ACC-10 and ACC-22: already shipped (rows corrected)
- ACC-10: the palette, the switcher menu, the sidebar swipe and Ctrl+Shift+[ / ] all step workspaces and end in the toast "Atlas ·
  Next workspace. Press Ctrl+Shift+[ to go back." (state/workspaceStep.ts, workspaceStepModel.ts; frame/Frame.tsx binds the keys,
  state/shortcutsModel.ts lists them). Tests: frame/workspaceSwitch.ui.test.ts. The keys differ from the mock's ⌃⌥← / →, which
  arrange panes.
- ACC-22: Settings › General › Start page has New tab (with the Browser), says "Saved. Mini opens there next time." and has the
  organisation-set copy (pages/settings/General.tsx, state/startPage.ts).

### LIB-06: the incoming install review says where it came from (on by default)
- What: the review for `mini app install` (or an install another Mini window started) is titled "Install request from outside this
  window" (or "Update request…"), with "Terminal Buddy 0.9.2 · from a file · for you. The mini command line or another Mini window
  asked; nothing changes until you accept." A replace or an update asking for more keeps its own headline; the Library's own installs
  keep "Review install".
- Code: ui/shell/src/pages/library/incomingWords.ts (`elsewhereHeading`), pages/library/InstallFlow.tsx (`elsewhere` on
  `ReviewDialog`), frame/IncomingReview.tsx.
- Tests: pages/tests/library.incomingReview.ui.test.ts.
- Left: naming the command itself (the host's review does not say which program asked) and the terminal's ✓ line (CLI side).

### LIB-17: ⌘1 to ⌘9 in the launcher (on by default)
- What: the first nine apps in the order the launcher draws them (Pinned, Recent, All apps; the results while searching), one number
  per app, carry ⌘1 to ⌘9 (Ctrl+1 to Ctrl+9 off macOS), shown on the tile and summed up in the footer. The key opens that app; the
  launcher takes it, so the layout keys (⌘1 to ⌘3) behind it are left alone. Shift or Alt with the digit is not the number key.
- Code: ui/shell/src/state/launcherModel.ts (`numberedTiles`, `tileDigit`), frame/Launcher.tsx, frame/launcher/Tile.tsx,
  frame/launcher.css (`.lc-num`).
- Tests: frame/launcherNumbers.ui.test.ts, state/launcherModel.test.ts.
- Left: ⌘Space to open it (macOS keeps it for Spotlight; ⌘⇧A, All apps and the palette open it).

### VOI-08: Save for a new talk shortcut, with how each platform says it (on by default)
- What: a recorded chord is no longer saved on the key press. It shows "How each platform says it" (macOS, Windows, Linux), Save
  keeps it and says "Saved. Hold ⇧⌘Space and speak to try it." (a toast in Settings › Voice, a status line in Voice's own settings),
  Cancel or Esc keeps the old shortcut, and a save that fails keeps the chord on offer. Both recorders behave the same.
- Code: sdk/js/src/shortcut.ts (`PLATFORM_NAMES`, `platformLabels`, `savedShortcutLine`); ui/shell/src/pages/settings/Voice.tsx
  (`ShortcutField`, `saveShortcut`); apps/voice/src/ui/Recorder.tsx, ui/Main.tsx (`save` now resolves whether it was kept),
  styles.css (`.rec-platforms`).
- Tests: sdk/js/test/shortcut.test.ts, ui/shell/src/pages/settings/talkShortcut.ui.test.ts, apps/voice/test/recorder.test.tsx.
- Left: the saved value names the keys (Super, not Mod), as before, so on another platform the same setting reads as the preview
  shows rather than becoming Ctrl.

### Checked and left out
- ACC-05 (single sign-on): needs the host to open the browser and receive the OIDC callback (loopback or deep link). Not built.
- ACC-24 (guest): the names-only directory and the guest app limits are the Portal server's to enforce; not built here.
- LIB-15 and LIB-23: already built behind the Labs switches Add-on performance warning and Blocked or yanked, in words (both off, for
  the reasons in labs.ts). What is left needs the host (add-on frames in a host's slots; the blocker, reason and yanked versions
  reaching the shell; stopping or rolling back an installed copy). Rows updated.
- VOI-18: the "Mini started in the background" login card needs the host to say a start came from the login item, and the card is
  the menu-bar icon's. Not built.
- Not looked at in a running Mini window.

## Flows BLD-05, BLD-06, BLD-15, BLD-16 and BLD-21: widget tile design, the Visual studio's generated code, the version diff and own-submission note in Approvals, and the private catalog on the Server page (`portal.html#flow=BLD-05`, `#flow=BLD-06`, `#flow=BLD-15`, `#flow=BLD-16`, `#flow=BLD-21`; on by default, no new Labs entry)

Each flow was checked against main first. Main already had the Builder's side nav with a Widget tab and "Add a widget" (BLD-05),
drag reorder in the Visual studio (BLD-06), and the Approvals queue's Listings / Agent requests / Devices chips with the scan and
permissions cards (BLD-15, from PTL-37), so the BUILD.md rows were stale there. Only the gaps were built. All of it fully works in
the existing UI with existing client calls (no Rust, no new routes or host messages), sends nothing new off the device and gives the
agent nothing new, so it is on by default.

### BLD-05: design the widget tile (on by default)
- What: the Builder's Widget tab has a design row above the simulator: Data action (the app's own actions that change nothing; a
  widget is run by the Dashboard on its own), Default size, and the sizes it offers (Small, Medium, Large; the last one cannot be
  taken away). The choices go into manifest.json and the tile preview follows; the simulator now draws Large (two by two, seven
  rows, as the Dashboard's large card).
- Code: apps/builder/src/core/widgetDesign.ts (`dataActions`, `designWidget`, `setWidgetDesign`, `toggleSize`,
  `reviveWidgetDesign`), core/generate.ts (`applyWidgetDesign`), core/edit.ts (revive), core/types.ts (`Draft.widgetDesign`),
  core/widget.ts (`TileSize` "l"), ui/WidgetDesign.tsx, ui/WidgetTile.tsx, ui/App.tsx, ui/PreviewPane.tsx, styles.css (`.wd`).
- Tests: apps/builder/test/widgetDesign.test.tsx; test/studio.test.tsx (tile sizes).
- Left: a Face picker. The face (number, sparkline, ring) is the `kind` of data the action returns, so it is set in the worker
  code; a picker that did not change the code would mislead. The tab says so.

### BLD-06: the Visual studio's generated code (on by default)
- What: a Code button on the canvas toolbar opens the files the canvas generates, read only, under the canvas: src/main.tsx and
  src/worker.ts for an app, SKILL.md for a skill, bot.json and SKILL.md for a bot. It follows every change (a reorder moves the
  blocks in the code), has Copy, and "Edit as code" opens the Code tool. It says plainly that a change on the canvas writes the files
  again.
- Code: apps/builder/src/core/visual.ts (`generatedFiles`), ui/VisualStudio.tsx (`GeneratedCode`), studio.css (`.studio-code`).
- Tests: apps/builder/test/visualCode.test.tsx.
- Left: the vision's Parts / Canvas model (the studio keeps its intent chooser and blocks) and two-way editing (code edits do not
  flow back onto the canvas).

### BLD-15: changes from the version before, in Approvals (on by default)
- What: a listing in Portal › Approvals › Listings now has a "Changes from 0.0.9" card beside Scan and Permissions: a table of
  permissions added, removed or reaching further (new hosts or folders, read to read-and-change), then actions, widgets and views
  added or removed, and the package's size change. It reads the two manifests with the existing `GET /packages/{id}/versions`.
- Code: apps/portal/src/listingChanges.ts (`compareVersions`, `previousVersion`, `manifestChanges`, `versionChanges`,
  `sizeWords`), sections/ListingFacts.tsx (`ChangesCard`), sections/ApprovalsQueue.tsx, portal.css (`.pt-changes`).
- Tests: apps/portal/src/listing-changes.test.ts, approvals-queue.test.ts (BLD-15 cases).
- Left: a file-by-file diff and the "signature valid" and "no obfuscated code" lines: the portal keeps each version's manifest,
  digest, size and scan, not its files, and signs nothing (ListingFacts.tsx already says so).

### BLD-16: the self-approve note (on by default; the setting left out)
- What: when an approver opens a listing they submitted themselves, Approvals says "You submitted this. You can approve it yourself
  because you approve for this place; your decision is kept in the audit log under your name." Approve stays available, as the
  portal allows it.
- Code: apps/portal/src/listingChanges.ts (`ownSubmissionNote`), sections/ApprovalsQueue.tsx.
- Tests: apps/portal/src/listing-changes.test.ts, approvals-queue.test.ts (BLD-16 cases).
- Left: the organisation's `sharing.selfApprove` switch and the "You can't approve your own submission" block. The portal has no
  such field and its listing decision never refuses a self-approval (crates/mini-portal/src/service/packages.rs `decide`), so a
  switch or a blocked note in the Portal would not be true. It needs the server field first.

### BLD-21: the private catalog on the Server page (on by default)
- What: Server (operator only) has a Private catalog section from the existing `GET /catalog/bundle`: how many app versions came
  from a signed bundle and the newest bundle version, the last import (Imported or Refused, when, the portal's reason), its four
  checks in the order the portal runs them (signature; manifest and Mini version; every package present with its sha256; newer, not
  expired, no changed version) as passed, failed or not reached, and the apps it brought. "Import signed bundle…" opens a dialog
  that fills in `mini portal import-bundle DIR --trusted-key HEX --operator EMAIL` from three fields (the operator's email filled
  in, a key that is not 64 hex characters flagged), with Copy, and says to run it on the server with the portal stopped.
- Code: apps/portal/src/catalogbundle.ts (`verifySteps`, `importCommand`, `keyLooksRight`), sections/Server.tsx
  (`PrivateCatalog`, `ImportBundleDialog`), portal.css (`.pt-bundle`).
- Tests: apps/portal/src/private-catalog.ui.test.tsx.
- Left: importing from the Portal itself (opening the bundle, Confirm import, "works offline: N apps" straight after). The portal
  has no upload route for a bundle; import runs only from the command line on the server. It needs a POST import route first.

### Not done

## Flows PTL-03, PTL-10, PTL-18, PTL-19, PTL-20 and PTL-22: outside-the-org route, knowledge refresh result, follow-up message, run desk needs and blocked jobs, partner replies (`portal.html#flow=PTL-03`, `#flow=PTL-10`, `#flow=PTL-18`, `#flow=PTL-19`, `#flow=PTL-20`, `#flow=PTL-22`; on by default, no new Labs entry)

All six are on by default: each new part works with existing client calls (portal routes and Team messages), needs nothing from
the Rust host, sends nothing new off the device and gives the Agent nothing new. What each one leaves out needs the server.

### PTL-03: "Outside <org>" and how a message travels (on by default)
- What: in a new direct message or mail, as soon as a recipient is on another portal, a warn pill "Outside <org>" with the route
  "your portal → signed → their portal" and "the other portal keeps its own copy; nothing else from <org> goes with it". A DM or
  mail thread with someone outside shows the pill over its composer. Nothing shows for people inside the org.
- Code: apps/portal/src/messages.ts (`outsideHosts`), sections/Messages.tsx (`OutsideRoute`), sections/messages.css (`.msg-outside`,
  `.msg-route`).
- Tests: messages.test.ts "outside hosts (PTL-03)", messages-ui.test.ts "sending outside (PTL-03)" and the remote-mail test.
- Left: "Delivered to Riverbend ✓ · Not read yet". The portal keeps no remote delivery or read state per message (only the
  "not delivered" notice), so receipts need server work.

### PTL-10: what a Refresh changed (on by default)
- What: Refresh in Knowledge ends with "Refreshed just now: N entries changed in this folder" (added, removed, or a new title or
  date, compared with the rows on screen before); a failed read says nothing about changes. Every member sees "Last refresh from
  the repository …", and the page says read access comes from the ACCESS files and that unreadable entries are not listed.
- Code: apps/portal/src/knowledge.ts (`treeChanges`, `refreshedLine`, `ACCESS_NOTE`), sections/Knowledge.tsx (`refreshNow`).
- Tests: knowledge.test.ts "treeChanges (PTL-10)", knowledge-refresh.ui.test.tsx.
- Left: listing unreadable entries with "You can't read this" and their ACCESS-file reason; the server returns readable entries only.

### PTL-18: follow up by message (on by default)
- What: the list (access, listings, devices), decider, status, note and Withdraw were already there (the BUILD row was stale). A
  pending request now offers "Message <decider>" for each named decider (up to three), which opens Messages with a new direct
  message addressed to that name; the requester checks it and presses Message. It never says anyone was nudged.
- Code: apps/portal/src/myRequests.ts (`deciders`, `followUpNames`), sections/MyRequests.tsx (`FollowUp`), sections/Messages.tsx
  (the `to` nav param prefills the new DM's To field).
- Tests: myrequests.test.tsx (follow-up rows and the button), messages-ui.test.ts "follow-up from My requests (PTL-18)".
- Left: the vision's "Priya was nudged ✓". The portal has no reminder notification; docs/design/design-system/research/
  my-requests-follow-up.md lists what the server would need.

### PTL-19: Needs and Open run on the run desk (on by default)
- What: the runs table of a work order gains a Needs column (An approver, Its owner) and "Open run", which opens the run's task on
  the Team board in its team's workspace; runs in teams the caller cannot read get no button.
- Code: apps/portal/src/controlRoomRuns.ts (`runNeeds`, `runWorkspace`), sections/ControlRoom.tsx.
- Tests: control-room-desk.ui.test.tsx; control-room-ui.test.ts still passes.
- Left: a per-run Stop (the portal only pauses new dispatch per work order; no route stops one run) and the approver's name (a run
  reports only the kind of decision it waits on).

### PTL-20: blocked jobs on the run desk (on by default)
- What: a work order with a decision past its deadline reads "Blocked" in the State column; opening it shows the existing blocked-job
  card (why, who it was escalated to, the acknowledgement both teams see, Acknowledge or decide where allowed). Blocked jobs that
  match no run-desk row are counted at the top with "Open Approvals". An older portal without the escalation route only loses the pills.
- Code: apps/portal/src/controlRoomRuns.ts (`isBlocked`, `decisionsByOrder`, `blockedOrderIds`, `blockedElsewhere`),
  sections/ControlRoom.tsx (uses `BlockedEscalation` with `workOrderId`).
- Tests: control-room-desk.ui.test.tsx.
- Left: a row matches when the escalation's work order id is the work order's root task id; the escalation API takes any id, so
  orders registered under another id are only reachable through Approvals. The vision lists both team leads; the portal routes to
  one owner.

### PTL-22: the partner's comments on the sharing record (on by default)
- What: for the person who shared it, each share has "Replies": the partner's own messages in the share's direct message since it
  was shared (not the sender's, not waiting sends, not the portal's notices), with "Open the conversation". The record also says a
  share has no end date and opens until it is revoked, its snapshot is deleted or partner review is turned off.
- Code: apps/portal/src/partnerShare.ts (`partnerReplies`), sections/PartnerReview.tsx (`RecordRow`, `PartnerReplies`).
- Tests: partner-replies.ui.test.tsx; partnerShare.test.ts still passes.
- Left: "Mara can read the snapshot until 31 Dec": shares have no expiry on the server. Admins who did not make a share are not in
  its conversation, so they see no Replies button.

## Flows PTL-40, PTL-43, PTL-46 and NTF-11, with PTL-23 and PTL-37 re-checked: webhook delivery log, who agreed on a joint run, narrow drill-down, inbox kinds (`portal.html#flow=PTL-40`, `#flow=PTL-43`, `#flow=PTL-46`, `#flow=NTF-11`, `#flow=PTL-23`, `#flow=PTL-37`; on by default, no new Labs entry)

Branch build/flow-portalops (round 41). Everything below is in the Portal app, reads only routes the portal already serves,
needs nothing from the Rust host, sends nothing new off the device and gives the agent nothing new, so all of it is on by
default.

### PTL-40: SIEM webhook delivery log (on by default)
- What: each audit webhook on Organisation has a "Delivery log" button. It lists the newest deliveries from the portal's own
  record (`GET /orgs/{o}/webhooks/{id}/deliveries`, an existing route the UI had not used): when, the event ("Test event" or the
  audit action) and the result: Delivered, Delivered after N tries, Failed with the receiver's error, Retrying, Waiting to send.
  "Send test event" opens the log and reads it again, and its toast now says the event was queued when the portal only queued it,
  instead of claiming it arrived. A portal without the route says it keeps no delivery log.
- Code: apps/portal/src/governance.ts (`normDelivery`, `deliveryResult`, `deliveryEvent`, `testWebhookWords`), portal.ts
  (`webhookDeliveries`, `queued` on `testWebhook`), sections/Governance.tsx (`DeliveryLog`).
- Tests: apps/portal/src/webhook-delivery-log.test.tsx.
- Left: the portal stores the error text, not the HTTP status, so a row reads "Failed · 503 Service Unavailable" (as the receiver
  said it), not a bare "503".

### PTL-43: who agreed on a joint run (on by default)
- What: each joint run card shows "Who agreed": the requesting team (Proposed, by whom and when) and the paying team (Waiting to
  approve, Approved, Declined, or cancelled before or after approving, by whom and when), from the run's own events. A producing
  team, which the portal does not show events, sees where each side stands without names.
- Code: apps/portal/src/jointRun.ts (`agreementRows`), sections/JointRuns.tsx (`Agreement`).
- Tests: apps/portal/src/jointRun.test.ts ("both approve"), joint-agreement.test.tsx.
- Left: the per-team consent row (Allow once / Allow for this task / Don't allow). The portal keeps no consent record per team
  lead, so it needs a server change and was not built.

### PTL-46: drill-down section list on a narrow pane (on by default)
- What: under 640 px the open section fills the pane under a bar with a "Sections" Back button and the section's name. Back shows
  the section list, grouped as the side nav (organisation, Admin, Operator), a › on each row, badges kept and the open section
  marked; a row opens its section. The open section stays mounted behind the list, so going back to it keeps its place. The
  native section picker is gone. The roadmap's agenda form was already there.
- Code: apps/portal/src/NarrowNav.tsx (`NarrowSectionList`, `NarrowSectionBar`), app.tsx (`Shell`), portal.css (`.portal-drill*`).
- Tests: apps/portal/src/narrow-drilldown.test.tsx.
- Left: nothing for the flow.

### NTF-11: inbox kinds, filters and the new-mention toast (on by default)
- What: every row of the Mentions inbox has a Mention, Hand-off, Review or Bot work pill. When more than one kind is present,
  chips (All, Mentions, Hand-offs, Reviews, Bot work) filter the list and count unread rows. A mention that arrives while the inbox
  is open gives one toast, "Marcus Lee mentioned you in #atlas-release", with Open, which opens its message or task as the row's
  own button does; the mentions already waiting when the inbox opens are not announced.
- Code: apps/portal/src/inboxFilter.ts, sections/CollaborationInbox.tsx.
- Tests: apps/portal/src/inbox-filter.test.tsx (with collaboration-inbox-scope.test.ts unchanged).
- Left: Accept or Decline on a hand-off (an assigned task has no accept or decline record on the portal; needs a server change),
  and moving the inbox from Home into Messages › Inbox beside Channels and DMs.

### PTL-23 and PTL-37: re-checked, already shipped
- PTL-23: the "You lost access · Removed" row, the notice with who removed you and when, Request access again (then Withdraw) and
  Dismiss were all in main (sections/AccessNotices.tsx, sections/Projects.tsx; accessnotice.test.tsx). Row updated in portal.md.
- PTL-37: the queue's chips cover listings, agent requests, devices, joint runs and project access, and Send back or Deny needs a
  reason (sections/ApprovalsQueue.tsx, approvalsQueue.ts; approvals-queue.test.ts). Row updated in portal.md.

## Relay and sync flows (round 41: SYN-01, SYN-12 to SYN-18)

### SYN-01: choose the Relay connection on cards (on by default)
- What: Settings › Mini Relay has a group "How devices reach this computer" with two cards, Quick tunnel and Named tunnel (a radio
  group named Tunnel mode; arrow keys move between them; locked while a save or stop runs). Choosing Named shows the public
  hostname and tunnel token fields under the cards (moved out of Advanced, behaviour unchanged: the token is never read back and
  clears when the card changes). The choice is a draft until Save settings or Start tunnel, as before. Settings search finds it by
  "Quick tunnel", "Named tunnel" and "Choose your connection". Advanced keeps the tunnel transport, DNS and diagnostics.
- Why on: it uses the existing config field (`mode`) and save route, needs nothing from the Rust host, sends nothing new and gives
  the agent nothing.
- Code: ui/shell/src/pages/relay/model.ts (`CONNECTION_KINDS`), pages/relay/index.tsx (group `relay-kind`), pages/settings/search.ts.
- Tests: pages/relay/relay.test.ts ("Choose your connection (SYN-01)", and the existing named-tunnel tests now pick the card).
- Left: the vision's third card, "This network only" (no tunnel, phones on the same Wi-Fi): the host serves Relay only through
  cloudflared, so it needs a Rust host change and is not offered. The vision's single connection test (reach relay, TLS, round
  trip) stays the separate DNS and WARP tests.

### SYN-17: hide, don't break, in the command bar and the sidebar (behind the existing `labs.phoneshell`)
- What: with the phone shell on and the window under 520 px, an app whose manifest says `needsComputer` is no longer offered by the
  command bar (its actions, its views and its app row are left out, not greyed) or drawn in the sidebar. A line under the bar's
  list names it and why: "Lathe needs a computer, so its commands are left out here. Make the window wider, or open Mini on a
  computer, to use it." The pins themselves are not changed, so a wider window shows the app where it was. This joins what the
  phone shell already did for such an app's panes (left out of the steps, a line under the strip, "(on a computer)" on a room card).
- No new switch: it only acts while `phoneMode` is on, which needs the existing lab, so with the lab off or a wider window the bar
  and the sidebar are exactly as before (tested). No bundled app sets the flag.
- Code: ui/shell/src/state/phoneShell.ts (`offeredHere`, `leftOutLine`), frame/Palette.tsx (`buildItems`, `phoneLeftOut`, the
  `.pal-left-out` line), frame/Sidebar.tsx, styles.css.
- Tests: frame/computerOnlyBar.ui.test.ts (pure part, bar rows on and off the mode, the line, the sidebar sheet).
- Left: capabilities other than screen size (no shells or process spawning on a phone) and the "Pair a computer" step: both need a
  native phone Mini.

### Checked and left out
- SYN-13 (continue a task on another device): read on main. Needs You with Don't allow and Allow once ships; run cards with Stop
  and Steer chips are behind `labs.runcard`. A typed follow-up from the phone is left out on purpose (the phone sends only fixed
  chips; "Open Mini to steer in your own words"), so nothing was added. Row updated.
- SYN-18 (phone shell): already built behind `labs.phoneshell` (see "The shell at phone widths"); the row was stale. Native
  sheets, Face ID on Allow and system back need a mobile host.
- SYN-12 (personal sync), SYN-14 (phone as a full host, Noise pairing), SYN-15 (route a capability to a paired desktop) and
  SYN-16 (org workspace runner): each needs a server, the Rust host, a native phone Mini or a Portal policy and audit route. Not
  built; rows updated with why.

## Update and demo flows, round 41 (UPD-01, UPD-02, UPD-04, UPD-05, SET-42)

### UPD-04: the band's update icon opens a sheet (on by default, no Labs entry)
- What was there on main: the host's scheduled check finds a newer Mini (`GET /api/v1/app-update`), the shell toasts it, Settings ›
  About shows it with Open release page, and the band shows one update icon (SHL-02) that jumped to About.
- Built: the icon ("Mini 1.5.0 is available. Show details") opens a small sheet anchored under it, never a modal: "Mini 1.5.0", the
  release date and "pre-release" when the host says so, and how it installs today (by hand from the release page, checked against
  SHA256SUMS, data stays). Later closes it and keeps the icon; Details opens Settings › About; Open release page links only the https
  page the host built. A sheet left open closes when the status clears and does not come back by itself.
- On by default: it reads the status the shell already holds; no Rust host change, nothing new fetched or sent (the page opens only
  on the person's click, the same page About links), nothing for the agent.
- Code: ui/shell/src/frame/AppUpdateBand.tsx (`appUpdateFacts`, `appUpdatePage`, `APP_UPDATE_HOW`).
- Tests: ui/shell/src/frame/AppUpdateBand.ui.test.ts.
- Left: release notes and download size (the host's status carries neither), and the signed download, verify, swap at quit and
  relaunch. Those need the host: there is no signed update feed, compiled-in key or installer step yet
  (crates/mini-host/src/app_update.rs says why). Not looked at in a running Mini window.

### SET-42: try the demo organisation from Settings › Accounts (on by default, no Labs entry)
- What was there on main: `mini portal --seed-demo` builds the Acme org and prints its one-time passwords; Accounts' Connect a
  portal signs in; the sidebar's workspace switcher moves between Personal and Acme › Engineering › Mini 1.4. The README was the
  only place that said so.
- Built: a "Try the demo organisation" group in Settings › Accounts with the command
  (`mini portal --data ~/mini-demo-portal --listen 127.0.0.1:7421 --seed-demo`, its own folder and a port that does not collide
  with a local portal on 7420) and a copy button. Sign in to the demo opens the usual Connect a portal dialog with
  `http://127.0.0.1:7421` and `admin@acme.test` filled in; the password is the one the terminal printed and is never filled in.
  Once an account is on the demo portal the row says Connected and points at the workspace switcher. Settings search finds it
  ("Try the demo", "Demo organisation", "Acme demo", "Demo portal").
- On by default: existing sign-in call only; Mini does not start the demo or read its passwords; nothing new sent; nothing for the
  agent.
- Code: ui/shell/src/pages/settings/accountsLogic.ts (`DEMO_COMMAND`, `DEMO_PORTAL_URL`, `demoConnectInitial`,
  `connectedToDemo`), pages/settings/Accounts.tsx (`DemoOrg`), pages/settings/search.ts.
- Tests: ui/shell/src/pages/settings/demoOrg.ui.test.ts.
- Left: a one-click demo inside Mini. The host can start a seeded local portal (`localPortalStart({ seedDemo })`), but it keeps only
  the setup code from the portal's output, so the demo passwords would be lost; that needs a host change. The README's own demo
  command still uses 7420.

### Checked and left out
- UPD-01 (download and verify): already there on main, outside the shell. release.yml builds the universal DMG and ZIP, the Windows
  installer, portable ZIP and MSIX, the Linux .deb and AppImage, `SHA256SUMS` and (with a key) `SHA256SUMS.minisig`; README § Install
  gives the minisign and hash steps and the macOS and SmartScreen prompts. Nothing to build in ui/shell; row updated.
- UPD-02 (command-line install): already there on main. scripts/install.sh takes `--version`, checks the SHA-256 and the minisign
  signature when a key is set, installs `~/.local/bin/mini` and says when that is not on PATH, and `--uninstall` keeps the data;
  install.ps1 has `-Uninstall`. Row updated.
- UPD-05 (org-managed updates): not built. No policy key pins or holds Mini's own version: the host's `ENFORCEMENT` table
  (crates/mini-host/src/policy.rs) has none, and a new key needs that table, the Portal's mirror and its editor. A shell-only lock
  would show a policy nothing enforces.
- Not looked at in a running Mini window.
