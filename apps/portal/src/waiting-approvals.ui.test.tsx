// @vitest-environment happy-dom
// One number for what waits: the nav's Approvals badge, the Admin row, Home's row, the topbar and the Approvals page read it from one place.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ island: vi.fn(), devices: vi.fn(), failJoint: false }));
const now = 1_700_000_000_000;
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  setAccount: () => {}, org: async () => undefined, members: async () => [],
  me: async () => ({ user: { id: "me", name: "Me" }, orgs: [{ id: "acme", name: "Acme", role: "admin" }] }),
  overview: async () => ({ devicesWaiting: 9, members: 3, invited: 0 }),
  agentRequests: async () => [1, 2, 3].map((n) => ({ id: `a${n}`, userId: "u1", user: { id: "u1", name: "Mina" }, summary: `Send invoice ${n}`, status: "pending", createdAt: now + n })),
  pendingListings: async () => [], devices: fx.devices,
  jointRuns: async () => { if (fx.failJoint) throw new Error("no such route"); return []; },
  projectAccessToDecide: async () => [{ id: "p1", projectId: "p", projectName: "Launch", requester: "Kofi", requesterId: "u2", createdAt: now - 10 }],
}));
vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  return { ...real, hostStatus: async () => ({}), mini: { on: () => () => {}, visible: true, onActive: (cb: (a: boolean) => void) => { cb(true); return () => {}; }, activeInterval: () => () => {}, ui: { island: fx.island } } };
});

const { useBoot } = await import("./session");
const { readWaiting, waitingTotal } = await import("./waitingApprovals");

const root = document.createElement("div");
beforeEach(() => { document.body.append(root); fx.failJoint = false; fx.devices.mockReset().mockResolvedValue([{ id: "d1", userId: "u3", ownerName: "Ada", name: "MacBook", status: "pending", createdAt: now - 5 }, { id: "d2", status: "approved" }]); });
afterEach(() => { act(() => render(null, root)); root.remove(); fx.island.mockClear(); });

it("the badge and the topbar count every kind that waits, as the Approvals page does", async () => {
  let badges: unknown;
  const Boot = () => { const { boot } = useBoot("acct", "acme", { section: "home", params: {} }, () => {}); if (boot.state === "ready") badges = boot.session.badges; return null; };
  act(() => render(<Boot />, root));
  await vi.waitFor(() => expect(badges).toMatchObject({ approvals: 5, devices: 1, catalog: 0, members: 3 }));
  expect(fx.island).toHaveBeenLastCalledWith("admin", "5 approvals");
});

it("leaves out a kind that cannot be read and names it, and never reads devices for someone who cannot decide on them", async () => {
  fx.failJoint = true;
  const w = await readWaiting("acme", "acct", "approver");
  expect(waitingTotal(w)).toBe(4);
  expect(w.failed).toEqual(["joint"]);
  expect(fx.devices).not.toHaveBeenCalled();
});
