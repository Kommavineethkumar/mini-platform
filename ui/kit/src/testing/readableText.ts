// A static readability check for a stylesheet folder, for the kit, the shell and every app (`unreadable(dir)` in a test expects []).
// It reads what a rule itself says about its text, light and dark, from tokens.css, and reports:
//   ink      text drawn in a fill colour (--accent, --agent, --warn…) that has a readable twin (--accent-text, --agent-ink, --warn-ink…)
//   dimmed   text whose colour and `opacity` in the same rule composite to less than 4.5:1 on a surface it can sit on
//   on-fill  light ink on a raw fill (--on-accent on --accent, white on --ok) where the fill made for text (--accent-fill, --ok-fill) exists
// Icons, dots and marks only need 3:1 (WCAG 1.4.11): a rule whose last part names one is measured against that instead. A rule that
// inherits its colour, or is white on a ground another rule paints, is not measured here: only the running page knows it.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { blendOver, contrastRatio, parseColor, type Rgb } from "../contrast";

const tokens = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
function block(selector: string, has: string): Map<string, string> {
  for (let at = tokens.indexOf(`\n${selector} {`); at >= 0; at = tokens.indexOf(`\n${selector} {`, at + 1)) {
    const open = tokens.indexOf("{", at), out = new Map<string, string>();
    for (const m of tokens.slice(open + 1, tokens.indexOf("}", open)).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim());
    if (out.has(has)) return out;
  }
  throw new Error(`tokens.css has no "${selector}" with ${has}`);
}
const THEMES = { light: block(":root, .mini", "--ground"), dark: block(".dark, .mini.dark", "--ground") } as const;
type Theme = keyof typeof THEMES;
/** The default accent and the inks derived from it (accentText.test.ts holds those for every accent). */
const ACCENT: Record<Theme, Record<string, string>> = { light: { "--sys-accent": "#007aff", "--accent": "#007aff" }, dark: { "--sys-accent": "#0a84ff", "--accent": "#0a84ff" } }; // style-ok: the default accent as data to measure contrast with, drawn nowhere

function inkRgb(theme: Theme, value: string, depth = 0): Rgb | null {
  const name = /^var\((--[\w-]+)(?:,[^)]*)?\)$/.exec(value.trim())?.[1];
  if (name) { const v = ACCENT[theme][name] ?? THEMES[theme].get(name); return v && depth < 8 ? inkRgb(theme, v, depth + 1) : null; }
  const p = parseColor(value === "white" ? "#fff" : value); // style-ok: reads a colour, draws none
  return p && p.alpha === 1 ? p.rgb : null;
}

/** A fill as it lies on the page: a wash (--sel) is painted over --raised first. */
function ground(theme: Theme, token: string): Rgb {
  const p = parseColor(ACCENT[theme][token] ?? THEMES[theme].get(token) ?? ""), under = inkRgb(theme, "var(--raised)")!;
  return p ? blendOver(p.rgb, p.alpha, under) : inkRgb(theme, `var(${token})`) ?? under;
}

/** A fill colour used as an ink, and the ink that reads. */
export const INK_FOR: Record<string, string> = { "--accent": "--accent-text", "--sys-accent": "--accent-text", "--agent": "--agent-ink", "--warn": "--warn-ink", "--progress": "--progress-ink", "--info": "--info-ink", "--ok": "--ok-ink", "--danger": "--danger-ink", "--ns-coral": "--agent-ink", "--ns-emerald": "--ok-ink" };
/** A raw fill under light text, and the fill made for text. */
export const FILL_FOR: Record<string, string> = { "--accent": "--accent-fill", "--sys-accent": "--accent-fill", "--ok": "--ok-fill", "--danger": "--badge-red", "--sel": "--accent-fill" };

const SURFACES = ["--ground", "--side", "--raised"];
/** The last compound of a selector names a drawn mark, not text. */
const MARK = /(?:^|[\s>+~(])(?:svg|i|img)(?:[.:[#][^\s]*)?$|[-.](?:ico?n?|ic|icon|glyph|dot|mark|spark|star|ring|arc|spin|spinner|box|tick|check|bar|line|badge-dot|pip|wave|pulse|orb)(?:[.:[)][^\s]*)?$|\[data-ico?n?/i;

export interface Unreadable { at: string; selector: string; kind: "ink" | "dimmed" | "on-fill"; why: string }

/** Every rule of one stylesheet's text that this check reports. */
export function unreadableIn(source: string, file = "css"): Unreadable[] {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const out: Unreadable[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1]!.replace(/\s+/g, " ").trim(), body = m[2]!;
    if (/^(?:from|to|[\d.]+%)/.test(selector) || selector.startsWith("@")) continue;
    if (/:disabled|\[aria-disabled|\.disabled/.test(selector.replace(/:not\([^)]*\)/g, ""))) continue;
    const last = (re: RegExp) => [...body.matchAll(re)].at(-1)?.[1]?.replace(/!important/, "").trim();
    const color = last(/(?:^|[;\s])color\s*:\s*([^;]+)/g);
    if (!color) continue;
    const at = `${file}:${css.slice(0, m.index + m[1]!.length).split("\n").length}`;
    const mark = selector.split(",").every((s) => MARK.test(s.trim().replace(/::?(?:hover|active|focus(?:-visible)?|before|after)$/, "")));
    const need = mark ? 3 : 4.5;
    const token = /^var\((--[\w-]+)/.exec(color)?.[1] ?? "";
    const opacity = Number(last(/(?:^|[;\s])opacity\s*:\s*([\d.]+)/g) ?? 1);
    const bg = last(/(?:^|[;\s])background(?:-color)?\s*:\s*([^;]+)/g);
    const fill = bg && /^var\((--[\w-]+)\)$/.exec(bg)?.[1];
    if (/^var\(--on-accent\)$|^#fff(?:fff)?$|^white$/.test(color) && fill && FILL_FOR[fill]) { // style-ok: a pattern for white ink
      const low = (Object.keys(THEMES) as Theme[]).map((t) => [t, contrastRatio([1, 1, 1], ground(t, fill))] as const).filter(([, r]) => r < need);
      if (low.length) out.push({ at, selector, kind: "on-fill", why: `${low.map(([t, r]) => `${t} ${r.toFixed(2)}`).join(", ")}: use ${FILL_FOR[fill]}` });
      continue;
    }
    if (bg && !/^(?:none|transparent|inherit)$/.test(bg)) continue; // its own ground: measured by the token matrix or on the page
    if (/^#fff(?:fff)?$|^white$|^var\(--on-/.test(color)) continue; // style-ok: a pattern for light ink on a ground some other rule paints
    const low: string[] = [];
    for (const t of Object.keys(THEMES) as Theme[]) {
      const ink = inkRgb(t, color); if (!ink || opacity === 0) continue;
      const worst = Math.min(...SURFACES.map((s) => { const g = inkRgb(t, `var(${s})`)!; return contrastRatio(blendOver(ink, opacity, g), g); }));
      if (worst < need) low.push(`${t} ${worst.toFixed(2)}`);
    }
    if (low.length) out.push({ at, selector, kind: opacity < 1 ? "dimmed" : "ink", why: `${low.join(", ")}${opacity === 1 && INK_FOR[token] ? `: use ${INK_FOR[token]}` : ""}` });
  }
  return out;
}

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (n === "node_modules" || n === "dist") return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? cssFiles(p) : n.endsWith(".css") ? [p] : [];
  });
}

/** Every reported rule under `dir`, as "file:line selector (why)". `except` names selectors that are not text, each with its reason. */
export function unreadable(dir: string, except: Record<string, string> = {}): string[] {
  return cssFiles(dir).flatMap((f) => unreadableIn(readFileSync(f, "utf8"), relative(dir, f).split(sep).join("/")))
    .filter((u) => !(u.selector in except)).map((u) => `${u.at} ${u.selector} (${u.kind}: ${u.why})`);
}
