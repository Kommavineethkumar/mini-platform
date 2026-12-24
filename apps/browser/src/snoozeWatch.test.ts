import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultLatest, OPEN_ENDED_MS } from "./core/snoozeChange";
import { emptyTabs, tabsReducer, type TabAction } from "./core/tabs";
import { KV, type Tab, type TabsState } from "./core/types";
import { waitKey } from "./snoozeWatch";
import { WATCH_KV } from "./watch/store";
import type { Watch } from "./watch/core/types";
import worker from "./worker";

const MIN = 60_000, START = new Date(2026, 11, 24, 9).getTime();
const prose = Array.from({ length: 12 }, (_, i) => `<p>Paragraph ${"abcdefghijkl"[i]} says something of its own about the concert hall and its rooms.</p>`).join("");
const html = (inner: string) => `<html><head><title>Tickets</title></head><body><main>${prose}${inner}</main></body></html>`;
type Answer = { status?: number; body?: string; url?: string } | Error;
let clock = START;

/** The host as the worker sees it: storage with compare-and-swap, the web, the schedule and the sidebar. */
function host(start: TabsState, site: (url: string) => Answer) {
  const kv = new Map<string, unknown>([[KV.tabs, start]]), calls: { cap: string; op: string; args: any }[] = [], schedules = new Map<string, unknown>();
  const same = (k: string, c: any) => JSON.stringify(kv.get(k)) === JSON.stringify(c.present ? c.value : undefined);
  const web = { site };
  const cap = async (capability: string, op: string, args: any = {}): Promise<unknown> => {
    calls.push({ cap: capability, op, args });
    switch (`${capability}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(args.key)) ?? null };
      case "storage.kv/set": kv.set(args.key, structuredClone(args.value)); return {};
      case "storage.kv/delete": kv.delete(args.key); return {};
      case "storage.kv/compareExchangeMany": {
        if (!Object.entries(args.checks).every(([k, c]) => same(k, c))) return { swapped: false };
        for (const [k, v] of Object.entries(args.entries ?? {})) kv.set(k, structuredClone(v));
        for (const k of args.deleteKeys ?? []) kv.delete(k);
        return { swapped: true };
      }
      case "storage.kv/compareExchange": {
        if (!same(args.key, args.expected)) return { swapped: false };
        kv.set(args.key, structuredClone(args.replacement.value));
        return { swapped: true };
      }
      case "net.fetch/request": { const a = web.site(args.url); if (a instanceof Error) throw a; return { status: 200, url: args.url, headers: { "content-type": "text/html; charset=utf-8" }, size: 1000, ...a }; }
      case "host.webview/create": throw Object.assign(new Error("no window"), { code: "unsupported_role" });
      case "host.webview/closeAll": return {};
      case "schedule/list": return { schedules: [...schedules.values()] };
      case "schedule/set": schedules.set(args.id, { id: args.id, enabled: true, spec: { kind: "every", minutes: Number.parseInt(args.every, 10) } }); return {};
      case "schedule/remove": schedules.delete(args.id); return {};
      case "shell.sidebar/list": return { entries: [] };
      case "shell.sidebar/upsert": case "notify/toast": return {};
      case "notify/dnd": return { on: false, until: null };
      default: throw new Error(`unexpected ${capability}/${op}`);
    }
  };
  const ctx = { cap, actor: { kind: "system" }, settings: {} as Record<string, unknown> };
  return {
    kv, web, calls, schedules, settings: ctx.settings,
    /** What the host's clock calls when quiet hours end. */
    told: () => worker["browser.watch.updates.tell.v1"]({}, ctx),
    watch: (input: Record<string, unknown>) => worker["browser.watch.create.v1"](input, { ...ctx, actor: { kind: "user" } }) as Promise<{ watch: Watch }>,
    seenBy: (id: string) => calls.filter((c) => c.cap === "net.fetch" && String(c.args.url).includes(`//${id}.`)).length,
    tabs: () => (kv.get(KV.tabs) as TabsState).tabs,
    tab: (id: string) => (kv.get(KV.tabs) as TabsState).tabs.find((t) => t.id === id) as Tab,
    act: (...a: TabAction[]) => { kv.set(KV.tabs, a.reduce(tabsReducer, kv.get(KV.tabs) as TabsState)); },
    watches: () => (kv.get(WATCH_KV.list) as { watches: Watch[] } | undefined)?.watches ?? [],
    toasts: () => calls.filter((c) => c.cap === "notify" && c.op === "toast").map((c) => c.args),
    fetched: () => calls.filter((c) => c.cap === "net.fetch").length,
    /** Mini's own minute, `n` times: the snoozed tabs, and the watcher every 15 of them. */
    async minutes(n: number) {
      for (let i = 0; i < n; i++) {
        clock += MIN;
        if (i % 15 === 0 && schedules.has("watch.tick")) await worker["browser.watch.tick.v1"]({}, ctx);
        await worker["browser.snooze.wake.v1"]({}, ctx);
      }
    },
    now: () => worker["browser.snooze.wake.v1"]({}, ctx),
  };
}
const opened = (...ids: string[]) => [...ids, "front"].reduce((s, id) => tabsReducer(s, { type: "open", id, url: `https://${id}.example/tickets`, title: `Hall ${id}`, now: START } as TabAction), emptyTabs());
const until = (id: string, latest = false, at = START): TabAction => ({ type: "snooze", id, until: latest ? defaultLatest(at) : at + OPEN_ENDED_MS, now: at, change: { latest } });
const away = (site: (url: string) => Answer, latest = false, ids = ["a"]) => { const h = host(opened(...ids), site); h.act(...ids.map((id) => until(id, latest))); return h; };

beforeEach(() => { clock = START; vi.spyOn(Date, "now").mockImplementation(() => clock); vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms = 0) => { if (ms < 5000) { clock += ms; queueMicrotask(fn); } return 0; }) as never); });
afterEach(() => { vi.restoreAllMocks(); });

describe("a page that is away until it changes", () => {
  it("comes back when it does, with what changed, one notice, and nothing kept of it", async () => {
    const h = away(() => ({ body: html("<p>Sold out</p>") }));
    await h.now();
    expect(h.watches()).toMatchObject([{ url: "https://a.example/tickets", tell: "off", rule: { kind: "change" }, status: "on" }]);
    await h.minutes(180);
    expect(h.tab("a").snoozedUntil).toBeTruthy();
    expect(h.toasts()).toEqual([]);
    h.web.site = () => ({ body: html("<p>Buy tickets</p>") });
    await h.minutes(75);
    expect(h.tab("a")).toMatchObject({ snoozedUntil: null, snoozeBack: { why: "changed", changes: [{ kind: "now", text: "Buy tickets", was: "Sold out" }] } });
    expect(h.tab("a").snoozeChange).toBeUndefined();
    expect(h.toasts()).toEqual([{ text: "Hall a changed: “Buy tickets”", action: "Open", deliver: true, view: { appId: "dev.mini.browser", viewId: "main", params: { tabId: "a" } } }]);
    expect(h.watches()).toEqual([]);
    expect([...h.kv.keys()].filter((k) => k.startsWith("browser.snooze.wait.") || k.startsWith("browser.watch.page."))).toEqual([]);
    expect([...h.schedules.keys()]).toEqual([]);
    expect(h.calls.some((c) => c.cap === "shell.sidebar" && c.op === "upsert" && c.args.entries[0].id === "a")).toBe(true);
  });

  it("asks a site for little: a look an hour, and two soon after it was put away", async () => {
    const h = away(() => ({ body: html("<p>Sold out</p>") }));
    await h.now();
    await h.minutes(10);
    expect(h.fetched()).toBe(2);
    await h.minutes(24 * 60 - 10);
    expect(h.fetched()).toBeLessThanOrEqual(26);
    expect((h.kv.get(WATCH_KV.events) as { events: unknown[] } | undefined)?.events ?? []).toEqual([]);
  });

  it("comes back on its latest day when nothing changed", async () => {
    const h = away(() => ({ body: html("") }), true);
    await h.now();
    clock = defaultLatest(START);
    await h.now();
    expect(h.tab("a")).toMatchObject({ snoozedUntil: null, snoozeBack: { why: "date" } });
    expect(h.toasts().map((t) => t.text)).toEqual(["Hall a is back"]);
    expect(h.watches()).toEqual([]);
  });

  it("says within minutes that a page is different at every look: back, or away until its day", async () => {
    let n = 0;
    const churn = () => { n++; return { body: `<html><title>x</title><body>${Array.from({ length: 12 }, (_, i) => `<p>Headline ${"abcdefghijkl"[i]} of edition ${"abcdefghijklmnop"[n % 16]}${"xyz"[n % 3]} is about ${"abcdefghijklmnop"[n % 16]} today and more.</p>`).join("")}</body></html>` }; };
    const open = away(churn), dated = away(churn, true);
    await open.now(); await open.minutes(5);
    expect(open.tab("a")).toMatchObject({ snoozedUntil: null, snoozeBack: { why: "restless" } });
    await dated.now(); await dated.minutes(5);
    expect(dated.tab("a").snoozedUntil).toBe(defaultLatest(START));
    expect(dated.tab("a").snoozeChange).toBeUndefined();
    expect(dated.toasts().map((t) => t.text)[0]).toMatch(/^Hall a comes back Jan 23 .*: it’s different every time it’s opened\.$/);
    expect(dated.watches()).toEqual([]);
  });

  it("says that a page needs a sign-in, at once or when it starts to", async () => {
    const form = { url: "https://a.example/login", body: "<html><title>Sign in</title><body><form><p>Sign in to go on.</p><input type=password></form></body></html>" };
    const h = away(() => form);
    await h.now();
    expect(h.tab("a")).toMatchObject({ snoozedUntil: null, snoozeBack: { why: "signin" } });
    const later = away(() => ({ body: html("") }));
    await later.now(); await later.minutes(10);
    later.web.site = () => form;
    await later.minutes(100);
    expect(later.tab("a")).toMatchObject({ snoozedUntil: null, snoozeBack: { why: "signin" } });
  });

  it("waits while a site is down, and finds afterwards what changed meanwhile", async () => {
    const h = away(() => ({ body: html("<p>Sold out</p>") }));
    await h.now(); await h.minutes(10);
    h.web.site = () => ({ status: 503 });
    await h.minutes(300);
    expect(h.tab("a").snoozedUntil).toBeTruthy();
    h.web.site = () => ({ body: html("<p>Buy tickets</p>") });
    await h.minutes(24 * 60);
    expect(h.tab("a").snoozeBack).toMatchObject({ why: "changed", changes: [{ text: "Buy tickets" }] });
  });

  it("goes with its tab: opened early, closed, or snoozed anew", async () => {
    const h = away(() => ({ body: html("") }), false, ["a", "b", "c"]);
    await h.now(); await h.minutes(3);
    expect(h.watches()).toHaveLength(3);
    h.act({ type: "activate", id: "a", now: clock }, { type: "close", id: "b" } as TabAction, until("c", false, clock));
    await h.minutes(1);
    expect(h.watches()).toMatchObject([{ url: "https://c.example/tickets" }]);
    expect(h.kv.has(waitKey("a")) || h.kv.has(waitKey("b"))).toBe(false);
    expect(h.kv.get(waitKey("c"))).toMatchObject({ since: h.tab("c").snoozeChange?.since });
  });

  it("never reads a private tab", async () => {
    const h = host(opened("a"), () => ({ body: html("") }));
    h.act({ type: "open", id: "p", url: "https://p.example/", private: true, now: START } as TabAction, until("p"));
    await h.now();
    expect(h.fetched()).toBe(0);
  });
});

describe("telling of a page that is back", () => {
  const sold = () => ({ body: html("<p>Sold out</p>") }), buy = () => ({ body: html("<p>Buy tickets</p>") });
  const texts = (h: ReturnType<typeof away>) => h.toasts().map((t) => t.text);

  it("waits for the end of quiet hours, while the page itself is back at once", async () => {
    const h = away(sold);
    Object.assign(h.settings, { updatesQuiet: true, updatesQuietFrom: "09:30", updatesQuietTo: "14:00" });
    await h.now();
    await h.minutes(60);
    h.web.site = buy;
    await h.minutes(75);
    expect(h.tab("a")).toMatchObject({ snoozedUntil: null, snoozeBack: { why: "changed" } });
    expect(texts(h)).toEqual([]);
    const end = new Date(2026, 11, 24, 14);
    expect(h.calls.filter((c) => c.cap === "schedule" && c.op === "set" && c.args.id === "watch.updates").at(-1)?.args.cron).toBe(`${end.getUTCMinutes()} ${end.getUTCHours()} * * *`);
    await h.told();
    expect(texts(h)).toEqual([]);
    clock = end.getTime();
    await h.told(); await h.told();
    expect(texts(h)).toEqual(["Hall a changed: “Buy tickets”"]);
  });

  it("says nothing of a page that was opened or closed before quiet hours ended", async () => {
    const h = away(sold, false, ["a", "b"]);
    Object.assign(h.settings, { updatesQuiet: true, updatesQuietFrom: "09:30", updatesQuietTo: "14:00" });
    await h.now();
    await h.minutes(60);
    h.web.site = buy;
    await h.minutes(75);
    h.act({ type: "activate", id: "a", now: clock }, { type: "close", id: "b", now: clock } as TabAction);
    clock = new Date(2026, 11, 24, 14).getTime();
    await h.told();
    expect(texts(h)).toEqual([]);
  });

  it.each([["right away", "notice", "15m"], ["in the summary", "summary", "15m"], ["in the summary, once a week", "summary", "week"]])("is told of once when the page is also watched and told %s", async (_name, tell, every) => {
    const h = away(sold);
    const { watch } = await h.watch({ url: "https://a.example/tickets", every, tell });
    await h.now();
    await h.minutes(40);
    h.web.site = buy;
    await h.minutes(90);
    expect(h.tab("a").snoozedUntil).toBeNull();
    expect(h.watches().find((w) => w.id === watch.id)?.matches).toBe(1);
    // The day after, at the summary's time.
    clock = new Date(2026, 11, 25, 9).getTime();
    await h.told();
    expect(texts(h)).toHaveLength(1);
  });

  it("asks the site once for both, when both are due", async () => {
    const one = away(sold);
    await one.now(); await one.minutes(6 * 60);
    const both = away(sold);
    await both.watch({ url: "https://a.example/tickets", every: "hour" });
    await both.now(); await both.minutes(6 * 60);
    expect(both.seenBy("a")).toBeLessThanOrEqual(one.seenBy("a") + 1); // the watch's own first look
  });

  it("leaves a watch of another page, or of one part, to itself", async () => {
    const h = away(sold);
    await h.watch({ url: "https://b.example/tickets", every: "week", tell: "notice" });
    await h.now(); await h.minutes(40);
    h.web.site = buy;
    await h.minutes(90);
    expect(h.watches()[0]?.matches).toBe(0);
    expect(texts(h)).toEqual(["Hall a changed: “Buy tickets”"]);
  });
});

it("thirty pages at once: each is looked at, one at a time, and all that changed are back with one notice", async () => {
  const ids = Array.from({ length: 30 }, (_, i) => `t${i}`);
  let open = 0, most = 0;
  const h = away(() => { open++; most = Math.max(most, open); open--; return { body: html("<p>Sold out</p>") }; }, false, ids);
  await h.now(); await h.minutes(10);
  expect(h.watches()).toHaveLength(30);
  expect(most).toBe(1);
  h.web.site = () => ({ body: html("<p>Buy tickets</p>") });
  await h.minutes(130);
  expect(h.tabs().filter((t) => t.snoozeBack?.why === "changed")).toHaveLength(30);
  expect(h.toasts().length).toBeLessThanOrEqual(4); // the checks of an hour come in a few rounds
  expect(h.toasts()[0].text).toMatch(/^Hall t\d+ and \d+ more tabs are back$/);
  expect(h.watches()).toEqual([]);
});
