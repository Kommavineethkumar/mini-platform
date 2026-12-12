// @vitest-environment happy-dom
// Settings opened from a part reads the part from the route: only a registered part with rows Settings can open gives a filter.
import { describe, expect, it } from "vitest";
import { PARTS } from "../../frame/layoutEdit/partRegistry";
import { PART_NAME_MAX, currentPartRow, partFilterFrom, partFilterSays } from "./partFilter";
import { must } from "../../testSupport";

describe("partFilterFrom", () => {
  it("lists the part's rows in the registry's order, with the name its panel showed", () => {
    const f = partFilterFrom({ section: "appearance", row: "sidebar-color", part: "shell.sidebar", partName: "Sidebar", partAt: 5 });
    expect(f).not.toBeNull();
    expect(must(f).region).toBe("shell.sidebar");
    expect(must(f).name).toBe("Sidebar");
    expect(must(f).at).toBe(5);
    expect(must(f).rows.map((r) => r.row)).toEqual(must(PARTS["shell.sidebar"]).settings.map((s) => s.row));
    expect(must(f).rows[0]).toEqual({ section: "appearance", row: "sidebar-layout", title: "Sidebar layout" });
  });

  it("keeps rows across sections, as the top bar's do", () => {
    const f = must(partFilterFrom({ part: "shell.topband", partName: "Top bar" }));
    expect(new Set(f.rows.map((r) => r.section))).toEqual(new Set(["appearance", "general"]));
  });

  it("gives nothing without a part, or for one the registry does not know", () => {
    expect(partFilterFrom(undefined)).toBeNull();
    expect(partFilterFrom({ section: "appearance", row: "theme" })).toBeNull();
    expect(partFilterFrom({ part: "" })).toBeNull();
    expect(partFilterFrom({ part: 3 })).toBeNull();
    expect(partFilterFrom({ part: "shell.nowhere", partName: "Nowhere" })).toBeNull();
    expect(partFilterFrom({ part: "__proto__" })).toBeNull();
  });

  it("falls back to the registry's name, and cuts a long one", () => {
    expect(must(partFilterFrom({ part: "shell.pane-header" })).name).toBe("Pane header");
    expect(must(partFilterFrom({ part: "shell.pane-header", partName: "   " })).name).toBe("Pane header");
    expect(must(partFilterFrom({ part: "shell.pane-header", partName: { x: 1 } })).name).toBe("Pane header");
    expect(must(partFilterFrom({ part: "shell.pane-header", partName: "Pane  header\n· Notes" })).name).toBe("Pane header · Notes");
    const long = must(partFilterFrom({ part: "shell.pane-header", partName: "x".repeat(200) })).name;
    expect(long.length).toBe(PART_NAME_MAX);
    expect(long.endsWith("…")).toBe(true);
    expect(must(partFilterFrom({ part: "shell.pane-header", partAt: Number.NaN })).at).toBe(0);
  });
});

describe("currentPartRow and what it says", () => {
  const f = must(partFilterFrom({ part: "shell.topband", partName: "Top bar" }));
  it("marks the row the page shows, else the part's first row in that section, else none", () => {
    expect(currentPartRow(f, "appearance", "transparency")).toBe("transparency");
    // The whole top bar lists what shows in it first (Search entry), as the hub's Top band panel does.
    expect(currentPartRow(f, "appearance", "theme")).toBe("topbar-search");
    expect(currentPartRow(f, "general", undefined)).toBe("my-layout");
    expect(currentPartRow(f, "voice", "voice-input")).toBeUndefined();
  });
  it("says how many settings it shows, and for which part", () => {
    expect(partFilterSays(f)).toBe(`Showing only the ${f.rows.length} settings for Top bar.`);
    expect(partFilterSays({ ...f, rows: f.rows.slice(0, 1) })).toBe("Showing only the setting for Top bar.");
  });
});
