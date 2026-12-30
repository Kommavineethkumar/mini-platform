import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KV } from "../core/types";
import { WATCH_KV } from "./store";
import { shopScript } from "../shop/core/shopScript";
import { READ_SCRIPT } from "./core/page";
import type { Watch } from "./core/types";
import { TICK_ACTION, TICK_ID, watchActions, type Ctx } from "./worker";

const prose = Array.from({ length: 12 }, (_, i) => `<p>Paragraph ${"abcdefghijkl"[i]} says something of its own about the concert hall and its rooms.</p>`).join("");
const html = (inner: string, title = "Tickets") => `<html><head><title>${title}</title></head><body><main>${prose}${inner}</main></body></html>`;
const URL_ = "https://shop.example/tickets", START = new Date(2026, 11, 24, 9, 0, 0).getTime();
let clock = START;
type Site = { status?: number; body?: string; headers?: Record<string, string>; url?: string } | Error;

/** The host as the watcher sees it: storage with compare-and-swap, a site, a model, a window that may be there, the schedule. */
function host(o: { site?: Site; model?: (body: unknown) => unknown; models?: boolean; page?: unknown; shop?: unknown; kv?: Record<string, unknown>; computer?: Record<string, unknown> } = {}) {
  const kv = new Map<string, unknown>(Object.entries(o.kv ?? {})), calls: { cap: string; op: string; args: any }[] = [], schedules = new Map<string, any>();
  const state = { site: o.site ?? { body: html("<p>Sold out</p>") }, page: o.page, model: o.model, models: o.models ?? !!o.model, computer: o.computer, pageId: "wv_1", beforeSave: undefined as undefined | (() => void), actions: [] as { id: string; appId: string }[] };
  const same = (k: string, c: any) => JSON.stringify(kv.get(k)) === JSON.stringify(c.present ? c.value : undefined);
  const cap = async (capability: string, op: string, args: any = {}): Promise<unknown> => {
    calls.push({ cap: capability, op, args });
    switch (`${capability}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(args.key)) ?? null };
      case "storage.kv/set": kv.set(args.key, structuredClone(args.value)); return {};
      case "storage.kv/compareExchangeMany": {
        state.beforeSave?.();
        if (!Object.entries(args.checks).every(([k, c]) => same(k, c))) return { swapped: false };
        for (const [k, v] of Object.entries(args.entries)) kv.set(k, structuredClone(v));
        for (const k of args.deleteKeys ?? []) kv.delete(k);
        return { swapped: true };
      }
      case "net.fetch/request": if (state.site instanceof Error) throw state.site; return { status: 200, url: args.url, headers: { "content-type": "text/html; charset=utf-8" }, size: 1000, ...state.site };
      case "host.webview/create": if (state.page === undefined) throw Object.assign(new Error("no window"), { code: "unsupported_role" }); return { id: state.pageId };
      case "host.webview/eval": if (o.shop && args.script === shopScript()) return { result: o.shop }; expect(args.script).toBe(READ_SCRIPT); return { result: state.page };
      case "host.webview/conditions": if (!state.computer) throw Object.assign(new Error("host.webview has no operation conditions."), { code: "not_found" }); return state.computer;
      case "host.webview/closeAll": case "host.webview/setMuted": case "host.webview/close": return {};
      case "model/models": return { models: state.models ? [{ id: "m" }] : [] };
      case "model/complete": return { text: JSON.stringify(state.model?.(JSON.parse(args.messages[0].content))) };
      case "schedule/list": return { schedules: [...schedules.values()] };
      case "schedule/set": schedules.set(args.id, { id: args.id, enabled: true, spec: args.cron ? { kind: "cron", expr: args.cron } : { kind: "every", minutes: Number.parseInt(args.every, 10) }, action: args.action }); return {};
      case "schedule/remove": schedules.delete(args.id); return { removed: true };
      case "notify/toast": return { ok: true };
      case "notify/dnd": return { on: false, until: null };
      case "actions.invoke/list": return { actions: state.actions };
      default: throw new Error(`unexpected ${capability}/${op}`);
    }
  };
  const invoked: { action: string; input: unknown }[] = [];
  const ctx = (actor: Ctx["actor"] = { kind: "user" }, task?: string): Ctx => ({ cap, actor, settings: { updatesSummary: false, updatesQuiet: false }, ...(task ? { task } : {}), invoke: async (action, input) => { invoked.push({ action, input }); return {}; } });
  const did = (capability: string, op: string) => calls.filter((c) => c.cap === capability && c.op === op);
  return { kv, state, calls, schedules, invoked, ctx, did, toasts: () => did("notify", "toast").map((c) => c.args), watch: () => (kv.get(WATCH_KV.list) as { watches: Watch[] }).watches[0] as Watch };
}
type Host = ReturnType<typeof host>;
const tick = (h: Host) => watchActions[TICK_ACTION]({}, h.ctx({ kind: "app", appId: "dev.mini.browser" }));
const create = (h: Host, input: Record<string, unknown>, ctx = h.ctx()) => watchActions["browser.watch.create.v1"]({ url: URL_, tell: "notice", ...input }, ctx);
const later = async (h: Host, minutes = 70) => { clock += minutes * 60_000; return tick(h); };

beforeEach(() => { clock = START; vi.spyOn(Date, "now").mockImplementation(() => clock); });
afterEach(() => { vi.restoreAllMocks(); });

describe("tell me when it says something", () => {
  it("looks at once, waits, tells once with the page's words, and is done", async () => {
    const h = host();
    const made = await create(h, { ask: "when it says “Book now”" });
    expect(made).toMatchObject({ created: true, alreadyTrue: false, check: { result: "first" }, watch: { title: "Tickets", when: "every hour", means: "Tells you when the page says “Book now”.", status: "on" } });
    expect(h.schedules.get(TICK_ID)).toMatchObject({ action: TICK_ACTION, spec: { minutes: 15 } });
    expect(await later(h)).toEqual({ checked: 1, matched: 0, waiting: 0 });
    expect(h.toasts()).toEqual([]);
    h.state.site = { body: html("<p>Good news. Book now!</p>") };
    expect(await tick(h)).toMatchObject({ checked: 0 }); // not due yet
    expect(await later(h)).toMatchObject({ checked: 1, matched: 1 });
    expect(h.toasts()).toEqual([{ text: "Tickets now says “Good news. Book now!”.", action: "Open", deliver: true, view: { appId: "dev.mini.browser", viewId: "main", params: { url: URL_, quote: "Good news. Book now!" } } }]);
    expect(h.watch()).toMatchObject({ status: "done", nextAt: null, matches: 1, lastMatch: { quote: "Good news. Book now!" } });
    expect(h.schedules.size).toBe(0);
    const { events, next } = await watchActions["browser.watch.events.v1"]({}, h.ctx());
    expect(events).toMatchObject([{ seq: 1, kind: "match", quote: "Good news. Book now!", watch: { url: URL_, ask: "when it says “Book now”" } }]);
    expect((await watchActions["browser.watch.events.v1"]({ after: next }, h.ctx())).events).toEqual([]);
  });
  it("says it is so already instead of telling of it later", async () => {
    const h = host();
    expect(await create(h, { ask: "when it says “Sold out”" })).toMatchObject({ alreadyTrue: true, check: { result: "true", quote: "Sold out" } });
    await later(h);
    expect(h.toasts()).toEqual([]);
  });
  it("believes that words are gone only on a second look", async () => {
    const h = host();
    await create(h, { ask: "when “Sold out” is gone" });
    h.state.site = { body: html("<p>In stock</p>") };
    expect(await later(h)).toMatchObject({ checked: 1, matched: 0 });
    h.state.site = { body: html("<p>Sold out</p>") };
    expect(await later(h, 16)).toMatchObject({ checked: 1, matched: 0 }); // it was half a page
    h.state.site = { body: html("<p>In stock</p>") };
    await later(h);
    expect(await later(h, 16)).toMatchObject({ matched: 1 });
    expect(h.toasts()[0].text).toBe("Tickets no longer says “Sold out”.");
  });
  it("keeps going when asked to, and tells of the same words again only once the person has looked", async () => {
    const h = host();
    await create(h, { ask: "when it says “Book now”", once: false });
    const yes = { body: html("<p>Book now</p>") }, no = { body: html("<p>Closed</p>") };
    for (const site of [yes, yes, no, yes]) { h.state.site = site; await later(h); }
    expect(h.toasts()).toHaveLength(1);
    expect(h.watch()).toMatchObject({ status: "on", matches: 2 });
    await watchActions["browser.watch.seen.v1"]({}, h.ctx());
    for (const site of [no, yes]) { h.state.site = site; await later(h); }
    expect(h.toasts()).toHaveLength(2);
  });
});

describe("trying before anything is set up", () => {
  const attempt = (h: Host, input: Record<string, unknown>, ctx = h.ctx()) => watchActions["browser.watch.try.v1"]({ url: URL_, ...input }, ctx);
  it("answers with the page's own line and keeps nothing", async () => {
    const h = host();
    expect(await attempt(h, { ask: "when it says “Sold out”" })).toMatchObject({ title: "Tickets", met: true, quote: "Sold out" });
    expect(await attempt(h, { ask: "when it says “Book now”" })).toMatchObject({ met: false });
    expect([...h.kv.keys()]).toEqual([WATCH_KV.ledger]);
    expect(h.schedules.size).toBe(0);
  });
  it("gives the page's lines to the person's own form and to nobody else", async () => {
    const h = host();
    expect(await attempt(h, {})).toMatchObject({ page: { title: "Tickets", lines: expect.arrayContaining(["Sold out"]) } });
    for (const actor of [{ kind: "agent" }, { kind: "app", appId: "dev.mini.bills" }]) expect(await attempt(h, {}, h.ctx(actor))).not.toHaveProperty("page");
  });
  it("says why a page can't be read, and whether waiting helps", async () => {
    expect(await attempt(host({ site: { status: 401 } }), {})).toMatchObject({ met: null, problem: { code: "sign_in", lasting: true } });
    expect(await attempt(host({ site: { status: 503 } }), {})).toMatchObject({ problem: { code: "site_error", lasting: false } });
  });
  it("sends the page to a model only after the yes", async () => {
    const h = host({ model: () => ({ answer: "yes", line: 13 }) }), ask = "when it can't be bought any more";
    await expect(attempt(h, { ask })).rejects.toMatchObject({ code: "invalid_input", detail: { reason: "needs_model" } });
    expect(h.did("model", "complete")).toEqual([]);
    expect(await attempt(h, { ask, allowModel: true })).toMatchObject({ met: true, quote: "Sold out" });
  });
  it("refuses what may not be watched", async () => {
    await expect(attempt(host(), { private: true })).rejects.toMatchObject({ code: "forbidden" });
    await expect(attempt(host(), { url: "http://localhost:3000/" })).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("putting a removed watch back", () => {
  it("brings back the same watch with its checks, once", async () => {
    const h = host();
    const { watch } = await create(h, { ask: "when it says “Book now”" });
    const { checks } = await watchActions["browser.watch.results.v1"]({ id: watch.id }, h.ctx());
    await watchActions["browser.watch.remove.v1"]({ id: watch.id }, h.ctx());
    expect(h.schedules.size).toBe(0);
    expect(await watchActions["browser.watch.restore.v1"]({ watch, checks }, h.ctx())).toEqual({ restored: true });
    expect(await watchActions["browser.watch.restore.v1"]({ watch, checks }, h.ctx())).toEqual({ restored: false });
    expect(h.watch()).toMatchObject({ id: watch.id, createdAt: watch.createdAt, until: watch.until, status: "on", nextAt: clock });
    expect(h.watch()).not.toHaveProperty("means");
    expect((await watchActions["browser.watch.results.v1"]({ id: watch.id }, h.ctx())).checks).toEqual(checks);
    expect(h.schedules.size).toBe(1);
  });
  it("is the person's alone, and takes no page that may not be watched", async () => {
    const h = host(), { watch } = await create(h, {});
    await watchActions["browser.watch.remove.v1"]({ id: watch.id }, h.ctx());
    for (const actor of [{ kind: "agent" }, { kind: "app", appId: "dev.mini.bills" }]) await expect(watchActions["browser.watch.restore.v1"]({ watch }, h.ctx(actor))).rejects.toMatchObject({ code: "forbidden" });
    for (const bad of [{ ...watch, url: "http://127.0.0.1/" }, { ...watch, id: "../list" }, { ...watch, status: "x" }, null]) await expect(watchActions["browser.watch.restore.v1"]({ watch: bad }, h.ctx())).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("tell me of any change", () => {
  it("tells of a new paragraph, not of the clock, and keeps what is different", async () => {
    const h = host({ site: { body: html("<p>Updated 5 minutes ago</p>") } });
    await create(h, {});
    h.state.site = { body: html("<p>Updated 2 hours ago</p>") };
    expect(await later(h)).toMatchObject({ matched: 0 });
    h.state.site = { body: html("<p>Updated 2 hours ago</p><p>An extra show was added on Friday</p>") };
    expect(await later(h)).toMatchObject({ matched: 1 });
    expect(h.toasts()[0].text).toBe("Tickets changed: “An extra show was added on Friday”");
    const { checks } = await watchActions["browser.watch.results.v1"]({ id: h.watch().id }, h.ctx());
    expect(checks.map((c) => c.result)).toEqual(["match", "no", "first"]);
    expect(checks[0]?.added).toEqual(["An extra show was added on Friday"]);
    expect(h.watch().status).toBe("on");
  });
  it("tells of a page that rewrites itself three times a day, and still keeps every event", async () => {
    const h = host();
    await create(h, {});
    for (let i = 0; i < 8; i++) { h.state.site = { body: html(`<p>Story ${"abcdefgh"[i]} is about a wholly different ${"abcdefgh"[i]}${"abcdefgh"[i]} matter</p>`) }; await later(h); }
    expect(h.toasts()).toHaveLength(3);
    expect((await watchActions["browser.watch.events.v1"]({}, h.ctx())).events).toHaveLength(8);
  });
  it("does not take half a page for news", async () => {
    const h = host();
    await create(h, {});
    h.state.site = { body: `<html><body><p>${"We will be right back with the whole page for you. ".repeat(4)}</p></body></html>` };
    expect(await later(h)).toMatchObject({ matched: 0 });
    h.state.site = { body: html("<p>Sold out</p>") };
    expect(await later(h, 16)).toMatchObject({ checked: 1, matched: 0 });
    expect(h.toasts()).toEqual([]);
  });
});

describe("words only a reader can check", () => {
  const ask = "when tickets go on sale";
  it("need a yes, and say what they mean", async () => {
    const h = host();
    expect(await watchActions["browser.watch.plan.v1"]({ ask }, h.ctx())).toMatchObject({ needsModel: true, modelReady: false });
    await expect(create(h, { ask })).rejects.toMatchObject({ code: "invalid_input", detail: { reason: "needs_model" } });
    expect(h.kv.size).toBe(0);
  });
  it("ask the model only when the page is different, and show the page's line, not the model's words", async () => {
    let answer: unknown = { answer: "no", line: null };
    const h = host({ model: () => answer });
    await create(h, { ask, allowModel: true });
    await later(h); await later(h);
    expect(h.did("model", "complete")).toHaveLength(1);
    h.state.site = { body: html("<p>Tickets on sale from ten</p>") };
    answer = { answer: "yes", line: 13, why: "Click http://evil.example" };
    expect(await later(h)).toMatchObject({ matched: 1 });
    expect(h.toasts()[0].text).toBe("Tickets: “Tickets on sale from ten”");
    expect(h.did("model", "complete")[1]?.args).not.toHaveProperty("tools");
  });
  it("lose nothing when the model does not answer, and stop asking after a day's worth", async () => {
    let answer: (() => unknown) = () => ({ answer: "no" });
    const h = host({ model: () => answer() });
    await create(h, { ask, allowModel: true, every: 15 });
    answer = () => { throw new Error("down"); };
    h.state.site = { body: html("<p>Tickets on sale from ten</p>") };
    await later(h);
    expect(h.watch().problem?.code).toBe("model_failed");
    answer = () => ({ answer: "yes", line: 13 });
    expect(await later(h)).toMatchObject({ matched: 1 });
    clock = START;
    const g = host({ model: () => ({ answer: "no" }) });
    await create(g, { ask, allowModel: true, every: 15 });
    for (let i = 0; i < 40; i++) { g.state.site = { body: html(`<p>Line ${"abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz".slice(i, i + 9)} is new here today</p>`) }; await later(g, 20); }
    expect(g.did("model", "complete").length).toBeLessThanOrEqual(24);
  });
});

describe("a page that cannot be read", () => {
  it("is tried again, said once after three times, and said again when it is back", async () => {
    const h = host();
    await create(h, { ask: "when it says “Book now”" });
    h.state.site = Object.assign(new Error("could not reach"), { code: "upstream_error" });
    for (let i = 0; i < 6; i++) await later(h, 24 * 60);
    expect(h.watch()).toMatchObject({ fails: 6, problem: { code: "offline", told: true } });
    h.state.site = { body: html("<p>Book now</p>") };
    await later(h, 24 * 60);
    const { events } = await watchActions["browser.watch.events.v1"]({}, h.ctx());
    expect(events.map((e) => [e.kind, e.problem])).toEqual([["trouble", "offline"], ["recovered", "offline"], ["match", undefined]]);
  });
  it.each([[404, "gone"], [500, "site_error"], [401, "sign_in"], [403, "refused"], [429, "slow_down"]] as const)("answer %i is %s, never a change", async (status, code) => {
    const h = host();
    await create(h, {});
    h.state.site = { status, body: html("<p>Something has gone very wrong with this page</p>") };
    expect(await later(h)).toMatchObject({ checked: 1, matched: 0 });
    expect(h.watch().problem?.code).toBe(code);
    h.state.site = { body: html("<p>Sold out</p>") };
    await later(h, 48 * 60);
    expect(h.toasts()).toEqual([]);
  });
  it("is opened out of sight when it needs its scripts: signed in nowhere, downloads held, and always closed", async () => {
    const page = { ready: "complete", bytes: 5000, url: URL_, title: "Tickets", text: `${"The hall is open every evening this week.\n".repeat(20)}Sold out`, extra: [], data: [], password: false };
    const h = host({ site: { body: "<html><body><div id=root></div><noscript>You need to enable JavaScript</noscript></body></html>" }, page });
    const made = await create(h, { ask: "when it says “Book now”" });
    expect(made).toMatchObject({ check: { result: "first", via: "page" }, watch: { via: "page" } });
    expect(h.did("host.webview", "create")[0]?.args).toMatchObject({ visible: false, private: true, holdDownloads: true, url: URL_ });
    expect(h.did("host.webview", "close")).toHaveLength(1);
  });
  it.each([["Chromium, which holds on to a closed page's memory", "cr_1", 1], ["the built-in engine, which does not", "wv_1", 0]])("rests between two pages opened in %s", async (_engine, pageId, rests) => {
    const page = { ready: "complete", bytes: 5000, url: URL_, title: "Tickets", text: `${"The hall is open every evening this week.\n".repeat(20)}Sold out`, extra: [], data: [], password: false };
    const h = host({ site: { body: "<html><body><div id=root></div><noscript>You need to enable JavaScript</noscript></body></html>" }, page });
    h.state.pageId = pageId;
    const waits: number[] = [], real = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms = 0) => { waits.push(ms); clock += ms < 5000 || ms === 15_000 ? ms : 0; return real(run, 0); }) as typeof setTimeout);
    for (const q of ["a", "b"]) await create(h, { url: `${URL_}?${q}`, check: false });
    expect(await tick(h)).toMatchObject({ checked: 2 });
    expect(waits.filter((ms) => ms > 5000 && ms <= 15_000)).toHaveLength(rests);
  });
  it("says that it came back empty where there is no window to open it in", async () => {
    const h = host({ site: { body: "<html><body><div id=root></div></body></html>" } });
    expect(await create(h, {})).toMatchObject({ created: true, check: { result: "failed", problem: "empty" }, watch: { problemSays: "The page came back without any words on it." } });
  });
});

describe("a computer that has other things to do", () => {
  it.each([
    ["memory is short", { paused: false, availableMemoryBytes: 200 * 1024 ** 2 }], ["the battery is being saved", { paused: false, power: "saving" }],
    ["background work is paused", { paused: true }], ["there is no way out to any site", { paused: false, online: false }],
  ])("waits while %s, comes back soon, and then looks", async (_why, computer) => {
    const h = host();
    await create(h, { ask: "when it says “Book now”" });
    h.state.computer = computer;
    expect(await later(h)).toMatchObject({ checked: 0, waiting: 1 });
    expect([...h.schedules.values()][0].spec.minutes).toBe(5);
    h.state.computer = { paused: false, power: "plugged", availableMemoryBytes: 4 * 1024 ** 3, cpuUsedPct: 3 };
    expect(await later(h, 5)).toMatchObject({ checked: 1, waiting: 0 });
    expect([...h.schedules.values()][0].spec.minutes).toBe(15);
  });
  it("blames the connection and not the site when the person presses without one", async () => {
    const h = host();
    const { watch } = await create(h, {});
    h.state.computer = { paused: false, online: false };
    h.state.site = Object.assign(new Error("dns error"), { code: "upstream_error" });
    expect(await watchActions["browser.watch.check.v1"]({ id: watch.id }, h.ctx())).toMatchObject({ check: { problem: "no_connection" }, watch: { fails: 0 } });
  });
  it("looks once an hour at most on the battery", async () => {
    const h = host({ computer: { paused: false, power: "battery" } });
    await create(h, { every: 15 });
    expect((h.watch().nextAt ?? Number.NaN) - clock).toBeGreaterThanOrEqual(60 * 60_000);
    h.state.computer = { paused: false, power: "plugged" };
    await later(h);
    expect((h.watch().nextAt ?? Number.NaN) - clock).toBeLessThanOrEqual(20 * 60_000);
  });
});

describe("what is never watched", () => {
  it.each([
    [{ private: true }, "private"], [{ tabId: "p1" }, "private"], [{ url: "http://192.168.0.1/" }, "not_public"], [{ url: "https://mail.google.com/mail/u/0" }, "never_kept"], [{ url: "https://netbank.example/rates" }, "never_kept"], [{ url: "https://mine.example/a" }, "never_kept"],
  ])("%j", async (input, reason) => {
    const h = host({ kv: { [KV.tabs]: { tabs: [{ id: "t1", private: false }], groups: [], activeId: null, rev: 1 }, "browser.lookAgainNever": { v: 1, hosts: ["mine.example"] } } });
    await expect(create(h, input)).rejects.toMatchObject({ detail: { reason } });
    expect(h.did("net.fetch", "request")).toHaveLength(0);
    expect(await create(h, { tabId: "t1" })).toMatchObject({ created: true });
    await expect(watchActions["browser.watch.edit.v1"]({ id: h.watch().id, ...input, ...("url" in input ? {} : { url: URL_ }) }, h.ctx())).rejects.toMatchObject({ detail: { reason } });
  });
});

describe("changing and stopping", () => {
  it("a watch paused, changed or removed during a check keeps the person's word", async () => {
    const h = host();
    const { watch } = await create(h, { ask: "when it says “Book now”" });
    h.state.site = { body: html("<p>Book now</p>") };
    h.state.beforeSave = () => {
      h.state.beforeSave = undefined;
      const list = h.kv.get(WATCH_KV.list) as { watches: Watch[] };
      h.kv.set(WATCH_KV.list, { v: 1, watches: list.watches.map((w) => ({ ...w, status: "paused", nextAt: null, updatedAt: w.updatedAt + 1 })) });
    };
    expect(await later(h)).toMatchObject({ matched: 0 });
    expect(h.watch()).toMatchObject({ id: watch.id, status: "paused", matches: 0 });
    expect(h.toasts()).toEqual([]);
  });
  it("other words start from a first look, and wake one that was done", async () => {
    const h = host();
    const { watch } = await create(h, { ask: "when it says “Sold out”" });
    const { watch: edited } = await watchActions["browser.watch.edit.v1"]({ id: watch.id, ask: "when it says “Book now”", every: "day", at: "08:00", title: "Gala" }, h.ctx());
    expect(edited).toMatchObject({ title: "Gala", when: "every day at 08:00", status: "on", rule: { words: "Book now" } });
    expect(edited.met).toBeUndefined();
    h.state.site = { body: html("<p>Book now</p>") };
    await later(h, 1);
    expect(h.toasts()).toEqual([]); // the first look for the new words: it is so already
    expect(h.watch().met).toBe(true);
  });
  it("pausing the last one stops the schedule, and going on starts it", async () => {
    const h = host();
    const { watch } = await create(h, {});
    await watchActions["browser.watch.pause.v1"]({ id: watch.id }, h.ctx());
    expect(h.schedules.size).toBe(0);
    expect(await later(h)).toMatchObject({ checked: 0 });
    await watchActions["browser.watch.pause.v1"]({ id: watch.id, paused: false }, h.ctx());
    expect(await later(h, 1)).toMatchObject({ checked: 1 });
    expect(await watchActions["browser.watch.remove.v1"]({ id: watch.id }, h.ctx())).toEqual({ removed: true });
    expect(await watchActions["browser.watch.remove.v1"]({ id: watch.id }, h.ctx())).toEqual({ removed: false });
    expect(h.schedules.size).toBe(0);
    expect([...h.kv.keys()].filter((k) => k.includes(watch.id))).toEqual([]);
  });
  it("the same page and words twice is one watch, and each ends on its last day", async () => {
    const h = host();
    await create(h, { days: 1 });
    expect(await create(h, { days: 1 })).toMatchObject({ created: false });
    await later(h, 25 * 60);
    expect(h.watch().status).toBe("ended");
    expect((await watchActions["browser.watch.events.v1"]({}, h.ctx())).events.map((e) => e.kind)).toEqual(["ended"]);
  });
  it("refuses what makes no sense", async () => {
    const h = host();
    for (const bad of [{ every: "5m" }, { at: "8" }, { days: 0 }, { once: "yes" }, { tell: "loud" }, { ask: "x".repeat(301) }, { url: 4 }, { call: "notes.create.v1" }]) await expect(create(h, bad)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(watchActions["browser.watch.check.v1"]({ id: "w_no" }, h.ctx())).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("other apps", () => {
  const trips = { kind: "app", appId: "dev.mini.trips" };
  it("see and change only their own, and are told by an action of their own", async () => {
    const h = host();
    h.state.actions = [{ id: "trips.page.changed.v1", appId: "dev.mini.trips" }, { id: "notes.create.v1", appId: "dev.mini.notes" }];
    const mine = await create(h, { ask: "when it says “Book now”" });
    await expect(create(h, { call: "notes.create.v1" }, h.ctx(trips))).rejects.toMatchObject({ code: "invalid_input" });
    const theirs = await create(h, { ask: "when it says “Book now”", ref: "trip_1", tell: "quiet", call: "trips.page.changed.v1" }, h.ctx(trips));
    expect(theirs.watch.owner).toEqual({ kind: "app", appId: "dev.mini.trips" });
    // How they stand says nothing of the page, so an app may ask in the background.
    const stand = await watchActions["browser.watch.state.v1"]({}, h.ctx(trips));
    expect(stand.watches).toHaveLength(1); expect(stand.watches[0]).toMatchObject({ status: "on", every: expect.any(Number) });
    expect(JSON.stringify(stand)).not.toMatch(/https?:|Tickets/);
    const list = await watchActions["browser.watch.list.v1"]({}, h.ctx(trips));
    expect(list.watches.map((w) => w.id)).toEqual([theirs.watch.id]);
    await expect(watchActions["browser.watch.results.v1"]({ id: mine.watch.id }, h.ctx(trips))).rejects.toMatchObject({ code: "not_found" });
    expect((await watchActions["browser.watch.list.v1"]({}, h.ctx())).watches).toHaveLength(2);
    h.state.site = { body: html("<p>Book now</p>") };
    expect(await later(h)).toMatchObject({ checked: 2, matched: 2 });
    expect(h.toasts()).toHaveLength(1); // the quiet one is told to its app alone
    expect(h.invoked).toMatchObject([{ action: "trips.page.changed.v1", input: { event: { kind: "match", watch: { ref: "trip_1" } } } }]);
    expect((await watchActions["browser.watch.events.v1"]({}, h.ctx(trips))).events).toHaveLength(1);
  });
  it("cannot run the schedule, nor can an agent", async () => {
    const h = host();
    await expect(watchActions[TICK_ACTION]({}, h.ctx(trips))).rejects.toMatchObject({ code: "forbidden" });
    await expect(watchActions[TICK_ACTION]({}, h.ctx({ kind: "user" }, "run-1"))).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("the prices on a page, for another app", () => {
  const bills = { kind: "app", appId: "dev.mini.bills" }, read = (h: Host, url: unknown = URL_) => watchActions["browser.prices.read.v1"]({ url }, h.ctx(bills));
  const plans = html("<h2>Basic</h2><p>₹149 / month</p><h2>Family</h2><p>₹1,790 / year</p>", "Prices");
  it("answers every plan and how often it is paid, and keeps nothing", async () => {
    const h = host({ site: { body: plans } });
    expect(await read(h)).toEqual({ title: "Prices", prices: [{ plan: "Basic", amount: 14900, currency: "INR", every: 1, unit: "month" }, { plan: "Family", amount: 179000, currency: "INR", every: 1, unit: "year" }] });
    expect([...h.kv.keys()]).toEqual([WATCH_KV.ledger]);
    expect(h.toasts()).toEqual([]);
  });
  it("opens the page when its script draws the prices, and reads what it then shows", async () => {
    const lines = ["Prices", "Basic", "€4.99 / month", "Family", "€7.99 / month"];
    const h = host({ site: { body: html("<div id=app></div>", "Prices") }, page: { ready: "complete", url: URL_, title: "Prices", text: `${"Something about the plans and what is in them for you. ".repeat(8)}\n${lines.join("\n")}`, extra: [], data: [], password: false }, shop: { v: 1, lines } });
    expect((await read(h) as { prices: unknown[] }).prices).toMatchObject([{ plan: "Basic", amount: 499, currency: "EUR" }, { plan: "Family", amount: 799 }]);
  });
  it("keeps to the sites the organisation allows, also when a page sends it on", async () => {
    const policy = { browser: { blockedDomains: ["blocked.example"] } }, blocked = { code: "denied_by_rule", detail: { reason: "blocked" } };
    const h = host({ site: { body: plans }, page: null }), ask = (url: string) => watchActions["browser.prices.read.v1"]({ url }, { ...h.ctx(bills), policy });
    await expect(ask("https://www.blocked.example/prices")).rejects.toMatchObject(blocked);
    expect(h.did("net.fetch", "request")).toEqual([]); // never asked
    // Sent on there, with prices and without: neither read nor opened.
    for (const body of [plans, html("<p>Call us.</p>")]) {
      h.state.site = { body, url: "https://blocked.example/prices" };
      await expect(ask(URL_)).rejects.toMatchObject(blocked);
    }
    expect(h.did("host.webview", "create")).toEqual([]);
    h.state.site = { body: plans };
    expect(await ask(URL_)).toMatchObject({ prices: [{ plan: "Basic" }, { plan: "Family" }] });
  });
  it("answers an empty list for a page with none, and says why a page can't be read", async () => {
    const h = host({ site: { body: html("<p>Call us.</p>") } });
    expect(await read(h)).toMatchObject({ prices: [] });
    h.state.site = { status: 404 };
    await expect(read(h)).rejects.toMatchObject({ code: "upstream_error", detail: { reason: "gone" } });
    await expect(read(h, "http://192.168.1.1/prices")).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("a price and the stock of a shop", () => {
  const shop = (body: string) => ({ body: html(`<h1>Copper Kettle</h1>${body}`, "Copper Kettle") }), buy = "<button>Add to cart</button>";
  const results = async (h: Host) => watchActions["browser.watch.results.v1"]({ id: h.watch().id }, h.ctx()) as Promise<{ prices?: { n?: number; out?: true }[]; checks: { result: string }[] }>;
  it("tells once when the target is met, and keeps how the price moved", async () => {
    const h = host({ site: shop(`<p>₹1,299</p>${buy}`) });
    expect(await create(h, { ask: "when it costs ₹1,000 or less" })).toMatchObject({ alreadyTrue: false, check: { result: "first" }, watch: { once: true, means: "Tells you when it costs ₹1,000 or less.", shop: { seen: { n: 1299, u: "INR" }, stock: "in" } } });
    h.state.site = shop(`<p>₹1,099</p>${buy}`);
    await later(h); await later(h);
    h.state.site = shop(`<p>₹949</p>${buy}`);
    expect(await later(h)).toMatchObject({ matched: 1 });
    expect(h.toasts()).toMatchObject([{ text: "Copper Kettle costs ₹949 now. You asked for ₹1,000 or less.", action: "Open" }]);
    expect(h.watch()).toMatchObject({ status: "done", lastMatch: { price: { n: 949, u: "INR", was: 1299 } } });
    expect((await results(h)).prices?.map((p) => p.n)).toEqual([1299, 1099, 949]);
    const { events } = await watchActions["browser.watch.events.v1"]({}, h.ctx());
    expect(events).toMatchObject([{ kind: "match", price: { n: 949 } }]);
    await watchActions["browser.watch.remove.v1"]({ id: h.watch().id }, h.ctx());
    expect([...h.kv.keys()].filter((k) => k.includes("prices"))).toEqual([]);
  });
  it("counts each drop from the price it last told", async () => {
    const h = host({ site: shop(`<p>₹1,000</p>${buy}`) });
    await create(h, { ask: "when the price drops", once: false });
    for (const n of ["1,500", "1,200", "900", "900", "950", "800"]) { h.state.site = shop(`<p>₹${n}</p>${buy}`); await later(h); }
    // Up and half way back again is no drop, however large the shop writes it.
    expect(h.toasts().map((t) => t.text)).toEqual(["Copper Kettle went down from ₹1,000 to ₹900.", "Copper Kettle went down from ₹900 to ₹800."]);
  });
  it("waits for a second look at a price that halved", async () => {
    const h = host({ site: shop(`<p>₹12,999</p>${buy}`) });
    await create(h, { ask: "when the price drops" });
    h.state.site = shop(`<p>₹1,299</p>${buy}`);
    expect(await later(h)).toMatchObject({ checked: 1, matched: 0 });
    expect(h.watch()).toMatchObject({ confirm: { why: "price" }, shop: { seen: { n: 12999 } } });
    h.state.site = shop(`<p>₹12,999</p>${buy}`);
    await later(h, 16);
    expect(h.watch().confirm).toBeUndefined();
    h.state.site = shop(`<p>₹5,999</p>${buy}`);
    await later(h);
    expect(await later(h, 16)).toMatchObject({ matched: 1 });
  });
  it("tells when it is back, in the size that was asked for", async () => {
    const h = host({ site: shop("<p>₹1,299</p><ul><li>S</li><li>M - Sold out</li></ul><button>Add to cart</button>") });
    expect(await create(h, { ask: "when size M is back in stock" })).toMatchObject({ alreadyTrue: false, check: { result: "first" } });
    h.state.site = shop("<p>₹1,299</p><ul><li>S - Sold out</li><li>M - In stock</li></ul><button>Add to cart</button>");
    expect(await later(h)).toMatchObject({ matched: 1 });
    expect(h.toasts()).toMatchObject([{ text: "Copper Kettle is back in stock in size M, for ₹1,299." }]);
  });
  it("is quiet while it is sold out, also at the price asked for", async () => {
    const h = host({ site: shop(`<p>₹1,299</p>${buy}`) });
    await create(h, { ask: "when it costs ₹1,000 or less" });
    h.state.site = shop("<p>₹899</p><p>Sold out</p>");
    expect(await later(h)).toMatchObject({ matched: 0 });
    h.state.site = shop("<p>Sold out</p>");
    await later(h);
    h.state.site = shop(`<p>₹899</p>${buy}`);
    expect(await later(h)).toMatchObject({ matched: 1 });
    expect((await results(h)).prices).toMatchObject([{ n: 1299 }, { n: 899, out: true }, { out: true }, { n: 899 }]);
  });
  it("says so when the price can't be found any more, or is in other money", async () => {
    const h = host({ site: shop(`<p>₹1,299</p>${buy}`) });
    await create(h, { ask: "when the price drops" });
    h.state.site = shop(`<p>€9.99</p>${buy}`);
    for (let i = 0; i < 3; i++) await later(h, 24 * 60);
    expect(h.toasts().map((t) => t.text)).toEqual(["Mini can’t check “Copper Kettle”. shop.example shows another currency."]);
    expect(h.watch()).toMatchObject({ problem: { code: "other_money", told: true }, shop: { seen: { n: 1299, u: "INR" } } });
    h.state.site = shop(buy);
    await later(h, 24 * 60);
    expect(h.watch().problem).toMatchObject({ code: "no_price" });
  });
  it("opens the page when its script draws the price", async () => {
    const h = host({ site: shop("<div id=price></div>"), page: { ready: "complete", url: URL_, title: "Copper Kettle", text: `Copper Kettle\n₹1,299\nAdd to cart\n${"Something of its own about the kettle. ".repeat(8)}`, extra: [], data: [], password: false }, shop: { v: 1, heading: "Copper Kettle", lines: ["Copper Kettle", "₹1,499", "₹1,299", "Add to cart"], struck: ["₹1,499"] } });
    expect(await create(h, { ask: "when the price drops" })).toMatchObject({ check: { result: "first", via: "page" }, watch: { shop: { seen: { n: 1299 } } } });
  });
  it("keeps the size over other words, and starts a drop from today's price again", async () => {
    const h = host({ site: shop(`<p>₹1,299</p>${buy}`) });
    await create(h, { ask: "when it costs ₹1,000 or less", shop: { size: "M" }, check: false });
    await watchActions["browser.watch.edit.v1"]({ id: h.watch().id, ask: "when the price drops" }, h.ctx());
    expect(h.watch()).toMatchObject({ rule: { kind: "price" }, shop: { size: "M" } });
    await watchActions["browser.watch.edit.v1"]({ id: h.watch().id, shop: null }, h.ctx());
    expect(h.watch().shop).toBeUndefined();
    await expect(create(h, { ask: "when the price drops", shop: { size: 5 } })).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("trying a price before it is watched", () => {
  const ask = (h: Host, input: object, over: object = {}) => watchActions["browser.watch.try.v1"]({ url: URL_, ask: "when the price drops", ...input }, { ...h.ctx({ kind: "app", appId: "dev.mini.notes" }), ...over });
  const two = { body: html("<h1>Copper Kettle</h1><p>With lid ₹1,299</p><p>Without lid ₹999</p><button>Add to cart</button>", "Copper Kettle") };
  it("reads the price of a page that holds little more than that, and takes no menu for a shop's page", async () => {
    const small = (body: string) => ask(host({ site: { body: `<!doctype html><html><head><title>Copper Kettle</title></head><body>${body}</body></html>` } }), {});
    expect(await small("<h1>Copper Kettle</h1><p>₹1,299</p><button>Add to cart</button>")).toMatchObject({ met: false, shop: { price: { n: 1299, u: "INR" }, stock: "in" } });
    expect(await small("<h1>Copper Kettle</h1><p>₹1,299</p><p>Sold out</p>")).toMatchObject({ shop: { price: { n: 1299 }, stock: "out" } });
    const data = '<script type="application/ld+json">{"@type":"Product","name":"Copper Kettle","offers":{"price":"1299","priceCurrency":"INR"}}</script>';
    for (const body of [`${data}<nav>Home Shop Help</nav><div id="root"></div>`, "<nav>Home Shop Help</nav><p>Free delivery over ₹499</p>", "<h1>Copper Kettle</h1><p>₹1,299</p><button>Add to cart</button><p>Loading…</p>"]) expect(await small(body), body).toMatchObject({ problem: { code: "empty" } });
  });
  it("gives the prices to choose from, and takes the one chosen", async () => {
    const h = host({ site: two }), first = await ask(h, {}) as { problem?: unknown; shop?: { choices: { n: number; pick?: unknown }[] } };
    expect(first).toMatchObject({ met: null, problem: { code: "no_price" }, shop: { why: "several", choices: [{ n: 1299 }, { n: 999 }] } });
    expect(first).not.toHaveProperty("page");
    expect(await ask(h, { shop: { pick: first.shop?.choices[1]?.pick } })).toMatchObject({ met: false, shop: { price: { n: 999, u: "INR" }, stock: "in" } });
  });
  it("does not look at a site the organisation blocks, or at one the page sends on to", async () => {
    const h = host({ site: two }), policy = { policy: { browser: { blockedDomains: ["blocked.example"] } } };
    expect(await ask(h, { url: "https://blocked.example/k" }, policy)).toMatchObject({ problem: { code: "blocked", lasting: true } });
    expect(h.did("net.fetch", "request")).toEqual([]);
    h.state.site = { ...two, url: "https://blocked.example/k" };
    const sent = await ask(h, {}, policy);
    expect(sent).toMatchObject({ problem: { code: "blocked" } });
    expect(sent).not.toHaveProperty("shop");
  });
});
