# Motion

How Mini moves, why, and how to add to it. The code is in `ui/kit/src/motion.css`, `exit.ts`, `bump.ts`, `settle.ts`,
`flip.ts`, `iconChange.ts`, `listMotion.ts`, `lift.ts`, `unfold.ts`, `dialogRoom.ts`, `turn.ts`, `neighbours.ts`, `stripRoom.ts`, `menuSize.ts`, `acted.ts`, `motion.ts` (kit) and `ui/shell/src/motion.css`, `state/crossfade.ts`, `frame/paneSettle.ts`,
`frame/paneLeave.ts`, `frame/glowOpen.ts` (shell). The tokens are in
`ui/kit/src/tokens.css` under "motion tokens".

## 1. What motion is for

A thing moves only when the movement tells the person something they would otherwise have to work out:

- **where it came from or went**: a menu grows out of the button that opened it, a sheet leaves by the edge it came in from;
- **what changed**: the selected segment slides, a count pops once, a row settles into its new place;
- **that a press registered**: a button shrinks a little, a row, tab or switch takes a darker colour;
- **what belongs to what**: a scrim fades in with the dialog it backs;
- **that what a surface shows was replaced, or that it took a new size**: it settles into place around its own centre
  (see "Settling").

Everything else stays still. In particular:

- Nothing moves on a screen nobody touched. Loops are only for work in progress (a spinner, a recording dot).
  When a loop may appear is set by how long the work has run: the ladder in `developer/ui-guidelines.md` ("Loading"),
  in code in `ui/kit/src/pending.tsx`.
- Nothing makes the person wait. A surface that closes is gone at once: focus, keys and presses move on in the same
  frame, and only a picture of it fades (see "Exits").
- Text the person is reading does not move. Search results do not slide while they type, and nothing that updates by
  itself (a stream, live data, a refresh) moves. Content the person asked for by their own navigation does not travel
  across the screen either: it settles, a few percent of scale around its centre, and can be read and used from its
  first frame.
- Only `transform`, `opacity` and colours are animated. The few older exceptions animate `width` on something the layout has
  to follow anyway (the sidebar, a sliding indicator).

## 2. The three levels

A person picks the level in Settings › Appearance › Motion (also in the Look panel): **System**, **Full**, **Reduced**
or **Off**. System follows the device's "reduce motion".

| Level | What is allowed | How the document is marked |
| --- | --- | --- |
| Full | everything in this document | `<html data-motion="full">`, or no mark when the system allows motion |
| Reduced | fades and colour changes; no travel, no scale, no loops | `<html data-motion="reduced">`, or `prefers-reduced-motion` with no mark |
| Off | nothing: every change is instant | `<html data-motion="reduced" data-motion-off>` |

Off is reduced plus a second mark, so a rule written for reduced already covers most of off; `motion.css` then cuts
every remaining duration and delay to 1 ms (not 0, so `transitionend` and `animationend` still fire).

Every animated rule needs both reduced forms, the way the kit writes them:

```css
.thing { animation: mini-pop-c var(--dur-layout) var(--ease); }
:root[data-motion="reduced"] .thing { animation-name: mini-fade; }
@media (prefers-reduced-motion: reduce) { :root:not([data-motion="full"]) .thing { animation-name: mini-fade; } }
```

In code, ask `motionLevel()` (`"full" | "reduced" | "off"`) from `@mini/kit`; `reducedMotion()` is true for reduced
and off.

Apps are told the level by the shell (`motion` message, CONTRACT § 5). Off travels as `motion: "reduced"` with
`off: true`: an app built before the level existed reduces, and an app built with this kit turns motion off.

Whatever the level, and however an animation ends (finished, interrupted, the window hidden half way), the element
must be in its final state. The ways the kit guarantees that:

- enters are CSS animations with no `forwards` fill: when one is cut short the element is simply as it is drawn;
- exits animate a copy that removes itself on `finish`, on `cancel`, by a timer, and when the window is hidden;
- a count pop has no fill at all;
- a cross-fade has a guard timer and never holds the page back.

## 3. Tokens

| Token | Value | Use |
| --- | --- | --- |
| `--dur-fast` | 70 ms | hover, colour, a menu opening |
| `--dur-base` | 100 ms | a scrim, a tick, small fades |
| `--dur-exit` | 100 ms | anything leaving |
| `--dur-layout` | 140 ms | a dialog or sheet arriving, an indicator sliding, a row moving |
| `--dur-enter` | 170 ms | larger arrivals (onboarding steps, the palette) |
| `--dur-slow` | 240 ms | a slow settle: the window cross-fade, a count pop |
| `--dur-settle` | 320 ms | a surface settling into place (90 ms under reduced: a fade) |
| `--dur-overlay` | 220 ms | a dialog, a sheet, the palette, the launcher, the Look panel arriving, on `--ease-settle` (90 ms under reduced) |
| `--t-press` | 90 ms | how fast a pressed button, icon button or tab (`.btn`, `.ib`, `[role="tab"]`) shrinks or changes colour; coming back takes `--t-release` (= `--dur-base`). Chips, rows and switches ease their press colour over `--dur-fast` or `--dur-base` instead |
| `--press-scale` | `.97` | the scale a pressed button shrinks to; `1` under reduced and off |
| `--t-stagger` | 14 ms | the gap between rows that arrive one after another |
| `--ease` | `cubic-bezier(.2,.8,.2,1)` | arriving and moving: fast start, soft landing |
| `--ease-exit` | `cubic-bezier(.4,0,1,1)` | leaving: accelerates away |
| `--ease-in-out` | `cubic-bezier(.45,0,.2,1)` | a change with no direction (cross-fade) |
| `--ease-pop` | `cubic-bezier(.3,1.2,.5,1)` | a small overshoot: a tick, a count |
| `--ease-settle` | `cubic-bezier(.22,1,.36,1)` | settling: most of the way at once, then a long soft landing, no overshoot |
| `--motion-settle` | `.97` | the scale a whole surface settles from (a pane, a page) |
| `--motion-settle-sm` | `.985` | the scale content replaced inside a surface settles from (a section, a tab's panel, a detail) |
| `--motion-pop` | `.97` | the scale an overlay grows from and shrinks back to |
| `--motion-shift` | `6px` | how far a thing travels while it arrives or leaves |

Exits are faster than enters, and nothing a person waits on is longer than `--dur-slow`. Settling is longer on
purpose and is not waited on: the layout is final and the surface takes input before it starts. Use the tokens; a literal
duration or easing in a stylesheet is a bug (`tools/lint-style.mjs` counts them).

The shipped scale is quicker than the one in the vision mocks (SPEC § 8, question 1). It was left as it is: retuning
it changes every surface at once and is the owner's call. Everything in this document reads the tokens, so that
decision is one edit in `tokens.css`.

## 4. Building blocks

**Enter**: a CSS animation on the element, one of the kit's keyframes: `mini-fade`, `mini-pop` / `mini-pop-c`
(fade and grow from `.97`), `mini-menu-in`, `mini-sheet` / `mini-sheet-up`, `mini-rise`, `mini-line-in`. Set
`transform-origin` to where the thing came from. `Popover` does this itself: a menu grows from the point it was
opened at, also when the window's edge pushed it aside.

**Exit**: `useExit(ref)` from `@mini/kit`, plus an opt-in in CSS:

```css
.my-panel { --exit: on; --exit-y: calc(var(--motion-shift) * -1); --exit-scale: .98; }
```

| Property | Meaning | Default |
| --- | --- | --- |
| `--exit` | `on` leaves a fading copy; anything else leaves none | none |
| `--exit-dur` | how long | `--dur-exit` |
| `--exit-ease` | easing | `--ease-exit` |
| `--exit-x`, `--exit-y` | how far it travels while it fades | 0 |
| `--exit-scale` | the scale it shrinks to | 1 |

When the component unmounts, the real element is removed as usual and a copy of what it drew is left in its place
for the length of the exit. The copy is `inert`, `aria-hidden`, takes no pointer events, has no ids, loads no frames,
and nothing inside it animates. Reduced motion keeps the fade and drops travel and scale; off leaves no copy. Only
out-of-flow elements (`position: fixed` or `absolute`) can opt in: a copy of an in-flow element would push its
neighbours about. `Dialog`, `Sheet`, `Scrim` and `Popover` already call `useExit`.

`useExit` leaves the copy when the component goes. For a part its component only sometimes draws
(`{open && <div …>}`), put `useLeaving()` on the element as its ref instead; it fills a ref of your own too, as
`useLeaving(box)`. `ui/shell/src/exits.test.ts` fails when `motion.css` asks for an exit no component leaves.

**Settling** (the owner's rule: content should arrive as if it was always meant to sit there, never fly in fast from a
side). A surface whose content was replaced by the person's own navigation, or that took a new size, grows the last
few percent around its own centre while it fades in, over `--dur-settle` on `--ease-settle`. Three forms, one look:

- CSS: `class="mini-settle"` (a whole surface) or `"mini-settle-sm"` (content inside one) on an element that is keyed,
  so it mounts with the new content. `backwards` fill only.
- An element that stays mounted: `useSettle(ref, key)` from `@mini/kit` replays it when `key` changes, never on first
  render (`settle(el, opts)` is the function under it). Pass `SETTLE_SM` for content inside a surface:
  `useSettle(ref, tab, SETTLE_SM)`. A surface taller than the window settles around the middle of the part that shows.
- A pane in the shell: `frame/paneSettle.ts`. Panes use an inline transform with a transition, because the frame layer
  follows a pane's own matrix and opacity (`frame/layer/FrameLayer.tsx`), so the app frame over the pane travels and
  fades with it and is never resized on the way. `arrivePane` (a pane opened: from `--motion-settle`, from nothing),
  `reseatPanes` (one pane takes the whole window, or gives it back: every pane on screen sits down again),
  `shiftPanes` (the arrangement changed: a pane that is now somewhere else comes a short, capped part of the way from
  where it was, centre to centre), `attachPane` (a sidebar drop) and the drop of a dragged pane (`runSettle` in
  `Panes.tsx`: the whole way from the pointer, still tilted). A pane that holds a native page stays still unless it was
  dragged: a native page cannot be transformed.

Settling never runs on first paint, on a refresh, while typing, or for anything that changes by itself. In the shell,
panes do not move until the person has used the window (`paneMotionOn`), so a window that starts or restores is
simply there. Reduced motion keeps a 90 ms fade for the CSS and hook forms and leaves panes still; off does nothing.

**The light**: a pane that the Agent opened by itself arrives with a line of light (`frame/glowOpen.ts`). It explains the one
opening nobody pressed for: this pane is new, it came from that side, and the Agent brought it. The line wakes at the pane's
outer edge, bends into an arc, sweeps to the divider and goes out there, in `GLOW_MS` (1.7 s), from the agent's orange through
pink and violet to blue.

- An app asks for it with `openView({ …, arrive: "glow" })` (CONTRACT § 5), for a pane it opens by itself and never for one
  the person pressed for. The shell keeps the ask until the pane is drawn (`state/glowOpen.ts`): it is used once and is soon
  too old, so a restored window or a later open never lights up.
- The pane opens beside what is in front and never in its place, up to three columns: nobody asked for the chat to go away.
- It plays only for a pane that is new on the stage and has another pane or an empty slot beside it. A narrow stage shows one
  pane at a time, with no divider to come to rest on, so there it is left out; the same goes for the dock, the side panel and
  the Agent side column. It comes from the pane's free side; between two others, from the end of the reading direction.
- Nothing waits on it. The pane settles as every pane does and takes input from the first frame; the light is one canvas over
  the stage, above the app frames and below drop zones, dialogs and menus, and lets every press through.
- Full motion only: reduced and off show nothing extra. It does not need `paneMotionOn`, because the open comes from an app's
  frame, whose presses the shell never hears; the pane under it settles for the same reason (`arrivePane(el, true)`).
- Not over a pane that holds a native page, which is drawn above the shell. Beside one, the arc flattens at the divider.
- There is one at a time. It ends, and leaves nothing, when it has played, when the window is hidden, when the pane closes or
  is left alone, when motion is turned down, and by a timer when no frame comes.
- It is the exception to "transform and opacity only" (§ 1): it repaints a canvas on every frame, over the new pane and the
  edge of its neighbour. That is for this one moment. Do not reach for it to dress up another opening.

**A whole-window change**: `crossfade(() => { …write the signals… })` from `ui/shell/src/state/crossfade.ts`. The old
window fades into the new one over `--dur-slow` (View Transitions). The change itself is applied at once and the
window stays usable while it fades. It runs the change with no fade when the browser has no view transitions, when
motion is off, and when the window is hidden. Used for light/dark, another theme pack, and a saved Look.

**A value that changed**: `useBump(ref, value)` from `@mini/kit` pops the element once when `value` changes (never on
first paint). Reduced motion dips its opacity instead. For badges and counts.

A count in digits rolls instead (`roll.tsx`): `RollingNumber` moves only the characters that changed, up when the number grew
and down when it shrank, 0.6em and never more than 12 px, so large type moves as little as a badge. `Chip`'s `count` and
`PageHead`'s `count` do this by themselves (`RollingTally`), but only as the answer to a press: a count that a sync or a
search changed is simply the new count.

**Loading becomes loaded**: put a skeleton in `Waiting` (`arrive.tsx`), a plain `div` that knows when it went. If it was on
screen for `FEEDBACK_MS.reveal` (200 ms) or more, what takes its place fades in over `--dur-enter`, standing still: text
about to be read does not move. A shorter wait adds nothing, and a refresh with content on screen draws no skeleton, so it
never fades. Content with an entrance of its own keeps that one. Reduced motion keeps the fade; off does nothing.
A shared loading component can call `useHandover(ref)` itself.

**A wait that is over at once**: `Skeleton` and `Spinner` hold back for `--t-wait` (120 ms) and then fade in over `--dur-enter`, so a
page that is read in a blink no longer flashes grey first. Their room is there from the start, so nothing moves when they show.

**A note that something went wrong**: `ErrorNote`, and the error line under a field, rise in over `--dur-enter` as `Banner` does
(`mini-line-in`, 3 px). Reduced motion keeps the fade.

**A note that is put away**: a press on a button of a `Banner` that takes it off the page (its cross, "Not now") lets it fade where it
stood, and what was under it slides up into the room (`useClosesUp`, `unfold.ts`). There is nothing to add in an app. One that goes by
itself, or once a slow save is through, is simply gone.

**An icon that turns into another one**: the icon of a `Button` or `IconButton` that changes with a press ("Copy" into a tick, Play
into Pause) grows in from .6 over `--dur-layout` on `--ease-settle` (`iconChange.ts`). Reduced fades it, off does nothing, and an icon that
changes by itself is simply the new one. The button keeps its size and takes presses all along.

**Things that change place**: `useFlip` (`flip.ts`) moves rows from where they were to where they are (sidebar order,
tab strip, toasts restacking). `Segmented` and `Tabs` slide their own indicator.

**Rows that arrive, leave or change place in an app's list**: `useListMotion(ref, keys, { view, layout })` from
`@mini/kit`, with `data-flip-key={key}` on each row. The row that left fades where it stood (a copy, like an exit; a table's
row leaves a table of one row with the widths its cells had), the
others slide the short way to their new places, a new row settles into the room they made, and a row that overtook the
rest (a pin, a move to the top) travels there above them. All of it runs over `--dur-settle` on `--ease-settle`; the
layout is final before it starts. `view` names what the list is showing (folder, filter, search): when it changes the rows
are other rows, so the list settles as a whole. `layout` names anything else that moves rows, such as the one that is
unfolded.

It answers a press and nothing else (`personActed()`, `acted.ts`): no motion on first paint, on a refresh, for a change
made by a sync, an agent or another window, or while the person types. The middle button counts, and so does a shell key or a menu
command that was pressed in an app's frame or a web page. More than six rows in or out at once, or more than
three overtaking, is a new list and settles whole. Do not use it on a virtual list (rows come and go as it scrolls).

What stands around the list goes with it, with nothing to add: a heading, a footer or another group between its rows, the next
card, the next section, at every level of the page up to a surface that is out of the flow (`ui/kit/src/neighbours.ts`, shared with
folds). A group that only changed place travels as a whole, its rows in it. Another `view` leaves the page around the list alone. All lists and folds that
one press changed are worked out together, so a list inside something that is pushed does not go its way twice. A scrolled box that
lost its overflow shows no scroll bar for rows still coming up from below (do not write this in an app), nor does it cut them off at its new edge when all of them were
seen in it before, and `useScrollEdges` measures once the rows came to rest. A row held at its right edge that changes width does not drift sideways.

A list that is its own scroll box can scroll to the row it is about in the same frame (a new tab at its end): the places read before
go with the scroll, so the others do not slide the way it went. On a plane that is not a plain fill, set `--list-ground` on the list to
the colour that stands for it: a row that travels over others, or a heading that makes room for what opens above it, covers their words with it.

Two options keep it still: `ready: false` until the rows have been read (a page opens on a press, so its first rows would arrive as
if they had been added), and `still` for one change that came by itself.

**A fold that opens or closes**: nothing to add. The kit's `Disclosure` and every native `<details>` do it themselves
(`ui/kit/src/unfold.ts`). What opened fades in and drops the last `--motion-shift` from its heading, after `--dur-fast` when
something had to make room for it; what stands under the fold, in its own group and in the ones around it, slides the distance it
was pushed, and back up when the fold closes. `--dur-settle` on `--ease-settle`, and the layout is final before it starts: no
height is animated. It answers a press on the heading and nothing else, not a fold that code opens. Reduced keeps a fade of what
opened; off does nothing. What is out of the flow or placed by its own transform (a virtual list) is left alone, and when the
page scrolls itself in answer (a chat that keeps to its end) everything lands at once. A fold you draw yourself: `useUnfold(ref, open)`.

**A press shows, takes away or replaces a part of the page** (a form behind a button, a panel above a text, a field that a choice
asks for, the rest of a short list): `useMakesRoom(ref, shows, opened)` from `@mini/kit`. `ref` is a box around the part that stays on
the page while it is empty, `shows` names what the part holds now ("" is nothing), and `opened` is a selector for the part when the
box holds other things too. It moves as a fold does, and there is nothing to call at the press. Do not write `beforeUnfold` and
`afterUnfold` in an app for this.

**A dialog that takes another size, or goes on to its next step**: nothing to add (`dialogRoom.ts`, in `Dialog`). After a press the
dialog has its new size at once; an empty copy draws its ground from the old size to the new, as a menu's does, and its foot rides on
the edge. When its `title` changed, it is another step: the body starts at its top and settles, the small step, unless what is in
it arrives by a motion of its own (`Sheet` does this part too). `still` keeps the size changes unseen, for a question whose buttons
must be pressed where they are drawn (allowing something). Reduced keeps the fade of a new step; off does nothing.
A step that is a `Dialog` of its own needs nothing either: drawn in the render that takes the one before it away, and in the same
place in the page, it goes on from it, with the backdrop as it was. A question (`alert`, `still`) always comes in as itself.

**A strip of tabs that is only as wide as its tabs**: `useStripRoom(strip, count, tabRoom)` before its `useListMotion`, so the tabs that
come in after one closed are not cut at the strip's edge.

**A menu that takes another size while it is open** (a row gives way to its choices): put `useMakesRoom` around the rows. The ground of
the menu follows by itself: `Popover` has its new size at once, and an empty copy of it draws the fill, the rim and the shadow from
the old size to the new (`menuSize.ts`). Only after a press, so a filter field does not set it off. In a menu set `--motion-shift: 0px`
on the box: a row that drops in would pass under the resting pointer and light up.

**Press**: one rule, in `tokens.css`, nothing to add per component.

- Controls that scale (`.btn`, `.ib`, the tile and pill buttons in `tactile.css`, the pinned app tile in the sidebar) shrink to
  `--press-scale` (`.97`) over `--t-press` and settle back over `--t-release`. A primary or danger button also darkens a little.
  A new press scale reads the token; `ui/shell/src/pressScale.test.ts` fails on any other `scale()` in an `:active` rule
  (the frame packs keep their own, see the follow-ups in the P1 notes).
- Rows (`.row`, table and list rows, widget rows), segments, tabs, checkboxes, radios, switches and chips answer a press with a
  colour change and do not scale, so a sliding indicator is never pulled out of line.
- Under reduced and off `--press-scale` is `1`, so every press is a colour step then: icon buttons, primary and danger buttons
  as before, a ghost `.btn` to `--press`, a plain `.btn` a step past its own fill (`--pill` mixed 8% toward the ink), with its
  shadow unchanged. The colour is the same at all three motion levels; only the scale goes.

**Tooltip**: icon-only controls in the shell show the kit tooltip (`ui/kit/src/tooltip.tsx`, `tooltip.css`) instead of the OS
`title`: the label and, where there is one, the shortcut as keycaps. It opens after the pointer rests for `TOOLTIP_REST_MS`
(500 ms), or at once on keyboard focus; the next control within `TOOLTIP_SKIP_MS` (300 ms) of one closing opens without the
wait. It fades in by opacity over `--dur-fast`, with no travel and no scale, and has no exit fade: it is gone when the pointer
leaves, a key is pressed, the control is pressed, or the page scrolls or resizes. Under reduced and off it appears with no fade.
It does not open for touch, for a disabled control, or for a control whose menu is open. Over a native page it hands over to the
system `title`, because only the system can draw above that page. A control reached by keyboard whose tooltip would land on a native
page gets neither the kit tooltip nor a visible system one (its name is still announced). Apps are separate bundles and keep the `title`.

## 5. What moves in Mini

| Surface | Enter | Exit | Notes |
| --- | --- | --- | --- |
| Menus, popovers | fade and grow from the opening point, `--dur-layout` on `--ease-settle` | fade, `--dur-exit` | origin follows the anchor |
| A menu whose row gives way to its choices (Controls: Do Not Disturb…, Quiet hour…) | the choices fade in where the row stood | none | the rows under them slide down, and the menu's ground grows with them (`menuSize.ts`) |
| Dialog and its scrim | fade and grow, `--dur-overlay` on `--ease-settle`; scrim fades with it | fade and shrink to `--motion-pop`; scrim fades | |
| A dialog that changes while it is open (a part that opens in it, its next step) | the next step settles, the small step | none | its ground and its foot travel to the new size (`dialogRoom.ts`); not where something is asked to be allowed |
| A dialog whose next step is another dialog (a list of words and the form to add one, the questions of a look back) | the next one settles, the small step | none | seen as one dialog that goes on: the backdrop stays, the ground travels to the new size (`dialogRoom.ts`) |
| The buttons in a dialog's foot | none | none | one that says something longer ("Saving…") pushes the others, and they slide there and back |
| Sheet and its scrim | slides in from the right (bottom on a phone) | slides back out, `--dur-layout` | |
| Command palette, launcher | fade and grow, `--dur-overlay` on `--ease-settle` | fade, shrink a little, move up `--motion-shift` | no exit in the palette's own window |
| Palette results | none; another place to search, picked with a press, settles the list, the small step | none | text under the cursor must not move while typing |
| Palette: a new snippet, "Run it?" | the form rises in 3 px; the question fades in where the buttons stood | none | |
| Pages (Library, Themes, Settings, Requests, Widgets, Moving) | none when the page opens with its pane; another page in the same pane, a section, a tab's panel or a picked item's detail settles (the small step) | none | never while typing in a search or filter, never for a request that arrives by itself |
| Apps (Agent, Notes, Files, Portal, Capital, Check-in, Recipes, Team Board, Moldable) | the panel under a tab or section switch, another note, another previewed file, a wizard step settle (the small step) | none | never on first paint or a refresh |
| Rows of an app's list (Notes, Files and its Trash, Vault, Recipes and routines, Capital's backlog, Check-ins, Terminal's profiles and agent commands, the Editor's open files, the Dashboard's suggestions) | settle in, after `--dur-fast` | a copy fades where the row stood, `--dur-exit` | the rest slide (`useListMotion`); only as the answer to a press |
| Notes and Files, beside their lists | Notes: History and the rest of the tags drop in; Split and Preview settle, and the text to write in fades in where it stands. Files: the first file chosen settles as another one does, reading and editing the same file fade in place, the bar for picked files rises in (Labs) and its count rolls | none | the text, or the list, slides the distance it was pushed (`useMakesRoom`); only as the answer to a press, so typing moves nothing. A to-do ticked on the page: its words go quiet and the line through them comes, over `--dur-slow`, the count of open ones rolls, and "1 ticked" fades in where it stands |
| Editor and Terminal, beside their lists | Editor: a folder's files drop in; another file's text fades in where it stands, Preview and Diff settle. Terminal: a new tab and its session settle in, and so does a split pane; another tab's panes fade in where they stand. Quick open, Find in files, and the Terminal's find bar, history and snippets grow in from their top edge, `--dur-overlay` | a closed tab fades where it stood; those panels leave a fading picture (`useExit`) | the rows under a folder and the tabs beside a tab slide (`motion.ts` in both apps). Never a scale on the code or on a pane that only took another size; output and results do not move |
| Files, Editor and Notes, the sheets and panels beside the work | Files: pictures in the grid follow as the rows of the list do; another folder in "What takes up space" and "Choose a file", another way to tidy or rename, another shared file, sides swapped and the passages "Ask this folder" found settle; "Show more" and equal lines drop in. Editor: the view of changes and the panels for a run and for comments settle in; another file's change, and a file kept beside, fade in where they stand; a comment that is opened, a reply box and suggested lines drop in. Notes: the rest of a source's quotes, and who and when under a to-do for Board, drop in | something moved to Trash, a comment, a change put back or committed fades where it stood; the view of changes and the lists for uses, names, changed files and commands leave a fading picture | the rest slide (`useListMotion`, `useMakesRoom`). A long look (copies, space, comparing, the names inside files) hands over with a fade (`Waiting`). A run that opens its panel by itself, a teammate's comment and an arriving share move nothing (`useSwapped` in `motion.ts` of Files and of the Editor) |
| Notes, Reader, Files and Check-ins, what is asked of a team and what a Labs page shows | Notes: the panel for comments on the text settles in beside it; a comment that is opened and the box for a new one drop in; another tag and the other view of Connections settle; the pairs of nearly the same tags and the line with Undo come in. Reader: who has looked, the form for what needs changing, the rest of a project's reviews, another way to make a signature. Files: a shared file, what changed in it and the version before take each other's place; a zip's folder drops its files in; the bar over pages to arrange, the strip of pages left out, and the rows, one photo and the end of Go through photos settle. Check-ins: your team's questions, check-in days and who has checked in open under their line | a comment, a reply, a link or a pair dealt with, a bookmark and a kept detail fade where they stood; the bars for reading aloud and filling in leave a fading picture (`useExit`) | the rest slide (`useListMotion`, `useMakesRoom`). A note marked as read lets its text come up into the line's place. What a read brings a moment after its page opened, a teammate's comment, answer or ask, and going from photo to photo move nothing; a zip of more rows than fit on the page opens its folders at once (`motion.ts` in Notes and Files) |
| Tables | a row put in fades in, after `--dur-fast`; another file or sheet, and an answer, settle with the small step; the line above the table and the one over the rows behind a figure drop in; Save fades in | a row taken out fades where it stood, also when Undo takes it out | the rows under it slide the height of a row (`ui/tables/src/view/gridMotion.ts`: only the rows in sight are on the page, so `useListMotion` does not fit). Another order, or other rows, dims the rows and brings them back, and the arrow in the heading turns. Beside an answer the table comes the last 40 px of its way; under one it slides the whole of it (`apps/tables/src/motion.ts`). On the start screen a file taken out of "Opened lately" goes to the others of the workspace. Only as the answer to a press: typing in Find, a teammate's change and a file that changed on disk move nothing |
| What stands around any of these lists (the next card or section, a heading or footer between the rows, a form under them) | slides the distance the list pushed it | none | part of `useListMotion`; only as the answer to a press, and not for another view |
| Folds (every `Disclosure` and `<details>`: "More options", "Technical details") | what opens fades in and drops `--motion-shift` from its heading | none | what stands under it slides the distance it was pushed, and back (`unfold.ts`); only as the answer to a press |
| Board (columns, table, timeline, milestones, inbox) | a new card or row settles in | a card or a table row that is deleted fades where it stood | the cards around it slide (`useListMotion`). A card that changes column flies there as a copy above the board, and one let go by the mouse lands from the pointer (`apps/teamboard/src/boardMotion.ts`). The line that says where a held card would go slides from gap to gap, `--dur-layout`; the cards make room at once. Other filters: the columns stay, what they hold settles. The filters row pushes the view down with a slide. A task given another day slides to it. A step in the Milestones sheet settles inside the sheet |
| Schedule (week, day, month, agenda, river) | an added event settles in; another week, day or month settles from a dimmed grid (it never goes blank), another view with the small step | a deleted event fades where it stood | an event moved to another time or day travels there, also in the Agenda; a drag draws itself and nothing follows it; one given up with Escape goes home from where it was in the hand |
| Focus | the stage settles, the small step, when the person starts, finishes or cancels a block, not when a block runs out; a finished block settles into Recent focus | none | what stands under the stage slides to its new place; another length rolls its digits |
| Capital's day, the event dialog in Schedule, and the parts beside the timer and the tiles in Focus and the Dashboard | Capital: a planned hour, the close-out form, another day's hours and an item's edit form come in; an Agent task settles in. A day of the history opens and closes as a fold does, and so does the form of one of its hours; the sections behind More come in. The words of an hour that is closed settle where they stand. A field that a press filled in (Plan here, a recent intention, Use this) comes up from faint once (`useFilledIn`), and the day's hours planned and closed roll. Schedule: the fields a repeat asks for, the note under Only me, the box for a point and the line for a note drop in where they stand (`useParts` in `partsMotion.ts`, over `useMakesRoom`), and so does a time to offer. Focus: the line about a break, the line about the next event, what became of the task, the form for a plan. Dashboard: a link in an editor, folded notices, your own line; tiles kept for another part of the day fade in where they stand | a copy fades where the hour, task, time, length or link stood | what stands around them slides (`useListMotion`, `useMakesRoom`); only as the answer to a press |
| Capital's day, the event dialog in Schedule, and the parts beside the timer and the tiles in Focus and the Dashboard | Capital: a planned hour, the close-out form, another day's hours and an item's edit form come in; an Agent task settles in. Schedule: the fields a repeat asks for, the note under Only me, the box for a point and the line for a note drop in where they stand (`useParts` in `partsMotion.ts`, over `useMakesRoom`), and so does a time to offer. Focus: the line about a break, the line about the next event, what became of the task, the form for a plan. Dashboard: a link in an editor, folded notices, your own line; tiles kept for another part of the day fade in where they stand | a copy fades where the hour, task, time, length or link stood | what stands around them slides (`useListMotion`, `useMakesRoom`); only as the answer to a press |
| Habits, Chores, Flashcards, Cookbook | an added habit, chore, card, dish, planned meal or thing to buy settles in; another page, tab, week or dish, and the first item of an empty app, settle with the small step. Flashcards: the answer drops in under the question, which makes room for it, and the next card settles where the last one was | a copy fades where the row stood | the rest slide or travel (`useListMotion`): a thing ticked goes to the end of its group, a meal to its new day. A chore marked done pops its tick and keeps its place while its Undo is on screen; then it travels to its new group, the one move that answers a press made some seconds before. The day's last habit makes the ticks beside it pop one after the other, and the number of cards reviewed pops once at the end of a deck. In a review the count of cards to see again fades in with the first one. In a round the right answer's ground fades in, and its tick pops for whoever pressed (`useAsked`): shown by somebody else, it only fades. Counts roll. No press waits for any of it (`motion.ts` in each app) |
| Portal: requests to decide (Approvals, workspace and project access, devices, blocked decisions, Needs you), members, invitations, seats and access reviews, projects, check-ins, milestones, shared items, team bots, conversations | settle in | a copy fades where the row stood | the rest slide, and so does what stands under the list (`Rows` and `TableRows` in `apps/portal/src/moves.tsx`, over `useListMotion`); the panel beside a list settles on the next request; tabs and switches inside a section settle their panel; a message you send settles into the log; waiting counts pop |
| Portal: the organisation and server pages (how people join, saved mail peers, group mappings and their preview, the logo, portal settings, the restore receipt, the diagnostic report) | the field, form, preview or button a press asks for fades in, dropping `--motion-shift` | none; a peer, a mapping or a logo taken away fades where it stood | what stands under it slides the distance it was pushed (`Reveal` in `apps/portal/src/moves.tsx`, over `useMakesRoom`); only as the answer to a press, so typing an address moves nothing |
| Reader, Moldable, Voice, Remote, System Monitor | a study card, a comment, a snippet, a view or an inspector pane settles in; another tab, page, section or detail with the small step | a copy fades where it stood | the rows around it slide (`useListMotion`); only as the answer to a press |
| Voice, Remote, Terminal, Recipes and the Dashboard, beside those lists | Voice: the rest of Recent and of an answer, the box to correct words, a text opened to be read, the steps of a debrief. Remote on the phone: the form for your status, timers and reminders, the rest of a long text. Terminal: a panel beside the terminal settles in, a runbook in the place of its list settles alone, the failed tests open out of the line they stand on, the form to suggest a command drops in. Recipes: the fields a schedule, an event or "after another recipe" asks for, what a run did under "Since you last looked". Dashboard: the first team goal, the reached goals, the tasks a goal counts itself from | a copy fades where a request, a card from the team or the computer, a runbook's step or a dismissed "Since you last looked" stood; the failed tests leave a fading picture | what stands around them slides (`useListMotion`, `useMakesRoom`); only as the answer to a press. The line after a failure comes by itself and moves nothing, and neither the prompt nor output moves for the list over it |
| Remote and System Monitor, what changes live | Remote: a run, a live activity or a request that comes by itself fades in where it stands, and what waits pops its count; the buttons of another app in front fade in where the last one's stood, and its card settles after a press. An action's sheet comes up from the edge it sits on. System Monitor: the question before caches are cleared and the note on what came of it drop in; charts and their tables take each other's place | a dismissed activity, a stopped run and an answered request fade where they stood; the panels under the bar and the sheet leave a fading picture (`useExit`); a notice keeps its words until it is gone | what stands around them slides, only as the answer to a press (`apps/remote/src/ui/motion.ts`). A button with words and no picture keeps its width: the spinner and the tick stand over the words (`FeedbackOver`). After caches are cleared the sizes roll to what is left; readings that come by themselves never do |
| Voice and Portal, what changes live | Voice: the next step of a talk fades in (the orb and the words of the state from half there, so that it always shows whether Mini listens), a new row in Recent, an answer to a message and a model's download fade in where they stand; the tick of an installed model pops. Portal: a teammate's message, their status line and the first unread badge fade in, the badge's number pops with the next one, and the way to the newest message fades in | the way to the newest message fades where it stood; a badge goes at once | in Voice the rest of the page makes room for the closing countdown and comes back up after Keep listening; in Portal nothing travels, and the reader's place in the log stays (`apps/voice/src/ui/motion.ts`, `useFades` in `apps/portal/src/moves.tsx`). Over a page that scrolls, fade a whole floating button and never a part inside it: WebKitGTK leaves the part unpainted |
| Answers and results where the person is: an answer in Portal's Needs you and a project's reviews, what is new since you last looked, asking about work you gave out; a script's result in Moldable; an item's discussion; long lists, a chosen audience and the launcher's changes in Settings and Library; the PDFs in Continue reading | the box, the result, the rest of the list or the people to choose from fade in and drop `--motion-shift`; a comment you sent, a finished answer, another item and another filter settle with the small step; Reader's More… rows fade in where that row stood | a row taken off fades where it stood | what stands under it slides the distance it was pushed (`useMakesRoom`, `useListMotion`); only as the answer to a press. Approve and Allow keep their half second. A teammate's comment, lines that a read brings, and the same script run once more are simply there |
| Canvas, beside the drawing | an undo or a redo glides the shapes it moves back to their place, above the frames they cross. The view glides into a presentation and back out to where the board was seen. In Board history the last moment fades out over the next. Another board, another shape in Inspect and the next workshop stage settle. A copy comes out of what it was made from | a comment's card, the presenting bar, the history bars, the find bar, the bar over a selection and the notes over the board fade; the panels beside the board leave a picture that slides out while the board takes the room; a branch folded away, or a shape hidden from Layers, fades; a deleted shape's row in Layers fades | rows of Layers, Comments, the Agent's queued comments, workshop drafts and bots on the board slide (`useListMotion`). In a mind map the branches make room for a new one and close up after one that went, also while its words are typed, and the new line grows from its node. A shape in the hand never lags: a drag draws itself (`apps/canvas/src/motion.ts`, `momentChange.ts`, `settlePicked.ts`) |
| Creative's board | a new card fades in | a deleted card folds away where it stood | the other cards of the lane slide. A card this person moves to another lane travels there above the lanes, from where a drag let go of it; the card itself is there from the first frame (`apps/creative/src/laneFlight.ts`). A move by somebody else only marks the card "Moved here". The steps of a session's plan follow their rows (`useListMotion`) |
| Rows in the shell's own pages (waiting requests; Settings' quicklinks, pins, selection shortcuts, keys, providers, assistants, servers, vault, theme packs, stones, devices, channel accounts, the Trust ledger, what Stain kept, the data map; the sidebar shelf of the widget gallery; Library updates) | settle in, after `--dur-fast` | a copy fades where the row stood, `--dur-exit` | the rest slide, and so do the cards under the list (`useRowMotion` in `pages/common/hooks.ts`: `useListMotion`, `ready` once the rows were read). In Requests only an answer moves the list, and the next request's detail settles; an arriving request moves nothing |
| Settings | results fade in over the section list with the first letter, and the list when it comes back; "Opened lately" drops from the field; a narrow Settings settles the list or the section it turns to. New words under a setting come up from a third of their strength where the old ones stood, and so does the example of a notification. A row or a card's part that a choice brings (Do Not Disturb's note, the test notification, the line about open apps, an app's alerts, a set's switches, the fields for another kind of shortcut or AI service, a licence, the bar of an accessibility preview) fades in and drops. The dot of a setting changed here pops in, and a new shortcut lands in its row | "Opened lately", and the bubble with Put back in it, fade | what is under them slides (`Room` in `pages/settings/SettingsUi.tsx`, over `useMakesRoom`; `useRowMotion`; `useNewWords`). Only as the answer to a press: letters after the first, a count that runs and values read as a page opens move nothing |
| Reader, around the page | the bar's menus grow out of their button and the find bar drops from the bar (`--dur-overlay`); a panel beside the page settles in; the other view, and a PDF that is opened, fade in where they stand; a notice rises in as a Banner does | a menu, the find bar, a notice, the card for a drop and "Back to page" leave a fading picture; a panel leaves by its own edge (the Pages tab, drawn on canvases, is just gone) | a picture that fades holds no room: every `:has(.side)` in the Reader's styles leaves out `[data-exit]` (`apps/reader/src/motion.ts`) |
| Editor and Terminal, over and beside the text | Editor: the file list settles in beside the file, which comes 24 px of the way over, and in a narrow window it comes from its edge; the tick beside Saved pops for a save that was asked for; the bar for selected lines fades in. Terminal: a session shown as a chat fades in over its terminal; "Latest" rises in while the pane is scrolled back | all but the list beside the file leave a fading picture | a save by itself and output that arrives move nothing (`fileList.ts` in the Editor, `latest.ts` in the Terminal) |
| The Agent's chat, what comes and goes by itself | "Jump to latest" rises in while the person is far up; Stop grows in beside Send; what stands under an answer (its buttons, what it made, its sources) fades in once it is written out | a fading picture | under reduced motion a jump is there at once: `glide()` in `apps/agent/src/ui/motion.ts` decides, because "smooth" asked for in code outweighs the stylesheet |
| The Agent's chat | the message just sent settles into its place, and so does another chat or page the person opens, and steps they unfold; a new step fades in where it stands; a done checklist item's tick pops in its box | none: once a question is answered, its step and the answer settle in where the card was | queued messages, attachments, the chat list, bots, triggers, skills, memory and playbooks follow their rows (`useListMotion`); streamed text never moves (`apps/agent/src/ui/motion.ts`) |
| The Agent's chat, what a press opens or replaces; the Browser's Read later and Get a table | the chat list and Details settle in beside the chat; the box to edit a message, all of an answer's sources, the rest of a failed command's places, a schedule's Delete question, "Archived" with its Undo, and a helper's opened source and plan (Labs) fade in and drop; a quote or a saved prompt settles in the message box, and only dims a box that held words. Browser: another table's card opens, and the line that says what Read later did fades in | none | a card of schedules that lost one settles whole. What is under them slides the distance it was pushed (`useMakesRoom`; `useSwapRoom`, `useArrive` and `useWordsLand` in `apps/agent/src/ui/motion.ts`). Only as the answer to a press: Escape in a field, a run that starts by itself and Up for an earlier message move nothing |
| Working with a team, and the parts around it: the Agent's Shared chats, questions to the team, Tasks, the checklist over the message box, ways to save memory and Find in this chat; Portal's Reply, "Add to…" and What changed; the Browser's Read later and team notes; Changed from default, Before and now, a set of labs and the permission map before an app is installed | another question, chat, list or saved copy settles; your answer, the question you put to the team, what Check found, and the line that says what you reply to fade in and drop. The checklist, the fields of another app in "Add to…" and the permission map settle as one. Find in this chat grows in from its top edge; words a teammate gave dim once where Use put them; the copy of a chat fades in after a long read | a suggestion, a task and a setting put back fade where they stood; Find leaves a fading picture | what is under them slides (`useListMotion`, `useMakesRoom`; `useRoom` in `apps/agent/src/ui/motion.ts`). Turned on and New in Labs settle the cards under them (`useSettleBelow`). Only as the answer to a press: a teammate's answer, a run that starts or ends, and typing move nothing |
| Builder | another app, Start or a studio page settles, and so does the message just sent; an app duplicated or put back settles in among the others; a finished step's tick pops in its box; the first version of an app fades in where the wait for it stood; a screen opened from its list, and the list again, settle in the panel | a deleted app and a change taken out of the line fade where they stood; Fields, Screens and the sketch leave a picture that slides back to its edge | the other cards and the changes in line slide or travel, also for a pin and another order (`useListMotion`); Undo and Go back settle only the words that say which version is on screen; More ideas, earlier changes and Show all push what is under them as a fold does. Fields, a choice's words and screens follow their rows. Another preview size draws the empty sheet to its new size while the app, usable at once, fades in on it; the line in Compare travels where a press puts it, uncovering the earlier version with it, and stops the moment it is taken in hand (`apps/builder/src/ui/motion.ts`) |
| Browser (tabs on top, Bookmarks and its folders, History, Downloads and the shelf, highlights in Reader, permissions you answered, cut sites, notes agents saved) and the island's card | settle in | a copy fades where the row or tab stood | the rest slide (`useListMotion` with `ready`; the tab strip and "What this means" in `apps/browser/src/ui/rowMotion.ts`); another folder, filter or order settles the list whole. "Clear browsing data" and "What this means" drop in and push what is under them. When the entry in the island's pill is dismissed the next one settles there. No page waits for any of it, and the address bar never moves |
| Browser (tabs on top, Bookmarks and its folders, History, Downloads and the shelf, highlights in Reader, permissions you answered, cut sites, notes agents saved) and the island's card | settle in | a copy fades where the row or tab stood | the rest slide (`apps/browser/src/ui/rowMotion.ts`: `useListMotion`, still until the rows were read once); another folder, filter or order settles the list whole. "Clear browsing data" and "What this means" drop in and push what is under them. When the entry in the island's pill is dismissed the next one settles there. No page waits for any of it, and the address bar never moves |
| Bills, Spending, Shared costs | an added bill, entry, cost, payment or person settles in, and so does another month, filter or tab, a group, a bill beside the list and the first thing in an empty app | a deleted row, a decision taken and a settled debt fade where they stood | a bill marked paid goes to its next date once its message with Undo is gone (`markActed`: that is its press, answered late); an entry given another day travels there; day and group headings are rows as well. Amounts that a press changed roll, also inside a sentence (`Figures` in each app's `motion.tsx`), never one being typed. Bars take their new length at once |
| Browser (tabs on top, Bookmarks and its folders, History, Downloads and the shelf, highlights in Reader, permissions you answered, cut sites, notes agents saved) and the island's card | settle in | a copy fades where the row or tab stood | the rest slide (`useListMotion` with `ready`; `useStripRoom` for the tab strip); another folder, filter or order settles the list whole. "Clear browsing data" and "What this means" drop in and push what is under them. When the entry in the island's pill is dismissed the next one settles there. No page waits for any of it, and the address bar never moves |
| Conversations as briefs (Labs: Board's Inbox, Portal's Messages) | the questions that wait settle in where a conversation done or put away stood, and one that Undo brings back settles in among them; a message just sent, and the mark on a line made a task or an event, settle | none | opening the open questions, the dates or what was agreed slides the messages under them, inside their own frame (`usePushedLog` in `ui/briefs/src/motion.ts`); a message that comes by itself moves nothing |
| Trips, Belongings, Keep in touch | a trip, a tab and the first thing in an empty app settle; a thing or a person opened beside the list settles in, and so does the next one opened there; a row added settles in; what is read about a person fades in under what was known | a row, a photo and the page beside the list fade where they stood | the rest slide (`useListMotion`): a plan row travels to its other day, what is packed to "Already packed", and the list moves aside for the page beside it, and back. The line that Add opens and "Show more" push what is under them as a fold does (`motion.ts` in each app); packing counts roll. The trips stay on screen for the moment one is read. A person marked "Talked" leaves "Say hello" by itself with the toast, and that moves nothing |
| Articles | an article's title comes from its row, and its text fades in; another tab, the search and the short version settle; back from an article over the list, the list settles under it. Find drops in from the top edge and Reading aloud rises from the foot | the article, and either bar, leave a fading picture (not a very long article) | the lines being read stay where they are on the screen when Find opens and closes: what the bar takes is scrolled away and given back (`useTextStays` in `apps/articles/src/ui/motion.ts`) |
| Vault, beside its list | an item's details settle in, and so do the next one's, another kind of new item and the question before a delete. A new item, Import, Password health, a banner and the line with Undo drop in, and the list makes room | a deleted item's row fades: a name and a site | nothing else leaves a picture, since a form or an item's details can hold a password or a code: they are gone at once, and motion never keeps one on screen longer (`apps/vault/src/motion.ts`) |
| Home | what "Show 4 more" brings drops in | a card that was answered ("Got it", "Not now"), a row that was dealt with and what is taken off Home fade where they stood | the page closes up over them, and what is kept on Home travels to its new place (`frame/homeMoves.ts`); only as the answer to a press, and never while titles are held back |
| What a team has in dialogs: goals, polls, rules, the week, the story so far, guests, who is who | the work under a goal, more lines and what there is to know about somebody drop in; a rule's new step settles in; the other tab settles; the lists fade in where the wait for them stood (`Waiting`) | a rule or a step taken out fades | a goal that is reached and a poll that is closed travel to their other list; the count beside an answer rolls and its tick pops |
| Countdowns, Car and bike, QR codes, Invoices, Workouts, Watch and read, Text tools | an added countdown, fill-up, paper, saved code, payment, invoice line, set or step settles in; the list, one invoice and its form settle in each other's place, and so do another vehicle and the other view of Text tools. The fields for another kind of code or a tax, the pick for tonight and "How was it?" drop in. The rest timer settles in with the tick that starts it | a copy fades where the row, the button or the rest timer stood | the rest slide (`useListMotion`, `useMakesRoom`): a countdown given another day travels to it. Days left, what a car uses, an invoice's total and the next episode roll. More rest time runs back up the bar, and the words that the rest is over only fade in, since they come by themselves (`motion.ts` in most of these apps) |
| Library | another tab, a kind chip, a scope or another order settles the panel; the first step of Get settles inside its dialog, forward and back | none | typing in the search moves nothing |
| Adding an app from the Library | the steps share one backdrop, so nothing flashes between the question, Installing and the ready window; Checking waits 200 ms and Installing 400 ms, so an app that is in at once shows neither; the card of the app just added keeps its place, says Open and wears a ring that fades once (`--dur-loop`) | the last window and the backdrop leave as any dialog does | nothing |
| Welcome | "More things to do" and another way to start open where they are | none | the choices under them slide (`useMakesRoom`); the starter apps going in move nothing |
| Dashboard's first card, and the counts above it; the widget catalog in Edit | the first card comes with the widgets, without motion; one brought back with Undo or after Edit, and the counts Edit shows, fade in and drop | the card fades where it stood; the catalog fades to its own edge | the rest slides (`useMakesRoom`); the tiles glide to the room that is left (`gridctl.ts`), while a window that is dragged is followed at once |
| Dashboard while editing; Recipes' editor; Check-ins | an added widget fades in; an added input or step, and a check-in just posted, settle in | a widget, an input or a step taken out fades where it stood | widgets glide to their places (`gridctl.ts`); inputs, steps and check-ins slide, and what stands under them follows. "Show all" on a check-in fades in its other lines and slides what they push |
| Look panel | fade and grow from its button | shrinks back toward it | a bottom sheet under 720 px: leaves downwards |
| Menu bar window (Labs) | unfolds out of Mini's icon in 560 ms, live from its first frame; a key or press ends it | none | `docs/design/menubar-motion.md` |
| Menu bar icon (Labs) | moves from one state to the next, and rests | | the logo's petals turn behind its face while Mini works, for a minute, then on by one every 4 s on a Mac |
| The top bar: another view in front | its name and its own buttons fade in where they stand, and the app's buttons with them when it is another app's, `--dur-enter` | none | not as the window starts (`TopBand.tsx`) |
| The top bar: a chip or button that comes or goes | what comes by itself (Reconnecting…, an update, an app's status) fades in, `--dur-enter`; the dot on Controls pops | a widget taken off, and the dot, fade where they stood | what stands left of it slides over (`bandSlide.ts`), only as the answer to a press |
| The top bar's menus: More…, the form that saves a layout, a saved layout renamed or deleted, an action moved in Customise actions | the rows fade in where they stand | a deleted layout fades where it stood | what is under them slides and the menu's ground follows (`useMoreRoom`, `useMakesRoom`, `useListMotion`) |
| Pictures in the top bar's buttons | the line of "2 panes" draws itself in and out; the ▾ beside a title turns over while its menu is open; an app's button whose press runs for a second shows a spinner, then a tick, in the icon's own box; a bookmark's star pops when it is saved | none | under reduced motion they swap or fade |
| Pills in the top bar | the fill eases in over `--dur-fast` and out over `--dur-layout`; a press scales by `--press-scale`; an app's progress line grows to its new length over `--dur-settle` | | the island and Voice share a pill, so a press there is a colour only |
| Activity card (island) | grows from the pill | shrinks back to it | |
| Toasts | rise in, their icon pops a beat later (not in one that asks for something), restack with FLIP, leave | fade out; one that its own Undo or the app took away fades where it stood | a stack that makes way for a message box or for what has the keyboard glides up, and back down when the way is free (`frame/toastLift.ts`); never one with a request, whose buttons are pressed where they are drawn |
| The inbox: what a row offers | the box to answer in, and the choices to snooze or mute, drop in where they open; "Replied" pops its tick where the buttons stood; the words for nothing left settle in once the last row has faded | a row brought back, unmuted or a question closed fades where it stood | the rows under it slide (`useRowMotion`, `layout`), also in Snoozed, Muted and Waiting on others; only as the answer to a press |
| The tabs over a narrow stage | the fill slides from the tab that had it to the chosen one (`frame/tabGlide.ts`) | a closed view's tab fades where it stood | the others slide |
| An app that stopped, or did not start | the card that says so fades in | Reload fades it off the app that starts again (`FrameSays` in `frame/AppFrame.tsx`) | |
| Recipes: a run | what the run gave settles in under the fields, a beat after they moved up; "Undo this run?" fades in where its button stood; a run opened in a list or a history drops in | none | the steps fold to one line and the fields slide up into the room, when the answer comes soon after the press (`useMakesRoom`) |
| Schedule: the line for other apps' dates (tasks due, focus, to-dos from Notes) | asked for in More, its items settle in | put away, they fade where they stood | the hours slide down for the line and back up |
| Sidebar sheet (narrow window, peek) | slides in from its edge | fades back toward it; scrim fades | the docked sidebar is in flow and does not exit |
| Sidebar width, rail | width transition | | a width set by a key or a double-click on the grip glides there from where the edge is (`stepSidebarWidth`, `--dur-layout`, Full only), a drag is 1:1; between the full sidebar and the rail the glide is the only motion |
| Rows of the sidebar, in every layout (tabs, chats, open apps, closed tabs, To do), the tiles over them, pinned layouts and widgets | settle in, after `--dur-fast` | a copy fades where the row or tile stood | the rest slide, and a row that changes group or order travels (`useRowsMotion`, `useTilesMotion` in `frame/sidebar/sidebarMotion.ts`). Only as the answer to a press: a tab a page opens by itself, or another window, moves nothing |
| Folds of the sidebar (groups, sections, "Earlier", an app's items, a tab's own tabs, "Show more") | what opens drops in under its heading | none | what stands under it slides (`useFoldsMotion`: one listener on the sidebar, so a new fold needs nothing). A widget at the foot opens upwards as one card |
| Another list in the sidebar (view, layout, workspace, tabs only) | settles, the small step | none | the light of Day, Groups, Tabs slides to the view that was picked (`useChoiceGlide`), and the workspace's name settles with its list |
| Menus of the sidebar whose row gives way to more ("More…", "Layout: Classic…") | the rows fade in where the row stood | none | `MenuRoom`; the rows under them slide down and the ground grows |
| The chip of the current tab | fades in from the edge the tab went over | fades back over it | pressing it scrolls the list there under the eye when it is within three heights; the keyboard is on the tab at once |
| Selected segment, current tab | indicator slides | | unchanged |
| A pane opening (split, open beside, another view in the slot) | settles from `--motion-settle`, fading in, its frame with it | none | not while the window starts |
| Mini's own window: a view that takes another's place (a switch, a close, another workspace), an empty column, an app that starts, the inbox panel, the lock screen | a view that takes a place, or the home page behind the last one closed, starts half there (`TAKE_OPACITY`), so no blank stage shows between the two; an empty column settles as a pane does; the inbox's other tab settles, the small step | the note over a starting app (its icon and spinner, now one piece) fades off the app's first picture; a row declined or dismissed in the inbox fades; the lock screen fades off the window in `--dur-slow`, with its fields emptied | rows left in the inbox slide, one marked read travels to Earlier (`useRowMotion`), only as the answer to a press. Locking is instant: it hides things |
| A pane the Agent opened by itself (`arrive: "glow"`) | settles as above, with a line of light sweeping over it from its outer edge to the divider, 1.7 s | the light goes out at the divider | see "The light"; nothing extra under reduced and off |
| Panes that only take another width (67/33, a key on a divider) | the divider glides over `--dur-layout` | | the grid's own tracks, so every app lays itself out at each step that is drawn; where that takes long only one or two are |
| Fill window (Mod+Shift+F) and back | every pane on screen settles around its centre | | the layout changes at once; nothing slides |
| Panes closing, swapping, a preset | the panes that changed place come a short way from where they were and settle | a closed pane, or one that moved to its own window, fades where it stood over `--dur-layout`, its app with it (`frame/paneLeave.ts`) | capped at 40 px. The frame of a closed view is kept for the length of that fade, inert and told that it is hidden; a native page is gone at once |
| A pane dropped from a drag | flies from the pointer to its place, losing its tilt, over `--dur-settle`, in the frame that draws its new place | the areas it could be let go on, and the words beside the pointer, fade | was 100 ms |
| The marks along a divider that is dragged | fade in as it is taken hold of | fade out as it is let go | the mark it rests on grows and says its share |
| The line of a restored session, a view docked under the top bar | none | fade where they stood | the panes come up into the room, or give it, by 40 px at most (`frame/RoomAbove.tsx`), also when the docked view folds |
| Full screen and back, on Windows and Linux | every pane on screen settles around its centre | | a Mac draws its own |
| A pane placed by a sidebar drop | comes in 14 px from its neighbour's side and settles; the seam flashes | | no overshoot |
| The workspace attaching to the launcher strip | settles around its centre | | was a sideways slide with an overshoot |
| Theme, light/dark, saved Look | whole-window cross-fade, `--dur-slow` | | replaces a hard cut |
| Checkbox | the tick pops in after the person ticks it | | boxes ticked on load do not move |
| Toggle, segmented | knob and indicator slide | | unchanged |
| Buttons, icon buttons | shrink to `--press-scale` on press | | rows, segments, tabs, boxes and switches change colour instead |
| "Try again", "Check again", Reload (the kit's buttons with the round arrow) | the arrow goes round once when it is pressed | | often nothing else shows that it was asked (`turn.ts`); still under reduced and off |
| Tooltip (icon-only controls) | fades in by opacity, `--dur-fast`, after 500 ms rest or at once on keyboard focus | none | no fade under reduced and off; the system `title` over a native page |
| Badges and counts | pop once when the number changes | | sidebar app badge, pinned-item badge, inbox badge, and on a sidebar row the dot, the count and a run that waits or stopped as they come. The number beside a sidebar heading rolls after a press |
| The count on a filter chip or beside a page's title | the digits that changed roll in | none | only after a press, never while typing |
| A skeleton that becomes the real thing (Notes, Recipes, Board, the Agent's chat, the Dashboard, the Portal, the shell's pages) | the content fades in where it stands, `--dur-enter` | none | only after a wait of 200 ms or more, never on a refresh (`Waiting`) |
| An error note in a form or a page (`ErrorNote`) | rises in 3 px, `--dur-enter` | none | as a Banner; reduced keeps the fade |
| A copy button (`IconSwapButton`: replies in the Terminal and the menu bar, the Agent's code, tables and commands) | the icon turns into a tick, and back after a moment | | |
| Drag and drop | existing lift, drop zones, settle | the areas a tab or a file can be let go on fade out | |
| A drag near the edge of a list (cards and columns on the Board, rows in Files, the hours in Schedule) | the list goes on, slowly where the edge begins | rests as soon as what is held leaves the edge | `edgeScroll` in `@mini/sdk/dragging`: WebKit does not do it by itself. It answers the hand, so it stays under reduced and off. Held over a folder in Files for a moment, the folder opens |
| First run | steps slide in the direction of travel, lines stagger | | unchanged |

## 6. Patterns looked at and what was done with them

The owner asked for a pass over the examples at motion.dev and the Motion account on X. What was taken is the idea in
each case; none of it needs the library (see § 8).

**Taken**

| Pattern (motion.dev) | Where it went | Why |
| --- | --- | --- |
| Exit animations (`AnimatePresence`: dialogs, popovers, toasts) | `useExit` | Mini's overlays arrived with motion and left with a cut, so a closed dialog and a failed one looked the same. A short exit says "closed, on purpose". Done with a copy instead of holding the component mounted, so nothing waits on it. |
| Origin-aware popovers (Radix and Base UI examples) | `Popover` transform origin | A menu that grows from its button is tied to it; one that grows from its own corner after being flipped by the window edge is not. |
| Shared-element indicator (`layoutId` tabs, the "X tab bar" post) | already in `Segmented` and `Tabs` | Kept as it is. |
| Layout animation for reorder (`Reorder`, `layout`) | already in `useFlip` | Kept as it is. |
| Number and count changes (`AnimateNumber`, "characters remaining") | `useBump` | A badge that changes while the eye is elsewhere is easy to miss. One pop for a badge; a count in a control the person just used rolls (`RollingNumber`), and stays plain text at rest so it is announced as the number. |
| Press feedback (`whileTap` scale) | already in the kit's press scale | Kept. Controls that scale shrink to `.97` through one token; rows, segments, tabs, checkboxes, radios and switches change colour instead, so small labels and sliding indicators stay put. Sharpness of 13 px labels while pressed is checked in the desktop app. |
| Theme switch as one transition (View Transitions examples) | `crossfade()` | Changing theme repainted the window in one frame, which reads as a flash, worst from dark to light. A 240 ms cross-fade reads as "the same window, restyled". |
| Checkbox tick (Forms examples) | `mini-tick` | Confirms the press at the point of the press. Opacity and scale on an 11 px glyph. |

**Left out**

| Pattern | Why not |
| --- | --- |
| A runtime animation library | Everything above is CSS, WAAPI and View Transitions: about 7.5 kB minified, 3.5 kB gzipped, of Mini's own code across the kit and the shell. Springs with real physics, gesture velocity and layout projection are what a library buys, and none of the chosen patterns needs them. |
| Page transitions (curtains, blinds, iris, slides between routes) | They sit between the person and the page they asked for. Mini's pages open at once. |
| Text effects (split text, scramble, typewriter, per-character stagger) | Moving text that is being read is the opposite of the rule in § 1. |
| Shaders, motion blur, lens blur, flares (Motion FX posts) | Decoration, and expensive on a window that may hold several live apps. |
| Blur on enter and exit (`filter: blur`) | Not transform or opacity: it repaints on every frame. |
| Height `auto` accordions | Animates layout. A fold takes its full height at once and what it pushed slides from where it stood (`unfold.ts`), which reads the same without animating `height`. |
| Scroll-linked and parallax effects | Nothing in Mini needs to be explained by scroll position. |
| Staggered search results, animated result reordering | Results change on every key press; moving them moves text the person is reading and makes the list feel slow. |
| A gliding selection highlight in lists | The sidebar can hold 60 rows of mixed height in groups that open and close; a highlight that travels across them draws the eye to the journey, not the destination, and the row's own colour change is already immediate. |
| Hold to confirm, swipe actions with springs, confetti, ripples | Gestures and rewards Mini does not have. |
| A slide or curtain when a page opens (Library, Themes, Settings, Requests) | The page is what the person asked for; anything in front of it is a wait. The pane it opens in settles (see "Settling"), which holds nothing back. |
| Rolling digits for a count that changes by itself | The eye is elsewhere then. A count rolls only as the answer to a press (see "A value that changed" in section 4). |
| Skeleton shimmer handover as a view transition | Mini's loading states are short and already cross-fade; a named view transition per card costs a snapshot each. |

## 7. Frames and theme packs

Motion is the same in every theme unless a frame has a reason to differ. A frame tunes it by setting motion tokens,
scoped to its mark, in the "frames" block at the end of `ui/shell/src/motion.css`, never by writing new keyframes for a
kit surface. Because exits, the tick, the count pop and the cross-fade all read tokens, one rule retunes all of them.

One frame differs today. **Poster** is flat print: blocks of colour with hard edges, nothing that grows or drifts. Its
surfaces fade in and fade out with no scale and no travel:

```css
:root[data-frame="poster"] { --motion-pop: 1; --motion-shift: 0px; }
:root[data-frame="poster"] :is(.mini-dialog, .mini-menu, .qs) { animation-name: mini-fade; }
```

Looked at and left alone: a springier arrival for Pearl and Matte, whose mocks use an overshooting curve. At the
shipped durations the overshoot of `--ease-pop` on a `.97` scale is under a pixel, so it would only show with longer
durations, and that is the open duration question (§ 3), not a frame's to settle on its own.

**Colour changes are instant in every frame.** A frame's hover, press and selected colours (`color`, `background`,
`border-color`, `fill`, `stroke`) use `--t-swap`, which is `0ms`, so a control answers the pointer on the frame it
arrives. Fading them over .14 to .2 s made the frames feel a beat behind. Entrance, spring and layout motion, and the
slower whole-shell swaps at .3 s and up, keep their time. `frames/frameHover.test.ts` fails on a quick colour fade.
`pnpm lint:style` counts every other time literal in a `transition` or `animation` (its `duration` rule) against a
baseline, so the count only falls; the way down is a `--dur-*` or `--t-*` token.

A theme file (`theme.json`) carries colours and a radius only; it cannot carry motion. A pack someone writes gets
Mini's motion as it is.

## 8. Adding motion

1. Say what it explains (§ 1). If the answer is "it looks nice", leave it out.
2. Use a building block (§ 4) and tokens (§ 3). Transform and opacity only. For content that was replaced or a surface
   that changed size, the answer is settling around the centre, not a slide from a side.
3. Write the reduced form next to it, and check off (it should need nothing: the 1 ms rule covers it).
4. Put the rule in `motion.css` (kit for kit components, shell for the shell), not beside the styles that draw the thing.
5. Check that the element ends in its final state when the animation is interrupted and when the window is hidden.
6. Look at it. The motion lab (`ui/shell/lab/motion/index.html?theme=dark&motion=reduced`, served by `pnpm dev` in
   `ui/shell`) shows the kit surfaces with no host. To see an animation frame by frame, pause it and step it:
   `document.getAnimations().forEach(a => { a.pause(); a.currentTime = 0.5 * a.effect.getComputedTiming().duration; })`.
7. Add a test: the element ends where it should, and nothing is left behind with motion off (`exit.test.tsx`,
   `bump.test.tsx`, `crossfade.test.ts` are the models).
