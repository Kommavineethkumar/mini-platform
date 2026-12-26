// For tests: one or more made-up sites, a storage, and a window that draws pages, behind the host's own calls.
import type { Site } from "./bring";

export interface Page { status?: number; type?: string; body: string; headers?: Record<string, string>; /** What its script makes of it. */ drawn?: string; /** What that script asks for. */ asks?: string[] }
export function web(pages: Record<string, Page | string>, window = true) {
  const kv = new Map<string, unknown>(), asked: string[] = [], opened: string[] = [];
  const page = (url: string): Page | undefined => { const p = pages[url]; return typeof p === "string" ? { body: p } : p; };
  let open = "";
  const words = (html: string) => html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, "\n").replace(/\n+/g, "\n").trim();
  const cap = async (capability: string, op: string, a: Record<string, any> = {}): Promise<any> => { // biome-ignore lint/suspicious/noExplicitAny: a stand-in for the host
    switch (`${capability}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(a.key)) ?? null };
      case "storage.kv/set": kv.set(a.key, structuredClone(a.value)); return {};
      case "storage.kv/delete": kv.delete(a.key); return {};
      case "storage.kv/compareExchangeMany": {
        const ok = Object.entries(a.checks as Record<string, { present: boolean; value?: unknown }>).every(([k, c]) => JSON.stringify(kv.get(k)) === JSON.stringify(c.present ? c.value : undefined));
        if (ok) for (const [k, v] of Object.entries(a.entries ?? {})) kv.set(k, structuredClone(v));
        return { swapped: ok };
      }
      case "net.fetch/request": {
        const url = String(a.url), p = page(url);
        asked.push(url);
        if (url.endsWith("/robots.txt") && !p) return { status: 404, url, headers: {}, body: "" };
        if (!p) return { status: 404, url, headers: { "content-type": "text/html" }, body: "<title>Not found</title>" };
        if (p.headers?.etag && a.headers?.["if-none-match"] === p.headers.etag) return { status: 304, url, headers: p.headers, body: "" };
        return { status: p.status ?? 200, url, headers: { "content-type": p.type ?? (/^\s*[[{]/.test(p.body) ? "application/json" : /^<\?xml/.test(p.body) ? "application/rss+xml" : "text/html"), ...p.headers }, body: p.body, size: p.body.length };
      }
      case "host.webview/create": if (!window) throw Object.assign(new Error("none"), { code: "unavailable" }); open = String(a.url); opened.push(open); return { id: "wv_1" };
      case "host.webview/eval": {
        const p = page(open), html = p?.drawn ?? p?.body ?? "", s = String(a.script);
        if (/getEntriesByType/.test(s) && /xmlhttprequest/.test(s)) return { result: p?.asks ?? [] };
        if (/outerHTML\.slice/.test(s)) return { result: html };
        return { result: { ready: "complete", bytes: html.length, url: open, title: /<title>([^<]*)/.exec(html)?.[1] ?? "", text: words(html), extra: [], data: [], password: false } };
      }
      case "host.webview/list": return { webviews: [] };
      default: return {};
    }
  };
  const ctx = { cap }, site: Site = { ctx, rules: { blocked: () => false, never: () => undefined }, byPerson: false, within: async (load) => ({ out: (await load({ loadMs: 30_000, loadBytes: 10_000_000 })).out }) };
  return { pages, kv, asked, opened, ctx, site };
}
