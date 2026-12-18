// @vitest-environment happy-dom
// A right-click (or the Menu key) on a row outside the picked ones lets the picks go; on a picked row they stay.
import { afterEach, describe, expect, it } from "vitest";
import { clearPicked, dropPicksOutside, pickedRows, togglePicked } from "./makeStack";
import { keyOf, type SbEntry } from "./sidebarModel";

const tab = (id: string): SbEntry => ({ appId: "dev.mini.browser", id, kind: "tab", title: `Tab ${id}`, url: `https://${id}.example/x` });
const a = tab("a"), b = tab("b"), c = tab("c");
afterEach(() => clearPicked());

describe("dropPicksOutside", () => {
  it("does nothing when nothing is picked", () => {
    const before = pickedRows.value;
    dropPicksOutside(a);
    expect(pickedRows.value).toBe(before);
  });
  it("keeps the picks when the row is one of them", () => {
    togglePicked(a); togglePicked(b);
    dropPicksOutside(b);
    expect([...pickedRows.value].sort()).toEqual([keyOf(a), keyOf(b)].sort());
  });
  it("lets the picks go when the row is not one of them", () => {
    togglePicked(a); togglePicked(b);
    dropPicksOutside(c);
    expect(pickedRows.value.size).toBe(0);
  });
});
