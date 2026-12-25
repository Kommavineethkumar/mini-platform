// biome-ignore-all lint/suspicious/noExplicitAny: a stand-in for the host takes whatever is asked of it
// For tests of what a watched page is kept in: the watcher, Tables and Notes as they are, over a small host with a storage for each app,
// a folder, a schedule and one site. Apps call each other through it, as in Mini.
import { afterEach, beforeEach, expect, vi } from "vitest";
import notes from "../../../notes/src/worker";
import tables from "../../../tables/src/worker";
import { logOf, type LogCtx } from "./log/log";
import { BACKGROUND_LIMITS } from "../core/backgroundLimits";
import type { Watch } from "./core/types";
import { UPDATES_ACTION, UPDATES_ID } from "./updates";
import { TICK_ACTION, watchActions } from "./worker";

export const START = Date.UTC(2026, 11, 24, 11, 28), PAGE = "https://fx.example/usd-inr";
type Actions = Record<string, (input: any, ctx: any) => Promise<unknown>>;
let clock = START;
/** The time all of them go by. */
export const time = { get now() { return clock; }, set now(t: number) { clock = t; } };
/** A short page: its words are the value. */
export const say = (n: string) => `One dollar is ${n}`;
/** The host's storage, one for each app, a folder, and a site. Apps call each other through it, as in Mini. */
export function world(body = say("84.91")) {
  const stores = new Map<string, Map<string, unknown>>(), files = new Map<string, { bytes: Uint8Array; mtime: number }>(), schedules = new Map<string, any>(), toasts: any[] = [];
  // Off unless a test is about them: whether it is night now depends on where the tests run.
  const settings: Record<string, unknown> = { updatesQuiet: false }, dnd = { on: false, until: null as number | null };
  const state = { body, down: undefined as undefined | ((action: string) => void), lost: undefined as undefined | ((action: string) => void), noToast: false, title: "Dollar to rupee", status: 200, /** What a script finds in a page that is opened. */ opened: undefined as undefined | ((script: string) => unknown) };
  const kvOf = (app: string) => { let m = stores.get(app); if (!m) { m = new Map(); stores.set(app, m); } return m; };
  const rel = (p = "") => p.replace(/^\$\{workspace\}\/?/, ""), bytesOf = (a: any) => Uint8Array.from(atob(a.content), (c) => c.charCodeAt(0));
  const fail = (code: string, message = code) => Object.assign(new Error(message), { code });
  const apps: Record<string, Actions> = { "dev.mini.browser": watchActions as unknown as Actions, "dev.mini.tables": tables as unknown as Actions, "dev.mini.notes": notes as unknown as Actions };
  const ctxOf = (app: string, actor: unknown): any => {
    const kv = kvOf(app);
    const at = (k: string, c: any) => JSON.stringify(kv.get(k)) === JSON.stringify(c.present ? c.value : undefined);
    const swap = (a: any) => { if (!Object.entries(a.checks).every(([k, c]) => at(k, c))) return { swapped: false }; for (const [k, v] of Object.entries(a.entries ?? {})) kv.set(k, structuredClone(v)); for (const k of a.deleteKeys ?? []) kv.delete(k); return { swapped: true }; };
    return {
      actor, context: { workspace: "w" }, settings, log: () => {},
      async invoke(action: string, input: unknown) {
        const [to, list] = Object.entries(apps).find(([, l]) => l[action]) ?? [];
        state.down?.(action);
        if (!to || !list) throw fail("not_found");
        const out = await list[action]?.(structuredClone(input), ctxOf(to, { kind: "app", appId: app }));
        state.lost?.(action);
        return out;
      },
      async cap(capability: string, op: string, a: any = {}) {
        const path = rel(a.from ?? a.path), file = files.get(path);
        switch (`${capability}/${op}`) {
          case "storage.kv/get": case "storage.kv/getGuarded": return { value: structuredClone(kv.get(a.key)) ?? null };
          case "storage.kv/set": case "storage.kv/setGuarded": kv.set(a.key, structuredClone(a.value)); return {};
          case "storage.kv/delete": case "storage.kv/deleteGuarded": kv.delete(a.key); return {};
          case "storage.kv/compareExchangeMany": return swap(a);
          case "storage.kv/getMany": return { values: Object.fromEntries(a.keys.flatMap((k: string) => (kv.has(k) ? [[k, structuredClone(kv.get(k))]] : []))) };
          case "storage.kv/getPrefix": return { entries: [...kv].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value: structuredClone(value) })) };
          case "storage.kv/list": return { keys: [...kv.keys()].filter((k) => k.startsWith(a.prefix ?? "")) };
          case "net.fetch/request": return { status: state.status, url: a.url, headers: { "content-type": "text/html" }, size: 100, body: `<html><head><title>${state.title}</title></head><body><main>${state.body}</main></body></html>` };
          // So few words are only believed of a page that was opened, as the watcher does it.
          case "host.webview/create": return { id: "wv_1" };
          case "host.webview/eval": return { result: state.opened?.(a.script) ?? { ready: "complete", bytes: 10, url: PAGE, title: "Dollar to rupee", text: state.body.replace(/<[^>]*>/g, "\n").replace(/&quot;/g, '"'), extra: [], data: [], password: false } };
          case "schedule/list": return { schedules: [...schedules.values()] };
          case "schedule/set": schedules.set(a.id, { ...a, spec: a.cron ? { kind: "cron", expr: a.cron } : { kind: "every", minutes: Number.parseInt(a.every, 10) } }); return {};
          case "schedule/remove": schedules.delete(a.id); return {};
          case "notify/dnd": return dnd;
          case "notify/toast": if (state.noToast) throw fail("unavailable"); toasts.push(a); return {};
          case "host.fs/stat": return file ? { exists: true, kind: "file", size: file.bytes.length, mtime: file.mtime } : { exists: false };
          case "host.fs/read": if (!file) throw fail("not_found"); return { size: file.bytes.length, data: btoa(String.fromCharCode(...file.bytes.subarray(a.offset, a.offset + a.length))) };
          case "host.fs/create": if (file) throw fail("conflict"); files.set(path, { bytes: bytesOf(a), mtime: clock }); return {};
          case "host.fs/write": { const was = [...(file?.bytes ?? [])]; files.set(path, { bytes: Uint8Array.from([...was, ...bytesOf(a)]), mtime: clock }); return {}; }
          case "host.fs/rename": { if (!file) throw fail("not_found"); files.delete(path); files.set(rel(a.to), file); return {}; }
          case "host.fs/remove": files.delete(path); return {};
          case "host.fs/list": return { entries: path ? [] : [...files].map(([name, f]) => ({ name, kind: "file", size: f.bytes.length, mtime: f.mtime })) };
          default: return {};
        }
      },
    };
  };
  const person = ctxOf("dev.mini.browser", { kind: "user" }) as LogCtx, timer = ctxOf("dev.mini.browser", { kind: "app", appId: "dev.mini.browser" });
  return {
    state, files, toasts, settings, dnd, schedules, person, kvOf, ctxOf,
    text: (path: string) => { const f = files.get(path); return f && new TextDecoder().decode(f.bytes); },
    note: () => [...kvOf("dev.mini.notes")].flatMap(([k, v]) => (/^note:/.test(k) ? [(v as { text: string }).text] : [])),
    async watch(input: Record<string, unknown> = {}): Promise<Watch> { return (await watchActions["browser.watch.create.v1"]({ url: PAGE, ...input }, person as never)).watch; },
    async later(next?: string, minutes = 70) { clock += minutes * 60_000; if (next !== undefined) state.body = next; return watchActions[TICK_ACTION]({}, timer); },
    log: (id: string) => logOf(person, id),
    said: () => toasts.map((t) => t.text as string).filter((t) => /^The log of|logs of pages/.test(t)),
    /** The host's schedule comes to the minute the Browser asked for. */
    async wake(at: number) {
      const d = new Date(Math.ceil(at / 60_000) * 60_000);
      expect(schedules.get(UPDATES_ID)?.cron).toBe(`${d.getUTCMinutes()} ${d.getUTCHours()} * * *`);
      clock = d.getTime();
      return watchActions[UPDATES_ACTION]({}, timer);
    },
  };
}
const wait = globalThis.setTimeout;
/** Call at the top of the test file. */
export function useWorldTime(): void {
  beforeEach(() => {
    clock = START;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    // The clock stands still while a page is read, so a page with one figure on it would never have had its time to fill.
    vi.spyOn(BACKGROUND_LIMITS, "bareMs", "get").mockReturnValue(0 as never);
    // The watcher's short pauses while a page settles; what gives up after a long time still does.
    vi.stubGlobal("setTimeout", (fn: () => void, ms = 0) => wait(fn, ms < 2000 ? 0 : ms));
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
}
