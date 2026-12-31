// @vitest-environment happy-dom
// Who the person is here, the organisation and the counts follow the portal: a live change is read from it and not from the answers
// Portal still holds, an answer that failed or came late takes nothing away, and one organisation's never stands over another's.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useResource } from "./kitx";
import { clearPortalGetCache } from "./portal";
import { lookAgain } from "./reach";
import { useBoot, type Boot } from "./session";
import { leaveTyped, takeTyped } from "./typedKept";

type Answer = (path: string) => unknown;
const world = vi.hoisted(() => ({ answer: (() => ({})) as Answer, on: new Map<string, (e: unknown) => void>(), back: () => {}, status: "online", poll: () => {} }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  hostStatus: async () => ({ portals: [{ id: "acct", url: "https://portal.acme.test", status: world.status }] }),
  mini: {
    context: { workspace: "w1" }, on: (type: string, f: (e: unknown) => void) => { world.on.set(type, f); return () => { world.on.delete(type); }; },
    onActive: () => () => {}, activeInterval: (f: () => void, ms: number) => { if (ms === 60_000) world.poll = f; return () => {}; }, onResync: (f: () => void) => { world.back = f; return () => {}; }, visible: true, ui: { island() {} },
    portal: { request: async (_account: string, _method: string, path: string) => world.answer(path) },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] },
  },
}));

const root = document.createElement("div");
let boot: Boot;
const go = () => {};
let section: "home" | "projects" = "home";
let again = () => {};
let hint: string | undefined;
const Probe = () => { const b = useBoot("acct", hint, { section, params: {} }, go); boot = b.boot; again = b.reload; return null; };
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 1)); }); };
const start = async () => { await act(async () => { render(h(Probe, {}), root); }); await settle(); };
const session = () => { if (boot.state !== "ready") throw new Error(`boot is ${boot.state}`); return boot.session; };
const changed = async (...scopes: string[]) => {
  await act(async () => { world.on.get("portal.invalidate")!({ account: "acct", orgId: "acct/org1", scopes }); await new Promise((r) => setTimeout(r, 420)); });
  await settle();
};
const refused = () => { throw Object.assign(new Error("The portal is restarting"), { code: "internal", status: 503 }); };

let role = "admin", down = false, waits = 1, signedIn = true, added = true, gone: string[] = [];
const org = (id: string, name: string) => ({ id, name, role, workspaces: [] });
const portal: Answer = (path) => {
  if (!signedIn) throw Object.assign(new Error("Sign in again: your session is missing or expired."), { code: "unauthenticated", status: 401 });
  if (path === "/me") return { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: added ? [org("org1", "Acme"), org("org2", "Birch")].filter((o) => !gone.includes(o.id)) : [] };
  if (down) return refused();
  if (/^\/orgs\/org1(\?|$)/.test(path)) return { org: { id: "org1", name: "Acme", color: "#111111" } };
  if (/^\/orgs\/org2(\?|$)/.test(path)) return { org: { id: "org2", name: "Birch", color: "#222222" } };
  if (/^\/orgs\/org1\/members/.test(path)) return { members: [{ userId: "bo", name: "Bo Berg", email: "bo@acme.test", role: "member", status: "active" }] };
  if (/agent-requests/.test(path)) return { requests: Array.from({ length: waits }, (_, n) => ({ id: `r${n}`, userId: "bo", summary: "Send it", status: "pending" })) };
  if (/overview/.test(path)) return { members: { active: 3 }, invited: 0 };
  return {};
};
beforeEach(() => { role = "admin"; down = false; waits = 1; signedIn = added = true; gone = []; hint = undefined; world.status = "online"; section = "home"; world.answer = portal; world.on.clear(); clearPortalGetCache(); });
afterEach(() => { act(() => render(null, root)); });

it("a role that was changed while the page is open counts at once", async () => {
  await start();
  expect(session().isAdmin).toBe(true);
  role = "member";
  await changed("members", "tree");
  expect(session()).toMatchObject({ role: "member", isAdmin: false, seesAdmin: false });
});

it.each([undefined, "org1"])("somebody taken out of the organisation on show is told so in the one that is shown next (opened for: %s)", async (opened) => {
  hint = opened;
  section = "projects";
  await start();
  expect([session().org.name, session().left]).toEqual(["Acme", undefined]);
  gone = ["org1"];
  await changed("tree");
  expect([session().org.name, session().left?.name, session().nav]).toEqual(["Birch", "Acme", { section: "home", params: {} }]);
  // Seen once, it does not come back with the next change.
  await act(async () => session().left!.seen());
  await act(async () => { world.on.get("portal.invalidate")!({ account: "acct", orgId: "acct/org2", scopes: ["tree"] }); await new Promise((r) => setTimeout(r, 420)); });
  await settle();
  expect([session().org.name, session().left]).toEqual(["Birch", undefined]);
});

it("a page opened for an organisation that is not in the list says so, unless it was only new", async () => {
  hint = "org1";
  gone = ["org1"];
  await start();
  expect([session().org.name, session().left && "name" in session().left!]).toEqual(["Birch", false]);
  act(() => render(null, root));
  clearPortalGetCache();
  let reads = 0;
  world.answer = (path) => { if (path === "/me" && ++reads > 1) gone = []; return portal(path); };
  await start();
  expect([session().org.name, session().left]).toEqual(["Acme", undefined]);
});

it("names and the organisation stay when they cannot be read again", async () => {
  section = "projects";
  await start();
  expect(session().nameOf("bo")).toBe("Bo Berg");
  expect(session().orgInfo?.color).toBe("#111111");
  down = true;
  await changed("members", "tree");
  expect(session().nameOf("bo")).toBe("Bo Berg");
  expect(session().orgInfo?.color).toBe("#111111");
});

it("a late answer about the organisation that was left does not stand over the one that is open", async () => {
  let late: ((v: unknown) => void) | undefined, counts: ((v: unknown) => void)[] = [];
  world.answer = (path) => (/^\/orgs\/org1(\?|$)/.test(path) ? new Promise((r) => { late = r; })
    : /^\/orgs\/org1\/overview/.test(path) ? new Promise((r) => { counts.push(r); }) : /^\/orgs\/org2\/overview/.test(path) ? { members: { active: 7 }, invited: 0 } : portal(path));
  await start();
  await act(async () => session().switchOrg("org2"));
  await settle();
  await act(async () => { late!({ org: { id: "org1", name: "Acme", color: "#111111" } }); for (const w of counts) w({ members: { active: 3 }, invited: 0 }); });
  await settle();
  expect(session().org.name).toBe("Birch");
  expect(session().orgInfo?.color).toBe("#222222");
  expect(session().badges.members).toBe(7);
});

it("reads again what changed while this computer slept", async () => {
  await start();
  role = "member";
  await act(async () => { world.back(); await new Promise((r) => setTimeout(r, 420)); });
  await settle();
  expect(session().role).toBe("member");
});

it("the count of what waits is the portal's each time it is looked at, not the one before", async () => {
  await start();
  expect(session().badges.approvals).toBe(1);
  waits = 3;
  await act(async () => world.poll());
  await settle();
  expect(session().badges.approvals).toBe(3);
});

it("a part of the page that could not be read without a connection is read when it is back", async () => {
  let got: { data?: string; error: unknown } | undefined;
  const Part = () => { got = useResource(async () => { if (world.status === "offline") throw Object.assign(new Error("Connection refused"), { code: "upstream_error", status: 502 }); return "read"; }, [], false, ["tasks"]); return null; };
  await start();
  world.status = "offline";
  await act(async () => { render(h("div", {}, h(Probe, {}), h(Part, {})), root); });
  await settle();
  expect(got).toMatchObject({ data: undefined, error: { code: "upstream_error" } });
  world.status = "online";
  await act(async () => lookAgain());
  await settle();
  expect(got).toMatchObject({ data: "read", error: null });
});

it("Try again after the sign-in ended asks the portal, and does not open the app from before", async () => {
  await start();
  signedIn = false;
  await changed("tree");
  expect(boot).toMatchObject({ state: "error", signedOut: true });
  await act(async () => again());
  await settle();
  expect(boot).toMatchObject({ state: "error", signedOut: true });
  signedIn = true;
  await act(async () => again());
  await settle();
  expect(session().org.name).toBe("Acme");
});

it("a form that goes with the page when the sign-in ends leaves what was typed, and one that is closed does not", async () => {
  await start();
  leaveTyped("acct", "form", "closed by the person");
  expect(takeTyped("form")).toBeUndefined();
  signedIn = false;
  await changed("tree");
  leaveTyped("acct", "form", "half a list");
  leaveTyped("another", "form", "theirs is fine");
  signedIn = true;
  await act(async () => again());
  await settle();
  expect(takeTyped("form")).toBe("half a list");
  leaveTyped("acct", "form", "closed again");
  expect(takeTyped("form")).toBeUndefined();
});

it("Check again finds the organisation an admin added you to a moment ago", async () => {
  added = false;
  await start();
  expect(boot.state).toBe("empty");
  added = true;
  await act(async () => again());
  await settle();
  expect(session().org.name).toBe("Acme");
});
