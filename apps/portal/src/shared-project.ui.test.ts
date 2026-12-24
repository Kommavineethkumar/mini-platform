// @vitest-environment happy-dom
// An open project as a shared item: what Mini is told, and a teammate's key opening the project (sharedProject.ts).
import { h, render } from "preact";
import { useCallback, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  shown: [] as unknown[], did: [] as string[], openers: new Set<(key: string) => unknown>(), contextSubs: new Set<(c: unknown) => void>(),
  context: { account: "acct", org: "o1", workspace: "acct/eng" } as Record<string, string>,
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: {
    get context() { return world.context; },
    view: {}, ui: { setTitle: () => {} }, kv: { get: async () => undefined, set: async () => undefined },
    settings: { get: async () => ({}), subscribe: () => () => {} },
    on: (name: string, fn: (c: unknown) => void) => { if (name !== "context") return () => {}; world.contextSubs.add(fn); return () => { world.contextSubs.delete(fn); }; },
    handle: () => () => {},
    shared: {
      show: (item: unknown) => { world.shown.push(item); },
      did: (words: string) => { world.did.push(words); },
      onOpen: (fn: (key: string) => unknown) => { world.openers.add(fn); return () => { world.openers.delete(fn); }; },
    },
  },
}));
const workspaces = [
  { id: "eng", name: "Engineering", role: "admin", projects: [{ id: "p1", name: "Payments", role: "manager" }, { id: "p2", name: "Search", role: "manager" }] },
  { id: "ops", name: "Operations", role: "admin", projects: [{ id: "p3", name: "Office move", role: "manager" }] },
];
vi.mock("./session", async (orig) => ({
  ...(await orig<typeof import("./session")>()),
  useBoot: () => {
    const [nav, setNav] = useState<{ section: string; params: Record<string, string> }>({ section: "people", params: {} });
    const go = useCallback((section: string, params: Record<string, string> = {}) => setNav({ section, params }), []);
    const org = { id: "o1", name: "Halcyon Works", role: "owner", workspaces };
    return { reload: () => {}, boot: { state: "ready", session: {
      account: "acct", role: "owner", isOperator: false, isAdmin: true, seesAdmin: true, org, me: { user: { id: "amy", name: "Amy" }, orgs: [org] }, nav, go,
      people: [], nameOf: (id: string) => id, badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, switchOrg: () => {}, reloadMe: async () => {}, portalHost: "", liveOn: false, liveAt: 0,
    } } };
  },
}));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  orgTasks: async () => [], projects: async () => [], projectSummaries: async () => null,
  milestones: async (id: string) => { if (id !== "p1") throw { status: 404, message: "This project was not found, or you do not have access to it." }; return []; },
  createMilestone: async () => ({ id: "m1" }),
}));
vi.mock("./sections/People", () => ({ People: () => h("p", null, "people body") }));
vi.mock("./sections/ProjectHome", () => ({ ProjectHome: () => h("p", null, "project home") }));
vi.mock("./sections/AccessNotices", async (orig) => ({
  ...(await orig<typeof import("./sections/AccessNotices")>()), useAccessNotices: () => ({ list: [], reload: () => {} }), NoticeItems: () => null,
}));

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const open = async (key: string) => { await act(() => { for (const fn of world.openers) fn(key); }); await flush(); };
const sheet = () => document.querySelector('[role="dialog"]');
const last = () => world.shown.at(-1);
const click = async (name: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").trim() === name);
  if (!b) throw new Error(`missing button ${name}`);
  await act(() => b.click());
  await flush();
};

let app: typeof import("./app");
beforeAll(async () => { app = await import("./app"); await import("./sections/Projects"); }, 60_000);
beforeEach(async () => {
  world.shown = []; world.did = [];
  world.context = { account: "acct", org: "o1", workspace: "acct/eng" };
  document.body.append(root);
  await act(() => render(h(app.App, { initialSection: "people" }), root));
  await flush();
});
afterEach(() => { render(null, root); root.remove(); });

it("opens the project a teammate's key names, tells Mini about it, and forgets it when it is closed", async () => {
  await open("project:p1");
  expect(sheet()?.textContent).toContain("Payments");
  expect(last()).toEqual({ key: "project:p1", title: "Payments" });
  await click("Close");
  await vi.waitFor(() => expect(sheet()).toBeNull());
  expect(last()).toBeNull();
});

it("opens the same project again after it was closed", async () => {
  await open("project:p1");
  await click("Close");
  await vi.waitFor(() => expect(sheet()).toBeNull());
  await new Promise((r) => setTimeout(r, 2));
  await open("project:p1");
  expect(sheet()?.textContent).toContain("Payments");
});

it("names no project of another workspace, whose name this workspace may not see", async () => {
  await open("project:p3");
  expect(sheet()?.textContent).toContain("Office move");
  expect(world.shown.filter(Boolean)).toEqual([]);
});

it("names the project only while the view works in its workspace", async () => {
  await open("project:p2");
  expect(last()).toEqual({ key: "project:p2", title: "Search" });
  await act(() => { world.context = { account: "acct", org: "o1", workspace: "acct/ops" }; for (const fn of world.contextSubs) fn(world.context); });
  await flush();
  expect(last()).toBeNull();
});

it("says so when the project is gone, and when the key is none of Portal's", async () => {
  await open("project:gone");
  expect(sheet()).toBeNull();
  expect(root.textContent).toContain("This project was not found, or you do not have access to it.");
  await open("../../settings");
  expect(document.body.textContent).toContain("Portal cannot find that item. It may have been removed.");
});

it("tells Mini once a milestone was added, without its name", async () => {
  await open("project:p1");
  const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Milestones"));
  await act(() => tab?.click());
  await flush();
  await click("New milestone");
  const name = document.querySelector<HTMLInputElement>('input[placeholder="Beta"]');
  if (!name) throw new Error("missing name");
  await act(() => { name.value = "Secret launch"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(world.did).toEqual([]);
  await click("Add milestone");
  expect(world.did).toEqual(["added a milestone"]);
});
