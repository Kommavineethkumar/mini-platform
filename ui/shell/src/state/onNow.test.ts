import { describe, expect, it } from "vitest";
import type { ActivityEntry } from "@mini/types/teamActivity";
import { DID_STOPPED } from "@mini/types/teamActivity";
import { LATELY_MS, WORK_MAX, onNow, tasksIn, workLine, workText, type Change, type TeamTask } from "./onNow";

const NOW = 1_800_000_000_000, NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard";
const day = (k: string) => k;
const all = () => true;
const raw = (more = {}) => ({ id: "t1", title: "Final copy", assignee: "user:u_asha", column: "doing", columnName: "Doing", done: false, updatedAt: NOW - 1000, scope: { workspace: { id: "ws" } }, ...more });
const task = (id: string, more: Partial<TeamTask> = {}): TeamTask => ({ id, title: id, who: "u_asha", begun: true, column: "Doing", due: null, at: NOW - 1000, project: null, ...more });
const change = (key: string, more: Partial<ActivityEntry> = {}, project: string | null = null): Change => ({ project, entry: { id: key, app: NOTES, key, title: key, by: { id: "u_asha", name: "Asha" }, at: NOW - 5000, did: ["changed it"], seq: 1, ...more } });
const said = (m: ReturnType<typeof onNow>, who = "u_asha") => (m.get(who) ?? []).map((w) => [w.how, w.title]);

describe("the tasks people have", () => {
  it("are the open ones of this workspace and its projects that a person has", () => {
    const got = tasksIn({ tasks: [raw(), raw({ id: "t2", scope: { workspace: { id: "ws" }, project: { id: "p1", name: "Atlas" } } }), raw({ id: "t3", scope: { workspace: { id: "other" } } }), raw({ id: "t4", done: true }), raw({ id: "t5", assignee: null }), raw({ id: "t6", assignee: "bot:u_asha/b1" })] }, "ws");
    expect(got.map((t) => [t.id, t.who, t.project?.name ?? null])).toEqual([["t1", "u_asha", null], ["t2", "u_asha", "Atlas"]]);
  });
  it("were begun when the Portal says so, or by the columns every board starts with", () => {
    const begun = (more: object) => tasksIn({ tasks: [raw(more)] }, "ws")[0].begun;
    expect([begun({ column: "todo", begun: true }), begun({ column: "doing" }), begun({ column: "review" }), begun({ column: "todo" }), begun({ column: "col_x" })]).toEqual([true, true, true, false, null]);
  });
  it("are read as somebody else's word", () => {
    expect([tasksIn(null, "ws"), tasksIn({ tasks: "no" }, "ws"), tasksIn({ tasks: [null, 1, { id: 3 }, raw({ title: " " })] }, "ws")]).toEqual([[], [], []]);
    expect(tasksIn({ tasks: [raw({ due: "soon", title: "Two\nlines" })] }, "ws")[0]).toMatchObject({ due: null, title: "Two lines" });
  });
});

describe("what somebody is on", () => {
  it("is what they began, then what they changed last, then what is next for them, a few at most", () => {
    const m = onNow([task("later", { begun: false, due: "2027-03-01" }), task("soon", { begun: false, due: "2027-02-01" }), task("copy")], [change("budget")], all, NOW, day);
    expect(said(m)).toEqual([["on", "copy"], ["did", "budget"], ["has", "soon"]]);
    expect(m.get("u_asha")).toHaveLength(WORK_MAX);
  });
  it("leaves out what is long ago, taken back, on the board already, or in an app the reader cannot have", () => {
    const old = change("old", { at: NOW - LATELY_MS - 1 }), gone = change("gone", { did: [DID_STOPPED] }), moved = change("moved", { app: BOARD }), other = change("secret", { app: "dev.acme.x" });
    expect(said(onNow([], [old, gone, moved, other, change("kept")], (id) => id !== "dev.acme.x", NOW, day))).toEqual([["did", "kept"]]);
    expect(onNow([task("copy")], [], (id) => id !== BOARD, NOW, day).size).toBe(0);
  });
  it("names the project it is in, except the one the reader is in", () => {
    const t = task("copy", { project: { id: "p1", name: "Atlas" }, due: "2027-02-01" });
    expect(onNow([t], [], all, NOW, day).get("u_asha")?.[0].sub).toBe("Doing, in Atlas, due 2027-02-01");
    expect(onNow([t], [], all, NOW, day, "p1").get("u_asha")?.[0].sub).toBe("Doing, due 2027-02-01");
  });
  it("is one line beside a name, without what stands there already", () => {
    const w = onNow([task("copy"), task("next", { begun: false })], [change("budget")], all, NOW, day).get("u_asha");
    expect(workLine(w, NOW)).toBe("Working on “copy”");
    expect(workLine(w, NOW, new Set(["task:copy"]))).toMatch(/^Worked on “budget” /);
    expect(workLine(w, NOW, new Set(["task:copy", `item:${NOTES} budget`]))).toBe("Has “next” to do");
    expect([workLine(undefined, NOW), workText(w)]).toEqual(["", "copy budget next"]);
  });
});
