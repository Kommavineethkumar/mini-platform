// @vitest-environment happy-dom
// The ready-made apps for one person, used on days that go otherwise than planned (readyHands.ts).
import { afterEach, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import type { AppDraft } from "../src/core/types";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { composePage } from "../src/core/ready/made";
import meeting from "../src/core/ready/pages/meeting";
import mood from "../src/core/ready/pages/mood";
import notices from "../src/core/ready/pages/notices";
import oncall from "../src/core/ready/pages/oncall";
import palette from "../src/core/ready/pages/palette";
import price from "../src/core/ready/pages/price";
import quiz from "../src/core/ready/pages/quiz";
import retro from "../src/core/ready/pages/retro";
import room from "../src/core/ready/pages/room";
import samples from "../src/core/ready/pages/samples";
import score from "../src/core/ready/pages/score";
import shifts from "../src/core/ready/pages/shifts";
import sitelog from "../src/core/ready/pages/sitelog";
import starters from "../src/core/ready/pages/starters";
import sums from "../src/core/ready/pages/sums";
import till from "../src/core/ready/pages/till";
import wheel from "../src/core/ready/pages/wheel";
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
    expect(by.saved("widget")).toMatchObject({ label: "Taken on December 31", value: "$4.00", caption: "1 sale" });
  }, { "app:products": [{ id: "p", name: "Tea", price: 4, c: 1, stock: null }], "app:sales": [] });
});
it("Sums practice and Workout timer: so do theirs", async () => {
  on("2026-12-31T16:00:00");
  await use(sums, async (by) => {
    for (let i = 0; i < 10; i++) { const [a, b] = by.text("#paper .sum span:not(.sign):not(.box)") ? /(\d+) times (\d+)/.exec(by.every("#paper")[0]?.getAttribute("aria-label") ?? "")?.slice(1).map(Number) ?? [] : []; for (const n of String((a ?? 0) * (b ?? 0))) by.every(`#pad [data-key="${n}"]`)[0]?.click(); by.every("#pad-go")[0]?.click(); }
    expect(by.saved("widget")).toMatchObject({ value: "2 rounds", caption: "on December 31" });
  }, { "app:rounds": [{ id: "r", at: +new Date("2026-12-31T10:00:00"), what: "Table of 2", right: 9, of: 10, missed: [], ms: null }], "app:round": { plan: { mode: "tables", tables: [2] }, what: "Table of 2", at: 0, told: null, ms: 0, qs: Array.from({ length: 10 }, (_, i) => ({ a: i + 1, b: 2, op: "\u00d7" })) } });
  await use(workout, async (by) => {
    await by.press("Remove Legs, Today");
    expect(by.saved("widget")).toMatchObject({ label: "Exercise, 7 days to December 31", value: "5 min" });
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
    expect((by.saved("widget") as { items: object[] }).items).toEqual([{ title: "Thank them", subtitle: "Ana, by Fri, Jan 1" }, { title: "Buy cups", subtitle: "" }]);
  }, { "app:sessions": [{ id: "s", name: "Party", date: "2026-12-30", columns: [{ id: "c1", name: "Good" }], notes: [], actions: [{ id: "a", text: "Thank them", who: "Ana", due: "2027-01-01", done: false }] }] });
});
const ROOM = { id: "r", name: "Kitchen", w: 400, h: 300, on: "a", openings: [], layouts: [{ id: "a", name: "First", items: ["x", "y"].map((id) => ({ id, kind: "own", name: `Box ${id}`, w: 100, d: 60, x: 0, y: 0, turn: 0 })) }] };
it("Room planner: a unit that is written with a length counts, whichever one the plan is in", () => use(room, async (by) => {
  for (const [unit, w, h, is] of [["m", "12 ft 6 in", "3.5", [381, 350]], ["ft", "3.5 m", "10'", [350, 305]], ["m", "4,2", "310 cm", [420, 310]], ["ft", "11", "118 in", [335, 300]]] as const) {
    await by.press("Edit room");
    by.type("#f-unit", unit);
    by.type("#f-w", w);
    by.type("#f-h", h);
    await by.send("#editor form");
    expect(by.saved("rooms")).toMatchObject([{ w: is[0], h: is[1] }]);
  }
}, { "app:rooms": [ROOM], "app:unit": "m" }));
it("Room planner: what is said to overlap can be pressed in another layout too, where the same pieces overlap", () => use(room, async (by) => {
  by.every("#notes button")[0]?.click();
  expect(by.text("#chosen-is")).toBe("Box x");
  await by.press("Try another layout");
  expect(by.text("#chosen-is")).toBe("");
  by.every("#notes button")[0]?.click();
  expect(by.text("#chosen-is")).toBe("Box x");
}, { "app:rooms": [ROOM] }));
it("Notices: one that is over can be corrected", async () => {
  on("2026-12-31T10:00:00");
  await use(notices, async (by) => {
    const old = by.kept.notices!.add({ title: "Partty", until: "2026-12-20", round: 1 });
    await by.open("notices", old.id);
    await by.press("Change Partty");
    await by.fill({ title: "Party" });
    expect(by.kept.notices!.get(old.id)).toMatchObject({ title: "Party", until: "2026-12-20" });
  });
});
// "1,200 germs per ml" was read as 1.2, and stood as normal beside "up to 100".
it("Lab samples: a value of a thousand and more is held against what is normal, however it is written", () => use(samples, async (by) => {
  const s = by.kept.samples!.add({ code: "W-1", what: "Tap water", came: "2026-12-31" }), says: string[] = [];
  const t = by.kept.tests!.add({ name: "Germs", sample: s.id, high: 100 });
  for (const value of ["1,200", "1 200", "> 2,400", "1,200.5", "99.5", "7,2", "<0.5", "none seen"]) {
    const r = by.kept.results!.add({ line: value, test: t.id, value, by: "Ana" });
    await by.open("samples", s.id);
    says.push(/Above 100/.test(by.text("#tests")) ? "above" : "fine");
    by.kept.results!.remove(r.id);
  }
  expect(says).toEqual(["above", "above", "above", "above", "fine", "fine", "fine", "fine"]);
}));
it("On call: \"I am on call now\" begins now, also before the app knows a name", async () => {
  on("2026-12-31T22:30:00");
  await use(oncall, async (by) => {
    by.kept.shifts!.add({ who: "Ana", start: "2027-01-04T08:00", end: "2027-01-04T16:00" });
    await drawn();
    await by.press("I am on call now");
    expect(by.every('[name="start"]')[0]?.value).toBe("2026-12-31T22:30");
    await by.fill({ who: "Tom" });
    expect(by.text("#duty h2")).toBe("Tom");
  }, { "app:me": "" });
});
it("Price calculator: a tax and a markup are said as they were typed", () => use(price, async (by) => {
  expect(by.text("#amount-more")).toBe("for one, with 8.875% tax");
  expect(by.text("#pct-words")).toContain("you add 33.33% to the cost");
}, { "app:products": [{ id: "p", name: "Mug", makes: 1, minutes: 0, rate: 0, mode: "markup", pct: 33.33, tax: 8.875, round: "none", batch: 1, off: 0, stuff: [{ name: "Clay", qty: 1, price: 3 }], others: [] }], "app:current": "p" }));
/** The page looks every minute whether a new day began. Here it looks at once. */
const hasty = <T extends { html: string }>(page: T): T => { const html = page.html.replaceAll("}, 60000);", "}, 10);"); expect(html).not.toBe(page.html); return { ...page, html }; };
it("A page that stays open overnight says the new day's words by itself, but not while somebody writes", async () => {
  on("2026-12-31T22:00:00");
  await use(hasty(starters), async (by) => {
    by.kept.starters!.add({ name: "Ana Costa", start: "2027-01-01" });
    await drawn();
    expect(by.text("#one-day")).toBe("Starts tomorrow");
    await by.press("Change");
    vi.setSystemTime(new Date("2027-01-01T07:00:00"));
    await drawn();
    expect(by.text("#one-day")).toBe("Starts tomorrow");
    by.every("#editor-cancel")[0]?.click();
    // A browser gives the keyboard back to the button that opened the form.
    (by.win.document.activeElement as unknown as HTMLElement).blur();
    await drawn();
    await drawn();
    expect(by.text("#one-day")).toBe("First day today");
  });
});
it("Site diary: quarter hours are not rounded away", async () => {
  on("2026-12-30T10:00:00");
  await use(sitelog, async (by) => {
    const s = by.kept.sites!.add({ site: "Mill Lane" });
    for (const crew of ["Roofers", "Joiners"]) by.kept.entries!.add({ site: s.id, day: "2026-12-29", crew, people: 3, hours: 7.25 });
    await drawn();
    by.every('[data-view="hours"]')[0]?.click();
    await drawn();
    expect(by.every("#sheet .sum").map((el) => el.textContent)).toEqual(["21.75", "21.75", "43.5"]);
  });
});
it("Till: what was sold in another window stays when this one sells, and so does the slip that is open here", async () => {
  await use(till, async (by) => {
    by.every(".good")[0]?.click();
    const there = { id: "s", at: Date.now(), lines: [{ pid: "p", name: "Tea", price: 4, qty: 2, c: 1 }], off: 0, total: 8, pay: "card", given: null };
    await by.elsewhere("products", [{ id: "p", name: "Tea", price: 4, c: 1, stock: 3 }]);
    await by.elsewhere("sales", [there]);
    expect(by.text("#headline")).toContain("$8.00 taken today");
    expect(by.text("#total")).toBe("$4.00");
    await by.send("#slip");
    expect(by.saved("sales")).toMatchObject([{ id: "s" }, { total: 4 }]);
    expect(by.saved("products")).toMatchObject([{ stock: 2 }]);
  }, { "app:products": [{ id: "p", name: "Tea", price: 4, c: 1, stock: 5 }], "app:sales": [] });
  // Mini says what another window kept only to an app that asks for it.
  const told = (page: typeof till | typeof room) => { const { html, header } = composePage(page); return /"watch":true/.test(unzipStored(installPackage(withApp(draftOf("focus"), { html, header, turns: [], head: -1, snapshots: {} } as AppDraft)))["ui/index.html"] ?? ""); };
  expect([told(till), told(room)]).toEqual([true, false]);
});
it("Workout timer and Mood calendar: what another window kept stays when this one keeps something", async () => {
  on("2026-12-31T16:00:00");
  await use(workout, async (by) => {
    await by.elsewhere("sessions", [{ id: "b", name: "Arms", at: Date.now(), sec: 300, whole: true }]);
    expect(by.text("#past")).toContain("Arms");
    by.every('[data-view="timer"]')[0]?.click();
    by.every("#go")[0]?.click();
    vi.setSystemTime(new Date("2026-12-31T16:20:00"));
    for (let i = 0; i < 30 && (by.saved("sessions") as object[]).length < 2; i++) await drawn();
    expect(by.saved("sessions")).toMatchObject([{ name: "Short", sec: 25 }, { name: "Arms" }]);
  }, { "app:view": "history", "app:routines": [{ id: "r", name: "Short", rounds: 1, warm: 0, between: 0, cool: 0, moves: [{ name: "Run", work: 20, rest: 0 }] }], "app:sessions": [] });
  await use(mood, async (by) => {
    await by.elsewhere("days", { "2026-12-30": { mood: 1, note: "Rain", tags: [] } });
    await by.press("Good");
    expect(by.saved("days")).toMatchObject({ "2026-12-30": { note: "Rain" }, "2026-12-31": { mood: 3 } });
  });
});
it.each<[string, Parameters<typeof use>[0], string, Record<string, unknown>, (by: Parameters<Parameters<typeof use>[1]>[0]) => Promise<void>, Record<string, unknown>?]>([
  ["Meeting timer", meeting, "agendas", { id: "there", name: "There", people: 0, rate: 0, items: [{ title: "One", min: 5 }] }, async (by) => { by.every("#edit")[0]?.click(); by.type("#f-name", "Here"); await by.send("#form"); }, { "app:agendas": [{ id: "here", name: "Mine", people: 0, rate: 0, items: [{ title: "One", min: 5 }] }], "app:chosen": "here" }],
  ["Wheel", wheel, "lists", { id: "there", name: "There", once: false, had: [], items: [{ id: "1", text: "One" }, { id: "2", text: "Two" }] }, async (by) => { by.type("#add-text", "Here"); await by.send("#add"); }, { "app:lists": [{ id: "here", name: "Mine", once: false, had: [], items: [] }], "app:chosen": "here" }],
  ["Colour palettes", palette, "saved", { id: "there", name: "There", colours: ["#111111", "#333333", "#555555", "#777777", "#999999"].map((hex) => ({ hex, l: 0.5, c: 0, h: 0 })) }, async (by) => { by.every("#keep")[0]?.click(); }],
  ["Score keeper", score, "games", { id: "there", name: "There", players: [{ id: "x", name: "Xi", c: 1 }, { id: "y", name: "Yu", c: 2 }], low: false, target: null, rounds: [{ id: "q", points: { x: 1, y: 2 } }], start: 1, ended: 2, by: "hand" }, async (by) => { by.type("#people input", "Ana"); await by.send("#setup"); }],
  ["Quiz maker", quiz, "quizzes", { id: "there", name: "There", about: "", used: 1, questions: [] }, async (by) => { by.every("#new")[0]?.click(); by.type("#quiz-name", "Here"); }],
  ["Price calculator", price, "products", { id: "there", name: "There", makes: 1, minutes: 0, rate: 0, mode: "markup", pct: 50, tax: 0, round: "none", batch: 1, off: 0, stuff: [{ name: "Wax", qty: 1, price: 2 }], others: [] }, async (by) => { by.type("#name", "Here"); }, { "app:products": [{ id: "here", name: "Mug", makes: 1, minutes: 0, rate: 0, mode: "markup", pct: 50, tax: 0, round: "none", batch: 1, off: 0, stuff: [{ name: "Clay", qty: 1, price: 2 }], others: [] }], "app:current": "here" }],
  ["Look back", retro, "sessions", { id: "there", name: "There", date: "2026-01-01", columns: [{ id: "c1", name: "Good" }], notes: [], actions: [] }, async (by) => { by.type("#agree-text", "Here"); await by.send("#agree"); }, { "app:sessions": [{ id: "here", name: "Here", date: "2026-12-30", columns: [{ id: "c1", name: "Good" }], notes: [], actions: [] }] }],
])("%s: what another window kept stays when this one keeps something", (_name, page, key, there, act, seed) => use(page, async (by) => {
  const had = ((by.saved(key) as object[] | null) ?? []);
  await by.elsewhere(key, [...had, there]);
  await act(by);
  await drawn();
  const now = by.saved(key) as { id: string }[];
  expect(now).toContainEqual(there);
  expect(now).not.toEqual([...had, there]);
}, seed));
it("Till: a sale reads the day of each sale a few times, however many days there are", async () => {
  const many = Array.from({ length: 2000 }, (_, i) => ({ id: `s${i}`, at: Date.now() - Math.floor(i / 10) * 86400000, lines: [{ pid: "p", name: "Tea", price: 4, qty: 1, c: 1 }], off: 0, total: 4, pay: "cash", given: null }));
  await use(till, async (by) => {
    by.every(".good")[0]?.click();
    const month = vi.spyOn(Date.prototype, "getMonth");
    await by.send("#slip");
    const read = month.mock.calls.length;
    month.mockRestore();
    expect(by.saved("sales")).toHaveLength(2001);
    expect(read).toBeLessThan(20_000);
    by.every('[data-view="takings"]')[0]?.click();
    expect(by.text("#day-name")).toBe("Today");
    expect(by.text("#day-total")).toContain("11 sales");
    expect(by.every("#days li")).toHaveLength(200);
  }, { "app:products": [{ id: "p", name: "Tea", price: 4, c: 1, stock: null }], "app:sales": many });
});
