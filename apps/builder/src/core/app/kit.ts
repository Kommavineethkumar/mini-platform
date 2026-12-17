// The app kit: one small stylesheet Mini supplies to every generated html app, so the model spends its file on what
// the app does and not on the same variables, card, button, input and empty-state styles in every app
// (docs/design/builder-app-kit.md). The preview (`buildAppDoc`) and the installed page (`appPackage`) both put
// `appKitStyle()` after Mini's own tokens and before the app's own <style>, so the two look the same and anything
// the app writes itself still wins: an app made before the kit, with its own full CSS, keeps its look.
//
// Colours. The names are the ones the prompt has always taught. `--muted`, `--accent`, `--danger` and `--on-accent`
// are Mini's own (tokens.css; the shell's accent arrives on <html> through `installedHost.applyLook`), so the kit
// never declares them. `--page`, `--card`, `--border`, `--text` and `--accent-soft` are mapped onto Mini's surfaces
// by the theme bridge (sanitize.ts, the page's last <style>); the values below are the same names for a page the
// bridge has not reached, light and dark, under the three selectors the apps themselves used to write.
//
// Class names are short, plain, and none is a class of Mini's own kit (test/app-kit.test.ts checks), so no rule of
// tokens.css reaches into a generated app through them.
// Pure: no DOM, no Preact.

/** Marks the kit's <style>, so it is told apart from the app's own and from the theme bridge. */
export const APP_KIT_ATTR = "data-mini-app-kit";

/** The colour variables a generated app may use. It never declares them. */
export const APP_KIT_VARS = ["--page", "--card", "--border", "--text", "--muted", "--accent", "--accent-soft", "--danger", "--on-accent"] as const;

const DARK = "--page:#0f0f12;--card:#17171c;--border:#2a2a33;--text:#f4f4f5";

/** The variables, for a page the theme bridge has not reached. Always in the kit. */
const VARS_CSS = [
  ":root{--page:#f8f8fa;--card:#ffffff;--border:#e8e8ee;--text:#18181b;--accent-soft:color-mix(in srgb,var(--accent) 12%,transparent)}",
  `@media (prefers-color-scheme:dark){:root:not(.light){${DARK}}}`,
  `:root.dark,:root[data-theme="dark"]{${DARK}}`,
];

/** The page itself. Left out for an app that sets up its own palette, which is one made before the kit. */
const BASE_CSS = [
  "*,*::before,*::after{box-sizing:border-box}",
  'body{margin:0;background:var(--page);color:var(--text);font:400 14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}',
  "h1{margin:0;font-size:28px;font-weight:700;line-height:1.2}",
  "h2{margin:0;font-size:16px;font-weight:600;line-height:1.3}",
  "p{margin:0}",
];

/** Each class's rules, under the class that owns them. A class the app styles itself is left out whole (`appKitCss`). */
const CLASS_CSS: ReadonlyArray<readonly [owner: string, rules: readonly string[]]> = [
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

/** Classes that only mean something on a `.button` or a `.page`: they go when that class goes. */
const NEEDS: Readonly<Record<string, string>> = { primary: "button", danger: "button", icon: "button", wide: "page" };

/** The whole kit, as an app that styles none of it gets it. */
export const APP_KIT_CSS = [...VARS_CSS, ...BASE_CSS, ...CLASS_CSS.flatMap(([, rules]) => rules)].join("\n");

/** Every class the kit defines, with what the prompt says about it. The tests hold the stylesheet and the prompt to this list. */
export const APP_KIT_CLASSES: ReadonlyArray<readonly [name: string, use: string]> = [
  ["page", "the centred 760px column"],
  ["wide", "with .page: 1040px, for boards"],
  ["panel", "a card"],
  ["toolbar", "a wrapping row of controls"],
  ["grow", "takes the spare width in a .toolbar"],
  ["button", "a secondary button"],
  ["primary", "with .button: the main action"],
  ["danger", "with .button: delete or reset"],
  ["icon", "with .button: square, SVG only, needs an aria-label"],
  ["label", "a caption stacked over its field"],
  ["field", "an input, select or textarea"],
  ["list", "a <ul> without bullets"],
  ["item", "a row of a .list"],
  ["sub", "small muted text"],
  ["tag", "a small pill"],
  ["empty", "the empty state: a 40px inline SVG, an <h2>, a help line, the main action"],
  ["dialog", "on a <dialog>"],
];

/**
 * What the builder model is told about the kit, as lines of the system prompt's DESIGN BRIEF. Built from the tables above,
 * so the prompt cannot name a variable or a class the stylesheet does not have.
 */
export const APP_KIT_PROMPT = [
  `- Mini loads its stylesheet before yours. It sets the page, the text sizes, light and dark, and these colour variables: ${APP_KIT_VARS.join(", ")} (text on accent fills). Use them; never redefine them, never hard-code a colour. Do not add a theme switch; Mini sets light and dark.`,
  `- It has these classes; use them as they are (your own rule for one of these names replaces Mini's; add a second class for extras): ${APP_KIT_CLASSES.map(([name, use]) => `.${name} (${use})`).join("; ")}.`,
  "- In your <style> write only what is particular to this app (a grid, a chart, a done state), with hover, active and :focus-visible states and 150ms transitions.",
].join("\n");

const STYLE_RE = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
/** The kit's own element and the theme bridge (sanitize.ts `BRIDGE_ATTR`) are not the app's styles. */
const NOT_OWN_RE = /\bdata-mini-(?:app-kit|bridge)\b/i;
const SELECTORS_RE = /(?:^|[{}])\s*([^{}@][^{}]*?)\s*\{/g;
/** A selector whose last part is one bare class (`.item`, `li.item`, `.list .item`): a rule that says what that class looks like. */
const DEFINES_RE = /(?:^|[\s>+~])[a-z0-9]*\.([a-z][\w-]*)$/i;

/** The text of the app's own <style> elements, comments blanked. */
function ownCss(html: string): string {
  let css = "";
  for (const m of html.matchAll(STYLE_RE)) if (!NOT_OWN_RE.test(m[1] ?? "")) css += `${(m[2] ?? "").replace(/\/\*[\s\S]*?\*\//g, "")}\n`;
  return css;
}

/**
 * What `html` (an app's page) takes care of itself, so the kit leaves it alone: each kit class it has a rule of its own
 * for, and `base` when it sets up its own palette (it declares `--page`), which every app made before the kit does.
 */
export function ownedByApp(html: string): { classes: string[]; base: boolean } {
  const css = ownCss(html);
  const found = new Set<string>();
  for (const m of css.matchAll(SELECTORS_RE)) {
    for (const selector of (m[1] ?? "").split(",")) {
      const name = DEFINES_RE.exec(selector.trim())?.[1];
      if (name) found.add(name);
    }
  }
  return { classes: APP_KIT_CLASSES.map(([name]) => name).filter((name) => found.has(name)), base: /--page\s*:/.test(css) };
}

/**
 * The kit for one app: all of it, less what the app styles itself. A class the app has its own rule for is left out
 * whole (with the classes that only work on it), so two half-styles never mix: this is what keeps an app made before
 * the kit, with its own `.item` or `.empty`, looking as it did. Without `html`: the whole kit.
 */
export function appKitCss(html?: string): string {
  if (html === undefined) return APP_KIT_CSS;
  const own = ownedByApp(html);
  const gone = (name: string) => own.classes.includes(name) || own.classes.includes(NEEDS[name] ?? "");
  return [...VARS_CSS, ...(own.base ? [] : BASE_CSS), ...CLASS_CSS.flatMap(([owner, rules]) => (gone(owner) ? [] : rules))].join("\n");
}

/** The kit as the <style> element the preview and the installed page put before the app's own styles (`html`: that app's page). */
export function appKitStyle(html?: string): string {
  return `<style ${APP_KIT_ATTR}>\n${appKitCss(html)}\n</style>`;
}
