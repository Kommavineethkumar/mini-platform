// @vitest-environment happy-dom
// "Change it by pointing" inside Voice: the part map names only regions ui/Main.tsx really marks, each tied to rows of Voice's own
// settings, and `watchPointParts` hands it to the SDK (and does nothing where the SDK has no pointing). A point on the input level or
// on the words finds that inner part, anywhere else on the talk card finds the card, and the target list and Recent stay the pane.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanPartMap, partAt, partsIn } from "@mini/sdk";
import { isPointPartId, parsePointPartDef, POINT_PART_ROWS_MAX } from "@mini/types/pointParts";
import { VOICE_POINT_PARTS, watchPointParts } from "../src/pointParts";

const here = dirname(fileURLToPath(import.meta.url));
const ui = readFileSync(resolve(here, "../src/ui/Main.tsx"), "utf8");
const boot = readFileSync(resolve(here, "../src/main.tsx"), "utf8");
const manifest = JSON.parse(readFileSync(resolve(here, "../manifest.json"), "utf8")) as { settings?: { key: string; type: string; title?: string }[] };
const box = (el: Element | null, x: number, y: number, w: number, h: number) => {
  if (!el) throw new Error("Expected an element");
  el.getBoundingClientRect = () => ({ left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, x, y, toJSON() {} }) as DOMRect;
};

afterEach(() => { document.body.innerHTML = ""; });

describe("Voice's part map", () => {
  it("names regions Main.tsx marks, with valid entries tied to rows of Voice's own settings", () => {
    const keys = new Set((manifest.settings ?? []).map((s) => s.key));
    expect(Object.keys(VOICE_POINT_PARTS).sort()).toEqual(["talk", "talk/level", "talk/words"]);
    for (const [id, def] of Object.entries(VOICE_POINT_PARTS)) {
      expect(isPointPartId(id)).toBe(true);
      expect(ui).toContain(`data-mini-region="${id}" data-mini-region-label="${def.label}"`);
      expect(parsePointPartDef(def)).toEqual(def);
      expect(def.section).toBe("settings");
      expect(def.row && keys.has(def.row), def.row).toBe(true);
      for (const r of def.rows ?? []) expect(keys.has(r), r).toBe(true);
      expect(new Set([def.row, ...(def.rows ?? [])]).size).toBe(1 + (def.rows?.length ?? 0));
      expect(1 + (def.rows?.length ?? 0)).toBeLessThanOrEqual(POINT_PART_ROWS_MAX);
    }
  });

  it("marks the talk card in both its states, idle and in a session", () => {
    expect(ui.split('data-mini-region="talk" ').length - 1).toBe(2);
  });

  it("hands the map to the SDK after the UI mounts, not in the session view, and is harmless without pointing", () => {
    const stop = vi.fn();
    const parts = vi.fn(() => stop);
    watchPointParts({ parts })();
    expect(parts).toHaveBeenCalledWith(VOICE_POINT_PARTS);
    expect(stop).toHaveBeenCalled();
    expect(() => watchPointParts(undefined)()).not.toThrow();
    expect(() => watchPointParts({})()).not.toThrow();
    const session = boot.indexOf("bootSession(mini, host, settings); return;");
    const mounted = boot.indexOf("mountUi(root, host, settings);");
    expect(session).toBeGreaterThan(-1);
    expect(boot.indexOf("watchPointParts();")).toBeGreaterThan(mounted);
    expect(mounted).toBeGreaterThan(session);
  });
});

describe("pointing at Voice", () => {
  const page = () => {
    document.body.innerHTML = `
      <div class="voice"><div class="vbody">
        <div class="caprow"><div class="cap" id="cap">Ready</div></div>
        <div role="listbox" id="target">Default Agent</div>
        <section class="vcard live" data-mini-region="talk" data-mini-region-label="Talk card">
          <div class="rowflex"><button id="orb">mic</button>
            <div class="grow"><div class="bars" role="meter" data-mini-region="talk/level" data-mini-region-label="Input level"><span id="bar"></span></div></div>
          </div>
          <p class="quote" data-mini-region="talk/words" data-mini-region-label="Words heard and spoken"><span id="said">Open my notes</span></p>
        </section>
        <ul class="history"><li id="recent">Open my notes</li></ul>
      </div></div>`;
    return cleanPartMap(VOICE_POINT_PARTS);
  };

  it("finds the innermost named part, and leaves the target list and Recent to the pane", () => {
    const map = page();
    expect(partAt(map, document.getElementById("bar"))).toMatchObject({ id: "talk/level", label: "Input level", row: "inputDevice", rows: ["noiseGate", "provider", "language"] });
    expect(partAt(map, document.getElementById("said"))).toMatchObject({ id: "talk/words", label: "Words heard and spoken", row: "speakReplies" });
    expect(partAt(map, document.getElementById("orb"))).toMatchObject({ id: "talk", label: "Talk card", row: "shortcut" });
    expect(partAt(map, document.getElementById("target"))).toBeNull();
    expect(partAt(map, document.getElementById("recent"))).toBeNull();
    expect(partAt(map, document.getElementById("cap"))).toBeNull();
  });

  it("lists the parts on screen in document order for Tab, skipping one with no box", () => {
    const map = page();
    box(document.querySelector('[data-mini-region="talk"]'), 0, 40, 400, 200);
    box(document.querySelector('[data-mini-region="talk/level"]'), 60, 60, 300, 34);
    box(document.querySelector('[data-mini-region="talk/words"]'), 0, 0, 0, 0);
    expect(partsIn(map, document).map((p) => p.id)).toEqual(["talk", "talk/level"]);
  });
});
