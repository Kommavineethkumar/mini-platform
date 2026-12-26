// @vitest-environment happy-dom
// From the list: what a row's menu and its Delete key do, Enter in the search, how many were found, the find keys, and Trash's own search.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type N = { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number; trashedAt?: number };
const mk = (id: string, title: string, at: number, more = ""): N => ({ id, text: `${title}\n${more}`, title, pinned: false, createdAt: 1, updatedAt: at });
let notes: N[] = [], trashed: N[] = [];
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(), search: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), get: vi.fn(),
  restore: vi.fn(), trash: vi.fn(), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, on: new Map<string, (v: unknown) => void>(), toast: vi.fn() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return sdk.settings; }, view: { params: {}, slot: "pane" },
    on: (n: string, f: (v: unknown) => void) => { sdk.on.set(n, f); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: sdk.toast, toastError: vi.fn(), openView: vi.fn() }, actions: { did: vi.fn(() => true) },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const later = async (ms = 5) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(); };
const titles = () => [...host.querySelectorAll(".item:not([data-exit]) .title")].map((t) => t.textContent);
const row = (id: string) => { const r = host.querySelector<HTMLButtonElement>(`button[data-row="${id}"]:not([data-exit])`); if (!r) throw new Error(`no row ${id}`); return r; };
const key = async (el: Element, k: string, init: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }); await act(async () => { el.dispatchEvent(e); }); await later(); return e.defaultPrevented; };
const menu = async (id: string) => { row(id).focus(); await act(async () => { row(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })); }); await tick(); };
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const choose = async (label: string) => { const m = items().find((r) => r.textContent?.startsWith(label)); if (!m) throw new Error(`no ${label}`); await act(async () => { m.click(); }); await later(); };
const undo = async () => { await act(async () => { sdk.on.get("command")?.({ name: "toast.action", args: { action: "Undo" } }); }); await tick(); };
const type = async (el: HTMLInputElement, v: string) => { el.focus(); el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await later(200); };
const search = () => host.querySelector<HTMLInputElement>(".list-head input") as HTMLInputElement;

beforeEach(async () => {
  vi.clearAllMocks();
  notes = [mk("n_1", "One", 30), mk("n_2", "Two", 20, "about milk"), mk("n_3", "Three", 10, "about milk")];
  trashed = [];
  apiMocks.list.mockImplementation(async () => [...notes]);
  apiMocks.trash.mockImplementation(async () => [...trashed]);
  apiMocks.search.mockImplementation(async (q: string) => notes.filter((n) => n.text.toLowerCase().includes(q.toLowerCase())).map((n) => ({ ...n, snippet: "" })));
  apiMocks.update.mockImplementation(async (id: string, p: Partial<N>) => { const n = { ...notes.find((x) => x.id === id), ...p } as N; notes = notes.map((x) => (x.id === id ? n : x)); return n; });
  apiMocks.remove.mockImplementation(async (id: string) => { const n = notes.find((x) => x.id === id); if (n) { notes = notes.filter((x) => x !== n); trashed = [{ ...n, trashedAt: 99 }, ...trashed]; } return true; });
  apiMocks.restore.mockImplementation(async (id: string) => { const n = trashed.find((x) => x.id === id) as N; trashed = trashed.filter((x) => x !== n); notes = [...notes, n]; return n; });
  sdk.settings = {};
  await act(async () => { render(<App />, host); }); await tick(14);
});
afterEach(() => { render(null, host); });

it("opens a menu on a row, pins from it, and leaves the open note alone", async () => {
  await act(async () => { row("n_1").click(); }); await tick();
  await menu("n_2");
  expect(items().map((m) => m.querySelector(".t")?.firstChild?.textContent)).toEqual(["Open", "Pin note", "Make a copy", "Copy a link to this note", "Delete note"]);
  await choose("Pin note");
  expect(apiMocks.update).toHaveBeenCalledWith("n_2", { pinned: true }, "local:ws_1");
  expect(host.querySelector('.item[aria-current="true"]')).toBe(row("n_1"));
  await menu("n_2");
  expect(items()[1]?.textContent).toContain("Unpin note");
});

it("opens the same menu with Shift+F10, and makes a copy of the row's note", async () => {
  row("n_3").focus();
  expect(await key(row("n_3"), "F10", { shiftKey: true })).toBe(true);
  await choose("Make a copy");
  expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe("Copy of Three\nabout milk");
});

it("moves notes to Trash with Delete, keeps the keyboard in the list, and Undo brings back each of them", async () => {
  row("n_1").focus();
  expect(await key(row("n_1"), "Delete")).toBe(true);
  expect(apiMocks.remove).toHaveBeenLastCalledWith("n_1", "local:ws_1");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(row("n_2")));
  await key(row("n_2"), "Delete");
  expect(titles()).toEqual(["Three"]);
  expect(sdk.toast).toHaveBeenCalledTimes(2);
  await undo(); await undo();
  expect(titles().sort()).toEqual(["One", "Three", "Two"]);
});

it("does not go on through the list while Delete is held down", async () => {
  row("n_1").focus();
  expect(await key(row("n_1"), "Delete", { repeat: true })).toBe(true);
  expect(apiMocks.remove).not.toHaveBeenCalled();
});

it("says so when a note could not be moved, and keeps its row", async () => {
  apiMocks.remove.mockResolvedValueOnce(undefined);
  await key(row("n_2"), "Delete");
  expect(titles()).toContain("Two");
  expect(host.textContent).toContain("Notes could not confirm the move to Trash.");
});

it("says how many were found, and Enter opens the first", async () => {
  await type(search(), "milk");
  expect(host.querySelector(".sec")?.textContent).toBe("2 matches");
  expect(await key(search(), "Enter")).toBe(true);
  expect(document.activeElement).toBe(row("n_2"));
  expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe("Two\nabout milk");
  await type(search(), "one");
  expect(host.querySelector(".sec")?.textContent).toBe("1 match");
  await type(search(), "nowhere");
  expect(await key(search(), "Enter")).toBe(false);
});

it("goes to the search with the find keys, unless the open note has a find bar of its own", async () => {
  await act(async () => { row("n_1").click(); }); await tick();
  const ta = host.querySelector("textarea.body") as HTMLTextAreaElement;
  ta.focus();
  expect(await key(ta, "f", { ctrlKey: true })).toBe(true);
  expect(document.activeElement).toBe(search());
  sdk.settings = { labsFindInNote: true };
  ta.focus();
  await key(ta, "f", { ctrlKey: true });
  expect(document.activeElement).not.toBe(search());
});

it("looks through Trash once it holds several notes, and restores from a row", async () => {
  trashed = ["Bills", "Car", "Dentist", "Eggs", "Flat", "Garden"].map((t, i) => ({ ...mk(`t_${i}`, t, i, i === 2 ? "call on Monday" : ""), trashedAt: i }));
  await act(async () => { host.querySelector<HTMLButtonElement>(".trash-open")?.click(); }); await tick(14);
  const find = host.querySelector<HTMLInputElement>(".trash-find input") as HTMLInputElement;
  await type(find, "monday");
  expect(titles()).toEqual(["Dentist"]);
  await type(find, "nothing here");
  expect(host.textContent).toContain("Nothing in Trash has “nothing here”.");
  await key(find, "Escape");
  expect(titles()).toHaveLength(6);
  await menu("t_1");
  expect(items().map((m) => m.querySelector(".t")?.firstChild?.textContent)).toEqual(["Restore", "Delete permanently…"]);
  await choose("Restore");
  expect(apiMocks.restore).toHaveBeenCalledWith("t_1", "local:ws_1");
});

it("asks before a note leaves Trash for good, also from the key", async () => {
  trashed = [{ ...mk("t_1", "Bills", 1), trashedAt: 5 }];
  await act(async () => { host.querySelector<HTMLButtonElement>(".trash-open")?.click(); }); await tick(14);
  expect(host.querySelector(".trash-find")).toBeNull();
  await key(row("t_1"), "Delete");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Delete permanently?");
  expect(apiMocks.remove).not.toHaveBeenCalled();
});
