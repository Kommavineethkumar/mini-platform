# Mini — Matte

A design direction for Mini, written in Open Design's nine-section `DESIGN.md` shape
(skill: `reference-design-contract`; craft rules: `anti-ai-slop`, `color`).
The evidence and the keep / change / do-not-copy record are in `design-contract.md`.

## 1. Visual Theme & Atmosphere

Mini is one piece of matte, moulded material. Nothing is drawn on it; things are
either pressed into it or raised out of it. The page you are reading is a single
raised sheet. Everything you navigate (apps, tabs, chats) lives on a darker layer
underneath, and you pull the sheet aside to reach it. One bar floats over the sheet
and holds every control and the one place you type.

Five marks carry meaning, and each means one thing everywhere:

| Mark | Means | Where |
| --- | --- | --- |
| Raised surface | You can press it | Keys, the bar, the current row, your own messages |
| Inset well | It holds something you type or read | The address / message field, plans, code, lists on a page |
| The one blue | You are here | The current app. Also the step the Agent is on. Nothing else. |
| Dashed line | A seam between separate parts | Between key groups, between split panes, between plan steps, between days |
| Dot grip | You can drag this | The bar (top or bottom), the split seam, the sheet's left edge |

## 2. Color

Neutrals carry about 95% of every screen. There is one accent and it is never decorative.

| Token | Dark | Light | Role |
| --- | --- | --- | --- |
| `--under` | `#131415` | `#dcdcd8` | The layer beneath the sheet |
| `--sheet` | `#1e1f21` | `#f2f2ef` | The raised sheet, the ground for content |
| `--raised` | `#2c2e30` | `#fdfdfc` | Keys, the bar, the current row |
| `--well` | `#17181a` | `#e7e7e3` | Inset wells |
| `--ink` | `#f3f3f1` | `#1a1b1d` | Primary text and icons |
| `--ink-2` | `#a6a8ab` | `#45474a` | Secondary text |
| `--ink-3` | `#8a8c90` | `#5c5e62` | Labels, times, placeholders (at least 4.5:1 on every surface it sits on) |
| `--lit` | `#0a93f5` | `#0a84e6` | The one blue |

Rules: no pure black, no pure white ground, no gradients as decoration, no glow.
Depth comes from a 1px top highlight and a soft shadow, never from a lighter fill.
Site tiles are monochrome two-letter marks so that page content never competes with the blue.
The accent appears at most twice on a screen: the current app, and the step in progress.

## 3. Typography

- Family: Google Sans (the product's own face) for everything; Google Sans Code for code,
  shortcuts and site tiles; a system book serif only inside long-form page content.
- Scale: 40 / 22 / 16 / 15 / 13.5 / 12.5. Page titles 40px weight 500, tracking -0.025em.
- Key labels and row titles are weight 500. Body is 400 at 1.65 line height, 64ch maximum.
- Sentence case everywhere. No all-caps labels, no letter-spaced eyebrows.

## 4. Spacing

Base unit 4px. Keys are 44px in the strip and 48px in the bar (both above the 44px
touch minimum). Gaps between keys are 2px in the bar, 8px in the strip. The sheet sits
8px inside the window. Page content has a 40px gutter and a 720px measure.

## 5. Layout & Composition

- The under-layer: a 60px strip that always shows (six apps, search, profile) and a
  268px list beside it (tabs, bookmarks, chats, or the current app's items).
- The sheet: covers the list. Hover the strip to slide the sheet aside without
  reflowing it; drag its left edge or press Ctrl/Cmd+B to keep the list open, which
  narrows the sheet instead.
- The bar: 64px tall pill, centred, bottom by default. Left to right: a dark tray with
  the grip, the current app's keys, a dashed seam, the well.
- Split: a second pane to the right of a dashed seam with a grip. The bar and the blue
  follow whichever pane has focus; the other pane dims.
- When a page scrolls down the bar rests: its keys fold away and only the well stays.
  Scrolling up, pointing at it or focusing it brings the keys back.

## 6. Components

- Key: icon only, 1.7px round-capped line icons on a 24px grid, no fill at rest, a faint
  raised tint on hover, scale 0.93 on press. Every key has a label on hover and for screen readers.
- Lit key: a 44px squircle (14px radius) in `--lit` that slides between apps. The keys stay still; the light moves.
- Well: pill, 48px, 1.5px inner rim and an inner shadow. In Browser it shows the page title
  and site until focused, then the address. In Agent it is the message field with a send key
  that turns into stop while the Agent works.
- Row: 46px, two lines (title, then where or what state). The current row is raised.
- Plan: a well with steps joined by a dashed line. Done is a filled grey mark, the step in
  progress is the blue, next is an empty ring.
- Menu and search-everything: raised surfaces with the same radius family (22px / 28px).
- Radii: 14 / 16 keys, 22 cards, 26 sheet, full pills for the bar and wells.

## 7. Motion

One spring (`cubic-bezier(.3,1.35,.5,1)`, 450 to 550ms) for things that move in space:
the sheet, the lit key, the bar docking. One ease (`cubic-bezier(.2,.8,.2,1)`, 150 to 450ms)
for things that appear. Presses respond within 120ms. Nothing loops except the mark for
work in progress. With reduced motion every transition becomes instant.

## 8. Voice

Plain words, sentence case, said once. Labels name the thing ("New tab", "Back",
"Message the Agent"). The Agent's status says what it is doing ("Working · step 3 of 4").
A stub in the mock says so in a short line instead of pretending.

## 9. Anti-patterns

- A second accent colour, or the blue used for decoration, links, badges or focus-less hover.
- Glows, glass blur, purple or multi-stop gradients, coloured shadows.
- Borders drawn as lines where a level change (raised or inset) would do.
- Solid divider lines: a seam is dashed or it is not there.
- A grip on something that cannot be dragged, or a raised surface that cannot be pressed.
- Emoji as icons, all-caps eyebrows, filler copy, invented numbers.
