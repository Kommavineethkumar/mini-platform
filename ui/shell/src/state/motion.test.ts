// The saved `general.motion` setting is read back and applied; a choice just made in this window is not undone (PL-20).
import { describe, expect, it } from "vitest";
import type { MotionPref } from "@mini/kit";
import { LOCAL_CHOICE_GRACE_MS, appMotion, createMotionSync, motionFromSettings } from "./motion";

function fakeKit(start: MotionPref = "system") {
  let cur = start;
  const subs = new Set<(p: MotionPref) => void>();
  return {
    kit: {
      get: () => cur,
      set: (p: MotionPref) => { cur = p; subs.forEach((f) => f(p)); },
      onChange: (f: (p: MotionPref) => void) => { subs.add(f); return () => subs.delete(f); },
    },
    pick: (p: MotionPref) => { cur = p; subs.forEach((f) => f(p)); }, // the Settings page: same effect as set()
  };
}

describe("motionFromSettings", () => {
  it("reads flat and nested forms, nothing else", () => {
    expect(motionFromSettings({ "general.motion": "reduced" })).toBe("reduced");
    expect(motionFromSettings({ general: { motion: "full" } })).toBe("full");
    expect(motionFromSettings({ "general.motion": "wild" })).toBeNull();
    expect(motionFromSettings(null)).toBeNull();
    expect(motionFromSettings([])).toBeNull();
    expect(motionFromSettings({})).toBeNull();
  });
});

describe("off", () => {
  it("is a setting like the others", () => {
    expect(motionFromSettings({ "general.motion": "off" })).toBe("off");
  });
  it("reaches an app as reduced, the nearest level an app knows", () => {
    expect(appMotion("off")).toBe("reduced");
    expect(appMotion("reduced")).toBe("reduced");
    expect(appMotion("full")).toBe("full");
    expect(appMotion("system")).toBe("system");
  });
});

describe("createMotionSync", () => {
  it("applies the saved choice when it differs and tells listeners", () => {
    const k = fakeKit("system");
    const sync = createMotionSync(k.kit, () => 10_000);
    const heard: MotionPref[] = [];
    sync.listen((p) => heard.push(p));
    expect(sync.sync({ "general.motion": "reduced" })).toBe("reduced");
    expect(k.kit.get()).toBe("reduced");
    expect(heard).toEqual(["reduced"]);
    expect(sync.sync({ "general.motion": "reduced" })).toBeNull(); // already so
    expect(sync.sync({})).toBeNull(); // unset: leave the local choice
  });
  it("does not undo a choice made here a moment ago, then follows again", () => {
    const k = fakeKit("system");
    let now = 100_000;
    const sync = createMotionSync(k.kit, () => now);
    k.pick("full"); // chosen in this window; the stale settings still say reduced
    expect(sync.sync({ "general.motion": "reduced" })).toBeNull();
    expect(k.kit.get()).toBe("full");
    now += LOCAL_CHOICE_GRACE_MS + 1;
    expect(sync.sync({ "general.motion": "reduced" })).toBe("reduced");
  });
});
