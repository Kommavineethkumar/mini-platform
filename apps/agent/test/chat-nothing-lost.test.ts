// What a person typed or attached in a chat is never lost, sent twice or left behind: long drafts, edited queued messages,
// double presses, a message that did not go through, two windows on one chat. Real Controller, sessions and stores over a
// stub host that keeps the host's rules for storage (compare-and-swap, 1 MiB a value).
import { afterEach, expect, it } from "vitest";
import { AgentStore, MemoryKv } from "../src/core/store";
import { parseGraph, saveGraph } from "../src/core/task-graph";
import { parseLaunch } from "../src/core/launch";
import type { CompleteRequest, Conversation, Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { UNSENT_KEY } from "../src/ui/unsent";
import type { RecoveredDraft } from "../src/ui/uiState";

const init = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" };
const open: Controller[] = [];
afterEach(async () => { await Promise.all(open.splice(0).map((c) => c.dispose())); });

/** The host's events, by storage: every window on the same chats hears them. */
const events = new WeakMap<Map<string, unknown>, Map<string, Set<(v: unknown) => void>>>();

/** A window on the Agent. Two made on the same `kv` are two windows on the same chats. */
async function view(kv = new Map<string, unknown>()) {
  const listeners = events.get(kv) ?? new Map<string, Set<(v: unknown) => void>>();
  events.set(kv, listeners);
  const requests: CompleteRequest[] = [];
  let gate: Promise<void> | undefined;
  const put = (key: string, v: unknown) => {
    if (new TextEncoder().encode(JSON.stringify(v)).byteLength > 1024 * 1024) throw Object.assign(new Error("Value is over 1 MiB."), { code: "too_large" });
    kv.set(key, structuredClone(v));
  };
  const mini = {
    context: { workspace: "local:w" }, settings: {},
    on(ev: string, cb: (v: unknown) => void) {
      listeners.set(ev, (listeners.get(ev) ?? new Set()).add(cb));
      return () => listeners.get(ev)?.delete(cb);
    },
    kv: {
      get: async (k: string) => structuredClone(kv.get(k)), set: async (k: string, v: unknown) => put(k, v),
      delete: async (k: string) => void kv.delete(k), list: async (p: string) => [...kv.keys()].filter((k) => k.startsWith(p)),
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    // biome-ignore lint/suspicious/noExplicitAny: the host's calls carry anything
    cap: async (c: string, op: string, arg?: any) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) put(arg.key, arg.replacement.value); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* (_c: string, _op: string, req: CompleteRequest) {
      requests.push(structuredClone(req));
      await gate;
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    request: async (_m: string, path: string, body?: unknown) => { if (path === "/api/v1/app-events") for (const l of [...(listeners.get("app.event") ?? [])]) l(body); },
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  const c = new Controller(mini as never, init as never);
  open.push(c);
  await c.load({ openLast: false });
  /** Hold the model's answers until what this returns is called. */
  const hold = () => { let go!: () => void; gate = new Promise((r) => { go = r; }); return () => { gate = undefined; go(); }; };
  return { c, kv, requests, hold };
}

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
/** A chat with one answered message, open in a new window. */
async function chat() {
  const v = await view();
  await v.c.send("Hello");
  await v.c.session.idle();
  await wait();
  const id = v.c.state.conv?.id;
  if (!id) throw new Error("no chat");
  return { ...v, id };
}
const kept = (kv: Map<string, unknown>) => (kv.get(UNSENT_KEY) as RecoveredDraft[] | undefined) ?? [];

it("a long unsent message comes back whole", async () => {
  const { c, kv, id } = await chat();
  const long = "Every word of this was typed. ".repeat(2000);
  c.saveDraft(id, long);
  await c.flushDrafts();
  const next = await view(kv);
  await next.c.open(id);
  expect((await next.c.draftOf(id)).length).toBe(long.length);
});

it("a message changed while it waits behind a run comes back as it was changed", async () => {
  const { c, kv, id, hold } = await chat();
  const go = hold();
  await c.send("First");
  await wait();
  await c.send("Book the 9 o'clock", { how: "queue" });
  const waiting = c.session.snapshot.queue[0];
  c.updateQueuedMessage(waiting?.id ?? "", { text: "Book the 11 o'clock" });
  await c.flushDrafts();
  await wait();
  expect(kept(kv).map((r) => ({ text: r.text, for: r.fromConv }))).toContainEqual({ text: "Book the 11 o'clock", for: id });
  expect(kept(kv).map((r) => r.text)).not.toContain("Book the 9 o'clock");
  go();
  await c.session.idle();
  await c.flushDrafts();
  expect(kept(kv)).toEqual([]);
});

it("words this window set aside and put back again can be sent", async () => {
  const first = await chat();
  // Another window left words for this chat that its draft does not have: they are set aside when it is opened.
  first.kv.set(UNSENT_KEY, [{ id: "kept_old", kind: "draft", text: "Order the flowers", attachments: [], at: 1, convId: first.id }]);
  first.kv.set(`draft:${first.id}`, "Something newer");
  const { c, requests } = await view(first.kv);
  await c.open(first.id);
  await c.flushDrafts();
  const aside = c.state.recovered.find((r) => r.text === "Order the flowers");
  c.saveDraft(first.id, "");
  await c.flushDrafts();
  await c.restoreRecovered(aside?.id ?? "");
  expect(c.state.prefill?.text).toBe("Order the flowers");
  await c.flushDrafts();
  c.set({ error: undefined });
  expect({ sent: await c.send("Order the flowers", { fromDraft: true }), error: c.state.error }).toEqual({ sent: true, error: undefined });
  await c.session.idle();
  expect(requests).toHaveLength(1);
});

/** A chat whose message `text` was refused, because another window's run had just started in it. */
async function refused(text: string) {
  const v = await chat();
  const conv = v.kv.get(`conv:${v.id}`) as object;
  v.kv.set(`conv:${v.id}`, { ...conv, lastStatus: "running", lastRunId: "run_other", executionOwner: { runId: "run_other", ownerId: "other", generation: 1 } });
  await v.c.send(text, { fromDraft: true });
  await v.c.session.idle();
  v.kv.set(`conv:${v.id}`, conv);
  expect(v.c.state.failedSend?.text).toBe(text);
  return v;
}

it("a message that did not go through can be put back and sent, once", async () => {
  const { c, kv, requests, id } = await refused("Book a table");
  await c.restoreFailedSend("");
  expect(c.state.prefill?.text).toBe("Book a table");
  // The words are saved as the chat's own unsent ones, and the copy that stood in the way is gone.
  expect(c.state.failedSend).toBeUndefined();
  expect(kv.get(`failed-send:${id}`)).toBeUndefined();
  await c.flushDrafts();
  expect(kv.get(`draft:${id}`)).toBe("Book a table");
  expect({ sent: await c.send("Book a table", { fromDraft: true }), error: c.state.error }).toEqual({ sent: true, error: undefined });
  await c.session.idle();
  await wait();
  expect(requests).toHaveLength(2);
  await c.flushDrafts();
  expect(kept(kv)).toEqual([]);
});

it("two windows that put the same message back get it once", async () => {
  const a = await refused("Book a table");
  const b = await view(a.kv);
  await b.c.open(a.id);
  expect(b.c.state.failedSend?.text).toBe("Book a table");
  await Promise.all([a.c.restoreFailedSend(""), b.c.restoreFailedSend("")]);
  expect([a.c, b.c].filter((c) => c.state.prefill?.text === "Book a table")).toHaveLength(1);
  expect([a.c, b.c].filter((c) => c.state.failedSend)).toHaveLength(0);
});

it("a deleted copy of a message that did not go through stays deleted when the chat is opened again", async () => {
  const { kv, id } = await refused("Book a table");
  const { c } = await view(kv);
  await c.open(id);
  await c.discardFailedSend();
  c.newChat();
  await c.open(id);
  expect(c.state.failedSend).toBeUndefined();
});

it("a starter, a template or Continue pressed twice at once goes out once", async () => {
  const { c, requests } = await view();
  await Promise.all([c.send("Plan my day", { attachments: [] }), c.send("Plan my day", { attachments: [] })]);
  await c.session.idle();
  await wait();
  expect(requests).toHaveLength(1);
  await Promise.all([c.send("Expanded template", { literal: true }), c.send("Expanded template", { literal: true })]);
  await c.session.idle();
  await wait();
  expect(requests).toHaveLength(2);
  const run = c.state.conv?.lastRunId ?? "";
  expect(await Promise.all([c.continueRun(run), c.continueRun(run)])).toEqual([true, true]);
  await c.session.idle();
  await wait();
  expect(requests).toHaveLength(3);
  // The same words said again later are a message of their own.
  await c.send("Plan my day", { attachments: [] });
  await c.session.idle();
  expect(requests).toHaveLength(4);
});

it("a window still open on a chat deleted in another one leaves nothing of it behind", async () => {
  const a = await chat();
  const b = await view(a.kv);
  await b.c.open(a.id);
  await a.c.remove(a.id);
  b.c.saveDraft(a.id, "typed after it was gone");
  await b.c.flushDrafts();
  await b.c.send("typed after it was gone", { fromDraft: true });
  await b.c.session.idle();
  await b.c.flushDrafts();
  expect(b.requests).toHaveLength(0);
  // (Which chat was last in front is only a pointer, and the next start forgets one that leads nowhere.)
  expect([...a.kv].filter(([key]) => !key.startsWith("ui:lastConversation")).filter(([key, v]) => `${key} ${JSON.stringify(v)}`.includes(a.id) || JSON.stringify(v)?.includes("typed after it was gone")).map(([key]) => key)).toEqual([]);
});

it("deleting a chat takes its helpers' reports and its task graphs with it, and leaves another chat's", async () => {
  const kv = new MemoryKv(), store = new AgentStore(kv);
  for (const [chat, words] of [["c1", "gift for Ana"], ["c2", "kept"]] as const) {
    const parsed = parseGraph({ title: words, nodes: [{ id: "n1", title: words, kind: "read", task: words }] }, { now: 1, newId: (p) => `${p}_${chat}`, fromRunId: `run_${chat}` });
    if ("error" in parsed) throw new Error(parsed.error);
    await saveGraph(kv, parsed.graph, 1);
    await kv.set(`child-result:${chat}`, `Report: ${words}`);
    await store.saveConversation({ id: chat, title: words, createdAt: 1, updatedAt: 1, items: [{ kind: "user", id: "u1", text: words, at: 1 }, { kind: "run", id: "i1", runId: `run_${chat}`, at: 1 }], history: [], activeGraphId: parsed.graph.id } as Conversation);
    await store.saveRun({
      id: `run_${chat}`, conversationId: chat, title: words, prompt: words, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 9, segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui",
      steps: [{ id: "s1", kind: "tool", action: "agent.task_graph.submit.v1", title: "Task graph", status: "ok", startedAt: 1, output: parsed.graph }],
      childJobs: [{ id: chat, parentRunId: `run_${chat}`, runId: "", state: "done", startedAt: 1, delivered: true, resultRef: `child-result:${chat}` }],
    } as unknown as Run);
  }
  await store.deleteConversation("c1");
  expect([...kv.data].filter(([, v]) => JSON.stringify(v)?.includes("gift for Ana")).map(([key]) => key)).toEqual([]);
  expect([...kv.data.keys()].filter((k) => k.startsWith("task-graph:") || k.startsWith("child-result:"))).toHaveLength(2);
});

it("a list read that began before a chat was deleted, or made, does not undo that on screen", async () => {
  const { c, id } = await chat();
  /** The next list read answers only when told, with the list as it was when it was asked. */
  const slow = () => {
    const read = c.store.listConversations.bind(c.store);
    let go!: () => void;
    const gate = new Promise<void>((r) => { go = r; });
    c.store.listConversations = async () => { c.store.listConversations = read; const was = await read(); await gate; return was; };
    return go;
  };
  let answer = slow();
  let listing = c.chatsChanged();
  await wait();
  c.newChat();
  await c.send("A second chat");
  await c.session.idle();
  const second = c.state.conv?.id;
  answer();
  await listing;
  expect(c.state.convs.map((x) => x.id)).toEqual([second, id]);
  answer = slow();
  listing = c.chatsChanged();
  await wait();
  await c.remove(id);
  answer();
  await listing;
  expect(c.state.convs.map((x) => x.id)).toEqual([second]);
});

it("a message with pages in another script and a picture goes out, and its saved copy fits the host's 1 MiB", async () => {
  const { c, kv, requests, id, hold } = await chat();
  // Three bytes a letter in storage: 600 kB of pages that count as 200,000 characters.
  const pages = Array.from({ length: 5 }, (_, i) => ({ kind: "page" as const, label: `Page ${i + 1}`, text: "नमस्तेदुनिया".repeat(3_330), refId: `p${i}` }));
  const picture = { kind: "image" as const, label: "Map", text: "", mediaType: "image/png", data: "A".repeat(480_000) };
  c.set({ attachments: [...pages, picture] });
  c.saveDraft(id, "Sum these up");
  await c.flushDrafts();
  const go = hold();
  expect({ sent: await c.send("Sum these up", { fromDraft: true }), error: c.state.error }).toEqual({ sent: true, error: expect.stringContaining("too large to keep") });
  expect(kept(kv).find((r) => r.kind === "sending")).toMatchObject({ text: "Sum these up", lostImages: 1 });
  go();
  await c.session.idle();
  expect(requests).toHaveLength(2);
});

it("words asked for elsewhere that could not be sent wait in the message box, or with their chat when it was left", async () => {
  const { c, id } = await refused("Book a table");
  // The palette asks in the open chat, which takes nothing until its unsent message is settled.
  c.applyLaunch(parseLaunch({ prompt: "When is the dentist?", send: true, source: "palette" }));
  await wait();
  expect(c.state.error).toContain("Resolve the unsent message");
  expect(c.state.prefill?.text).toBe("When is the dentist?");
  c.consumePrefill(c.state.prefill?.n ?? 0);
  c.applyLaunch(parseLaunch({ prompt: "And the barber?", send: true, source: "palette" }));
  c.newChat();
  await wait();
  expect(c.state.prefill).toBeUndefined();
  await c.refreshUnsent();
  await c.open(id);
  expect(c.state.recovered.map((r) => ({ text: r.text, for: r.fromConv }))).toEqual([{ text: "And the barber?", for: id }]);
});

it("a chat deleted in one window leaves the other windows too, and what was just typed there goes on in a new chat", async () => {
  const a = await chat();
  const b = await view(a.kv);
  await b.c.open(a.id);
  b.c.saveDraft(a.id, "and one more thing");
  await a.c.remove(a.id);
  await wait(500);
  expect(b.c.state.convs).toEqual([]);
  expect(b.c.state.conv).toBeUndefined();
  expect(b.c.state.info).toContain("deleted in another window");
  expect(await b.c.draftOf(undefined)).toBe("and one more thing");
  await b.c.flushDrafts();
  expect([...a.kv.keys()].filter((k) => k.includes(a.id) && !k.startsWith("ui:lastConversation"))).toEqual([]);
});

it("what was just typed in a chat deleted in another window goes on in a new chat, also while Undo can bring the chat back", async () => {
  const a = await chat();
  const b = await view(a.kv);
  await b.c.open(a.id);
  b.c.saveDraft(a.id, "and one more thing");
  await a.c.deleteChat(a.id);
  await wait(500);
  expect(b.c.state.convs).toEqual([]);
  expect(b.c.state.conv).toBeUndefined();
  expect(b.c.state.info).toContain("deleted in another window");
  expect(b.c.state.leaving?.map((x) => x.id)).toEqual([a.id]);
  expect(await b.c.draftOf(undefined)).toBe("and one more thing");
  await b.c.undoDelete(a.id);
  expect(b.c.state.convs.map((x) => x.id)).toEqual([a.id]);
  expect(await b.c.draftOf(undefined)).toBe("and one more thing");
});

it("words typed a while ago in a chat deleted elsewhere are kept beside those a new chat already has", async () => {
  const a = await chat();
  const b = await view(a.kv);
  b.c.saveDraft(undefined, "words of the new chat");
  await b.c.open(a.id);
  b.c.saveDraft(a.id, "and one more thing");
  await b.c.flushDrafts();
  await a.c.remove(a.id);
  await wait(500);
  expect(b.c.state.conv).toBeUndefined();
  expect(await b.c.draftOf(undefined)).toBe("words of the new chat");
  expect(b.c.state.info).toContain("Unsent messages");
  expect(JSON.stringify([...a.kv.values()])).toContain("and one more thing");
});
