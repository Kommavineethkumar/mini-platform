import { describe, expect, it, vi } from "vitest";
import { READ_AGAIN_MS, Store, type Kv } from "../src/store";
import { DOC_KEY } from "../src/core/doc";
import { INBOX_KEY, INBOX_PREFIX, queueSpec } from "../src/core/inbox";
import type { HostApi } from "../src/client";
import type { WidgetDecl } from "../src/core/types";

const decl = (appId: string, id: string, title: string): WidgetDecl => ({ appId, appName: appId, id, title, action: `${appId}.${id}.v1`, sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 60 });

function memoryKv(initial: Record<string, unknown> = {}): Kv & { data: Map<string, unknown>; sets: number } {
  const data = new Map<string, unknown>(Object.entries(initial));
  const kv = { data, sets: 0, async get(k: string) { return structuredClone(data.get(k) ?? null); }, async set(k: string, v: unknown) { kv.sets++; data.set(k, structuredClone(v)); } };
  return kv;
}

function fakeHost(over: Partial<HostApi> = {}, decls: WidgetDecl[] = []): HostApi & { calls: string[] } {
  const calls: string[] = [];
  const host: HostApi = {
    async widgets() { return { decls, source: "widgets" }; },
    async actions() { return []; },
    async invokeRead(action) { calls.push(action); return { kind: "metric", value: 7, title: action }; },
    async invokePerson(action) { calls.push(`person:${action}`); return {}; },
    async activity() { return []; },
    async requests() { return { ok: false, reason: "forbidden", message: "no" }; },
    async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "",
    openView: vi.fn(),
    async askAgent() { return "intent"; },
    toast: vi.fn(),
    ...over,
  };
  return Object.assign(host, { calls });
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const manual = () => { const timers: { fn: () => void; at: number }[] = []; const t = 1_000_000; return { now: () => t, setTimer: (fn: () => void, ms: number) => { const h = { fn, at: t + ms }; timers.push(h); return h; }, clearTimer: (h: unknown) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); }, timers }; };

describe("a stored dashboard that cannot be read", () => {
  for (const [what, there] of [["a newer shape", { v: 2, boards: [{ widgets: ["mine"] }] }], ["cut short", '{"v":1,"items":[{"id"']] as const) it(`is not written over by the usual one, nor by a change to that (${what}), until the person resets it`, async () => {
    const kv = memoryKv({ [DOC_KEY]: there, [`${INBOX_PREFIX}w_1`]: { ...queueSpec([], { title: "Sales", kind: "metric" } as never).entry, id: "w_1" } });
    const s = new Store({ host: fakeHost(), kv, saveDelayMs: 60_000, clock: manual() });
    await s.load(); await s.flush();
    expect(kv.data.get(DOC_KEY)).toEqual(there);
    expect(s.doc.value?.items.length).toBeGreaterThan(0);
    expect(s.toastText.value).toContain("could not be read");
    s.rename(s.doc.value?.items[0]?.id ?? "", "Renamed"); await s.flush();
    expect(kv.data.get(DOC_KEY)).toEqual(there);
    expect(kv.data.has(`${INBOX_PREFIX}w_1`)).toBe(true);
    s.resetToDefault(); await s.flush();
    expect(kv.data.get(DOC_KEY)).toMatchObject({ v: 1 });
    s.dispose();
  });
});

describe("a tile this Dashboard does not know", () => {
  const own = (id: string) => ({ id, ref: { t: "app", app: "a", widget: "w" }, size: "m" });
  const newer = { id: "map", ref: { t: "canvas", board: "trip" }, size: "l", title: "My map" };
  const chart = { id: "c1", ref: { t: "custom", id: "c_1" }, size: "m" }, recipe = { title: "Sales by week", source: { action: "x.v1" }, template: "gauge", dial: { max: 90 } };
  const stored = { v: 1, items: [newer, own("one"), chart, own("two")], customs: { c_1: recipe }, edited: true, seeded: [] };
  it("stays in what is stored when the others are moved, taken off, undone or begun again", async () => {
    const kv = memoryKv({ [DOC_KEY]: stored }), s = new Store({ host: fakeHost({}, [decl("a", "w", "W")]), kv, saveDelayMs: 60_000, clock: manual() });
    const there = () => kv.data.get(DOC_KEY) as { items: { id: string }[]; customs: Record<string, unknown> };
    await s.load();
    expect(s.doc.value?.items.map((i) => i.id)).toEqual(["one", "two"]);
    s.remove("one"); await s.flush();
    expect(there().items).toEqual([expect.objectContaining({ id: "two" }), newer, chart]);
    expect(there().customs).toEqual({ c_1: recipe });
    s.resetToDefault(); await s.flush();
    expect(there().items.slice(-2)).toEqual([newer, chart]);
    s.dispose();
  });
  it("stays also when another view added it while this one was open", async () => {
    const kv = memoryKv({ [DOC_KEY]: { ...stored, items: [own("one"), own("two")], customs: {} } }), s = new Store({ host: fakeHost({}, [decl("a", "w", "W")]), kv, saveDelayMs: 60_000, clock: manual() });
    await s.load();
    kv.data.set(DOC_KEY, { ...stored, items: [own("one"), own("two"), newer], customs: {} });
    await s.adopt();
    s.remove("one"); await s.flush();
    expect((kv.data.get(DOC_KEY) as { items: unknown[] }).items).toEqual([expect.objectContaining({ id: "two" }), newer]);
    s.dispose();
  });
});

describe("Store", () => {
  it("a long name with an emoji where it is cut is saved whole, never with half of the emoji, which Mini refuses to store", async () => {
    const saved: unknown[] = [], kv = memoryKv({ [DOC_KEY]: { v: 1, items: [{ id: "one", ref: { t: "app", app: "a", widget: "w" }, size: "m", title: `${"x".repeat(79)}👍 and more` }], customs: {}, edited: true, seeded: [] } });
    const put = kv.set.bind(kv);
    kv.set = async (k, v) => { if (JSON.stringify(v).includes("\\ud83d")) throw new Error("Request body is not valid: unexpected end of hex escape"); saved.push(k); return put(k, v); };
    const s = new Store({ host: fakeHost({}, [decl("a", "w", "W")]), kv, saveDelayMs: 60_000, clock: manual() });
    await s.load();
    s.resize("one", "l"); await s.flush();
    expect(s.toastText.value).toBeUndefined();
    expect(saved).toEqual([DOC_KEY]);
    expect(kv.data.get(DOC_KEY)).toMatchObject({ items: [{ size: "l", title: "x".repeat(79) }] });
    s.dispose();
  });
  it("a late answer to what a widget showed before does not take the place of what it is set to show now", async () => {
    const slow: ((v: unknown) => void)[] = [];
    const host = fakeHost({ invokeRead: (_a, input) => ((input as { list?: string }).list === "old" ? new Promise((done) => { slow.push(done); }) : Promise.resolve({ kind: "metric", value: 2 })) }, [decl("a", "w", "W")]);
    const s = new Store({ host, kv: memoryKv({ [DOC_KEY]: { v: 1, items: [{ id: "one", ref: { t: "app", app: "a", widget: "w" }, size: "m", input: { list: "old" } }], customs: {}, edited: true, seeded: [] } }), saveDelayMs: 60_000, clock: manual() });
    await s.load(); await tick();
    s.setSettings("one", { list: "new" }); await tick(); await tick();
    expect(s.state("one").value).toMatchObject({ status: "ok", data: { value: 2 } });
    slow[0]?.({ kind: "metric", value: 1 }); await tick();
    expect(s.state("one").value).toMatchObject({ status: "ok", data: { value: 2 } });
    s.dispose();
  });
  it("a pinned action pressed twice before Mini has said what it does runs once", async () => {
    const ran: string[] = [];
    const host = fakeHost({
      actions: async () => { await tick(); return [{ id: "a.send.v1", appId: "a", title: "Send", sideEffect: "write" }] as never; },
      invokePerson: async (id) => { ran.push(id); await tick(); return {}; },
    });
    const s = new Store({ host, kv: memoryKv({ [DOC_KEY]: { v: 1, items: [{ id: "one", ref: { t: "action", app: "a", action: "a.send.v1", label: "Send" }, size: "s" }], customs: {}, edited: true, seeded: [] } }), saveDelayMs: 60_000, clock: manual() });
    await s.load();
    await Promise.all([s.pressTile("one"), s.pressTile("one")]);
    expect(ran).toEqual(["a.send.v1"]);
    await s.pressTile("one");
    expect(ran).toHaveLength(2);
    s.dispose();
  });
  it("does not write an in-flight save into a newly active workspace", async () => {
    let workspace = "a", delay = false, release!: () => void;
    const data = new Map<string, Map<string, unknown>>();
    const kv: Kv = {
      async get(k, expected) { if (expected !== workspace) throw Error("workspace changed"); return structuredClone(data.get(workspace)?.get(k) ?? null); },
      async set(k, v, expected) {
        if (delay) { delay = false; await new Promise<void>(r => { release = r; }); }
        if (expected !== workspace) throw Error("workspace changed");
        if (!data.has(workspace)) data.set(workspace, new Map());
        data.get(workspace)!.set(k, structuredClone(v));
      },
    };
    const s = new Store({ host: fakeHost(), kv, saveDelayMs: 60_000, clock: manual(), workspace: () => workspace });
    await s.load(); await s.flush();
    s.rename(s.doc.value!.items[0].id, "A only");
    delay = true; const saving = s.flush(); await Promise.resolve();
    workspace = "b"; const loading = s.load(); release(); await saving; await loading; await s.flush();
    expect(JSON.stringify(data.get("b")?.get(DOC_KEY))).not.toContain("A only");
    workspace = "a"; await s.load(); await s.flush();
    expect(JSON.stringify(data.get("a")?.get(DOC_KEY))).toContain("A only");
    s.dispose();
  });
  it("retains an edit across a workspace switch without writing it into the other workspace", async () => {
    let workspace = "a";
    const data = new Map<string, Map<string, unknown>>();
    const kv: Kv = {
      async get(k) { return structuredClone(data.get(workspace)?.get(k) ?? null); },
      async set(k, v) { if (!data.has(workspace)) data.set(workspace, new Map()); data.get(workspace)!.set(k, structuredClone(v)); },
    };
    const s = new Store({ host: fakeHost(), kv, saveDelayMs: 60_000, clock: manual(), workspace: () => workspace });
    await s.load(); await s.flush();
    const id = s.doc.value!.items[0].id;
    s.rename(id, "unsaved A");
    workspace = "b"; await s.load(); await s.flush();
    expect(JSON.stringify(data.get("b")?.get(DOC_KEY))).not.toContain("unsaved A");
    workspace = "a"; await s.load(); await s.flush();
    expect(s.doc.value!.items.find((item) => item.id === id)?.title).toBe("unsaved A");
    expect(JSON.stringify(data.get("a")?.get(DOC_KEY))).toContain("unsaved A");
    s.dispose();
  });
  it("does not send a queued old-workspace write after switching", async () => {
    let workspace = "a";
    const writes: string[] = [];
    let release!: () => void;
    let block = false;
    const kv: Kv = {
      async get() { return null; },
      async set(_k, v) {
        writes.push(`${workspace}:${JSON.stringify(v)}`);
        if (block) { block = false; await new Promise<void>((resolve) => { release = resolve; }); }
      },
    };
    const s = new Store({ host: fakeHost(), kv, saveDelayMs: 60_000, clock: manual(), workspace: () => workspace });
    await s.load(); await s.flush();
    const id = s.doc.value!.items[0].id;
    s.rename(id, "first"); block = true; const first = s.flush(); await Promise.resolve();
    s.rename(id, "queued A"); const queued = s.flush();
    workspace = "b"; const loading = s.load();
    release(); await first; await queued; await loading; await s.flush();
    expect(writes.some((w) => w.startsWith("b:") && w.includes("queued A"))).toBe(false);
    workspace = "a"; await s.load(); await s.flush();
    expect(writes.some((w) => w.startsWith("a:") && w.includes("queued A"))).toBe(true);
    s.dispose();
  });
  it("retains a failed write through a context change and retries on return", async () => {
    let workspace = "a", fail = false;
    const data = new Map<string, Map<string, unknown>>();
    const kv: Kv = {
      async get(k) { return structuredClone(data.get(workspace)?.get(k) ?? null); },
      async set(k, v) { if (fail) throw new Error("offline"); if (!data.has(workspace)) data.set(workspace, new Map()); data.get(workspace)!.set(k, structuredClone(v)); },
    };
    const s = new Store({ host: fakeHost(), kv, saveDelayMs: 60_000, clock: manual(), workspace: () => workspace });
    await s.load(); await s.flush();
    const id = s.doc.value!.items[0].id;
    s.rename(id, "retry me"); fail = true; await s.flush();
    expect(s.toastText.value).toMatch(/Couldn't save/);
    expect(s.toastIcon.value).toBe("warn");
    workspace = "b"; fail = false; await s.load(); await s.flush();
    expect(JSON.stringify(data.get("b")?.get(DOC_KEY))).not.toContain("retry me");
    workspace = "a"; await s.load(); await s.flush();
    expect(s.doc.value!.items.find((item) => item.id === id)?.title).toBe("retry me");
    expect(JSON.stringify(data.get("a")?.get(DOC_KEY))).toContain("retry me");
    s.dispose();
  });
  it("does not replace a saved dashboard or consume its inbox when loading storage fails", async () => {
    const kv = memoryKv({ [DOC_KEY]: { v: 1, edited: true, customs: {}, items: [] }, [INBOX_KEY]: [{ title: "pending" }] });
    const get = kv.get.bind(kv);
    kv.get = async (key) => { if (key === DOC_KEY) throw new Error("offline"); return get(key); };
    const s = new Store({ host: fakeHost(), kv, saveDelayMs: 0, clock: manual() });
    await s.load(); await s.flush();
    expect(s.doc.value).toBeNull();
    expect(s.loadError.value).toBeTruthy();
    expect(kv.sets).toBe(0);
    expect(kv.data.get(INBOX_KEY)).toEqual([{ title: "pending" }]);
    s.dispose();
  });
  it("builds the default dashboard on first run and saves it", async () => {
    const kv = memoryKv();
    const s = new Store({ host: fakeHost({}, [decl("dev.mini.notes", "pinned", "Pinned notes")]), kv, saveDelayMs: 0, clock: manual() });
    await s.load();
    expect(s.doc.value!.items.length).toBe(5);
    await s.flush();
    expect((kv.data.get(DOC_KEY) as any).items.length).toBe(5);
    s.dispose();
  });

  it("keeps a stored layout across a reload (one dashboard per workspace)", async () => {
    const kv = memoryKv();
    const host = fakeHost({}, [decl("dev.mini.notes", "pinned", "Pinned notes")]);
    const a = new Store({ host, kv, saveDelayMs: 0, clock: manual() });
    await a.load();
    const first = a.doc.value!.items[0].id;
    a.resize(first, "xl"); a.reorder([...a.doc.value!.items.map((i) => i.id)].reverse());
    await a.flush(); a.dispose();
    const b = new Store({ host, kv, saveDelayMs: 0, clock: manual() });
    await b.load();
    expect(b.doc.value!.items[b.doc.value!.items.length - 1].id).toBe(first);
    expect(b.doc.value!.items.find((i) => i.id === first)!.size).toBe("xl");
    b.dispose();
  });

  it("loads an app widget through its action and shows normalised data", async () => {
    const host = fakeHost({}, [decl("dev.mini.notes", "pinned", "Pinned notes")]);
    const clock = manual();
    const s = new Store({ host, kv: memoryKv(), saveDelayMs: 0, clock });
    await s.load();
    const inst = s.doc.value!.items.find((i) => i.ref.t === "app")!;
    await tick(); await tick();
    expect(host.calls).toContain("dev.mini.notes.pinned.v1");
    expect(s.state(inst.id).value.status).toBe("ok");
    expect((s.state(inst.id).value.data as any).value).toBe(7);
    s.dispose();
  });

  it("says what went wrong in words when an action fails, and retries on demand", async () => {
    let fail = true;
    const host = fakeHost({ async invokeRead() { if (fail) throw Object.assign(new Error("boom"), { code: "network_error" }); return { kind: "metric", value: 1 }; } }, [decl("dev.mini.notes", "pinned", "Pinned notes")]);
    const s = new Store({ host, kv: memoryKv(), saveDelayMs: 0, clock: manual() });
    await s.load();
    const inst = s.doc.value!.items.find((i) => i.ref.t === "app")!;
    await tick(); await tick();
    expect(s.state(inst.id).value.status).toBe("error");
    expect(s.state(inst.id).value.error).toMatch(/Mini/);
    fail = false;
    s.refresh(inst.id);
    await tick(); await tick();
    expect(s.state(inst.id).value.status).toBe("ok");
    s.dispose();
  });

  it("a widget whose app is gone explains it instead of spinning", async () => {
    const kv = memoryKv({ [DOC_KEY]: { v: 1, edited: true, customs: {}, items: [{ id: "a1", size: "m", ref: { t: "app", app: "dev.mini.gone", widget: "x" } }] } });
    const s = new Store({ host: fakeHost({}, [decl("dev.mini.notes", "pinned", "Pinned notes")]), kv, saveDelayMs: 0, clock: manual() });
    await s.load();
    await tick(); await tick();
    expect(s.state("a1").value.status).toBe("error");
    expect(s.state("a1").value.error).toMatch(/not installed/);
    s.dispose();
  });

  it("pauses everything while hidden and catches up when shown", async () => {
    const host = fakeHost({}, [decl("dev.mini.notes", "pinned", "Pinned notes")]);
    const clock = manual();
    const s = new Store({ host, kv: memoryKv(), saveDelayMs: 0, clock });
    await s.load();
    await tick(); await tick();
    const n = host.calls.length;
    s.setHidden("visibility", true);
    expect(clock.timers.length).toBe(0);
    s.setHidden("lifecycle", true);
    s.setHidden("visibility", false);
    expect(s.hidden).toBe(true);
    s.setHidden("lifecycle", false);
    expect(s.hidden).toBe(false);
    expect(host.calls.length).toBeGreaterThanOrEqual(n);
    s.dispose();
  });

  it("turns widgets the Agent queued into dashboard widgets, once", async () => {
    const kv = memoryKv({ [INBOX_KEY]: queueSpec([], { title: "Open notes", action: "notes.list.v1", template: "list", map: { items: "$.notes", title: "$.title" } }).inbox });
    const s = new Store({ host: fakeHost(), kv, saveDelayMs: 0, clock: manual() });
    await s.load();
    expect(Object.values(s.doc.value!.customs).map((c) => c.title)).toContain("Open notes");
    expect(kv.data.get(INBOX_KEY)).toHaveLength(1); // legacy queue is retained without atomic compare-and-swap
    await s.pullInbox();
    expect(Object.keys(s.doc.value!.customs)).toHaveLength(1);
    s.dispose();
  });

  it("says the title of the one tile that was sent here", async () => {
    const tiles = [["t_1", "pinned"], ["t_2", "unknown"]].map(([id, widget]) => ({ id, tile: { kind: "widget", app: "dev.mini.notes", widget }, at: 1 }));
    const kv = memoryKv({ [DOC_KEY]: { items: [], customs: {}, edited: true } });
    const s = new Store({ host: fakeHost(), kv: Object.assign(kv, { list: async (prefix = "") => [...kv.data.keys()].filter((k) => k.startsWith(prefix)), delete: async (k: string) => { kv.data.delete(k); } }), saveDelayMs: 60_000, clock: manual() });
    await s.load();
    s.decls.value = [{ appId: "dev.mini.notes", appName: "Notes", id: "pinned", title: "Pinned notes", action: "x", sizes: ["m"], defaultSize: "m", refreshSec: 60 }];
    const said: string[] = [];
    for (const t of tiles) { kv.data.set(INBOX_PREFIX + t.id, t); await s.pullInbox(); said.push(s.toastText.value ?? ""); }
    expect(said).toEqual(["Added “Pinned notes” to your Dashboard", "Added a tile to your Dashboard"]);
    s.dispose();
  });

  it("keeps queued entries on failed document saves and retries without losing an intervening edit", async () => {
    const entry = queueSpec([], { title: "Queued", action: "notes.list.v1", template: "list" }).entry!;
    const key = INBOX_PREFIX + entry.id;
    const kv = memoryKv();
    let fail = true, release!: () => void, started!: () => void;
    let block = false;
    const startedRead = new Promise<void>(r => { started = r; });
    const get = kv.get.bind(kv), set = kv.set.bind(kv);
    kv.get = async (k) => { if (k === key && block) { started(); await new Promise<void>(r => { release = r; }); } return get(k); };
    kv.set = async (k, v) => { if (k === DOC_KEY && fail) throw Error("disk full"); await set(k, v); };
    const extended = Object.assign(kv, { list: async (prefix = "") => [...kv.data.keys()].filter(k => k.startsWith(prefix)), delete: async (k: string) => { kv.data.delete(k); } });
    const s = new Store({ host: fakeHost(), kv: extended, saveDelayMs: 60_000, clock: manual() });
    await s.load();
    kv.data.set(key, entry);
    block = true; const pulling = s.pullInbox(); await startedRead;
    const id = s.doc.value!.items[0].id; s.rename(id, "new edit"); release(); await pulling;
    expect(kv.data.has(key)).toBe(true);
    expect(s.doc.value!.items[0].title).toBe("new edit");
    fail = false; block = false; await s.pullInbox();
    expect(kv.data.has(key)).toBe(false);
    expect(JSON.stringify(kv.data.get(DOC_KEY))).toContain("new edit");
    expect(JSON.stringify(kv.data.get(DOC_KEY))).toContain("Queued");
    s.dispose();
  });

  it("retains overflow queue entries until space is available", async () => {
    const items = Array.from({ length: 59 }, (_, i) => ({ id: `i${i}`, size: "m", ref: { t: "app", app: "app", widget: `w${i}` } }));
    const a = queueSpec([], { title: "A", action: "a.b.v1", template: "metric" }).entry!;
    const b = queueSpec([], { title: "B", action: "a.b.v1", template: "metric" }).entry!;
    const kv = memoryKv({ [DOC_KEY]: { items, customs: {}, edited: true }, [INBOX_PREFIX + a.id]: a, [INBOX_PREFIX + b.id]: b });
    const extended = Object.assign(kv, { list: async (prefix = "") => [...kv.data.keys()].filter(k => k.startsWith(prefix)), delete: async (k: string) => { kv.data.delete(k); } });
    const s = new Store({ host: fakeHost(), kv: extended, saveDelayMs: 60_000, clock: manual() });
    await s.load();
    expect(s.doc.value!.items).toHaveLength(60);
    expect([...kv.data.keys()].filter(k => k.startsWith(INBOX_PREFIX))).toHaveLength(1);
    s.remove(s.doc.value!.items[0].id); await s.pullInbox();
    expect([...kv.data.keys()].filter(k => k.startsWith(INBOX_PREFIX))).toHaveLength(0);
    expect(Object.values(s.doc.value!.customs).map(c => c.title).sort()).toEqual(["A", "B"]);
    s.dispose();
  });

  it("does not replay a removed legacy tile after reload", async () => {
    const entry = queueSpec([], { title: "Legacy", action: "a.b.v1", template: "metric" }).entry!;
    const kv = memoryKv({ [INBOX_KEY]: [entry] });
    const s = new Store({ host: fakeHost(), kv, saveDelayMs: 60_000, clock: manual() });
    await s.load();
    s.remove(s.doc.value!.items.find(i => i.ref.t === "custom")!.id); await s.flush();
    await s.load();
    expect(Object.values(s.doc.value!.customs).map(c => c.title)).not.toContain("Legacy");
    s.dispose();
  });

  it("processes the new workspace while the old workspace inbox read is blocked", async () => {
    let workspace = "a", release!: () => void, started!: () => void;
    const startedRead = new Promise<void>(r => { started = r; });
    const entry = queueSpec([], { title: "B inbox", action: "a.b.v1", template: "metric" }).entry!;
    const data = new Map<string, Map<string, unknown>>([["a", new Map()], ["b", new Map([[INBOX_PREFIX + entry.id, entry]])]]);
    let block = false;
    const kv: Kv = {
      async get(k, expected) { return structuredClone(data.get(expected!)?.get(k) ?? null); },
      async list(prefix, expected) { if (expected === "a" && block) { started(); await new Promise<void>(r => { release = r; }); } return [...data.get(expected!)!.keys()].filter(k => k.startsWith(prefix!)); },
      async set(k, v, expected) { data.get(expected!)!.set(k, structuredClone(v)); },
      async delete(k, expected) { data.get(expected!)!.delete(k); },
    };
    const s = new Store({ host: fakeHost(), kv, workspace: () => workspace, saveDelayMs: 60_000, clock: manual() });
    await s.load(); await s.flush();
    block = true; const a = s.pullInbox(); await startedRead;
    workspace = "b"; await s.load();
    expect(Object.values(s.doc.value!.customs).map(c => c.title)).toContain("B inbox");
    release(); await a; s.dispose();
  });

  it("a person's button runs the action with approvals and then refreshes", async () => {
    const host = fakeHost({ async actions() { return [{ id: "notes.done.v1", appId: "dev.mini.notes", title: "Done", sideEffect: "local" }]; } }, [decl("dev.mini.notes", "pinned", "Pinned notes")]);
    const s = new Store({ host, kv: memoryKv(), saveDelayMs: 0, clock: manual() });
    await s.load();
    const inst = s.doc.value!.items.find((i) => i.ref.t === "app")!;
    await tick(); await tick();
    expect(await s.runAction(inst.id, { id: "notes.done.v1", input: { id: 1 }, label: "Done" })).toBe(true);
    expect(host.calls).toContain("person:notes.done.v1");
    s.dispose();
  });

  it("a press reads the tile once more a moment later, since Mini may first answer with the old list", async () => {
    // Mini as it is: what was read just before is what a second look within the second gets.
    let list = "Buy milk", mini = "Buy milk", quick = false;
    const host = fakeHost({ async invokeRead() { if (!quick) mini = list; return { kind: "list", items: [{ id: "1", title: mini }] }; }, async invokePerson() { list = "Water the plants"; quick = true; return {}; }, async actions() { return [{ id: "notes.create.v1", appId: "dev.mini.notes", title: "Add", sideEffect: "local" }]; } }, [decl("dev.mini.notes", "pinned", "Pinned notes")]);
    const clock = manual(), s = new Store({ host, kv: memoryKv(), saveDelayMs: 0, clock });
    await s.load(); await tick(); await tick();
    const id = s.doc.value?.items.find((i) => i.ref.t === "app")?.id ?? "", shown = () => JSON.stringify(s.state(id).value.data);
    await s.runAction(id, { id: "notes.create.v1", label: "Add" }); await tick(); await tick();
    expect(shown()).toContain("Buy milk");
    quick = false;
    const later = clock.timers.filter((t) => t.at === clock.now() + READ_AGAIN_MS);
    expect(later).toHaveLength(1);
    clock.clearTimer(later[0]); later[0]?.fn(); await tick(); await tick();
    expect(shown()).toContain("Water the plants");
    s.dispose();
    expect(clock.timers).toHaveLength(0);
  });

  it("offers Undo when the action answers with one of the same app, and only then", async () => {
    const ran: [string, unknown][] = [];
    let output: unknown = { id: "n1", undo: { action: "notes.delete.v1", input: { id: "n1" }, title: "Move it to Trash" } };
    const def = (id: string, appId: string, sideEffect: "local" | "external") => ({ id, appId, title: id, sideEffect });
    const host = fakeHost({
      async actions() { return [def("notes.create.v1", "dev.mini.notes", "local"), def("notes.delete.v1", "dev.mini.notes", "local"), def("notes.send.v1", "dev.mini.notes", "external"), def("board.delete.v1", "dev.mini.teamboard", "local")]; },
      async invokePerson(a, i) { ran.push([a, i]); return output; },
    });
    const s = new Store({ host, kv: memoryKv(), saveDelayMs: 0, clock: manual() });
    await s.load();
    const inst = s.doc.value?.items.find((i) => i.ref.t === "app") ?? s.doc.value?.items[0];
    const add = { id: "notes.create.v1", label: "Write a note", input: { title: "Milk" }, done: "Note added" };
    await s.runAction(inst?.id ?? "", add);
    expect(s.toastText.value).toBe("Note added");
    s.toastUndo.value?.(); await tick();
    expect(ran.at(-1)).toEqual(["notes.delete.v1", { id: "n1" }]);
    for (const undo of [{ action: "board.delete.v1", input: {} }, { action: "notes.send.v1" }, { action: "notes.delete.v1", input: "n1" }]) {
      output = { undo };
      await s.runAction(inst?.id ?? "", add);
      expect(s.toastUndo.value).toBeUndefined();
    }
    s.dispose();
  });

  it("takes the answer's undo before the button's own, and offers none when nothing changed", async () => {
    let output: unknown;
    const def = (id: string) => ({ id, appId: "dev.mini.notes", title: id, sideEffect: "local" as const }), ran: string[] = [];
    const host = fakeHost({ async actions() { return [def("notes.tick.v1"), def("notes.untick.v1"), def("notes.back.v1")]; }, async invokePerson(a) { ran.push(a); return output; } });
    const s = new Store({ host, kv: memoryKv(), saveDelayMs: 0, clock: manual() });
    await s.load();
    const inst = s.doc.value?.items[0]?.id ?? "", tickOff = { id: "notes.tick.v1", label: "Mark done", done: "Marked done", undo: { id: "notes.untick.v1" } };
    for (const [answer, back] of [[{}, "notes.untick.v1"], [{ undo: { action: "notes.back.v1" } }, "notes.back.v1"], [{ undo: null }, undefined]] as const) {
      output = answer;
      await s.runAction(inst, tickOff);
      const undo = s.toastUndo.value;
      expect(!!undo).toBe(!!back);
      undo?.(); await tick();
      if (back) expect(ran.at(-1)).toBe(back);
    }
    s.dispose();
  });

  it("adds a pasted list one by one, says once how many with one Undo, and answers why one was not added", async () => {
    const ran: [string, unknown][] = [];
    const def = (id: string) => ({ id, appId: "dev.mini.notes", title: id, sideEffect: "local" as const });
    const host = fakeHost({
      async actions() { return [def("notes.todo.add.v1"), def("notes.todo.remove.v1")]; },
      async invokePerson(a, i) {
        ran.push([a, i]);
        const { text } = i as { text: string };
        if (text === "Eggs") throw new Error("That note is no longer here.");
        return a === "notes.todo.add.v1" ? { undo: { action: "notes.todo.remove.v1", input: { text } } } : {};
      },
    });
    const s = new Store({ host, kv: memoryKv(), saveDelayMs: 0, clock: manual() });
    await s.load();
    const list = ["Milk", "Eggs", "Bread"].map((text) => ({ id: "notes.todo.add.v1", label: "Add a to-do", input: { text }, done: "Added" }));
    expect(await s.runMany(s.doc.value?.items[0]?.id ?? "", list)).toEqual([null, "That note is no longer here.", null]);
    expect(s.toastText.value).toBe("2 added");
    s.toastUndo.value?.(); await tick(); await tick();
    expect(ran.slice(3)).toEqual([["notes.todo.remove.v1", { text: "Bread" }], ["notes.todo.remove.v1", { text: "Milk" }]]);
    s.dispose();
  });

  it("an unreadable stored dashboard falls back to the default instead of failing", async () => {
    const s = new Store({ host: fakeHost(), kv: memoryKv({ [DOC_KEY]: "garbage" }), saveDelayMs: 0, clock: manual() });
    await s.load();
    expect(s.doc.value!.items.length).toBe(4);
    s.dispose();
  });

  it("picks up apps installed later when the window comes back, at most every 20 seconds", async () => {
    let t = 5_000_000;
    let list: WidgetDecl[] = [];
    let asked = 0;
    const host = fakeHost({ async widgets() { asked++; return { decls: list, source: "widgets" }; } });
    const s = new Store({ host, kv: memoryKv(), saveDelayMs: 0, clock: manual(), now: () => t });
    await s.load();
    expect(s.doc.value!.items).toHaveLength(4);
    list = [decl("dev.mini.notes", "pinned", "Pinned notes")];
    s.focused(); await tick(); await tick();
    expect(asked).toBe(1);
    t += 25_000;
    s.focused(); await tick(); await tick();
    expect(asked).toBe(2);
    expect(s.doc.value!.items).toHaveLength(5);
    s.dispose();
  });
});
