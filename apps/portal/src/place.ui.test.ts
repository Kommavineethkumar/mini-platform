// @vitest-environment happy-dom
// The main view opened at one conversation or project, by the inbox, a notification or a link (place.ts), when it starts and
// when it is already open.
import { h, render } from "preact";
import { useCallback, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { placeOf } from "./place";
import { linkFor } from "./useShared";

const w = vi.hoisted(() => ({ commands: new Set<(c: unknown) => void>() }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: {
    context: { account: "acct", org: "o1", workspace: "acct/eng" }, view: {}, ui: { setTitle: () => {} }, kv: { get: async () => undefined, set: async () => undefined },
    settings: { get: async () => ({}), subscribe: () => () => {} }, handle: () => () => {},
    on: (name: string, fn: (c: unknown) => void) => { if (name !== "command") return () => {}; w.commands.add(fn); return () => { w.commands.delete(fn); }; },
  },
}));
vi.mock("./session", async (orig) => {
  const real = await orig<typeof import("./session")>();
  return { ...real, useBoot: (_a: string, _o: unknown, first: { section: string; params: Record<string, string> }) => {
    const [nav, setNav] = useState(first);
    const go = useCallback((section: string, params: Record<string, string> = {}) => setNav({ section, params }), []);
    const org = { id: "o1", name: "Halcyon Works", role: "member", workspaces: [] };
    return { reload: () => {}, boot: { state: "ready", session: {
      account: "acct", role: "member", isOperator: false, isAdmin: false, seesAdmin: false, org, me: { user: { id: "amy", name: "Amy" }, orgs: [org] }, nav, go,
      people: [], nameOf: (id: string) => id, badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, switchOrg: () => {}, reloadMe: async () => {}, portalHost: "", liveOn: false, liveAt: 0,
    } } };
  } };
});
const page = (name: string) => async () => {
  const { useSession } = await import("./session");
  return { [name]: () => h("output", null, JSON.stringify(useSession().nav)) };
};
vi.mock("./sections/Messages", () => page("Messages")());
vi.mock("./sections/Projects", () => page("Projects")());
vi.mock("./sections/People", () => page("People")());
vi.mock("./sections/Shared", () => page("Shared")());

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const nav = () => JSON.parse(root.querySelector("output")?.textContent ?? "null");
const start = async (params: { section?: string } & Record<string, unknown>) => { await act(() => render(h(app.App, { initialSection: params.section, initialParams: params }), root)); await flush(); };
const again = async (params: unknown) => { await act(() => { for (const fn of w.commands) fn({ name: "view.params", args: { params } }); }); await flush(); };

let app: typeof import("./app");
beforeAll(async () => { app = await import("./app"); }, 60_000);
beforeEach(() => { document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("reads a conversation or a project, with or without its section, and nothing that is not an id", () => {
  expect(placeOf({ section: "messages", conversation: "c_1", message: "m_1" })).toEqual({ section: "messages", params: { conversation: "c_1", message: "m_1" } });
  expect(placeOf({ project: "p1" })).toEqual({ section: "projects", params: { project: "p1" } });
  expect(placeOf({ section: "projects", project: "p1", milestone: "m1" })).toEqual({ section: "projects", params: { project: "p1", milestone: "m1" } });
  expect(placeOf({ project: "p1", milestone: "../m" })).toEqual({ section: "projects", params: { project: "p1" } });
  expect(placeOf({ project: "p1", review: "drv_1" })).toEqual({ section: "projects", params: { project: "p1", review: "drv_1" } });
  expect(placeOf({ project: "p1", review: "../x" })).toEqual({ section: "projects", params: { project: "p1" } });
  expect(placeOf({ section: "projects" })).toEqual({ section: "projects", params: {} });
  expect(placeOf({ section: "projects", workspace: "ws_1" })).toEqual({ section: "projects", params: { openWorkspace: "ws_1" } });
  expect(placeOf({ section: "projects", project: "p1", workspace: "ws_1" })).toEqual({ section: "projects", params: { project: "p1" } });
  for (const workspace of ["../me", "a b", 7, { id: "w" }]) expect(placeOf({ section: "projects", workspace })).toEqual({ section: "projects", params: {} });
  expect(placeOf({ workspace: "ws_1" })).toBeUndefined();
  expect(placeOf({ conversation: "c1", message: "../m" })).toEqual({ section: "messages", params: { conversation: "c1" } });
  for (const bad of [undefined, null, "c1", {}, { section: "messages" }, { conversation: "a/b" }, { project: 4 }, { section: "devices", project: "p1" }, { section: "projects", conversation: "c1" }]) expect(placeOf(bad)).toBeUndefined();
});

it("starts at the message a mention is about", async () => {
  await start({ section: "messages", conversation: "c1", message: "m7" });
  expect(nav()).toMatchObject({ section: "messages", params: { conversation: "c1", message: "m7" } });
});

it("goes there when it is already open, and again after the person moved on", async () => {
  await start({ section: "people" });
  await again({ section: "messages", conversation: "c1", message: "m7" });
  const first = nav();
  expect(first).toMatchObject({ section: "messages", params: { conversation: "c1", message: "m7" } });
  await new Promise((r) => setTimeout(r, 2));
  await again({ section: "messages", conversation: "c1", message: "m7" });
  expect(nav().params.at).not.toBe(first.params.at);
  await again({ project: "p1" });
  expect(nav()).toMatchObject({ section: "projects", params: { project: "p1" } });
});

it("opens the shared item a link on a Board task is about, when it starts and when it is already open", async () => {
  const params = linkFor({ id: "snap_a-1", title: "Launch message" })?.data.back.params ?? {};
  await start(params);
  expect(nav()).toMatchObject({ section: "shared", params: { tab: "snapshots", snapshot: "snap_a-1" } });
  await again({ project: "p1" });
  await again(params);
  expect(nav()).toMatchObject({ section: "shared", params: { tab: "snapshots", snapshot: "snap_a-1" } });
  await again({ section: "shared", page: "../me" });
  expect(nav().params.snapshot).toBe("snap_a-1");
});
