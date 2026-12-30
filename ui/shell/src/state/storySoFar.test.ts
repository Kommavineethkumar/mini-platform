// The story so far: what is told, in which week, and in which words.
import { describe, expect, it } from "vitest";
import { sessionId } from "../../../../apps/schedule/src/sessionId";
import { KINDS, KIND_LABEL, sessionProblem, SESSION_ID } from "../../../../apps/creative/src/model";
import { hasPast, nextDay, sessionOf, storyOf, weekName, weekOf, type Entry, type Sources } from "./storySoFar";

// A Wednesday at noon.
const NOW = new Date(2026, 11, 16, 12).getTime(), DAY = 864e5;
const at = (days: number, hour = 10) => new Date(2026, 11, 16 + days, hour).getTime();
const key = (days: number) => { const d = new Date(at(days)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const person = (id: string, name: string) => ({ id, name });
const entry = (id: string, value: unknown, by = "u_a"): Entry => ({ id, value, by, at: 1 });
const board = (...tasks: object[]) => ({ board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: tasks.map((t, i) => ({ id: `t${i}`, title: `Task ${i}`, column: "todo", ...t })) });
const event = (start: number, o: object = {}) => ({ title: "Kickoff", kind: "meeting", start, end: start + 36e5, host: person("u_a", "Asha"), attendees: [person("u_a", "Asha"), person("u_b", "Ben")], ...o });
const session = (days: number, o: object = {}) => ({ title: "Pricing ideas", kind: "brainstorm", by: person("u_a", "Asha"), at: at(days), ...o });
/** One listed with the time of an event. */
const planned = (start: number, o: object = {}) => session(-12, { title: "Kickoff", kind: "meeting", starts: start, ends: start + 36e5, ...o });
const src = (o: Partial<Sources> = {}): Sources => ({ board: board(), milestones: null, updates: null, notes: [], events: [], sessions: [], shelf: [], started: null, names: new Map([["u_a", "Asha"], ["u_b", "Ben"]]), ...o });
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

  it("says what is under way before what is next: begun, open, what was touched last first", () => {
    const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
    const t = (id: string, column: string, more = {}) => ({ id, title: id, column, updatedAt: at(-1), ...more });
    const s = storyOf(src({ board: { board: { columns }, tasks: [t("old", "doing", { updatedAt: at(-3) }), t("new", "doing", { due: key(-1), assignee: "user:a", assigneeLabel: "Asha" }), t("waits", "todo", { due: key(1) }), t("over", "done")] } }), NOW);
    expect(s.under.map((n) => [n.title, n.late, n.day])).toEqual([["new", true, key(-1)], ["old", false, ""]]);
    expect(s.under.map((n) => n.sub)).toEqual([expect.stringContaining("Doing"), "Nobody has this, Doing"]);
    // One place for each: what is under way is not said again under what is next.
    expect([s.next.map((n) => n.title), s.moreUnder]).toEqual([["waits"], 0]);
    const many = storyOf(src({ board: { board: { columns }, tasks: Array.from({ length: 20 }, (_, i) => t(`t${i}`, "doing")) } }), NOW);
    expect(many.under.length + many.moreUnder).toBe(20);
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
    expect(bad).toEqual({ stands: null, done: 0, open: 0, under: [], moreUnder: 0, next: [], moreNext: 0, weeks: [] });
    expect(hasPast(bad)).toBe(false);
    expect(hasPast(storyOf(src({ started: { name: "Launch", by: "Asha", at: at(-1) } }), NOW))).toBe(false);
  });

  it("tells a Creative session by its kind and title, when it took place, and opens it", () => {
    const s = src({ sessions: [entry("c1", session(-1)), entry("ev", planned(at(-9), { title: "Which name", kind: "review" })), entry("c2", session(-1, { title: "Build session · Dec 15", kind: "build", at: at(-1, 9) }))] });
    expect(rows(s)).toEqual([["This week", "Brainstorm: Pricing ideas: Session, yesterday", "Build session · Dec 15: Session, yesterday"], ["Last week", expect.stringMatching(/^Review: Which name: Session, /)]]);
    const [week] = storyOf(s, NOW).weeks;
    expect(week.moments[0]).toMatchObject({ kind: "session", at: at(-1), goes: { app: "dev.mini.creative", key: "c1" } });
    expect(week.said).toBe("2 sessions in Creative");
  });

  it("tells a session once when it is on the team shelf too", () => {
    const shelf = [{ app: "dev.mini.creative", key: "c1", title: "Pricing ideas", at: at(-1), by: "Ben" }];
    expect(rows(src({ sessions: [entry("c1", session(-1))], shelf }))).toEqual([["This week", "Brainstorm: Pricing ideas: Session, yesterday, on the team shelf"]]);
  });

  it("leaves out a session that is on now or still to come: its event is under what is next", () => {
    const start = NOW - 6e5, s = storyOf(src({ events: [entry("on", event(start)), entry("soon", event(at(2)))], sessions: [entry("on", planned(start)), entry("soon", planned(at(2)))] }), NOW);
    expect([s.weeks, s.next.map((n) => n.key)]).toEqual([[], ["event:on", "event:soon"]]);
  });

  it("tells an event that was held as a session once, by the session", () => {
    const s = src({ events: [entry("Ev_1", event(at(-1))), entry("e2", event(at(-1, 9), { title: "Lunch" }))], sessions: [entry("ev_1", planned(at(-1)))] });
    expect(storyOf(s, NOW).weeks.map((w) => w.moments.map((m) => m.key))).toEqual([["session:ev_1", `event:e2@${weekOf(NOW)}`]]);
  });

  it("has the whole days of a teammate far away on their dates", () => {
    // The 18th in Kiritimati, 14 hours ahead of UTC: its midnight is on the 17th nearly everywhere else.
    const start = Date.UTC(2026, 11, 18) - 14 * 36e5, s = src({ events: [entry("e", event(start, { title: "Offsite", end: start + DAY, zone: "Pacific/Kiritimati" }))] });
    expect(storyOf(s, NOW).next).toMatchObject([{ title: "Offsite", day: key(2), sub: "All day, Asha and Ben" }]);
  });

  it("knows the session of a repeating event whose day is another one here", () => {
    // It keeps the clock of a place far ahead: each time is there on the next day, and the session's id has that day.
    const start = at(-8, 20), zone = "Pacific/Kiritimati", there = (d: number) => entry(`e.${new Date(at(d, 20) + 14 * 36e5).toISOString().slice(0, 10).replace(/-/g, "")}`, planned(at(d, 20), { title: "Standup" }));
    const s = src({ events: [entry("e", event(start, { title: "Standup", repeat: "daily", count: 2, zone }))], sessions: [there(-8), there(-7)] });
    expect(storyOf(s, NOW).weeks.flatMap((w) => w.moments.map((m) => m.kind))).toEqual(["session", "session"]);
  });

  it("takes only the days of a series that were held as sessions out of it", () => {
    const daily = entry("e", event(at(-9), { title: "Standup", repeat: "weekdays" })), day = (d: number) => entry(sessionId("e", true, at(d)), planned(at(d), { title: "Standup" }));
    const weeks = storyOf(src({ events: [daily], sessions: [day(0), day(-7)] }), NOW).weeks.map((w) => w.moments.map((m) => [m.kind, m.at, m.sub]));
    expect(weeks).toEqual([[["session", at(0), "Session, today"], ["meeting", at(-1), "2 times, Asha and Ben"]], [["meeting", at(-5), "4 times, Asha and Ben"], ["session", at(-7), expect.any(String)]]]);
  });

  it("knows the session of a day opened by someone whose clock said another day", () => {
    const s = src({ events: [entry("e", event(at(-1), { repeat: "weekly" }))], sessions: [entry(sessionId("e", true, at(-2)), planned(at(-1)))] });
    expect(storyOf(s, NOW).weeks.map((w) => w.moments.map((m) => m.kind))).toEqual([["session"]]);
  });

  it("keeps both when the event and the session are not surely the same", () => {
    const kinds = (events: Entry[], sessions: Entry[]) => storyOf(src({ events, sessions }), NOW).weeks.flatMap((w) => w.moments.map((m) => m.kind)).sort();
    // Moved to another day since; a session that does not say when it was; one with only the same title; two events with one id between them.
    expect(kinds([entry("e", event(at(-1)))], [entry("e", planned(at(-2)))])).toEqual(["meeting", "session"]);
    expect(kinds([entry("e", event(at(-1)))], [entry("e", session(-1))])).toEqual(["meeting", "session"]);
    expect(kinds([entry("e", event(at(-1)))], [entry("c1", planned(at(-1)))])).toEqual(["meeting", "session"]);
    expect(kinds([entry("E#1", event(at(-1))), entry("e-1", event(at(-1)))], [entry("e-1", planned(at(-1)))])).toEqual(["meeting", "meeting", "session"]);
  });

  it("reads a listed session as Creative does", () => {
    const by = person("u_a", "Asha"), from = { session: "c0", title: "First", kind: "review", makers: [by], people: 2, cards: 400 }, ok = [...KINDS.map((kind) => session(-1, { kind })), planned(at(-1)), session(-1, { from }), session(-1, { title: "x".repeat(120) })];
    const bad = [null, 4, [], {}, session(-1, { title: " " }), session(-1, { title: "x".repeat(121) }), session(-1, { title: 3 }), session(-1, { kind: "party" }), session(-1, { by: null }), session(-1, { by: { ...by, name: "" } }), session(-1, { by: { ...by, name: "x".repeat(121) } }), session(-1, { by: { ...by, id: "x".repeat(257) } }), session(-1, { at: "now" }), session(-1, { at: -1 }), session(-1, { starts: 5 }), session(-1, { ends: 5 }), session(-1, { starts: 5, ends: 5 }), ...[3, { ...from, session: "C" }, { ...from, title: "" }, { ...from, kind: "party" }, { ...from, makers: Array(9).fill(by), people: 9 }, { ...from, makers: [{}] }, { ...from, people: 0 }, { ...from, people: 10_001 }, { ...from, cards: 401 }].map((x) => session(-1, { from: x }))];
    for (const value of [...ok, ...bad]) expect(sessionOf({ id: "c1", value }) === null, JSON.stringify(value)?.slice(0, 80)).toBe(sessionProblem(value) !== null);
    expect(ok.filter((value) => !sessionOf({ id: "c1", value }))).toEqual([]);
    expect(KINDS.map((kind) => sessionOf({ id: "c1", value: session(-1, { kind }) })?.kind)).toEqual(KINDS.map((k) => KIND_LABEL[k]));
    for (const id of ["c1", "a.b_c-1", "", "C1", "../x", "-a", "x".repeat(61), "x".repeat(62)]) expect(sessionOf({ id, value: session(-1) }) !== null, id).toBe(SESSION_ID.test(id));
    expect(storyOf(src({ sessions: bad.map((v, i) => entry(`c${i}`, v)) }), NOW).weeks).toEqual([]);
  });
});
