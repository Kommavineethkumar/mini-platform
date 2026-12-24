// The empty dot of a choice card, and the orange words on a widget: measured from the stylesheets, light and dark.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { WG_TINT_VAR } from "./widgets";
import { contrastRatio, parseColor, type Rgb } from "./contrast";

const here = dirname(fileURLToPath(import.meta.url));
const read = (f: string) => readFileSync(join(here, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = read("tokens.css"), widgets = read("widgets.css");
const body = (css: string, from: string) => { const at = css.indexOf(from); if (at < 0) throw new Error(from); return css.slice(at, css.indexOf("}", at)); };
const theme = { light: body(tokens, ":root, .mini {\n  --desk:"), dark: body(tokens, ".dark, .mini.dark {\n") };
const colour = (t: "light" | "dark", n: string): Rgb => parseColor(new RegExp(`${n}:([^;]+);`).exec(theme[t])![1]!)!.rgb;
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/** color-mix(in oklab, c p%, #000): OKLab scales with the cube root of light, so the linear channels scale by p cubed. */
const towardsBlack = (c: Rgb, p: number) => c.map((v) => gam(lin(v) * p ** 3)) as unknown as Rgb;

describe("the dot on a card that chooses one thing, in Settings and in setup", () => {
  it("is drawn in --faint, 3:1 or more on every surface (the hairline before measured 1.8:1)", () => {
    const page = (f: string) => readFileSync(join(here, "../../shell/src/pages", f), "utf8");
    expect(/^\.set-choice-dot \{[^}]*\}/m.exec(page("settings/settingsUi.css"))?.[0]).toContain("var(--faint)");
    expect(/^\.onb-pick \{[^}]*\}/m.exec(page("onboarding/onboarding.css"))?.[0]).toContain("var(--faint)");
    for (const t of ["light", "dark"] as const) for (const g of ["--ground", "--side", "--raised", "--field"])
      expect(contrastRatio(colour(t, "--faint"), colour(t, g)), `${t} ${g}`).toBeGreaterThanOrEqual(3);
  });
});

describe("a widget's accent words", () => {
  const light = parseColor(/--wgl-accent, (#\w+)/.exec(widgets)![1]!)!.rgb, dark = parseColor(/--wgd-accent, (#\w+)/.exec(widgets)![1]!)!.rgb;
  const share = Number(/color-mix\(in oklab, var\(--wg-accent\) (\d+)%, #000\)/.exec(widgets)![1]) / 100;
  it("read at 4.5:1 on the widget and on its grey chip", () => {
    const ink = towardsBlack(light, share);
    expect(widgets).toContain("--wgd-accent-ink, color-mix(in oklab, var(--wg-accent) 80%, #fff)"); // lighter than the fill, so at least the figures below
    for (const g of ["#ffffff", "#fafafb", "#ececee"]) expect(contrastRatio(ink, g), g).toBeGreaterThanOrEqual(4.5);
    for (const g of ["#18181b", "#1c1c20", "#28282c"]) expect(contrastRatio(dark, g), g).toBeGreaterThanOrEqual(4.5);
  });
  it("a badge takes its words' colour from the inks too", () => {
    expect(WG_TINT_VAR).toMatchObject({ accent: expect.stringContaining("--wg-accent-ink"), agent: "var(--agent-ink)", warn: "var(--warn-ink)" });
  });
  it("a chart's caption keeps its height at large text, where the chart above it gives way", () => {
    expect(widgets).toMatch(/\.wv-chart:not\(\.wv\) > \.wv-cap \{ flex: none; \}/);
  });
  it("use the ink, never the fill, and the dark count badge has dark figures", () => {
    for (const m of widgets.matchAll(/([^{}]*)\{([^{}]*)\}/g)) if (/(?:^|[;\s])color: var\(--wg-accent[,)]/.test(m[2]!)) throw new Error(m[1]!.trim());
    expect(contrastRatio(parseColor(/--wgd-on-accent, (#\w+)/.exec(widgets)![1]!)!.rgb, dark)).toBeGreaterThanOrEqual(4.5);
  });
});
