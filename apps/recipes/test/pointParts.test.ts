// @vitest-environment happy-dom
// "Change it by pointing" inside Recipes: the part map names only the region ui/App.tsx really marks for the Routines list, tied to
// Recipes' one setting, and `watchPointParts` hands it to the SDK once the full app is drawn (never in the sidebar panel), and does
// nothing where the SDK has no pointing. A point inside a routine row finds the list; the recipe grid and the header stay the pane.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanPartMap, partAt, partsIn } from "@mini/sdk";
import { isPointPartId, parsePointPartDef, POINT_PART_ROWS_MAX } from "@mini/types/pointParts";
import { RECIPES_POINT_PARTS, watchPointParts } from "../src/pointParts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(resolve(here, p), "utf8");
const app = read("../src/ui/App.tsx") + read("../src/ui/Gallery.tsx") + read("../src/ui/Week.tsx") + read("../src/ui/Ideas.tsx");
const main = read("../src/main.tsx");
const manifest = JSON.parse(read("../manifest.json")) as { settings?: { key: string; type: string }[] };

afterEach(() => { document.body.innerHTML = ""; });

describe("Recipes' part map", () => {
  it("names the regions Recipes marks, tied to its own settings, and reaches every setting", () => {
    const keys = new Set((manifest.settings ?? []).map((s) => s.key));
    expect(Object.keys(RECIPES_POINT_PARTS)).toEqual(["routine-list", "routine-week", "recipe-grid", "recipe-ideas"]);
    for (const [id, def] of Object.entries(RECIPES_POINT_PARTS)) {
      expect(isPointPartId(id)).toBe(true);
      expect(app).toContain(`data-mini-region="${id}" data-mini-region-label="${def.label}"`);
      expect(parsePointPartDef(def)).toEqual(def);
      expect(def.section).toBe("settings");
      expect(def.row && keys.has(def.row), def.row).toBe(true);
      for (const r of def.rows ?? []) expect(keys.has(r), r).toBe(true);
      expect(1 + (def.rows?.length ?? 0)).toBeLessThanOrEqual(POINT_PART_ROWS_MAX);
    }
    const named = new Set(Object.values(RECIPES_POINT_PARTS).flatMap((d) => [d.row, ...(d.rows ?? [])]));
    // The row of "Recipes for the app you're in" is in Mini's launcher: nothing in this window is shaped by it.
    expect([...keys].filter((k) => !named.has(k))).toEqual(["labsRecipesHere"]);
  });

  it("hands the map to the SDK only for the full app, after it is drawn, and is harmless without pointing", () => {
    const stop = vi.fn();
    const parts = vi.fn(() => stop);
    watchPointParts({ parts })();
    expect(parts).toHaveBeenCalledWith(RECIPES_POINT_PARTS);
    expect(stop).toHaveBeenCalled();
    expect(() => watchPointParts(undefined)()).not.toThrow();
    expect(() => watchPointParts({})()).not.toThrow();
    const sidebar = main.indexOf("render(<Sidebar />, root); return;");
    const full = main.indexOf("render(<App />, root);");
    expect(sidebar).toBeGreaterThan(0);
    expect(full).toBeGreaterThan(sidebar);
    expect(main.indexOf("watchPointParts();")).toBeGreaterThan(full);
  });

  it("finds the Routines list from inside a row, its week and the recipe grid each by themselves, and leaves the header to the pane", () => {
    document.body.innerHTML = `
      <div class="rc">
        <div class="rc-head" data-mini-region="header" data-mini-region-label="Header"><button id="tab">Routines</button></div>
        <div class="rc-grid" data-mini-region="recipe-grid" data-mini-region-label="Recipes"><div id="card">Weekly digest</div></div>
        <div class="rc-list" data-mini-region="routine-list" data-mini-region-label="Routines"><div class="rc-row"><span id="label">Morning brief</span><button id="run">Run now</button></div></div>
        <div class="wk" data-mini-region="routine-week" data-mini-region-label="Week of routines"><button id="day">09:00</button></div>
      </div>`;
    const map = cleanPartMap(RECIPES_POINT_PARTS);
    expect(partAt(map, document.getElementById("label"))).toMatchObject({ id: "routine-list", label: "Routines", section: "settings", row: "notify" });
    expect(partAt(map, document.getElementById("run"))?.id).toBe("routine-list");
    expect(partAt(map, document.getElementById("tab"))).toBeNull();
    expect(partAt(map, document.getElementById("card"))).toMatchObject({ id: "recipe-grid", row: "labsPractice" });
    expect(partAt(map, document.getElementById("day"))).toMatchObject({ id: "routine-week", row: "labsRoutineWeek" });
    for (const el of Array.from(document.querySelectorAll("[data-mini-region]"))) {
      el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 40, right: 300, bottom: 40, x: 0, y: 0, toJSON() {} }) as DOMRect;
    }
    expect(partsIn(map, document).map((p) => p.id)).toEqual(["recipe-grid", "routine-list", "routine-week"]);
  });
});
