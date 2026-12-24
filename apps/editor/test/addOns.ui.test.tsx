// @vitest-environment happy-dom
// Commands from add-ons in the real app's More menu: what they are handed, one undo step, nothing written to disk, and an answer for
// text that has changed since is left out. The reading of an answer is pinned in addOns.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { App } from "../src/App";
import { moreRow } from "@mini/kit/src/testing/more";

const host = vi.hoisted(() => ({ disk: {} as Record<string, string>, toasts: [] as string[], rows: [] as object[] }));
const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const addOns = vi.hoisted(() => ({ menu: vi.fn(), run: vi.fn() }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, addOns, cap: vi.fn(async () => ({})), context: { workspace: "ws-addons" }, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast: (t: string) => { host.toasts.push(t); }, toastError: () => {} },
  on: () => () => {},
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
const name = (p: string) => p.split("/").pop() ?? "";
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const editor = () => EditorView.findFromDOM(root.querySelector(".cm-editor") as HTMLElement) as EditorView;
const text = () => editor().state.doc.toString();
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const rowOf = (label: string) => moreRow(label);
const openMore = () => click('.phead button[aria-label="More"]');
const press = async (label: string) => { const row = rowOf(label); expect(row).toBeTruthy(); await act(async () => { row?.click(); }); await flush(); };
const SORT = { id: "dev.a/sort", title: "Sort lines", from: "Line tools" };

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); host.toasts = [];
  host.disk = { "a.txt": "b\na\n" };
  addOns.menu.mockImplementation(async () => host.rows);
  host.rows = [SORT];
  mocks.list.mockImplementation(async () => Object.keys(host.disk).map((n) => ({ name: n, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: host.disk[name(p)]?.length ?? 0, mtime: 1 }));
  mocks.read.mockImplementation(async (p: string) => host.disk[name(p)] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
  await click('.trow[title="a.txt"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("runs on the whole file, as one undo step, without saving", async () => {
  addOns.run.mockResolvedValue({ ok: true, output: { text: "a\nb\n" } });
  await openMore();
  expect(rowOf("Sort lines")?.textContent).toContain("Line tools"); // who it is from
  await press("Sort lines");
  expect(addOns.run).toHaveBeenCalledWith("editor.command", "dev.a/sort", { text: "b\na\n", scope: "file", name: "a.txt", language: expect.any(String) });
  expect(text()).toBe("a\nb\n");
  expect(host.toasts).toEqual(["Sort lines: changed a.txt"]);
  expect(mocks.write).not.toHaveBeenCalled();
  act(() => { undo(editor()); });
  expect(text()).toBe("b\na\n");
});

it("shows a row that needs a selection only with one, and changes only that", async () => {
  host.rows = [{ ...SORT, needs: "selection" }];
  addOns.run.mockResolvedValue({ ok: true, output: { text: "B", message: "Done" } });
  await openMore();
  expect(rowOf("Sort lines")).toBeUndefined();
  await openMore();
  await act(async () => { editor().dispatch({ selection: { anchor: 0, head: 1 } }); });
  await openMore();
  await press("Sort lines");
  expect(text()).toBe("B\na\n");
  expect(host.toasts).toEqual(["Line tools: Done"]);
});

it("leaves the answer out when the text changed meanwhile, and says why a command failed", async () => {
  let answer: (r: object) => void = () => {};
  addOns.run.mockImplementation(() => new Promise((r) => { answer = r; }));
  await openMore(); await press("Sort lines");
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "z" } }); });
  await act(async () => { answer({ ok: true, output: { text: "a\nb\n" } }); }); await flush();
  expect(text()).toBe("zb\na\n");
  expect(host.toasts.at(-1)).toContain("changed while Line tools was working");
  addOns.run.mockResolvedValue({ ok: false, error: { code: "worker_error", message: "Line tools: it broke." } });
  await openMore(); await press("Sort lines");
  expect(root.textContent).toContain("Sort lines did not run. Line tools: it broke.");
});

it("keeps the menu short when add-ons bring many", async () => {
  host.rows = Array.from({ length: 5 }, (_, i) => ({ ...SORT, id: `dev.a/${i}`, title: `Command ${i}` }));
  await openMore();
  expect(rows().length).toBeLessThanOrEqual(10);
  expect(rows().some((r) => r.textContent?.includes("Command 0"))).toBe(false);
  expect(rowOf("Command 0")).toBeTruthy(); // in "Edit the text…", with the others
  expect(rows()).toHaveLength(6);
});
