// @vitest-environment happy-dom
// Note titles after "[[" as a note is written, with every Labs switch off.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const api = vi.hoisted(() => ({ list: vi.fn(async () => [
  { id: "n_1", text: "Lisbon", title: "Lisbon", pinned: false, createdAt: 1, updatedAt: 5 },
  { id: "n_2", text: "Places", title: "Places", pinned: false, createdAt: 1, updatedAt: 4 },
]), search: vi.fn(async () => []), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), ink: vi.fn(async () => null), update: vi.fn(async (id: string, text: string) => ({ id, note: { id, text, title: "Lisbon", pinned: false, createdAt: 1, updatedAt: 6 } })) }));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); });
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const box = () => { const ta = host.querySelector<HTMLTextAreaElement>(".editor textarea"); if (!ta) throw new Error("no text box"); return ta; };
const type = async (value: string, data: string) => {
  const ta = box();
  ta.focus(); ta.value = value; ta.setSelectionRange(value.length, value.length);
  await act(async () => { ta.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data })); }); await tick();
};
const rows = () => [...document.querySelectorAll('[role="listbox"][aria-label="Notes to link to"] [role="option"]')].map((r) => r.textContent);

it("offers the other notes after [[ and writes the link on Enter; / opens nothing", async () => {
  await act(async () => { render(<App />, host); }); await tick();
  await type("Lisbon\n/", "/");
  expect(document.querySelector(".insert-menu")).toBeNull();
  await type("Lisbon\n[[", "[");
  expect(rows()).toEqual(["Places"]);
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await tick();
  expect(box().value).toBe("Lisbon\n[[Places]]");
});
