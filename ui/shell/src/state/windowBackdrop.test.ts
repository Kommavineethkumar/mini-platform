// The Windows window backdrop (windowBackdrop.ts): the desktop's answer and the sentence the settings row shows.
import { describe, expect, it } from "vitest";
import { backdropNote, parseBackdropState, receiveBackdropState, backdropState } from "./windowBackdrop";
import { backdropFromSettings, isWindowBackdrop } from "./appearance";

describe("window backdrop", () => {
  it("reads only well-formed answers", () => {
    expect(parseBackdropState({ saved: "mica", wanted: "mica", active: "none", override: null })).toEqual({ saved: "mica", wanted: "mica", active: "none", override: null });
    expect(parseBackdropState({ saved: "mica", wanted: "mica", active: "mica", override: "acrylic" })?.override).toBe("acrylic");
    expect(parseBackdropState({ saved: "glass", wanted: "mica", active: "mica", override: null })).toBeNull();
    expect(parseBackdropState({ saved: "mica", wanted: "mica", active: "mica" })).toBeNull();
    expect(parseBackdropState(null)).toBeNull();
    expect(receiveBackdropState("junk")).toBe(false);
    expect(receiveBackdropState({ saved: "none", wanted: "none", active: "none", override: null })).toBe(true);
    expect(backdropState.value?.active).toBe("none");
  });

  it("says why the window differs from the choice", () => {
    expect(backdropNote(null, "mica")).toBeNull();
    expect(backdropNote({ saved: "mica", wanted: "mica", active: "mica", override: null }, "mica")).toBeNull();
    expect(backdropNote({ saved: "mica", wanted: "mica", active: "none", override: null }, "mica")).toBe("This PC can't draw Mica, so the window is opaque.");
    expect(backdropNote({ saved: "none", wanted: "none", active: "none", override: null }, "acrylic")).toBe("Takes effect the next time Mini starts.");
    expect(backdropNote({ saved: "none", wanted: "acrylic", active: "acrylic", override: "acrylic" }, "none")).toMatch(/^MINI_WINDOWS_BACKDROP is set/);
  });

  it("is kept as appearance.backdrop", () => {
    expect(backdropFromSettings({ "appearance.backdrop": "acrylic" })).toBe("acrylic");
    expect(backdropFromSettings({ appearance: { backdrop: "mica" } })).toBe("mica");
    expect(backdropFromSettings({ "appearance.backdrop": "blur" })).toBeNull();
    expect(isWindowBackdrop("none")).toBe(true);
  });
});
