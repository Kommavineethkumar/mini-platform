// "Change it by pointing" inside the Editor: the part map names only regions App.tsx really marks, each tied to a row of the
// Editor's own settings, and `watchPointParts` hands it to the SDK (and does nothing where the SDK has no pointing). The row is
// real: "Wrap long lines" turns CodeMirror's line wrapping on and off in place.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { isPointPartId, parsePointPartDef } from "@mini/types/pointParts";
import { EDITOR_POINT_PARTS, watchPointParts } from "../src/pointParts";
import { baseExtensions, wrapCompartment, wrapExtension } from "../src/cm";
import { wrapLinesOn } from "../src/settings";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { settings?: { key: string; type: string; default?: unknown }[] };

describe("the Editor's part map", () => {
  it("names regions App.tsx marks, with valid entries tied to a row of the Editor's own settings", () => {
    const keys = new Set((manifest.settings ?? []).map((s) => s.key));
    expect(Object.keys(EDITOR_POINT_PARTS).length).toBeGreaterThan(0);
    for (const [id, def] of Object.entries(EDITOR_POINT_PARTS)) {
      expect(isPointPartId(id)).toBe(true);
      expect(app).toContain(`data-mini-region="${id}"`);
      expect(parsePointPartDef(def)).toEqual(def);
      expect(def.row && keys.has(def.row)).toBe(true);
    }
  });

  it("hands the map to the SDK, and is harmless without pointing", () => {
    const stop = vi.fn();
    const parts = vi.fn(() => stop);
    watchPointParts({ parts })();
    expect(parts).toHaveBeenCalledWith(EDITOR_POINT_PARTS);
    expect(stop).toHaveBeenCalled();
    expect(() => watchPointParts(undefined)()).not.toThrow();
  });
});

describe("Wrap long lines", () => {
  const cb = { onChange() {}, onSelection() {}, onSave() {}, onQuickOpen() {} };
  const wraps = (st: EditorState) => st.facet(EditorView.contentAttributes).some((a) => typeof a === "object" && /\bcm-lineWrapping\b/.test(String(a.class ?? "")));

  it("is a boolean setting, off by default, and read only when it is true", () => {
    expect(manifest.settings?.find((s) => s.key === "wrapLines")).toMatchObject({ type: "boolean", default: false });
    expect(wrapLinesOn({ wrapLines: true })).toBe(true);
    expect(wrapLinesOn({ wrapLines: "yes" })).toBe(false);
    expect(wrapLinesOn({})).toBe(false);
    expect(wrapLinesOn(undefined)).toBe(false);
  });

  it("wraps a new buffer when on, and follows a change in place", () => {
    expect(wraps(EditorState.create({ doc: "x", extensions: baseExtensions(cb) }))).toBe(false);
    const on = EditorState.create({ doc: "x", extensions: baseExtensions(cb, { wrap: true }) });
    expect(wraps(on)).toBe(true);
    const off = on.update({ effects: wrapCompartment.reconfigure(wrapExtension(false)) }).state;
    expect(wraps(off)).toBe(false);
    expect(off.doc.toString()).toBe("x");
  });
});
