// @vitest-environment happy-dom
// "Change it by pointing" inside the Terminal: the part map names only regions App.tsx really marks, each tied to a row of the
// Terminal's own settings, and `watchPointParts` hands it to the SDK (and does nothing where the SDK has no pointing). The screen
// stays "off" for the layout editor; the frame around it is what pointing names, so a point anywhere on the terminal finds it.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { cleanPartMap, partAt, partsIn } from "@mini/sdk";
import { isPointPartId, parsePointPartDef, POINT_PART_ROWS_MAX } from "@mini/types/pointParts";
import { TERMINAL_POINT_PARTS, watchPointParts } from "../src/pointParts";
import { readSettings } from "../src/settings";

const here = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(resolve(here, "../src/App.tsx"), "utf8");
const manifest = JSON.parse(readFileSync(resolve(here, "../manifest.json"), "utf8")) as { settings?: { key: string; type: string; title?: string }[] };

describe("the Terminal's part map", () => {
  it("names regions App.tsx marks, with valid entries tied to a row of the Terminal's own settings", () => {
    const keys = new Set((manifest.settings ?? []).map((s) => s.key));
    expect(Object.keys(TERMINAL_POINT_PARTS).length).toBeGreaterThan(0);
    for (const [id, def] of Object.entries(TERMINAL_POINT_PARTS)) {
      expect(isPointPartId(id)).toBe(true);
      expect(app).toContain(`data-mini-region="${id}"`);
      expect(parsePointPartDef(def)).toEqual(def);
      expect(def.row && keys.has(def.row)).toBe(true);
      // A part may name a few more rows; each is a real setting too, and the shared check keeps them all.
      for (const r of def.rows ?? []) expect(keys.has(r), r).toBe(true);
      expect(1 + (def.rows?.length ?? 0)).toBeLessThanOrEqual(POINT_PART_ROWS_MAX);
    }
  });

  it("hands the map to the SDK, and is harmless without pointing", () => {
    const stop = vi.fn();
    const parts = vi.fn(() => stop);
    watchPointParts({ parts })();
    expect(parts).toHaveBeenCalledWith(TERMINAL_POINT_PARTS);
    expect(stop).toHaveBeenCalled();
    expect(() => watchPointParts(undefined)()).not.toThrow();
  });
});

describe("the terminal screen", () => {
  it("wraps the screen, which stays off for the layout editor", () => {
    const at = app.indexOf('data-mini-region="screen"');
    const off = app.indexOf('data-mini-region="off" ref={screen}');
    expect(at).toBeGreaterThan(-1);
    expect(off).toBeGreaterThan(at);
    expect(app.slice(at, off)).not.toContain("</div>");
  });

  it("is found from inside the screen and listed for Tab, while the tab bar and session list stay the pane", () => {
    document.body.innerHTML = `
      <div class="main">
        <div data-mini-region="tab-bar"><span id="tab">zsh</span></div>
        <div data-mini-region="screen"><div data-mini-region="off"><div class="xterm"><canvas id="cv"></canvas></div></div></div>
      </div>
      <aside data-mini-region="sessions"><button id="row">zsh</button></aside>`;
    const map = cleanPartMap(TERMINAL_POINT_PARTS);
    expect(partAt(map, document.getElementById("cv"))).toMatchObject({ id: "screen", label: "Terminal screen", section: "settings", row: "fontSize" });
    expect(partAt(map, document.getElementById("tab"))).toBeNull();
    expect(partAt(map, document.getElementById("row"))).toBeNull();
    const screen = document.querySelector<HTMLElement>('[data-mini-region="screen"]');
    if (!screen) throw new Error("Expected the screen region");
    screen.getBoundingClientRect = () => ({ left: 0, top: 30, width: 600, height: 400, right: 600, bottom: 430, x: 0, y: 30, toJSON() {} }) as DOMRect;
    expect(partsIn(map, document).map((p) => p.id)).toEqual(["screen"]);
  });

  it("opens a row that is real: Font size is a number setting the Terminal reads", () => {
    expect(manifest.settings?.find((s) => s.key === "fontSize")).toMatchObject({ type: "number", title: "Font size" });
    expect(readSettings({ fontSize: 18 }).fontSize).toBe(18);
  });
});
