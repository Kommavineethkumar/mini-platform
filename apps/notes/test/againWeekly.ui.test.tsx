// @vitest-environment happy-dom
// "Start this checklist again each week?" after "Untick all" on a finished checklist: once, and only for such a one.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const DONE = "Closing up\n- [x] Doors\n- [x] Lights\n- [x] Plants";
const note = (id: string, text: string) => ({ id, text, title: text.split("\n")[0], pinned: false, createdAt: 1, updatedAt: 1 });
const m = vi.hoisted(() => ({ kept: new Map<string, unknown>(), apps: [] as unknown, openView: vi.fn(), command: new Set<(c: { name: string; args?: unknown }) => void>(), update: vi.fn(), list: vi.fn() }));
vi.mock("../src/api", () => ({ api: { list: m.list, update: m.update, remove: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []) }, explain: String }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
  on: (name: string, cb: (c: { name: string }) => void) => { if (name === "command") m.command.add(cb); return () => m.command.delete(cb); },
  handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: m.openView },
  kv: { get: async (k: string) => m.kept.get(k), set: async (k: string, v: unknown) => { m.kept.set(k, v); } }, request: async () => m.apps,
} }));
import { App } from "../src/App";
import { listStartedAgain } from "../src/todos/againWeekly";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
const host = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("not there"); await act(async () => { el.click(); }); await settle(); };
const offer = () => host.querySelector<HTMLElement>(".mini-offer");
const inOffer = (name: string) => [...(offer()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const mount = async (text = DONE) => { m.list.mockResolvedValue([note("n_1", text), note("n_2", "Other")]); await act(async () => { render(<App />, host); }); await settle(); };
const untick = async () => {
  await press([...host.querySelectorAll<HTMLButtonElement>(".collaboration button")].find((b) => b.textContent?.includes("ticked")));
  await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent?.startsWith("Untick all")));
};

beforeEach(() => { vi.clearAllMocks(); m.kept.clear(); m.apps = [{ id: "dev.mini.recipes", enabled: true }]; m.update.mockImplementation(async (id: string, patch: { text: string }) => note(id, patch.text)); });
afterEach(() => { render(null, host); });

it("offers it once the whole list is unticked, and opens Recipes with the note's id alone", async () => {
  await mount();
  await untick();
  expect(offer()?.textContent).toContain("Start this checklist again each week, as a new note?");
  await press(inOffer("Set it up…"));
  expect(m.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { recipeId: "checklist-again", inputs: { note: "n_1" }, routine: { onlyOne: true } } });
  expect(offer()).toBeNull();
  expect(JSON.stringify([...m.kept])).not.toMatch(/n_1|Closing/);
});

it("goes with “Not now” and with the list's Undo, and does not come back", async () => {
  await mount();
  await untick();
  await press(inOffer("Not now"));
  expect(offer()).toBeNull();
  await act(async () => { for (const cb of m.command) cb({ name: "toast.action", args: { action: "Undo" } }); }); await settle();
  await untick();
  expect(offer()).toBeNull();
  m.kept.clear();
  await act(async () => { for (const cb of m.command) cb({ name: "toast.action", args: { action: "Undo" } }); }); await settle();
  await untick();
  expect(offer()).not.toBeNull();
  await act(async () => { for (const cb of m.command) cb({ name: "toast.action", args: { action: "Undo" } }); }); await settle();
  expect(offer()).toBeNull();
});

it("is not there without Recipes, and only for a list that was all done", async () => {
  m.apps = [];
  await mount();
  await untick();
  expect(offer()).toBeNull();
  const open = (text: string) => text.replace(/\[x\]/g, "[ ]");
  expect(listStartedAgain(DONE, open(DONE))).toBe(true);
  for (const text of ["Two\n- [x] a\n- [x] b", `${DONE}\n- [ ] Windows`]) expect(listStartedAgain(text, open(text))).toBe(false);
  expect(listStartedAgain(DONE, "Closing up")).toBe(false);
});
