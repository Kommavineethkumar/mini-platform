// @vitest-environment happy-dom
// Pasting from a web page into the note editor.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = { id: "n_a", text: "Trip\n", title: "Trip", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return sdk.settings; }, view: { params: { noteId: "n_a" }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, actions: { did: vi.fn(() => true) },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no text box"); return ta; };
const open = async (settings: Record<string, unknown> = {}) => {
  sdk.settings = settings;
  await act(async () => { render(<App />, host); }); await tick(12);
  box().focus(); box().setSelectionRange(box().value.length, box().value.length);
};
const paste = async (plain: string, html?: string) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { types: [], files: [], getData: (t: string) => (t === "text/plain" ? plain : t === "text/html" ? html ?? "" : "") } });
  await act(async () => { box().dispatchEvent(e); }); await tick(2);
  return e.defaultPrevented;
};
const LIST = '<p>Take the <a href="https://example.com/m">map</a></p><ul><li>Socks</li></ul>';

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.list.mockResolvedValue([note]);
  apiMocks.update.mockImplementation(async (id: string, p: { text?: string }) => ({ ...note, id, ...p, updatedAt: 9_000 }));
});
afterEach(() => { render(null, host); });

it("keeps the links and lists of what was copied, says so, and saves it as typing", async () => {
  await open();
  const steps: string[] = [];
  box().addEventListener("input", () => steps.push(box().value));
  expect(await paste("Take the map\nSocks", LIST)).toBe(true);
  // The plain text first, so one Undo goes back to it.
  expect(steps).toEqual(["Trip\nTake the map\nSocks", "Trip\nTake the [map](https://example.com/m)\n\n- Socks"]);
  expect([...host.querySelectorAll(".sr-only")].some((n) => n.textContent === "Pasted with its formatting. Undo to keep the plain text.")).toBe(true);
  await act(async () => { box().blur(); }); await tick();
  expect(apiMocks.update).toHaveBeenCalledWith("n_a", { text: "Trip\nTake the [map](https://example.com/m)\n\n- Socks" }, "local:ws_1", expect.any(Number));
});

it("leaves plain text, and a paste without formatting, to the browser", async () => {
  await open();
  expect(await paste("words", "<p>words</p>")).toBe(false);
  expect(await paste("words")).toBe(false);
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "V", ctrlKey: true, shiftKey: true, bubbles: true })); });
  expect(await paste("Take the map", LIST)).toBe(false);
  // That was for one paste only.
  expect(await paste("Take the map", LIST)).toBe(true);
});

it("changes nothing in a note that can only be read, and leaves spreadsheet cells to Type / to add", async () => {
  await open({ labsQuickInsert: true });
  await paste("a\tb\n1\t2", "<table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table><p><b>x</b> y</p>");
  expect(box().value.match(/\| a \| b \|/g)).toHaveLength(1);
  const was = box().value;
  box().readOnly = true;
  expect(await paste("Take the map", LIST)).toBe(false);
  expect(box().value).toBe(was);
});
