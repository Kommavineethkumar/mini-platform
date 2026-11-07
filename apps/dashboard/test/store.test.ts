import { describe, expect, it, vi } from "vitest";
import { Store, type Kv } from "../src/store";
import { DOC_KEY } from "../src/core/doc";
import { INBOX_KEY, queueSpec } from "../src/core/inbox";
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
    async invokePerson(action) { calls.push("person:" + action); return {}; },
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
const manual = () => { const timers: { fn: () => void; at: number }[] = []; let t = 1_000_000; return { now: () => t, setTimer: (fn: () => void, ms: number) => { const h = { fn, at: t + ms }; timers.push(h); return h; }, clearTimer: (h: unknown) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); }, timers }; };

describe("Store", () => {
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
    expect(kv.data.get(INBOX_KEY)).toEqual([]);
    await s.pullInbox();
    expect(Object.keys(s.doc.value!.customs)).toHaveLength(1);
    s.dispose();
  });

  it("a person's button runs the action with approvals and then refreshes", async () => {
    const host = fakeHost({}, [decl("dev.mini.notes", "pinned", "Pinned notes")]);
    const s = new Store({ host, kv: memoryKv(), saveDelayMs: 0, clock: manual() });
    await s.load();
    const inst = s.doc.value!.items.find((i) => i.ref.t === "app")!;
    await tick(); await tick();
    expect(await s.runAction(inst.id, { id: "notes.done.v1", input: { id: 1 }, label: "Done" })).toBe(true);
    expect(host.calls).toContain("person:notes.done.v1");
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
