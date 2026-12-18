import { describe, expect, it } from "vitest";
import { tabMenuKey } from "./tabMenuKeys";
import { inspectShortcut, markdownLinkShortcut } from "../engines/input";

describe("the keys written in the tab menu", () => {
  it("name the keys the strip already runs for the tab in front", () => {
    for (const apple of [true, false]) {
      expect(tabMenuKey("close", apple)).toBe("Mod+W");
      expect(tabMenuKey("pin", apple)).toBe("Mod+Shift+P");
      expect(tabMenuKey("unpin", apple)).toBe("Mod+Shift+P");
      expect(tabMenuKey("copyMarkdownLink", apple)).toBe("Mod+Alt+Shift+C");
      expect(tabMenuKey("home", apple)).toBe("Mod+Enter");
    }
  });

  it("gives Inspect page the key of the platform", () => {
    expect(tabMenuKey("inspect", true)).toBe("Mod+Alt+I");
    expect(tabMenuKey("inspect", false)).toBe("Mod+Shift+I");
  });

  it("leaves every other row without a key", () => {
    for (const id of ["copyLink", "duplicate", "rename", "snooze:1h", "reload", ""]) expect(tabMenuKey(id, true)).toBeUndefined();
  });

  it("are chords the Browser's own handlers accept", () => {
    expect(markdownLinkShortcut({ key: "C", code: "KeyC", metaKey: true, ctrlKey: false, altKey: true, shiftKey: true })).toBe(true);
    expect(inspectShortcut({ key: "i", code: "KeyI", metaKey: true, ctrlKey: false, altKey: true, shiftKey: false })).toBe("open");
    expect(inspectShortcut({ key: "I", code: "KeyI", metaKey: false, ctrlKey: true, altKey: false, shiftKey: true })).toBe("open");
  });
});
