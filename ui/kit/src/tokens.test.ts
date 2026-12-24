// The kit's colour tokens, measured with the WCAG 2.x formula (contrast.ts): the keyboard focus ring (NU1) against the
// grounds it is drawn on, and the material tints (NU9) over the worst page behind them. Every value is read from
// tokens.css itself, so changing a token re-measures it here.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blendOver, clampLightness, contrastRatio, oklabLightness, parseColor, type Rgb } from "./contrast";
import { stripHooks } from "./testing/lookHooks";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8");
const code = css.replace(/\/\*[\s\S]*?\*\//g, "");

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function declarations(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(present(m[1]), present(m[2]).trim());
  return out;
}
/** The body of the block that opens right after `start` (braces balanced). */
function blockAt(start: number): string {
  const open = code.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}" && --depth === 0) return code.slice(open + 1, i);
  }
  throw new Error("unbalanced braces in tokens.css");
}
/** Declarations of the first top-level rule whose selector is exactly `selector` (and that declares `has`, if given). */
function rule(selector: string, has?: string): Map<string, string> {
  for (const m of code.matchAll(new RegExp(`^${esc(selector)} \\{`, "gm"))) {
    const d = declarations(blockAt(present(m.index)));
    if (!has || d.has(has)) return d;
  }
  throw new Error(`tokens.css has no rule "${selector}"${has ? ` declaring ${has}` : ""}`);
}
/** The body of the at-rule (or rule) whose header is exactly `header`. */
function block(header: string): string {
  const at = code.indexOf(`${header} {`);
  if (at < 0) throw new Error(`tokens.css has no block "${header}"`);
  return blockAt(at);
}

const themes = {
  light: rule(":root, .mini"),
  dark: rule(".dark, .mini.dark"),
};
type Theme = keyof typeof themes;
/** A token's value in a theme, following var() through the theme's own block. */
function token(theme: Theme, name: string, seen = 0): string {
  const v = themes[theme].get(name);
  if (v === undefined) throw new Error(`--${name} is not set in the ${theme} theme`);
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (ref && seen < 8) return token(theme, present(ref[1]), seen + 1);
  // The materials are `rgb(var(--mat-rgb) / alpha)`: the channels are the theme's own, so a pack can tint all three at once.
  const mixed = /^rgb\(var\((--[\w-]+)\) \/ ([\d.]+)\)$/.exec(v);
  return mixed ? `rgba(${present(themes[theme].get(present(mixed[1]))).split(" ").join(",")},${present(mixed[2])})` : v;
}
function solid(theme: Theme, name: string): Rgb {
  const p = parseColor(token(theme, name));
  if (!p || p.alpha !== 1) throw new Error(`${name} is not an opaque colour in the ${theme} theme`);
  return p.rgb;
}
const GROUNDS = ["--ground", "--side", "--raised"] as const;
const hex = (c: Rgb) => `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
const round = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- the accent and the ring as tokens.css writes them
const mac = rule(":root", "--sys-accent");
const macDark = rule(".dark", "--sys-accent");
const accent: Record<Theme, Rgb> = { light: present(parseColor(present(mac.get("--sys-accent")))).rgb, dark: present(parseColor(present(macDark.get("--sys-accent")))).rgb };
/** WebKit resolves the system keyword to the light-appearance blue in both themes (measured in a WKWebView, macOS 27). */
const SYSTEM_BLUE = present(parseColor("#007aff")).rgb;
const clampRule = /@supports \(color: oklch\(from #000 min\(l, ([\d.]+)\) c h\)\)[^{]*\{\s*:root \{ --focus-ring: oklch\(from var\(--sys-accent\) min\(l, ([\d.]+)\) c h\); \}\s*\.dark \{ --focus-ring: oklch\(from var\(--sys-accent\) max\(l, ([\d.]+)\) c h\); \}\s*\}/.exec(code);
const cap = Number(clampRule?.[2]), floor = Number(clampRule?.[3]);
const clamp = (theme: Theme, c: Rgb) => clampLightness(c, theme === "light" ? { max: cap } : { min: floor });

/** The ring as tokens.css declares it for a theme, given the accent it resolves to: solid, or a tint of the accent. */
function declaredRing(theme: Theme, a: Rgb): { rgb: Rgb; alpha: number } {
  const v = present((theme === "light" ? mac : macDark).get("--focus-ring"));
  if (v === "var(--sys-accent)") return { rgb: a, alpha: 1 };
  const tint = /^color-mix\(in srgb, var\(--sys-accent\) ([\d.]+)%, transparent\)$/.exec(v);
  if (tint) return { rgb: a, alpha: Number(tint[1]) / 100 };
  throw new Error(`--focus-ring in the ${theme} theme is not a form this test can measure: ${v}`);
}
/** Every ring/ground pair under 3:1, as readable strings (an empty list passes). A tinted ring is painted over the ground. */
function under3(theme: Theme, ring: Rgb | { rgb: Rgb; alpha: number }, what: string): string[] {
  const { rgb, alpha } = Array.isArray(ring) ? { rgb: ring as Rgb, alpha: 1 } : (ring as { rgb: Rgb; alpha: number });
  return GROUNDS.map((g) => [g, contrastRatio(blendOver(rgb, alpha, solid(theme, g)), solid(theme, g))] as const)
    .filter(([, r]) => r < 3)
    .map(([g, r]) => `${what} ${hex(rgb)}${alpha < 1 ? ` at ${alpha * 100}%` : ""} on ${theme} ${g}: ${round(r)}:1`);
}

describe("focus ring (NU1)", () => {
  it("is the accent itself: solid, never a tint, in every theme and accent form", () => {
    expect(mac.get("--focus-ring")).toBe("var(--sys-accent)");
    expect(macDark.get("--focus-ring")).toBe("var(--sys-accent)");
    expect(code).toMatch(/@supports \(color: AccentColor\) \{ :root, \.dark \{ --sys-accent: AccentColor; --focus-ring: AccentColor; \} \}/);
    expect(code).toMatch(/@supports \(color: -apple-system-control-accent\) \{ :root, \.dark \{ --sys-accent: -apple-system-control-accent; --focus-ring: -apple-system-control-accent; \} \}/);
    // No definition anywhere mixes it towards transparent (the old 50 % / 60 % tint measured 1.98:1 and 2.58:1).
    for (const m of code.matchAll(/--focus-ring\s*:\s*([^;]+);/g)) expect(m[1]).not.toMatch(/transparent|color-mix|rgba|\/\s*[\d.]+%?\s*\)/);
  });

  it("keeps 3:1 or more against --ground, --side and --raised with the default accent, in light and dark", () => {
    const fails = [
      ...under3("light", declaredRing("light", accent.light), "default ring"),
      ...under3("dark", declaredRing("dark", accent.dark), "default ring"),
      ...under3("dark", declaredRing("dark", SYSTEM_BLUE), "ring on macOS system blue"),
      // Engines with relative colours draw the clamped accent (the @supports block).
      ...under3("light", clamp("light", accent.light), "clamped default"),
      ...under3("dark", clamp("dark", accent.dark), "clamped default"),
      ...under3("dark", clamp("dark", SYSTEM_BLUE), "clamped system blue"),
    ];
    expect(fails).toEqual([]);
  });

  it("clamps lightness only where the engine can derive it from the accent it really uses", () => {
    expect(clampRule, "the @supports clamp block").not.toBeNull();
    expect(Number(present(clampRule)[1])).toBe(cap); // the @supports test is the form the declaration uses
    const header = code.slice(code.indexOf("@supports (color: oklch(from #000"), code.indexOf("{", code.indexOf("@supports (color: oklch(from #000")));
    expect(header).toContain("(not (color: AccentColor)) or (color: oklch(from AccentColor l c h))");
    expect(header).toContain("(not (color: -apple-system-control-accent)) or (color: oklch(from -apple-system-control-accent l c h))");
    // It comes after the accent blocks, so it wins over them.
    expect(code.indexOf("@supports (color: oklch(from #000")).toBeGreaterThan(code.indexOf("@supports (color: -apple-system-control-accent)"));
  });

  it("brings every macOS accent to 3:1 or more once clamped", () => {
    // NSColor.controlAccentColor per System Settings choice (light appearance), plus the dark-appearance variants.
    const accents = { blue: "#007aff", purple: "#953d96", pink: "#f74f9e", red: "#e0383e", orange: "#f7821b", yellow: "#ffc726", green: "#62ba46", graphite: "#989898" };
    const dark = { blue: "#0a84ff", purple: "#a550a7", graphite: "#8c8c8c" };
    const unclamped = Object.entries(accents).flatMap(([n, v]) => under3("light", present(parseColor(v)).rgb, n));
    expect(unclamped.length).toBeGreaterThan(0); // why the clamp exists: pink, orange, yellow, green and graphite fail as they are
    const fails = [
      ...Object.entries(accents).flatMap(([n, v]) => under3("light", clamp("light", present(parseColor(v)).rgb), n)),
      ...Object.entries({ ...accents, ...dark }).flatMap(([n, v]) => under3("dark", clamp("dark", present(parseColor(v)).rgb), n)),
    ];
    expect(fails).toEqual([]);
  });

  it("brings any sRGB accent to 3:1 or more once clamped", () => {
    const fails: string[] = [];
    for (let r = 0; r <= 255; r += 17) for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 17) {
      const c: Rgb = [r / 255, g / 255, b / 255];
      fails.push(...under3("light", clamp("light", c), "accent"), ...under3("dark", clamp("dark", c), "accent"));
    }
    expect(fails.slice(0, 5)).toEqual([]);
  });

  it("barely moves the default blues", () => {
    expect(clamp("dark", accent.dark)).toBe(accent.dark);
    expect(clamp("dark", SYSTEM_BLUE)).toBe(SYSTEM_BLUE);
    // Light: lightness .603 to .59, under the ~.02 OKLab step people notice.
    expect(oklabLightness(accent.light) - oklabLightness(clamp("light", accent.light))).toBeLessThan(0.02);
  });

  it("is Highlight in forced colours, and rings drawn with a shadow become outlines", () => {
    const forced = block("@media (forced-colors: active)");
    expect(forced).toMatch(/:root, \.dark \{ --focus-ring: Highlight; \}/);
    expect(forced).toMatch(/:focus-visible, \.inp:focus \{ outline: 2px solid Highlight !important; \}/);
    // It comes after every other --focus-ring definition.
    expect(code.lastIndexOf("--focus-ring: Highlight")).toBeGreaterThan(code.indexOf("@supports (color: oklch(from #000"));
  });

  it("is drawn 2 px wide, and the field ring is no longer a tint", () => {
    expect(code).toMatch(/^:focus-visible \{ outline: 2px solid var\(--focus-ring\);/m);
    expect(code).toMatch(/^\.inp:focus \{ outline: none; box-shadow: 0 0 0 2px var\(--focus-ring\); \}/m);
  });
});

// ---------------------------------------------------------------- materials
const LEVELS = ["--mat-thin", "--mat-regular", "--mat-chrome"] as const;
const BLACK: Rgb = [0, 0, 0], WHITE: Rgb = [1, 1, 1];

describe("materials (NU9)", () => {
  it("defines thin, regular and chrome in both themes: a tint, a blur and saturate filter, a rim", () => {
    for (const theme of ["light", "dark"] as const) {
      for (const level of LEVELS) {
        const tint = parseColor(token(theme, level));
        expect(tint, `${theme} ${level}`).not.toBeNull();
        expect(present(tint).alpha, `${theme} ${level} is translucent`).toBeLessThan(1);
      }
      expect(token(theme, "--mat-rim")).toMatch(/^inset /);
    }
    for (const level of LEVELS) expect(themes.light.get(`${level}-filter`)).toMatch(/^blur\(\d+px\) saturate\([\d.]+\)$/);
    // Thicker levels are more opaque.
    for (const theme of ["light", "dark"] as const) {
      const a = LEVELS.map((l) => present(parseColor(token(theme, l))).alpha);
      expect(a[0]).toBeLessThan(present(a[1]));
      expect(a[1]).toBeLessThan(present(a[2]));
    }
    // No SVG displacement filter anywhere (the clone's url(#lg-dist)).
    expect(code).not.toMatch(/filter:\s*url\(/);
  });

  // No blur is assumed: the blur may not be painted (native page views, headless WebKit), so the worst case behind a
  // glyph is a sharp black glyph on white or the reverse.
  it("mixes all three tints from one --mat-rgb per theme, so a pack tints them with a single token and the fallbacks still win", () => {
    for (const theme of ["light", "dark"] as const) {
      expect(themes[theme].get("--mat-rgb"), theme).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
      for (const level of LEVELS) expect(themes[theme].get(level), `${theme} ${level}`).toMatch(/^rgb\(var\(--mat-rgb\) \/ \.\d+\)$/);
    }
  });

  it("keeps text readable over any page with no blur: 4.5:1 for ink and muted text on every level", () => {
    const fails: string[] = [];
    for (const theme of ["light", "dark"] as const) {
      const ink = solid(theme, "--ink"), muted = solid(theme, "--muted");
      for (const level of LEVELS) for (const [text, name] of [[ink, "ink"], [muted, "muted"]] as const) {
        const tint = present(parseColor(token(theme, level)));
        for (const page of [BLACK, WHITE]) {
          const r = contrastRatio(text, blendOver(tint.rgb, tint.alpha, page));
          if (r < 4.5) fails.push(`${theme} ${name} on ${level} over ${hex(page)}: ${round(r)}:1`);
        }
      }
    }
    expect(fails).toEqual([]);
  });

  it("keeps the page from reading through with no blur: black-on-white behind a material shows at most 1.2:1", () => {
    const fails: string[] = [];
    for (const theme of ["light", "dark"] as const) for (const level of LEVELS) {
      const tint = present(parseColor(token(theme, level)));
      const ghost = contrastRatio(blendOver(tint.rgb, tint.alpha, BLACK), blendOver(tint.rgb, tint.alpha, WHITE));
      if (ghost > 1.2) fails.push(`${theme} ${level}: page text behind reads at ${round(ghost)}:1`);
    }
    expect(fails).toEqual([]);
  });

  it("turns opaque, unblurred and rimless when transparency is reduced, contrast raised, colours forced or blur missing", () => {
    const opaque: Record<(typeof LEVELS)[number], string> = { "--mat-thin": "var(--pop)", "--mat-regular": "var(--sheet)", "--mat-chrome": "var(--raised)" };
    const attr = declarations(block(':root[data-transparency="reduced"], :root[data-transparency="reduced"] :is(.mini, .dark), :root[data-contrast="more"], :root[data-contrast="more"] :is(.mini, .dark)'));
    const reduceBody = block("@media (prefers-reduced-transparency: reduce)");
    const contrastBody = block("@media (prefers-contrast: more), (forced-colors: active)");
    const reduce = declarations(reduceBody);
    const contrast = declarations(contrastBody);
    const noBlur = declarations(block("@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))"));
    for (const [name, d] of [["data-transparency", attr], ["reduce media", reduce], ["contrast media", contrast], ["no backdrop-filter", noBlur]] as const) {
      for (const level of LEVELS) expect(d.get(level), `${name} ${level}`).toBe(opaque[level]);
      expect(d.get("--mat-rim"), `${name} rim`).toBe("0 0 #0000");
    }
    for (const d of [attr, reduce, contrast]) {
      for (const level of LEVELS) expect(d.get(`${level}-filter`)).toBe("none");
      expect(d.get("--blur")).toBe("none");
    }
    // The media blocks reach nested theme containers too; the attribute rule reaches them through :is().
    expect(contrastBody).toContain(":root, .mini, .dark, .mini.dark {");
    // Mini's "Off" (data-transparency="full") cancels only the system's Reduce Transparency, with a guard that adds no
    // specificity on every selector; Increase Contrast and forced colours are never cancelled.
    const guard = ':where(:not(:root[data-transparency="full"], :root[data-transparency="full"] *))';
    const reduceSelectors = reduceBody.slice(0, reduceBody.indexOf("{")).split(",\n").map((s) => s.trim());
    expect(reduceSelectors).toEqual([":root", ".mini", ".dark", ".mini.dark"].map((s) => `${s}${guard}`));
    expect(contrastBody).not.toContain("data-transparency");
    expect(code).not.toMatch(/@media[^{]*prefers-reduced-transparency[^{]*,/);
    // The surfaces they fall back to are opaque in both themes.
    for (const theme of ["light", "dark"] as const) for (const t of ["--pop", "--sheet", "--raised"]) expect(() => solid(theme, t)).not.toThrow();
    // They come after the themes, so they win over them.
    expect(code.indexOf(':root[data-transparency="reduced"]')).toBeGreaterThan(code.indexOf(".dark, .mini.dark {"));
  });

  it("carries the older names along: --float-bg and --menu-bg are the thin material, menus and toasts use it", () => {
    expect(themes.light.get("--float-bg")).toBe("var(--mat-thin)");
    expect(themes.dark.get("--float-bg")).toBe("var(--mat-thin)");
    expect(mac.get("--menu-bg")).toBe("var(--mat-thin)");
    expect(code).toMatch(/\.mini-menu \{[^}]*backdrop-filter: var\(--mat-thin-filter\);[^}]*box-shadow: var\(--mat-rim\), var\(--c-pop-sh, var\(--menu-shadow\)\);/);
    expect(code).toMatch(/\.mini-toast \{[^}]*background: var\(--mat-thin\);[^}]*backdrop-filter: var\(--mat-thin-filter\);[^}]*box-shadow: var\(--mat-rim\), var\(--pop-shadow\);/);
  });
});

// ---------------------------------------------------------------- collaboration and arrangement (collaborative-sdk-and-accessibility § 6.5)
/** The bodies of every at-rule whose header is exactly `header`. */
function blocks(header: string): string[] {
  return [...code.matchAll(new RegExp(`^${esc(header)} \\{`, "gm"))].map((m) => blockAt(present(m.index)));
}
/** The selector lists (split on commas, trimmed) of every rule in `body` that declares something matching `decl`. */
function selectorsDeclaring(body: string, decl: RegExp): string[] {
  return [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => decl.test(present(m[2]))).flatMap((m) => present(m[1]).split(",").map((x) => x.trim()));
}

describe("collaboration indicators", () => {
  const PEERS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `--peer-${i}`);

  it("has eight distinct peer hues in each theme, each selected by data-peer-hue", () => {
    for (const theme of ["light", "dark"] as const) expect(new Set(PEERS.map((p) => hex(solid(theme, p)))).size).toBe(8);
    for (const [i, p] of PEERS.entries()) expect(code).toContain(`[data-peer-hue="${i}"] { --peer: var(${p}); }`);
  });

  it("keeps peer hues and the snap guide at 3:1 or more against --ground, --side and --raised, in light and dark", () => {
    const low: string[] = [];
    for (const theme of ["light", "dark"] as const) for (const name of [...PEERS, "--guide"]) low.push(...under3(theme, solid(theme, name), name));
    expect(low).toEqual([]);
  });

  it("keeps the name on a peer hue readable: 4.5:1 or more for --on-peer", () => {
    for (const theme of ["light", "dark"] as const) for (const p of PEERS) {
      expect(contrastRatio(solid(theme, "--on-peer"), solid(theme, p)), `${theme} --on-peer on ${p}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("tells the states apart by border style, and a peer's outline from the focus ring", () => {
    expect(code).toMatch(/^\.collab-pill \{[^}]*border: 1px solid /m);
    expect(code).toMatch(/^\.collab-pill\[data-readonly\] \{ border-style: dashed; \}/m);
    expect(code).toMatch(/^\.collab-pill\[data-copy\] \{ border-style: double;/m);
    expect(code).toMatch(/^\.peer-outline \{[^}]*outline: 2px dotted var\(--peer/m);
    expect(code).toMatch(/^:focus-visible \{ outline: 2px solid var\(--focus-ring\)/m);
    // The dotted outline sits further out than the focus ring, so it never covers it.
    const offset = Number(/^\.peer-outline \{[^}]*outline-offset: (\d+)px/m.exec(code)?.[1]);
    expect(offset).toBeGreaterThan(2 + 1);
  });

  it("keeps the pill at the hit size (44 px under a coarse pointer) and its compact text in the accessibility tree", () => {
    expect(code).toMatch(/^\.collab-pill \{[^}]*min-height: var\(--hit\); min-width: var\(--hit\)/m);
    expect(code).toMatch(/^\.presence-more \{[^}]*min-width: var\(--hit\); min-height: var\(--hit\)/m);
    const compact = /^\.collab-pill\[data-compact\] \.collab-pill-label \{([^}]*)\}/m.exec(code)?.[1] ?? "";
    expect(compact).toContain("clip-path: inset(50%)");
    expect(compact).not.toMatch(/display:\s*none|visibility:\s*hidden/);
    const sr = /^\.sr-only \{([^}]*)\}/m.exec(code)?.[1] ?? "";
    expect(sr).toContain("clip-path: inset(50%)");
    expect(sr).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  });

  it("has a forced-colours block for the pill, grips, guides and peer marks: system colours, real borders, dotted outline", () => {
    const body = blocks("@media (forced-colors: active)").find((b) => b.includes(".collab-pill"));
    expect(body).toBeDefined();
    const bordered = selectorsDeclaring(present(body), /border: 1px solid CanvasText; background: Canvas; color: CanvasText/);
    for (const s of [".collab-pill", ".grip", ".snap-guide", ".peer-tag", ".peer-outline"]) expect(bordered, s).toContain(s);
    expect(body).toMatch(/\.grip:focus-visible, \.pane:focus-within > \.phead \{ outline: 2px solid Highlight;/);
    expect(body).toMatch(/\.snap-guide\.hot \{ border: 2px dashed Highlight; \}/);
    expect(body).toMatch(/\.peer-outline \{[^}]*outline: 2px dotted CanvasText; \}/);
    expect(body).toMatch(/\.collab-pill\[data-readonly\] \{ border-style: dashed; \}/);
    expect(body).toMatch(/\.collab-pill\[data-copy\] \{ border-style: double;/);
    expect(body).toMatch(/\.collab-pill svg[^{]*\{ fill: currentColor; \}/);
  });

  it("removes their transitions and animations under reduced motion: the setting, and the system unless Full was picked", () => {
    const want = [".collab-pill", ".collab-pill *", ".grip", ".snap-guide", ".peer-tag", ".peer-outline", ".peer-cursor"];
    const listed = (selector: string) => /:is\(([^)]*)\)/.exec(selector)?.[1]?.split(",").map((x) => x.trim()) ?? [];
    const off = /transition: none !important; animation: none !important;/;
    const whole = new RegExp(`^:root\\[data-motion="reduced"\\] (:is\\([^)]*\\)) \\{ ${off.source} \\}`, "m").exec(code);
    expect(whole).toBeTruthy();
    for (const s of want) expect(listed(present(present(whole)[1])), s).toContain(s);
    const media = blocks("@media (prefers-reduced-motion: reduce)").find((b) => b.includes(".collab-pill"));
    expect(media).toBeDefined();
    const sys = new RegExp(`:root:not\\(\\[data-motion="full"\\]\\) (:is\\([^)]*\\)) \\{ ${off.source} \\}`).exec(present(media));
    for (const s of want) expect(listed(present(present(sys)[1])), s).toContain(s);
  });
});

// ---------------------------------------------------------------- text contrast (WCAG 2.x AA, 4.5:1) and surface elevation
const TEXT_ON = ["--ground", "--side", "--desk"] as const;
const TEXT_TOKENS = ["--faint", "--muted", "--ok-ink", "--agent-ink", "--warn-ink", "--danger-ink"] as const;

describe("text contrast on the grounds (WCAG AA)", () => {
  it("keeps --faint, --muted and the status inks at 4.5:1 or more on --ground, --side and --desk, in light and dark", () => {
    const low: string[] = [];
    for (const theme of ["light", "dark"] as const) {
      for (const t of TEXT_TOKENS) {
        for (const g of TEXT_ON) {
          const r = contrastRatio(solid(theme, t), solid(theme, g));
          if (r < 4.5) low.push(`${theme} ${t} on ${g}: ${round(r)}:1`);
        }
      }
    }
    expect(low).toEqual([]);
  });

  it("keeps the ink and ink2 at 7:1 or more on the grounds (body text is AAA)", () => {
    const low: string[] = [];
    for (const theme of ["light", "dark"] as const) for (const t of ["--ink", "--ink2"]) for (const g of TEXT_ON) {
      const r = contrastRatio(solid(theme, t), solid(theme, g));
      if (r < 7) low.push(`${theme} ${t} on ${g}: ${round(r)}:1`);
    }
    expect(low).toEqual([]);
  });

  it("keeps --on-accent at 3:1 or more on the default accent (UI components and large text), in light and dark", () => {
    for (const theme of ["light", "dark"] as const) {
      expect(contrastRatio(solid(theme, "--on-accent"), (theme === "light" ? accent.light : accent.dark)), `${theme} --on-accent on the default accent`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("light surfaces and hairlines", () => {
  it("lifts --raised off --ground with a visible but gentle step, and keeps the field at least as light as --ground", () => {
    const lum = (c: Rgb) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
    const ground = solid("light", "--ground"), raised = solid("light", "--raised"), field = solid("light", "--field");
    expect(lum(raised)).toBeGreaterThan(lum(ground)); // a card is lighter than the plane it sits on
    expect(lum(raised) - lum(ground)).toBeLessThan(0.04); // ...but only slightly: no heavy banding
    expect(lum(field)).toBeGreaterThanOrEqual(lum(ground));
  });

  it("draws light hairlines and the card ring heavy enough to read on white without looking heavy", () => {
    const alpha = (name: string) => present(parseColor(token("light", name))).alpha;
    expect(alpha("--hair")).toBeGreaterThanOrEqual(0.1);
    expect(alpha("--hair2")).toBeGreaterThanOrEqual(0.16);
    expect(alpha("--hair3")).toBeGreaterThanOrEqual(0.22);
    expect(alpha("--hair3")).toBeLessThanOrEqual(0.3);
    const ring = /0 0 0 \.5px rgba\(0,0,0,([\d.]+)\)/.exec(token("light", "--card-shadow"));
    expect(Number(ring?.[1])).toBeGreaterThanOrEqual(0.14);
  });

  it("keeps the shell's selection, keyline, badge and update-tip colours as tokens in both themes", () => {
    for (const theme of ["light", "dark"] as const) for (const t of ["--sel-strong", "--sel-strong-line", "--focus-line", "--upd-tip", "--on-upd-tip", "--on-badge", "--badge-red"]) {
      expect(themes[theme].get(t), `${theme} ${t}`).toBeTruthy();
    }
    for (const theme of ["light", "dark"] as const) {
      expect(contrastRatio(solid(theme, "--on-upd-tip"), solid(theme, "--upd-tip")), `${theme} update tip`).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(solid(theme, "--on-badge"), solid(theme, "--badge-red")), `${theme} badge`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("gives an on switch a track (--ok-fill) its white thumb holds 3:1 on, in both themes", () => {
    const white = present(parseColor("#ffffff")).rgb;
    for (const theme of ["light", "dark"] as const) {
      expect(contrastRatio(white, solid(theme, "--ok-fill")), `${theme} thumb on track`).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(solid(theme, "--ok-fill"), solid(theme, "--raised")), `${theme} track on --raised`).toBeGreaterThanOrEqual(3);
    }
    expect(code).toMatch(/^\.mini-switch\[aria-checked="true"\] \{ background-color: var\(--ok-fill\); \}/m);
  });

  it("has a --hair-0 line half as strong as --hair, derived so a pack's own --hair carries it, used by list rows and the sidebar", () => {
    for (const theme of ["light", "dark"] as const) expect(themes[theme].get("--hair-0"), theme).toBe("color-mix(in srgb, var(--hair) 50%, transparent)");
    expect(code).toMatch(/\.tbl td\{[^}]*border-bottom:1px solid var\(--hair-0\)/);
    expect(code).toMatch(/\.tbl th\{[^}]*border-bottom:1px solid var\(--hair-0\)/);
    expect(code).toMatch(/\.mini-dialog \.df, \.mini-sheet \.df \{[^}]*border-top: 1px solid var\(--hair-0\)/);
    expect(code).toMatch(/\.mini-sheet \.dh \{[^}]*border-bottom: 1px solid var\(--hair-0\)/);
    const sidebar = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../shell/src/sidebar.css"), "utf8");
    expect(sidebar.match(/--sb-sep: var\(--hair-0, /g)).toHaveLength(2);
    expect(sidebar).not.toMatch(/--sb-sep: var\(--hair,/);
  });

  it("keeps the faint --hair-0 line visible over every opaque surface, and the contrast override at the full --hair", () => {
    // Half of --hair, as an alpha over the surface it divides. Vibrancy and glass are composited by the OS at run time and
    // cannot be measured here; the line is a black or white overlay, so it shifts whatever sits behind it by the same fraction.
    for (const theme of ["light", "dark"] as const) {
      const hair = parseColor(token(theme, "--hair"));
      expect(hair, `${theme} --hair`).not.toBeNull();
      if (!hair) continue;
      for (const surface of ["--ground", "--side", "--raised", "--raised2", "--field", "--sheet"]) {
        const bg = solid(theme, surface);
        expect(contrastRatio(blendOver(hair.rgb, hair.alpha / 2, bg), bg), `${theme} --hair-0 on ${surface}`).toBeGreaterThanOrEqual(1.04);
      }
    }
    expect(code).toMatch(/data-contrast="more"\][^{]*\{[^}]*--hair-0: var\(--hair\)/);
  });

  it("states .card once: the dark theme needs no copy of it", () => {
    expect(code).not.toMatch(/^\.dark \.card \{/m);
    expect(stripHooks(code)).toMatch(/^\.card\{background:var\(--raised\);[^}]*box-shadow:var\(--card-shadow\)/m);
  });
});

// ---------------------------------------------------------------- more contrast, from the system or chosen in Mini (html[data-contrast="more"])
describe("more contrast", () => {
  // Liquid Glass adds its own `prefers-contrast` block (tested below); this one is the block that restates the grounds.
  const media = blocks("@media (prefers-contrast: more)").find((b) => b.includes(":root, .mini {")) ?? "";
  /** The declarations of the rule inside `body` whose selector is exactly `selector`. */
  const inner = (body: string, selector: string) => {
    const at = body.indexOf(`${selector} {`);
    if (at < 0) throw new Error(`no rule "${selector}"`);
    return declarations(body.slice(body.indexOf("{", at) + 1, body.indexOf("}", at)));
  };
  const sys = { light: inner(media, ":root, .mini"), dark: inner(media, ".dark, .mini.dark") };
  const attr = { light: rule(':root[data-contrast="more"], :root[data-contrast="more"] .mini'), dark: rule(':root[data-contrast="more"].dark, :root[data-contrast="more"] :is(.dark, .mini.dark)') };

  it("has a data-contrast block for both themes that repeats the prefers-contrast one exactly", () => {
    for (const theme of ["light", "dark"] as const) {
      expect(attr[theme].size, theme).toBeGreaterThanOrEqual(8);
      expect([...attr[theme]], theme).toEqual([...sys[theme]]);
      // The ring keeps the 3:1 lightness clamp from the accent block; Increase contrast only widens it (below).
      expect(attr[theme].has("--focus-ring"), theme).toBe(false);
      // The strong selection steps up with the hairlines through a --hair3 keyline (SB-05). Its fill is left alone: a
      // heavier fill behind the row's text would take contrast from that text (liquidTokens.test.ts).
      expect(attr[theme].get("--sel-strong-line"), theme).toBe("var(--hair3)");
      expect(attr[theme].has("--sel-strong"), theme).toBe(false);
    }
    expect(code).toContain(':root[data-contrast="more"] .inp { box-shadow: 0 0 0 1px var(--hair3) !important; }');
    expect(code).toMatch(/:root\[data-contrast="more"\] :focus-visible \{ outline-width: (\d+)px; \}/);
    expect(Number(present(/:root\[data-contrast="more"\] :focus-visible \{ outline-width: (\d+)px; \}/.exec(code))[1])).toBeGreaterThanOrEqual(2);
    // After the themes, so it wins over them.
    expect(code.indexOf(':root[data-contrast="more"], :root[data-contrast="more"] .mini {')).toBeGreaterThan(code.indexOf(".dark, .mini.dark {"));
  });

  it("never redeclares --focus-ring in a prefers-contrast or data-contrast rule, so the clamped ring survives (C1)", () => {
    const contrastRules = [
      ...blocks("@media (prefers-contrast: more)"),
      ...[...code.matchAll(/[^{}]*data-contrast="more"[^{}]*\{([^}]*)\}/g)].map((m) => m[1]),
    ];
    expect(contrastRules.length).toBeGreaterThanOrEqual(3);
    for (const body of contrastRules) expect(body).not.toMatch(/--focus-ring\s*:/);
  });

  it("raises secondary text and hairlines over the themes, keeping text at 4.5:1 or more (7:1 for --muted) on the grounds", () => {
    const low: string[] = [];
    for (const theme of ["light", "dark"] as const) {
      for (const t of ["--muted", "--faint"]) {
        const c = present(parseColor(present(attr[theme].get(t)))).rgb;
        for (const g of TEXT_ON) {
          const r = contrastRatio(c, solid(theme, g));
          if (r < 4.5) low.push(`${theme} ${t} on ${g}: ${round(r)}:1`);
          expect(r, `${theme} ${t} on ${g} is higher than without`).toBeGreaterThan(contrastRatio(solid(theme, t), solid(theme, g)));
        }
      }
      expect(attr[theme].get("--hair-0"), `${theme} --hair-0 is as strong as --hair`).toBe("var(--hair)");
      for (const h of ["--hair", "--hair2", "--hair3"]) expect(present(parseColor(present(attr[theme].get(h)))).alpha, `${theme} ${h}`).toBeGreaterThan(present(parseColor(token(theme, h))).alpha);
    }
    expect(low).toEqual([]);
  });
});

// ---------------------------------------------------------------- Liquid Glass surfaces
describe("Liquid Glass surfaces", () => {
  const liquid = {
    light: rule(':root[data-material="liquid"], [data-material="liquid"] .mini'),
    dark: rule(':root[data-material="liquid"].dark, [data-material="liquid"] .dark, [data-material="liquid"] .mini.dark'),
  };
  it("paints no ground, so the glass under the page shows", () => {
    for (const t of ["light", "dark"] as const) for (const name of ["--desk", "--side", "--ground"]) expect(liquid[t].get(name), `${t} ${name}`).toBe("transparent");
  });
  it("turns cards, fields, buttons and washes into light translucent fills, never opaque slabs", () => {
    for (const t of ["light", "dark"] as const) {
      for (const name of ["--raised", "--raised2", "--wash", "--field", "--pill"]) {
        const p = parseColor(liquid[t].get(name) ?? "");
        expect(p, `${t} ${name}`).not.toBeNull();
        expect(present(p).alpha, `${t} ${name}`).toBeGreaterThan(0);
        expect(present(p).alpha, `${t} ${name}`).toBeLessThanOrEqual(0.7);
        // A white wash: lighter than the glass in both themes, the way grouped content sits on glass.
        expect(present(p).rgb).toEqual([1, 1, 1]);
      }
    }
  });
  it("keeps a solid ground for what must hide what is behind it, and covers sticky bars with the chrome material", () => {
    for (const t of ["light", "dark"] as const) {
      expect(liquid[t].get("--ground-solid")).toBe(hex(solid(t, "--ground")));
      expect(liquid[t].get("--cover")).toBe("var(--mat-chrome)");
    }
    expect(rule(":root, .mini, .dark")).toEqual(new Map([["--ground-solid", "var(--ground)"], ["--cover", "var(--ground)"]]));
    expect(code).toMatch(/\.tbl th\{[^}]*position:sticky[^}]*background:var\(--cover\)/);
  });
  it("leaves popovers, menus and the materials alone: they float over page content the glass cannot hide", () => {
    for (const t of ["light", "dark"] as const) for (const name of ["--pop", "--sheet", "--mat-thin", "--mat-regular", "--mat-chrome"]) expect(liquid[t].has(name), `${t} ${name}`).toBe(false);
  });
  it("draws stronger content edges under Increase Contrast", () => {
    const more = blocks("@media (prefers-contrast: more)").find((b) => b.includes('[data-material="liquid"]')) ?? "";
    expect(more).toMatch(/--card-shadow:0 0 0 1px rgba\(0,0,0,\.4\)/);
    expect(more).toMatch(/--card-shadow:0 0 0 1px rgba\(255,255,255,\.4\)/);
  });
});

describe("menu rows under the pointer", () => {
  it("take the accent's own text colour, so a pack with a light accent (Pearl in dark) keeps its row legible", () => {
    const rules = [...code.matchAll(/\.mi:hover:not\(:disabled\)[^{]*\{([^}]*)\}/g)].map((m) => present(m[1]));
    const coloured = rules.filter((r) => /(^|[;\s])color\s*:/.test(r) && !/HighlightText/.test(r));
    expect(coloured.length).toBeGreaterThanOrEqual(2);
    for (const r of coloured) expect(r).toMatch(/color\s*:\s*var\(--on-accent,\s*#fff\)/);
  });
});

describe("one menu row lit at a time", () => {
  it("every rule that lights the row under the pointer stands down while the keys lead (`data-keys` on the menu)", () => {
    const selectors = [...code.matchAll(/([^{}]*\.mi:hover[^{]*)\{/g)].map((m) => present(m[1]).split(",").filter((x) => /\.mi:hover/.test(x)));
    expect(selectors.flat().length).toBeGreaterThanOrEqual(3);
    for (const sel of selectors.flat()) expect(sel).toMatch(/\.mi:hover:not\(:disabled\):not\(\[data-keys\] \*\)/);
  });
  it("the row the keys are on is lit in a menu that was opened with the mouse, where WebKit has no :focus-visible", () => {
    const of = (sel: string) => [...code.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => present(m[1]).split(",").some((x) => x.trim() === sel)).map((m) => present(m[2]).trim()).filter((r) => !/^outline-offset/.test(r));
    expect(of("[data-keys] .mi:focus")).toHaveLength(2);
    expect(of("[data-keys] .mi:focus")).toEqual(of(".mi:focus-visible"));
  });
});

describe("shortcut chip on a filled button", () => {
  it("takes the button's own label colour, not muted ink on the accent fill", () => {
    expect(css).toMatch(/\.btn\.primary \.kbd, \.btn\.danger \.kbd\{color:inherit;/);
  });
});

describe("one hover for an icon button", () => {
  it("is a single rule that fills with --fill2, lifts the glyph to ink and stands down while disabled or aria-disabled", () => {
    const rules = [...code.matchAll(/(?:^|\})\s*\.ib:hover(:not\(:disabled\)(?::where\(:not\(\[aria-disabled="true"\]\)\))?)?\s*\{([^}]*)\}/g)];
    expect(rules, "a second .ib:hover rule would fight the first over the background").toHaveLength(1);
    expect(present(rules[0])[1]).toBe(':not(:disabled):where(:not([aria-disabled="true"]))');
    expect(present(rules[0])[2]).toMatch(/background(-color)?:\s*var\(--fill2\)/);
    expect(present(rules[0])[2]).toMatch(/color:\s*var\(--ink\)/);
  });
});

describe("the ring round what needs the person", () => {
  it("calls a few times and then stands still: it stands on glass, which is painted again with every frame for as long as something waits", () => {
    expect(css).toMatch(/\.mini-attn \{[^}]*animation: mini-attn 1\.8s var\(--ease\) 3;/);
  });
});
