// @vitest-environment happy-dom
// "2 ticked" over a checklist: untick all, remove the ticked, and the Undo on the message.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const LIST = "Shopping\n- [x] Milk\n- [ ] Bread\n- [x] Eggs";
const note = (id: string, text: string) => ({ id, text, title: text.split("\n")[0], pinned: false, createdAt: 1, updatedAt: 1 });
const m = vi.hoisted(() => ({ toast: vi.fn(), command: new Set<(c: { name: string; args?: unknown }) => void>(), update: vi.fn(), remove: vi.fn(), list: vi.fn() }));
vi.mock("../src/api", () => ({ api: { list: m.list, update: m.update, remove: m.remove, trash: vi.fn(async () => []), revisions: vi.fn(async () => []) }, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
  on: (name: string, cb: (c: { name: string }) => void) => { if (name === "command") m.command.add(cb); return () => m.command.delete(cb); },
  handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: m.toast, openView: vi.fn() },
} }));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const must = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const text = () => must(host.querySelector("textarea"), "the note").value;
const ticked = () => [...host.querySelectorAll<HTMLButtonElement>(".collaboration button")].find((b) => b.textContent?.includes("ticked"));
const pick = async (name: string) => {
  await act(async () => { must(ticked(), "ticked").click(); });
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.startsWith(name));
  await act(async () => { must(row, name).click(); });
  await settle();
};
const undo = async () => { await act(async () => { for (const cb of m.command) cb({ name: "toast.action", args: { action: "Undo" } }); }); await settle(); };
const write = async (value: string) => { await act(async () => { const ta = must(host.querySelector("textarea"), "the note"); ta.value = value; ta.dispatchEvent(new Event("input", { bubbles: true })); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await settle(); };

beforeEach(() => {
  vi.clearAllMocks();
  m.list.mockResolvedValue([note("n_1", LIST), note("n_2", "Other")]);
  m.update.mockImplementation(async (id: string, patch: { text: string }) => note(id, patch.text));
});
afterEach(() => { render(null, host); });

it("unticks the whole list for the next time, saves it, and takes it back", async () => {
  await mount();
  expect(ticked()?.textContent).toContain("2 ticked");
  await pick("Untick all");
  expect(text()).toBe("Shopping\n- [ ] Milk\n- [ ] Bread\n- [ ] Eggs");
  expect(m.update).toHaveBeenCalled();
  expect(m.toast).toHaveBeenLastCalledWith("Unticked 2 to-dos", "Undo");
  expect(ticked()).toBeUndefined();
  await undo();
  expect(text()).toBe(LIST);
});

it("removes only what is ticked, and leaves a note changed since alone when Undo is pressed", async () => {
  await mount();
  await pick("Remove ticked");
  expect(text()).toBe("Shopping\n- [ ] Bread");
  expect(m.toast).toHaveBeenLastCalledWith("Removed 2 to-dos", "Undo");
  await write("Shopping\n- [ ] Bread\n- [ ] Jam");
  await undo();
  expect(text()).toBe("Shopping\n- [ ] Bread\n- [ ] Jam");
  expect(m.toast.mock.lastCall?.[0]).toContain("left as it is");
});

it("says so when a ticked to-do stays for what is open under it, and offers nothing with nothing ticked", async () => {
  await mount();
  await write("Party\n- [x] Food\n  - [ ] Cake");
  await pick("Remove ticked");
  expect(text()).toBe("Party\n- [x] Food\n  - [ ] Cake");
  expect(m.toast.mock.lastCall?.[0]).toContain("they were all kept");
  await write("Party\n- [ ] Food");
  expect(ticked()).toBeUndefined();
});
