// @vitest-environment happy-dom
// Projects and tasks read before, without a connection: a page that opens gets the last answer, a check for the portal's word now
// does not, and what the person may no longer read goes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "./portal";
import { forgetAccount } from "./keptHere";
import { forgetReads, keepOnlyOf, pageRead } from "./keptReads";

const world = vi.hoisted(() => ({ kv: new Map<string, unknown>(), status: "offline", answer: (_path: string): unknown => ({}) }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  hostStatus: async () => ({ portals: [{ id: "acct", url: "https://portal.acme.test", status: world.status }] }),
  mini: {
    context: { workspace: "w1" },
    portal: { request: async (_account: string, _method: string, path: string) => world.answer(path) },
    kv: { get: async (k: string) => world.kv.get(k), set: async (k: string, v: unknown) => { world.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { world.kv.delete(k); },
      list: async (p = "") => [...world.kv.keys()].filter((k) => k.startsWith(p)) },
  },
}));

const fails = (code: string, status: number) => () => { throw Object.assign(new Error(code), { code, status }); };
const cut = fails("upstream_error", 502);
const task = (id: string) => ({ id, title: id, scope: { workspace: "ws1" } });
/** A new start of the app: only what is kept on the computer stays. */
const restart = async () => { forgetReads(); await vi.advanceTimersByTimeAsync(0); api.setAccount("other"); api.setAccount("acct"); window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); };
const titles = async () => (await api.orgTasks("org1")).map((t) => t.title);
const kept = () => [...world.kv.keys()].sort();

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-24T10:00:00Z") });
  world.kv.clear();
  Object.assign(world, { status: "offline", answer: () => ({ tasks: [task("Call the printer")] }) });
  await restart();
});
afterEach(() => { forgetReads(); vi.useRealTimers(); });

it("gives a page the last answer when the portal is not reached", async () => {
  expect(await titles()).toEqual(["Call the printer"]);
  await restart();
  world.answer = cut;
  expect(await titles()).toEqual(["Call the printer"]);
  // It is not taken for the portal's answer: the next read asks again.
  world.answer = () => ({ tasks: [task("Book the room")] });
  expect(await titles()).toEqual(["Book the room"]);
});

it("does not give it to a check that asks for the portal's word now", async () => {
  await titles();
  await restart();
  world.answer = cut;
  await expect(api.withFreshPortalReads(() => api.orgTasks("org1"))).rejects.toMatchObject({ code: "upstream_error" });
});

it("gives it to a page with nothing to show also while such a check runs", async () => {
  await titles();
  await restart();
  world.answer = cut;
  const check = api.withFreshPortalReads(() => vi.advanceTimersByTimeAsync(50));
  const ended = pageRead();
  expect(await titles()).toEqual(["Call the printer"]);
  ended();
  await check;
});

it("does not keep what is decided or approved, and drops what the person may no longer read", async () => {
  await titles();
  world.answer = () => ({ requests: [] });
  await api.accessNotices().catch(() => {});
  await restart();
  expect(kept()).toEqual(["kept/acct/r/orgs/org1/tasks"]);
  world.answer = fails("forbidden", 403);
  await expect(api.orgTasks("org1")).rejects.toMatchObject({ code: "forbidden" });
  await vi.advanceTimersByTimeAsync(0);
  expect(kept()).toEqual([]);
  world.answer = cut;
  await expect(api.orgTasks("org1")).rejects.toMatchObject({ code: "upstream_error" });
});

it("drops the places the person has left, and everything with the sign-in", async () => {
  await titles();
  await api.projectSummaries("ws1");
  await api.milestones("p1");
  await restart();
  expect(kept()).toHaveLength(3);
  keepOnlyOf("acct", { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [{ id: "org1", name: "Acme", role: "member", workspaces: [{ id: "ws1", name: "Studio", role: "member", projects: [] }] }] } as never);
  await vi.advanceTimersByTimeAsync(0);
  expect(kept()).toEqual(["kept/acct/r/orgs/org1/tasks", "kept/acct/r/workspaces/ws1/projects/summary"]);
  // Nothing still waiting to be written brings it back.
  await titles();
  await forgetAccount("acct");
  await vi.advanceTimersByTimeAsync(5_000);
  expect(kept()).toEqual([]);
});

it("does not keep a list that is too long to keep whole", async () => {
  await titles();
  await restart();
  world.answer = () => ({ tasks: Array.from({ length: 900 }, (_, i) => ({ ...task(`t${i}`), title: "x".repeat(600) })) });
  await titles();
  await restart();
  expect(kept()).toEqual([]);
});

it("does not stand in for a portal that is reached and answers badly", async () => {
  await titles();
  await restart();
  Object.assign(world, { status: "online", answer: cut });
  await expect(api.orgTasks("org1")).rejects.toMatchObject({ code: "upstream_error" });
});
