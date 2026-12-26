// The chat list (H1c): pin, rename, search, archive, delete (DC3), unread badges, project label, drafts; the Tasks usage.
import { describe, expect, it, vi } from "vitest";
import { runTurn } from "../src/core/loop";
import { AgentStore, K, MemoryKv, isUnread } from "../src/core/store";
import type { Conversation, RunSummary } from "../src/core/types";
import { Controller, usageLast7Days } from "../src/ui/controller";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

function requireRunId(id: string | undefined): string {
  if (id === undefined) throw new Error("Expected a run ID for the synthetic turn");
  return id;
}

const conv = (id: string, title: string, patch: Partial<Conversation> = {}): Conversation => ({ id, title, createdAt: 1, updatedAt: 10, items: [], history: [], ...patch });

describe("store: list fields", () => {
  it("pins, archives, renames and labels a chat, in the chat and in the list", async () => {
    const st = new AgentStore(new MemoryKv());
    await st.saveConversation(conv("c1", "First"));
    await st.updateConversation("c1", { pinned: true });
    await st.updateConversation("c1", { title: "My name", titleSet: true, project: "Taxes" });
    await st.updateConversation("c1", { archived: true });
    expect((await st.listConversations())[0]).toMatchObject({ id: "c1", title: "My name", pinned: true, archived: true, project: "Taxes" });
    await st.updateConversation("c1", { pinned: false, archived: false, project: "" });
    const [s] = await st.listConversations();
    expect(s.pinned).toBeUndefined();
    expect(s.archived).toBeUndefined();
    expect(s.project).toBeUndefined();
    expect(await st.updateConversation("missing", { pinned: true })).toBeUndefined();
  });

  it("a long run saving its own copy does not undo pin, archive, rename, project or seen edits", async () => {
    const st = new AgentStore(new MemoryKv());
    const held = conv("c1", "Auto title");
    await st.saveConversation(held);
    await st.updateConversation("c1", { pinned: true, archived: true, title: "Mine", titleSet: true, project: "P", seenAt: 500 });
    held.title = "Another auto title";
    held.updatedAt = 99;
    held.doneAt = 400;
    await st.saveConversation(held);
    const saved = (await st.getConversation("c1"))!;
    expect(saved).toMatchObject({ pinned: true, archived: true, title: "Mine", titleSet: true, project: "P", seenAt: 500, updatedAt: 99 });
    expect((await st.listConversations())[0]).toMatchObject({ pinned: true, title: "Mine" });
  });

  it("unread: a run ended after the chat was last seen, or it waits for you", () => {
    expect(isUnread({ doneAt: 10, seenAt: 5 })).toBe(true);
    expect(isUnread({ doneAt: 10, seenAt: 10 })).toBe(false);
    expect(isUnread({ lastStatus: "waiting" })).toBe(true);
    expect(isUnread({})).toBe(false);
  });

  it("searches titles and what you wrote, with an excerpt", async () => {
    const st = new AgentStore(new MemoryKv());
    await st.saveConversation(conv("c1", "Flights to Oslo"));
    await st.saveConversation(conv("c2", "Untitled", { items: [{ kind: "user", id: "u1", text: "Please book the cheapest train to Bergen next week", at: 1 } as never] }));
    await st.saveConversation(conv("c3", "Other"));
    expect((await st.searchConversations("oslo")).map((h) => h.id)).toEqual(["c1"]);
    const hits = await st.searchConversations("cheapest bergen");
    expect(hits.map((h) => h.id)).toEqual(["c2"]);
    expect(hits[0].excerpt).toMatch(/cheapest/);
    expect(await st.searchConversations("   ")).toEqual([]);
    expect(await st.searchConversations("nothing matches this")).toEqual([]);
  });

  it("keeps a draft per chat and clears it when it is empty", async () => {
    const st = new AgentStore(new MemoryKv());
    await st.setDraft("c1", "half a thought");
    expect(await st.getDraft("c1")).toBe("half a thought");
    expect(await st.getDraft("c2")).toBe("");
    await st.setDraft("c1", "  ");
    expect(await st.getDraft("c1")).toBe("");
  });
});

describe("DC3: deleting a chat deletes what was kept for it", () => {
  it("removes the transcript, every run and trace (with sub-agent runs), the usage index entries, the draft and queued starts, and nothing of other chats", async () => {
    const p = new FakePlatform({
      actions: [action("notes.list.v1")],
      script: [
        // chat A: a run with a tool call and a sub-agent
        [tool("d1", "delegate", { task: "Look" }), done("tool_use")],
        [tool("s1", "notes__list__v1", {}), done("tool_use")],
        [text("found"), done()],
        [text("A done"), done()],
        // chat B
        [text("B done"), done()],
      ],
    });
    const a = await runTurn(p, { text: "chat A task", options: opts() });
    const b = await runTurn(p, { text: "chat B task", options: opts() });
    const st = new AgentStore(p.store);
    const subRun = a.run.steps.find((s) => s.virtual === "delegate")!.subRunId!;
    await st.setDraft(a.conversation.id, "unsent words");
    await p.store.set(K.queued, [{ id: "x", conversationId: a.conversation.id, title: "t", at: Date.now(), owner: "v1" }, { id: "y", conversationId: b.conversation.id, title: "t", at: Date.now(), owner: "v1" }]);
    await p.store.set(K.stop(a.run.id), 1);
    await p.store.set(K.ctl(subRun), { cmd: "pause" });

    await st.deleteConversation(a.conversation.id);

    const data = (p.store as MemoryKv).data;
    expect(await st.getConversation(a.conversation.id)).toBeUndefined();
    expect(await st.getRun(a.run.id)).toBeUndefined();
    expect(await st.getRun(subRun)).toBeUndefined();
    expect(await st.getDraft(a.conversation.id)).toBe("");
    expect(data.has(K.stop(a.run.id))).toBe(false);
    expect(data.has(K.ctl(subRun))).toBe(false);
    // usage tallies: the run index no longer lists the chat's runs
    expect((await st.listRuns()).map((r) => r.id)).toEqual([b.run.id]);
    expect((await st.listConversations()).map((c) => c.id)).toEqual([b.conversation.id]);
    expect((data.get(K.queued) as any[]).map((q) => q.id)).toEqual(["y"]);
    // no key of chat A is left anywhere
    for (const k of data.keys()) expect(k.endsWith(`:${a.conversation.id}`)).toBe(false);
    // chat B is whole
    expect((await st.getRun(b.run.id))!.status).toBe("done");
    expect(await st.getConversation(b.conversation.id)).toBeDefined();
  });

  it("finds runs the transcript no longer lists, through the run index", async () => {
    const p = new FakePlatform({ script: [[text("x"), done()]] });
    const r = await runTurn(p, { text: "hi", options: opts() });
    const st = new AgentStore(p.store);
    const c = (await st.getConversation(r.conversation.id))!;
    c.items = c.items.filter((i) => i.kind !== "run");
    await st.saveConversation(c);
    await st.deleteConversation(c.id);
    expect(await st.getRun(r.run.id)).toBeUndefined();
    expect(await st.listRuns()).toEqual([]);
  });
});

describe("usage of the last seven days", () => {
  const day = 86_400_000;
  const run = (id: string, startedAt: number, i: number, o: number, extra: Partial<RunSummary> = {}): RunSummary => ({ id, conversationId: "c", title: id, status: "done", startedAt, steps: 1, tokens: { inputTokens: i, outputTokens: o }, origin: "ui", ...extra });

  it("buckets runs by local day, oldest first, today last, and sums tokens", () => {
    const now = new Date(2026, 5, 15, 14, 0, 0).getTime();
    const { days, totals } = usageLast7Days([run("a", now - 3600_000, 100, 20), run("b", now - day, 50, 5), run("c", now - day * 2, 10, 1), run("d", now - day * 6, 1, 1), run("old", now - day * 8, 999, 999)], now);
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.runs)).toEqual([1, 0, 0, 0, 1, 1, 1]);
    expect(days[6].tokens).toBe(120);
    expect(totals).toEqual({ runs: 4, input: 161, output: 27 });
    expect(days[6].day).toBe("2026-06-15");
  });
});

// ---- through the controller

function stub() {
  const kv = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on(ev: string, cb: (v: unknown) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    // Chat deletion fails closed without compare-and-swap, so the host stub provides it like the real storage.kv does.
    cap: async (c: string, op: string, arg?: any) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* (_cap?: string, _op?: string, _arg?: unknown) {
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  const emit = (event: string, value: unknown) => { for (const fn of listeners.get(event) ?? []) fn(value); };
  return { mini, kv, emit };
}

async function make() {
  const s = stub();
  const c = new Controller(s.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
  await c.load({ openLast: false });
  return { c, ...s };
}

describe("Controller: chat list", () => {
  it("keeps the new-chat draft separately from saved conversations", async () => {
    const { c } = await make();
    c.saveDraft(undefined, "unfinished");
    c.saveDraft("existing", "another draft");
    c.newChat();
    expect(await c.draftOf(undefined)).toBe("unfinished");
    expect(await c.draftOf("existing")).toBe("another draft");
    c.saveDraft(undefined, "");
    expect(await c.draftOf(undefined)).toBe("");
    c.dispose();
  });
  it("starts several chats and keeps their sessions apart while they run; deletes one chat completely", async () => {
    const { c, kv } = await make();
    await c.send("first chat");
    await c.session.idle();
    const first = c.state.conv!.id;
    c.newChat();
    expect(c.state.conv).toBeUndefined();
    await c.send("second chat");
    await c.session.idle();
    const second = c.state.conv!.id;
    expect(second).not.toBe(first);
    expect(c.state.convs.map((x) => x.id).sort()).toEqual([first, second].sort());

    await c.pin(first, true);
    await c.rename(second, "Renamed second");
    await c.setProject(second, { workspace: "local:w", project: "p_work", name: "Work" });
    expect(c.state.convs.find((x) => x.id === first)!.pinned).toBe(true);
    expect(c.state.convs.find((x) => x.id === second)).toMatchObject({ title: "Renamed second", project: "Work", projectId: "p_work" });
    expect(c.projects()).toEqual(["Work"]);
    await c.setProject(second, null);
    expect(c.state.conv?.projectId).toBeUndefined();
    expect(c.state.conv?.projectWorkspace).toBeUndefined();
    expect((await c.store.getConversation(second))?.projectId).toBeUndefined();
    // an empty name goes back to the automatic one
    await c.rename(second, "  ");
    expect(c.state.convs.find((x) => x.id === second)!.title).toBe("second chat");

    await c.archive(first, true);
    expect(c.state.convs.find((x) => x.id === first)).toMatchObject({ archived: true });
    expect(c.state.convs.find((x) => x.id === first)!.pinned).toBeUndefined();

    await c.runSearch("second");
    expect(c.state.search.hits!.map((h) => h.id)).toEqual([second]);
    await c.runSearch("");
    expect(c.state.search.hits).toBeNull();

    c.saveDraft(second, "unsent");
    expect(await c.draftOf(second)).toBe("unsent"); // switching back before the debounce must not lose the draft
    await new Promise((r) => setTimeout(r, 700));
    expect(await c.draftOf(second)).toBe("unsent");

    await c.remove(second);
    expect(c.state.convs.map((x) => x.id)).toEqual([first]);
    expect(c.state.conv).toBeUndefined();
    expect(await c.draftOf(second)).toBe("");
    expect([...kv.keys()].some((k) => k.includes(second))).toBe(false);
    c.dispose();
  });

  it("badges a chat whose run ended while another chat was open, and clears it when opened", async () => {
    const { c } = await make();
    await c.send("one");
    await c.session.idle();
    const one = c.state.conv!.id;
    c.newChat();
    await c.send("two");
    await c.session.idle();
    // chat one was last seen when its run ended in view; make it end "while away" by clearing its seen time
    await c.store.updateConversation(one, { seenAt: 0 });
    await c.store.saveConversation({ ...(await c.store.getConversation(one))!, doneAt: Date.now() }, { raw: true });
    await c.sync_forTest();
    expect(c.state.convs.find((x) => x.id === one)!.unread).toBe(true);
    expect(c.unreadCount()).toBe(1);
    await c.open(one);
    await new Promise((r) => setTimeout(r, 20));
    expect(c.state.convs.find((x) => x.id === one)!.unread).toBeUndefined();
    expect(c.unreadCount()).toBe(0);
    c.dispose();
  });

  it("leaves no waiting entry behind when the write that published it lands after the run has ended", async () => {
    // Every run waits for a slot for a moment and is published as waiting. Two writes of the list that overlap must not
    // land out of order: the older one would put the entry back with nothing left to take it away.
    const { c, kv, mini } = await make();
    const get = mini.kv.get;
    let held = false;
    let release = () => {};
    mini.kv.get = async (k: string) => {
      if (k === K.queued && !held) {
        held = true;
        await new Promise<void>((r) => { release = r; });
      }
      return get(k);
    };
    await c.send("a task");
    await c.session.idle();
    await new Promise((r) => setTimeout(r, 20));
    expect(held).toBe(true);
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(kv.get(K.queued) ?? []).toEqual([]);
    c.dispose();
  });

  it("lists tasks: runs, the runs waiting for a slot from this view, and 7-day usage", async () => {
    const { c, kv } = await make();
    await c.send("a task");
    await c.session.idle();
    await c.loadTasks();
    expect(c.state.tasks.loaded).toBe(true);
    expect(c.state.tasks.runs).toHaveLength(1);
    expect(c.state.tasks.totals.runs).toBe(1);
    expect(c.state.tasks.days).toHaveLength(7);
    expect(c.state.tasks.days[6].runs).toBe(1);
    // another view's waiting start is listed while fresh, and a stale one is not
    kv.set(K.queued, [{ id: "q1", title: "Waiting task", at: Date.now(), owner: "other" }, { id: "q2", title: "Gone view", at: Date.now() - 120_000, owner: "other" }]);
    await c.loadTasks();
    expect(c.state.tasks.queued.map((q) => q.id)).toEqual(["q1"]);
    c.dispose();
  });

  it("a pause asked for from the chat is the run's own pause: it can be cancelled, and a run that ends first is not left held", async () => {
    const { c, mini } = await make();
    const gates: Array<() => void> = [];
    mini.capStream = async function* () {
      await new Promise<void>((resolve) => gates.push(resolve));
      yield { type: "text", text: "Done." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    };
    try {
      await c.send("a long task");
      await vi.waitFor(() => expect(gates).toHaveLength(1));
      const rid = requireRunId(c.session.snapshot.runId);
      await c.requestPause(rid);
      expect(c.session.snapshot.pauseRequested).toBe(true);
      expect(c.state.tasks.pausing).toContain(rid);
      await c.requestResume(rid);
      expect(c.session.snapshot.pauseRequested).toBeFalsy();
      expect(c.state.tasks.pausing).not.toContain(rid);
      await c.requestPause(rid);
      gates[0]();
      await c.session.idle();
      expect(c.session.snapshot.running).toBe(false);
      expect(c.session.snapshot.pauseRequested).toBeFalsy();
    } finally {
      c.session.stop();
      for (const release of gates) release();
      c.dispose();
    }
  });

  it("applies remote controls and steers for its own run, preserving a racing record and ignoring duplicate presses", async () => {
    const { c, kv, mini } = await make();
    const gates: Array<() => void> = [];
    const requests: unknown[] = [];
    mini.capStream = async function* (_cap, _op, arg) {
      requests.push(arg);
      await new Promise<void>((resolve) => gates.push(resolve));
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    };
    try {
      await c.send("open a turn");
      await vi.waitFor(() => expect(gates).toHaveLength(1));
      const rid = requireRunId(c.session.snapshot.runId);
      const key = K.ctl(rid);
      const press = { id: "phone-1", text: "Make the answer shorter." };
      const foreign = { cmd: "steer", steers: [{ id: "other", text: "Other task" }] };
      kv.set(K.ctl("other-run"), foreign);
      kv.set(key, { cmd: "pause", at: 1, steers: [press] });
      const cap = mini.cap;
      let racing = true;
      mini.cap = (kind, op, arg) => {
        if (racing && op === "compareExchange" && arg.key === key) {
          racing = false;
          kv.set(key, { cmd: "resume", at: 2, steers: [press] });
        }
        return cap(kind, op, arg);
      };
      await c.sync_forTest();
      expect(c.session.snapshot.pauseRequested).toBeFalsy();
      expect(kv.get(key)).toMatchObject({ cmd: "resume", steers: [press] });
      await c.sync_forTest();
      expect(kv.get(key)).toBeUndefined();
      expect(kv.get(K.ctl("other-run"))).toEqual(foreign);
      kv.set(key, { cmd: "steer", steers: [press] });
      await c.sync_forTest();
      gates[0]();
      await vi.waitFor(() => expect(gates).toHaveLength(2));
      expect(JSON.stringify(requests[1]).split(press.text)).toHaveLength(2);
      expect(JSON.stringify(requests[1])).not.toContain("Other task");
      gates[1]();
      await c.session.idle();
    } finally {
      c.session.stop();
      for (const release of gates) release();
      c.dispose();
    }
  });

  it.each(["scope changed during claim", "unknown claim result"])("does not deliver the steer if the %s", async (event) => {
    const { c, kv, mini } = await make();
    const gates: Array<() => void> = [];
    const requests: unknown[] = [];
    mini.capStream = async function* (_cap, _op, arg) {
      requests.push(arg);
      await new Promise<void>((resolve) => gates.push(resolve));
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    };
    try {
      await c.send("original turn");
      await vi.waitFor(() => expect(gates).toHaveLength(1));
      const key = K.ctl(requireRunId(c.session.snapshot.runId));
      kv.set(key, { cmd: "steer", text: "Must not reach this turn", id: "phone-denied" });
      const cap = mini.cap;
      let claimed = false;
      mini.cap = async (kind, op, arg) => {
        const result = await cap(kind, op, arg);
        if (op !== "compareExchange" || arg.key !== key) return result;
        expect(arg.expectedWorkspace).toBe("local:w");
        claimed = true;
        if (event === "scope changed during claim") mini.context.workspace = "local:other";
        else return {}; // The record is absent, but ambiguous transport must not treat that as ownership.
        return result;
      };
      await c.sync_forTest();
      expect(claimed).toBe(true);
      gates[0]();
      await c.session.idle();
      expect(requests).toHaveLength(1);
      expect(JSON.stringify(requests[0])).not.toContain("Must not reach this turn");
    } finally {
      c.session.stop();
      for (const release of gates) release();
      c.dispose();
    }
  });

  it("keeps old-host pure controls without erasing a record, and does not claim mixed commands for steering", async () => {
    const { c, kv, mini } = await make();
    const gates: Array<() => void> = [];
    mini.capStream = async function* () {
      await new Promise<void>((resolve) => gates.push(resolve));
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    };
    try {
      await c.send("keep running");
      await vi.waitFor(() => expect(gates).toHaveLength(1));
      const key = K.ctl(requireRunId(c.session.snapshot.runId));
      const cap = mini.cap;
      mini.cap = (kind, op, arg) => op === "compareExchange" && arg.key === key ?
        Promise.reject(Object.assign(new Error("unknown operation compareExchange"), { code: "not_found" })) : cap(kind, op, arg);
      const pause = vi.spyOn(c.session, "pause");
      const cmd = { cmd: "pause", at: 1 };
      kv.set(key, cmd);
      await c.sync_forTest();
      await c.sync_forTest();
      expect(pause).toHaveBeenCalledTimes(1);
      expect(kv.get(key)).toEqual(cmd);
      const mixed = { cmd: "resume", at: 2, steers: [{ id: "phone-v", text: "New words" }] };
      kv.set(key, mixed);
      await c.sync_forTest();
      expect(c.session.snapshot.pauseRequested).toBe(true);
      expect(kv.get(key)).toEqual(mixed);
    } finally {
      c.session.stop();
      for (const release of gates) release();
      c.dispose();
    }
  });

  it("can claim a fresh run in a new workspace without steering the old workspace's still-running session", async () => {
    const { c, kv, mini, emit } = await make();
    const gates: Array<() => void> = [];
    const requests: unknown[] = [];
    mini.capStream = async function* (_cap, _op, arg) {
      requests.push(arg);
      await new Promise<void>((resolve) => gates.push(resolve));
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    };
    let old: typeof c.session | undefined;
    try {
      await c.send("Run A");
      await vi.waitFor(() => expect(gates).toHaveLength(1));
      old = c.session;
      const oldKey = K.ctl(requireRunId(old.snapshot.runId));
      mini.context.workspace = "local:other";
      emit("context", { context: mini.context });
      const switched = (c as unknown as { workspaceSwitch?: Promise<void> }).workspaceSwitch;
      expect(switched).toBeDefined();
      await switched;
      // The mock uses one Map for every workspace and can restore a previous selection.
      // Explicitly open a new chat in B as a person does.
      c.newChat();
      expect(c.session).not.toBe(old);
      await c.send("Run B");
      await vi.waitFor(() => expect(gates).toHaveLength(2));
      const current = c.session;
      const newKey = K.ctl(requireRunId(current.snapshot.runId));
      const mismatched = { cmd: "steer", text: "Old scope only", id: "for-a" };
      kv.set(oldKey, mismatched);
      kv.set(newKey, { cmd: "steer", text: "New scope only", id: "for-b" });
      const cap = mini.cap;
      const claimed: Array<[string, string]> = [];
      mini.cap = async (kind, op, arg) => {
        if (op === "compareExchange" && (arg.key === oldKey || arg.key === newKey)) claimed.push([arg.key, arg.expectedWorkspace]);
        return cap(kind, op, arg);
      };
      await c.sync_forTest();
      expect(claimed).toEqual([[newKey, "local:other"]]);
      expect(kv.get(oldKey)).toEqual(mismatched);
      gates[1]();
      await vi.waitFor(() => expect(gates).toHaveLength(3));
      expect(JSON.stringify(requests[2])).toContain("New scope only");
      expect(JSON.stringify(requests[2])).not.toContain("Old scope only");
      gates[2]();
      await current.idle();
      old.stop();
      gates[0]();
      await old.idle();
    } finally {
      old?.stop();
      c.session.stop();
      for (const release of gates) release();
      c.dispose();
    }
  });

  it("does not relabel a run with the new workspace when admission was still waiting for its run ID", async () => {
    const { c, kv, mini, emit } = await make();
    await c.send("Bind this chat to workspace A");
    const old = c.session;
    await old.idle();
    const gates: Array<() => void> = [];
    const requests: unknown[] = [];
    mini.capStream = async function* (_cap, _op, arg) {
      requests.push(arg);
      await new Promise<void>((resolve) => gates.push(resolve));
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    };
    let release: (ok: boolean) => void = () => {};
    try {
      old.send("Delay this turn before it gets a run id", undefined, "queue", {
        admit: () => new Promise<boolean>((resolve) => { release = resolve; }),
      });
      await vi.waitFor(() => {
        expect(old.snapshot.running).toBe(true);
        expect(old.snapshot.runId).toBeUndefined();
      });
      mini.context.workspace = "local:other";
      emit("context", { context: mini.context });
      await (c as unknown as { workspaceSwitch?: Promise<void> }).workspaceSwitch;
      release(true);
      await vi.waitFor(() => expect(gates).toHaveLength(1));
      const mailbox = K.ctl(requireRunId(old.snapshot.runId));
      const press = { cmd: "steer", id: "phone-late-scope", text: "Must not reach a run admitted across workspaces" };
      kv.set(mailbox, press);
      await c.sync_forTest();
      expect(kv.get(mailbox)).toEqual(press);
      gates[0]();
      await old.idle();
      expect(requests).toHaveLength(1);
      expect(JSON.stringify(requests[0])).not.toContain(press.text);
    } finally {
      release(false);
      old.stop();
      for (const open of gates) open();
      c.dispose();
    }
  });

  it("pause, resume and stop of a run owned by another view go through flags that view polls", async () => {
    const { c, kv } = await make();
    await c.requestPause("run_x");
    expect(kv.get(K.ctl("run_x"))).toMatchObject({ cmd: "pause" });
    await c.requestResume("run_x");
    expect(kv.get(K.ctl("run_x"))).toMatchObject({ cmd: "resume" });
    await c.requestStop("run_x");
    expect(kv.get(K.stop("run_x"))).toBeTruthy();
    c.dispose();
  });
});
