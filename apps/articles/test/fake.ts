// A worker's ctx in memory: storage.kv as the host has it (key order, compare-and-swap, copies in and out), the schedule, and a web
// of pages the test writes. `before` runs ahead of a write, to put another writer in between.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Answer } from "../src/core/net";
import worker from "../src/worker";

export type Page = Partial<Answer> | string | Error | ((headers: Record<string, string>) => Partial<Answer> | string | Error | Promise<never>);
const copy = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
export const hostError = (code: string, message = code): Error => Object.assign(new Error(message), { code });

export function fake(o: { actor?: WorkerCtx["actor"]; web?: Record<string, Page>; deadlineAt?: number } = {}) {
  const store = new Map<string, unknown>(), web: Record<string, Page> = { ...o.web };
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const schedules = new Map<string, Record<string, unknown>>();
  const widgets: unknown[] = [];
  const hooks: { before?: (op: string, key: string) => void } = {};
  let busy = 0, mostBusy = 0;
  const same = (a: unknown, b: unknown): boolean => {
    if (a === b) return true;
    if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
    const x = Object.entries(a), y = b as Record<string, unknown>;
    return x.length === Object.keys(b).length && x.every(([k, v]) => k in y && same(v, y[k]));
  };
  const big = (v: unknown) => { if (Buffer.byteLength(JSON.stringify(v)) > 1024 * 1024) throw hostError("invalid_input", "value is larger than 1 MB"); return copy(v); };
  const ctx: WorkerCtx = {
    actor: o.actor ?? { kind: "app", appId: "dev.mini.articles" }, context: { workspace: "local:ws_1" } as WorkerCtx["context"], settings: {}, log: () => {},
    ...(o.deadlineAt !== undefined ? { deadlineAt: o.deadlineAt } : {}),
    invoke: async () => { throw hostError("not_found"); },
    widgets: { update: async (_id, data) => { widgets.push(copy(data)); return { accepted: true }; } },
    // biome-ignore lint/suspicious/noExplicitAny: a double of the host's untyped call
    async cap(capability: string, op: string, args: any): Promise<any> {
      if (capability === "storage.kv") {
        const under = () => [...store.keys()].filter((k) => k.startsWith(args.prefix ?? "")).sort();
        switch (op) {
          case "get": return { value: store.has(args.key) ? copy(store.get(args.key)) : null };
          case "set": hooks.before?.(op, args.key); store.set(args.key, big(args.value)); return { ok: true };
          case "delete": store.delete(args.key); return { ok: true };
          case "deleteMany": for (const k of args.keys) store.delete(k); return { ok: true };
          case "list": return { keys: under() };
          case "getPrefix": return { entries: under().slice(0, args.limit ?? 500).map((key) => ({ key, value: copy(store.get(key)) })) };
          case "getMany": return { values: Object.fromEntries(args.keys.filter((k: string) => store.has(k)).map((k: string) => [k, copy(store.get(k))])) };
          case "compareExchange": {
            hooks.before?.(op, args.key);
            const ok = args.expected.present ? store.has(args.key) && same(store.get(args.key), copy(args.expected.value)) : !store.has(args.key);
            if (ok) { if (args.replacement.present) store.set(args.key, big(args.replacement.value)); else store.delete(args.key); }
            return { swapped: ok };
          }
        }
      }
      if (capability === "schedule") {
        if (op === "list") return { schedules: [...schedules.values()] };
        if (op === "set") { schedules.set(args.id, copy(args)); return { schedule: args }; }
        if (op === "remove") return { removed: schedules.delete(args.id) };
      }
      if (capability === "net.fetch" && op === "request") {
        asked.push({ url: args.url, headers: args.headers ?? {} });
        mostBusy = Math.max(mostBusy, ++busy);
        await new Promise((r) => setTimeout(r, 0));
        busy--;
        const page = web[args.url], got = typeof page === "function" ? await page(args.headers ?? {}) : page;
        if (got === undefined) return { status: 404, headers: {}, url: args.url, body: "Not found" };
        if (got instanceof Error) throw got;
        return { status: 200, headers: {}, url: args.url, ...(typeof got === "string" ? { body: got } : got) };
      }
      throw hostError("capability_not_declared", `${capability}.${op}`);
    },
  };
  const as = (actor: WorkerCtx["actor"]): WorkerCtx => ({ ...ctx, actor });
  return { ctx, as, store, web, asked, schedules, widgets, hooks, busiest: () => mostBusy, worker };
}

export const YOU = { kind: "user" } as const;
export const BROWSER = { kind: "app", appId: "dev.mini.browser" } as const;

/** An RSS feed with posts made `daysAgo` days ago, newest first. */
export function rss(posts: { n: number | string; daysAgo?: number; text?: string; title?: string; full?: string }[], o: { title?: string; now?: number } = {}): string {
  const now = o.now ?? Date.now();
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>${o.title ?? "River Notes"}</title><link>https://river.example/</link><description>Water</description>
${posts.map((p) => `<item><title>${p.title ?? `Post ${p.n}`}</title><link>https://river.example/p/${p.n}</link><guid isPermaLink="false">river-${p.n}</guid>${p.daysAgo === undefined ? "" : `<pubDate>${new Date(now - p.daysAgo * 86_400_000).toUTCString()}</pubDate>`}<description><![CDATA[${p.text ?? `About ${p.n}.`}]]></description>${p.full ? `<content:encoded><![CDATA[${p.full}]]></content:encoded>` : ""}</item>`).join("\n")}
</channel></rss>`;
}
