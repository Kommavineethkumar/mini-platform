// A chat the person deletes can come back for a short while: it is out of sight at once, everywhere, and what is stored
// goes only when that time is over, also when Mini was closed or stopped part way. Two views agree.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryEngine } from "../src/core/memory";
import { recallSearch } from "../src/core/recall";
import { AgentStore, K, LEAVING_LEASE_MS, MemoryKv, RUN_TOMBSTONE, tombstoneKey } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { LEAVING_MS } from "../src/ui/uiState";
// Loaded on first use, which takes real time: here before the clock is a fake one.
import "../src/ui/controllerBots";
import worker from "../src/worker";
import { chat, must, run, said, answered } from "./chatView";

interface Swap { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }
type Heard = (e: unknown) => void;

/** One host with its storage; any number of Agent views over it, which hear of each other's writes as in Mini. */
function world() {
  const kv = new MemoryKv();
  const heard = new Set<Heard>();
  const invoked: { action: string; input: unknown }[] = [];
  const toasts: string[] = [];
  const say = (key: string) => { for (const h of [...heard]) h({ key }); };
  const views: Controller[] = [];
  const model: { stream: (signal?: AbortSignal) => AsyncGenerator<unknown> } = { stream: async function* () { /* no model is asked */ } };
  const cap = async (name: string, op: string, arg: Swap): Promise<unknown> => {
    if (name === "storage.kv" && op === "compareExchange") {
      const swapped = await kv.compareExchange(arg.key, arg.expected.present ? arg.expected.value : undefined, arg.replacement.present ? arg.replacement.value : undefined);
      if (swapped) say(arg.key);
      return { swapped };
    }
    if (name === "storage.kv" && op === "get") return { value: await kv.get((arg as { key: string }).key) };
    return name === "actions.invoke" && op === "skills" ? { skills: [] } : { actions: [] };
  };
  const mini = {
    context: { workspace: "local:w" }, settings: { runHealth: false },
    on: (type: string, cb: Heard) => { if (type === "storage.changed") heard.add(cb); return () => heard.delete(cb); },
    kv: { get: (k: string) => kv.get(k), set: async (k: string, v: unknown) => { await kv.set(k, v); say(k); }, delete: async (k: string) => { await kv.delete(k); say(k); } },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap, capStream: async function* (_cap: string, _op: string, _arg: unknown, o?: { signal?: AbortSignal }) { yield* model.stream(o?.signal); },
    actions: { list: async () => [] }, activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {}, toast: (t: string) => { toasts.push(t); } },
    invoke: async (action: string, input: unknown) => { invoked.push({ action, input }); return { status: "ok", output: { deleted: true } }; },
  };
  const init = { settings: {}, token: "t", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context, theme: "light" };
  const view = async () => {
    const c = new Controller(mini as never, init as never);
    views.push(c);
    await c.load({ openLast: false });
    return c;
  };
  const store = new AgentStore(kv);
  const seed = async (o: Partial<Conversation> = {}, r: Partial<Run> = {}) => {
    const conv = chat([said("m1", "Where is the lighthouse"), answered("a1", `run_${o.id ?? "conv_1"}`)], { title: "Lighthouse trip", history: [], lastRunId: `run_${o.id ?? "conv_1"}`, ...o });
    await store.saveRun(run(`run_${conv.id}`, { conversationId: conv.id, ...r }));
    await store.saveConversation(conv, { raw: true });
    return conv;
  };
  const ctx = { cap, context: mini.context, settings: mini.settings, actor: { kind: "user" } } as never;
  /** What is still stored of chat `id`. A run's empty stub, which keeps a late write out, is nothing of it. */
  const stored = (id = "conv_1") => [...kv.data].filter(([k, v]) => k.includes(id) && JSON.stringify(v) !== JSON.stringify(RUN_TOMBSTONE)).map(([k]) => k);
  return { kv, model, view, views, store, seed, invoked, toasts, ctx, stored };
}
type World = ReturnType<typeof world>;

const ids = (c: Controller) => c.state.convs.map((x) => x.id);
const breath = setImmediate;
/** Time passes, and what is loaded only when it is needed (it takes real time) gets to arrive. */
const tick = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 10; i++) { await new Promise<void>((done) => { breath(done); }); await vi.advanceTimersByTimeAsync(1); }
};
/** Until nothing is left to remove: the parts of the app that do it are loaded on first use, in real time. */
const removed = async (x: World) => {
  for (let i = 0; i < 2000 && (await x.kv.get<unknown[]>(K.leaving))?.length; i++) await tick();
};
let w: World;
beforeEach(() => { vi.useFakeTimers({ now: 1_800_000_000_000 }); w = world(); });
afterEach(() => { for (const c of w.views) void c.dispose(); vi.useRealTimers(); vi.restoreAllMocks(); });

/** What `act` waits on is on fake time. */
async function through<T>(p: Promise<T>): Promise<T> {
  let over = false;
  p.then(() => { over = true; }, () => { over = true; });
  for (let i = 0; i < 200 && !over; i++) await tick();
  return p;
}

describe("undo in time", () => {
  it("keeps everything stored, out of every list, search and agent's reach, and Undo brings it back whole and opens it", async () => {
    await w.seed({ pinned: true, project: "Coast", projectId: "p1", projectWorkspace: "local:w" });
    await w.seed({ id: "conv_2", title: "Invoices", items: [said("x", "Send the invoices")], lastRunId: undefined });
    const c = await through(w.view());
    await through(c.open("conv_1"));
    c.saveDraft("conv_1", "half a thought");
    const before = must(await w.store.getConversation("conv_1"), "chat");
    await through(c.deleteChat("conv_1", { forgetMemory: true, deleteFiles: true }));

    expect(ids(c)).toEqual(["conv_2"]);
    expect(c.state.conv).toBeUndefined();
    expect(c.state.leaving).toEqual([{ id: "conv_1", title: "Lighthouse trip", until: expect.any(Number) }]);
    expect(w.stored().length).toBeGreaterThan(1);
    // for the store's readers, other apps and the agent's own search
    expect(await w.store.getConversation("conv_1")).toBeUndefined();
    expect(await w.store.searchConversations("lighthouse")).toEqual([]);
    expect((await w.store.listRuns()).map((r) => r.id)).toEqual(["run_conv_2"]);
    expect(await recallSearch(w.store, { query: "lighthouse", currentId: "conv_2" } as never)).toEqual([]);
    const said2 = await through(worker["agent.conversations.list.v1"]({}, w.ctx)) as { conversations: { id: string }[] };
    expect(said2.conversations.map((x) => x.id)).toEqual(["conv_2"]);
    await expect(through(worker["agent.run.get.v1"]({ task: "run_conv_1" }, w.ctx))).rejects.toThrow("There is no run");
    expect(await through(c.open("conv_1").catch(() => false))).toBe(false);
    c.set({ conv: undefined, error: undefined });

    await through(c.undoDelete("conv_1"));
    expect(ids(c).sort()).toEqual(["conv_1", "conv_2"]);
    expect(c.state.leaving).toEqual([]);
    expect(c.state.conv?.id).toBe("conv_1");
    expect(await c.draftOf("conv_1")).toBe("half a thought");
    const after = must(await w.store.getConversation("conv_1"), "chat");
    expect({ ...after, seenAt: 0, doneAt: 0 }).toEqual({ ...before, seenAt: 0, doneAt: 0 });
    expect((await w.store.listRuns()).map((r) => r.id).sort()).toEqual(["run_conv_1", "run_conv_2"]);
    // its time passing changes nothing any more, and nothing chosen in the question was done
    await tick(LEAVING_MS * 5);
    expect(await w.store.getConversation("conv_1")).toBeDefined();
    expect(await w.kv.get(K.leaving)).toEqual([]);
    expect(w.invoked).toEqual([]);
  });
});

describe("the time over", () => {
  it("removes everything, and does what was chosen only then", async () => {
    await w.seed({}, { files: [{ action: "notes.create.v1", app: "dev.mini.notes", id: "n_9", title: "Trip plan", existed: false, deleteAction: "notes.delete.v1", at: 1 }] as never });
    const memory = new MemoryEngine({ kv: w.kv, now: () => 1000 });
    const cx = { workspace: "local:w", chatId: "conv_1" };
    await memory.save({ text: "The trip is to Lisbon" }, cx, { author: "agent", runId: "run_conv_1", chatId: "conv_1" });
    const kept = async () => (await new MemoryEngine({ kv: w.kv, now: () => 1000 }).items({ workspace: "local:w", chatId: "z" }, { all: true })).map((i) => i.text);
    const c = await through(w.view());
    await through(c.deleteChat("conv_1", { forgetMemory: true, deleteFiles: true }));
    await tick(LEAVING_MS - 1000);
    expect(w.invoked).toEqual([]);
    expect(await kept()).toEqual(["The trip is to Lisbon"]);
    await tick(3000);
    await removed(w);
    expect(w.invoked.filter((x) => x.action === "notes.delete.v1")).toEqual([{ action: "notes.delete.v1", input: { id: "n_9" } }]);
    expect(await kept()).toEqual([]);
    expect(w.stored()).toEqual([]);
    expect(JSON.stringify([...w.kv.data.values()])).not.toMatch(/ighthouse|Lisbon/);
    expect(c.state.leaving).toEqual([]);
    expect(w.toasts).toEqual(["Chat deleted: forgot 1 note, deleted 1 file."]);
    await expect(through(c.undoDelete("conv_1"))).rejects.toThrow("gone");
  });

  it("comes at once when the person closes the line, with nothing left to undo", async () => {
    await w.seed();
    const c = await through(w.view());
    await through(c.deleteChat("conv_1"));
    await through(c.dismissDelete("conv_1"));
    expect(w.stored()).toEqual([]);
    expect(c.state.leaving).toEqual([]);
  });

  it("is over too when the clock was set back", async () => {
    await w.seed();
    const c = await through(w.view());
    await through(c.deleteChat("conv_1"));
    vi.setSystemTime(1_700_000_000_000);
    await tick(LEAVING_MS + 2000);
    await removed(w);
    expect(w.stored()).toEqual([]);
  });
});

describe("closed or stopped part way", () => {
  it("still offers Undo when the Agent opens again in time, and removes the chat when it opens later", async () => {
    await w.seed();
    await w.seed({ id: "conv_2", title: "Invoices" });
    const first = await through(w.view());
    await through(first.deleteChat("conv_1"));
    await through(first.dispose());
    await tick(5000);
    const second = await through(w.view());
    await tick(10);
    expect(ids(second)).toEqual(["conv_2"]);
    expect(second.state.leaving?.map((x) => x.id)).toEqual(["conv_1"]);
    await through(second.dispose());
    await tick(LEAVING_MS * 10);
    expect(w.stored().length).toBeGreaterThan(1); // nothing is open to remove it, and nothing shows it
    expect((await w.store.listConversations()).map((x) => x.id)).toEqual(["conv_2"]);

    const third = await through(w.view());
    await tick(3000);
    await removed(w);
    expect(third.state.leaving ?? []).toEqual([]);
    expect(w.stored()).toEqual([]);
    expect(ids(third)).toEqual(["conv_2"]);
  });

  // The view stops (the machine crashes) at the n-th write of the removal, wherever that is: nothing of it runs after.
  it("finishes at the next start wherever the removal stopped, and asks for no file twice", async () => {
    let stops = 0;
    for (let at = 1; at < 200; at++) {
      const x = world();
      await x.seed({}, { files: [{ action: "notes.create.v1", app: "dev.mini.notes", id: "n_9", title: "Plan", existed: false, deleteAction: "notes.delete.v1", at: 1 }] as never });
      const c = await through(x.view());
      await through(c.deleteChat("conv_1", { deleteFiles: true }));
      let writes = 0, dead = false;
      const never = () => new Promise<never>(() => undefined);
      const real = { cas: x.kv.compareExchange.bind(x.kv), set: x.kv.set.bind(x.kv), del: x.kv.delete.bind(x.kv) };
      const gate = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => (...a: A): Promise<R> => {
        writes++;
        if (writes === at) dead = true;
        return dead ? never() : f(...a);
      };
      x.kv.compareExchange = gate(real.cas); x.kv.set = gate(real.set); x.kv.delete = gate(real.del);
      await tick(LEAVING_MS + 2000);
      const stopped = dead;
      clearTimeout((c as unknown as { leavingTimer?: ReturnType<typeof setTimeout> }).leavingTimer);
      (c as unknown as { disposed: boolean }).disposed = true;
      x.kv.compareExchange = real.cas; x.kv.set = real.set; x.kv.delete = real.del;
      if (stopped) {
        stops++;
        expect((await x.store.listConversations()).map((y) => y.id), `listed after a stop at write ${at}`).toEqual([]);
        const next = await through(x.view());
        await tick(LEAVING_LEASE_MS * 2);
        await removed(x);
        expect(next.state.error, `error after a stop at write ${at}`).toBeUndefined();
        expect(ids(next), `shown after a stop at write ${at}`).toEqual([]);
        void next.dispose();
      }
      expect(x.stored(), `stored after a stop at write ${at}`).toEqual([]);
      expect(await x.kv.get(K.leaving), `left over after a stop at write ${at}`).toEqual([]);
      expect(x.invoked.filter((y) => y.action === "notes.delete.v1").length, `file asks after a stop at write ${at}`).toBeLessThanOrEqual(1);
      if (!stopped) break;
    }
    expect(stops).toBeGreaterThan(8);
  }, 60_000);

  it("a stop between the two writes of a deletion leaves the chat listed; a hidden chat whose entry was lost still goes", async () => {
    await w.seed();
    await w.kv.set(K.leaving, [{ id: "conv_1", title: "Lighthouse trip", token: "t", until: Date.now() - LEAVING_LEASE_MS, choices: {} }]);
    const c = await through(w.view());
    await tick(3000);
    expect(ids(c)).toEqual(["conv_1"]);
    expect(await w.kv.get(K.leaving)).toEqual([]);

    await through(c.deleteChat("conv_1"));
    await through(c.dispose());
    await w.kv.delete(K.leaving);
    await through(w.view());
    await tick(3000);
    await removed(w);
    expect(w.stored()).toEqual([]);
  });

  it("tries again by itself when storage failed, and says so once", async () => {
    await w.seed();
    const c = await through(w.view());
    await through(c.deleteChat("conv_1"));
    const del = w.kv.delete.bind(w.kv);
    w.kv.delete = async () => { throw new Error("disk is full"); };
    await tick(LEAVING_MS + 1000);
    expect(c.state.error).toContain("still stored (disk is full)");
    expect(ids(c)).toEqual([]);
    w.kv.delete = del;
    await tick(LEAVING_LEASE_MS * 2);
    await removed(w);
    expect(w.stored()).toEqual([]);
  });
});

describe("two views at once", () => {
  it("agree on the deletion, on Undo from either, and remove it once", async () => {
    await w.seed({}, { files: [{ action: "notes.create.v1", app: "dev.mini.notes", id: "n_9", title: "Plan", existed: false, deleteAction: "notes.delete.v1", at: 1 }] as never });
    const a = await through(w.view()), b = await through(w.view());
    await through(b.open("conv_1"));
    await through(a.deleteChat("conv_1", { deleteFiles: true }));
    await tick(50);
    for (const c of [a, b]) {
      expect(ids(c)).toEqual([]);
      expect(c.state.leaving?.map((x) => x.id)).toEqual(["conv_1"]);
    }
    expect(b.state.conv).toBeUndefined();
    await through(b.undoDelete("conv_1"));
    await tick(50);
    for (const c of [a, b]) {
      expect(ids(c)).toEqual(["conv_1"]);
      expect(c.state.leaving).toEqual([]);
    }
    await through(a.deleteChat("conv_1", { deleteFiles: true }));
    await tick(LEAVING_MS + 3000);
    await removed(w);
    expect(w.stored()).toEqual([]);
    expect(w.invoked.filter((x) => x.action === "notes.delete.v1")).toHaveLength(1);
    for (const c of [a, b]) expect(c.state.leaving).toEqual([]);
  });

  it("either Undo or the removal wins, never both", async () => {
    await w.seed();
    await w.store.leaveConversation("conv_1", {}, Date.now() - 1);
    const [back, claimed] = await Promise.all([w.store.returnConversation("conv_1"), w.store.claimLeaving("conv_1", "view")]);
    expect(back).toBe(!claimed);
    await w.seed({ id: "conv_2" });
    await w.store.leaveConversation("conv_2", {}, Date.now() - 1);
    expect(await w.store.claimLeaving("conv_2", "view")).toBeDefined();
    expect(await w.store.returnConversation("conv_2")).toBe(false);
    expect(await w.store.claimLeaving("conv_2", "another")).toBeUndefined();
    vi.setSystemTime(Date.now() + LEAVING_LEASE_MS + 1);
    expect(await w.store.claimLeaving("conv_2", "another")).toBeDefined();
  });
});

describe("a run going in the chat", () => {
  it("is stopped at once in the view that runs it, also when it was deleted in another view", async () => {
    for (const from of ["here", "another view"] as const) {
      const x = world();
      const c = await through(x.view()), b = await through(x.view());
      let asked = 0;
      x.model.stream = async function* (signal) { asked++; await new Promise<void>((stop) => { signal?.addEventListener("abort", () => stop()); }); };
      await through(c.send("Walk to the lighthouse"));
      for (let i = 0; i < 200 && !(asked && c.state.conv && c.state.sessions[c.state.conv.id]?.running); i++) await tick();
      const id = must(c.state.conv, "chat").id;
      await through(b.chatsChanged());
      await through((from === "here" ? c : b).deleteChat(id));
      for (let i = 0; i < 200 && c.state.sessions[id]?.running; i++) await tick();
      expect(c.state.sessions[id]?.running ?? false, from).toBe(false);
      for (const v of [c, b]) expect(ids(v), from).toEqual([]);
      expect(asked).toBe(1);
      await through(b.undoDelete(id));
      expect(await x.store.getConversation(id), from).toMatchObject({ lastStatus: "stopped" });
      for (const v of x.views) void v.dispose();
    }
  });

  it("is asked to stop where it runs; what it still writes is kept for Undo, and a new message is refused", async () => {
    const conv = await w.seed({ lastStatus: "running" }, { status: "running", endedAt: undefined });
    const c = await through(w.view());
    await through(c.deleteChat("conv_1"));
    expect(await w.kv.get(K.stop("run_conv_1"))).toBeDefined();
    await w.store.saveConversation({ ...conv, lastStatus: "stopped", items: [...conv.items, said("m2", "last words")] });
    await expect(w.store.saveConversation({ ...conv, lastRunId: "run_new" })).rejects.toThrow("deleted");
    await expect(w.store.saveConversation({ ...conv, items: [] })).rejects.toThrow("deleted");
    expect(await w.store.listConversations()).toEqual([]);
    await through(c.undoDelete("conv_1"));
    expect(await w.store.getConversation("conv_1")).toMatchObject({ lastStatus: "stopped", items: [{}, {}, { id: "m2" }] });
  });
});

describe("other chats", () => {
  it("a bot's chat goes at once, as its question says", async () => {
    await w.seed({ bot: true, botRole: "Watches the weather" } as Partial<Conversation>);
    const c = await through(w.view());
    expect(await through(c.deleteChat("conv_1"))).toMatchObject({ forgotten: 0 });
    expect(c.state.leaving ?? []).toEqual([]);
    expect(await w.kv.get(K.leaving)).toBeUndefined();
    expect(await w.kv.get(K.conv("conv_1"))).toBeUndefined();
    expect(await w.kv.get(tombstoneKey("conv_1"))).toBeDefined();
  });

  it("a copy that was shared is somebody else's to read now: neither deleting nor Undo touches it", async () => {
    await w.seed();
    const shared = { attempt: { key: "k", contentSha256: "h" }, receipt: { id: "answer_1" } };
    await w.kv.set("answer-share:test:run_conv_1", shared);
    const c = await through(w.view());
    await through(c.deleteChat("conv_1"));
    await through(c.dismissDelete("conv_1"));
    expect(w.stored()).toEqual(["answer-share:test:run_conv_1"]);
    expect(await w.kv.get("answer-share:test:run_conv_1")).toEqual(shared);
  });

  it("a chat with a timed message keeps it while it can come back", async () => {
    await w.seed();
    await w.store.saveSchedule({ id: "s1", chatId: "conv_1", bot: false, expression: "* * * * *", prompt: "Look again", enabled: true, nextRunAt: Date.now() + 1000 } as never);
    const c = await through(w.view());
    await through(c.deleteChat("conv_1"));
    await tick(5000);
    c.sync_forTest();
    await tick(1000);
    expect((await w.store.listSchedules()).map((s) => s.id)).toEqual(["s1"]);
    expect((await w.store.listRuns())).toEqual([]);
    await through(c.undoDelete("conv_1"));
    expect(ids(c)).toEqual(["conv_1"]);
  });
});
