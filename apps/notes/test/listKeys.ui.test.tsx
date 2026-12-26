// @vitest-environment happy-dom
// Enter, Tab and Shift+Tab on a list's line in the note editor: saved as typing is, and left alone where they are not a list's.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = { id: "n_a", text: "Shop\n- milk", title: "Shop", pinned: false, createdAt: 1, updatedAt: 3_000 };
const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, params: {} as Record<string, unknown> }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return sdk.settings; }, view: { get params() { return sdk.params; }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, actions: { did: vi.fn(() => true) },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const open = async (params: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => {
  sdk.params = { noteId: "n_a", ...params }; sdk.settings = settings;
  await act(async () => { render(<App />, host); }); await tick(12);
};
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no text box"); return ta; };
const toEnd = () => { const ta = box(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); };
const press = async (key: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => { box().dispatchEvent(e); }); await tick(2);
  return e.defaultPrevented;
};

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.list.mockResolvedValue([note]);
  apiMocks.update.mockImplementation(async (id: string, p: { text?: string }) => ({ ...note, id, ...p, updatedAt: 9_000 }));
});
afterEach(() => { render(null, host); });

it("carries the list on, sets an item in and out, ends the list, and saves it as typing", async () => {
  await open();
  toEnd();
  expect(await press("Enter")).toBe(true);
  expect(box().value).toBe("Shop\n- milk\n- ");
  expect(box().selectionStart).toBe(box().value.length);
  expect(await press("Tab")).toBe(true);
  expect(box().value).toBe("Shop\n- milk\n  - ");
  expect([...host.querySelectorAll(".sr-only")].some((n) => n.textContent?.startsWith("Moved in one level."))).toBe(true);
  expect(await press("Tab", { shiftKey: true })).toBe(true);
  expect(await press("Enter")).toBe(true);
  expect(box().value).toBe("Shop\n- milk\n");
  // The list is over: Enter is an ordinary one again.
  expect(await press("Enter")).toBe(false);
  await act(async () => { box().blur(); }); await tick();
  expect(apiMocks.update).toHaveBeenCalledWith("n_a", { text: "Shop\n- milk\n" }, "local:ws_1", expect.any(Number));
});

it("leaves Shift+Enter, a composition, and Tab after Escape to the browser", async () => {
  await open();
  toEnd();
  expect(await press("Enter", { shiftKey: true })).toBe(false);
  expect(await press("Enter", { isComposing: true })).toBe(false);
  await press("Enter");
  await press("Escape");
  expect(await press("Tab")).toBe(false);
  expect(box().value).toBe("Shop\n- milk\n- ");
  // Escape holds for the next key only.
  expect(await press("Tab")).toBe(true);
});

it("leaves the keys of the menu at the caret to that menu", async () => {
  await open({}, { labsQuickInsert: true });
  toEnd();
  box().setAttribute("aria-activedescendant", "note-insert-0");
  expect(await press("Enter")).toBe(false);
  expect(box().value).toBe("Shop\n- milk");
});

it("changes nothing in a note that is being deleted or only read", async () => {
  await open();
  box().readOnly = true;
  toEnd();
  expect(await press("Enter")).toBe(false);
  expect(box().value).toBe("Shop\n- milk");
});
