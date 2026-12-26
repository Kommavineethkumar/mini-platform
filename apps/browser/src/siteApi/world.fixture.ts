// Mini around a website API, for its tests: storage, and pages out of sight that are real documents (happy-dom) of the made-up shop
// (shop.fixture.mjs), so that the scripts handed to a page run in one.
import { Window } from "happy-dom";
import type { DataCtx } from "../siteData/service";
// @ts-expect-error a plain module, shared with the browser tests
import { shop } from "./shop.fixture.mjs";

interface Page { id: string; w: Window; args: Record<string, unknown> }
const copy = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

export async function world() {
  const s = shop(), site: string = await s.listen(), kv = new Map<string, unknown>(), pages = new Map<string, Page>(), calls: string[] = [], opened: string[] = [], held = { ok: true };
  const state = { sid: s.signIn("ada") as string, window: true };
  const ask = async (w: Window, url: string, o: RequestInit = {}): Promise<Response> => {
    const u = new URL(url, w.location.href);
    const { signal: _s, referrer: _r, cache: _c, credentials, ...rest } = o as RequestInit & { referrer?: string };
    const r = await fetch(u, { ...rest, redirect: "manual", headers: { ...(o.headers as Record<string, string>), ...(state.sid && credentials !== "omit" ? { cookie: `sid=${state.sid}` } : {}) } });
    if (r.status !== 302) return Object.defineProperty(r, "url", { value: u.href });
    return Object.defineProperty(await ask(w, new URL(r.headers.get("location") ?? "/", u).href, {}), "redirected", { value: true });
  };
  const load = async (p: Page, url: string): Promise<void> => {
    opened.push(new URL(url).pathname);
    const r = await fetch(url, { redirect: "manual", headers: state.sid ? { cookie: `sid=${state.sid}` } : {} });
    if (r.status === 302) return load(p, new URL(r.headers.get("location") ?? "/", url).href);
    const text = await r.text(), type = r.headers.get("content-type") ?? "";
    p.w = new Window({ url, settings: { disableJavaScriptFileLoading: true, disableJavaScriptEvaluation: true } as never });
    if (/html/.test(type)) { p.w.document.write(text); const kept = /localStorage\.setItem\("([^"]+)", ("(?:[^"\\]|\\.)*")\)/.exec(text); if (kept) p.w.localStorage.setItem(kept[1] as string, JSON.parse(kept[2] as string) as string); }
    (p.w as unknown as { fetch: unknown }).fetch = (u: string, o?: RequestInit) => ask(p.w, u, o);
  };
  let n = 0;
  const cap = async (capability: string, op: string, a: Record<string, any> = {}): Promise<any> => {
    calls.push(`${capability}/${op}`);
    switch (`${capability}/${op}`) {
      case "storage.kv/get": return { value: copy(kv.get(a.key)) };
      case "storage.kv/set": kv.set(a.key, copy(a.value)); return {};
      case "storage.kv/delete": kv.delete(a.key); return {};
      case "storage.kv/compareExchangeMany":
        for (const [k, c] of Object.entries(a.checks as Record<string, { present: boolean; value?: unknown }>)) if (c.present !== kv.has(k) || (c.present && JSON.stringify(c.value) !== JSON.stringify(kv.get(k)))) return { swapped: false };
        for (const [k, v] of Object.entries(a.entries)) kv.set(k, copy(v));
        return { swapped: true };
      case "web.api/held": return { ok: held.ok };
      case "web.api/changed": case "notify/toast": return {};
      case "host.webview/create": { if (!state.window) throw Object.assign(new Error("no window"), { code: "unsupported_role" }); const p: Page = { id: `wv_${++n}`, w: new Window(), args: a }; await load(p, a.url); pages.set(p.id, p); return { id: p.id }; }
      case "host.webview/list": return { webviews: [...pages.values()].map((p) => ({ id: p.id, url: p.w.location.href })) };
      case "host.webview/close": pages.delete(a.id); return {};
      case "host.webview/setMuted": return {};
      case "host.webview/eval": {
        const p = pages.get(a.id);
        if (!p) throw new Error("no page");
        const w = p.w as unknown as Record<string, unknown>;
        // biome-ignore lint/security/noGlobalEval: it stands in for the page
        const run = new Function("window", "document", "location", "navigator", "crypto", "fetch", "URL", "URLSearchParams", "FormData", "performance", `return (${a.script})`);
        return { result: copy(run(w, w.document, w.location, { onLine: true }, globalThis.crypto, w.fetch, URL, URLSearchParams, FormData, { getEntriesByType: () => [] })) };
      }
      default: throw new Error(`${capability}/${op}`);
    }
  };
  const ctx = (actor: DataCtx["actor"], more: Partial<DataCtx> = {}): DataCtx => ({ cap, actor, policy: {}, settings: {}, log: () => {}, ...more }) as unknown as DataCtx;
  return {
    shop: s, site, kv, pages, calls, opened, held, state,
    person: ctx({ kind: "user" }), agent: ctx({ kind: "agent", appId: "dev.mini.agent", runId: "r1" }), app: ctx({ kind: "app", appId: "dev.test.app" }), host: ctx({ kind: "app", appId: "dev.mini.browser" }),
    close: () => s.close() as Promise<void>,
  };
}
export type World = Awaited<ReturnType<typeof world>>;
