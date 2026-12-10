// @vitest-environment happy-dom
// "Change it by pointing" inside System Monitor: the part map names only regions the Diagnostics page and the System status view
// really mark, each tied to rows of System Monitor's own settings, and `watchPointParts` hands it to the SDK (and does nothing where
// the SDK has no pointing). A point on the Diagnostics header finds it; the cards and charts below stay the pane.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanPartMap, partAt, partsIn } from "@mini/sdk";
import { isPointPartId, parsePointPartDef, POINT_PART_ROWS_MAX } from "@mini/types/pointParts";
import { SYSMON_POINT_PARTS, watchPointParts } from "../src/pointParts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(resolve(here, p), "utf8");
const views = read("../src/ui/Diagnostics.tsx") + read("../src/ui/Compact.tsx");
const boot = read("../src/main.tsx");
const manifest = JSON.parse(read("../manifest.json")) as { settings?: { key: string; type: string }[] };

afterEach(() => { document.body.innerHTML = ""; });

describe("System Monitor's part map", () => {
  it("names regions its views mark, with valid entries tied to rows of its own settings", () => {
    const keys = new Set((manifest.settings ?? []).map((s) => s.key));
    expect(Object.keys(SYSMON_POINT_PARTS).sort()).toEqual(["page-head", "status"]);
    for (const [id, def] of Object.entries(SYSMON_POINT_PARTS)) {
      expect(isPointPartId(id)).toBe(true);
      expect(views).toContain(`data-mini-region="${id}" data-mini-region-label="${def.label}"`);
      expect(parsePointPartDef(def)).toEqual(def);
      expect(def.row && keys.has(def.row), def.row).toBe(true);
      for (const r of def.rows ?? []) expect(keys.has(r), r).toBe(true);
      expect(1 + (def.rows?.length ?? 0)).toBeLessThanOrEqual(POINT_PART_ROWS_MAX);
    }
  });

  it("hands the map to the SDK once the view is drawn, and is harmless without pointing", () => {
    const stop = vi.fn();
    const parts = vi.fn(() => stop);
    watchPointParts({ parts })();
    expect(parts).toHaveBeenCalledWith(SYSMON_POINT_PARTS);
    expect(stop).toHaveBeenCalled();
    expect(() => watchPointParts(undefined)()).not.toThrow();
    expect(boot.indexOf("watchPointParts();")).toBeGreaterThan(boot.indexOf("  renderView();\n"));
  });

  it("finds the header from inside it, leaves the cards to the pane and lists what is on screen", () => {
    document.body.innerHTML = `
      <main class="sm page">
        <header class="page-h" data-mini-region="page-head" data-mini-region-label="Diagnostics header"><p id="updated">Updated 10:15</p><button id="copy">Copy diagnostics</button></header>
        <section class="card" id="card"><h2>Processes</h2></section>
      </main>`;
    const map = cleanPartMap(SYSMON_POINT_PARTS);
    expect(partAt(map, document.getElementById("updated"))).toMatchObject({ id: "page-head", label: "Diagnostics header", section: "settings", row: "refresh", rows: ["labsPond"] });
    expect(partAt(map, document.getElementById("copy"))?.id).toBe("page-head");
    expect(partAt(map, document.getElementById("card"))).toBeNull();
    const head = document.querySelector('[data-mini-region="page-head"]');
    if (!head) throw new Error("Expected the header");
    head.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 60, right: 800, bottom: 60, x: 0, y: 0, toJSON() {} }) as DOMRect;
    expect(partsIn(map, document).map((p) => p.id)).toEqual(["page-head"]);
  });
});
