// Reminders of an event's own: the rules (ownRemind.ts), and the once-a-minute check with them, on a clock the test sets.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScheduleEvent, Stored } from "../src/model";
import { AGAIN_ACTION, AGAIN_KEY, LAST_KEY, MINDS_KEY, cleanTimes, dueOwn, momentOf, ownFor, ownFromText, ownText, readMinds, storeMinds, timeSaid, timesSaid, wholeBefore, withOwn, NO_MINDS, type Minds, type Own } from "../src/ownRemind";
import { createAsked, type AskDeps } from "../src/askedEvent";
import { remindersOf } from "../src/calendarPlan";
import { parseIcs, toIcs } from "../src/ics";
import { TypedLine } from "../src/typedAsk";
import worker from "../src/worker";

afterEach(() => vi.restoreAllMocks());
const me = { id: "u-me", name: "Mia" }, ana = { id: "u-ana", name: "Ana" };
const at = (day: number, hour = 0, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Design review", kind: "meeting", start: at(6, 10), end: at(6, 11), host: me, attendees: [ana], ...o });
const stored = (id: string, o: Partial<ScheduleEvent> = {}, isPrivate = false): Stored => ({ id, value: event(o), private: isPrivate, readOnly: false });
const minds = (own: Record<string, Own>, more: Partial<Minds> = {}): Minds => ({ ...NO_MINDS, own: new Map(Object.entries(own)), ...more });
const due = (events: Stored[], now: number, m: Minds, sent = {}, last = now - 60_000) => dueOwn(events, now, [me.id], sent, m, last).map((d) => [d.o.id, d.told]);

describe("a time to be reminded at", () => {
  it("reads and writes what is kept, and nothing that is not a time", () => {
    const m = withOwn(NO_MINDS, [["a", { times: [1440, 10] }], ["b", { times: [] }], ["c", { times: [-540], whole: true }]]);
    expect(readMinds(JSON.parse(JSON.stringify(storeMinds(m))))).toEqual(m);
    expect(readMinds({ own: [["a", { t: ["x", -5, 1.5] }], [1, { t: [5] }], "z"], usual: { timed: [5, 5, 99999999], whole: "no" } })).toEqual({ own: new Map(), hour12: false, usual: { timed: [5], whole: [] } });
    expect(readMinds("x")).toEqual(NO_MINDS);
    expect(cleanTimes([0, 5, 1440, 10, 10, 30, 60], false)).toEqual([1440, 60, 30, 10, 5]);
    for (const t of ["none", "1440,10", "w:360,-540"]) expect(ownText(ownFromText(t))).toBe(t);
    expect(ownFromText("")).toBeUndefined();
    expect(withOwn(m, [["a", undefined]]).own.has("a")).toBe(false);
  });
  it("says them in words", () => {
    expect(timesSaid([1440, 60, 0], false, true)).toBe("1 day before, 1 hour before and when it starts");
    expect(timeSaid(90, false, true)).toBe("1 hour 30 minutes before");
    expect(timeSaid(wholeBefore(0, 540), true, true)).toBe("on the day at 9 AM");
    expect(timeSaid(wholeBefore(1, 1080), true, false)).toBe("the day before at 18:00");
    expect(timeSaid(wholeBefore(7, 540), true, false)).toBe("1 week before at 09:00");
  });
  it("keeps the hour a day before, and fits an event that loses or gets its hours", () => {
    expect(momentOf(at(6, 10), 1440)).toBe(at(5, 10));
    expect(momentOf(at(6, 10), 1450)).toBe(at(5, 9, 50));
    expect(ownFor({ times: [1440, 10] }, true)).toEqual({ times: [900], whole: true });
    expect(ownFor({ times: [10] }, true)).toBeUndefined();
    expect(ownFor({ times: [900, -540], whole: true }, false)).toEqual({ times: [1440] });
    expect(ownFor({ times: [] }, true)).toEqual({ times: [] });
  });
});

describe("what is due", () => {
  it("tells each time once, and the smaller ones after it", () => {
    const e = [stored("a")], m = minds({ a: { times: [1440, 10] } });
    expect(due(e, at(5, 9, 59), m)).toEqual([]);
    expect(due(e, at(5, 10), m)).toEqual([[`a`, [`a|${at(6, 10)}|1440`]]]);
    const sent = { [`a|${at(6, 10)}|1440`]: at(6, 10) };
    expect(due(e, at(5, 10, 1), m, sent, 0)).toEqual([]);
    expect(due(e, at(6, 9, 50), m, sent)).toEqual([["a", [`a|${at(6, 10)}|10`, `a|${at(6, 10)}`]]]);
  });
  it("follows an event that moves, and each time of a series, with one date that differs", () => {
    const m = minds({ a: { times: [30] }, "a@2024-02-07": { times: [] } });
    const day = (n: number) => due([stored("a", { repeat: "daily" })], at(n, 9, 30), m).length;
    expect([day(6), day(7), day(8)]).toEqual([1, 0, 1]);
    expect(due([stored("a", { start: at(9, 15), end: at(9, 16) })], at(9, 14, 30), m, { [`a|${at(6, 10)}|30`]: at(6, 10) })).toHaveLength(1);
  });
  it("tells late what came up while Mini was closed, and not what was past when it was chosen", () => {
    const e = [stored("a")], m = minds({ a: { times: [1440] } });
    expect(due(e, at(6, 7), m, {}, at(4, 12))).toHaveLength(1);
    expect(due(e, at(6, 7), m)).toEqual([]);
    // Close to the start it still comes, as it always did.
    expect(due(e, at(6, 9, 57), minds({ a: { times: [10] } }))).toHaveLength(1);
    expect(due(e, at(6, 10, 1), minds({ a: { times: [10] } }))).toEqual([]);
  });
  it("none is none, the usual counts for one's own events only, and times of one's own for any", () => {
    const other = { host: ana, attendees: [] };
    expect(due([stored("a")], at(6, 9, 55), minds({ a: { times: [] } }))).toEqual([]);
    expect(due([stored("a"), stored("b", other)], at(6, 9, 55), minds({ x: { times: [] } }))).toEqual([["a", [`a|${at(6, 10)}|5`, `a|${at(6, 10)}`]]]);
    expect(due([stored("b", other)], at(6, 9, 45), minds({ b: { times: [15] } }))).toHaveLength(1);
  });
  it("whole days: on the day, the day before, and at midnight nothing by itself", () => {
    const e = [stored("a", { start: at(6), end: at(7) })], m = minds({ a: { times: [360, -540], whole: true } });
    expect(due(e, at(5, 18), m)).toHaveLength(1);
    expect(due(e, at(6, 9), m, { [`a|${at(6)}|360`]: at(6) })).toEqual([["a", [`a|${at(6)}|-540`]]]);
    expect(due(e, at(5, 23, 57), minds({ b: { times: [] } }))).toEqual([]);
  });
  it("what was told before there was a choice is not told again by it", () => {
    expect(due([stored("a")], at(6, 9, 57), minds({ a: { times: [15, 5] } }), { [`a|${at(6, 10)}`]: at(6, 10) })).toEqual([]);
  });
});

const ROOM = "collab/v1/p/schedule/e/";
function desk(events: Record<string, Partial<ScheduleEvent>>, m: Minds) {
  const kv = new Map<string, unknown>([[MINDS_KEY, storeMinds(m)], ...Object.entries(events).map(([id, o]) => [`${ROOM}${id}`, { value: event(o), seq: 1 }] as [string, unknown])]);
  const cards: Record<string, unknown>[] = [];
  const invoke = vi.fn(async () => undefined);
  const ctx = { context: { workspace: "local:home" }, settings: { meetingReminders: true }, log: vi.fn(), invoke, cap: async (c: string, op: string, a: Record<string, unknown>) => {
    if (c === "storage.kv" && op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(a.prefix))) };
    if (c === "storage.kv" && op === "get") return { value: kv.get(String(a.key)) };
    if (c === "storage.kv" && op === "set") kv.set(String(a.key), a.value);
    if (c === "notify" && op === "activity") cards.push(a);
    return {};
  } } as never;
  const tick = async (now: number) => { vi.spyOn(Date, "now").mockReturnValue(now); await worker["schedule.reminder.tick.v1"](undefined, ctx); };
  const press = async (now: number, label: string) => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    const card = cards.filter((c) => c.op === "start").at(-1), b = ((card?.actions ?? []) as { label: string; action: string; input: never }[]).find((x) => x.label === label);
    if (b?.action !== AGAIN_ACTION) throw new Error(`no button ${label}`);
    return worker["schedule.reminder.again.v1"](b.input, ctx);
  };
  const started = () => cards.filter((c) => c.op === "start");
  return { kv, cards, tick, press, started };
}
const labels = (c: Record<string, unknown> | undefined) => ((c?.actions ?? []) as { label: string }[]).map((a) => a.label);

describe("the check", () => {
  it("a day ahead says when it is, without a countdown, and leaves after a while; near the start it counts down", async () => {
    const d = desk({ a: {} }, minds({ a: { times: [1440, 10] } }, { hour12: true }));
    await d.tick(at(5, 10));
    expect(d.started()).toMatchObject([{ title: "A private event", subtitle: "Tomorrow at 10 AM", priority: "normal" }]);
    expect(d.started()[0]).not.toHaveProperty("endsAt");
    expect(d.started()[0]).not.toHaveProperty("startedAt");
    expect(labels(d.started()[0])).toEqual(["Again in 1 hour", "When it starts"]);
    await d.tick(at(5, 10, 1));
    await d.tick(at(5, 10, 31));
    expect(d.cards.at(-1)).toMatchObject({ op: "end" });
    await d.tick(at(6, 9, 50));
    expect(d.started()).toHaveLength(2);
    expect(d.started()[1]).toMatchObject({ endsAt: at(6, 10), priority: "high" });
    expect(labels(d.started()[1])).toEqual(["Again in 5 minutes", "When it starts"]);
    await d.tick(at(6, 9, 51));
    expect(d.started()).toHaveLength(2);
    // The same card goes on while the event is on.
    await d.tick(at(6, 10));
    expect(d.cards.at(-1)).toMatchObject({ op: "update", title: "Your event is on" });
  });
  it("put off, it goes and comes again, also when it starts; an event that moved meanwhile is left to its own times", async () => {
    const d = desk({ a: {} }, minds({ a: { times: [10] } }));
    await d.tick(at(6, 9, 50));
    expect(await d.press(at(6, 9, 51), "Again in 5 minutes")).toMatchObject({ again: true, at: "2024-02-06T09:56" });
    expect(d.cards.at(-1)).toMatchObject({ op: "end" });
    await d.tick(at(6, 9, 55));
    expect(d.started()).toHaveLength(1);
    await d.tick(at(6, 9, 56));
    expect(d.started()).toHaveLength(2);
    await d.press(at(6, 9, 57), "When it starts");
    await d.tick(at(6, 10));
    expect(d.started()).toHaveLength(3);
    expect(d.started()[2]).toMatchObject({ subtitle: "Starting now" });
    expect(d.kv.get(AGAIN_KEY)).toEqual([]);
    const m = desk({ a: {} }, minds({ a: { times: [10] } }));
    await m.tick(at(6, 9, 50));
    await m.press(at(6, 9, 51), "Again in 5 minutes");
    m.kv.set(`${ROOM}a`, { value: event({ start: at(6, 15), end: at(6, 16) }), seq: 2 });
    await m.tick(at(6, 9, 56));
    expect(m.started()).toHaveLength(1);
    await m.tick(at(6, 14, 50));
    expect(m.started()).toHaveLength(2);
  });
  it("something days away waits for a countdown that is up", async () => {
    const d = desk({ a: {}, b: { start: at(7, 9, 57), end: at(7, 11) } }, minds({ b: { times: [1440] } }));
    await d.tick(at(6, 9, 55));
    await d.tick(at(6, 9, 57));
    expect(d.started()).toHaveLength(1);
    expect(d.kv.get(LAST_KEY)).toBe(at(6, 9, 56) - 60_000);
    await d.tick(at(6, 10));
    expect(d.started()).toHaveLength(2);
  });
  it("nothing chosen is as it was: the five minutes, no button to put it off, nothing more written", async () => {
    const d = desk({ a: {} }, NO_MINDS);
    d.kv.delete(MINDS_KEY);
    await d.tick(at(6, 9, 54));
    await d.tick(at(6, 9, 55));
    expect(d.started()).toHaveLength(1);
    expect(d.started()[0]).not.toHaveProperty("actions");
    expect([...d.kv.keys()].filter((k) => k.startsWith("schedule.reminders."))).toEqual(["schedule.reminders.sent.v1"]);
  });
});

describe("calendar files", () => {
  const file = (alarm: string[], when = ["DTSTART:20240206T100000", "DTEND:20240206T110000"]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:x1", ...when, "SUMMARY:Talk", ...alarm.flatMap((t) => ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Not the title", ...t.split("|"), "END:VALARM"]), "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const read = (text: string) => { const r = parseIcs(text, { host: me }); if ("problem" in r) throw new Error(r.problem); return r.events[0]; };
  it("reads each reminder, and leaves out what means nothing here", () => {
    expect(read(file(["TRIGGER:-P0DT0H10M0S", "TRIGGER;RELATED=START:-P1D", "TRIGGER:PT0S", "TRIGGER:PT5M"]))).toMatchObject({ value: { title: "Talk" }, remind: { times: [1440, 10, 0] } });
    expect(read(file(["TRIGGER;RELATED=END:-PT90M"]))?.remind).toEqual({ times: [30] });
    expect(read(file(["TRIGGER;VALUE=DATE-TIME:19760401T005545Z|ACTION:NONE"]))?.remind).toBeUndefined();
    expect(read(file(["TRIGGER:-PT15H", "TRIGGER:PT9H"], ["DTSTART;VALUE=DATE:20240206", "DTEND;VALUE=DATE:20240207"]))?.remind).toEqual({ times: [900, -540], whole: true });
    expect(read(file([]))).not.toHaveProperty("remind");
  });
  it("writes them so that they come back the same, never on the event", () => {
    const both: [ScheduleEvent, Own][] = [[event(), { times: [1530, 10, 0] }], [event({ start: at(6), end: at(7) }), { times: [360, -540], whole: true }]];
    for (const [value, remind] of both) {
      const back = read(toIcs([{ id: "a", value, remind }], { now: at(1) }));
      expect(back?.remind).toEqual(remind);
      expect(back?.value).toEqual(value);
    }
    expect(toIcs([{ id: "a", value: event() }], { now: at(1) })).not.toContain("VALARM");
  });
  it("an import keeps them for the events that were added and are still to come", () => {
    const rows = [{ id: "a", value: event(), remind: { times: [10] } }, { id: "b", value: event(), remind: { times: [10] } }, { id: "c", value: event() }];
    expect(remindersOf(rows, [["a", 1], ["c", 1]], at(5))).toEqual([["a", { times: [10] }]]);
    expect(remindersOf(rows, [["a", 1]], at(8))).toEqual([]);
  });
});

describe("an event the Agent or a typed line adds", () => {
  const room = () => ({ entries: () => [], update: async (id: string, value: ScheduleEvent) => ({ id, value, seq: 1, pending: false }) }) as never;
  const deps = (keepRemind: AskDeps["keepRemind"]): AskDeps => ({ me, now: at(5, 9), remindersOn: true, newId: () => "new-1", inScope: () => true, roomFor: room, plan: { hasPrivate: true, privateReadOnly: false, scopeKind: "workspace", roomReadOnly: false }, keepRemind });
  it("keeps when to be reminded beside it", async () => {
    const keep = vi.fn();
    expect(await createAsked({ title: "Dentist", date: "2024-02-06", time: "14:00", remind: [10, 1440] }, deps(keep))).toMatchObject({ created: true });
    expect(keep).toHaveBeenLastCalledWith(["new-1"], { times: [1440, 10] });
    await createAsked(new TypedLine("Dentist two tomorrow 3pm, remind me 1 hour before"), deps(keep));
    expect(keep).toHaveBeenLastCalledWith(["new-1"], { times: [60] });
    expect(await createAsked({ title: "Dentist", date: "2024-02-06", time: "14:00", remind: [-3] }, deps(keep))).toMatchObject({ created: false });
    expect(keep).toHaveBeenCalledTimes(2);
  });
});
