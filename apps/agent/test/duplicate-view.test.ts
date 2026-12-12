// The Agent view answers Passing paper's Copy through the SDK's guard (`mini.duplicate`): `view.duplicate` copies the chat in front
// into a new chat and answers `{params: {conversationId}, title}` with no run started and nothing sent, and
// `view.duplicate.discard` deletes that copy only while nobody has written in it. The original chat is never changed.
import { describe, expect, it, vi } from "vitest";
import { makeDuplicate } from "../../../sdk/js/src/viewDuplicate";
import { K } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import { answerDuplicates } from "../src/duplicate";
import { Controller } from "../src/ui/controller";

type CasArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

function stub() {
  const kv = new Map<string, unknown>();
  const handlers = new Map<string, (input: unknown) => unknown>();
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  const invoke = vi.fn(async () => ({ status: "ok", output: {} }));
  const capStream = vi.fn(async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; });
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on: () => () => undefined,
    handle,
    duplicate: makeDuplicate(handle),
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg: CasArg) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const old = kv.get(arg.key);
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream,
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    request: async () => ({}),
    invoke,
  };
  return { mini, kv, handlers, invoke, capStream };
}

const INIT = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never;

const SRC: Conversation = {
  id: "conv_src", title: "Queue design", titleSet: true, createdAt: 1, updatedAt: 1,
  items: [{ kind: "user", id: "u1", text: "Compare the queues", at: 1 }, { kind: "run", id: "r1", runId: "run_1", at: 2 }],
  history: [{ role: "user", content: "Compare the queues" }, { role: "assistant", content: "The ring buffer wins." }],
  lastRunId: "run_1", lastStatus: "done", permissionRules: [{ action: "mail.send.v1", decision: "allow" } as never],
};

async function view() {
  const s = stub();
  const c = new Controller(s.mini as never, INIT);
  await c.store.saveConversation(SRC);
  await c.load({ conversationId: SRC.id });
  answerDuplicates(s.mini, c);
  const call = async (name: string, input: unknown) => (s.handlers.get(name) as (i: unknown) => Promise<unknown>)(input);
  return { s, c, call };
}

describe("the Agent makes a real Copy for Passing paper", () => {
  it("answers view.duplicate with a new chat that opens by its id, and starts nothing", async () => {
    const { s, c, call } = await view();
    expect(c.state.conv?.id).toBe("conv_src");
    expect(s.handlers.has("view.duplicate")).toBe(true);
    expect(s.handlers.has("view.duplicate.discard")).toBe(true);
    const out = await call("view.duplicate", { params: { conversationId: "conv_src" } }) as { params: { conversationId: string }; title: string };
    expect(out.title).toBe("Copy of Queue design");
    const copy = await c.store.getConversation(out.params.conversationId);
    expect(copy?.items.map((it) => it.id)).toEqual(["u1", "r1"]);
    expect(copy?.permissionRules).toBeUndefined();
    // This view stays on the original; no model call, no action, nothing sent.
    expect(c.state.conv?.id).toBe("conv_src");
    expect(s.capStream).not.toHaveBeenCalled();
    expect(s.invoke).not.toHaveBeenCalled();
    expect(s.kv.has(K.outbox(out.params.conversationId))).toBe(false);
    await vi.waitFor(() => expect(c.state.convs.some((x) => x.id === out.params.conversationId)).toBe(true));
  });

  it("deletes the copy on discard while nobody wrote in it, and never the original", async () => {
    const { c, call } = await view();
    expect(await call("view.duplicate.discard", { params: { conversationId: "conv_src" } })).toMatchObject({ deleted: false });
    const out = await call("view.duplicate", { params: null }) as { params: { conversationId: string } };
    await c.store.setDraft(out.params.conversationId, "and the durable one?");
    expect(await call("view.duplicate.discard", { params: out.params })).toEqual({ deleted: false, reason: "It has a message waiting in its box, so it stays." });
    await c.store.setDraft(out.params.conversationId, "");
    expect(await call("view.duplicate.discard", { params: out.params })).toEqual({ deleted: true });
    expect(await c.store.getConversation(out.params.conversationId)).toBeUndefined();
    expect(await c.store.getConversation("conv_src")).toMatchObject({ items: SRC.items, permissionRules: SRC.permissionRules });
  });

  it("answers null with no chat in front, so the Copy opens the same item", async () => {
    const { c, call } = await view();
    c.newChat();
    expect(await call("view.duplicate", { params: null })).toBeNull();
  });
});
