// The drag-and-drop colour family (--a-drop-rest, --a-drop, --a-drop-edge): accent-derived, held at the tint accent text is
// measured on, and used by the surfaces that take a drop instead of each mixing its own.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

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
});
