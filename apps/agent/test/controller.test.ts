// Hand-offs into the Agent composer: Browser (B4), Terminal (SA8), the palette. Real Controller and session, stub Mini.
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import { request as httpRequest } from "node:http";
import { capturePlaybook, projectPlaybookMethod, publishPlaybook } from "../src/core/playbooks";
import { K, MemoryKv } from "../src/core/store";
import { AUTHOR_SECRET_TRANSCRIPT, PROJECT, TEAM_BRIEF_A, TEAM_BRIEF_B, authorRun, captureOptions } from "./playbookFixtures";
import { parseLaunch } from "../src/core/launch";
import { resolveRules } from "../src/core/work";
import type { CompleteRequest } from "../src/core/types";
import { AgentSession } from "../src/core/loop";
import { Controller } from "../src/ui/controller";
import { LEASE_MS, UNSENT_KEY, UnsentStore, type UnsentContent } from "../src/ui/unsent";

function stub(opts: { models?: boolean } = {}, kv = new Map<string, unknown>()) {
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
  /** How many listeners the view has on a host event now. */
  const heard = (ev: string) => listeners.get(ev)?.size ?? 0;
  return { mini, requests, emit, heard, data: kv };
}

/** A view that has not loaded its chats yet. */
function fresh(opts?: { models?: boolean }, data?: Map<string, unknown>) {
  const s = stub(opts,data);
  const c = new Controller(s.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
  return { c, ...s };
}

async function make(opts?: { models?: boolean }) {
  const { c, ...s } = fresh(opts);
  await c.load({ openLast: false });
  return { c, ...s, done: async () => { await c.session.idle(); c.dispose(); } };
}

/** Wait until `n` model requests went out (sends made without awaiting them reserve in storage first). */
const dispatched = async (requests: unknown[], n: number) => {
  for (let i = 0; i < 200 && requests.length < n; i++) await new Promise((r) => setTimeout(r, 5));
};

const lastUser = (r: CompleteRequest) => {
  const m = r.messages[r.messages.length - 1];
  return typeof m.content === "string" ? m.content : JSON.stringify(m.content);
};

describe("P3815 interrupted recovery banner", () => {
  const chat = (id: string) => ({ id, title: id, createdAt: 1, updatedAt: 1, history: [], items: [] });
  const runId = "run_fixture_interrupted";
  const oldFailure = "Original recovery storage was unavailable.";
  const newBanner = "The current chat’s own banner.";
  const pendingRead = () => {
    let reject!: (error: Error) => void;
    const reading = new Promise<never>((_, failure) => { reject = failure; });
    return { reading, reject: () => reject(new Error(oldFailure)) };
  };

  it.each([
    ["resume", "new chat"],
    ["discard", "new chat"],
    ["resume", "leave and return"],
    ["discard", "new project"],
    ["resume", "same visit"],
    ["discard", "same visit"],
  ] as const)("keeps failure for %s in its originating visit (%s)", async (choice, visit) => {
    const m = await make();
    const { reading, reject } = pendingRead();
    const original = chat("conv_original"), next = chat("conv_next");
    try {
      await m.c.store.saveConversation(original);
      await m.c.store.saveConversation(next);
      expect(await m.c.open(original.id)).toBe(true);
      const read = vi.spyOn(m.c.store, "getRun").mockReturnValueOnce(reading).mockResolvedValue(undefined);
      const cas = vi.spyOn(m.mini, "cap");
      const recovering = choice === "resume" ? m.c.resumeInterrupted(runId) : m.c.discardInterrupted(runId);
      expect(read).toHaveBeenCalledExactlyOnceWith(runId);
      if (visit === "new chat" || visit === "leave and return") {
        expect(await m.c.open(next.id)).toBe(true);
        if (visit === "leave and return") expect(await m.c.open(original.id)).toBe(true);
      } else if (visit === "new project") {
        Object.assign(m.mini.context, { project: "replacement" });
      }
      m.c.set({ error: newBanner });
      reject();
      expect(await recovering).toBe("unconfirmed");
      expect(m.c.state.error, "an older recovery must not overwrite a replacement visit’s banner")
        .toBe(visit === "same visit" ? oldFailure : newBanner);
      expect(m.c.state.conv?.id).toBe(visit === "new chat" ? next.id : original.id);
      expect(read.mock.calls).toEqual(choice === "resume" ? [[runId], [runId]] : [[runId]]);
      expect(cas.mock.calls.some(([cap, operation, input]) =>
        cap === "storage.kv" && operation === "compareExchange" && input.key === `run:${runId}`)).toBe(false);
      expect(m.requests).toHaveLength(0);
    } finally { reject(); await m.done(); }
  });

  it("still explains a deliberate /resume failure in the original chat", async () => {
    const m = await make();
    try {
      const original = chat("conv_slash");
      await m.c.store.saveConversation(original);
      expect(await m.c.open(original.id)).toBe(true);
      const read = vi.spyOn(m.c.store, "getRun").mockRejectedValueOnce(new Error(oldFailure)).mockResolvedValue(undefined);
      const resume = vi.spyOn(m.c, "resumeInterrupted");
      expect(await m.c.send(`/resume ${runId}`)).toBe(true);
      expect(resume).toHaveBeenCalledExactlyOnceWith(runId);
      expect(await resume.mock.results[0]?.value).toBe("unconfirmed");
      expect(m.c.state.error).toBe(oldFailure);
      expect(read.mock.calls).toEqual([[runId], [runId]]);
      expect(m.requests).toHaveLength(0);
    } finally { await m.done(); }
  });
});

describe("P3788 ordinary saved failed copy", () => {
  const chat = { id: "conv_failed_copy", title: "Saved failed message", createdAt: 1, updatedAt: 1, history: [], items: [] };
  const key = `failed-send:${chat.id}`;
  const first = { id: "q1", text: "the same words", queuedAt: 10 };

  async function saved() {
    const m = await make();
    await m.c.store.saveConversation(chat);
    await m.mini.kv.set(key, first);
    expect(await m.c.open(chat.id)).toBe(true);
    expect(m.c.state.failedSend).toEqual(first);
    return m;
  }

  it("keeps a different saved record with the same wording until a new deliberate clear", async () => {
    const m = await saved();
    const clear = vi.spyOn(m.c.session, "clearFailure");
    const del = vi.spyOn(m.mini.kv, "delete");
    const cap = vi.spyOn(m.mini, "cap");
    try {
      const newer = { ...first, id: "q2", queuedAt: 20 };
      await m.mini.kv.set(key, newer);
      await m.c.discardFailedSend();
      expect(await m.mini.kv.get(key), "keep the newer exact saved copy").toEqual(newer);
      expect(m.c.state.failedSend).toEqual(newer);
      expect(m.c.state.error).toBe("That saved copy changed. Review the current copy before clearing it.");
      expect(clear).not.toHaveBeenCalled();
      expect(cap).toHaveBeenCalledWith("storage.kv", "compareExchange", {
        key, expected: { present: true, value: first }, replacement: { present: false }, expectedWorkspace: "local:w",
      });
      await m.c.discardFailedSend();
      expect(await m.mini.kv.get(key)).toBeUndefined();
      expect(m.c.state.failedSend).toBeUndefined();
      expect(m.c.state.error).toBeUndefined();
      expect(clear).toHaveBeenCalledTimes(1);
      expect(del).not.toHaveBeenCalledWith(key, expect.anything());
      expect(m.requests).toHaveLength(0);
    } finally { await m.done(); }
  });

  it("compares the whole copy even when a different pane reuses the queue ID and words during Clear", async () => {
    const m = await saved();
    const clear = vi.spyOn(m.c.session, "clearFailure");
    const cap = m.mini.cap, del = m.mini.kv.delete;
    let entered!: () => void, release!: () => void;
    const reached = new Promise<void>((resolve) => { entered = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(m.mini, "cap").mockImplementation(async (service, operation, args) => {
      if (service === "storage.kv" && operation === "compareExchange" && args.key === key) { entered(); await held; }
      return cap(service, operation, args);
    });
    vi.spyOn(m.mini.kv, "delete").mockImplementation(async (k) => {
      if (k === key) { entered(); await held; }
      await del(k);
    });
    try {
      const discarding = m.c.discardFailedSend();
      await reached;
      const newer = { ...first, queuedAt: 20 };
      await m.mini.kv.set(key, newer);
      release();
      await discarding;
      expect(await m.mini.kv.get(key), "keep the different record that reuses ID and text").toEqual(newer);
      expect(m.c.state.failedSend).toEqual(newer);
      expect(clear).not.toHaveBeenCalled();
      expect(m.requests).toHaveLength(0);
    } finally { release(); await m.done(); }
  });

  it("does not fall back to deleting when the Host cannot confirm atomic storage", async () => {
    const m = await saved();
    const clear = vi.spyOn(m.c.session, "clearFailure");
    const cap = m.mini.cap;
    vi.spyOn(m.mini, "cap").mockImplementation(async (service, operation, args) => {
      if (service === "storage.kv" && operation === "compareExchange" && args.key === key) return {};
      return cap(service, operation, args);
    });
    try {
      await m.c.discardFailedSend();
      expect(await m.mini.kv.get(key), "keep the reviewed copy on unsupported storage").toEqual(first);
      expect(m.c.state.failedSend).toEqual(first);
      expect(m.c.state.error).toBe("Could not confirm the clear. Reopen the chat to check the saved copy.");
      expect(clear).not.toHaveBeenCalled();
      expect(m.requests).toHaveLength(0);
    } finally { await m.done(); }
  });
});

describe("P83 pinned shared launch", () => {
  it("launches the fresh pinned revision with the teammate's data and leaves a durable receipt, but not after retirement", async () => {
    const m = await make();
    try {
      const projectId = process.env.MINI_P83_PROJECT ?? PROJECT;
      const publisherId = process.env.MINI_P83_AUTHOR_ID ?? "fixture_publisher";
      const base = `projects/${projectId}/playbooks`;
      const source = capturePlaybook(authorRun({ steps: [] }), { ...captureOptions(), title: "Compare shared launch fixture" });
      const rev = await publishPlaybook(new MemoryKv(), source, { projectId, role: "member" });
      const payload = projectPlaybookMethod(rev);
      const path = `${base}/${publisherId}/${payload.playbookId}/${payload.revision}`;
      const live = !!process.env.MINI_P83_PORTAL_BASE;
      const remote = (method: string, path: string, token: string, body?: unknown) => new Promise<unknown>((resolve, reject) => {
        const url = new URL(`/portal/v1/${path}`, process.env.MINI_P83_PORTAL_BASE);
        if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") { reject(new Error("Not a loopback fixture")); return; }
        const req = httpRequest(url, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } }, (response) => {
          let text = "";
          response.on("data", (v) => { text += String(v); });
          response.on("end", () => {
            if ((response.statusCode ?? 500) >= 400) reject(new Error(`Fixture Portal returned ${response.statusCode}`));
            else { try { resolve(JSON.parse(text)); } catch (e) { reject(e); } }
          });
        });
        req.on("error", reject);
        req.setTimeout(5000, () => req.destroy(new Error("Fixture Portal timed out")));
        req.end(body === undefined ? undefined : JSON.stringify(body));
      });
      const author = process.env.MINI_P83_AUTHOR_TOKEN ?? "";
      const teammate = process.env.MINI_P83_TEAMMATE_TOKEN ?? "";
      if (live) await remote("POST", base, author, payload);
      let retired = false;
      const entry = { projectId, publisherId, playbookId: payload.playbookId, revision: payload.revision,
        title: payload.method.title, methodHash: payload.methodHash };
      const request = vi.fn(async (_account: string, method: string, route: string) => {
        if (live) return remote(method, route, teammate);
        expect(method).toBe("GET"); expect(route).toBe(path);
        return { playbook: { ...entry, publishedAt: rev.publishedAt, retiredAt: retired ? 42 : null, ...(!retired ? { method: payload.method } : {}) } };
      });
      Object.assign(m.mini, { portal: { request }, collab: { scope: () => ({
        kind: "project", projectId, key: "project:fixture", account: "fixture-account", label: { project: "Fixture project" },
        self: { id: process.env.MINI_P83_TEAMMATE_ID ?? "fixture_teammate" }, role: "member",
      }) } });
      const playbooks = await m.c.loadPlaybooks();
      const target = playbooks.portalTarget(false);
      if (!target) throw new Error("Missing project target");
      const inputs = { brief_a: TEAM_BRIEF_A, brief_b: TEAM_BRIEF_B };
      const selection = { entry, target };
      const prepared = await playbooks.checkPortalRun(target, entry, inputs);
      if (!prepared.ok) throw new Error(JSON.stringify(prepared.problems));
      expect(m.requests).toHaveLength(0);
      const checked = await playbooks.verifyPortalLaunch(selection, prepared.run, inputs);
      if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
      const chat = await m.c.startPlaybook(checked.run, selection);
      await m.c.session.idle();
      expect(chat).toMatch(/^conv_/);
      expect(m.requests).toHaveLength(1);
      const prompt = JSON.stringify(m.requests[0]?.messages);
      expect(prompt).toContain(TEAM_BRIEF_A.body);
      expect(prompt).toContain(TEAM_BRIEF_B.body);
      expect(prompt).not.toContain(AUTHOR_SECRET_TRANSCRIPT);
      const latest = (await m.c.store.listRuns())[0];
      expect(latest).toBeDefined();
      const receipt = latest ? await m.c.store.getRun(latest.id) : undefined;
      expect(receipt?.playbook).toMatchObject({ projectId, portalPublisherId: publisherId, id: entry.playbookId, hash: entry.methodHash, revision: 1 });
      expect(receipt?.grantsUsed).toEqual([]);
      if (live) await remote("DELETE", path, author); else retired = true;
      // A launch the Portal no longer allows is refused before anything is written: no chat, no run, no request.
      const chats = (await m.c.store.listConversations()).length;
      const runs = (await m.c.store.listRuns()).length;
      await expect(m.c.startPlaybook(checked.run, selection)).rejects.toThrow(/retired/i);
      expect(m.requests).toHaveLength(1);
      expect(await m.c.store.listConversations()).toHaveLength(chats);
      expect(await m.c.store.listRuns()).toHaveLength(runs);
    } finally { await m.done(); }
  });
});

describe("P42 playbook launch navigation", () => {
  it.each([false, true])("does not send a playbook if its project changes during preparation (returns = %s)", async returns => {
    const m = await make();
    try {
      let projectId = PROJECT;
      const observers = new Set<() => void>();
      Object.assign(m.mini, { collab: {
        scope: () => ({ kind: "project", key: `fixture:${projectId}`, account: "fixture", projectId,
          self: { id: "fixture-author" }, role: "member", label: { project: "Fixture" } }),
        onScope: (listener: () => void) => { observers.add(listener); return () => observers.delete(listener); },
      } });
      const rev = await publishPlaybook(new MemoryKv(), capturePlaybook(authorRun({ steps: [] }), captureOptions()),
        { projectId, role: "member" });
      const prepared = (await m.c.loadPlaybooks()).prepare(rev, { brief_a: TEAM_BRIEF_A, brief_b: TEAM_BRIEF_B });
      if (!prepared.ok) throw new Error(JSON.stringify(prepared.problems));
      const set = m.mini.kv.set;
      let entered!: () => void, release!: () => void;
      const saving = new Promise<void>(resolve => { entered = resolve; });
      const held = new Promise<void>(resolve => { release = resolve; });
      const guard = vi.spyOn(m.mini.kv, "set").mockImplementation(async (key, value) => {
        if (value === prepared.run) { entered(); await held; }
        await set(key, value);
      });
      const launch = m.c.startPlaybook(prepared.run).then(id => ({ id }), (error: unknown) => ({ error }));
      await saving;
      projectId = "another-project"; for (const listener of observers) listener();
      if (returns) { projectId = PROJECT; for (const listener of observers) listener(); }
      release();
      const result = await launch;
      await m.c.session.idle();
      guard.mockRestore();
      expect(m.c.state.conv).toBeUndefined();
      expect(m.requests).toHaveLength(0);
      expect(await m.c.store.listConversations()).toHaveLength(0);
      expect([...m.data.values()]).not.toContainEqual(prepared.run);
      expect(result).toMatchObject({ error: expect.objectContaining({ message: expect.stringMatching(/project changed/i) }) });
      expect(observers.size).toBe(0);
    } finally { await m.done(); }
  });

  it("keeps the chat chosen during a delayed preparation save and sends nothing", async () => {
    const m = await make();
    try {
      const original = { id: "conv_original", title: "Other chat", createdAt: 1, updatedAt: 1, history: [], items: [] };
      await m.c.store.saveConversation(original);
      const rev = await publishPlaybook(new MemoryKv(), capturePlaybook(authorRun({ steps: [] }), captureOptions()),
        { projectId: PROJECT, role: "member" });
      const prepared = (await m.c.loadPlaybooks()).prepare(rev, { brief_a: TEAM_BRIEF_A, brief_b: TEAM_BRIEF_B });
      if (!prepared.ok) throw new Error(JSON.stringify(prepared.problems));
      const set = m.mini.kv.set;
      let entered!: () => void, release!: () => void;
      const writing = new Promise<void>((resolve) => { entered = resolve; });
      const delay = new Promise<void>((resolve) => { release = resolve; });
      const hold = vi.spyOn(m.mini.kv, "set").mockImplementation(async (key, value) => {
        if (value === prepared.run) { entered(); await delay; }
        await set(key, value);
      });
      const launch = m.c.startPlaybook(prepared.run).then((id) => ({ id }), (error: unknown) => ({ error }));
      await writing;
      try { expect(await m.c.open(original.id)).toBe(true); }
      finally { release(); }
      const result = await launch;
      await m.c.session.idle();
      hold.mockRestore();
      expect(m.c.state.conv?.id).toBe(original.id);
      expect(m.requests).toHaveLength(0);
      expect(await m.c.store.listConversations()).toHaveLength(1);
      expect([...m.data.values()]).not.toContainEqual(prepared.run);
      expect(result).toMatchObject({ error: expect.objectContaining({ message: expect.stringMatching(/chat changed/i) }) });
      // Intentionally starting the same checked playbook now must still work.
      const chat = await m.c.startPlaybook(prepared.run);
      await m.c.session.idle();
      expect(m.c.state.conv?.id).toBe(chat);
      expect(m.requests).toHaveLength(1);
    } finally { await m.done(); }
  });
});

describe("playbook and change set actions load on first use", () => {
  afterEach(() => { vi.doUnmock("../src/ui/controllerPlaybooks"); vi.doUnmock("../src/ui/changeSetActions"); });

  const sharedRun = async (): Promise<Parameters<Controller["startPlaybook"]>[0]> => {
    const rev = await publishPlaybook(new MemoryKv(), capturePlaybook(authorRun({ steps: [] }), { ...captureOptions(), title: "Lazy fixture" }), { projectId: PROJECT, role: "member" });
    return { playbook: { ...rev, portalPublisherId: "fixture_publisher" }, prompt: "Go", ask: false, mode: "ask" } as never;
  };

  it("gives every caller one instance from one load", async () => {
    const m = await make();
    try {
      const first = m.c.loadPlaybooks();
      const second = m.c.loadPlaybooks();
      expect(second).toBe(first);
      const playbooks = await first;
      expect(await second).toBe(playbooks);
      expect(await m.c.loadPlaybooks()).toBe(playbooks);
    } finally { await m.done(); }
  });

  it("asks again after a load that failed, and the failure reaches every caller of that load", async () => {
    const m = await make();
    try {
      vi.doMock("../src/ui/controllerPlaybooks", () => { throw new Error("chunk unavailable"); });
      const first = m.c.loadPlaybooks();
      const second = m.c.loadPlaybooks();
      await expect(first).rejects.toThrow();
      await expect(second).rejects.toThrow();
      vi.doUnmock("../src/ui/controllerPlaybooks");
      const playbooks = await m.c.loadPlaybooks();
      expect(typeof playbooks.confirmPortalLaunch).toBe("function");
    } finally { await m.done(); }
  });

  it("gives a view closed during the load nothing, and a shared launch from it writes nothing", async () => {
    const m = await make();
    const prepared = await sharedRun();
    const chats = (await m.c.store.listConversations()).length;
    const pending = m.c.loadPlaybooks();
    const launch = m.c.startPlaybook(prepared);
    // Closed in the same turn the load was asked for, so the load is certainly still pending.
    const closed = m.c.dispose();
    await closed;
    await expect(pending).rejects.toThrow(/closed/i);
    await expect(launch).rejects.toThrow(/closed/i);
    await expect(m.c.loadPlaybooks()).rejects.toThrow(/closed/i);
    expect(await m.c.store.listConversations()).toHaveLength(chats);
    expect(m.requests).toHaveLength(0);
  });

  it("a shared launch whose actions cannot be loaded starts nothing", async () => {
    const m = await make();
    try {
      const prepared = await sharedRun();
      const chats = (await m.c.store.listConversations()).length;
      vi.doMock("../src/ui/controllerPlaybooks", () => { throw new Error("chunk unavailable"); });
      await expect(m.c.startPlaybook(prepared)).rejects.toThrow();
      expect(await m.c.store.listConversations()).toHaveLength(chats);
      expect(m.requests).toHaveLength(0);
    } finally { await m.done(); }
  });

  it("answers a change set action it could not load without throwing, and loads it the next time", async () => {
    const m = await make();
    try {
      vi.doMock("../src/ui/changeSetActions", () => { throw new Error("chunk unavailable"); });
      const failed = await m.c.proposeRunChangeSet("run_missing");
      expect(failed.ok).toBe(false);
      expect(failed.error).toMatch(/could not load the change set/i);
      vi.doUnmock("../src/ui/changeSetActions");
      const real = await m.c.proposeRunChangeSet("run_missing");
      expect(real.ok).toBe(false);
      expect(real.error).not.toMatch(/could not load/i);
    } finally { await m.done(); }
  });

  it("writes nothing for a change set action asked of a view that closed while it loaded", async () => {
    const m = await make();
    const pending = m.c.decideRunChangeSet("run_missing", "approved", undefined);
    const closed = m.c.dispose();
    await closed;
    expect(await pending).toEqual({ ok: false, error: "This Agent view has closed." });
  });
});

describe("bots' mail and work load apart from the view", () => {
  afterEach(() => { vi.doUnmock("../src/ui/controllerMail"); vi.doUnmock("../src/ui/controllerWork"); vi.restoreAllMocks(); });

  const TEAM = { kind: "workspace", account: "a", orgId: "o1", workspaceId: "ws/test", self: { id: "u1" } };
  const inScope = (m: { mini: object }, scope: () => unknown) => { (m.mini as { collab?: unknown }).collab = { scope, onScope: () => () => {} }; };

  it("starts mail once for the view's load and everyone who asked meanwhile", async () => {
    const m = fresh();
    try {
      const boot = m.c.load({ openLast: false });
      await Promise.all([boot, m.c.loadMail(), m.c.checkMail(), m.c.loadMail()]);
      expect(m.heard("portal.message.created")).toBe(1);
      expect(m.heard("apps.changed")).toBe(1);
      expect(m.c.state.mail).toEqual({ bots: [], loading: false });
      // and it is there when the load is over, as it was when it shipped with the view
      const again = await make();
      try { expect(again.heard("portal.message.created")).toBe(1); } finally { await again.done(); }
    } finally { await m.c.session.idle(); await m.c.dispose(); }
  });

  it("starts no mail for a view closed while the watcher loaded, and answers what was asked of it quietly", async () => {
    const m = fresh();
    const load = m.c.loadMail();
    const start = m.c.approveMail("b_none", "m1");
    const drop = m.c.declineMail("b_none", "m1");
    // Closed in the same turn the watcher was asked for, so its load is certainly still pending.
    await m.c.dispose();
    await expect(load).resolves.toBeUndefined();
    expect(await start).toBe("gone");
    expect(await drop).toBe(false);
    await expect(m.c.checkMail()).resolves.toBeUndefined();
    expect(m.heard("portal.message.created")).toBe(0);
    expect(m.heard("context")).toBe(0);
    expect(m.c.state.mail).toBeUndefined();
  });

  it("opens the chats when the mail watcher cannot be loaded, says so to who asks, and starts it the next time", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const m = fresh();
    try {
      vi.doMock("../src/ui/controllerMail", () => { throw new Error("chunk unavailable"); });
      await m.c.load({ openLast: false });
      expect(m.c.state.ready).toBe(true);
      expect(warn.mock.calls.some((call) => /mail did not start/.test(String(call[0])))).toBe(true);
      const first = m.c.loadMail();
      const second = m.c.checkMail();
      await expect(first).rejects.toThrow();
      await expect(second).rejects.toThrow();
      expect(m.heard("portal.message.created")).toBe(0);
      vi.doUnmock("../src/ui/controllerMail");
      await m.c.loadMail();
      expect(m.heard("portal.message.created")).toBe(1);
      expect(m.c.state.mail).toEqual({ bots: [], loading: false });
    } finally { await m.c.session.idle(); await m.c.dispose(); }
  });

  it("gives every work caller one controller, with one set of watchers, and its own answers", async () => {
    const m = await make();
    try {
      expect(m.heard("portal.invalidate")).toBe(0);
      const act = m.c.workAct("retry", "t1");
      await Promise.all([m.c.loadWork(), m.c.loadWork(), act.catch(() => undefined)]);
      // a personal workspace: the work controller says so itself
      await expect(act).rejects.toThrow("Bot work needs a team workspace.");
      expect(m.c.state.work).toEqual({ loading: false, team: false, bots: [] });
      await m.c.loadWork();
      expect(m.heard("portal.invalidate")).toBe(1);
      // mail's and work's, one each
      expect(m.heard("portal.resync")).toBe(2);
    } finally { await m.done(); }
  });

  it("loads Team Board work for the current bot roster without reusing an older in-flight request", async () => {
    const m = await make();
    let finish!: (value: unknown) => void;
    const delayed = new Promise(resolve => { finish = resolve; });
    try {
      await m.c.createBot("Scout", "Researcher");
      const before = m.c.state.convs.find(bot => bot.bot)!;
      inScope(m, () => TEAM);
      let queries = 0;
      (m.mini as { portal?: unknown }).portal = { request: async (_account: string, _method: string, path: string) => {
        if (!path.includes("/work?")) return { bots: [] };
        queries++;
        return queries === 2 ? delayed : { tasks: [] };
      } };
      await m.c.loadWork();
      expect(m.c.state.work?.bots.map(bot => bot.id)).toEqual([before.id]);
      const old = m.c.loadWork();
      await vi.waitFor(() => expect(queries).toBe(2));
      m.c.state.convs = [{ ...before, id: "replacement-bot", title: "Replacement" }];
      const current = m.c.loadWork();
      await vi.waitFor(() => expect(queries).toBe(3), { timeout: 400 });
      await current;
      expect(m.c.state.work?.bots.map(bot => bot.id)).toEqual(["replacement-bot"]);
      finish({ tasks: [] });
      await old;
      expect(m.c.state.work?.bots.map(bot => bot.id)).toEqual(["replacement-bot"]);
    } finally { finish({ tasks: [] }); await m.done(); }
  });

  it("clears the previous team's Work rows on scope change and ignores a late older read", async () => {
    const m = await make();
    let finishOld!: (value: unknown) => void, finishNew!: (value: unknown) => void;
    const delayOld = new Promise(resolve => { finishOld = resolve; });
    const delayNew = new Promise(resolve => { finishNew = resolve; });
    try {
      await m.c.createBot("Scout", "Researcher");
      const bot = m.c.state.convs.find(row => row.bot)!;
      let scope = TEAM;
      let changed = () => {};
      (m.mini as { collab?: unknown }).collab = { scope: () => scope,
        onScope: (cb: () => void) => { changed = cb; return () => { changed = () => {}; }; } };
      const reads: string[] = [];
      (m.mini as { portal?: unknown }).portal = { request: async (account: string, _method: string, path: string) => {
        if (!path.includes("/work?")) return { bots: [] };
        reads.push(account);
        return reads.length === 2 ? delayOld : account === "next-account" ? delayNew : { tasks: [] };
      } };
      await m.c.loadWork();
      expect(m.c.state.work?.bots.map(row => row.id)).toEqual([bot.id]);
      const old = m.c.loadWork();
      await vi.waitFor(() => expect(reads).toEqual(["a", "a"]));
      scope = { ...TEAM, account: "next-account", orgId: "next-org", workspaceId: "ws/next" };
      changed();
      expect(m.c.state.work?.bots).toEqual([]);
      await vi.waitFor(() => expect(reads).toEqual(["a", "a", "next-account"]));
      finishOld({ tasks: [] });
      await old;
      expect(m.c.state.work).toMatchObject({ loading: true, bots: [] });
      finishNew({ tasks: [] });
      await vi.waitFor(() => expect(m.c.state.work?.loading).toBe(false));
      expect(m.c.state.work?.bots.map(row => row.id)).toEqual([bot.id]);
      expect(reads).toHaveLength(3);
    } finally { finishOld({ tasks: [] }); finishNew({ tasks: [] }); await m.done(); }
  });

  it("gives a view closed while the work controller loaded nothing: no watchers, no Work page", async () => {
    const m = await make();
    const load = m.c.loadWork();
    const act = m.c.workAct("start", "t1");
    const takes = m.c.setBotTakesWork("b_none", true, "owner").catch((e: unknown) => e);
    // Closed in the same turn the controller was asked for, so its load is certainly still pending.
    await m.c.dispose();
    await expect(load).rejects.toThrow(/closed/i);
    await expect(act).rejects.toThrow(/closed/i);
    expect(await takes).toBeInstanceOf(Error);
    await expect(m.c.loadWork()).rejects.toThrow(/closed/i);
    expect(m.heard("portal.invalidate")).toBe(0);
    expect(m.c.state.work).toBeUndefined();
  });

  it("asks again for a work controller that could not be loaded, and the failure reaches every caller of that load", async () => {
    const m = await make();
    try {
      vi.doMock("../src/ui/controllerWork", () => { throw new Error("chunk unavailable"); });
      const first = m.c.loadWork();
      const second = m.c.workAct("start", "t1");
      await expect(first).rejects.toThrow();
      await expect(second).rejects.toThrow();
      expect(m.heard("portal.invalidate")).toBe(0);
      vi.doUnmock("../src/ui/controllerWork");
      await m.c.loadWork();
      expect(m.heard("portal.invalidate")).toBe(1);
    } finally { await m.done(); }
  });

  it("says whether work is possible here from the scope alone: asking loads and starts nothing", async () => {
    const m = await make();
    try {
      vi.doMock("../src/ui/controllerWork", () => { throw new Error("not for a render"); });
      expect(m.c.workTeam()).toBe(false);
      inScope(m, () => TEAM);
      expect(m.c.workTeam()).toBe(true);
      inScope(m, () => ({ ...TEAM, kind: "personal" }));
      expect(m.c.workTeam()).toBe(false);
      inScope(m, () => ({ ...TEAM, self: undefined }));
      expect(m.c.workTeam()).toBe(false);
      inScope(m, () => { throw new Error("signed out"); });
      expect(m.c.workTeam()).toBe(false);
      await new Promise((r) => setTimeout(r, 0));
      expect(m.heard("portal.invalidate")).toBe(0);
    } finally { await m.done(); }
  });

  it("saves a bot's work rules outside a team without loading the work controller, and brings its registration in line inside one", async () => {
    const m = await make();
    try {
      await m.c.createBot("Scout", "Researcher");
      const id = m.c.state.conv?.id ?? "";
      const bot = await m.c.store.getConversation(id);
      if (!bot) throw new Error("the bot was not saved");
      const rules = resolveRules(bot);
      await m.c.setBotWorkRules(id, rules);
      expect((await m.c.store.getConversation(id))?.botWorkRules).toEqual(rules);
      expect(m.heard("portal.invalidate")).toBe(0);
      const asked: string[] = [];
      (m.mini as { portal?: unknown }).portal = { request: async (_account: string, method: string, path: string) => { asked.push(`${method} ${path}`); return { bots: [], items: [] }; } };
      inScope(m, () => TEAM);
      await m.c.setBotWorkRules(id, rules);
      expect(m.heard("portal.invalidate")).toBe(1);
      expect(asked.length).toBeGreaterThan(0);
    } finally { await m.done(); }
  });
});

describe("context review steps load on first use", () => {
  const REVIEW_STEPS = "../src/ui/controllerContextReview";
  const chatId = (c: Controller) => {
    const id = c.state.conv?.id;
    if (!id) throw new Error("no chat is open");
    return id;
  };
  afterEach(() => { vi.doUnmock(REVIEW_STEPS); });

  /** Long enough for an opened chat's draft read, and a module load it might start, to have happened. */
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };
  const view = async (mini: unknown, opts: { conversationId?: string; openLast?: boolean } = { openLast: false }) => {
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "j", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    await c.load(opts);
    return c;
  };
  const savedDrafts = (data: Map<string, unknown>) => JSON.stringify([...data].filter(([k]) => k.includes("context-draft:")));

  it("opening chats that have no saved review never asks for the review steps", async () => {
    let asked = 0;
    vi.doMock(REVIEW_STEPS, () => { asked++; throw new Error("chunk unavailable"); });
    const m = await make();
    try {
      await m.c.send("Hello");
      await m.c.session.idle();
      const id = chatId(m.c);
      m.c.newChat();
      await settle();
      await m.c.open(id);
      await settle();
      m.c.newChat();
      await settle();
      expect(asked).toBe(0);
      expect(m.c.state.contextReview).toBeUndefined();
      expect(m.c.state.error).toBeUndefined();
    } finally { await m.done(); }
  });

  it("a review whose steps cannot be loaded is said on screen without rejecting, and asked again next time", async () => {
    const m = await make();
    try {
      vi.doMock(REVIEW_STEPS, () => { throw new Error("chunk unavailable"); });
      await expect(m.c.reviewContext("Summarise the notes")).resolves.toBeUndefined();
      expect(m.c.state.contextReview).toBeUndefined();
      expect(m.c.state.error).toMatch(/could not open the context review/i);
      expect(await m.c.launchReview()).toBe(false);
      vi.doUnmock(REVIEW_STEPS);
      await m.c.reviewContext("Summarise the notes");
      expect(m.c.state.contextReview?.text).toBe("Summarise the notes");
    } finally { await m.done(); }
  });

  it("brings a saved review back re-checked when its chat is opened, writing nothing", async () => {
    const m = await make();
    let other: Controller | undefined;
    try {
      await m.c.reviewContext("Summarise the notes");
      expect(m.c.state.contextReview?.text).toBe("Summarise the notes");
      const before = savedDrafts(m.data);
      expect(before).toContain("Summarise the notes");
      other = await view(m.mini);
      const restored = other;
      restored.newChat();
      await vi.waitFor(() => expect(restored.state.contextReview?.recheck).toBeDefined());
      expect(restored.state.contextReview).toMatchObject({ convId: undefined, text: "Summarise the notes", removed: [] });
      expect(restored.state.contextReview?.recheck?.clean).toBe(true);
      await settle();
      expect(savedDrafts(m.data)).toBe(before);
    } finally { other?.dispose(); await m.done(); }
  });

  /** The review steps held back until `release`; `asked` counts the loads begun. One view at a time waits on them. */
  const heldSteps = () => {
    const held = { asked: 0, release: () => {} };
    const gate = new Promise<void>((r) => { held.release = r; });
    vi.doMock(REVIEW_STEPS, async () => { held.asked++; await gate; return vi.importActual(REVIEW_STEPS); });
    return held;
  };

  it("a saved review still loading when another chat is opened is not shown in that chat", async () => {
    const m = await make();
    let other: Controller | undefined;
    try {
      await m.c.send("Hello");
      await m.c.session.idle();
      const id = chatId(m.c);
      m.c.newChat();
      await m.c.reviewContext("Summarise the notes");
      expect(m.c.state.contextReview?.convId).toBeUndefined();
      const before = savedDrafts(m.data);

      const held = heldSteps();
      other = await view(m.mini);
      const shown = other;
      // Shown the new chat, whose saved review waits on the steps.
      shown.newChat();
      await vi.waitFor(() => expect(held.asked).toBe(1));
      await settle();
      expect(shown.state.contextReview).toBeUndefined();
      await shown.open(id);
      held.release();
      await settle();
      expect(shown.state.conv?.id).toBe(id);
      expect(shown.state.contextReview).toBeUndefined();
      expect(shown.state.error).toBeUndefined();
      expect(savedDrafts(m.data)).toBe(before);
      // The draft is still the new chat's: it comes back when that chat is shown again, from the one load.
      shown.newChat();
      await vi.waitFor(() => expect(shown.state.contextReview?.text).toBe("Summarise the notes"));
      expect(shown.state.conv).toBeUndefined();
      expect(held.asked).toBe(1);
    } finally { other?.dispose(); await m.done(); }
  });

  it("a saved review still loading when its view closes is not shown, and nothing is written", async () => {
    const m = await make();
    let other: Controller | undefined;
    try {
      await m.c.reviewContext("Summarise the notes");
      const before = savedDrafts(m.data);
      const held = heldSteps();
      other = await view(m.mini);
      const closing = other;
      closing.newChat();
      await vi.waitFor(() => expect(held.asked).toBe(1));
      await settle();
      const closed = closing.dispose();
      held.release();
      await closed;
      await settle();
      expect(closing.state.contextReview).toBeUndefined();
      expect(savedDrafts(m.data)).toBe(before);
    } finally { other?.dispose(); await m.done(); }
  });

  it("a review asked for in a chat that was left while the steps loaded is not opened in the next one", async () => {
    const m = await make();
    try {
      await m.c.send("Hello");
      await m.c.session.idle();
      const id = chatId(m.c);
      m.c.newChat();
      await settle();
      const held = heldSteps();
      const asked = m.c.reviewContext("Summarise the notes");
      await vi.waitFor(() => expect(held.asked).toBe(1));
      await m.c.open(id);
      held.release();
      await expect(asked).resolves.toBeUndefined();
      await settle();
      expect(m.c.state.conv?.id).toBe(id);
      expect(m.c.state.contextReview).toBeUndefined();
      expect(savedDrafts(m.data)).toBe("[]");
    } finally { await m.done(); }
  });
});

describe("Browser hand-off (B4)", () => {
  it.each(["page", "intent"])("prefills the prompt and sends both page URL and text from %s context", async (delivery) => {
    const { c, requests, done } = await make();
    const page = { url: "https://a.example/post", title: "Calm", text: "The body of the article." };
    c.applyLaunch(parseLaunch(delivery === "page" ? { prompt: 'Summarise "Calm"', page } : { intent: "ask.agent", data: { prompt: 'Summarise "Calm"', attachments: [{ kind: "page", ...page }] } }));
    expect(c.state.prefill?.text).toBe('Summarise "Calm"');
    expect(c.state.attachments).toHaveLength(1);
    expect(c.state.attachments[0]).toMatchObject({ kind: "page", label: "Calm" });
    expect(requests).toHaveLength(0);

    await c.send(c.state.prefill!.text);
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
    await c.send("Why did this fail?");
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

  it("keeps different captures from the same page as separate chips", async () => {
    const { c, done } = await make();
    c.applyLaunch(parseLaunch({ prompt: "a", page: { url: "https://a.example/", title: "Same", text: "v1" } }));
    c.applyLaunch(parseLaunch({ prompt: "b", page: { url: "https://a.example/", title: "Same", text: "v2" } }));
    expect(c.state.attachments).toHaveLength(2);
    expect(c.state.attachments.map((a) => a.text)).toEqual([expect.stringContaining("v1"), expect.stringContaining("v2")]);
    await done();
  });
});

describe("send on request", () => {
  it("send: true sends right away with the context and leaves the composer empty", async () => {
    const { c, requests, done } = await make();
    c.applyLaunch(parseLaunch({ prompt: "Summarise", send: true, page: { url: "https://a.example/", title: "T", text: "page text" } }));
    // (A new chat's message is saved before it is handed to its session: one storage round trip.)
    await dispatched(requests, 1);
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
    await dispatched(requests, 1);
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

  // Tide (labs): the person pressed Write in its chat on a lapsed request whose run had ended. The line lands in that run's
  // chat as a draft and is never sent, whatever the hand-off says.
  it("a Tide hand-off opens the run's chat with the line as a draft, never sent", async () => {
    const { c, requests, emit, done } = await make();
    const off = c.watchHandoffs();
    await c.send("Push the release", { literal: true });
    await dispatched(requests, 1);
    await c.session.idle();
    const conv = c.state.conv;
    if (!conv) throw new Error("no conversation");
    const chat = conv.id;
    c.newChat();
    expect(c.state.conv?.id).not.toBe(chat);
    const line = "I missed your request (git push to harbour/api) before it expired, so it was not allowed. If it is still needed, ask me again.";
    emit("command", { name: "view.params", args: { params: { conversationId: chat, prefill: line, source: "tide", send: true } } });
    for (let i = 0; i < 100 && c.state.conv?.id !== chat; i++) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 10));
    expect(c.state.conv?.id).toBe(chat);
    expect(c.state.prefill?.text).toBe(line);
    await c.session.idle();
    expect(requests).toHaveLength(1);
    off();
    await done();
  });

  // The side panel's sub-agent strip and its "sub-agents used" card open the full view on the chat's Agents tab.
  describe("the Agents hand-off", () => {
    /** A chat with one finished run, left for a new chat; `wait` lets a hand-off's chat open and its run load. */
    async function ran() {
      const m = await make();
      await m.c.send("Push the release", { literal: true });
      await dispatched(m.requests, 1);
      await m.c.session.idle();
      const chat = m.c.state.conv?.id;
      const runId = m.c.state.conv?.lastRunId;
      if (!chat || !runId) throw new Error("no chat with a run");
      m.c.newChat();
      const openAgents = vi.spyOn(m.c, "openAgents");
      const wait = async () => {
        for (let i = 0; i < 100 && m.c.state.conv?.id !== chat; i++) await new Promise((r) => setTimeout(r, 5));
        await new Promise((r) => setTimeout(r, 20));
      };
      return { ...m, chat, runId, openAgents, wait };
    }

    it("opens the chat, then its Agents tab at the run's list or at the sub-agent named", async () => {
      const { c, emit, chat, runId, openAgents, wait, done } = await ran();
      const off = c.watchHandoffs();
      emit("command", { name: "view.params", args: { params: { conversationId: chat, agents: "1", agentRun: runId, agentId: "st_res" } } });
      // Not before the chat is open.
      expect(openAgents).not.toHaveBeenCalled();
      await wait();
      expect(c.state.conv?.id).toBe(chat);
      expect(openAgents).toHaveBeenCalledTimes(1);
      expect(openAgents).toHaveBeenLastCalledWith({ runId, id: "st_res" });
      expect(c.state).toMatchObject({ inspectorOpen: true, inspectorTab: "agents", agentFocus: { runId, id: "st_res" } });
      // Nothing was put in the composer or sent.
      expect(c.state.prefill).toBeUndefined();

      emit("command", { name: "view.params", args: { params: { conversationId: chat, agents: "1", agentRun: runId } } });
      await wait();
      expect(openAgents).toHaveBeenLastCalledWith({ runId });
      emit("command", { name: "view.params", args: { params: { conversationId: chat, agents: "1" } } });
      await wait();
      expect(openAgents).toHaveBeenCalledTimes(3);
      expect(openAgents).toHaveBeenLastCalledWith(undefined);
      off();
      await done();
    });

    it("does not open it without the param, for a malformed one, or again on a later hand-off", async () => {
      const { c, emit, chat, runId, openAgents, wait, done } = await ran();
      const off = c.watchHandoffs();
      emit("command", { name: "view.params", args: { params: { conversationId: chat } } });
      await wait();
      expect(c.state.conv?.id).toBe(chat);
      for (const more of [{ agents: true }, { agents: "1", agentRun: 7 }, { agents: "1", agentId: "st_res" }, { agentRun: runId, agentId: "st_res" }]) {
        emit("command", { name: "view.params", args: { params: { conversationId: chat, ...more } } });
        await wait();
      }
      // With no chat named there is nothing to open it over.
      emit("command", { name: "view.params", args: { params: { agents: "1", agentRun: runId } } });
      await wait();
      expect(openAgents).not.toHaveBeenCalled();
      expect(c.state.inspectorOpen).toBe(false);

      emit("command", { name: "view.params", args: { params: { conversationId: chat, agents: "1", agentRun: runId } } });
      await wait();
      expect(openAgents).toHaveBeenCalledTimes(1);
      c.toggleInspector(false);
      emit("command", { name: "view.params", args: { params: { conversationId: chat } } });
      await wait();
      emit("command", { name: "view.params", args: { params: { prefill: "Explain" } } });
      await wait();
      expect(c.state.prefill?.text).toBe("Explain");
      expect(openAgents).toHaveBeenCalledTimes(1);
      expect(c.state.inspectorOpen).toBe(false);
      off();
      await done();
    });

    it("a view launched with it opens the Agents tab once its chat is loaded; the panel view ignores it", async () => {
      const first = await ran();
      const { chat, runId, data } = first;
      await first.done();
      const params = { conversationId: chat, agents: "1", agentRun: runId, agentId: "st_res" };

      // As main.tsx does for the chat view: load the chat the params name, then take the hand-off.
      const full = fresh(undefined, data);
      const openAgents = vi.spyOn(full.c, "openAgents");
      expect(await full.c.applyAgentsParams(params)).toBe(false);
      await full.c.load({ conversationId: chat, openLast: true });
      expect(openAgents).not.toHaveBeenCalled();
      expect(await full.c.applyAgentsParams(params)).toBe(true);
      expect(openAgents).toHaveBeenCalledTimes(1);
      expect(openAgents).toHaveBeenLastCalledWith({ runId, id: "st_res" });
      expect(full.c.state.runs[runId]?.id).toBe(runId);
      // For another chat than the open one, or without the param, nothing opens.
      expect(await full.c.applyAgentsParams({ ...params, conversationId: "conv_other" })).toBe(false);
      expect(await full.c.applyAgentsParams({ conversationId: chat })).toBe(false);
      expect(openAgents).toHaveBeenCalledTimes(1);
      full.c.dispose();

      const s = stub(undefined, data);
      const panel = new Controller(s.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "panel", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
      const inPanel = vi.spyOn(panel, "openAgents");
      await panel.load({ conversationId: chat, openLast: true });
      expect(panel.state.conv?.id).toBe(chat);
      expect(await panel.applyAgentsParams(params)).toBe(false);
      const off = panel.watchHandoffs();
      s.emit("command", { name: "view.params", args: { params } });
      await new Promise((r) => setTimeout(r, 30));
      expect(inPanel).not.toHaveBeenCalled();
      expect(panel.state.inspectorOpen).toBe(false);
      off();
      panel.dispose();
    });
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
      // The interrupted claim still stands: a run may be admitting it, so it is not handed back meanwhile.
      await restored.restoreFailedSend();
      expect(restored.state.error).toContain("active or interrupted run");
      expect(restored.state.prefill).toBeUndefined();
      expect(restored.state.failedSend).toMatchObject({ text: "preserve" });
      await mini.kv.delete(`conv-lock:${id}`);
      await restored.restoreFailedSend();
      expect(restored.state.prefill?.text).toBe("preserve");
      expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([]);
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
    // Restoring needs the bot's claim (no run may be admitting it meanwhile): without it, it stays where it is.
    await reloaded.restoreFailedSend();
    expect(reloaded.state.error).toContain("Could not restore that message");
    expect(reloaded.state.prefill).toBeUndefined();
    await reloaded.send("another");
    expect(requests).toHaveLength(0);
    expect(reloaded.state.failedSend?.text).toBe("keep this");
    expect(await mini.kv.get(`send-outbox:${id}`)).toMatchObject([{ text: "keep this" }]);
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
      // A run record is fenced with the permanent run tombstone by compare-and-swap (`fenceRun`), not a plain delete.
      if (failure.startsWith("run:") && service === "storage.kv" && op === "compareExchange" && arg.key === key) throw new Error("injected");
      // A chat record is removed with compare-and-swap (fence-aware, `deleteRecord`), not a plain delete.
      if (failure.startsWith("conv") && failure !== "conversations" && service === "storage.kv" && op === "compareExchange" && arg.key === key && !arg.replacement.present) {
        if (failure === "conv-after") await cap(service, op, arg);
        throw new Error("injected");
      }
      return cap(service, op, arg);
    }) as typeof mini.cap;
    await expect(c.remove(id)).rejects.toThrow("injected");
    expect(await mini.kv.get(`send-outbox:${id}`)).toMatchObject({ deleted: true, started: true });
    expect((await mini.kv.get("conversations") as any[]).some((item) => item.id === id)).toBe(true);
    // Sub-runs go before the run that started them: a failure at the child leaves the parent's record live and readable.
    if (failure.includes("child")) expect(await mini.kv.get("run:parent")).toMatchObject({ id: "parent", steps: [{ subRunId: "child" }] });
    if (failure === "run:parent") expect(await mini.kv.get("run:parent")).toMatchObject({ id: "parent" });
    mini.kv.delete = del; mini.kv.get = get; mini.cap = cap;
    await c.remove(id);
    // Removed runs stay as the permanent run tombstone, so a save still in flight can never bring them back.
    expect(await mini.kv.get("run:parent")).toEqual({ deletedRun: true });
    expect(await mini.kv.get("run:child")).toEqual({ deletedRun: true });
    expect(await mini.kv.get(`conv:${id}`)).toBeUndefined();
    expect((await mini.kv.get("conversations") as any[]).some((item) => item.id === id)).toBe(false);
    c.dispose();
  });

  /** A bot whose first message's model call is held at `gate` until `release`; `entered` once that run started. */
  async function heldBot() {
    const m = await make();
    await m.c.createBot("Scout");
    const id = m.c.state.conv!.id;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let entered!: () => void;
    const started = new Promise<void>((r) => { entered = r; });
    const original = m.mini.capStream;
    let held = false;
    m.mini.capStream = async function* (...args) { if (!held) { held = true; entered(); await gate; } yield* original(...args); };
    const journal = async () => ((await m.mini.kv.get(`send-outbox:${id}`)) as { id: string; text: string; admitted?: string }[] | undefined) ?? [];
    const userTexts = async () => (((await m.mini.kv.get(`conv:${id}`)) as { items: { kind: string; text?: string }[] }).items).filter((it) => it.kind === "user").map((it) => it.text);
    return { ...m, id, release, started, journal, userTexts };
  }

  it("cancels a queued bot message under the bot's claim: it never runs and leaves the journal", async () => {
    const { c, id, release, started, journal, userTexts, requests } = await heldBot();
    await c.send("first"); await started;
    await c.send("queued");
    const q = c.state.session.queue[0]!;
    const cancelling = c.removeQueued(q.id);
    // Out of this view's queue at once; the run before it holds the claim, so the journal still has it meanwhile.
    expect(c.state.session.queue.some((item) => item.id === q.id)).toBe(false);
    expect(c.state.queueCancel).toMatchObject({ convId: id, id: q.id, state: "cancelling" });
    expect((await journal()).some((item) => item.id === q.id)).toBe(true);
    release();
    expect(await cancelling).toBe("cancelled");
    await c.session.idle();
    expect(c.state.queueCancel?.state).toBe("cancelled");
    expect((await journal()).some((item) => item.id === q.id)).toBe(false);
    expect(await userTexts()).toEqual(["first"]);
    expect(requests).toHaveLength(1);
    c.dispose();
  });

  it("a cancel of a message its run already admitted reports an unknown outcome and keeps its journal entry", async () => {
    const { c, release, started, journal } = await heldBot();
    await c.send("first"); await started;
    const running = (await journal())[0]!;
    try {
      expect(await c.removeQueued(running.id)).toBe("unknown");
      expect(c.state.queueCancel?.state).toBe("unknown");
      expect(c.state.error).toContain("may be delivering");
      expect((await journal()).some((item) => item.id === running.id)).toBe(true);
    } finally {
      release(); await c.session.idle(); c.dispose();
    }
  });

  it("another view's cancel of a message this view's run admitted reports unknown, from the durable mark", async () => {
    const { c, mini, id, release, started, journal } = await heldBot();
    await c.send("first"); await started;
    const running = (await journal())[0]!;
    expect(running.admitted).toMatch(/^run_/);
    const other = new Controller(mini as never, c.init);
    await other.load({ conversationId: id });
    try {
      expect(await other.cancelBotQueued(id, running.id)).toBe("unknown");
      expect((await journal()).some((item) => item.id === running.id)).toBe(true);
    } finally {
      release(); await c.session.idle();
    }
    // Delivered: it left the journal under the claim. A cancel now still says unknown, never cancelled.
    expect(await journal()).toEqual([]);
    expect(await other.cancelBotQueued(id, running.id)).toBe("unknown");
    other.dispose(); c.dispose();
  });

  it("a message admitted by a failed run is shown as possibly sent: never restored, replayed or cancelled without the person's word", async () => {
    const { c, mini, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    // Every model call of this run fails (retries included), after its message was admitted.
    mini.capStream = async function* (_c: string, _op: string, req: CompleteRequest) { requests.push(structuredClone(req)); yield* []; throw new Error("connection dropped"); };
    const journal = async () => ((await mini.kv.get(`send-outbox:${id}`)) as { id: string; text: string; admitted?: string }[] | undefined) ?? [];
    await c.send("archive the board");
    await c.session.idle();
    const [entry] = await journal();
    expect(entry).toMatchObject({ text: "archive the board", admitted: expect.stringMatching(/^run_/) });
    // The failed run kept the bot's claim and its message stays marked as handed to it.
    const lock = await mini.kv.get(`conv-lock:${id}`);
    expect(lock).toBeTruthy();
    expect(c.state.failedSend).toMatchObject({ id: entry!.id, admitted: entry!.admitted });
    const other = new Controller(mini as never, c.init);
    try {
      await other.load({ conversationId: id });
      await other.open(id);
      expect(other.state.failedSend).toMatchObject({ id: entry!.id, admitted: entry!.admitted });
      // Restoring as if it were unsent is refused: it may have gone, actions included.
      await other.restoreFailedSend("");
      expect(other.state.error).toContain("may have been sent");
      expect(other.state.prefill).toBeUndefined();
      // Even "it was not sent" waits while the claim is held: its run may still be delivering it.
      await other.restoreFailedSend("", { notSent: true });
      expect(other.state.error).toContain("active or interrupted");
      expect(other.state.prefill).toBeUndefined();
      // A cancel from another view never calls it cancelled, and keeps its entry.
      expect(await other.cancelBotQueued(id, entry!.id)).toBe("unknown");
      expect(await journal()).toMatchObject([{ id: entry!.id, admitted: entry!.admitted }]);
      const calls = requests.length;
      // Once the hold is released after a check, the person's explicit answer settles it, without a run.
      expect(await other.recoverBot(id, lock)).toBe(true);
      await other.restoreFailedSend("", { notSent: true });
      expect(other.state.prefill?.text).toBe("archive the board");
      expect(other.state.failedSend).toBeUndefined();
      expect(await journal()).toEqual([]);
      expect(await mini.kv.get(`conv-lock:${id}`)).toBeUndefined();
      await other.session.idle();
      expect(requests).toHaveLength(calls);
    } finally { other.dispose(); c.dispose(); }
  });

  it("a possibly-sent message the person says was sent is cleared, and an unadmitted one ahead of it does not hide it", async () => {
    const { c, mini } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    await mini.kv.set(`send-outbox:${id}`, [{ id: "out_a", text: "never handed over" }, { id: "out_b", text: "handed over", admitted: "run_x" }]);
    const other = new Controller(mini as never, c.init);
    try {
      await other.load({ conversationId: id });
      await other.open(id);
      expect(other.state.failedSend).toMatchObject({ id: "out_b", admitted: "run_x" });
      await other.discardFailedSend();
      expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([{ id: "out_a", text: "never handed over" }]);
      expect(other.state.failedSend).toMatchObject({ id: "out_a" });
      expect(other.state.failedSend?.admitted).toBeUndefined();
      // A view still showing it after another view settled it cannot put it back for sending.
      const stale = new Controller(mini as never, c.init);
      try {
        await mini.kv.set(`send-outbox:${id}`, [{ id: "out_c", text: "handed over too", admitted: "run_y" }]);
        await stale.load({ conversationId: id });
        await stale.open(id);
        await mini.kv.set(`send-outbox:${id}`, []);
        await stale.restoreFailedSend("", { notSent: true });
        expect(stale.state.error).toContain("settled elsewhere");
        expect(stale.state.prefill).toBeUndefined();
        expect(stale.state.failedSend).toBeUndefined();
      } finally { stale.dispose(); }
    } finally { other.dispose(); c.dispose(); }
  });

  describe("settling the shown unsent message across awaits", () => {
    /** Hold the next take of bot `id`'s claim until `release`: the controller is parked inside its await there. */
    const gateLock = (mini: { cap: (...a: any[]) => Promise<any> }, id: string) => {
      const cap = mini.cap;
      let open!: () => void;
      let hit!: () => void;
      const gate = new Promise<void>((r) => { open = r; });
      const reached = new Promise<void>((r) => { hit = r; });
      let armed = true;
      mini.cap = async (service: string, op: string, arg?: any) => {
        if (armed && service === "storage.kv" && op === "compareExchange" && arg.key === `conv-lock:${id}` && arg.replacement.present) {
          armed = false; hit(); await gate;
        }
        return cap(service, op, arg);
      };
      return { reached, release: () => { mini.cap = cap; open(); } };
    };

    /** Two bots: `other` has its own unsent copy, `id` (open) shows a journaled message. */
    const twoBots = async (journal: unknown[]) => {
      const t = await make();
      await t.c.createBot("Other");
      const other = t.c.state.conv!.id;
      await t.mini.kv.set(`failed-send:${other}`, { id: "q_other", text: "the other chat's own unsent words" });
      await t.c.createBot("Scout");
      const id = t.c.state.conv!.id;
      await t.mini.kv.set(`send-outbox:${id}`, journal);
      await t.c.open(id);
      t.c.set({ error: undefined, info: undefined });
      return { ...t, id, other };
    };

    it("restoring a possibly-sent message keeps it durably before its journal entry goes, then fills the composer", async () => {
      const { c, mini, id } = await twoBots([{ id: "out_b", text: "handed over", admitted: "run_x" }]);
      const cap = mini.cap;
      let keptWhenRemoved: unknown;
      mini.cap = (async (service: string, op: string, arg?: any) => {
        if (service === "storage.kv" && op === "compareExchange" && arg.key === `send-outbox:${id}` && arg.replacement.present && arg.replacement.value.length === 0) {
          keptWhenRemoved = await mini.kv.get(UNSENT_KEY);
        }
        return cap(service, op, arg);
      }) as typeof mini.cap;
      try {
        await c.restoreFailedSend("", { notSent: true });
        expect(keptWhenRemoved).toEqual([expect.objectContaining({ text: "handed over", fromConv: id })]);
        expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([]);
        expect(c.state.error).toBeUndefined();
        expect(c.state.failedSend).toBeUndefined();
        expect(c.state.prefill?.text).toBe("handed over");
        // The kept copy is this chat's composer record now, not offered elsewhere as a second copy.
        expect(c.state.recovered.some((r) => r.text === "handed over")).toBe(false);
      } finally { mini.cap = cap; c.dispose(); }
    });

    it("restoring while another chat is opened loses nothing and never touches the chat on screen", async () => {
      const { c, mini, id, other } = await twoBots([{ id: "out_b", text: "handed over", admitted: "run_x" }]);
      const scoutSession = c.session;
      const scoutClear = vi.spyOn(scoutSession, "clearFailure");
      const gate = gateLock(mini, id);
      try {
        const restoring = c.restoreFailedSend("", { notSent: true });
        await gate.reached;
        await c.open(other);
        const otherClear = vi.spyOn(c.session, "clearFailure");
        expect(c.state.failedSend).toMatchObject({ id: "q_other" });
        gate.release();
        await restoring;
        // The chat on screen is exactly as it was: its own unsent copy, no words or error from the bot's message.
        expect(c.state.conv?.id).toBe(other);
        expect(c.state.failedSend).toMatchObject({ id: "q_other", text: "the other chat's own unsent words" });
        expect(c.state.prefill).toBeUndefined();
        expect(c.state.error).toBeUndefined();
        expect(otherClear).not.toHaveBeenCalled();
        expect(scoutClear).toHaveBeenCalled();
        // Settled for its own chat, and kept for it durably: nothing lost.
        expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([]);
        expect(await mini.kv.get(UNSENT_KEY)).toEqual([expect.objectContaining({ text: "handed over", fromConv: id })]);
        const kept = c.state.recovered.find((r) => r.fromConv === id);
        expect(kept?.text).toBe("handed over");
        await c.restoreRecovered(kept!.id);
        expect(c.state.conv?.id).toBe(id);
        expect(c.state.prefill?.text).toBe("handed over");
      } finally { gate.release(); c.dispose(); }
    });

    it("restoring a message another view settled while it waited keeps no copy and says so", async () => {
      const { c, mini, id } = await twoBots([{ id: "out_b", text: "handed over", admitted: "run_x" }]);
      const gate = gateLock(mini, id);
      try {
        const restoring = c.restoreFailedSend("", { notSent: true });
        await gate.reached;
        await mini.kv.set(`send-outbox:${id}`, []);
        gate.release();
        await restoring;
        expect(c.state.error).toContain("settled elsewhere");
        expect(c.state.prefill).toBeUndefined();
        expect((await mini.kv.get(UNSENT_KEY)) ?? []).toEqual([]);
      } finally { gate.release(); c.dispose(); }
    });

    it("clearing a stale unadmitted view never erases the record a run admitted meanwhile", async () => {
      const { c, mini, id } = await twoBots([{ id: "out_a", text: "queued words" }]);
      expect(c.state.failedSend).toMatchObject({ id: "out_a" });
      expect(c.state.failedSend?.admitted).toBeUndefined();
      const clear = vi.spyOn(c.session, "clearFailure");
      const gate = gateLock(mini, id);
      try {
        const discarding = c.discardFailedSend();
        await gate.reached;
        // A run admits it while the clear waits for the claim.
        await mini.kv.set(`send-outbox:${id}`, [{ id: "out_a", text: "queued words", admitted: "run_z" }]);
        gate.release();
        await discarding;
        expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([{ id: "out_a", text: "queued words", admitted: "run_z" }]);
        expect(c.state.failedSend).toMatchObject({ id: "out_a", admitted: "run_z" });
        expect(c.state.error).toContain("changed in the meantime");
        expect(clear).not.toHaveBeenCalled();
      } finally { gate.release(); c.dispose(); }
    });

    it("a clear that finishes after another chat is opened settles its own chat only", async () => {
      const { c, mini, id, other } = await twoBots([{ id: "out_b", text: "handed over", admitted: "run_x" }]);
      const scoutClear = vi.spyOn(c.session, "clearFailure");
      const gate = gateLock(mini, id);
      try {
        const discarding = c.discardFailedSend();
        await gate.reached;
        await c.open(other);
        const otherClear = vi.spyOn(c.session, "clearFailure");
        gate.release();
        await discarding;
        expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([]);
        expect(scoutClear).toHaveBeenCalled();
        expect(otherClear).not.toHaveBeenCalled();
        expect(c.state.conv?.id).toBe(other);
        expect(c.state.failedSend).toMatchObject({ id: "q_other" });
        expect(c.state.error).toBeUndefined();
        await c.open(id);
        expect(c.state.failedSend).toBeUndefined();
      } finally { gate.release(); c.dispose(); }
    });
  });

  it("a cancel that takes the claim right after the run let it go (before its view cleaned up) never says cancelled", async () => {
    const { c, mini, id, release, started, journal } = await heldBot();
    await c.send("first"); await started;
    const running = (await journal())[0]!;
    const other = new Controller(mini as never, c.init);
    await other.load({ conversationId: id });
    const cap = mini.cap;
    let verdict: unknown;
    mini.cap = (async (service: string, op: string, arg?: any) => {
      const r = await cap(service, op, arg);
      // The run's claim was just released; its view's own clean-up (onDone) has not run yet.
      if (verdict === undefined && service === "storage.kv" && op === "compareExchange" && arg.key === `conv-lock:${id}` && !arg.replacement.present && r?.swapped) {
        verdict = "pending";
        mini.cap = cap;
        verdict = await other.cancelBotQueued(id, running.id);
      }
      return r;
    }) as typeof mini.cap;
    release(); await c.session.idle();
    expect(verdict).toBe("unknown");
    other.dispose(); c.dispose();
  });

  it("a cancel whose journal write fails ambiguously after landing is settled by readback: cancelled", async () => {
    const { c, mini, id, release, started, journal, userTexts } = await heldBot();
    await c.send("first"); await started;
    await c.send("queued");
    const q = c.state.session.queue[0]!;
    const cap = mini.cap;
    let lost = false;
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if (!lost && service === "storage.kv" && op === "compareExchange" && arg.key === `send-outbox:${id}` && arg.replacement.present && !JSON.stringify(arg.replacement.value).includes(q.id) && JSON.stringify(arg.expected.value ?? null).includes(q.id) && !JSON.stringify(arg.replacement.value).includes("admitted\":\"run")) {
        lost = true;
        await cap(service, op, arg);
        throw new Error("connection reset");
      }
      return cap(service, op, arg);
    }) as typeof mini.cap;
    const cancelling = c.removeQueued(q.id);
    release();
    expect(await cancelling).toBe("cancelled");
    expect(lost).toBe(true);
    mini.cap = cap;
    await c.session.idle();
    expect((await journal()).some((item) => item.id === q.id)).toBe(false);
    expect(await userTexts()).toEqual(["first"]);
    c.dispose();
  });

  it("closing the view stops its queued bot messages from draining; the next view offers them as unsent", async () => {
    const { c, mini, id, release, started, journal, userTexts, requests } = await heldBot();
    await c.send("first"); await started;
    await c.send("second");
    await c.send("third");
    const sess = c.session;
    const closed = c.dispose();
    expect(sess.snapshot.queue).toEqual([]);
    release();
    await sess.idle();
    await closed;
    // Only the run admitted before the close went: no queued message started a run (or its actions) after it.
    expect(requests).toHaveLength(1);
    expect(await userTexts()).toEqual(["first"]);
    expect((await journal()).map((item) => item.text)).toEqual(["second", "third"]);
    // Reload: a new view on the same storage shows the bot's journal as its unsent message, sending nothing by itself.
    const c2 = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i2", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    await c2.load({ conversationId: id });
    expect(c2.state.failedSend?.text).toBe("second");
    await new Promise((r) => setTimeout(r, 20));
    expect(requests).toHaveLength(1);
    c2.dispose();
  });

  it("a message dequeued but not yet admitted when the view closes is refused at admission", async () => {
    const { c, release, started, journal, requests, userTexts } = await heldBot();
    await c.send("first"); await started;
    await c.send("second");
    const sess = c.session;
    // "second" is taken off the queue and waits for a run slot (held here); the view closes before its admission.
    const slots = (c as unknown as { slots: { acquire: (id: string, signal: AbortSignal) => Promise<unknown> } }).slots;
    const acquire = slots.acquire.bind(slots);
    let slotGate!: () => void;
    const slotHeld = new Promise<void>((r) => { slotGate = r; });
    let waiting!: () => void;
    const dequeued = new Promise<void>((r) => { waiting = r; });
    slots.acquire = async (qid, signal) => { if (qid.startsWith("out_") && sess.snapshot.text === "second") { waiting(); await slotHeld; } return acquire(qid, signal); };
    release();
    await dequeued;
    expect(sess.snapshot.queue).toEqual([]);
    const closed = c.dispose();
    slotGate();
    await sess.idle();
    await closed;
    // Refused at admission: no run was attempted at all (no claim taken, no error), and nothing was delivered.
    expect(sess.snapshot.error).toBeUndefined();
    expect(requests).toHaveLength(1);
    expect(await userTexts()).toEqual(["first"]);
    expect((await journal()).map((item) => item.text)).toEqual(["second"]);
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
    // The run is removed by swapping its record for the permanent run tombstone (compare-and-swap), so it fails there.
    const cap = mini.cap;
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg?.key === "run:r1") throw new Error("storage error");
      return cap(service, op, arg);
    }) as typeof cap;
    await expect(c.remove(id)).rejects.toThrow("storage error");
    expect(await mini.kv.get(`conv:${id}`)).toBeTruthy();
    expect(await mini.kv.get("run:r1")).toEqual({ id: "r1", steps: [] });
    expect((await mini.kv.get("conversations") as any[]).some((item) => item.id === id)).toBe(true);
    expect(await c.recoverBotDeletion(id, await c.botDeletion(id))).toBe(false);
    mini.cap = cap;
    await c.remove(id);
    expect(await mini.kv.get(`run:r1`)).toEqual({ deletedRun: true });
    expect(await mini.kv.get(`conv:${id}`)).toBeUndefined();
    expect(await mini.kv.get(`send-outbox:${id}`)).toMatchObject({ deleted: true, started: true });
    c.dispose();
  });
});

describe("cross-view settling of a bot's journaled message (real controllers, gated storage)", () => {
  const runHolds = (data: Map<string, unknown>, id: string) => ((data.get(`conv-lock:${id}`) as { id?: string } | undefined)?.id ?? "").startsWith("run_");
  const deferred = () => { let open!: () => void; const p = new Promise<void>((r) => { open = r; }); return [p, open] as const; };
  /** Background edits of the bot (its seen mark) take its claim briefly: waited out before a step that needs it. */
  const unclaimed = async (data: Map<string, unknown>, id: string) => { for (let i = 0; i < 200 && data.has(`conv-lock:${id}`); i++) await new Promise((r) => setTimeout(r, 5)); };

  it("a delivered message its run could not settle never undoes a restore another view kept under the claim", async () => {
    const { c, mini, data, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    const other = new Controller(mini as never, c.init);
    await other.load({ conversationId: id });
    const [runAt, runGoing] = deferred();
    const [runGate, letRun] = deferred();
    const [restoreAt, restoreHeld] = deferred();
    const [restoreGate, letRestore] = deferred();
    let restoring: Promise<void> | undefined;
    let holdRestore = false;
    const stream = mini.capStream;
    mini.capStream = async function* (...args) { runGoing(); await runGate; yield* stream(...args); };
    const cap = mini.cap;
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange") {
        const removes = arg.key === `send-outbox:${id}` && Array.isArray(arg.replacement.value) && !arg.replacement.value.length && arg.expected.value?.length === 1;
        // The run's own settle (under its claim) fails, so the entry is left marked admitted by it.
        if (removes && runHolds(data, id)) throw new Error("storage hiccup");
        // The other view's restore, under its claim: held until the delivering view has heard its run was done.
        if (removes && holdRestore) { holdRestore = false; restoreHeld(); await restoreGate; }
        // The run lets its claim go; before its view hears it was delivered, the other view takes the claim to restore it.
        if (arg.key === `conv-lock:${id}` && !arg.replacement.present && arg.expected.value?.id?.startsWith("run_")) {
          const out = await cap(service, op, arg);
          holdRestore = true;
          restoring = other.restoreFailedSend("", { notSent: true });
          await restoreAt;
          return out;
        }
      }
      return cap(service, op, arg);
    }) as typeof mini.cap;
    try {
      await c.send("deliver once");
      await runAt;
      await other.open(id);
      expect(other.state.failedSend).toMatchObject({ text: "deliver once", admitted: expect.stringMatching(/^run_/) });
      letRun();
      await c.session.idle(); // its onDone ran while the restore held the claim
      letRestore();
      await restoring;
      expect(other.state.prefill?.text).toBe("deliver once");
      expect(other.state.error ?? "").not.toMatch(/settled elsewhere|Could not restore/);
      expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([]);
      expect(requests).toHaveLength(1);
    } finally { letRun(); letRestore(); await c.session.idle(); c.dispose(); other.dispose(); }
  });

  it("a delivered message its run could not settle is taken out afterwards, under the claim, as that run's", async () => {
    const { c, mini, data, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    const cap = mini.cap;
    mini.cap = (async (service: string, op: string, arg?: any) => {
      const removes = service === "storage.kv" && op === "compareExchange" && arg.key === `send-outbox:${id}` && Array.isArray(arg.replacement.value) && !arg.replacement.value.length;
      if (removes && runHolds(data, id)) throw new Error("storage hiccup");
      return cap(service, op, arg);
    }) as typeof mini.cap;
    await c.send("once");
    await c.session.idle();
    expect(requests).toHaveLength(1);
    expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([]);
    await unclaimed(data, id);
    expect(await mini.kv.get(`conv-lock:${id}`)).toBeUndefined();
    expect(c.state.failedSend).toBeUndefined();
    c.dispose();
  });

  it("a message shown unadmitted and admitted by a run since is never handed back as unsent", async () => {
    const { c, mini, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    const entry = { id: "out_stale", text: "do it once", attachments: [] };
    await mini.kv.set(`send-outbox:${id}`, [entry]);
    const other = new Controller(mini as never, c.init);
    await other.load({ conversationId: id });
    expect(other.state.failedSend).toMatchObject({ id: "out_stale" });
    expect(other.state.failedSend?.admitted).toBeUndefined();
    // A run elsewhere (another instance) admitted it after this view showed it, and let its claim go uncleanly.
    await mini.kv.set(`send-outbox:${id}`, [{ ...entry, admitted: "run_elsewhere" }]);
    await other.restoreFailedSend();
    expect(other.state.prefill).toBeUndefined();
    expect(other.state.error).toContain("handed to a run after it was shown");
    expect(other.state.failedSend).toMatchObject({ id: "out_stale", admitted: "run_elsewhere" });
    expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([{ ...entry, admitted: "run_elsewhere" }]);
    await other.send("do it once");
    expect(requests).toHaveLength(0);
    c.dispose(); other.dispose();
  });

  it("a message shown unadmitted is not restored while another view's run holds the claim, so it runs once", async () => {
    const { c, mini, data, requests } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    const other = new Controller(mini as never, c.init);
    await other.load({ conversationId: id });
    const [claimAt, claiming] = deferred();
    const [claimGate, letClaim] = deferred();
    const [runAt, runGoing] = deferred();
    const [runGate, letRun] = deferred();
    const stream = mini.capStream;
    mini.capStream = async function* (...args) { runGoing(); await runGate; yield* stream(...args); };
    const cap = mini.cap;
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg.key === `conv-lock:${id}` && arg.replacement.value?.id?.startsWith("run_")) { claiming(); await claimGate; }
      return cap(service, op, arg);
    }) as typeof mini.cap;
    try {
      await c.send("act once");
      await claimAt;
      await other.open(id);
      expect(other.state.failedSend).toMatchObject({ text: "act once" });
      expect(other.state.failedSend?.admitted).toBeUndefined();
      letClaim();
      await runAt; // admitted now, its run holding the claim
      await other.restoreFailedSend();
      expect(other.state.prefill).toBeUndefined();
      expect(other.state.error).toContain("Could not restore that message");
      letRun();
      await c.session.idle();
      await unclaimed(data, id);
      await other.restoreFailedSend(); // still the stale unadmitted copy on screen: delivered and settled since
      expect(other.state.prefill).toBeUndefined();
      expect(other.state.error).toContain("already settled elsewhere");
      expect(other.state.failedSend).toBeUndefined();
      expect(requests).toHaveLength(1);
    } finally { letClaim(); letRun(); await c.session.idle(); c.dispose(); other.dispose(); }
  });

  it("a failed run's delayed journal read never shows over a newer state after the chat was left and reopened", async () => {
    const { c, mini } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    let armed = false;
    const [readAt, reading] = deferred();
    const [readGate, letRead] = deferred();
    mini.capStream = async function* () { armed = true; throw new Error("model down"); };
    const get = mini.kv.get;
    mini.kv.get = async (k: string) => {
      const v = await get(k);
      // The failed run's view reads the journal as it is now (its entry, marked admitted), then is slow to show it.
      if (armed && k === `send-outbox:${id}`) { armed = false; reading(); await readGate; }
      return v;
    };
    const sess = c.session;
    try {
      await c.send("x");
      await readAt;
      c.newChat();
      await mini.kv.set(`send-outbox:${id}`, []); // settled elsewhere meanwhile
      expect(await c.open(id)).toBe(true);
      expect(c.state.failedSend).toBeUndefined();
      letRead();
      await sess.idle();
      expect(c.state.conv?.id).toBe(id);
      expect(c.state.failedSend).toBeUndefined();
    } finally { letRead(); await sess.idle(); c.dispose(); }
  });

  it("a failed run's delayed journal read never shows over what this view showed since", async () => {
    const { c, mini } = await make();
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    let armed = false;
    const [readAt, reading] = deferred();
    const [readGate, letRead] = deferred();
    mini.capStream = async function* () { armed = true; throw new Error("model down"); };
    const get = mini.kv.get;
    mini.kv.get = async (k: string) => {
      const v = await get(k);
      if (armed && k === `send-outbox:${id}`) { armed = false; reading(); await readGate; }
      return v;
    };
    const sess = c.session;
    try {
      await c.send("x");
      await readAt;
      // Another view settled it and this one showed that (a cancel, discard or restore here publishes the same way).
      await mini.kv.set(`send-outbox:${id}`, []);
      c.set({ failedSend: undefined });
      letRead();
      await sess.idle();
      expect(c.state.failedSend).toBeUndefined();
    } finally { letRead(); await sess.idle(); c.dispose(); }
  });
});

describe("sends are reserved in storage before they go out, and kept unsent messages stay with their chat", () => {
  it("does not leave the open chat when a kept-draft Restore button is stale", async () => {
    const { c, done } = await make();
    await c.createBot("Keep this bot open");
    const chat = c.state.conv?.id;
    expect(chat).toBeDefined();
    try {
      await c.restoreRecovered("already-restored-in-another-view");
      expect(c.state.conv?.id).toBe(chat);
      expect(c.state.info).toContain("already restored or discarded");
    } finally { await done(); }
  });

  const RECOVERED = "ui:recoveredDrafts";
  type Rec = { id: string; kind?: string; text: string; attachments: unknown[]; owner?: string; leaseUntil?: number; convId?: string; fromConv?: string; dispatch?: number };
  type Made = Awaited<ReturnType<typeof make>>;
  const recs = (data: Map<string, unknown>) => (data.get(RECOVERED) ?? []) as Rec[];
  const me = (c: Controller) => (c as unknown as { unsent: { me: string } }).unsent.me;
  const flush = (c: Controller) => (c as unknown as { unsent: { flush(): Promise<void> } }).unsent.flush();
  /** Record `id`'s holder stopped renewing it (crashed or suspended): its lease has lapsed. */
  const lapse = (data: Map<string, unknown>, id: string) => data.set(RECOVERED, recs(data).map((r) => (r.id === id ? { ...r, leaseUntil: Date.now() - 1 } : r)));
  const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
  /** Hold compare-and-swaps of the unsent list that `match` picks until released. */
  const gateUnsent = (m: Made, match: (next: Rec[]) => boolean) => {
    const cap = m.mini.cap;
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    let once = false;
    m.mini.cap = (async (service: string, op: string, arg?: any) => {
      if (!once && service === "storage.kv" && op === "compareExchange" && arg.key === RECOVERED && match((arg.replacement.value ?? []) as Rec[])) {
        once = true;
        entered();
        await gate;
      }
      return cap(service, op, arg);
    }) as typeof m.mini.cap;
    return { started, release };
  };
  const chip = (label: string) => ({ kind: "terminal" as const, label, text: `${label} output` });
  /** Poll until `f` gives something truthy (or fail after a while). */
  const waitFor = async <T,>(f: () => T | Promise<T>): Promise<NonNullable<T>> => {
    for (let i = 0; i < 200; i++) {
      const v = await f();
      if (v) return v as NonNullable<T>;
      await wait(5);
    }
    throw new Error("timed out waiting");
  };
  /** Hold the next model request until released (a run going on). */
  const holdModel = (m: Made) => {
    const stream = m.mini.capStream;
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    let first = true;
    m.mini.capStream = async function* (...a: Parameters<typeof stream>) {
      if (first) { first = false; entered(); await gate; }
      yield* stream(...a);
    } as typeof stream;
    return { started, release };
  };
  afterEach(() => { vi.restoreAllMocks(); });

  it("a new chat's message is durably saved before its session gets it: a crash at the hand-off leaves it, as possibly sent, never auto-restored", async () => {
    const m = await make();
    const { c, data } = m;
    let atHandOff: Rec[] | undefined;
    const send = AgentSession.prototype.send;
    vi.spyOn(AgentSession.prototype, "send").mockImplementation(function (this: AgentSession, ...a: Parameters<AgentSession["send"]>) {
      atHandOff ??= structuredClone(recs(data));
      return send.apply(this, a);
    });
    expect(await c.send("Plan the launch")).toBe(true);
    expect(atHandOff?.map((r) => [r.kind, r.text, r.owner === me(c)])).toEqual([["sending", "Plan the launch", true]]);
    await c.session.idle();
    c.dispose();
    // The view had crashed at the hand-off: what it left, once its lease lapses, is offered as possibly sent.
    const next = await make();
    next.data.set(RECOVERED, atHandOff!.map((r) => ({ ...r, leaseUntil: Date.now() - 1 })));
    await (next.c as unknown as { unsent: { load(): Promise<void> } }).unsent.load();
    expect(next.c.state.recovered.map((r) => [r.kind, r.text])).toEqual([["sending", "Plan the launch"]]);
    next.c.newChat();
    await wait(20);
    expect(await next.c.draftOf(undefined)).toBe("");
    expect(next.c.state.recovered).toHaveLength(1);
    next.c.dispose();
  });

  it("a new chat's message whose record cannot be saved first is not sent", async () => {
    const m = await make();
    const cap = m.mini.cap;
    m.mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg.key === RECOVERED) throw new Error("storage offline");
      return cap(service, op, arg);
    }) as typeof m.mini.cap;
    expect(await m.c.send("Plan the launch")).toBeUndefined();
    expect(m.requests).toHaveLength(0);
    expect(m.c.state.error).toContain("was not sent");
    expect(await m.c.store.listConversations()).toEqual([]);
    m.c.dispose();
  });

  it("a send from a record this view lost to a take-over, already reconciled away before the reservation, is refused: a missing token is a tombstone", async () => {
    const d = new Map<string, unknown>();
    const kv = {
      get: async <T,>(k: string) => structuredClone(d.get(k)) as T | undefined,
      set: async (k: string, v: unknown) => void d.set(k, structuredClone(v)),
      compareExchange: async (k: string, expected: unknown, next: unknown) => {
        if (JSON.stringify(d.get(k)) !== JSON.stringify(expected)) return false;
        if (next === undefined) d.delete(k); else d.set(k, structuredClone(next));
        return true;
      },
    };
    const host = (owned: Map<string, UnsentContent>) => ({ owned: () => owned, changed() {}, failed() {}, lost: vi.fn() });
    const t = 1_000_000;
    const hostA = host(new Map([["r1", { kind: "draft", text: "Hi", attachments: [] }]]));
    const a = new UnsentStore(kv, hostA, () => t);
    await a.flush();
    // The send begins (its fence taken), and then waits (a skill being read, a slow journal write)...
    const fence = a.fence("r1");
    // ...while another view, whose clock says the lease lapsed, takes the record over, and this view's next write finds
    // it fenced off and forgets its token.
    const b = new UnsentStore(kv, host(new Map()), () => t + LEASE_MS + 1);
    await b.load();
    expect("rec" in (await b.claim("r1"))).toBe(true);
    await a.flush();
    expect(hostA.lost).toHaveBeenCalled();
    expect(await a.reserve(fence, { text: "Hi", attachments: [], attempt: { id: "att" } })).toEqual({ ok: false, why: "lost" });
    expect((d.get(UNSENT_KEY) as { id: string }[]).map((r) => r.id)).toEqual(["r1"]);
    // Sent or discarded there, the record is gone from storage: its absence is not "nothing to fence" either.
    expect(await b.discard("r1")).toBe("done");
    expect(await a.reserve(a.fence("r1"), { text: "Hi", attachments: [], attempt: { id: "att" } })).toEqual({ ok: false, why: "lost" });
    expect(d.get(UNSENT_KEY)).toEqual([]);
    await a.close(); await b.close();
  });

  it("a view suspended after its reservation, whose attempt another view took over meanwhile, never sends it: its admission fails", async () => {
    const m = await make();
    const { c, mini, data } = m;
    // The admission (the attempt marked as on its way) is held, as a page suspended between reserving and sending.
    const g = gateUnsent(m, (next) => next.some((r) => r.kind === "sending" && !!r.dispatch));
    expect(await c.send("Plan the launch")).toBe(true);
    await g.started;
    const attempt = recs(data).find((r) => r.kind === "sending")!;
    expect(attempt).toMatchObject({ text: "Plan the launch", owner: me(c) });
    // Its lease lapsed (however long it slept, whatever the clocks say) and another view took the attempt over.
    lapse(data, attempt.id);
    const other = new Controller(mini as never, c.init);
    await other.load({ openLast: false });
    await other.restoreRecovered(attempt.id);
    expect(recs(data).find((r) => r.id === attempt.id)?.owner).toBe(me(other));
    g.release();
    await c.session.idle();
    await wait(20);
    expect(m.requests).toHaveLength(0);
    expect(c.state.error).toContain("not sent");
    expect(recs(data).find((r) => r.id === attempt.id)?.owner).toBe(me(other));
    c.dispose(); other.dispose();
  });

  it("a send whose attempt nobody took goes out however long the view was suspended: no clock decides it", async () => {
    const m = await make();
    const g = gateUnsent(m, (next) => next.some((r) => r.kind === "sending" && !!r.dispatch));
    expect(await m.c.send("Plan the launch")).toBe(true);
    await g.started;
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_000);
    g.release();
    await m.c.session.idle();
    expect(m.requests).toHaveLength(1);
    m.c.dispose();
  });

  it("two sends of the same draft from one view, begun together, send it once", async () => {
    const m = await make();
    const { c, data } = m;
    c.saveDraft(undefined, "Ship it");
    await flush(c);
    expect(recs(data).map((r) => [r.text, r.owner === me(c)])).toEqual([["Ship it", true]]);
    const [a, b] = await Promise.all([c.send("Ship it", { fromDraft: true }), c.send("Ship it", { fromDraft: true })]);
    expect([a, b].filter((x) => x === true)).toHaveLength(1);
    await c.session.idle();
    await wait(20);
    expect(m.requests).toHaveLength(1);
    c.dispose();
  });

  it("a steering message stays saved until its run saved it with the chat: a crash before then leaves it for that chat", async () => {
    const m = await make();
    const { c, data } = m;
    expect(await c.send("hello")).toBe(true);
    await c.session.idle();
    const id = c.state.conv!.id;
    const model = holdModel(m);
    expect(await c.send("Write the report")).toBe(true);
    await model.started;
    expect(await c.send("Also cite sources", { how: "steer" })).toBe(true);
    await waitFor(() => recs(data).some((r) => r.text === "Also cite sources" && !!r.dispatch));
    // (Every write the steer caused has landed: it is still saved while its run has not saved it.)
    await flush(c);
    await wait(20);
    await flush(c);
    const atCrash = structuredClone(recs(data));
    expect(atCrash.find((r) => r.text === "Also cite sources")).toMatchObject({ kind: "sending", fromConv: id, owner: me(c) });
    model.release();
    await c.session.idle();
    await flush(c);
    expect(m.requests.some((r) => lastUser(r).includes("Also cite sources") || JSON.stringify(r.messages).includes("Also cite sources"))).toBe(true);
    expect(recs(data).filter((r) => r.kind === "sending")).toEqual([]);
    c.dispose();
    // Had the view crashed before its run saved the steer: once its lease lapses it is offered, as possibly sent, for its chat.
    const next = await make();
    next.data.set(RECOVERED, atCrash.filter((r) => r.kind === "sending").map((r) => ({ ...r, leaseUntil: Date.now() - 1 })));
    await next.c.refreshUnsent();
    expect(next.c.state.recovered.map((r) => [r.kind, r.text, r.fromConv])).toEqual([["sending", "Also cite sources", id]]);
    next.c.dispose();
  });

  /** Hold the new chat's first save (the compare-and-swap of its `conv:` record) until released, then fail it or let it through. */
  const holdFirstSave = (m: Made) => {
    const cap = m.mini.cap;
    let entered!: () => void, release!: (fail: boolean) => void;
    const started = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<boolean>((r) => { release = r; });
    let first = true;
    m.mini.cap = (async (service: string, op: string, arg?: any) => {
      if (first && service === "storage.kv" && op === "compareExchange" && String(arg?.key).startsWith("conv:") && arg.replacement?.present) {
        first = false;
        entered();
        if (await gate) throw new Error("disk full");
      }
      return cap(service, op, arg);
    }) as typeof cap;
    return { started, release };
  };

  /** Hold the admission of the next steering message until released: its run may end before it is answered. */
  const holdSteerAdmission = () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const send = AgentSession.prototype.send;
    vi.spyOn(AgentSession.prototype, "send").mockImplementation(function (this: AgentSession, ...a: Parameters<AgentSession["send"]>) {
      const admit = a[4];
      if (a[2] === "steer" && admit) a[4] = async () => { await gate; return admit(); };
      return send.apply(this, a);
    });
    return { release };
  };

  it("a steer still being admitted when a new chat's first save fails is kept, with its chips, as possibly sent: never dropped", async () => {
    const m = await make();
    const { c, data } = m;
    const save = holdFirstSave(m);
    expect(await c.send("Plan the launch")).toBe(true);
    await save.started;
    const admission = holdSteerAdmission();
    expect(await c.send("Also cite sources", { how: "steer", attachments: [chip("t1")] })).toBe(true);
    await flush(c);
    // Had the view crashed here: its attempt is saved, with its chips, and offered once its lease lapses.
    const atCrash = structuredClone(recs(data));
    expect(atCrash.find((r) => r.text === "Also cite sources")).toMatchObject({ kind: "sending", attachments: [chip("t1")], owner: me(c) });
    // The run fails before its chat was ever saved, while the steer's admission is still unanswered.
    save.release(true);
    await waitFor(() => !c.state.session.running);
    await flush(c);
    admission.release();
    await waitFor(async () => { await flush(c); return recs(data).some((r) => r.text === "Also cite sources" && !r.owner); });
    await wait(20);
    await flush(c);
    const kept = recs(data).find((r) => r.text === "Also cite sources")!;
    // Unowned (so any view offers it), possibly sent, with its chips.
    expect(kept).toMatchObject({ kind: "sending", attachments: [chip("t1")] });
    expect(kept.owner).toBeUndefined();
    // The failed first message is back in the composer (the new chat on screen), the steer kept apart from it.
    expect(await c.draftOf(undefined)).toBe("Plan the launch");
    expect(await c.store.listConversations()).toEqual([]);
    expect(c.state.error).toContain("kept under Unsent messages");
    // It never reached a model, and nothing sends it on its own later.
    await wait(30);
    expect(m.requests).toHaveLength(0);
    c.dispose();
    const next = await make();
    next.data.set(RECOVERED, recs(data));
    await next.c.refreshUnsent();
    expect(next.c.state.recovered.find((r) => r.text === "Also cite sources")).toMatchObject({ kind: "sending", attachments: [chip("t1")] });
    next.c.dispose();
    const crashed = await make();
    crashed.data.set(RECOVERED, atCrash.map((r) => ({ ...r, leaseUntil: Date.now() - 1 })));
    await crashed.c.refreshUnsent();
    expect(crashed.c.state.recovered.find((r) => r.text === "Also cite sources")).toMatchObject({ kind: "sending", attachments: [chip("t1")] });
    crashed.c.dispose();
  });

  it("a steer admitted while a new chat's first save is held, which the run never took, is kept with its chips when that save fails", async () => {
    const m = await make();
    const { c, data } = m;
    const save = holdFirstSave(m);
    expect(await c.send("Plan the launch")).toBe(true);
    await save.started;
    expect(await c.send("Also cite sources", { how: "steer", attachments: [chip("t1")] })).toBe(true);
    await waitFor(() => recs(data).some((r) => r.text === "Also cite sources" && !!r.dispatch));
    save.release(true);
    await waitFor(() => !c.state.session.running);
    await waitFor(async () => { await flush(c); return recs(data).some((r) => r.text === "Also cite sources" && !r.owner); });
    const kept = recs(data).find((r) => r.text === "Also cite sources")!;
    // Never taken by the run (it failed before it took any): known not sent, so restored without a resolution.
    expect(kept).toMatchObject({ kind: "failed", attachments: [chip("t1")] });
    expect(kept.dispatch).toBeUndefined();
    expect(m.requests.some((r) => JSON.stringify(r.messages).includes("Also cite sources"))).toBe(false);
    c.dispose();
  });

  it("a steer sent into a new chat stopped before its first save is kept with its chips, never sent on its own", async () => {
    const m = await make();
    const { c, data } = m;
    const save = holdFirstSave(m);
    expect(await c.send("Plan the launch")).toBe(true);
    await save.started;
    const admission = holdSteerAdmission();
    expect(await c.send("Also cite sources", { how: "steer", attachments: [chip("t1")] })).toBe(true);
    c.stop();
    save.release(true);
    await waitFor(() => !c.state.session.running);
    await flush(c);
    admission.release();
    await waitFor(async () => { await flush(c); return recs(data).some((r) => r.text === "Also cite sources" && !r.owner); });
    expect(recs(data).find((r) => r.text === "Also cite sources")).toMatchObject({ kind: "sending", attachments: [chip("t1")] });
    await wait(30);
    expect(m.requests).toHaveLength(0);
    c.dispose();
  });

  it("messages queued in a new chat behind its first are saved for that chat once it exists", async () => {
    const m = await make();
    const { c, data } = m;
    const model = holdModel(m);
    // The new chat's first save is held: its run has not saved the chat yet when the second message is queued.
    const cap = m.mini.cap;
    let entered!: () => void, release!: () => void;
    const saving = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    let once = false;
    m.mini.cap = (async (service: string, op: string, arg?: any) => {
      if (!once && service === "storage.kv" && op === "compareExchange" && String(arg?.key).startsWith("conv:")) { once = true; entered(); await gate; }
      return cap(service, op, arg);
    }) as typeof cap;
    expect(await c.send("First")).toBe(true);
    await saving;
    expect(c.session.snapshot.running).toBe(true);
    expect(await c.send("Second", { how: "queue" })).toBe(true);
    await flush(c);
    const before = recs(data).find((r) => r.text === "Second")!;
    expect(before.fromConv).toBeUndefined();
    release();
    await model.started;
    const chat = await waitFor(async () => (await c.store.listConversations())[0]?.id);
    await flush(c);
    await waitFor(() => recs(data).find((r) => r.text === "Second")?.fromConv);
    expect(recs(data).find((r) => r.text === "Second")).toMatchObject({ kind: "sending", fromConv: chat, owner: me(c) });
    model.release();
    await c.session.idle();
    await flush(c);
    expect(m.requests).toHaveLength(2);
    expect(recs(data).filter((r) => r.kind === "sending")).toEqual([]);
    c.dispose();
  });

  it("a bot message not sent here is not said to be cleared while another dispatch holds the bot's claim, and stays in the journal", async () => {
    const m = await make();
    const { c, mini, data, requests } = m;
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    c.applyLaunch(parseLaunch({ attachments: [chip("ctx")] }));
    await flush(c);
    const held = recs(data).find((r) => r.convId === id)!;
    const cap = mini.cap;
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg.key === `send-outbox:${id}` && Array.isArray(arg.replacement.value) && arg.replacement.value.length) { entered(); await gate; }
      return cap(service, op, arg);
    }) as typeof mini.cap;
    const sending = c.send("Go");
    await started;
    // Another view takes the draft over, and another dispatch (a worker's run of this bot) claims the bot meanwhile.
    lapse(data, held.id);
    const other = new Controller(mini as never, c.init);
    await other.load({ conversationId: id });
    data.set(`conv-lock:${id}`, { id: "run_elsewhere", at: Date.now() });
    release();
    expect(await sending).toBeUndefined();
    await wait(20);
    expect(requests).toHaveLength(0);
    // Not cleared behind that run's back (it checks the journal under its claim): the entry stays, and the person is told.
    expect(((await mini.kv.get(`send-outbox:${id}`)) as { text: string }[]).map((q) => q.text)).toEqual(["Go"]);
    expect(c.state.error).toContain("may still be delivered");
    expect(data.get(`conv-lock:${id}`)).toMatchObject({ id: "run_elsewhere" });
    c.dispose(); other.dispose();
  });

  it("a bot message whose journal write is paused while another view takes its draft over is not sent, and leaves the journal", async () => {
    const m = await make();
    const { c, mini, data, requests } = m;
    await c.createBot("Scout");
    const id = c.state.conv!.id;
    c.applyLaunch(parseLaunch({ attachments: [chip("ctx")] }));
    await flush(c);
    const held = recs(data).find((r) => r.convId === id)!;
    expect(held.owner).toBe(me(c));
    const cap = mini.cap;
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg.key === `send-outbox:${id}` && Array.isArray(arg.replacement.value) && arg.replacement.value.length) { entered(); await gate; }
      return cap(service, op, arg);
    }) as typeof mini.cap;
    const sending = c.send("Go");
    await started;
    // While the journal write hangs, this view's lease lapses and a second view opens the chat and takes the draft over.
    lapse(data, held.id);
    const other = new Controller(mini as never, c.init);
    await other.load({ conversationId: id });
    expect(other.state.attachments).toEqual([chip("ctx")]);
    expect(recs(data).find((r) => r.id === held.id)?.owner).toBe(me(other));
    release();
    expect(await sending).toBeUndefined();
    await wait(20);
    expect(requests).toHaveLength(0);
    expect(await mini.kv.get(`send-outbox:${id}`)).toEqual([]);
    expect(c.state.error).toContain("was not sent");
    expect(recs(data).find((r) => r.id === held.id)?.owner).toBe(me(other));
    c.dispose(); other.dispose();
  });

  it("a send from a draft this view held through atomic writes fails closed once storage stops supporting them", async () => {
    const m = await make();
    const { c, data } = m;
    c.saveDraft(undefined, "Ship it");
    await flush(c);
    expect(recs(data).map((r) => [r.text, r.owner === me(c)])).toEqual([["Ship it", true]]);
    const cap = m.mini.cap;
    m.mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg.key === RECOVERED) return {};
      return cap(service, op, arg);
    }) as typeof m.mini.cap;
    expect(await c.send("Ship it", { fromDraft: true })).toBeUndefined();
    expect(m.requests).toHaveLength(0);
    expect(c.state.error).toContain("was not sent");
    expect(await c.draftOf(undefined)).toBe("Ship it");
    c.dispose();
  });

  const seededAdoption = async (extra: Partial<Rec> & { reviewedModelRoute?: string; lostImages?: number } = {}) => {
    const m = await make();
    const id = "chat-draft-reopen";
    await m.c.store.saveConversation({ id, title: "Reopen the brief", createdAt: 1, updatedAt: 1, history: [], items: [] });
    const saved = { id: "kept_reopen", kind: "draft", text: "Older recovered wording", attachments: [chip("Recovered brief")],
      at: 1, convId: id, ...extra };
    m.data.set(RECOVERED, [saved]);
    await m.c.refreshUnsent();
    const exactHeld = () => recs(m.data).find(r => r.id === saved.id);
    return { ...m, id, saved, exactHeld };
  };

  it.each(["ordinary", "reviewed"] as const)("P3841 does not replace an unreadable draft while reopening an %s recovery", async kind => {
    const route = kind === "reviewed" ? { reviewedModelRoute: "provider::model", lostImages: 1 } : {};
    const { c, id, saved, exactHeld, requests } = await seededAdoption(route);
    await c.store.setDraft(id, "Newer saved wording");
    const getDraft = vi.spyOn(c.store, "getDraft").mockRejectedValueOnce(new Error("Transient fixture read failure"));
    try {
      expect(await c.open(id)).toBe(true);
      await c.flushDrafts();
      expect(await c.store.getDraft(id), "an unreadable draft is not known empty").toBe("Newer saved wording");
      expect(exactHeld(), "keep the whole original recovered entry").toMatchObject({
        id: saved.id, fromConv: id, text: saved.text, attachments: saved.attachments, ...route,
      });
      expect(exactHeld()?.owner).toBeUndefined();
      expect(c.state.attachments).toEqual([]);
      expect(c.state.prefill).toBeUndefined();
      expect(requests).toEqual([]);
    } finally { getDraft.mockRestore(); await c.dispose(); }
  });

  it("P3841 preserves a newer durable draft saved by a second pane during the first pane’s read", async () => {
    const { c, mini, id, saved, exactHeld, requests } = await seededAdoption();
    const read = c.store.getDraft.bind(c.store);
    const other = new Controller(mini as never, c.init);
    let started!: () => void, release!: () => void;
    const seen = new Promise<void>(resolve => { started = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    const getDraft = vi.spyOn(c.store, "getDraft").mockImplementationOnce(async key => {
      const first = await read(key);
      expect(first).toBe("");
      started();
      await held;
      return first;
    });
    const opening = c.open(id);
    try {
      await seen;
      await other.store.setDraft(id, "Second pane's newer wording");
      release();
      expect(await opening).toBe(true);
      await c.flushDrafts();
      expect(await read(id), "an old empty read must not overwrite a newer durable draft").toBe("Second pane's newer wording");
      expect(exactHeld(), "keep the whole original recovered entry").toMatchObject({
        id: saved.id, fromConv: id, text: saved.text, attachments: saved.attachments,
      });
      expect(exactHeld()?.owner).toBeUndefined();
      expect(c.state.attachments).toEqual([]);
      expect(requests).toEqual([]);
    } finally { release(); await opening; getDraft.mockRestore(); await other.dispose(); await c.dispose(); }
  });

  it.each(["denied", "unsupported", "lost reply after commit"] as const)(
    "P3841 keeps the exact whole recovery when the atomic adoption is %s", async mode => {
      const { c, mini, id, saved, exactHeld, requests } = await seededAdoption();
      const cap = mini.cap.bind(mini);
      const store = vi.spyOn(mini.kv, "set");
      const exchange = vi.spyOn(mini, "cap").mockImplementation(async (service, op, arg) => {
        if (service !== "storage.kv" || op !== "compareExchange" || arg.key !== K.draft(id)) return cap(service, op, arg);
        expect(arg).toMatchObject({ expectedWorkspace: "local:w", replacement: { present: true, value: saved.text }, expected: { present: false } });
        if (mode === "denied") return { swapped: false };
        if (mode === "unsupported") return {};
        await cap(service, op, arg);
        throw new Error("Fixture successfully stored the draft but lost the reply");
      });
      try {
        expect(await c.open(id)).toBe(true);
        await c.flushDrafts();
        expect(exactHeld(), "keep the whole original recovered entry").toMatchObject({
          id: saved.id, fromConv: id, text: saved.text, attachments: saved.attachments,
        });
        expect(exactHeld()?.owner).toBeUndefined();
        expect(c.state.attachments).toEqual([]);
        expect(await c.store.getDraft(id)).toBe(mode === "lost reply after commit" ? saved.text : "");
        expect(exchange.mock.calls.filter(([, , value]) => value?.key === K.draft(id))).toHaveLength(1);
        expect(store.mock.calls.some(([key]) => key === K.draft(id))).toBe(false);
        expect(requests).toEqual([]);
      } finally { exchange.mockRestore(); store.mockRestore(); await c.dispose(); }
    },
  );

  it.each(["confirmed absent", "attachments only"] as const)(
    "P3841 keeps ordinary unsent adoption working when the local draft is %s", async mode => {
      const { c, mini, id, saved, exactHeld, requests } = await seededAdoption(mode === "attachments only" ? { text: "" } : {});
      const exchange = vi.spyOn(mini, "cap");
      try {
        expect(await c.open(id)).toBe(true);
        await c.flushDrafts();
        expect(await c.store.getDraft(id)).toBe(saved.text);
        expect(c.state.attachments).toEqual(saved.attachments);
        expect(exactHeld()).toMatchObject({ convId: id, text: "", attachments: saved.attachments, owner: me(c) });
        expect(requests).toEqual([]);
        if (mode === "attachments only") expect(exchange.mock.calls.filter(([, , value]) => value?.key === K.draft(id))).toEqual([]);
      } finally { exchange.mockRestore(); await c.dispose(); }
    },
  );

  const seededExplicitRestore = () => seededAdoption({ convId: undefined, fromConv: "chat-draft-reopen" });

  it("P3843 a deliberate Restore does not mistake an unreadable draft for empty", async () => {
    const { c, id, saved, exactHeld, requests } = await seededExplicitRestore();
    await c.store.setDraft(id, "Newer saved wording");
    const failure = new Error("Fixture saved draft read unavailable");
    const read = vi.spyOn(c.store, "getDraft").mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);
    try {
      await c.restoreRecovered(saved.id);
      read.mockRestore();
      await c.flushDrafts();
      expect(c.state.conv?.id).toBe(id);
      expect(await c.store.getDraft(id), "an unreadable draft must not be overwritten by Restore").toBe("Newer saved wording");
      expect(exactHeld()).toMatchObject({ text: saved.text, attachments: saved.attachments, fromConv: id });
      expect(exactHeld()?.owner).toBeUndefined();
      expect(c.state.prefill).toBeUndefined();
      expect(c.state.error).toContain("Could not check this chat’s draft");
      expect(c.state.attachments).toEqual([]);
      expect(requests).toEqual([]);
    } finally { read.mockRestore(); await c.dispose(); }
  });

  it("P3843 a second pane saving during the last explicit Restore read keeps its newer words", async () => {
    const { c, mini, id, saved, exactHeld, requests } = await seededExplicitRestore();
    const other = new Controller(mini as never, c.init);
    const get = c.store.getDraft.bind(c.store);
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const paused = new Promise<void>(resolve => { release = resolve; });
    const read = vi.spyOn(c.store, "getDraft").mockImplementationOnce(get).mockImplementationOnce(async key => {
      const older = await get(key);
      expect(older).toBe("");
      entered();
      await paused;
      return older;
    });
    const restoring = c.restoreRecovered(saved.id);
    try {
      await started;
      await other.store.setDraft(id, "A second pane's words");
      release();
      await restoring;
      await c.flushDrafts();
      expect(c.state.conv?.id).toBe(id);
      expect(await c.store.getDraft(id), "the final empty read cannot authorize overwriting a concurrent draft").toBe("A second pane's words");
      expect(exactHeld()).toMatchObject({ text: saved.text, attachments: saved.attachments, fromConv: id });
      expect(exactHeld()?.owner).toBeUndefined();
      expect(c.state.attachments).toEqual([]);
      expect(c.state.prefill).toBeUndefined();
      expect(requests).toEqual([]);
    } finally { release(); await restoring; read.mockRestore(); await other.dispose(); await c.dispose(); }
  });

  it("P3843 an unsupported named-chat Restore refuses without a fallback write and can be retried", async () => {
    const { c, mini, id, saved, exactHeld, requests } = await seededExplicitRestore();
    const cap = mini.cap.bind(mini);
    const exchange = vi.spyOn(mini, "cap").mockImplementation((kind, op, arg) =>
      kind === "storage.kv" && op === "compareExchange" && arg.key === K.draft(id) ? Promise.resolve({}) : cap(kind, op, arg));
    const set = vi.spyOn(mini.kv, "set");
    try {
      await c.restoreRecovered(saved.id);
      await c.flushDrafts();
      expect(await c.store.getDraft(id), "no unconditional Restore fallback on an unsupported CAS").toBe("");
      expect(exactHeld()).toMatchObject({ text: saved.text, attachments: saved.attachments, fromConv: id });
      expect(exactHeld()?.owner).toBeUndefined();
      expect(c.state.attachments).toEqual([]);
      expect(c.state.prefill).toBeUndefined();
      exchange.mockRestore();
      await c.restoreRecovered(saved.id);
      await c.flushDrafts();
      expect(await c.store.getDraft(id)).toBe(saved.text);
      expect(exactHeld()).toMatchObject({ convId: id, text: "", attachments: saved.attachments, owner: me(c) });
      expect(c.state.attachments).toEqual(saved.attachments);
      expect(c.state.prefill).toMatchObject({ text: saved.text, readSaved: true });
      expect(set.mock.calls.some(([key]) => key === K.draft(id))).toBe(false);
      expect(requests).toEqual([]);
    } finally { exchange.mockRestore(); set.mockRestore(); await c.dispose(); }
  });

  it("words kept for a chat that has a different draft of its own are kept as a message of their own for that chat", async () => {
    const m = await make();
    expect(await m.c.send("hello")).toBe(true);
    await m.c.session.idle();
    const id = m.c.state.conv!.id;
    await m.c.store.setDraft(id, "Current words");
    m.c.dispose();
    m.data.set(RECOVERED, [{ id: "kept_1", kind: "draft", text: "Recovered words", attachments: [chip("a")], at: 1, convId: id }]);
    const b = new Controller(m.mini as never, m.c.init);
    await b.load({ conversationId: id });
    expect(b.state.attachments).toEqual([chip("a")]);
    expect(await b.draftOf(id)).toBe("Current words");
    await flush(b);
    const stored = recs(m.data);
    expect(stored.find((r) => r.id === "kept_1")).toMatchObject({ convId: id, text: "", attachments: [chip("a")], owner: me(b) });
    const words = stored.find((r) => r.id !== "kept_1")!;
    expect(words).toMatchObject({ text: "Recovered words", attachments: [], fromConv: id });
    expect(words.convId).toBeUndefined();
    expect(b.state.recovered.map((r) => [r.text, r.fromConv])).toEqual([["Recovered words", id]]);
    // A new chat never takes it on its own.
    b.newChat();
    await wait(20);
    expect(await b.draftOf(undefined)).toBe("");
    b.dispose();
  });

  it("chips kept for a chat that turned up while it already had chips stay that chat's: never handed to a new chat, restored into the chat", async () => {
    const m = await make();
    expect(await m.c.send("hello")).toBe(true);
    await m.c.session.idle();
    const id = m.c.state.conv!.id;
    m.c.dispose();
    m.data.set(RECOVERED, [{ id: "kept_1", kind: "draft", text: "", attachments: [chip("a")], at: 1, convId: id }]);
    const b = new Controller(m.mini as never, m.c.init);
    await b.load({ openLast: false });
    // While the claim is out, chips for that chat turn up in this view.
    const g = gateUnsent(m, (next) => next.some((r) => r.id === "kept_1" && !!r.owner));
    const opening = b.open(id);
    await g.started;
    (b as unknown as { chipsOf: Map<string | undefined, unknown[]> }).chipsOf.set(id, [chip("b")]);
    g.release();
    expect(await opening).toBe(true);
    expect(b.state.attachments).toEqual([chip("b")]);
    await flush(b);
    const kept = recs(m.data).find((r) => r.id === "kept_1")!;
    expect(kept).toMatchObject({ fromConv: id, attachments: [chip("a")] });
    expect(kept.convId).toBeUndefined();
    expect(kept.owner).toBeUndefined();
    expect(b.state.recovered.map((r) => [r.id, r.fromConv])).toEqual([["kept_1", id]]);
    // A new chat does not take another chat's context on its own.
    b.newChat();
    await wait(20);
    expect(b.state.attachments).toEqual([]);
    expect(b.state.recovered.map((r) => r.id)).toEqual(["kept_1"]);
    // Restored by hand, it goes back into its chat, once that chat's composer is empty.
    await b.restoreRecovered("kept_1");
    expect(b.state.conv?.id).toBe(id);
    expect(b.state.error).toContain("Empty this chat's composer");
    b.set({ attachments: [] });
    await b.restoreRecovered("kept_1");
    expect(b.state.conv?.id).toBe(id);
    expect(b.state.attachments).toEqual([chip("a")]);
    await flush(b);
    expect(recs(m.data).find((r) => r.id === "kept_1")).toMatchObject({ convId: id, owner: me(b) });
    b.dispose();
  });

  it("an attempt admitted into a run is not taken over on a lapsed lease while its stale view runs it, and goes once", async () => {
    const m = await make();
    const { c, mini, data } = m;
    expect(await c.send("hello")).toBe(true);
    await c.session.idle();
    const model = holdModel(m);
    expect(await c.send("Write the report")).toBe(true);
    await model.started;
    // A steering message stays admitted (dispatched) until its run saved it with the chat.
    expect(await c.send("Also cite sources", { how: "steer" })).toBe(true);
    const attempt = await waitFor(() => recs(data).find((r) => r.text === "Also cite sources" && !!r.dispatch));
    // (Every write the steer caused has landed.)
    await flush(c);
    await wait(20);
    await flush(c);
    // The view running it is suspended past its lease, whatever the clocks say.
    lapse(data, attempt.id);
    const other = new Controller(mini as never, c.init);
    await other.load({ openLast: false });
    expect(other.state.recovered.map((r) => [r.id, !!r.dispatch])).toEqual([[attempt.id, true]]);
    lapse(data, attempt.id);
    await other.restoreRecovered(attempt.id);
    expect(other.state.error).toContain("may have sent it");
    await other.discardRecovered(attempt.id);
    expect(recs(data).find((r) => r.id === attempt.id)).toMatchObject({ owner: me(c), dispatch: attempt.dispatch });
    // Even resolved by the person, it is refused while it still names the view that admitted it (that view never let it
    // go and is in fact running it): neither choice is taken without the explicit warning being acknowledged.
    other.set({ error: undefined });
    await other.restoreRecovered(attempt.id, { resolve: true });
    expect(other.state.error).toContain("stopped responding without letting it go");
    other.set({ error: undefined });
    await other.discardRecovered(attempt.id, { resolve: true });
    expect(other.state.error).toContain("stopped responding without letting it go");
    expect(recs(data).find((r) => r.id === attempt.id)).toMatchObject({ owner: me(c), dispatch: attempt.dispatch });
    expect(await other.draftOf(undefined)).toBe("");
    expect(await other.draftOf(undefined)).toBe("");
    // The stale view wakes and runs it: it goes once, and its record goes once its run saved it.
    model.release();
    await c.session.idle();
    await flush(c);
    expect(m.requests.filter((r) => lastUser(r).includes("Also cite sources"))).toHaveLength(1);
    expect(recs(data).find((r) => r.id === attempt.id)).toBeUndefined();
    c.dispose(); other.dispose();
  });

  it("an admitted attempt left by a view that died is restored or discarded only when the person resolves it", async () => {
    const m = await make();
    m.c.dispose();
    m.data.set(RECOVERED, [{ id: "kept_x", kind: "sending", text: "Ship it", attachments: [], at: 1, gen: 2, dispatch: 5 }]);
    const b = new Controller(m.mini as never, m.c.init);
    await b.load({ openLast: false });
    await b.restoreRecovered("kept_x");
    expect(b.state.error).toContain("“Not sent: restore”");
    expect(await b.draftOf(undefined)).toBe("");
    expect(recs(m.data).map((r) => r.id)).toEqual(["kept_x"]);
    b.set({ error: undefined });
    await b.restoreRecovered("kept_x", { resolve: true });
    expect(await b.draftOf(undefined)).toBe("Ship it");
    await flush(b);
    const rec = recs(m.data).find((r) => r.id === "kept_x")!;
    expect(rec).toMatchObject({ owner: me(b) });
    expect(rec.dispatch).toBeUndefined();
    b.dispose();
    // "It was sent" discards one.
    m.data.set(RECOVERED, [{ id: "kept_y", kind: "sending", text: "Ship it", attachments: [], at: 1, gen: 2, dispatch: 5 }]);
    const d = new Controller(m.mini as never, m.c.init);
    await d.load({ openLast: false });
    await d.discardRecovered("kept_y");
    expect(recs(m.data).map((r) => r.id)).toEqual(["kept_y"]);
    await d.discardRecovered("kept_y", { resolve: true });
    expect(recs(m.data)).toEqual([]);
    d.dispose();
  });

  it("an admitted attempt its view never let go of is resolved only under the explicit warning; one let go of needs no more than the resolution", async () => {
    const m = await make();
    m.c.dispose();
    const held = { id: "kept_z", kind: "sending", text: "Ship it", attachments: [chip("t1")], at: 1, gen: 2, dispatch: 5, owner: "view_gone", leaseUntil: Date.now() - 1 };
    m.data.set(RECOVERED, [held]);
    const b = new Controller(m.mini as never, m.c.init);
    await b.load({ openLast: false });
    expect(b.state.recovered.map((r) => [r.id, r.owner, !!r.dispatch])).toEqual([["kept_z", "view_gone", true]]);
    await b.restoreRecovered("kept_z", { resolve: true });
    expect(b.state.error).toContain("“Restore anyway”");
    await b.discardRecovered("kept_z", { resolve: true });
    expect(recs(m.data)).toEqual([held]);
    expect(await b.draftOf(undefined)).toBe("");
    b.set({ error: undefined });
    await b.restoreRecovered("kept_z", { resolve: true, unresponsive: true });
    expect(await b.draftOf(undefined)).toBe("Ship it");
    expect(b.state.attachments).toEqual([chip("t1")]);
    await flush(b);
    const rec = recs(m.data).find((r) => r.id === "kept_z")!;
    expect(rec).toMatchObject({ owner: me(b) });
    expect(rec.dispatch).toBeUndefined();
    b.dispose();
    // "It was sent" under the warning discards it.
    m.data.set(RECOVERED, [{ ...held, id: "kept_w" }]);
    const d = new Controller(m.mini as never, m.c.init);
    await d.load({ openLast: false });
    await d.discardRecovered("kept_w", { resolve: true, unresponsive: true });
    expect(recs(m.data)).toEqual([]);
    d.dispose();
  });

  it("a message stopped while it waits for a run slot keeps its saved copy", async () => {
    const m = await make();
    const { c, data } = m;
    (m.mini.settings as Record<string, unknown>).maxConcurrentRuns = 1;
    const model = holdModel(m);
    expect(await c.send("First chat")).toBe(true);
    await model.started;
    c.newChat();
    expect(await c.send("Second chat")).toBe(true);
    await waitFor(() => c.session.snapshot.waiting);
    c.stop();
    await c.session.idle();
    await flush(c);
    await wait(20);
    await flush(c);
    expect(c.session.snapshot.queue.map((q) => q.text)).toEqual(["Second chat"]);
    expect(recs(data).find((r) => r.text === "Second chat")).toMatchObject({ kind: "sending", owner: me(c) });
    model.release();
    await wait(20);
    expect(m.requests).toHaveLength(1);
    c.dispose();
  });

  it("an open chat's typed words alone, sent twice at once, go once", async () => {
    const m = await make();
    const { c } = m;
    expect(await c.send("hello")).toBe(true);
    await c.session.idle();
    const id = c.state.conv!.id;
    c.saveDraft(id, "Again please");
    const [a, b] = await Promise.all([c.send("Again please", { fromDraft: true }), c.send("Again please", { fromDraft: true })]);
    expect([a, b].filter((x) => x === true)).toHaveLength(1);
    await c.session.idle();
    await wait(20);
    expect(m.requests).toHaveLength(2);
    // A later, newly typed message is its own draft and goes.
    c.saveDraft(id, "And more");
    expect(await c.send("And more", { fromDraft: true })).toBe(true);
    await c.session.idle();
    expect(m.requests).toHaveLength(3);
    c.dispose();
  });

  it("a new chat's typed words, sent twice at once before their first save, go once", async () => {
    const m = await make();
    const { c, data } = m;
    c.saveDraft(undefined, "Ship it");
    expect(recs(data)).toEqual([]);
    const [a, b] = await Promise.all([c.send("Ship it", { fromDraft: true }), c.send("Ship it", { fromDraft: true })]);
    expect([a, b].filter((x) => x === true)).toHaveLength(1);
    await c.session.idle();
    await wait(20);
    expect(m.requests).toHaveLength(1);
    c.dispose();
  });

  it("a message kept for a chat is not put into another chat opened while that chat's draft is read", async () => {
    const m = await make();
    expect(await m.c.send("in chat one")).toBe(true);
    await m.c.session.idle();
    const one = m.c.state.conv!.id;
    m.c.newChat();
    expect(await m.c.send("in chat two")).toBe(true);
    await m.c.session.idle();
    const two = m.c.state.conv!.id;
    m.c.dispose();
    m.data.set(RECOVERED, [{ id: "kept_1", kind: "draft", text: "Kept words", attachments: [chip("a")], at: 1, fromConv: one }]);
    const b = new Controller(m.mini as never, m.c.init);
    await b.load({ openLast: false });
    // Chat one's stored draft is read slowly once the message was claimed for it; chat two is opened meanwhile.
    const get = m.mini.kv.get;
    let entered!: () => void, release!: () => void;
    const reading = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    let once = false;
    m.mini.kv.get = async (k: string) => {
      if (!once && k === `draft:${one}` && recs(m.data).some((r) => r.id === "kept_1" && !!r.owner)) { once = true; entered(); await gate; }
      return get(k);
    };
    const restoring = b.restoreRecovered("kept_1");
    await reading;
    expect(await b.open(two)).toBe(true);
    release();
    await restoring;
    expect(b.state.conv?.id).toBe(two);
    expect(b.state.attachments).toEqual([]);
    expect(await b.draftOf(two)).toBe("");
    expect(b.state.error).toContain("Another chat was opened");
    await flush(b);
    const kept = recs(m.data).find((r) => r.id === "kept_1")!;
    expect(kept).toMatchObject({ fromConv: one, text: "Kept words" });
    expect(kept.owner).toBeUndefined();
    b.dispose();
  });

  // ---- P1: execution claims outlive a closed view while its runs go on; a partial first save; the 1 MiB shared value

  it("closing a view while its run goes on keeps the steer that run took as the view's own until the run is done: never offered unowned meanwhile", async () => {
    const m = await make();
    const { c, mini, data } = m;
    expect(await c.send("hello")).toBe(true);
    await c.session.idle();
    const model = holdModel(m);
    expect(await c.send("Write the report")).toBe(true);
    await model.started;
    expect(await c.send("Also cite sources", { how: "steer" })).toBe(true);
    const attempt = await waitFor(() => recs(data).find((r) => r.text === "Also cite sources" && !!r.dispatch));
    await flush(c);
    await wait(20);
    await flush(c);
    const session = c.session;
    await c.dispose();
    // The view is gone, its run is not: the steer stays the view's (same admission mark), not released for others.
    expect(recs(data).find((r) => r.id === attempt.id)).toMatchObject({ owner: me(c), dispatch: attempt.dispatch });
    const other = new Controller(mini as never, c.init);
    await other.load({ openLast: false });
    expect(other.state.recovered.map((r) => r.id)).not.toContain(attempt.id);
    // Even past its lease, the person's word alone does not take it: it still names the view running it.
    lapse(data, attempt.id);
    await other.refreshUnsent();
    await other.restoreRecovered(attempt.id, { resolve: true });
    expect(other.state.error).toContain("stopped responding without letting it go");
    expect(await other.draftOf(undefined)).toBe("");
    // The run ends well: the steer went once, and only then is everything let go (nothing left of it to offer).
    model.release();
    await session.idle();
    await c.settled();
    expect(m.requests.filter((r) => lastUser(r).includes("Also cite sources"))).toHaveLength(1);
    expect(recs(data).find((r) => r.id === attempt.id)).toBeUndefined();
    other.dispose();
  });

  it("a steer still being admitted when its view closes stays that view's: its admission lands, it goes once, and then it is let go", async () => {
    const m = await make();
    const { c, data } = m;
    expect(await c.send("hello")).toBe(true);
    await c.session.idle();
    const model = holdModel(m);
    expect(await c.send("Write the report")).toBe(true);
    await model.started;
    const admission = holdSteerAdmission();
    expect(await c.send("Also cite sources", { how: "steer" })).toBe(true);
    const attempt = await waitFor(() => recs(data).find((r) => r.text === "Also cite sources"));
    expect(attempt.dispatch).toBeUndefined();
    await flush(c);
    const session = c.session;
    await c.dispose();
    expect(recs(data).find((r) => r.id === attempt.id)).toMatchObject({ owner: me(c) });
    // Its admission, answered after the view closed, still holds: it was never let go of.
    admission.release();
    await waitFor(() => recs(data).find((r) => r.id === attempt.id && !!r.dispatch && r.owner === me(c)));
    model.release();
    await session.idle();
    await c.settled();
    expect(m.requests.filter((r) => lastUser(r).includes("Also cite sources"))).toHaveLength(1);
    expect(recs(data).find((r) => r.id === attempt.id)).toBeUndefined();
  });

  it("a view closed while its run goes on releases what is still queued behind it at once: never admitted, it does not go", async () => {
    const m = await make();
    const { c, data } = m;
    expect(await c.send("hello")).toBe(true);
    await c.session.idle();
    const model = holdModel(m);
    expect(await c.send("Write the report")).toBe(true);
    await model.started;
    expect(await c.send("Then summarise it", { how: "queue" })).toBe(true);
    const queued = await waitFor(() => recs(data).find((r) => r.text === "Then summarise it"));
    await flush(c);
    const session = c.session;
    await c.dispose();
    expect(recs(data).find((r) => r.id === queued.id)?.owner).toBeUndefined();
    model.release();
    await session.idle();
    await c.settled();
    expect(m.requests.some((r) => lastUser(r).includes("Then summarise it"))).toBe(false);
    expect(recs(data).find((r) => r.id === queued.id)).toMatchObject({ kind: "sending", text: "Then summarise it" });
  });

  /**
   * Fail the first run save (`run:` key) once: the chat was saved with the message just before it. Run records are
   * written by compare-and-swap (so a deletion's run tombstone can fence them), so the failure is injected there.
   */
  const failFirstRunSave = (m: Made) => {
    const cap = m.mini.cap;
    let failed = false;
    m.mini.cap = (async (service: string, op: string, arg?: any) => {
      if (!failed && service === "storage.kv" && op === "compareExchange" && String(arg?.key).startsWith("run:") && arg.replacement?.present) {
        failed = true;
        throw new Error("disk full");
      }
      return cap(service, op, arg);
    }) as typeof cap;
  };

  it("a new chat saved with its first message whose run could not be saved keeps that chat, and the message as possibly sent: never as unsent", async () => {
    const m = await make();
    const { c, data } = m;
    failFirstRunSave(m);
    expect(await c.send("Plan the launch")).toBe(true);
    const session = c.session;
    await session.idle();
    await flush(c);
    // The chat it was saved in is the one shown (its identity was known from that save).
    const id = await waitFor(() => c.state.conv?.id);
    expect(data.get(`conv:${id}`)).toBeTruthy();
    const kept = recs(data).filter((r) => r.text === "Plan the launch");
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ kind: "sending", fromConv: id });
    expect(kept[0]!.dispatch).toBeTruthy();
    expect(kept[0]!.owner).toBeUndefined();
    expect(recs(data).some((r) => r.kind === "failed")).toBe(false);
    expect(c.state.session.error).toContain("saved in the chat");
    expect(c.state.error ?? "").not.toContain("was not created");
    expect(c.state.failedSend).toBeUndefined();
    expect(await c.draftOf(undefined)).toBe("");
    // Offered for that chat as possibly sent: restoring it takes the person's word that it was not.
    expect(c.state.recovered.map((r) => [r.kind, r.text, r.fromConv])).toEqual([["sending", "Plan the launch", id]]);
    await c.restoreRecovered(kept[0]!.id);
    expect(c.state.error).toContain("may have sent it");
    // Nothing is left to replay: the chat takes the next message.
    c.set({ error: undefined });
    expect(await c.send("Next step")).toBe(true);
    await c.session.idle();
    expect(m.requests.some((r) => lastUser(r).includes("Next step"))).toBe(true);
    c.dispose();
  });

  it("an open chat's message saved with the chat whose run could not be saved is kept as possibly sent, not as a failed send to retry", async () => {
    const m = await make();
    const { c, data } = m;
    expect(await c.send("hello")).toBe(true);
    await c.session.idle();
    const id = c.state.conv!.id;
    failFirstRunSave(m);
    expect(await c.send("Second message")).toBe(true);
    await c.session.idle();
    await flush(c);
    expect(c.state.failedSend).toBeUndefined();
    expect(data.get(`failed-send:${id}`)).toBeUndefined();
    const kept = recs(data).find((r) => r.text === "Second message")!;
    expect(kept).toMatchObject({ kind: "sending", fromConv: id });
    expect(kept.dispatch).toBeTruthy();
    expect(c.state.session.error).toContain("saved in the chat");
    c.dispose();
  });

  it("a message whose images are too large for the shared 1 MiB value still goes whole; its saved copy keeps the chips without the data and says so on restore", async () => {
    const m = await make();
    const { c, data } = m;
    const LIMIT = 1_048_576;
    const cap = m.mini.cap;
    m.mini.cap = (async (service: string, op: string, arg?: any) => {
      if (service === "storage.kv" && op === "compareExchange" && arg.replacement?.present && JSON.stringify(arg.replacement.value).length > LIMIT) {
        throw Object.assign(new Error("value too large"), { code: "too_large" });
      }
      return cap(service, op, arg);
    }) as typeof cap;
    const big = "A".repeat(1_100_000);
    const image = { kind: "image" as const, label: "Big", text: "", mediaType: "image/png", data: big };
    // (The chat's first save is held, so its run has not reported and the attempt is still its only saved copy.)
    const save = holdFirstSave(m);
    c.set({ attachments: [image] });
    expect(await c.send("Describe this")).toBe(true);
    await save.started;
    await flush(c);
    const rec = recs(data).find((r) => r.text === "Describe this") as Rec & { lostImages?: number };
    expect(rec).toMatchObject({ kind: "sending", lostImages: 1, attachments: [{ kind: "image", label: "Big" }] });
    expect((rec.attachments[0] as { data?: string }).data).toBeUndefined();
    expect(JSON.stringify(data.get(RECOVERED)).length).toBeLessThan(LIMIT);
    expect(c.state.error).toContain("too large to keep in its saved copy");
    // Bounded: the copy written while it waits stays that small (every later write of it keeps it slim).
    await flush(c);
    expect(JSON.stringify(data.get(RECOVERED)).length).toBeLessThan(LIMIT);
    const atCrash = structuredClone(recs(data).find((r) => r.id === rec.id)!);
    save.release(false);
    await c.session.idle();
    // The model got the image whole, from memory.
    expect(m.requests.some((r) => JSON.stringify(r.messages).includes(big))).toBe(true);
    c.dispose();
    // Had the view crashed with it, a restore puts back its words, leaves out the image it lost, and says so.
    const { owner: _o, leaseUntil: _l, ...released } = atCrash;
    data.set(RECOVERED, [released]);
    const b = new Controller(m.mini as never, c.init);
    await b.load({ openLast: false });
    await b.restoreRecovered(rec.id, { resolve: true });
    // (Saved before its chat existed, it goes back into a new chat.)
    expect(b.state.conv).toBeUndefined();
    expect(await b.draftOf(undefined)).toBe("Describe this");
    expect(b.state.attachments).toEqual([]);
    expect(b.state.imageLoss).toBe(1);
    b.dispose();
  });
});

describe("opening run history", () => {
  it.each(["open", "inspector"].flatMap(source =>
    [true, false].flatMap(quiet =>
      ["newer result", "deleted", quiet ? "unchanged" : "append"].map(change => ({ source, change, quiet }))),
  ))("refreshes background output without overwriting newer runs ($source, $change, quiet=$quiet)", async ({ source, change, quiet }) => {
    const { c, data, done, mini } = await make();
    try {
      await c.send("seed");
      await c.session.idle();
      const [seed] = Object.values(c.state.runs);
      assert(seed);
      const task = { taskId: "job", runId: seed.id, command: "fixture", state: "running" as const, outputCursor: 0, tail: "" };
      const run = { ...seed, bgTasks: [task] };
      const key = `run:${seed.id}`;
      data.set(key, structuredClone(run));
      c.set({ runs: { [run.id]: run } });
      const cap = mini.cap;
      let reads = 0;
      let writes = 0;
      Object.assign(mini, { cap: async (service: string, op: string, args?: { key?: string }) => {
        if (service === "storage.kv" && args?.key === key && op !== "get") writes++;
        if (service === "host.process" && op === "status") return { state: "running" };
        if (service === "host.process" && op === "read") {
          reads++;
          if (change === "deleted") data.delete(key);
          if (change === "newer result") data.set(key, { ...run, title: "Newer result", bgTasks: [{ ...task, state: "exited", tail: "finished", outputCursor: 8 }] });
          if (quiet) return { data: "", cursor: 0, truncatedBefore: false };
          return { data: "old", cursor: 3, truncatedBefore: false };
        }
        return cap(service, op, args);
      } });
      if (source === "open") await c.open(seed.conversationId);
      else await c.refreshBackgroundTasks(run);
      expect(reads).toBe(1);
      expect(writes).toBe(quiet ? 0 : 1);
      if (change === "deleted") {
        expect(data.has(key)).toBe(false);
        expect(c.state.runs[seed.id]).toBeUndefined();
        return;
      }
      const latest = change === "newer result" ? { title: "Newer result", bgTasks: [{ state: "exited", tail: "finished" }] }
        : { bgTasks: [{ state: "running", tail: change === "append" ? "old" : "" }] };
      expect(data.get(key)).toMatchObject(latest);
      expect(c.state.runs[seed.id]).toMatchObject(latest);
      expect(task.tail).toBe("");
      if (source === "inspector" && change === "unchanged") {
        const get = vi.spyOn(mini.kv, "get");
        const clock = vi.spyOn(performance, "now");
        try {
          const current = c.state.runs[seed.id];
          assert(current);
          data.delete(key);
          for (let i = 0; i < 9; i++) await c.refreshBackgroundTasks(current);
          expect(get.mock.calls.filter(([k]) => k === key)).toHaveLength(0);
          expect(c.state.runs[seed.id]).toBe(current);
          clock.mockReturnValue(performance.now() + 10_000);
          await c.refreshBackgroundTasks(current);
          expect(get.mock.calls.filter(([k]) => k === key)).toHaveLength(1);
          expect(c.state.runs[seed.id]).toBeUndefined();
          expect(writes).toBe(0);
        } finally { clock.mockRestore(); get.mockRestore(); }
      }
    } finally { await done(); }
  });

  it("opens a chat with the readable runs when one history read rejects", async () => {
    const { c, data, done, mini } = await make();
    const toast = vi.fn();
    Object.assign(mini.ui, { toast });
    const chat = "history-read";
    const items = [
      { kind: "run", id: "broken-item", runId: "broken" },
      { kind: "run", id: "good-item", runId: "good" },
    ];
    data.set(`conv:${chat}`, { id: chat, title: "History", history: [], items, createdAt: 1, updatedAt: 2 });
    data.set("run:good", { id: "good", conversationId: chat, status: "done", steps: [], segments: [] });
    const getRun = c.store.getRun.bind(c.store);
    const read = vi.spyOn(c.store, "getRun").mockImplementation((id) =>
      id === "broken" ? Promise.reject(new Error("History read failed")) : getRun(id));
    try {
      expect(await c.open(chat)).toBe(true);
      expect(c.state.conv?.id).toBe(chat);
      expect(c.state.runs.good?.id).toBe("good");
      expect(toast).toHaveBeenCalledOnce();
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("Some run history could not be read"));
    } finally { read.mockRestore(); await done(); }
  });

  it("bounds concurrent reads, drops old chats, and keeps updates made while loading", async () => {
    const { c, data, done } = await make();
    await c.send("seed");
    await c.session.idle();
    const conv = c.state.conv!;
    const seed = Object.values(c.state.runs)[0];
    const ids = Array.from({ length: 24 }, (_, i) => `history-${i}`);
    data.set(`conv:${conv.id}`, { ...conv, items: ids.map((runId) => ({ kind: "run", id: runId, runId })) });
    for (const id of ids) data.set(`run:${id}`, { ...seed, id });
    const old = { ...seed, id: "old", conversationId: "old-chat" };
    const active = { ...seed, id: "active", conversationId: "active-chat", status: "running" as const };
    const cached = { ...seed, id: ids[0] };
    const removed = { ...seed, id: ids[1] };
    c.set({ runs: { old, active, [cached.id]: cached, [removed.id]: removed } });
    const getRun = c.store.getRun.bind(c.store);
    let inFlight = 0, peak = 0, calls = 0;
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    c.store.getRun = async (id) => {
      calls++; inFlight++; peak = Math.max(peak, inFlight); entered();
      await gate;
      try { return await getRun(id); } finally { inFlight--; }
    };
    const opening = c.open(conv.id);
    await started;
    // Let all reads that can start reach the gate.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const changed = { ...active, title: "streamed update" };
    const updatedHistory = { ...cached, title: "newer than storage" };
    const next = { ...c.state.runs, active: changed, [cached.id]: updatedHistory };
    delete next[removed.id];
    c.set({ runs: next });
    release();
    expect(await opening).toBe(true);
    expect(calls).toBe(24);
    expect(peak).toBeLessThanOrEqual(8);
    expect(Object.keys(c.state.runs)).toHaveLength(24);
    expect(c.state.runs.old).toBeUndefined();
    expect(c.state.runs.active).toEqual(changed);
    expect(c.state.runs[cached.id]).toEqual(updatedHistory);
    expect(c.state.runs[removed.id]).toBeUndefined();
    await done();
  });
});

describe("Sending before the model list arrives", () => {
  it("waits for the list instead of saying no model is set up", async () => {
    const s = stub();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = s.mini.model.models;
    s.mini.model.models = async () => { await gate; return real(); };
    const c = new Controller(s.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    const loading = c.load({ openLast: false });
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 1));
    expect(c.state.modelsLoaded).toBe(false);
    const sent = c.send("hello");
    release();
    await loading;
    expect(await sent).not.toBe(false);
    await dispatched(s.requests, 1);
    expect(c.state.error).toBeUndefined();
    expect(s.requests).toHaveLength(1);
    await c.session.idle();
    c.dispose();
  });

  it.each(["text", "attachments"])("a first send does not use changed draft %s after waiting for models", async (kind) => {
    const { c, mini, requests } = fresh();
    const models = mini.model.models;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release=resolve; });
    mini.model.models = async () => { await gate; return models(); };
    const loading = c.load({ openLast:false });
    try {
      c.saveDraft(undefined,"Original draft");
      const send = c.send("Original draft", { fromDraft:true });
      const changedText = kind === "text" ? "Edited draft, still private" : "Original draft";
      if (kind === "text") c.saveDraft(undefined,changedText);
      else c.set({ attachments:[{ kind:"file",label:"Local test note",text:"Private new context" }] });
      release();
      await loading;
      expect(await send).toBe(false);
      expect(requests).toHaveLength(0);
      expect(await c.draftOf(undefined)).toBe(changedText);
      expect(c.state.attachments).toHaveLength(kind === "attachments" ? 1 : 0);
      expect(await c.send(changedText,{ fromDraft:true })).toBe(true);
      await dispatched(requests,1);
      await c.session.idle();
      expect(requests).toHaveLength(1);
      expect(lastUser(requests[0])).toContain(changedText);
    } finally { release(); await c.session.idle(); await c.dispose(); }
  });

  it("a new chat started while the view loads is not replaced by the restored last chat", async () => {
    const first = await make();
    await first.c.send("earlier chat");
    await first.c.session.idle();
    const lastId = first.c.state.conv?.id;
    expect(lastId).toBeTruthy();
    first.c.dispose();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = first.mini.model.models;
    first.mini.model.models = async () => { await gate; return real(); };
    const c = new Controller(first.mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
    const loading = c.load({ openLast: true });
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 1));
    c.newChat();
    const sent = c.send("typed into the new chat");
    release();
    await loading;
    expect(await sent).not.toBe(false);
    await dispatched(first.requests, 2);
    await c.session.idle();
    expect(c.state.conv?.id).toBeTruthy();
    expect(c.state.conv?.id).not.toBe(lastId);
    expect(JSON.stringify(c.state.conv?.history ?? [])).toContain("typed into the new chat");
    c.dispose();
  });

  it("distinguishes a failed model check from an empty list without exposing diagnostics", async () => {
    const { c, mini, requests } = fresh();
    mini.model.models = async () => { throw new Error("Fixture internal connection details"); };
    try {
      c.saveDraft(undefined,"Stay here");
      await c.send("Stay here",{ fromDraft:true });
      expect(c.state.error).toBe("Could not check available models. Retry the model check.");
      expect(c.state.modelsError).not.toContain("Fixture internal");
      expect(await c.draftOf(undefined)).toBe("Stay here");
      expect(requests).toEqual([]);
    } finally { await c.dispose(); }
  });

  it.each(["replace","return"])("does not silently replace a manually selected model after a refresh (%s)", async (outcome) => {
    const { c, mini, requests } = fresh();
    const picked = { id:"picked", provider:"fixture-a", default:true };
    const alternative = { id:"alternate", provider:"fixture-b", default:true };
    mini.model.models = async () => [picked];
    try {
      await c.load({ openLast:false });
      c.setModel("fixture-a::picked");
      mini.model.models = async () => [alternative];
      await c.loadModels();
      c.saveDraft(undefined,"Only send after I choose the route");
      expect(await c.send("Only send after I choose the route",{ fromDraft:true })).toBe(false);
      expect(requests).toEqual([]);
      expect(c.state.model).toBe("fixture-a::picked");
      expect(c.state.error).toMatch(/chosen model.*unavailable/i);
      expect(await c.draftOf(undefined)).toBe("Only send after I choose the route");
      if (outcome === "replace") c.setModel("fixture-b::alternate");
      else {
        mini.model.models = async () => [picked,alternative];
        await c.loadModels();
        expect(c.state.model).toBe("fixture-a::picked");
      }
      expect(await c.send("Only send after I choose the route",{ fromDraft:true })).toBe(true);
      await dispatched(requests,1);
      expect(requests).toHaveLength(1);
      expect(requests[0]?.provider).toBe(outcome === "replace" ? "fixture-b" : "fixture-a");
    } finally { await c.session.idle(); await c.dispose(); }
  });

  it("retains automatic catalog defaults when the person has not selected a model", async () => {
    const { c, mini } = fresh();
    mini.model.models = async () => [{ id:"first",provider:"fixture-a",default:true }];
    try {
      await c.load({ openLast:false });
      expect(c.state.model).toBe("fixture-a::first");
      mini.model.models = async () => [{ id:"second",provider:"fixture-b",default:true }];
      await c.loadModels();
      expect(c.state.model).toBe("fixture-b::second");
    } finally { await c.dispose(); }
  });

  it.each(["available","removed"])("keeps the chosen model of a queued draft when the composer later changes providers (%s)", async (route) => {
    const { c, mini, requests, data } = fresh();
    const stream = mini.capStream;
    mini.model.models = async () => [
      { id:"first",provider:"fixture-a",default:true,contextWindow:32000 },
      { id:"second",provider:"fixture-b",default:false,contextWindow:128000 },
    ];
    let release!: () => void;
    const held = new Promise<void>(resolve => { release=resolve; });
    mini.capStream = async function* (cap,op,req) {
      const original = stream(cap,op,req);
      for await (const ev of original) {
        if (requests.length === 1) await held;
        yield ev;
      }
    };
    try {
      await c.load({ openLast:false });
      c.setModel("fixture-a::first");
      await c.send("First running message");
      await dispatched(requests,1);
      const chat = c.state.conv?.id;
      c.saveDraft(chat,"Queued with provider A");
      const attachment = { kind:"file" as const,label:"Fixture note",text:"Private queued attachment" };
      c.set({ attachments:[attachment] });
      expect(await c.send("Queued with provider A",{ fromDraft:true,how:"queue" })).toBe(true);
      expect(c.session.snapshot.queue[0]?.reviewedModelRoute).toBe("fixture-a::first");
      expect(data.get(UNSENT_KEY)).toEqual(expect.arrayContaining([
        expect.objectContaining({ text:"Queued with provider A", reviewedModelRoute:"fixture-a::first" }),
      ]));
      c.setModel("fixture-b::second");
      if (route === "removed") {
        mini.model.models = async () => [{ id:"second",provider:"fixture-b",default:true,contextWindow:128000 }];
        await c.loadModels();
      }
      release();
      await c.session.idle();
      if (route === "available") {
        expect(requests).toHaveLength(2);
        expect(lastUser(requests[1])).toContain("Queued with provider A");
        expect(requests[1]?.provider).toBe("fixture-a");
        // The actual completion request uses the pinned model's output cap, not the open picker's window.
        expect(requests[0]?.maxTokens).toBe(4096);
        expect(requests[1]?.maxTokens).toBe(4096);
        await c.send("A new message uses the current model");
        await c.session.idle();
        expect(requests[2]).toMatchObject({ provider:"fixture-b", maxTokens:8192 });
      } else {
        expect(requests).toHaveLength(1);
        const kept = () => {
          const message = c.state.recovered.find(r=>r.text==="Queued with provider A");
          assert(message, "Missing queued message");
          return message;
        };
        await vi.waitFor(() => expect(kept()).toMatchObject({ kind:"failed", attachments:[attachment], reviewedModelRoute:"fixture-a::first" }));
        // A new Controller reads the durable value, not shared view state or the first controller's queued object.
        const reopened = fresh();
        try {
          for (const [key,value] of data) reopened.data.set(key,structuredClone(value));
          reopened.mini.model.models = mini.model.models;
          await reopened.c.load({ openLast:false });
          const saved = reopened.c.state.recovered.find(r => r.id === kept().id);
          assert(saved, "Missing persisted queued message");
          expect(saved).toMatchObject({ kind:"failed", reviewedModelRoute:"fixture-a::first", attachments:[attachment] });
          expect(reopened.requests).toEqual([]);
          await reopened.c.restoreRecovered(saved.id);
          expect(reopened.c.state.prefill?.text).toBe("Queued with provider A");
          expect(reopened.c.state.attachments).toEqual([attachment]);
          expect(reopened.requests).toEqual([]);
          expect(await reopened.c.send("Queued with provider A",{ fromDraft:true })).toBe(false);
          await reopened.c.session.idle();
          expect(reopened.requests).toEqual([]);
          reopened.c.chooseRecoveredDraftModel("fixture-b::second", reopened.c.state.recoveredDraftModel);
          expect(await reopened.c.send("Queued with provider A",{ fromDraft:true })).toBe(true);
          await reopened.c.session.idle();
          expect(reopened.requests).toEqual([expect.objectContaining({ provider:"fixture-b", maxTokens:8192 })]);
        } finally { await reopened.c.dispose(); }
        await c.restoreRecovered(kept().id);
        expect(c.state.prefill?.text).toBe("Queued with provider A");
        expect(c.state.attachments).toEqual([attachment]);
        expect(requests).toHaveLength(1);
        c.chooseRecoveredDraftModel("fixture-b::second", c.state.recoveredDraftModel);
        expect(await c.send("Queued with provider A",{ fromDraft:true })).toBe(true);
        await c.session.idle();
        expect(requests).toHaveLength(2);
        expect(requests[1]?.provider).toBe("fixture-b");
      }
    } finally { release(); await c.session.idle(); await c.dispose(); }
  });

  it("keeps a restored text-only draft private to the claiming view and guarded after it closes", async () => {
    const owner = fresh();
    const peer = fresh(undefined,owner.data);
    const successor = fresh(undefined,owner.data);
    try {
      for (const v of [owner,peer,successor]) v.mini.model.models = async () => [{ id:"new",provider:"fixture-b",default:true }];
      await owner.c.load({ openLast:false });
      await owner.c.send("Start a conversation");
      await owner.c.session.idle();
      assert(owner.c.state.conv, "Missing owner's conversation");
      const chat = owner.c.state.conv.id;
      const recovered = { id:"protected-queued", kind:"failed", fromConv:chat, at:Date.now(), text:"Private restored words",
        attachments:[], reviewedModelRoute:"fixture-a::old" };
      owner.data.set(UNSENT_KEY,[recovered]);
      await owner.c.refreshUnsent();
      await owner.c.restoreRecovered(recovered.id);
      await owner.c.flushDrafts();
      expect(await owner.c.draftOf(chat)).toBe(recovered.text);
      expect(await owner.c.send(recovered.text,{ fromDraft:true })).toBe(false);
      await peer.c.load({ openLast:false });
      await peer.c.open(chat);
      expect(await peer.c.draftOf(chat)).toBe("");
      expect(peer.c.state.recoveredDraftModel).toBeUndefined();
      await owner.c.dispose();
      await successor.c.load({ openLast:false });
      await successor.c.open(chat);
      expect(await successor.c.draftOf(chat)).toBe(recovered.text);
      expect(successor.c.state.recoveredDraftModel?.original).toBe(recovered.reviewedModelRoute);
      expect(await successor.c.send(recovered.text,{ fromDraft:true })).toBe(false);
      successor.c.chooseRecoveredDraftModel("fixture-b::new",successor.c.state.recoveredDraftModel);
      expect(await successor.c.send(recovered.text,{ fromDraft:true })).toBe(true);
      await successor.c.session.idle();
      expect(successor.requests.map(r => r.provider)).toEqual(["fixture-b"]);
      expect(successor.c.state.recoveredDraftModel).toBeUndefined();
      expect(peer.requests).toEqual([]);
    } finally {
      for (const v of [owner,peer,successor]) { await v.c.session.idle(); await v.c.dispose(); }
    }
  });

  it.each(["available","removed"])("pins an ordinary explicit Send through the durable reservation (%s)", async (route) => {
    const { c, mini, requests } = fresh();
    mini.model.models = async () => [
      { id:"same",provider:"first",default:true,contextWindow:32000 },
      { id:"same",provider:"second",default:false,contextWindow:128000 },
    ];
    let resume!: () => void, arrived!: () => void;
    const gate = new Promise<void>(resolve => { resume=resolve; });
    const waiting = new Promise<void>(resolve => { arrived=resolve; });
    const cap = mini.cap;
    let held = false;
    mini.cap = async (service,op,arg) => {
      if (!held && service === "storage.kv" && op === "compareExchange" && arg.key === UNSENT_KEY &&
          Array.isArray(arg.replacement.value) && arg.replacement.value.some((r: { text?: string; kind?: string }) => r.kind === "sending" && r.text === "Private direct draft")) {
        held = true;
        arrived();
        await gate;
      }
      return cap(service,op,arg);
    };
    let pending: ReturnType<typeof c.send> | undefined;
    try {
      await c.load({ openLast:false });
      c.setModel("first::same");
      c.saveDraft(undefined,"Private direct draft");
      pending = c.send("Private direct draft",{ fromDraft:true });
      await waiting;
      c.setModel("second::same");
      if (route === "removed") {
        mini.model.models = async () => [{ id:"same",provider:"second",default:true,contextWindow:128000 }];
        await c.loadModels();
      }
      resume();
      await pending;
      await c.session.idle();
      if (route === "available") {
        expect(requests).toEqual([expect.objectContaining({ provider:"first", model:"same", maxTokens:4096 })]);
      } else {
        expect(requests).toEqual([]);
        await vi.waitFor(() => expect(c.state.recovered).toEqual(expect.arrayContaining([
          expect.objectContaining({ text:"Private direct draft", reviewedModelRoute:"first::same", kind:"failed" }),
        ])));
      }
    } finally { resume(); await pending; await c.session.idle(); await c.dispose(); }
  });

  it.each([false,true])("forgets the restored model only after the person empties the entire composer (attachment=%s)", async (withAttachment) => {
    const { c,mini,data,requests } = fresh();
    try {
      mini.model.models = async () => [{ id:"second",provider:"fixture-b",default:true }];
      const attachments = withAttachment ? [{ kind:"file",label:"Original note",text:"Private words" }] : [];
      data.set(UNSENT_KEY,[{ id:"kept-original", kind:"failed", at:1, text:"Original recovered message", attachments,
        reviewedModelRoute:"fixture-a::first" }]);
      await c.load({ openLast:false });
      await c.restoreRecovered("kept-original");
      expect(c.state.recoveredDraftModel?.original).toBe("fixture-a::first");
      c.saveDraft(undefined,"");
      if (withAttachment) {
        expect(c.state.recoveredDraftModel?.original).toBe("fixture-a::first");
        c.detach(0);
      }
      expect(c.state.recoveredDraftModel).toBeUndefined();
      await c.flushDrafts();
      expect(JSON.stringify(data.get(UNSENT_KEY) ?? [])).not.toContain("kept-original");
      c.saveDraft(undefined,"Unrelated new draft");
      expect(await c.send("Unrelated new draft",{ fromDraft:true })).toBe(true);
      await c.session.idle();
      expect(requests.map(r => r.provider)).toEqual(["fixture-b"]);
    } finally { await c.session.idle(); await c.dispose(); }
  });

  it("still says so when the list arrives empty", async () => {
    const { c, requests, done } = await make({ models: false });
    await c.send("hello");
    expect(c.state.error).toBe("Add a model in Settings › Models first.");
    expect(requests).toHaveLength(0);
    await done();
  });
});
