// The shell's own CSS on phones, tablets and touch screens: finger-sized targets from the kit's density tokens (NU4),
// safe areas, the dynamic viewport and the keyboard inset (NU5), and type that follows --text-scale with controls that grow
// instead of clipping (NU8). Target sizes are worked out from the CSS with the kit's own fine and coarse token values.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
const KIT = join(SRC, "..", "..", "kit", "src");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");
const walk = (dir: string, out: string[] = []): string[] => {
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) walk(p, out); else if (n.endsWith(".css")) out.push(p); }
  return out;
};
const CSS = walk(SRC).map((f) => ({ file: relative(SRC, f).replace(/\\/g, "/"), text: readFileSync(f, "utf8") }));

interface Rule { at: string[]; selector: string; decls: Map<string, string> }
/** Every style rule, with the at-rules around it; a later declaration of a property wins. */
function rules(css: string): Rule[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  const walkRules = (from: number, to: number, at: string[]) => {
    for (let i = from; i < to;) {
      const open = src.indexOf("{", i);
      if (open < 0 || open >= to) return;
      let depth = 0, close = open;
      for (; close < to; close++) { if (src[close] === "{") depth++; else if (src[close] === "}" && --depth === 0) break; }
      const prelude = src.slice(i, open).trim();
      if (prelude.startsWith("@")) { if (!prelude.startsWith("@keyframes")) walkRules(open + 1, close, [...at, prelude]); }
      else {
        const decls = new Map<string, string>();
        for (const d of src.slice(open + 1, close).split(";")) { const c = d.indexOf(":"); if (c > 0) decls.set(d.slice(0, c).trim(), d.slice(c + 1).trim()); }
        out.push({ at, selector: prelude.replace(/\s+/g, " "), decls });
      }
      i = close + 1;
    }
  };
  walkRules(0, src.length, []);
  return out;
}
const RULES = new Map(CSS.map(({ file, text }) => [file, rules(text)]));
/** The declarations of every top-level rule with exactly this selector in a file, in cascade order. */
function decls(file: string, selector: string): Map<string, string> {
  const found = (RULES.get(file) ?? []).filter((r) => !r.at.length && r.selector === selector);
  if (!found.length) throw new Error(`${file} has no rule "${selector}"`);
  return new Map(found.flatMap((r) => [...r.decls]));
}

// The kit's density tokens, for a mouse and for a finger.
const tokens = rules(readFileSync(join(KIT, "tokens.css"), "utf8"));
const FINE = Object.fromEntries(tokens.find((r) => r.selector === ":root" && !r.at.length && r.decls.has("--hit"))!.decls);
const COARSE = { ...FINE, ...Object.fromEntries(tokens.find((r) => r.selector === ':root[data-pointer="coarse"]')!.decls) };

/** A length expression of px, var(), calc(), min() and max(), worked out with the given tokens (and local custom properties). */
function px(expr: string, vars: Record<string, string>, depth = 0): number {
  if (depth > 8) throw new Error(`var() loop in ${expr}`);
  const resolved = expr.replace(/var\((--[\w-]+)(?:,\s*([^()]+|[^()]*\([^()]*\)[^()]*))?\)/g, (_, name: string, fallback?: string) => {
    const v = vars[name] ?? fallback;
    if (v === undefined) throw new Error(`${name} is not defined`);
    return `(${px(v, vars, depth + 1)}px)`;
  });
  const js = resolved.replace(/\bcalc\(/g, "(").replace(/\bmax\(/g, "Math.max(").replace(/\bmin\(/g, "Math.min(").replace(/(\d+(?:\.\d+)?)px/g, "$1");
  if (!/^[\d\s.+\-*/(),Mathmaxin]*$/.test(js)) throw new Error(`cannot work out ${expr}`);
  return Function(`return (${js});`)() as number;
}

// Every target the shell sizes itself (file, selector, the properties that make its size). The island takes --isl-h from the band.
const TARGETS: [string, string, string[]][] = [
  ["sidebar.css", ".sb-item", ["min-height"]], ["sidebar.css", ".search-pill", ["min-height"]], ["sidebar.css", ".sb-loose", ["min-height"]],
  ["sidebar.css", ".sb-sechead", ["min-height"]], ["sidebar.css", ".sb-allapps", ["min-height"]], ["sidebar.css", ".ctx-btn", ["min-height"]],
  ["sidebar.css", ".acct-btn", ["min-height"]], ["sidebar.css", ".sb-tidy", ["min-height"]], ["sidebar.css", ".sb-pin", ["min-height"]],
  ["sidebar.css", ".app-btn", ["width", "height"]], ["sidebar.css", ".sidebar.rail .app-btn", ["width", "height"]],
  ["sidebar.css", ".sb-ib", ["width", "height"]], ["sidebar.css", ".sb-x", ["width", "height"]],
  ["sidebar.css", ".sidebar .sb-inbox-tabs button", ["min-height"]], ["sidebar.css", ".sidebar .sb-inbox-later", ["width", "height"]],
  ["frame/sidebar/inbox-sites.css", ".sb-inbox-done, .sb-inbox-later", ["min-width", "min-height"]],
  ["styles.css", ".island", ["min-height"]], ["styles.css", ".island-wrap .voice", ["min-height"]], ["styles.css", ".island-wrap .mic-live", ["min-height"]],
  ["styles.css", ".isl-run", ["min-height"]], ["styles.css", ".tb-mode", ["min-height"]], ["styles.css", ".pal-item", ["min-height"]],
  ["styles.css", ".set-layout > nav .row", ["min-height"]], ["styles.css", ".set-hit", ["min-height"]], ["styles.css", ".kind-chip", ["min-height"]],
  ["styles.css", ".lb-x, .lb-n", ["width", "height"]],
  ["frame/intents.css", ".tb-st", ["min-height"]], ["frame/intents.css", ".ic-row", ["min-height"]],
  ["frame/native.css", ".phead .ib", ["width", "height"]], ["frame/pop.css", ".pop-bar .ib", ["width", "height"]],
  ["frame/launcher.css", ".lc-open", ["min-height"]], ["frame/launcher.css", ".lc-pin", ["width", "height"]],
  ["frame/widgetView.css", ".wv-act", ["min-height"]], ["frame/widgetView.css", ".sw-open", ["min-height"]], ["frame/widgetView.css", ".sw-status button", ["min-height"]], ["frame/widgetView.css", ".sw-fix", ["min-height"]], ["frame/widgetView.css", ".sw-plus", ["width", "height"]],
];
const band = (vars: Record<string, string>) => ({ ...vars, "--isl-h": decls("styles.css", ".topband").get("--isl-h")! });

describe("density in the shell (NU4)", () => {
  it("has no pointer media query of its own: every part reads the kit's tokens, so either trigger works", () => {
    expect(CSS.filter(({ text }) => /@media[^{]*pointer/.test(text.replace(/\/\*[\s\S]*?\*\//g, ""))).map((c) => c.file)).toEqual([]);
  });

  it("keeps a mouse crisp and gives a finger 40 px or more: sidebar rows, the band, pane headers, intents and the launcher", () => {
    const small: string[] = [];
    for (const [file, selector, props] of TARGETS) {
      const d = decls(file, selector);
      for (const p of props) {
        const v = d.get(p);
        if (!v) { small.push(`${file} ${selector} has no ${p}`); continue; }
        const fine = px(v, band(FINE)), coarse = px(v, band(COARSE));
        if (fine < 24 || fine > 56) small.push(`${selector} ${p}: ${fine}px under a mouse`);
        if (coarse < 40) small.push(`${selector} ${p}: ${coarse}px under a finger`);
      }
    }
    expect(small).toEqual([]);
  });

  it("keeps the design's mouse sizes: 36 px sidebar rows, a 30 px island, 24 px pane-header buttons", () => {
    expect(px(decls("sidebar.css", ".sb-item").get("min-height")!, FINE)).toBe(36);
    expect(px(decls("styles.css", ".island").get("min-height")!, band(FINE))).toBe(30);
    expect(px(decls("frame/native.css", ".phead .ib").get("width")!, FINE)).toBe(24);
    const phead = tokens.find((r) => r.selector === ".phead" && r.decls.has("min-height"))!.decls.get("min-height")!;
    expect([px(phead, FINE), px(phead, COARSE)]).toEqual([36, 44]);
  });

  it("lets the row button fill its row however tall the row grows", () => {
    const r = decls("sidebar.css", ".sb-r");
    expect(r.get("align-self")).toBe("stretch");
    expect(r.has("height")).toBe(false);
  });
});

describe("safe areas and the viewport (NU5)", () => {
  it("covers the whole screen and pads the chrome itself", () => {
    expect(readFileSync(join(SRC, "..", "index.html"), "utf8")).toMatch(/<meta name="viewport" content="[^"]*viewport-fit=cover/);
    const band = decls("styles.css", ".topband");
    expect([band.get("top"), band.get("right"), band.get("left")]).toEqual(["var(--safe-top)", "calc(var(--safe-right) + var(--card-gap))", "calc(var(--sbw) + var(--safe-left))"]);
    const main = decls("styles.css", ".main");
    expect([main.get("top"), main.get("left"), main.get("bottom")]).toEqual(["calc(var(--band-h) + var(--safe-top))", "calc(var(--sbw) + var(--safe-left))", "calc(var(--safe-bottom) + var(--card-gap))"]);
    const sidebar = decls("sidebar.css", ".sidebar");
    expect([sidebar.get("width"), sidebar.get("padding")]).toEqual(["calc(var(--sbw) + var(--safe-left))", "var(--safe-top) 0 var(--safe-bottom) var(--safe-left)"]);
    expect(decls("sidebar.css", ".sidebar.sheet").get("padding")).toBe("0");
    expect(decls("styles.css", ".lightbox").get("padding")).toContain("var(--safe-top)");
    expect(decls("styles.css", ".onb-wrap").get("padding")).toMatch(/var\(--safe-top\)[\s\S]*var\(--bottom-inset\)[\s\S]*var\(--safe-left\)/);
  });

  it("measures heights in the dynamic viewport through the kit's tokens, never vh", () => {
    const raw = CSS.flatMap(({ file, text }) => [...text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/[\d.]+(?:vh|dvh|svh|lvh)\b/g)].map((m) => `${file}: ${m[0]}`));
    expect(raw).toEqual([]);
  });

  it("keeps the palette and the launcher above the keyboard and the home indicator, on any screen", () => {
    for (const [file, selector, top] of [["styles.css", ".palette", "--pal-top"], ["frame/launcher.css", ".lc-panel", "--lc-top"]] as const) {
      const d = decls(file, selector);
      expect(d.get("top")).toBe(`var(${top})`);
      expect(d.get("max-height")).toContain(`calc(100 * var(--dvh) - var(${top}) - 12px - var(--bottom-inset))`);
      const phone = (RULES.get(file) ?? []).find((r) => r.at.includes("@media (max-width: 720px)") && r.selector === selector)!.decls;
      expect(phone.get("max-height")).toBe(`calc(100 * var(--dvh) - var(${top}) - 8px - var(--bottom-inset))`);
    }
    expect(decls("styles.css", ".lightbox img").get("max-height")).toContain("var(--vvh)");
  });

  it("leaves a dialog's height to the kit, which ends it inside its pane and above the keyboard: a page's own limit once put Save below the window", () => {
    const own = [...RULES].flatMap(([file, rules]) => rules.filter((r) => /\.mini-dialog$/.test(r.selector) && r.decls.has("max-height")).map((r) => `${file}: ${r.selector}`));
    expect(own).toEqual([]);
    for (const r of tokens.filter((r) => r.selector === ".mini-dialog" && r.decls.has("max-height"))) {
      expect(r.decls.get("max-height")).toContain("calc(100 * var(--dvh) - var(--dlg-top) - 12px - var(--bottom-inset))");
      expect(r.decls.get("max-height")).toContain("calc(100% - var(--dlg-top) - 12px - var(--bottom-inset))");
    }
  });

  it("starts measuring the keyboard before the first paint", () => {
    const main = read("main.tsx");
    expect(main.indexOf("installViewport();")).toBeGreaterThan(0);
    expect(main.indexOf("installViewport();")).toBeLessThan(main.indexOf("render(<App />"));
  });
});

describe("text size in the shell (NU8)", () => {
  // Glyph-like counters inside fixed badges, the window drawn beside setup (a picture, sized with its frame), and the voice island's fixed microphone slot.
  const FIXED = new Set([".sb-badge", ".app-btn .cnt", ".onb-win", ".vi-mic"]);

  it("writes every type size on the scale, so Settings › General › Text size reaches all of it", () => {
    const fixed: string[] = [];
    for (const [file, list] of RULES) for (const r of list) {
      if (FIXED.has(r.selector)) continue;
      for (const [k, v] of r.decls) if (["font-size", "font", "line-height"].includes(k) && /(^|[\s(,/])\d+(\.\d+)?px/.test(v) && !/--text-scale|--fs-|--field-fs/.test(v)) fixed.push(`${file} ${r.selector} ${k}: ${v}`);
    }
    expect(fixed).toEqual([]);
  });

  it("writes inline type sizes on the scale too: tokens, or textPx() off it", () => {
    const tsx = (dir: string, out: string[] = []): string[] => {
      for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) tsx(p, out); else if (n.endsWith(".tsx") && !/\.test\./.test(n)) out.push(p); }
      return out;
    };
    const fixed = tsx(SRC).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/fontSize:\s*[^,}\n]*?\b\d+(?:\.\d+)?\b(?!px \* var)/g)]
      .filter((m) => !/var\(--fs-|textPx\(/.test(m[0])).map((m) => `${relative(SRC, f)}: ${m[0]}`));
    expect(fixed).toEqual([]);
  });

  it("grows text controls with their text instead of clipping it", () => {
    for (const [file, selector] of TARGETS) {
      const d = decls(file, selector);
      if (d.has("min-height")) expect(d.has("height"), `${file} ${selector}`).toBe(false);
    }
    for (const [file, selector] of [["sidebar.css", ".sb-pilerow"], ["sidebar.css", ".sb-stackh"], ["sidebar.css", ".sb-mh"], ["sidebar.css", ".sb-foot"], ["frame/sidebar/inbox-sites.css", ".sb-inbox-row"], ["frame/pop.css", ".pop-bar"]] as const) {
      expect(decls(file, selector).has("min-height"), `${file} ${selector}`).toBe(true);
      expect(decls(file, selector).has("height"), `${file} ${selector}`).toBe(false);
    }
  });

  it("keeps fields at 16 px or more under a finger, where iOS zooms in on a smaller one", () => {
    for (const [file, selector] of [["styles.css", ".set-search-f .inp"], ["styles.css", ".ql-row .inp"]] as const) expect(decls(file, selector).get("font-size")).toBe("var(--field-fs)");
    for (const [file, selector] of [["styles.css", ".pal-head input"], ["frame/launcher.css", ".lc-head input"]] as const) expect(decls(file, selector).get("font-size")).toBe("max(var(--field-fs), var(--fs-lg))");
    expect(px(decls("styles.css", ".ql-row .inp").get("height")!, COARSE)).toBeGreaterThanOrEqual(40);
  });
});
