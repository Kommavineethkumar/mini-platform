// @vitest-environment happy-dom
// "Move or copy to another workspace…" (docs/design/move-work.md): when Notes offers it, what it hands to Mini, and where a link to a note
// that was moved leads. Mini's own window has its tests in the shell.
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
const places = vi.hoisted(() => ({ canMove: vi.fn(async () => true), move: vi.fn(async () => true), follow: vi.fn(async () => false) }));
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, on: new Map<string, (v: unknown) => void>(), toast: vi.fn() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    places, kv: { get: async (key: string) => trashed.find((n) => `note:${n.id}` === key) ?? null },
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
const row = (id: string) => { const r = host.querySelector<HTMLButtonElement>(`button[data-row="${id}"]:not([data-exit])`); if (!r) throw new Error(`no row ${id}`); return r; };
const menu = async (id: string) => { row(id).focus(); await act(async () => { row(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })); }); await tick(); };
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const choose = async (label: string) => { const m = items().find((r) => r.textContent?.startsWith(label)); if (!m) throw new Error(`no ${label}`); await act(async () => { m.click(); }); await later(); };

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
  sdk.settings = {}; places.canMove.mockResolvedValue(true); places.move.mockResolvedValue(true); places.follow.mockResolvedValue(false);
  await act(async () => { render(<App />, host); }); await tick(14);
});
afterEach(() => { render(null, host); });

const MOVE = "Move or copy to another workspace";
const openParam = async (id: string) => { await act(async () => { sdk.on.get("command")?.({ name: "view.params", args: { noteId: id } }); }); await later(20); };

it("is in a row's menu, and gives Mini that note, not the open one", async () => {
  await act(async () => { row("n_1").click(); }); await tick();
  await menu("n_2");
  await choose(MOVE);
  expect(places.move).toHaveBeenCalledExactlyOnceWith({ key: "mine:n_2", title: "Two" });
});

it("is not offered where there is nowhere to take it", async () => {
  places.canMove.mockResolvedValue(false);
  await act(async () => { window.dispatchEvent(new Event("focus")); }); await tick();
  await menu("n_2");
  expect(items().map((m) => m.textContent).join()).not.toContain(MOVE);
});

it("asks Mini about a note that is not here before it says that it is gone", async () => {
  places.follow.mockResolvedValue(true);
  await openParam("n_9");
  expect(places.follow).toHaveBeenCalledWith({ key: "mine:n_9" });
  expect(host.textContent).not.toContain("That note no longer exists.");
  // What was moved is in Trash here, and is followed all the same.
  trashed = [{ ...mk("n_7", "Seven", 5), trashedAt: 9 }];
  await openParam("n_7");
  expect(places.follow).toHaveBeenLastCalledWith({ key: "mine:n_7" });
  expect(host.textContent).not.toContain("Trash,");
  places.follow.mockResolvedValue(false);
  await openParam("n_8");
  expect(host.textContent).toContain("That note no longer exists.");
});

it("closes the open note once it has gone to another workspace, and only then", async () => {
  await act(async () => { row("n_1").click(); }); await tick();
  apiMocks.get.mockImplementation(async (id: string) => { const n = notes.find((x) => x.id === id); if (!n) throw new Error("gone"); return n; });
  const leaves = async () => { notes = notes.filter((n) => n.id !== "n_1"); await act(async () => { sdk.on.get("storage.changed")?.({ workspace: "local:ws_1", key: "note:n_1" }); }); await later(400); };
  await leaves(); // Trashed elsewhere: what is on screen stays, as before.
  expect(host.querySelector("textarea.body")).not.toBeNull();
  notes = [mk("n_1", "One", 30), ...notes];
  await menu("n_1"); await choose(MOVE);
  await leaves();
  expect(host.querySelector("textarea.body")).toBeNull();
});
