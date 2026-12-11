// The drag-and-drop colour family (--a-drop-rest, --a-drop, --a-drop-edge): accent-derived, held at the tint accent text is
// measured on, and used by the surfaces that take a drop instead of each mixing its own.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blendOver, contrastRatio, parseColor } from "./contrast";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), "utf8");
const tokens = read("tokens.css");

function mixPercent(name: string): number {
  const m = new RegExp(`${name}:\\s*color-mix\\(in srgb, var\\(--sys-accent\\) (\\d+)%, transparent\\)`).exec(tokens);
  if (!m) throw new Error(`${name} is not an accent mix in tokens.css`);
  return Number(m[1]);
}

describe("drop tokens", () => {
  it("are mixed from the system accent, so they follow the user's choice", () => {
    for (const name of ["--a-drop-rest", "--a-drop", "--a-drop-edge"]) expect(mixPercent(name)).toBeGreaterThan(0);
  });

  it("step up from resting to hovered fill to edge", () => {
    expect(mixPercent("--a-drop-rest")).toBeLessThan(mixPercent("--a-drop"));
    expect(mixPercent("--a-drop")).toBeLessThan(mixPercent("--a-drop-edge"));
  });

  it("keep the edge strong enough to read as a boundary on a light ground", () => {
    expect(mixPercent("--a-drop-edge")).toBeGreaterThanOrEqual(80);
  });

  it("keeps the edge at 3:1 or more over the light and dark grounds for the default accents (WCAG 1.4.11)", () => {
    const edge = mixPercent("--a-drop-edge") / 100;
    const css = tokens.replace(/\/\*[\s\S]*?\*\//g, "");
    const firstBlock = (selector: string) => css.slice(css.indexOf(`\n${selector} {`), css.indexOf("}", css.indexOf(`\n${selector} {`)));
    const declared = (block: string, name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";
    const accents = { light: "#007aff", dark: "#0a84ff" } as const;
    expect(css).toContain(`--sys-accent: ${accents.light};`);
    expect(css).toContain(`.dark { --sys-accent: ${accents.dark};`);
    // Every accent the Settings page offers is set on :root by the shell, so the root-level tokens cover them all.
    const shell = read("../../shell/src/styles.css");
    const offered = [...shell.matchAll(/:root(\.dark)?\[data-accent="[a-z]+"\] \{ --sys-accent: (#[0-9a-f]{6});/g)];
    expect(offered).toHaveLength(14);
    for (const [theme, selector] of [["light", ":root, .mini"], ["dark", ".dark, .mini.dark"]] as const) {
      const accent = parseColor(accents[theme])?.rgb;
      expect(accent).toBeTruthy();
      const swatches = [accent, ...offered.filter((m) => (m[1] ? "dark" : "light") === theme).map((m) => parseColor(m[2] ?? "")?.rgb)];
      for (const surface of ["--ground", "--raised", "--side"]) {
        const bg = parseColor(declared(firstBlock(selector), surface));
        if (bg?.alpha !== 1) throw new Error(`${theme} ${surface} is not an opaque colour in tokens.css`);
        for (const swatch of swatches) {
          if (!swatch) throw new Error("an accent in the shell is not a hex colour");
          const ring = blendOver(swatch, edge, bg.rgb);
          expect(contrastRatio(ring, bg.rgb), `${theme} edge of ${swatch.join(",")} on ${surface}`).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it("keep the fill at or under the 14% tint accent text is verified on", () => {
    const tint = /ACCENT_TINT = (0\.\d+)/.exec(read("../../shell/src/state/accentText.ts"));
    expect(tint).not.toBeNull();
    expect(mixPercent("--a-drop") / 100).toBeLessThanOrEqual(Number(tint?.[1]));
  });

  it("are declared where --sys-accent can change (light and dark)", () => {
    expect(tokens).toMatch(/:root, \.dark \{\s*--a-drop-rest:/);
  });

  it.each([
    ["../../shell/src/sidebar.css", /\[data-drop="into"\][^{]*\{[^}]*var\(--a-drop\)[^}]*var\(--a-drop-edge\)/],
    ["../../../apps/schedule/src/styles.css", /\.river-pool\.over \{[^}]*var\(--a-drop\)[^}]*var\(--a-drop-edge\)/],
    ["../../../apps/schedule/src/styles.css", /\.river-channel\.dragging[^{]*\{[^}]*var\(--a-drop-rest\)/],
    ["../../../apps/terminal/src/styles.css", /\.term \.drop-cue \{[^}]*var\(--a-drop-edge\)[^}]*var\(--a-drop\)/],
    ["../../../apps/reader/src/styles.css", /\.drop \{[^}]*var\(--a-drop-edge\)[^}]*var\(--a-drop\)/],
  ])("%s draws its drop state from the tokens", (file, pattern) => {
    expect(read(file)).toMatch(pattern);
  });

  it("never meet a --sys-accent set below the root, so the root-resolved tokens cannot go stale there", () => {
    const sources = ["tokens.css", "../../shell/src/styles.css", "../../shell/src/sidebar.css", "../../../apps/schedule/src/styles.css", "../../../apps/terminal/src/styles.css", "../../../apps/reader/src/styles.css"];
    for (const file of sources) {
      const code = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
      for (const m of code.matchAll(/([^{}]+)\{[^{}]*--sys-accent\s*:/g)) {
        const selector = (m[1] ?? "").trim();
        expect(selector, `${file}: --sys-accent is set on ${selector}`).toMatch(/^(@supports[^{]*\{\s*)?(:root|\.dark)\b/);
      }
    }
  });
});
