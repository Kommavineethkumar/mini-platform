// @vitest-environment happy-dom
// "Make an app from this…" for the open file (Labs: Make an app from this): what is on screen goes to Builder, unsaved edits and all.
import { makeAppSwitch } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { previewOf } from "../src/core";
import { makeAppRows } from "../src/makeAppRow";
import { RUN_ON_LABEL } from "../src/runOn";
import { closeMore, menuItem, moreButton, openMore, press } from "./menus";

const LABEL = "Make an app from this…";
const h = vi.hoisted(() => ({ file: "", text: "", oversize: false, settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>, read: vi.fn(), apiRead: vi.fn(), send: vi.fn(), toastError: vi.fn() }));
vi.mock("../src/api", () => ({ explain: (e: unknown) => String((e as Error).message), api: {
  list: async (path: string) => ({ path, entries: [{ path: h.file, name: h.file, kind: "file", size: 9, mtime: 1, hidden: false, blocked: false }] }),
  read: h.apiRead, recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }), checkpoints: async () => ({ checkpoints: [] }), search: async () => ({ results: [] }),
} }));
vi.mock("@mini/sdk", async (original) => {
  const { MAKE_APP_LABEL, makeAppRequest } = await original<typeof import("@mini/sdk")>();
  return { MAKE_APP_LABEL, makeAppRequest, mini: {
    get settings() { return h.settings; }, context: { workspace: "one" }, get view() { return { params: h.params, slot: "full-page" }; }, on: () => () => {}, handle: () => () => {},
    intents: { send: h.send }, ui: { setTitle: () => {}, toast: () => {}, toastError: h.toastError }, fs: { watch: async () => () => {}, read: h.read },
  } };
});
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => {
  h.settings = {}; h.oversize = false; h.params = {};
  h.apiRead.mockImplementation(async (path: string) => ({ path, preview: h.oversize ? { kind: "oversize", size: 3_000_000, summary: "At 2.9 MB, it is too large to show here." } : previewOf(path, h.text), revision: "r" }));
  h.read.mockImplementation(async () => ({ data: btoa(h.text), eof: true }));
  h.send.mockResolvedValue({ ok: true, handler: "dev.mini.builder/view:main", status: "opened" });
  makeAppSwitch.set(true);
});
afterEach(async () => { await act(() => render(null, root)); makeAppSwitch.set(false); vi.clearAllMocks(); });
const mount = async (file: string, text: string, shown: string) => {
  h.file = file; h.text = text;
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(moreButton(root, "file")).not.toBeNull());
  await vi.waitFor(() => expect(root.querySelector(shown)).toBeTruthy());
};
/** The whole menu, opened to its end. */
const names = async () => {
  await closeMore(root);
  await openMore(root, "file");
  expect(document.body.querySelectorAll('[role="menu"] [role="menuitem"]').length).toBeLessThanOrEqual(10);
  if (menuItem("More…")) await press(menuItem("More…"));
  return [...document.body.querySelectorAll('[role="menuitem"] .t')].map((t) => t.firstChild?.textContent);
};
const sent = async () => { await names(); await press(menuItem(LABEL)); return h.send.mock.calls.at(-1)?.[0]; };

it("follows the recipe row, and is there only while the switch is on", async () => {
  await mount("plan.md", "words", ".pv-page");
  const on = await names();
  expect(on.indexOf(LABEL)).toBeGreaterThan(on.indexOf(RUN_ON_LABEL.file));
  await act(() => makeAppSwitch.set(false));
  const off = await names();
  expect(off).toEqual(on.filter((n) => n !== LABEL));
});

it("hands over a list with what the person has typed but not saved", async () => {
  await mount("todo.md", "- [ ] one\n- [ ] two", ".pv-page");
  await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Edit")?.click(); });
  await act(async () => { const box = root.querySelector("textarea"); if (box) { box.value = "- [x] one\n- [ ] two\n- [ ] three"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(await sent()).toMatchObject({ intent: "make.app", data: {
    kind: "file", title: "todo.md", text: "- [x] one\n- [ ] two\n- [ ] three", list: [{ text: "one", done: true }, { text: "two", done: false }, { text: "three", done: false }],
    back: { view: "main", params: { path: "todo.md", show: true } },
  } });
  expect(h.apiRead).toHaveBeenCalledTimes(1);
});

const LONG = `Item,Cost\n${Array.from({ length: 400 }, (_, i) => `row ${i + 1},${i}`).join("\n")}\n`;
it("hands over the rows the preview holds, and reads no more of the file for it", async () => {
  await mount("costs.csv", LONG, ".csv-wrap table");
  expect((await sent()).data.table).toMatchObject({ columns: [{ name: "Item", type: "text" }, { name: "Cost", type: "number" }], count: 249 });
  expect(h.read).not.toHaveBeenCalled();
});

it("counts every row of a table Files has read to its end, also one too big for the preview", async () => {
  h.settings = { labsTables: true }; h.oversize = true;
  await mount("costs.csv", LONG, ".tv table");
  const { data } = await sent();
  expect(data.table.count).toBe(400);
  expect(data.table.rows).toHaveLength(5);
  expect(h.read).toHaveBeenCalledTimes(1);
});

it("opens the file again from its way back", async () => {
  await mount("plan.md", "words", ".pv-page");
  const { params } = (await sent()).data.back;
  await act(() => render(null, root));
  h.apiRead.mockClear(); h.params = params;
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(h.apiRead).toHaveBeenCalledWith("plan.md"));
});

const host = { send: h.send, failed: h.toastError };
const rowsFor = (path: string, text: string) => makeAppRows({ path, preview: previewOf(path, text) }, host);
it("is offered for tables, words and JSON, and for nothing else", () => {
  for (const [path, text] of [["a.csv", "A,B\n1,2"], ["a.tsv", "A\tB"], ["a.md", "x"], ["a.txt", "x"], ["README", "x"], ["a.json", "{}"], ["a.json", "{broken"]] as const) expect(rowsFor(path, text), path).toHaveLength(1);
  for (const path of ["a.ts", "a.rb", "a.yaml", "a.html", "a.png", "a.pdf", "a.zip", "id_rsa", ".env", "keys/a.pem", ".ssh/a.txt", "tokens/a.csv"]) expect(rowsFor(path, "x"), path).toEqual([]);
  for (const path of ["a.md", "a.csv", "a.txt", "a.json"]) expect(rowsFor(path, " \n"), path).toEqual([]);
  expect(makeAppRows({ path: "a.csv", preview: { kind: "oversize", size: 9 } }, host)).toEqual([]);
});
it("reads JSON as a table when it is one, whatever its fields are called", () => {
  rowsFor("a.json", '[{"2026":5,"on":"2026-01-02"},{"2026":7,"on":"2026-01-03"}]')[0]?.onSelect();
  expect(h.send.mock.calls[0]?.[0].data.table).toEqual({ columns: [{ name: "2026", type: "number" }, { name: "on", type: "date" }], rows: [["5", "2026-01-02"], ["7", "2026-01-03"]], count: 2 });
  rowsFor("b.json", '{"a":{"b":1}}')[0]?.onSelect();
  expect(h.send.mock.calls[1]?.[0].data).toMatchObject({ text: '{\n  "a": {\n    "b": 1\n  }\n}' });
});
it("says so only when the hand-off itself broke", async () => {
  h.send.mockRejectedValueOnce(new Error("gone"));
  rowsFor("a.md", "x")[0]?.onSelect();
  await vi.waitFor(() => expect(h.toastError).toHaveBeenCalledWith("Files could not hand this over. Try again."));
});
