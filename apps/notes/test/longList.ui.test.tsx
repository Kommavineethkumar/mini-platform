// @vitest-environment happy-dom
// A long list beside the note being written: a letter typed goes through none of its rows, and what changes in a row still shows.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = (id: string, text: string, updatedAt: number) => ({ id, text, title: text.split("\n")[0], pinned: false, createdAt: 1, updatedAt });
const NOTES = Array.from({ length: 300 }, (_, i) => note(`n_${i}`, `Note ${i}\n\nWords ${i}`, 9_000 - i));

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, params: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return sdk.settings; }, view: { get params() { return sdk.params; }, slot: "pane" },
    on: (name: string, fn: (v: unknown) => void) => { const s = sdk.on.get(name) ?? new Set(); s.add(fn); sdk.on.set(name, s); return () => s.delete(fn); },
    handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, actions: { did: vi.fn(() => true) },
  },
}));
import { App } from "../src/App";
import { NoteRow } from "../src/NoteRow";
import { Rows } from "../src/ui/NoteList";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };

beforeEach(async () => {
  vi.clearAllMocks(); sdk.on.clear(); sdk.params = { noteId: "n_5" };
  apiMocks.list.mockResolvedValue(NOTES);
  apiMocks.update.mockImplementation(async (id: string, p: { text?: string }) => ({ ...NOTES.find((n) => n.id === id), ...p, title: p.text?.split("\n")[0], updatedAt: 10_000 }));
  await act(async () => { render(<App />, host); }); await tick(12);
  await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
});
afterEach(() => { act(() => render(null, host)); vi.restoreAllMocks(); });
const row = (id: string) => host.querySelector<HTMLElement>(`.item[data-row="${id}"]`);
const type = async (words: string) => {
  const box = host.querySelector<HTMLTextAreaElement>("textarea.body");
  if (!box) throw new Error("no text box");
  await act(async () => { box.value = words; box.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await tick(2);
};

it("a letter typed in the open note goes through no row of the list", async () => {
  expect(host.querySelectorAll(".item[data-row]")).toHaveLength(300);
  const drawn = vi.spyOn(Rows.prototype, "render"), asked = vi.spyOn(NoteRow.prototype, "shouldComponentUpdate");
  await type("Note 5\n\nWords 5a");
  await type("Note 5\n\nWords 5ab");
  expect(drawn).not.toHaveBeenCalled();
  expect(asked).not.toHaveBeenCalled();
});

it("the rows follow a saved title, and the note that is opened", async () => {
  await type("Better name\n\nWords");
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); }); await tick(6);
  expect(row("n_5")?.textContent).toContain("Better name");
  expect(row("n_5")?.getAttribute("aria-current")).toBe("true");
  await act(async () => { row("n_7")?.click(); }); await tick(8);
  expect(row("n_7")?.getAttribute("aria-current")).toBe("true");
  expect(row("n_5")?.getAttribute("aria-current")).toBe("false");
  expect(row("n_7")?.tabIndex).toBe(0);
  expect(row("n_5")?.tabIndex).toBe(-1);
});
