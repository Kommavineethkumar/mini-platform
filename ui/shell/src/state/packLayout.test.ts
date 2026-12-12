// A pack's layout (state/packLayout.ts): only the parts a pack names are applied, they are applied when the pack is
// chosen and not otherwise, a file with a part the shell does not have is refused, and each built-in pack says where its
// sidebar sits.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { applyPackLayout, choosePack, narrowHides, type LayoutSetters } from "./packLayout";
import { BUILTIN_PACKS, packFile, parseThemePack, setThemePack, themePackPref } from "./themePack";

const here = dirname(fileURLToPath(import.meta.url));
const nightFile = (): { kind: string; theme: Record<string, unknown> } => JSON.parse(readFileSync(join(here, "../themes/night/theme.json"), "utf8"));
const withLayout = (layout: unknown) => { const f = nightFile(); f.theme.layout = layout; return parseThemePack(f); };
function recorder() {
  const calls: string[] = [];
  const to: LayoutSetters = { sidebar: (m) => void calls.push(`sidebar ${m}`), density: (d) => void calls.push(`density ${d}`) };
  return { calls, to };
}

afterEach(() => { setThemePack(null); });

describe("a pack's layout", () => {
  it("is read from the file and written back", () => {
    const r = withLayout({ sidebar: "hidden", density: "compact" });
    if (!r.ok) throw new Error(r.errors.join("; "));
    expect(r.pack.layout).toEqual({ sidebar: "hidden", density: "compact" });
    expect(packFile(r.pack).theme.layout).toEqual({ sidebar: "hidden", density: "compact" });
  });

  it("is empty when the file has none, and is then left out of the file", () => {
    const f = nightFile(); delete f.theme.layout;
    const r = parseThemePack(f);
    if (!r.ok) throw new Error(r.errors.join("; "));
    expect(r.pack.layout).toEqual({});
    expect("layout" in packFile(r.pack).theme).toBe(false);
  });

  it("refuses a part or a place the shell does not have", () => {
    const errs = (layout: unknown) => { const r = withLayout(layout); return r.ok ? [] : r.errors; };
    expect(errs({ sidebar: "bottom" })).toEqual(["layout.sidebar must be one of full, rail, hidden"]);
    expect(errs({ density: "tiny" })).toEqual(["layout.density must be one of comfortable, compact"]);
    expect(errs({ tabs: "card" })).toEqual(["layout.tabs is not a part a pack can place"]);
    expect(errs("rail")).toEqual(["theme.layout must be an object"]);
  });

  it("loads a retired part with any value and drops it on the next save", () => {
    const junk: unknown[] = ["side", "top", "sidebar", "", 7, null, true, ["fan"], { where: "top" }];
    for (const key of ["switcher", "lists", "field"]) {
      for (const value of junk) {
        const r = withLayout({ sidebar: "rail", [key]: value });
        if (!r.ok) throw new Error(`layout.${key} = ${JSON.stringify(value)} was refused: ${r.errors.join("; ")}`);
        expect(r.pack.layout).toEqual({ sidebar: "rail" });
        expect(packFile(r.pack).theme.layout).toEqual({ sidebar: "rail" });
      }
    }
  });

  it("applies only the parts it names", () => {
    const a = recorder(); applyPackLayout({}, a.to);
    const b = recorder(); applyPackLayout({ sidebar: "rail" }, b.to);
    const c = recorder(); applyPackLayout({ sidebar: "hidden", density: "compact" }, c.to);
    expect([a.calls, b.calls, c.calls]).toEqual([[], ["sidebar rail"], ["sidebar hidden", "density compact"]]);
  });

  it("is applied when a pack is chosen, and nothing is undone when the pack is taken off", () => {
    const { calls, to } = recorder();
    expect(choosePack("night", to)).toBe(true);
    expect([themePackPref.value, calls]).toEqual(["night", ["sidebar rail"]]);
    expect(choosePack(null, to)).toBe(true);
    expect(choosePack("sepia", to)).toBe(false);
    expect([themePackPref.value, calls]).toEqual([null, ["sidebar rail"]]);
  });

  it("is given by every built-in pack", () => {
    expect(Object.fromEntries(BUILTIN_PACKS.map((p) => [p.id, p.layout.sidebar]))).toEqual({
      night: "rail", shapes: "full", spine: "rail", pearl: "rail", dial: "rail", pencil: "full", poster: "full", matte: "rail", tint: "full", mist: "full",
    });
  });
});

describe("a narrow window", () => {
  it("hides the sidebar under 800 px unless the pack keeps it as a strip", () => {
    expect(narrowHides(799, null)).toBe(true);
    expect(narrowHides(799, "drawer")).toBe(true);
    expect(narrowHides(799, "sheet")).toBe(true);
    expect(narrowHides(799, "strip")).toBe(false);
    expect(narrowHides(800, null)).toBe(false);
    expect(narrowHides(800, "sheet")).toBe(false);
  });
});
