// Labs, Ask from where it asked, round seventy: the words of the card's macOS note (core/askSystem.ts).
import { describe, expect, it } from "vitest";
import { noteSystemAsked, readSystemAsked, systemKindsOf, systemNote } from "./askSystem";

describe("which kinds macOS guards", () => {
  it("maps the engine's names, once each, in a fixed order", () => {
    expect(systemKindsOf({ permission: "camera" })).toEqual(["camera"]);
    expect(systemKindsOf({ permission: "microphone", includes: ["microphone", "camera"] })).toEqual(["camera", "microphone"]);
    expect(systemKindsOf({ permission: "geolocation" })).toEqual(["location"]);
    expect(systemKindsOf({ permission: "screen", includes: ["screen", "display-capture"] })).toEqual(["screen"]);
  });
  it("leaves out what macOS does not ask about again", () => {
    expect(systemKindsOf({ permission: "notifications" })).toEqual([]);
    expect(systemKindsOf({ permission: "clipboard-read" })).toEqual([]);
    expect(systemKindsOf({ permission: "midi", includes: ["midi", "Camera"] })).toEqual(["camera"]);
  });
});

describe("the note", () => {
  it("is said only on a Mac", () => {
    expect(systemNote({ permission: "camera" }, false, [])).toBeNull();
    expect(systemNote({ permission: "camera" }, true, [])).toBe("After you allow, macOS may also ask once whether Mini can use your camera. If you say no there, the site gets nothing. You can change it later in System Settings, under Privacy & Security.");
  });
  it("names every kind still to be asked, and the screen with its own verb", () => {
    expect(systemNote({ permission: "camera", includes: ["camera", "microphone"] }, true, [])).toContain("whether Mini can use your camera and microphone.");
    expect(systemNote({ permission: "screen", includes: ["screen", "microphone"] }, true, [])).toContain("whether Mini can use your microphone and record your screen.");
    expect(systemNote({ permission: "geolocation" }, true, [])).toContain("use your location.");
  });
  it("stops naming a kind once macOS has asked about it, and says nothing when none is left", () => {
    expect(systemNote({ permission: "camera", includes: ["camera", "microphone"] }, true, ["camera"])).toContain("whether Mini can use your microphone.");
    expect(systemNote({ permission: "camera" }, true, ["camera"])).toBeNull();
    expect(systemNote({ permission: "notifications" }, true, [])).toBeNull();
  });
  it("uses no em dash", () => {
    expect(systemNote({ permission: "screen", includes: ["screen", "camera", "microphone", "geolocation"] }, true, [])).not.toMatch(/—/);
  });
});

describe("what is kept", () => {
  it("adds only new kinds and keeps the same list when nothing is new", () => {
    const one = noteSystemAsked([], { permission: "camera", includes: ["camera", "microphone"] });
    expect(one).toEqual(["camera", "microphone"]);
    expect(noteSystemAsked(one, { permission: "microphone" })).toBe(one);
    expect(noteSystemAsked(one, { permission: "notifications" })).toBe(one);
  });
  it("reads back only the kinds it knows, never anything else", () => {
    expect(readSystemAsked(["screen", "camera", "camera", "https://a.example", 3])).toEqual(["camera", "screen"]);
    expect(readSystemAsked({ camera: true })).toEqual([]);
    expect(readSystemAsked(undefined)).toEqual([]);
  });
});
