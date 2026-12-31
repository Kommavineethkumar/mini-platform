// @vitest-environment happy-dom
// Adding a task from a column: words that were being written come back after Escape, Enter says what still has to be filled in,
// and Enter in a milestone's title saves it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { Board } from "../src/Board";
import type { Task } from "../src/core";

const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
const request = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, kv: { get: async () => undefined, set: async () => {} }, ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));
document.hasFocus = () => true;

const mk = (id: string, title: string, column: string): Task => ({
  id, title, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column, notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0,
});
let columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const customer = { id: "customer", name: "Customer", type: "text", required: true };
const root = document.createElement("div");
document.body.append(root);
afterEach(async () => { await act(() => render(null, root)); request.mockReset(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const button = (name: string) => must([...document.querySelectorAll<HTMLButtonElement>("button,[role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name), name);
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
const key = async (k: string) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const line = (column: string) => root.querySelector<HTMLInputElement>(`input[aria-label="New task in ${column}"]`);
const type = async (el: HTMLInputElement, value: string) => { await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const posts = (to: string) => request.mock.calls.filter(([, method, path]) => method === "POST" && String(path).endsWith(to)).map(([, , , body]) => body as { title: string });

async function mount(fields: object[] = []) {
  const tasks = [mk("a", "Task a", "todo")], milestones: object[] = [];
  request.mockImplementation(async (_account: string, method: string, path: string, body?: Record<string, unknown>) => {
    if (method === "GET" && path.endsWith("/board")) return { board: { id: "b1", workspaceId: "ws_1", projectId: "prj_1", onboarded: true, columns, fields }, tasks: structuredClone(tasks), people: [], can: { write: true, columns: true, delete: true } };
    if (method === "POST" && path.endsWith("/milestones")) { const m = { id: "m1", status: "open", dueDate: null, description: "", ...body }; milestones.push(m); return { milestone: m }; }
    if (method === "GET" && path.includes("/milestones")) return { milestones };
    if (method === "POST" && path.endsWith("/tasks")) { const t = mk(`n${tasks.length}`, String(body?.title), String(body?.column)); tasks.push(t); return { task: t }; }
    return { comments: [], notifications: [] };
  });
  await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root));
  await vi.waitFor(() => expect(root.querySelectorAll("[data-task]")).toHaveLength(1));
}

it("brings back what was typed when the form is opened again, and only until it is added", async () => {
  await mount();
  await press("Add a task to To do");
  await type(must(line("To do")), "Call the printer");
  await key("Escape");
  expect(line("To do")).toBeNull();
  // Another column is another task.
  await press("Add a task to Doing");
  expect(line("Doing")?.value).toBe("");
  await key("Escape");
  await press("Add a task to To do");
  const again = must(line("To do"));
  expect(again.value).toBe("Call the printer");
  expect(document.activeElement).toBe(again);
  // Selected, so typing something else starts over.
  expect([again.selectionStart, again.selectionEnd]).toEqual([0, "Call the printer".length]);
  await key("Enter");
  expect(posts("/tasks").map((b) => b.title)).toEqual(["Call the printer"]);
  await key("Escape");
  await press("Add a task to To do");
  expect(line("To do")?.value).toBe("");
});

it("puts the keyboard back in its line when New task is pressed while it is open", async () => {
  await mount();
  await press("New task");
  await type(must(line("To do")), "Call the printer");
  await key("Enter");
  // The form stays for the next one. New task again: what is typed goes into it, and is no shortcut of the board.
  await press("New task");
  expect(document.activeElement).toBe(must(line("To do")));
});

it("starts empty after words that were rubbed out", async () => {
  await mount();
  await press("Add a task to To do");
  await type(must(line("To do")), "Call the printer");
  await key("Escape");
  await press("Add a task to To do");
  await type(must(line("To do")), "");
  await key("Escape");
  await press("Add a task to To do");
  expect(line("To do")?.value).toBe("");
});

it("goes to the field that has to be filled in when Enter is pressed without it", async () => {
  await mount([customer]);
  await press("Add a task to To do");
  await type(must(line("To do")), "Call the printer");
  await key("Enter");
  expect(posts("/tasks")).toHaveLength(0);
  const field = must(document.getElementById("qa-To_do-customer")) as HTMLInputElement;
  expect(document.activeElement).toBe(field);
  expect(root.querySelector(".quick")?.textContent).toContain("Fill in Customer first.");
  await type(field, "Acme");
  expect(root.querySelector(".quick")?.textContent).not.toContain("Fill in Customer first.");
  await type(must(line("To do")), "Call the printer");
  await key("Enter");
  expect(posts("/tasks")).toHaveLength(1);
});

const paste = async (el: HTMLInputElement, text: string) => {
  const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => text } });
  await act(async () => { el.focus(); el.dispatchEvent(e); });
  await settle(); await settle();
  return e;
};

it("makes a task of every pasted line, with one Undo", async () => {
  await mount();
  await press("Add a task to Doing");
  expect((await paste(must(line("Doing")), "- Call the printer\n- Book a room\n- [x] Old one")).defaultPrevented).toBe(true);
  expect(posts("/tasks")).toMatchObject([{ title: "Call the printer", column: "doing" }, { title: "Book a room", column: "doing" }]);
  expect(line("Doing")?.value).toBe("");
  expect(root.querySelector(".tb-undo-msg")?.textContent).toBe("2 tasks added to Doing");
  // One line is a title like any other.
  expect((await paste(must(line("Doing")), "Only this")).defaultPrevented).toBe(false);
});

it("leaves pasted lines in the title while something still has to be filled in", async () => {
  await mount([customer]);
  await press("Add a task to To do");
  expect((await paste(must(line("To do")), "One\nTwo")).defaultPrevented).toBe(false);
  expect(posts("/tasks")).toHaveLength(0);
});

it("adds with C in the column that has the keyboard, else in the first", async () => {
  await mount();
  await key("c");
  expect(line("To do")).toBeTruthy();
  await key("Escape");
  must(root.querySelector<HTMLElement>('[data-col="doing"] .col-add')).focus();
  await key("c");
  expect(line("Doing")).toBeTruthy();
});

it("adds a milestone with Enter in its title", async () => {
  await mount();
  await press("More");
  await press("Milestones");
  await press("New milestone");
  const title = must(document.querySelector<HTMLInputElement>("#ms-title"));
  title.focus();
  await key("Enter");
  expect(posts("/milestones")).toHaveLength(0);
  await type(title, "Release 1.4");
  await key("Enter");
  expect(posts("/milestones").map((b) => b.title)).toEqual(["Release 1.4"]);
  expect(document.querySelector("#ms-title")).toBeNull();
  expect(document.activeElement?.textContent).toContain("Release 1.4");
});

it("opens a small box over the view with Q, adds to the column chosen there, and keeps an unfinished line", async () => {
  await mount();
  await key("q");
  const dialog = () => must(document.querySelector<HTMLElement>('[role="dialog"]'), "the box");
  const to = () => must(dialog().querySelector<HTMLSelectElement>("select"));
  const box = (column: string) => must(dialog().querySelector<HTMLInputElement>(`input[aria-label="New task in ${column}"]`), `the line for ${column}`);
  expect([...to().options].map((o) => o.textContent)).toEqual(["To do", "Doing", "Done"]);
  await act(async () => { to().value = "doing"; to().dispatchEvent(new Event("change", { bubbles: true })); });
  await type(box("Doing"), "Order lunch");
  await key("Enter");
  expect(posts("/tasks")).toEqual([expect.objectContaining({ title: "Order lunch", column: "doing" })]);
  expect(dialog().querySelector(".qc-done")?.textContent).toBe("Added to Doing: Order lunch");
  await type(box("Doing"), "Thank Theo");
  await key("Escape");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  // The same form as the column's: what was left waits there, and in the box when it opens again.
  await act(async () => { (document.activeElement as HTMLElement | null)?.blur(); });
  await key("q");
  expect([to().value, box("Doing").value]).toEqual(["doing", "Thank Theo"]);
});

it("goes on in the first column, with the words, when a teammate takes away the column that a task is written in", async () => {
  const all = columns, refresh = async () => { await press("More"); await press("Refresh board"); };
  try {
    await mount();
    await press("Add a task to Doing");
    await type(must(line("Doing")), "Call the printer");
    columns = all.filter((c) => c.id !== "doing");
    await refresh();
    expect(line("Doing")).toBeNull();
    expect(line("To do")?.value).toBe("Call the printer");
    expect(vi.mocked(mini.ui.toast).mock.calls.at(-1)?.[0]).toBe("The column you were adding to is gone. What you typed is in To do now.");
    await act(async () => { line("To do")?.focus(); });
    await key("Enter");
    expect(posts("/tasks")).toMatchObject([{ title: "Call the printer", column: "todo" }]);
    // With nothing typed the form just goes.
    columns = all;
    await key("Escape");
    await refresh();
    await press("Add a task to Doing");
    columns = all.filter((c) => c.id !== "doing");
    await refresh();
    expect(root.querySelector(".quick")).toBeNull();
  } finally { columns = all; }
});
