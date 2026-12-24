// @vitest-environment happy-dom
// A teammate who opens the board shows up in the head's own line: no row of their own that would push the board down.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Ctx } from "../src/core";
import { device, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({ request: vi.fn(), collab: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, call: async () => ({}), ui: { toast() {}, toastError() {}, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({}),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const ANA = { id: "ana", name: "Ana" }, ASHA = { id: "asha", name: "Asha" };
const SHARED: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); });
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

it("keeps the board where it is when a teammate arrives", async () => {
  const net = teamNet();
  h.collab = device(net, teamScope(ANA));
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
      tasks: [], people: [ANA, ASHA].map((p) => ({ ...p, email: `${p.id}@x.test`, role: "member" })), can: { write: true, columns: false },
    };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: ANA };
    return path.includes("/milestones") ? { milestones: [] } : {};
  });
  await act(async () => render(<Board ctx={SHARED} />, root)); await settle();
  const rows = () => [...(root.querySelector(".tb-head")?.children ?? [])].map((e) => e.className);
  const before = rows();
  expect(root.querySelector(".tb-team")).toBeNull();
  const room = await device(net, teamScope(ASHA)).room("board");
  await act(async () => room.setPresence({ selection: [] })); await settle();
  await vi.waitFor(() => expect(root.querySelector('.tb-team [aria-label="Follow teammate"]')).toBeTruthy());
  expect(rows()).toEqual(before);
  expect(root.querySelector(".tb-head-row, .mini-pagehead")?.contains(root.querySelector(".tb-team"))).toBe(true);
  room.close();
});
