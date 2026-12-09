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
- Missing: Reopen restores the room as it is now, not as it was; no per-pane diaries; no scroll positions.
- Code: ui/shell/src/state/journal.ts, journalStore.ts, frame/sidebar/Journal.tsx, pages/settings/PrivacyJournal.tsx.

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

## Shortcuts page and the Hyper key (`settings.html#hyper`, SET-04)
- Settings › Shortcuts is on by default: every action in the bar's catalog by area, Find an action, Record with conflicts
  resolved while you press (Move it here with Undo, or Pick another), reset one or all. Keys live in core setting
  `shortcuts`; the frame's key handler reads them first. System, text editing and Browser keys are explained, never taken.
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
- The shelf: recent finished downloads (7 days, at most 8), opened from the strip or from Shelf in the Downloads list.
  Taking one off the shelf keeps it in the Downloads list and the file where it was saved; only its id is stored
  (`browser.downloadShelf`, never for private downloads).
- Missing: filing into a folder (the Browser has no file-system access and Files takes no drops yet, so "file it" is
  Copy location or a drag into an app that accepts a path), dragging to Finder or the system file manager as a real file
  (needs an OS drag from the host), pinning a card "beside its link" in the page, and handing a file to the Agent inbox.
  Not yet tried in a running Mini, where a drop onto another app's pane depends on the engine passing HTML drags between
  frames.
- Code: apps/browser/src/core/landing.ts (rules), landing.ts (live state), ui/Landing.tsx (strip and cards), the Shelf
  button in ui/Downloads.tsx, `downloadChanges` and `openDownloadInReader` in live.ts; Labs entry in ui/shell/src/state/labs.ts.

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
  18:10. Your schedule has Weekend on Fridays from 18:00.") with Change and Not now (Not now holds for that stretch). The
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
- Your notes: select text and the colour bar also offers "Add a margin note" (it marks the passage yellow and opens a note in the
  margin); pressing a mark offers "Margin note". A margin note is the highlight's thought, kept in the Browser's `storage.kv`
  with the other highlights, never from a private tab (a private tab is typeset but nothing is marked). Hovering or focusing a
  margin note lights the passage it speaks about; pressing it edits it. Highlights now work with either Gathered highlights or
  Typeset Reader on. With Gathered highlights on too, the rail (copy, Notes, All reading, the Agent) opens from the page's corner.
- Not built: the hub's agent summary in the margin (it would ask the Agent; nothing here does), page numbers and a two-page book
  spread (the page scrolls), the same typesetting in the Reader app's PDF Reading view (APP-READER-05 has its own document model
  in apps/reader/src/reading; sharing would mean moving the scale and CSS into ui/kit), pictures from other sites that refuse a
  canvas, and per-language hyphenation tuning beyond the browser's own `hyphens: auto`. Not yet looked at in a running Mini.
- Code: apps/browser/src/core/reader.ts (`TYPESET_FETCH_SCRIPT`, `takeNotes`, `placeNotes`, figures), core/typeset.ts (scale,
  justify rule, pieces, note placement), ui/Typeset.tsx, the `.reader.typeset` rules in ui/styles.css, pages.ts `fetchArticle`,
  highlights.ts `typesetOn`; Labs entry in ui/shell/src/state/labs.ts. Tests: core/reader.typeset.test.ts, core/typeset.test.ts,
  ui/Typeset.test.tsx, ui/Main.typeset.test.ts, settings.typeset.test.ts, pages.test.ts.
