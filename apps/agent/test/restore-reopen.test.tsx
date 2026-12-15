// @vitest-environment happy-dom
// Reopening the Agent: the chat that was in front and its unsent text come back per workspace; nothing is sent or resumed.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { createGoal } from "../src/core/goal";
import { parseLaunch } from "../src/core/launch";
import { K } from "../src/core/store";
import type { CompleteRequest } from "../src/core/types";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";
import { LEGACY_LAST_CONV, selectionKey } from "../src/ui/restore";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

/** One kv namespace per workspace, like the host's; `switchTo` changes the context and tells the views. */
function world(workspace = "local:a") {
  const spaces = new Map<string, Map<string, unknown>>();
  const listeners = new Set<(v: any) => void>();
  const requests: CompleteRequest[] = [];
  const ctx = { workspace };
  const ns = () => { if (!spaces.has(ctx.workspace)) spaces.set(ctx.workspace, new Map()); return spaces.get(ctx.workspace)!; };
  const mini = {
    context: ctx,
    settings: {},
    on: (ev: string, cb: (v: any) => void) => { if (ev === "context") listeners.add(cb); return () => listeners.delete(cb); },
    kv: {
      get: async (k: string) => ns().get(k),
      set: async (k: string, v: unknown) => void ns().set(k, structuredClone(v)),
      delete: async (k: string) => void ns().delete(k),
      list: async () => [...ns().keys()],
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg?: any) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(ns().get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) ns().set(arg.key, structuredClone(arg.replacement.value)); else ns().delete(arg.key);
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
  const switchTo = async (workspace: string) => {
    ctx.workspace = workspace;
    await act(async () => { for (const cb of [...listeners]) cb({ context: { ...ctx } }); await new Promise((r) => setTimeout(r, 20)); });
  };
  return { mini, requests, ns, switchTo };
}

const init = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main" } } as never;
const mk = (w: ReturnType<typeof world>) => new Controller(w.mini as never, init);
function View({ c }: { c: Controller }) {
  const s = useCtl(c);
  return <Composer key={s.conv?.id ?? "new"} c={c} s={s} />;
}
const settle = async (c: Controller) => { for (let i = 0; i < 5; i++) await act(async () => { await c.session.idle(); await new Promise((r) => setTimeout(r, 0)); }); };

/** Make a chat in the current workspace by sending `text`, then leave `draft` unsent in its composer. */
async function chatWith(c: Controller, text: string, draft: string): Promise<string> {
  await act(async () => { render(<View c={c} />, root); });
  await act(async () => { c.applyLaunch(parseLaunch({ prefill: text, source: "palette" })); });
  const box = () => root.querySelector("textarea")!;
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await settle(c);
  const id = c.state.conv!.id;
  c.saveDraft(id, draft);
  await c.flushDrafts();
  return id;
}

describe("reopening the Agent", () => {
  it("brings back the chat in front and its unsent text, keyed by workspace, without sending or resuming", async () => {
    const w = world();
    const first = mk(w);
    await first.load({ openLast: false });
    const id = await chatWith(first, "hello there", "half typed");
    expect(w.ns().get(selectionKey("local:a"))).toBe(id);
    await first.dispose();
    render(null, root);
    const sent = w.requests.length;

    const second = mk(w);
    await second.load({ openLast: true });
    await act(async () => { render(<View c={second} />, root); });
    await settle(second);
    expect(second.state.conv?.id).toBe(id);
    expect(root.querySelector("textarea")!.value).toBe("half typed");
    // Nothing was sent or resumed by restoring it.
    expect(w.requests).toHaveLength(sent);
    expect(second.state.conv?.lastStatus).not.toBe("running");
    expect(second.state.session?.running ?? false).toBeFalsy();
    second.dispose();
  });

  it("falls back to the list, without an error, when that chat was deleted", async () => {
    const w = world();
    const first = mk(w);
    await first.load({ openLast: false });
    const id = await chatWith(first, "to be removed", "");
    await first.dispose();
    render(null, root);
    const gone = mk(w);
    await gone.load({ openLast: true });
    await gone.remove(id);
    gone.dispose();

    const again = mk(w);
    await again.load({ openLast: true });
    expect(again.state.conv).toBeUndefined();
    expect(again.state.error).toBeUndefined();
    expect(again.state.ready).toBe(true);
    again.dispose();
  });

  it("saves the old workspace's choice and loads the new one's when the context changes", async () => {
    const w = world();
    const c = mk(w);
    await c.load({ openLast: false });
    const a = await chatWith(c, "in a", "draft a");
    await w.switchTo("local:b");
    expect(c.state.conv).toBeUndefined();
    const b = await chatWith(c, "in b", "draft b");
    expect(b).not.toBe(a);
    await w.switchTo("local:a");
    await settle(c);
    expect(c.state.conv?.id).toBe(a);
    expect(await c.draftOf(a)).toBe("draft a");
    await w.switchTo("local:b");
    expect(c.state.conv?.id).toBe(b);
    expect(await c.draftOf(b)).toBe("draft b");
    c.dispose();
  });
});

describe("reopening from a verified chat list", () => {
  const selected = "kept-with-draft";
  const latest = "more-recent";
  const draft = "unfinished teammate brief";
  const seed = async (w: ReturnType<typeof world>) => {
    const c = mk(w);
    try {
      await c.store.saveConversation({ id: selected, title: "Kept chat", createdAt: 1, updatedAt: 1, items: [], history: [] });
      await c.store.saveConversation({ id: latest, title: "More recent chat", createdAt: 2, updatedAt: 2, items: [], history: [] });
      await c.store.setDraft(selected, draft);
      w.ns().set(selectionKey(w.mini.context.workspace), selected);
    } finally { await c.dispose(); }
  };

  it.each(["workspace key", "legacy key"] as const)("P3820 does not replace the saved chat when its %s is unavailable", async (failedKey) => {
    const w = world();
    await seed(w);
    const workspace = w.mini.context.workspace;
    const key = selectionKey(workspace);
    const legacy = failedKey === "workspace key" ? latest : selected;
    w.ns().set(LEGACY_LAST_CONV, legacy);
    if (failedKey === "legacy key") w.ns().delete(key);
    const original = w.ns().get(key);
    let unavailable = true;
    const get = w.mini.kv.get.bind(w.mini.kv);
    const read = vi.spyOn(w.mini.kv, "get").mockImplementation(async (k) => {
      if (unavailable && k === (failedKey === "workspace key" ? key : LEGACY_LAST_CONV)) throw new Error("Selection temporarily unavailable");
      return get(k);
    });
    const write = vi.spyOn(w.mini.kv, "set");
    const del = vi.spyOn(w.mini.kv, "delete");
    const first = mk(w);
    let reopened: Controller | undefined;
    try {
      await first.load({ openLast: true });
      expect(first.state.ready).toBe(true);
      expect(first.state.convs.map(c => c.id)).toEqual(expect.arrayContaining([selected, latest]));
      expect(first.state.conv?.id, "unavailable selection must not open another chat").toBeUndefined();
      expect(w.ns().get(key)).toBe(original);
      expect(w.ns().get(LEGACY_LAST_CONV)).toBe(legacy);
      expect(write.mock.calls.some(([k]) => k === key || k === LEGACY_LAST_CONV)).toBe(false);
      expect(del.mock.calls.some(([k]) => k === key || k === LEGACY_LAST_CONV)).toBe(false);
      expect(read.mock.calls.some(([k]) => k === LEGACY_LAST_CONV)).toBe(failedKey === "legacy key");
      expect(w.requests).toEqual([]);
      await first.dispose();

      unavailable = false;
      const restored = reopened = mk(w);
      await restored.load({ openLast: true });
      await act(async () => { render(<View c={restored} />, root); });
      await vi.waitFor(() => expect(root.querySelector("textarea")?.value).toBe(draft));
      expect(reopened.state.conv?.id).toBe(selected);
      expect(w.ns().get(key)).toBe(selected);
      expect(await reopened.open(latest)).toBe(true);
      expect(w.ns().get(key)).toBe(latest);
      expect(await reopened.draftOf(selected)).toBe(draft);
      expect(w.requests).toEqual([]);
    } finally { await first.dispose(); await reopened?.dispose(); read.mockRestore(); }
  });

  it("opens the newest chat when both selection keys are confirmed absent", async () => {
    const w = world();
    await seed(w);
    const key = selectionKey(w.mini.context.workspace);
    w.ns().delete(key);
    const c = mk(w);
    try {
      await c.load({ openLast: true });
      expect(c.state.conv?.id).toBe(latest);
      expect(w.ns().get(key)).toBe(latest);
      expect(await c.draftOf(selected)).toBe(draft);
      expect(w.requests).toEqual([]);
    } finally { await c.dispose(); }
  });

  it("keeps the saved chat and puts its draft back after a transient startup list failure", async () => {
    const w = world();
    await seed(w);
    const key = selectionKey("local:a");
    w.ns().set(LEGACY_LAST_CONV, latest);
    const get = w.mini.kv.get.bind(w.mini.kv);
    let unavailable = true;
    const read = vi.spyOn(w.mini.kv, "get").mockImplementation(async (k) => {
      if (unavailable && k === K.convIndex) throw new Error("Chat list temporarily unavailable");
      return get(k);
    });
    const first = mk(w);
    let retry: Controller | undefined;
    try {
      await first.load({ openLast: true });
      expect(first.state.conv).toBeUndefined();
      expect(w.ns().get(key)).toBe(selected);
      expect(w.ns().get(LEGACY_LAST_CONV)).toBe(latest);
      await first.dispose();

      unavailable = false;
      const reopened = retry = mk(w);
      await reopened.load({ openLast: true });
      await act(async () => { render(<View c={reopened} />, root); });
      await vi.waitFor(() => expect(root.querySelector("textarea")?.value).toBe(draft));
      expect(reopened.state.conv?.id).toBe(selected);
      expect(w.requests).toEqual([]);
    } finally { await first.dispose(); await retry?.dispose(); read.mockRestore(); }
  });

  it("keeps the target workspace's last chat when the first list read there fails", async () => {
    const w = world("local:b");
    await seed(w);
    const key = selectionKey("local:b");
    await w.switchTo("local:a");
    const get = w.mini.kv.get.bind(w.mini.kv);
    let unavailable = true;
    const read = vi.spyOn(w.mini.kv, "get").mockImplementation(async (k) => {
      if (unavailable && w.mini.context.workspace === "local:b" && k === K.convIndex) throw new Error("Chat list temporarily unavailable");
      return get(k);
    });
    const c = mk(w);
    try {
      await c.load();
      await w.switchTo("local:b");
      expect(c.state.conv).toBeUndefined();
      expect(w.ns().get(key)).toBe(selected);
      unavailable = false;
      await w.switchTo("local:a");
      await w.switchTo("local:b");
      expect(c.state.conv?.id).toBe(selected);
      expect(await c.draftOf(selected)).toBe(draft);
      expect(w.requests).toEqual([]);
    } finally { await c.dispose(); read.mockRestore(); }
  });

  it("cannot erase a newer manual chat selection while an old startup restore is still reading", async () => {
    const w = world();
    await seed(w);
    const key = selectionKey("local:a");
    w.ns().set(key, "missing-chat");
    const get = w.mini.kv.get.bind(w.mini.kv);
    let started!: () => void, release!: () => void;
    const observed = new Promise<void>((r) => { started = r; });
    const pending = new Promise<void>((r) => { release = r; });
    const read = vi.spyOn(w.mini.kv, "get").mockImplementation(async (k) => {
      const saved = await get(k);
      if (k === key) { started(); await pending; }
      return saved;
    });
    const c = mk(w);
    const loading = c.load({ openLast: true });
    try {
      await observed;
      await c.open(latest);
      expect(w.ns().get(key)).toBe(latest);
      release();
      await loading;
      expect(c.state.conv?.id).toBe(latest);
      expect(w.ns().get(key)).toBe(latest);
      expect(w.requests).toEqual([]);
    } finally { release(); await loading; await c.dispose(); read.mockRestore(); }
  });

  it.each(["workspace", "legacy"] as const)("P3851 keeps another pane’s newer selection after a stale %s read", async (source) => {
    const w = world();
    await seed(w);
    const key = selectionKey(w.mini.context.workspace), stale = "missing-chat";
    const staleKey = source === "workspace" ? key : LEGACY_LAST_CONV;
    const legacy = source === "workspace" ? selected : stale;
    if (source === "legacy") w.ns().delete(key);
    w.ns().set(LEGACY_LAST_CONV, legacy);
    w.ns().set(staleKey, stale);

    const other = mk(w);
    await other.load({ openLast: false });
    const get = w.mini.kv.get.bind(w.mini.kv);
    let started!: () => void, release!: () => void;
    const observed = new Promise<void>((r) => { started = r; });
    const pending = new Promise<void>((r) => { release = r; });
    let first = true;
    const reads = vi.spyOn(w.mini.kv, "get").mockImplementation(async (k) => {
      const saved = await get(k);
      if (k === staleKey && first) { first = false; started(); await pending; }
      return saved;
    });
    const deletes = vi.spyOn(w.mini.kv, "delete");
    const old = mk(w), reopening = old.load({ openLast: true });
    let fresh: Controller | undefined;
    try {
      await observed;
      expect(await other.open(latest)).toBe(true);
      expect(other.state.conv?.id).toBe(latest);
      expect(w.ns().get(key)).toBe(latest);
      release();
      await reopening;
      expect(old.state.ready).toBe(true);
      expect(old.state.conv?.id).toBeUndefined();
      expect(w.ns().get(key), "startup must not erase a chat chosen by another pane").toBe(latest);
      expect(w.ns().get(LEGACY_LAST_CONV), "startup must not delete the legacy key either").toBe(legacy);
      expect(deletes.mock.calls.some(([k]) => k === key || k === LEGACY_LAST_CONV)).toBe(false);
      fresh = mk(w);
      await fresh.load({ openLast: true });
      expect(fresh.state.conv?.id).toBe(latest);
      expect(w.requests).toEqual([]);
    } finally {
      release();
      await reopening;
      await Promise.all([old.dispose(), other.dispose(), fresh?.dispose()]);
      reads.mockRestore();
      deletes.mockRestore();
    }
  });

  it("P3851 still restores a known legacy chat and its draft without sending", async () => {
    const w = world();
    await seed(w);
    const key = selectionKey(w.mini.context.workspace);
    w.ns().delete(key);
    w.ns().set(LEGACY_LAST_CONV, selected);
    const c = mk(w);
    try {
      await c.load({ openLast: true });
      expect(c.state.conv?.id).toBe(selected);
      expect(await c.draftOf(selected)).toBe(draft);
      expect(w.ns().get(key)).toBe(selected);
      expect(w.ns().get(LEGACY_LAST_CONV)).toBe(selected);
      expect(w.requests).toEqual([]);
    } finally { await c.dispose(); }
  });

});

// Render current source against a pinned Agent install for capability identity, not the package's UI bundle.
it.skipIf(!process.env.MINI_P186_HOST)("keeps a newer Agent draft in real host storage when a committed slash command replies late", async () => {
  const { MINI_P186_HOST: binary, MINI_P186_HOST_SHA256: hostHash, MINI_P186_APP_SHA256: appHash } = process.env;
  if (!binary || !/^[0-9a-f]{64}$/.test(appHash ?? "") ||
    createHash("sha256").update(await readFile(binary)).digest("hex") !== hostHash) {
    throw new Error("Expected a checksum-pinned disposable Host and Agent package.");
  }
  const app = "dev.mini.agent";
  const fixture = await guardedHostFixture(binary, app, (code, message, status) => Object.assign(new Error(message), { code, status }));
  type Running = Awaited<ReturnType<typeof fixture.open>>;
  const verified = async (host: Running) => {
    expect(await host.shell("GET", `/apps/${app}`)).toMatchObject({ id: app, sha256: appHash, firstParty: true, enabled: true });
    expect(await host.shell("GET", "/models/providers")).toEqual([]);
  };
  const view = async (host: Running, workspace: string) => {
    const w = world(workspace);
    const storage = await host.appKv();
    const op = <T,>(name: string, args: object) => host.appRequest<T>("POST", `/cap/storage.kv/${name}`, { ...args, expectedWorkspace: workspace });
    w.mini.kv = {
      get: key => storage.get(key, workspace),
      set: async (key, value) => { await op("setGuarded", { key, value }); },
      delete: async key => { await op("deleteGuarded", { key }); },
      list: async () => (await op<{ keys: string[] }>("listGuarded", { prefix: "" })).keys,
    };
    const stub = w.mini.cap;
    w.mini.cap = (cap, name, args) => cap === "storage.kv"
      ? op<Awaited<ReturnType<typeof stub>>>(name, args ?? {}) : stub(cap, name, args);
    return { controller: mk(w), requests: w.requests };
  };
  let controller: Controller | undefined;
  let release: () => void = () => {};
  const mount = (c: Controller) => act(async () => { render(<View c={c} />, root); });
  const type = (value: string) => act(() => {
    const input = root.querySelector("textarea")!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    const host = await fixture.open();
    const install = await host.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: app }, trustFirstParty: true });
    if (install.status === "review") {
      await host.shell("POST", "/apps/install/confirm", { reviewId: install.review.id, grants: ["storage.kv"] });
    }
    await verified(host);
    const workspace = (await host.shell("GET", "/contexts")).active.workspace as string;
    expect(workspace.startsWith("local:")).toBe(true);
    const first = await view(host, workspace), c = controller = first.controller;
    const at = Date.now();
    const seeded = createGoal({ objective: "Organise the fixture notes", now: at, newId: () => "fixture-goal" });
    if ("error" in seeded) throw new Error(seeded.error);
    await c.store.saveConversation({ id: "fixture-author", title: "Original chat", createdAt: at, updatedAt: at, items: [], history: [], goal: seeded.goal });
    await c.store.saveConversation({ id: "fixture-other", title: "Other chat", createdAt: at, updatedAt: at, items: [], history: [] });
    await c.load({ openLast: false });
    await c.open("fixture-author");
    await mount(c);

    const gate = new Promise<void>(resolve => { release = resolve; });
    const modify = c.store.modifyConversation.bind(c.store);
    let committed = false;
    const pauseOnce = vi.spyOn(c.store, "modifyConversation").mockImplementationOnce(async (id, update) => {
      expect(id).toBe("fixture-author");
      const saved = await modify(id, update);
      expect(saved?.goal?.status).toBe("paused");
      committed = true;
      await gate;
      return saved;
    });
    await type("/goal pause");
    await act(() => { root.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await vi.waitFor(() => expect(committed).toBe(true));
    await act(async () => { await c.open("fixture-other"); });
    await type("Another chat's private note");
    await act(async () => { await c.open("fixture-author"); });
    await type("Keep the new fixture draft");
    // Keep normal debounce/flush behavior but finish disk writes before giving the UI the old command response.
    await c.flushDrafts();
    release();
    await vi.waitFor(() => expect(c.state.info).toBe("Goal paused."));
    await settle(c);
    await c.flushDrafts();
    expect(pauseOnce).toHaveBeenCalledTimes(1);
    expect(first.requests).toEqual([]);
    expect(await c.store.getDraft("fixture-author")).toBe("Keep the new fixture draft");

    await act(async () => { render(null, root); await c.dispose(); });
    controller = undefined;
    const restarted = await fixture.restart();
    expect(restarted.pid).not.toBe(host.pid);
    await verified(restarted);
    const second = await view(restarted, workspace), reopened = controller = second.controller;
    await reopened.load({ openLast: true });
    await mount(reopened);
    await settle(reopened);
    expect(reopened.state.conv).toMatchObject({ id: "fixture-author", goal: { status: "paused" } });
    expect(root.querySelector("textarea")!.value).toBe("Keep the new fixture draft");
    expect(await reopened.store.getDraft("fixture-other")).toBe("Another chat's private note");
    expect(second.requests).toEqual([]);
  } finally {
    release();
    try {
      await act(async () => { render(null, root); await controller?.dispose(); });
    } finally { await fixture.close(); }
  }
}, 20000);
