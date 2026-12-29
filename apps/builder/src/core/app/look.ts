// The style of one generated app (docs/design/builder-app-kit.md). The model's whole style choice is a few words on the
// plan's STYLE line: a layout, an accent, a density and a display face, and `soft` for the look new apps have. Each is checked against a table below (the accent
// may instead be the person's own colour, as one checked #rrggbb), and code writes every value from them: the accent and the text on it in light and dark, the spacing and control sizes, the
// heading face and the page width. The kit (kit.ts) is the base every new app gets in full; this module's CSS comes
// after it and only sets the variables the kit reads and the heading face.
//
// The CSS goes into the app's html as one `<style data-mini-style="focus blue regular sans">` right after <head>, so it
// survives edits, undo and install with no new plumbing, and it lands after the kit (which the preview and the installed
// page put first in <head>) and before the app's own styles. It also tells the kit and the sanitizer that the app is a
// new one. Security: only the attribute's four words are ever read back, through `parseStyle`; the element's text is
// thrown away and rewritten by `applyStyle` (sanitize.ts does it on every run), so no model text reaches it.
//
// The accent is declared on `body`, not `:root`: Mini sets its own accent inline on <html> (installedRuntime), which a
// `:root` rule cannot beat, and everything in the page inherits from body. Light and dark follow `.dark` and
// `data-theme`, which the preview and the installed page both set; the system setting counts only on a page neither set.
// Pure: no DOM, no Preact.

import { EVERYDAY_SIGNATURES } from "./everyday";
import { INSIGHTS_SIGNATURE } from "./insights";
import { WAYS_SIGNATURE } from "./ways";

export const LAYOUTS = ["focus", "list-detail", "board", "dashboard", "canvas"] as const;
export const ACCENTS = ["blue", "teal", "rust", "red"] as const;
export const DENSITIES = ["regular", "compact"] as const;
/** Also the faces an app style of a place may set (core/vibe/styles.ts): the server takes only these (service/vibe.rs `DISPLAYS`). */
export const DISPLAYS = ["sans", "book", "rounded"] as const;
/** Marks the soft look. The other words are what a few days of apps had in its place, each with a page of another kind: they are drawn soft too. */
const SOFT_WORDS: readonly string[] = ["soft", "plain", "tint", "paper", "band", "crisp", "round"];

export type Layout = (typeof LAYOUTS)[number];
export type Accent = (typeof ACCENTS)[number];
export type Density = (typeof DENSITIES)[number];
export type Display = (typeof DISPLAYS)[number];
/** A colour the person named, as `#rrggbb` (lower case). */
export type Hex = `#${string}`;
/**
 * `soft`: drawn with the kit's soft look (kitLook.ts), as every new app is. One made before it has no such word and stays as it was.
 * `of` is the id of the app style it was made in (core/vibe/styles.ts), so whoever checks the app later knows which.
 */
export type Style = { layout: Layout; accent: Accent | Hex; density: Density; display: Display; soft?: true; of?: string };

export const DEFAULT_STYLE: Style = { layout: "focus", accent: "blue", density: "regular", display: "sans" };

/** Marks the one style element Mini writes into a new app. Its value is `styleLine` of the app's style. */
export const STYLE_ATTR = "data-mini-style";

/** Each accent and the text on it, light and dark. test/app-look.test.ts holds every pair to 4.5:1 on Mini's surfaces. */
export const ACCENT_COLOURS: Readonly<Record<Accent, { light: readonly [accent: string, on: string]; dark: readonly [accent: string, on: string] }>> = {
  blue: { light: ["#2459d6", "#ffffff"], dark: ["#7aa7ff", "#0b1530"] },
  teal: { light: ["#0b7069", "#ffffff"], dark: ["#3cc7b4", "#04211d"] },
  rust: { light: ["#a8461b", "#ffffff"], dark: ["#f0915a", "#2a1206"] },
  red: { light: ["#b8232a", "#ffffff"], dark: ["#ff8a8a", "#2c0709"] },
};

export const isHex = (s: unknown): s is Hex => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);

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

/** The surfaces an accent sits on in each theme: the kit's page and card, and Mini's own (test/app-look.test.ts uses the same). */
const ACCENT_SURFACES = { light: ["#f8f8fa", "#ffffff", "#fafafb"], dark: ["#0f0f12", "#17171c", "#0c0c0e", "#18181b"] } as const; // style-ok: the generated app's surfaces, not Mini's

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => v / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return ((x ?? 0) + 0.05) / ((y ?? 0) + 0.05);
};
/** `a` mixed into `b`, `t` of the way from b to a. */
const mixHex = (a: string, b: string, t: number): Hex =>
  `#${channels(a).map((v, i) => Math.round(v * t + (channels(b)[i] ?? 0) * (1 - t)).toString(16).padStart(2, "0")).join("")}`;

/**
 * A person's colour for one theme: as given when it reads there, else moved toward black (light) or white (dark) only as
 * far as it takes for the same bars the four named accents meet: 4.5:1 as text on every surface and on its own soft fill,
 * and 4.5:1 for the text on it.
 */
export function fitAccent(hex: Hex, theme: "light" | "dark"): readonly [accent: Hex, on: string] {
  const toward = theme === "light" ? "#000000" : "#ffffff"; // style-ok: a colour for the generated app, not Mini
  for (let step = 0; step <= 20; step += 1) {
    const fill = step === 0 ? hex : mixHex(toward, hex, step / 20);
    const on = onAccent(fill);
    const reads = contrast(on, fill) >= 4.5 && ACCENT_SURFACES[theme].every((s) => contrast(fill, s) >= 4.5 && contrast(fill, mixHex(fill, s, 0.12)) >= 4.5);
    if (reads) return [fill, on];
  }
  return [toward as Hex, onAccent(toward)];
}

// ---- the soft look's colours ----------------------------------------------------------------------

/** Lightness, chroma and hue as the eye sees them (OKLCH), so the same numbers look equally soft in every hue. */
function lchOf(hex: string): [l: number, c: number, h: number] {
  const [r = 0, g = 0, b = 0] = channels(hex).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const x = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), y = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), z = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const u = 1.9779984951 * x - 2.428592205 * y + 0.4505937099 * z, v = 0.0259040371 * x + 0.7827717662 * y - 0.808675766 * z;
  return [0.2104542553 * x + 0.793617785 * y - 0.0040720468 * z, Math.hypot(u, v), Math.atan2(v, u)];
}
/** The colour of those three; one a screen cannot show loses chroma until it can. */
function lch(l: number, c: number, h: number): Hex {
  const u = c * Math.cos(h), v = c * Math.sin(h);
  const x = (l + 0.3963377774 * u + 0.2158037573 * v) ** 3, y = (l - 0.1055613458 * u - 0.0638541728 * v) ** 3, z = (l - 0.0894841775 * u - 1.291485548 * v) ** 3;
  const rgb = [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z];
  if (c > 0.002 && rgb.some((n) => n < -0.0005 || n > 1.0005)) return lch(l, c * 0.95, h);
  return `#${rgb.map((n) => Math.min(1, Math.max(0, n))).map((n) => Math.round(255 * (n <= 0.0031308 ? n * 12.92 : 1.055 * n ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * One colour in the tones that Mini's app icons are drawn in (static/skills/draw-app-icon, "Tones"): `light` for the soft fills,
 * `mid` and `strong` for shapes and bars, `deep` for what is drawn or written on `light`. `strong` can be told from a card (3:1) and
 * `deep` can be read on `light` (4.5:1). At night they keep their order and `light` is the darkest. A greyish colour stays greyish.
 */
export interface Tones { light: Hex; mid: Hex; strong: Hex; deep: Hex }
/** `near` is `light` in the hue beside it: a second light on the page and in its one large fill, as an icon has two. */
export interface SoftColours extends Tones { near: Hex; page: Hex; card: Hex; border: Hex; pale: Hex; accent: Hex; on: string; lit: Hex }
/** From reds and yellows the hue beside goes back toward rose, from the others on toward violet: never into a dull green or brown. */
const beside = (h: number): number => { const at = (((h * 180) / Math.PI) % 360 + 360) % 360; return h + ((at > 335 || at < 125 ? -42 : 42) * Math.PI) / 180; };
/* style-ok: colours for the generated app, not Mini */
export function softColours(hex: Hex, theme: "light" | "dark"): SoftColours {
  const [l, c, h] = lchOf(hex), k = Math.min(1, c / 0.1), day = theme === "light";
  /** From lightness `from`, darker by day and lighter at night only as far as `reads` asks. */
  const until = (from: number, chroma: number, reads: (x: Hex) => boolean): Hex => {
    for (let step = 0; step < 60; step += 1) {
      const at = from + (day ? -0.01 : 0.01) * step;
      if (at <= 0 || at >= 1) break;
      const x = lch(at, chroma, h);
      if (reads(x)) return x;
    }
    return day ? "#000000" : "#ffffff"; // style-ok
  };
  const card = day ? ("#ffffff" as Hex) : lch(0.228, 0.012 * k, h); // style-ok
  const page = day ? lch(0.976, 0.0095 * k, h) : lch(0.168, 0.009 * k, h);
  const light = day ? lch(0.91, 0.06 * k, h) : lch(0.37, 0.07 * k, h);
  const near = day ? lch(0.92, 0.055 * k, beside(h)) : lch(0.36, 0.065 * k, beside(h));
  const mid = day ? lch(0.79, 0.125 * k, h) : lch(0.56, 0.12 * k, h);
  const strong = until(day ? 0.67 : 0.7, 0.17 * k, (x) => contrast(x, card) >= 3);
  const deep = until(day ? 0.42 : 0.88, (day ? 0.12 : 0.06) * k, (x) => contrast(x, light) >= 4.5);
  const border = day ? lch(0.93, 0.012 * k, h) : lch(0.31, 0.016 * k, h);
  const pale = mixHex(light, card, 0.55);
  const reads = (x: Hex) => contrast(onAccent(x), x) >= 4.5 && [page, card, pale].every((on) => contrast(x, on) >= 4.5);
  const accent = until(day ? Math.min(l, 0.64) : Math.max(l, 0.74), Math.min(c, day ? 0.19 : 0.13), reads), on = onAccent(accent);
  // The main button's lighter edge: as much light as its words allow.
  const [al, ac] = lchOf(accent), lit = [0.06, 0.045, 0.03, 0.015].map((n) => lch(Math.min(0.98, al + n), ac, h)).find((x) => contrast(x, on) >= 4.5) ?? accent;
  return { light, near, mid, strong, deep, page, card, border, pale, accent, on, lit };
}

/** Spacing and control sizes the kit reads (each with today's value as its fallback, so `regular` changes nothing). */
export const DENSITY_VARS: Readonly<Record<Density, string>> = {
  regular: "--pad:32px;--gap:20px;--panel-pad:20px;--row-pad:12px;--control:36px;--field:40px",
  compact: "--pad:20px;--gap:12px;--panel-pad:14px;--row-pad:8px;--control:32px;--field:36px",
};

/** The heading face: installed system stacks only, no web fonts. `sans` keeps Mini's own face. */
export const DISPLAY_FACES: Readonly<Record<Display, string | null>> = {
  sans: null,
  book: '"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif',
  rounded: 'ui-rounded,"SF Pro Rounded","Arial Rounded MT Bold","Hiragino Maru Gothic ProN",system-ui,sans-serif',
};

/** The corners of the soft look, round as an icon's (the kit reads each with the older, smaller value as its fallback). */
const SOFT_CORNERS = "--r-panel:26px;--r-control:14px;--r-field:14px;--r-tag:999px";

/** The room of the soft look: cards and controls breathe more, and a compact app stays compact. */
const SOFT_ROOM: Readonly<Record<Density, string>> = { regular: ";--panel-pad:22px;--control:38px;--field:42px", compact: ";--panel-pad:16px" };

/** The page column: 760px for one task, 1040px where two things sit side by side. */
export const LAYOUT_WIDTH: Readonly<Record<Layout, number>> = { focus: 760, "list-detail": 1040, board: 1040, dashboard: 1040, canvas: 1040 };
/** The same in the soft look, where a board and a canvas use more of a desktop window. */
export const SOFT_WIDTH: Readonly<Record<Layout, number>> = { ...LAYOUT_WIDTH, board: 1200, canvas: 1200 };

const STYLE_OF = /^@[a-z0-9-]{1,40}$/;
const pick = <T extends string>(words: readonly string[], table: readonly T[], fallback: T): T =>
  (words.find((w) => (table as readonly string[]).includes(w)) as T | undefined) ?? fallback;

/**
 * The values from a STYLE line: any order, any case, commas or pipes allowed; a missing or unknown word keeps that field's
 * default (`base`). The accent is one of the four names or the person's own colour as `#rrggbb`, and `@id` is the app style it
 * was made in; anything else is never read.
 */
export function parseStyle(line: string | undefined, base: Style = DEFAULT_STYLE): Style {
  const words = (line ?? "")
    .toLowerCase()
    .replace(/^\s*style\s*:/, "")
    .replace(/\blist\s*[-–—/ ]?\s*detail\b/g, "list-detail")
    .split(/[\s,|;:]+/)
    .filter(Boolean);
  const of = words.find((w) => STYLE_OF.test(w))?.slice(1) ?? base.of;
  const soft = base.soft || words.some((w) => SOFT_WORDS.includes(w));
  return {
    layout: pick(words, LAYOUTS, base.layout),
    accent: (words.find((w) => isHex(w)) as Hex | undefined) ?? pick<Accent | Hex>(words, ACCENTS, base.accent),
    density: pick(words, DENSITIES, base.density),
    display: pick(words, DISPLAYS, base.display),
    ...(soft ? { soft: true as const } : {}),
    ...(of ? { of } : {}),
  };
}

/** `"focus blue regular sans soft"`: the STYLE line's value, and the marker's. */
export function styleLine(style: Style): string {
  return `${style.layout} ${style.accent} ${style.density} ${style.display}${style.soft ? " soft" : ""}${style.of ? ` @${style.of}` : ""}`;
}

const accentVars = ([accent, on]: readonly [string, string]) =>
  `--accent:${accent};--on-accent:${on};--accent-soft:color-mix(in srgb,${accent} 12%,transparent)`;

function softVars(accent: Accent | Hex, theme: "light" | "dark"): string {
  // One hue in both themes: a named accent's dark colour is its light one again.
  const c = softColours(isHex(accent) ? accent : (ACCENT_COLOURS[accent].light[0] as Hex), theme);
  return [
    `--accent:${c.accent};--on-accent:${c.on};--accent-soft:${c.pale};--accent-lit:${c.lit}`,
    `--accent-light:${c.light};--accent-near:${c.near};--accent-mid:${c.mid};--accent-strong:${c.strong};--accent-deep:${c.deep}`,
    `--page:${c.page};--card:${c.card};--border:${c.border}`,
    // Shadows are the colour itself by day and plain dark at night; what is raised in a trough is a card by day and lighter at night.
    theme === "light" ? `--soft-shade:${c.deep};--soft-raised:${c.card}` : `--soft-shade:#000000;--soft-shine:7%;--soft-raised:${c.light}`, // style-ok
  ].join(";");
}

/** The CSS for one style, written from the tables above only. It comes after the kit and sets what the kit reads. */
export function styleCss(input: Style): string {
  const style = parseStyle(styleLine(input)); // a value outside the tables (from untyped code) falls back, never reaches CSS
  const { accent, soft } = style;
  // A person's own colour is fitted to each theme (`fitAccent`); the four named accents have a tested pair for each.
  const theme = (name: "light" | "dark"): string => (soft ? softVars(accent, name) : accentVars(isHex(accent) ? fitAccent(accent, name) : ACCENT_COLOURS[accent][name]));
  const face = DISPLAY_FACES[style.display], width = (soft ? SOFT_WIDTH : LAYOUT_WIDTH)[style.layout];
  // In the soft look the heading face is also the face of its large numbers.
  const faced = soft ? "h1,h2,.result>strong,.stat-row strong" : "h1,h2";
  return [
    `body{${theme("light")};--page-max:${width}px;${DENSITY_VARS[style.density]}${soft ? `;${SOFT_CORNERS}${SOFT_ROOM[style.density]}` : ""}}`,
    `:root.dark body,:root[data-theme="dark"] body{${theme("dark")}}`,
    `@media (prefers-color-scheme:dark){:root:not(.light):not([data-theme="light"]) body{${theme("dark")}}}`,
    ...(face ? [`${faced}{font-family:${face}}`] : []),
  ].join("\n");
}

/**
 * The page structure for one layout: a short body the build prompt shows as the example to follow, with every slot
 * filled, and the helpers the app may call (kit.ts `APP_HELPERS` and blocks.ts `BLOCKS`, which code adds for the app).
 */
export function frameFor(style: Style): { markup: string; helpers: string } {
  return { markup: FRAMES[parseStyle(style.layout).layout], helpers: HELPER_SIGNATURES };
}

/** The signatures of kit.ts `HELPER_NAMES`, as the model reads them. app-look.test.ts checks that they are the same names. */
export const HELPER_SIGNATURES = [
  'uid() -> "m4k2x9ab3f": a new id, for something that is not a table record',
  'load(key, fallback) -> the value saved under "app:"+key, or fallback; save(key, value) -> true, or false if it could not',
  "demo(examples) -> copies marked demo: true, for examples outside the tables; real(list) -> any list without its examples (export and reminders take real(list))",
  'days(records, "date", "amount", 14) -> [{ day: "2026-12-05", label: "Dec 5", value: 0 }, ...], oldest first, a day with nothing is 0',
  "ticks(max, 4) -> { top: 100, values: [0, 25, 50, 75, 100] }: a round chart axis",
  "Finished, tested blocks. Use them instead of writing your own form fields, board, calendar, chart or filter; give each its own empty <div>, call it again to redraw, and never name a variable or function of yours like one:",
  'const form = fields(div, "leads", record or {}) -> the labelled inputs alone, for a form that is no dialog; leads.add(form.read()) or leads.update(id, form.read(), opened) in try/catch with form.error(err.message); form.focus(), form.dirty(). Call it when the form opens, not at each redraw',
  ...EVERYDAY_SIGNATURES,
  WAYS_SIGNATURE,
  INSIGHTS_SIGNATURE,
  'board(div, { columns: ["New", "Won"], records, by: "stage", title: (r) => r.company, sub: (r) => r.owner, onMove: (id, column) => leads.update(id, { stage: column }), onOpen: (id) => editor("leads", leads.get(id)) }): drag, keys and a Move menu, with Undo',
  'month(div, { records, date: "due", end: "until", title: (r) => r.name, at: "2026-12", onMove: (id, values) => leads.update(id, values), onOpen: (id) => ..., onDay: ("2026-12-24") => ..., onMonth: ("2027-01") => ... }): onMove makes records movable, with Undo',
  'chart(div, { rows: [{ label, value }], kind: "bars", "line" or "split" (shares of a total), format: (v) => money(v), label: "Spending per day" })',
  'picker(div, { options: ["All", "Open"], value, onPick: (v) => ..., label: "Show" }): a filter; undoToast("Lead removed", () => leads.restore(removed))',
].join("\n");

const APP_MARK = '<span class="mark-tile app-mark" data-icon="SUBJECT" aria-hidden="true"></span>';
const HEADER = (action: string) => `  <header class="toolbar">${APP_MARK}<div class="grow"><h1>Title</h1><p class="sub">What matters today, in one line</p></div><button class="button primary" id="add" data-icon="plus">${action}</button></header>`;
/** Only for an app of two or more views, which most are. */
const VIEWS = (second: string, first = "overview") => [
  "  <!-- with two or more views: -->",
  `  <nav class="view-tabs side" role="tablist" aria-label="Views"><button role="tab" aria-selected="${first === "overview"}" data-view="overview" data-icon="home">Overview</button><button role="tab" aria-selected="${first === "items"}" data-view="items" data-icon="list">${second} <span class="count">3</span></button><button role="tab" aria-selected="false" data-view="insights" data-icon="chart">Insights</button></nav>`,
].join("\n");
const OVERVIEW = (hidden = "") => [
  `  <section data-tab="overview" class="overview"${hidden}>`,
  '    <section class="panel two-thirds"><div class="toolbar"><h2 class="grow">Needs you now</h2><span class="tag" data-tone="bad">2 late</span></div><ul class="list"><!-- rows with their action --></ul></section>',
  '    <section class="panel lead-panel"><p class="result"><span class="sub">Left this month</span><strong class="digits">$140.00</strong></p><div class="meter-bar" role="progressbar" aria-label="Share of the budget" style="--v:0.62"></div><p class="sub">$12.40 less than last month</p></section>',
  '    <section class="panel half"><h2>Next seven days</h2><!-- a strip of days or a list --></section>',
  '    <section class="panel half"><h2>Last 14 days</h2><div id="per-day"></div></section><!-- chart(perDay, { rows: days(...), ... }) -->',
  "  </section>",
].join("\n");
const INSIGHTS = '  <section data-tab="insights" hidden><div id="insights"></div></section><!-- insights(insightsDiv, ...) draws the whole view -->';
const ART = '<svg class="art" viewBox="0 0 240 160" aria-hidden="true"><use href="#art-empty"></use></svg>';
const EMPTY = `<div class="empty" id="empty" hidden>${ART}<h2>Nothing here yet</h2><p>One line on what to add.</p></div>`;
const MORE = '<button class="button quiet" id="more" aria-haspopup="menu">More</button>';
const ROW = '<li class="item"><span class="mark-tile" data-tone="teal" aria-hidden="true">Wo</span><span class="two-line"><strong>Name</strong><span class="sub">Detail</span></span><span class="tag" data-tone="good">State</span><strong class="digits">12</strong></li>';

const FRAMES: Readonly<Record<Layout, string>> = {
  focus: [
    '<main class="page">',
    `  <header class="toolbar">${APP_MARK}<div class="grow"><h1>Title</h1><p class="sub">One line on what this does</p></div>${MORE}</header>`,
    '  <section class="panel center">',
    "    <!-- the picture of the app's own data, or the result as one large number -->",
    '    <p class="result big"><span class="sub">Result label</span><strong class="digits" id="result">0</strong></p>',
    '    <div class="toolbar"><button class="button primary" id="go">Main action</button><button class="button" id="second">Other action</button></div>',
    "  </section>",
    '  <div class="stat-row"><div><span class="sub">This week</span><strong id="week">12</strong></div><div><span class="sub">Best day</span><strong id="best">Tue</strong></div></div>',
    `  <section class="panel"><h2>History</h2><ul class="list" id="items">${ROW}</ul>`,
    `  ${EMPTY}</section>`,
    "</main>",
  ].join("\n"),
  "list-detail": [
    '<main class="page">',
    HEADER("New item"),
    VIEWS("Items"),
    OVERVIEW(),
    '  <section data-tab="items" hidden>',
    '  <div class="panes" id="panes"><!-- set data-view="detail" to show the item on a narrow screen -->',
    '    <section class="panel pane-index" aria-label="All items">',
    '      <div id="find"></div><!-- finder(find, ...) -->',
    '      <ul class="list" id="items"><li class="item" aria-current="true"><button class="button quiet grow" data-id="a1"><span class="mark-tile" data-tone="amber" aria-hidden="true">Na</span><span class="two-line"><strong>Item name</strong><span class="sub">What tells it apart</span></span></button><span class="sub">value</span></li></ul>',
    `      ${EMPTY}`,
    "    </section>",
    '    <section class="panel pane-detail" aria-label="Selected item">',
    '      <button class="button quiet back" id="back">Back</button>',
    '      <div class="toolbar"><h2 class="grow" id="name">Item name</h2><button class="button" id="edit">Edit</button></div>',
    '      <div class="stat-row"><div><span class="sub">Field label</span><strong id="value">Value</strong></div><div><span class="sub">Field label</span><strong>Value</strong></div></div>',
    "      <!-- the rest of the item: text, steps or a list, open and not in more cards -->",
    `      <div class="toolbar">${MORE}</div>`,
    "    </section>",
    "  </div>",
    "  </section>",
    INSIGHTS,
    "</main>",
  ].join("\n"),
  board: [
    '<main class="page">',
    HEADER("Add card"),
    VIEWS("Board", "items"),
    OVERVIEW(" hidden"),
    '  <section data-tab="items">',
    '  <div class="toolbar"><div id="find" class="grow"></div><span class="sub" id="count">9 cards, 2 late</span></div><!-- finder(find, ...): the board draws what it lets through -->',
    '  <div id="board"></div><!-- board(boardDiv, { ... }) draws the lanes, counts, cards and the ways to move them, or recordViews(...) with first: "board" -->',
    `  ${EMPTY}`,
    "  </section>",
    INSIGHTS,
    "</main>",
  ].join("\n"),
  dashboard: [
    '<main class="page">',
    HEADER("Add entry"),
    VIEWS("Entries"),
    OVERVIEW(),
    `  <section data-tab="items" hidden><section class="panel"><div id="find"></div><!-- finder(find, ...) --><ul class="list" id="items">${ROW}</ul>`,
    `  ${EMPTY}</section></section>`,
    INSIGHTS,
    "</main>",
  ].join("\n"),
  canvas: [
    '<main class="page">',
    `  <header class="toolbar">${APP_MARK}<h1 class="grow">Title</h1><button class="button" id="undo" data-icon="undo">Undo</button><button class="button primary" id="add">Add shape</button></header>`,
    '  <div class="workspace">',
    '    <section class="stage" aria-label="Canvas"><svg id="stage" role="img" aria-label="Drawing"><!-- each shape tabindex="0"; Enter selects it --></svg></section>',
    '    <aside class="panel inspector" aria-label="Selected shape">',
    "      <h2>Selected</h2>",
    '      <label class="label">Name<input class="field" id="name"></label>',
    '      <label class="label">Size<input class="field" type="number" id="size" min="1"></label>',
    '      <p class="sub" id="hint">Select something on the canvas to change it.</p>',
    "    </aside>",
    "  </div>",
    "</main>",
  ].join("\n"),
};

// ---- the element in the app's html ----------------------------------------------------------------

// Scripts are set aside before any search, so the marker inside a JavaScript string is never read or edited.
const SCRIPT_RE = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;
const MASK = "\uE001";
const MASK_RE = new RegExp(`${MASK}(\\d+)${MASK}`, "g");
const MASK_RE_ALL = new RegExp(MASK, "g");

function withScriptsAside(html: string, edit: (markup: string) => string): string {
  const scripts: string[] = [];
  // The mask character is private-use and never in real markup; any already there is dropped so it cannot pose as a mask.
  const masked = html.replace(MASK_RE_ALL, "").replace(SCRIPT_RE, (whole) => `${MASK}${scripts.push(whole) - 1}${MASK}`);
  return edit(masked).replace(MASK_RE, (_, i: string) => scripts[Number(i)] ?? "");
}

/** The element `applyStyle` writes for `style`. */
export const styleElement = (style: Style) => `<style ${STYLE_ATTR}="${styleLine(parseStyle(styleLine(style)))}">\n${styleCss(style)}\n</style>`;
// parseStyle(styleLine(x)) maps any value outside the tables (from untyped code) back to a table value.

/** True when a style element's attribute text carries the marker, in any case or spelling a browser reads as that attribute. */
export const isMarked = (attrs: string): boolean => attrsOf(attrs).has(STYLE_ATTR);

/**
 * `html` with exactly one code-written style element, right after <head> (a <head> is made if there is none). Any
 * element already marked, wherever it is and whatever it holds, is removed first, so running this twice changes nothing.
 */
export function applyStyle(html: string, style: Style): string {
  const element = styleElement(style);
  return withScriptsAside(html, (markup) => {
    const clean = editStyles(markup, (el) => (isMarked(el.attrs) ? "" : null));
    const head = /<head\b[^>]*>/i.exec(clean);
    if (head) return insertAt(clean, head.index + head[0].length, element);
    const open = /<html\b[^>]*>/i.exec(clean) ?? /^\s*<!doctype[^>]*>/i.exec(clean);
    return insertAt(clean, open ? open.index + open[0].length : 0, `<head>${element}</head>`);
  });
}

/** The style a saved app was made with, from its marker's four words only; null for an app made before styles. */
export function readStyle(html: string): Style | null {
  for (const el of styleElements(html)) {
    const words = attrsOf(el.attrs).get(STYLE_ATTR);
    if (words !== undefined) return parseStyle(words);
  }
  return null;
}

/**
 * The look a change wrote into the style element itself: its marker's words, or another `--accent`. That element is written by
 * code, so without this a model that answers "make it green" there would see its green put back to what it was.
 */
export function styleWritten(html: string, was: Style): Style {
  const accentIn = (css: string) => /--accent\s*:\s*(#[0-9a-f]{6})\b/i.exec(css)?.[1]?.toLowerCase();
  for (const el of styleElements(html)) {
    const words = attrsOf(el.attrs).get(STYLE_ATTR);
    if (words === undefined) continue;
    const marked = parseStyle(words, was), own = accentIn(el.css);
    return marked.accent === was.accent && own && own !== accentIn(styleCss(was)) ? { ...marked, accent: own as Hex } : marked;
  }
  return was;
}

// ---- reading tags as a browser does -----------------------------------------------------------------

/** One `<style>` element: where it starts and ends in the text searched, its attribute text and its CSS. */
export interface StyleElement { start: number; end: number; attrs: string; css: string }

// Comments and scripts are passed over: a "<style" in one is text. Nothing else is, though a <title> or <textarea> holds
// only text in HTML: inside <svg> or <math> they do not, and a style there applies. Reading too many elements as styles
// only makes the sanitizer clean or replace more; reading too few would let model CSS past it.
const SKIP_RE = /<!--(?:-?>|[\s\S]*?--!?>|[\s\S]*$)|<(style|script)(?=[\s/>])/gi;

/**
 * Every <style> element in `html`, found as a browser finds it: the tag ends at the first `>` outside a quoted attribute
 * value; the CSS runs to the first `</style` followed by a space, `/` or `>`, or to the end of the page when there is none;
 * `<style-x>` is another element; and a "<style" inside a comment or a script is text. Every reader
 * of style elements in the app engine (this module, sanitize.ts, kit.ts, core/look.ts) uses this one, so they all agree
 * on which element is which and on what each one's attributes are.
 */
export function styleElements(html: string): StyleElement[] {
  const out: StyleElement[] = [];
  SKIP_RE.lastIndex = 0;
  for (let m = SKIP_RE.exec(html); m; m = SKIP_RE.exec(html)) {
    const name = m[1]?.toLowerCase();
    if (!name) continue; // a comment
    const from = m.index + m[0].length;
    const tag = readTag(html, from);
    if (tag.end < 0) break; // a tag never closed: the browser makes no element of it, and nothing after it is markup
    const close = new RegExp(`</${name}(?=[\\s/>])`, "gi");
    close.lastIndex = tag.end + 1;
    const c = close.exec(html);
    const textEnd = c ? c.index : html.length;
    const closeEnd = c ? readTag(html, c.index + c[0].length).end : -1;
    const end = closeEnd < 0 ? html.length : closeEnd + 1;
    if (name === "style") out.push({ start: m.index, end, attrs: html.slice(from, tag.end), css: html.slice(tag.end + 1, textEnd) });
    SKIP_RE.lastIndex = end;
  }
  return out;
}

/** `html` with each style element replaced by what `edit` returns for it; null keeps the element as it is. */
export function editStyles(html: string, edit: (el: StyleElement) => string | null): string {
  let out = "";
  let at = 0;
  for (const el of styleElements(html)) {
    const next = edit(el);
    if (next === null) continue;
    out += html.slice(at, el.start) + next;
    at = el.end;
  }
  return out + html.slice(at);
}

/**
 * A tag's attributes, read one after another as a browser reads them: a name, then an optional quoted or bare value. The
 * first of a repeated name wins. Text inside a quoted value is never taken for another attribute. Every reader of
 * attributes in the app engine uses this one (sanitize.ts too), so the style element is told apart the same way everywhere.
 */
export function attrsOf(attrs: string): Map<string, string> {
  return readTag(`${attrs}>`, 0).attrs;
}

const isSpace = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";

/**
 * Reads a tag's attributes from `at` (just after its name) the way the HTML tokenizer does: names end at a space, `/`, `>`
 * or `=` (a first character of `=` stays in the name), a value is quoted or runs to a space or `>`, and only a `>` outside
 * a quoted value ends the tag. `end` is that `>`'s offset, or -1 when the text ends first.
 */
function readTag(text: string, at: number): { end: number; attrs: Map<string, string> } {
  const attrs = new Map<string, string>();
  const n = text.length;
  let i = at;
  while (i < n) {
    while (i < n && (isSpace(text[i]) || text[i] === "/")) i++;
    if (i >= n) break;
    if (text[i] === ">") return { end: i, attrs };
    let j = i + 1;
    while (j < n && !isSpace(text[j]) && text[j] !== "/" && text[j] !== ">" && text[j] !== "=") j++;
    const name = text.slice(i, j).toLowerCase();
    i = j;
    while (i < n && isSpace(text[i])) i++;
    let value = "";
    if (text[i] === "=") {
      i++;
      while (i < n && isSpace(text[i])) i++;
      const quote = text[i];
      if (quote === '"' || quote === "'") {
        const close = text.indexOf(quote, i + 1);
        if (close < 0) return { end: -1, attrs };
        value = text.slice(i + 1, close);
        i = close + 1;
      } else {
        let k = i;
        while (k < n && !isSpace(text[k]) && text[k] !== ">") k++;
        value = text.slice(i, k);
        i = k;
      }
    }
    if (!attrs.has(name)) attrs.set(name, value);
  }
  return { end: -1, attrs };
}

function insertAt(text: string, at: number, insert: string): string {
  return text.slice(0, at) + insert + text.slice(at);
}
