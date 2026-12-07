// @vitest-environment happy-dom
// The badge poll (session) and the topbar island poll (Island) belong to the shell showing this frame. A frame that is
// parked when it mounts keeps no timer: `document.visibilityState` is "visible" in a parked iframe and never flips, so
// only the SDK's shell-aware `activeInterval` / `onActive` can tell. Counts are host reads over 10 minutes of fake time.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({ deliver: (_m: Record<string, unknown>): void => {} }));
const fx = vi.hoisted(() => ({
  me: vi.fn(), overview: vi.fn(), pendingListings: vi.fn(), agentRequests: vi.fn(), island: vi.fn(),
}));
vi.mock("@mini/sdk", async (orig) => {
  const real = await orig<typeof import("@mini/sdk")>();
  const listeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const init = { hostUrl: "http://127.0.0.1:7410", token: "tok_0123456789abcdef", app: { id: "dev.test.portal", version: "0.0.0" },
    view: { id: "main", instance: "i1", slot: "pane", params: {} }, context: { account: "acct", org: "org_1", workspace: "acct/ws_1" }, theme: "dark", settings: {} };
  const own = real.createMini({
    bridge: {
      parent: { postMessage: (m) => { if ((m as { type?: string })?.type === "hello") queueMicrotask(() => { for (const cb of [...listeners]) cb({ mini: 1, type: "init", ...init }, true); }); } },
      isTop: false,
      listen: (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    },
    fetch: async () => new Response("{}"),
    root: null,
    document,
  });
  await own.ready();
  shell.deliver = (m) => { for (const cb of [...listeners]) cb({ mini: 1, ...m }, true); };
  // The host event stream is not under test: `on` for portal events is a no-op, everything else is the real thing.
  const on = (type: string, cb: (v: never) => void) => (type.startsWith("portal.") ? () => {} : own.on(type, cb as never));
  return { ...real, mini: new Proxy(own, { get: (t, k) => (k === "on" ? on : k === "ui" ? { island: fx.island, openView: vi.fn() } : Reflect.get(t, k)) }) };
});
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  setAccount: () => {}, me: fx.me, org: async () => undefined, members: async () => [],
  overview: fx.overview, pendingListings: fx.pendingListings, agentRequests: fx.agentRequests,
}));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), hostStatus: async () => ({}) }));

const { useBoot } = await import("./session");
const { IslandView } = await import("./Island");

const MINUTE = 60_000;
const root = document.createElement("div");
document.body.append(root);
const park = async (shown: boolean) => { await act(async () => { shell.deliver({ type: "visibility", visible: shown }); }); };
const run = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const calls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.length;

const Badges = () => { useBoot("acct", "org_1", { section: "home", params: {} }, () => {}); return null; };

beforeEach(async () => {
  vi.useFakeTimers();
  fx.me.mockResolvedValue({ user: { id: "u1", name: "Uma", email: "u@x.test" }, orgs: [{ id: "org_1", name: "Acme", role: "owner" }] });
  fx.overview.mockResolvedValue({ devicesWaiting: 0, members: 1, invited: 0 });
  fx.pendingListings.mockResolvedValue([]);
  fx.agentRequests.mockResolvedValue([]);
  await park(true);
});
afterEach(() => { render(null, root); vi.clearAllMocks(); vi.useRealTimers(); });

it("the badge poll keeps no timer in a frame that is parked when it mounts, and reads once when it is shown", async () => {
  await park(false);
  await act(async () => { render(h(Badges, {}), root); });
  await run(0);
  const atMount = calls(fx.overview);
  expect(atMount).toBe(1); // the one read on mount
  await run(10 * MINUTE);
  expect(calls(fx.overview) - atMount).toBe(0);
  await park(true);
  await run(0);
  expect(calls(fx.overview) - atMount).toBe(1); // shown again: one read, then the 60 s cadence
  await run(5 * MINUTE);
  expect(calls(fx.overview) - atMount).toBe(6);
});

it("the badge poll still runs every 60 s while the frame is shown, and stops when it is parked", async () => {
  await act(async () => { render(h(Badges, {}), root); });
  await run(0);
  const atMount = calls(fx.overview);
  await run(10 * MINUTE);
  expect(calls(fx.overview) - atMount).toBe(10);
  await park(false);
  await run(10 * MINUTE);
  expect(calls(fx.overview) - atMount).toBe(10);
});

it("the island poll keeps no timer in a frame that is parked when it mounts, and reads once when it is shown", async () => {
  await park(false);
  await act(async () => { render(h(IslandView, {}), root); });
  await run(0);
  const atMount = calls(fx.me);
  expect(atMount).toBe(1);
  await run(10 * MINUTE);
  expect(calls(fx.me) - atMount).toBe(0);
  await park(true);
  await run(0);
  expect(calls(fx.me) - atMount).toBe(1);
  await run(5 * MINUTE);
  expect(calls(fx.me) - atMount).toBe(6);
});

it("the island poll still runs every 60 s while the frame is shown", async () => {
  await act(async () => { render(h(IslandView, {}), root); });
  await run(0);
  const atMount = calls(fx.me);
  await run(10 * MINUTE);
  expect(calls(fx.me) - atMount).toBe(10);
});
