// The app kit: one small stylesheet Mini supplies to every generated html app, so the model spends its file on what
// the app does and not on the same variables, card, button, input and empty-state styles in every app
// (docs/design/builder-app-kit.md). The preview (`buildAppDoc`) and the installed page (`appPackage`) both put
// `appKitStyle()` after Mini's own tokens and before the app's own <style>, so the two look the same.
//
// A new app (one with the style element look.ts writes) always gets the whole kit: base rules first, the app's own
// classes after them, extending them. Writing a rule for a kit class, however narrow, never removes the kit's. An app
// made before styles keeps the old arrangement: a kit class it styles itself is left out whole, so it looks as it did.
//
// Colours. The names are the ones the prompt has always taught. `--muted`, `--accent`, `--danger` and `--on-accent`
// are Mini's own (tokens.css; the shell's accent arrives on <html> through `installedHost.applyLook`), so the kit
// never declares them; a new app's accent comes from look.ts. `--page`, `--card`, `--border`, `--text` and
// `--accent-soft` are mapped onto Mini's surfaces by the theme bridge (sanitize.ts, the page's last <style>); the
// values below are the same names for a page the bridge has not reached, light and dark.
//
// Spacing, control sizes and the column width are `APP_KIT_LAYOUT_VARS`: look.ts sets them per app, and every use
// here carries today's value as its fallback, so an app made before styles looks exactly as it did.
//
// Class names are short, plain, and none is a class of Mini's own kit (test/app-kit.test.ts checks), so no rule of
// tokens.css reaches into a generated app through them.
// Pure: no DOM, no Preact.

import { attrsOf, readStyle, styleElements } from "./look";

/** Marks the kit's <style>, so it is told apart from the app's own and from the theme bridge. */
export const APP_KIT_ATTR = "data-mini-app-kit";

/** The colour variables a generated app may use. It never declares them. */
export const APP_KIT_VARS = ["--page", "--card", "--border", "--text", "--muted", "--accent", "--accent-soft", "--danger", "--on-accent"] as const;

/** Set per app by look.ts `styleCss`; the kit reads each with a fallback. Not taught to the model. */
export const APP_KIT_LAYOUT_VARS = ["--page-max", "--pad", "--gap", "--panel-pad", "--row-pad", "--control", "--field"] as const;

const DARK = "--page:#0f0f12;--card:#17171c;--border:#2a2a33;--text:#f4f4f5";

/** The variables, for a page the theme bridge has not reached. Always in the kit. */
const VARS_CSS = [
  ":root{--page:#f8f8fa;--card:#ffffff;--border:#e8e8ee;--text:#18181b;--accent-soft:color-mix(in srgb,var(--accent) 12%,transparent)}",
  `@media (prefers-color-scheme:dark){:root:not(.light){${DARK}}}`,
  `:root.dark,:root[data-theme="dark"]{${DARK}}`,
];

/** The page itself. Left out only for an app made before styles that sets up its own palette. */
const BASE_CSS = [
  "*,*::before,*::after{box-sizing:border-box}",
  'body{margin:0;background:var(--page);color:var(--text);font:400 14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}',
  "h1{margin:0;font-size:28px;line-height:1.2}",
  "h2{margin:0;font-size:16px;font-weight:600;line-height:1.3}",
  // Under other content a third-level heading keeps the space the browser gave it; first in a lane or a row it has none.
  "h3{margin:0;font-size:14px;font-weight:600;line-height:1.4}",
  ":where(:not(.toolbar)>*)+h3{margin-top:16px}",
  "p{margin:0}",
  // A tick box is 18px and answers a press 5px around it (28px in all). `:where` lets any rule of the app's win.
  ':where(input[type="checkbox"],input[type="radio"]){position:relative;flex:none;width:18px;height:18px;margin:0;accent-color:var(--accent)}',
  ':where(input[type="checkbox"],input[type="radio"])::before{content:"";position:absolute;inset:-5px}',
  ":focus-visible{outline:2px solid var(--accent);outline-offset:2px}",
  // The browser's own placeholder grey is under 3:1 on a card.
  "::placeholder{color:var(--muted)}",
  "[hidden]{display:none!important}",
  "@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:1ms!important;animation-iteration-count:1!important;transition-duration:1ms!important;scroll-behavior:auto!important}}",
];

/** The fill of the chosen row: neutral, as Mini's own lists have it. */
const CHOSEN = "color-mix(in srgb,var(--text) 6%,transparent)";
const NARROW = "@media (max-width:760px)";

/** Each class's rules, under the class that owns them. */
const CLASS_CSS: ReadonlyArray<readonly [owner: string, rules: readonly string[]]> = [
  ["page", [".page{max-width:var(--page-max,760px);margin:0 auto;padding:var(--pad,32px);display:flex;flex-direction:column;gap:var(--gap,20px)}", "@media (max-width:480px){.page{padding:16px}}"]],
  ["wide", [".page.wide{max-width:1040px}"]],
  ["panel", [".panel{background:var(--card);border:1px solid var(--border);border-radius:14px;box-shadow:0 1px 2px rgba(0,0,0,.04);padding:var(--panel-pad,20px)}"]],
  ["toolbar", [".toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px}"]],
  ["grow", [".grow{flex:1 1 160px;min-width:0}"]],
  [
    "button",
    [
      ".button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:var(--control,36px);padding:0 14px;border:1px solid var(--border);border-radius:10px;background:var(--card);color:var(--text);font:inherit;font-weight:500;white-space:nowrap;cursor:pointer;transition:background-color 150ms,border-color 150ms,filter 150ms,transform 150ms}",
      ".button:hover{background:var(--page)}",
      ".button:active{transform:translateY(1px)}",
      ".button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}",
      ".button:disabled{opacity:.5;cursor:default}",
    ],
  ],
  ["primary", [".button.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}", ".button.primary:hover{background:var(--accent);filter:brightness(1.08)}"]],
  ["quiet", [".button.quiet{background:transparent;border-color:transparent}", ".button.quiet:hover{background:var(--page);border-color:var(--border)}"]],
  ["danger", [".button.danger{color:var(--danger)}", ".button.danger:hover{border-color:var(--danger)}"]],
  ["icon", [".button.icon{width:var(--control,36px);padding:0}"]],
  ["label", [".label{display:grid;gap:6px;color:var(--muted);font-size:12px}"]],
  [
    "field",
    [
      ".field{width:100%;min-width:0;min-height:var(--field,40px);padding:0 12px;border:1px solid var(--border);border-radius:10px;background:var(--card);color:var(--text);font:inherit;transition:border-color 150ms,box-shadow 150ms}",
      "textarea.field{min-height:88px;padding:10px 12px;resize:vertical}",
      'textarea.field[rows="1"]{min-height:var(--field,40px);padding-block:calc((var(--field,40px) - 1.5em - 2px)/2)}',
      'input[type="file"].field{padding:5px 12px 5px 5px;color:var(--muted)}',
      '.field::file-selector-button{height:28px;margin-right:10px;padding:0 12px;border:0;border-radius:6px;background:var(--accent-soft);color:var(--text);font:inherit}',
      ".field:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}",
      '.field[aria-invalid="true"]{border-color:var(--danger)}',
    ],
  ],
  ["list", [".list{list-style:none;margin:0;padding:0}"]],
  [
    "item",
    [
      ".item{display:flex;align-items:center;gap:12px;padding:var(--row-pad,12px) 0;border-top:1px solid var(--border)}",
      ".item:first-child{border-top:0}",
      // The name starts at the left edge of its row and wraps. The button's own padding hangs outside the row, as the fill
      // of the chosen row does (its shadows), so choosing a row moves nothing.
      ".item>:where(.button.grow){justify-content:start;text-align:start;white-space:normal;overflow-wrap:anywhere}",
      ".item>:where(.button.quiet.grow:first-child){margin-inline-start:-8px;padding-inline:8px}",
      `.item[aria-current="true"],.item[aria-selected="true"]{background:${CHOSEN};box-shadow:-8px 0 ${CHOSEN},8px 0 ${CHOSEN}}`,
    ],
  ],
  ["sub", [".sub{color:var(--muted);font-size:12px}"]],
  [
    "tag",
    [
      ".tag{display:inline-flex;align-items:center;gap:4px;min-height:22px;padding:0 8px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-size:12px;font-weight:600}",
      // On the fill of a chosen row its own tint would read below 4.5:1.
      ':where(.item[aria-current="true"],.item[aria-selected="true"]) .tag{background:var(--card)}',
    ],
  ],
  [
    "empty",
    [
      ".empty{display:grid;justify-items:center;gap:8px;padding:32px 16px;text-align:center;color:var(--muted)}",
      ".empty>svg:not(.art){box-sizing:content-box;width:40px;height:40px;padding:16px;border-radius:50%;background:var(--accent-soft);color:var(--accent)}",
      ".empty h2{color:var(--text)}",
    ],
  ],
  ["art", [".art{display:block;width:min(240px,100%);height:auto}"]],
  [
    "dialog",
    [
      ".dialog{width:min(440px,calc(100vw - 32px));padding:24px;border:1px solid var(--border);border-radius:14px;background:var(--card);color:var(--text);box-shadow:0 12px 40px rgba(0,0,0,.2)}",
      ".dialog::backdrop{background:rgba(0,0,0,.4)}",
      // Two columns of fields fit, and a table gets more room. `:where` keeps an app's own .dialog rule the stronger one.
      ".dialog:where(:has(.form-grid)){width:min(520px,calc(100vw - 32px))}",
      ".dialog:where(:has(.data-table)){width:min(760px,calc(100vw - 32px))}",
      // Heading, fields and buttons apart, also in a form; minmax(0,…) lets a wide table scroll in its .table-wrap.
      ":where(.dialog[open],.dialog>form){display:grid;grid-template-columns:minmax(0,1fr);grid-auto-rows:max-content;gap:16px}",
      ":where(.dialog,.dialog>form)>.button{justify-self:start}",
    ],
  ],
  [
    "toast",
    [
      ".toast{position:fixed;left:50%;bottom:24px;z-index:50;display:flex;align-items:center;gap:12px;max-width:calc(100vw - 32px);padding:10px 12px 10px 16px;border-radius:12px;background:var(--text);color:var(--page);box-shadow:0 12px 40px rgba(0,0,0,.2);opacity:0;pointer-events:none;transform:translate(-50%,16px);transition:opacity 150ms,transform 150ms}",
      // `data-open` is the mark apps made before were told to set.
      ".toast[data-shown],.toast[data-open]{opacity:1;pointer-events:auto;transform:translate(-50%)}",
      ".toast button{min-height:32px;padding:0 6px;border:0;background:none;color:inherit;font:inherit;font-weight:600;text-decoration:underline;cursor:pointer}",
      // Only the buttons go out of Tab's way: the words stay, so a screen reader hears them change.
      ".toast:not([data-shown],[data-open]) :is(button,a){visibility:hidden}",
    ],
  ],
  // ---- the five page structures (look.ts `frameFor` shows each one's markup) ----
  ["digits", [".digits{font-variant-numeric:tabular-nums lining-nums;letter-spacing:-.01em}"]],
  ["result", [".result{display:grid;gap:2px}", ".result>strong{font-size:28px;line-height:1.15;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}"]],
  ["big", [".result.big>strong{font-size:clamp(44px,10vw,72px);line-height:1}"]],
  ["center", [".center{display:flex;flex-direction:column;align-items:center;gap:16px;text-align:center}"]],
  ["fit", [".fit{width:min(100%,calc(100vh - 240px));min-width:min(100%,240px);aspect-ratio:1;margin-inline:auto}"]],
  ["panes", [".panes{display:grid;grid-template-columns:minmax(240px,1fr) minmax(0,1.6fr);gap:var(--gap,20px);align-items:start}", ".panes>*{min-width:0}"]],
  ["pane-index", [".pane-index{display:flex;flex-direction:column;gap:12px}"]],
  ["pane-detail", [".pane-detail{display:flex;flex-direction:column;gap:12px;position:sticky;top:16px}"]],
  [
    "back",
    [
      ".panes .back{display:none}",
      `${NARROW}{.panes{grid-template-columns:minmax(0,1fr)}.panes[data-view="detail"]>.pane-index,.panes:not([data-view="detail"])>.pane-detail{display:none}.panes .back{display:inline-flex;align-self:flex-start}}`,
    ],
  ],
  [
    "lanes",
    [
      ".lanes{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(240px,1fr);gap:var(--gap,20px);align-items:start;overflow-x:auto;padding-bottom:4px;scroll-snap-type:x proximity}",
      `${NARROW}{.lanes{grid-auto-columns:minmax(78%,1fr)}}`,
    ],
  ],
  // Every lane is as tall as the longest, so a card can be dropped beside any other card.
  ["lane", [".lane{align-self:stretch;display:flex;flex-direction:column;gap:8px;min-width:0;min-height:160px;padding:12px;border:1px solid var(--border);border-radius:14px;background:var(--card);scroll-snap-align:start}", ".lane>.list{display:grid;gap:8px}", ".lane[data-over]{outline:2px dashed var(--accent);outline-offset:2px}"]],
  ["tile", [".tile{display:grid;gap:2px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--page);overflow-wrap:anywhere;cursor:grab}", '.tile[aria-current="true"],.tile[aria-selected="true"]{border-color:var(--accent)}']],
  ["dash", [".dash{display:grid;grid-template-columns:minmax(220px,1fr) minmax(0,2fr);gap:var(--gap,20px);align-items:start}", ".dash>*{min-width:0}", `${NARROW}{.dash{grid-template-columns:minmax(0,1fr)}}`]],
  ["history", [".dash>.history{grid-column:1/-1}"]],
  ["plot", [".plot svg{display:block;width:100%;height:220px;overflow:visible}", ".plot text{fill:var(--muted);font-size:11px}", ".plot line{stroke:var(--border)}"]],
  ["workspace", [".workspace{display:grid;grid-template-columns:minmax(0,1fr) minmax(260px,300px);gap:var(--gap,20px);align-items:start}", "@media (max-width:860px){.workspace{grid-template-columns:minmax(0,1fr)}}"]],
  ["stage", [".stage{position:relative;min-width:0;min-height:360px;border:1px solid var(--border);border-radius:14px;background:var(--card);overflow:hidden}", ".stage>svg,.stage>canvas{display:block;width:100%;height:100%;min-height:360px}"]],
  ["inspector", [".inspector{display:flex;flex-direction:column;gap:12px;min-width:min(260px,100%);position:sticky;top:16px}"]],
];

/**
 * For apps with several views and wide lists. Their names are unusual on purpose: an app made before them may have a `.tabs` or a
 * `.table` of its own, which the kit must not touch.
 */
const APP_CSS: ReadonlyArray<readonly [name: string, rules: readonly string[]]> = [
  [
    "view-tabs",
    [
      ".view-tabs{display:flex;gap:4px;overflow-x:auto;border-bottom:1px solid var(--border)}",
      ".view-tabs>button{min-height:var(--control,36px);padding:0 12px;border:0;border-bottom:2px solid transparent;background:none;color:var(--muted);font:inherit;font-weight:500;white-space:nowrap;cursor:pointer}",
      ".view-tabs>button:hover{color:var(--text)}",
      '.view-tabs>button[aria-selected="true"]{border-bottom-color:var(--accent);color:var(--text)}',
      ".view-tabs>button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}",
    ],
  ],
  [
    "data-table",
    [
      ".table-wrap{overflow-x:auto}",
      // In a dialog the rows scroll under the heading, and the buttons stay in sight.
      ":where(.dialog) .table-wrap{max-height:50vh}",
      ".data-table{width:100%;border-collapse:collapse}",
      ".data-table th{padding:8px 12px;border-bottom:1px solid var(--border);color:var(--muted);font-size:12px;font-weight:500;text-align:start;white-space:nowrap}",
      ".data-table td{padding:var(--row-pad,12px) 12px;border-bottom:1px solid var(--border);vertical-align:middle}",
      ".data-table tr:last-child td{border-bottom:0}",
      ".data-table .cell-number{text-align:end;font-variant-numeric:tabular-nums}",
    ],
  ],
  ["form-grid", [".form-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px}", ".form-grid>.whole{grid-column:1/-1}"]],
  ["form-error", [".form-error{color:var(--danger)}"]],
  [
    "menu-list",
    [
      ".menu-anchor{position:relative;display:inline-flex}",
      ".menu-list{position:absolute;inset-inline-end:0;top:calc(100% + 6px);z-index:40;display:grid;min-width:180px;padding:6px;border:1px solid var(--border);border-radius:12px;background:var(--card);box-shadow:0 12px 40px rgba(0,0,0,.2)}",
      ".menu-list>button{min-height:34px;padding:0 10px;border:0;border-radius:8px;background:none;color:var(--text);font:inherit;text-align:start;cursor:pointer}",
      ".menu-list>button:hover,.menu-list>button:focus-visible{outline:none;background:var(--page)}",
    ],
  ],
];

/** The whole kit, as every new app gets it. */
export const APP_KIT_CSS = [...VARS_CSS, ...BASE_CSS, ...CLASS_CSS.flatMap(([, rules]) => rules), ...APP_CSS.flatMap(([, rules]) => rules)].join("\n");

/** The classes the system prompt teaches, with what it says about each. The tests hold the stylesheet and the prompt to this list. */
export const APP_KIT_CLASSES: ReadonlyArray<readonly [name: string, use: string]> = [
  ["page", "the centred column"],
  ["panel", "a card"],
  ["toolbar", "a wrapping row of controls"],
  ["grow", "takes the spare width in a .toolbar"],
  ["button", "a secondary button"],
  ["primary", "with .button: the main action"],
  ["quiet", "with .button: no border until hover, for More and Cancel"],
  ["danger", "with .button: delete or reset"],
  ["icon", "with .button: square, SVG only, needs an aria-label"],
  ["label", "a caption stacked over its field"],
  ["field", "an input, select or textarea"],
  ["list", "a <ul> without bullets"],
  ["item", "a row of a .list"],
  ["sub", "small muted text"],
  ["tag", "a small pill"],
  ["empty", "the empty state: the .art picture, an <h2>, a help line, the main action"],
  ["dialog", "on a <dialog>"],
  ["toast", "a bottom message with an Undo button; data-shown shows it"],
  ["view-tabs", "a <nav role=\"tablist\"> with one button per view"],
  ["data-table", "a <table> with several columns, inside a .table-wrap; .cell-number on a cell with a number"],
  ["form-grid", "the fields of a form in columns; .whole on one that takes the full width"],
  ["form-error", "the sentence that says what did not fit"],
  ["menu-list", "the buttons a More button opens, inside a .menu-anchor with it; hidden closes it"],
];

/** Classes that go with one of those, named in its words. */
export const APP_KIT_PART_CLASSES = ["table-wrap", "cell-number", "whole", "menu-anchor"] as const;

/** `APP_KIT_CLASSES` as the model reads them, in one line. */
export const APP_KIT_CLASS_TEXT = APP_KIT_CLASSES.map(([name, use]) => `.${name} (${use})`).join("; ");

/** Classes the page structures use (look.ts `frameFor`), shown to the model in the selected structure's markup. */
export const APP_KIT_FRAME_CLASSES = ["digits", "result", "big", "center", "fit", "panes", "pane-index", "pane-detail", "back", "lanes", "lane", "tile", "dash", "history", "plot", "workspace", "stage", "inspector", "art"] as const;

// ---- apps made before styles ----------------------------------------------------------------------

// The kit exactly as it was before styles (frozen; do not edit). An app made before styles keeps the look it was made with:
// it gets these rules, never the newer classes, the `[hidden]` rule or the density variables, which could restyle a class
// name the app happens to use for something else.
const LEGACY_BASE_CSS = [
  "*,*::before,*::after{box-sizing:border-box}",
  'body{margin:0;background:var(--page);color:var(--text);font:400 14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}',
  "h1{margin:0;font-size:28px;font-weight:700;line-height:1.2}",
  "h2{margin:0;font-size:16px;font-weight:600;line-height:1.3}",
  "p{margin:0}",
];

const LEGACY_CLASS_CSS: ReadonlyArray<readonly [owner: string, rules: readonly string[]]> = [
  ["page", [".page{max-width:760px;margin:0 auto;padding:32px;display:flex;flex-direction:column;gap:20px}", "@media (max-width:480px){.page{padding:16px}}"]],
  ["wide", [".page.wide{max-width:1040px}"]],
  ["panel", [".panel{background:var(--card);border:1px solid var(--border);border-radius:14px;box-shadow:0 1px 2px rgba(0,0,0,.04);padding:20px}"]],
  ["toolbar", [".toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px}"]],
  ["grow", [".grow{flex:1 1 160px;min-width:0}"]],
  [
    "button",
    [
      ".button{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:36px;padding:0 14px;border:1px solid var(--border);border-radius:10px;background:var(--card);color:var(--text);font:inherit;font-weight:500;white-space:nowrap;transition:background-color 150ms,border-color 150ms,filter 150ms,transform 150ms}",
      ".button:hover{background:var(--page)}",
      ".button:active{transform:translateY(1px)}",
      ".button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}",
      ".button:disabled{opacity:.5}",
    ],
  ],
  ["primary", [".button.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}", ".button.primary:hover{background:var(--accent);filter:brightness(1.08)}"]],
  ["danger", [".button.danger{color:var(--danger)}", ".button.danger:hover{border-color:var(--danger)}"]],
  ["icon", [".button.icon{width:36px;padding:0}"]],
  ["label", [".label{display:grid;gap:6px;color:var(--muted);font-size:12px}"]],
  [
    "field",
    [
      ".field{width:100%;min-height:40px;padding:0 12px;border:1px solid var(--border);border-radius:10px;background:var(--card);color:var(--text);font:inherit;transition:border-color 150ms,box-shadow 150ms}",
      "textarea.field{min-height:88px;padding:10px 12px;resize:vertical}",
      ".field:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}",
    ],
  ],
  ["list", [".list{list-style:none;margin:0;padding:0}"]],
  ["item", [".item{display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid var(--border)}", ".item:first-child{border-top:0}"]],
  ["sub", [".sub{color:var(--muted);font-size:12px}"]],
  ["tag", [".tag{display:inline-flex;align-items:center;gap:4px;min-height:22px;padding:0 8px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-size:12px;font-weight:600}"]],
  [
    "empty",
    [
      ".empty{display:grid;justify-items:center;gap:8px;padding:32px 16px;text-align:center;color:var(--muted)}",
      ".empty>svg{box-sizing:content-box;width:40px;height:40px;padding:16px;border-radius:50%;background:var(--accent-soft);color:var(--accent)}",
      ".empty h2{color:var(--text)}",
    ],
  ],
  [
    "dialog",
    [
      ".dialog{width:min(440px,calc(100vw - 32px));padding:24px;border:1px solid var(--border);border-radius:14px;background:var(--card);color:var(--text);box-shadow:0 12px 40px rgba(0,0,0,.2)}",
      ".dialog::backdrop{background:rgba(0,0,0,.4)}",
    ],
  ],
];

const LEGACY_NEEDS: Readonly<Record<string, string>> = { primary: "button", danger: "button", icon: "button", wide: "page" };

/** The kit's own element, the theme bridge (sanitize.ts `BRIDGE_ATTR`) and the style element (look.ts) are not the app's styles. */
const NOT_OWN = ["data-mini-app-kit", "data-mini-bridge", "data-mini-style"] as const;
const SELECTORS_RE = /(?:^|[{}])\s*([^{}@][^{}]*?)\s*\{/g;
/** A selector whose last part is one bare class (`.item`, `li.item`, `.list .item`): a rule that says what that class looks like. */
const DEFINES_RE = /(?:^|[\s>+~])[a-z0-9]*\.([a-z][\w-]*)$/i;

/** The text of the app's own <style> elements, comments blanked. */
function ownCss(html: string): string {
  let css = "";
  for (const el of styleElements(html)) {
    const attrs = attrsOf(el.attrs);
    if (!NOT_OWN.some((name) => attrs.has(name))) css += `${el.css.replace(/\/\*[\s\S]*?\*\//g, "")}\n`;
  }
  return css;
}

/**
 * What `html`, an app made before styles, takes care of itself, so the kit leaves it alone: each kit class it has a rule
 * of its own for, and `base` when it sets up its own palette (it declares `--page`). A new app owns nothing: the kit
 * is its base whatever it writes.
 */
export function ownedByApp(html: string): { classes: string[]; base: boolean } {
  if (readStyle(html)) return { classes: [], base: false };
  const css = ownCss(html);
  const found = new Set<string>();
  for (const m of css.matchAll(SELECTORS_RE)) {
    for (const selector of (m[1] ?? "").split(",")) {
      const name = DEFINES_RE.exec(selector.trim())?.[1];
      if (name) found.add(name);
    }
  }
  return { classes: LEGACY_CLASS_CSS.map(([name]) => name).filter((name) => found.has(name)), base: /--page\s*:/.test(css) };
}

/**
 * The kit for one app. A new app gets all of it. An app made before styles gets the kit as it was then (`LEGACY_*`), less
 * what it styles itself: a class it has its own rule for is left out whole (with the classes that only work on it), so two
 * half-styles never mix and it keeps the look it had. Without `html`: the whole kit.
 */
export function appKitCss(html?: string): string {
  if (html === undefined || readStyle(html)) return APP_KIT_CSS;
  const own = ownedByApp(html);
  const gone = (name: string) => own.classes.includes(name) || own.classes.includes(LEGACY_NEEDS[name] ?? "");
  return [...VARS_CSS, ...(own.base ? [] : LEGACY_BASE_CSS), ...LEGACY_CLASS_CSS.flatMap(([owner, rules]) => (gone(owner) ? [] : rules))].join("\n");
}

/** The kit as the <style> element the preview and the installed page put before the app's own styles (`html`: that app's page). */
export function appKitStyle(html?: string): string {
  return `<style ${APP_KIT_ATTR}>\n${appKitCss(html)}\n</style>`;
}

// ---- helpers for the app's script -----------------------------------------------------------------

/**
 * Tested helpers a new app may call instead of writing its own (look.ts `HELPER_SIGNATURES` is what the model reads).
 * They are plain function declarations, written to run inside the app's own script, so `localStorage` is the app's
 * storage shim (runtime.ts). `helpersFor` picks the ones a script calls and does not declare itself.
 */
export const APP_HELPERS: Readonly<Record<string, string>> = {
  uid: "function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }",
  // A key the plan already wrote as "app:items" is not prefixed twice, so Mini reads it where the plan says.
  load: 'function load(key, fallback) { try { const v = localStorage.getItem(/^app:/.test(key) ? key : "app:" + key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } }',
  save: 'function save(key, value) { try { localStorage.setItem(/^app:/.test(key) ? key : "app:" + key, JSON.stringify(value)); return true; } catch { return false; } }',
  demo: "function demo(examples) { return examples.map((e) => ({ ...e, id: e.id || uid(), demo: true })); }",
  real: "function real(list) { return list.filter((r) => !r.demo); }",
  days: [
    "function days(records, dateKey, valueKey, n) {",
    '  const key = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");',
    "  const today = new Date(); const out = []; const at = new Map();",
    "  for (let i = n - 1; i >= 0; i--) {",
    "    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);",
    '    const row = { day: key(d), label: d.toLocaleDateString(undefined, { month: "short", day: "numeric" }), value: 0 };',
    "    out.push(row); at.set(row.day, row);",
    "  }",
    "  for (const r of records) {",
    "    const v = r[dateKey];",
    '    const row = at.get(key(typeof v === "string" && /^\\d{4}-\\d{2}-\\d{2}$/.test(v) ? new Date(v + "T00:00") : new Date(v)));',
    "    if (row) row.value += Number(r[valueKey]) || 0;",
    "  }",
    "  return out;",
    "}",
  ].join("\n"),
  ticks: [
    "function ticks(max, count) {",
    "  count = count || 4; const raw = Math.max(Number(max) || 0, 1) / count; const p = Math.pow(10, Math.floor(Math.log10(raw)));",
    "  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw - 1e-9); const values = [];",
    "  for (let i = 0; i <= count; i++) values.push(Number((step * i).toFixed(10)));",
    "  return { top: values[count], values };",
    "}",
  ].join("\n"),
};

/** Helpers another helper calls. */
const HELPER_NEEDS: Readonly<Record<string, readonly string[]>> = { demo: ["uid"] };

/**
 * The helper source to add to `script` (at its end, so the model's line numbers stay as they were; function
 * declarations are hoisted): each helper the script calls and does not declare itself, with what that one needs. A
 * script that declares a name of its own (`const uid = …`, `function save() {…}`) keeps it and gets no second one.
 */
export function helpersFor(script: string): string {
  // A plain declaration, a destructured one (`const { save } = store`), one later in a list (`let items = [], uid = …`)
  // or an import: adding a second would not parse, and then none of the script would run.
  let listed: Set<string> | undefined;
  const listedOnce = () => {
    listed ??= listedNames(script);
    return listed;
  };
  const declares = (name: string) =>
    new RegExp(`\\b(?:function\\*?|const|let|var|class)\\s+${name}\\b`).test(script) ||
    new RegExp(`\\b(?:const|let|var)\\s*[{[][^=;]*(?<![\\w$.])${name}\\b[^=;]*[}\\]]\\s*=`).test(script) ||
    new RegExp(`\\bimport\\b[^;]*(?<![\\w$.])${name}\\b[^;]*\\bfrom\\b`).test(script) ||
    listedOnce().has(name);
  const wanted = new Set<string>();
  const want = (name: string) => {
    if (wanted.has(name) || declares(name)) return;
    wanted.add(name);
    for (const need of HELPER_NEEDS[name] ?? []) want(need);
  };
  for (const name of Object.keys(APP_HELPERS)) if (new RegExp(`(?<![\\w$.])${name}\\s*\\(`).test(script)) want(name);
  return Object.keys(APP_HELPERS)
    .filter((name) => wanted.has(name))
    .map((name) => APP_HELPERS[name])
    .join("\n");
}

/**
 * The names declared after a comma in a `const`, `let` or `var` list (`let items = [], uid = () => …`). Each list is read
 * from its keyword to its end at bracket depth 0: a `;`, a closing bracket, or a line break with no comma or operator
 * beside it. Strings, template text and comments are skipped. When unsure it errs towards "declared": a missing helper
 * fails one call, a second declaration stops the whole script.
 */
function listedNames(script: string): Set<string> {
  const names = new Set<string>();
  const after = /\s*([A-Za-z_$][\w$]*)[ \t]*(?:=(?![=>])|,|;|\r?\n|$)/y;
  for (const k of script.matchAll(/(?<![\w$.])(?:const|let|var)\s/g)) {
    let depth = 0;
    let last = "";
    for (let i = k.index + k[0].length; i < script.length; i++) {
      const c = script[i] ?? "";
      if (c === '"' || c === "'" || c === "`") {
        i = closingQuote(script, i);
        last = c;
      } else if (c === "/" && script[i + 1] === "/") {
        const end = script.indexOf("\n", i);
        if (end < 0) break;
        i = end - 1;
      } else if (c === "/" && script[i + 1] === "*") {
        const end = script.indexOf("*/", i + 2);
        if (end < 0) break;
        i = end + 1;
      } else if (c === "(" || c === "[" || c === "{") {
        depth += 1;
        last = c;
      } else if (c === ")" || c === "]" || c === "}") {
        depth -= 1;
        if (depth < 0) break;
        last = c;
      } else if (depth === 0 && c === ";") {
        break;
      } else if (depth === 0 && c === "\n") {
        // A list goes on over a line break only beside a comma or an operator that needs more.
        const next = /\S/.exec(script.slice(i, i + 200))?.[0] ?? "";
        if (!",=+-*/%?:|&<>.".includes(last) && !",.?:".includes(next)) break;
      } else if (depth === 0 && c === ",") {
        after.lastIndex = i + 1;
        const m = after.exec(script);
        if (m?.[1]) names.add(m[1]);
        last = c;
      } else if (!/\s/.test(c)) {
        last = c;
      }
    }
  }
  return names;
}

/** The index of the quote that closes the string or template text opened at `start` (the last index when it never closes). */
function closingQuote(text: string, start: number): number {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i += 1;
    else if (c === quote) return i;
    else if (c === "\n" && quote !== "`") return i - 1;
  }
  return text.length - 1;
}
