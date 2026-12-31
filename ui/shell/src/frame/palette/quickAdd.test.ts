import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { parseQuickAdd } from "../../state/quickAdd";
import { must } from "../../testSupport";
import type { PaletteGroup } from "./bar";
import { QUICK_GROUP_KEY, daySaid, placeQuickAdd, quickAddItems, quickForm, quickFromForm, quickInput, quickOf, quickRow, quickVerb, rangeSaid } from "./quickAdd";

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const NOW = at(2026, 12, 24, 11, 20);
const A = (id: string, appName: string, sideEffect = "local", properties: Record<string, unknown> | null = {}) =>
  ({ id, appId: `dev.t.${appName}`, appName, title: id, sideEffect, ...(properties ? { input: { type: "object", properties } } : {}) }) as unknown as ActionInfo;
const EVENT = A("schedule.event.create.v1", "Schedule"), TASK = A("teamboard.task.create.v1", "Board", "external"), FOCUS = A("focus.session.start.v1", "Focus");
const REMIND = A("platform.reminder.set.v1", "Platform tools", "local", { text: {}, at: {} }), OLD_REMIND = A("platform.reminder.set.v1", "Platform tools", "local", { text: {}, every: {}, daily: {} });
const ALL = [EVENT, TASK, FOCUS, REMIND];
const rows = (s: string, actions = ALL) => quickAddItems(s, actions, NOW);

describe("quick-add rows", () => {
  it("says in full what was understood, and holds exactly that for the action", () => {
    const [r] = rows("lunch with Sam tomorrow 1pm");
    expect(r?.title).toBe("Add to your calendar: Lunch with Sam · Tomorrow, Fri Dec 25, 1:00 to 2:00 PM");
    expect(r?.sub).toBe("In Schedule");
    expect(quickOf(r)?.input).toEqual({ title: "Lunch with Sam", date: "2026-12-25", time: "13:00", minutes: 60 });
    expect(quickOf(r)?.parts).toEqual([{ label: "What", value: "Lunch with Sam" }, { label: "When", value: "Tomorrow, Fri Dec 25, 1:00 to 2:00 PM" }, { label: "How long", value: "1 hour" }]);
  });
  it("puts a place in the event's notes and a link in its link", () => {
    const q = quickOf(rows("standup fri 10:00-10:15 in room 4 https://meet.example/x")[0]);
    expect(q?.input).toEqual({ title: "Standup", date: "2026-12-25", time: "10:00", minutes: 15, notes: "Where: room 4", link: "https://meet.example/x" });
    expect(q?.parts.map((p) => p.label)).toEqual(["What", "When", "How long", "Where", "Link"]);
  });
  it("offers the reminder under an event that may have been meant as one, but not where the words say event", () => {
    expect(rows("call Sam at 5pm").map((r) => r.id)).toEqual(["quick:event", "quick:reminder"]);
    expect(rows("schedule call with Sam at 5pm").map((r) => r.id)).toEqual(["quick:event"]);
  });
  it("sets a reminder for its moment, or on its repeat", () => {
    const [r] = rows("remind me to call mum at 5pm");
    expect(r?.title).toBe("Remind me: Call mum · Today, 5:00 PM");
    expect(quickOf(r)).toMatchObject({ action: REMIND, input: { text: "Call mum", at: new Date(at(2026, 12, 24, 17)).toISOString() }, made: "Mini will remind you today at 5:00 PM: “Call mum”." });
    expect(quickOf(rows("remind me every day at 9 to take pills")[0])?.input).toEqual({ text: "Take pills", daily: "09:00", tzOffsetMinutes: -new Date(NOW).getTimezoneOffset() });
    expect(rows("remind me every 2 hours to drink water")[0]?.title).toBe("Remind me: Drink water · Every 2 hours");
  });
  it("starts a timer from the moment it is run, and says how long it is", () => {
    const [tea] = rows("timer 5 min tea"), [plain] = rows("timer 90 minutes");
    expect(tea?.title).toBe("Start a timer: Tea · 5 minutes");
    expect(plain?.title).toBe("Start a timer: 1 hour 30 minutes");
    const d = quickOf(tea)!;
    expect(quickVerb(d)).toBe("start it");
    expect(d.made).toBe("Timer started: Tea, 5 minutes.");
    expect(d.parts.map((p) => p.label)).toEqual(["What", "How long", "Until"]);
    expect(quickInput(d, NOW + 7_000)).toEqual({ text: "Tea", at: new Date(NOW + 7_000 + 5 * 60_000).toISOString() });
    expect(quickForm(d.quick).values).toEqual({ what: "Tea", minutes: "5" });
    expect(quickFromForm(d.quick, { what: "Coffee", minutes: 4 }, NOW)).toMatchObject({ title: "Coffee", minutes: 4, at: NOW + 4 * 60_000 });
    const call = quickOf(rows("remind me to call mum at 5pm")[0])!;
    expect(quickInput(call, NOW + 7_000)).toBe(call.input);
  });
  it("without one-time reminders it is a short event, and the row says so", () => {
    for (const actions of [[EVENT], [EVENT, OLD_REMIND]]) {
      const [r] = rows("remind me to call mum at 5pm", actions);
      expect(r?.title).toBe("Add a reminder to your calendar: Call mum · Today, 5:00 PM");
      expect(quickOf(r)).toMatchObject({ action: EVENT, input: { title: "Call mum", date: "2026-12-24", time: "17:00", minutes: 5 } });
    }
    // An event does not repeat; the older reminder action still does.
    expect(rows("remind me every day at 9 to take pills", [EVENT])).toEqual([]);
    expect(rows("remind me every day at 9 to take pills", [EVENT, OLD_REMIND])).toHaveLength(1);
    // Until the action's own form has been read, no row rather than one that changes under the press.
    expect(rows("remind me to call mum at 5pm", [EVENT, A("platform.reminder.set.v1", "Platform tools", "local", null)])).toEqual([]);
  });
  it("says afterwards, in one plain sentence, what was made and when", () => {
    const made = (s: string, actions = ALL) => quickOf(rows(s, actions)[0])?.made;
    expect(made("task: laundry")).toBe("Added “Laundry” to the board.");
    expect(made("send invoice by friday")).toBe("Added “Send invoice” to the board, due tomorrow, Fri Dec 25.");
    expect(made("lunch with Sam tomorrow 1pm")).toBe("Added “Lunch with Sam” to your calendar for tomorrow, Fri Dec 25, at 1:00 PM.");
    expect(made("lunch with Sam today 1pm")).toBe("Added “Lunch with Sam” to your calendar for today at 1:00 PM.");
    expect(made("remind me to call mum at 5pm", [EVENT])).toBe("Added “Call mum” to your calendar for today at 5:00 PM.");
    expect(made("remind me to call mum on 30 dec at 5pm")).toBe("Mini will remind you on Wed Dec 30 at 5:00 PM: “Call mum”.");
    expect(made("remind me every day at 9 to take pills")).toBe("Mini will remind you every day at 9:00 AM: “Take pills”.");
    expect(made("focus 90 min on the report")).toBe("Focus block started: The report, 1 hour 30 minutes.");
  });
  it("gives a task its day and a focus block its length", () => {
    expect(rows("send invoice by friday")[0]?.title).toBe("Add to the board: Send invoice · Due tomorrow, Fri Dec 25");
    expect(quickOf(rows("send invoice by friday")[0])?.input).toEqual({ title: "Send invoice", due: "2026-12-25" });
    expect(rows("focus 25 min on the report")[0]?.title).toBe("Start a focus block: The report · 25 minutes");
    expect(quickOf(rows("focus 50")[0])?.input).toEqual({ minutes: 50 });
  });
  it("shows a row only for an app that is installed, and none for a search", () => {
    expect(rows("lunch with Sam tomorrow 1pm", [TASK, FOCUS])).toEqual([]);
    expect(rows("send invoice by friday", [EVENT, FOCUS])).toEqual([]);
    expect(rows("focus 25 min on the report", [EVENT, TASK])).toEqual([]);
    for (const s of ["may report", "friday notes", "march budget", "sat nav"]) expect(rows(s), s).toEqual([]);
  });
  it("puts what was guessed under the title, where the eye is", () => {
    expect(rows("standup at 10am")[0]?.sub).toBe("10:00 AM has passed today, so this is tomorrow.");
  });
});

describe("words for days and times", () => {
  it("names the year only when it is another one, and the day after for a late end", () => {
    expect(daySaid(at(2027, 1, 14), NOW)).toBe("Thu Jan 14, 2027");
    expect(daySaid(at(2026, 12, 28), NOW)).toBe("Mon Dec 28");
    expect(rangeSaid(at(2026, 12, 24, 11, 30), at(2026, 12, 24, 13))).toBe("11:30 AM to 1:00 PM");
    expect(rangeSaid(at(2026, 12, 24, 22), at(2026, 12, 25, 1))).toBe("10:00 PM to 1:00 AM the next day");
  });
});

describe("where the rows stand", () => {
  const g = (kind: string, ...titles: string[]): PaletteGroup => ({ kind, title: kind, items: titles.map((title) => ({ id: title === "plain" ? "verb:task" : title, kind, title })) }) as PaletteGroup;
  const items = rows("send invoice by friday");
  const keys = (gs: PaletteGroup[]) => gs.map((x) => x.key ?? x.kind);
  it("first, over commands that only match a little", () => {
    expect(keys(placeQuickAdd([g("action", "Send"), g("agent", "Ask")], items, "send invoice by friday"))).toEqual([QUICK_GROUP_KEY, "action", "agent"]);
  });
  it("after an answer, an alias and anything called what was typed", () => {
    expect(keys(placeQuickAdd([g("calc", "4"), g("action", "x")], items, "send invoice by friday"))).toEqual(["calc", QUICK_GROUP_KEY, "action"]);
    expect(keys(placeQuickAdd([g("launch", "x"), g("action", "y")], items, "send invoice by friday", 1))).toEqual(["launch", QUICK_GROUP_KEY, "action"]);
    expect(keys(placeQuickAdd([g("action", "x"), g("note", "Send invoice by Friday"), g("file", "y")], items, "send invoice by friday"))).toEqual(["action", "note", QUICK_GROUP_KEY, "file"]);
  });
  it("in place of the plain board row, which would lose the day", () => {
    expect(placeQuickAdd([g("verb", "Save as a note", "plain")], items, "send invoice by friday")[1]?.items.map((i) => i.title)).toEqual(["Save as a note"]);
    expect(placeQuickAdd([g("verb", "plain")], rows("lunch tomorrow 1pm"), "lunch tomorrow 1pm")[1]?.items).toHaveLength(1);
  });
});

describe("changed before it is made", () => {
  const read = (s: string) => { const q = parseQuickAdd(s, { now: NOW, order: "dmy" }); if (!q) throw new Error(s); return q; };
  it("the form starts with what was understood, and gives the same thing back", () => {
    for (const s of ["standup fri 10:00-10:15 in room 4", "remind me to call mum at 5pm", "remind me every day at 9 to take pills", "remind me every 2 hours to drink", "send invoice by friday", "task: laundry", "focus 25 min on the report"]) {
      const q = read(s), back = quickFromForm(q, quickForm(q).values, NOW);
      const input = (x: typeof q) => quickOf(quickRow(x, (id) => ALL.find((a) => a.id === id), NOW) ?? undefined)?.input;
      expect(typeof back, s).toBe("object");
      expect(input(back as typeof q), s).toEqual(input(q));
    }
  });
  it("asks for the missing time and refuses one that has passed", () => {
    const q = read("remind me to call mum");
    expect(quickOf(quickRow(q, () => REMIND, NOW) ?? undefined)?.ask).toBe(true);
    expect(quickForm(q).values).toEqual({ what: "Call mum", day: "2026-12-24", time: "" });
    expect(quickFromForm(q, { what: "Call mum", day: "2026-12-24", time: "09:00" }, NOW)).toMatch(/already passed/);
    expect(quickFromForm(q, { what: "Call mum", day: "2026-12-24", time: "17:00" }, NOW)).toMatchObject({ at: at(2026, 12, 24, 17), needsTime: false });
  });
});

describe("a reminder that is not finished", () => {
  it("keeps the time of one with no words, and asks for the words", () => {
    const [r] = rows("remind me tomorrow at 5 pm");
    expect(r?.title).toBe("Remind me: say what · Tomorrow, Fri Dec 25, 5:00 PM");
    const d = must(quickOf(r), "row");
    expect([d.ask, quickVerb(d)]).toEqual([true, "fill it in"]);
    expect(quickForm(d.quick).values).toEqual({ what: "", day: "2026-12-25", time: "17:00" });
    expect(quickFromForm(d.quick, { what: "Call Ana", day: "2026-12-25", time: "17:00" }, NOW)).toMatchObject({ title: "Call Ana", at: at(2026, 12, 25, 17), needsTime: false });
    expect(rows("remind me at noon to")[0]?.title).toBe("Remind me: say what · Today, 12:00 PM");
    expect(rows("remind me every monday at 9")[0]?.title).toMatch(/^Remind me: say what · Every Monday at 9:00 AM$/);
    for (const s of ["remind me", "remind me to", "reminder settings"]) expect(rows(s), s).toEqual([]);
  });
  it("asks for the time of a daily one that said none, and keeps the one chosen", () => {
    const d = must(quickOf(rows("remind me every day at 25:00 to stretch")[0]), "row");
    expect(d.ask).toBe(true);
    expect(d.parts[1]?.value).toBe("Every day, choose a time");
    expect(quickForm(d.quick).values).toEqual({ what: "Stretch", time: "" });
    const q = quickFromForm(d.quick, { what: "Stretch", time: "08:30" }, NOW);
    expect(q).toMatchObject({ needsTime: false, repeat: { daily: "08:30" } });
    expect(quickOf(typeof q === "string" ? undefined : quickRow(q, () => REMIND, NOW) ?? undefined)?.ask).toBe(false);
  });
});
