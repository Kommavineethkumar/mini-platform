import { describe, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { mini } from "@mini/sdk";
import { boardApi } from "../src/portal";
import { sidebarEntries, dueTime, publishSidebar, resetSidebarState, syncSidebar } from "../src/sidebar";
import {
  applyFieldFilter, cardFieldDefs, cleanSetup, fieldChoices, fieldsPatch, groupTasks, matchesField, matchesFieldFilter, missingRequired, moveEntry,
  NEW_ID, sampleValue, setupProblems, slimFields, slugId, valueWords,
} from "../src/core";
import type { FieldDef, MyTask, Person, Task } from "../src/core";
import { ME, PRIYA, RAHUL, fakePortal, fields } from "./fake-portal";

const people: Person[] = [ME, PRIYA, RAHUL];
const [priority, points, owner, customer] = fields as [FieldDef, FieldDef, FieldDef, FieldDef];
let n = 0;
function task(f: Task["fields"], p: Partial<Task> = {}): Task {
  n++;
  return { id: `tsk_${n}`, boardId: "b", workspaceId: "w", projectId: null, title: `T${n}`, notes: "", column: "todo", order: n, assignee: null, assigneeLabel: null, due: null, labels: [], fields: f, createdBy: { id: "u", name: "U" }, via: null, createdAt: n, updatedAt: n, commentCount: 0, ...p };
}

describe("field values in words", () => {
  it("reads options, people, yes/no, tags and links", () => {
    expect(valueWords(priority, "high")).toEqual(["High"]);
    expect(valueWords(priority, "gone")).toEqual([]);
    expect(valueWords(owner, PRIYA.id, people)).toEqual([PRIYA.name]);
    expect(valueWords(owner, "usr_x", people)).toEqual(["Someone who left"]);
    expect(valueWords({ id: "c", name: "C", type: "checkbox" }, true)).toEqual(["Yes"]);
    expect(valueWords({ id: "u", name: "U", type: "url" }, "https://www.example.com/x")).toEqual(["example.com"]);
    expect(valueWords(points, undefined)).toEqual([]);
    expect(valueWords({ id: "m", name: "M", type: "multiselect", options: [{ id: "a", label: "A", color: "red" }, { id: "b", label: "B", color: "red" }] }, ["b", "zz", "a"])).toEqual(["B", "A"]);
  });

  it("slimFields uses field names and leaves out empty and hidden ones", () => {
    const hidden = { id: "h", name: "Hidden", type: "text" as const, hidden: true };
    expect(slimFields([priority, points, owner, hidden], { priority: "low", points: 3, owner: RAHUL.id, h: "secret" }, people)).toEqual({ Priority: "Low", "Story points": 3, Owner: RAHUL.name });
    expect(slimFields([priority], {})).toEqual({});
  });
});

describe("filters and groups", () => {
  const ts = [task({ priority: "high", owner: PRIYA.id }), task({ priority: "low" }), task({}), task({ priority: "high", owner: RAHUL.id })];
  it("matches by option label or id, person name or id, and none", () => {
    expect(ts.filter((t) => matchesField(priority, t.fields, "High")).length).toBe(2);
    expect(ts.filter((t) => matchesField(priority, t.fields, "low")).length).toBe(1);
    expect(ts.filter((t) => matchesField(priority, t.fields, "none")).length).toBe(1);
    expect(ts.filter((t) => matchesField(priority, t.fields, ["low", "high"]), people).length).toBe(3);
    expect(ts.filter((t) => matchesField(owner, t.fields, "priya raman", people)).length).toBe(1);
    expect(applyFieldFilter(ts, owner, RAHUL.id, people).map((t) => t.title)).toEqual([ts[3]!.title]);
    expect(applyFieldFilter(ts, undefined, "x", people)).toBe(ts);
    expect(applyFieldFilter(ts, priority, "", people)).toBe(ts);
  });
  it("checkboxes, tags and text", () => {
    const box: FieldDef = { id: "b", name: "Blocked", type: "checkbox" };
    expect(matchesField(box, { b: true }, "yes")).toBe(true);
    expect(matchesField(box, {}, "no")).toBe(true);
    expect(matchesField(box, { b: true }, "no")).toBe(false);
    expect(matchesField({ id: "t", name: "T", type: "tags" }, { t: ["Alpha", "beta"] }, "ALPHA")).toBe(true);
    expect(matchesField({ id: "x", name: "X", type: "text" }, { x: "Acme Corp" }, "acme")).toBe(true);
  });
  it("a filter object keyed by name, and a helpful error for unknown fields", () => {
    expect(matchesFieldFilter(fields, ts[0]!.fields, { Priority: "High", owner: "Priya Raman" }, people)).toBe(true);
    expect(matchesFieldFilter(fields, ts[1]!.fields, { Priority: "High" }, people)).toBe(false);
    expect(() => matchesFieldFilter(fields, {}, { Sprint: "1" }, people)).toThrow(/no field "Sprint".*Priority, Story points, Owner, Customer/);
  });
  it("offers the values to filter by", () => {
    expect(fieldChoices(priority, ts, people).map((c) => c.label)).toEqual(["Low", "High", "None"]);
    expect(fieldChoices(owner, ts, people).map((c) => c.label)).toEqual([ME.name, PRIYA.name, RAHUL.name, "None"]);
    const agent: FieldDef = { id: "a", name: "Bot", type: "agent" };
    expect(fieldChoices(agent, [task({ a: "Zed" }), task({ a: "Amy" }), task({ a: "Amy" })], people).map((c) => c.value)).toEqual(["Amy", "Zed", "none"]);
  });
  it("groups in option order with 'No …' last", () => {
    const g = groupTasks(priority, ts, people);
    expect(g.map((x) => [x.label, x.tasks.length])).toEqual([["Low", 1], ["High", 2], ["No priority", 1]]);
    expect(g[1]!.color).toBe("red");
    expect(groupTasks(owner, ts, people).map((x) => x.label)).toEqual([PRIYA.name, RAHUL.name, "No owner"]);
  });
});

describe("editing values", () => {
  it("builds a patch of only what changed, with null to clear", () => {
    const before = { priority: "low", points: 3 };
    expect(fieldsPatch(fields, before, { priority: "low", points: 3 })).toEqual({});
    expect(fieldsPatch(fields, before, { priority: "high", points: 3 })).toEqual({ priority: "high" });
    expect(fieldsPatch(fields, before, { priority: "low" })).toEqual({ points: null });
    expect(fieldsPatch(fields, {}, { customer: "Acme", points: 0 })).toEqual({ customer: "Acme", points: 0 });
    const tags: FieldDef = { id: "t", name: "T", type: "tags" };
    expect(fieldsPatch([tags], { t: ["a"] }, { t: ["a"] })).toEqual({});
    expect(fieldsPatch([tags], { t: ["a"] }, { t: ["a", "b"] })).toEqual({ t: ["a", "b"] });
    expect(fieldsPatch([{ ...priority, hidden: true }], {}, { priority: "low" })).toEqual({});
    const box: FieldDef = { id: "b", name: "B", type: "checkbox" };
    expect(fieldsPatch([box], {}, { b: undefined })).toEqual({});
    expect(fieldsPatch([box], { b: true }, { b: undefined })).toEqual({ b: null });
  });
  it("finds required fields still empty", () => {
    expect(missingRequired(fields, {}).map((f) => f.name)).toEqual(["Customer"]);
    expect(missingRequired(fields, { customer: "Acme" })).toEqual([]);
    expect(missingRequired([{ ...customer, hidden: true }], {})).toEqual([]);
    expect(missingRequired([{ ...customer, default: "Internal" }], {})).toEqual([]);
  });
  it("card fields: at most two, in the board's order, skipping hidden and missing", () => {
    expect(cardFieldDefs({ fields, cardFields: ["points", "priority", "owner"] }).map((f) => f.id)).toEqual(["points", "priority"]);
    expect(cardFieldDefs({ fields: [{ ...priority, hidden: true }, points], cardFields: ["priority", "nope", "points"] }).map((f) => f.id)).toEqual(["points"]);
  });
});

describe("board settings drafts", () => {
  const cols = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
  it("explains what is wrong in plain words", () => {
    expect(setupProblems({ columns: cols, fields, cardFields: [] })).toEqual([]);
    expect(setupProblems({ columns: [], fields: [], cardFields: [] })).toContain("A board needs at least one column.");
    expect(setupProblems({ columns: [{ id: "a", name: " " }], fields: [], cardFields: [] })).toContain("Every column needs a name.");
    expect(setupProblems({ columns: [...cols, { id: "x", name: "to do" }], fields: [], cardFields: [] })).toContain("Two columns have the same name.");
    expect(setupProblems({ columns: cols, fields: [{ id: "d", name: "Due", type: "date" }], cardFields: [] })).toContain('"Due" is already built in. Choose another name.');
    expect(setupProblems({ columns: cols, fields: [{ id: "s", name: "Size", type: "select", options: [] }], cardFields: [] })).toContain("Size needs at least one option.");
    expect(setupProblems({ columns: cols, fields: [{ id: "s", name: "Size", type: "select", options: [{ id: "a", label: "A", color: "red" }, { id: "b", label: "a", color: "red" }] }], cardFields: [] })).toContain("Size has two options with the same label.");
  });
  it("cleaning gives new options ids from their labels and drops what no longer applies", () => {
    const draft = {
      columns: [{ id: "todo", name: " To do " }],
      fields: [
        { id: "size", name: " Size ", type: "select" as const, options: [{ id: "small", label: "Small", color: "green" }, { id: `${NEW_ID}1`, label: " Small ", color: "red" }, { id: `${NEW_ID}2`, label: "Large", color: "red" }] },
        { id: "n", name: "N", type: "text" as const, min: 1, options: [{ id: "x", label: "x", color: "red" }] },
      ],
      cardFields: ["size", "size", "gone", "n"],
    };
    const c = cleanSetup(draft);
    expect(c.columns).toEqual([{ id: "todo", name: "To do" }]);
    expect(c.fields[0]!.name).toBe("Size");
    expect(c.fields[0]!.options!.map((o) => o.id)).toEqual(["small", "small_2", "large"]);
    expect(c.fields[1]).toEqual({ id: "n", name: "N", type: "text" });
    expect(c.cardFields).toEqual(["size", "n"]);
  });
  it("ids, ordering and samples", () => {
    expect(slugId("Story points", [])).toBe("story_points");
    expect(slugId("Story points", ["story_points", "story_points_2"])).toBe("story_points_3");
    expect(slugId("!!!", [], "field")).toBe("field");
    expect(moveEntry([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(moveEntry([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(moveEntry([1, 2, 3], 2, -1)).toEqual([1, 3, 2]);
    expect(sampleValue(priority, "2026-01-01")).toBe("low");
    expect(sampleValue(points, "2026-01-01")).toBe(5);
    expect(sampleValue({ id: "d", name: "D", type: "date" }, "2026-01-01")).toBe("2026-01-01");
  });
});

describe("agent actions with fields", () => {
  const create = worker["teamboard.task.create.v1"];
  const update = worker["teamboard.task.update.v1"];
  const list = worker["teamboard.tasks.list.v1"];
  const describe_ = worker["teamboard.fields.list.v1"];

  it("describes the board's fields without hidden ones", async () => {
    const p = fakePortal({ fields: [...fields, { id: "secret", name: "Secret", type: "text", hidden: true }] });
    const r = await describe_({}, p.ctxFor());
    expect(r.fields.map((f) => f.name)).toEqual(["Priority", "Story points", "Owner", "Customer"]);
    expect(r.fields[0]).toEqual({ id: "priority", name: "Priority", type: "select", required: false, options: [{ id: "low", label: "Low" }, { id: "high", label: "High" }] });
    expect(r.fields[1]).toMatchObject({ min: 0, max: 100 });
    expect(r.fields[3]!.required).toBe(true);
    expect(r.columns.length).toBe(4);
    expect(r.cardFields).toEqual(["priority", "points"]);
  });

  it("creates with fields by name, resolves people, and answers in words", async () => {
    const p = fakePortal({ fields });
    const { task } = await create({ title: "T", fields: { Priority: "high", "story points": 8, owner: "rahul", Customer: "Acme" } }, p.ctxFor());
    expect(task.fields).toEqual({ Priority: "High", "Story points": 8, Owner: RAHUL.name, Customer: "Acme" });
    expect(p.tasks[0]!.fields).toEqual({ priority: "high", points: 8, owner: RAHUL.id, customer: "Acme" });
    const me = await create({ title: "M", fields: { Owner: "me", Customer: "x" } }, p.ctxFor());
    expect(me.task.fields.Owner).toBe(ME.name);
  });

  it("refuses unknown fields with the list, and the portal's words for bad values", async () => {
    const p = fakePortal({ fields });
    await expect(create({ title: "T", fields: { Sprint: "1", Customer: "x" } }, p.ctxFor())).rejects.toThrow(/no field "Sprint".*Priority, Story points, Owner, Customer/);
    await expect(create({ title: "T", fields: { Priority: "Huge", Customer: "x" } }, p.ctxFor())).rejects.toThrow(/not an option.*Low, High/);
    await expect(create({ title: "T", fields: { "Story points": 500, Customer: "x" } }, p.ctxFor())).rejects.toThrow(/between 0 and 100/);
    await expect(create({ title: "T" }, p.ctxFor())).rejects.toThrow(/Customer is required/);
    await expect(create({ title: "T", fields: ["Priority"] as any }, p.ctxFor())).rejects.toThrow(/must be an object/);
    await expect(create({ title: "T", fields: { Owner: "Zed", Customer: "x" } }, p.ctxFor())).rejects.toThrow(/nobody called "Zed"/);
    expect(p.tasks).toHaveLength(0);
  });

  it("with no fields on the board, says so", async () => {
    const p = fakePortal();
    await expect(create({ title: "T", fields: { Priority: "High" } }, p.ctxFor())).rejects.toThrow(/Fields: none/);
  });

  it("updates only the fields passed; null clears", async () => {
    const p = fakePortal({ fields });
    const { task } = await create({ title: "T", fields: { Priority: "low", "Story points": 2, Customer: "Acme" } }, p.ctxFor());
    const r = await update({ id: task.id, fields: { Priority: "High", "Story points": null } }, p.ctxFor());
    expect(r.task.fields).toEqual({ Priority: "High", Customer: "Acme" });
    expect(p.tasks[0]!.fields).toEqual({ priority: "high", customer: "Acme" });
    await expect(update({ id: task.id }, p.ctxFor())).rejects.toThrow(/Nothing to change.*fields/);
  });

  it("lists with a fields filter and shows fields on each task", async () => {
    const p = fakePortal({ fields });
    await create({ title: "A", fields: { Priority: "high", Customer: "x" } }, p.ctxFor());
    await create({ title: "B", fields: { Priority: "low", Customer: "y" } }, p.ctxFor());
    await create({ title: "C", fields: { Priority: "high", Customer: "z", Owner: "priya" } }, p.ctxFor());
    const all = await list({}, p.ctxFor());
    expect(all.tasks.map((t) => t.title)).toEqual(["A", "B", "C"]);
    expect(all.tasks[0]!.fields).toEqual({ Priority: "High", Customer: "x" });
    expect((await list({ fields: { Priority: "High" } }, p.ctxFor())).tasks.map((t) => t.title)).toEqual(["A", "C"]);
    expect((await list({ fields: { Priority: "High", Owner: "Priya Raman" } }, p.ctxFor())).tasks.map((t) => t.title)).toEqual(["C"]);
    expect((await list({ fields: { Owner: "none" } }, p.ctxFor())).tasks.map((t) => t.title)).toEqual(["A", "B"]);
    await expect(list({ fields: { Nope: 1 } }, p.ctxFor())).rejects.toThrow(/no field "Nope"/);
  });
});

describe("my tasks in the shell's sidebar", () => {
  const mine = (p: Partial<MyTask> & { id: string }): MyTask => ({
    ...task({}), workspaceId: "ws_1", title: "Task", due: null, done: false, columnName: "Doing",
    scope: { workspace: { id: "ws_1", name: "Engineering" }, project: null }, ...p,
  });
  it.each(["restores the last acknowledged rows", "retires a queued publication across scope loss", "deduplicates an ordinary acknowledgement"] as const)(
    "keeps the latest scope and settled rows when publishing My Tasks: %s", async scenario => {
      resetSidebarState();
      const home = { account:"acct", org:"org1", workspace:"acct/ws_1", project:"acct/p1" };
      let shown: typeof mini.context = home;
      const context = vi.spyOn(mini, "context", "get").mockImplementation(() => shown);
      let emit: ((value: typeof mini.context) => void) | undefined;
      const watch = vi.spyOn(mini, "on").mockImplementation((event, listener) => {
        if (event === "context") emit = listener as unknown as typeof emit;
        return () => { emit = undefined; };
      });
      const setContext = (ctx: typeof mini.context) => { shown = ctx; emit?.(ctx); };
      let settle!: () => void;
      const held = new Promise<void>(resolve => { settle = resolve; });
      let shellRows: string[] = [];
      const set = vi.spyOn(mini.sidebar, "set").mockImplementation(async entries => {
        if (!entries.length) await held;
        shellRows = entries.map(row => row.title);
        return entries.length;
      });
      const original = [mine({ id:"exact", title:"Shared task assigned to me" })];
      try {
        await publishSidebar(original, home);
        expect(shellRows).toEqual([original[0]!.title]);
        if (scenario === "deduplicates an ordinary acknowledgement") {
          await Promise.all([publishSidebar(original, home), publishSidebar(original, home)]);
          expect(set).toHaveBeenCalledTimes(1);
          expect(shellRows).toEqual([original[0]!.title]);
          return;
        }

        const withdrawing = publishSidebar([], home);
        await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(2));
        expect(shellRows).toEqual([original[0]!.title]);
        const lost = scenario === "retires a queued publication across scope loss";
        const latest = lost ? [mine({ id:"temporary", title:"Retired view assignment" })] : original;
        const returning = publishSidebar(latest, home);
        const repeated = lost ? Promise.resolve() : publishSidebar(original, home);
        if (lost) {
          setContext({ ...home, workspace:"acct/other" });
          setContext(home);
        }
        settle();
        await Promise.all([withdrawing, returning, repeated]);
        const writes = set.mock.calls.map(([entries]) => entries.map(entry => entry.title));
        if (lost) {
          expect(writes, "a queued set must not be sent after leaving that context, even if it returns").toEqual([[original[0]!.title], []]);
          expect(shellRows).toEqual([]);
          await publishSidebar(original, home);
          expect(shellRows).toEqual([original[0]!.title]);
        } else {
          expect(shellRows, "the settled Shell list must restore the now-current assignment").toEqual([original[0]!.title]);
          expect(writes).toEqual([[original[0]!.title], [], [original[0]!.title]]);
        }
      } finally {
        settle();
        resetSidebarState();
        set.mockRestore();
        watch.mockRestore();
        context.mockRestore();
      }
    },
  );

  it("does not bypass a refused My Tasks sidebar capability during a queued publication", async () => {
    resetSidebarState();
    const ctx = { account:"acct", org:"org1", workspace:"acct/ws_1", project:"acct/p1" };
    const view = vi.spyOn(mini, "context", "get").mockReturnValue(ctx);
    const watch = vi.spyOn(mini, "on").mockReturnValue(() => {});
    let refuse!: (error: Error) => void;
    const held = new Promise<number>((_resolve, reject) => { refuse = reject; });
    const set = vi.spyOn(mini.sidebar, "set").mockReturnValueOnce(held).mockResolvedValue(1);
    try {
      const first = publishSidebar([mine({ id:"first" })], ctx);
      await vi.waitFor(() => expect(set).toHaveBeenCalledTimes(1));
      const second = publishSidebar([mine({ id:"later" })], ctx);
      refuse(Object.assign(new Error("Sidebar capability not granted"), { code:"capability_not_granted" }));
      await Promise.all([first, second]);
      expect(set, "a refused sidebar capability blocks the queued replacement").toHaveBeenCalledTimes(1);
    } finally {
      refuse(new Error("Fixture ended"));
      resetSidebarState();
      set.mockRestore();
      watch.mockRestore();
      view.mockRestore();
    }
  });

  it("does not republish stale assigned tasks after a newer sidebar refresh", async () => {
    vi.useFakeTimers();
    resetSidebarState();
    const set = vi.spyOn(mini.sidebar, "set").mockResolvedValue(1);
    let finish!: (items: MyTask[]) => void;
    const earlier = new Promise<MyTask[]>(resolve => { finish = resolve; });
    const orgTasks = vi.fn().mockReturnValueOnce(earlier)
      .mockResolvedValueOnce([mine({ id: "same", title: "Current assignment" })]);
    const ctx = { account: "acct", workspace: "acct/ws_1" };
    const api = { ...boardApi({ request: vi.fn() }, ctx), orgTasks };
    try {
      const first = syncSidebar(api, ctx, true);
      await vi.advanceTimersByTimeAsync(400);
      expect(orgTasks).toHaveBeenCalledTimes(1);
      const second = syncSidebar(api, ctx, true);
      await vi.advanceTimersByTimeAsync(400);
      await second;
      expect(set).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: "same", title: "Current assignment" })]);
      finish([mine({ id: "old", title: "Previous assignment" })]);
      await first;
      expect(set).toHaveBeenCalledTimes(1);
    } finally { finish([]); set.mockRestore(); resetSidebarState(); vi.useRealTimers(); }
  });

  it("one entry per open task of this workspace, with the due date as time and words", () => {
    const entries = sidebarEntries([
      mine({ id: "a", title: "Fix ring", due: "2026-12-03" }),
      mine({ id: "b", title: "Late", due: "2026-11-01" }),
      mine({ id: "c", title: "Done one", done: true }),
      mine({ id: "d", title: "Other workspace", workspaceId: "ws_2" }),
      mine({ id: "e", title: "On a project", scope: { workspace: { id: "ws_1", name: "Engineering" }, project: { id: "p", name: "Mini 1.4" } } }),
    ], "ws_1", "2026-11-07");
    expect(entries.map((e) => e.id)).toEqual(["a", "b", "e"]);
    expect(entries[0]).toMatchObject({ kind: "task", title: "Fix ring", subtitle: "Engineering · Doing · Due Dec 3", lastActiveAt: dueTime("2026-12-03") });
    expect(entries[1]!.state).toEqual({ badge: "!" });
    expect(entries[1]!.subtitle).toContain("Overdue 6 d");
    expect(entries[2]!.subtitle).toBe("Mini 1.4 · Doing");
    expect(entries[2]!.lastActiveAt).toBeUndefined();
  });
});
