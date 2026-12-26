// Recent activity (core/recent.ts): what the person did, by name, and nothing apps do on their own.
import { describe, expect, it } from "vitest";
import { parseActivity } from "../src/client";
import { askThings, focusThings, isDone, namesWanted, noteThings, pdfThings, recentRows, taskThings, type Thing } from "../src/core/recent";

const NOW = new Date(2026, 11, 24, 16, 0).getTime(), MIN = 60_000;
const user = { kind: "user" }, app = (appId: string) => ({ kind: "app", appId }), agent = { kind: "agent", runId: "r1" };
let n = 0;
const ev = (kind: string, summary: string, actor: unknown, minutesAgo: number, more: Record<string, unknown> = {}) => ({ id: `e${++n}`, at: NOW - minutesAgo * MIN, kind, summary, actor, result: "ok", ...more });
const invoke = (summary: string, actor: unknown, appId: string, action: string, sideEffect: string, ago = 1, more = {}) => ev("action.invoke", summary, actor, ago, { appId, action, detail: { sideEffect }, ...more });
const sent = (intent: string, from: string, fromName: string, to: string, toName: string, detail: Record<string, unknown> = {}, ago = 1, more = {}) =>
  ev("intent.delivered", `${fromName} sent ${intent} to ${toName} (Whatever)`, app(from), ago, { appId: to, detail: { intent, from, ...detail }, ...more });
const NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard", SCHEDULE = "dev.mini.schedule";
const rows = (log: unknown[], things: Thing[] = [], names = new Map<string, string>()) => recentRows(parseActivity(log), things, names, NOW).map((r) => [r.title, r.what]);
const board = (...tasks: Record<string, unknown>[]) => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks });

describe("what counts as something the person did", () => {
  it("a fresh Mini's reads and keepers' work are left out", () => {
    expect(rows([
      invoke("dev.mini.schedule: Digest List", app(SCHEDULE), "dev.mini.focus", "focus.digest.list.v1", "none"),
      invoke("dev.mini.schedule: Session Status", app(SCHEDULE), "dev.mini.focus", "focus.session.status.v1", "local"),
      invoke("dev.mini.schedule: List team board tasks", app(SCHEDULE), BOARD, "teamboard.tasks.list.v1", "none"),
      invoke("dev.mini.teamboard: Run my bots' tasks on my personal board", app(BOARD), BOARD, "teamboard.personal.work.v1", "local"),
      invoke("You: Search notes", user, NOTES, "notes.search.v1", "none"),
      ev("retention.sweep", "Retention sweep", { kind: "system" }, 1),
      ev("worker.log", "Notes worker logged 1 line", user, 1),
      ev("app.stopped", "Stopped Workouts", user, 1), // as every update of an app does
      sent("open.file", "dev.mini.files", "Files", "dev.mini.editor", "Editor"),
    ])).toEqual([]);
  });
  it("what an agent changed stays, and what it read does not", () => {
    expect(rows([invoke("Agent (r1): Read a note", agent, NOTES, "notes.get.v1", "none"), invoke("dev.mini.notes: Update a note", agent, NOTES, "notes.update.v1", "local")])).toEqual([["Update a note", "The Agent in Notes"]]);
    const [bad] = recentRows(parseActivity([invoke("dev.mini.notes: Update a note failed", agent, NOTES, "notes.update.v1", "local", 1, { result: "error" })]), [], new Map(), NOW);
    expect(bad).toMatchObject({ bad: true, what: "The Agent in Notes, didn't work", open: { app: "core", view: "activity" } });
  });
});

describe("the names", () => {
  it("a sent note is called what it is called, and opens", () => {
    const log = [sent("create.event", NOTES, "Notes", SCHEDULE, "Schedule", { back: { view: "main", params: { noteId: "n1" } } })];
    const [r] = recentRows(parseActivity(log), [], new Map([["note n1", "Autumn fair"]]), NOW);
    expect(r).toMatchObject({ title: "Autumn fair", what: "Sent to Schedule from Notes", app: NOTES, open: { app: NOTES, view: "main", params: { noteId: "n1" } } });
    expect(namesWanted(parseActivity(log), new Set(), 5)).toEqual([{ k: "note", id: "n1" }]);
    expect(namesWanted(parseActivity(log), new Set(["note n1"]), 5)).toEqual([]);
    expect(rows(log)).toEqual([["An event", "Sent to Schedule from Notes"]]);
  });
  it("five tasks sent to Board are one row with their names, whatever way they came in", () => {
    const five = ["Order bunting", "Print the map", "Ask Ines", "Book the hall", "Buy tape"];
    const things = taskThings(board(...five.map((title, i) => ({ id: `t${i}`, title, columnId: "todo", createdAt: NOW - 3 * MIN - i, updatedAt: NOW - 3 * MIN }))));
    const log = five.map((_, i) => sent("create.task", NOTES, "Notes", BOARD, "Board", { made: { view: "main", params: { task: `t${i}` } } }, 3));
    const out = recentRows(parseActivity(log), things, new Map(), NOW);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: "Order bunting, Print the map and 3 more", what: "Added 5 tasks to Board from Notes", app: BOARD, open: { app: BOARD, view: "main" } });
    expect(rows(log)).toEqual([["A task", "Added 5 tasks to Board from Notes"]]);
  });
  it("a finished task is told by the column the board finishes in, also when that is not its last one", () => {
    const cols = [{ id: "todo", name: "To do" }, { id: "done", name: "Shipped" }, { id: "later", name: "Someday" }];
    const task = (id: string, columnId: string) => ({ id, title: id, columnId, createdAt: NOW - 600 * MIN, updatedAt: NOW - 5 * MIN });
    const out = taskThings({ board: { columns: cols, doneColumn: "done" }, tasks: [task("a", "done"), task("b", "later")] });
    expect(out.map((t) => [t.title, t.what])).toEqual([["a", "In Shipped on Board"], ["b", "Added to Board"]]);
  });
  it("a thing an agent made is one row, and says who made it", () => {
    const things = noteThings({ items: [{ id: "n9", title: "Trip plan", time: NOW - 2 * MIN }] });
    expect(rows([invoke("Agent (r1): Create a note", agent, NOTES, "notes.create.v1", "local", 2)], things)).toEqual([["Trip plan", "Written in Notes by the Agent"]]);
  });
  it("a send that failed says so and is not joined to anything", () => {
    expect(rows([sent("create.task", NOTES, "Notes", BOARD, "Board", {}, 1, { result: "denied" })])).toEqual([["A task", "Not sent to Board"]]);
  });
  it("apps installed together are one row", () => {
    const got = (name: string, id: string) => ev("app.installed", `Installed ${name} 1.16.0 (user)`, user, 5, { appId: id });
    expect(rows([got("Editor", "dev.mini.editor"), got("Canvas", "dev.mini.canvas"), got("Check-ins", "dev.mini.checkin")])).toEqual([["Editor, Canvas and 1 more", "Installed 3 apps"]]);
    expect(rows([got("Editor", "dev.mini.editor")])).toEqual([["Editor", "Installed"]]);
  });
});

describe("what the apps list", () => {
  it("a task is added, or stands in the finished column; the board's own first cards are neither", () => {
    expect(taskThings(board({ id: "a", title: "New", columnId: "todo", createdAt: 5e12, updatedAt: 5e12 }, { id: "b", title: "Old", columnId: "done", createdAt: 1, updatedAt: 6e12 }, { id: "c", title: "Move this card to Doing", columnId: "todo", updatedAt: 6e12 }))
      .map((t) => [t.title, t.what])).toEqual([["New", "Added to Board"], ["Old", "In Done on Board"]]);
  });
  it("answers that are not what they should be give nothing", () => {
    for (const bad of [null, 3, "x", {}, { items: 4 }, { tasks: [null, 1, {}] }, { digests: [{}] }, { runs: [{}] }]) for (const f of [taskThings, noteThings, focusThings, pdfThings, askThings]) expect(f(bad)).toEqual([]);
  });
  it("focus, reading and questions read as sentences", () => {
    expect(focusThings({ digests: [{ completedAt: new Date(NOW).toISOString(), focusedMin: 25, title: "Poster" }] }).map((t) => [t.title, t.what])).toEqual([["Poster", "25 min of focus"]]);
    expect(pdfThings({ items: [{ title: "Lease.pdf", subtitle: "Page 4 of 12", time: NOW, open: { app: "dev.mini.reader" } }] }).map((t) => t.what)).toEqual(["Read in Reader, page 4 of 12"]);
    const run = (over: object) => ({ id: "r", conversationId: "c1", title: "Plan the fair", status: "done", startedAt: NOW - MIN, endedAt: NOW, origin: "ui", ...over });
    expect(askThings({ runs: [run({}), run({ startedAt: 1 }), run({ conversationId: "c2", triggerSource: "cron" }), run({ conversationId: "c3", parentRunId: "r" })] }).map((t) => [t.title, t.what])).toEqual([["Plan the fair", "Answered by the Agent"]]);
  });
  it("newest first, at most thirty, nothing from the future", () => {
    const things = noteThings({ items: Array.from({ length: 40 }, (_, i) => ({ id: `n${i}`, title: `Note ${i}`, time: NOW - i * MIN })).concat({ id: "odd", title: "Odd clock", time: NOW + 86_400_000 }) });
    const out = recentRows([], things, new Map(), NOW);
    expect(out).toHaveLength(30);
    expect(out[0].title).toBe("Note 0");
  });
  it("isDone reads a row the host no longer explains as something done", () => expect(isDone({ id: "x", at: 1, kind: "rule.changed", summary: "You changed a rule", result: "ok", actorKind: "user" })).toBe(true));
});
