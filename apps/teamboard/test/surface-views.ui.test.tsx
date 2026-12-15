// @vitest-environment happy-dom
// One surface in the Team board's Table and Timeline views (labs `surface`): a linked card says where else it lives there too,
// as the Board view's cards do; an unlinked card, or the lab off (alsoOn gives ""), shows nothing new.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { FieldDef, Task } from "../src/core";
import { TableView } from "../src/TableView";
import { lazyView } from "../src/App";
import { TimelineView } from "../src/TimelineView";

const host = document.createElement("div");
document.body.append(host);
const columns = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
const today = "2026-12-10";
const mk = (id: string, title: string, p: Partial<Task> = {}): Task => ({
  id, boardId: "b", workspaceId: "local:ws", projectId: null, title, notes: "", column: "todo", order: 0, assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...p,
});
const tasks = [mk("a", "Plan", { due: "2026-12-11" }), mk("b", "Other", { due: "2026-12-12", order: 1 }), mk("c", "Loose", { order: 2 })];
const alsoOn = (id: string) => (id === "a" ? "Also on: Notes, Launch canvas" : id === "c" ? "Also on: Notes" : "");

describe("One surface in the Table and Timeline views", () => {
  afterEach(() => { render(null, host); });

  it("Table: a linked row shows the line, an unlinked one does not, and without alsoOn nothing shows", async () => {
    const base = { tasks, columns, defs: [], people: [], today, sort: null, canWrite: true, selected: null, filtered: false, total: 3, onSort: () => {}, onOpen: () => {}, onStatus: () => {} };
    await act(async () => { render(h(TableView, { ...base, alsoOn }), host); });
    const rows = [...host.querySelectorAll("tbody tr")];
    const lineOf = (title: string) => rows.find((r) => r.querySelector(".tv-open")?.textContent === title)?.querySelector(".tv-also")?.textContent?.trim();
    expect(lineOf("Plan")).toBe("Also on: Notes, Launch canvas");
    expect(lineOf("Loose")).toBe("Also on: Notes");
    expect(lineOf("Other")).toBeUndefined();
    await act(async () => { render(h(TableView, base), host); });
    expect(host.querySelector(".tv-also")).toBeNull();
  });

  it("Timeline, narrow: the dated list shows the line under a linked task", async () => {
    await act(async () => { render(h(TimelineView, { tasks, milestones: [], columns, today, selected: null, narrow: true, alsoOn, onOpen: () => {}, onOpenMilestone: () => {} }), host); });
    const item = (id: string) => host.querySelector(`[data-agenda-task="${id}"]`);
    expect(item("a")?.querySelector(".tl-also")?.textContent?.trim()).toBe("Also on: Notes, Launch canvas");
    expect(item("b")?.querySelector(".tl-also")).toBeNull();
    expect(host.querySelector('[data-unscheduled="c"]')?.getAttribute("aria-label")).toBe("Loose. Also on: Notes");
  });

  it("Timeline, wide: a linked bar carries the link mark and says where else it lives; an unlinked one is as before", async () => {
    await act(async () => { render(h(TimelineView, { tasks, milestones: [], columns, today, selected: null, narrow: false, alsoOn, onOpen: () => {}, onOpenMilestone: () => {} }), host); });
    const bar = (id: string) => host.querySelector(`.tl-pill[data-task="${id}"]`);
    expect(bar("a")?.getAttribute("aria-label")).toMatch(/^Plan, .+\. Also on: Notes, Launch canvas$/);
    expect(bar("a")?.querySelector("svg")).not.toBeNull();
    expect(bar("b")?.getAttribute("aria-label")).not.toContain("Also on");
    expect(bar("b")?.querySelector("svg")).toBeNull();
  });

  it("Timeline without alsoOn (the lab off) shows nothing new", async () => {
    await act(async () => { render(h(TimelineView, { tasks, milestones: [], columns, today, selected: null, narrow: true, onOpen: () => {}, onOpenMilestone: () => {} }), host); });
    expect(host.querySelector(".tl-also")).toBeNull();
    expect(host.querySelector('[data-unscheduled="c"]')?.getAttribute("aria-label")).toBeNull();
  });
});

describe("Team Board Table sort and visible columns", () => {
  afterEach(() => { render(null, host); });

  it.each(["moved past the visible columns", "hidden with a same-name field still visible"] as const)
    ("uses board order when an active custom sort is %s", async changed => {
      const priority: FieldDef = { id:"priority", name:"Priority", type:"number" };
      const extra: FieldDef[] = ["Size", "Cost", "Effort", "Points"].map(name => ({ id:name.toLowerCase(), name, type:"number" }));
      const replacement: FieldDef = { ...priority, id:"other-priority" };
      const sorted = Object.freeze({ key:"field:priority", dir:"asc" as const });
      const rows = [
        mk("first", "Release notes", { order:0, fields:{ priority:20, "other-priority":3 } }),
        mk("second", "Release notes", { order:1, fields:{ priority:10, "other-priority":1 } }),
        mk("third", "Alpha", { order:2, fields:{ priority:30, "other-priority":2 } }),
      ];
      const onSort = vi.fn(), onOpen = vi.fn(), onStatus = vi.fn();
      const show = (defs: FieldDef[], sort: { key:string; dir:"asc" } = sorted) =>
        act(() => render(h(TableView, { tasks:rows, columns, defs, people:[], today, sort, canWrite:false, selected:null,
          filtered:false, total:rows.length, onSort, onOpen, onStatus }), host));
      const order = () => [...host.querySelectorAll("tbody [data-task]")].map(row => row.getAttribute("data-task"));
      const caption = () => host.querySelector("caption")?.textContent;
      const ascending = () => host.querySelector('th[aria-sort="ascending"]')?.textContent;
      const shown = [priority, ...extra];
      await show(shown);
      expect(order()).toEqual(["second", "first", "third"]);
      expect(caption()).toBe("Tasks, sorted by Priority ascending");
      expect(ascending()).toBe("Priority");

      const withoutExact = changed === "moved past the visible columns" ? [...extra, priority] : [replacement, ...extra];
      await show(withoutExact);
      expect(order()).toEqual(["first", "second", "third"]);
      expect(caption()).toBe("Tasks");
      expect(ascending()).toBeUndefined();

      await show(shown);
      expect(order()).toEqual(["second", "first", "third"]);
      expect(caption()).toBe("Tasks, sorted by Priority ascending");
      expect(ascending()).toBe("Priority");

      await show(withoutExact, { key:"title", dir:"asc" });
      expect(order()).toEqual(["third", "first", "second"]);
      expect(caption()).toBe("Tasks, sorted by Title ascending");
      expect(ascending()).toBe("Title");
      expect(onSort).not.toHaveBeenCalled();
      expect(onOpen).not.toHaveBeenCalled();
      expect(onStatus).not.toHaveBeenCalled();
    });
});

it("can recover a Team Board pane when loading the view fails once", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const load = vi.fn().mockRejectedValueOnce(new Error("Fixture could not fetch the view"))
    .mockResolvedValueOnce(({ label }: { label: string }) => h("h2", null, label));
  const Lazy = lazyView<{ label: string }>(load);
  try {
    await act(() => render(h(Lazy, { label: "Inbox pane" }), root));
    expect(load).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent ?? "").toContain("Could not open this Team Board view"));
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry");
    expect(retry).toBeDefined();
    await act(() => { retry?.click(); retry?.click(); });
    await vi.waitFor(() => expect(root.textContent).toBe("Inbox pane"));
    expect(load).toHaveBeenCalledTimes(2);
  } finally { await act(() => render(null, root)); root.remove(); }
});
