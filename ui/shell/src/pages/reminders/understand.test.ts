// What the Reminders page understands of everyday words, and the times it shows before saving.
import { describe, expect, it } from "vitest";
import { nextTimes, plainer, understand, type Understood } from "./understand";

// A Saturday afternoon.
const NOW = new Date(2026, 11, 26, 14, 0).getTime(), at = (mo: number, d: number, h: number, mi = 0, y = 2026) => new Date(y, mo - 1, d, h, mi).getTime();
const read = (s: string) => understand(s, NOW, "mdy") as Understood;

describe("everyday words", () => {
  it("says the turns of phrase the way the reader knows them", () => {
    expect(plainer("review every other day").line).toBe("review every 2 days");
    expect(plainer("stretch hourly").line).toBe("stretch every hour");
    expect(plainer("standup weekdays 9am").line).toBe("standup every weekday 9am");
    expect(plainer("standup every weekday 9am").line).toBe("standup every weekday 9am");
    expect(plainer("report each month").line).toBe("report every month");
    expect(plainer("bins fortnightly on tue")).toEqual({ line: "bins", keep: false, weeks: { n: 2, day: 2 } });
    expect(plainer("take pills at 9 until done")).toEqual({ line: "take pills at 9", keep: true });
    expect(plainer("call mum at 5 and keep reminding me until I've done it")).toEqual({ line: "call mum at 5", keep: true });
  });

  it("reads one time, with the one moment it comes at", () => {
    expect(read("pay rent tomorrow 5pm")).toMatchObject({ what: "Pay rent", repeats: false, keep: false, next: [at(12, 27, 17)] });
    expect(read("tea in 20 minutes").next).toEqual([NOW + 20 * 60_000]);
  });

  it("reads repeats, with the next three times", () => {
    expect(read("call mum every weekday at 9")).toMatchObject({ what: "Call mum", when: "Every weekday at 9:00 AM", repeats: true, next: [at(12, 28, 9), at(12, 29, 9), at(12, 30, 9)] });
    expect(read("standup weekdays 9am").input).toMatchObject({ daily: "09:00", days: [1, 2, 3, 4, 5] });
    expect(read("review every other day").input).toMatchObject({ every: "2d" });
    expect(read("stretch hourly")).toMatchObject({ input: { every: "1h" }, next: [NOW + 3_600_000, NOW + 7_200_000, NOW + 10_800_000] });
    expect(read("send report last day of each month").next).toEqual([at(12, 31, 9), at(1, 31, 9, 0, 2027), at(2, 28, 9, 0, 2027)]);
  });

  it("every two weeks starts on the day that was said", () => {
    const r = read("water plants every 2 weeks on Monday");
    expect(r).toMatchObject({ what: "Water plants", when: "Every 2 weeks on Monday at 9:00 AM", repeats: true, input: { text: "Water plants", every: "14d", starts: new Date(at(12, 28, 9)).toISOString() } });
    expect(r.next).toEqual([at(12, 28, 9), at(1, 11, 9, 0, 2027), at(1, 25, 9, 0, 2027)]);
    expect(read("bins every other week").input).toMatchObject({ every: "14d" });
    // One week is a plain weekly one.
    expect(read("gym every 1 weeks on friday").input).toMatchObject({ daily: "09:00", days: [5] });
  });

  it("keeps reminding when the words ask for it, but never a timer or a habit", () => {
    expect(read("take pills every day at 8 until done")).toMatchObject({ keep: true, input: { daily: "08:00", keep: true } });
    expect(read("drink water every 2 hours until done").keep).toBe(false);
  });

  it("with no time it asks, and with nothing it says nothing", () => {
    expect(understand("call mum", NOW, "mdy")).toEqual({ ask: true, what: "Call mum", keep: false });
    expect(understand(" ", NOW, "mdy")).toBeNull();
  });

  it("counts the next times of what is set", () => {
    expect(nextTimes({ daily: "07:00", days: [1, 4] }, NOW)).toEqual([at(12, 28, 7), at(12, 31, 7), at(1, 4, 7, 0, 2027)]);
    expect(nextTimes({ every: "3d" }, NOW, 2)).toEqual([at(12, 29, 14), at(1, 1, 14, 0, 2027)]);
    expect(nextTimes({}, NOW)).toEqual([]);
  });
});
