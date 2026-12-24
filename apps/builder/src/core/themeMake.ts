// Turns a person's sentence (and optionally a link) into a Mini theme pack, using their own model.
// Pure: no DOM. The model is reached through HostModel; a page is fetched through an injected function.
import type { HostModel } from "./app/model";
import { askFailed, askModel, jsonIn, modelRefusal } from "./modelAsk";
import { base64Of, png } from "./draw/png";
import { THEME_METHOD } from "./draw/skills";
import { themeSheet } from "./draw/themeArt";
import { hueOf } from "./draw/tones";
import { bestOf, channels, contrast, hexOf, mix, toHex } from "./themeColour";
import { type Depth, DEPTHS, finishLook, finishOwn, finishTokens, type Surfaced } from "./themeFinish";

export const THEME_TOKENS = ["ground", "raised", "field", "wash", "hair", "ink", "muted", "faint", "accent", "on-accent"] as const;
export type ThemeToken = typeof THEME_TOKENS[number];
/**
 * "#rrggbb" each. `side`, the bar at the side, is a blend of the ground when the theme says nothing of its own; `side2` is the colour
 * the bar turns into at its foot and `pick` the row that is chosen, both worked out from the others when they are not given.
 */
export type ThemeTokens = Record<ThemeToken, string> & { side?: string; side2?: string; pick?: string };
/** The slow light behind Mini's welcome screen, in the words a theme pack takes (ui/shell/src/state/backdrop.ts). */
export interface MadeBackdrop { particles?: string; light?: string; glow?: number; grain?: number; density?: number; colors?: { light?: { glow: string }; dark?: { glow: string } } }
export interface MadeTheme { name: string; radius: number; /** How far cards and buttons stand off the page; "soft" when it is not said. */ depth?: Depth; light: ThemeTokens; dark: ThemeTokens; backdrop?: MadeBackdrop }
export type MakeResult = { ok: true; theme: MadeTheme; from?: "words" | "site" | "file" } | { ok: false; error: string };
export interface MakeDeps { model: HostModel; fetchPage?: (url: string) => Promise<string>; }

/** The roundest a theme pack may be (PACK_RADIUS_MAX in ui/shell/src/state/themePack.ts). */
const RADIUS_MAX = 1.5;
const TEXT_MIN = 4.5;
const MARK_MIN = 3;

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
  const side2 = hexOf(r.side2 ?? r["x-side2"]), pick = hexOf(r.pick ?? r["x-pick"]);
  return { ...t, ...(side && side !== derivedSurfaces(t).side ? { side } : {}), ...(side2 ? { side2 } : {}), ...(pick ? { pick } : {}) };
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
  const radius = typeof r.radius === "number" && Number.isFinite(r.radius) ? Math.max(0, Math.min(RADIUS_MAX, r.radius)) : 1;
  const backdrop = readBackdrop(r.backdrop);
  const depth = DEPTHS.find((d) => d === r.depth);
  return { name, radius, ...(depth ? { depth } : {}), light, dark, ...(backdrop ? { backdrop } : {}) };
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
/** The most a large surface may differ between its strongest and weakest channel (0 to 255) before it shouts. */
const LOUD = { light: 48, dark: 34 } as const;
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
    if (contrast(m.hair, m.raised) > 1.9) out.push(`In the ${mode} look, the lines (hair) are drawn too strongly. Bring them close to raised, so they are felt more than seen.`);
    const side = derivedSurfaces(m).side;
    if (m.side && contrast(side, m.ground) < 1.03 && chroma(side) - chroma(m.ground) < 6) out.push(`In the ${mode} look, the side bar and the page are the same colour. Give the side bar more of the material.`);
    // Lists and side panes are drawn on field, wash and side: a colour that is lovely on a button is tiring across half a window.
    const loud = (["ground", "raised", "field", "wash"] as const).filter((k) => chroma(m[k]) > LOUD[mode]);
    if (loud.length) out.push(`In the ${mode} look, ${loud.join(" and ")} ${loud.length > 1 ? "are" : "is"} too strongly coloured to fill half a window. Keep the hue and take most of the colour out.`);
    if (chroma(side) > LOUD[mode] * 1.5) out.push(`In the ${mode} look, the side bar is too strongly coloured to look at all day. Calm it.`);
  }
  const night = hueOf(t.dark.wash);
  if (night !== null && night >= 42 && night <= 75 && chroma(t.dark.wash) > 26) out.push("The dark surfaces are a dark yellow, which looks like mud. At night let yellow live in the accent and make the surfaces a neighbour: warm brown, deep green or ink blue.");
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

/** A mode's colours with the surfaces it leaves to Mini filled in: what its finish is worked out from. */
const surfacedOf = (t: ThemeTokens): Surfaced => ({ ...t, ...derivedSurfaces(t) });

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

function packTokens(t: ThemeTokens, depth: Depth): Record<string, string> {
  // Write the derived surfaces out, so Mini uses exactly the colours checked here.
  const { side2: _foot, pick: _pick, ...plain } = t;
  return { ...plain, ...derivedSurfaces(t), find: t.accent, "on-find": t["on-accent"], ...finishOwn(surfacedOf(t), depth) };
}

export function toPackFile(t: MadeTheme): { kind: "pack"; theme: Record<string, unknown> } {
  const depth = t.depth ?? "soft";
  const light = packTokens(t.light, depth), dark = packTokens(t.dark, depth);
  // A pack draws a control the same way in both modes, so one that reads in only one of them is left as Mini draws it.
  const both = (k: string) => { const has = k in light && k in dark; if (!has) { delete light[k]; delete dark[k]; } return has; };
  const has = { chip: both("x-chip"), tab: both("x-tab") };
  return {
    kind: "pack",
    theme: {
      format: 2,
      id: slug(t.name),
      name: t.name,
      material: "solid",
      radius: t.radius,
      ...(t.backdrop ? { backdrop: t.backdrop } : {}),
      tokens: { light, dark },
      ...finishLook(t.radius, depth, has),
    },
  };
}

export function fromPackFile(raw: unknown): MadeTheme | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { kind?: unknown; theme?: unknown };
  if (r.kind !== "pack" || !r.theme || typeof r.theme !== "object") return null;
  const th = r.theme as { name?: unknown; radius?: unknown; backdrop?: unknown; scales?: { shadows?: unknown }; tokens?: { light?: unknown; dark?: unknown } };
  if (!th.tokens || typeof th.tokens !== "object") return null;
  const shadows = th.scales?.shadows && typeof th.scales.shadows === "object" ? th.scales.shadows : {};
  const depth = DEPTHS.find((d) => d !== "soft" && Object.hasOwn(shadows, d));
  const theme = readTheme({ name: th.name, radius: th.radius, depth, backdrop: th.backdrop, light: th.tokens.light, dark: th.tokens.dark });
  return theme && { ...theme, light: chosenOnly(theme.light), dark: chosenOnly(theme.dark) };
}

/** Without the finish that was worked out for it, so that it follows when the colours are changed. */
function chosenOnly(t: ThemeTokens): ThemeTokens {
  const { side2, pick, ...plain } = t, f = finishTokens(surfacedOf(plain), "soft");
  return { ...plain, ...(side2 && side2 !== f.side2 ? { side2 } : {}), ...(pick && pick !== f.pick ? { pick } : {}) };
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
{"name": string (1 to 3 words), "radius": number from 0 (sharp corners) to ${RADIUS_MAX} (very round), "depth": ${DEPTHS.map((d) => `"${d}"`).join(" | ")}, "light": {tokens}, "dark": {tokens}, "backdrop": {...}}
Each tokens object has exactly these keys, all "#rrggbb": ${THEME_TOKENS.join(", ")}, side, side2, pick.
ground = page background; raised = cards on it; field = inputs; wash = soft hover fill; hair = thin lines; side = the bar at the side, at its top; side2 = the same bar at its foot; pick = the row that is chosen in a list;
ink = main text; muted = softer text; faint = faintest text; accent = buttons and links; on-accent = text on the accent.
backdrop: {"particles": ${BACKDROP_WORDS.particles.join("|")}, "light": ${BACKDROP_WORDS.light.join("|")}, "glow": 0 to 1, "grain": 0 to 1, "colors": {"light": {"glow": "#rrggbb"}, "dark": {"glow": "#rrggbb"}}}
Rules Mini holds you to: ink, muted and faint reach 4.5 to 1 on ground, raised, field, wash, side, side2 and pick; on-accent reaches 4.5 to 1 on accent; accent reaches 3 to 1 on ground and raised.
light is a light theme (pale ground, dark ink); dark is a dark theme (deep ground, pale ink).`;

/** Every colour of one mode for its picture, with those its finish adds; `glow` is the light behind the page. */
export function paintedOf(theme: MadeTheme, mode: "light" | "dark"): Record<string, string> {
  const t = theme[mode], f = finishTokens(surfacedOf(t), theme.depth ?? "soft");
  return { ...t, ...derivedSurfaces(t), side2: f.side2, pick: f.pick, lift: f.lift, fill: f.fill, tile: f.tile, shade: f.far.slice(0, 7), glow: theme.backdrop?.colors?.[mode]?.glow ?? t.accent };
}
const LOOK = `This is your theme on a small Mini window: light on the left, dark on the right. Look at it with the questions under "Look, then fix". If you would live with it for a year, answer with the one line @@OK. If not, fix the worst thing and answer with the whole JSON object again.`;

/** A theme that was changed after the first look is a theme nobody has seen, so it is looked at once more. */
const LOOKS = 2;
/** Shows the model its theme as a picture until it is content, twice at most. Gives the last theme that was sound. */
async function lookAgain(model: HostModel, asked: string, theme: MadeTheme, ask: string): Promise<MadeTheme> {
  let at = theme;
  try {
    for (let look = 0; look < LOOKS; look++) {
      const data = base64Of(png(themeSheet(paintedOf(at, "light"), paintedOf(at, "dark"), at)));
      let text = "";
      const messages = [{ role: "system", content: SYSTEM }, { role: "user", content: asked }, { role: "assistant", content: JSON.stringify(at) }, { role: "user", content: [{ type: "image", mediaType: "image/png", data }, { type: "text", text: LOOK }] }];
      for await (const c of model.complete(messages as never, { maxTokens: 1800, temperature: 0.7, thinking: "off", signal: new AbortController().signal })) if (c.type === "text") text += c.text; else if (c.type === "error") return at;
      const next = parseReply(text);
      if (!next || themeProblems(next).length || themeFaults(next, ask).length > themeFaults(at, ask).length || JSON.stringify(next) === JSON.stringify(at)) return at;
      at = next;
    }
  } catch { /* a model that cannot take pictures: the theme was checked and stands */ }
  return at;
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
