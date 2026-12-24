import { describe, expect, it } from "vitest";
import { livePhones, phoneEnds, phonesEnd, untilWords } from "../src/phones";

const NOW = new Date(2026, 11, 28, 12, 0).getTime(), HOUR = 3_600_000;

describe("which phones are paired now", () => {
  const p = { deviceTtlMinutes: 240, devices: [{ id: "old", pairedAt: NOW - 5 * HOUR }, { id: "a", pairedAt: NOW - HOUR }, { id: "b", pairedAt: NOW }] };
  it("leaves out one whose time is over, though the host still lists it", () => {
    const live = livePhones(p, NOW);
    expect(live.devices.map((d) => d.id)).toEqual(["a", "b"]);
    expect([phonesEnd(live), phonesEnd(live, true)]).toEqual([NOW + 3 * HOUR, NOW + 4 * HOUR]);
    expect(livePhones(live, NOW)).toBe(live);
    expect(livePhones(p, NOW + 4 * HOUR).devices).toEqual([]);
  });
  it("keeps every phone of a host that does not say how long they last", () => {
    const older = { devices: [{ id: "a", pairedAt: 1 }] };
    expect(livePhones(older, NOW)).toBe(older);
    expect(phonesEnd(older)).toBeNull();
    expect(phoneEnds({}, { deviceTtlMinutes: 240 })).toBeNull();
    expect(livePhones(null, NOW)).toBeNull();
    expect(phonesEnd(null)).toBeNull();
  });
  it("says tomorrow when it is", () => {
    expect(untilWords(NOW + HOUR, NOW)).not.toContain("tomorrow");
    expect(untilWords(NOW + 20 * HOUR, NOW)).toMatch(/^tomorrow at \S/);
  });
});
