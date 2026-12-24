// The story so far: what is told, in which week, and in which words.
import { describe, expect, it } from "vitest";
import { hasPast, nextDay, storyOf, weekName, weekOf, type Entry, type Sources } from "./storySoFar";

// A Wednesday at noon.
const NOW = new Date(2026, 11, 16, 12).getTime(), DAY = 864e5;
const at = (days: number, hour = 10) => new Date(2026, 11, 16 + days, hour).getTime();
const key = (days: number) => { const d = new Date(at(days)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const person = (id: string, name: string) => ({ id, name });
const entry = (id: string, value: unknown, by = "u_a"): Entry => ({ id, value, by, at: 1 });
const board = (...tasks: object[]) => ({ board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: tasks.map((t, i) => ({ id: `t${i}`, title: `Task ${i}`, column: "todo", ...t })) });
const event = (start: number, o: object = {}) => ({ title: "Kickoff", kind: "meeting", start, end: start + 36e5, host: person("u_a", "Asha"), attendees: [person("u_a", "Asha"), person("u_b", "Ben")], ...o });
const src = (o: Partial<Sources> = {}): Sources => ({ board: board(), milestones: null, updates: null, notes: [], events: [], shelf: [], started: null, names: new Map([["u_a", "Asha"], ["u_b", "Ben"]]), ...o });
const rows = (s: Sources) => storyOf(s, NOW).weeks.map((w) => [w.name, ...w.moments.map((m) => `${m.title}: ${m.sub}`)]);

describe("the story so far", () => {
  it("puts what happened into weeks that start on Monday, the newest first", () => {
    expect(new Date(weekOf(NOW)).getDate()).toBe(14);
    expect(weekOf(at(-3))).toBe(new Date(2026, 11, 7).getTime());
    expect(weekName(weekOf(at(-20)), NOW)).toMatch(/^Week of /);
    expect(rows(src({
      board: board({ title: "Book the room", column: "done", updatedAt: at(-1), assignee: "user:u_b" }, { title: "Pick a name", column: "done", updatedAt: at(-9) }),
      notes: [entry("n1", { text: "# Brief\nwords", createdAt: at(-8) }), entry("n2", { text: "Gone", createdAt: at(-8), trashedAt: 5 }), entry("n3", { text: "", createdAt: at(-8) })],
      started: { name: "Launch", by: "Asha", at: at(-9, 8) },
    }))).toEqual([
      ["This week", "Book the room: Ben, finished, last changed yesterday"],
      ["Last week", "Brief: Last written by Asha", expect.stringMatching(/^Pick a name: Finished, last changed /), expect.stringMatching(/^Asha started it with “Launch”: /)],
    ]);
  });

  it("says what a week comes to", () => {
    const [w] = storyOf(src({ board: board({ column: "done", updatedAt: at(-1) }, { column: "done", updatedAt: at(-1) }), milestones: { milestones: [{ id: "m", title: "Beta", status: "closed", updatedAt: at(-1) }] }, events: [entry("e", event(at(-2)))] }), NOW).weeks;
    expect(w.said).toBe("1 milestone closed, 2 tasks finished, 1 event on the calendar");
  });

  it("tells a series once in a week, with how often it was", () => {
    const daily = storyOf(src({ events: [entry("e", event(at(-9), { title: "Standup", repeat: "weekdays" }))] }), NOW);
    expect(daily.weeks.map((w) => w.moments.map((m) => m.sub))).toEqual([["3 times, Asha and Ben"], ["5 times, Asha and Ben"]]);
    // What comes next is there once too, and the one that has not ended yet is not the past.
    expect(daily.next).toMatchObject([{ kind: "meeting", title: "Standup", day: key(1) }]);
    const now = storyOf(src({ events: [entry("e", event(NOW - 6e5))] }), NOW);
    expect([now.weeks.length, now.next[0].sub]).toEqual([0, "On now, Asha and Ben"]);
  });

  it("says what is next by its day: milestones always, tasks and events for three weeks, and what is late", () => {
    const s = storyOf(src({
      board: board({ title: "Send invites", due: key(2), assignee: "user:u_b" }, { title: "Far off", due: key(40) }, { title: "Print", due: key(-1) }, { title: "No day" }),
      milestones: { milestones: [{ id: "m1", title: "Go live", status: "open", dueDate: key(60), totalTasks: 4, doneTasks: 1 }, { id: "m2", title: "Some day", status: "open", dueDate: null }] },
      events: [entry("e", event(at(2)))],
    }), NOW);
    expect(s.next.map((n) => [n.title, n.sub.replace(/^.*[AP]M|^\d.*?,/, "time"), n.late])).toEqual([["Print", "Nobody has this yet", true], ["Kickoff", expect.stringContaining("Asha and Ben"), false], ["Send invites", "Ben", false], ["Go live", "Milestone, 1 of 4 tasks finished", false]]);
    expect(nextDay(s.next[0], NOW)).toBe("Was due yesterday");
    expect([s.done, s.open, s.moreNext]).toEqual([0, 4, 0]);
  });

  it("keeps the milestones when there is more next than fits", () => {
    const s = storyOf(src({ board: board(...Array.from({ length: 9 }, (_, i) => ({ due: key(i) }))), milestones: { milestones: [{ id: "m", title: "Go live", status: "open", dueDate: key(90) }] } }), NOW);
    expect([s.next.length, s.next.at(-1)?.title, s.moreNext]).toEqual([6, "Go live", 4]);
  });

  it("puts the latest update on top and the ones before it in their weeks", () => {
    const update = (id: string, days: number, o: object) => ({ id, createdAt: at(days), title: `Update ${id}`, body: "All\r\nwell", health: "on_track", author: { name: "Asha" }, ...o });
    const s = storyOf(src({ updates: { updates: [update("a", -8, { health: "at_risk" }), update("b", -1, {}), update("c", 1, {}), { id: "d", createdAt: at(-2) }] } }), NOW);
    expect(s.stands).toEqual({ title: "Update b", body: "All\nwell", health: "on_track", by: "Asha", at: at(-1) });
    expect(s.weeks.map((w) => w.moments.map((m) => m.sub))).toEqual([["Update by Asha, at risk"]]);
  });

  it("tells a note that is on the shelf once, and anything else that was put there", () => {
    const s = src({ notes: [entry("n1", { text: "Brief", createdAt: at(-1) })], shelf: [{ app: "dev.mini.notes", key: "n1", title: "Brief", at: at(-1), by: "Ben" }, { app: "dev.mini.canvas", key: "c1", view: "main", title: "Map", at: at(-1, 9), by: "Ben" }] });
    expect(rows(s)).toEqual([["This week", "Brief: Last written by Asha, on the team shelf", "Map: Put on the team shelf by Ben"]]);
    expect(storyOf(s, NOW).weeks[0].moments[1].goes).toEqual({ app: "dev.mini.canvas", key: "c1", view: "main" });
  });

  it("leaves out what does not read right, what is older than a year and what has not happened", () => {
    const bad = storyOf(src({ board: "no", milestones: [1], updates: { updates: [null, { createdAt: "x" }] }, notes: [entry("n", 4), entry("m", { text: "Old", createdAt: at(-400) }), entry("o", { text: "Soon", createdAt: NOW + DAY })], events: [entry("e", { title: 3 })] }), NOW);
    expect(bad).toEqual({ stands: null, done: 0, open: 0, next: [], moreNext: 0, weeks: [] });
    expect(hasPast(bad)).toBe(false);
    expect(hasPast(storyOf(src({ started: { name: "Launch", by: "Asha", at: at(-1) } }), NOW))).toBe(false);
  });
});
