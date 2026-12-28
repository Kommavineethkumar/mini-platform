import { describe, expect, it } from "vitest";
import type { MadeField, MadeTable } from "@mini/sdk/madeRecords";
import { ruleWords, startsWith, twinOf, unfitting } from "./madeFits";

const f = (name: string, type: MadeField["type"], more: Partial<MadeField> = {}): MadeField => ({ name, words: name.replace(/([A-Z])/g, " $1").toLowerCase(), type, ...more });
const NOW = new Date(2027, 2, 9, 14, 30);

describe("what an app says fits", () => {
  const why = (field: MadeField, v: string, others: MadeField[] = [], rest: Record<string, string> = {}) => unfitting([field, ...others], { [field.name]: v, ...rest }, NOW)[field.name];
  it("holds a number to its limits, in the app's own words", () => {
    const rating = f("rating", "number", { rule: "1 to 5" });
    expect([why(rating, "6"), why(rating, "0"), why(rating, "5"), why(rating, "")]).toEqual(["The rating must be from 1 to 5.", "The rating must be from 1 to 5.", undefined, undefined]);
    expect(why(f("hours", "number", { rule: "more than 0" }), "0")).toBe("The hours must be more than 0.");
    expect(why(f("hours", "number", { rule: "0 or more" }), "-1")).toBe("The hours must be 0 or more.");
    expect(why(f("hours", "number", { rule: "at most 1,000" }), "1001")).toBe("The hours must be 1,000 or less.");
  });
  it("holds a day to today and to another field, and a text to its length", () => {
    const start = f("startDate", "date"), end = f("endDate", "date", { rule: "startDate or later" });
    expect(why(end, "2027-03-01", [start], { startDate: "2027-03-02" })).toBe("The end date cannot be before the start date.");
    expect(why(end, "2027-03-01", [start])).toBeUndefined();
    expect(ruleWords(end, [start, end])).toBe("start date or later");
    const due = f("due", "date", { rule: "today or later" });
    expect([why(due, "2027-03-08"), why(due, "2027-03-09")]).toEqual(["The due cannot be before today.", undefined]);
    const at = f("at", "datetime", { rule: "after now" });
    expect([why(at, "2027-03-09T14:00"), why(at, "2027-03-09T15:00")]).toEqual(["The at must be after now.", undefined]);
    expect(why(f("code", "text", { rule: "3 to 20 characters" }), "ab")).toBe("The code takes 3 to 20 characters. This has 2.");
  });
  it("lets a rule it cannot read hold nothing up, and does not show it", () => {
    for (const rule of ["a or b", "sometimes", "1 to nobody"]) { const x = f("n", "number", { rule }); expect(why(x, "3")).toBeUndefined(); expect(ruleWords(x, [x])).toBe(""); }
  });
});

describe("what a new record starts with, and what no two share", () => {
  it("reads days, choices, numbers and yes, and passes over what does not fit", () => {
    expect(startsWith([f("day", "date", { start: "today" }), f("back", "date", { start: "in 30 days" }), f("at", "datetime", { start: "now" }), f("stage", "choice", { options: ["New", "Planned"], start: "Planned" }), f("size", "choice", { options: ["S"], start: "XL" }), f("hours", "number", { start: "2" }), f("paid", "yesno", { start: "yes" }), f("sent", "yesno", { start: "no" }), f("odd", "date", { start: "soon" }), f("sum", "number", { start: "2", fixed: true })], NOW))
      .toEqual({ day: "2027-03-09", back: "2027-04-08", at: "2027-03-09T14:30", stage: "Planned", hours: "2", paid: "yes" });
  });
  it("finds the record that has the same, however it is written", () => {
    const code = f("code", "text", { unique: true }), t: MadeTable = { appId: "local.a", app: "A", table: "items", one: "item", many: "items", title: "name", list: "a.items.list.v1", fields: [f("name", "text"), code] };
    expect(twinOf(t, [code], { code: "ab-1" }, [{ name: "Lamp", code: " AB-1 " }])).toBe("There is already an item with the code “ab-1”: Lamp.");
    expect(twinOf(t, [code], { code: "" }, [{ name: "Lamp", code: "" }])).toBeNull();
    expect(twinOf(t, [code], { code: "ab-2" }, [null, { name: "Lamp", code: "ab-1" }])).toBeNull();
  });
});
