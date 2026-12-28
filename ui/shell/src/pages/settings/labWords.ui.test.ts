// @vitest-environment happy-dom
// The words of a lab name the keys of the keyboard in front of the person, once each.
import { describe, expect, it } from "vitest";
import { labShort } from "../../state/labShort";
import { LABS } from "../../state/labs";
import { labTold } from "../../state/labsTold";
import { labWords } from "./labWords";

describe("labWords", () => {
  it("writes keys as this keyboard has them, once each", () => {
    expect(labWords("Command bar (⌘K)", "linux")).toBe("Command bar (Ctrl+K)");
    expect(labWords("Command bar (⌘K)", "mac")).toBe("Command bar (⌘K)");
    expect(labWords('Palette: "Zoom out to the desk", or ⌘⇧D (Ctrl+Shift+D)', "windows")).toBe('Palette: "Zoom out to the desk", or Ctrl+Shift+D');
    expect(labWords("hold Option (Alt) on a page", "mac")).toBe("hold Option on a page");
    for (const l of LABS) for (const p of ["linux", "windows"] as const) {
      const words = labWords(`${labTold(l).sentence} ${labShort(l)} ${labTold(l).where}`, p);
      expect(words, l.id).not.toMatch(/[⌘⌥⇧⌃]/);
      expect(words, l.id).not.toMatch(/\bthis Mac\b/);
    }
  });
});
