// The frame of a made app with several views (docs/design/builder-app-kit.md, "The frame"): its views down the side with a symbol
// each, its own icon beside its name, and an overview that fills the window as a grid of cards of one height a row. Only a page that
// says so in its markup (`.view-tabs.side`, `.app-mark`, `.overview`) has any of it, so an app made before keeps its layout.
//
// A window under 1000px has the views along the top, as every app had them. When a record stands beside the page (wideRoom.ts
// `bootBeside` sets `data-mini-narrowed`), the side keeps only its symbols, and the overview has two columns.
// Pure: no DOM, no Preact.

/** From this width the views are down the side. `bootBeside` counts the side with it. */
export const SIDE_FROM = 1000;
const RAIL = ".page:has(>.view-tabs.side)";
const NARROWED = `:root[data-mini-narrowed]`;
const HAS = ":not(:has(>button:not([data-icon])))";
const wash = (share: number) => `color-mix(in srgb,var(--accent) ${share}%,transparent)`;

export const FRAME_CSS: readonly string[] = [
  // ---- the app's own icon beside its name
  ".mark-tile.app-mark{width:52px;height:52px;border-radius:16px;--i-size:27px;background:linear-gradient(145deg,var(--accent-lit,var(--accent)),var(--accent));color:var(--on-accent);box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 10px 22px -10px color-mix(in srgb,var(--accent) 65%,transparent)}", // style-ok: light on the generated app's icon
  ".toolbar:has(>.app-mark){gap:8px 14px;flex-wrap:nowrap}",
  "@media (max-width:640px){.toolbar:has(>.app-mark){flex-wrap:wrap}.mark-tile.app-mark{width:44px;height:44px;border-radius:14px;--i-size:23px}}",
  // ---- views with a symbol
  ".view-tabs>button[data-icon]{display:inline-flex;align-items:center;gap:8px;--i-size:17px}",
  '.view-tabs>button[aria-selected="true"]::before{color:var(--accent)}',
  ".view-tabs>button>.count{margin-inline-start:auto;min-width:20px;padding:0 6px;border-radius:999px;background:var(--accent-soft);color:var(--accent-deep,var(--accent));font-size:11.5px;font-weight:650;line-height:20px;text-align:center}",
  ".view-tabs>button>.count:empty{display:none}",
  // ---- the side
  `@media (min-width:${SIDE_FROM}px){${[
    `${RAIL}{--page-max:1480px;display:grid;grid-template-columns:212px minmax(0,1fr);grid-template-rows:repeat(23,auto) 1fr;column-gap:28px;row-gap:0;align-content:start}`,
    `${RAIL}>*{grid-column:2;margin-block-end:var(--gap,20px)}`,
    `${RAIL}>.view-tabs.side{grid-column:1;grid-row:1/-1;position:sticky;top:var(--pad,32px);align-self:start;justify-self:stretch;display:grid;align-content:start;gap:4px;min-height:calc(100vh - 2*var(--pad,32px));margin:0;padding:10px;overflow:visible;border:0;border-radius:var(--r-panel,22px);background:linear-gradient(180deg,${wash(7)},${wash(3)})}`,
    ".view-tabs.side>button{display:flex;align-items:center;gap:11px;width:100%;min-height:42px;padding:0 12px;border-radius:14px;text-align:start;--i-size:19px}",
    `.view-tabs.side>button:hover{background:${wash(7)}}`,
    // Its lists stand beside the open record with room for a search, two filters and a line of words.
    `${RAIL} .panes:where(:has(>.pane-index+.pane-detail)){grid-template-columns:minmax(330px,1fr) minmax(0,1.7fr)}`,
    // What Mini adds under the page (its jobs, records from other apps) stands under the cards, not under the side.
    `body:has(>.page>.view-tabs.side)>.page:not(:has(>.side)){--page-max:1480px;padding-inline-start:calc(var(--pad,32px) + 240px)}`,
    `${NARROWED} body:has(>.page>.view-tabs.side)>.page:not(:has(>.side)){padding-inline-start:calc(var(--pad,32px) + 82px)}`,
    // Beside an open record only the symbols are left of it.
    `${NARROWED} ${RAIL}:has(>.side${HAS}){grid-template-columns:62px minmax(0,1fr);column-gap:20px}`,
    `${NARROWED} ${RAIL}>.side${HAS}>button{justify-content:center;gap:0;padding:0;font-size:0}`,
    `${NARROWED} ${RAIL}>.side${HAS}>button>*{display:none}`,
  ].join("")}}`,
  // ---- the overview
  ".overview{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:var(--gap,20px);grid-auto-flow:dense}",
  ".overview>*{grid-column:span 2;min-width:0;margin:0}",
  ".overview>.half{grid-column:span 3}.overview>.two-thirds{grid-column:span 4}.overview>.whole{grid-column:1/-1}",
  ".overview>.panel{display:flex;flex-direction:column;gap:12px}",
  ".overview>.panel>:where(h2,.toolbar){margin:0}",
  ".overview>.panel>:where(.toolbar:last-child:not(:first-child),.button:last-child){margin-top:auto}",
  ".overview>.panel>.button{align-self:flex-start}",
  // The one big figure fits a card of a third.
  ".overview>.panel:not(.half,.two-thirds,.whole) .result.big>strong{font-size:clamp(32px,3.2vw,44px)}",
  // In the middle there are two to a row: one card alone at the end takes it all.
  `@media (max-width:1180px){.overview>*{grid-column:span 3}.overview>:is(.two-thirds,.whole){grid-column:1/-1}}`,
  `${NARROWED} .overview>*{grid-column:span 3}${NARROWED} .overview>:is(.two-thirds,.whole){grid-column:1/-1}`,
  "@media (max-width:760px){.overview>*,:root .overview>:is(.half,.two-thirds,.whole){grid-column:1/-1}}",
];

/** What the prompt says of each (kit.ts `APP_KIT_CLASSES`). */
export const FRAME_CLASSES: ReadonlyArray<readonly [name: string, use: string]> = [
  ["overview", "a grid of cards that fills the window, each row of one height: a child takes a third, .half, .two-thirds or .whole"],
];
/** Named in the words of those, or in the page's structure. */
export const FRAME_PART_CLASSES = ["half", "two-thirds", "side", "app-mark", "count"] as const;

/** With Mini's own drawing of the app's icon, the tile beside its name shows that. `url` is a data: address code made (appIcon.ts `drawnUrl`). */
export const markCss = (url: string): string =>
  /^data:image\/svg\+xml[;,][^"\\<>\s]*$/.test(url) ? `.mark-tile.app-mark{background:url("${url}") center/cover no-repeat;box-shadow:0 10px 22px -10px color-mix(in srgb,var(--accent) 60%,transparent);color:transparent}.mark-tile.app-mark::before{display:none!important}` : "";
