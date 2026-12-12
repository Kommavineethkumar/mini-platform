// "Change it by pointing", only that part's settings in an app's own settings page: the route a part's panel opens is read and
// checked as an app's part is, and the page lists the manifest's rows in the part's order.
import { describe, expect, it } from "vitest";
import type { SettingDef } from "@mini/types";
import { appPartCount, appPartDefs, appPartFilterFrom, appPartMarksStatus, appPartSays } from "./appPartFilter";

const DEFS = [
  { key: "fontSize", type: "number", title: "Font size" },
  { key: "cursorStyle", type: "enum", title: "Cursor", options: ["block", "bar"] },
  { key: "scheme", type: "enum", title: "Colour scheme", options: ["mini", "paper"] },
  { key: "copyOnSelect", type: "boolean", title: "Copy on select" },
] as SettingDef[];

describe("appPartFilterFrom", () => {
  it("reads the part's name and rows from the app's settings section", () => {
    expect(appPartFilterFrom({ section: "settings", row: "fontSize", partName: "Terminal screen", partRows: ["fontSize", "scheme"], at: 42 }))
      .toEqual({ name: "Terminal screen", rows: ["fontSize", "scheme"], at: 42 });
  });

  it("gives nothing for another section, no rows, or a route that names no part", () => {
    expect(appPartFilterFrom(undefined)).toBeNull();
    expect(appPartFilterFrom({ section: "settings", row: "fontSize" })).toBeNull();
    expect(appPartFilterFrom({ section: "widgets", partName: "Pill", partRows: ["x"] })).toBeNull();
    expect(appPartFilterFrom({ section: "settings", partName: "Pill", partRows: [] })).toBeNull();
    expect(appPartFilterFrom({ section: "settings", partName: "Pill", partRows: "fontSize" })).toBeNull();
  });

  it("checks the name and rows as a part's are: no blank or hidden-character name, at most five valid keys, no repeats", () => {
    expect(appPartFilterFrom({ section: "settings", partName: "  ", partRows: ["a"] })).toBeNull();
    expect(appPartFilterFrom({ section: "settings", partName: "Pill‮", partRows: ["a"] })).toBeNull();
    expect(appPartFilterFrom({ section: "settings", partName: "x".repeat(61), partRows: ["a"] })).toBeNull();
    const f = appPartFilterFrom({ section: "settings", partName: " Screen ", partRows: ["a", "a", "../b", "c", "d", "e", "f", "g"], at: "soon" });
    expect(f).toEqual({ name: "Screen", rows: ["a", "c", "d", "e", "f"], at: 0 });
  });
});

describe("the part's rows", () => {
  it("are the manifest's settings in the part's order, leaving out keys it does not declare", () => {
    const f = { name: "Terminal screen", rows: ["scheme", "gone", "fontSize"], at: 1 };
    expect(appPartDefs(f, DEFS).map((d) => d.key)).toEqual(["scheme", "fontSize"]);
    expect(appPartDefs({ ...f, rows: ["gone"] }, DEFS)).toEqual([]);
  });

  it("are said in plain words", () => {
    expect(appPartCount(1)).toBe("1 setting styles this part");
    expect(appPartCount(3)).toBe("3 settings style this part");
    expect(appPartSays("Notes list", 1, "Notes")).toBe("Showing only the setting for Notes list in Notes settings.");
    expect(appPartSays("Terminal screen", 4, "Terminal")).toBe("Showing only the 4 settings for Terminal screen in Terminal settings.");
  });
});

describe("appPartMarksStatus", () => {
  it("says which of the part's rows are marked on the whole page", () => {
    expect(appPartMarksStatus("Notes list", ["Sort notes by"])).toBe("Showing all settings. The setting for Notes list is marked: Sort notes by.");
    expect(appPartMarksStatus("Terminal screen", ["Colour scheme", "Font size", "Cursor"]))
      .toBe("Showing all settings. The 3 settings for Terminal screen are marked: Colour scheme, Font size and Cursor.");
    expect(appPartMarksStatus("Old part", [])).toBe("Showing all settings.");
  });
});
