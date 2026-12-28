// How things on a board are now (thingReads.ts), with the four apps played by a few lines: each answer is parsed strictly, "gone" is
// said only by an app that answered about everything, and any other failure is "can't be read". And what the picker lists.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dueInfo } from "../../teamboard/src/core";
import { formatBytes } from "../../files/src/core";
import { LIST_MAX } from "../src/boardTasks";
import { clockRange, eventNow, EVENTS_PRIVATE, findThings, noteNow, offeredKinds, READS, readEvents, readThings, sizeWords, type ReadAt } from "../src/thingReads";
import { THING_KINDS, thingKey, type KnownThing, type Thing, type ThingKind, type ThingState } from "../src/things";

const NOW = new Date(2026, 11, 24, 12, 0).getTime(), HOUR = 3_600_000;
const EVERY = new Set([...Object.values(READS), "notes.list.v1", "notes.search.v1", "files.search.v1", "files.widget.recent.v1"]);
const HERE = { workspace: "ws_1", project: "p1" };
type Answer = unknown | ((input: Record<string, unknown>) => unknown);
let apps: Record<string, Answer>;
const asked = vi.fn();
const at = (o: Partial<ReadAt> = {}): ReadAt => ({ here: HERE, offered: EVERY, now: NOW, ask: async (action, input) => {
  asked(action, input);
  const a = apps[action];
  if (a instanceof Error) throw a;
  return typeof a === "function" ? a(input) : a;
}, ...o });
const coded = (code: string, message = "No.") => Object.assign(new Error(message), { code });
const one = async (t: Thing, o: Partial<ReadAt> = {}): Promise<ThingState | undefined> => (await readThings([t], at(o))).get(thingKey(t));
const known = async (t: Thing): Promise<KnownThing> => { const s = await one(t); if (s?.is !== "known") throw new Error(JSON.stringify(s)); return s; };

const BOARD = { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] };
const task = (o: object = {}) => ({ id: "t1", title: "Fix login", columnId: "doing", assignee: "Ben", due: "2026-12-24", ...o });
const TASK: Thing = { kind: "task", id: "t1", title: "Old" }, NOTE: Thing = { kind: "note", id: "n1", title: "Old" }, FILE: Thing = { kind: "file", path: "papers/a.pdf", title: "a.pdf" };
const event = (day: string, o: object = {}) => ({ id: "e1", title: "Standup", day, start: `${day}T14:00`, end: `${day}T15:30`, ...o });
const EVENT: Thing = { kind: "event", id: "e1", day: "2026-12-27", title: "Old" };
/** Schedule as it answers: the events of the days asked for. */
const schedule = (rows: { day: string; [k: string]: unknown }[], more: object = {}) => (i: Record<string, unknown>) => ({ events: rows.filter((r) => r.day >= String(i.from) && r.day <= String(i.to)), truncated: false, ...more });
beforeEach(() => { apps = {}; asked.mockReset(); });

describe("a task", () => {
  it("says its column, who has it and when it is due", async () => {
    apps[READS.task] = { board: BOARD, tasks: [task()] };
    expect(await one(TASK)).toEqual({ is: "known", title: "Fix login", line: "Ben · Due today", state: "Doing" });
    apps[READS.task] = { board: BOARD, tasks: [task({ assignee: null, due: "2026-12-25" })] };
    expect((await known(TASK)).line).toBe("Nobody has it yet · Due tomorrow");
    apps[READS.task] = { board: BOARD, tasks: [task({ due: "2026-12-20" })] };
    expect(await known(TASK)).toMatchObject({ line: "Overdue 4 days · Ben", late: "Overdue 4 days" });
    apps[READS.task] = { board: BOARD, tasks: [task({ columnId: "done", due: "2026-12-20" })] };
    expect(await one(TASK)).toEqual({ is: "known", title: "Fix login", line: "Ben", state: "Done", done: true });
    apps[READS.task] = { board: BOARD, tasks: [task({ columnId: "done", assignee: null })] };
    expect((await known(TASK)).line).toBe("");
  });
  it("counts how late it is as the Board itself does", async () => {
    for (const due of ["2026-12-23", "2026-12-11", "2026-12-10", "2026-11-01", "2026-09-25", "2026-08-01"]) {
      apps[READS.task] = { board: BOARD, tasks: [task({ due })] };
      expect((await known(TASK)).late, due).toBe(dueInfo(due, "2026-12-24")?.label);
    }
  });
  it("is gone only when the Board listed everything it has", async () => {
    apps[READS.task] = { board: BOARD, tasks: [] };
    expect(await one(TASK)).toEqual({ is: "gone" });
    apps[READS.task] = { board: BOARD, tasks: Array.from({ length: LIST_MAX }, (_, i) => task({ id: `x${i}` })) };
    expect(await one(TASK)).toEqual({ is: "unread", why: "Board can't be read now" });
  });
});

describe("a note", () => {
  it("shows its title, its first words after it and when it was edited", async () => {
    apps[READS.note] = { note: { id: "n1", title: "Plan", text: "# Plan\n\n- [ ] Ship **the** card\n> by [Friday](https://a.co)", updatedAt: NOW - 2 * HOUR } };
    expect(await one(NOTE)).toEqual({ is: "known", title: "Plan", line: "Ship the card, by Friday", when: "Edited 2 h ago", mark: String(NOW - 2 * HOUR), more: true });
    expect(noteNow({ text: "Only this" }, NOW)).toEqual({ is: "known", title: "Only this", line: "" });
    expect(noteNow({ text: "Plan\nBook it.\nWho comes?\n- Asha\n- Theo" }, NOW)?.line).toBe("Book it. Who comes? Asha, Theo");
    expect(noteNow({ title: "x" }, NOW)).toBeNull();
  });
  it("is gone by the words Notes itself uses, and by nothing else", async () => {
    const notes = readFileSync(new URL("../../notes/src/worker.ts", import.meta.url), "utf8");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the words as Notes' own code has them
    for (const said of ["No note with id ${id}", "That note is in Trash"]) {
      expect(notes).toContain(said);
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the same
      apps[READS.note] = coded("worker_error", said.replace("${id}", "n1"));
      expect(await one(NOTE), said).toEqual({ is: "gone" });
    }
    for (const e of [coded("timeout"), coded("not_found", "No installed app provides notes.get.v1 here."), coded("worker_error", "No note with id n2"), new Error("Mini is locked")]) {
      apps[READS.note] = e;
      expect(await one(NOTE)).toEqual({ is: "unread", why: "Notes can't be read now" });
    }
  });
  it("asks for four at once at most, and one that fails says nothing about the others", async () => {
    let running = 0, most = 0;
    apps[READS.note] = async (i: Record<string, unknown>) => { most = Math.max(most, ++running); await new Promise((r) => setTimeout(r, 1)); running--; if (i.id === "n3") throw coded("timeout"); return { note: { id: i.id, text: String(i.id) } }; };
    const all = Array.from({ length: 9 }, (_, i): Thing => ({ kind: "note", id: `n${i}`, title: "x" })), read = await readThings(all, at());
    expect(most).toBe(4);
    expect(all.map((t) => read.get(thingKey(t))?.is)).toEqual(["known", "known", "known", "unread", "known", "known", "known", "known", "known"]);
  });
});

describe("an event", () => {
  it("says its day and time, and how far off it is", async () => {
    apps[READS.event] = schedule([event("2026-12-27")]);
    expect(await one(EVENT)).toMatchObject({ is: "known", title: "Standup", state: "In 3 days", day: "2026-12-27" });
    const now = (day: string, o: object = {}) => { const [e] = readEvents({ events: [event(day, o)] })?.events ?? []; if (!e) throw new Error("no event"); return eventNow(e, NOW).state; };
    expect(now("2026-12-24")).toMatch(/^Today (2 PM|14:00)$/);
    expect(now("2026-12-25")).toMatch(/^Tomorrow /);
    expect(now("2026-12-24", { start: "2026-12-24T11:00", end: "2026-12-24T13:00" })).toBe("On now");
    expect(now("2026-12-23")).toBe("Over");
  });
  it("says a time as one range, on the person's own clock", () => {
    const d = (h: number, m = 0, day = 28) => new Date(2026, 11, day, h, m), said = (a: Date, b: Date) => clockRange(a, b).replace(/\s/g, " ");
    expect(said(d(9, 30), d(10, 15))).toMatch(/^(9:30–10:15 AM|09:30–10:15)$/);
    expect(said(d(14), d(15))).toMatch(/^(2–3 PM|14:00–15:00)$/);
    expect(said(d(23), d(1, 0, 29))).toMatch(/^(11 PM–1 AM|23:00–01:00)$/);
    const real = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, "formatRange");
    try { Object.defineProperty(Intl.DateTimeFormat.prototype, "formatRange", { configurable: true, value: undefined }); expect(said(d(9, 30), d(10, 15))).toMatch(/^(9:30 AM–10:15 AM|09:30–10:15)$/); }
    finally { if (real) Object.defineProperty(Intl.DateTimeFormat.prototype, "formatRange", real); }
  });
  it("asks once for days that are near each other", async () => {
    apps[READS.event] = schedule([event("2026-12-27"), event("2027-01-10"), event("2027-06-01")]);
    const all = ["2026-12-27", "2027-01-10", "2027-06-01"].map((day): Thing => ({ ...EVENT, day }) as Thing), read = await readThings(all, at());
    expect(all.map((t) => read.get(thingKey(t))?.is)).toEqual(["known", "known", "known"]);
    expect(asked.mock.calls.map(([, i]) => [i.from, i.to])).toEqual([["2026-12-27", "2027-01-10"], ["2027-06-01", "2027-06-01"]]);
  });
  it("follows one that was moved, and says where it is now", async () => {
    apps[READS.event] = schedule([event("2027-01-05")]);
    expect(await one(EVENT)).toMatchObject({ is: "known", day: "2027-01-05" });
    expect(asked).toHaveBeenLastCalledWith(READS.event, { from: "2026-12-12", to: "2027-01-11", limit: 100 });
  });
  it("is gone only from a list that names everything", async () => {
    apps[READS.event] = schedule([]);
    expect(await one(EVENT)).toEqual({ is: "gone" });
    for (const [rows, more] of [[[], { truncated: true }], [[], { incomplete: true }], [[{ day: "2026-12-28", start: "2026-12-28T09:00", end: "2026-12-28T10:00", title: "A private event", busy: true }], {}]] as const) {
      apps[READS.event] = schedule([...rows], more);
      expect(await one(EVENT)).toEqual({ is: "unread", why: "Can't find it in Schedule" });
    }
    apps[READS.event] = { events: [], problem: "Mini is locked. Unlock it, then ask again." };
    expect(await one(EVENT)).toEqual({ is: "unread", why: "Schedule can't be read now" });
  });
  it("asks for the day itself when a month was cut short", async () => {
    const other: Thing = { ...EVENT, id: "e2", day: "2027-01-20" } as Thing, rows = schedule([event("2026-12-27")]);
    apps[READS.event] = (i: Record<string, unknown>) => (i.from === i.to ? rows(i) : { events: [], truncated: true });
    const read = await readThings([EVENT, other], at());
    expect([read.get(thingKey(EVENT))?.is, read.get(thingKey(other))?.is]).toEqual(["known", "unread"]);
  });
  it("never shows one that is private or busy", async () => {
    apps[READS.event] = schedule([event("2026-12-27", { private: true })]);
    expect((await one(EVENT))?.is).toBe("unread");
  });
});

describe("a file", () => {
  it("says its folder, its size and when it was edited, from one look at the folder", async () => {
    apps[READS.file] = { entries: [{ path: "papers/a.pdf", kind: "file", size: 12_400, mtime: NOW - 60_000 }, { path: "papers/b.txt", kind: "file", size: 1, mtime: null }] };
    expect(await one(FILE)).toEqual({ is: "known", title: "a.pdf", line: "papers · 12.1 KB", when: "Edited 1 min ago", mark: `${NOW - 60_000}:12400`, size: 12_400, more: true });
    asked.mockClear();
    const b: Thing = { kind: "file", path: "papers/b.txt", title: "b" }, read = await readThings([FILE, b], at());
    expect(read.get(thingKey(b))).toEqual({ is: "known", title: "b.txt", line: "papers · 1 byte", mark: ":1", size: 1, more: true });
    expect(asked.mock.calls).toEqual([[READS.file, { path: "papers", includeHidden: true }]]);
    expect([999, 1_250_000, 3e9].map(sizeWords)).toEqual(["999 bytes", "1.2 MB", "2.8 GB"]);
    for (const n of [2048, 63_000, 1_048_000, 5e7]) expect(sizeWords(n)).toBe(formatBytes(n));
  });
  it("is gone when its folder is there without it, or is gone too", async () => {
    apps[READS.file] = { entries: [] };
    expect(await one(FILE)).toEqual({ is: "gone" });
    apps[READS.file] = coded("not_found");
    expect(await one(FILE)).toEqual({ is: "gone" });
    for (const bad of [coded("forbidden"), { entries: "no" }, { entries: [{ path: "papers/a.pdf", kind: "file", blocked: true }] }]) { apps[READS.file] = bad; expect((await one(FILE))?.is).toBe("unread"); }
  });
});

describe("what is inside, before it is read", () => {
  it("is told from its last version, and only whether there is more than a small card shows", async () => {
    apps[READS.task] = { board: BOARD, tasks: [task({ updatedAt: 5, notes: "Long words", labels: [] })] };
    const t = await known(TASK);
    expect(t).toMatchObject({ mark: "5", more: true });
    expect(JSON.stringify(t)).not.toContain("Long words");
    apps[READS.task] = { board: BOARD, tasks: [task({ updatedAt: 6, labels: [] })] };
    expect(await known(TASK)).not.toHaveProperty("more");
    const mark = async (o: object) => { apps[READS.event] = schedule([event("2026-12-27", o)]); return known(EVENT); };
    const a = await mark({ people: ["Asha"], notes: "Bring numbers" }), b = await mark({ people: ["Asha", "Ben"], notes: "Bring numbers" });
    expect([a.more, a.mark !== b.mark, (await mark({ people: [], notes: "" })).more]).toEqual([true, true, undefined]);
    expect(JSON.stringify(a)).not.toMatch(/Asha|numbers/);
    expect(noteNow({ text: "Plan\nShort." }, NOW)).not.toHaveProperty("more");
  });
  it("has the columns a task can go to only where the Board can be asked to move it", async () => {
    apps[READS.task] = { board: BOARD, tasks: [task()] };
    expect(await known(TASK)).not.toHaveProperty("moves");
    expect(((await one(TASK, { offered: new Set([...EVERY, "teamboard.task.update.v1"]) })) as KnownThing).moves).toMatchObject({ at: "doing" });
  });
});

describe("where an app or a place is another", () => {
  it("says that an app is off or not installed, and asks it nothing", async () => {
    expect(await one(NOTE, { offered: new Set([READS.task]) })).toEqual({ is: "unread", why: "Notes is off or not installed", off: true });
    expect(await one(NOTE, { offered: null })).toEqual({ is: "unread", why: "Notes can't be read now" });
    expect(asked).not.toHaveBeenCalled();
  });
  it("asks nothing about a thing of another workspace, and never calls one of another project gone", async () => {
    apps[READS.task] = { board: BOARD, tasks: [] };
    expect(await one({ ...TASK, place: { workspace: "ws_2" } })).toEqual({ is: "unread", why: "From another workspace" });
    expect(asked).not.toHaveBeenCalled();
    expect(await one({ ...TASK, place: { workspace: "ws_1" } })).toEqual({ is: "unread", why: "From another project" });
    apps[READS.task] = { board: BOARD, tasks: [task()] };
    expect((await one({ ...TASK, place: { workspace: "ws_1" } }))?.is).toBe("known");
  });
  it("gives every thing a state whatever comes back", async () => {
    const all = [TASK, NOTE, EVENT, FILE];
    for (const bad of [undefined, null, 4, "x", [], {}, { tasks: 1, events: 1, entries: 1, note: 1, board: {} }]) {
      for (const action of Object.values(READS)) apps[action] = bad;
      const read = await readThings(all, at());
      expect(all.map((t) => read.get(thingKey(t))?.is), JSON.stringify(bad)).toEqual(["unread", "unread", "unread", "unread"]);
    }
  });
});

describe("what can be added", () => {
  const titles = async (kind: ThingKind, query = "", o: Partial<ReadAt> = {}) => (await findThings(kind, query, at(o))).rows.map((f) => f.thing.title);
  it("lists only the apps that are here, and on a shared board tasks and records, which Mini lists itself", () => {
    expect(offeredKinds(EVERY, false)).toEqual(["task", "note", "event", "file", "work", "setup", "app", "session", "record"]);
    expect(offeredKinds(new Set([READS.note]), false)).toEqual(["note", "record"]);
    expect([offeredKinds(EVERY, true), offeredKinds(null, false)]).toEqual([["task", "record"], ["record"]]);
  });
  it("lists my open tasks, else any open one, and those that match", async () => {
    apps[READS.task] = (i: Record<string, unknown>) => ({ board: BOARD, tasks: i.assignee === "me" ? [task({ title: "Mine" }), task({ id: "t2", title: "Mine, done", columnId: "done" })] : [task({ title: "Any" })] });
    expect(await titles("task")).toEqual(["Mine"]);
    apps[READS.task] = (i: Record<string, unknown>) => { if (i.assignee) throw coded("invalid_input"); return { board: BOARD, tasks: [task({ title: "Any" }), task({ id: "t2", title: "Over", columnId: "done" })] }; };
    expect(await titles("task")).toEqual(["Any"]);
    expect(await titles("task", "ov")).toEqual(["Any", "Over"]);
    expect(asked).toHaveBeenLastCalledWith(READS.task, { limit: 60, query: "ov" });
  });
  it("marks each with the place it is from", async () => {
    apps["notes.list.v1"] = { notes: [{ id: "n1", title: "Plan", text: "x", updatedAt: NOW }] };
    expect(await findThings("note", "", at())).toEqual({ rows: [{ thing: { kind: "note", id: "n1", title: "Plan", place: HERE }, sub: "Edited just now" }] });
  });
  it("lists the events of the next days that are not over, never a private or busy one", async () => {
    const rows = [event("2026-12-24", { id: "a", title: "Over", start: "2026-12-24T09:00", end: "2026-12-24T10:00" }), event("2026-12-25", { id: "b" }), event("2026-12-26", { id: "c", title: "Mine", private: true }), { ...event("2026-12-26"), id: undefined, busy: true }];
    apps[READS.event] = schedule(rows);
    expect(await titles("event")).toEqual(["Standup"]);
    expect(await titles("event", "stand UP")).toEqual(["Standup"]);
    expect(await titles("event", "lunch")).toEqual([]);
  });
  it("says why no event is listed when Schedule gives only busy times, and nothing when some can be", async () => {
    const busy = (day: string) => ({ title: "A private event", day, start: `${day}T14:00`, end: `${day}T15:00`, busy: true });
    apps[READS.event] = schedule([busy("2026-12-26")]);
    for (const q of ["", "dentist"]) expect(await findThings("event", q, at())).toEqual({ rows: [], note: EVENTS_PRIVATE });
    apps[READS.event] = schedule([busy("2026-12-26"), event("2026-12-26")]);
    expect(await findThings("event", "", at())).not.toHaveProperty("note");
    // Over already, or none at all: there is nothing to explain.
    for (const rows of [[{ ...busy("2026-12-24"), start: "2026-12-24T09:00", end: "2026-12-24T10:00" }], []]) { apps[READS.event] = schedule(rows); expect(await findThings("event", "", at())).toEqual({ rows: [] }); }
  });
  it("lists recent files, their sizes in the words of a card, and a name that matches before words inside", async () => {
    apps["files.widget.recent.v1"] = { kind: "list", items: [{ title: "a.pdf", subtitle: "…/old/papers · 812 B", open: { params: { path: "work/old/papers/a.pdf" } } }, { subtitle: "3.1 KB", open: { params: { path: "b.csv" } } }, { open: { params: { path: "../x" } } }] };
    expect((await findThings("file", "", at())).rows.map((f) => [f.thing.title, f.sub])).toEqual([["a.pdf", "papers · 812 bytes"], ["b.csv", "Workspace · 3.1 KB"]]);
    expect(asked).toHaveBeenCalledTimes(1);
    apps["files.search.v1"] = { results: [{ path: "x/in.md", kind: "file", match: "text", size: 5 }, { path: "x/plan.md", kind: "file", match: "name" }] };
    expect((await findThings("file", "plan", at())).rows.map((f) => [f.thing.title, f.sub])).toEqual([["plan.md", "x"], ["in.md", "x · 5 bytes"]]);
  });
  it("with none opened yet, lists the newest of the workspace folder and the folders in it, at most eight of them", async () => {
    apps["files.widget.recent.v1"] = { kind: "empty" };
    const inside: Record<string, object[]> = { docs: [{ path: "docs/newest.csv", kind: "file", mtime: 9, size: 63 }, { path: "docs/deep", kind: "dir", mtime: 9 }], d3: [{ path: "d3/key.pem", kind: "file", mtime: 9, blocked: true }] };
    apps[READS.file] = (i: Record<string, unknown>) => {
      if (i.path === "d5") throw coded("forbidden");
      return { entries: i.path ? inside[String(i.path)] ?? [] : [{ path: "old.txt", kind: "file", mtime: 1 }, { path: "new.txt", kind: "file", mtime: 2 }, { path: "key.pem", kind: "file", mtime: 3, blocked: true }, { path: "node_modules", kind: "dir", mtime: 99 }, { path: "docs", kind: "dir", mtime: 50 }, ...Array.from({ length: 20 }, (_, n) => ({ path: `d${n}`, kind: "dir", mtime: 20 - n }))] };
    };
    expect((await findThings("file", "", at())).rows.map((f) => [f.thing.title, f.sub])).toEqual([["newest.csv", "docs · 63 bytes"], ["new.txt", "Workspace"], ["old.txt", "Workspace"]]);
    const folders = asked.mock.calls.filter(([a]) => a === READS.file).map(([, i]) => i.path);
    expect(folders).toEqual([undefined, "docs", "d0", "d1", "d2", "d3", "d4", "d5", "d6"]);
  });
  it("rejects when an app cannot be read, so the picker says so", async () => {
    for (const k of THING_KINDS) { for (const a of EVERY) apps[a] = coded("timeout"); await expect(findThings(k, "", at()), k).rejects.toThrow(); }
  });
});
