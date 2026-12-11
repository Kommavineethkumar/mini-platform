// @vitest-environment happy-dom
// "Change it by pointing" inside Remote: the part map names only regions the Touch Bar, the top-bar list and the control deck really
// mark, each tied to rows of Remote's own settings, and `watchPointParts` hands it to the SDK once Remote is drawn inside Mini (and
// does nothing where the SDK has no pointing). A point on the focused app or the pair button finds it; quick actions stay the pane.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanPartMap, partAt, partsIn } from "@mini/sdk";
import { isPointPartId, parsePointPartDef, POINT_PART_ROWS_MAX } from "@mini/types/pointParts";
import { REMOTE_POINT_PARTS, watchPointParts } from "../src/pointParts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p: string) => readFileSync(resolve(here, p), "utf8");
const views = read("../src/ui/TouchBar.tsx") + read("../src/ui/Topbar.tsx") + read("../src/ui/Deck.tsx");
const app = read("../src/ui/App.tsx");
const manifest = JSON.parse(read("../manifest.json")) as { settings?: { key: string; type: string }[] };

afterEach(() => { document.body.innerHTML = ""; });

describe("Remote's part map", () => {
  it("names regions its views mark, with valid entries tied to rows of its own settings", () => {
    const keys = new Set((manifest.settings ?? []).map((s) => s.key));
    expect(Object.keys(REMOTE_POINT_PARTS).sort()).toEqual(["bar/alerts", "bar/app", "bar/pair", "rail", "topbar"]);
    for (const [id, def] of Object.entries(REMOTE_POINT_PARTS)) {
      expect(isPointPartId(id)).toBe(true);
      expect(views).toContain(`data-mini-region="${id}" data-mini-region-label="${def.label}"`);
      expect(parsePointPartDef(def)).toEqual(def);
      expect(def.section).toBe("settings");
      expect(def.row && keys.has(def.row), def.row).toBe(true);
      for (const r of def.rows ?? []) expect(keys.has(r), r).toBe(true);
      expect(1 + (def.rows?.length ?? 0)).toBeLessThanOrEqual(POINT_PART_ROWS_MAX);
    }
    // Every one of Remote's settings is reachable from some part.
    const named = new Set(Object.values(REMOTE_POINT_PARTS).flatMap((d) => [d.row, ...(d.rows ?? [])]));
    expect([...keys].filter((k) => !named.has(k))).toEqual([]);
  });

  it("hands the map to the SDK only inside Mini, after the view is drawn, and is harmless without pointing", () => {
    const stop = vi.fn();
    const parts = vi.fn(() => stop);
    watchPointParts({ parts })();
    expect(parts).toHaveBeenCalledWith(REMOTE_POINT_PARTS);
    expect(stop).toHaveBeenCalled();
    expect(() => watchPointParts(undefined)()).not.toThrow();
    const miniRender = app.indexOf("render(<RemoteApp source={source} store={miniStore(m)}");
    expect(miniRender).toBeGreaterThan(0);
    expect(app.indexOf("watchPointParts(")).toBeGreaterThan(miniRender);
    // The phone's pairing page renders earlier and returns before it: it never names parts.
    expect(app.indexOf("watchPointParts(")).toBeGreaterThan(app.indexOf("render(<RemoteApp source={source} store={linkStore(boot.sessionId)} />, el);"));
  });

  it("finds the focused app and the pair button from inside them, leaves quick actions to the pane and lists what is on screen", () => {
    document.body.innerHTML = `
      <div class="remote layout-deck">
        <div class="tb" role="toolbar" aria-label="Remote Touch Bar">
          <div class="tb-left" data-mini-region="bar/app" data-mini-region-label="Focused app"><button id="pill"><span id="name">Notes</span></button><button id="follow">Following</button></div>
          <div class="tb-scrub"><button id="action">New note</button></div>
          <div class="tb-right"><button id="pair" data-mini-region="bar/pair" data-mini-region-label="Phone pairing"><svg id="qr"></svg></button></div>
        </div>
        <div class="deck"><div class="topbar-list" data-mini-region="topbar" data-mini-region-label="Top bar and system"><p id="row">Timer</p></div></div>
      </div>`;
    const map = cleanPartMap(REMOTE_POINT_PARTS);
    expect(partAt(map, document.getElementById("name"))).toMatchObject({ id: "bar/app", label: "Focused app", section: "settings", row: "followActiveByDefault" });
    expect(partAt(map, document.getElementById("follow"))?.id).toBe("bar/app");
    expect(partAt(map, document.getElementById("qr"))).toMatchObject({ id: "bar/pair", row: "hapticFeedback", rows: ["requestDetails", "showTopbarActivities", "labsPocket"] });
    expect(partAt(map, document.getElementById("row"))?.id).toBe("topbar");
    expect(partAt(map, document.getElementById("action"))).toBeNull();
    let x = 0;
    for (const el of Array.from(document.querySelectorAll("[data-mini-region]"))) {
      const left = x;
      x += 100;
      el.getBoundingClientRect = () => ({ left, top: 0, width: 80, height: 30, right: left + 80, bottom: 30, x: left, y: 0, toJSON() {} }) as DOMRect;
    }
    expect(partsIn(map, document).map((p) => p.id)).toEqual(["bar/app", "bar/pair", "topbar"]);
  });
});
