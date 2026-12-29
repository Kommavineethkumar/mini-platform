# The app kit (Builder)

A generated html app is one file, usually 20-35 KB (`SIZE_TARGET_TEXT` in `core/app/prompt.ts`). A good part of every
file used to be the same CSS: the colour variables for light and dark, the page, a card, buttons, inputs, the empty
state. The model re-wrote it in every app, and it left less room for what the app does.

## What it does

Mini now supplies that CSS. `apps/builder/src/core/app/kit.ts` holds one stylesheet (under 11 KB, which a test holds; it is put in the page by Mini and never written by the model), and both the
preview (`buildAppDoc`) and the installed page (`appPackage`) put it in the page as `<style data-mini-app-kit>`, after
Mini's own tokens and before the app's own `<style>`. The two documents get the same text, so an app looks the same in
Builder and in Mini.

The kit gives an app:

- **Colour variables:** `--page`, `--card`, `--border`, `--text`, `--muted`, `--accent`, `--accent-soft`, `--danger`,
  `--on-accent`. These are the names the prompt has always taught. `--muted`, `--accent`, `--danger` and `--on-accent`
  are Mini's own (tokens.css, and the shell's accent set on `<html>`), so the kit never declares them. The other five
  are mapped onto Mini's surfaces by the theme bridge (`sanitize.ts`); the kit declares the same names with the old
  palette, light and dark, for a page the bridge has not reached.
- **The page:** border-box sizing, body font, size and colours, `h1`, `h2` and `h3` sizes, no stray margins, and an 18px tick box that
  answers a press 5px around it (28px in all).
- **More variables:** `--surface-2`, `--border-strong`, `--faint`, `--accent-ink`, `--good`, `--warn`, the type
  variables (`--font-body`, `--font-display`, `--font-num`, `--size-base`, `--size-display`, `--display-weight`,
  `--display-track`), shape and motion (`--radius`, `--radius-lg`, `--shadow-1`, `--shadow-2`, `--ease`, `--dur`) and
  layout (`--page-max`, `--gap`). The kit's defaults reproduce the earlier layout and colours.
- **Classes:** `.page` (`.wide`), `.panel`, `.toolbar`, `.grow`, `.button` (`.primary`, `.danger`, `.icon`), `.label`,
  `.field`, `.list`, `.item`, `.sub`, `.tag`, `.empty`, `.dialog`, and for layout and type `.shell`, `.side`, `.main`,
  `.split`, `.grid`, `.stack`, `.cluster`, `.topbar`, `.display`, `.eyebrow`, `.lead`, `.digits`, `.stat`, `.tabs`,
  `.seg`, `.choice`, `.badge`, `.meter`, `.avatar`, `.keycap`, `.toast`, `.tile`, `.table`, `.switch`, `.search`,
  `.enter`, `.divider`. None is a class of Mini's own kit, so no rule of tokens.css reaches a generated app through them
  (a test checks). That is why the names are `.cluster`, `.topbar`, `.digits` and `.keycap`: tokens.css already styles
  `.row`, `.kbd`, `.num` and `.mini-tabs .bar`.
- **What the classes take care of:** a name in a list row (`.item > .button.grow`) starts at the row's left edge and wraps;
  the chosen row (`aria-current` or `aria-selected`) gets a neutral fill and nothing in it moves; an open `.dialog` spaces
  its heading, fields and buttons, is 520px wide with a `.form-grid` (two columns fit) and 760px with a `.data-table`,
  whose rows scroll while the buttons stay in sight; every `.lane` is as tall as the longest, so a card can be dropped
  anywhere beside another; a `textarea` with `rows="1"` is one line tall. The added base rules use `:where()`, so an app
  made with an earlier kit that has its own rule for the same thing keeps it.
- **The toast's mark is `data-shown`.** Apps are no longer told `data-open`, because they also put `data-open` on buttons of
  their own, and a press on Undo reached the handler for those. `data-open` still shows the toast of an app made before.
  While a toast is closed its buttons cannot be reached with Tab; its words stay, so a screen reader hears them change.
- **Two small rules for every app:** a `:focus-visible` ring and `[hidden]{display:none!important}`.

## The style

The model's whole say in how an app looks is one line of its plan: `STYLE: <layout> <accent> <density> <display>`,
for example `STYLE: list-detail teal regular sans`. Each word is checked against a fixed table in
`core/app/look.ts`; a missing or unknown word falls back to the default for its place (`focus blue regular sans`).
When the person named a layout, size or typeface, the planner picks the closest value. When they named a colour, it
writes that colour in the accent's place as one `#rrggbb`: the person's colour wins, as the planner's "keep what they
said" rule says, and code still writes every value.

- **layout** `focus | list-detail | board | dashboard | canvas`: the page column (760px for focus, 1040px for the
  others) and one page structure with every slot filled, which the build prompt shows under PAGE (`frameFor`).
- **accent** `blue | teal | rust | red`: the accent and the text on it, light and dark, each pair held to 4.5:1. Or
  the person's own `#rrggbb` (exactly six hex digits, nothing else is read): used as given in light and dark, with the
  text on it picked for contrast (`onAccent`). Quick style (Labs) on a new app writes its colour here too, since the
  element's text is rewritten on every sanitiser run.
- **density** `regular | compact`: spacing and control sizes. `regular` is the kit's own values.
- **display** `sans | book | rounded`: the heading face, from installed system fonts only.

Code writes the CSS from those tables (`styleCss`) into one `<style data-mini-style="...">` (`applyStyle`). The
sanitiser never trusts that element: it reads only the four words back (`readStyle`) and writes the element again, so
no model text reaches it. Every reader finds style elements and their attributes the same way, as a browser does
(`styleElements`, `attrsOf`), and the sanitiser skips only the element that is byte for byte the one code just wrote, so
no other spelling of the marker can keep model CSS out of its clean-up. A `<style data-mini-look>` block from the retired per-app look, if a model still writes one,
is removed, so the model never supplies a second set of colours. An edit keeps the app's style unless a large change's
plan picks another; an app made before styles has none and looks as it did: it gets the kit as it was before
styles (`LEGACY_*` in kit.ts), without the newer classes or the `[hidden]` rule.

A new app also gets small tested helpers its script may call instead of writing its own: `uid`, `load`, `save`,
`demo`, `real`, `days`, `ticks` (kit.ts `APP_HELPERS`). The sanitiser adds the ones the script calls and does not
declare, at the end of the script, so the app stays one file.

## The soft look

Every new app has the same calm look, made to go with the app icons Builder draws: a light page with the app's name as its title, white
cards, plain headings, and one colour in soft tones. What makes the icons soft is what the page takes from them:

| In an icon | In an app |
| --- | --- |
| One hue in a light, middle, strong and deep tone | `--accent-light`, `--accent-mid`, `--accent-strong`, `--accent-deep`, made from the one colour on the STYLE line (`softColours` in look.ts, in OKLCH, so no hue turns muddy) |
| Light from the top left | A faint light on the page, and the main button, row marks and bars go from a lighter tone to a stronger one |
| Big round corners | `--r-panel` 22px on cards, `--r-control` and `--r-field` 12px |
| Soft depth, no outlines | A faint edge and a wide shadow in the colour's deep tone, where a grey line would be |
| A few big solid shapes | Rings, strips and bars are thick, with round ends and no tick marks |

The STYLE line is `<layout> <colour> <regular|compact> <sans|book|rounded> soft`. The planner chooses the layout, the size and the
colour, from a short list by subject, and changes the typeface only when the person asks. Code writes every value and fits the colour to
light and dark, so text on it, and it on the page, can be read. `core/app/design.ts` holds what the planner and the writer are told.

The kit has parts for it: `.lead-panel` (a light fill for the one figure or picture the app is about), `.stat-row`, `.mark-tile`,
`.two-line`, `.meter-bar`, `.notice-bar`, `.wait-row`, `data-tone` in seven colours and three for a state (good, warn, bad) and
`data-new` for a row that was just added. Each has its light and dark colours, and each stops moving for people who want no motion.

**Which apps have it.** The kit is put into a page each time it opens, so a change to it reaches every app. The soft rules are therefore
only in the style element of an app whose STYLE line says `soft`; an app from before it keeps its look. For part of 28 December 2026 new
apps got a look each, with coloured bands, paper backgrounds and heavy or bookish titles. That was turned down as too loud. Those apps
carry the words `plain`, `tint`, `paper`, `band`, `crisp` or `round`, which now all read as `soft`.

**What twenty different apps showed.** A set of twenty requests (`tools/builder-eval`, `--set soft`: lists, forms, boards, charts, games and
tools) was built and looked at in light, dark and a narrow window. Rules that came from it, all in `kitLook.ts`: figures of one width only
where numbers stand under each other, since in words they make a hyphen and a colon as wide as a figure; every select has the kit's own
arrow (`SELECT_CSS`, also in the form blocks); a big number is small enough for an amount to stay on one line in half a page; a picker is as
wide as what is in it; in a narrow window the title goes to a second line before a button does, except beside a field; and no table or board
pushes the page sideways.

**Richer, and softer still.** The page has a tinted light from the top, `.lead-panel` runs from the app's colour to the hue beside it, a
card stands on a deep, wide shadow, rows and views have symbols, and rings, bars and columns are thick shapes in two tones of one hue.

## The frame

An app with several views says so in its markup, and `core/app/kitFrame.ts` does the rest. Nothing else changes, so an app from before
keeps its layout.

| Markup | What it becomes |
| --- | --- |
| `.view-tabs.side` | From 1000px wide the views stand down the side, each with its symbol and a `.count`. Under that they are along the top. Beside an open record only the symbols are left. |
| `.mark-tile.app-mark` | The app's own icon beside its name. Where Builder drew one, the page shows that drawing (`drawnUrl`); else the symbol the page names. |
| `.overview` | The first view as a grid that fills the window: a child takes a third, `.half`, `.two-thirds` or `.whole`, and the cards of a row are of one height. |

What Mini adds under a page (its jobs, records from other apps) stands under the cards, not under the side.

## Symbols

`data-icon="phone"` puts a symbol in front of a button, a view, a menu row, a tile or a heading. The drawings are Mini's own icons
(`core/app/kitIcons.ts`), put into a page as masks, so they take the colour of the words, and only the ones the page names. A name Mini
does not have shows nothing. The writer is given the list of names.

## Insights

`insights(div, table, { by, date, sum, format, records })` draws a whole view of totals (`core/app/insights.ts`): the last 7 days, 30 days, 3
months or all; each figure beside the stretch before it; how it went; a bar list for each field in `by`, where every bar opens its
records; and Print. The stretches end today and are as long as the one before, so a month that has only begun is never held against a
whole one.

## What the first prompt plans

People should not have to ask again for what an app of its kind plainly needs. So the plan has three to five views (an overview of what
needs attention, one for each main kind, insights), what happens at each step of the work, and what the app uses of Mini where it fits: a
reminder at a time, work at set hours, a line typed in the launcher, a tool for the Agent, a Home widget, printing. A plan may be up to
16,000 characters, since a shorter limit cut off its last part, the steps to try. The app still has to fit in one file.

## Calm motion

What a press did can be seen, in every made app and with no word of it in the app's own code (`core/app/calm.ts`):

| When | What moves |
| --- | --- |
| A dialog, a menu, a view or a record opens | It fades in, a few px from where it ends (130 to 200 ms) |
| A row is added, or Undo brings it back | It eases into its place and is lit in the app's colour for a moment; the rows around it glide |
| A row is saved | It is lit for a moment |
| Something is ticked off | The tick settles, and the row eases into the list it now belongs to |
| A row is removed | The others close the gap |
| A share that is done changes (`.meter-bar`, `shareBar`) | The bar goes on from where it was |

Made apps build every row again after each change, so the page is compared before and after a press by what the rows say. It leaves no
class, attribute or style behind. Nothing moves for a tab, a filter, a search or another open record, when more than three rows came at
once, on a page with over 250 rows, or for what changes without a press.

**Holding still.** `STILL_CSS` stops everything that moves in a made app when Mini's own Motion setting is Reduced or Off, or the computer
asks for less motion. Full in Mini wins over the computer. An app's own script that asks for `prefers-reduced-motion` hears the same
answer. The preview in Builder follows the setting too. Never add a second rule for this in the kit: one without Mini's setting is wrong.

## The design review

A new app that works is looked at once before it is handed over (`core/app/designReview.ts`). A model that takes text cannot see a picture,
so it gets a measured outline of the first screen: each line of text with its place, size and weight, the panels and drawings, and
where the content ends, at 1280 px and at 390 px. Faults that the numbers show by themselves are named first: five or more open
fields, nothing larger than the rest, panels in panels, a bare lower half, a narrow window that starts with buttons.

It may change how the app looks and nothing else. An edit is dropped, and the app stays as it was, when an id, a saved key, a function, an
event or a button is gone, when the app no longer runs or its worked example fails, or when the measured layout is worse than before.

## Blocks

The parts models most often get wrong by hand are supplied whole (`core/app/blocks.ts`): `fields` (an edit form drawn from the
app's own table declaration, with errors beside the field they name), `board` (lanes with counts; drag with a mouse, a Move menu
for touch and keyboard, `[` and `]` or Alt and an arrow on a card), `month` (a calendar with the week start of the person's
language, "2 more" on a full day, a list of days where there is little room; with `onMove`, drag to another day, and Alt and an
arrow for a day or a week), `chart` (bars, a line or shares of a total, on a round axis, each value
readable by pointer, arrow keys and screen reader), `picker` (a filter) and `undoToast`. The signatures are `HELPER_SIGNATURES`
in `look.ts`; the `board` and `dashboard` structures show where each goes.

`finder`, which searches, filters and sorts a table, also keeps what it shows under a name: [saved views](builder-app-views.md).
`fields`, and with it `editor`, also keeps what a new record can start from: [templates](builder-app-starts.md).

- **Where they are.** Not in the app's html. `preview.ts` `appPage` adds the ones the script calls after the script's own
  lines, for the preview, the smoke run and the installed page alike. So they cost none of the app's size, are never sent back
  to the model with a change, and an app gets the current ones each time it is published. All six with the pieces they share are
  about 40 KB in that page, one alone 3 to 14 KB. The prompts for a change and for the review say these functions are Mini's.
- **Drawing again** is calling again: the block redraws in place, and `miniKeep` puts the focus (by `data-k`) and the sideways
  scroll back. `fields` is the exception in meaning: a call starts the form again from its values, so an app calls it when the
  form opens.
- **Moving** is one thing in both (`miniDrag`, `miniMoved`). The block says where a record went and offers Undo, unless the app
  shows a toast of its own; Undo calls `onMove` again with the old value, or the function `onMove` gave back. An `onMove` that gives back `false` refused the move, and says why
  itself. Ctrl or Cmd and Z
  presses the Undo that is showing. Several key presses in a row are one move. `month` works out the new values itself: a
  time of day stays, and an `end` moves along. While something is held over the calendar's arrows, the month turns.
- **List, board and calendar** (`core/app/ways.ts`, `recordViews`) are one list shown three ways, not three screens. An app calls
  it after drawing its own list, with the records its finder let through; the block hides that list while a board or the calendar
  is up. Which ways there are comes from the table when the app does not say: a choice named like a stage or a status makes the
  board, the date that matters (due, starts, when; never a birthday or a day something was made) makes the calendar. With one way
  left no switch shows. The one a person picked is kept under `app:way:<table>`. What has no date is named above the calendar and
  opens from there, and when nothing falls in the month a button goes to the nearest one that has something. `mini.can` decides
  who can move and who can add. An `end` goes along by itself where the date is a start (`startsOn` and `endsOn`).
- **Text** from records goes in through `textContent` and attributes only. No block calls `mini` in a way that asks for anything:
  `fields` reads linked records and keeps a chosen file, which the declared table already allows.
- **Style.** Kit classes first. The few rules a block needs of its own (`mk-…`) are put in once, after the kit and before the
  app's styles, so an app can restyle them. The kit itself is at its size limit.
- **Names.** `board`, `month` and `chart` are also what apps call their variables. `core/app/scope.ts` reads where the script
  declares a name: the block is added when a call can reach it (`const month` inside another function is no clash), and never
  beside a declaration of the script's own that covers the whole script. A script it cannot read with certainty counts any
  declaration as one in the way.

The model is not given a list of the kit's classes. The build prompt says to use the PAGE structure and supplied
controls, to keep one style block for what is particular to this app, and to leave the base classes and colours as
they are; the classes it needs arrive in the PAGE markup for its layout. Tests hold the system prompt and every page
structure to classes and variables the kit has.

## Small windows and larger text

The kit ends with what a small window needs, and its text sizes follow Settings, General, Text size: see
[Made apps in a small window and with larger text](builder-room.md).

## Apps made before the kit

They carry their own full CSS and must look as they did. Three things keep that true:

1. The app's own `<style>` comes after the kit, so on a tie its rule wins.
2. A kit class the app has **its own rule for** (a selector that ends in that bare class: `.item`, `li.item`,
   `.list .item`) is left out of that app's kit whole, with the classes that only work on it. Two half-styles never mix.
   A second class or a state (`.item.done`, `.item:hover`) does not count, so a new app can extend a kit class.
3. The page rules (box-sizing, body, headings) are left out for an app that declares `--page` itself, which every app
   made before the kit does.

These two rules are only for apps made before styles. A new app (one with the style element) always gets the whole
kit: base rules first, the app's own rules after them, extending them. The prompt tells the model to use one style
block for what is particular to the app and to leave the base classes and colours as they are.

## Sizes

The numbers were changed together; the comment above `MIN_TOKENS` in `core/app/prompt.ts` has the sums. In short: a
new app's reply budget is 16,000 tokens (at most 22,000 for a large file being rewritten), the whole build prompt is
kept inside 24,000 tokens, and the prompts ask for less than 65 KB. The checks warn over 64 KB and treat
more than an app may hold as an error: 160 KB, or 96 KB with an AI model that takes in less than 100,000 tokens at once
(`prompt.ts` `sourceLimit`). A change to a file over 60 KB is told its size and what is left. The kit and the style
element are put in by Mini, so none of those bytes count against the app.

## Not done

- The kit is checked as text. No test renders an app in a real browser and compares pixels, light or dark.
- An app made before the kit that leaves a kit class name unstyled but uses it in its markup would pick up the kit's
  rule for it. That needs an app that used, say, `class="tag"` without styling it.
- The kit is inlined in every installed page (it is not served from `/shared/v1/`), so a later change to it reaches an
  installed app only when it is installed again. The same holds for the code that keeps, shares and shows its records. An app goes to
  Minis of other versions, and an older one has no such file to serve, so each app brings its own. Its package is deflated
  (`core/zip.ts`), which makes it about a third of what it holds. `node tools/performance/made-app-size.mjs` shows both sizes.

## Code

- `apps/builder/src/core/app/kit.ts`: the stylesheet, the class and variable tables, `appKitCss`, `appKitStyle`.
- `apps/builder/src/core/app/look.ts`: the STYLE line, its four tables, the page structures and the style element.
- `apps/builder/src/core/app/kitLook.ts`, `design.ts`, `designReview.ts`, `seen.ts`: the newer parts, what the models are told about design, the review and what it reads.
- `apps/builder/src/core/app/blocks.ts`, `scope.ts`: the blocks, and which names a script uses.
- `apps/builder/src/core/preview.ts`, `core/package.ts`: where it is put in the page.
- `apps/builder/src/core/app/prompt.ts`: the DESIGN BRIEF and the size sums.
- `apps/builder/test/app-kit.test.ts`, `app-look.test.ts`, `app-blocks.test.ts`, `app-scope.test.ts`; `test/fixtures/blocks-app.html`
  is one small app that uses all six blocks.
