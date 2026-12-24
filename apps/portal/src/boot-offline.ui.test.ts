// @vitest-environment happy-dom
// The Portal app started without a connection: it opens as the person it opened as last, says that it is offline, and reads
// everything again when the portal answers. A sign-in that ended takes what was kept with it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetTold } from "./keptHere";
import { useBoot, type Boot } from "./session";
import { subscribeLive } from "./live";
import { UnderOfflineLine, lookAgain } from "./reach";
import { Async, ErrorState } from "./kitx";

const world = vi.hoisted(() => ({ kv: new Map<string, unknown>(), status: "online", fails: "" as "" | "cut" | "ended", asked: 0, name: "Amy" }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  me: async () => {
    world.asked++;
    if (world.fails === "cut") throw Object.assign(new Error("Connection refused (os error 61)"), { code: "upstream_error", status: 502 });
    if (world.fails === "ended") throw Object.assign(new Error("Sign in again"), { code: "unauthenticated", status: 401 });
    return { user: { id: "amy", name: world.name, email: "amy@acme.test" }, orgs: [{ id: "org1", name: "Acme", role: "member", workspaces: [] }] };
  },
  org: async () => ({}), members: async () => [],
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  hostStatus: async () => ({ portals: [{ id: "acct", url: "https://portal.acme.test", status: world.status }] }),
  mini: {
    context: { workspace: "w1" }, on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, visible: true, ui: { island() {} },
    kv: { get: async (k: string) => world.kv.get(k), set: async (k: string, v: unknown) => { world.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { world.kv.delete(k); },
      list: async (p = "") => [...world.kv.keys()].filter((k) => k.startsWith(p)) },
  },
}));

const root = document.createElement("div");
let boot: Boot;
const go = () => {}, home = { section: "home" as const, params: {} };
const Probe = () => { boot = useBoot("acct", undefined, home, go).boot; return null; };
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 1)); }); };
const start = async () => { act(() => render(null, root)); await act(async () => { render(h(Probe, {}), root); }); await settle(); };
const session = () => { if (boot.state !== "ready") throw new Error(`boot is ${boot.state}`); return boot.session; };
beforeEach(() => { Object.assign(world, { kv: new Map(), status: "online", fails: "", asked: 0, name: "Amy" }); forgetTold(); });
afterEach(() => act(() => render(null, root)));
const cut = () => { world.fails = "cut"; world.status = "offline"; };

it("opens as the person it opened as last, and reads everything again when the portal answers", async () => {
  await start();
  expect(session().offline).toBe(false);
  cut();
  await start();
  expect(session()).toMatchObject({ offline: true, me: { user: { name: "Amy" } }, org: { name: "Acme" } });
  const live = vi.fn(), off = subscribeLive(live);
  Object.assign(world, { fails: "", status: "online", name: "Amy Lund" });
  await act(async () => lookAgain());
  await settle();
  off();
  expect(session()).toMatchObject({ offline: false, me: { user: { name: "Amy Lund" } } });
  expect(live).toHaveBeenCalledTimes(1);
});

it("says what happened when nobody was ever here", async () => {
  cut();
  await start();
  expect(boot).toMatchObject({ state: "error" });
});

it("takes what was kept away with the sign-in, and with an account that is gone", async () => {
  world.kv.set("kept/old/me", { at: Date.now() }).set("kept/acct/org1/amy/list", { at: Date.now() }).set("unsent/x", 1);
  await start();
  expect([...world.kv.keys()].sort()).toEqual(["kept/acct/me", "kept/acct/org1/amy/list", "unsent/x"]);
  world.fails = "ended";
  await start();
  expect(boot).toMatchObject({ state: "error", signedOut: true });
  expect([...world.kv.keys()]).toEqual(["unsent/x"]);
});

it("says once that there is no connection, not in every part of the page", async () => {
  const cutOff = { code: "upstream_error", message: "Connection refused", status: 502 }, refused = { code: "forbidden", message: "Not yours", status: 403 };
  const res = { loading: false, reload: async () => {}, set: () => {}, captureSet: () => () => {}, loadedAt: 1 };
  const show = async (off: boolean, child: unknown) => { await act(async () => { render(h(UnderOfflineLine.Provider, { value: off, children: child as never }), root); }); return root.textContent ?? ""; };
  const part = (data: string | undefined, error: typeof refused) => h(Async as never, { res: { ...res, data, error }, children: (d: string) => d } as never);
  expect(await show(true, part(undefined, cutOff))).toBe("Not available without a connection.");
  expect(await show(true, part("Read before", cutOff))).toBe("Read before");
  expect(await show(false, part(undefined, cutOff))).toContain("Try again");
  expect(await show(true, part(undefined, refused))).not.toContain("without a connection");
  // A save that failed is never made small.
  expect(await show(true, h(ErrorState, { error: cutOff as never, onRetry: () => {} }))).toContain("Try again");
});
