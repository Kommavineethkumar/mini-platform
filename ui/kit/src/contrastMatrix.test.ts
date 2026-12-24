// WCAG 2.2 AA over the whole token palette, light and dark, read from tokens.css itself (so a token edit re-measures it):
// every text token on every opaque surface it can sit on (4.5:1, 1.4.3), and the non-text pairs a control needs to be
// found (accent, focus ring, field edge) at 3:1 (1.4.11). tokens.test.ts holds the narrower, older checks (ring clamp,
// materials); this is the matrix that stops a dark-theme edit from quietly dropping one cell.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blendOver, contrastRatio, parseColor, type Rgb } from "./contrast";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Declarations of the first top-level rule whose selector is exactly `selector` (and that declares `has`, if given). */
function declarations(selector: string, has?: string): Map<string, string> {
  for (let at = css.indexOf(`\n${selector} {`); at >= 0; at = css.indexOf(`\n${selector} {`, at + 1)) {
    const open = css.indexOf("{", at);
    const out = new Map<string, string>();
    for (const m of css.slice(open + 1, css.indexOf("}", open)).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim());
    if (!has || out.has(has)) return out;
  }
  throw new Error(`tokens.css has no rule "${selector}"${has ? ` declaring ${has}` : ""}`);
}
const themes = { light: declarations(":root, .mini"), dark: declarations(".dark, .mini.dark") } as const;
type Theme = keyof typeof themes;

function value(theme: Theme, name: string, depth = 0): string | undefined {
  const v = themes[theme].get(name);
  const ref = v && /^var\((--[\w-]+)\)$/.exec(v);
  return ref && depth < 8 ? value(theme, ref[1]!, depth + 1) : v;
}
/** The token as an opaque colour, or undefined when it is a tint, a gradient or not a colour (those are not measured here). */
function opaque(theme: Theme, name: string): Rgb | undefined {
  const raw = value(theme, name);
  const p = raw ? parseColor(raw) : null;
  return p && p.alpha === 1 ? p.rgb : undefined;
}

const SURFACES = ["--ground", "--side", "--desk", "--raised", "--raised2", "--field", "--sheet"];
const TEXT = ["--ink", "--ink2", "--muted", "--faint", "--link", "--ok-ink", "--warn-ink", "--danger-ink", "--agent-ink", "--progress-ink"];

function under(theme: Theme, fgs: string[], bgs: string[], min: number): string[] {
  const low: string[] = [];
  for (const bg of bgs) for (const fg of fgs) {
    const a = opaque(theme, fg), b = opaque(theme, bg);
    if (!a || !b) continue;
    const r = contrastRatio(a, b);
    if (r < min) low.push(`${theme} ${fg} on ${bg}: ${Math.round(r * 100) / 100}:1`);
  }
  return low;
}

/** The translucent fills text sits on (selected row, chip, hover, agent wash), each composited over every opaque surface. */
const FILLS = ["--sel", "--fill2", "--hover", "--agent-wash"];
const ON_FILL = ["--ink", "--ink2", "--muted", "--agent-ink"];

function underFills(theme: Theme, min: number): string[] {
  const low: string[] = [];
  for (const fill of FILLS) {
    const raw = value(theme, fill);
    const f = raw ? parseColor(raw) : null;
    if (!f || f.alpha === 1) continue;
    for (const s of SURFACES) {
      const surface = opaque(theme, s);
      if (!surface) continue;
      const bg = blendOver(f.rgb, f.alpha, surface);
      for (const fg of ON_FILL) {
        // The agent's ink is only ever drawn on the agent's wash, and the wash only carries the agent's ink or --ink.
        if ((fg === "--agent-ink") !== (fill === "--agent-wash") && fg !== "--ink") continue;
        const a = opaque(theme, fg);
        if (!a) continue;
        const r = contrastRatio(a, bg);
        if (r < min) low.push(`${theme} ${fg} on ${fill} over ${s}: ${Math.round(r * 100) / 100}:1`);
      }
    }
  }
  return low;
}

describe("contrast matrix (WCAG 2.2 AA), light and dark", () => {
  it("measures a real number of pairs (the parser did not silently skip the palette)", () => {
    for (const theme of ["light", "dark"] as const) {
      const measured = SURFACES.filter((s) => opaque(theme, s)).length * TEXT.filter((t) => opaque(theme, t)).length;
      expect(measured, theme).toBeGreaterThanOrEqual(40);
    }
  });

  it("keeps the colours of code at 4.5:1 or more on the tints of a merge conflict in the Editor", () => {
    const low: string[] = [];
    for (const theme of ["light", "dark"] as const) for (const tint of ["--progress-wash", "--ok-wash", "--fill2"]) {
      const f = parseColor(value(theme, tint) ?? ""), ground = opaque(theme, "--ground");
      if (!f || !ground) throw new Error(`${theme} ${tint} is not a colour`);
      const bg = blendOver(f.rgb, f.alpha, ground);
      for (const fg of [...TEXT, "--private"]) { const a = opaque(theme, fg), r = a ? contrastRatio(a, bg) : 0; if (r < 4.5) low.push(`${theme} ${fg} on ${tint}: ${r.toFixed(2)}:1`); }
    }
    expect(low).toEqual([]);
  });

  it("keeps every text token at 4.5:1 or more on every opaque surface", () => {
    expect([...under("light", TEXT, SURFACES, 4.5), ...under("dark", TEXT, SURFACES, 4.5)]).toEqual([]);
  });

  it("keeps text at 4.5:1 or more on the translucent fills too, composited over every surface (K-5)", () => {
    const measured = FILLS.filter((f) => { const p = parseColor(value("light", f) ?? ""); return p && p.alpha < 1; });
    expect(measured.length).toBeGreaterThanOrEqual(3);
    expect([...underFills("light", 4.5), ...underFills("dark", 4.5)]).toEqual([]);
  });

  it("keeps the focus ring, the accent and the link at 3:1 or more on every surface (UI components)", () => {
    expect([...under("light", ["--sys-accent", "--accent"], SURFACES, 3), ...under("dark", ["--sys-accent", "--accent"], SURFACES, 3)]).toEqual([]);
  });

  it("keeps the focus ring declared for the dark theme at 3:1 or more on every surface", () => {
    // --focus-ring is var(--sys-accent) in tokens.css's accent block (not in the theme block), so measure what it points at.
    const accentBlock = declarations(".dark", "--sys-accent");
    const ring = accentBlock.get("--focus-ring");
    expect(ring).toBe("var(--sys-accent)");
    const accent = parseColor(accentBlock.get("--sys-accent")!)!.rgb;
    const low = SURFACES.flatMap((s) => {
      const bg = opaque("dark", s);
      return bg && contrastRatio(accent, bg) < 3 ? [`dark ring on ${s}`] : [];
    });
    expect(low).toEqual([]);
  });

  it("form controls: field text and placeholder 4.5:1 on --field; track, thumb ring, swatch ring and picker icons 3:1 (controls.css)", () => {
    const controls = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "controls.css"), "utf8");
    // The parts that identify a control are drawn only from these tokens, so measuring them measures the control.
    expect(controls).toMatch(/linear-gradient\(to right, var\(--accent\) var\(--p\), var\(--faint\) var\(--p\)\)/);
    expect(controls).toMatch(/slider-thumb \{[^}]*0 0 0 3px var\(--faint\)/s);
    expect(controls).toMatch(/\.mini-color \{[^}]*box-shadow: 0 0 0 1px var\(--faint\)/s);
    for (const theme of ["light", "dark"] as const) {
      expect(under(theme, ["--ink", "--muted"], ["--field"], 4.5), `${theme} text`).toEqual([]);
      expect(under(theme, ["--faint", "--muted", "--accent"], ["--field", "--raised", "--ground"], 3), `${theme} parts`).toEqual([]);
    }
  });
});

describe("neutral Pill label (Settings > Engine 'Not available')", () => {
  it("reads at 4.5:1 or more: --muted on --fill2 over every surface, and the engine card is not dimmed as a whole", () => {
    const pairs = [...underFills("light", 4.5), ...underFills("dark", 4.5)].filter((l) => l.includes("--muted on --fill2"));
    expect(pairs).toEqual([]);
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../shell/src/pages/settings/engine.tsx"), "utf8");
    expect(src).not.toMatch(/data-status=\{status\}[^>]*opacity: grey/);
  });
});

describe("menu shortcut hint (.mi-k)", () => {
  it("is drawn in a text token the matrix holds at 4.5:1 on every surface and fill (the menu is a translucent surface), not --faint", () => {
    const rule = /\.mi \.mi-k \{([^}]*)\}/.exec(css)?.[1] ?? "";
    const token = /color: var\((--[a-z0-9-]+)\)/.exec(rule)?.[1];
    expect(token).toBe("--muted");
    expect(TEXT).toContain(token);
    expect(ON_FILL).toContain(token);
    expect(rule).not.toMatch(/opacity/);
  });
});
