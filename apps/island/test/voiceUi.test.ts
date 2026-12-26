import { describe, expect, it } from "vitest";
import { keyLabels } from "../src/core/keys";
import { voiceSlot } from "../src/model/voiceSlot";

describe("the Voice button beside Done", () => {
  it("is the same choice in the bar and on the stage: action, then Keep listening, then Mute", () => {
    expect(voiceSlot({ action: true, closing: true, face: "listening" })).toBe("action");
    expect(voiceSlot({ action: true, closing: false, face: "off" })).toBe("action");
    expect(voiceSlot({ action: false, closing: true, face: "listening" })).toBe("keep");
    expect(voiceSlot({ action: false, closing: true, face: "off" })).toBe("keep");
    expect(voiceSlot({ action: false, closing: false, face: "listening" })).toBe("mute");
    expect(voiceSlot({ action: false, closing: false, face: "muted" })).toBe("mute");
    expect(voiceSlot({ action: false, closing: false, face: "off" })).toBeNull();
  });
});

describe("the Voice keys as a person reads them", () => {
  it("names your computer keys", () => {
    expect(keyLabels(true)).toEqual({ mute: "⇧⌘M", end: "⌘.", muteAria: "Meta+Shift+M" });
  });
  it("names the keys elsewhere", () => {
    expect(keyLabels(false)).toEqual({ mute: "Ctrl+Shift+M", end: "Ctrl+.", muteAria: "Control+Shift+M" });
  });
});
