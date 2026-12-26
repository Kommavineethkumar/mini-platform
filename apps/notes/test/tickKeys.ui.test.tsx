// @vitest-environment happy-dom
// Where a note is written: a to-do ticked with a press on its box or Mod+Enter on its line, and a [[link]] opened with Mod+click.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = { id: "n_a", text: "Shop\n- [ ] milk\ntea", title: "Shop", pinned: false, createdAt: 1, updatedAt: 3_000 };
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
const caret = (from: number, to = from) => { const ta = box(); ta.focus(); ta.setSelectionRange(from, to); };
const click = async (at: number, init: MouseEventInit = {}) => { caret(at); await act(async () => { box().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, ...init })); }); };
const enter = async (init: KeyboardEventInit = { ctrlKey: true }) => {
  const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
  await act(async () => { box().dispatchEvent(e); });
  return e.defaultPrevented;
};
const said = () => [...host.querySelectorAll('.panes [role="status"]')].map((n) => n.textContent).join("");

beforeEach(() => { vi.useFakeTimers(); apiMocks.list.mockResolvedValue([note]); apiMocks.update.mockImplementation(async (id: string, patch: { text?: string }) => ({ ...note, id, ...patch })); });
afterEach(() => { render(null, host); vi.useRealTimers(); vi.clearAllMocks(); });

it("ticks a to-do with a press on its box, and saves it as typing is", async () => {
  await open();
  await click(8);
  expect(box().value).toBe("Shop\n- [x] milk\ntea");
  expect(said()).toBe("Ticked.");
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(apiMocks.update).toHaveBeenCalledWith("n_a", { text: "Shop\n- [x] milk\ntea" }, "local:ws_1", expect.any(Number));
  // The second press of a double press, one with a key held, and one on the words only place the caret.
  await click(8, { detail: 2 }); await click(8, { metaKey: true }); await click(13);
  expect(box().value).toBe("Shop\n- [x] milk\ntea");
});

it("ticks the line of the caret with Mod+Enter, or makes a to-do of it", async () => {
  await open();
  caret(13);
  expect(await enter()).toBe(true);
  expect(box().value).toBe("Shop\n- [x] milk\ntea");
  caret(box().value.length);
  expect(await enter({ metaKey: true })).toBe(true);
  expect(box().value).toBe("Shop\n- [x] milk\n- [ ] tea");
  expect(said()).toBe("Made 1 to-do.");
  expect(await enter({ ctrlKey: true, shiftKey: true })).toBe(false);
});

it("opens the note a link points to with Mod+click, and only places the caret without the key", async () => {
  const plan = { id: "n_b", text: "Trip plan\n\nPack light", title: "Trip plan", pinned: false, createdAt: 1, updatedAt: 2_000 };
  apiMocks.list.mockResolvedValue([{ ...note, text: "Shop\nSee [[Trip plan]] first" }, plan]);
  await open();
  await click(13);
  expect(box().value).toContain("See [[Trip plan]]");
  await click(6, { ctrlKey: true });
  expect(box().value).toContain("See [[Trip plan]]");
  await click(13, { ctrlKey: true }); await tick(12);
  expect(box().value).toBe(plan.text);
});

it("makes a to-do of a line that starts with [] and a space, once: undone, the brackets stay", async () => {
  await open();
  const space = async (value: string, at = value.length) => {
    await act(async () => { box().value = value; box().dispatchEvent(new InputEvent("input", { bubbles: true })); });
    caret(at);
    const e = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    await act(async () => { box().dispatchEvent(e); });
    return e.defaultPrevented;
  };
  expect(await space("Shop\n[]")).toBe(true);
  expect(box().value).toBe("Shop\n- [ ] ");
  expect(said()).toContain("To-do added.");
  expect(await space("Shop\n[]")).toBe(false);
  expect(await space("Shop\nfour words")).toBe(false);
  expect(await space("Shop\n[]")).toBe(true);
});

it("moves a line, or a part by its heading, with Alt+Shift and an arrow, and says so", async () => {
  await open();
  const put = async (value: string, at: number) => { await act(async () => { box().value = value; box().dispatchEvent(new InputEvent("input", { bubbles: true })); }); caret(at); };
  const arrow = async (key: "ArrowUp" | "ArrowDown") => {
    const e = new KeyboardEvent("keydown", { key, altKey: true, shiftKey: true, bubbles: true, cancelable: true });
    await act(async () => { box().dispatchEvent(e); });
    return e.defaultPrevented;
  };
  await put("Shop\n1. milk\n2. tea", 17);
  expect(await arrow("ArrowUp")).toBe(true);
  expect(box().value).toBe("Shop\n1. tea\n2. milk");
  expect(said()).toContain("Moved up.");
  await arrow("ArrowUp");
  expect(box().value).toBe("Shop\n1. tea\n2. milk");
  expect(said()).toContain("This cannot go further up.");
  await put("Shop\n## One\na\n## Two\nb", 7);
  await arrow("ArrowDown");
  expect(box().value).toBe("Shop\n## Two\nb\n## One\na");
  expect(said()).toContain("“One” moved down.");
});

it("takes away a number typed after the one the list put there", async () => {
  await open();
  await act(async () => { box().value = "Shop\n1. milk\n2. 2."; box().dispatchEvent(new InputEvent("input", { bubbles: true })); });
  caret(box().value.length);
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })); });
  expect(box().value).toBe("Shop\n1. milk\n2. ");
});
