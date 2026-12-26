// Search settings: what is kept of the settings opened from it, and what is offered again.
import { describe, expect, it } from "vitest";
import { MAX_RECENT, RECENT_KEY, forgetRecent, readRecent, recentHits, rememberPick } from "./settingsRecent";

function memory(start?: string) {
  const m = new Map<string, string>(start === undefined ? [] : [[RECENT_KEY, start]]);
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}
const SECTIONS = [{ value: "voice", label: "Voice", icon: "mic" }, { value: "privacy", label: "Privacy and security › Privacy and data", icon: "lock" }];

describe("the settings opened lately", () => {
  it("keeps the newest first, each row once, and only a few", () => {
    const s = memory();
    rememberPick({ value: "voice", row: "voice-rate", match: "Speaking rate" }, s);
    rememberPick({ value: "privacy" }, s);
    expect(rememberPick({ value: "voice", row: "voice-rate", match: "Voice speed" }, s)).toEqual([{ value: "voice", row: "voice-rate", match: "Voice speed" }, { value: "privacy" }]);
    for (const row of ["a", "b", "c", "d"]) rememberPick({ value: "voice", row }, s);
    expect(readRecent(s).map((p) => p.row)).toEqual(["d", "c", "b", "a"]);
    expect(readRecent(s)).toHaveLength(MAX_RECENT);
    forgetRecent(s);
    expect(readRecent(s)).toEqual([]);
  });

  it("keeps only the section, the row and the words it was found by", () => {
    const s = memory();
    rememberPick({ value: "voice", label: "Voice", icon: "mic", score: 9 } as { value: string }, s);
    expect(s.getItem(RECENT_KEY)).toBe('[{"value":"voice"}]');
  });

  it("reads nothing from a store that is broken, foreign or refused", () => {
    for (const raw of ["{", "null", '{"value":"voice"}', '[1,null,{"row":"x"},{"value":""}]']) expect(readRecent(memory(raw)), raw).toEqual([]);
    expect(readRecent(undefined)).toEqual(readRecent());
    const refused = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); }, removeItem: () => { throw new Error("no"); } };
    expect(rememberPick({ value: "voice" }, refused)).toEqual([{ value: "voice" }]);
    expect(() => forgetRecent(refused)).not.toThrow();
  });

  it("names a section as it is called now, and leaves out one that is gone", () => {
    expect(recentHits([{ value: "privacy", row: "recovery-key", match: "Recovery key" }, { value: "page:gone/prefs" }], SECTIONS)).toEqual([
      { value: "privacy", label: "Privacy and security › Privacy and data", icon: "lock", match: "Recovery key", row: "recovery-key", score: 0 },
    ]);
  });
});
