import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Chip and icon-button hover and press are colours that ease (background-color under a transition), never a background-image
// gradient, which cannot be interpolated. Read from the source of parts/chip.css and tokens.css with comments stripped.
const dir = dirname(fileURLToPath(import.meta.url));
const source = ["parts/chip.css", "tokens.css"].map((f) => readFileSync(join(dir, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")).join("\n");

/** Every leaf rule, at-rule blocks (media, supports) flattened. */
function leafRules(css: string): { sel: string; body: string }[] {
  const out: { sel: string; body: string }[] = [];
  const stack: { sel: string; at: boolean; start: number }[] = [];
  let from = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "{") {
      const sel = css.slice(from, i).trim();
      stack.push({ sel, at: sel.startsWith("@"), start: i + 1 });
      from = i + 1;
    } else if (c === "}") {
      const top = stack.pop();
      if (top && !top.at) out.push({ sel: top.sel.replace(/\s+/g, " "), body: css.slice(top.start, i).trim() });
      from = i + 1;
    }
  }
  return out;
}
const rules = leafRules(source);
const parts = (sel: string) => sel.split(/,(?![^(]*\))/).map((s) => s.trim());
const isState = (sel: string) => parts(sel).some((p) => /:(hover|active)/.test(p) && /chip|\.ib\b/.test(p));
const stateRules = rules.filter((r) => isState(r.sel));
const find = (re: RegExp) => stateRules.filter((r) => parts(r.sel).some((p) => re.test(p)));

describe("chip and icon-button washes are colours", () => {
  it("no hover or press rule on a chip or an icon button declares background-image", () => {
    expect(stateRules.filter((r) => /background-image/.test(r.body)).map((r) => r.sel)).toEqual([]);
  });

  it("every hover or press rule that paints a chip or an icon button paints background-color", () => {
    const painters = stateRules.filter((r) => /(^|;)\s*background(-color|-image)?\s*:/.test(r.body));
    expect(painters.length).toBeGreaterThan(8);
    expect(painters.filter((r) => !/background-color\s*:/.test(r.body)).map((r) => r.sel)).toEqual([]);
  });

  it("each variant has a hover and a press that mix its own fill", () => {
    const wants: [string, RegExp][] = [
      ["kit chip", /^button\.mini-chip:not\(:disabled\)/],
      ["kit chip, selected", /^button\.mini-chip:not\(\[data-tone\]\)\[aria-pressed="true"\]/],
      ["removable chip body", /^\.mini-chip-main:not\(:disabled\)/],
      ["removable chip x", /^\.mini-chip-x:not\(:disabled\)/],
      ["raw chip", /^button\.chip:not\(\.mini-chip\)/],
      ["icon button, on", /^\.ib\.mini-ib\[data-active\]/],
    ];
    for (const [name, re] of wants) {
      for (const state of ["hover", "active"]) {
        const hit = find(re).filter((r) => /background/.test(r.body) && parts(r.sel).some((p) => re.test(p) && p.includes(`:${state}`)));
        expect(hit.length, `${name} ${state}`).toBeGreaterThan(0);
        for (const r of hit) expect(r.body, `${name} ${state}`).toMatch(/background-color:\s*color-mix\(/);
      }
    }
  });

  it("the rest rule of .mini-chip, .chip and .ib lists background-color in its transition", () => {
    const transition = (match: (p: string) => boolean) =>
      rules.filter((r) => parts(r.sel).some(match)).map((r) => /transition:\s*([^;]*)/.exec(r.body)?.[1] ?? "").filter(Boolean);
    expect(transition((p) => p === ".chip.mini-chip").some((t) => /background-color/.test(t))).toBe(true);
    expect(transition((p) => p === ".chip").some((t) => /background-color/.test(t))).toBe(true);
    expect(transition((p) => p === ".ib").some((t) => /background-color/.test(t))).toBe(true);
  });
});
