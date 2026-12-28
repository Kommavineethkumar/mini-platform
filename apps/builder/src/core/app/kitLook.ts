// The newer look of the app kit (docs/design/builder-app-kit.md, "The newer look"), in two parts.
//
// `LOOK_PARTS_CSS` are parts any new app may use: a row of figures, a bar, a lead panel, a tile for a row's mark, a notice, a
// waiting row, a busy button and colours by meaning (`data-tone`). Their names are unusual on purpose, so an app made before them
// that has a class of its own keeps it.
//
// `LOOK_CSS` changes how the kit's own classes look: stronger headings, lanes and cards apart from the page, a header that wraps on
// a narrow window, and motion for what opens and what is new. Only an app whose style names a ground (look.ts) gets it, so nothing
// made before it changes. All motion is opacity and transform, and the kit's reduced-motion rule (kit.ts) stops it.
// Pure: no DOM, no Preact.

/** Colours by meaning and by kind, for `data-tone`. test/app-look.test.ts holds each to 4.5:1 as text on every ground, and on its own fill. */
export const TONES = {
  blue: ["#2459d6", "#8ab2ff"],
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

const names = Object.keys(TONES) as Tone[];
const values = (at: 0 | 1) => names.map((n) => `--tone-${n}:${TONES[n][at]}`).join(";");
export const TONE_VARS_CSS: readonly string[] = [
  `:root{${values(0)}}`,
  `@media (prefers-color-scheme:dark){:root:not(.light){${values(1)}}}`,
  `:root.dark,:root[data-theme="dark"]{${values(1)}}`,
];

/** How strong the soft fill of a tone is. */
export const TONE_SOFT = 12;
const soft = `color-mix(in srgb,var(--tone,var(--accent)) ${TONE_SOFT}%,transparent)`;

export const LOOK_PARTS_CSS: readonly string[] = [
  ...names.map((n) => `[data-tone="${n}"]{--tone:var(--tone-${n})}`),
  ...Object.entries(TONE_WORDS).map(([word, n]) => `[data-tone="${word}"]{--tone:var(--tone-${n})}`),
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
  // The one large fill of a screen (look.ts `leadVars`).
  ".panel.lead-panel{border-color:transparent;background:var(--lead,var(--accent));color:var(--on-lead,var(--on-accent))}",
  ".lead-panel :is(h2,h3,.sub,.label){color:inherit}",
  ".lead-panel .button{border-color:color-mix(in srgb,currentColor 45%,transparent);background:transparent;color:inherit}",
  ".lead-panel .button:hover{border-color:currentColor;background:transparent}",
  ".lead-panel .button.primary{border-color:transparent;background:var(--lead-cta,var(--on-accent));color:var(--on-lead-cta,var(--accent))}",
  ".lead-panel .tag{background:var(--lead-cta,var(--on-accent));color:var(--on-lead-cta,var(--accent))}",
  ".lead-panel .meter-bar{background:color-mix(in srgb,currentColor 26%,transparent)}",
  ".lead-panel .meter-bar::before{background:currentColor}",
  ".lead-panel .stat-row>*{border-color:color-mix(in srgb,currentColor 26%,transparent)}",
  ".lead-panel :focus-visible{outline-color:currentColor}",
  `.notice-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:10px 14px;border-radius:var(--r-field,10px);background:${soft};color:var(--text)}`,
  ".notice-bar>svg{flex:none;width:18px;height:18px;color:var(--tone,var(--accent))}",
  ".wait-row{height:14px;margin-block:14px;border-radius:7px;background:color-mix(in srgb,var(--text) 9%,transparent);animation:kit-wait 1.2s ease-in-out infinite alternate}",
  ".wait-row:nth-child(2n){width:72%}",
  ".wait-row:nth-child(3n){width:86%}",
  '.button[aria-busy="true"]{pointer-events:none}',
  '.button[aria-busy="true"]::before{content:"";width:14px;height:14px;border:2px solid currentColor;border-inline-end-color:transparent;border-radius:50%;animation:kit-turn 700ms linear infinite}',
  "[data-new]{animation:kit-new 360ms cubic-bezier(.2,.8,.2,1)}",
  "@keyframes kit-wait{from{opacity:1}to{opacity:.45}}",
  "@keyframes kit-turn{to{transform:rotate(1turn)}}",
  "@keyframes kit-new{from{opacity:.2;transform:translateY(-6px)}}",
];

/** What the prompt says of each of them (kit.ts `APP_KIT_CLASSES`). */
export const LOOK_CLASSES: ReadonlyArray<readonly [name: string, use: string]> = [
  ["lead-panel", "with .panel: filled with the app's colour, for the one thing the app is about; at most one on a screen"],
  ["stat-row", "2 to 4 key figures side by side without boxes; each child <div> holds a .sub label, a <strong> number and an optional .sub"],
  ["meter-bar", 'a share that is done: an empty <div> with style="--v:0.62", role="progressbar" and an aria-label'],
  ["mark-tile", "a 36px tile at the start of a row: a 20px SVG, initials or a very short number"],
  ["two-line", "in an .item: a <strong> name over a .sub line"],
  ["notice-bar", "one line across the page that needs attention, with its button"],
  ["wait-row", "a grey line that stands for a row still loading"],
];

const ink = (share: number) => `color-mix(in srgb,var(--text) ${share}%,transparent)`;
const HOVER = ink(4);

export const LOOK_CSS: readonly string[] = [
  "h1{font-size:30px;font-weight:700;line-height:1.1;letter-spacing:-.022em;text-wrap:balance}",
  "h2{font-size:17px;letter-spacing:-.01em;text-wrap:balance}",
  "p{text-wrap:pretty}",
  ".page>header:not(.toolbar){display:grid;gap:6px}",
  ".page>header>.sub{font-size:14px}",
  ".sub,.label{font-size:12.5px}",
  ".result>strong{font-size:34px;line-height:1.1;letter-spacing:-.02em}",
  ".result.big>strong{font-size:clamp(52px,11vw,88px);line-height:1;letter-spacing:-.035em}",
  ".stat-row strong{font-size:28px;letter-spacing:-.02em}",
  ".panel{box-shadow:0 1px 2px rgba(0,0,0,.04),0 10px 28px -20px rgba(0,0,0,.22)}",
  // A card in a card is a second frame around the same thing.
  ".panel .panel:not(.lead-panel){padding:0;border:0;border-radius:0;background:none;box-shadow:none}",
  ".button:active{transform:scale(.98)}",
  `.button:not(.primary):hover{background:${HOVER}}`,
  // Lanes are quiet troughs in the page and the cards in them stand out.
  `.lane{border-color:transparent;background:${ink(4)}}`,
  ".tile{background:var(--card);box-shadow:0 1px 2px rgba(0,0,0,.05)}",
  `.item:has(>.button.grow,>.two-line button):not([aria-current="true"],[aria-selected="true"]):hover{background:${HOVER};box-shadow:-8px 0 ${HOVER},8px 0 ${HOVER}}`,
  ".empty{padding:40px 16px}",
  // On a narrow window the title has the first row and the buttons the next.
  "@media (max-width:520px){.page>header.toolbar>.grow{flex-basis:100%}h1{font-size:26px}.stat-row{grid-template-columns:repeat(2,minmax(0,1fr))}.stat-row>:nth-child(odd){padding-inline-start:0;border-inline-start:0}}",
  ".dialog[open]{animation:kit-open 200ms cubic-bezier(.2,.8,.2,1)}",
  ".dialog[open]::backdrop{animation:kit-fade 200ms ease-out}",
  ".menu-list{animation:kit-open 130ms cubic-bezier(.2,.8,.2,1)}",
  "section[data-tab]{animation:kit-fade 180ms ease-out}",
  "@keyframes kit-open{from{opacity:.2;transform:translateY(8px) scale(.985)}}",
  "@keyframes kit-fade{from{opacity:.2}}",
];
