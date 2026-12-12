// Labs, Ask from where it asked, round twenty-three: the words and rules for the mark a site's lasting answers leave in the address.
import { describe, expect, it } from "vitest";
import { AS_BEFORE_MS, asBeforeFresh, asBeforeLine, asBeforeShort, siteMarkLabel, siteMarks } from "./askBefore";

describe("siteMarks", () => {
  it("lists allowed answers first, then the ones not allowed, one per permission name, at most four", () => {
    expect(siteMarks(undefined)).toEqual([]);
    expect(siteMarks({ geolocation: "deny", camera: "allow", location: "deny", microphone: "allow" })).toEqual([
      { permission: "camera", decision: "allow" },
      { permission: "microphone", decision: "allow" },
      { permission: "geolocation", decision: "deny" },
    ]);
    expect(siteMarks({ a: "allow", b: "allow", c: "deny", d: "deny", e: "deny" })).toHaveLength(4);
  });
});

describe("siteMarkLabel", () => {
  it("names what is allowed and what is not, and the site", () => {
    expect(siteMarkLabel([{ permission: "camera", decision: "allow" }], "meet.example.com")).toBe("Camera allowed for meet.example.com. Site information changes it");
    expect(siteMarkLabel([
      { permission: "camera", decision: "allow" },
      { permission: "microphone", decision: "allow" },
      { permission: "geolocation", decision: "deny" },
    ], "meet.example.com")).toBe("Camera and microphone allowed, location not allowed for meet.example.com. Site information changes them");
    expect(siteMarkLabel([{ permission: "notifications", decision: "deny" }], "a.example")).toBe("Notifications not allowed for a.example. Site information changes it");
  });
});

describe("as before", () => {
  it("is fresh for a few seconds only", () => {
    expect(asBeforeFresh(null, 1000)).toBe(false);
    expect(asBeforeFresh({ at: 1000 }, 1000)).toBe(true);
    expect(asBeforeFresh({ at: 1000 }, 1000 + AS_BEFORE_MS - 1)).toBe(true);
    expect(asBeforeFresh({ at: 1000 }, 1000 + AS_BEFORE_MS)).toBe(false);
    expect(asBeforeFresh({ at: 1000 }, 999)).toBe(false);
  });

  it("says what was settled and how to change it, in plain words", () => {
    expect(asBeforeShort("allow")).toBe("Allowed as before");
    expect(asBeforeShort("deny")).toBe("Not allowed as before");
    expect(asBeforeLine({ permissions: ["camera", "microphone"], decision: "allow" }, "meet.example.com"))
      .toBe("meet.example.com asked for your camera and microphone again. Allowed, as you chose before. The mark in the address changes it.");
    expect(asBeforeLine({ permissions: ["geolocation"], decision: "deny" }, "a.example"))
      .toBe("a.example asked for your location again. Not allowed, as you chose before. The mark in the address changes it.");
    expect(asBeforeLine({ permissions: [], decision: "deny" }, "a.example")).toContain("a.example asked for a permission again.");
  });
});
