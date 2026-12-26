import { describe, expect, it } from "vitest";
import { readReminders } from "../../pages/reminders/logic";
import { signal } from "@preact/signals";
import { noteWentOff, wentOff } from "../../state/reminderWent";
import { must } from "../../testSupport";
import type { PaletteGroup } from "./bar";
import { findReminders, nextRow, placeNext, placeReminders, readReminderJob, readRemindersAsk, reminderRow, reminderVerbs, wentVerbs } from "./reminders";

const NOW = new Date(2026, 11, 24, 11, 20).getTime(), MIN = 60_000;
const ALL = readReminders({ reminders: [
  { id: "tea", text: "5-minute timer is up", when: "Once", nextAt: NOW + 3.5 * MIN },
  { id: "mum", text: "Call mum", when: "Once", nextAt: new Date(2026, 11, 25, 9).getTime() },
  { id: "ana", text: "Write to Ana", when: "Once", nextAt: new Date(2026, 11, 24, 17).getTime() },
  { id: "water", text: "Drink water", when: "Every 2 hours", every: "2h", nextAt: NOW + 60 * MIN },
  { id: "vit", text: "Take vitamins", when: "Daily at 09:00", daily: "09:00", nextAt: new Date(2026, 11, 25, 9).getTime() },
  { id: "old", text: "Call Sam", when: "Once", nextAt: NOW - MIN },
] });
const by = (id: string) => must(ALL.find((r) => r.id === id));
const found = (typed: string) => { const a = readRemindersAsk(typed); return a ? findReminders(ALL, a, NOW).map((r) => r.id) : null; };

describe("finding reminders", () => {
  it("lists them by name, timers alone, and by the words they hold", () => {
    expect(found("reminders")).toEqual(["tea", "water", "ana", "mum", "vit"]);
    expect(found("my reminders")).toEqual(found("Reminders"));
    expect(found("timers")).toEqual(["tea"]);
    expect(found("reminders mum")).toEqual(["mum"]);
    expect(found("mum")).toEqual(["mum"]);
    expect(found("call")).toEqual(["mum"]);
    expect(found("m")).toBeNull();
    expect(found("budget")).toEqual([]);
  });
  it("says when each comes", () => {
    const sub = (id: string) => reminderRow(by(id), NOW).sub;
    expect([sub("tea"), sub("mum"), sub("ana"), sub("water"), sub("vit")]).toEqual(["4 min left", "Tomorrow at 9:00 AM", "Today at 5:00 PM", "Every 2 hours, next today at 12:20 PM", "Every day at 9:00 AM"]);
  });
  it("puts those asked for by name first under the page's own row, and those found by a word after the first group", () => {
    const g = (kind: string, ...ids: string[]) => ({ kind, title: kind, items: ids.map((id) => ({ id, kind, title: id })) }) as unknown as PaletteGroup;
    const rows = [reminderRow(by("mum"), NOW)], groups = [g("calc", "c"), g("note", "n"), g("view", "page:reminders", "page:x")];
    const ids = (gs: PaletteGroup[]) => gs.map((x) => x.items.map((i) => i.id).join());
    expect(ids(placeReminders(groups, readRemindersAsk("reminders"), rows))).toEqual(["c", "page:reminders,reminder:mum", "n", "page:x"]);
    expect(ids(placeReminders(groups, readRemindersAsk("mum"), rows))).toEqual(["c", "n", "reminder:mum", "page:reminders,page:x"]);
    expect(ids(placeReminders([g("agent", "a")], readRemindersAsk("mum"), rows))).toEqual(["reminder:mum", "a"]);
  });
});

describe("what can be done", () => {
  const titles = (v: { title: string }[]) => v.map((x) => x.title);
  it("offers to put one off, change it, copy it and take it off, and never to put off one that repeats", () => {
    expect(titles(reminderVerbs(by("mum"), NOW))).toEqual(["Open in Reminders", "Remind me in 10 minutes", "Remind me in an hour", "Remind me tomorrow at 9:00 AM", "Change it…", "Copy the text", "Done, take it off"]);
    expect(titles(reminderVerbs(by("water"), NOW))).toEqual(["Open in Reminders", "Change it…", "Copy the text", "Take it off"]);
    expect(titles(reminderVerbs(by("tea"), NOW))).toEqual(["Open in Reminders", "Remind me in 10 minutes", "Remind me in an hour", "Change it…", "Copy the text", "Cancel the timer"]);
  });
  it("keeps the reminder's id when it is put off, and calls an unnamed timer by its new length", () => {
    const does = (v: ReturnType<typeof reminderVerbs>, id: string) => v.find((x) => x.id === id)?.does;
    expect(does(reminderVerbs(by("mum"), NOW), "in-60")).toMatchObject({ do: "set", input: { id: "mum", text: "Call mum", at: new Date(NOW + 60 * MIN).toISOString() } });
    expect(does(reminderVerbs(by("tea"), NOW), "in-60")).toMatchObject({ input: { text: "1-hour timer is up" } });
    expect(does(wentVerbs({ text: "Call mum", at: NOW }, NOW), "in-10")).toMatchObject({ input: { text: "Call mum" } });
    expect(wentVerbs({ text: "Call mum", at: NOW }, NOW)[0]).toMatchObject({ title: "Mark as done", does: { do: "done" } });
  });
  it("takes a job from the floating launcher only when it is about one reminder", () => {
    const job = { do: "set", reminder: by("mum"), input: { id: "mum", text: "Call mum", at: "2026-12-25T10:00:00.000Z" } };
    expect(readReminderJob(JSON.parse(JSON.stringify(job)))).toMatchObject(job);
    expect(readReminderJob({ do: "off", reminder: by("vit") })).toEqual({ do: "off", reminder: by("vit") });
    for (const bad of [null, {}, { do: "off" }, { ...job, input: { ...job.input, id: "tea" } }, { ...job, do: "other" }]) expect(readReminderJob(bad)).toBeNull();
  });
});

describe("the row before anything is typed", () => {
  const hit = { id: "event:s:e", kind: "event" as const, title: "Design review", appId: "s", ref: "e" };
  const event = { is: "event" as const, hit, title: "Design review", at: NOW + 8 * MIN, end: NOW + 40 * MIN, who: "Ana" };
  it("counts the minutes and then says it is on", () => {
    expect(nextRow(event, NOW)).toMatchObject({ kind: "event", title: "Design review starts in 8 min", sub: "11:28 AM to 12:00 PM · With Ana" });
    expect(nextRow(event, event.at - 1)).toMatchObject({ title: "Design review starts in 1 min" });
    expect(nextRow(event, event.at)).toMatchObject({ title: "Design review is on now", sub: "Until 12:00 PM · With Ana" });
    expect(nextRow({ is: "went", went: { text: "Call mum", at: NOW - 5 * MIN } }, NOW)).toMatchObject({ title: "Call mum", sub: "Reminder, 5 min ago" });
  });
  it("leads when it is there from the start, and late stands under the group of the selected row", () => {
    const g = (key: string, ...ids: string[]) => ({ kind: "view", key, title: key, items: ids.map((id) => ({ id, kind: "view", title: id })) }) as unknown as PaletteGroup;
    const gs = [g("asked", "x"), g("a", "1", "2"), g("b", "3")], row = nextRow(event, NOW), lead = new Set(["asked"]);
    const keys = (x: PaletteGroup[]) => x.map((i) => i.key);
    expect(keys(placeNext(gs, row, null, lead))).toEqual(["asked", "launcher:next", "a", "b"]);
    expect(keys(placeNext(gs, row, "2", lead))).toEqual(["asked", "a", "launcher:next", "b"]);
    expect(placeNext(gs, null, null, lead)).toBe(gs);
  });
});

it("putting off a reminder about a note keeps what it opens", () => {
  const about = { app: "dev.mini.notes", params: { noteId: "n1" } };
  const r = must(readReminders({ reminders: [{ id: "venue", text: "Look at the venue list", when: "Once", nextAt: NOW + 60 * MIN, about }] })[0]);
  const later = reminderVerbs(r, NOW).filter((v) => ["in-10", "in-60", "morning"].includes(v.id));
  expect(later).toHaveLength(3);
  for (const v of later) expect(v.does).toMatchObject({ do: "set", input: { id: "venue", about } });
});

it("a reminder that came keeps what it opens when it is put off, from its notice on", () => {
  const about = { app: "dev.mini.notes", params: { noteId: "n1" } };
  wentOff.value = [];
  noteWentOff({ text: "Look at the venue list", about }, 1, signal([]), NOW);
  const verbs = wentVerbs(must(wentOff.value[0]), NOW).filter((v) => ["in-10", "in-60", "morning"].includes(v.id));
  expect(verbs).toHaveLength(3);
  for (const v of verbs) expect(v.does).toMatchObject({ do: "set", input: { text: "Look at the venue list", about } });
  wentOff.value = [];
});
