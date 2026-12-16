// @vitest-environment happy-dom
// A double-click (or F2) on a tab row opens "Rename tab"; a click with a modifier, or while the pair lab is on, does not.
import { describe, expect, it } from "vitest";
import { wantsRenameGesture } from "./renameTab";

const plain = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
describe("wantsRenameGesture", () => {
  it("accepts a plain gesture", () => expect(wantsRenameGesture(plain, false)).toBe(true));
  it("ignores a gesture with Cmd, Ctrl, Shift or Alt held", () => {
    for (const k of ["metaKey", "ctrlKey", "shiftKey", "altKey"] as const) expect(wantsRenameGesture({ ...plain, [k]: true }, false)).toBe(false);
  });
  it("ignores a gesture while the pair lab is on", () => expect(wantsRenameGesture(plain, true)).toBe(false));
});
