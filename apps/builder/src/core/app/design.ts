// How Builder designs an app (docs/design/builder-app-kit.md, "The newer look"): what the planner decides about the look before any
// code, what the writer is told about hierarchy, rows, colour, states and motion, and the look that code chose, said in words.
//
// The planner only picks words from the tables in look.ts, and code writes every value from them, so a plan can give each app a
// look of its own and still never a colour that cannot be read. What an app does and keeps is prompt.ts's; this is only how it looks.
// Pure: text only.
import { isHex, type Style } from "./look";

/** In the planner's prompt, before its output format. */
export const PLAN_DESIGN_TEXT = `DESIGN THE LOOK BEFORE THE WORDS
Mini's kit gives every app the same tidy parts. What makes this one look made for its subject is your choice here.
1. Picture the thing in real life: a recipe card, a departures board, a gym whiteboard, a ledger, an oven dial. Take one element from it as the signature: something drawn from the app's own data that no other app would have (a ring that empties as the time runs, a strip of the week with the trained days filled, a wall of index cards, a spine of ticket numbers). One is enough, and it shows real values. Never decoration alone.
2. Decide what somebody sees first from across the room. It is a value or an object, not a form. Adding and changing happen in a dialog, so the first screen is full of content.
3. Write the STYLE line, one word for each part, each chosen for this subject. When the person or their house style names one, that wins.
- Accent: a #rrggbb from the subject itself (tomato #c8442b, pine #2f6b4f, plum #7a3b69, petrol #1f6f78, ochre #a86a12, ink #2b3a67, slate #475569). Plain blue is for an app with nothing of its own. Code fits it to light and dark, so choose for character.
- Size: compact for long lists read at work, else regular.
- Face, for headings and large numbers: sans for work tools, book for reading, food, culture and letters, rounded for home, habits and children, mono for times, logs, codes and measurements, strong for sport, events and one big number.
- Ground: plain for dense work tools, tint for most apps, paper for reading, food and notes, band for a small tool or tracker whose header should carry its colour.
- Shape: crisp for money, records and engineering, soft for most, round for playful or personal.
Do not fall back on the same answer: two apps about different things should not share a line. Examples:
recipe box: list-detail #b4451f regular book paper soft
interval timer: focus #c8302b regular strong band round
kanban for a studio: board #5b3fa8 regular sans tint soft
invoice ledger: dashboard #1f5c4a compact mono plain crisp
habit tracker: focus #2f7d5b regular rounded tint round
4. Write LOOK in plain words: what is largest, the signature and the data it is drawn from, what sits in a card and what lies open on the page, which states get which colour (good, warn or bad), and the one moment that moves. No names of colours, fonts or sizes there.`;

/** The STYLE and LOOK lines of the planner's output format. */
export const PLAN_STYLE_FORMAT = "STYLE: <focus|list-detail|board|dashboard|canvas> <#rrggbb|blue|teal|rust|red> <regular|compact> <sans|book|rounded|mono|strong> <plain|tint|paper|band> <soft|crisp|round>";
export const PLAN_LOOK_FORMAT = "LOOK: <two or three plain sentences: what is seen first, the signature element and what it is drawn from, what each state's colour means, the one moment that moves>";

/** In the writer's prompt, after THE PAGE. */
export const BUILD_DESIGN_TEXT = `DESIGN
Make it look designed for its subject, not like a filled-in template. LOOK in the brief says what is seen first and names one signature element: build that well, from the app's own data, as inline SVG or CSS, and keep everything around it quiet.
- Rank: one thing on a screen is largest (.result.big, or the signature), the next level is headings and key figures, the rest is body text. At most five text sizes. A label is small, its value is large.
- Content first: values, pictures and lists open the page. Forms are in a dialog, settings behind More. At 1280px the first screen is well filled and nothing is stretched to fill it; at 390px it is one column, buttons wrap under the title, and wide tables become rows.
- Boxes: a .panel is for a thing that stands apart. Never a panel in a panel, and not everything in one: key figures go in a .stat-row on the page, and the one lead thing may have .panel.lead-panel.
- Rows: a .mark-tile, or another small mark that says something; .two-line with the name over its details; on the far side one value or one .tag; one action, the rest in a menu. Numbers in a column line up with .digits.
- Colour has a job: the accent for the main action, the chosen item and the signature. data-tone="good", "warn" or "bad" on a .tag, .meter-bar, .mark-tile or .notice-bar for a state that means it, and data-tone="blue", "teal", "green", "amber", "rose" or "violet" for kinds, the same kind always in the same one. In your own CSS var(--tone-green) and the others work too. A colour never says something alone: the word is there.
- Space groups things: 4 to 8px inside a group, 12 to 16px between rows, 24px or more between parts. Align to one left edge. Center only a single focal thing or an empty state.
- States: while something loads, three .wait-row lines where it will be; a button that waits has aria-busy="true" and keeps its width; an error is a sentence beside what failed, with a way to go on; success shows in the thing itself, not as a message about it; opened for the first time, the examples make the screen look in use. Hover, focus and pressed are in the kit: give your own pressable parts the same.
- Motion: one moment that matters, such as the ring moving or a total settling, 150 to 400ms on opacity and transform. Set data-new on a row only when the person has just added it, never on every redraw. Mini stops it all for people who want no motion, so nothing may depend on it.
- Leave out: gradients behind text, glass, glow, words all in capitals, a row of equal boxes each with an icon and a number, a tagline under every heading, and lines that explain what the screen already shows.`;

const FACES = { sans: "plain headings", book: "bookish headings", rounded: "round headings", mono: "typewriter figures and headings", strong: "very heavy headings and figures" } as const;
const GROUNDS = {
  plain: "a neutral page",
  tint: "a page lightly tinted with the accent and white cards",
  paper: "warm paper",
  band: "a full-width band of the accent behind the header, which the kit draws: keep the header to the title, one .sub line and the buttons, and use no .lead-panel under it",
} as const;
const SHAPES = { soft: "soft corners", crisp: "nearly square corners", round: "very round corners" } as const;

/** What code has set for this app, so what the writer draws itself goes with it. Empty for a look from before these. */
export function lookText(style: Style): string {
  if (!style.ground) return "";
  const colour = isHex(style.accent) ? `the accent ${style.accent} (always written as var(--accent))` : `a ${style.accent} accent`;
  return `Look, already set by Mini: ${colour}, ${FACES[style.display]}, ${GROUNDS[style.ground]}, ${SHAPES[style.shape ?? "soft"]}${style.density === "compact" ? ", tight spacing" : ""}. For corners of your own use var(--r-panel), var(--r-control) and var(--r-field).`;
}
