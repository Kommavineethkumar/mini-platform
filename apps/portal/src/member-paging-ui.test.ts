// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Members } from "./sections/Members";
import { ConfirmHost } from "./kitx";
import { SessionProvider, useBoot } from "./session";

const state = vi.hoisted(() => ({
  requests: [] as { path: string; method: string; body: unknown }[],
  hold: new Map<string, (value: unknown) => void>(),
  roles: new Map<string, string>(),
  inviteStates: new Map<string, string>(),
}));

vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  const row = (id: string) => ({ userId: id, email: `${id}@example.test`, name: "Same Name", role: state.roles.get(id) ?? "member", status: "active" });
  return {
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
          if (path === "/me") return { user: { id: "owner", name: "Owner" }, orgs: [
            { id: "alpha", name: "Alpha", role: "owner", workspaces: [] },
            { id: "beta", name: "Beta", role: "owner", workspaces: [] },
          ] };
          const u = new URL(path, "https://test.invalid");
          if (u.pathname.endsWith("/members/home-author")) return { member: { ...row("home-author"), name: "Resolved author" } };
          if (method === "GET" && u.pathname.endsWith("/invites")) {
            const org = u.pathname.split("/")[2];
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
});

function need<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const root = document.createElement("div");
const findText = async (text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
const click = (label: string) => act(() => need(button(label), label).click());
const search = (value: string) => act(() => {
  const input = need(root.querySelector<HTMLInputElement>("[placeholder='Search by name or email']"), "search input");
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const ignoreNav = () => {};
function Harness() {
  const { boot } = useBoot("acct", "alpha", { section: "home", params: {} }, ignoreNav);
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
  state.requests.length = 0;
  state.hold.clear();
  state.roles.clear();
  state.inviteStates.clear();
  document.body.append(root);
  act(() => render(h(Harness, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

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
