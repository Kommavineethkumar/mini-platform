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

  it("reads the hour where a line says it, before what it is", () => {
    expect(read("tomorrow at 8 swim")).toMatchObject({ what: "Swim", next: [at(12, 27, 8)] });
    expect(read("in 2 days at 8 swim")).toMatchObject({ what: "Swim", next: [at(12, 28, 8)] });
    expect(read("every weekend at 10 long run")).toMatchObject({ what: "Long run", input: { daily: "10:00", days: [0, 6] } });
    expect(read("tomorrow at 8pm swim")).toMatchObject({ what: "Swim", next: [at(12, 27, 20)] });
    expect(read("meet at 8 oaks tomorrow").what).toBe("Meet at 8 oaks");
  });

  it("every few days keeps the time of day that was said", () => {
    expect(read("water plants every 3 days at 9am")).toMatchObject({ what: "Water plants", when: "Every 3 days at 9:00 AM", input: { every: "3d", starts: new Date(at(12, 27, 9)).toISOString() }, next: [at(12, 27, 9), at(12, 30, 9), at(1, 2, 9, 0, 2027)] });
    expect(read("pills every other day at 8pm until done")).toMatchObject({ what: "Pills", keep: true, input: { every: "2d", starts: new Date(at(12, 26, 20)).toISOString(), keep: true } });
    expect(read("drinks every other friday at 5pm")).toMatchObject({ what: "Drinks", when: "Every 2 weeks on Friday at 5:00 PM" });
  });

  it("several days in a row are every one of them", () => {
    expect(read("gym mon, wed, fri at 6pm")).toMatchObject({ what: "Gym", input: { daily: "18:00", days: [1, 3, 5] } });
    expect(read("gym on mon and thu at 6pm")).toMatchObject({ what: "Gym", input: { days: [1, 4] } });
    expect(read("call sam and mon at 5pm").what).toBe("Call sam");
  });

  it("several times of the day are one reminder each", () => {
    expect(read("pills every day at 8am, 2pm and 8pm")).toMatchObject({ what: "Pills", when: "Every day at 8:00 AM, 2:00 PM and 8:00 PM", input: { daily: "08:00" }, more: [{ daily: "14:00" }, { daily: "20:00" }], next: [at(12, 26, 20), at(12, 27, 8), at(12, 27, 14)] });
    expect(read("pills every morning and evening").more).toHaveLength(1);
    expect(read("call mum at 9am and 5pm")).toMatchObject({ next: [at(12, 26, 17), at(12, 27, 9)] });
    expect(read("call at 8 and 10pm").next).toEqual([at(12, 26, 20), at(12, 26, 22)]);
    // A number of things is not a time.
    expect(read("buy at 8 and 2 eggs tomorrow").more).toBeUndefined();
    expect(read("call ann and bob at 5pm").more).toBeUndefined();
  });

  it("a repeat that Mini does not have is never read as another one", () => {
    for (const line of ["change filter every 3 months at 9", "rent on the last friday of every month", "report quarterly at 9am", "call mum every first monday at 9", "drinks second friday of the month at 5pm"])
      expect(understand(line, NOW, "mdy"), line).toMatchObject({ ask: true, cannot: true });
    expect(read("backup every last day of the month").input).toMatchObject({ repeats: "month", day: 31 });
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
