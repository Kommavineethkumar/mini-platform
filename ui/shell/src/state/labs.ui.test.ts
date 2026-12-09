// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { coreLabsFrom, LABS, labOn } from "./labs";
import { ROW_IDS, SECTION_KEYWORDS } from "../pages/settings/search";
import { labRowId } from "../pages/settings/Labs";

describe("labs", () => {
  it("every lab is off unless its switch is exactly true", () => {
    expect(labOn(undefined)).toBe(false);
    expect(labOn("true")).toBe(false);
    expect(labOn(1)).toBe(false);
    expect(labOn(true)).toBe(true);
    expect(coreLabsFrom(undefined)).toEqual({ kin: false, point: false });
    expect(coreLabsFrom({})).toEqual({ kin: false, point: false });
  });

  it("reads core switches flat or nested", () => {
    expect(coreLabsFrom({ "labs.kin": true })).toEqual({ kin: true, point: false });
    expect(coreLabsFrom({ labs: { point: true } })).toEqual({ kin: false, point: true });
  });

  it("has unique ids and switch keys in the hub's ranking order", () => {
    expect(LABS.map((l) => l.id)).toEqual(["stain", "hands", "kin", "point"]);
    const keys = LABS.map((l) => (l.switch.kind === "core" ? l.switch.key : `${l.switch.app}:${l.switch.key}`));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("every lab is findable in Settings search and lands on its row", () => {
    const rows = Object.values(ROW_IDS.labs ?? {});
    for (const l of LABS) {
      expect(SECTION_KEYWORDS.labs).toContain(l.name);
      expect(rows).toContain(labRowId(l.id));
    }
  });
});
