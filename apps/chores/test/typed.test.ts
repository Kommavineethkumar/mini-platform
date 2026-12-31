import { describe, expect, it } from "vitest";
import { newChore } from "../src/core";
import { IDEAS } from "../src/ideas";
import { lastChoices, readLine, readPast, saysOf } from "../src/typed";

/** A Thursday. */
const TODAY = "2026-12-24";
const read = (line: string) => readLine(line, TODAY);

describe("a chore from one line", () => {
  it.each([
    ["Water the plants every 3 days", "Water the plants", "3 day"],
    ["water the plants every three days, last done monday", "Water the plants", "3 day", "2026-12-21"],
    ["Clean the oven", "Clean the oven", "every 3 months"],
    ["Sharpen the knives", "Sharpen the knives", "1 month"],
    ["Take the bins out every Tuesday", "Take the bins out", "1 week on Tuesday"],
    ["Recycling every other friday", "Recycling", "2 week on Friday"],
    ["Recycling every 2 weeks on Friday", "Recycling", "2 week on Friday"],
    ["Vacuum weekly on Sat", "Vacuum", "1 week on Saturday"],
    ["Vacuum on Saturdays, last done yesterday", "Vacuum", "1 week on Saturday", "2026-12-23"],
    ["Pay the cleaner every month on the 1st", "Pay the cleaner", "1 month on the 1st"],
    ["Pay the cleaner on the last day of every month", "Pay the cleaner", "1 month on the last day"],
    ["Read the meter every 3 months on 15", "Read the meter", "3 month on the 15th"],
    ["Bake every month on Monday", "Bake every month on Monday", "1 month"],
    ["Wind the clock every other day", "Wind the clock", "2 day"],
    ["Dust the shelves weekly - done yesterday", "Dust the shelves", "1 week", "2026-12-23"],
    ["Rotate the tyres twice a year, last done 3 months ago", "Rotate the tyres", "6 month", "2026-09-24"],
    ["Pay the rent every 31st", "Pay the rent", "1 month on the last day"],
    ["Pay the rent every 1st, last done 1 Dec", "Pay the rent", "1 month on the 1st", "2026-12-01"],
    ["Laundry every weekend", "Laundry", "1 week on Saturday"],
    ["Laundry 2x a week", "Laundry", "4 day"],
    ["Recycling every 2nd Friday", "Recycling", "2 week on Friday"],
    ["Recycling biweekly", "Recycling", "2 week"],
    ["Polish the silver twice a month", "Polish the silver", "2 week"],
    ["Pay the window cleaner 4 times a year", "Pay the window cleaner", "3 month"],
    ["Prune the roses yearly, last done 2 Nov", "Prune the roses", "1 year", "2026-11-02"],
  ])("reads %s", (line, name, rhythm, lastDone?: string) => {
    expect(read(line)).toMatchObject({ name, rhythm, ...(lastDone ? { lastDone } : {}) });
    expect(newChore("c", read(line) ?? {}, TODAY).name).toBe(name);
  });
  it("leaves what it cannot read in the name, and makes nothing of an empty line", () => {
    expect(read("Get the parcel done before noon")).toEqual({ name: "Get the parcel done before noon", rhythm: "1 month" });
    expect(read("  ")).toBeNull();
  });
  it("brings the place and the months of a chore from the ideas", () => {
    expect(read("mow the lawn")).toEqual({ name: "Mow the lawn", rhythm: "every 2 weeks", place: "Garden", months: [4, 5, 6, 7, 8, 9, 10] });
    for (const i of IDEAS.flatMap((g) => g.ideas)) expect(read(`${i.name} ${i.rhythm}`)?.place).toBe(i.place);
  });
  it.each([["today", TODAY], ["thursday", "2026-12-17"], ["last week", "2026-12-17"], ["a month ago", "2026-11-24"], ["May 12", "2026-05-12"], ["30 Dec", "2025-12-30"], ["2026-12-01", "2026-12-01"], ["30 Feb", undefined], ["29 Feb", "2024-02-29"], ["feb 29th", "2024-02-29"], ["29 Feb 2025", undefined], ["2027-01-01", undefined], ["soon", undefined]])("reads the day of %s", (said, day) => { expect(readPast(said, TODAY)).toBe(day); });
  it("says what the list will say, and offers days that fit how often", () => {
    expect(saysOf(read("Water the plants every 3 days, last done Monday") ?? { name: "", rhythm: "" }, TODAY)).toBe("Every 3 days · last done 21 Dec · due today");
    expect(saysOf(read("Water the plants every 3 days") ?? { name: "", rhythm: "" }, TODAY)).toBe("Every 3 days");
    expect(saysOf(read("Bins out every Monday") ?? { name: "", rhythm: "" }, TODAY)).toBe("Every Monday · due in 4 days");
    expect(saysOf({ name: "x", rhythm: "900 day" }, TODAY)).toBe("");
    expect(lastChoices(read("Water the plants every 3 days") ?? { name: "", rhythm: "" }, TODAY).map((c) => c.label)).toEqual(["Today", "Yesterday", "A week ago"]);
    expect(lastChoices(read("Clean the oven") ?? { name: "", rhythm: "" }, TODAY).map((c) => c.day)).toEqual([TODAY, "2026-12-17", "2026-11-24"]);
  });
});
