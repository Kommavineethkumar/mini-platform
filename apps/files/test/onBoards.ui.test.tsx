// @vitest-environment happy-dom
// "Lay out on a board…" and "Open its board" for a CSV file (src/onBoards.ts): the row in the file's menu, what Canvas is opened with, and the
// files and answers without one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { App } from "../src/App";
import { previewOf } from "../src/core";

const ACTION = "canvas.copies.where.v1";
const h = vi.hoisted(() => ({ send: vi.fn(), toast: vi.fn(), call: vi.fn(), files: {} as Record<string, string>, offered: [] as string[] }));
vi.mock("../src/api", () => ({ explain: (e: Error) => e.message, api: {
  list: async (path: string) => ({ path, entries: Object.keys(h.files).map((p) => ({ path: p, name: p, kind: "file", size: 9, mtime: 1, hidden: false, blocked: false })) }),
  read: async (path: string) => ({ path, preview: previewOf(path, h.files[path] ?? ""), revision: "r" }), recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }),
} }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, context: { workspace: "one" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  cap: async (id: string, op: string) => (id === "actions.invoke" && op === "list" ? { actions: h.offered.map((x) => ({ id: x })) } : {}), call: h.call,
  onActive: (cb: (on: boolean) => void) => { cb(true); return () => {}; },
  ui: { setTitle: () => {}, toast: h.toast, toastError: h.toast }, fs: { watch: async () => () => {} }, intents: { send: h.send },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

let root: HTMLDivElement;
beforeEach(() => { h.send.mockReset().mockResolvedValue({ ok: true }); h.toast.mockReset(); h.call.mockReset().mockResolvedValue({ on: true, boards: [] }); h.offered = [ACTION]; root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });
const button = (words: string) => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === words || b.querySelector(".t")?.firstChild?.textContent?.trim() === words || b.textContent?.trim() === words);
const press = (words: string) => act(async () => { const b = button(words); if (!b) throw new Error(`no ${words}`); b.click(); });
/** The file's whole menu, open. */
const menu = async (name: string) => {
  h.files = { [name]: "x,y\n1,2\n" };
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(button(`More for ${name}`)).toBeTruthy());
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  await press(`More for ${name}`);
  if (button("More…")) await press("More…");
};
const asked = () => h.call.mock.calls.filter(([a]) => a === ACTION).map(([, i]) => i);

it("lays the file out: Canvas is asked by its path alone, and opened with it", async () => {
  await menu("a.csv");
  expect(asked()).toEqual([{ kind: "table", ref: "a.csv" }]);
  await press("Lay out on a board…");
  expect(h.send).toHaveBeenCalledExactlyOnceWith({ intent: "canvas.open", data: { layOut: { kind: "table", id: "a.csv", at: expect.any(Number) } } });
});

it("opens the board it is on, named under the row, and says when Canvas could not be opened", async () => {
  h.call.mockResolvedValue({ on: true, boards: [{ title: "Launch plan", back: { go: "f:1" } }] });
  h.send.mockRejectedValue(new Error("gone"));
  await menu("a.tsv");
  expect(button("Lay out on a board…")).toBeUndefined();
  expect(button("Open its board")?.textContent).toContain("Launch plan");
  await press("Open its board");
  expect(h.send).toHaveBeenCalledExactlyOnceWith({ intent: "canvas.open", data: { go: "f:1" } });
  await vi.waitFor(() => expect(h.toast).toHaveBeenCalledWith("Canvas could not be opened. Try again."));
});

it.each([["an Excel file", "b.xlsx", undefined], ["a text file", "b.txt", undefined], ["the switch off", "a.csv", { on: false, boards: [] }], ["a strange answer", "a.csv", "x"]])("no row: %s", async (_, name, answer) => {
  if (answer) h.call.mockResolvedValue(answer);
  await menu(name);
  expect(button("Copy file name")).toBeTruthy();
  expect([button("Lay out on a board…"), button("Open its board"), asked().length]).toEqual([undefined, undefined, answer ? 1 : 0]);
});

it("asks nobody where no app offers it, and may ask Canvas for nothing else", async () => {
  h.offered = [];
  await menu("a.csv");
  expect([asked().length, button("Lay out on a board…")]).toEqual([0, undefined]);
  expect(manifest.capabilities.find((c) => c.id === "actions.invoke")?.actions?.filter((a) => a.startsWith("canvas."))).toEqual([ACTION]);
});
