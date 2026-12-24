import { describe, expect, it } from "vitest";
import type { WidgetData } from "@mini/types";
import { canUnfold, parseAddText, pressedAction, UNFOLD_ADD_MAX, unfoldOf, type UnfoldInput } from "./glanceUnfold";

const NOW = 1_000_000_000;
const tick = (n: string) => ({ id: "b.done.v1", label: "Done", icon: "check", input: { task: `secret-${n}` }, done: "Marked done" });
const item = (n: string, over: Record<string, unknown> = {}) => ({ id: n, title: `Task ${n}`, action: tick(n), ...over });
const list = (over: Partial<WidgetData> = {}): WidgetData => ({ kind: "list", items: [item("a"), item("b")], ...over });
const open = (data: WidgetData, over: Partial<UnfoldInput> = {}) => unfoldOf({ appId: "b", widget: "w", appName: "Board", data, allowed: () => true, now: NOW, ...over });

describe("what is under a widget's row", () => {
  it("is its first four rows with their buttons by id and label, its own buttons and its box, never what they act on", () => {
    const u = open(list({
      items: ["a", "b", "c", "d", "e", "f"].map((n) => item(n, { open: { app: "b", params: { id: "secret-open" } }, subtitle: "Due today", badge: "2", tint: "warn" })),
      actions: [{ id: "b.plan.v1", label: "Plan my day", icon: "wand", input: { x: "secret-plan" } }],
      add: { id: "b.add.v1", label: "Add a task", field: "title", input: { list: "secret-list" }, done: "Added" },
    }));
    expect(u.rows).toHaveLength(4);
    expect(u.rows[0]).toEqual({ key: "a", title: "Task a", sub: "Due today", badge: "2", tint: "warn", button: { id: "b.done.v1", label: "Done", icon: "check" }, opens: true });
    expect(u).toMatchObject({ appName: "Board", more: 2, actions: [{ id: "b.plan.v1", label: "Plan my day", icon: "wand" }], add: { id: "b.add.v1", label: "Add a task" } });
    expect(JSON.stringify(u)).not.toMatch(/secret|field/);
  });

  it("counts a row whose name is private and never says it, wherever the mark is", () => {
    const some = open(list({ items: [item("a"), item("b", { title: "Dentist", subtitle: "with Dr. Who", private: true }), item("c")] }));
    expect(some.rows.map((r) => r.title)).toEqual(["Task a", "Task c"]);
    expect(some).toMatchObject({ more: 1, hidden: 1 });
    expect(JSON.stringify(some)).not.toMatch(/Dentist|Dr\. Who/);
    for (const u of [open(list({ private: true } as never)), open(list(), { privacy: "secret" })]) {
      expect(u).toMatchObject({ rows: [], more: 2, hidden: 2 });
      expect(JSON.stringify(u)).not.toContain("Task");
    }
  });

  it("cuts what is long, drops what it does not know, and offers only actions the app declares", () => {
    const u = open(list({
      items: [item("a", { title: `Two\nlines ${"x".repeat(300)}`, tint: "url(x)", icon: "https://x.example/i.png", badge: "y".repeat(90), action: { id: "other.v1", label: "Run" } })],
      actions: [{ id: "b.1", label: "A label that is much too long for a row" }, { id: "b.1", label: "A label that is much too long for this" }, { id: "b.2", label: "" }, { id: "b.3", label: "C" }, { id: "b.4", label: "D" }, { id: "b.5", label: "E" }],
    }), { allowed: (id) => id !== "other.v1" });
    expect(u.rows[0]?.title.startsWith("Two lines xxx")).toBe(true);
    expect(u.rows[0]?.title).toHaveLength(120);
    expect(Object.keys(u.rows[0] ?? {}).sort()).toEqual(["badge", "key", "title"]);
    // Two that read the same could not be told apart by a press, so there is one.
    expect(u.actions.map((a) => a.label)).toEqual(["A label that is much to…", "C", "D"]);
    expect(open(list({ add: { id: "other.v1", label: "Add", field: "t" } }), { allowed: () => false })).not.toHaveProperty("add");
  });

  it("starts a timeline at what is on now or next, and counts the rows the app left out", () => {
    const at = (n: number) => ({ id: `t${n}`, title: `Event ${n}`, time: NOW + n * 3_600_000 });
    const u = open({ kind: "timeline", items: [-3, -2, -1, 1, 2, 3, 4].map(at) });
    expect(u.rows.map((r) => r.title)).toEqual(["Event 1", "Event 2", "Event 3", "Event 4"]);
    expect(u).toMatchObject({ timeline: true, more: 3 });
    expect(open(list(), { total: 14 }).more).toBe(12);
  });

  it("has the strip of days of the widget, or of its rows, and none of a private body, a private row or a secret widget", () => {
    const days = { text: "3 h in 7 days", from: "2026-12-18", bars: [30, 0, 60], values: ["30 min", "0 min", "1 h"], secret: "secret-days" } as NonNullable<WidgetData["days"]>;
    const { secret: _, ...shown } = days as typeof days & { secret: string };
    expect(open({ kind: "metric", days }).days).toEqual(shown);
    const rows = open(list({ days, items: [item("a", { days }), item("b", { days: { ...days, text: "Dentist" }, private: true })] }));
    expect([rows.days, rows.rows.map((r) => r.days)]).toEqual([undefined, [shown]]);
    expect(JSON.stringify(rows)).not.toMatch(/Dentist|secret/);
    for (const u of [open({ kind: "metric", days, private: true } as never), open({ kind: "metric", days }, { privacy: "secret" }), open({ kind: "metric", days: { text: "3 h" } as never })]) expect(u.days).toBeUndefined();
  });

  it("opens only a row that has more to it than the row itself", () => {
    const one = [{ id: "b.lock.v1", label: "Lock now" }];
    expect(canUnfold(open({ kind: "metric", actions: one }))).toBe(false);
    expect(canUnfold(open(list({ private: true } as never)))).toBe(false);
    expect(canUnfold(open({ kind: "metric", actions: [...one, { id: "b.x.v1", label: "More" }] }))).toBe(true);
    expect(canUnfold(open({ kind: "empty", add: { id: "b.add.v1", label: "Add", field: "t" } }))).toBe(true);
    expect(canUnfold(open(list()))).toBe(true);
  });
});

describe("a press under the row", () => {
  const find = (data: WidgetData, press: { id: string; label: string; row?: string }) => pressedAction({ data, allowed: () => true }, press);
  const done = { id: "b.done.v1", label: "Done" };

  it("finds the action of the row it names, with the input the shell holds", () => {
    expect(find(list(), { ...done, row: "b" })?.input).toEqual({ task: "secret-b" });
    expect(find(list(), { ...done, row: "gone" })).toBeUndefined();
    expect(find(list(), { ...done, label: "Delete", row: "b" })).toBeUndefined();
    expect(find(list(), done)).toBeUndefined();
    expect(find(list({ actions: [{ id: "b.plan.v1", label: "Plan" }] }), { id: "b.plan.v1", label: "Plan" })).toMatchObject({ id: "b.plan.v1" });
  });

  it("reaches no row it could not have shown, and none that shares its name with another", () => {
    expect(find(list({ items: [item("a", { private: true })] }), { ...done, row: "a" })).toBeUndefined();
    const twins = list({ items: [item("a", { id: undefined, title: "Same" }), item("b", { id: undefined, title: "Same" }), item("c", { id: undefined, title: "Other" })] });
    expect(open(twins).rows.map((r) => !!r.button)).toEqual([false, false, true]);
    expect(find(twins, { ...done, row: "=Same" })).toBeUndefined();
    expect(find(twins, { ...done, row: "=Other" })?.input).toEqual({ task: "secret-c" });
  });
});

it("takes one line of text for the box, and nothing longer than the box holds", () => {
  expect(parseAddText("  Buy\r\nmilk\u0000 ")).toBe("Buy milk");
  for (const v of ["", "  ", 3, null, { a: 1 }, "x".repeat(UNFOLD_ADD_MAX + 1)]) expect(parseAddText(v)).toBeNull();
});
