// @vitest-environment happy-dom
// "Use as commit message": only in a chat the Editor started for one, under its newest finished answer, and only on the press.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commitMessageIn, fencedBlocks } from "../src/core/commitMessage";
import { parseLaunch } from "../src/core/launch";
import type { Conversation, ConvItem, ReplyTo, Run, Segment } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { Panel } from "../src/ui/Panel";

const EDITOR = "dev.mini.editor", TO: ReplyTo = { app: EDITOR, intent: "commit.message", ref: "ws1" };

describe("the message in an answer", () => {
  it("is the one fenced block, subject and body as they are", () => {
    expect(commitMessageIn("Here you go:\n\n```text\nCart: count twice\n\n- a\n  - b\n```\n\nWant it shorter?")).toBe("Cart: count twice\n\n- a\n  - b");
    expect(commitMessageIn("1. This:\n   ```\n   Fix it\n   ```")).toBe("Fix it");
    expect(commitMessageIn("````\nDocs: show ```sh``` blocks\n\n```\nls\n```\n````")).toBe("Docs: show ```sh``` blocks\n\n```\nls\n```");
    expect(fencedBlocks("```\nleft open")).toEqual(["left open"]);
  });
  it("is else the plain words without a line that only announces them", () => {
    expect(commitMessageIn("Here is a commit message:\n\nCart: count twice\n\nSo the total is right.")).toBe("Cart: count twice\n\nSo the total is right.");
    expect(commitMessageIn("feat(cart): count twice\n\nWhat changed:\n- a")).toBe("feat(cart): count twice\n\nWhat changed:\n- a");
    expect(commitMessageIn("Update the cart:\n\n- a")).toBe("Update the cart:\n\n- a");
    expect(commitMessageIn("  \n")).toBe("");
  });
});

it("who waits for the answer is the sender the host stamped, for this one intent, and only from an intent", () => {
  const data = { prompt: "Write it", chat: "new", reply: { intent: "commit.message", ref: "ws1", extra: 1 }, attachments: [{ kind: "file", title: "Changes", text: "+a" }] };
  expect(parseLaunch({ intent: "ask.agent", data, from: EDITOR })).toMatchObject({ send: false, chat: "new", attachments: [{ label: "Changes", reply: TO }] });
  for (const params of [{ intent: "ask.agent", data }, { intent: "ask.agent", data: { ...data, reply: { intent: "open.terminal" } }, from: EDITOR }, { ...data, replies: TO, from: EDITOR }])
    expect(parseLaunch(params).attachments[0]).not.toHaveProperty("reply");
});

let actions: { id: string; appId: string }[] = [];
const sent = vi.fn(async (_: unknown): Promise<unknown> => ({ ok: true, status: "opened" }));
const data = new Map<string, unknown>();
const mini = {
  context: { workspace: "test" }, settings: {}, on: () => () => undefined,
  kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
  model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
  cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
    if (cap !== "storage.kv" || op !== "compareExchange") return { actions };
    if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(arg.expected.present ? arg.expected.value : undefined)) return { swapped: false };
    if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
    return { swapped: true };
  },
  actions: { list: async () => actions }, activity: { list: async () => [] }, intents: { send: sent },
  ui: { setTitle() {}, island() {}, toast() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
};
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const user = (id: string, reply?: ReplyTo): ConvItem => ({ kind: "user", id, text: id, at: 1, attachments: [{ kind: "file", label: "Changes in this commit", ...(reply ? { reply } : {}) }] });
const runItem = (runId: string): ConvItem => ({ kind: "run", id: `i_${runId}`, runId, at: 1 });
const text = (t: string): Segment => ({ type: "text", text: t }) as Segment;
const run = (id: string, segments: Segment[], status: Run["status"] = "done"): Run => ({ id, conversationId: "conv_1", title: id, prompt: id, status, startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25, steps: [], segments, tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui" });

let root: HTMLElement;
const offs: (() => void)[] = [];
beforeEach(() => { actions = [{ id: "editor.write.v1", appId: EDITOR }]; data.clear(); sent.mockClear(); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); for (const off of offs.splice(0)) off(); });
async function show(View: typeof Chat | typeof Panel, items: ConvItem[], ...runs: Run[]): Promise<void> {
  const c = new Controller(mini as never, init);
  offs.push(() => c.dispose());
  await c.load();
  for (const r of runs) await c.store.saveRun(r);
  const conv: Conversation = { id: "conv_1", title: "Commit message", createdAt: 1, updatedAt: 5, history: [], lastRunId: runs.at(-1)?.id, lastStatus: runs.at(-1)?.status, items };
  await c.store.saveConversation(conv, { raw: true });
  await act(async () => { await c.open("conv_1"); });
  await act(() => render(<View c={c} />, root));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}
const uses = () => [...root.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Use as commit message");
const press = async () => { await act(async () => { uses()[0]?.click(); }); };
const BLOCK = "```\nCart: count twice\n\n- a\n```";

it.each([["the full chat", Chat], ["the side panel", Panel]] as const)("in %s, the newest answer goes back to the app that asked, on the press", async (_where, View) => {
  await show(View, [user("m1", TO), runItem("r1"), { kind: "user", id: "m2", text: "Shorter", at: 2 }, runItem("r2")], run("r1", [text("```\nThe first one\n```")]), run("r2", [text(BLOCK)]));
  expect(uses()).toHaveLength(1);
  expect(sent).not.toHaveBeenCalled();
  await press();
  expect(sent.mock.calls).toEqual([[{ intent: "commit.message", data: { text: "Cart: count twice\n\n- a", ref: "ws1" }, replyTo: EDITOR }]]);
});

it("after Mini was opened again the shell no longer knows who asked: it goes as an ordinary hand-off", async () => {
  sent.mockResolvedValueOnce({ ok: false, status: "none" });
  await show(Chat, [user("m1", TO), runItem("r1")], run("r1", [text(BLOCK)]));
  await press();
  expect(sent.mock.calls.map(([x]) => (x as { replyTo?: string }).replyTo)).toEqual([EDITOR, undefined]);
});

it("is not there in a chat of the person's own, for an answer that failed, or without the Editor", async () => {
  await show(Chat, [user("m1"), runItem("r1")], run("r1", [text(BLOCK)]));
  expect(uses()).toHaveLength(0);
  await act(() => render(null, root));
  await show(Chat, [user("m1", TO), runItem("r1")], run("r1", [text(BLOCK)], "error"));
  expect(uses()).toHaveLength(0);
  await act(() => render(null, root));
  actions = [];
  await show(Chat, [user("m1", TO), runItem("r1")], run("r1", [text(BLOCK)]));
  expect(uses()).toHaveLength(0);
});
