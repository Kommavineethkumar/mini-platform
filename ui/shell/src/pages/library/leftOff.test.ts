import { beforeEach, describe, expect, it } from "vitest";
import { KEEP_MS, forgetLeftOff, leaveOff, pickUp } from "./leftOff";

const view = { purpose: "money", top: 420 };
beforeEach(forgetLeftOff);

describe("where the person was in the Library", () => {
  it("is there again for the next visit, for ten minutes", () => {
    expect(pickUp("a", undefined, 0)).toBeUndefined();
    leaveOff("a", view, 1000);
    expect(pickUp("a", {}, 1000 + KEEP_MS)).toEqual(view);
    expect(pickUp("a", {}, 1001 + KEEP_MS)).toBeUndefined();
  });
  it("is not carried into another workspace", () => {
    leaveOff("a", view, 0);
    expect(pickUp("b", {}, 1)).toBeUndefined();
  });
  it("steps aside for a visit that names a place", () => {
    leaveOff("a", view, 0);
    expect(pickUp("a", { tab: "updates" }, 1)).toBeUndefined();
    expect(pickUp("a", { tab: undefined, q: "" }, 1)).toEqual(view);
  });
});
