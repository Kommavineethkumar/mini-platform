import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ANSI, contrast, followPackGround } from "../src/theme";

/** A root style with only what the test needs. */
function styleOf(init: Record<string, string>) {
  const m = new Map(Object.entries(init));
  return {
    m,
    getPropertyValue: (k: string) => m.get(k) ?? "",
    setProperty: (k: string, v: string) => void m.set(k, v),
    removeProperty: (k: string) => { const v = m.get(k) ?? ""; m.delete(k); return v; },
  };
}

describe("followPackGround", () => {
  it("puts the terminal on a pack's ground, in its ink, and says so once", () => {
    const s = styleOf({ "--ground": "#252624", "--ink": "#efebe0" });
    expect(followPackGround(s)).toBe(true);
    expect(s.m.get("--term-bg")).toBe("#252624");
    expect(s.m.get("--term-ink")).toBe("#efebe0");
    expect(followPackGround(s)).toBe(false);
  });
  it("gives the kit's terminal tokens back when the pack goes (or leaves its surfaces out)", () => {
    const s = styleOf({ "--ground": "#252624", "--ink": "#efebe0" });
    followPackGround(s);
    s.m.delete("--ground");
    expect(followPackGround(s)).toBe(true);
    expect(s.m.has("--term-bg")).toBe(false);
    expect(s.m.has("--term-ink")).toBe(false);
    expect(followPackGround(styleOf({}))).toBe(false);
  });
});

// Every built-in pack's ground has to carry the fixed ANSI palette the way the kit's terminal background does.
const dir = new URL("../../../ui/shell/src/themes/", import.meta.url);
// Only folders that hold a theme.json are packs: the themes folder also keeps test files.
const packs = readdirSync(dir).filter((id) => existsSync(new URL(`${id}/theme.json`, dir))).map((id) => JSON.parse(readFileSync(new URL(`${id}/theme.json`, dir), "utf8")).theme);

describe.each(packs.flatMap((p) => (["light", "dark"] as const).map((mode) => [p.id as string, mode, p.tokens[mode]] as const)))(
  "%s %s ground", (_id, mode, t) => {
    it("body text and the ANSI colours read on it", () => {
      expect(contrast(t.ink, t.ground)).toBeGreaterThanOrEqual(7);
      for (const [name, c] of Object.entries(ANSI[mode])) {
        if (name === "black" || name === "brightBlack") continue;
        expect(contrast(c, t.ground), `${name} ${c}`).toBeGreaterThanOrEqual(mode === "light" && name === "white" ? 4.4 : 4.5);
      }
      expect(contrast(ANSI[mode].brightBlack, t.ground)).toBeGreaterThanOrEqual(3);
    });
  },
);
