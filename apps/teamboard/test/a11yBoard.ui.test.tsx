// @vitest-environment happy-dom
// What a screen reader is told about the board: columns are headings over lists of cards, a card says what its chips are,
// a new task is announced, and the task sheet, the timeline and Board settings name what is only drawn.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BoardData, FieldDef, Task } from "../src/core";
import { boardApi } from "../src/portal";
import { CardField, FieldControl } from "../src/fields";
import { AssigneeMark, MilestoneBadge } from "../src/parts";
import { TimelineView } from "../src/TimelineView";
import { TableView } from "../src/TableView";
import { TaskSheet } from "../src/TaskSheet";
import { BoardSettings } from "../src/BoardSettings";
import { Board } from "../src/Board";

const sdk = vi.hoisted(() => {
  const kv = new Map<string, unknown>();
  return { kv, mini: {
    context: { workspace: "local:ws_ui" }, view: { id: "main", params: undefined as unknown, slot: "full-page" },
    kv: {
      get: vi.fn(async (key: string) => (kv.has(key) ? structuredClone(kv.get(key)) : undefined)),
      set: vi.fn(async (key: string, value: unknown) => { kv.set(key, structuredClone(value)); }),
    },
    ui: { openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), setTitle: vi.fn() },
    call: vi.fn(async () => ({})), on: () => () => {}, sidebar: { on: () => () => {}, set: vi.fn(async () => {}) },
    portal: { request: vi.fn() },
  } };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); sdk.kv.clear(); });
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const words = (e: Element | null | undefined) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
const button = (label: string) => must([...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? words(b)) === label), label);
const show = async (ui: preact.ComponentChild) => { await act(async () => { render(ui as preact.VNode, root); }); };

const task = (o: Partial<Task> = {}): Task => ({
  id: "t1", boardId: "b1", workspaceId: "w1", projectId: null, title: "Release checklist", notes: "", column: "todo", order: 0,
  assignee: null, assigneeLabel: null, due: "2026-12-05", labels: [], fields: {}, createdBy: { id: "p", name: "Priya" }, via: null,
  createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const priority: FieldDef = { id: "pri", name: "Priority", type: "select", options: [{ id: "m", label: "Medium", color: "blue" }] };
const columns = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
const data = (o: Partial<BoardData["board"]> = {}): BoardData => ({
  board: { id: "b1", workspaceId: "w1", workspace: { id: "w1", name: "Engineering" }, project: null, fields: [], cardFields: [], columns, ...o },
  can: { write: true, delete: false, columns: true, levels: { project: true, org: false, workspace: false } }, tasks: [task()], people: [],
});

describe("the board", () => {
  const open = async () => {
    await show(<Board ctx={{ workspace: "local:ws_ui" }} />);
    await vi.waitFor(() => expect(root.querySelectorAll("[data-task]")).toHaveLength(3));
  };

  it("heads each column and lists its cards, whose chips say what they are", async () => {
    await open();
    expect([...root.querySelectorAll(".col h2")].map(words)).toEqual(["To do", "Doing", "Done"]);
    const list = must(root.querySelector('[role="list"][aria-label="Tasks in To do"]'));
    expect([...list.children].map((c) => c.tagName)).toEqual(["LI", "LI"]);
    expect(words(list.querySelector("[data-task]"))).toMatch(/Priority: ?Medium/);
    // An empty column has no empty list to land in.
    expect(root.querySelector('[role="list"][aria-label="Tasks in Done"]')).toBeNull();
  });

  it("says a task was added, and where", async () => {
    await open();
    await act(async () => { button("Add a task to Doing").click(); });
    const field = must(root.querySelector<HTMLInputElement>('input[aria-label="New task in Doing"]'));
    await act(async () => { field.value = "Water plants"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button("Add task").click(); });
    await vi.waitFor(() => expect(words(root.querySelector(".tb-sr[aria-live]"))).toBe("Water plants added to Doing"));
  });
});

describe("the parts of a card", () => {
  it("name a field's value and a milestone, and leave Unassigned to the word beside the mark", async () => {
    await show(<><p><CardField def={priority} value="m" people={[]} today="2026-12-03" /></p><MilestoneBadge title="Beta" /><AssigneeMark task={task()} /></>);
    expect(words(root.querySelector("p"))).toBe("Priority: Medium");
    expect(words(root.querySelector(".t-ms"))).toBe("Milestone Beta");
    expect(root.querySelector(".no-assignee")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("a tick box field is named by its field, not only Yes or No", async () => {
    await show(<FieldControl def={{ id: "ok", name: "Approved", type: "checkbox" }} value={undefined} onChange={() => {}} people={[]} agents={[]} id="f" />);
    expect(words(root.querySelector("input")?.closest("label"))).toBe("Approved: No");
  });

  it("ties what is wrong to the field", async () => {
    await show(<FieldControl def={{ id: "n", name: "Team", type: "text" }} value="" onChange={() => {}} people={[]} agents={[]} id="f" invalid errorId="why" />);
    expect(root.querySelector("input")?.getAttribute("aria-describedby")).toBe("why");
  });

  it.each(["text", "number", "date", "checkbox", "person", "select", "url", "tags"] as const)("reads out what a %s field is for, which was only a tooltip over its name", async (type) => {
    await show(<FieldControl def={{ id: "n", name: "Area", type, description: "Which part of the house", options: [{ id: "a", label: "Roof", color: "blue" }] }} value={undefined} onChange={() => {}} people={[]} agents={[]} id="f" />);
    const ids = root.querySelector("[aria-describedby]")?.getAttribute("aria-describedby") ?? "";
    expect(ids.split(" ").map((x) => document.getElementById(x)?.textContent)).toContain("Which part of the house");
  });

  it.each(["number", "date", "agent", "tags"] as const)("ties what is wrong to a %s field too, which keeps its own name", async (type) => {
    await show(<><label for="f">Area</label><FieldControl def={{ id: "n", name: "Area", type }} value={undefined} onChange={() => {}} people={[]} agents={[]} id="f" invalid errorId="why" /></>);
    const input = must(root.querySelector("input"));
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("why");
    expect(input.getAttribute("aria-label") ?? words(root.querySelector("label"))).toMatch(/^Area/);
  });
});

it("the table names each row by its task", async () => {
  await show(<TableView tasks={[task()]} columns={columns} defs={[]} people={[]} today="2026-12-03" sort={null} canWrite selected={null} filtered={false} total={1} onSort={() => {}} onOpen={() => {}} onStatus={() => {}} />);
  expect(words(root.querySelector('tbody [role="rowheader"] button'))).toBe("Release checklist");
});

it("the timeline names its rows, and says a task is blocked or done", async () => {
  const tasks = [task({ blocked: true, blockedBy: [{ id: "x", title: "Sign", done: false }] } as Partial<Task>), task({ id: "t2", title: "Book room", column: "done", due: "2026-12-04" })];
  await show(<TimelineView tasks={tasks} milestones={[]} columns={columns} doneColumn="done" today="2026-12-03" selected={null} onOpen={() => {}} onOpenMilestone={() => {}} />);
  const by = () => [...root.querySelectorAll('[role="radiogroup"][aria-label="Group the timeline by"] [role="radio"]')].map((b) => `${words(b)} ${b.getAttribute("aria-checked")}`);
  expect(by()).toEqual(["Milestone true", "Status false"]);
  await act(async () => { root.querySelectorAll<HTMLButtonElement>('[role="radio"]')[1]?.click(); });
  expect(by()).toEqual(["Milestone false", "Status true"]);
  const rows = [...root.querySelectorAll('.tl-row[role="group"]')].map((r) => r.getAttribute("aria-label"));
  expect(rows).toContain("To do");
  const said = [...root.querySelectorAll(".tl-pill")].map((b) => b.getAttribute("aria-label"));
  expect(said).toEqual(expect.arrayContaining([expect.stringMatching(/^Release checklist, .*, blocked$/), "Book room, done"]));
});

describe("the task sheet", () => {
  const request = vi.fn(async (_m: string, path: string): Promise<unknown> => (path.endsWith("/comments")
    ? { comments: [{ id: "c1", author: { id: "a", name: "Ada" }, body: "Looks good", via: null, createdAt: 1 }] } : { members: [], decisions: [], task: task() }));
  const open = async () => {
    const api = boardApi({ request: request as never }, { account: "a", org: "a/o", workspace: "a/w1" });
    await show(<TaskSheet task={task()} data={data()} meId="p" api={api} today="2026-12-03" agents={[]} onClose={() => {}} onSaved={() => {}} onCommented={() => {}} onDeleted={() => {}} />);
  };

  it("heads the comments and lists them", async () => {
    await open();
    await vi.waitFor(() => expect(root.querySelectorAll('[role="list"][aria-label="Comments"] > li')).toHaveLength(1));
    expect(words(root.querySelector("h3.cap"))).toBe("Comments · 1");
  });

  it("asks aloud before it drops edits", async () => {
    await open();
    const title = must(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Task title"]'));
    await act(async () => { title.value = "Release checklist 2"; title.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button("Cancel").click(); });
    expect([...root.querySelectorAll('[role="alert"]')].map(words)).toContain("Discard your changes?");
  });
});

it("Board settings has headings, and a field's button says its type and that it is required", async () => {
  const api = boardApi({ request: vi.fn() }, { account: "acct", workspace: "work" });
  await show(<BoardSettings api={api} data={data({ fields: [{ ...priority, required: true }] })} today="2026-12-03" onClose={() => {}} onSaved={() => {}} />);
  expect([...root.querySelectorAll("h3")].map(words)).toEqual(expect.arrayContaining(["Columns", "Fields", "Shown on cards"]));
  const edit = button("Edit Priority");
  expect(words(document.getElementById(must(edit.getAttribute("aria-describedby"))))).toContain("Required");
  await act(async () => { edit.click(); });
  expect(root.querySelector('[aria-label="Move option Medium up"]')).not.toBeNull();
});
