// A real controller over a fake host, for tests that render the full chat and press things in it.
import { act } from "preact/test-utils";
import type { Conversation, ConvItem, Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";

interface KvSwap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }

export function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`Missing: ${what}`);
  return v;
}

export async function chatView() {
  const data = new Map<string, unknown>();
  const toasts: string[] = [];
  /** Keys whose reads fail, as when the host cannot answer. */
  const unreadable = new Set<string>();
  const get = async (k: string) => {
    if (unreadable.has(k)) throw new Error("Fixture storage unavailable");
    return structuredClone(data.get(k));
  };
  const mini = {
    context: { workspace: "test" }, settings: { runHealth: false },
    on: () => () => undefined,
    kv: { get, set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: KvSwap): Promise<unknown> => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return cap === "actions.invoke" && op === "skills" ? { skills: [] } : { actions: [] };
    },
    capStream: async function* () {
      yield { type: "text", text: "On it." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" };
  const c = new Controller(mini as never, init as never);
  await c.load();
  /** Store a chat (and its runs) and list it. */
  const seed = async (conv: Conversation, runs: Run[] = []) => {
    for (const r of runs) await c.store.saveRun(r);
    await c.store.saveConversation(conv, { raw: true });
    c.set({ convs: await c.store.listConversations() });
  };
  const open = (id: string) => act(async () => { await c.open(id); });
  const idle = () => act(async () => { for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 5)); await c.session.idle(); } });
  return { c, data, toasts, unreadable, seed, open, idle };
}

export const said = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
export const answered = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
export const run = (id: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv_1", title: "Tidy my notes", prompt: "Tidy my notes", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text: `Reply of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
export const chat = (items: ConvItem[], o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Notes", titleSet: true, createdAt: 1, updatedAt: 5, items, lastStatus: "done",
  history: items.map((it) => (it.kind === "user" ? { role: "user", content: it.text } : { role: "assistant", content: [{ type: "text", text: "Reply." }] })), ...o,
});

export const button = (text: string, within: ParentNode = document) => must([...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === text), `button "${text}"`);
export const labelled = <T extends Element = HTMLElement>(label: string, within: ParentNode = document) => must(within.querySelector<T>(`[aria-label="${label}"]`), `"${label}"`);
export const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
export const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
