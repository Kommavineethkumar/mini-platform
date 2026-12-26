// What is kept of a project, and that a set made from it can start another: every plan is held against the apps' own checks.
import { describe, expect, it } from "vitest";
import { validNote } from "../../../../apps/notes/src/collab";
import { eventProblem } from "../../../../apps/schedule/src/model";
import { SHAPE_MAX, lastDay, nameParts, noteLines, parseSaved, savedValue, setFrom, shapeLine, shapeOf, withoutName, type Raw, type ShapeItem } from "./shapeOf";
import { dayKey, itemLine, planStarter } from "./starterSets";
import { eventEntry, noteEntry } from "./starterValues";

const at = (d: number, h = 10, m = 0) => +new Date(2026, 10, d, h, m), H = 3_600_000;
const person = { id: "u_asha", name: "Asha" };
const event = (over: object) => ({ title: "Atlas check-in", kind: "meeting", start: at(3, 9, 30), end: at(3, 10), host: person, attendees: [{ id: "u_ben", name: "Ben" }], notes: "secret notes", link: "https://call.example/x", ...over });
const raw = (over: Partial<Raw> = {}): Raw => ({
  board: { tasks: [
    { id: "t3", title: "Tidy up", due: null }, { id: "t2", title: "Launch Atlas", due: "2026-11-27", assignee: "user:u_ben", notes: "private" }, { id: "t1", title: "Try atlas  with five people", due: "2026-11-13" }, { id: "bad" },
  ] },
  notes: [
    ["n_plain", { id: "n_plain", text: "Just words\nabout Ben's salary", createdAt: 1 }],
    ["n_brief", { id: "n_brief", text: "Atlas brief\n\nWe owe Ben a call.\n## Who it is for\nPeople in Atlas\n- [x] Ask [[Atlas day|the day]]\n```\n# not a heading\n```\n### Risks", createdAt: 5 }],
    ["n_gone", { id: "n_gone", text: "Gone\n## A", createdAt: 1, trashedAt: 4 }], ["n_clip", { id: "n_clip", text: "Clip", kind: "clip", createdAt: 1 }],
  ],
  events: [["e2", event({ title: "Ready?", kind: "review", start: at(25, 15), end: at(25, 16) })], ["e1", event({ repeat: "weekly", every: 2, until: "2026-11-24" })], ["bad", { title: "x" }]],
  shapes: [["f2", { kind: "frame", x: 400, y: 0, text: "After" }], ["f1", { kind: "frame", x: 0, y: 0, text: "Before Atlas" }], ["s", { kind: "sticky", x: 0, y: 0, text: "a secret" }], ["f3", { kind: "frame", x: 0, y: 0 }]],
  shelf: [], ...over,
});
const ask = { id: "set-1", setName: "Like Atlas", name: "Atlas", date: "2026-11-27" };

describe("what is there", () => {
  it("is listed with exactly what is kept of it", () => {
    const { items, more } = shapeOf(raw());
    expect(items.map((i) => [i.kind, i.title, shapeLine(i, "2026-11-27")])).toEqual([
      ["task", "Try atlas with five people", "2 weeks before"], ["task", "Launch Atlas", "On the day"], ["task", "Tidy up", "No day"],
      ["note", "Atlas brief", "Who it is for, Ask the day, Risks"], ["note", "Just words", "Its name only"],
      ["event", "Atlas check-in", expect.stringMatching(/^Every 2 weeks on Tuesday at 9:30/)], ["event", "Ready?", expect.stringMatching(/^2 days before, at 3:00/)],
      ["column", "Before Atlas", "An empty column"], ["column", "After", "An empty column"],
    ]);
    expect(more).toEqual({ task: 0, note: 0, event: 0, column: 0, step: 0, topic: 0 });
    expect(lastDay(items)).toBe("2026-11-27");
    expect(lastDay(items.filter((i) => i.kind !== "task"))).toBe("2026-11-25");
    expect(lastDay([])).toBeNull();
  });
  it("puts the note the team shelf keeps first, and says how much does not fit", () => {
    const many = Array.from({ length: SHAPE_MAX.task + 3 }, (_, i) => ({ id: `t${i}`, title: `T${i}` }));
    const s = shapeOf(raw({ board: { tasks: many }, shelf: ["n_plain"] }));
    expect(s.more.task).toBe(3);
    expect(s.items.filter((i) => i.kind === "note").map((i) => i.title)).toEqual(["Just words", "Atlas brief"]);
    expect(shapeOf({ board: null, notes: [["x", null]], events: [], shapes: [["y", 4]], shelf: [] }).items).toEqual([]);
  });
  it("keeps headings and checklist lines of a note, never its title twice or what was written", () => {
    expect(noteLines("\n\n# Title\ntext\n## One\n* [ ] do\n1. no\n#nohead")).toEqual(["## One", "- [ ] do"]);
  });
});

describe("the name in the words", () => {
  it("gives way wherever it stands as a word of its own", () => {
    expect(withoutName("Atlas: launch ATLAS, not Atlassian. {date}", "Atlas")).toBe("{name}: launch {name}, not Atlassian. date");
    expect(withoutName("C++ (beta) out", "C++ (beta)")).toBe("{name} out");
    expect(withoutName("Same", "")).toBe("Same");
    expect(nameParts("Launch Atlas now", "atlas")).toEqual(["Launch ", " now"]);
  });
});

describe("a set made from it", () => {
  const set = setFrom(shapeOf(raw()).items, ask);
  if (!set) throw new Error("no set");
  const saved = () => parseSaved({ id: "set-1", value: JSON.parse(JSON.stringify(savedValue(set, "Asha", 5))), seq: 3, by: "u_asha", at: 9 });

  it("holds nothing of who did what or what was written", () => {
    expect(JSON.stringify(savedValue(set, "Asha", 5))).not.toMatch(/secret|private|salary|Ben|owe|People in|example|u_/);
    expect(setFrom([], { ...ask, date: "soon" })).toBeNull();
  });
  it("is read back as it was saved", () => {
    expect(saved()).toMatchObject({ by: { id: "u_asha", name: "Asha" }, at: 5, seq: 3, set: { ...set, blurb: "3 tasks, 2 notes, 2 events, 2 columns" } });
  });
  it("starts another project, with the days counted from the new one", () => {
    const own = saved()?.set;
    if (!own) throw new Error("not read");
    const plan = planStarter(own, { name: "Orion", date: "2027-03-26", now: +new Date(2027, 0, 4, 12) }) ?? [];
    expect(plan.map((p) => p.title)).toEqual(["Try Orion with five people", "Launch Orion", "Tidy up", "Orion brief", "Just words", "Orion check-in", "Ready?", "Orion"]);
    expect(plan.filter((p) => p.kind === "task").map((p) => p.due)).toEqual(["2027-03-12", "2027-03-26", undefined]);
    expect(itemLine(plan[2])).toBe("No day");
    expect(itemLine(plan[3])).toBe("Who it is for, Risks");
    for (const p of plan) {
      if (p.kind === "note") { const e = noteEntry(p, 1e12); expect(validNote(e.id, e.value)).toBeNull(); }
      if (p.kind === "event") { const e = eventEntry(p, person).value as { start: number; until?: string; repeat?: string }; expect(eventProblem(e)).toBeNull(); expect(new Date(e.start).getMinutes()).toBe(p.repeat ? 30 : 0); if (p.repeat) { expect(new Date(e.start).getDay()).toBe(2); expect(e.until).toBe("2027-03-23"); expect(itemLine(p)).toMatch(/^Every 2 weeks from /); } }
    }
  });
  it.each(["daily", "weekdays", "weekly", "monthly", "yearly"] as const)("keeps a %s series one that Schedule takes, also when its days have passed", (repeat) => {
    const item: ShapeItem = { kind: "event", id: "e", title: "S", event: event({ repeat, count: 4, start: at(2), end: at(2) + H }) as never };
    const own = setFrom([item], { ...ask, date: "2026-11-28" });
    for (const date of ["2027-01-09", "2027-01-05", "2027-06-01"]) {
      const [p] = planStarter(own as never, { name: "X", date, now: +new Date(2027, 0, 4, 12) }) ?? [];
      const e = eventEntry(p as never, person).value as { start: number };
      expect(eventProblem(e)).toBeNull();
      expect(dayKey(e.start) > "2027-01-04").toBe(true);
      expect(itemLine(p)).toMatch(/^Every .*, 4 times$/);
    }
  });
  it("reads a set a teammate's Mini wrote with care", () => {
    const read = (value: unknown) => parseSaved({ id: "set-x", value, seq: 1, by: "u", at: 7 });
    // The two lists for people: a note that is left out leaves its step without one, and a step keeps its own note, not its number.
    expect(read({ v: 1, name: "S", notes: [{ text: "no title" }, { title: "Brief", text: "" }], steps: [{ text: "Read it", note: 1 }, { text: "Gone", note: 0 }, { text: "Far", note: 9 }, { text: " " }, 4], topics: [{ topic: "Billing", covers: "Invoices", who: { id: "u_x", name: "Xi" } }, { covers: "x" }] })?.set)
      .toMatchObject({ steps: [{ text: "Read it", note: 0 }, { text: "Gone" }, { text: "Far" }], topics: [{ topic: "Billing", covers: "Invoices" }], blurb: "1 note, 3 first steps, 1 topic to ask about" });
    expect(JSON.stringify(read({ v: 1, name: "S", topics: [{ topic: "Billing", who: { id: "u_x", name: "Xi" } }] })?.set)).not.toContain("Xi");
    expect(read(null)).toBeNull();
    expect(read({ v: 1, name: "Empty" })).toBeNull();
    expect(read({ v: 2, name: "Later", tasks: [{ title: "a", day: 0 }] })).toBeNull();
    const s = read({ v: 1, name: `A${"x".repeat(99)}`, dateIn: -4, tasks: [{ title: " a\nb ", day: 1e9 }, { day: 1 }, 7], notes: [{ title: "n", text: 4 }], events: [{ title: "e", kind: "party", day: 0, minutes: 30, at: 600 }, { title: "f", kind: "meeting", day: 0, minutes: 30, at: 600, repeat: "hourly" }, { title: "g", kind: "meeting", day: 0, minutes: 30, at: 600, repeat: "weekly", every: 2.5 }], columns: ["", 3, "C"], at: 1e99, byName: "" });
    expect(s?.set).toMatchObject({ dateIn: 28, tasks: [{ title: "a b", day: null }], notes: [{ title: "n", text: "" }], events: [{ title: "g", repeat: "weekly" }], board: { columns: [{ title: "C" }] } });
    expect(s?.set.name).toHaveLength(40);
    expect(s?.set.events[0]).not.toHaveProperty("every");
    expect(s?.by.name).toBe("A teammate");
  });
});
