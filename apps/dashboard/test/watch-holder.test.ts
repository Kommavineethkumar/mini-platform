// Which widgets are on screen is kept by the host under a name, one list for each (`POST /api/v1/widgets/watch`, crates/mini-host
// widgetrt.rs `Hub::watch`): a new list takes the place of the one before, and an empty one removes it. Two Dashboards at once, one of
// them in its own window, must not take each other's.
import { beforeEach, expect, it, vi } from "vitest";

const posts: { body: { holder: string; keys: unknown[] }; init?: RequestInit }[] = [];
const view: { instance?: string } = {};
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: { hostUrl: "http://host", view, request: async (_m: string, _p: string, body: never, init?: RequestInit) => { posts.push({ body, init }); return {}; } } }));
const { createHost } = await import("../src/host");
/** The Dashboard of one view: each runs in a page of its own, with its own `mini.view`. */
const at = (instance?: string) => { const h = createHost({ token: () => "t", hostUrl: () => "http://host" } as never); return { widgetWatch: async (list: { app: string; widget: string }[]) => { view.instance = instance; await h.widgetWatch?.(list); } }; };
/** What the host has after the calls so far. */
const kept = () => { const m = new Map<string, unknown[]>(); for (const { body } of posts) { const name = body.holder.slice(0, 60); if (body.keys.length) m.set(name, body.keys); else m.delete(name); } return [...m.values()]; };
const A = { app: "dev.mini.notes", widget: "recent" }, B = { app: "dev.mini.focus", widget: "timer" };
beforeEach(() => { posts.length = 0; });

it("a Dashboard in its own window has a list of its own, and keeps the other's when it goes", async () => {
  const main = at("v_1a"), pop = at("pop_win_2.v_9z");
  await main.widgetWatch([A]); await pop.widgetWatch([B]);
  expect(kept()).toEqual([[A], [B]]);
  await pop.widgetWatch([]);
  expect(kept()).toEqual([[A]]);
});

it("names two views apart within the 60 letters the host keeps, however long their ids are", async () => {
  await at(`pop_${"x".repeat(80)}_1`).widgetWatch([A]); await at(`pop_${"x".repeat(80)}_2`).widgetWatch([B]);
  expect(kept()).toEqual([[A], [B]]);
});

it("lets go of its list even as its page goes away: the host keeps a name until it is told", async () => {
  await at("v_1a").widgetWatch([]);
  expect(posts[0]?.init).toEqual({ keepalive: true });
});
