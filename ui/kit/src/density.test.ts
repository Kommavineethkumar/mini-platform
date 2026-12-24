// Density (NU4), the viewport (NU5) and text size (NU8) as tokens.css and the kit's parts write them: finger-sized targets
// from either trigger, fields that stay readable, the dynamic viewport and keyboard inset, a type scale that is the design
// at 1 and grows with --text-scale, and text controls whose height grows with their text. Read from the files themselves.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (f: string) => readFileSync(join(here, f), "utf8");
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

interface Rule { at: string[]; selector: string; decls: Map<string, string[]> }
/** Every style rule of a stylesheet, with the at-rules it sits in (outermost first). Enough CSS for our own files. */
function rules(css: string): Rule[] {
  const src = strip(css);
  const out: Rule[] = [];
  const walk = (from: number, to: number, at: string[]) => {
    let i = from;
    while (i < to) {
      const open = src.indexOf("{", i);
      if (open < 0 || open >= to) return;
      const prelude = src.slice(i, open).trim();
      let depth = 0, close = open;
      for (; close < to; close++) {
        if (src[close] === "{") depth++;
        else if (src[close] === "}" && --depth === 0) break;
      }
      if (prelude.startsWith("@")) {
        if (!/^@(keyframes|font-face)/.test(prelude)) walk(open + 1, close, [...at, prelude]);
      } else {
        const decls = new Map<string, string[]>();
        for (const d of src.slice(open + 1, close).split(";")) {
          const c = d.indexOf(":");
          if (c < 0) continue;
          const name = d.slice(0, c).trim(), value = d.slice(c + 1).trim();
          if (name) decls.set(name, [...(decls.get(name) ?? []), value]);
        }
        out.push({ at, selector: prelude.replace(/\s+/g, " "), decls });
      }
      i = close + 1;
    }
  };
  walk(0, src.length, []);
  return out;
}
const px = (v: string | undefined) => Number(/^(\d+(?:\.\d+)?)px$/.exec(v ?? "")?.[1] ?? NaN);

const tokens = read("tokens.css");
const all = rules(tokens);
const tactile = rules(read("tactile.css"));
/** The declarations every rule with exactly this selector (in exactly these at-rules) makes, later ones last, as the cascade reads them. */
const find = (selector: string, at: string[] = []) => {
  const found = all.filter((x) => x.selector === selector && x.at.join("|") === at.join("|"));
  if (!found.length) throw new Error(`tokens.css has no rule "${selector}" in [${at.join(", ")}]`);
  const out = new Map<string, string[]>();
  for (const r of found) for (const [k, vs] of r.decls) out.set(k, [...(out.get(k) ?? []), ...vs]);
  return out;
};
const one = (d: Map<string, string[]>, name: string) => d.get(name)?.at(-1);

const TARGETS = ["--hit", "--hit-sm", "--hit-lg", "--icon-hit", "--row", "--field-h", "--menu-row", "--seg-h"];
const fine = all.filter((r) => r.selector === ":root" && !r.at.length && r.decls.has("--hit"))[0]!.decls;
const coarseMedia = find(':root:not([data-pointer="fine"])', ["@media (pointer: coarse)"]);
const coarseAttr = find(':root[data-pointer="coarse"]');

describe("density (NU4)", () => {
  it("keeps a mouse crisp: 24 to 30 px targets (34 for a large button)", () => {
    for (const t of TARGETS) expect(px(one(fine, t)), t).toBeGreaterThanOrEqual(24);
    for (const t of TARGETS.filter((t) => t !== "--hit-lg")) expect(px(one(fine, t)), t).toBeLessThanOrEqual(30);
  });

  it("gives a finger 40 to 48 px everywhere, the same whether the media query or html[data-pointer] says so", () => {
    for (const t of TARGETS) {
      expect(px(one(coarseMedia, t)), t).toBeGreaterThanOrEqual(40);
      expect(px(one(coarseMedia, t)), t).toBeLessThanOrEqual(48);
    }
    expect(Object.fromEntries(coarseAttr)).toEqual(Object.fromEntries(coarseMedia));
  });

  it("keeps fields at 16 px or more under a finger, where iOS zooms into a smaller one", () => {
    expect(one(fine, "--field-fs")).toBe("var(--fs-body)");
    expect(one(coarseMedia, "--field-fs")).toBe("max(16px, var(--fs-body))");
    expect(one(find(".inp"), "font-size")).toBe("var(--field-fs)");
  });

  it("parts follow the tokens or html[data-pointer], never a pointer media query of their own", () => {
    const own = [...all, ...tactile].filter((r) => r.at.some((a) => /pointer/.test(a)) && ![...r.decls.keys()].every((k) => k.startsWith("--")));
    expect(own.map((r) => r.selector)).toEqual([]);
    for (const sel of [':root[data-pointer="coarse"] .mini-switch::before', ':root[data-pointer="coarse"] .mk-swap-ib']) {
      expect([...all, ...tactile].some((r) => r.selector === sel), sel).toBe(true);
    }
    expect(one(find(".mini-toast .tx"), "height")).toBe("var(--hit-sm)");
    expect(one(find(".mini-tabs > button"), "min-height")).toBe("var(--hit)");
  });

  it("makes a button at least as wide as it is tall, so a short label (Get, OK) is a full target under a finger", () => {
    for (const [sel, t] of [[".btn", "--hit"], [".btn.sm", "--hit-sm"], [".btn.lg", "--hit-lg"]] as const) {
      expect(one(find(sel), "min-height"), sel).toBe(`var(${t})`);
      expect(one(find(sel), "min-width"), sel).toBe(`var(${t})`);
    }
  });
});

describe("the viewport (NU5)", () => {
  const root = all.find((r) => r.selector === ":root" && r.decls.has("--dvh"))!.decls;

  it("measures heights in dvh where the engine has it, else vh", () => {
    expect(one(root, "--dvh")).toBe("1vh");
    expect(one(find(":root", ["@supports (height: 1dvh)"]), "--dvh")).toBe("1dvh");
    // Every other viewport height goes through the tokens, so an engine without dvh never drops a whole declaration.
    const raw = all.filter((r) => [...r.decls].some(([k, vs]) => k !== "--dvh" && vs.some((v) => /\d(vh|dvh|svh|lvh)\b/.test(v))));
    expect(raw.map((r) => r.selector)).toEqual([]);
  });

  it("knows the keyboard: an inset the shell measures, the keyboard overlay's env(), and what covers the bottom", () => {
    expect(one(root, "--kb")).toBe("env(keyboard-inset-height, 0px)");
    expect(one(root, "--vvh")).toBe("calc(100 * var(--dvh))");
    expect(one(root, "--bottom-inset")).toBe("max(var(--safe-bottom), var(--kb))");
  });

  it("keeps menus, dialogs, sheets and toasts inside the visible area, above the keyboard", () => {
    expect(one(find(".mini-menu"), "max-height")).toBe("calc(var(--vvh) - 16px)");
    const dialog = find(".mini-dialog");
    expect(one(dialog, "top")).toBe("var(--dlg-top)");
    expect(one(dialog, "max-height")).toBe("min(calc(76 * var(--dvh)), calc(100 * var(--dvh) - var(--dlg-top) - 12px - var(--bottom-inset)), calc(100% - var(--dlg-top) - 12px - var(--bottom-inset)))");
    const phone = find(".mini-dialog", ["@media (max-width: 560px)"]);
    expect(one(phone, "--dlg-top")).toBe("max(calc(var(--safe-top) + 12px), calc(8 * var(--dvh)), var(--traffic-clear))");
    expect(one(phone, "max-height")).toBe("min(calc(100 * var(--dvh) - var(--dlg-top) - 12px - var(--bottom-inset)), calc(100% - var(--dlg-top) - 12px - var(--bottom-inset)))");
    expect(one(find(".mini-sheet"), "bottom")).toBe("max(10px, var(--kb))");
    expect(one(find(".mini-sheet", ["@media (max-width: 560px)"]), "padding-bottom")).toBe("var(--bottom-inset)");
    expect(one(find(".mini-toasts"), "margin-bottom")).toBe("var(--bottom-inset)");
  });
});

describe("text size (NU8)", () => {
  const scale = all.find((r) => r.selector === ":root" && r.decls.has("--fs-body"))!.decls;

  it("is the design's type scale at 1, every size a multiple of --text-scale", () => {
    expect(one(scale, "--text-scale")).toBe("1");
    const design: Record<string, number> = { "--fs-micro": 10.5, "--fs-meta": 11, "--fs-sm": 12, "--fs-body": 13, "--fs-title": 14, "--fs-lead": 15, "--fs-head": 20 };
    for (const [t, size] of Object.entries(design)) expect(one(scale, t), t).toBe(`calc(${size}px * var(--text-scale))`);
  });

  it("leaves no fixed type size in the kit's styles or components, but for the review marks", () => {
    const REVIEW = new Set([".mk", ".rl-t"]);
    for (const [file, list] of [["tokens.css", all], ["tactile.css", tactile], ["keyboard.css", rules(read("keyboard.css"))]] as const) {
      const fixed = list.filter((r) => !REVIEW.has(r.selector) && [...r.decls].some(([k, vs]) => (k === "font-size" || k === "font" || k === "line-height") && vs.some((v) => /(^|[\s(,/])\d+(\.\d+)?px/.test(v) && !/var\(--text-scale/.test(v))));
      expect(fixed.map((r) => r.selector), file).toEqual([]);
    }
    for (const file of ["components.tsx", "presence.tsx", "toasts.tsx", "tactile.tsx"]) {
      expect(read(file).match(/fontSize:\s*\d/g) ?? [], file).toEqual([]);
    }
  });

  it("gives text controls a minimum height, never a fixed one, so 130 % text grows them instead of clipping", () => {
    for (const sel of [".btn", ".btn.sm", ".btn.lg", ".row", ".mi", ".mini-seg > button", ".phead", ".mini-tabs > button"]) {
      const d = find(sel);
      expect(d.has("min-height"), sel).toBe(true);
      expect(d.has("height"), sel).toBe(false);
    }
    // Apps size these two down with their own height: they keep one, and their text sets the minimum.
    for (const sel of [".inp", ".chip"]) expect(one(find(sel), "min-height"), sel).toMatch(/^calc\(var\(--lh\) \* 1em( \+ \d+px)?\)$/);
  });

  // Apps move to the type scale one by one. A migrated app may not bring back a fixed size; the rest are still to do.
  it("keeps the apps already on the type scale free of fixed type sizes", () => {
    const MIGRATED = ["voice", "teamboard", "browser-chromium"];
    const GLYPHS = new Set([".runtime-mark"]); // a glyph in a fixed badge keeps its size, like the kit's own counters
    const appsDir = join(here, "../../../apps");
    for (const app of MIGRATED) {
      const dir = join(appsDir, app, "src");
      for (const file of readdirSync(dir).filter((f) => f.endsWith(".css"))) {
        const fixed = rules(readFileSync(join(dir, file), "utf8")).filter((r) => !GLYPHS.has(r.selector) && [...r.decls].some(([k, vs]) => (k === "font-size" || k === "font") && vs.some((v) => /\d+(\.\d+)?px/.test(v) && !/var\(--text-scale/.test(v))));
        expect(fixed.map((r) => r.selector), `${app}/${file}`).toEqual([]);
      }
    }
  });
});
