// @vitest-environment happy-dom
// "Change it by pointing" inside the Dashboard: the part map names only the Needs you widget, tied to the Dashboard's one setting,
// ui/Grid.tsx marks that widget's card (and no other) from the map, and `watchPointParts` hands it to the SDK once the Dashboard is
// drawn, doing nothing where the SDK has no pointing. A point anywhere in the Needs you card, its header included, finds it.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanPartMap, partAt, partsIn } from "@mini/sdk";
import { isPointPartId, parsePointPartDef } from "@mini/types/pointParts";
import { DASHBOARD_POINT_PARTS, NEEDS_YOU_REGION, watchPointParts } from "../src/pointParts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(resolve(here, p), "utf8");
const grid = read("../src/ui/Grid.tsx");
const main = read("../src/main.tsx");
const manifest = JSON.parse(read("../manifest.json")) as { settings?: { key: string }[] };

afterEach(() => { document.body.innerHTML = ""; });

describe("the Dashboard's part map", () => {
  it("names the Needs you widget, tied to the Dashboard's own setting, and reaches every setting", () => {
    const keys = new Set((manifest.settings ?? []).map((s) => s.key));
    expect(Object.keys(DASHBOARD_POINT_PARTS)).toEqual(["needs-you"]);
    const def = DASHBOARD_POINT_PARTS["needs-you"]; if (!def) throw new Error("no needs-you part");
    expect(isPointPartId("needs-you")).toBe(true);
    expect(parsePointPartDef(def)).toEqual(def);
    expect(def).toEqual({ label: "Needs you", section: "settings", row: "inlineApprovals" });
    // The Dashboard's own Labs switches are reached from Settings › Labs, not by pointing.
    expect([...keys].filter((k) => k !== def.row && !k.startsWith("labs"))).toEqual([]);
    expect(NEEDS_YOU_REGION).toEqual({ "data-mini-region": "needs-you", "data-mini-region-label": "Needs you" });
  });

  it("is put on the Needs you widget's card only, and handed to the SDK after the Dashboard is drawn", () => {
    expect(grid).toContain('{...(inst.ref.t === "builtin" && inst.ref.id === "needs-you" ? NEEDS_YOU_REGION : {})}');
    const drawn = main.indexOf("render(<App store={store} writer={writer} />, root);");
    expect(drawn).toBeGreaterThan(0);
    expect(main.indexOf("watchPointParts();")).toBeGreaterThan(drawn);
    const stop = vi.fn();
    const parts = vi.fn(() => stop);
    watchPointParts({ parts })();
    expect(parts).toHaveBeenCalledWith(DASHBOARD_POINT_PARTS);
    expect(stop).toHaveBeenCalled();
    expect(() => watchPointParts(undefined)()).not.toThrow();
  });

  it("finds Needs you from its header and its rows, and leaves other widgets to the pane", () => {
    const attrs = Object.entries(NEEDS_YOU_REGION).map(([k, v]) => `${k}="${v}"`).join(" ");
    document.body.innerHTML = `
      <div class="grid" data-mini-region="widgets" data-mini-region-label="Widgets">
        <section class="w" data-kind="needs-you" ${attrs}><header><span id="title">Needs you</span></header><ul><li><button id="deny">Don't allow</button></li></ul></section>
        <section class="w" data-kind="clock"><span id="clock">10:15</span></section>
      </div>`;
    const map = cleanPartMap(DASHBOARD_POINT_PARTS);
    expect(partAt(map, document.getElementById("title"))).toMatchObject({ id: "needs-you", label: "Needs you", row: "inlineApprovals" });
    expect(partAt(map, document.getElementById("deny"))?.id).toBe("needs-you");
    expect(partAt(map, document.getElementById("clock"))).toBeNull();
    for (const el of Array.from(document.querySelectorAll("[data-mini-region]"))) {
      el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 200, right: 300, bottom: 200, x: 0, y: 0, toJSON() {} }) as DOMRect;
    }
    expect(partsIn(map, document).map((p) => p.id)).toEqual(["needs-you"]);
  });
});
