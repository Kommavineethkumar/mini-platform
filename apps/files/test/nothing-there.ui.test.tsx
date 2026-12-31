// @vitest-environment happy-dom
// Where Files has nothing to show it says why, and has the next step beside it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";

const row = (path: string, kind: "file" | "dir") => ({ path, name: path.split("/").at(-1), kind, size: 0, mtime: 1, hidden: false, blocked: false });
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(), search: vi.fn(async () => ({ results: [], truncated: false })),
  recent: vi.fn(async () => ({ items: [] })), bookmarks: vi.fn(async () => ({ bookmarks: [] })),
  read: vi.fn(async (path: string) => ({ preview: path.endsWith(".csv") ? { kind: "csv", rows: [], size: 0 } : { kind: "markdown", content: "", outline: [], size: 0 } })),
}));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error).message) }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:a" }, view: { params: {}, slot: "full-page" }, on: () => () => {},
  fs: { watch: async () => () => {} }, handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const host = document.createElement("div");
document.body.append(host);
beforeEach(async () => {
  vi.useFakeTimers();
  apiMocks.search.mockClear();
  apiMocks.list.mockImplementation(async (path: string) => ({ path, entries: path ? [row(`${path}/plan.md`, "file")] : [row("Trips", "dir"), row("empty.md", "file"), row("empty.csv", "file"), row("film.mp4", "file")] }));
  await act(async () => { render(<App />, host); });
  await settle();
});
afterEach(() => { render(null, host); vi.useRealTimers(); });

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const box = () => host.querySelector('input[aria-label="Filter and search workspace files"]') as HTMLInputElement;
const type = async (value: string) => { await act(async () => { box().value = value; box().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(400); };
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const open = async (name: string) => { await act(async () => { [...host.querySelectorAll<HTMLElement>(".file-row")].find((r) => r.textContent?.includes(name))?.click(); }); await settle(400); };

it("says which words fit nothing, and looks in the whole workspace for them from inside a folder", async () => {
  await type("zebra");
  expect(host.querySelector(".file-column")?.textContent).toContain("Nothing here fits “zebra”.");
  expect(host.querySelector(".preview-column")?.textContent).not.toContain("Choose a file");
  expect(button("Look in the whole workspace")).toBeUndefined();
  await type("");
  await open("Trips");
  if (!host.textContent?.includes("plan.md")) await open("Trips");
  await type("zebra");
  expect(host.querySelector(".file-column")?.textContent).toContain("Nothing in Trips fits “zebra”.");
  await act(async () => { button("Look in the whole workspace")?.click(); });
  await settle(400);
  expect([box().value, apiMocks.search.mock.lastCall, document.activeElement === box()]).toEqual(["zebra", ["zebra", ""], true]);
});

it("empties the filter with a button, and the keyboard stays in the box", async () => {
  expect(button("Clear filter")).toBeUndefined();
  await type("zebra");
  await act(async () => { button("Clear filter")?.click(); });
  expect([box().value, document.activeElement === box(), button("Clear filter")]).toEqual(["", true, undefined]);
});

it("says that an empty file is empty, and starts writing in it", async () => {
  await open("empty.csv");
  expect(host.querySelector(".preview-column")?.textContent).toContain("This file is empty");
  expect(button("Write in it")).toBeUndefined();
  // An empty film is a download that failed, not a page.
  await open("film.mp4");
  expect(host.querySelector(".preview-column")?.textContent).toContain("This file is empty");
  expect([button("Write in it"), button("Edit")]).toEqual([undefined, undefined]);
  await open("empty.md");
  expect(host.querySelector(".preview-column")?.textContent).toContain("This file is empty");
  await act(async () => { button("Write in it")?.click(); });
  const text = host.querySelector("textarea");
  expect([text?.getAttribute("aria-label"), document.activeElement === text]).toEqual(["Edit empty.md", true]);
});

it("shows a text from Windows that is not UTF-8, and offers no edit that could not be saved", async () => {
  apiMocks.read.mockResolvedValueOnce({ preview: { kind: "text", content: "M\u00fcller, K\u00f6ln", older: true, size: 12 } } as never);
  await open("empty.md");
  const pane = host.querySelector(".preview-column");
  expect(pane?.textContent).toContain("M\u00fcller, K\u00f6ln");
  expect(pane?.textContent).toContain("Older kind of text, only to read here");
  expect(button("Edit")).toBeUndefined();
});

it("shows a long JSON file whole as text, where a tree would leave out most of it", async () => {
  const { previewOf } = await import("../src/core");
  const people = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: i, name: `Person ${i}`, town: "Leeds" })));
  apiMocks.read.mockResolvedValueOnce({ preview: previewOf("people.json", people(900)) } as never);
  await open("empty.md");
  const pane = () => host.querySelector(".preview-column");
  expect(pane()?.textContent).toContain('"Person 899"');
  expect(pane()?.querySelector(".json-tree")).toBeNull();
  apiMocks.read.mockResolvedValueOnce({ preview: previewOf("people.json", people(300)) } as never);
  await open("empty.csv");
  expect(pane()?.querySelector(".json-tree")?.textContent).toContain('"Person 299"');
});
