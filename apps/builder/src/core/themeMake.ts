// Turns a person's sentence (and optionally a link) into a Mini theme pack, using their own model.
// Pure: no DOM. The model is reached through HostModel; a page is fetched through an injected function.
import type { HostModel } from "./app/model";
import { askFailed, askModel, jsonIn, modelRefusal } from "./modelAsk";
import { base64Of, png } from "./draw/png";
import { THEME_METHOD } from "./draw/skills";
import { themeSheet } from "./draw/themeArt";
import { hueOf } from "./draw/tones";

export const THEME_TOKENS = ["ground", "raised", "field", "wash", "hair", "ink", "muted", "faint", "accent", "on-accent"] as const;
export type ThemeToken = typeof THEME_TOKENS[number];
/** "#rrggbb" each. `side`, the bar at the side, is a blend of the ground when the theme says nothing of its own. */
export type ThemeTokens = Record<ThemeToken, string> & { side?: string };
/** The slow light behind Mini's welcome screen, in the words a theme pack takes (ui/shell/src/state/backdrop.ts). */
export interface MadeBackdrop { particles?: string; light?: string; glow?: number; grain?: number; density?: number; colors?: { light?: { glow: string }; dark?: { glow: string } } }
export interface MadeTheme { name: string; radius: number; light: ThemeTokens; dark: ThemeTokens; backdrop?: MadeBackdrop }
export type MakeResult = { ok: true; theme: MadeTheme; from?: "words" | "site" | "file" } | { ok: false; error: string };
export interface MakeDeps { model: HostModel; fetchPage?: (url: string) => Promise<string>; }

const TEXT_MIN = 4.5;
const MARK_MIN = 3;
const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

// ---------------------------------------------------------------- colour maths
type Rgb = [number, number, number];

function hexOf(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = HEX.exec(v.trim());
  if (!m) return null;
  let h = m[1]!.toLowerCase();
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return `#${h}`;
}
const channels = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const toHex = (c: Rgb): string => "#" + c.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("");
function mix(a: string, b: string, t: number): string {
  const x = channels(a);
  const y = channels(b);
  return toHex([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * t) as Rgb);
}
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((n) => {
    const s = n / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
const bestOf = (on: string[]): string => {
  const worst = (c: string) => Math.min(...on.map((o) => contrast(c, o)));
  // style-ok: the two inks a made theme can put on its accent, written into the pack as data
  return worst("#000000") >= worst("#ffffff") ? "#000000" : "#ffffff";
};

// ---------------------------------------------------------------- reading
export function findLink(text: string): string | null {
  const m = /https?:\/\/[^\s<>"'`)\]]+/i.exec(text);
  if (!m) return null;
  return m[0].replace(/[.,;:!?]+$/, "") || null;
}

function readTokens(raw: unknown): ThemeTokens | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const ground = hexOf(r.ground);
  const ink = hexOf(r.ink);
  const accent = hexOf(r.accent);
  if (!ground || !ink || !accent) return null;
  const raised = hexOf(r.raised) ?? ground;
  const field = hexOf(r.field) ?? mix(ground, ink, 0.06);
  const wash = hexOf(r.wash) ?? field;
  const hair = hexOf(r.hair) ?? mix(ground, ink, 0.14);
  const muted = hexOf(r.muted) ?? mix(ink, ground, 0.25);
  const faint = hexOf(r.faint) ?? mix(muted, ground, 0.2);
  const onAccent = hexOf(r["on-accent"]) ?? bestOf([accent]);
  const side = hexOf(r.side);
  const t: ThemeTokens = { ground, raised, field, wash, hair, ink, muted, faint, accent, "on-accent": onAccent };
  return side && side !== derivedSurfaces(t).side ? { ...t, side } : t;
}

const BACKDROP_WORDS = { particles: ["dust", "embers", "snow", "stars", "none"], light: ["top-left", "top-right", "bottom-left", "bottom-right", "center"] } as const;
function readBackdrop(raw: unknown): MadeBackdrop | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: MadeBackdrop = {};
  for (const k of ["particles", "light"] as const) if ((BACKDROP_WORDS[k] as readonly unknown[]).includes(r[k])) out[k] = r[k] as string;
  for (const k of ["glow", "grain", "density"] as const) { const v = r[k]; if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.max(0, Math.min(1, v)); }
  const c = (r.colors && typeof r.colors === "object" ? r.colors : {}) as Record<string, { glow?: unknown } | undefined>;
  const light = hexOf(c.light?.glow), dark = hexOf(c.dark?.glow);
  if (light || dark) out.colors = { ...(light ? { light: { glow: light } } : {}), ...(dark ? { dark: { glow: dark } } : {}) };
  return Object.keys(out).length ? out : undefined;
}

export function readTheme(raw: unknown): MadeTheme | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const light = readTokens(r.light);
  const dark = readTokens(r.dark);
  if (!light || !dark) return null;
  const name = typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 40) : "My theme";
  const radius = typeof r.radius === "number" && Number.isFinite(r.radius) ? Math.max(0, Math.min(2, r.radius)) : 1;
  const backdrop = readBackdrop(r.backdrop);
  return { name, radius, light, dark, ...(backdrop ? { backdrop } : {}) };
}

const parseReply = (text: string): MadeTheme | null => readTheme(jsonIn(text));

// ---------------------------------------------------------------- readability
const SURFACES = ["ground", "raised", "field", "wash"] as const;
const MODE_WORDS = { light: "light", dark: "dark" } as const;

function modeProblems(t: ThemeTokens, mode: "light" | "dark"): string[] {
  const out: string[] = [];
  const m = MODE_WORDS[mode];
  const all = allSurfaces(t);
  const weakText = (["ink", "muted", "faint"] as const).filter((k) => all.some((s) => contrast(t[k], s) < SAFE_TEXT));
  if (!weakText.includes("ink") && all.some((s) => contrast(ink2Of(t), s) < SAFE_TEXT)) weakText.unshift("ink");
  const names: Record<string, string> = { ink: "the main text", muted: "the softer text", faint: "the faintest text" };
  for (const k of weakText) out.push(`In the ${m} look, ${names[k]} is hard to read on the background.`);
  if (contrast(t["on-accent"], t.accent) < TEXT_MIN) out.push(`In the ${m} look, the text on the accent colour is hard to read.`);
  if (contrast(t.accent, t.ground) < MARK_MIN || contrast(t.accent, t.raised) < MARK_MIN) {
    out.push(`In the ${m} look, the accent colour is too close to the background to stand out.`);
  }
  return out;
}

export function themeProblems(t: MadeTheme): string[] {
  return [...modeProblems(t.light, "light"), ...modeProblems(t.dark, "dark")];
}

const chroma = (hex: string): number => { const c = channels(hex); return Math.max(...c) - Math.min(...c); };
const PLAIN_ASK = /\b(?:gr[ae]y|black|white|mono\w*|neutral|plain|minimal\w*|no colou?r)\b/i;
/**
 * What makes a theme weak though it reads well, in sentences for the model: the look a person would call bland or broken. These are
 * worth one more try, never a refusal.
 */
export function themeFaults(t: MadeTheme, ask = ""): string[] {
  const out: string[] = [];
  for (const mode of ["light", "dark"] as const) {
    const m = t[mode];
    if (contrast(m.raised, m.ground) < 1.02 && contrast(m.hair, m.raised) < 1.12) out.push(`In the ${mode} look, cards do not lift off the page: move raised a visible step from ground.`);
  }
  if (!PLAIN_ASK.test(ask) && [t.light, t.dark].every((m) => chroma(m.ground) < 3 && chroma(m.raised) < 3)) out.push("Every surface is plain grey, so only the buttons carry the mood. Tint ground, raised, field and side with the hue of the material.");
  const a = hueOf(t.light.accent), b = hueOf(t.dark.accent);
  if (a !== null && b !== null && Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) > 55) out.push("The light and the dark accent are two different colours. Keep one, lighter in the dark look.");
  return out;
}

function nudge(from: string, on: string[], min: number, target?: string): string {
  const to = target ?? bestOf(on);
  for (let i = 0; i <= 20; i++) {
    const c = mix(from, to, i / 20);
    if (on.every((o) => contrast(c, o) >= min)) return c;
  }
  return to;
}

/** The surfaces Mini derives from a pack when they are not given (same blends as the shell's readPalette). */
function derivedSurfaces(t: ThemeTokens): { raised2: string; desk: string; side: string } {
  return { raised2: mix(t.raised, t.ink, 0.03), desk: mix(t.ground, t.ink, 0.08), side: t.side ?? mix(t.ground, t.ink, 0.04) };
}

/** Mini's softened ink; it has to stay readable on every surface too. */
const ink2Of = (t: ThemeTokens): string => mix(t.ink, t.ground, 0.08);

// A hair above the shell's 4.5:1 so rounding in its own blend never tips a pass into a refusal.
const SAFE_TEXT = TEXT_MIN + 0.1;

function allSurfaces(t: ThemeTokens): string[] {
  return [...SURFACES.map((s) => t[s]), ...Object.values(derivedSurfaces(t))];
}

function fixTokens(t: ThemeTokens): ThemeTokens {
  const o = { ...t };
  o.accent = nudge(o.accent, [o.ground, o.raised], MARK_MIN);
  o["on-accent"] = nudge(o["on-accent"], [o.accent], TEXT_MIN);
  // Derived surfaces lean toward ink, so moving ink moves them; settle in a few passes.
  for (let pass = 0; pass < 4; pass++) {
    const surfaces = allSurfaces(o);
    for (const k of ["ink", "muted", "faint"] as const) o[k] = nudge(o[k], surfaces, SAFE_TEXT);
    const to = bestOf(surfaces);
    for (let i = 0; i <= 20 && !surfaces.every((s) => contrast(ink2Of(o), s) >= SAFE_TEXT); i++) o.ink = mix(o.ink, to, 0.15);
    const after = allSurfaces(o);
    const ok = (["ink", "muted", "faint"] as const).every((k) => after.every((s) => contrast(o[k], s) >= SAFE_TEXT))
      && after.every((s) => contrast(ink2Of(o), s) >= SAFE_TEXT);
    if (ok) break;
  }
  return o;
}

function autoFix(t: MadeTheme): MadeTheme {
  return { ...t, light: fixTokens(t.light), dark: fixTokens(t.dark) };
}

// ---------------------------------------------------------------- pack file
function slug(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return ("my-" + (s || "theme")).slice(0, 30).replace(/-+$/, "");
}

function packTokens(t: ThemeTokens): Record<string, string> {
  // Write the derived surfaces out, so Mini uses exactly the colours checked here.
  return { ...t, ...derivedSurfaces(t), find: t.accent, "on-find": t["on-accent"] };
}

export function toPackFile(t: MadeTheme): { kind: "pack"; theme: Record<string, unknown> } {
  return {
    kind: "pack",
    theme: {
      id: slug(t.name),
      name: t.name,
      material: "solid",
      radius: t.radius,
      ...(t.backdrop ? { backdrop: t.backdrop } : {}),
      tokens: { light: packTokens(t.light), dark: packTokens(t.dark) },
    },
  };
}

export function fromPackFile(raw: unknown): MadeTheme | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { kind?: unknown; theme?: unknown };
  if (r.kind !== "pack" || !r.theme || typeof r.theme !== "object") return null;
  const th = r.theme as { name?: unknown; radius?: unknown; backdrop?: unknown; tokens?: { light?: unknown; dark?: unknown } };
  if (!th.tokens || typeof th.tokens !== "object") return null;
  return readTheme({ name: th.name, radius: th.radius, backdrop: th.backdrop, light: th.tokens.light, dark: th.tokens.dark });
}

// ---------------------------------------------------------------- the page
function pageHints(html: string): string {
  const parts: string[] = [];
  const meta = /<meta[^>]+name=["']theme-color["'][^>]*>/i.exec(html)?.[0];
  const metaColour = meta && /content=["']([^"']+)["']/i.exec(meta)?.[1];
  if (metaColour) parts.push(`The page's own theme colour: ${metaColour}`);
  const counts = new Map<string, number>();
  const bump = (h: string | null) => h && counts.set(h, (counts.get(h) ?? 0) + 1);
  for (const m of html.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi)) bump(hexOf(m[0]));
  for (const m of html.matchAll(/rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/gi)) {
    bump(toHex([Number(m[1]), Number(m[2]), Number(m[3])]));
  }
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c, n]) => `${c} (${n}x)`);
  if (top.length) parts.push(`Colours used most on the page: ${top.join(", ")}`);
  const fonts = new Set<string>();
  for (const m of html.matchAll(/font-family\s*:\s*([^;}{]+)/gi)) {
    const first = m[1]!.split(",")[0]!.replace(/!important/gi, "").replace(/["']/g, "").trim();
    if (first && !/^(inherit|initial|unset|var\()/i.test(first)) fonts.add(first);
    if (fonts.size >= 4) break;
  }
  if (fonts.size) parts.push(`Fonts: ${[...fonts].join(", ")}`);
  return parts.join("\n").slice(0, 1500);
}

// ---------------------------------------------------------------- the model
const SYSTEM = `You design colour themes for Mini, a desktop app platform.

${THEME_METHOD}

HOW TO ANSWER
Reply with ONLY one JSON object, no words around it:
{"name": string (1 to 3 words), "radius": number from 0 (sharp corners) to 2 (very round), "light": {tokens}, "dark": {tokens}, "backdrop": {...}}
Each tokens object has exactly these keys, all "#rrggbb": ${THEME_TOKENS.join(", ")}, side.
ground = page background; raised = cards on it; field = inputs; wash = soft hover fill; hair = thin lines; side = the bar at the side;
ink = main text; muted = softer text; faint = faintest text; accent = buttons and links; on-accent = text on the accent.
backdrop: {"particles": ${BACKDROP_WORDS.particles.join("|")}, "light": ${BACKDROP_WORDS.light.join("|")}, "glow": 0 to 1, "grain": 0 to 1, "colors": {"light": {"glow": "#rrggbb"}, "dark": {"glow": "#rrggbb"}}}
Rules Mini holds you to: ink, muted and faint reach 4.5 to 1 on ground, raised, field, wash and side; on-accent reaches 4.5 to 1 on accent; accent reaches 3 to 1 on ground and raised.
light is a light theme (pale ground, dark ink); dark is a dark theme (deep ground, pale ink).`;

/** Every colour of one mode, with the side bar's, for its picture. */
export const paintedOf = (t: ThemeTokens): Record<string, string> => ({ ...t, side: derivedSurfaces(t).side });
const LOOK = `This is your theme on a small Mini window: light on the left, dark on the right. Look at it with the questions under "Look, then fix". If you would live with it for a year, answer with the one line @@OK. If not, fix the worst thing and answer with the whole JSON object again.`;

/** Shows the model its theme as a picture, once. Gives the theme it drew after seeing it when that one is sound, else the one it had. */
async function lookAgain(model: HostModel, asked: string, theme: MadeTheme, ask: string): Promise<MadeTheme> {
  try {
    const data = base64Of(png(themeSheet(paintedOf(theme.light), paintedOf(theme.dark), theme.radius)));
    let text = "";
    const messages = [{ role: "system", content: SYSTEM }, { role: "user", content: asked }, { role: "assistant", content: JSON.stringify(theme) }, { role: "user", content: [{ type: "image", mediaType: "image/png", data }, { type: "text", text: LOOK }] }];
    for await (const c of model.complete(messages as never, { maxTokens: 1800, temperature: 0.7, thinking: "off", signal: new AbortController().signal })) if (c.type === "text") text += c.text; else if (c.type === "error") return theme;
    const next = parseReply(text);
    return next && !themeProblems(next).length && themeFaults(next, ask).length <= themeFaults(theme, ask).length ? next : theme;
  } catch {
    return theme; // a model that cannot take pictures: the theme was checked and stands
  }
}

const ask1 = (model: HostModel, user: string): Promise<string> => askModel(model, SYSTEM, user, { maxTokens: 1800 });

export async function makeTheme(deps: MakeDeps, ask: string, previous?: MadeTheme): Promise<MakeResult> {
  const words = ask.trim();
  if (!words) return { ok: false, error: "Tell me what the theme should feel like." };
  const no = await modelRefusal(deps.model);
  if (no) return { ok: false, error: no };

  const link = findLink(words);
  let from: "words" | "site" = "words";
  let hints = "";
  if (link && deps.fetchPage) {
    try {
      const page = await deps.fetchPage(link);
      let file: MadeTheme | null = null;
      try {
        file = fromPackFile(JSON.parse(page));
      } catch {
        /* not JSON: an ordinary page */
      }
      if (file) return { ok: true, theme: file, from: "file" };
      hints = pageHints(page);
      if (hints) from = "site";
    } catch {
      /* the page could not be read: carry on with the words alone */
    }
  }

  const sentence = (link ? words.replace(link, "").trim() : words) || "Match the look of the page.";
  const parts = [`What the person wants: ${sentence}`];
  if (hints) parts.push(`Hints taken from the page they linked (use as inspiration, not a copy):\n${hints}`);
  if (previous) parts.push(`Change this current theme to fit the request, keeping what they did not ask to change:\n${JSON.stringify(previous)}`);
  const base = parts.join("\n\n");

  try {
    let theme = parseReply(await ask1(deps.model, base));
    let problems = theme ? [...themeProblems(theme), ...themeFaults(theme, sentence)] : ["The reply was not a theme in the right shape."];
    if (!theme || problems.length) {
      const again = `${base}\n\nYour last answer had problems. Fix them and reply with only the JSON object:\n- ${problems.join("\n- ")}`;
      const second = parseReply(await ask1(deps.model, again));
      if (second) theme = second;
      problems = theme ? themeProblems(theme) : [];
    }
    if (!theme) return { ok: false, error: "I could not make a theme from that. Try describing it in a few other words." };
    if (problems.length) theme = autoFix(theme);
    else theme = await lookAgain(deps.model, base, theme, sentence);
    return { ok: true, theme, from };
  } catch (e) {
    return { ok: false, error: askFailed(e) };
  }
}

/** Best-effort real fetch for Builder, through Mini's network access. Throws when there is none. */
export async function defaultFetchPage(url: string): Promise<string> {
  const { mini } = (await import("@mini/sdk")) as unknown as { mini: { net?: { fetch?: (u: string) => Promise<{ ok: boolean; text(): Promise<string> }> } } };
  if (!mini?.net?.fetch) throw new Error("This page cannot be read from here.");
  const res = await mini.net.fetch(url);
  if (!res.ok) throw new Error("The page did not open.");
  return (await res.text()).slice(0, 400_000);
}
