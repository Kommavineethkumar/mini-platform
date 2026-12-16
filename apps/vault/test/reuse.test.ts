import { describe, expect, it } from "vitest";
import { reuseGroups, reuseMap } from "../src/reuse";

describe("the host's reuse report", () => {
  it("reads groups of ids and drops anything malformed", () => {
    expect(reuseGroups({ groups: [["a", "c", "d"], ["x", "y"]] })).toEqual([["a", "c", "d"], ["x", "y"]]);
    expect(reuseGroups({ groups: [["a"], ["b", "b"], "cd", [1, "e", "", "f"], null] })).toEqual([["e", "f"]]);
    for (const bad of [null, undefined, "groups", {}, { groups: "a,b" }, []]) expect(reuseGroups(bad)).toEqual([]);
  });

  it("marks each login with the others that share its password", () => {
    const marks = reuseMap([["a", "c", "d"], ["x", "y"]], ["a", "b", "c", "d", "x", "y"]);
    expect([...marks.keys()].sort()).toEqual(["a", "c", "d", "x", "y"]);
    expect(marks.get("a")).toEqual(["c", "d"]);
    expect(marks.get("y")).toEqual(["x"]);
    expect(marks.has("b")).toBe(false);
  });

  it("does not mark a login whose twin is no longer in the list", () => {
    expect(reuseMap([["a", "c"]], ["a", "b"]).size).toBe(0);
    expect(reuseMap([["a", "c", "d"]], ["a", "d"]).get("a")).toEqual(["d"]);
  });
});
