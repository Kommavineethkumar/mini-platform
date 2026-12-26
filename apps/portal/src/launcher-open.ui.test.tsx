// @vitest-environment happy-dom
// What a row of Mini's search opens in the Portal: a person's sheet, a new message, and a project whose board opens next, when
// the view starts and when it is already open.
import { h, render } from "preact";
import { useCallback, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const w = vi.hoisted(() => ({ commands: new Set<(c: unknown) => void>(), openBoard: vi.fn(), role: "member", dir: [] as unknown[] | null }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: {
    context: { account: "acct", org: "o1", workspace: "acct/eng" }, view: {}, ui: { setTitle: () => {} }, kv: { get: async () => undefined, set: async () => undefined },
    settings: { get: async () => ({}), subscribe: () => () => {} }, handle: () => () => {},
    on: (name: string, fn: (c: unknown) => void) => { if (name !== "command") return () => {}; w.commands.add(fn); return () => { w.commands.delete(fn); }; },
  },
}));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  people: async () => w.dir,
  orgTasks: async () => [],
  members: async () => (w.dir ?? []).map((p) => ({ status: "active", ...(p as object) })),
}));
vi.mock("./session", async (orig) => {
  const real = await orig<typeof import("./session")>();
  return { ...real, useBoot: (_a: string, _o: unknown, first: { section: string; params: Record<string, string> }) => {
    const [nav, setNav] = useState(first);
    const go = useCallback((section: string, params: Record<string, string> = {}) => setNav({ section, params }), []);
    const org = { id: "o1", name: "Halcyon Works", role: w.role, workspaces: [{ id: "acct/ws2", name: "Sales", role: "member", projects: [{ id: "acct/p1", name: "Booth" }] }] };
    return { reload: () => {}, boot: { state: "ready", session: {
      account: "acct", role: w.role, isOperator: false, isAdmin: false, seesAdmin: false, org, me: { user: { id: "me", name: "Mo" }, orgs: [org] }, nav, go,
      people: [], nameOf: (id: string) => id, badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, switchOrg: () => {}, reloadMe: async () => {}, reloadPeople: async () => {}, portalHost: "", liveOn: false, liveAt: 0,
    } } };
  } };
});
const page = (name: string) => async () => {
  const { useSession } = await import("./session");
  return { [name]: () => h("output", null, JSON.stringify(useSession().nav)) };
};
vi.mock("./sections/Members", () => page("Members")());
vi.mock("./sections/Messages", () => page("Messages")());
vi.mock("./sections/Projects", async () => ({ ...(await page("Projects")()), openBoard: w.openBoard }));

const root = document.createElement("div");
const flush = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const nav = () => JSON.parse(root.querySelector("output")?.textContent ?? "null");
const start = async (params: { section?: string } & Record<string, unknown>) => { await act(() => render(h(app.App, { initialSection: params.section, initialParams: params }), root)); await flush(); };
const again = async (params: unknown) => { await act(() => { for (const fn of w.commands) fn({ name: "view.params", args: { params } }); }); await flush(); };
const sheet = () => document.querySelector('[role="dialog"]')?.getAttribute("aria-label") ?? null;

let app: typeof import("./app");
beforeAll(async () => { app = await import("./app"); await import("./sections/People"); await import("./sections/Projects"); }, 60_000);
beforeEach(() => {
  document.body.append(root);
  w.role = "member"; w.openBoard.mockReset();
  w.dir = [{ userId: "u1", name: "Lena", email: "lena@acme.test", role: "member", teams: [] }, { userId: "u2", name: "Sam", email: "sam@acme.test", role: "member", teams: [] }];
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("opens a person's sheet, and another's when the Portal is already open", async () => {
  await start({ section: "people", person: "u1" });
  expect(sheet()).toBe("Lena");
  await again({ section: "people", person: "u2" });
  expect(sheet()).toBe("Sam");
});

it("says so when that person has left, and opens no sheet for a guest", async () => {
  await start({ section: "people", person: "u9" });
  expect(sheet()).toBeNull();
  expect(document.body.textContent).toContain("That person is not in the organisation any more.");
  act(() => render(null, root));
  w.role = "guest";
  await start({ section: "people", person: "u1" });
  expect(root.textContent).toContain("Lena");
  expect(sheet()).toBeNull();
});

it("opens the form for a task with the person's sheet, once, also when the sheet is there already", async () => {
  const form = () => [...document.querySelectorAll(".mini-dialog")].map((d) => d.getAttribute("aria-label"));
  await start({ section: "people", person: "u1", give: String(Date.now()) });
  expect(sheet()).toBe("Lena");
  expect(form()).toEqual(["Give Lena a task"]);
  await act(() => { [...document.querySelectorAll(".mini-dialog button")].find((b) => ["Cancel", "Close"].includes(b.textContent ?? ""))?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await flush();
  expect(form()).toEqual([]);
  await new Promise((r) => setTimeout(r, 2));
  await again({ section: "people", person: "u1", give: String(Date.now()) });
  expect(form()).toEqual(["Give Lena a task"]);
  // A pane that starts again long after only opens the person.
  act(() => render(null, root));
  await start({ section: "people", person: "u1", give: "1700000000000" });
  expect(sheet()).toBe("Lena");
  expect(form()).toEqual([]);
});

it("asks the Projects page for a check-in or a workspace", async () => {
  await start({ section: "projects", project: "p1", checkin: String(Date.now()) });
  expect(nav()).toMatchObject({ section: "projects", params: { project: "p1", checkin: "1" } });
  await again({ section: "projects", workspace: "ws2" });
  expect(nav()).toMatchObject({ section: "projects", params: { openWorkspace: "ws2" } });
  expect(nav().params.project).toBeUndefined();
  expect(w.openBoard).not.toHaveBeenCalled();
});

it("starts a new message to one person", async () => {
  await start({ section: "messages", to: "lena@acme.test", at: String(Date.now()) });
  expect(nav()).toMatchObject({ section: "messages", params: { to: "lena@acme.test" } });
});

it("goes on to the project's board once, in its own workspace, and leaves the project open here", async () => {
  await start({ section: "projects", project: "p1", board: String(Date.now()) });
  expect(w.openBoard).toHaveBeenCalledTimes(1);
  expect(w.openBoard.mock.calls[0]?.[1]).toEqual({ workspaceId: "ws2", projectId: "p1" });
  expect(nav().params).toMatchObject({ project: "p1" });
  expect(nav().params.board).toBeUndefined();
  await again({ section: "projects", project: "p1", board: String(Date.now()) });
  expect(w.openBoard).toHaveBeenCalledTimes(2);
  // A project outside this person's tree, and a pane started again long after, open no board.
  await again({ section: "projects", project: "p9", board: String(Date.now()) });
  await again({ section: "projects", project: "p1", board: "1700000000000" });
  expect(w.openBoard).toHaveBeenCalledTimes(2);
});

it("asks the Members page for its invite dialog, with the workspace it was asked from, and not from a pane started again later", async () => {
  w.role = "admin";
  await start({ section: "members", workspace: "ws2", invite: String(Date.now()) });
  expect(nav()).toMatchObject({ section: "members", params: { invite: "1", inviteTo: "ws2" } });
  await again({ section: "people", person: "u1" });
  await again({ section: "members", invite: String(Date.now()) });
  expect(nav()).toMatchObject({ section: "members", params: { invite: "1" } });
  act(() => render(null, root));
  await start({ section: "members", workspace: "ws2", invite: "1700000000000" });
  expect(nav()?.params?.invite).toBeUndefined();
});
