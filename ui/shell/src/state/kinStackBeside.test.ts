// @vitest-environment happy-dom
// Kin round eighty-seven: a Browser group holds only tabs, so a thread's notes and Agent chats come along beside a stack as
// panes (`kinStackBeside`): from the stack's own reach, in the thread's order, at most two, never private, never walled.
import { describe, expect, it } from "vitest";
import { KIN_NOTES_APP, KIN_STACK_BESIDE, kinStackBeside, kinStackPlan } from "./kinStack";
import { kinGraph, type KinRelative } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser";
const A = "dev.mini.agent";
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ...extra });
const opened = (id: string, at = 1000) => ({ from: [{ rel: "opened" as const, id }], openedAt: at });
const note = (id: string, cites: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: KIN_NOTES_APP, id, kind: "item", title: `Note ${id}`, from: [{ rel: "cites", id: cites, appId: B }], ...extra });
const chat = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: A, id, kind: "chat", title: `Chat ${id}`, ...extra });
const K = (id: string, appId = B) => keyOf({ appId, id });
const threadOf = (rows: SbEntry[], id: string): { entry: SbEntry; list: KinRelative[] } => ({ entry: must(rows.find((e) => e.id === id), `row ${id}`), list: kinGraph(rows, []).thread(K(id)) });

// t1 was found by chat c1; t2 opened from t1; t3 opened from t2; note n1 cites t2.
const ROWS: SbEntry[] = [
  chat("c1"),
  tab("t1", { from: [{ rel: "found", id: "c1", appId: A }] }),
  tab("t2", opened("t1", 2000)),
  tab("t3", opened("t2", 3000)),
  note("n1", "t2"),
];

describe("kinStackBeside", () => {
  it("gathers the thread's notes and chats in the stack's reach, in the thread's order", () => {
    const { entry, list } = threadOf(ROWS, "t2");
    expect(kinStackBeside(entry, list, { max: 2 }).map(keyOf)).toEqual([K("c1", A), K("n1", KIN_NOTES_APP)]);
  });

  it("takes at most two, and none when the window has no room beside the stack", () => {
    const rows = [...ROWS, note("n2", "t2"), note("n3", "t2")];
    const { entry, list } = threadOf(rows, "t2");
    expect(kinStackBeside(entry, list, { max: 5 })).toHaveLength(KIN_STACK_BESIDE);
    expect(kinStackBeside(entry, list, { max: 1 })).toHaveLength(1);
    expect(kinStackBeside(entry, list, { max: 0 })).toEqual([]);
  });

  it("leaves out private and redacted rows, rows private by the app's word, walled rows and apps that cannot be a pane", () => {
    const rows = ROWS.map((e) => (e.id === "n1" ? { ...e, private: true } : e.id === "c1" ? { ...e, redacted: true } : e));
    const t = threadOf(rows, "t2");
    expect(kinStackBeside(t.entry, t.list, { max: 2 })).toEqual([]);
    const { entry, list } = threadOf(ROWS, "t2");
    expect(kinStackBeside(entry, list, { max: 2, isPrivate: (e) => e.id === "n1" }).map((e) => e.id)).toEqual(["c1"]);
    expect(kinStackBeside(entry, list, { max: 2, walled: (r) => r.entry?.id === "c1" }).map((e) => e.id)).toEqual(["n1"]);
    expect(kinStackBeside(entry, list, { max: 2, canPane: (app) => app !== A }).map((e) => e.id)).toEqual(["n1"]);
    // Nothing comes along from a private row's thread.
    expect(kinStackBeside({ ...entry, private: true }, list, { max: 2 })).toEqual([]);
  });

  it("takes only notes and Agent chats: not a run, a found row, a Terminal session or a closed note", () => {
    const rows: SbEntry[] = [
      tab("t1"), tab("t2", opened("t1", 2000)),
      { appId: A, id: "run:r1", kind: "run", title: "Run", from: [{ rel: "found", id: "t2", appId: B }] },
      { appId: A, id: "found:x", kind: "item", title: "Found", from: [{ rel: "found", id: "t2", appId: B }] },
      { appId: "dev.mini.terminal", id: "pty:1", kind: "session", title: "zsh", from: [{ rel: "opened", id: "t2", appId: B }] },
    ];
    const { entry, list } = threadOf(rows, "t2");
    expect(kinStackBeside(entry, list, { max: 2 })).toEqual([]);
  });

  it("joins the plan, which no longer counts them as staying where they are", () => {
    const { entry, list } = threadOf(ROWS, "t2");
    const without = must(kinStackPlan(entry, list), "plan");
    expect(without.beside).toBeUndefined();
    expect(without.left).toBe(2);
    const plan = must(kinStackPlan(entry, list, { max: 2 }), "plan");
    expect(plan.tabs.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(must(plan.beside, "beside").map((e) => e.id)).toEqual(["c1", "n1"]);
    expect(plan.left).toBe(0);
    expect(must(kinStackPlan(entry, list, { max: 1 }), "plan").left).toBe(1);
    // Fewer than two tabs: no stack, so nothing comes along either.
    expect(kinStackPlan(must(ROWS[4], "n1"), kinGraph([ROWS[4] as SbEntry, tab("t2")], []).thread(K("n1", KIN_NOTES_APP)), { max: 2 })).toBeNull();
  });
});
