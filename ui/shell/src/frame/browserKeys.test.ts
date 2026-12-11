// The Browser's keys in the shell's document (frame/browserKeys.ts): BRW-07 puts Reader on ⇧⌘R and keeps ⌥⌘R.
import { describe, expect, it } from "vitest";
import { browserShortcutCommand } from "./browserKeys";

const key = (key: string, code: string, mods: { shift?: boolean; alt?: boolean } = {}) =>
  ({ key, code, metaKey: true, ctrlKey: false, shiftKey: !!mods.shift, altKey: !!mods.alt }) as KeyboardEvent;

describe("browserShortcutCommand", () => {
  it("⇧⌘R toggles Reader (BRW-07), ⌥⌘R still does (Option types ® on a Mac), ⌘R reloads", () => {
    expect(browserShortcutCommand(key("R", "KeyR", { shift: true }), true)).toBe("browser.reader");
    expect(browserShortcutCommand(key("®", "KeyR", { alt: true }), true)).toBe("browser.reader");
    expect(browserShortcutCommand(key("r", "KeyR"), true)).toBe("browser.reload");
  });
  it("without the main modifier R is the page's", () => {
    expect(browserShortcutCommand(key("R", "KeyR", { shift: true }), false)).toBeNull();
  });
  it("leaves the other keys where they were", () => {
    expect(browserShortcutCommand(key("T", "KeyT", { shift: true }), true)).toBe("browser.reopenClosedTab");
    expect(browserShortcutCommand(key("N", "KeyN", { shift: true }), true)).toBe("browser.newPrivateTab");
    expect(browserShortcutCommand(key("d", "KeyD"), true)).toBe("browser.bookmark");
  });
});
