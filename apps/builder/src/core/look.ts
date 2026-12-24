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

export const isHex = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);

/** Text colour for a filled accent button: white unless the accent is light enough that dark text reads better. */
export function onAccent(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Contrast with white is (1.05)/(lum+.05); with near-black (#18181b, lum ~.009) it is (lum+.05)/.059. White stays while it
  // reads well (4.5:1, as Builder's apps are drawn), so a mid colour keeps the look the app was made with.
  const white = 1.05 / (lum + 0.05);
  return white >= 4.5 || white >= (lum + 0.05) / 0.059 ? "#ffffff" : "#18181b"; // style-ok: a colour for the generated app, not Mini
}

/** The softer accent used for focus rings and chosen rows. */
export const accentSoft = (hex: string) => `color-mix(in srgb, ${hex} 12%, transparent)`;

/** The CSS variables a look sets: what the frame shows at once and what Keep writes. */
export function lookVars(look: Look): Record<string, string> {
  if (!look.accent || !isHex(look.accent)) return {};
  return { "--accent": look.accent, "--accent-soft": accentSoft(look.accent), "--on-accent": onAccent(look.accent) };
}

/** Each `<style>` body of the page (not scripts or comments), as [start, end] offsets into the html. */
function styles(html: string): [number, number][] {
  const out: [number, number][] = [];
  const open = /<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script\s*>|<style\b[^>]*>/gi;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    if (!/^<style/i.test(m[0])) continue;
    const start = m.index + m[0].length;
    const close = html.toLowerCase().indexOf("</style", start);
    const end = close < 0 ? html.length : close;
    out.push([start, end]);
    open.lastIndex = end;
  }
  return out;
}

const ACCENT = /(--accent\s*:\s*)([^;}]+)/g;
const SOFT = /(--accent-soft\s*:\s*)([^;}]+)/g;
const ON = /(--on-accent\s*:\s*)([^;}]+)/g;
const FONT = /((?<![\w-])font-family\s*:\s*)([^;}]+)/g;

const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** The app's accent and typeface as its style says now, named when they are one of the choices here. */
export function readLook(html: string): { accent: string | null; font: string | null; type: string | null } {
  const css = styles(html).map(([a, b]) => html.slice(a, b)).join("\n");
  const accent = new RegExp(ACCENT.source).exec(css)?.[2].trim() ?? null;
  const font = new RegExp(FONT.source).exec(css)?.[2].trim() ?? null;
  const type = font ? TYPES.find((t) => squash(t.value) === squash(font))?.name ?? (/system-ui/i.test(font) ? "System" : null) : null;
  return { accent: accent && isHex(accent) ? accent.toLowerCase() : accent, font, type };
}

export type LookResult = { html: string } | { miss: ("accent" | "font")[] };

/**
 * Writes a look into the page's own style: every `--accent` (light and dark alike) takes the new colour, `--accent-soft` and
 * `--on-accent` follow it, and every `font-family` that says what the base one says takes the new typeface (so code set in a
 * monospace font stays monospace). Says which part it could not find instead of guessing.
 */
export function applyLook(html: string, look: Look): LookResult {
  const blocks = styles(html);
  const css = blocks.map(([a, b]) => html.slice(a, b)).join("\n");
  const miss: ("accent" | "font")[] = [];
  const wantAccent = look.accent !== undefined && isHex(look.accent);
  const base = new RegExp(FONT.source).exec(css)?.[2].trim();
  const wantFont = look.font !== undefined && TYPES.some((t) => t.value === look.font);
  if (wantAccent && !new RegExp(ACCENT.source).test(css)) miss.push("accent");
  if (wantFont && !base) miss.push("font");
  if (miss.length) return { miss };
  let out = "";
  let at = 0;
  for (const [a, b] of blocks) {
    let part = html.slice(a, b);
    if (wantAccent && look.accent) {
      const hex = look.accent.toLowerCase();
      part = part.replace(ACCENT, (_m, k: string) => `${k}${hex}`)
        .replace(SOFT, (_m, k: string) => `${k}${accentSoft(hex)}`)
        .replace(ON, (_m, k: string) => `${k}${onAccent(hex)}`);
    }
    if (wantFont && look.font && base) {
      const font = look.font;
      part = part.replace(FONT, (m, k: string, v: string) => (squash(v) === squash(base) ? `${k}${font}` : m));
    }
    out += html.slice(at, a) + part;
    at = b;
  }
  return { html: out + html.slice(at) };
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
 * page's root) and `font` (a typeface for the body), or with neither to put the app's own style back. It posts nothing. It must
 * not close over anything: it runs from its source text inside the frame.
 */
export function bootLook(win: Window, cfg: { channel: string }) {
  const doc = win.document;
  let set: { style: CSSStyleDeclaration; key: string; before: string; priority: string; applied: string; appliedPriority: string }[] = [];
  const put = (style: CSSStyleDeclaration, key: string, value: string) => {
    const before = style.getPropertyValue(key), priority = style.getPropertyPriority(key);
    style.setProperty(key, value);
    set.push({ style, key, before, priority, applied: style.getPropertyValue(key), appliedPriority: style.getPropertyPriority(key) });
  };
  win.addEventListener("message", (e: MessageEvent) => {
    const d = e.data;
    if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel || d.type !== "look") return;
    const root = doc.documentElement;
    for (const { style, key, before, priority, applied, appliedPriority } of set) {
      // Clear only the preview's override; the app may have updated its own declaration meanwhile.
      if (style.getPropertyValue(key) !== applied || style.getPropertyPriority(key) !== appliedPriority) continue;
      if (before || priority) style.setProperty(key, before, priority);
      else style.removeProperty(key);
    }
    set = [];
    const vars = d.vars && typeof d.vars === "object" ? (d.vars as Record<string, unknown>) : {};
    for (const [k, v] of Object.entries(vars)) {
      if (!/^--[\w-]+$/.test(k) || typeof v !== "string" || v.length > 80 || /[;{}<>]/.test(v)) continue;
      put(root.style, k, v);
    }
    if (typeof d.font === "string" && d.font.length <= 120 && !/[;{}<>]/.test(d.font) && doc.body) {
      put(doc.body.style, "font-family", d.font);
    }
  });
}
