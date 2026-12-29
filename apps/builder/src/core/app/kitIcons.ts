// Symbols by name in a made app (docs/design/builder-app-kit.md, "Symbols"). The model writes `data-icon="phone"` on a tab, a button,
// a heading or a `.mark-tile`, in its markup or from its script, and the kit draws the symbol: the same ones an app's own icon is made
// of (appGlyphs.ts, the kit's ICONS). A symbol drawn by hand costs the model 60 to 150 tokens and no two of them match.
//
// Each is a mask in the colour of the words beside it, so it follows light, dark and the person's theme. The closed shapes of it are
// filled a little and its lines are full, which is the soft two-tone way Mini's app icons are drawn. Only the symbols a page names go
// into its kit. A name nobody draws has no rule, so nothing shows there and nothing is broken.
// Pure: no DOM, no Preact.
import { ICONS } from "@mini/kit/src/icons";
import { APP_GLYPHS } from "./appGlyphs";

/** The names the prompt teaches: what things are about first, then what a button does. Any other known name is drawn too. */
export const APP_SYMBOLS: readonly string[] = [
  "home", "tasks", "list", "kanban", "cal", "clock", "alarm", "timer", "note", "book", "folder", "file", "users", "user", "hire", "badge", "deal", "support", "chat",
  "mail", "phone", "announce", "bell", "flag", "chart", "pie", "growth", "target", "money", "wallet", "card", "receipt", "calculator", "bank", "tag", "cart",
  "shop", "box", "parcel", "warehouse", "truck", "car", "plane", "place", "map", "globe", "office", "factory", "tools", "key", "lock", "shield", "laptop",
  "server", "code", "cloud", "zap", "idea", "rocket", "star", "trophy", "gift", "ticket", "heart", "health", "pill", "fitness", "pet", "plant", "food",
  "coffee", "cake", "bed", "school", "language", "science", "puzzle", "palette", "image", "camera", "music", "film", "game",
  "plus", "minus", "check", "x", "search", "filter", "edit", "trash", "copy", "download", "upload", "print", "share", "send", "history", "refresh", "undo",
  "play", "pause", "stop", "left", "right", "up", "down", "more", "sliders", "gear", "warn", "info", "eye", "link", "moon", "sun",
];

const SAFE_BODY = /^(?:<\/?(?:path|circle|rect|line|polyline|polygon|ellipse|g)\b[^<>]*>)+$/;
const bodyOf = (name: string): string | undefined => {
  const body = Object.hasOwn(APP_GLYPHS, name) ? APP_GLYPHS[name] : Object.hasOwn(ICONS, name) ? ICONS[name] : undefined;
  return body && SAFE_BODY.test(body) ? body : undefined;
};
/** Closed shapes get a faint fill; an open line has none, or a tick would be a triangle. */
const filled = (body: string) =>
  body.replace(/<(rect|circle|ellipse|polygon)\b/g, '<$1 fill="#000" fill-opacity=".22"').replace(/<path d="([^"]*z)"/gi, '<path fill="#000" fill-opacity=".22" d="$1"').replace(/><\/(?:path|circle|rect|line|polyline|polygon|ellipse)>/g, "/>"); // style-ok: a mask, never seen as a colour

/** A symbol as the value of `mask`. */
function maskOf(name: string): string | undefined {
  const body = bodyOf(name);
  if (!body) return undefined;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${filled(body)}</svg>`; // style-ok: a mask
  return `url("data:image/svg+xml,${svg.replace(/"/g, "'").replace(/[%#<>]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}")`;
}

/** Where a page uses symbols at all. */
const USES_RE = /\bdata-icon\b|\bdataset\.icon\b/;
/** Every quoted or bare word a name could be in: `data-icon="phone"`, `icon: 'phone'`, `{ Call: "phone" }`. */
const WORD_RE = /["'`]([a-z][a-z0-9-]{0,20})["'`]|data-icon=\\?["']?([a-z][a-z0-9-]{0,20})/g;

/** The symbols `html` may show, in its markup or from its script. */
export function symbolsIn(html: string): string[] {
  if (!USES_RE.test(html)) return [];
  const out = new Set<string>();
  for (const m of html.matchAll(WORD_RE)) { const name = m[1] ?? m[2] ?? ""; if (bodyOf(name)) out.add(name); }
  return [...out].sort();
}

/** The kit's rules for the symbols one page uses; "" for a page with none. */
export function symbolCss(html: string): string {
  const names = symbolsIn(html);
  if (!names.length) return "";
  const any = `:is(${names.map((n) => `[data-icon="${n}"]`).join(",")})`;
  return [
    ...names.map((n) => `[data-icon="${n}"]{--i:${maskOf(n)}}`),
    `${any}::before{content:"";display:inline-block;flex:none;width:var(--i-size,1.2em);height:var(--i-size,1.2em);vertical-align:-.22em;margin-inline-end:.45em;background:currentColor;-webkit-mask:var(--i) center/contain no-repeat;mask:var(--i) center/contain no-repeat}`,
    `:is(.button,.view-tabs>button,.menu-list>button,.mark-tile,.toolbar,.item,.tag)${any}::before{margin-inline-end:0}`,
    `.menu-list>button${any}{display:flex;align-items:center;gap:10px}`,
    // `:where`: a tile that says its own size keeps it.
    `:where(.button)${any}{--i-size:17px}:where(.mark-tile:not(.app-mark))${any}{--i-size:21px}:where(.tag)${any}{--i-size:13px}`,
    `:where(h2,h3)${any}::before{color:var(--tone,var(--accent-strong,var(--accent)))}`,
    `${any}[aria-busy="true"]::before{background:none;-webkit-mask:none;mask:none}`,
    // Forced colours leave out a background, and with it every symbol.
    `@media (forced-colors:active){${any}::before{background:CanvasText;forced-color-adjust:none}}`,
  ].join("\n");
}
