// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";

const COUNT = 3000;
const api = vi.hoisted(() => ({
  list: vi.fn(async (path: string) => ({ path, entries: Array.from({ length: 3000 }, (_, i) => ({ path: `f${i}.txt`, name: `f${i}.txt`, kind: "file", size: 1 })) })),
  read: vi.fn(async (path: string) => ({ path, preview: { kind: "text", content: "a", size: 1 }, revision: "r" })),
  recent: vi.fn(async () => ({ items: [] })),
  bookmarks: vi.fn(async () => ({ bookmarks: [] })),
}));
vi.mock("../src/api", () => ({ api, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  ui: { setTitle: () => {} },
  fs: { watch: async () => () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.createElement("div");
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("draws a part of a folder of thousands, and the keyboard still reaches its last file", async () => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(".file-row")).not.toBeNull());
  const rows = () => [...root.querySelectorAll<HTMLElement>(".file-row")];
  const list = root.querySelector<HTMLElement>(".file-list");
  if (!list) throw new Error("the files list is missing");
  expect(rows().length).toBeLessThan(150);
  expect(rows()[0]?.getAttribute("aria-setsize")).toBe(String(COUNT));
  const press = (key: string) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  const named = () => document.getElementById(list.getAttribute("aria-activedescendant") ?? "");
  list.focus();
  await press("End");
  expect(named()?.dataset.flipKey).toBe(`f${COUNT - 1}.txt`);
  expect(named()?.getAttribute("aria-posinset")).toBe(String(COUNT));
  expect(document.activeElement).toBe(list);

  // A pressed row holds the keyboard itself; scrolled out of sight, the list takes it and the row is still the one named.
  const last = rows().at(-1);
  await act(async () => { last?.focus(); });
  await act(async () => { list.scrollTop = 0; list.dispatchEvent(new Event("scroll")); });
  expect(rows()[0]?.dataset.flipKey).toBe("f0.txt");
  expect(document.activeElement).toBe(list);
  expect(named()?.dataset.flipKey).toBe(`f${COUNT - 1}.txt`);
});

it("does not sort a long folder again for each file the arrow keys open", async () => {
  let read = 0;
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  api.list.mockImplementation(async (path: string) => ({ path, entries: Array.from({ length: COUNT }, (_, i) => {
    const name = `f${(i * 1009) % COUNT}.txt`;
    return { path: name, get name() { read++; return name; }, kind: "file", size: 1 };
  }) }));
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector(".file-row")).not.toBeNull());
  const press = (key: string) => act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  root.querySelector<HTMLElement>(".file-list")?.focus();
  await press("End");
  read = 0;
  const opened = api.read.mock.calls.length;
  for (let i = 0; i < 3; i++) await press("ArrowUp");
  expect(api.read.mock.calls.length).toBe(opened + 3);
  // Sorting reads each name some twenty times; drawing the list, a few times.
  expect(read / COUNT / 3).toBeLessThan(8);
});
