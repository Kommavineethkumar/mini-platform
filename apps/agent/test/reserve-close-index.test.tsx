// @vitest-environment happy-dom
// Two windows where a message could end up both kept and sent:
// - a view closes while a send is being reserved (or right after, before it is handed to its session): the composer's
//   draft is released whole by the close, so the send must not go too;
// - a chat's record is saved with the message but the chat list is not: the message is in the chat, so it is never
//   handed back as unsent, and the list is repaired (in this view, and after a reload).
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentStore, K } from "../src/core/store";
import { Controller } from "../src/ui/controller";
import type { RecoveredDraft } from "../src/ui/uiState";
import { UNSENT_KEY, type UnsentStore } from "../src/ui/unsent";

type Cas = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

/** A host whose compare-and-swap writes can be held (`hold`) or failed (`fail`) per key, and whose model calls are counted. */
function host() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  let modelCalls = 0;
  const hooks = {
    hold: undefined as ((arg: Cas) => Promise<void> | undefined) | undefined,
    fail: undefined as ((arg: Cas) => boolean) | undefined,
  };
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: (v: unknown) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
    kv: { get: async (k: string) => structuredClone(data.get(k)), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: Cas) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        await hooks.hold?.(arg);
        if (hooks.fail?.(arg)) throw new Error("storage offline");
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value));
        else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () {
      modelCalls++;
      yield { type: "text", text: "On it." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, hooks, modelCalls: () => modelCalls };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const stored = (data: Map<string, unknown>) => (data.get(UNSENT_KEY) ?? []) as RecoveredDraft[];
const unsentOf = (c: Controller) => (c as unknown as { unsent: UnsentStore }).unsent;
const idle = async (c: Controller) => { for (let i = 0; i < 6; i++) { await tick(5); await c.session.idle(); } };

const controllers: Controller[] = [];
async function view(h: ReturnType<typeof host>) {
  const c = new Controller(h.mini as never, init);
  controllers.push(c);
  await c.load();
  return c;
}
afterEach(async () => {
  await Promise.all(controllers.splice(0).map((c) => c.dispose()));
  vi.restoreAllMocks();
});

/** A new chat's composer holding `text`, its saved copy written (held by the view). */
async function typed(c: Controller, text: string) {
  c.newChat();
  c.saveDraft(undefined, text);
  await unsentOf(c).flush();
}

describe("a view closing while a send is reserved keeps the message once and never sends it", () => {
  it("closed while the reservation's write is in flight: the draft is released whole, the attempt dropped, nothing runs", async () => {
    const h = host();
    const c = await view(h);
    await typed(c, "Ship the release notes");
    expect(stored(h.data).map((r) => [r.kind, r.text, r.owner])).toEqual([["draft", "Ship the release notes", unsentOf(c).me]]);
    // The next write of the unsent list (the reservation) waits until the test lets it go.
    let reached!: () => void;
    const atWrite = new Promise<void>((r) => (reached = r));
    let letGo!: () => void;
    const gate = new Promise<void>((r) => (letGo = r));
    h.hooks.hold = (arg) => {
      if (arg.key !== UNSENT_KEY) return undefined;
      h.hooks.hold = undefined;
      reached();
      return gate;
    };
    const sending = c.send("Ship the release notes", { fromDraft: true });
    await atWrite;
    // The reservation is in flight: the view closes now, and only then does its write land.
    const closed = c.dispose();
    letGo();
    expect(await sending).toBeFalsy();
    await closed;
    await c.settled();
    await tick(10);
    expect(h.modelCalls()).toBe(0);
    expect(h.data.get(K.convIndex)).toBeUndefined();
    // Kept once, unowned, for the next view: never a second copy as a message on its way.
    expect(stored(h.data).map((r) => [r.kind, r.text, r.owner, r.dispatch])).toEqual([["draft", "Ship the release notes", undefined, undefined]]);
    // A reload offers it once, as a plain unsent message.
    const c2 = await view(h);
    await tick(10);
    expect(c2.state.recovered.map((r) => [r.kind, r.text])).toEqual([["draft", "Ship the release notes"]]);
  });

  it("closed after the reservation landed but before the message reached its session: it does not go, and is kept once", async () => {
    const h = host();
    const c = await view(h);
    await typed(c, "Rotate the keys");
    const store = unsentOf(c);
    const reserve = store.reserve.bind(store);
    let closed: Promise<void> | undefined;
    vi.spyOn(store, "reserve").mockImplementation(async (fence, send) => {
      const r = await reserve(fence, send);
      // Reserved (its attempt written, this view's): the view closes before `send` hears back.
      expect(r.ok).toBe(true);
      closed = c.dispose();
      return r;
    });
    expect(await c.send("Rotate the keys", { fromDraft: true })).toBeFalsy();
    await closed;
    await c.settled();
    await tick(10);
    expect(h.modelCalls()).toBe(0);
    // The attempt never reached a session: dropped, not left to lapse as "possibly sent" beside the released draft.
    expect(stored(h.data).map((r) => [r.kind, r.text, r.owner])).toEqual([["draft", "Rotate the keys", undefined]]);
    // A late admission of that attempt is refused: a closed view admits nothing.
    expect(await store.commit("anything")).toBe("lost");
    const c2 = await view(h);
    await tick(10);
    expect(c2.state.recovered.map((r) => [r.kind, r.text])).toEqual([["draft", "Rotate the keys"]]);
  });
});

describe("a chat saved with the message but not listed: the message is in the chat, never handed back as unsent", () => {
  it("the record lands, the list write fails: no unsent copy to send again, and the list is repaired here and after a reload", async () => {
    const h = host();
    const c = await view(h);
    await typed(c, "Draft the migration plan");
    // Every write of the chat list fails while this view lives; the chat's own record is written normally.
    let broken = true;
    h.hooks.fail = (arg) => broken && arg.key === K.convIndex;
    const out = await c.send("Draft the migration plan", { fromDraft: true });
    expect(out).toBe(true);
    await idle(c);
    await unsentOf(c).flush();
    // The chat holds the message.
    const id = [...h.data.keys()].find((k) => k.startsWith("conv:"))!.slice("conv:".length);
    const conv = await new AgentStore(h.mini.kv as never).getConversation(id);
    expect(conv!.items.filter((i) => i.kind === "user").map((u) => (u as { text: string }).text)).toEqual(["Draft the migration plan"]);
    // The save stands whether or not the list followed (a failed list entry is only marked for repair), so the run goes on
    // and the message is never offered back as unsent (that would invite sending it twice).
    expect(h.modelCalls()).toBe(1);
    expect(c.state.failedSend).toBeUndefined();
    expect(c.session.snapshot.error).toBeUndefined();
    const kept = stored(h.data).filter((r) => r.text === "Draft the migration plan");
    expect(kept.some((r) => r.kind === "failed" || r.kind === "draft")).toBe(false);
    expect(h.data.get(K.convIndex)).toBeUndefined();
    await c.dispose();
    await c.settled();
    // Reload with the list writable again: the chat the kept message names is listed again from its record.
    broken = false;
    const c2 = await view(h);
    await tick(10);
    expect(c2.state.convs.map((x) => x.id)).toEqual([id]);
    expect((h.data.get(K.convIndex) as { id: string }[]).map((x) => x.id)).toEqual([id]);
    // Nothing is offered back as unsent: the chat holds the message, and nothing was sent a second time.
    expect(c2.state.recovered.filter((r) => r.text === "Draft the migration plan")).toEqual([]);
    expect(h.modelCalls()).toBe(1);
  });

  it("the same store lists the chat again on its next read once the list can be written", async () => {
    const h = host();
    let broken = true;
    h.hooks.fail = (arg) => broken && arg.key === K.convIndex;
    const indexErrors: string[] = [];
    const store = new AgentStore({
      get: h.mini.kv.get, set: h.mini.kv.set, delete: h.mini.kv.delete,
      compareExchange: async (key: string, expected: unknown, replacement: unknown) => (await h.mini.cap("storage.kv", "compareExchange", {
        key, expected: { present: expected !== undefined, value: expected }, replacement: { present: replacement !== undefined, value: replacement },
      }) as { swapped: boolean }).swapped,
    } as never, { onIndexError: (id) => indexErrors.push(id) });
    const conv = { id: "c1", title: "T", items: [], history: [], createdAt: 1, updatedAt: 1 } as never;
    // The record lands and stands as saved; the failed list entry is reported and left marked for the next list read.
    const saved = await store.saveConversation(conv);
    expect((saved as { id: string }).id).toBe("c1");
    expect(indexErrors).toEqual(["c1"]);
    expect(h.data.get(K.conv("c1"))).toBeTruthy();
    broken = false;
    expect((await store.listConversations()).map((x) => x.id)).toEqual(["c1"]);
    // A deleted chat's id is never listed from nothing.
    expect(await store.reindexConversation("gone")).toBe(false);
  });
});
