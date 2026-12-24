import { describe, expect, it } from "vitest";
import { askThings, doneWords, readLinked, THINGS_MAX, workAsk, workOf, type Linked, type LinkedTask } from "./homeWork";
import { itemOf, type ProjectItem } from "./projects";
import type { SbEntry } from "./sidebarModel";

const N = "dev.mini.notes", C = "dev.mini.canvas", S = "dev.mini.creative", T = "dev.mini.teamboard";
const row = (appId: string, id: string, x: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "item", title: `Thing ${id}`, ...x });
const mine = (id: string, x: Partial<SbEntry> = {}): SbEntry => row(T, id, { kind: "task", title: `Task ${id}`, ...x });
const of = (...rows: SbEntry[]) => ({ items: rows.map((r, i) => itemOf(r, i + 1)).filter((i): i is ProjectItem => i !== null) });
const workThings = (p: ReturnType<typeof of>, entries: SbEntry[], shared?: string) => askThings(p, entries, (appId, id, title) => workAsk(appId, id, title, shared));
const task = (id: string, x: Partial<LinkedTask> = {}): LinkedTask => ({ id, title: `Task ${id}`, column: "To do", who: "", done: false, ...x });
const linked = (...tasks: LinkedTask[]): Linked => ({ tasks, more: 0, moreDone: 0 });

describe("what the Board is asked about", () => {
  it("is each note, board and session, by the way back its app would send, the last put in first", () => {
    const p = of(row(N, "n_1"), row(C, "w:acc/org/ws"), row(C, "canvas.copy.b1"), row(S, "s-1", { title: "Kick\u202e off" }), row("dev.mini.agent", "conv_1", { kind: "chat" }), mine("t"));
    expect(workThings(p, [], "w:acc/org/ws").map((t) => t.ask)).toEqual([
      { from: "creative", back: { session: "s-1", title: "Kick off", kind: "meeting" } },
      { from: "canvas", back: { board: "canvas.copy.b1" } }, { from: "canvas", back: {} }, { from: "notes", back: { noteId: "n_1" } },
    ]);
  });
  it("is never what is private or hidden, a board of another place, or what the Board would refuse", () => {
    const p = of(row(N, "a"), row(N, "b"), row(N, "all-notes"), row(N, "no spaces"), row(C, "w:acc/org/other"), row(S, "Not Ok"));
    expect(workThings(p, [row(N, "a", { private: true }), row(N, "b", { redacted: true })], "w:acc/org/ws")).toEqual([]);
  });
  it("is at most 24 things", () => {
    expect(workThings(of(...Array.from({ length: 40 }, (_, i) => row(N, `n${i}`))), [], undefined)).toHaveLength(THINGS_MAX);
  });
});

describe("what it answers", () => {
  it("is read field by field, as plain words", () => {
    expect(readLinked({ tasks: [{ id: "t", title: "Write\nit", column: "Doing", done: "yes", assignee: "Priya" }, { id: 3, title: "x" }, { id: "u", title: " " }, null], total: 25, done: 4 }))
      .toEqual({ tasks: [{ id: "t", title: "Write it", column: "Doing", who: "Priya", done: false }], more: 24, moreDone: 4 });
    expect([readLinked(null), readLinked({ tasks: "no" })]).toEqual(["failed", "failed"]);
  });
});

describe("one list", () => {
  const p = of(row(N, "a", { title: "Plan" }), row(N, "b", { title: "Launch notes" })), things = workThings(p, [], undefined);
  const said = (a: Linked, b: Linked) => new Map([[things[1]?.key ?? "", a], [things[0]?.key ?? "", b]]);
  it("has a task once, says what it is for, and counts the finished ones", () => {
    const work = workOf(p, [], things, said(linked(task("1"), task("2", { done: true })), linked(task("1", { column: "In review", who: "Priya" }), task("3"))));
    expect(work).toEqual({ rows: [{ id: "1", title: "Task 1", sub: "In review · Priya · for Launch notes and 1 more" }, { id: "3", title: "Task 3", sub: "To do · for Launch notes" }], done: 1, total: 3 });
  });
  it("puts what is due soonest first, then goes as the Board answered", () => {
    const rows = [mine("3", { lastActiveAt: 9 }), mine("2", { lastActiveAt: 5 }), mine("open:1", { lastActiveAt: 1 })];
    expect(workOf(p, rows, things, said(linked(task("1"), task("2"), task("3")), linked(task("0"))))?.rows.map((r) => r.id)).toEqual(["2", "3", "0", "1"]);
  });
  it("adds the open tasks the project holds, not twice, and not one whose state is not known", () => {
    const rows = [mine("1"), mine("own", { subtitle: "Acme · Doing · Tomorrow" }), mine("open:x"), mine("hid", { redacted: true })], q = { items: [...p.items, ...of(mine("1"), mine("own"), mine("open:x"), mine("hid"), mine("gone")).items] };
    const work = workOf(q, rows, things, said(linked(task("1")), linked()));
    expect(work?.rows.map((r) => [r.id, r.sub, r.live?.id])).toEqual([["1", "To do · for Plan", undefined], ["own", "Acme · Doing · Tomorrow", "own"]]);
    expect(work?.total).toBe(2);
    expect(workOf(q, rows, things, new Map())).toBeNull();
  });
  it("drops a thing that became private, with its name", () => {
    const now = workThings(p, [row(N, "b", { private: true })], undefined);
    expect(workOf(p, [], now, said(linked(task("1")), linked(task("1"), task("3"))))?.rows.map((r) => r.sub)).toEqual(["To do · for Plan"]);
  });
  it("says how much is done", () => {
    expect([doneWords({ done: 3, total: 7 }), doneWords({ done: 7, total: 7 }), doneWords({ done: 1, total: 1 })]).toEqual(["3 of 7 done", "All 7 tasks done", "1 task done"]);
  });
});
