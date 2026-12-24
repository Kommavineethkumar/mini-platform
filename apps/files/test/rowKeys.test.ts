import { expect, it } from "vitest";
import { rowAct, rowAfter } from "../src/rowKeys";

const press = (key: string, more = {}) => ({ key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false, ...more });
it("reads F2 and Delete, ⌘⌫ on a Mac only, and never a held key or another chord", () => {
  expect(rowAct(press("F2"), "windows")).toBe("rename");
  expect(rowAct(press("Delete"), "linux")).toBe("trash");
  expect(rowAct(press("Backspace", { metaKey: true }), "mac")).toBe("trash");
  for (const [e, on] of [[press("Backspace", { metaKey: true }), "windows"], [press("Backspace"), "mac"], [press("Delete", { repeat: true }), "linux"], [press("Delete", { shiftKey: true }), "windows"], [press("F2", { ctrlKey: true }), "mac"]] as const) expect(rowAct(e, on)).toBeUndefined();
});

it("goes on with the next row, or the one before the last", () => {
  const rows = ["a", "b", "c"];
  expect([rowAfter(rows, "a"), rowAfter(rows, "c"), rowAfter(rows, "x"), rowAfter(["a"], "a")]).toEqual(["b", "b", undefined, undefined]);
});
