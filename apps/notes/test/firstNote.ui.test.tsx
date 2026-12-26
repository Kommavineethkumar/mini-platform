// @vitest-environment happy-dom
// The empty library (src/ui/FirstNote.tsx): one invitation, three notes to begin with, gone once there is a note; and
// `{ startWith: "note" }` starts one blank note, however often it arrives.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";

const sdk = vi.hoisted(() => ({ params: {} as Record<string, unknown>, on: new Map<string, (v: unknown) => void>(), library: [] as object[] }));
const create = vi.hoisted(() => vi.fn(async (text: string) => ({ id: "n_1", note: { id: "n_1", text, title: "t", pinned: false, createdAt: 1, updatedAt: 1 } })));
vi.mock("../src/api", () => ({ api: { list: async () => sdk.library, trash: async () => [], search: async () => [], revisions: async () => [], create, update: vi.fn() }, explain: (e: unknown) => String(e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    on: (name: string, fn: (v: unknown) => void) => { sdk.on.set(name, fn); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, cap: async () => ({ actions: [] }), invoke: async () => ({ status: "ok", output: {} }),
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
// Outside act, so a drawing comes before the next timer, as it does in a browser.
const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const mount = async () => { render(<App />, host); await settle(); };
const area = () => host.querySelector<HTMLTextAreaElement>("textarea.body");
const arrive = async (args: object) => { sdk.on.get("command")?.({ name: "view.params", args }); await settle(); };
beforeEach(() => { sdk.params = {}; sdk.library = []; create.mockClear(); });
afterEach(() => render(null, host));

it("offers three notes to begin with, each a real note with the caret in it", async () => {
  await mount();
  expect(host.querySelector(".list")?.textContent).toContain("No notes yet");
  expect(host.textContent?.split("Write your first note")).toHaveLength(2);
  const cards = [...host.querySelectorAll<HTMLButtonElement>(".first-note li button")];
  expect(cards.map((c) => c.querySelector(".fn-label")?.textContent)).toEqual(["Meeting notes", "Things to do this week", "A page about a project"]);
  cards[0]?.click();
  await settle();
  const ta = area();
  expect(document.activeElement).toBe(ta);
  expect(ta?.value.slice(0, ta.selectionStart).endsWith("With: ")).toBe(true);
  await settle(800);
  expect(create.mock.calls[0]?.[0]).toMatch(/^# Meeting · /);
});

it("shows none of it to someone who has notes", async () => {
  sdk.library = [{ id: "n_2", text: "Plan", title: "Plan", pinned: false, createdAt: 1, updatedAt: 1 }];
  await mount();
  expect(host.querySelector(".first-note")).toBeNull();
  expect(host.textContent).toContain("Capture a thought");
});

it("starts one blank note for startWith, ready to type in, and saves nothing by itself", async () => {
  sdk.params = { startWith: "note" };
  await mount();
  expect(area()?.value).toBe("");
  expect(document.activeElement).toBe(area());
  await arrive({ startWith: "note", params: { startWith: "note" } });
  expect(area()?.value).toBe("");
  expect(create).not.toHaveBeenCalled();
});

const named = { startWith: "note", title: "Notes from my reading" };
it("starts a note already named beside something else: no focus taken, nothing kept until the person types", async () => {
  sdk.params = named;
  await mount();
  expect(area()?.value).toBe("Notes from my reading\n\n");
  expect(document.activeElement).not.toBe(area());
  await arrive(named);
  expect(area()?.value).toBe("Notes from my reading\n\n");
  window.dispatchEvent(new Event("pagehide"));
  await settle(800);
  expect(create).not.toHaveBeenCalled();
  const ta = area();
  if (!ta) throw new Error("no editor");
  ta.value += "Page 2 says why.";
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  await settle(800);
  expect(create.mock.calls.map((c) => c[0])).toEqual(["Notes from my reading\n\nPage 2 says why."]);
});

it("asked for the same named note again, opens the one there is", async () => {
  sdk.library = [{ id: "n_2", text: "Notes from my reading\n\nPage 2 says why.", title: "Notes from my reading", pinned: false, createdAt: 1, updatedAt: 1 }];
  sdk.params = named;
  await mount();
  expect(area()?.value).toContain("Page 2 says why.");
  expect(create).not.toHaveBeenCalled();
});
