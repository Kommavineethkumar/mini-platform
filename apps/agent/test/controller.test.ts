// Hand-offs into the Agent composer: Browser (B4), Terminal (SA8), the palette. Real Controller and session, stub Mini.
import { describe, expect, it } from "vitest";
import { parseLaunch } from "../src/core/launch";
import type { CompleteRequest } from "../src/core/types";
import { Controller } from "../src/ui/controller";

function stub(opts: { models?: boolean } = {}) {
  const kv = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: any) => void>>();
  const requests: CompleteRequest[] = [];
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on(ev: string, cb: (v: any) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => listeners.get(ev)!.delete(cb);
    },
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => (opts.models === false ? [] : [{ id: "m1", provider: "p", default: true }]) },
    cap: async (c: string, op: string, arg?: any) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const old = kv.get(arg.key);
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* (_c: string, _op: string, req: CompleteRequest) {
      requests.push(structuredClone(req));
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  const emit = (ev: string, v: unknown) => listeners.get(ev)?.forEach((cb) => cb(v));
  return { mini, requests, emit };
}

async function make(opts?: { models?: boolean }) {
  const s = stub(opts);
  const c = new Controller(s.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
  await c.load({ openLast: false });
  return { c, ...s, done: async () => { await c.session.idle(); c.dispose(); } };
}

const lastUser = (r: CompleteRequest) => {
  const m = r.messages[r.messages.length - 1];
  return typeof m.content === "string" ? m.content : JSON.stringify(m.content);
};

describe("Browser hand-off (B4)", () => {
  it.each(["page", "intent"])("prefills the prompt and sends both page URL and text from %s context", async (delivery) => {
    const { c, requests, done } = await make();
    const page = { url: "https://a.example/post", title: "Calm", text: "The body of the article." };
    c.applyLaunch(parseLaunch(delivery === "page" ? { prompt: 'Summarise "Calm"', page } : { intent: "ask.agent", data: { prompt: 'Summarise "Calm"', attachments: [{ kind: "page", ...page }] } }));
    expect(c.state.prefill?.text).toBe('Summarise "Calm"');
    expect(c.state.attachments).toHaveLength(1);
    expect(c.state.attachments[0]).toMatchObject({ kind: "page", label: "Calm" });
    expect(requests).toHaveLength(0);

    c.send(c.state.prefill!.text);
    await c.session.idle();
    expect(requests).toHaveLength(1);
    const sent = lastUser(requests[0]);
    expect(sent).toContain('Summarise "Calm"');
    expect(sent).toContain('<context kind="page" label="Calm">');
    expect(sent).toContain("URL: https://a.example/post");
    expect(sent).toContain("The body of the article.");
    expect(c.state.attachments).toHaveLength(0); // consumed by the send
    await done();
  });
});

describe("Terminal hand-off (SA8)", () => {
  it("shows terminal output as a chip and includes it in the run context", async () => {
    const { c, requests, done } = await make();
    c.applyLaunch(parseLaunch({ prefill: "Why did this fail?", attachments: [{ kind: "terminal", label: "zsh", text: "$ make\nerror: missing x" }], source: "terminal" }));
    expect(c.state.attachments).toEqual([{ kind: "terminal", label: "zsh", text: "$ make\nerror: missing x" }]);
    expect(c.state.prefill?.text).toBe("Why did this fail?");
    c.send("Why did this fail?");
    await c.session.idle();
    expect(lastUser(requests[0])).toContain("error: missing x");
    const conv = c.state.conv ?? (await c.store.listConversations().then((l) => c.store.getConversation(l[0].id)));
    expect(conv?.items.find((i) => i.kind === "user")).toMatchObject({ attachments: [{ kind: "terminal", label: "zsh" }] });
    await done();
  });

  it("consumePrefill clears only the hand-off it was given, and a second hand-off replaces the first", async () => {
    const { c, done } = await make();
    c.applyLaunch(parseLaunch({ prefill: "one" }));
    const n1 = c.state.prefill!.n;
    c.applyLaunch(parseLaunch({ prefill: "two" }));
    expect(c.state.prefill).toMatchObject({ text: "two" });
    c.consumePrefill(n1);
    expect(c.state.prefill?.text).toBe("two");
    c.consumePrefill(c.state.prefill!.n);
    expect(c.state.prefill).toBeUndefined();
    await done();
  });

  it("re-asking about the same page replaces its chip", async () => {
    const { c, done } = await make();
    c.applyLaunch(parseLaunch({ prompt: "a", page: { url: "https://a.example/", title: "Same", text: "v1" } }));
    c.applyLaunch(parseLaunch({ prompt: "b", page: { url: "https://a.example/", title: "Same", text: "v2" } }));
    expect(c.state.attachments).toHaveLength(1);
    expect(c.state.attachments[0].text).toContain("v2");
    await done();
  });
});

describe("send on request", () => {
  it("send: true sends right away with the context and leaves the composer empty", async () => {
    const { c, requests, done } = await make();
    c.applyLaunch(parseLaunch({ prompt: "Summarise", send: true, page: { url: "https://a.example/", title: "T", text: "page text" } }));
    await c.session.idle();
    expect(requests).toHaveLength(1);
    expect(lastUser(requests[0])).toContain("page text");
    expect(c.state.prefill).toBeUndefined();
    await done();
  });

  it("with no model it keeps the prompt in the composer instead of losing it", async () => {
    const { c, requests, done } = await make({ models: false });
    c.applyLaunch(parseLaunch({ prompt: "Summarise", send: true, page: { url: "https://a.example/", title: "T", text: "x" } }));
    expect(requests).toHaveLength(0);
    expect(c.state.prefill?.text).toBe("Summarise");
    expect(c.state.attachments).toHaveLength(1);
    await done();
  });

  it("does nothing for an empty hand-off", async () => {
    const { c, done } = await make();
    c.applyLaunch(parseLaunch({}));
    expect(c.state.prefill).toBeUndefined();
    expect(c.state.attachments).toEqual([]);
    await done();
  });
});

describe("hand-offs to an open view", () => {
  it("palette.ask sends the text; view.params prefills", async () => {
    const { c, requests, emit, done } = await make();
    const off = c.watchHandoffs();
    emit("command", { name: "palette.ask", args: { text: "what is on my calendar?" } });
    await c.session.idle();
    expect(requests).toHaveLength(1);
    expect(lastUser(requests[0])).toContain("what is on my calendar?");

    emit("command", { name: "view.params", args: { params: { prefill: "Explain", attachments: [{ kind: "terminal", label: "zsh", text: "boom" }] } } });
    expect(c.state.prefill?.text).toBe("Explain");
    expect(c.state.attachments[0]).toMatchObject({ kind: "terminal", text: "boom" });

    emit("command", { name: "browser.read.v1", args: {} });
    expect(c.state.prefill?.text).toBe("Explain");
    off();
    emit("command", { name: "palette.ask", args: { text: "ignored" } });
    await c.session.idle();
    expect(requests).toHaveLength(1);
    await done();
  });
});


describe("named bots", () => {
  it.each(["send", "delete"])("serializes competing deletion and journal admission when %s is delayed", async (delayed) => {
    const { c, mini, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    const other = new Controller(mini as never, c.init);
    await other.load({ conversationId: id });
    const cap = mini.cap;
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg.key === `send-outbox:${id}` &&
          (Array.isArray(arg.replacement.value) ? "send" : "delete") === delayed) {
        entered(); await gate;
      }
      return cap(service, op, arg);
    }) as typeof mini.cap;
    c.applyLaunch(parseLaunch({ attachments: [{ kind: "terminal", label: "private", text: "secret" }] }));
    if (delayed === "send") {
      const send = c.send("preserve");
      await started;
      await other.remove(id);
      release();
      expect(await send).toBeUndefined();
      expect(await mini.kv.get(`conv:${id}`)).toBeUndefined();
      expect(await mini.kv.get(`send-outbox:${id}`)).toMatchObject({ deleted: true });
      expect(c.state.attachments[0].text).toBe("secret");
      expect(requests).toHaveLength(0);
    } else {
      const removal = other.remove(id);
      await started;
      await mini.kv.set(`conv-lock:${id}`, { id: "interrupted", at: 1 });
      expect(await c.send("preserve")).toBe(true);
      await c.session.idle();
      release();
      await expect(removal).rejects.toThrow("Resolve saved messages");
      expect(await mini.kv.get(`conv:${id}`)).toBeTruthy();
      c.dispose(); other.dispose();
      const restored = new Controller(mini as never, c.init);
      await restored.load({ conversationId: id });
      expect(restored.state.failedSend).toMatchObject({ text: "preserve", attachments: [{ text: "secret" }] });
      await restored.restoreFailedSend();
      expect(restored.state.prefill?.text).toBe("preserve");
      expect(requests).toHaveLength(0);
      restored.dispose();
    }
    c.dispose(); other.dispose();
  });

  it("fails closed if deletion admission storage fails", async () => {
    const { c, mini } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    const cap = mini.cap;
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg.key === `send-outbox:${id}`) throw new Error("disk failed");
      return cap(service, op, arg);
    }) as typeof mini.cap;
    await expect(c.remove(id)).rejects.toThrow("disk failed");
    expect(await mini.kv.get(`conv:${id}`)).toBeTruthy();
    expect(await mini.kv.get(`conv-lock:${id}`)).toBeUndefined();
    c.dispose();
  });
  it("recovers an unacknowledged deletion claim explicitly without replay", async () => {
    const { c, mini, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    const cap = mini.cap;
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg.key === `send-outbox:${id}`) {
        await cap(service, op, arg);
        throw new Error("lost response");
      }
      return cap(service, op, arg);
    }) as typeof mini.cap;
    await expect(c.remove(id)).rejects.toThrow("lost response");
    mini.cap = cap;
    const claim = await c.botDeletion(id);
    expect(claim).toBeTruthy();
    expect(await c.recoverBotDeletion(id, { deleted: true, id: "wrong" })).toBe(false);
    expect(await c.recoverBotDeletion(id, claim)).toBe(true);
    expect(await mini.kv.get(`conv:${id}`)).toBeTruthy();
    expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([]);
    expect(requests).toHaveLength(0);
    c.dispose();
  });
  it("does not create a bot on a host without atomic storage", async () => {
    const { c, mini, done } = await make();
    mini.cap = (async () => ({})) as typeof mini.cap;
    await expect(c.createBot("Scout")).rejects.toThrow("atomic storage");
    expect(c.state.convs.filter((x) => x.bot)).toHaveLength(0);
    await done();
  });
  it.each(["conflict", "storage error"])("keeps unsent text and attachment across reload on %s", async (failure) => {
    const { c, mini, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    if (failure === "conflict") await mini.kv.set(`conv-lock:${id}`, { id: "other", at: 1 });
    else {
      const cap = mini.cap;
      mini.cap = (async (service: string, op: string, arg?: any) => {
        if (service === "storage.kv" && op === "compareExchange" && arg.key === `conv-lock:${id}`) throw new Error("storage offline");
        return cap(service, op, arg);
      }) as typeof mini.cap;
    }
    c.applyLaunch(parseLaunch({ attachments: [{ kind: "terminal", label: "zsh", text: "private output" }] }));
    await c.send("keep this");
    await c.session.idle();
    expect(c.state.failedSend).toMatchObject({ text: "keep this", attachments: [{ text: "private output" }] });
    expect(requests).toHaveLength(0);
    c.dispose();
    const reloaded = new Controller(mini as never, c.init);
    await reloaded.load({ conversationId: id });
    expect(reloaded.state.failedSend).toMatchObject({ text: "keep this", attachments: [{ text: "private output" }] });
    expect(requests).toHaveLength(0);
    await reloaded.restoreFailedSend();
    expect(reloaded.state.prefill?.text).toBe("keep this");
    expect(reloaded.state.attachments[0].text).toBe("private output");
    await reloaded.send("another");
    expect(requests).toHaveLength(0);
    expect(reloaded.state.failedSend?.text).toBe("keep this");
    reloaded.dispose();
  });
  it("atomically keeps two concurrent failed sends and recovers each without replay", async () => {
    const { c, mini, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    const other = new Controller(mini as never, c.init);
    await other.load({ conversationId: id });
    await mini.kv.set(`conv-lock:${id}`, { id: "busy", at: 1 });
    c.applyLaunch(parseLaunch({ attachments: [{ kind: "terminal", label: "one", text: "secret-one" }] }));
    other.applyLaunch(parseLaunch({ attachments: [{ kind: "terminal", label: "two", text: "secret-two" }] }));
    await Promise.all([c.send("first"), other.send("second")]);
    await Promise.all([c.session.idle(), other.session.idle()]);
    expect(requests).toHaveLength(0);
    c.dispose(); other.dispose();
    const restored = new Controller(mini as never, c.init);
    await restored.load({ conversationId: id });
    await restored.discardFailedSend();
    expect(restored.state.error).toContain("active or interrupted");
    // The claim was never sealed: released only on the person's word that its holder stopped.
    await expect(restored.recoverBot(id, { id: "busy", at: 1 })).rejects.toMatchObject({ detail: { reason: "holder_unconfirmed" } });
    expect(await restored.recoverBot(id, { id: "busy", at: 1 }, { holderStopped: true })).toBe(true);
    const found = [];
    for (let n = 0; n < 2; n++) {
      found.push(restored.state.failedSend);
      await restored.discardFailedSend();
    }
    expect(found.map((q) => [q?.text, q?.attachments?.[0].text]).sort()).toEqual([["first", "secret-one"], ["second", "secret-two"]]);
    expect(requests).toHaveLength(0);
    restored.dispose();
  });
  it.each([false, true])("fails closed if journal write fails%s", async (afterCommit) => {
    const { c, mini, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    const cap = mini.cap;
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg.key === `send-outbox:${id}`) {
        if (afterCommit) await cap(service, op, arg);
        throw new Error("injected storage failure");
      }
      return cap(service, op, arg);
    }) as typeof mini.cap;
    c.applyLaunch(parseLaunch({ attachments: [{ kind: "terminal", label: "private", text: "secret" }] }));
    expect(await c.send("preserve me")).toBeUndefined();
    expect(c.state.attachments[0].text).toBe("secret");
    expect(requests).toHaveLength(0);
    mini.cap = cap;
    c.dispose();
    const restored = new Controller(mini as never, c.init);
    await restored.load({ conversationId: id });
    if (afterCommit) expect(restored.state.failedSend).toMatchObject({ text: "preserve me", attachments: [{ text: "secret" }] });
    else expect(restored.state.failedSend).toBeUndefined();
    expect(requests).toHaveLength(0);
    restored.dispose();
  });
  it("creates distinct persistent chats and continues them with the real agent loop", async () => {
    const { c, mini, requests, done } = await make();
    await expect(c.createBot("  ")).rejects.toThrow();
    await c.createBot("  Scout  ");
    const id = c.state.conv!.id;
    expect(c.state.conv).toMatchObject({ title: "Scout", titleSet: true, bot: true });
    await c.send("Hello Scout");
    await c.session.idle();
    await c.createBot("Scout");
    expect(c.state.conv!.id).not.toBe(id);
    expect(c.state.convs.filter((x) => x.bot)).toHaveLength(2);
    c.dispose();
    const restored = new Controller(mini as never, c.init);
    await restored.load({ conversationId: id });
    expect(restored.state.conv).toMatchObject({ id, title: "Scout", bot: true });
    expect(c.state.conv!.items).toHaveLength(0);
    expect(requests).toHaveLength(1);
    restored.dispose();
    await done();
  });
});


describe("team search in the composer", () => {
  it("sends the opt-in command through Controller and the actual session", async () => {
    const { c, mini, done } = await make();
    let calls = 0;
    mini.capStream = async function* () {
      calls++;
      yield { type: "text", text: "[10]" };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    };
    await c.send('team: explain how tides work');
    await c.session.idle();
    expect(calls).toBe(4);
    const runs = await c.store.listRuns();
    const run = await c.store.getRun(runs[0].id);
    expect(JSON.stringify(run?.segments)).toContain("answers are unverified; no winner was selected");
    expect(run?.tokens).toMatchObject({ inputTokens: 4, outputTokens: 4 });
    await done();
  });
});


describe("reviewed bot journal hazards", () => {
  it("refuses unjournaled external file deletion before changing bot data", async () => {
    const { c, mini } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    await expect(c.remove(id, { deleteFiles: true })).rejects.toThrow("files separately");
    expect(await mini.kv.get(`conv:${id}`)).toBeTruthy();
    expect(await mini.kv.get(`send-outbox:${id}`)).toBeUndefined();
    c.dispose();
  });
  it("does not dispatch even an unjournaled turn while deletion is pending", async () => {
    const { c, mini, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    await mini.kv.set(`send-outbox:${id}`, { deleted: true, id: "deletion", started: true });
    c.session.send("must not run");
    await c.session.idle();
    expect(requests).toHaveLength(0);
    expect(await mini.kv.get(`conv-lock:${id}`)).toBeUndefined();
    c.dispose();
  });
  it("does not dispatch an admitted message cleared before its run claim", async () => {
    const { c, mini, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    const other = new Controller(mini as never, c.init);
    await other.load({ conversationId: id });
    const cap = mini.cap;
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const started = new Promise<void>((r) => { entered = r; });
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg.key === `conv-lock:${id}` && arg.replacement.value?.id?.startsWith("run_")) {
        entered(); await gate;
      }
      return cap(service, op, arg);
    }) as typeof mini.cap;
    try {
      await c.send("not dispatched");
      await started;
      await other.open(id);
      expect(other.state.failedSend?.text).toBe("not dispatched");
      await other.discardFailedSend();
      expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([]);
      release();
      await c.session.idle();
      expect(requests).toHaveLength(0);
    } finally { release(); await c.session.idle(); c.dispose(); other.dispose(); }
  });

  it("refuses clear while dispatch holds the claim", async () => {
    const { c, mini, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const started = new Promise<void>((r) => { entered = r; });
    const original = mini.capStream;
    mini.capStream = async function* (...args) { entered(); await gate; yield* original(...args); };
    const other = new Controller(mini as never, c.init);
    try {
      await c.send("in flight"); await started;
      await other.load({ conversationId: id });
      await other.discardFailedSend();
      expect(other.state.error).toContain("active or interrupted");
      expect(await mini.kv.get(`send-outbox:${id}`)).toMatchObject([{ text: "in flight" }]);
    } finally { release(); await c.session.idle(); c.dispose(); other.dispose(); }
    expect(requests).toHaveLength(1);
  });

  it.each(["stop:child", "ctl:child", "run:child", "run:parent", "memory-index", "memory-read", "draft", "conv", "conv-after", "runs", "conversations"])("retries deletion after %s storage failure", async (failure) => {
    const { c, mini } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    await mini.kv.set("runs", [{ id: "parent", conversationId: id }]);
    await mini.kv.set("run:parent", { id: "parent", steps: [{ subRunId: "child" }] });
    await mini.kv.set("run:child", { id: "child", steps: [] });
    const del = mini.kv.delete, get = mini.kv.get, cap = mini.cap;
    const key = failure === "memory-index" ? `mem2.c.${id}.x` : failure === "draft" ? `draft:${id}` : failure.startsWith("conv") && failure !== "conversations" ? `conv:${id}` : failure;
    mini.kv.delete = async (k) => { if (k === key) { if (failure === "conv-after") await del(k); throw new Error("injected"); } return del(k); };
    mini.kv.get = async (k) => { if (failure === "memory-read" && k === "mem2.ws") throw new Error("injected"); return get(k); };
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if ((failure === "runs" || failure === "conversations") && service === "storage.kv" && op === "compareExchange" && arg.key === key) throw new Error("injected");
      return cap(service, op, arg);
    }) as typeof mini.cap;
    await expect(c.remove(id)).rejects.toThrow("injected");
    expect(await mini.kv.get(`send-outbox:${id}`)).toMatchObject({ deleted: true, started: true });
    expect((await mini.kv.get("conversations") as any[]).some((item) => item.id === id)).toBe(true);
    if (failure.includes("child")) expect(await mini.kv.get("run:parent")).toBeTruthy();
    mini.kv.delete = del; mini.kv.get = get; mini.cap = cap;
    await c.remove(id);
    expect(await mini.kv.get("run:parent")).toBeUndefined();
    expect(await mini.kv.get("run:child")).toBeUndefined();
    expect(await mini.kv.get(`conv:${id}`)).toBeUndefined();
    expect((await mini.kv.get("conversations") as any[]).some((item) => item.id === id)).toBe(false);
    c.dispose();
  });

  it("refuses to remove a queued bot message and retains its durable copy", async () => {
    const { c, mini } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let entered!: () => void;
    const started = new Promise<void>((r) => { entered = r; });
    const original = mini.capStream;
    mini.capStream = async function* (...args) { entered(); await gate; yield* original(...args); };
    await c.send("first"); await started;
    await c.send("queued");
    const q = c.state.session.queue[0];
    expect(q).toBeTruthy();
    try {
      await c.removeQueued(q.id);
      expect(c.state.error).toContain("cannot be removed");
      expect(c.state.session.queue.some((item) => item.id === q.id)).toBe(true);
      expect((await mini.kv.get(`send-outbox:${id}`) as any[]).some((item) => item.id === q.id)).toBe(true);
    } finally {
      release(); await c.session.idle(); c.dispose();
    }
  });

  it("does not clear a saved copy while another view owns the bot", async () => {
    const { c, mini } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    await mini.kv.set(`send-outbox:${id}`, [{ id: "out_live", text: "in flight" }]);
    await mini.kv.set(`conv-lock:${id}`, { id: "run_live", at: 1 });
    const other = new Controller(mini as never, c.init);
    await other.load({ conversationId: id });
    await other.discardFailedSend();
    expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([{ id: "out_live", text: "in flight" }]);
    c.dispose(); other.dispose();
  });

  it("keeps the bot accessible when deleting a run fails", async () => {
    const { c, mini } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    await mini.kv.set("runs", [{ id: "r1", conversationId: id }]);
    await mini.kv.set("run:r1", { id: "r1", steps: [] });
    const del = mini.kv.delete;
    mini.kv.delete = async (key) => { if (key === "run:r1") throw new Error("storage error"); return del(key); };
    await expect(c.remove(id)).rejects.toThrow("storage error");
    expect(await mini.kv.get(`conv:${id}`)).toBeTruthy();
    expect((await mini.kv.get("conversations") as any[]).some((item) => item.id === id)).toBe(true);
    expect(await c.recoverBotDeletion(id, await c.botDeletion(id))).toBe(false);
    mini.kv.delete = del;
    await c.remove(id);
    expect(await mini.kv.get(`run:r1`)).toBeUndefined();
    expect(await mini.kv.get(`conv:${id}`)).toBeUndefined();
    expect(await mini.kv.get(`send-outbox:${id}`)).toMatchObject({ deleted: true, started: true });
    c.dispose();
  });
});
