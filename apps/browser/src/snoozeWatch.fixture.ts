// biome-ignore-all lint/suspicious/noExplicitAny: a stand-in for the host takes whatever is asked of it
// For tests of pages that are snoozed: the Browser's worker as it is, over a small host with a storage, a schedule, one site and a clock.
import { afterEach, beforeEach, vi } from "vitest";
import { defaultLatest, OPEN_ENDED_MS } from "./core/snoozeChange";
import { emptyTabs, tabsReducer, type TabAction } from "./core/tabs";
import { KV, type Tab, type TabsState } from "./core/types";
import { WATCH_KV } from "./watch/store";
import type { Watch } from "./watch/core/types";
import worker from "./worker";

export const MIN = 60_000, START = new Date(2026, 11, 24, 9).getTime();
export const prose = Array.from({ length: 12 }, (_, i) => `<p>Paragraph ${"abcdefghijkl"[i]} says something of its own about the concert hall and its rooms.</p>`).join("");
export const html = (inner: string) => `<html><head><title>Tickets</title></head><body><main>${prose}${inner}</main></body></html>`;
export type Answer = { status?: number; body?: string; url?: string } | Error;
let clock = START;
/** The time all of it goes by. */
export const time = { get now() { return clock; }, set now(t: number) { clock = t; } };

/** The host as the worker sees it: storage with compare-and-swap, the web, the schedule and the sidebar. */
export function host(start: TabsState, site: (url: string) => Answer) {
  const kv = new Map<string, unknown>([[KV.tabs, start]]), calls: { cap: string; op: string; args: any }[] = [], schedules = new Map<string, { id: string; enabled: true; spec: { minutes?: number; expr?: string } }>();
  const same = (k: string, c: any) => JSON.stringify(kv.get(k)) === JSON.stringify(c.present ? c.value : undefined);
  const web = { site, /** What a script finds in a page that is opened. Without it no page can be. */ open: undefined as undefined | ((script: string) => unknown), dnd: false, /** The computer has no memory to spare: a page waits. */ full: false };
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
      case "actions.invoke/list": return { actions: [] };
      case "model/models": return { models: [] };
      case "net.fetch/request": { const a = web.site(args.url); if (a instanceof Error) throw a; return { status: 200, url: args.url, headers: { "content-type": "text/html; charset=utf-8" }, size: 1000, ...a }; }
      case "host.webview/create": if (!web.open) throw Object.assign(new Error("no window"), { code: "unsupported_role" }); return { id: "wv_1" };
      case "host.webview/eval": return { result: web.open?.(args.script) };
      case "host.webview/conditions": return web.full ? { pressure: "critical" } : {};
      case "host.webview/list": return { webviews: [] };
      case "host.webview/closeAll": case "host.webview/close": case "host.webview/setMuted": return {};
      case "schedule/list": return { schedules: [...schedules.values()] };
      case "schedule/set": schedules.set(args.id, { id: args.id, enabled: true, spec: args.cron ? { expr: args.cron } : { minutes: Number.parseInt(args.every, 10) } }); return {};
      case "schedule/remove": schedules.delete(args.id); return {};
      case "shell.sidebar/list": return { entries: [] };
      case "shell.sidebar/upsert": case "notify/toast": return {};
      case "notify/dnd": return { on: web.dnd, until: null };
      default: throw new Error(`unexpected ${capability}/${op}`);
    }
  };
  const ctx = { cap, actor: { kind: "system" }, settings: {} as Record<string, unknown> };
  return {
    kv, web, calls, schedules, settings: ctx.settings,
    /** What the host's clock calls when quiet hours end. */
    told: () => worker["browser.watch.updates.tell.v1"]({}, ctx),
    watch: (input: Record<string, unknown>) => worker["browser.watch.create.v1"](input, { ...ctx, actor: { kind: "user" } }) as Promise<{ watch: Watch }>,
    seen: (id: string) => worker["browser.watch.seen.v1"]({ ids: [id] }, { ...ctx, actor: { kind: "user" } }),
    seenBy: (id: string) => calls.filter((c) => c.cap === "net.fetch" && String(c.args.url).includes(`//${id}.`)).length,
    tabs: () => (kv.get(KV.tabs) as TabsState).tabs,
    tab: (id: string) => (kv.get(KV.tabs) as TabsState).tabs.find((t) => t.id === id) as Tab,
    act: (...a: TabAction[]) => { kv.set(KV.tabs, a.reduce(tabsReducer, kv.get(KV.tabs) as TabsState)); },
    watches: () => (kv.get(WATCH_KV.list) as { watches: Watch[] } | undefined)?.watches ?? [],
    toasts: () => calls.filter((c) => c.cap === "notify" && c.op === "toast").map((c) => c.args),
    fetched: () => calls.filter((c) => c.cap === "net.fetch").length,
    /** Mini's own minute, `n` times: the snoozed tabs, the watcher every 15 of them, and the time that telling asked for. */
    async minutes(n: number) {
      for (let i = 0; i < n; i++) {
        clock += MIN;
        if (i % 15 === 0 && schedules.has("watch.tick")) await worker["browser.watch.tick.v1"]({}, ctx);
        const d = new Date(clock);
        if (schedules.get("watch.updates")?.spec.expr === `${d.getUTCMinutes()} ${d.getUTCHours()} * * *`) await worker["browser.watch.updates.tell.v1"]({}, ctx);
        await worker["browser.snooze.wake.v1"]({}, ctx);
      }
    },
    now: () => worker["browser.snooze.wake.v1"]({}, ctx),
  };
}
export const opened = (...ids: string[]) => [...ids, "front"].reduce((s, id) => tabsReducer(s, { type: "open", id, url: `https://${id}.example/tickets`, title: `Hall ${id}`, now: START } as TabAction), emptyTabs());
export const until = (id: string, latest = false, at = START): TabAction => ({ type: "snooze", id, until: latest ? defaultLatest(at) : at + OPEN_ENDED_MS, now: at, change: { latest } });
export const away = (site: (url: string) => Answer, latest = false, ids = ["a"]) => { const h = host(opened(...ids), site); h.act(...ids.map((id) => until(id, latest))); return h; };

/** Call at the top of the test file. */
export function useSnoozeTime(): void {
  beforeEach(() => { clock = START; vi.spyOn(Date, "now").mockImplementation(() => clock); vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms = 0) => { if (ms < 5000) { clock += ms; queueMicrotask(fn); } return 0; }) as never); });
  afterEach(() => { vi.restoreAllMocks(); });
}
