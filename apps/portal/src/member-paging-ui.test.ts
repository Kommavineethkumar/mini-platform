// @vitest-environment happy-dom
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Members } from "./sections/Members";
import { clearPortalGetCache } from "./portal";
import { ConfirmHost } from "./kitx";
import { SessionProvider, useBoot } from "./session";

const state = vi.hoisted(() => ({
  requests: [] as { path: string; method: string; body: unknown }[],
  hold: new Map<string, (value: unknown) => void>(),
  roles: new Map<string, string>(),
  inviteStates: new Map<string, string>(),
  inviteResponses: new Map<string, () => unknown>(),
  fixture: null as null | { org: string; call(method: string, path: string, body?: unknown): Promise<unknown> },
}));

vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  const row = (id: string) => ({ userId: id, email: `${id}@example.test`, name: "Same Name", role: state.roles.get(id) ?? "member", status: "active" });
  const host = {
    ...real,
    hostStatus: async () => ({ portals: [] }),
    mini: {
      on: () => () => {},
      visible: true,
      onActive: (cb: (active: boolean) => void) => { cb(true); return () => {}; },
      activeInterval: () => () => {},
      ui: { island: () => {} },
      portal: {
        async request(_: string, method: string, path: string, body: unknown) {
          state.requests.push({ path, method, body });
          if (state.fixture) {
            const url = new URL(path, "http://127.0.0.1");
            if (url.pathname.endsWith("/members") && url.searchParams.has("limit")) url.searchParams.set("limit", "1");
            return state.fixture.call(method, url.pathname + url.search, body);
          }
          if (path === "/me") return { user: { id: "owner", name: "Owner" }, orgs: [
            { id: "alpha", name: "Alpha", role: "owner", workspaces: [] },
            { id: "beta", name: "Beta", role: "owner", workspaces: [] },
          ] };
          const u = new URL(path, "https://test.invalid");
          if (u.pathname.endsWith("/members/home-author")) return { member: { ...row("home-author"), name: "Resolved author" } };
          if (method === "GET" && u.pathname.endsWith("/invites")) {
            const org = u.pathname.split("/")[2];
            const reply = state.inviteResponses.get(org);
            if (reply) return reply();
            return { invites: [{ id: `${org}-invite`, email: "guest@example.test", role: "member", state: state.inviteStates.get(org) ?? "pending" }] };
          }
          if (method === "GET" && u.pathname.endsWith("/members")) {
            const q = u.searchParams.get("q") ?? "";
            const org = u.pathname.split("/")[2];
            if (q === "slow" || q === "switch") return new Promise((resolve) => state.hold.set(`${org}:${q}`, resolve));
            if (!u.searchParams.has("limit")) return { members: [row(`${org}-picker`)] };
            if (q === "legacy") return { members: [row("old-server")] };
            if (u.searchParams.has("cursor") && q === "slow-page") return new Promise((resolve) => state.hold.set("slow-page", resolve));
            if (u.searchParams.has("cursor") && q === "broken-page") throw { status: 503, message: "Page temporarily unavailable" };
            if (u.searchParams.has("cursor")) return { members: [row(`${org}-second`)], nextCursor: null };
            return { members: [row(org + (q ? `-${q}` : "-first"))], nextCursor: "first" };
          }
          return {};
        },
      },
    },
  };
  return { ...host, mini: { ...host.mini, request: async (method: string, path: string, body?: unknown) => {
    const [, , , , account, ...route] = path.split("/");
    return host.mini.portal.request(decodeURIComponent(account), method, `/${route.join("/")}`, body);
  } } };
});

function need<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const root = document.createElement("div");
const findText = async (text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
const click = (label: string) => act(() => need(button(label), label).click());
/** A row of an open menu: menus render through a portal into `document.body`. */
const menuRow = (label: string) => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === label);
/** Opens the head's More actions menu and picks a row. */
const pick = async (label: string) => {
  await act(() => need(root.querySelector<HTMLButtonElement>("button[aria-label='More actions']"), "More actions").click());
  await vi.waitFor(() => need(menuRow(label), label));
  await act(() => need(menuRow(label), label).click());
};
const search = (value: string) => act(() => {
  const input = need(root.querySelector<HTMLInputElement>("[placeholder='Search by name or email']"), "search input");
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const ignoreNav = () => {};
function Harness() {
  const { boot } = useBoot("acct", state.fixture?.org ?? "alpha", { section: "home", params: {} }, ignoreNav);
  if (boot.state !== "ready") return null;
  const s = boot.session;
  return h(SessionProvider, { session: s },
    h(ConfirmHost, {}),
    h("button", { onClick: () => s.go("members") }, "Open members"),
    h("button", { onClick: () => { s.switchOrg("beta"); s.go("members"); } }, "Switch org"),
    h("button", { onClick: () => s.go("audit") }, "Open audit"),
    s.nav.section === "home" && h("p", {}, s.nameOf("home-author")),
    s.nav.section === "members" && h(Members, {}),
    s.nav.section === "audit" && h("p", {}, s.people.map((p) => p.email).join(",")));
}
beforeEach(() => {
  clearPortalGetCache();
  state.requests.length = 0;
  state.hold.clear();
  state.roles.clear();
  state.inviteStates.clear();
  state.inviteResponses.clear();
  state.fixture = null;
  document.body.append(root);
  act(() => render(h(Harness, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("shows checking or unconfirmed invitation status until Portal confirms the displayed count", async () => {
  let finish!: (value: unknown) => void;
  state.inviteResponses.set("alpha", () => new Promise(resolve => { finish = resolve; }));
  await findText("Open members");
  await click("Open members");
  await vi.waitFor(() => expect(finish).toBeDefined());
  try {
    await findText("Checking invitations…");
    expect(root.textContent).not.toContain("0 invited");
    expect(root.textContent).not.toContain("No pending invitations shown");
  } finally {
    await act(async () => finish({ invites: [{ id: "fixture-invite", email: "first@example.test", role: "member", state: "pending" }] }));
  }
  await findText("1 pending invitation shown");
  expect(state.requests.filter(r => r.path === "/orgs/alpha/invites")).toHaveLength(1);

  state.inviteResponses.set("beta", () => ({ invites: null }));
  await click("Switch org");
  await findText("Couldn’t check invitations");
  expect(root.textContent).not.toContain("1 pending invitation shown");
  expect(root.textContent).not.toContain("No pending invitations shown");
  expect(root.textContent).not.toContain("0 invited");
  expect(state.requests.filter(r => r.path === "/orgs/beta/invites")).toHaveLength(1);
  expect(state.requests.every(r => r.method === "GET")).toBe(true);
});

it("labels creation and explains pending acceptance without claiming delivery", async () => {
  const now = Date.now();
  const date = () => ({ id: "first", email: "first@example.test", role: "member",
    createdAt: now - 90_000, expiresAt: now + 86_400_000 });
  const advice = "This list doesn’t show whether you shared the link or code.";
  state.inviteResponses.set("alpha", () => ({ invites: [{ ...date(), state: "pending" }] }));
  await findText("Open members");
  await click("Open members");
  await findText("1 pending invitation shown");
  const invited = () => [...root.querySelectorAll("button")].find(el => (el.textContent ?? "").startsWith("Invited"));
  await act(() => need(invited(), "Invited tab").click());
  await findText("Pending invitations haven’t been accepted.");
  expect(root.textContent).toContain(advice);
  expect(root.textContent).toMatch(/Created .+ · Expires /);
  expect(root.textContent).not.toMatch(/Sent .+ · Expires /);

  state.inviteResponses.set("alpha", () => { throw { status: 503, code: "upstream_error", message: "Fixture status unavailable." }; });
  const refresh = () => act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["members"] } })); });
  await refresh();
  await findText("Fixture status unavailable.");
  expect(root.textContent).not.toContain(advice);

  state.inviteResponses.set("alpha", () => ({ invites: [{ ...date(), state: "accepted", acceptedAt: now }] }));
  await click("Try again");
  await findText("No pending invitations shown");
  expect(root.textContent).toMatch(/Created .+ · Accepted /);
  expect(root.textContent).not.toContain(advice);
  expect(state.requests.filter(r => r.path === "/orgs/alpha/invites")).toHaveLength(3);
  expect(state.requests.every(r => r.method === "GET")).toBe(true);
});

it("separates the invited role from current organisation roles once acceptance is confirmed", async () => {
  const hint = "For current organisation roles, check People.";
  const now = Date.now();
  const invite = { id: "first", email: "first@example.test", role: "member", createdAt: now - 30_000 };
  state.inviteResponses.set("alpha", () => ({ invites: [{ ...invite, state: "pending" }] }));
  await findText("Open members");
  await click("Open members");
  await findText("1 pending invitation shown");
  const invited = () => [...root.querySelectorAll("button")].find(el => (el.textContent ?? "").startsWith("Invited"));
  await act(() => need(invited(), "Invited tab").click());
  await findText("Invited role");
  expect(root.textContent).not.toContain(hint);

  const refresh = () => act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["members"] } })); });
  state.inviteResponses.set("alpha", () => ({ invites: [{ ...invite, state: "accepted", acceptedAt: now, acceptedBy: "fixture-accepted-person" }] }));
  await refresh();
  await findText(hint);
  expect(root.textContent).toContain("Accepted");
  expect(root.textContent).toContain("Invited role");

  state.inviteResponses.set("alpha", () => { throw { status: 503, code: "upstream_error", message: "Fixture status unavailable." }; });
  await refresh();
  await findText("Fixture status unavailable.");
  expect(root.textContent).not.toContain(hint);
  expect(state.requests.filter(r => r.path === "/orgs/alpha/invites")).toHaveLength(3);
  expect(state.requests.some(r => r.path === "/orgs/alpha/members/fixture-accepted-person")).toBe(false);
  expect(state.requests.every(r => r.method === "GET")).toBe(true);
});

it("distinguishes an unavailable invitation list from a recognized empty list after Retry", async () => {
  state.inviteResponses.set("alpha", () => { throw { status: 503, code: "upstream_error", message: "Invitation directory temporarily unavailable" }; });
  await findText("Open members");
  await click("Open members");
  await findText("Couldn’t check invitations");
  expect(root.textContent).not.toContain("No pending invitations shown");
  await click("Invited");
  await findText("Invitation directory temporarily unavailable");
  state.inviteResponses.set("alpha", () => ({ invites: [] }));
  await click("Try again");
  await findText("No pending invitations shown");
  await findText("No invitations");
  expect(state.requests.filter(r => r.path === "/orgs/alpha/invites")).toHaveLength(2);
  expect(state.requests.every(r => r.method === "GET")).toBe(true);
});

it("does not fetch a roster at boot, pages Members, and loads complete options only on a picker view", async () => {
  await findText("Open members");
  await findText("Resolved author");
  expect(state.requests.some(({ path }) => path.endsWith("/members"))).toBe(false);
  click("Open members");
  await findText("alpha-first@example.test");
  click("Next page");
  await findText("alpha-second@example.test");
  expect(root.textContent).not.toContain("alpha-first@example.test");
  const select = need(root.querySelector<HTMLSelectElement>("tbody select"), "role select");
  act(() => { select.value = "developer"; select.dispatchEvent(new Event("change")); });
  // Every role change asks first and says what the new role does (PTL-26).
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("They will use org apps and publish apps and recipes."));
  expect(state.requests.some((r) => r.method === "PATCH")).toBe(false);
  await act(async () => { need([...document.querySelectorAll("button")].find((b) => b.textContent === "Change role"), "Change role").click(); });
  await vi.waitFor(() => expect(state.requests).toContainEqual({ method: "PATCH", path: "/orgs/alpha/members/alpha-second", body: { role: "developer" } }));
  expect(state.requests.filter((r) => r.method === "GET" && r.path.split("?")[0].endsWith("/members")).every(({ path }) => path.includes("limit=50"))).toBe(true);
  click("Open audit");
  await findText("alpha-picker@example.test");
});

it("never displays late results from an old search or org, and accepts an older unpaged server", async () => {
  await findText("Open members");
  click("Open members");
  await findText("alpha-first@example.test");
  search("slow");
  await vi.waitFor(() => expect(state.hold.has("alpha:slow")).toBe(true));
  expect(root.textContent).not.toContain("alpha-first@example.test");
  search("fast");
  await findText("alpha-fast@example.test");
  await act(async () => state.hold.get("alpha:slow")?.({ members: [{ name: "Stale filter" }], nextCursor: null }));
  expect(root.textContent).not.toContain("Stale filter");
  search("legacy");
  await findText("old-server@example.test");
  expect(button("Next page")).toBeUndefined();
  search("switch");
  await vi.waitFor(() => expect(state.hold.has("alpha:switch")).toBe(true));
  click("Switch org");
  await vi.waitFor(() => expect(state.hold.has("beta:switch")).toBe(true));
  await act(async () => state.hold.get("alpha:switch")?.({ members: [{ name: "Stale org" }], nextCursor: null }));
  expect(root.textContent).not.toContain("old-server@example.test");
  expect(root.textContent).not.toContain("Stale org");
  search("beta");
  await findText("beta-beta@example.test");
});

it("can go back to the previous member page while the next page is slow or unavailable", async () => {
  await findText("Open members");
  await click("Open members");
  await findText("alpha-first@example.test");
  await search("slow-page");
  await findText("alpha-slow-page@example.test");
  await click("Next page");
  await vi.waitFor(() => expect(state.hold.has("slow-page")).toBe(true));
  expect(button("Previous page")?.disabled).toBe(false);
  expect(button("Next page")?.disabled).toBe(true);
  await click("Previous page");
  await findText("alpha-slow-page@example.test");
  const finish = state.hold.get("slow-page");
  if (!finish) throw new Error("Next page was not requested");
  await act(async () => finish({ members: [{ name: "Late next page" }], nextCursor: null }));
  expect(root.textContent).not.toContain("Late next page");

  await search("broken-page");
  await findText("alpha-broken-page@example.test");
  await click("Next page");
  await findText("Page temporarily unavailable");
  expect(button("Previous page")?.disabled).toBe(false);
  await click("Previous page");
  await findText("alpha-broken-page@example.test");
});

it("dismisses a member removal when the organization changes, and requires a fresh review", async () => {
  await findText("Open members");
  await click("Open members");
  await findText("alpha-first@example.test");
  const remove = () => need(root.querySelector<HTMLButtonElement>('button[aria-label="Remove Same Name"]'), "remove member button");
  const confirm = () => [...document.querySelectorAll("button")].find(el => el.textContent === "Remove now");
  await act(() => remove().click());
  await vi.waitFor(() => expect(confirm()).toBeDefined());
  const old = confirm()!;
  await click("Switch org");
  await findText("beta-first@example.test");
  await act(async () => { old.click(); });
  expect(confirm()).toBeUndefined();
  expect(state.requests.filter(r => r.method === "DELETE")).toEqual([]);

  await act(() => remove().click());
  await vi.waitFor(() => expect(confirm()).toBeDefined());
  await act(async () => { const fresh = confirm()!; fresh.click(); fresh.click(); });
  await vi.waitFor(() => expect(state.requests.filter(r => r.method === "DELETE")).toEqual([
    { path: "/orgs/beta/members/beta-first", method: "DELETE", body: undefined },
  ]));
});

it.each(["role refresh", "leaving Members"])("does not submit a removal after %s", async (transition) => {
  await findText("Open members");
  await click("Open members");
  await findText("alpha-first@example.test");
  const remove = need(root.querySelector<HTMLButtonElement>('button[aria-label="Remove Same Name"]'), "remove");
  const confirm = () => [...document.querySelectorAll("button")].find(el => el.textContent === "Remove now");
  await act(() => remove.click());
  await vi.waitFor(() => expect(confirm()).toBeDefined());
  const old = confirm()!;
  if (transition === "role refresh") {
    state.roles.set("alpha-first", "developer");
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: ["members"] })); });
    await vi.waitFor(() => expect(root.querySelector<HTMLSelectElement>("tbody select")?.value).toBe("developer"));
  } else {
    await click("Open audit");
    await findText("alpha-picker@example.test");
  }
  await act(async () => { old.click(); });
  expect(confirm()).toBeUndefined();
  expect(state.requests.filter(r => r.method === "DELETE")).toEqual([]);
});

it("does not re-review a revoked invitation from a stale member list", async () => {
  await findText("Open members");
  await click("Open members");
  const invited = () => [...root.querySelectorAll("button")].find(el => (el.textContent ?? "").startsWith("Invited"));
  await vi.waitFor(() => expect(invited()).toBeDefined());
  await act(() => need(invited(), "Invited tab").click());
  await findText("guest@example.test");
  await click("Revoke");
  await click("Revoke invite");
  const writes = () => state.requests.filter(r => r.method === "DELETE");
  await vi.waitFor(() => expect(writes()).toHaveLength(1));
  // The fixture keeps reporting the old pending invitation during the list refresh.
  await findText("guest@example.test");
  await act(() => button("Revoke")?.click());
  expect(button("Revoke invite")).toBeUndefined();
  expect(writes().map(r => r.path)).toEqual(["/orgs/alpha/invites/alpha-invite"]);
});

it.each(["switch org", "invite accepted"])("discards an invitation revocation review after %s", async (transition) => {
  await findText("Open members");
  await click("Open members");
  const openInvites = async () => {
    const tab = () => [...root.querySelectorAll("button")].find(el => (el.textContent ?? "").startsWith("Invited"));
    await vi.waitFor(() => expect(tab()).toBeDefined());
    await act(() => tab()!.click());
    await findText("guest@example.test");
  };
  const confirm = () => [...document.querySelectorAll("button")].find(el => el.textContent === "Revoke invite");
  await openInvites();
  await click("Revoke");
  await vi.waitFor(() => expect(confirm()).toBeDefined());
  const old = confirm()!;
  if (transition === "switch org") {
    await click("Switch org");
    await vi.waitFor(() => expect(state.requests.some(r => r.path === "/orgs/beta/invites")).toBe(true));
    await openInvites();
  } else {
    state.inviteStates.set("alpha", "accepted");
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: ["members"] })); });
    await vi.waitFor(() => expect(button("Revoke")).toBeUndefined());
  }
  await act(async () => { old.click(); });
  expect(confirm()).toBeUndefined();
  expect(state.requests.filter(r => r.method === "DELETE")).toEqual([]);
  if (transition === "switch org") {
    await click("Revoke");
    await vi.waitFor(() => expect(confirm()).toBeDefined());
    await act(async () => { const fresh = confirm()!; fresh.click(); fresh.click(); });
    expect(state.requests.filter(r => r.method === "DELETE").map(r => r.path)).toEqual(["/orgs/beta/invites/beta-invite"]);
  }
});

it("dismisses the Owner role confirmation on page change and requires a new review", async () => {
  await findText("Open members");
  await click("Open members");
  await findText("alpha-first@example.test");
  const pickOwner = () => act(() => {
    const select = need(root.querySelector<HTMLSelectElement>("tbody select"), "role selector");
    select.value = "owner";
    select.dispatchEvent(new Event("change"));
  });
  const confirm = () => [...document.querySelectorAll("button")].find(el => el.textContent === "Change role");
  await pickOwner();
  await vi.waitFor(() => expect(confirm()).toBeDefined());
  const old = confirm()!;
  await click("Next page");
  await findText("alpha-second@example.test");
  await act(async () => { old.click(); });
  expect(confirm()).toBeUndefined();
  expect(state.requests.filter(r => r.method === "PATCH")).toEqual([]);
  await pickOwner();
  await vi.waitFor(() => expect(confirm()).toBeDefined());
  await act(async () => { const fresh = confirm()!; fresh.click(); fresh.click(); });
  expect(state.requests.filter(r => r.method === "PATCH")).toEqual([
    { path: "/orgs/alpha/members/alpha-second", method: "PATCH", body: { role: "owner" } },
  ]);
});

it("puts the same-name member's email in the role control and confirmation", async () => {
  await findText("Open members");
  await click("Open members");
  await findText("alpha-first@example.test");
  const select = () => need(root.querySelector<HTMLSelectElement>("tbody select"), "role selector");
  expect(select().getAttribute("aria-label")).toBe("Role for Same Name (alpha-first@example.test)");
  await click("Next page");
  await findText("alpha-second@example.test");
  expect(select().getAttribute("aria-label")).toBe("Role for Same Name (alpha-second@example.test)");
  await act(() => {
    select().value = "owner";
    select().dispatchEvent(new Event("change"));
  });
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("alpha-second@example.test"));
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("alpha-first@example.test");
});

it.skipIf(process.env.MINI_MEMBERS_REAL_PORTAL !== "1")("joins accessible same-name review to the exact stored role on a disposable Portal", async () => {
  const temp = await mkdtemp(join(tmpdir(), "mini-members-ui-"));
  const listener = createServer();
  const listening = once(listener, "listening");
  listener.listen(0, "127.0.0.1");
  await listening;
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("No loopback port");
  const port = address.port;
  await new Promise<void>((done, fail) => listener.close((e) => e ? fail(e) : done()));
  const binary = resolve(process.env.MINI_MEMBERS_BINARY ?? "../../target/debug/mini");
  const child = spawn(binary, ["portal", "--data", join(temp, "data"), "--listen", `127.0.0.1:${port}`], {
    env: { ...process.env, MINI_HOME: join(temp, "home"), MINI_LOG_DIR: join(temp, "logs"), MINI_KEYSTORE: "keyfile" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", b => { output = (output + b).slice(-16000); });
  child.stderr.on("data", b => { output = (output + b).slice(-16000); });
  let startError: Error | undefined;
  child.on("error", e => { startError = e; });
  const closed = new Promise<void>(done => { child.once("close", () => done()); });
  function api<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    return new Promise((done, fail) => {
      const req = request({ host: "127.0.0.1", port, path: `/portal/v1${path}`, method, headers: {
        "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}),
      } }, res => {
        let bytes = "";
        res.setEncoding("utf8");
        res.on("data", b => { bytes += b; });
        res.on("error", fail);
        res.on("end", () => {
          if (res.statusCode === undefined || res.statusCode >= 300) return fail(new Error(`${method} ${path.split("?")[0]}: ${res.statusCode}`));
          try { done(JSON.parse(bytes || "{}")); } catch (e) { fail(e); }
        });
      });
      req.on("error", fail);
      req.setTimeout(6000, () => req.destroy(new Error("Fixture request timed out")));
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  try {
    const code = await vi.waitFor(() => {
      if (startError) throw startError;
      return need(/Setup code:\s*([A-Z0-9-]{20,})/.exec(output)?.[1], "disposable setup code");
    }, { timeout: 10000 });
    const password = randomUUID();
    const owner = await api<{ token: string }>("POST", "/auth/register", { email: "fixture-owner@example.test", name: "Fixture Operator", password, setupCode: code });
    const { org } = await api<{ org: { id: string } }>("POST", "/orgs", { name: "Fixture Organization", slug: "fixture-members-roles" }, owner.token);
    const membersPath = `/orgs/${org.id}/members`;
    const add = async (email: string) => {
      const invite = await api<{ token: string }>("POST", `/orgs/${org.id}/invites`, { email, role: "member" }, owner.token);
      const reg = await api<{ user: { id: string } }>("POST", "/auth/register", { email, name: "Same Name", password, inviteToken: invite.token });
      return { id: reg.user.id, email };
    };
    const first = await add("a-fixture@example.test");
    const second = await add("b-fixture@example.test");
    const roster = () => api<{ members: { userId: string; role: string }[] }>("GET", membersPath, undefined, owner.token);
    const rolesForFixtures = async () => {
      const { members } = await roster();
      return [first, second].map(person => members.find(m => m.userId === person.id)?.role);
    };

    await act(async () => { render(null, root); });
    state.fixture = { org: org.id, call: (method, path, body) => api(method, path, body, owner.token) };
    state.requests.length = 0;
    await act(async () => { render(h(Harness, {}), root); });
    await findText("Open members");
    await click("Open members");
    await search("Same Name");
    const selector = (email: string) => root.querySelector<HTMLSelectElement>(`[aria-label="Role for Same Name (${email})"]`);
    const roleToOwner = (email: string) => act(() => {
      const select = need(selector(email), "named role selector");
      select.value = "owner";
      select.dispatchEvent(new Event("change"));
    });
    const confirm = () => [...document.querySelectorAll("button")].find(el => el.textContent === "Change role");
    const dialogText = () => document.querySelector('[role="dialog"]')?.textContent;
    const waits = { timeout: 10000 };
    await vi.waitFor(() => expect(selector(first.email)).not.toBeNull(), waits);
    await roleToOwner(first.email);
    await vi.waitFor(() => expect(dialogText()).toContain(first.email), waits);
    const old = need(confirm(), "first confirmation");
    await click("Next page");
    await vi.waitFor(() => expect(selector(second.email)).not.toBeNull(), waits);
    await act(async () => { old.click(); });
    expect(state.requests.filter(r => r.method === "PATCH")).toEqual([]);
    expect(await rolesForFixtures()).toEqual(["member", "member"]);

    await roleToOwner(second.email);
    await vi.waitFor(() => expect(dialogText()).toContain(second.email), waits);
    expect(dialogText()).not.toContain(first.email);
    await act(async () => { const fresh = need(confirm(), "second confirmation"); fresh.click(); fresh.click(); });
    await vi.waitFor(async () => expect(await rolesForFixtures()).toEqual(["member", "owner"]), waits);
    expect(state.requests.filter(r => r.method === "PATCH")).toEqual([
      { method: "PATCH", path: `${membersPath}/${second.id}`, body: { role: "owner" } },
    ]);

    // A stale removal review also leaves both memberships untouched on the real server.
    await vi.waitFor(() => expect(button("Previous page")?.disabled).toBe(false), waits);
    await click("Previous page");
    await vi.waitFor(() => expect(selector(first.email)).not.toBeNull(), waits);
    const remove = () => need(root.querySelector<HTMLButtonElement>('button[aria-label="Remove Same Name"]'), "remove member button");
    const removeNow = () => [...document.querySelectorAll("button")].find(el => el.textContent === "Remove now");
    await act(() => remove().click());
    await vi.waitFor(() => expect(dialogText()).toContain(first.email), waits);
    const staleRemove = need(removeNow(), "old removal confirmation");
    await click("Next page");
    await vi.waitFor(() => expect(selector(second.email)).not.toBeNull(), waits);
    await act(async () => { staleRemove.click(); });
    expect(state.requests.filter(r => r.method === "DELETE")).toEqual([]);
    expect(await rolesForFixtures()).toEqual(["member", "owner"]);

    // Real acceptance occurs after the admin opens the revoke dialog. The test
    // adapter delivers the membership invalidation that normally comes from Host.
    const invitePath = `/orgs/${org.id}/invites`;
    const email = "new-fixture@example.test";
    const invite = await api<{ token: string; invite?: { id: string } }>("POST", invitePath, { email, role: "member" }, owner.token);
    const flushMembers = () => act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: ["members"] })); });
    await flushMembers();
    const invited = () => [...root.querySelectorAll("button")].find(el => (el.textContent ?? "").startsWith("Invited"));
    await act(() => need(invited(), "Invited tab").click());
    await findText(email);
    await click("Revoke");
    await vi.waitFor(() => expect(dialogText()).toContain(email), waits);
    const staleRevoke = need([...document.querySelectorAll("button")].find(el => el.textContent === "Revoke invite"), "revoke confirmation");
    const joined = await api<{ user: { id: string } }>("POST", "/auth/register", { email, name: "New Fixture", password, inviteToken: invite.token });
    await flushMembers();
    await vi.waitFor(() => expect(button("Revoke")).toBeUndefined(), waits);
    await act(async () => { staleRevoke.click(); });
    expect(state.requests.filter(r => r.method === "DELETE")).toEqual([]);
    const { invites } = await api<{ invites: { email: string; acceptedAt?: number; revokedAt?: number | null }[] }>("GET", invitePath, undefined, owner.token);
    const accepted = need(invites.find(row => row.email === email), "accepted fixture invitation");
    expect(accepted.acceptedAt).toEqual(expect.any(Number));
    expect(accepted.revokedAt ?? null).toBeNull();
    expect((await roster()).members.find(row => row.userId === joined.user.id)?.role).toBe("member");
  } finally {
    await act(async () => { render(null, root); });
    state.fixture = null;
    child.kill();
    await closed;
    await rm(temp, { recursive: true, force: true });
  }
}, 60000);

it("does not repeat old No invitations after a refresh fails", async () => {
  state.inviteResponses.set("alpha", () => ({ invites: [] }));
  await findText("Open members");
  await click("Open members");
  await findText("No pending invitations shown");
  await click("Invited");
  await findText("No invitations");
  state.inviteResponses.set("alpha", () => { throw { status: 503, code: "upstream_error", message: "Fixture invitations refresh unavailable" }; });
  await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["members"] } })); });
  await findText("Fixture invitations refresh unavailable");
  expect(root.textContent).not.toContain("No invitations");
  state.inviteResponses.set("alpha", () => ({ invites: [] }));
  await click("Try again");
  await findText("No invitations");
  expect(state.requests.filter(r => r.path === "/orgs/alpha/invites")).toHaveLength(3);
  expect(state.requests.every(r => r.method === "GET")).toBe(true);
});

it("keeps every Members control and fact reachable after the simpler layout", async () => {
  await findText("Open members");
  await click("Open members");
  await findText("alpha-first@example.test");
  // One primary action, two views, search and the role filter labelled plainly; the rest is one menu away.
  expect(button("Invite")).toBeDefined();
  const views = () => [...root.querySelectorAll('[role="tablist"][aria-label^="Members"] [role="tab"]')].map((t) => t.textContent?.replace(/\s*\d+$/, "").trim());
  expect(views()).toEqual(["Members", "Invited"]);
  expect(root.querySelector("[placeholder='Search by name or email']")).not.toBeNull();
  expect(root.querySelector("select[aria-label='Role']")).not.toBeNull();
  // What each role can do: a checked row in More actions that shows the list.
  await pick("What each role can do");
  expect(root.querySelector("dl[aria-label='What each role can do']")).not.toBeNull();
  await vi.waitFor(() => expect(menuRow("What each role can do")).toBeUndefined());
  await act(() => need(root.querySelector<HTMLButtonElement>("button[aria-label='More actions']"), "More actions").click());
  await vi.waitFor(() => expect(menuRow("What each role can do")?.getAttribute("aria-current")).toBe("true"));
  await act(() => need(menuRow("What each role can do"), "role help row").click());
  expect(root.querySelector("dl[aria-label='What each role can do']")).toBeNull();
  // Removed people: shown as a selected third view while open.
  await pick("Removed people");
  await vi.waitFor(() => expect(views()).toEqual(["Members", "Invited", "Removed"]));
  expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Removed");
  // Access reviews: the same.
  await pick("Access reviews");
  await vi.waitFor(() => expect(views()).toEqual(["Members", "Invited", "Access reviews"]));
  expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Access reviews");
  // Back on Members, the extra view leaves the bar.
  await act(() => need([...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((t) => t.textContent === "Members"), "Members view").click());
  await vi.waitFor(() => expect(views()).toEqual(["Members", "Invited"]));
  await findText("alpha-first@example.test");
  // The table has four columns; the date that had its own column now rides on the person's second line.
  expect([...root.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(["Person", "Role", "Status", ""]);
  await act(() => need([...root.querySelectorAll("button")].find((b) => (b.textContent ?? "").startsWith("Invited")), "Invited tab").click());
  await findText("guest@example.test");
  expect([...root.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(["Email", "Invited role", "Status", "Dates", ""]);
});
