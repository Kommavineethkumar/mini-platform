// Times of day on Recipes' screens follow the person's clock; what agents and files read stays "17:00".
import { afterEach, expect, it } from "vitest";
import { describeSchedule, formatWhen } from "../src/core";
import { inWords, scheduleWords } from "../src/routineWords";
import { saidAt, sayTimesWith } from "../src/saidClock";
import { clockTime } from "../src/week";

const twelve = (at: string) => new Date(`2026-01-01T${at}:00`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/, " ");
afterEach(() => sayTimesWith((at) => at));
const friday = { kind: "days", at: "17:00", days: [5] } as never;
const now = Date.UTC(2026, 11, 24, 9), later = Date.UTC(2026, 11, 26, 17);
const all = () => [scheduleWords(friday), describeSchedule(friday), formatWhen(later, 0, now), inWords(later, 0, now), clockTime({ tz: 0 }, later)];

it("says a time as it is kept, until a screen says how", () => {
  expect(all()).toEqual(["Every Friday at 17:00", "Fridays 17:00", "Sat 17:00", "Saturday 17:00", "17:00"]);
});
it("says it as the person's clock does on a screen", () => {
  sayTimesWith(twelve);
  expect(all()).toEqual(["Every Friday at 5:00 PM", "Fridays 5:00 PM", "Sat 5:00 PM", "Saturday 5:00 PM", "5:00 PM"]);
  expect(saidAt("not set")).toBe("not set");
});
