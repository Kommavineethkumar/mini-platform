// @vitest-environment happy-dom
// Every lab has a home on the Labs page: an app it belongs to, or a part of Mini.
import { describe, expect, it } from "vitest";
import { LAB_GUEST_APPS, LAB_PARTS } from "./labPlaces";
import { AGENT_APP, LAB_APP_NAMES, LABS, labById, labPlaceOf } from "./labs";

const known = new Set<string>([...Object.keys(LAB_PARTS), ...Object.keys(LAB_APP_NAMES), ...Object.keys(LAB_GUEST_APPS)]);

describe("where each lab sits", () => {
  it("every lab whose switch is Mini's own says its place (add `place` beside its `switch`)", () => {
    expect(LABS.filter((l) => l.switch.kind === "core" && !l.place).map((l) => l.id)).toEqual([]);
  });

  it("every place is a group the page can name, and no group is empty", () => {
    expect(LABS.filter((l) => !known.has(labPlaceOf(l) ?? "")).map((l) => l.id)).toEqual([]);
    const used = new Set<string | undefined>(LABS.map(labPlaceOf));
    expect([...known].filter((p) => !used.has(p))).toEqual([]);
  });

  it("a lab kept in an app's settings is in that app's group without saying so", () => {
    const stain = labById("stain");
    expect(stain?.place).toBeUndefined();
    expect(stain && labPlaceOf(stain)).toBe(AGENT_APP);
    const customs = labById("customs");
    expect(customs?.switch.kind).toBe("core");
    expect(customs && labPlaceOf(customs)).toBe(AGENT_APP);
  });

  it("no two groups share a name", () => {
    const names = [...Object.values(LAB_PARTS).map((p) => p.name), ...Object.values(LAB_APP_NAMES), ...Object.values(LAB_GUEST_APPS)];
    expect(new Set(names).size).toBe(names.length);
  });
});
