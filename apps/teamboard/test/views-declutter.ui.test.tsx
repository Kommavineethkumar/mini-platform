// @vitest-environment happy-dom
// Table and Timeline read in plain words: no "0 unscheduled" readout, no raw sort keys or column ids.
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Task } from "../src/core";
import { TableView } from "../src/TableView";
import { TimelineView, scrollToToday } from "../src/TimelineView";

const host = document.createElement("div");
document.body.append(host);
const columns = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
const today = "2026-12-10";
const mk = (id: string, title: string, p: Partial<Task> = {}): Task => ({
  id, boardId: "b", workspaceId: "local:ws", projectId: null, title, notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...p,
});
afterEach(() => { render(null, host); });

it("Timeline with every task dated says how many are scheduled and nothing about unscheduled", async () => {
  const tasks = [mk("a", "Plan", { due: "2026-12-11" }), mk("b", "Ship", { due: "2026-12-12", order: 1 })];
  await act(async () => { render(h(TimelineView, { tasks, milestones: [], columns, today, selected: null, narrow: false, onOpen: () => {}, onOpenMilestone: () => {} }), host); });
  const sum = host.querySelector(".tl-sum")?.textContent ?? "";
  expect(sum).toBe("2 scheduled");
});

it("Timeline keeps the unscheduled count when there is one", async () => {
  const tasks = [mk("a", "Plan", { due: "2026-12-11" }), mk("b", "Loose", { order: 1 })];
  await act(async () => { render(h(TimelineView, { tasks, milestones: [], columns, today, selected: null, narrow: false, onOpen: () => {}, onOpenMilestone: () => {} }), host); });
  expect(host.querySelector(".tl-sum")?.textContent).toBe("1 scheduled · 1 unscheduled");
});

it("Table names built-in sort keys in words and never shows a raw column id", async () => {
  const tasks = [mk("a", "Plan", { due: "2026-12-11" }), mk("b", "Lost", { column: "col_gone", order: 1 })];
  const base = { tasks, columns, defs: [], people: [], today, canWrite: false, selected: null, filtered: false, total: 2, onSort: () => {}, onOpen: () => {}, onStatus: () => {} };
  await act(async () => { render(h(TableView, { ...base, sort: { key: "due", dir: "asc" as const } }), host); });
  expect(host.querySelector("caption")?.textContent).toBe("Tasks, sorted by Due ascending");
  expect(host.textContent).not.toContain("col_gone");
  expect(host.textContent).toContain("Unknown column");
});

it("Table opens the task from anywhere on its row, but not from the status menu", async () => {
  const onOpen = vi.fn();
  const tasks = [mk("a", "Plan", { due: "2026-12-11" })];
  await act(async () => { render(h(TableView, { tasks, columns, defs: [], people: [], today, canWrite: true, selected: null, filtered: false, total: 1, sort: null, onSort: () => {}, onOpen, onStatus: () => {} }), host); });
  await act(async () => host.querySelector<HTMLElement>(".tv-status")?.click());
  expect(onOpen).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLElement>("td.tv-c-due")?.click());
  await act(async () => host.querySelector<HTMLElement>(".tv-open")?.click());
  expect(onOpen).toHaveBeenCalledTimes(2);
});

it("Table on a personal board names people only once someone else has a task", async () => {
  const show = async (tasks: Task[]) => act(async () => { render(h(TableView, { tasks, columns, defs: [], people: [], today, personal: true, canWrite: false, selected: null, filtered: false, total: tasks.length, sort: null, onSort: () => {}, onOpen: () => {}, onStatus: () => {} }), host); });
  await show([mk("a", "Plan")]);
  expect(host.textContent).not.toContain("Assignee");
  expect(host.textContent).not.toContain("Unassigned");
  await show([mk("a", "Plan"), mk("b", "Draft", { assigneeLabel: "Writer", order: 1 })]);
  expect(host.textContent).toContain("Assignee");
  expect(host.textContent).toContain("Writer");
  expect(host.textContent).not.toContain("Unassigned");
});

it("Timeline opens on today when an older task pushes it out of view", () => {
  expect(scrollToToday({ todayOffset: 24, dayPx: 26, room: 950 })).toBe(0); // already in view, with the week after it
  expect(scrollToToday({ todayOffset: 24, dayPx: 26, room: 480 })).toBe(504);
  expect(scrollToToday({ todayOffset: -1, dayPx: 26, room: 480 })).toBe(0);
  expect(scrollToToday({ todayOffset: 24, dayPx: 26, room: 0 })).toBe(0);
});
