// The page watcher's real worker behind `mini.call`, over storage in memory and one page a test can change: what the screens of the
// watcher are tested against, so that a test of a screen is a test of what the watcher does too.
import { WATCH_KV } from "../watch/store";
import { watchActions, type Ctx } from "../watch/worker";

type Site = { status?: number; body: string } | Error;
const prose = Array.from({ length: 12 }, (_, i) => `<p>Paragraph ${"abcdefghijkl"[i]} says something of its own about the concert hall and its rooms.</p>`).join("");
export const pageHtml = (inner: string, title = "Tickets"): string => `<html><head><title>${title}</title></head><body><main>${prose}${inner}</main></body></html>`;

export function watchHost() {
  const kv = new Map<string, unknown>(), listeners = new Map<string, Set<(e: never) => void>>(), calls: { action: string; input: Record<string, unknown> }[] = [];
  const state = {
    site: { body: pageHtml("<p>Sold out</p>") } as Site,
    /** null: no AI service is set up. */
    model: null as null | ((body: { waiting_for: string; lines: { n: number; text: string }[] }) => unknown),
    outside: true as boolean | null, fail: new Set<string>(),
  };
  const hooks = { beforeSave: undefined as undefined | (() => Promise<void>) };
  const same = (k: string, c: { present: boolean; value?: unknown }) => JSON.stringify(kv.get(k)) === JSON.stringify(c.present ? c.value : undefined);
  const emit = (name: string, e: unknown) => { for (const fn of listeners.get(name) ?? []) fn(e as never); };
  // biome-ignore lint/suspicious/noExplicitAny: a stand-in for the host's untyped wire
  const cap = async (capability: string, op: string, args: any = {}): Promise<any> => {
    switch (`${capability}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(args.key)) ?? null };
      case "storage.kv/set": kv.set(args.key, structuredClone(args.value)); return {};
      case "storage.kv/delete": kv.delete(args.key); return {};
      case "storage.kv/compareExchangeMany": {
        // Something else happens just before this write.
        const first = hooks.beforeSave; if (first) { hooks.beforeSave = undefined; await first(); }
        if (!Object.entries(args.checks).every(([k, c]) => same(k, c as never))) return { swapped: false };
        for (const [k, v] of Object.entries(args.entries)) kv.set(k, structuredClone(v));
        for (const k of args.deleteKeys ?? []) kv.delete(k);
        if (WATCH_KV.list in args.entries) emit("storage.changed", { appId: "dev.mini.browser", workspace: "w", key: WATCH_KV.list });
        return { swapped: true };
      }
      case "net.fetch/request": if (state.site instanceof Error) throw state.site; return { status: 200, url: args.url, headers: { "content-type": "text/html; charset=utf-8" }, size: 1000, ...state.site };
      case "host.webview/create": throw Object.assign(new Error("no window"), { code: "unsupported_role" });
      case "host.webview/closeAll": return {};
      case "model/models": return { models: state.model ? [{ id: "m" }] : [] };
      case "model/complete": return { text: JSON.stringify(state.model?.(JSON.parse(args.messages[0].content))) };
      case "schedule/list": return { schedules: [] };
      case "schedule/set": case "schedule/remove": case "notify/toast": return {};
      default: throw new Error(`unexpected ${capability}/${op}`);
    }
  };
  const ctx: Ctx = { cap, actor: { kind: "app", appId: "dev.mini.browser" } };
  const mini = {
    app: { id: "dev.mini.browser" }, context: { workspace: "w" }, cap,
    kv: { get: async (key: string) => structuredClone(kv.get(key)), set: async (key: string, value: unknown) => { kv.set(key, structuredClone(value)); }, compareExchange: async (key: string, _was: unknown, next: unknown) => { if (state.fail.has("kv")) return false; kv.set(key, structuredClone(next)); return true; } },
    call: async (action: string, input: Record<string, unknown> = {}) => {
      calls.push({ action, input });
      if (state.fail.has(action)) throw Object.assign(new Error("The host did not answer."), { code: "internal" });
      return structuredClone(await (watchActions as Record<string, (i: never, c: Ctx) => Promise<unknown>>)[action]?.(structuredClone(input) as never, ctx));
    },
    on: (name: string, fn: (e: never) => void) => { const set = listeners.get(name) ?? new Set(); set.add(fn); listeners.set(name, set); return () => { set.delete(fn); }; },
    notify: { dnd: async () => ({ on: false, until: null, outside: state.outside }) },
    ui: { toastError: (text: string) => { errors.push(text); }, openView: (at: unknown) => { opened.push(at); } },
  };
  const errors: string[] = [], opened: unknown[] = [];
  const did = (action: string) => calls.filter((c) => c.action === `browser.watch.${action}.v1`).map((c) => c.input);
  return { mini, state, hooks, calls, did, kv, errors, opened, tick: () => watchActions["browser.watch.tick.v1"]({}, ctx) };
}
