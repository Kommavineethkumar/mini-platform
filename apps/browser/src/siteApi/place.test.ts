// @vitest-environment node
// Calls that come at the same moment, a change that must go out once, and pages that nobody may close under a call.
import { afterEach, beforeEach, expect, it } from "vitest";
import { apiActionsForAll as acts } from "./agents";
import type { ApiCall } from "./core/types";
import { sweep, WARM_MS } from "./place";
import { API_KV } from "./store";
import type { Learned } from "./worker";
import { world, type World } from "./world.fixture";

let w: World;
beforeEach(async () => { w = await world(); });
afterEach(() => w.close());
const call = (name: string, effect: "read" | "change", path: string[], light = true): ApiCall => ({ name, title: name, effect, inputs: [], send: { method: effect === "read" ? "GET" : "POST", origin: w.site, path, query: [], headers: [], ...(effect === "change" ? { body: { kind: "json" as const, value: { a: 1 } } } : {}), cookies: "same-origin" }, at: {}, before: [], page: `${w.site}/account`, light, answer: { kind: "json" }, madeAt: 1 });
async function saved(...calls: ApiCall[]): Promise<string> {
  const l: Learned = { id: "l", at: Date.now(), by: "person", origin: w.site, as: { who: "person" }, title: "", calls: calls.map((c) => ({ call: c, on: [] })) };
  w.kv.set(API_KV.learned, [l]);
  let id = "";
  for (let n = 0; n < calls.length; n++) id = (await acts["browser.siteapi.save.v1"]({ learned: "l", call: n }, w.person)).api.id;
  return id;
}
const why = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as { detail?: Record<string, unknown> }).detail; } return null; };

it("serves calls that come at the same moment from one page, and closes it after them", async () => {
  const api = await saved(call("orders", "read", ["api", "v1", "orders"]));
  const all = await Promise.all(Array.from({ length: 6 }, () => acts["browser.siteapi.call.v1"]({ api, call: "orders" }, w.person)));
  expect(all).toHaveLength(6);
  expect([w.opened, w.pages.size]).toEqual([["/robots.txt"], 1]);
  expect(await sweep(w.host, Date.now() + WARM_MS + 5000)).toBe(0);
  expect(w.pages.size).toBe(0);
});

it("sends a change once, whatever the site answers with, and says that nobody knows", async () => {
  const api = await saved(call("orders", "read", ["api", "v1", "orders"]), call("gone", "change", ["done", "then", "not-here"]), call("in", "change", ["done", "then", "signin"]));
  await acts["browser.siteapi.call.v1"]({ api, call: "orders" }, w.person); // the page is there already, so a token could be old
  const posts = () => w.shop.log.filter((x: { method: string; url: string }) => x.method === "POST" && x.url.startsWith("/done/")).length;
  for (const [n, name] of (["gone", "in"] as const).entries()) {
    expect(await why(acts["browser.siteapi.send.v1"]({ api, call: name }, w.person)), name).toMatchObject({ done: "unknown" });
    expect(posts()).toBe(n + 1);
  }
});

it("closes no page that a call may still be at work in", async () => {
  const pages = ["a", "b", "c", "d", "e"].map((x) => ({ ...call(x, "read", ["api", "v1", "orders"], false), page: `${w.site}/account?${x}`, at: { p: { in: "meta" as const, name: "csrf-token" } } }));
  const api = await saved(...pages);
  for (const p of pages.slice(0, 4)) await acts["browser.siteapi.call.v1"]({ api, call: p.name }, w.person);
  expect(w.pages.size).toBe(4);
  // A minute later nothing is at work in them, and three are enough.
  w.kv.set(API_KV.warm, (w.kv.get(API_KV.warm) as { at: number }[]).map((x) => ({ ...x, at: x.at - 60_000 })));
  await acts["browser.siteapi.call.v1"]({ api, call: "e" }, w.person);
  expect(w.pages.size).toBe(3);
});
