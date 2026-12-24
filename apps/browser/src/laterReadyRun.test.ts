import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { laterCopyKey, type LaterCopy } from "./core/laterCopy";
import { withChoice, type LaterReady } from "./core/laterReady";
import type { LaterItem, LaterList } from "./core/readLater";
import { KV } from "./core/types";
import { laterReadyActions, READY_ACTION, READY_ID } from "./laterReadyRun";
import type { Ctx } from "./watch/worker";

const DAY = 86_400_000, at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
let clock = at(24, 7, 50);
const words = (name: string) => Array.from({ length: 9 }, (_, i) => `The ${name} story goes on here for a while, and part ${"abcdefghi"[i]} of it has something to say about boats.`);
const html = (name: string) => `<html><head><title>Story ${name}</title></head><body><nav><a href="/">Home</a></nav><article><h1>Story ${name}</h1>${words(name).map((w) => `<p>${w}</p>`).join("")}<p>More is in <a href="https://links.example/next">the next part</a> of this story.</p></article></body></html>`;
const copy = (id: string): LaterCopy => ({ v: 1, url: `https://${id}.example/story`, title: `Story ${id}`, byline: "", siteName: "", savedAt: 5, blocks: words(id).map((text) => ({ t: "p" as const, text })) });
const item = (id: string, daysAgo: number, more: Partial<LaterItem> = {}): LaterItem => ({ id, url: `https://${id}.example/story`, title: `Story ${id}`, addedAt: at(24, 7) - daysAgo * DAY, minutes: 8, copyAt: 5, ...more });
const link = (id: string, daysAgo: number): LaterItem => ({ id, url: `https://${id}.example/story`, title: "", addedAt: at(24, 7) - daysAgo * DAY });
const plan = (more: Partial<LaterReady> = {}): LaterReady => ({ ...withChoice(null, { when: { at: "08:00" }, day: "2026-12-24", count: 3, tell: true, model: false }), ...more });

type Site = { status?: number; body?: string; url?: string } | Error;
function host(items: LaterItem[], o: { ready?: LaterReady | null; settings?: Record<string, unknown>; model?: (q: unknown) => unknown } = {}) {
  const kv = new Map<string, unknown>([[KV.readLater, { v: 1, items }]]), sites: Record<string, Site> = {}, calls: { op: string; args: any }[] = [], state = { offline: false, busy: false, dnd: { on: false, until: null as number | null }, schedules: [] as any[], page: undefined as undefined | (() => unknown) };
  if (o.ready !== null) kv.set(KV.laterReady, o.ready ?? plan());
  for (const x of items) if (x.copyAt) kv.set(laterCopyKey(x.id), copy(x.id));
  const same = (k: string, c: any) => JSON.stringify(kv.get(k)) === JSON.stringify(c.present ? c.value : undefined);
  const cap = async (capability: string, op: string, args: any = {}): Promise<unknown> => {
    const name = `${capability}/${op}`;
    calls.push({ op: name, args: structuredClone(args) });
    switch (name) {
      case "storage.kv/get": return { value: structuredClone(kv.get(args.key)) ?? null };
      case "storage.kv/set": kv.set(args.key, structuredClone(args.value)); return {};
      case "storage.kv/delete": kv.delete(args.key); return {};
      case "storage.kv/compareExchangeMany": if (!Object.entries(args.checks).every(([k, c]) => same(k, c))) return { swapped: false }; for (const [k, v] of Object.entries(args.entries)) kv.set(k, structuredClone(v)); return { swapped: true };
      case "net.fetch/request": {
        clock += 1000;
        if (state.offline) throw Object.assign(new Error("error sending request"), { code: "upstream_error" });
        const id = /\/\/([^.]+)\./.exec(args.url)?.[1] ?? "", site = sites[id] ?? { body: html(id) };
        if (site instanceof Error) throw site;
        return { status: 200, url: args.url, headers: { "content-type": "text/html" }, size: 1000, ...site };
      }
      case "host.webview/conditions": return state.busy ? { pressure: "critical" } : {};
      case "host.webview/create": if (!state.page) throw Object.assign(new Error("no window"), { code: "unsupported_role" }); return { id: "wv_1" };
      case "host.webview/eval": clock += 500; return { result: state.page?.() };
      case "host.webview/closeAll": case "host.webview/setMuted": case "host.webview/close": return {};
      case "model/models": return { models: o.model ? [{ id: "m" }] : [] };
      case "model/complete": return { text: JSON.stringify(o.model?.(JSON.parse(args.messages[0].content))) };
      case "schedule/list": return { schedules: state.schedules };
      case "schedule/set": state.schedules = [{ id: args.id, enabled: true, spec: { expr: args.cron } }]; return {};
      case "schedule/remove": state.schedules = []; return {};
      case "notify/dnd": return state.dnd;
      case "notify/toast": return { ok: true };
      default: throw new Error(`unexpected ${name}`);
    }
  };
  const ctx = (actor: Ctx["actor"] = { kind: "system" }): Ctx => ({ cap, actor, settings: { updatesQuiet: false, ...o.settings }, invoke: async () => ({}) });
  return {
    kv, sites, state, run: (input?: object, actor?: Ctx["actor"]) => laterReadyActions[READY_ACTION](input, ctx(actor)),
    did: (op: string) => calls.filter((c) => c.op === op), ready: () => kv.get(KV.laterReady) as LaterReady, list: () => kv.get(KV.readLater) as LaterList,
    picks: () => (kv.get(KV.laterReady) as LaterReady).pack?.picks.map((p) => p.id) ?? [], asked: () => calls.filter((c) => c.op === "net.fetch/request").map((c) => /\/\/([^.]+)\./.exec(c.args.url)?.[1]),
    toasts: () => calls.filter((c) => c.op === "notify/toast").map((c) => c.args.text as string),
    /** When the host wakes it next, on this day. */ next: () => { const [m, h] = String(state.schedules[0]?.spec.expr).split(" ").map(Number); const d = new Date(clock); d.setUTCHours(h ?? 0, m, 0, 0); return d.getTime(); },
  };
}

beforeEach(() => { clock = at(24, 7, 50); vi.spyOn(Date, "now").mockImplementation(() => clock); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("before the time", () => {
  it("fetches the words of chosen pages that have none, keeps them as Read later does, and says nothing yet", async () => {
    const h = host([link("a", 1), item("b", 2), link("c", 40)]);
    await h.run();
    expect(h.asked().sort()).toEqual(["a", "c"]);
    expect(h.list().items.find((x) => x.id === "a")).toMatchObject({ title: "Story a", copyAt: expect.any(Number), minutes: 1 });
    const kept = h.kv.get(laterCopyKey("a")) as LaterCopy;
    expect(kept.blocks.filter((b) => b.t === "p")).toHaveLength(10);
    expect(kept.blocks.at(-1)).toMatchObject({ links: [{ url: "https://links.example/next" }] });
    expect(h.ready().pack).toBeUndefined();
    expect(h.toasts()).toEqual([]);
    expect(h.next()).toBe(at(24, 8));
  });
  it("waits until shortly before, and takes its place in the schedule away when it is off", async () => {
    clock = at(24, 3);
    const h = host([link("a", 1)]);
    await h.run();
    expect(h.asked()).toEqual([]);
    expect(h.next()).toBe(at(24, 7, 48));
    h.kv.delete(KV.laterReady);
    await h.run();
    expect(h.state.schedules).toEqual([]);
    expect(h.did("schedule/remove")[0]?.args).toEqual({ id: READY_ID });
  });
});

describe("at the time", () => {
  it("makes the list, each page with its own words about it, and sends one notice", async () => {
    clock = at(24, 8);
    const h = host([item("a", 1), item("b", 2), item("c", 40), item("d", 50)]);
    await h.run();
    expect(h.picks()).toHaveLength(3);
    for (const p of h.ready().pack?.picks ?? []) expect(words(p.id).join(" ")).toContain(p.about);
    expect(h.toasts()).toEqual(["Your reading is ready: 3 pages, about 24 min"]);
    expect(h.did("notify/toast")[0]?.args).toMatchObject({ action: "Show", deliver: true, view: { params: { readLater: true } } });
    expect(h.ready().day).toBe("2026-12-25");
    // The same minute again changes and says nothing.
    await h.run();
    expect(h.toasts()).toHaveLength(1);
  });
  it("without a network has the pages whose words are here, and holds nothing against the others", async () => {
    clock = at(24, 8);
    const h = host([link("a", 1), link("b", 2), link("c", 3), item("d", 40), item("e", 50)]);
    h.state.offline = true;
    await h.run();
    expect(h.picks().sort()).toEqual(["d", "e"]);
    expect(h.asked()).toHaveLength(2); // two that do not answer: the network is gone
    expect(h.ready().cannot).toEqual({});
  });
  it("with nothing here and no network it asks again a while later, and then has them", async () => {
    clock = at(24, 8);
    const h = host([link("a", 1), link("b", 2)]);
    h.state.offline = true;
    await h.run();
    expect(h.ready().pack).toBeUndefined();
    expect(h.ready().day).toBe("2026-12-24");
    expect(h.toasts()).toEqual([]);
    clock = h.next();
    expect(clock).toBeGreaterThanOrEqual(at(24, 8, 15));
    h.state.offline = false;
    await h.run();
    expect(h.picks().sort()).toEqual(["a", "b"]);
    expect(h.toasts()).toEqual(["Your reading is ready: 2 pages, about 2 min"]);
  });
  it("lets the day go when the network stays away", async () => {
    clock = at(24, 11, 30);
    const h = host([link("a", 1), link("b", 2)]);
    h.state.offline = true;
    await h.run();
    expect(h.ready().day).toBe("2026-12-25");
    expect(h.toasts()).toEqual([]);
  });
  it("passes over a page that is gone, shut or no article, takes another, and never asks a gone one again", async () => {
    clock = at(24, 8);
    const h = host([link("gone", 1), link("shut", 2), link("video", 3), item("a", 30), item("b", 31), item("c", 32)]);
    h.sites.gone = { status: 404, body: "not here" };
    h.sites.shut = { status: 200, url: "https://shut.example/login", body: "<html><body><form><input type=password></form></body></html>" };
    h.sites.video = { body: `<html><head><title>Clip</title></head><body><main><p>${"A clip of boats and more boats ".repeat(8)}</p></main></body></html>` };
    await h.run();
    expect(h.picks().sort()).toEqual(["a", "b", "c"]);
    expect(Object.fromEntries(Object.entries(h.ready().cannot).map(([id, c]) => [id, c.why]))).toEqual({ gone: "gone", shut: "closed", video: "closed" });
    clock = at(29, 8); // later that week, when the first pages rest no more
    await h.run();
    expect(h.asked().filter((x) => x === "gone")).toHaveLength(1);
  });
  it("a page that is gone from its site is still read from its copy", async () => {
    clock = at(24, 8);
    const h = host([item("a", 1)]);
    h.sites.a = { status: 404 };
    await h.run();
    expect(h.picks()).toEqual(["a"]);
    expect(h.asked()).toEqual([]);
  });
  it("loads nothing while the computer is short of memory", async () => {
    clock = at(24, 8);
    const h = host([link("a", 1), item("b", 40)]);
    h.state.busy = true;
    await h.run();
    expect(h.asked()).toEqual([]);
    expect(h.picks()).toEqual(["b"]);
  });
  it("a row whose words were lost is not ready", async () => {
    clock = at(24, 8);
    const h = host([item("a", 1), item("b", 40)]);
    h.kv.delete(laterCopyKey("a"));
    await h.run();
    expect(h.picks()).toEqual(["b"]);
    expect(h.list().items.find((x) => x.id === "a")?.copyAt).toBeUndefined();
  });
  it("chooses from a list of 500 without loading more than it needs", async () => {
    clock = at(24, 8);
    const h = host(Array.from({ length: 500 }, (_, i) => (i % 2 ? link(`p${i}`, i) : item(`p${i}`, i))));
    await h.run();
    expect(h.picks()).toHaveLength(3);
    expect(h.asked().length).toBeLessThanOrEqual(3);
  });
});

describe("quiet hours", () => {
  const settings = { updatesQuiet: true, updatesQuietFrom: "22:00", updatesQuietTo: "08:00" };
  it("has the list at the time, and the notice when they end", async () => {
    clock = at(24, 6, 30);
    const h = host([item("a", 1)], { settings, ready: plan({ when: { at: "06:30" } }) });
    await h.run();
    expect(h.picks()).toEqual(["a"]);
    expect(h.toasts()).toEqual([]);
    expect(h.next()).toBe(at(24, 8));
    clock = at(24, 8);
    await h.run();
    expect(h.toasts()).toEqual(["Your reading is ready: 1 page, about 8 min"]);
  });
  it("sends none when the person looked before they ended, or read everything", async () => {
    clock = at(24, 6, 30);
    const h = host([item("a", 1)], { settings, ready: plan({ when: { at: "06:30" } }) });
    await h.run();
    h.kv.set(KV.readLater, { v: 1, items: [{ ...h.list().items[0], readAt: clock }] });
    clock = at(24, 8);
    await h.run();
    expect(h.toasts()).toEqual([]);
    expect(h.ready().pack?.tell).toBeUndefined();
  });
  it("waits for Do Not Disturb as well", async () => {
    clock = at(24, 8);
    const h = host([item("a", 1)]);
    h.state.dnd = { on: true, until: at(24, 9) };
    await h.run();
    expect(h.toasts()).toEqual([]);
    expect(h.next()).toBe(at(24, 9));
  });
});

describe("on the person's press", () => {
  it("now: other pages than those that are there, and no notice", async () => {
    clock = at(24, 12);
    const h = host([item("a", 1), item("b", 2), item("c", 3), item("d", 40)], { ready: plan({ day: "2026-12-25", count: 2 }) });
    await h.run({ do: "now" }, { kind: "app", appId: "dev.mini.browser" });
    const first = h.picks();
    expect(first).toHaveLength(2);
    await h.run({ do: "now" }, { kind: "app", appId: "dev.mini.browser" });
    expect(h.picks().some((id) => first.includes(id))).toBe(false);
    expect(h.toasts()).toEqual([]);
    expect(h.ready().day).toBe("2026-12-25");
  });
  it("swap: a page whose words are here, else one that is loaded, else none", async () => {
    clock = at(24, 12);
    const h = host([item("a", 1), item("b", 2), link("c", 3)], { ready: plan({ day: "2026-12-25", pack: { at: clock, picks: [{ id: "a", why: "new" }], seen: true } }) });
    expect(await h.run({ do: "swap", id: "a" })).toEqual({ ready: 1 });
    expect(h.picks()).toEqual(["b"]);
    expect(h.asked()).toEqual([]);
    expect(await h.run({ do: "swap", id: "b" })).toEqual({ ready: 1 });
    expect(h.picks()).toEqual(["c"]);
    expect(await h.run({ do: "swap", id: "c" })).toEqual({ ready: 0 });
    expect(h.picks()).toEqual(["c"]);
  });
  it("is refused to agents and other apps", async () => {
    const h = host([item("a", 1)]);
    for (const actor of [{ kind: "agent" }, { kind: "external" }, { kind: "app", appId: "dev.mini.notes" }]) await expect(h.run({ do: "now" }, actor)).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("the person's AI service", () => {
  const model = vi.fn((q: any) => ({ line: q.sentences.length }));
  beforeEach(() => { model.mockClear(); });
  it("is not asked without a yes", async () => {
    clock = at(24, 8);
    await host([item("a", 1)], { model }).run();
    expect(model).not.toHaveBeenCalled();
  });
  it("with a yes picks one of the page's own sentences, and gets no address", async () => {
    clock = at(24, 8);
    const h = host([item("a", 1)], { model, ready: plan({ model: true }) });
    await h.run();
    expect(h.ready().pack?.picks[0]?.about).toBe(words("a")[8]);
    expect(JSON.stringify(h.did("model/complete"))).not.toContain("https://");
    expect(h.did("model/complete")[0]?.args).not.toHaveProperty("tools");
  });
});
