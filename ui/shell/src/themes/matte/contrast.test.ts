// The Matte pack's colours keep their contrast: white on the lit key (text 4.5:1), the lit key against the desk and the ground
// (icons and shapes 3:1), and the muted and faint inks on every surface the pages put small text on.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import pack from "./theme.json";
import { must } from "../../testSupport";

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * must(c[0]) + 0.7152 * must(c[1]) + 0.0722 * must(c[2]);
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (must(hi) + 0.05) / (must(lo) + 0.05);
};

describe.each(["light", "dark"] as const)("matte %s", (mode) => {
  const t = pack.theme.tokens[mode] as Record<string, string>;
  const tk = (k: string): string => must(t[k]);
  it("text on the lit key is 4.5:1", () => expect(ratio(tk("on-accent"), tk("x-lit"))).toBeGreaterThanOrEqual(4.5));
  it("the lit key stands 3:1 off the desk and the ground", () => {
    expect(ratio(tk("x-lit"), tk("desk"))).toBeGreaterThanOrEqual(3);
    expect(ratio(tk("x-lit"), tk("ground"))).toBeGreaterThanOrEqual(3);
  });
  it("muted and faint ink are 4.5:1 on the ground, raised, field and desk", () => {
    for (const ink of ["muted", "faint"]) for (const s of ["ground", "raised", "field", "desk"]) expect(ratio(tk(ink), tk(s)), `${ink} on ${s}`).toBeGreaterThanOrEqual(4.5);
  });
  // The gate measured the segmented control's unselected label (muted ink) on the track's fill, #3c3e3f in dark, at 4.46:1 as drawn.
  it("muted ink clears 4.6:1 (4.5 plus the anti-aliasing margin) on the kit's segmented-control track", () => {
    if (mode === "dark") expect(ratio(tk("muted"), "#3c3e3f")).toBeGreaterThanOrEqual(4.6);
  });
});

// The kit's status pills (ok, agent, warn, danger, progress) write `--*-ink` on a `--*-wash` tint over whatever surface they sit on. The
// kit's values are right on Classic's light ground and fell to 4.2:1 on Matte's grey desk and side, so the pack carries its own inks
// (`x-*-ink`, which sheet.css maps onto the kit's names) and every one is measured here on the tint over each Matte surface.
const kitTokens = readFileSync(new URL("../../../../kit/src/tokens.css", import.meta.url), "utf8");
const washOf = (name: string, mode: "light" | "dark"): [number, number, number, number] => {
  const found = must([...kitTokens.matchAll(new RegExp(`--${name}-wash:rgba\\((\\d+),(\\d+),(\\d+),([.\\d]+)\\)`, "g"))][mode === "light" ? 0 : 1]);
  return [Number(found[1]), Number(found[2]), Number(found[3]), Number(found[4])];
};
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const tint = (w: [number, number, number, number], under: string) => hexOf(rgb(under).map((v, i) => must(w[i]) * w[3] + v * (1 - w[3])));
describe.each(["light", "dark"] as const)("matte %s status pills", (mode) => {
  const t = pack.theme.tokens[mode] as Record<string, string>;
  const tk = (k: string): string => must(t[k]);
  for (const kind of ["ok", "agent", "warn", "danger", "progress"]) {
    it(`${kind}-ink is 4.5:1 on its tint over the ground, raised, field, desk and side`, () => {
      const ink = t[`x-${kind}-ink`];
      expect(ink, `x-${kind}-ink`).toBeTruthy();
      for (const s of ["ground", "raised", "field", "desk", "side"]) expect(ratio(must(ink), tint(washOf(kind, mode), tk(s))), `${kind}-ink on ${s}`).toBeGreaterThanOrEqual(4.5);
    });
  }
});
it("the sheet maps each status ink onto the pack's own", () => {
  const css = readFileSync(new URL("../../frame/frames/sheet/sheet.css", import.meta.url), "utf8");
  for (const kind of ["ok", "agent", "warn", "danger", "progress"]) expect(css).toContain(`--${kind}-ink: var(--x-${kind}-ink)`);
});
