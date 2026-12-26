// @vitest-environment happy-dom
// The docked panel's header keeps the chat switcher, Open chat and New chat (and, merged, Close); Memory, the run's
// inspector and the pane's View options are rows of one More menu.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { Panel } from "../src/ui/Panel";

type Listener = (v: unknown) => void;
interface Slot { present: boolean; value?: unknown }
interface CasArg { key: string; expected: Slot; replacement: Slot }

/** The value, or a failed test when there is none. */
function must<T>(v: T | null | undefined, what = "value"): T {
  if (v === null || v === undefined) throw new Error(`Expected a ${what}, found none`);
  return v;
}

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<Listener>>();
  const views: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: Listener) {
      const set = listeners.get(ev) ?? new Set<Listener>();
      listeners.set(ev, set);
      set.add(cb);
      return () => set.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: CasArg) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, views, listeners };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "panel", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}

const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const names = () => [...root.querySelectorAll<HTMLButtonElement>("header button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
const more = () => must(root.querySelector<HTMLButtonElement>('header button[aria-label="More"]'), "the More button");
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')];
const row = (name: string) => must(rows().find((r) => r.textContent?.trim() === name), `the ${name} row`);
const merge = () => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { type: "mini:plane", on: true, merged: true }, source: window })); });

it("keeps Open chat, New chat and More in the header, with Memory under More", async () => {
  const { c } = await setup();
  await act(() => render(<Panel c={c} />, root));
  await settle();
  const shown = names();
  for (const name of ["Open chat", "New chat", "More"]) expect(shown).toContain(name);
  for (const name of ["Memory", "Prompts", "See steps", "View options", "Close agent panel"]) expect(shown).not.toContain(name);
  expect(more().getAttribute("aria-haspopup")).toBe("menu");
  await act(() => { more().click(); });
  expect(more().getAttribute("aria-expanded")).toBe("true");
  expect(rows().map((r) => r.textContent?.trim())).toEqual(["Memory", "Prompts"]);
  await act(async () => { row("Memory").click(); });
  await settle();
  expect(rows()).toEqual([]);
  expect(c.state.memory.open).toBe(true);
});

it("adds the run's inspector once there is a run", async () => {
  const { c, views } = await setup();
  const runId = "r1";
  const run = { id: runId, conversationId: "conv_1", title: "Tidy my notes", prompt: "Tidy my notes", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
    steps: [], segments: [{ type: "text", text: "Done." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui" } as Run;
  await act(() => c.set({ runs: { ...c.state.runs, [runId]: run }, session: { ...c.state.session, runId } }));
  await act(() => render(<Panel c={c} />, root));
  await settle();
  await act(() => { more().click(); });
  expect(rows().map((r) => r.textContent?.trim())).toEqual(["Memory", "Prompts", "See steps"]);
  await act(() => { row("See steps").click(); });
  expect(views).toContainEqual(expect.objectContaining({ view: "run", params: { runId } }));
});

it("merged, keeps Close in the bar and opens the pane's View options from the More button's corner", async () => {
  const { c } = await setup();
  await act(() => render(<Panel c={c} />, root));
  await settle();
  await merge();
  expect(names().slice(-2)).toEqual(["More", "Close agent panel"]);
  const post = vi.spyOn(window.parent, "postMessage");
  vi.spyOn(more(), "getBoundingClientRect").mockReturnValue({ left: 170, top: 4, right: 200, bottom: 30, width: 30, height: 26, x: 170, y: 4, toJSON() {} } as DOMRect);
  await act(() => { more().click(); });
  expect(rows().map((r) => r.textContent?.trim())).toEqual(["Memory", "Prompts", "View options…"]);
  await act(() => { row("View options…").click(); });
  expect(post).toHaveBeenCalledWith({ type: "mini:plane-menu", x: 200, y: 30 }, "*");
  expect(rows()).toEqual([]);
});
