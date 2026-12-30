// @vitest-environment happy-dom
// A save that failed (a full disk, a note that is too long): the words are in this page alone, so Mini is told, and asks before it
// closes the window, quits or lets the page go. The view runs against the real worker on a storage in memory.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const at = vi.hoisted(() => ({ full: false, ctx: undefined as unknown, noteId: "", saves: 0, gate: undefined as Promise<void> | undefined, fail: undefined as number | undefined, lose: false, listeners: new Map<string, Set<(v: unknown) => void>>() }));
const lost = () => Object.assign(new Error("Can't reach Mini"), { code: "network_error" });
const ctx = () => at.ctx as ReturnType<typeof fakeCtx>["ctx"];
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<object>()),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return { noteId: at.noteId }; }, slot: "full-page" },
    on: (name: string, cb: (v: unknown) => void) => { const all = at.listeners.get(name) ?? new Set(); at.listeners.set(name, all); all.add(cb); return () => { all.delete(cb); }; },
    handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    typed: () => ({ call: async (action: keyof typeof worker, input: unknown) => {
      if (action === "notes.update.v1") {
        at.saves++; await at.gate;
        if (at.fail !== undefined && at.fail-- <= 0) throw lost();
      }
      if (at.full && /create|update/.test(action)) throw Object.assign(new Error("Mini could not save because the disk is full. Free some space and try again."), { code: "internal" });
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
const told: boolean[] = [];
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const editor = () => root.querySelector("textarea") as HTMLTextAreaElement;
const type = (text: string) => act(async () => { const ta = editor(); ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); });
const stored = async () => (await worker["notes.get.v1"]({ id: at.noteId }, ctx())).note;
/** The other window saves: the same action, on what it read. */
const otherWindow = async (change: (text: string) => string) => { await vi.advanceTimersByTimeAsync(5); await worker["notes.update.v1"]({ id: at.noteId, text: change((await stored()).text) }, ctx()); };

beforeEach(async () => {
  vi.useFakeTimers();
  told.length = 0; at.full = false;
  vi.spyOn(window, "parent", "get").mockReturnValue({ postMessage: (m: { type?: string; on?: boolean }) => { if (m?.type === "unsaved") told.push(!!m.on); } } as never);
  at.ctx = fakeCtx().ctx; at.saves = 0; at.gate = undefined; at.fail = undefined; at.lose = false; at.listeners.clear();
  at.noteId = (await worker["notes.create.v1"]({ text: "Trip\n- tickets\n- hotel\n" }, ctx())).id;
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App />, root); });
  await pass(50);
  expect(editor().value).toBe("Trip\n- tickets\n- hotel\n");
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("says that there are unsaved words from the save that failed until one lands", async () => {
  await type("Trip to Rome\n");
  await pass(2_000);
  expect(told).toEqual([]);
  at.full = true;
  await type("Trip to Rome in May\n");
  await pass(2_000);
  expect(root.textContent).toContain("Not saved: Mini could not save because the disk is full.");
  expect(told).toEqual([true]);
  await type("Trip to Rome in May, by train\n");
  await pass(300);
  expect(told).toEqual([true]);
  at.full = false;
  await pass(2_000);
  expect((await stored()).text).toBe("Trip to Rome in May, by train\n");
  expect(told).toEqual([true, false]);
});

it("says how long a note can be in words, not in the worker's", async () => {
  await type(`Trip\n${"a ".repeat(100_001)}`);
  await pass(2_000);
  expect(root.querySelector(".foot")?.textContent).toContain("Not saved: This note is longer than the 200,000 characters Notes can keep. Make it shorter, or move part of it to another note.");
  expect(told).toEqual([true]);
  expect((await stored()).text).toBe("Trip\n- tickets\n- hotel\n");
});
