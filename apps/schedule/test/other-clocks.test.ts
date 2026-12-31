// Whose clock is known where "Find a time" offers times, what is night for them, and what a time is there (otherClocks.ts).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clockUnknown, nightsOf, otherClocks, saidThere } from "../src/otherClocks";
import { timesThatSuit } from "../src/findTime";
import type { Person } from "../src/model";
import type { Offer } from "../src/openHours";

const me: Person = { id: "u1", name: "Rico" }, asha: Person = { id: "u2", name: "Asha" }, ben: Person = { id: "u3", name: "Ben" };
const was = process.env.TZ;
beforeAll(() => { process.env.TZ = "Europe/London"; });
afterAll(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
const offer = (person: Person, zone: string, seq = 1, mine = false): Offer =>
  ({ id: `${person.id}${seq}`, key: "k", seq, pending: false, mine, person, words: "", value: { day: "2024-02-05", from: 600, to: 660, each: 30, zone, name: person.name } });
// Monday 5 February 2024, 07:00 in London.
const now = Date.UTC(2024, 1, 5, 7), midnight = Date.UTC(2024, 1, 5), HOUR = 3_600_000;

describe("other clocks", () => {
  it("knows somebody's clock from the hours they offer, the newest one, and leaves out one that reads the same", () => {
    const offers = [offer(ben, "Asia/Kolkata", 1), offer(ben, "America/New_York", 4), offer(asha, "Europe/Lisbon"), offer(me, "Asia/Tokyo", 9, true)];
    expect(otherClocks(offers, [me, asha, ben], me, "Europe/London", now)).toEqual([{ person: ben, zone: "America/New_York" }]);
    expect(clockUnknown(offers, [me, asha, ben], me)).toBe(false);
    expect(clockUnknown([], [me, asha], me)).toBe(true);
    expect(clockUnknown([], [me], me)).toBe(false);
  });
  it("offers times that are daytime for both", () => {
    const clocks = [{ person: ben, zone: "America/New_York" }];
    const slots = (nights: ReturnType<typeof nightsOf>) => timesThatSuit({ occurrences: [], nights, people: [me, ben], me, length: HOUR, fromDay: midnight, now }).map((s) => new Date(s.start).getUTCHours());
    expect(slots([])).toEqual([8, 12, 8, 12]);
    // 8 AM in New York is 1 PM in London.
    expect(slots(nightsOf(clocks, midnight, 28))).toEqual([13, 13, 13, 13]);
  });
  it("says a time on their clocks", () => {
    const clocks = [{ person: ben, zone: "America/New_York" }, { person: asha, zone: "Asia/Kolkata" }, { person: { id: "u4", name: "Kim" }, zone: "America/Toronto" }];
    expect(saidThere(Date.UTC(2024, 1, 5, 8), clocks, true)).toBe("3 AM for Ben and Kim, 1:30 PM for Asha");
    expect(saidThere(Date.UTC(2024, 1, 5, 8), clocks.slice(0, 1), false)).toBe("03:00 for Ben");
  });
});
