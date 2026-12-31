// @vitest-environment happy-dom
// The ready-made apps for one person, used on days that go otherwise than planned (readyHands.ts).
import { afterEach, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import type { AppDraft } from "../src/core/types";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { composePage } from "../src/core/ready/made";
import price from "../src/core/ready/pages/price";
import retro from "../src/core/ready/pages/retro";
import sums from "../src/core/ready/pages/sums";
import till from "../src/core/ready/pages/till";
import workout from "../src/core/ready/pages/workout";
import { unzipStored } from "../src/core/zip";
import { drawn, use } from "./readyHands";

vi.setConfig({ testTimeout: 60_000 });
const on = (when: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(when) });
afterEach(() => { vi.useRealTimers(); });

// Home shows what was saved last, also on the days when the app is not opened: "Taken today" was yesterday's.
it("Till: the widget says which day was taken", async () => {
  on("2026-12-31T16:00:00");
  await use(till, async (by) => {
    by.every(".good")[0]?.click();
    await by.send("#slip");
    expect(by.stored("widget")).toMatchObject({ label: "Taken on December 31", value: "$4.00", caption: "1 sale" });
    // Another day, before the first sale of it.
    vi.setSystemTime(new Date("2027-01-01T09:00:00"));
    by.every(".good")[0]?.click();
    await drawn();
    expect(by.stored("widget")).toMatchObject({ label: "Taken on December 31", value: "$4.00" });
  }, { "app:products": [{ id: "p", name: "Tea", price: 4, c: 1, stock: null }], "app:sales": [] });
});
it("Sums practice and Workout timer: so do theirs", async () => {
  on("2026-12-31T16:00:00");
  await use(sums, async (by) => {
    for (let i = 0; i < 10; i++) { const [a, b] = by.text("#paper .sum span:not(.sign):not(.box)") ? /(\d+) times (\d+)/.exec(by.every("#paper")[0]?.getAttribute("aria-label") ?? "")?.slice(1).map(Number) ?? [] : []; for (const n of String((a ?? 0) * (b ?? 0))) by.every(`#pad [data-key="${n}"]`)[0]?.click(); by.every("#pad-go")[0]?.click(); }
    expect(by.stored("widget")).toMatchObject({ value: "2 rounds", caption: "on December 31" });
  }, { "app:rounds": [{ id: "r", at: +new Date("2026-12-31T10:00:00"), what: "Table of 2", right: 9, of: 10, missed: [], ms: null }], "app:round": { plan: { mode: "tables", tables: [2] }, what: "Table of 2", at: 0, told: null, ms: 0, qs: Array.from({ length: 10 }, (_, i) => ({ a: i + 1, b: 2, op: "\u00d7" })) } });
  await use(workout, async (by) => {
    await by.press("Remove Legs, Today");
    expect(by.stored("widget")).toMatchObject({ label: "Exercise, 7 days to December 31", value: "5 min" });
  }, { "app:view": "history", "app:sessions": [{ id: "a", name: "Legs", at: +new Date("2026-12-31T10:00:00"), sec: 600, whole: true }, { id: "b", name: "Arms", at: +new Date("2026-12-30T10:00:00"), sec: 300, whole: true }] });
});
it("Look back: a day is a date in the text that is copied and on Home, which are read on other days too", async () => {
  on("2026-12-31T16:00:00");
  await use(retro, async (by) => {
    expect(by.text("#agreed")).toContain("tomorrow");
    by.every("#summary")[0]?.click();
    expect(by.every("#sum-text")[0]?.value).toContain("- Thank them, Ana, by Fri, Jan 1");
    by.every("#sum-text")[0]?.closest("dialog")?.close();
    by.type("#agree-text", "Buy cups");
    await by.send("#agree");
    expect((by.stored("widget") as { items: object[] }).items).toEqual([{ title: "Thank them", subtitle: "Ana, by Fri, Jan 1" }, { title: "Buy cups", subtitle: "" }]);
  }, { "app:sessions": [{ id: "s", name: "Party", date: "2026-12-30", columns: [{ id: "c1", name: "Good" }], notes: [], actions: [{ id: "a", text: "Thank them", who: "Ana", due: "2027-01-01", done: false }] }] });
});

it("Price calculator: where the comma stands before the parts of one, a field shows it, so the next change is not a thousand times as much", async () => {
  const say = Number.prototype.toLocaleString;
  vi.spyOn(Number.prototype, "toLocaleString").mockImplementation(function (this: number, ...how) { return say.call(this, "de-DE", how[1] as Intl.NumberFormatOptions); });
  try {
    await use(price, async (by) => {
      const qty = by.every('[aria-label="Amount of cost 1"]')[0]!;
      expect(qty.value).toBe("1,125");
      // One figure is changed, as somebody does who corrects it.
      by.type('[aria-label="Amount of cost 1"]', qty.value.replace(/5$/, "6"));
      expect((by.stored("products") as { stuff: { qty: number }[] }[])[0]?.stuff[0]?.qty).toBe(1.126);
    }, { "app:products": [{ id: "p", name: "Bread", makes: 1, minutes: 0, rate: 0, mode: "markup", pct: 50, tax: 0, round: "none", batch: 1, off: 0, stuff: [{ name: "Flour, kg", qty: 1.125, price: 2 }], others: [] }], "app:current": "p" });
  } finally { vi.restoreAllMocks(); }
});
