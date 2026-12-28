// How a record of a made app comes back once it is finished (sdk/types/recordRepeat.ts): the dates, what the next one starts with, and
// what becomes of it when the first was not finished after all.
import { describe, expect, it } from "vitest";
import { type RepeatField, REPEAT_OPTIONS, type RepeatPlan, readRepeatPlan, repeatPlanOf, repeatRules } from "@mini/types/recordRepeat";

const rules = repeatRules();
const on = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);
const FIELDS: RepeatField[] = [
  { name: "what", type: "text", required: true }, { name: "due", type: "date" }, { name: "status", type: "choice", options: ["Open", "Doing", "Done"] },
  { name: "who", type: "text" }, { name: "reading", type: "number" }, { name: "photo", type: "file" }, { name: "completedOn", type: "date" },
  { name: "repeats", type: "choice", options: [...REPEAT_OPTIONS], repeat: { date: "due", clear: ["reading"] } },
];
const names = FIELDS.map((f) => f.name);
const plan = (fields = FIELDS): RepeatPlan => {
  const p = repeatPlanOf(fields, fields.find((f) => f.repeat) as RepeatField, '"checks.repeats"');
  if (typeof p === "string") throw new Error(p);
  return p;
};
const wrong = (repeat: RepeatField["repeat"], fields = FIELDS.filter((f) => !f.repeat)) => repeatPlanOf(fields, { name: "repeats", type: "choice", repeat }, '"checks.repeats"');
const rec = (o: object = {}) => ({ id: "a", createdAt: 1, updatedAt: 1, what: "Boiler", due: "2027-01-04", status: "Open", who: "Priya", reading: 12, photo: { id: "f" }, completedOn: null, repeats: "Every week", ...o });
type R = ReturnType<typeof rec>;
const change = (from: R, o: object, rows: R[] = [], now = on(2027, 1, 4)) => rules.roll(plan(), names, from, { ...from, ...o }, (id) => rows.find((r) => r.id === id), now);

describe("the next date", () => {
  const next = (rule: string, date: string | null, now = on(2027, 1, 1), day?: number) => rules.nextDate(rule, date, now, day);
  it("moves on by what was picked, and keeps the time of day", () => {
    expect(REPEAT_OPTIONS.slice(1).map((o) => next(o, "2027-01-04")?.date)).toEqual(["2027-01-05", "2027-01-05", "2027-01-11", "2027-01-18", "2027-02-04", "2027-04-04", "2028-01-04"]);
    expect(next("Every day", "2027-02-28T09:30")?.date).toBe("2027-03-01T09:30");
    expect([next("Does not repeat", "2027-01-04"), next("constructor", "2027-01-04"), next("", null)]).toEqual([null, null, null]);
  });
  it("weekdays pass over the weekend", () => {
    expect(["2027-01-01", "2027-01-02", "2027-01-03"].map((d) => next("Every weekday", d)?.date)).toEqual(["2027-01-04", "2027-01-04", "2027-01-04"]);
  });
  it("is after today, on the same day of the week or month: what went by is not caught up on", () => {
    expect(next("Every week", "2027-01-04", on(2027, 2, 1))?.date).toBe("2027-02-08");
    expect(next("Every week", "2027-01-04", on(2027, 1, 31))?.date).toBe("2027-02-01");
    expect(next("Every 3 months", "2026-01-15", on(2027, 1, 15))?.date).toBe("2027-04-15");
    expect(next("Every year", "2020-02-29", on(2027, 1, 1))).toEqual({ date: "2027-02-28", day: 29 });
    // Finished early, the next one is still after the one it was for.
    expect(next("Every month", "2027-03-10", on(2027, 1, 1))?.date).toBe("2027-04-10");
  });
  it("comes back to the 31st after a shorter month, and goes by a day the person picked meanwhile", () => {
    const feb = next("Every month", "2027-01-31");
    expect(feb).toEqual({ date: "2027-02-28", day: 31 });
    expect(next("Every month", "2027-02-28", on(2027, 2, 28), 31)).toEqual({ date: "2027-03-31" });
    expect(next("Every month", "2027-02-20", on(2027, 2, 20), 31)).toEqual({ date: "2027-03-20" });
  });
  it("counts from today for a record without a date", () => {
    expect(next("Every week", null, on(2027, 1, 6))?.date).toBe("2027-01-13");
  });
});

describe("the plan of a table", () => {
  it("knows the date, what says finished, and what starts empty: what is named, files and the day it was finished", () => {
    expect(plan()).toEqual({ field: "repeats", date: "due", status: "status", done: ["Done"], open: "Open", clear: { reading: null, photo: null, completedOn: null } });
  });
  it("takes the only date there is, a tick for finished, and moves both ends of a span", () => {
    const p = plan([{ name: "from", type: "datetime" }, { name: "until", type: "datetime" }, { name: "done", type: "yesno" }, { name: "often", type: "choice", repeat: { date: "from", clear: [] } }]);
    expect(p).toMatchObject({ date: "from", span: "until", status: "done", done: [true], open: false });
    expect(rules.after(p, ["from", "until", "done", "often"], { id: "x", from: "2027-01-04T22:00", until: "2027-01-05T06:00", done: true, often: "Every day" }, on(2027, 1, 5))).toMatchObject({ id: "x_r2", from: "2027-01-06T22:00", until: "2027-01-07T06:00", done: false, often: "Every day" });
    expect(plan([{ name: "day", type: "date" }, { name: "done", type: "yesno" }, { name: "often", type: "choice", repeat: { clear: [] } }]).date).toBe("day");
  });
  it("says what is missing", () => {
    expect(wrong({ clear: [] })).toMatch(/must name the date/);
    expect(wrong({ date: "what", clear: [] })).toMatch(/not a date/);
    expect(wrong({ date: "due", clear: ["nope"] })).toMatch(/empties "nope"/);
    expect(wrong({ date: "due", clear: ["what"] })).toMatch(/must be given/);
    expect(wrong({ date: "due", clear: [] }, [{ name: "due", type: "date" }])).toMatch(/way to say that one is finished/);
    expect(wrong({ date: "due", clear: [] }, [{ name: "due", type: "date" }, { name: "done", type: "yesno" }, { name: "code", type: "text", required: true, unique: true }])).toMatch(/must be given and unique/);
  });
  it("is read from outside only as far as it fits the table", () => {
    const has = (n: string) => names.includes(n), p = JSON.parse(JSON.stringify(plan()));
    expect(readRepeatPlan(p, has)).toEqual(plan());
    for (const bad of [null, "x", [], { ...p, date: "nope" }, { ...p, done: [] }, { ...p, done: [{}] }, { ...p, open: null }]) expect(readRepeatPlan(bad, has), JSON.stringify(bad)).toBeNull();
    expect(readRepeatPlan({ ...p, span: "nope" }, has)).not.toHaveProperty("span");
  });
});

describe("finishing a record", () => {
  it("makes the next one, and how often goes on with it", () => {
    const { to, next, drop } = change(rec(), { status: "Done", completedOn: "2027-01-04" });
    expect(to).toMatchObject({ id: "a", status: "Done", repeats: "Does not repeat", due: "2027-01-04", reading: 12 });
    expect(next).toEqual({ id: "a_r2", createdAt: on(2027, 1, 4).getTime(), updatedAt: on(2027, 1, 4).getTime(), what: "Boiler", due: "2027-01-11", status: "Open", who: "Priya", reading: null, photo: null, completedOn: null, repeats: "Every week" });
    expect(drop).toBeUndefined();
    expect(change(next as R, { status: "Done" }, [], on(2027, 1, 11)).next?.id).toBe("a_r3");
  });
  it("goes by what the person says while finishing it: another day, or no more", () => {
    expect(change(rec(), { status: "Done", repeats: "Every month" }).next).toMatchObject({ due: "2027-02-04", repeats: "Every month" });
    expect(change(rec(), { status: "Done", repeats: "Does not repeat" })).toEqual({ to: rec({ status: "Done", repeats: "Does not repeat" }) });
    // Said afterwards of one that is finished.
    expect(change(rec({ status: "Done", repeats: "Does not repeat" }), { repeats: "Every day" }).next).toMatchObject({ due: "2027-01-05" });
  });
  it("does nothing for other changes, and does not make it twice", () => {
    expect(change(rec(), { status: "Doing" }).next).toBeUndefined();
    expect(change(rec({ status: "Done" }), { who: "Ben" }).next).toBeUndefined();
    const twice = change(rec(), { status: "Done" }, [rec({ id: "a_r2" })]);
    expect(twice.next).toBeUndefined();
    expect(twice.to.repeats).toBe("Does not repeat");
    expect(rules.roll(undefined, names, rec(), rec({ status: "Done" }), () => undefined).next).toBeUndefined();
  });
  it("what Mini keeps beside the fields stays behind, and an app's own field of that name goes along", () => {
    const from = { ...rec(), addedBy: "Kim", addedById: "u_kim" } as R;
    expect(rules.roll(plan(), names, from, { ...from, status: "Done" }, () => undefined, on(2027, 1, 4)).next).not.toHaveProperty("addedBy");
    expect(rules.roll(plan(), [...names, "addedBy"], from, { ...from, status: "Done" }, () => undefined, on(2027, 1, 4)).next).toHaveProperty("addedBy", "Kim");
  });
});

describe("not finished after all", () => {
  const done = change(rec(), { status: "Done" }), next = done.next as R;
  it("takes the next one away again and comes back as often as before", () => {
    expect(change(done.to, { status: "Open" }, [next], on(2027, 1, 6))).toEqual({ to: rec(), drop: "a_r2", stays: { ...rec(), repeats: "Does not repeat" } });
  });
  it("Undo puts how often back as well, and only one of the two comes back", () => {
    const back = { status: "Open", repeats: rec().repeats };
    expect(change(done.to, back, [next], on(2027, 1, 6))).toMatchObject({ to: rec(), drop: "a_r2" });
    for (const now of [{ ...next, who: "Ben" }, { ...next, repeats: "Does not repeat" }]) expect(change(done.to, back, [now])).toEqual({ to: { ...rec(), repeats: "Does not repeat" } });
    expect(change(done.to, back).to).toEqual(rec());
  });
  it("leaves the next one once somebody changed it, finished it or removed it", () => {
    expect(change(done.to, { status: "Open" }, [{ ...next, who: "Ben" }])).toEqual({ to: { ...done.to, status: "Open" } });
    expect(change(done.to, { status: "Open" }, [{ ...next, status: "Done", repeats: "Does not repeat" }]).drop).toBeUndefined();
    expect(change(done.to, { status: "Open" }).drop).toBeUndefined();
  });
  it("also after a month that was too short", () => {
    const jan = change(rec({ due: "2027-01-31", repeats: "Every month" }), { status: "Done" }, [], on(2027, 1, 31));
    const feb = change(jan.next as R, { status: "Done" }, [], on(2027, 2, 28));
    expect(feb.next?.due).toBe("2027-03-31");
    expect(change(feb.to, { status: "Open" }, [feb.next as R], on(2027, 3, 1)).drop).toBe("a_r3");
  });
});

describe("in other languages and with what a form begins with", () => {
  const table = (options: string[], start?: string): RepeatField[] => [{ name: "due", type: "date" }, { name: "stand", type: "choice", options, ...(start ? { start } : {}) }, { name: "repeats", type: "choice", options: [...REPEAT_OPTIONS], repeat: { date: "due", clear: [] } }];
  it("knows the word for finished", () => {
    const words = ["Erledigt", "Terminée", "Hecho", "Concluído", "Completato", "Afgerond", "Klart", "Zakończone", "Tamamlandı", "Готово", "Selesai", "Đã hoàn thành", "पूरा", "முடிந்தது", "పూర్తయింది", "مكتمل", "完了", "완료", "已完成"];
    expect(words.map((w) => plan(table(["…", w])).done)).toEqual(words.map((w) => [w]));
    expect(words.map((w) => plan(table(["…", w.normalize("NFD")])).done)).toHaveLength(words.length);
    for (const w of ["Nicht erledigt", "À faire", "Por hacer", "Pas fini", "Не готово", "未完了", "未完成", "미완료", "Belum selesai", "In Arbeit", "Lost", "Ready", "Fertigung", "chưa xong"]) expect([w, typeof repeatPlanOf(table(["…", w]), table([])[2] as RepeatField, "x")]).toEqual([w, "string"]);
  });
  it("starts the next one as a new one starts, unless that is finished or only known later", () => {
    const o = ["Asked", "Planned", "Done"];
    expect([plan(table(o)).open, plan(table(o, "Planned")).open, plan(table(o, "Done")).open, plan(table(o, "last")).open]).toEqual(["Asked", "Planned", "Asked", "Asked"]);
  });
  it("goes without the day it was finished, and keeps a span's length", () => {
    const f = (names: string[]): RepeatField[] => [...names.map((name) => ({ name, type: "date" })), { name: "fertig", type: "yesno" }, { name: "repeats", type: "choice", options: [...REPEAT_OPTIONS], repeat: { date: names[0], clear: [] } }];
    expect(plan(f(["faellig", "erledigtAm"]))).toMatchObject({ status: "fertig", clear: { erledigtAm: null } });
    expect([["von", "bis"], ["début", "fin"], ["inicio", "fin"]].map((n) => plan(f(n)).span)).toEqual(["bis", "fin", "fin"]);
  });
});
