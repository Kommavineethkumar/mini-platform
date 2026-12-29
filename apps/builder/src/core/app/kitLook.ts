// The soft look of the app kit (docs/design/builder-app-kit.md, "The soft look"), in two parts.
//
// `LOOK_PARTS_CSS` are parts any new app may use: a row of figures, a bar, a lead panel, a tile for a row's mark, a notice, a
// waiting row, a busy button and colours by meaning (`data-tone`). Their names are unusual on purpose, so an app made before them
// that has a class of its own keeps it.
//
// `LOOK_CSS` draws the kit's own classes the way Mini's app icons are drawn: one colour in light tones, lit from the top left, big
// round corners, and soft shadows in the colour itself where a grey line would be. Only an app whose style is `soft` (look.ts) gets
// it, so nothing made before it changes. All motion is opacity and transform, and `STILL_CSS` (calm.ts) stops it.
// Pure: no DOM, no Preact.

import { OPEN_CSS } from "./calm";

/** Colours by meaning and by kind, for `data-tone`. test/app-look.test.ts holds each to 4.5:1 as text on every page and card, and on its own fill. */
export const TONES = {
  blue: ["#1f52c9", "#8ab2ff"],
  teal: ["#0b6b64", "#4fd1bf"],
  green: ["#236232", "#7fd492"],
  amber: ["#855000", "#f0b357"],
  red: ["#b3202a", "#ff9494"],
  rose: ["#a8215a", "#ff9dbd"],
  violet: ["#6539c9", "#c0a4ff"],
} as const satisfies Record<string, readonly [light: string, dark: string]>; // style-ok: colours for the generated app, not Mini
export type Tone = keyof typeof TONES;
/** What each word of meaning is drawn in. */
export const TONE_WORDS = { good: "green", warn: "amber", bad: "red" } as const satisfies Record<string, Tone>;

/** The light fill of each, for the soft look, as an icon's lightest tone. test/app-design.test.ts holds the words on it to 4.5:1. */
export const TONE_LIGHTS = {
  blue: ["#cfe0ff", "#28375c"],
  teal: ["#bff0e7", "#1c4640"],
  green: ["#c8f0d0", "#23452b"],
  amber: ["#ffe3ad", "#4d3a19"],
  red: ["#ffd5d2", "#542c30"],
  rose: ["#ffd3e2", "#532b3c"],
  violet: ["#e1d6ff", "#3d3260"],
} as const satisfies Record<Tone, readonly [light: string, dark: string]>; // style-ok: colours for the generated app, not Mini

/** The middle of each, for bars: brighter than the words, softer than a warning light. */
const TONE_MIDS = { blue: "#5b8def", teal: "#2fb5a4", green: "#4fb868", amber: "#eba33f", red: "#ee6f69", rose: "#e96f9e", violet: "#9476ea" } as const satisfies Record<Tone, string>; // style-ok: colours for the generated app, not Mini

const names = Object.keys(TONES) as Tone[];
const values = (at: 0 | 1) => names.map((n) => `--tone-${n}:${TONES[n][at]};--tone-${n}-light:${TONE_LIGHTS[n][at]}${at ? "" : `;--tone-${n}-mid:${TONE_MIDS[n]}`}`).join(";");
export const TONE_VARS_CSS: readonly string[] = [
  `:root{${values(0)}}`,
  `@media (prefers-color-scheme:dark){:root:not(.light){${values(1)}}}`,
  `:root.dark,:root[data-theme="dark"]{${values(1)}}`,
];

/** How strong the soft fill of a tone is. */
export const TONE_SOFT = 12;
const soft = `color-mix(in srgb,var(--tone,var(--accent)) ${TONE_SOFT}%,transparent)`;

export const LOOK_PARTS_CSS: readonly string[] = [
  ...names.map((n) => `[data-tone="${n}"]{--tone:var(--tone-${n});--tone-light:var(--tone-${n}-light);--tone-mid:var(--tone-${n}-mid)}`),
  ...Object.entries(TONE_WORDS).map(([word, n]) => `[data-tone="${word}"]{--tone:var(--tone-${n});--tone-light:var(--tone-${n}-light);--tone-mid:var(--tone-${n}-mid)}`),
  `.tag[data-tone]{background:${soft};color:var(--tone,var(--accent))}`,
  // A row of figures: no boxes, only a line between them.
  ".stat-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:16px 0}",
  ".stat-row>*{display:grid;align-content:start;gap:2px;min-width:0;padding-inline:16px;border-inline-start:1px solid var(--border)}",
  ".stat-row>:first-child{padding-inline-start:0;border-inline-start:0}",
  ".stat-row strong{font-size:24px;line-height:1.15;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}",
  // `--v` is the share that is done, from 0 to 1.
  `.meter-bar{height:8px;min-width:48px;border-radius:999px;overflow:hidden;background:${soft}}`,
  '.meter-bar::before{content:"";display:block;height:100%;border-radius:inherit;background:var(--tone,var(--accent));transform:scaleX(clamp(0,var(--v,0),1));transform-origin:left;transition:transform 400ms cubic-bezier(.2,.8,.2,1)}',
  ".meter-bar:dir(rtl)::before{transform-origin:right}",
  `.mark-tile{display:grid;place-items:center;flex:none;width:36px;height:36px;border-radius:min(var(--r-field,10px),12px);background:${soft};color:var(--tone,var(--accent));font-size:13px;font-weight:650;line-height:1}`,
  ".mark-tile>svg{width:20px;height:20px}",
  ".two-line{display:grid;gap:1px;flex:1 1 160px;min-width:0;overflow-wrap:anywhere;text-align:start}",
  ".two-line>strong{font-weight:600}",
  // The one large fill of a screen: the app's lightest tone, with its deep one for the words.
  ".panel.lead-panel{border-color:transparent;background:linear-gradient(145deg,color-mix(in srgb,var(--accent-light,var(--accent-soft)) 20%,var(--card)),color-mix(in srgb,var(--accent-light,var(--accent-soft)) 58%,var(--card)))}",
  ".lead-panel :is(h2,.sub,.label,.result>strong){color:var(--accent-deep,var(--text))}",
  ".lead-panel .meter-bar{background:var(--card)}",
  ".lead-panel .tag:not([data-tone]){background:var(--card)}",
  ".lead-panel .stat-row>*{border-color:color-mix(in srgb,var(--accent-deep,var(--text)) 18%,transparent)}",
  `.notice-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:10px 14px;border-radius:var(--r-field,10px);background:${soft};color:var(--text)}`,
  ".notice-bar>svg{flex:none;width:18px;height:18px;color:var(--tone,var(--accent))}",
  ".wait-row{height:14px;margin-block:14px;border-radius:7px;background:color-mix(in srgb,var(--text) 9%,transparent);animation:kit-wait 1.2s ease-in-out infinite alternate}",
  ".wait-row:nth-child(2n){width:72%}",
  ".wait-row:nth-child(3n){width:86%}",
  '.button[aria-busy="true"]{pointer-events:none}',
  '.button[aria-busy="true"]::before{content:"";width:14px;height:14px;border:2px solid currentColor;border-inline-end-color:transparent;border-radius:50%;animation:kit-turn 700ms linear infinite}',
  ...OPEN_CSS,
  "[data-new]{animation:kit-new 360ms cubic-bezier(.2,.8,.2,1)}",
  "@keyframes kit-wait{from{opacity:1}to{opacity:.45}}",
  "@keyframes kit-turn{to{transform:rotate(1turn)}}",
  "@keyframes kit-new{from{opacity:.2;transform:translateY(-6px)}}",
];

/** What the prompt says of each of them (kit.ts `APP_KIT_CLASSES`). */
export const LOOK_CLASSES: ReadonlyArray<readonly [name: string, use: string]> = [
  ["lead-panel", "with .panel: a light fill in the app's colour, for the one thing the app is about"],
  ["stat-row", "2 to 4 key figures side by side without boxes; each child <div> holds a .sub label, a <strong> number and an optional .sub"],
  ["meter-bar", 'a share that is done: an empty <div> with style="--v:0.62", role="progressbar" and an aria-label'],
  ["mark-tile", "a small tile at the start of a row, drawn like an app icon: a 20px SVG, initials or a very short number"],
  ["two-line", "in an .item: a <strong> name over a .sub line"],
  ["notice-bar", "one line across the page that needs attention, with its button"],
  ["wait-row", "a grey line that stands for a row still loading"],
];

/** A shade of the app's colour over whatever is under it. */
const wash = (share: number) => `color-mix(in srgb,var(--accent) ${share}%,transparent)`;
/** A fill lit from the top left, as an icon's is. */
const lit = (from: string, to: string) => `linear-gradient(145deg,${from},${to})`;
/** A shadow in the app's colour: `share` of its deep tone. */
const shade = (share: number) => `color-mix(in srgb,var(--soft-shade) ${share}%,transparent)`;
const CARD_EDGE = "0 0 0 1px color-mix(in srgb,var(--border) 75%,transparent)";
/** Light along the top edge, as a raised thing has it. */
const TOP_LIGHT = "inset 0 1px 0 color-mix(in srgb,#fff var(--soft-shine,70%),transparent)"; // style-ok: light on the generated app
const CARD_SHADOW = `${TOP_LIGHT},0 0 0 1px color-mix(in srgb,var(--accent) 5%,color-mix(in srgb,var(--border) 45%,transparent)),0 2px 6px -2px ${shade(7)},0 22px 48px -26px ${shade(38)}`;
const OPEN_SHADOW = `${CARD_EDGE},0 24px 60px -20px ${shade(55)}`;
const RAISED = `background:var(--soft-raised);box-shadow:0 1px 3px ${shade(18)}`;
const PICKED = "var(--accent-soft)";
const CHOSEN = '.item:is([aria-current="true"],[aria-selected="true"])';

/** A select with the kit's own arrow, at the same distance from the edge as the words. The form blocks have it too (blocks.ts). */
export const SELECT_CSS =
  "select.field:where(:not([multiple],[size])),.field.mk-far{appearance:none;-webkit-appearance:none;padding-inline-end:32px;background:linear-gradient(45deg,transparent 50%,var(--muted) 50%) right 18px center/5px 5px no-repeat,linear-gradient(135deg,var(--muted) 50%,transparent 50%) right 13px center/5px 5px no-repeat,var(--card);text-overflow:ellipsis}select.field:dir(rtl),.field.mk-far:dir(rtl){background-position:left 13px center,left 18px center}";

export const LOOK_CSS: readonly string[] = [
  // The light falls on the page from the top left too, so faintly that it is felt more than seen.
  "body{background:radial-gradient(1000px 520px at 8% -140px,color-mix(in srgb,var(--accent-light) 62%,transparent),transparent) no-repeat,radial-gradient(820px 480px at 96% -160px,color-mix(in srgb,var(--accent-near) 50%,transparent),transparent) no-repeat,var(--page)}",
  "h1{font-weight:700;line-height:1.15;letter-spacing:-.02em;text-wrap:balance}",
  "h2{letter-spacing:-.008em;text-wrap:balance}",
  "p{text-wrap:pretty}",
  // Figures of one width suit columns of numbers. In words they make a hyphen and a colon as wide as a figure ("T -shirts").
  ":where(h1,h2,h3,p,.two-line>*,.button,.label,.sub,.tag,.view-tabs>button,.menu-list>button,.mk-open,.mk-item,.mk-name,.mk-pick>button,.field:not([type=number]),td:not(.cell-number)){font-variant-numeric:normal}",
  ".page>header:not(.toolbar){display:grid;gap:4px}",
  // A heading that stands right on what it names; a list and a line under it have room of their own.
  ":where(.panel)>h2:where(:has(+:not(.list,.sub,p,.data-table))){margin-bottom:10px}",
  // In a narrow column a heading gives way before its button goes to a line of its own.
  ":where(.toolbar)>:where(h2,h3).grow{flex-basis:7em}",
  // A view as wide as its widest table would push the page sideways: the table scrolls in its own place.
  ":where(.page,.page section)>:where(div,section,form){min-width:0}",
  ".page>header>.sub{font-size:14px}",
  ".sub,.label{font-size:12.5px}",
  ".result>strong{font-size:32px;letter-spacing:-.02em}",
  // Large, and still whole when it is an amount or a few words in half a page.
  ".result.big>strong{font-size:clamp(44px,8vw,64px);line-height:1.05;letter-spacing:-.025em}",
  ":is(.dash,.panes)>* .result.big>strong{font-size:clamp(40px,4.6vw,48px)}",
  ":where(.result>strong)>*{letter-spacing:normal;line-height:1.3}",
  // Cards: no grey line, a soft shadow in the app's own colour.
  `.panel{border-color:transparent;box-shadow:${CARD_SHADOW}}`,
  // Its one large fill has two lights, as an icon has: its own tone, and the one beside it where the light leaves.
  `.panel.lead-panel{background:radial-gradient(120% 140% at 0% 0%,color-mix(in srgb,var(--card) 62%,transparent),transparent 55%),linear-gradient(135deg,color-mix(in srgb,var(--accent-light) 88%,var(--card)),color-mix(in srgb,var(--accent-near) 88%,var(--card)));box-shadow:${TOP_LIGHT},0 22px 44px -28px ${shade(48)}}`,
  // Under other cards of its row it is a wash, so what is written on it stays the first thing seen.
  ".lead-panel .stat-row strong,.lead-panel>:where(p,strong){color:var(--accent-deep)}",
  // The last row of a list and the card's own edge are not two spaces under each other.
  ":where(.panel)>.list:where(:last-child,:has(+[hidden]:last-child)){margin-bottom:calc(var(--row-pad,12px)/-2)}",
  // A card in a card is a second frame around the same thing.
  ".panel .panel:not(.lead-panel){padding:0;border:0;border-radius:0;background:none;box-shadow:none}",
  // A record's name is not squeezed by the buttons beside it: they go under it first.
  ".toolbar>.grow:has(>h2){flex-basis:calc(220px*var(--text-scale,1))}",
  // Buttons: the main one is lit, the others are a light wash of the colour, over whatever they stand on: also a panel in that colour.
  `.button:not(.primary,.quiet){border-color:transparent;background:${wash(11)}}`,
  `.button:not(.primary,.quiet):hover{background:${wash(16)}}`,
  `.button.quiet:hover{border-color:transparent;background:${wash(8)}}`,
  // A quiet button that starts a line starts where the words above it do.
  ":where(.head,.toolbar)>.button.quiet:first-child:not(.icon){margin-inline-start:-14px}",
  ".panes .back.quiet{margin-inline-start:-14px}",
  // And one that ends a line ends where what stands under it does.
  ":where(.toolbar:has(>.grow))>:where(.button.quiet:not(.icon),.menu-anchor:has(>.button.quiet:not(.icon))):last-child:not(:first-child){margin-inline-end:-14px}",
  `.button.primary{border-color:transparent;background:${lit("var(--accent-lit)", "var(--accent)")};box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 10px 20px -10px color-mix(in srgb,var(--accent) 60%,transparent)}`,
  `.button.primary:hover{background:${lit("var(--accent-lit)", "var(--accent)")};filter:brightness(1.05)}`,
  ".button:active{transform:scale(.98)}",
  ".field{border-color:color-mix(in srgb,var(--accent) 8%,var(--border))}",
  SELECT_CSS,
  "body .mk-check input,.tick{border-radius:6px}",
  // Rows: the chosen one has a soft fill with round ends.
  ".item{border-top-color:color-mix(in srgb,var(--border) 70%,transparent)}",
  `${CHOSEN}{border-radius:14px;border-top-color:transparent;background:${PICKED};box-shadow:-8px 0 ${PICKED},8px 0 ${PICKED}}`,
  `${CHOSEN}+.item{border-top-color:transparent}`,
  `.item:has(>.button.grow,>.two-line button):not([aria-current="true"],[aria-selected="true"]):hover{border-radius:12px;background:${wash(5)};box-shadow:-8px 0 ${wash(5)},8px 0 ${wash(5)}}`,
  ".item>.button.quiet.grow:hover{background:none}",
  ":where(.item)>.button.grow:has(>.mark-tile){gap:12px}",
  `.mark-tile{width:42px;height:42px;border-radius:14px;background:${lit("color-mix(in srgb,var(--tone-light,var(--accent-light)) 50%,var(--card))", "var(--tone-light,var(--accent-light))")};color:var(--tone,var(--accent-deep));box-shadow:${TOP_LIGHT},0 6px 12px -8px color-mix(in srgb,var(--tone,var(--accent)) 45%,transparent)}`,
  ".mark-tile>svg{width:22px;height:22px}",
  ".tag[data-tone],.notice-bar[data-tone]{background:color-mix(in srgb,var(--tone-light) 62%,var(--card))}",
  // On the fill of a chosen row a tile and a tag in the same colour would melt into it.
  `${CHOSEN} :is(.mark-tile:not([data-tone]),.tag){background:var(--card)}`,
  ".notice-bar{border-radius:18px;padding:13px 18px}",
  // Bars, from the middle tone to the strong one.
  ".meter-bar,body .mk-track{height:10px;border-radius:999px;background:color-mix(in srgb,var(--tone-light,var(--accent-light)) 55%,var(--card))}",
  ".meter-bar::before{background:linear-gradient(90deg,var(--accent-mid),var(--accent-strong))}",
  ".meter-bar[data-tone]::before{background:linear-gradient(90deg,color-mix(in srgb,var(--tone-mid) 72%,var(--card)),var(--tone-mid))}",
  "body .mk-track i{border-radius:999px;box-shadow:none;background:linear-gradient(90deg,var(--accent-mid),var(--accent-strong))}",
  "body .mk-bar1{fill:var(--accent-strong)}",
  "body .mk-line{stroke:var(--accent-strong);stroke-width:3}",
  "body .mk-area{fill:color-mix(in srgb,var(--accent-light) 45%,transparent)}",
  "body .mk-dot{fill:var(--accent-strong);stroke-width:2.5}",
  "body .mk-split{height:24px;gap:3px;border-radius:999px}",
  // Views and filters: a soft trough with the chosen one raised in it.
  `.view-tabs{justify-self:start;align-self:flex-start;max-width:100%;padding:4px;border:0;border-radius:18px;background:${wash(8)}}`,
  ".view-tabs>button{min-height:calc(var(--control,36px) - 2px);border:0;border-radius:14px}",
  `.view-tabs>button[aria-selected="true"]{${RAISED};color:var(--text)}`,
  // It is as wide as what is in it, also where its place would stretch it.
  "body .mk-pick{flex:0 1 auto;width:fit-content}",
  "body .mk-pick.grow{margin-inline-end:auto}",
  `body .mk-pick{padding:4px;border-color:transparent;border-radius:16px;background:${wash(8)}}`,
  "body .mk-pick button{border-radius:12px}",
  `body .mk-pick button[aria-checked=true]{${RAISED};color:var(--text)}`,
  // A board right under what filters it.
  ":where(section)>:where(*)+:where(.lanes){margin-top:16px}",
  ":where(section)>:where(.toolbar,.mk-find)+:where(.mk-pick){margin-top:12px}",
  // Lanes are quiet troughs in the page and the cards in them stand out.
  `.lane{padding:12px;border-color:transparent;background:${wash(6)}}`,
  `.tile{padding:13px 15px;border-color:transparent;border-radius:18px;background:var(--card);box-shadow:0 1px 2px ${shade(8)},0 8px 18px -14px ${shade(40)}}`,
  "body .mk-move{border-color:transparent;background:color-mix(in srgb,var(--accent) 8%,var(--card))}",
  "body .mk-item{border-radius:8px}",
  `.stage{border-color:transparent;box-shadow:${CARD_SHADOW}}`,
  // A square picture is as high as it is wide, also in a narrow window.
  ".stage.fit,.stage.fit>:is(svg,canvas){min-height:0}",
  ".empty{padding:36px 16px}",
  `.dialog{border-color:transparent;border-radius:28px;box-shadow:${OPEN_SHADOW}}`,
  ".dialog::backdrop{background:rgba(22,24,44,.34)}", // style-ok: the generated app's
  `.menu-list{border-color:transparent;border-radius:16px;box-shadow:${OPEN_SHADOW}}`,
  ".menu-list>button{border-radius:10px}",
  ".toast{border-radius:16px}",
  // On a narrow window the title goes to a second line before a button does, and its words stay whole. A field there is wide and goes under it.
  "@media (max-width:520px){.page>header.toolbar>.grow{flex-basis:auto}.page>header.toolbar:not(:has(.field))>.grow{flex-basis:min-content}.page>header.toolbar .button:not(.icon){padding-inline:12px}h1{font-size:26px}.stat-row{grid-template-columns:repeat(2,minmax(0,1fr))}.stat-row>:nth-child(odd){padding-inline-start:0;border-inline-start:0}}",
];
