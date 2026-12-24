// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { JsonView, type JsonPick, type JsonViewProps } from "./jsonView";

const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => act(() => render(null, root)));
const TEXT = '{"id":1234567890123456789,"user":{"name":"Ada","site":"https://a.example/x"},"items":[{"n":1,"ok":true},{"n":2,"ok":false}],"id2":[]}';
const mount = (p: Partial<JsonViewProps> = {}) => act(() => { render(<JsonView text={TEXT} label="Answer" {...p} />, root); });
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const rows = () => [...root.querySelectorAll('[role="treeitem"]')].map((r) => r.getAttribute("aria-label"));
const tree = () => must(root.querySelector<HTMLElement>('[role="tree"]'));
const key = (k: string, more: KeyboardEventInit = {}, el: Element = tree()) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); });
const button = (words: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words || b.getAttribute("aria-label") === words));
const press = (words: string) => act(() => { button(words).click(); });
const here = () => [...root.querySelectorAll(".jv-crumbs button")].slice(1).map((b) => b.textContent).join("");

it("is a tree of rows with a number as it is written, and arrows open, close and move", () => {
  mount({ initialOpen: 1 });
  expect(rows()).toEqual(["4 fields", "id: 1234567890123456789", "user: 2 fields", "items: 2 items", "id2: No items"]);
  key("ArrowDown"); key("ArrowDown"); key("ArrowRight"); key("ArrowRight");
  expect(here()).toBe("user.name");
  expect(tree().getAttribute("aria-activedescendant")).toBe(root.querySelector('[aria-selected="true"]')?.id);
  key("ArrowLeft"); key("ArrowLeft");
  expect(rows()).toHaveLength(5);
  key("*");
  expect(rows()).toHaveLength(9);
  key("End");
  expect(here()).toBe("id2");
  expect(root.querySelector('[aria-selected="true"]')?.hasAttribute("aria-expanded")).toBe(false);
});

it("hands the row it is on to the app, value, paths, source and place", () => {
  const onPick = vi.fn<(e: JsonPick) => void>();
  mount({ onPick, pickLabel: "Check this value", initialOpen: "all" });
  for (let i = 0; i < 6; i++) key("ArrowDown");
  key("Enter", { metaKey: true });
  expect(onPick.mock.calls[0]?.[0]).toMatchObject({ path: "items[0]", jsonPath: "$.items[0]", value: { n: 1, ok: true }, raw: '{"n":1,"ok":true}', kind: "object" });
  act(() => { must(root.querySelector<HTMLElement>('[aria-label^="name:"] .jv-pick')).click(); });
  const e = must(onPick.mock.calls[1])[0];
  expect(e).toMatchObject({ path: "user.name", value: "Ada", raw: '"Ada"', kind: "string" });
  expect(TEXT.slice(e.from, e.end)).toBe('"name":"Ada"');
});

it("says what the app marks, in words, and counts what is wrong inside a folded row", () => {
  mount({ initialOpen: 1, marks: { "$.id": { tone: "ok", text: "As expected" }, "$.user.name": { tone: "bad", text: "Expected Jonas" } } });
  expect(rows()[1]).toBe("id: 1234567890123456789, As expected");
  expect(root.querySelector('[aria-label^="user"] .jv-mark')?.textContent).toBe("1 inside");
  press("Open a level");
  expect(root.querySelector('[aria-label^="user"] .jv-mark')).toBeNull();
  expect(root.querySelector('[aria-label^="name"] .jv-mark')?.textContent).toBe("Expected Jonas");
});

it("finds names and values, steps through them and opens what is folded", async () => {
  mount({ initialOpen: 1 });
  const field = must(root.querySelector("input"));
  await act(async () => { field.value = "OK"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => expect(root.querySelector(".jv-found")?.textContent).toBe("1 of 2"));
  expect(here()).toBe("items[0].ok");
  key("Enter", {}, field);
  expect(here()).toBe("items[1].ok");
  key("Enter", {}, field);
  expect(here()).toBe("items[0].ok");
  key("Enter", { shiftKey: true }, field);
  expect(root.querySelector(".jv-found")?.textContent).toBe("2 of 2");
  expect(root.querySelector("[data-hit] mark")?.textContent).toBe("ok");
});

it("shows a list of like objects as a table, and a cell leads back to its row", () => {
  mount({ initialOpen: 1 });
  act(() => { must(root.querySelector<HTMLElement>('[aria-label^="items"] .jv-acts button')).click(); });
  const grid = must(root.querySelector<HTMLElement>('[role="grid"]'));
  expect([...grid.querySelectorAll('[role="columnheader"]')].map((h) => h.textContent)).toEqual(["Number", "n", "ok"]);
  act(() => { must(grid.querySelector<HTMLElement>(".jv-th.jv-n button")).click(); });
  act(() => { must(grid.querySelector<HTMLElement>(".jv-th.jv-n button")).click(); });
  expect([...grid.querySelectorAll('[role="gridcell"]')].map((c) => c.textContent)).toEqual(["2", "false", "1", "true"]);
  key("ArrowDown", {}, grid); key("ArrowRight", {}, grid);
  expect(here()).toBe("items[1].ok");
  key("Enter", {}, grid);
  expect(root.querySelector('[role="grid"]')).toBeNull();
  expect(here()).toBe("items[1].ok");
});

it("copies the value and the path of the row", async () => {
  const wrote: string[] = [], had = document.execCommand;
  document.execCommand = () => { wrote.push((document.activeElement as HTMLTextAreaElement).value); return true; };
  try {
    mount({ initialOpen: "all" });
    for (let i = 0; i < 3; i++) key("ArrowDown");
    await act(async () => { button("Copy path").click(); });
    expect(root.querySelector(".jv-said")?.textContent).toBe("Path copied");
    await act(async () => { button("Copy value").click(); });
    key("Home"); key("ArrowDown");
    key("c", { ctrlKey: true }); key("C", { ctrlKey: true, shiftKey: true });
    expect(wrote).toEqual(["user.name", "Ada", "1234567890123456789", "id"]);
  } finally { document.execCommand = had; }
});

it("follows a text that changes and stays where the person was", () => {
  mount({ initialOpen: "all" });
  for (let i = 0; i < 3; i++) key("ArrowDown");
  mount({ initialOpen: "all", text: TEXT.replace('{"id"', '{"first":0,"id"').replace("Ada", "Bo") });
  expect(here()).toBe("user.name");
  expect(rows()).toContain("name: Bo");
});

it("only offers to open a link when the app can", () => {
  const onLink = vi.fn();
  mount({ initialOpen: "all" });
  expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Open link")).toBe(false);
  mount({ initialOpen: "all", onLink });
  press("Open link");
  expect(onLink).toHaveBeenCalledWith("https://a.example/x");
});

it("says where a text can't be read, and an empty one", () => {
  const onProblem = vi.fn();
  mount({ text: '{\n "a": 1,\n}', onProblem });
  expect(root.textContent).toContain("There is a comma here with nothing after it.");
  press("Go to line 2");
  expect(onProblem.mock.calls[0]?.[0]).toMatchObject({ line: 2, column: 8, offset: 9 });
  mount({ text: "" });
  expect(root.textContent).toContain("Nothing to read");
});

it("a large text is read in steps and only the rows in view are drawn", async () => {
  mount({ text: JSON.stringify(Array.from({ length: 60_000 }, (_, i) => ({ i, name: `n${i}` }))) });
  await vi.waitFor(() => expect(root.querySelector('[role="tree"]')).not.toBeNull(), { timeout: 10_000 });
  press("Open a level");
  expect(root.querySelectorAll('[role="treeitem"]').length).toBeLessThan(80);
}, 20_000);
