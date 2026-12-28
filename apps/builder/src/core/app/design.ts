// How Builder designs an app (docs/design/builder-app-kit.md, "The soft look"): what the planner decides about the look before any
// code, what the writer is told about hierarchy, rows, colour, states and motion, and the look that code chose, said in words.
//
// The planner only picks a layout, a colour and a size, and code writes every value from them (look.ts), so every app has the same
// soft look in a colour of its own, and never one that cannot be read. What an app does and keeps is prompt.ts's; this is only how it looks.
// Pure: text only.
import type { Style } from "./look";

/** In the planner's prompt, before its output format. */
export const PLAN_DESIGN_TEXT = `DESIGN THE LOOK BEFORE THE WORDS
Every app in Mini has the same calm, soft look, made to go with the app icons Mini draws: a light page, white cards with big round corners, plain headings, and one colour in soft tones, lit from the top left. Mini draws all of that itself. Yours to decide is what stands where and what the colour is.
1. Decide what somebody sees first. It is a value or an object, not a form. Adding and changing happen in a dialog, so the first screen is full of content. The title is the app's name.
2. Where the app has a number, a time or a share that matters, show it as one simple picture of that data: a ring that fills as the time runs, a strip of the week with the done days filled, a bar with what is left. Draw it like an icon: a few big round shapes in two or three tones. A list app often needs none. Never decoration alone, and never a copy of the real thing with its texture, frame or stitching.
3. Write the STYLE line. The colour is the one its icon would have, clear and friendly, from the subject: food coral #e2603f, plants, sport and health green #2f9e58, money teal #12948a, water and travel ocean #1a86b5, work and lists sky #2b7be9, time and study indigo #5b66e8, music and reading violet #7a5be0, people and gifts pink #d6568f, home and pets amber #c9820e, or one between them. Mini makes the soft tones from it, in light and dark. Compact is for long lists read at work, else regular.
4. Write LOOK in plain words: what is largest, the picture and the data it is drawn from, what sits in which card, which states get which colour (good, warn or bad), and the one moment that moves. No names of colours, fonts or sizes there.
When the person or their house style asks for another look, that wins.`;

/** The STYLE and LOOK lines of the planner's output format. */
export const PLAN_STYLE_FORMAT = "STYLE: <focus|list-detail|board|dashboard|canvas> <#rrggbb> <regular|compact>, then only where the person asked for another typeface: <book|rounded>";
export const PLAN_LOOK_FORMAT = "LOOK: <two or three plain sentences: what is seen first, the picture of the app's own data if it has one, what each state's colour means, the one moment that moves>";

/** In the writer's prompt, after THE PAGE. */
export const BUILD_DESIGN_TEXT = `DESIGN
Calm, soft and clear, as if the app and its icon were drawn by the same hand. The base classes already have the look: white cards, big round corners, soft shadows, one colour. Most of the design is using them well and adding little.
- The page: the app's name is the h1, with its main action across from it. Under it the content stands in .panel cards: a list in one and the chosen item in another, or the lead thing in one and its history in the next. Never a panel in a panel. .panel.lead-panel, a light fill of the colour, is for the one figure or picture the app is about: at most one on a screen, and most lists and boards have none. The title of a chosen item stands in a white card.
- Rank: one thing on a screen is largest (.result.big, or the picture LOOK names), then headings and key figures, then body text. At most five text sizes. A label is small, its value is large.
- Content first: values, pictures and lists open the page. Forms are in a dialog, settings behind More. At 1280px the first screen is well filled and nothing is stretched to fill it; at 390px it is one column, every select is wide enough to read, and wide tables become rows.
- Pictures of data, rings, strips and marks are drawn like Mini's icons, as inline SVG or CSS: a few big solid shapes, round ends (stroke-linecap="round") and round corners, thick rather than thin, no outlines, no tick marks and no texture. Their tones are var(--accent-light) for the track or the piece behind, var(--accent-mid) and var(--accent-strong) for the part that counts, and var(--accent-deep) for what is drawn or written on the light one. A fill may go from mid at the top left to strong.
- Rows: a .mark-tile with a small SVG or initials; .two-line with the name over its details; on the far side one value or one .tag; one action, the rest in a menu. Numbers in a column line up with .digits.
- Colour is gentle and has a job: the accent for the main action, the chosen item and the picture. data-tone="good", "warn" or "bad" on a .tag, .meter-bar, .mark-tile or .notice-bar for a state that means it, and data-tone="blue", "teal", "green", "amber", "rose" or "violet" for kinds, the same kind always in the same one. In your own CSS var(--tone-green) is for words and var(--tone-green-light) for the fill under them, and so on. A colour never says something alone: the word is there. Large areas stay white or light; nothing is filled with a dark or a strong colour but the main button.
- Space groups things: 4 to 8px inside a group, 12 to 16px between rows, 24px or more between parts. Align to one left edge. Center only a single focal thing or an empty state. Corners of your own are var(--r-panel), var(--r-control) or var(--r-field). A trough, lane or shadow of your own is a wash of the colour, color-mix(in srgb,var(--accent) 6%,transparent), never a grey one. Use space, not lines and frames, to set things apart.
- States: opened for the first time, the examples make the screen look in use. With no records: a heading for what will be here, one line, and one button that adds it. A search with no result says so, with Show all. While something loads, three .wait-row lines where it will be; a button that waits has aria-busy="true" and keeps its width. An error is a sentence beside what failed (e.message is written for the person) with Try again, and nothing goes on waiting. Success shows in the thing itself. Hover, focus and pressed are in the kit: give your own pressable parts the same.
- Motion is gentle: one moment that matters, such as the ring moving or a total settling, 150 to 400ms on opacity and transform. Set data-new on a row only when the person has just added it, never on every redraw. Mini stops it all for people who want no motion, so nothing may depend on it.
- Leave out: bands of colour across the page, coloured edges on cards, gradients behind text, glass, glow, words all in capitals, a row of equal boxes each with an icon and a number, a tagline under every heading, and lines that explain what the screen already shows.`;

const FACES = { sans: "plain headings", book: "bookish headings", rounded: "round headings" } as const;

/** What code has set for this app, so what the writer draws itself goes with it. Empty for a look from before these. */
export function lookText(style: Style): string {
  if (!style.soft) return "";
  return `Look, already set by Mini: the soft look in ${style.accent} (always written as var(--accent) and its tones), ${FACES[style.display]}${style.density === "compact" ? ", tight spacing" : ""}.`;
}
