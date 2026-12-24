// @vitest-environment node
// The watcher against a real server that breaks in every way a page can (test-pages/watch): the reason is right, a failure is never
// told as a change, and what changed behind it is found as soon as the page can be read again.
import { request, type IncomingHttpHeaders } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error a plain script, so that it also runs by itself
import { start, WAYS } from "../../test-pages/watch/serve.mjs";
import { WATCH_KV } from "./store";
import type { Watch } from "./core/types";
import { TICK_ACTION, watchActions, type Ctx } from "./worker";

const PAGE = "https://harbour-books.example/shop", LIMIT = 1_000_000, PATIENCE = 250;
let shop: { url: string; way: string; price: string; stop(): Promise<void> }, clock = 0;

/** One request, as the host's `net.fetch` makes it: redirects followed, a limit on time and size, and its words for what went wrong. */
function ask(url: string, hops = 0): Promise<{ status: number; url: string; headers: IncomingHttpHeaders; body: string; size: number }> {
  return new Promise((done, fail) => {
    const no = (code: string, message: string) => fail(Object.assign(new Error(message), { code }));
    const u = new URL(url), local = new URL(u.pathname + u.search, shop.url);
    const req = request(local, { agent: false }, (res) => {
      if (res.headers.location && hops < 5) { res.resume(); clearTimeout(timer); ask(new URL(res.headers.location, url).href, hops + 1).then(done, fail); return; }
      let body = "";
      res.setEncoding("utf8").on("data", (part) => { body += part; if (body.length > LIMIT) { clearTimeout(timer); req.destroy(); no("upstream_error", "the response is larger than 10 MB"); } });
      res.on("end", () => { clearTimeout(timer); done({ status: res.statusCode ?? 0, url, headers: res.headers, body, size: body.length }); });
    });
    const timer = setTimeout(() => { req.destroy(); no("timeout", `\`${u.hostname}\` did not answer within 20 seconds`); }, PATIENCE);
    req.on("error", (e) => { clearTimeout(timer); no("upstream_error", `could not reach \`${u.hostname}\`: ${e.message}`); });
    req.end();
  });
}

function mini() {
  const kv = new Map<string, unknown>(), toasts: string[] = [];
  const cap = async (capability: string, op: string, args: any = {}): Promise<unknown> => {
    switch (`${capability}/${op}`) {
      case "storage.kv/get": return { value: structuredClone(kv.get(args.key)) ?? null };
      case "storage.kv/set": kv.set(args.key, structuredClone(args.value)); return {};
      case "storage.kv/compareExchangeMany": for (const [k, v] of Object.entries(args.entries)) kv.set(k, structuredClone(v)); return { swapped: true };
      case "net.fetch/request": return ask(args.url);
      case "schedule/list": return { schedules: [] };
      case "schedule/set": return {};
      case "notify/toast": toasts.push(args.text); return {};
      default: throw Object.assign(new Error(`${capability}/${op} is not here`), { code: "unsupported_role" });
    }
  };
  const ctx: Ctx = { cap, actor: { kind: "user" } };
  return {
    toasts, watch: () => (kv.get(WATCH_KV.list) as { watches: Watch[] }).watches[0] as Watch,
    create: () => watchActions["browser.watch.create.v1"]({ url: PAGE, tell: "notice" }, ctx),
    later: (hours: number) => { clock += hours * 3_600_000; return watchActions[TICK_ACTION]({}, ctx); },
  };
}

beforeAll(async () => { shop = await start(); });
afterAll(() => shop.stop());
beforeEach(() => { clock = new Date(2026, 11, 24, 9, 0, 0).getTime(); shop.way = ""; shop.price = "18.00"; vi.spyOn(Date, "now").mockImplementation(() => clock); });
afterEach(() => { vi.restoreAllMocks(); });

describe("a watched page that breaks", () => {
  it.each(Object.entries(WAYS as Record<string, string>))("%s is %s, is no change, and hides none", async (way, code) => {
    const m = mini();
    expect(await m.create()).toMatchObject({ check: { result: "first" } });
    shop.way = way;
    expect(await m.later(2)).toMatchObject({ checked: 1, matched: 0 });
    expect(m.watch().problem?.code).toBe(code);
    shop.price = "15.00";
    expect(await m.later(49)).toMatchObject({ checked: 1, matched: 0 });
    shop.way = "";
    expect(await m.later(49)).toMatchObject({ checked: 1, matched: 1 });
    expect(m.toasts.at(-1)).toContain("15.00");
    expect(m.watch().problem).toBeUndefined();
  });
  it("the same page at a new address is still the page", async () => {
    const m = mini();
    await m.create();
    shop.way = "renamed";
    expect(await m.later(2)).toMatchObject({ checked: 1, matched: 0 });
    expect(m.watch().problem).toBeUndefined();
    shop.price = "15.00";
    expect(await m.later(2)).toMatchObject({ matched: 1 });
    // Renamed once, it can still move: another page in its place is no news about this one.
    shop.way = "moved";
    expect(await m.later(2)).toMatchObject({ checked: 1, matched: 0 });
    expect(m.watch().problem?.code).toBe("moved");
  });
});
