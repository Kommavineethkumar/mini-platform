// Event templates (src/templates.ts, src/templateAsk.ts): what is kept of an event, what an event made from one has, and what the Agent hears.
import { describe, expect, it } from "vitest";
import { createAsked, type AskDeps } from "../src/askedEvent";
import { eventOf, newDraft } from "../src/form";
import { eventProblem, type ScheduleEvent } from "../src/model";
import { STARTERS, applied, beyondEvent, cleared, dayFor, draftFrom, found, freeName, kept, leading, moved, notesWith, readTemplates, renamed, saidOf, takenBack, templateOf, templateProblem, typedOver, withBeyond, writeTemplates, type EventTemplate } from "../src/templates";
import { TemplateAsk, listTemplates, withTemplate } from "../src/templateAsk";
import { readLine } from "../src/typeEvent";

const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" }, ben = { id: "u3", name: "Ben" };
const on = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
/** As a newer version may write it, with fields this one has no name for. */
const event = (e: Partial<ScheduleEvent> & Record<string, unknown> = {}): ScheduleEvent => ({ title: "Planning", kind: "review", start: on(6, 10), end: on(6, 11, 30), host: asha, attendees: [me, ben], notes: "Bring the numbers", link: "https://example.com/p", ...e });
const make = (e = event(), o: Partial<Parameters<typeof templateOf>[1]> = {}): EventTemplate => templateOf(e, { id: "t1", me, own: false, ...o });
const NEWER = { labels: ["work"], place: { name: "Room 4" }, reminders: [5] };

describe("keeping an event", () => {
  it("keeps all of it but its day, with the host as a guest, and fields it has no name for", () => {
    const t = make(event({ ...NEWER, repeat: "weekly", every: 2, until: "2024-05-01", skipped: ["2024-02-20"], about: { app: "dev.mini.teamboard", task: "x", title: "X" }, plan: 3 }), { points: ["One", " One ", "Two"] });
    expect(t).toEqual({ id: "t1", name: "Planning", minutes: 90, points: ["One", "Two"], fields: { title: "Planning", kind: "review", attendees: [asha, ben], notes: "Bring the numbers", link: "https://example.com/p", repeat: "weekly", every: 2, ...NEWER } });
    expect(readTemplates(JSON.parse(JSON.stringify(writeTemplates([t]))))).toEqual([t]);
  });
  it("keeps whole days as days, and says one it has already", () => {
    expect(make(event({ start: on(6), end: on(9) }))).toMatchObject({ days: 3 });
    const k = kept([], make());
    if (!("made" in k)) throw new Error("not kept");
    expect(kept(k.list, make(event(), { id: "t2" }))).toEqual({ had: k.made });
    expect(kept(k.list, make(event({ notes: "Other" }), { id: "t2" }))).toMatchObject({ made: { name: "Planning 2" } });
  });
  it("takes points out of the notes that a template put there", () => {
    expect(make(event({ notes: notesWith("Hello", ["One", "Two"]) }))).toMatchObject({ points: ["One", "Two"], fields: { notes: "Hello" } });
    expect(make(event({ notes: "To talk about:\nall of it" }))).toMatchObject({ points: [], fields: { notes: "To talk about:\nall of it" } });
  });
  it("never writes over what it cannot read", () => {
    const odd = { id: "odd", name: "From later", shape: 2 };
    expect(readTemplates({ v: 1, templates: [odd, null, { ...make(), minutes: 1 }] })).toEqual([]);
    expect(writeTemplates([make()], { v: 1, templates: [odd] })).toEqual({ v: 1, templates: [make(), odd] });
    expect(() => writeTemplates([], { v: 2 })).toThrow("could not be read");
  });
});

describe("changing the list", () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => ({ ...make(), id, name: id.toUpperCase() })) as [EventTemplate, EventTemplate, EventTemplate];
  it("moves, renames with the title that was the same, and finds a free name", () => {
    expect(moved([a, b, c], "a", 2).map((t) => t.id)).toEqual(["b", "c", "a"]);
    expect(renamed(make(), "Plans")).toMatchObject({ name: "Plans", fields: { title: "Plans" } });
    expect(renamed({ ...make(), name: "Mine" }, "Plans").fields.title).toBe("Planning");
    expect(freeName("a", [a, b, c])).toBe("a 2");
  });
  it("takes back one change, and leaves what came after it", () => {
    expect(takenBack([a, c], [a, b, c], [a, c])).toEqual([a, b, c]);
    expect(takenBack([c, a, b], [a, b, c], [c, a, b])).toEqual([a, b, c]);
    const said = { ...b, name: "New" }, since = { ...a, name: "Since" };
    expect(takenBack([since, said, c], [a, b, c], [a, said, c])).toEqual([since, b, c]);
    expect(takenBack([since, b], [b], [a, b])).toEqual([since, b]);
  });
});

describe("an event from one", () => {
  const now = on(7, 8), base = newDraft(now);
  it("fills the form at the time it had, on a day it can be on, and brings the unknown fields along", () => {
    const t = make(event({ ...NEWER, repeat: "weekly" }), { on: "25" }), d = draftFrom(t, base, me, "everyone");
    expect(d).toMatchObject({ title: "Planning", kind: "review", date: "2024-02-09", start: "08:30", end: "10:00", people: "Asha, Ben", repeat: "weekly", on: "25" });
    const value = withBeyond(eventOf(d, me, [asha, ben]) as ScheduleEvent, t);
    expect(value).toMatchObject({ ...NEWER, host: me, attendees: [asha, ben] });
    expect(eventProblem(value)).toBeNull();
    expect(Object.keys(beyondEvent(event({ ...NEWER, live: true, count: 3, repeat: "daily" })))).toEqual(Object.keys(NEWER));
    expect(dayFor({ ...t, on: undefined, fields: { ...t.fields, repeat: "weekdays" } } as unknown as EventTemplate, on(10))).toBe(on(12));
  });
  it("leaves what the person typed, and can be taken out again", () => {
    const t = make(), typed = { ...base, title: "pla", notes: "My own" }, filled = applied(typed, base, t, me, "everyone");
    expect(filled).toMatchObject({ title: "Planning", notes: "My own", link: "https://example.com/p" });
    expect(cleared({ ...filled, link: "https://example.com/other" }, filled, { ...typed, title: "" })).toMatchObject({ title: "", notes: "My own", link: "https://example.com/other", people: "", kind: "meeting" });
  });
  it("is found by its name as it is typed, and by a line that begins with it", () => {
    const list = [make(), make(event({ title: "Plan" }), { id: "t2" })];
    expect(found(list, "pl").map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(found(list, "p")).toEqual([]);
    expect(leading(list, "Planning fri 3pm")).toMatchObject({ t: { id: "t1" }, rest: "fri 3pm" });
    expect(leading(list, "Planner")).toBeNull();
    const line = readLine("the roof fri 3pm", { now, weekStart: 1, names: [], several: true });
    expect(typedOver(draftFrom(list[0] as EventTemplate, base, me, "everyone"), line)).toMatchObject({ title: "Planning the roof", date: "2024-02-09", start: "15:00", end: "16:30", notes: "Bring the numbers" });
  });
  it("puts points in the notes, none twice, as far as they fit", () => {
    expect(notesWith("Hello", ["One", "Two"])).toBe("Hello\n\nTo talk about:\n• One\n• Two");
    expect(notesWith("Hello One", ["One"])).toBe("Hello One");
    expect(notesWith("x".repeat(1995), ["One"])).toBe("x".repeat(1995));
  });
  it("has starters that are sound", () => { for (const s of STARTERS) expect([s.name, templateProblem(s)]).toEqual([s.name, null]); expect(saidOf(STARTERS[1] as EventTemplate)).toBe("15 min · Every weekday"); });
});

describe("the Agent", () => {
  const own = make(event({ title: "Doctor" }), { id: "t2", own: true }), stored = writeTemplates([make(event(NEWER as never), { points: ["One"] }), own]);
  it("hears of Only me ones only where the person allows it", () => {
    expect(listTemplates(stored, false)).toMatchObject({ templates: [{ id: "t1", name: "Planning", minutes: 90, people: ["Asha", "Ben"], talkAbout: ["One"] }], hidden: 1 });
    expect(JSON.stringify(listTemplates(stored, false))).not.toContain("Doctor");
    expect(listTemplates(stored, true)).toMatchObject({ private: true, templates: [{}, { name: "Doctor", onlyMe: true }] });
  });
  const agent = { actor: { kind: "agent" }, settings: {} };
  it("makes one Only me event from a template, with nobody invited", async () => {
    const asked = await withTemplate({ template: "planning", date: "2024-02-09", time: "14:00" }, agent, async () => stored);
    expect(asked).toBeInstanceOf(TemplateAsk);
    const rows: { id: string; value: ScheduleEvent; seq: number }[] = [];
    const room = { entries: () => rows, update: async (id: string, value: ScheduleEvent) => { const r = { id, value, seq: 1 }; rows.push(r); return r; } } as unknown as ReturnType<AskDeps["roomFor"]>;
    const deps: AskDeps = { me, now: on(7, 8), remindersOn: true, newId: () => "new", inScope: () => true, roomFor: () => room, plan: { hasPrivate: true, privateReadOnly: false, scopeKind: "workspace", roomReadOnly: false } as AskDeps["plan"] };
    expect(await createAsked(asked, deps)).toMatchObject({ created: true, title: "Planning", start: "2024-02-09T14:00", end: "2024-02-09T15:30" });
    expect(rows[0]?.value).toMatchObject({ kind: "review", attendees: [], host: me, link: "https://example.com/p", notes: "Bring the numbers\n\nTo talk about:\n• One", ...NEWER });
  });
  it("is told plainly when there is none, and another app is refused", async () => {
    expect(await withTemplate({ template: "Doctor" }, agent, async () => stored)).toMatchObject({ message: expect.stringContaining("no template") });
    expect(await withTemplate({ template: "Planning" }, { actor: { kind: "app", appId: "dev.mini.teamboard" } }, async () => stored)).toMatchObject({ message: expect.stringContaining("own") });
    expect(await withTemplate({ title: "x" }, agent, async () => stored)).toEqual({ title: "x" });
  });
});
