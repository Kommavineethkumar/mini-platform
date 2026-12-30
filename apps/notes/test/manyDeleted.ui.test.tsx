// @vitest-environment happy-dom
// Trash with more in it than its list holds (an import of thousands of notes taken back): the older ones can be reached, and it
// never reads as empty while it is not. The view runs against the real worker on a storage in memory.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const at = vi.hoisted(() => ({ ctx: undefined as unknown, noteId: "", saves: 0, gate: undefined as Promise<void> | undefined, fail: undefined as number | undefined, lose: false, listeners: new Map<string, Set<(v: unknown) => void>>() }));
const lost = () => Object.assign(new Error("Can't reach Mini"), { code: "network_error" });
const ctx = () => at.ctx as ReturnType<typeof fakeCtx>["ctx"];
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<object>()),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return { trash: true }; }, slot: "full-page" },
    on: (name: string, cb: (v: unknown) => void) => { const all = at.listeners.get(name) ?? new Set(); at.listeners.set(name, all); all.add(cb); return () => { all.delete(cb); }; },
    handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    typed: () => ({ call: async (action: keyof typeof worker, input: unknown) => {
      if (action === "notes.update.v1") {
        at.saves++; await at.gate;
        if (at.fail !== undefined && at.fail-- <= 0) throw lost();
      }
      const out = structuredClone(await (worker[action] as (i: unknown, c: unknown) => unknown)(input, ctx()));
      if (action === "notes.update.v1" && at.lose) throw lost();
      return out;
    } }),
    kv: { get: async () => null, set: async () => {} },
  },
}));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
import { mini } from "@mini/sdk";
import { App } from "../src/App";

let root: HTMLElement;
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const button = (name: string) => [...root.querySelectorAll("button")].reverse().find((b) => b.textContent?.trim() === name) as HTMLButtonElement;
const press = (name: string) => act(async () => { expect(button(name), name).toBeTruthy(); button(name).click(); await vi.advanceTimersByTimeAsync(500); });
const rows = () => root.querySelectorAll("button.item").length;

beforeEach(async () => {
  vi.useFakeTimers();
  const { ctx: c, store } = fakeCtx();
  at.ctx = c; at.listeners.clear();
  for (let i = 0; i < 230; i++) store.set(`note:n_${String(i).padStart(4, "0")}`, { id: `n_${String(i).padStart(4, "0")}`, text: `Deleted ${i}`, pinned: false, createdAt: 1_000 + i, updatedAt: 1_000 + i, trashedAt: 5_000 + i });
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App />, root); });
  await pass(500);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); vi.useRealTimers(); });

it("brings the older deleted notes in when asked", async () => {
  expect(rows()).toBe(200);
  expect(root.textContent).toContain("These are the 200 notes deleted last.");
  await press("Show older notes");
  expect(rows()).toBe(230);
  expect(root.textContent).toContain("Deleted 0");
  expect(button("Show older notes")).toBeUndefined();
});

it("shows what was behind the ones that were emptied, not an empty Trash", async () => {
  await press("Empty Trash");
  await press("Empty Trash");
  await pass(2_000);
  expect(rows()).toBe(30);
  expect(root.textContent).not.toContain("Trash is empty");
  await press("Empty Trash");
  await press("Empty Trash");
  await pass(2_000);
  expect(root.textContent).toContain("Trash is empty");
});
