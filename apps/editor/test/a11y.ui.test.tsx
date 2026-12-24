// @vitest-environment happy-dom
// What a screen reader is given in the Editor: where the page starts, the tree's levels, which open file is in front, and what is said.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const fs = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), cap: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { fs, cap: fs.cap, kv: { get: vi.fn(async () => undefined), set: vi.fn(), delete: vi.fn() }, context: { workspace: "ws-a11y" }, on: () => () => {}, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {} } } }));
import { App } from "../src/App";
import { QuickOpen } from "../src/QuickOpen";
import { Tree } from "../src/Tree";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { act(() => render(null, root)); vi.useRealTimers(); localStorage.clear(); });

it("starts the main area with the open file's name, says which open file is in front, and keeps the cursor position quiet", async () => {
  fs.list.mockResolvedValue([{ name: "a.txt", kind: "file" }, { name: "b.txt", kind: "file" }]);
  fs.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  fs.read.mockResolvedValue("a");
  await act(async () => { render(<App />, root); });
  const main = root.querySelector("main");
  expect(main?.querySelector("h1, h2")?.outerHTML).toContain(">Editor</h1>");
  for (const name of ["a.txt", "b.txt"]) {
    await vi.waitFor(() => expect(root.querySelector(`[role="treeitem"][title="${name}"]`)).not.toBeNull());
    await act(async () => { root.querySelector<HTMLElement>(`[role="treeitem"][title="${name}"]`)?.click(); });
    await vi.waitFor(() => expect(root.querySelector(`.tabs button[title="${name}"][aria-current="true"]`)).not.toBeNull());
  }
  expect(main?.querySelector("h1")?.textContent).toBe("b.txt");
  expect([...root.querySelectorAll('ul[aria-label="Open files"] > li > .name')].map((b) => [b.textContent, b.getAttribute("aria-current")])).toEqual([["a.txt", null], ["b.txt", "true"]]);
  await vi.waitFor(() => expect(root.querySelector(".status")?.textContent).toContain("Ln 1, Col 1"));
  expect(root.querySelector(".status")?.closest('[role="status"], [aria-live]')).toBeNull();
});

it("gives every row of the tree its level and its place among its neighbours", () => {
  act(() => render(<Tree dirs={{ "": { entries: [{ name: "docs", kind: "dir", size: 0, mtime: 1 }, { name: "z.md", kind: "file", size: 0, mtime: 1 }] }, docs: { entries: [{ name: "in.md", kind: "file", size: 0, mtime: 1 }] } }}
    expanded={new Set(["docs"])} active={null} dirty={new Set()} selectedDir="" onOpen={() => {}} onSelectDir={() => {}} onToggle={() => {}} />, root));
  const of = (path: string) => ["aria-level", "aria-posinset", "aria-setsize"].map((a) => root.querySelector(`[data-path="${path}"]`)?.getAttribute(a));
  expect(of("docs")).toEqual(["1", "1", "2"]);
  expect(of("docs/in.md")).toEqual(["2", "1", "1"]);
  expect(of("z.md")).toEqual(["1", "2", "2"]);
});

it("says once how many files Quick open found, and names its list", async () => {
  vi.useFakeTimers();
  act(() => render(<QuickOpen files={["one.txt", "two.txt", "readme.md"]} open={[]} loading={false} truncated={false} onPick={() => {}} onClose={() => {}} />, root));
  const input = root.querySelector("input");
  if (!input) throw new Error("no search box");
  const type = async (value: string) => { await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const said = () => root.querySelector('.qo > [role="status"]')?.textContent;
  expect(root.querySelector('[role="listbox"]')?.getAttribute("aria-label")).toBe("Files");
  await type("t"); await type("txt");
  expect(said()).toBe("");
  await act(async () => { vi.advanceTimersByTime(600); });
  expect(said()).toBe("2 matching files");
  await type("qqqq");
  await act(async () => { vi.advanceTimersByTime(600); });
  expect(said()).toBe("No matching files");
});
