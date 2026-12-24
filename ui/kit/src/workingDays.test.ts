// What the apps make of the person's own working hours.
import { describe, expect, it } from "vitest";
import { readWorkingDays } from "./workingDays";

const day = (d: string, ...hours: [string, string][]) => ({ day: d, off: hours.length === 0, hours: hours.map(([start, end]) => ({ start: `${d}T${start}`, end: end.includes("T") ? end : `${d}T${end}` })) });
const answer = { own: true, days: [day("2026-06-03", ["10:00", "13:00"], ["14:00", "19:00"]), day("2026-06-04"), day("2026-06-05", ["16:00", "2026-06-06T00:00"])] };

describe("readWorkingDays", () => {
  it("reads the stretches of each day, a day off, and an end at midnight", () => {
    expect([...readWorkingDays(answer)]).toEqual([
      ["2026-06-03", { off: false, parts: [{ from: 600, to: 780 }, { from: 840, to: 1140 }] }],
      ["2026-06-04", { off: true, parts: [] }],
      ["2026-06-05", { off: false, parts: [{ from: 960, to: 1440 }] }],
    ]);
  });
  it("knows nothing from the common hours, from no answer, or from what is not one", () => {
    for (const v of [{ ...answer, own: false }, { days: answer.days }, null, undefined, "x", [], { own: true }, { own: true, days: "x" }, { own: true, days: [null, { day: "x", hours: [] }, { day: "2026-06-03", off: false, hours: [{ start: "2026-06-03T19:00", end: "2026-06-03T10:00" }, { start: 5, end: 6 }] }] }]) expect(readWorkingDays(v).size).toBe(0);
  });
});
