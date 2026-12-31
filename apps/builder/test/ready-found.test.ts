// @vitest-environment happy-dom
// Pressed in Mini's search, a record is on the page that opens: also one that is over, or far down its list.
import { describe, expect, it } from "vitest";
import branches from "../src/core/ready/pages/branches";
import daily from "../src/core/ready/pages/daily";
import frontdesk from "../src/core/ready/pages/frontdesk";
import { day } from "./readyDesk";
import { use } from "./readyHands";

const kept = (table: string, id: string, fields: object, days = -40) => { const at = Date.now() + days * 86_400_000; return { [`tb:${table}:${id}`]: { id, createdAt: at, updatedAt: at, ...fields } }; };

describe("pressed in Mini's search", () => {
  it("Front desk: a message that was dealt with weeks ago can be read and opened again", { timeout: 60_000 }, async () => {
    await use(frontdesk, async (by) => {
      await by.press("Messages");
      expect(by.text("#past")).not.toContain("Blue scarf");
      await by.open("notes", "n9");
      expect(by.text("#past")).toContain("Blue scarf");
      await by.press("Done: Blue scarf");
      expect(by.kept.notes?.get("n9")?.done).toBe(false);
    }, kept("notes", "n9", { what: "Blue scarf", who: "", done: true }));
  });
  it("Front desk: a daily job that is for another day", { timeout: 60_000 }, async () => {
    const other = new Date(`${day(2)}T12:00`).toLocaleDateString("en", { weekday: "long" });
    await use(frontdesk, async (by) => {
      await by.open("jobs", "j9");
      expect(by.text("#parts") + by.every("dialog input").map((el) => el.value).join()).toContain("Water the plants");
    }, kept("jobs", "j9", { job: "Water the plants", part: "Opening", days: other }));
  });
  it("Daily numbers: a day of months ago", { timeout: 60_000 }, async () => {
    const days = Object.assign({}, ...Array.from({ length: 60 }, (_, i) => kept("days", `d${i}`, { branch: "b9", day: day(-i), card: 1000 + i, cash: null, sales: null })));
    await use(daily, async (by) => {
      await by.open("days", "d50");
      expect(by.text("#days")).toContain((1050).toLocaleString());
    }, { ...kept("branches", "b9", { name: "Old town" }, -90), ...days });
  });
  it("Branch stock: an entry with hundreds after it", { timeout: 60_000 }, async () => {
    const moves = Object.assign({}, ...Array.from({ length: 80 }, (_, i) => kept("moves", `m${i}`, { line: "", what: "Came in", item: "i9", branch: "b9", amount: 300 + i, on: `${day(-9)}T09:00` }, -30 + i / 100)));
    await use(branches, async (by) => {
      await by.open("moves", "m2");
      expect(by.text("#past")).toContain("302 Tea");
    }, { ...kept("branches", "b9", { name: "Old town" }), ...kept("items", "i9", { item: "Tea" }), ...moves });
  });
});
