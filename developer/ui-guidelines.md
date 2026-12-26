# UI guidelines

People should not be able to tell where Mini ends and your app begins. That does not take a designer; it takes using the same parts, the same colours, the same words and the same manners. This page covers the kit, the tokens, what "native feel" means in practice, motion, materials, windows and title bars, and accessibility.

## Use the kit

`@mini/kit` is Mini's own component library (Preact). Import it once for its styles, then use the parts:

```ts
import "@mini/kit";                        // tokens.css: colours, type, spacing, motion, light and dark
import { Button, Field, Section } from "@mini/kit";
```

Wrap your root in `class="mini-root"` (or rely on `body`) so text gets Mini's font, size and rendering. The SDK sets the `dark` class on `<html>` from the shell's theme, and every token follows it; you write no dark-mode code.

| Need | Use |
| --- | --- |
| Actions | `Button` (`kind`: none, `primary`, `ghost`, `danger`; `size`: `sm`, `lg`), `IconButton` (always give it a `label`) |
| Text entry | `Field`, `TextArea`, `Select`, `Toggle`, `Checkbox`, `Radio`, `Segmented`, `Tabs` |
| Layout | `Section`, `Card`, `PageHead`, `SubNav`, `SettingRow`, `KV`, `Table` |
| Status | `Pill`, `Badge`, `Spinner`, `Dot`, `StepsBar`, `Skeleton`, `ErrorNote`, `Empty` |
| Data | `Stat`, `Bars`, `HeatGrid`, `SegBar` |
| Data in rows | `DataTable` (sorts by its headings, chooses rows, turns pages, and has its own loading, empty and error states), `Table` |
| Numbers | `StatTiles` (two to six key numbers with a comparison and a small line), `Meter` (a goal, or a limit that warns), `ProgressLine` |
| Tags | `TagField` (chips in a field, a pasted list, the words in use) |
| While it loads | `WaitingRows` (rows, cards or text, and it says what is read) |
| People and things | `Avatar`, `Who`, `Tile`, `AppIcon`, `Icon` (names in `ui/kit/src/icons.ts`) |
| Overlays | `Dialog`, `Sheet`, `Popover`, `MenuItem`, `Toast`; they trap focus, close on Escape and hold the [occlusion](integrating.md#pop-ups-over-native-pages) |

What the text parts do by themselves, so an app adds nothing for it: a `TextArea` grows with what is typed and, with a `maxLength`, says
near the end how much room is left; a `Field` with `icon="search"` has the cross that empties it, and Escape empties it before it closes
the dialog around it (on a page an app may answer Escape itself); Ctrl+Enter (Command+Return on a Mac) in a text area presses the main button of its `Dialog` or `Sheet`; the + and - of
a `NumberField` go on while they are held; a `FilePicker` takes a file dropped on it. A place that takes drops itself around a `FilePicker`
is marked `data-own-drop`.

A small page from these parts:

```tsx file=examples/cap-tour/src/kit.tsx region=page
// A settings-style page built from kit parts: one Section, rows with a title, a hint and a control.
export function Preferences() {
  const [sound, setSound] = useState(true);
  const [name, setName] = useState("");
  return (
    <div class="mini-root" style={{ padding: 20, maxWidth: 420 }}>
      <Section title="Reminders" sub="When to nudge you">
        <SettingRow first title="Play a sound" sub="A short tick when a reminder is due" control={<Toggle on={sound} onChange={setSound} label="Play a sound" />} />
        <SettingRow title="Name" control={<Field value={name} onInput={setName} placeholder="Optional" />} />
      </Section>
    </div>
  );
}
```

The icon names, for `Icon`, `IconButton`, widgets and the launcher: `globe`, `agent`, `term`, `code`, `mic`, `grid`, `gear`, `plus`, `minus`, `x`, `left`, `right`, `down`, `up`, `sidebar`, `popout`, `more`, `doc`, `search`, `check`, `lay1`, `lay2`, `lay3`, `lay4`, `send`, `lock`, `shield`, `book`, `pin`, `clock`, `bookmark`, `window`, `cursor`, `link`, `pause`, `stop`, `play`, `user`, `users`, `org`, `note`, `box`, `download`, `upload`, `history`, `puzzle`, `eye`, `key`, `star`, `folder`, `file`, `branch`, `bell`, `filter`, `update`, `refresh`, `sync`, `trash`, `edit`, `copy`, `warn`, `danger`, `info`, `server`, `laptop`, `cloud`, `chart`, `mail`, `cal`, `speaker`, `mute`, `reader`, `pip`, `split`, `tag`, `db`, `cpu`, `map`, `flag`, `zap`, `pulse`, `layers`, `move`, `columns`, `list`, `kanban`, `logout`, `qr`, `wand`, `eyeoff`, `hand`, `keyboard`, `dock`, `sidepanel`, `beside`, `cloudoff`, `usercopy`, `sliders`, `rotate-left`, `rotate-right`, `sun`, `moon`, `sunmoon`, `image`, `present`, `chat`, `phone`, `mobile`, `tablet`, `hangup`, `voicemail`, `undo`, `redo`, `share`, `grip`, `print`, `fit`, `text`, `sign`, `bag`. A name written in your code that is not in this list is a type error; one that is only known while running (from data) draws a plain box.

Do not build your own buttons, switches or dialogs unless the kit really lacks the part. When it does, use its tokens so yours still fits.

## Tokens

Never write a colour or a font. Use the CSS variables from `tokens.css`, which change with the theme:

| Group | Tokens |
| --- | --- |
| Surfaces | `--ground` (your page), `--raised`, `--field`, `--side`, `--pop` (menus and dialogs) |
| Text | `--ink`, `--ink2`, `--muted`, `--faint` |
| Lines and states | `--hair`, `--hair2`, `--hair3`, `--sel`, `--hover`, `--press` |
| Meaning | `--accent`, `--agent` (orange: the AI is acting), `--progress`, `--ok`, `--danger`, `--private`, each with `-ink` and `-wash` versions |
| Type | `--font`, `--mono`; sizes `--fs-micro` 10.5, `--fs-meta` 11, `--fs-sm` 12, `--fs-body` 13, `--fs-title` 14, `--fs-lead` 15, `--fs-head` 20, each multiplied by `--text-scale` ([Touch, small screens and text size](#touch-small-screens-and-text-size)); `--field-fs` for what people type |
| Density | `--hit` 28, `--hit-sm` 24, `--hit-lg` 34, `--icon-hit` 26, `--row` 28, `--field-h` 30, `--menu-row` 24, `--seg-h` 24 under a mouse; 40 to 48 under a finger |
| Viewport | `--safe-top`, `--safe-right`, `--safe-bottom`, `--safe-left` (notch and home indicator), `--dvh` (1 % of the dynamic viewport), `--vvh` (the visible height), `--kb` (the on-screen keyboard), `--bottom-inset` (whatever covers the bottom edge) |
| Shape | `--r-xs` 4, `--r-sm` 6, `--r-md` 8, `--r-lg` 10, `--r-xl` 12 |
| Motion | `--dur-fast` 120 ms, `--dur-base` 150 ms, `--dur-layout` 280 ms, `--ease` |
| Focus | `--focus-ring`: the accent, solid. Draw it as `outline: 2px solid var(--focus-ring)` ([Accessibility](#accessibility)) |
| Materials | `--mat-thin`, `--mat-regular`, `--mat-chrome` (tints), each with a `-filter` (backdrop blur and saturate), and `--mat-rim` (the glass edge) ([Materials](#materials)) |

Helper classes: `.muted`, `.faint`, `.num` (tabular figures: use for any number that changes), `.mono`, `.cap` (small caps label), `.ell` (single-line ellipsis).

The body text is 13 px. Mini is dense on purpose; do not scale everything up yourself: the person does, with Settings › General › Text size, and the tokens follow. Use the system font, which the tokens already do, so macOS gets San Francisco, Windows gets Segoe UI and Linux gets the font chosen in the desktop's settings (Ubuntu Sans on Ubuntu, Adwaita Sans or Cantarell on GNOME, Noto Sans on KDE). Write `var(--font)` and `var(--mono)` for these, never a stack of your own: in WebKitGTK `system-ui`, `-apple-system` and `"Segoe UI"` are answered with a default sans, not the desktop's font, and `ui/kit/src/linux.css` holds the names that work, the Noto faces for Chinese, Japanese and Korean, and the colour emoji face. That file is also where Linux-only fixes to hairlines, scrollbars and the browser's own controls live.

## Native feel

* **Keyboard first.** Every control reachable by Tab, Enter and Space, Escape closes what opened, arrow keys move within a list. Show shortcuts in menus with `Kbd`. Do not trap focus outside dialogs. A toast's Undo is reached with Ctrl+Shift+, (⇧⌘, on a Mac; Settings › General › Shortcuts can move it) from the shell and from inside any app: the toast waits while the keyboard is on it, and its button, Escape or the same key puts the keyboard back. A `toast` you send gets this by itself, and so does a `ToastStack` of the app's own, so leave that key alone.
* **Grids of cards.** A grid is one Tab stop; the arrows move in two dimensions, Home and End go to the ends of a row (of the grid with Ctrl or ⌘). `useRovingGrid` from the kit does it from the cards' measured positions, so a grid that reflows still steps the way it looks: mark each card `data-grid-cell`, give its main button `data-grid-focus`, and give that button and the card's own controls `tabIndex={grid.tabIndex(i)}`. The card's main action is a real button (its title, stretched over the card with `::after`, as the Library's cards do); a `Card` with `onClick` and nothing focusable inside is a button by itself.
* **Rows that leave.** Deleting a row, putting a notice away or turning a button off takes the keyboard with it, and the next Tab starts from the top of the page. `useKeepFocus(ref)` from the kit, with `ref` on the list, moves focus to the same button of the next row, else of the one before, else to the nearest control left in the list. It leaves focus alone once the person has moved it. `Dialog`, `Sheet` and `Popover` already do this for the control they were opened from. Put the ref on an element that is there from the first render.
* **Real elements.** `<button>`, `<input>`, `<label>`. Not clickable `div`s.
* **Text selection and the cursor.** Text people may want to copy is selectable. Only controls get a pointer cursor.
* **Right-click and menus.** Use `mini.ui.contextMenu` for a context menu so it matches the system's; it is drawn by the shell and appears above everything.
* **Titles.** Set the pane title with `mini.ui.setTitle(title, subtitle?)`, and keep it current: it is what the person sees in the tab and in the Library.
* **Resizing.** Your view lives in panes of any size from a narrow sidebar panel (about 300 px) to a full page. No fixed widths larger than the narrowest slot you declared, and no horizontal scroll.
* **Loading.** Show the layout first and fill in with `Skeleton`. Never a blank page. For an action, what the control shows depends on how long the work has run, so a fast call does not flash and a slow one is not silent:

  | The work has run | Show |
  |---|---|
  | under 100 ms | Nothing new. Ignore a repeat press, but do not dim the control. |
  | up to 1 s | The control disabled. Nothing else. |
  | 1 to 3 s | Add a spinner in the control. |
  | over 3 s | Name the step in the label ("Installing…"). The button must not shrink. |

  When a refresh may be fast here and slow over the network, keep what is on screen and wait 200 ms before a spinner or skeleton replaces it. A first paint still shows the layout at once. The kit has the ladder as code: `BusyButton` draws it on a button, `usePending` gives the stage for your own control, `useDelayed` is the 200 ms wait, and `FEEDBACK_MS` holds the numbers. Do not pick your own thresholds.

  ```tsx
  import { BusyButton, Spinner, useDelayed } from "@mini/kit";

  // Give it `busy` and it follows the ladder; from 3 s the label becomes `busyLabel` without the button shrinking.
  <BusyButton kind="primary" busy={saving} busyLabel="Saving…" onClick={save}>Save</BusyButton>

  // A refresh: the rows stay, and the spinner joins the heading only if the reload takes more than 200 ms.
  const slow = useDelayed(reloading);
  <h2>Recent {slow && <Spinner />}</h2>
  ```
* **Empty.** Say what is missing and offer the next step:

```tsx file=examples/cap-tour/src/kit.tsx region=empty
// An empty state says what is missing and offers the next step.
export const NoItems = ({ onAdd }: { onAdd: () => void }) =>
  <Empty icon="plus" title="No items yet" sub="Add your first one to get started." action={<Button kind="primary" onClick={onAdd}>Add item</Button>} />;
```

* **Errors in plain words.** Show the host's message; it is already written for people. `ErrorNote` does this. Do not show codes, stack traces or "Something went wrong".
* **Destructive actions.** Ask once, name the thing and say what will be lost, with a danger button labelled with the verb:

```tsx file=examples/cap-tour/src/kit.tsx region=dialog
// Confirm before something that cannot be undone. Dialog traps focus, closes on Escape and, in the shell, holds
// the occlusion for you, so native pages do not cover it.
export function ConfirmDelete({ onDone }: { onDone: (deleted: boolean) => void }) {
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    try { await mini.call("captour.kv.v1", {}); onDone(true); } catch (e) { setError((e as Error).message); }
  }
  return (
    <Dialog title="Delete this list?" sub="Its 12 items go too. This cannot be undone." width={380} onClose={() => onDone(false)}
      footer={<><Button onClick={() => onDone(false)}>Cancel</Button><Button kind="danger" onClick={remove}>Delete list</Button></>}>
      <ErrorNote error={error} />
    </Dialog>
  );
}
```

* **Backing out is never destructive.** Cancel, Close, Dismiss, Not now, Back and Keep editing are plain or ghost, never `kind="danger"`, `tone="danger"` or a `danger` menu item. Danger is for the action that loses something. Discard is danger only when it throws away unsaved work. A verb with an object ("Cancel job", "Close and stop the app") is an action, not a back-out.

## Touch, small screens and text size

Mini runs under a mouse, a finger and a trackpad, on phones with a notch, and at the text size the person picked. The kit's tokens carry all three; your part reads them.

* **Targets from the density tokens.** Size a control with `--hit`, `--hit-sm`, `--icon-hit`, `--row` or `--menu-row`: 24 to 34 px under a mouse, 40 to 48 px under a finger. Keep a design size as the floor with `max()`, as the shell's sidebar rows do with `min-height: max(32px, var(--row))`. Never write a `(pointer: coarse)` query of your own: the tokens follow the media query and `html[data-pointer]` (written by the kit's `platform.ts`, and a host may set it), so the two always agree. A part whose shape changes under a finger keys off `:root[data-pointer="coarse"]`.
* **Text controls take `min-height`, never `height`.** Rows, buttons and menu items grow with their text instead of clipping it. A short label still gets a full target: the kit's buttons are at least as wide as they are tall.
* **Type from the tokens.** Every `--fs-*` size is a multiple of `--text-scale` (Settings › General › Text size: 90, 100, 115 or 130 %; 1 is the design size exactly). Off the scale, write `calc(12.5px * var(--text-scale))`, or `textPx(12.5)` from `@mini/kit` in an inline style. Only glyph-like counters in fixed-size badges keep a fixed size.
* **Fields.** Use the kit's `Field` and `.inp`, or `font-size: var(--field-fs)`: 16 px or more under a finger, where iOS zooms into a smaller field.
* **Safe areas.** The shell's page reaches under the notch and home indicator (`viewport-fit=cover`) and its chrome pads itself with `--safe-*`. Anything you pin to an edge of the window does the same: `padding-bottom: var(--safe-bottom)`.
* **Heights and the keyboard.** Size to the window with `calc(76 * var(--dvh))`, never `vh`, which phones measure with their toolbars hidden. Something that must stay above the on-screen keyboard leaves out `--bottom-inset` (the home indicator or the keyboard, whichever is taller), as the kit's dialogs, sheets and toasts and the shell's palette do; `--vvh` is the height left visible.
* **Hover is not a path.** A control shown on hover is also shown on focus, and shown always when `(hover: none)`.

```css
.my-row { min-height: max(32px, var(--row)); font-size: var(--fs-body); }
.my-panel { max-height: calc(100 * var(--dvh) - 24px - var(--safe-top) - var(--bottom-inset)); }
```

## Simple first

People open an app to do one thing. Show that thing clearly and keep the rest close by, not in the way.

* **One primary action per view.** Make it the only primary button. Two controls that do the same thing is a bug.
* **Small budgets.** About 6 controls in a toolbar, 5 tabs in a row, 10 rows in a menu or side list, 6 fields in a form. Put the rest in a "More" menu (`Popover` + `MenuItem` from an `IconButton` labelled "More") or under a "More options" `<details>`.
* **Show it when it applies.** Actions that need a selection appear with a selection; a filter or tab with nothing in it is hidden; optional form fields sit under "More details", opened when one already has a value.
* **Plain words in front.** No internal names, ids, JSON, setting keys or command syntax in labels. Put exact terms in a `title` or under "Technical details". Give icons words unless they are universal.
* **Empty views offer plain starters,** like "Summarise my notes", never commands.
* **One name, one place.** The same action reads the same in a button, a menu and a message, and is drawn once per screen.
* **Ask once.** No screen that only announces the next one, and no question with a single sensible answer. What sends, pays or deletes always stays in sight.
* **Moved, not removed.** Anything in a "More" menu keeps its shortcut and its command-bar entry, and a disclosure opens itself when what it hides needs attention.

## Words

* Sentence case everywhere: "Add item", not "Add Item".
* Buttons are verbs naming the result: "Delete list", "Save note", "Log water". Not "OK", "Yes" or "Submit".
* Titles say what it is, not what it does: "Daily goal (ml)".
* Short. If a sentence explains how to use a control, the control needs fixing.
* No exclamation marks, no emoji in the interface, no "Oops". Be calm and specific.
* Say "you" and "your" for the person's things; say what the app did in the past tense ("Saved 3 notes").
* Do not mention "AI" for its own sake; say what is happening ("Summarising your notes").

## Motion

Mini's motion is quick and quiet: 70 ms for hover and colour (`--dur-fast`), 100 ms for small state changes (`--dur-base`), 140 ms for things that move (`--dur-layout`: sheets, indicators, rows), 170 ms for an entrance (`--dur-enter`), and a slower 320 ms for a surface settling into place (`--dur-settle`). One easing family (`--ease`, and `--ease-settle` for settling). Nothing bounces except a small overshoot on a tick or a count.

* Animate **opacity and transform** only; do not animate width, height or top/left.
* Use the duration and easing tokens in CSS (`transition: opacity var(--dur-base) var(--ease)`).
* Do not animate what is not visible: stop loops when `visibility` is `false`.
* **Replaced content settles; it does not slide.** When the person switches a tab, a section or the item shown in a detail area, let the new content settle into place around its own centre: put `class="mini-settle-sm"` on a keyed element that mounts with the new content (`mini-settle` for a whole page), or call `useSettle(ref, key, SETTLE_SM)` from `@mini/kit` on an element that stays mounted (leave `SETTLE_SM` out for a whole page). Never on first paint, on a refresh, while the person types, or for anything that updates by itself. The kit handles reduced motion and off.
* **Reduced motion is a rule, not a feature.** When the person turns Reduce Motion on in Mini (or in the system), movement becomes a short fade and loops stop. The kit does this for its own parts. For yours:

```tsx file=examples/cap-tour/src/kit.tsx region=motion
// Your own animation: use the kit's tokens, and skip movement when the person asked for less.
export function slideIn(el: HTMLElement) {
  if (reducedMotion()) return;
  el.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 150, easing: "cubic-bezier(.2,.8,.2,1)" });
}
```

In CSS, wrap movement in `@media (prefers-reduced-motion: no-preference)`, or read `html[data-motion="reduced"]`.

## Materials

Glass is for things that float over content and only for them: menus, toasts, the palette, a card that drops from the top bar, a toolbar over a page. Pages, panes, lists and dialogs stay solid. There are three levels, all tokens, so they follow the theme:

| Level | For | Recipe |
| --- | --- | --- |
| Thin | Menus, toasts | `--mat-thin` with `--mat-thin-filter` |
| Regular | Palette, cards and sheets over the workspace | `--mat-regular` with `--mat-regular-filter` |
| Chrome | Toolbars over content (a reader's toolbar) | `--mat-chrome` with `--mat-chrome-filter` |

```css
.my-toolbar {
  background: var(--mat-chrome);
  -webkit-backdrop-filter: var(--mat-chrome-filter); backdrop-filter: var(--mat-chrome-filter);
  box-shadow: var(--mat-rim), var(--pop-shadow);
}
```

* Each tint is opaque enough that text keeps its contrast over any page: `--ink` on thin, `--muted` on regular and chrome reach 4.5:1 over a black or a white page (`ui/kit/src/tokens.test.ts` measures it). Do not lower the tint to show more of what is behind.
* You write no fallback. When the person reduces transparency (the system setting, or Mini's own `html[data-transparency="reduced"]`), asks for more contrast, uses forced colours, or the engine cannot blur, every material becomes its solid surface (`--pop`, `--sheet`, `--raised`) with no blur and no rim. `--float-bg` and `--blur`, the older names, follow too.
* Blur and saturate only. No SVG displacement filters (`filter: url(#…)`): they are costly to render, and WebKit, WebView2 and WebKitGTK draw them differently, for an effect few people notice.

## Windows and title bars

Mini keeps each platform's own window frame. You never draw window controls or a drag region in a view.

| Platform | Title bar | What the shell does |
| --- | --- | --- |
| macOS | Transparent, the content running under it. The traffic lights sit on the sidebar's first row (on a pop-out, in its slim bar) | Keeps that top-left corner free (`html.mini-macos`, `.shell.traffic`), draws the rest of the bar and makes it a drag region |
| Windows | Frameless (no native title bar). The content runs to the top edge | Draws the drag strip and the window menu (`windowDrag.ts`, `WindowMenu.tsx`: a right click on the bare bar, or Alt+Space) and the minimize, maximize or restore, and close buttons (`WindowCaption.tsx`, `windowCaption.css`). They sit in the window's top-right corner above every dialog, sheet and menu; the bar under them only leaves their room (`.win-room`). Edge resize and Alt+F4 stay with the OS. Snap Layouts on hover and native caption accessibility are not available |
| Linux | The window manager's, or the client-side one GTK draws | Nothing in the corner |

* **In your view:** do not set `-webkit-app-region`, draw close, minimise or maximise buttons, or leave room for them. Your frame starts below the shell's chrome on every platform, so the same layout works everywhere.
* **Text and lines on Windows:** the kit's `windows.css` gives your view Windows' own font cuts, weights and small sizes, whole-pixel hairlines on a 100 % display and a scrollbar that can be seen. Use the tokens (`--fs-*`, `--fw-*`, `--card-shadow`, `--pop-shadow`) and you get them; a literal `0 0 0 .5px` ring or `10.5px` stays soft there. Put `data-page-scroll` on your main scrolling column so it keeps room for the bar, and `data-own-reveal` round a password field that has its own "Show" control, so the browser's eye is not a second one.
* **In the shell:** any inset the width of the traffic lights is gated on macOS (`.shell.traffic`, set from `window.__MINI__.platform`, or `html.mini-macos`, set by the desktop before the first paint). `ui/shell/src/frame/titlebar.ui.test.ts` fails on an ungated one.
  An overlay of yours that reaches the window's top-right corner starts below the Windows buttons: use `max(…, var(--traffic-clear))` for its top edge, or `--win-cap-h` under `:root[data-win-caption]`.
* **In the desktop:** every shell window, main or pop-out, takes its title bar from `crates/mini-desktop/src/titlebar.rs`. macOS keeps its overlay traffic lights and Linux keeps its window manager's frame. Windows is the one frameless platform: `with_decorations(false)` there only, and the shell owns the caption buttons. The crate's tests check that the rule holds per platform. The menu bar is deferred; it will be designed separately.

## Accessibility

1. **Label everything.** Every control has a visible label or an `aria-label`; icon buttons always. Inputs have a `<label>`.
2. **Focus is visible.** The kit draws a 2 px ring in the accent itself (`--focus-ring`, never a tint) from `:focus-visible`. With the default accent it reaches 3:1 or more against `--ground`, `--side` and `--raised` in both themes (WCAG 1.4.11), and an accent too light or too dark for that is clamped to a lightness that does. For your own controls, use `outline: 2px solid var(--focus-ring)`; inside a list or a clipping box, `outline-offset: -2px`. Never write `outline: none` without a replacement, and never `box-shadow: var(--focus-ring)`: the token is a colour, not a shadow, so that line draws nothing. Forced colours (Windows contrast themes) remove shadows, which is why the kit turns every ring into a `Highlight` outline there.
3. **Contrast.** The tokens are chosen for readable contrast in both themes, so do not override them. Do not put `--faint` text on a `--ground` that matters; it is for hints. To check a colour of your own, `contrastRatio(fg, bg)` from `@mini/kit` gives the WCAG 2.x ratio (a translucent `fg` is painted over `bg` first): 4.5:1 for text, 3:1 for icons, rings and control edges.
4. **Not by colour alone.** Pair colour with text or an icon: a red dot also says "Failed".
5. **Roles and live regions.** Lists are lists, tables are tables. Announce changes that happen without focus (a saved confirmation) with `aria-live="polite"`.
6. **Targets.** Controls are at least 24 px under a mouse and 40 px under a finger; the density tokens give both ([Touch, small screens and text size](#touch-small-screens-and-text-size)). Do not make small targets closer than 4 px.
7. **Zoom and text size.** Use the type tokens, and `min-height` rather than a fixed height on anything that holds text, so 130 % text and 200 % zoom clip nothing.
8. **Test it.** Tab through your view with no mouse; switch to dark; turn on Reduce Motion; set Text size to Larger; then repeat in a narrow pane and with `html[data-pointer="coarse"]`.

## Checklist

* Uses `@mini/kit` and tokens only, no hard-coded colours or fonts.
* Works at 300 px and at full page, in light and dark, under a finger and at 130 % text.
* Everything reachable and operable by keyboard, with the kit's solid focus ring (or `outline: 2px solid var(--focus-ring)`) on every control.
* Glass only on floating layers, from the material tokens; no window controls or drag regions in the view.
* Loading, empty and error states exist; loading follows the duration ladder.
* Plain, short, sentence-case words; verbs on buttons.
* One primary action; toolbars, tabs and menus within the "Simple first" budgets, the rest behind "More".
* No timers or animation while hidden.
* Reduced motion respected.
