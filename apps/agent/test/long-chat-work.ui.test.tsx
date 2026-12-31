// @vitest-environment happy-dom
// What a long chat draws again while an answer streams into it. Work is counted (what was read or asked for), never timed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Conversation, ConvItem, Run, Step } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";

let root: HTMLElement;
let c: Controller;
const mini = {
  context: { workspace: "test" }, settings: { runHealth: false }, on: () => () => {},
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
  cap: async () => ({ actions: [] }), actions: { list: async () => [] }, activity: { list: async () => [] },
  ui: { setTitle() {}, island() {}, toast() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
};
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" } };
beforeEach(async () => {
  root = document.createElement("div");
  document.body.append(root);
  c = new Controller(mini as never, init as never);
  await c.load();
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); c.dispose(); });

const step = (id: string, more: Partial<Step> = {}) => ({ id, kind: "tool", status: "ok", title: `Look at ${id}`, action: "notes.create", startedAt: 1, endedAt: 2, ...more }) as Step;
const run = (id: string, more: Partial<Run> = {}): Run => ({
  id, conversationId: "chat", title: "t", prompt: "p", status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 10,
  steps: [], segments: [{ type: "text", text: `Answer of ${id}.` }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...more,
});
const chat = (items: ConvItem[]): Conversation => ({ id: "chat", title: "Long", createdAt: 1, updatedAt: 1, items, history: [] });
const turns = (n: number): ConvItem[] => Array.from({ length: n }, (_, i) => [
  { kind: "user" as const, id: `u${i}`, text: `Question ${i}`, at: i + 1 }, { kind: "run" as const, id: `r${i}`, runId: `run${i}`, at: i + 1 },
]).flat();
const show = async (items: ConvItem[], runs: Run[]) => {
  c.set({ conv: chat(items), runs: Object.fromEntries(runs.map((r) => [r.id, r])) });
  await act(() => render(<Chat c={c} />, root));
};
/** What the view does on its own between two frames: a token arrives, and the run it belongs to is drawn. */
const inner = () => c as unknown as { onEvent(e: unknown): void; flushRunFrames(): void };
const token = (delta: string) => act(() => { inner().onEvent({ type: "text", runId: "live", delta }); inner().flushRunFrames(); });

it("a token of a run with many steps draws its words, not its steps", async () => {
  let titles = 0;
  const steps = Array.from({ length: 40 }, (_, i) => Object.defineProperty(step(`s${i}`), "title", { enumerable: true, get: () => { titles++; return `Look at s${i}`; } }));
  const live = run("live", { status: "running", steps, segments: [...steps.map((s) => ({ type: "step" as const, stepId: s.id })), { type: "text", text: "So far" }] });
  await show([{ kind: "user", id: "u", text: "Go", at: 1 }, { kind: "run", id: "r", runId: "live", at: 2 }], [live]);
  expect(titles).toBeGreaterThan(0);
  titles = 0;
  for (let i = 0; i < 5; i++) await token(` word${i}`);
  expect(titles).toBe(0);
  expect((c.state.runs.live?.segments.at(-1) as { text: string } | undefined)?.text).toBe("So far word0 word1 word2 word3 word4");
  // A step that changes, and one that is new, are drawn with the event that brings them, also between two tokens.
  const now = c.state.runs.live as Run;
  const next = [...now.steps.slice(0, 39), step("s39", { status: "error", title: "Look at the last", error: "It is gone" }), step("s40", { status: "running", title: "Look at one more", endedAt: undefined })];
  await act(() => { inner().onEvent({ type: "run", run: { ...now, steps: next, segments: [...now.segments, { type: "step", stepId: "s40" }] } }); });
  await token(" and on");
  expect(root.querySelector('[data-step="s40"]') ?? root.textContent?.includes("Look at one more")).toBeTruthy();
});

it("a message's menu looks through the chat's runs when it opens, not each time the message is drawn", async () => {
  await show(turns(3), [0, 1, 2].map((i) => run(`run${i}`)));
  const asked = vi.spyOn(c, "canSaveChatSkill").mockReturnValue(true);
  for (let i = 0; i < 4; i++) await act(() => { c.set({}); });
  expect(asked).not.toHaveBeenCalled();
  await act(() => { root.querySelector<HTMLButtonElement>('[data-item="r2"] button[aria-label="More actions for this answer"]')?.click(); });
  expect(asked).toHaveBeenCalled();
});

it("puts away the earlier messages read back to when the person sends one of their own", async () => {
  await show(turns(30), Array.from({ length: 30 }, (_, i) => run(`run${i}`)));
  const mounted = () => root.querySelectorAll("[data-item]").length;
  const earlier = () => act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Show earlier messages"))?.click(); });
  expect(mounted()).toBe(16);
  for (let i = 0; i < 4; i++) await earlier();
  expect(mounted()).toBe(40);
  // An answer that arrives leaves what they are reading where it is.
  const conv = c.state.conv as Conversation;
  const answered = [...conv.items, { kind: "note" as const, id: "n", text: "Summarised", at: 40 }];
  await act(() => { c.set({ conv: { ...conv, items: answered } }); });
  expect(mounted()).toBe(40);
  await act(() => { c.set({ conv: { ...conv, items: [...answered, { kind: "user", id: "mine", text: "One more thing", at: 41 }] } }); });
  expect(mounted()).toBe(16);
  expect(root.querySelector('[data-item="mine"]')).not.toBeNull();
});
