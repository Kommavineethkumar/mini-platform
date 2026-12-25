// Quick style (Labs, Builder setting `labsLook`, off by default; design: docs/design/builder-look.md). On the working screen a
// Style button opens a small panel with the app's accent colour and its type. Pressing a colour or a typeface shows it on the
// live app at once; Keep writes it into the app's page as one step in the chat, with no model run, and Cancel (or Esc) puts the
// app back. Builder's apps keep their colours in CSS variables on :root (the system prompt asks for that), so the change is a
// few values in the app's own style, and the dark theme keeps working. When an app does not keep them that way, Builder asks
// the model for the same change instead.
//
// Nothing here widens what the app may do: the preview's look is changed by the same sandboxed frame (opaque origin, no
// network), which only sets style properties on its own page. Pure helpers below; `bootLook` is serialised into the preview
// document by `buildAppDoc` when the lab is on.

import { accentSoft, applyStyle, attrsOf, isHex, isMarked, onAccent, readStyle, styleElements, type Hex } from "./app/look";
import { BRIDGE_ATTR } from "./app/sanitize";

// The colour helpers live with the app's style (app/look.ts), which also writes a person's own accent.
export { accentSoft, isHex, onAccent };

/** The Builder setting that turns the lab on. */
export const LOOK_SETTING = "labsLook";

export function lookOn(settings: Record<string, unknown> | undefined | null): boolean {
  return settings?.[LOOK_SETTING] === true;
}

export interface Swatch { name: string; value: string }

/** Accent colours: Builder's own violet first, then colours on which white text reads at 4.5:1 or better. */
export const ACCENTS: readonly Swatch[] = [
  { name: "Violet", value: "#6d5efc" }, // style-ok: a colour for the generated app, not Mini
  { name: "Blue", value: "#2563eb" }, // style-ok: a colour for the generated app, not Mini
  { name: "Teal", value: "#0d7c74" }, // style-ok: a colour for the generated app, not Mini
  { name: "Green", value: "#25803d" }, // style-ok: a colour for the generated app, not Mini
  { name: "Amber", value: "#b45309" }, // style-ok: a colour for the generated app, not Mini
  { name: "Coral", value: "#d0402b" }, // style-ok: a colour for the generated app, not Mini
  { name: "Pink", value: "#c42d72" }, // style-ok: a colour for the generated app, not Mini
  { name: "Graphite", value: "#3f3f46" }, // style-ok: a colour for the generated app, not Mini
];

/** Typefaces from the device only: Builder's apps load no web fonts. */
export const TYPES: readonly Swatch[] = [
  { name: "System", value: 'system-ui, -apple-system, "Segoe UI", sans-serif' },
  { name: "Rounded", value: 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif' },
  { name: "Serif", value: 'ui-serif, Georgia, "Times New Roman", serif' },
  { name: "Mono", value: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
];

/** A change of look: a colour as #rrggbb, a typeface from TYPES. Either may be left out. */
export interface Look { accent?: string; font?: string }


/** The CSS variables a look sets: what the frame shows at once and what Keep writes. */
export function lookVars(look: Look): Record<string, string> {
  if (!look.accent || !isHex(look.accent)) return {};
  return { "--accent": look.accent, "--accent-soft": accentSoft(look.accent), "--on-accent": onAccent(look.accent) };
}

/**
 * Each `<style>` body of the page (not scripts or comments), as [start, end] offsets into the html, found by the same reader
 * the sanitizer uses (app/look.ts `styleElements`). `onlyApp` leaves out the elements code writes again on every sanitizer
 * run (a new app's style element and the theme bridge), where a value written would be thrown away.
 */
function styles(html: string, onlyApp = false): [number, number][] {
  return styleElements(html)
    .filter((el) => !onlyApp || !(isMarked(el.attrs) || attrsOf(el.attrs).has(BRIDGE_ATTR)))
    .map((el) => {
      const start = el.start + "<style".length + el.attrs.length + 1;
      return [start, start + el.css.length];
    });
}

const ACCENT = /(--accent\s*:\s*)([^;}]+)/g;
const SOFT = /(--accent-soft\s*:\s*)([^;}]+)/g;
const ON = /(--on-accent\s*:\s*)([^;}]+)/g;
const FONT = /((?<![\w-])font-family\s*:\s*)([^;}]+)/g;

/**
 * A typeface the person chose, for an app the theme bridge holds to Mini's own (`body{font-family:var(--font)!important}`): one
 * rule in the app's own style that outranks the bridge's and the one for headings. The sanitizer keeps it, and System takes it
 * away again.
 */
const EVERY = "html body, html body h1, html body h2, html body h3";
const CHOSEN = /\n?html body, html body h1, html body h2, html body h3\s*\{\s*font-family\s*:\s*([^;}!]+?)\s*!important\s*;?\s*\}/;
const chosen = (font: string) => `\n${EVERY} { font-family: ${font} !important; }`;

const bridged = (html: string) => styleElements(html).some((el) => attrsOf(el.attrs).has(BRIDGE_ATTR));

/** Writes the chosen typeface into the app's own last style, or into one of its own when it has none. */
function chooseFont(html: string, font: string): string {
  const own = styles(html, true);
  const was = own.find(([a, b]) => CHOSEN.test(html.slice(a, b)));
  let page = html;
  if (was) page = html.slice(0, was[0]) + html.slice(was[0], was[1]).replace(CHOSEN, "") + html.slice(was[1]);
  if (squash(font) === squash(TYPES[0].value)) return page;
  const at = styles(page, true).pop()?.[1];
  if (at !== undefined) return page.slice(0, at) + chosen(font) + page.slice(at);
  const bridge = styleElements(page).find((el) => attrsOf(el.attrs).has(BRIDGE_ATTR))?.start ?? 0;
  return `${page.slice(0, bridge)}<style>${chosen(font)}\n</style>\n${page.slice(bridge)}`;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** The app's accent and typeface as its style says now, named when they are one of the choices here. */
export function readLook(html: string): { accent: string | null; font: string | null; type: string | null } {
  const css = styles(html).map(([a, b]) => html.slice(a, b)).join("\n");
  // A new app writes its colour a little lighter or darker where that reads better, so what the person chose is in its marker.
  const picked = readStyle(html)?.accent;
  const accent = isHex(picked) ? picked : new RegExp(ACCENT.source).exec(css)?.[2].trim() ?? null;
  // A bridged app shows Mini's own typeface whatever its body asks for, unless the person chose one here.
  const font = bridged(html) ? CHOSEN.exec(css)?.[1].trim() ?? null : new RegExp(FONT.source).exec(css)?.[2].trim() ?? null;
  const type = font ? TYPES.find((t) => squash(t.value) === squash(font))?.name ?? (/system-ui/i.test(font) ? "System" : null) : null;
  return { accent: accent && isHex(accent) ? accent.toLowerCase() : accent, font, type };
}

export type LookResult = { html: string } | { miss: ("accent" | "font")[] };

/**
 * Writes a look into the page's own style: every `--accent` (light and dark alike) takes the new colour, `--accent-soft` and
 * `--on-accent` follow it, and every `font-family` that says what the base one says takes the new typeface (so code set in a
 * monospace font stays monospace). Says which part it could not find instead of guessing.
 *
 * A new app's colours come from its STYLE marker, which the sanitizer writes again on every run, so a value put into that
 * element's text would be thrown away: there the accent goes into the marker as one checked hex and code writes the element
 * again (app/look.ts `applyStyle`), and the typeface is looked for in the app's own styles only.
 */
export function applyLook(html: string, look: Look): LookResult {
  const style = readStyle(html);
  const blocks = styles(html, true);
  const css = blocks.map(([a, b]) => html.slice(a, b)).join("\n");
  const miss: ("accent" | "font")[] = [];
  const wantAccent = look.accent !== undefined && isHex(look.accent);
  const base = new RegExp(FONT.source).exec(css)?.[2].trim();
  const wantFont = look.font !== undefined && TYPES.some((t) => t.value === look.font);
  if (wantAccent && !style && !new RegExp(ACCENT.source).test(css)) miss.push("accent");
  // The theme bridge sets the typeface of the page, so changing the app's own words for it would show nothing.
  const overBridge = wantFont && bridged(html);
  if (wantFont && !base && !overBridge) miss.push("font");
  if (miss.length) return { miss };
  let out = "";
  let at = 0;
  for (const [a, b] of blocks) {
    let part = html.slice(a, b);
    if (wantAccent && look.accent && !style) {
      const hex = look.accent.toLowerCase();
      part = part.replace(ACCENT, (_m, k: string) => `${k}${hex}`)
        .replace(SOFT, (_m, k: string) => `${k}${accentSoft(hex)}`)
        .replace(ON, (_m, k: string) => `${k}${onAccent(hex)}`);
    }
    if (wantFont && look.font && base && !overBridge) {
      const font = look.font;
      part = part.replace(FONT, (m, k: string, v: string) => (squash(v) === squash(base) ? `${k}${font}` : m));
    }
    out += html.slice(at, a) + part;
    at = b;
  }
  const written = out + html.slice(at);
  const page = overBridge && look.font ? chooseFont(written, look.font) : written;
  return { html: style && wantAccent && isHex(look.accent) ? applyStyle(page, { ...style, accent: look.accent.toLowerCase() as Hex }) : page };
}

const nameOf = (list: readonly Swatch[], value: string | undefined) =>
  list.find((s) => s.value.toLowerCase() === value?.toLowerCase())?.name ?? value;

/** The step's words in the chat ("Change the style: Teal accent, Serif type"), also the ask when the model has to do it. */
export function lookAsk(look: Look): string {
  const parts: string[] = [];
  if (look.accent) parts.push(`${nameOf(ACCENTS, look.accent)} accent`);
  if (look.font) parts.push(`${nameOf(TYPES, look.font)} type`);
  return `Change the style: ${parts.join(", ")}`;
}

/** What the model gets when the page keeps its colours or type some other way: the same change, spelled out. */
export function lookModelAsk(look: Look): string {
  const parts: string[] = [];
  if (look.accent) parts.push(`make the accent colour ${look.accent} (keep it in the --accent variable, with --accent-soft and --on-accent to match)`);
  if (look.font) parts.push(`set the app's typeface to ${look.font}`);
  return `${lookAsk(look)}. Please ${parts.join(" and ")}. Change nothing else.`;
}

/** What Builder says under a style made in place, so it is clear no model ran. */
export const LOOK_SAY = "Changed the style in place.";

/**
 * Serialised into an html app's preview (`buildAppDoc` with `look`): listens for `look` with `vars` (CSS variables to set on the
 * page's root) and `font` (a typeface for the page's text), or with neither to put the app's own style back. It posts nothing. It must
 * not close over anything: it runs from its source text inside the frame.
 */
export function bootLook(win: Window, cfg: { channel: string }) {
  const doc = win.document;
  let set: string[] = [];
  let font: HTMLStyleElement | null = null;
  win.addEventListener("message", (e: MessageEvent) => {
    const d = e.data;
    if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel || d.type !== "look") return;
    const root = doc.documentElement;
    for (const k of set) root.style.removeProperty(k);
    set = [];
    font?.remove();
    font = null;
    const vars = d.vars && typeof d.vars === "object" ? (d.vars as Record<string, unknown>) : {};
    for (const [k, v] of Object.entries(vars)) {
      if (!/^--[\w-]+$/.test(k) || typeof v !== "string" || v.length > 80 || /[;{}<>]/.test(v)) continue;
      root.style.setProperty(k, v);
      set.push(k);
    }
    if (typeof d.font === "string" && d.font.length <= 120 && !/[;{}<>]/.test(d.font) && doc.head) {
      // The same rule Keep writes: it outranks the theme bridge's own for the body, and headings follow it.
      font = doc.createElement("style");
      font.textContent = `html body, html body h1, html body h2, html body h3 { font-family: ${d.font} !important; }`;
      doc.head.append(font);
    }
  });
}
