// The accent tile on entry-point rows: it is present on the chosen surfaces, and a look without `tile-accent` (or no look) changes nothing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REPO, declarations, hooksOf, squash, strip } from "../cssLookSupport";

const read = (rel: string) => readFileSync(join(REPO, rel), "utf8");
const SURFACES = [
  "ui/shell/src/frame/Palette.tsx",
  "ui/shell/src/pages/settings/engine.tsx",
  "ui/shell/src/pages/onboarding/EngineStep.tsx",
  "ui/shell/src/pages/onboarding/index.tsx",
];
const rules = declarations(strip(read("ui/shell/src/frame/leadTile.css")));
const decl = (prop: string) => rules.filter((d) => d.selector === ".lead-tile > .mini-tile" && d.prop === prop);

describe("lead accent tile", () => {
  for (const f of SURFACES) {
    it(`${f} leads its rows with a LeadTile`, () => {
      const src = read(f);
      expect(src).toMatch(/import \{ LeadTile \} from/);
      expect(src).toMatch(f.endsWith("Palette.tsx") ? /<LeadTile>\{tile\}<\/LeadTile>/ : /<LeadTile><Tile /);
    });
  }

  it("the palette leads only the rows of entry points, and never the preview beside the list", () => {
    const src = read("ui/shell/src/frame/Palette.tsx");
    expect(src).toMatch(/LEAD_KINDS: ReadonlySet<PaletteKind> = new Set<PaletteKind>\(\["launch", "app", "view", "setting", "action", "typed", "verb", "agent"\]\)/);
    expect(src).toMatch(/<ItemMark it=\{it\} size=\{24\} radius=\{7\} lead \/>/);
    expect(src).toMatch(/<ItemMark it=\{cur\} size=\{34\} radius=\{10\} \/>/);
  });

  it("the wrapper draws nothing", () => {
    expect(rules.filter((d) => d.selector === ".lead-tile").map((d) => `${d.prop}: ${d.value}`)).toEqual(["display: contents"]);
  });

  it("every declaration is gated by the accent tile's variable and falls back to what the kit's .mini-tile draws", () => {
    const kit = declarations(strip(read("ui/kit/src/tokens.css"))).filter((d) => d.selector === ".mini-tile" && d.ctx === "");
    const base = (p: string) => squash(kit.find((d) => d.prop === p)?.value ?? "");
    const bg = decl("background"), sh = decl("box-shadow"), ink = decl("color");
    expect([bg.length, sh.length, ink.length]).toEqual([1, 1, 1]);
    expect(hooksOf(bg[0].value)[0].name).toBe("--c-tilea-c");
    expect(squash(hooksOf(bg[0].value)[0].fallback ?? "")).toBe(base("background"));
    expect(hooksOf(sh[0].value)[0].name).toBe("--c-tilea-sh");
    expect(squash(hooksOf(sh[0].value)[0].fallback ?? "")).toBe(base("box-shadow"));
    // the ink only moves when --c-tilea-c is set: without it the custom property is invalid and the fallback is the kit's own ink
    expect(squash(ink[0].value)).toBe(`var(--lead-ink,${/var\(--ink\)/.test(base("color")) ? " var(--ink)" : base("color")})`.replace(/,\s+/, ", "));
    expect(decl("--lead-ink")[0].value).toContain("var(--c-tilea-c)");
  });

  it("no rule touches an element a caller styled inline, or any other selector", () => {
    expect([...new Set(rules.map((d) => d.selector))].sort()).toEqual([".lead-tile", ".lead-tile > .mini-tile"]);
    expect(rules.every((d) => d.ctx === "")).toBe(true);
  });
});
