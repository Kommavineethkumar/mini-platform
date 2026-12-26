// @vitest-environment happy-dom
// Board settings at rest: daily sections first, one More button per field and column row, the review workflow folded
// unless it is in use, and the save scope shown as plain text when there is only one place to save.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { BoardSettings } from "../src/BoardSettings";
import type { BoardData } from "../src/core";
import { boardApi, type BoardApi } from "../src/portal";
const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const sdk = vi.hoisted(() => ({ ui: { toast: vi.fn() } }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: sdk }));

const root = document.createElement("div");
document.body.append(root);
afterEach(() => act(() => render(null, root)));
type Board = BoardData["board"];
const board: Board = { id: "board", orgId: "org", workspaceId: "work", workspace: { id: "work", name: "Workshop" },
  project: { id: "proj", name: "Release" }, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }],
  fields: [{ id: "impact", name: "Impact", type: "text" }, { id: "priority", name: "Priority", type: "text" }], cardFields: [],
} as Board;
const data = (value: Board, levels = { project: true, org: false, workspace: false }): BoardData => ({ board: value,
  tasks: [{ id: "t1", column: "todo" } as BoardData["tasks"][number]],
  people: [{ id: "ada", name: "Ada", email: "ada@fixture.test", role: "member" }],
  can: { write: true, delete: true, columns: true, levels },
});
async function mount(d: BoardData) {
  const put = vi.fn<BoardApi["putConfig"]>(async () => ({}));
  const api = { ...boardApi({ request: vi.fn() }, { account: "acct", workspace: "work", project: "proj" }), putConfig: put };
  await act(() => render(<BoardSettings api={api} data={d} today="2026-12-03" onClose={vi.fn()} onSaved={vi.fn()} />, root));
  return put;
}
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const row = (text: string) => must(rows().find(b => b.textContent?.trim().startsWith(text)), text);
const openMore = (label: string) => act(() => must(root.querySelector<HTMLButtonElement>(`button[aria-label="More for ${label}"]`), label).click());
const fieldNames = () => [...root.querySelectorAll(".bs-list .bs-name .n")].map(n => n.textContent);
const reviewFold = () => [...root.querySelectorAll("details")].find(d => d.querySelector(":scope > summary")?.textContent === "Review before Done");

it("gives each field row one More button whose menu moves, hides and removes the field", async () => {
  await mount(data(board));
  const impact = must([...root.querySelectorAll(".bs-list li")].find(li => li.textContent?.includes("Impact")));
  expect(impact.querySelectorAll(".mini-iconbtn, button[aria-label]").length).toBe(2); // the name button and More
  await openMore("Impact");
  expect(rows().map(b => b.textContent?.trim())).toEqual(["Move up", "Move down", "Hide on cards and sheet", "Remove field"]);
  expect(row("Move up").disabled).toBe(true);
  await act(() => row("Move down").click());
  expect(fieldNames()).toEqual(["Priority", "Impact"]);
  await openMore("Impact");
  await act(() => row("Hide on cards and sheet").click());
  await openMore("Impact");
  expect(row("Show again")).toBeDefined();
  await act(() => row("Remove field").click());
  expect(fieldNames()).toEqual(["Priority"]);
});

it("keeps a column with tasks from being removed and says why", async () => {
  await mount(data(board));
  await openMore("To do");
  const remove = row("Remove column");
  expect(remove.disabled).toBe(true);
  expect(remove.textContent).toContain("Move its task out first");
  await act(() => row("Move down").click());
  expect([...root.querySelectorAll<HTMLInputElement>('input[aria-label^="Column "]')].map(i => i.value)).toEqual(["Done", "To do"]);
});

it("folds the review workflow unless the board uses it", async () => {
  await mount(data(board));
  expect(must(reviewFold(), "review fold").open).toBe(false);
  await act(() => render(null, root));
  await mount(data({ ...board, reviewWorkflow: { reviewColumn: "todo", doneColumn: "done", reviewerId: "ada", revision: "rw1" } } as Board));
  expect(must(reviewFold(), "review fold").open).toBe(true);
});

it("says one save place once and offers several as a choice", async () => {
  await mount(data(board));
  expect(root.querySelector('select[aria-label="Save changes for"]')).toBeNull();
  expect(root.textContent).toContain("Only this project's board.");
  expect(root.textContent).not.toContain("Saves for");
  await act(() => render(null, root));
  await mount(data(board, { project: true, org: false, workspace: true }));
  expect(root.querySelector('select[aria-label="Save changes for"]')).not.toBeNull();
});
