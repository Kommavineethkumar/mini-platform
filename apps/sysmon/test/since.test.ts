import { describe, expect, it } from "vitest";
import { pointOf } from "../src/core/model";
import { moment, sinceWords, startFrom } from "../src/core/since";
import { snapshot } from "./fixtures";

const MB = 1024 * 1024;
const at = (h: number, m: number, day = 24) => new Date(2026, 11, day, h, m).getTime();
/** Mini with these parts, in MB. */
const mini = (t: number, parts: Record<string, number>) => {
  const base = snapshot().groups[0];
  if (!base) throw new Error("no group");
  return snapshot({ t, groups: Object.entries(parts).map(([id, mb]) => ({ ...base, id, rssBytes: mb * MB })), totals: { cpu: 1, processes: 1, rssBytes: Object.values(parts).reduce((a, b) => a + b, 0) * MB } });
};
const start = (t: number, parts: Record<string, number>) => ({ point: pointOf(mini(t, parts)), asked: false });
const NAMES = new Map([["host", "Mini"], ["webview", "Web pages"]]);
const words = (was: Record<string, number>, now: Record<string, number>) => sinceWords(start(at(13, 2), was), mini(at(13, 20), now), NAMES);

describe("what the memory did since", () => {
  it("says how much less, since when, and which part gave most of it back", () => {
    expect(words({ host: 100, webview: 400 }, { host: 90, webview: 200 })).toBe("210 MB less than at 1:02 PM, mostly Web pages.");
  });
  it("says more when it grew", () => {
    expect(words({ host: 100, webview: 400 }, { host: 100, webview: 700 })).toBe("300 MB more than at 1:02 PM, mostly Web pages.");
  });
  it("names a part that has closed since", () => {
    expect(words({ host: 100, "engine:dev.mini.engine.chromium": 350 }, { host: 100 })).toBe("350 MB less than at 1:02 PM, mostly Chromium engine.");
    expect(words({ host: 100, "service:dev.mini.voice/listen": 350 }, { host: 100 })).toBe("350 MB less than at 1:02 PM, mostly Voice helper.");
  });
  it("names no part when none did half of it, and none it cannot name", () => {
    expect(words({ host: 200, a: 200, b: 200 }, { host: 160, a: 160, b: 160 })).toBe("120 MB less than at 1:02 PM.");
    expect(words({ host: 200, odd: 200 }, { host: 200 })).toBe("200 MB less than at 1:02 PM.");
  });
  it("says nothing of the ordinary up and down", () => {
    expect(words({ host: 100 }, { host: 125 })).toBeNull();
    expect(words({ host: 2000 }, { host: 1950 })).toBeNull();
    expect(sinceWords(null, mini(at(13, 2), { host: 1 }), NAMES)).toBeNull();
    expect(sinceWords(start(at(13, 2), { host: 900 }), mini(at(13, 2), { host: 1 }), NAMES)).toBeNull();
  });
  it("adds the day when it was not today", () => {
    expect(moment(at(23, 50, 23), at(0, 10, 24))).toMatch(/^on \S+ at 11:50 PM$/);
  });
});

describe("the moment to compare with", () => {
  const p = (t: number) => pointOf(mini(t, { host: 1 }));
  it("is the oldest reading, also when the host's older ones arrive later, and does not slide with the history", () => {
    const one = startFrom(null, [p(5000)]);
    expect(one?.point.t).toBe(5000);
    const two = startFrom(one, [p(1000), p(5000)]);
    expect(two?.point.t).toBe(1000);
    expect(startFrom(two, [p(3000), p(5000)])).toBe(two);
    expect(startFrom(null, [])).toBeNull();
  });
  it("stays where the person put it", () => {
    const mine = { point: p(5000), asked: true };
    expect(startFrom(mine, [p(1000), p(5000), p(7000)])).toBe(mine);
  });
});
