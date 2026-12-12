// The Matte sheet frame colours an on switch with its lit fill. It does that with plain class rules, so the kit's hover and press
// feel still shows: no !important, no filter, no background-image on any rule that names the switch, and the three on states exist.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./sheet.css", import.meta.url), "utf8");
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: (m[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim().replace(/\s+/g, " "), body: (m[2] ?? "").trim() }));
const switchRules = rules.filter((r) => r.sel.includes(".mini-switch"));
const on = ':root[data-frame="sheet"] .mini-switch[aria-checked="true"]';
const body = (sel: string) => rules.find((r) => r.sel === sel)?.body;

describe("sheet frame switch", () => {
  it("has rules for the switch", () => expect(switchRules.length).toBeGreaterThan(0));
  it.each(["!important", "filter", "background-image"])("no switch rule uses %s", (word) => {
    for (const r of switchRules) expect(r.body, r.sel).not.toContain(word);
  });
  it("paints on with the lit fill at rest", () => expect(body(on)).toBe("background-color: var(--x-lit);"));
  it("darkens the lit fill 10% on hover", () =>
    expect(body(`${on}:not(:disabled):hover`)).toBe("background-color: color-mix(in srgb, var(--x-lit), #000 10%);"));
  it("darkens the lit fill 20% on press, after hover", () => {
    expect(body(`${on}:not(:disabled):active`)).toBe("background-color: color-mix(in srgb, var(--x-lit), #000 20%);");
    expect(css.indexOf(`${on}:not(:disabled):active`)).toBeGreaterThan(css.indexOf(`${on}:not(:disabled):hover`));
  });
});
