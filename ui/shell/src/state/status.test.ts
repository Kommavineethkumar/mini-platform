import { describe, expect, it } from "vitest";
import { applyStatus, readItem, splitStatus } from "./statusModel";

describe("top-bar status items", () => {
  it("sets, updates in place and clears one item per app", () => {
    let s = applyStatus({}, { appId: "a", item: { icon: "download", text: "1", at: 10 } });
    s = applyStatus(s, { appId: "b", item: { icon: "mic", at: 20 } });
    s = applyStatus(s, { appId: "a", item: { icon: "download", text: "2", progress: 0.5, at: 30 } });
    expect(s.a).toMatchObject({ text: "2", progress: 0.5, at: 10 }); // keeps its place
    expect(splitStatus(s, () => true).shown.map((i) => i.appId)).toEqual(["b", "a"]);
    s = applyStatus(s, { appId: "a", item: null });
    expect(Object.keys(s)).toEqual(["b"]);
    expect(applyStatus(s, { appId: "zzz", item: null })).toBe(s);
  });
  it("shows at most 4, most recent first, the rest in overflow; disabled apps hidden", () => {
    let s = {};
    for (const [i, id] of ["a", "b", "c", "d", "e", "f"].entries()) s = applyStatus(s, { appId: id, item: { icon: "dot", at: i } });
    const v = splitStatus(s, (id) => id !== "f");
    expect(v.shown.map((i) => i.appId)).toEqual(["e", "d", "c", "b"]);
    expect(v.more.map((i) => i.appId)).toEqual(["a"]);
  });
  it("drops malformed items", () => {
    expect(readItem({ icon: "<svg>" })).toBeNull();
    expect(readItem({ text: "no icon" })).toBeNull();
    expect(readItem({ icon: "download", tint: "pink", progress: 3, menu: [{ id: "x" }] })).toEqual({ icon: "download", text: undefined, tooltip: undefined, progress: undefined, tint: undefined, menu: undefined });
  });
});
