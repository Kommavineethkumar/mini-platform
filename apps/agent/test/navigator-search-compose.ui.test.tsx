// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConvList } from "../src/ui/Chat";
import type { Controller, UiState } from "../src/ui/controller";

/** The value, or the test fails here saying it was missing. */
function must<T>(value: T | null | undefined, what = "value"): T {
  if (value === null || value === undefined) throw new Error(`Missing: ${what}`);
  return value;
}

let root: HTMLDivElement;
beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); vi.useRealTimers(); });
const field = () => must(root.querySelector<HTMLInputElement>('[aria-label="Search chats"]'), "search field");
const type = (v: string) => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); };
const compose = (type: "compositionstart" | "compositionend") => { field().dispatchEvent(new CompositionEvent(type, { bubbles: true })); };
const advance = () => act(async () => { await vi.advanceTimersByTimeAsync(400); });
const result = (query: string): UiState["search"] => ({ query, scopeKey: "fixture", hits: [{ id: "fixture", title: "Review notes" }] });

function setup() {
  let s = { convs: [{ id: "fixture", title: "Review notes", updatedAt: 1 }], sessions: {}, runs: {}, search: result("review") } as UiState;
  const runSearch = vi.fn<Controller["runSearch"]>().mockResolvedValue(undefined);
  const open = vi.fn<Controller["open"]>().mockResolvedValue(true);
  const picked = vi.fn();
  const c = { mini: {}, get state() { return s; }, runSearch, open } as unknown as Controller;
  const show = () => render(<ConvList c={c} s={s} onPicked={picked} />, root);
  const publish = (query: string) => { s = { ...s, search: result(query) }; show(); };
  return { runSearch, open, picked, show, publish };
}

it("waits for finalized Navigator search text instead of reading during composition", async () => {
  const { runSearch, show } = setup();
  await act(() => show());
  await advance();
  runSearch.mockClear();
  await act(() => type("queued"));
  await act(() => compose("compositionstart"));
  await advance();
  expect(runSearch).not.toHaveBeenCalled();
  await act(() => type("ka"));
  await advance();
  expect(field().value).toBe("ka");
  expect(runSearch).not.toHaveBeenCalled();
  await act(() => { field().value = "確認メモ"; compose("compositionend"); });
  await advance();
  expect(runSearch).toHaveBeenCalledExactlyOnceWith("確認メモ", ["fixture"]);
});

it.each(["editing", "composing"] as const)("retires a Navigator chat hit before repaint when %s", async (kind) => {
  const { open, picked, show, publish } = setup();
  await act(() => show());
  await act(() => type("review"));
  const previous = must(root.querySelector<HTMLButtonElement>("button.hit"), "first hit");
  await act(() => {
    if (kind === "editing") type("replaced");
    else compose("compositionstart");
    previous.click();
  });
  expect(open).not.toHaveBeenCalled();
  expect(picked).not.toHaveBeenCalled();
  await act(() => { field().value = "確認メモ"; compose("compositionend"); });
  await act(() => publish("確認メモ"));
  const fresh = must(root.querySelector<HTMLButtonElement>("button.hit"), "fresh hit");
  await act(() => fresh.click());
  expect(open).toHaveBeenCalledExactlyOnceWith("fixture");
  expect(picked).toHaveBeenCalledOnce();
});

const projectPicker = () => must(root.querySelector<HTMLSelectElement>('select[aria-label="Project"]'), "project picker");
const chooseProject = (value: string) => {
  const picker = projectPicker();
  picker.value = value;
  picker.dispatchEvent(new Event("change", { bubbles: true }));
};
const projectNotListed = "No chats from the selected project are in this list.";

function projectList() {
  const left = { id: "left", title: "Original chat", updatedAt: 1, project: "Design", projectId: "design", projectWorkspace: "first" };
  const right = { id: "right", title: "Other chat", updatedAt: 1, project: "Design", projectId: "design", projectWorkspace: "other" };
  const selected = JSON.stringify([left.projectWorkspace, left.projectId]);
  const read = (scope: string, ...rows: typeof left[]): UiState["search"] => ({
    query: "review", scopeKey: scope, hits: rows.map(({ id, title }) => ({ id, title })),
  });
  let s = { ready: true, convs: [left, right], sessions: {}, runs: {}, search: read("left", left) } as UiState;
  const runSearch = vi.fn<Controller["runSearch"]>().mockResolvedValue(undefined);
  const open = vi.fn<Controller["open"]>().mockResolvedValue(true);
  const retryChatList = vi.fn<Controller["retryChatList"]>().mockResolvedValue(undefined);
  const picked = vi.fn();
  const c = { mini: {}, get state() { return s; }, runSearch, open, retryChatList } as unknown as Controller;
  const show = () => render(<ConvList c={c} s={s} onPicked={picked} />, root);
  const update = (next: Partial<Pick<UiState, "chatListRead" | "convs" | "search">>) => {
    s = { ...s, ...next };
    show();
  };
  return { left, right, selected, read, runSearch, open, retryChatList, picked, show, update };
}

it.each([false, true])("P3799 retires a previous project hit before repaint (returns to All: %s)", async (returnsToAll) => {
  const { left, right, selected, read, open, picked, show, update } = projectList();
  const all = read("left\nright", left, right);
  await act(() => show());
  await act(() => type("review"));
  await act(() => update({ search: all }));
  const hit = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>("button.hit")]
    .find((el) => el.textContent === title), title);
  const stale = hit(right.title);
  await act(() => {
    chooseProject(selected);
    if (returnsToAll) chooseProject("");
    stale.click();
  });
  expect(open, "an older displayed hit must not open a chat after a project choice").not.toHaveBeenCalled();
  expect(picked).not.toHaveBeenCalled();
  const fresh = returnsToAll ? right : left;
  if (!returnsToAll) await act(() => update({ search: read("left", left) }));
  expect(field().value).toBe("review");
  await act(() => hit(fresh.title).click());
  expect(open).toHaveBeenCalledExactlyOnceWith(fresh.id);
  expect(picked).toHaveBeenCalledOnce();
});

it("P3799 retires an old failed search Retry before repaint and searches the newly selected project", async () => {
  const { left, right, selected, read, runSearch, open, picked, show, update } = projectList();
  await act(() => show());
  await act(() => type("review"));
  await advance();
  runSearch.mockClear();
  await act(() => update({ search: { ...read("left\nright", left, right), failed: true, hits: [] } }));
  const stale = must([...root.querySelectorAll<HTMLButtonElement>("button")]
    .find((el) => el.textContent === "Retry search"), "old search Retry");
  await act(() => { chooseProject(selected); stale.click(); });
  expect(runSearch, "an older Retry must not search the previous set of chats").not.toHaveBeenCalled();
  await advance();
  expect(runSearch).toHaveBeenCalledExactlyOnceWith("review", [left.id]);
  expect(field().value).toBe("review");
  expect(open).not.toHaveBeenCalled();
  expect(picked).not.toHaveBeenCalled();
});

it("keeps the exact project scope and query when that confirmed chat list drops the project", async () => {
  const { left, right, selected, read, runSearch, open, retryChatList, show, update } = projectList();
  await act(() => show());
  await act(() => { chooseProject(selected); type("  review  "); });
  const query = field();
  expect(root.querySelector("button.hit")?.textContent).toBe(left.title);
  await advance();
  runSearch.mockClear();

  await act(() => update({ convs: [right], search: read("") }));
  expect(root.querySelector('[role="status"]')?.textContent).toBe(projectNotListed);
  expect(root.textContent).not.toContain("No chat matches");
  expect(root.textContent).not.toContain(right.title);
  expect(field()).toBe(query);
  expect(query.value).toBe("  review  ");
  const option = projectPicker().selectedOptions.item(0);
  expect(option?.textContent).toBe("Selected project not in list");
  expect(option?.disabled).toBe(true);
  expect(projectPicker().outerHTML).not.toContain(left.projectWorkspace);
  await advance();
  expect(runSearch).toHaveBeenCalledExactlyOnceWith("  review  ", []);
  runSearch.mockClear();

  await act(() => chooseProject(""));
  await advance();
  expect(runSearch).toHaveBeenCalledExactlyOnceWith("  review  ", [right.id]);
  await act(() => update({ search: read("right", right) }));
  expect(root.querySelector("button.hit")?.textContent).toBe(right.title);
  expect(root.textContent).not.toContain(projectNotListed);
  expect(projectPicker().value).toBe("");
  expect(query.value).toBe("  review  ");
  expect(open).not.toHaveBeenCalled();
  expect(retryChatList).not.toHaveBeenCalled();
});

it("distinguishes pending and failed chat-list reads from a confirmed absent project and restores its exact option", async () => {
  const { left, right, selected, read, runSearch, open, retryChatList, show, update } = projectList();
  await act(() => show());
  await act(() => { chooseProject(selected); type("review"); });
  await advance();
  runSearch.mockClear();
  const query = field();

  await act(() => update({ convs: [], chatListRead: { phase: "checking" } }));
  expect(root.textContent).toContain("Reading saved chats");
  expect(root.textContent).not.toContain(projectNotListed);
  expect(root.textContent).not.toContain("Selected project not in list");
  await advance();
  expect(runSearch).not.toHaveBeenCalled();
  await act(() => update({ chatListRead: { phase: "unavailable" } }));
  expect(root.textContent).toContain("Could not read saved chats");
  expect(root.textContent).not.toContain(projectNotListed);
  expect(root.textContent).not.toContain("Selected project not in list");
  await advance();
  expect(runSearch).not.toHaveBeenCalled();

  await act(() => update({ chatListRead: undefined, search: read("") }));
  expect(root.querySelector('[role="status"]')?.textContent).toBe(projectNotListed);
  expect(projectPicker().selectedOptions.item(0)?.textContent).toBe("Selected project not in list");
  expect([...projectPicker().options].some(option => option.value === "" && !option.disabled)).toBe(true);

  await act(() => update({ convs: [right, left], search: read("left", left) }));
  expect(root.textContent).not.toContain(projectNotListed);
  expect(projectPicker().value).toBe(selected);
  expect(root.querySelector("button.hit")?.textContent).toBe(left.title);
  expect(root.textContent).not.toContain(right.title);
  expect(field()).toBe(query);
  expect(query.value).toBe("review");
  expect(open).not.toHaveBeenCalled();
  expect(retryChatList).not.toHaveBeenCalled();
});
