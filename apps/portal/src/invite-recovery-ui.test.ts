// @vitest-environment happy-dom
import { request as httpRequest } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { PortalError } from "./host";
import type { Kv } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount } from "./portal";
import { InviteDialog } from "./sections/Members";
import { InviteChecks } from "./InviteChecks";
import { signedInAgain, signInEnded } from "./typedKept";
import manifest from "../manifest.json";
import type { InviteInput } from "./portal";

const fx = vi.hoisted(() => ({ request: vi.fn(), account: "issuer-account", user: "issuer", org: "org", workspace: "ws",
  workspaces: [] as { id: string; name: string; projects: { id: string; name: string }[] }[],
  saved: new Map<string, unknown>(), device: {} as { kv?: Pick<Kv, "get" | "compareExchange">; key?: string; } }));
vi.mock("./session", () => ({ useSession: () => ({
  account: fx.account, me: { user: { id: fx.user } }, org: { id: fx.org, name: "Team", workspaces: fx.workspaces }, portalHost: "portal.example.test:8443", portalOrigin: "https://portal.example.test:8443",
}) }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: {
  portal: { request: fx.request }, ui: {}, on: () => () => {},
  get context() { return { account: fx.account, org: fx.org, workspace: `${fx.account}/${fx.workspace}` }; },
  kv: {
    get: async (k: string, ws?: string) => fx.device.kv ? fx.device.kv.get(k, ws) : structuredClone(fx.saved.get(k)),
    compareExchange: async (k: string, old: unknown, next: unknown, ws?: string) => {
      fx.device.key = k;
      if (fx.device.kv) return fx.device.kv.compareExchange?.(k, old, next, ws);
      if (JSON.stringify(fx.saved.get(k)) !== JSON.stringify(old)) return false;
      if (next === undefined) fx.saved.delete(k); else fx.saved.set(k, structuredClone(next));
      return true;
    },
  },
} }));

const root = document.createElement("div");
const el = () => h(InviteDialog, { onClose: () => {}, onSent: () => {} });
const path = () => `/orgs/${fx.org}/invites`;
const me = () => ({ user: { id: fx.user }, orgs: [{ id: fx.org, role: "owner" }] });
const posts = () => fx.request.mock.calls.filter((c) => c[1] === "POST");
beforeEach(() => {
  fx.account = "issuer-account"; fx.user = "issuer"; fx.org = "org"; fx.workspace = "ws";
  setAccount(fx.account);
  clearPortalGetCache();
  fx.request.mockReset();
  fx.saved.clear();
  fx.workspaces = [];
  fx.device = {};
  document.body.append(root);
});
afterEach(() => { render(null, root); setAccount(""); root.remove(); });
type FixtureReply = { token: string; membership: { role: string }; workspaces: { id: string }[]; invites: { email: string; status: string }[] };
function need<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const text = (value: string) => vi.waitFor(() => expect(root.textContent).toContain(value));
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const click = async (label: string) => {
  const b = button(label);
  expect(b, label).toBeDefined();
  await act(async () => need(b, label).click());
};
const codes = () => [...root.querySelectorAll<HTMLInputElement>('input[aria-label="Invite code"]')].map((x) => x.value);
const fill = async (value: string) => {
  const input = need(root.querySelector<HTMLInputElement>("#invite-emails"), "invite emails input");
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
};
const invite = (id: string, email: string, status = "pending") => ({
  id, status, email, role: "member", orgId: fx.org, workspaceIds: [], projectIds: [], createdBy: { id: fx.user },
});
const fallback = (route: string) => route === "/me" ? me() : { workspaces: [] };

/** A batch on this device with one invitation nobody knows the outcome of, as a lost reply leaves it. */
const leaveUnconfirmed = async () => {
  const answer = fx.request.getMockImplementation();
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") throw new Error("Reply lost");
    return fallback(route);
  });
  await act(() => render(el(), root));
  await fill("earlier@acme.test");
  await click("Create invite");
  await text("Mini could not tell whether this invitation was made.");
  await act(() => render(null, root));
  fx.request.mockClear();
  if (answer) fx.request.mockImplementation(answer);
};

it.each(["composer", "check-only"])("shows read-only progress when opening a saved invitation batch (%s)", async surface => {
  let finish!: (response: ReturnType<typeof me>) => void;
  const held = new Promise<ReturnType<typeof me>>(resolve => { finish = resolve; });
  let pause = false;
  fx.request.mockImplementation(async (_account: string, _method: string, route: string) =>
    route === "/me" && pause ? held : fallback(route));
  try {
    if (surface === "composer") await leaveUnconfirmed();
    await act(() => render(surface === "composer" ? el() : h(InviteChecks, {}), root));
    const label = "Check earlier invitations";
    await text(label);
    if (surface === "composer") {
      await fill("waiting@acme.test");
      // Another window forgot them meanwhile.
      fx.saved.clear();
      fx.device.key = undefined;
    }
    pause = true;
    const resume = need(button(label), "resume");
    await act(() => { resume.click(); resume.click(); });
    const status = [...root.querySelectorAll('[role="status"]')].find(node => node.textContent === "Looking for earlier invitations…");
    expect(status, "read-only batch lookup has its own progress status").toBeDefined();
    expect(root.textContent).not.toContain("Creating…");
    expect(resume.disabled).toBe(true);
    if (surface === "composer") expect(need(button("Create invite"), "unchanged create action").disabled).toBe(true);
    await act(async () => { finish(me()); await held; });
    await text("There are no earlier invitations to check here.");
    expect(root.textContent).not.toContain("Looking for earlier invitations…");
    expect(resume.disabled).toBe(false);
    if (surface === "composer") expect(need(root.querySelector<HTMLInputElement>("#invite-emails"), "recipient").value).toBe("waiting@acme.test");
    expect(fx.request.mock.calls.filter(([, , route]) => route === "/me")).toHaveLength(surface === "composer" ? 1 : 2);
    expect(fx.request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
    expect(fx.device.key).toBeUndefined();
  } finally { finish(me()); }
});

it("keeps the creating cue for an explicitly requested invitation", async () => {
  let finish!: (response: ReturnType<typeof me>) => void;
  const held = new Promise<ReturnType<typeof me>>(resolve => { finish = resolve; });
  fx.request.mockImplementation(async (_account: string, method: string, route: string) =>
    route === "/me" ? held : method === "POST" ? { invite: invite("first", "new@acme.test") } : fallback(route));
  try {
    await act(() => render(el(), root));
    await fill("new@acme.test");
    await act(() => need(button("Create invite"), "create").click());
    expect(need(button("Creating…"), "explicit create in progress").disabled).toBe(true);
    expect(root.textContent).not.toContain("Looking for earlier invitations…");
    expect(posts()).toHaveLength(0);
    await act(async () => { finish(me()); await held; });
    await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')?.textContent).toMatch(/invitations? ready/i));
    expect(posts()).toHaveLength(1);
  } finally { finish(me()); }
});

it.each(["single address", "composing"])("leaves native recipient paste alone for a %s", async mode => {
  fx.request.mockImplementation(async (_account: string, _method: string, route: string) => fallback(route));
  await act(() => render(el(), root));
  await fill("old@acme.test");
  const input = need(root.querySelector<HTMLInputElement>("#invite-emails"), "recipient");
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: () => mode === "composing" ? "one@acme.test,two@acme.test" : "one@acme.test" } });
  await act(() => {
    input.setSelectionRange(0, input.value.length);
    if (mode === "composing") input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.dispatchEvent(event);
  });
  expect(event.defaultPrevented).toBe(false);
  expect(root.querySelector("[aria-label^='Remove ']")).toBeNull();
  expect(posts()).toHaveLength(0);
});

it.each([
  { mode: "whole selection", draft: "old@acme.test", start: 0, end: 13, paste: "one@acme.test,two@acme.test", wanted: ["kept@acme.test", "one@acme.test", "two@acme.test"] },
  { mode: "partial selection", draft: "old@acme.test", start: 0, end: 3, paste: "one@acme.test,two", wanted: ["kept@acme.test", "one@acme.test", "two@acme.test"] },
  { mode: "unselected end", draft: "old@acme.test", start: 13, end: 13, paste: "one@acme.test,two@acme.test", wanted: ["kept@acme.test", "old@acme.test", "one@acme.test", "two@acme.test"] },
])("pastes an invitation list at the actual recipient selection: $mode", async ({ draft, start, end, paste, wanted }) => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) =>
    method === "POST" && body ? { invite: invite(body.email, body.email) } : fallback(route));
  await act(() => render(el(), root));
  await fill("kept@acme.test,");
  await fill(draft);
  const input = need(root.querySelector<HTMLInputElement>("#invite-emails"), "recipient input");
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: (type: string) => type === "text" ? paste : "" } });
  await act(() => { input.setSelectionRange(start, end); input.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(true);
  expect([...root.querySelectorAll("[aria-label^='Remove ']")].map(node => node.getAttribute("aria-label")?.slice(7))).toEqual(wanted);
  expect(input.value).toBe("");
  expect(posts()).toHaveLength(0);
  await click(`Create ${wanted.length} invites`);
  await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')?.textContent).toMatch(/invitations? ready/i));
  expect(posts().map(call => (call[3] as InviteInput).email)).toEqual(wanted);
});

it("retires the old invitation-check retry after account recovery", async () => {
  fx.request
    .mockRejectedValueOnce(new Error("Fixture read refused."))
    .mockImplementation(async (_account: string, _method: string, route: string) => route === "/me"
      ? { user: { id: fx.user }, orgs: [{ id: fx.org, role: "owner", workspaces: [] }] }
      : fallback(route));
  await act(async () => render(h(InviteChecks, {}), root));
  await text("Fixture read refused.");
  const retry = need(button("Try again"), "invitation check retry");
  await click("Try again");
  await text("Check earlier invitations");
  expect(fx.request.mock.calls.filter((call) => call[2] === "/me")).toHaveLength(2);
  await act(async () => retry.click());
  expect(fx.request.mock.calls.filter((call) => call[2] === "/me")).toHaveLength(2);
  expect(posts()).toHaveLength(0);
});

it.each(["keyboard", "pointer", "unfocused"] as const)(
  "keeps the saved invitation view reachable after %s retry without moving newer focus", async mode => {
    let finish!: (receipt: ReturnType<typeof me>) => void;
    const pending = new Promise<ReturnType<typeof me>>(resolve => { finish = resolve; });
    fx.request.mockResolvedValueOnce({ user: { id: fx.user }, orgs: [{ id: fx.org, role: "member" }] })
      .mockReturnValueOnce(pending);
    const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const other = document.createElement("button");
    other.textContent = "Other control";
    document.body.append(other);
    try {
      await act(() => render(h(InviteChecks, {}), root));
      await text("You need permission");
      const retry = need(button("Try again"), "invitation check retry");
      const title = need(root.querySelector("h1"), "invitation checks title");
      (mode === "unfocused" ? other : retry).focus();
      await act(() => { retry.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: mode === "pointer" ? 1 : 0 })); });
      expect(root.textContent).toContain("Checking your Portal account…");
      expect(button("Check earlier invitations")).toBeUndefined();
      if (mode === "keyboard") expect(document.activeElement).toBe(title);
      if (mode === "pointer") expect(document.activeElement).not.toBe(title);
      if (mode === "unfocused") expect(document.activeElement).toBe(other);
      other.focus();
      await act(async () => { finish(me()); await pending; });
      await text("Check earlier invitations");
      expect(document.activeElement).toBe(other);
      expect(fx.request.mock.calls).toEqual([
        [fx.account, "GET", "/me", undefined], [fx.account, "GET", "/me", undefined],
      ]);
      expect(fx.saved.size).toBe(0);
      expect(fx.device.key).toBeUndefined();
    } finally {
      finish(me());
      foreground.mockRestore();
      other.remove();
    }
  },
);

it("checks live identity on Retry after a cached invitation-pane role refusal", async () => {
  fx.request.mockResolvedValueOnce({
    user: { id: fx.user },
    orgs: [{ id: "other-org", role: "owner" }, { id: fx.org, role: "member" }],
  }).mockResolvedValueOnce(me());
  await act(async () => render(h(InviteChecks, {}), root));
  await text("You need permission to manage members in this organisation.");
  expect(button("Check earlier invitations")).toBeUndefined();
  const retry = need(button("Try again"), "invitation pane retry");
  await act(async () => { retry.click(); retry.click(); });
  const identityReads = () => fx.request.mock.calls.filter(([, , route]) => route === "/me");
  expect(identityReads(), "Try again must reread the exact invitation pane account, not reuse a role refusal").toEqual([
    [fx.account, "GET", "/me", undefined], [fx.account, "GET", "/me", undefined],
  ]);
  await text("Check earlier invitations");
  await act(async () => retry.click());
  expect(identityReads()).toHaveLength(2);
  expect(fx.request.mock.calls).toHaveLength(2);
  expect(root.querySelector("#invite-emails")).toBeNull();
  expect(codes()).toEqual([]);
  expect(fx.device.key).toBeUndefined();
  expect(posts()).toEqual([]);
});

it("retries an unreadable invitation workspace list without clearing the recipient or sending", async () => {
  let reads = 0;
  fx.request.mockImplementation(async (_account: string, _method: string, route: string) => {
    if (route === `/orgs/${fx.org}/workspaces`) {
      if (++reads === 1) throw new Error("Fixture workspace read failed.");
      return { workspaces: [{ id: "restored", name: "Restored workspace" }] };
    }
    return fallback(route);
  });
  await act(async () => render(el(), root));
  await fill("one@acme.test");
  await text("Fixture workspace read failed.");
  const retry = need(button("Retry workspaces"), "Retry workspaces");
  await act(() => { retry.click(); retry.click(); });
  await text("Restored workspace");
  expect(need(root.querySelector<HTMLInputElement>("#invite-emails"), "recipient input").value).toBe("one@acme.test");
  expect(reads).toBe(2);
  expect(posts()).toHaveLength(0);
});

it.each([true, false])("explains the available invite handoff without guessing the Portal address (link: %s)", async (withLink) => {
  const token = "disposable-invitation-token";
  const link = `https://public.example.test/invite/${token}`;
  fx.request.mockImplementation(async (_account: string, method: string, route: string) =>
    method === "POST" ? { invite: invite("first", "one@acme.test"), token, url: withLink ? link : null } : fallback(route));
  await act(async () => render(el(), root));
  await fill("one@acme.test");
  await click("Create invite");
  if (withLink) {
    await text("The link opens a page where they choose a password and join.");
    expect(root.querySelector<HTMLInputElement>('input[aria-label="Invite link"]')?.value).toBe(link);
    expect(root.textContent).toContain("Send each person their own link.");
  } else {
    await text("Send the code together with the portal address");
    expect(root.textContent).toContain("https://portal.example.test:8443");
    expect(root.querySelector('input[aria-label="Invite link"]')).toBeNull();
  }
  expect(root.textContent).toContain("under I have an invite during setup");
  // Words to send as they are, with all that is needed to come in.
  expect(button("Copy message")).toBeDefined();
  expect(root.textContent).not.toContain("http://portal.example.test:8443");
  expect(codes()).toEqual([token]);
  expect(posts()).toHaveLength(1);
});

it("checks an uncertain create without guessing after a 404 from an older Portal", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") throw new Error("Reply lost");
    if (route.includes("/operations/")) throw { code: "not_found", status: 404, message: "Not found" };
    return fallback(route);
  });
  await act(async () => render(el(), root));
  await fill("one@acme.test");
  await click("Create invite");
  await text("Mini could not tell whether this invitation was made.");
  await click("Check invitation");
  await text("Not confirmed.");
  const id = (need(posts()[0], "first post")[3] as InviteInput).operationId;
  expect(fx.request).toHaveBeenCalledWith(fx.account, "GET", `${path()}/operations/${id}`, undefined);
  expect(posts()).toHaveLength(1);
  expect(button("Make a new link")).toBeUndefined();
  expect(codes()).toEqual([]);
});

it("reads the exact invite again after Portal returns an incomplete receipt", async () => {
  let checks = 0;
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") throw new Error("Fixture create reply lost");
    if (route.includes("/operations/")) {
      if (++checks === 1) return { recovered: false };
      return { recovered: true, invite: invite("issued", "one@acme.test", "accepted"), token: "never-display-this" };
    }
    return fallback(route);
  });
  await act(() => render(el(), root));
  await fill("one@acme.test");
  await click("Create invite");
  await text("Mini could not tell whether this invitation was made.");
  await click("Check invitation");
  await text("Portal did not confirm the exact invitation.");
  await click("Check invitation");
  await vi.waitFor(() => expect(root.textContent, "retry reads the accepted invitation").toContain("They already joined."));
  expect(checks).toBe(2);
  const operation = (need(posts()[0], "first post")[3] as InviteInput).operationId;
  expect(fx.request.mock.calls.filter(([, method, route]) => method === "GET" && route.includes("/operations/")))
    .toEqual([[fx.account, "GET", `${path()}/operations/${operation}`, undefined],
      [fx.account, "GET", `${path()}/operations/${operation}`, undefined]]);
  expect(posts()).toHaveLength(1);
  expect(codes()).toEqual([]);
});

it("does not create an invitation from a dismissed Portal composer", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string) =>
    method === "POST" ? { invite: invite("fixture", "one@acme.test") } : fallback(route));
  await act(() => render(el(), root));
  await fill("one@acme.test");
  await act(async () => {
    need(button("Cancel"), "cancel invitations").click();
    need(button("Create invite"), "stale Create invite").click();
    await Promise.resolve();
  });
  expect(fx.request.mock.calls.filter(([, , route]) => route === "/me")).toEqual([]);
  expect(posts()).toEqual([]);
  expect(fx.saved.size).toBe(0);
});

it("uses the latest invitation expiry when Create is clicked before repaint", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string) =>
    method === "POST" ? { invite: invite("fixture", "one@acme.test") } : fallback(route));
  await act(() => render(el(), root));
  await fill("one@acme.test");
  const expiry = need([...root.querySelectorAll("select")].find(s => s.value === "7"), "invitation expiry");
  await act(() => {
    expiry.value = "1";
    expiry.dispatchEvent(new Event("change", { bubbles: true }));
    need(button("Create invite"), "Create invite").click();
  });
  await vi.waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]?.[3]).toMatchObject({ email: "one@acme.test", expiresInDays: 1 });
});

it("uses the current Portal invitation role if Create is clicked before repaint", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) =>
    method === "POST" ? { invite: { ...invite("fixture", "one@acme.test"), role: body?.role } } : fallback(route));
  await act(() => render(el(), root));
  await fill("one@acme.test");
  const selectRole = (name: string) => need(
    [...root.querySelectorAll<HTMLButtonElement>(".portal-rolecards button")].find(b => b.querySelector("b")?.textContent === name), name);
  await act(() => selectRole("Admin").click());
  expect(selectRole("Admin").getAttribute("aria-pressed")).toBe("true");
  await act(() => { selectRole("Guest").click(); need(button("Create invite"), "Create invite").click(); });
  await vi.waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]?.[3]).toMatchObject({ email: "one@acme.test", role: "guest" });
});

it.each([false, true])("labels same-name invitation workspaces and project parents without changing their targets (reordered: %s)", async reversed => {
  const research = { id: "internal-a", name: "Design", slug: "research", projects: [{ id: "pilot-a", name: "Pilot" }] };
  const systems = { id: "internal-b", name: "Design", slug: "systems", projects: [{ id: "pilot-b", name: "Pilot" }] };
  const rows = [research, systems, { id: "internal-c", name: "Writing", slug: "words", projects: [] }];
  fx.workspaces = reversed ? [...rows].reverse() : rows;
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) => {
    if (method === "POST" && body) return { invite: { ...invite("issued", body.email), workspaceIds: body.workspaceIds, projectIds: body.projectIds } };
    return route === `/orgs/${fx.org}/workspaces` ? { workspaces: fx.workspaces } : fallback(route);
  });
  await act(() => render(el(), root));
  const label = (name: string) => [...root.querySelectorAll("label")].find(node => node.textContent?.trim() === name);
  const toggle = (name: string) => need(label(name)?.querySelector<HTMLInputElement>('input[type="checkbox"]'), name).click();
  await text("Writing");
  expect(label("Design (research)")).toBeDefined();
  expect(label("Design (systems)")).toBeDefined();
  expect(label("Writing")).toBeDefined();
  expect(root.textContent).not.toContain("internal-");
  expect(root.textContent).not.toContain("Some workspaces share a name.");
  await act(() => { toggle("Design (research)"); toggle("Design (systems)"); });
  await act(() => toggle("PilotDesign (systems)"));
  await act(() => toggle("Design (research)"));
  await fill("new@acme.test");
  expect(posts()).toHaveLength(0);
  await click("Create invite");
  await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')?.textContent).toMatch(/invitations? ready/i));
  expect(posts()).toHaveLength(1);
  expect(posts()[0]?.[3]).toMatchObject({ email: "new@acme.test", workspaceIds: ["internal-b"], projectIds: ["pilot-b"] });
});

it("says what a guest will see as soon as Guest and a workspace are chosen, and nothing of it for a member", async () => {
  fx.workspaces = [{ id: "bakery", name: "Harbour Bakery", projects: [{ id: "sign", name: "Shop sign" }, { id: "menu", name: "Menu" }] }];
  fx.request.mockImplementation(async (_account: string, _method: string, route: string) => route === `/orgs/${fx.org}/workspaces` ? { workspaces: fx.workspaces } : fallback(route));
  await act(() => render(el(), root));
  await text("Harbour Bakery");
  const press = (find: (b: HTMLButtonElement) => boolean) => act(() => need([...root.querySelectorAll("button")].find(find), "button").click());
  await press((b) => b.querySelector("b")?.textContent === "Guest");
  expect(root.textContent).not.toContain("A guest sees everything");
  await act(() => need(root.querySelector<HTMLInputElement>('input[type="checkbox"]'), "Harbour Bakery").click());
  expect(root.textContent).toContain("A guest sees everything in a workspace you tick, with all its projects. If two clients should not see each other's work, make a workspace for each of them.");
  expect(root.textContent).toContain("They see every project of a workspace you ticked, also the ones you leave out here.");
  await press((b) => b.querySelector("b")?.textContent === "Member");
  expect(root.textContent).not.toContain("A guest sees");
  expect(root.textContent).toContain("They join the projects you tick as a member when they accept.");
});

it("does not invent a workspace short name when labels would expose an id or collide", async () => {
  const rows = [
    { id: "private-id", name: "Design", slug: "studio" }, { id: "other-id", name: "Design", slug: "private-id" },
    { id: "a-id", name: "Build", slug: "shared" }, { id: "b-id", name: "Build", slug: "shared" },
  ];
  fx.request.mockImplementation(async (_account: string, _method: string, route: string) =>
    route === `/orgs/${fx.org}/workspaces` ? { workspaces: rows } : fallback(route));
  await act(() => render(el(), root));
  await text("Some workspaces share a name.");
  const labels = [...root.querySelectorAll("label")].filter(l => l.querySelector('input[type="checkbox"]')).map(l => l.textContent?.trim());
  expect(labels).toEqual(["Design", "Design", "Build", "Build"]);
  expect(root.textContent).not.toContain("private-id");
  expect(root.textContent).not.toContain("(shared)");
  expect(posts()).toHaveLength(0);
});

it("excludes an unticked workspace and its project if Create is clicked before repaint", async () => {
  fx.workspaces = [
    { id: "private", name: "Private workspace", projects: [{ id: "private-project", name: "Private project" }] },
    { id: "team", name: "Team workspace", projects: [] },
  ];
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) => {
    if (method === "POST") return { invite: { ...invite("fixture", "one@acme.test"), workspaceIds: body?.workspaceIds, projectIds: body?.projectIds } };
    if (route.endsWith("/workspaces")) return { workspaces: fx.workspaces };
    return fallback(route);
  });
  const check = (name: string) => {
    const label = [...root.querySelectorAll("label")].find(el => el.textContent?.trim().startsWith(name) && el.querySelector('input[type="checkbox"]'));
    return need(label?.querySelector<HTMLInputElement>("input"), name);
  };
  await act(() => render(el(), root));
  await fill("one@acme.test");
  await vi.waitFor(() => expect(check("Private workspace")).toBeDefined());
  await act(() => { check("Private workspace").click(); });
  await act(() => { check("Team workspace").click(); });
  await vi.waitFor(() => expect(check("Private project")).toBeDefined());
  await act(() => { check("Private project").click(); });
  expect(check("Private project").checked).toBe(true);
  await act(() => { check("Private workspace").click(); need(button("Create invite"), "Create invite").click(); });
  await vi.waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]?.[3]).toMatchObject({ email: "one@acme.test", workspaceIds: ["team"] });
  expect(posts()[0]?.[3]).not.toHaveProperty("projectIds");
});

it("uses the latest Portal invitation recipients if they change before Create repaints", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) =>
    method === "POST" ? { invite: invite("fixture", body?.email ?? "") } : fallback(route));
  await act(() => render(el(), root));
  await fill("old@acme.test ");
  const removed = need(root.querySelector<HTMLButtonElement>('button[aria-label="Remove old@acme.test"]'), "old recipient");
  const input = need(root.querySelector<HTMLInputElement>("#invite-emails"), "invite emails");
  const send = need(button("Create invite"), "Create invite");
  await act(() => {
    removed.click();
    input.value = "new@acme.test";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    send.click();
  });
  await vi.waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]?.[3]).toMatchObject({ email: "new@acme.test" });
});

it("locks the reviewed invitation fields while creation is pending", async () => {
  let reply!: (value: unknown) => void;
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") return new Promise(resolve => { reply = resolve; });
    return fallback(route);
  });
  await act(() => render(el(), root));
  await fill("one@acme.test ");
  await click("Create invite");
  await vi.waitFor(() => expect(reply).toBeDefined());
  try {
    const fields = [
      need(root.querySelector<HTMLInputElement>("#invite-emails"), "recipient field"),
      need(root.querySelector<HTMLButtonElement>('[aria-label="Remove one@acme.test"]'), "remove recipient"),
      ...root.querySelectorAll<HTMLButtonElement>(".portal-rolecards button"),
      need(root.querySelector<HTMLSelectElement>("select"), "expiration"),
      need(root.querySelector<HTMLTextAreaElement>("textarea"), "message"),
    ];
    expect(fields.every(field => field.disabled)).toBe(true);
    expect(posts()).toEqual([["issuer-account", "POST", path(), expect.objectContaining({ email: "one@acme.test", role: "member" })]]);
  } finally {
    await act(() => reply({ invite: invite("first", "one@acme.test"), token: "fixture-one-time-code" }));
  }
  await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')?.textContent).toMatch(/invitations? ready/i));
  expect(posts()).toHaveLength(1);
});

it("shows partial batch progress without calling an unconfirmed invite created", async () => {
  let finish!: (value: unknown) => void;
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) => {
    if (method !== "POST") return fallback(route);
    if (body?.email === "one@acme.test") throw new Error("Fixture withheld the first confirmation");
    return new Promise(resolve => { finish = resolve; });
  });
  await act(() => render(el(), root));
  await fill("one@acme.test two@acme.test");
  await click("Create 2 invites");
  await vi.waitFor(() => expect(finish).toBeDefined());
  try {
    expect(root.textContent).toContain("1 of 2 done");
    expect(root.textContent).toContain("Mini could not tell whether this invitation was made.");
    expect(root.textContent).not.toContain("2 invitations created");
    expect(button("Done")?.disabled).toBe(true);
    expect(codes()).toEqual([]);
  } finally {
    await act(() => finish({ invite: invite("second", "two@acme.test"), token: "fixture-second-code" }));
  }
  await text("1 of 2 invitations ready");
  expect(root.textContent).toContain("Mini could not tell whether this invitation was made.");
  expect(codes()).toEqual(["fixture-second-code"]);
  expect(posts()).toHaveLength(2);
});

it("names only unattempted recipients when a batch stops after the first confirmed invite", async () => {
  let verified = 0;
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") return { invite: invite("first", "one@acme.test"), token: "fixture-once" };
    if (route === "/me" && ++verified === 3) throw new PortalError("network_error", "Fixture stopped before the next request.");
    return fallback(route);
  });
  await act(() => render(el(), root));
  await fill("one@acme.test two@acme.test three@acme.test");
  await click("Create 3 invites");
  await text("Fixture stopped before the next request.");
  const remaining = root.querySelector('[aria-label="Invitations not attempted"]');
  expect(remaining?.textContent, "shows each recipient who was not contacted").toContain("two@acme.test");
  expect(remaining?.textContent).toContain("three@acme.test");
  expect(remaining?.textContent).not.toContain("one@acme.test");
  expect(codes()).toEqual(["fixture-once"]);
  expect(posts()).toEqual([[fx.account, "POST", path(), expect.objectContaining({ email: "one@acme.test" })]]);
  const stored = JSON.stringify([...fx.saved.values()]);
  for (const privateText of ["one@acme.test", "two@acme.test", "three@acme.test", "fixture-once"]) {
    expect(stored).not.toContain(privateText);
  }
});

it("reopens a pre-dispatch verification failure as not attempted, without reissuing the batch", async () => {
  let meReads = 0;
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") return { invite: invite("first", "one@acme.test"), token: "fixture-one-time-code" };
    if (route === "/me" && ++meReads === 3) throw new PortalError("network_error", "Fixture failed before dispatch.");
    return fallback(route);
  });
  await act(async () => render(el(), root));
  await fill("one@acme.test two@acme.test three@acme.test");
  await click("Create 3 invites");
  await text("Fixture failed before dispatch.");
  await vi.waitFor(() => expect(button("Done")?.disabled).toBe(false));
  expect(posts()).toHaveLength(1);
  await act(() => render(null, root));
  await act(() => render(h(InviteChecks, {}), root));
  await text("Check earlier invitations");
  await click("Check earlier invitations");
  await text("Invitation 1: Made");
  expect(root.textContent, "only never-dispatched invite is reopened as not attempted").toContain("Invitation 2: Not made");
  expect(root.textContent).toContain("Invitation 3: Not made");
  expect(button("Check invitation 2")).toBeUndefined();
  expect(codes()).toEqual([]);
  expect(posts()).toEqual([[fx.account, "POST", path(), expect.objectContaining({ email: "one@acme.test" })]]);
  const stored = JSON.stringify([...fx.saved.values()]);
  expect(stored).not.toContain("@acme.test");
  expect(stored).not.toContain("fixture-one-time-code");
});

it("stops the remaining batch and hides an old invite code on an account switch", async () => {
  let reply!: (value: unknown) => void;
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") return new Promise((resolve) => { reply = resolve; });
    return fallback(route);
  });
  await act(async () => render(el(), root));
  await fill("one@acme.test two@acme.test");
  await click("Create 2 invites");
  await vi.waitFor(() => expect(reply).toBeDefined());
  const old = invite("first", "one@acme.test");
  fx.account = "other-account";
  setAccount(fx.account);
  await act(async () => { render(el(), root); reply({ invite: old, token: "old-account-secret" }); });
  expect(root.textContent).not.toContain("one@acme.test");
  expect(codes()).toEqual([]);
  expect(posts()).toHaveLength(1);
});

it("does not issue invitations when the same account is now another human", async () => {
  fx.request.mockImplementation(async (_account: string, _method: string, route: string) => {
    if (route === "/me") return { ...me(), user: { id: "another-person" } };
    return fallback(route);
  });
  await act(async () => render(el(), root));
  await fill("one@acme.test");
  await click("Create invite");
  await text("Your account or what you may do here changed.");
  expect(posts()).toHaveLength(0);
  expect(codes()).toEqual([]);
});

it("recovers a lost replacement reply without retrying it or revealing a code", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") throw new Error("Reply lost");
    if (route.includes("/operations/")) return { recovered: true, invite: invite("first", "one@acme.test") };
    if (route.endsWith("/first/replacement")) return { recovered: true, invite: invite("second", "one@acme.test") };
    return fallback(route);
  });
  await act(async () => render(el(), root));
  await fill("one@acme.test");
  await click("Create invite");
  await text("Mini could not tell whether this invitation was made.");
  await click("Check invitation");
  await text("its link cannot be shown again");
  await click("Make a new link");
  await text("The new link is not confirmed.");
  await click("Check invitation");
  await text("its link cannot be shown again");
  expect(codes()).toEqual([]);
  expect(posts().map((c) => c[2])).toEqual([path(), `${path()}/first/replacement`]);
});

it("resumes an interrupted batch without replay, hides it from another admin, and forgets locally", async () => {
  const responseFor = new Map<string, ReturnType<typeof invite>>();
  let oldPortal = false;
  let finish!: (value: unknown) => void;
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) => {
    if (method === "POST" && body?.operationId) {
      const row = invite(`row-${responseFor.size}`, body.email);
      responseFor.set(body.operationId, row);
      if (body.email === "second@acme.test") return new Promise(resolve => { finish = resolve; });
      return { invite: row, token: "first-code-only" };
    }
    if (route.includes("/operations/")) {
      if (oldPortal) throw { code: "not_found", status: 404, message: "Not found" };
      return { recovered: true, invite: responseFor.get(need(route.split("/").at(-1), "route id")) };
    }
    return fallback(route);
  });
  await act(async () => render(el(), root));
  await fill("first@acme.test second@acme.test third@acme.test");
  await click("Create 3 invites");
  await vi.waitFor(() => expect(finish).toBeDefined());
  const storage = JSON.stringify([...fx.saved.values()]);
  for (const secret of ["acme.test", "first-code-only", "message", "token"]) expect(storage).not.toContain(secret);
  await act(async () => render(null, root));
  await act(async () => finish({ invite: [...responseFor.values()].at(-1), token: "second-code-not-shown" }));
  const owner = fx.user;
  fx.user = "other-admin";
  await act(async () => render(h(InviteChecks, {}), root));
  await text("Check earlier invitations");
  await click("Check earlier invitations");
  await text("There are no earlier invitations");
  expect(button("Check invitation 1")).toBeUndefined();
  await act(async () => render(null, root));
  fx.user = owner;
  await act(async () => render(el(), root));
  await text("Some earlier invitations are not confirmed.");
  await click("Check earlier invitations");
  await text("Invitation 1: Made");
  await text("Invitation 2: Not confirmed");
  await text("Invitation 3: Not made");
  expect(button("Check invitation 3")).toBeUndefined();
  expect(fx.request.mock.calls.filter(c => String(c[2]).includes("/operations/"))).toHaveLength(0);
  expect(codes()).toEqual([]);
  oldPortal = true;
  await click("Check invitation 2");
  await text("Current status not confirmed.");
  await text("Invitation 2: Not confirmed");
  expect(posts()).toHaveLength(2);
  oldPortal = false;
  await click("Check invitation 2");
  await text("second@acme.test: pending.");
  await text("Invitation 2: Made");
  expect(posts()).toHaveLength(2);
  await click("Forget these");
  await vi.waitFor(() => expect(fx.saved.size).toBe(0));
  expect(posts()).toHaveLength(2);
});

it("opens invitation checks without opening a composer, fetching receipts, or changing the batch", async () => {
  expect(manifest.views).toEqual(expect.arrayContaining([expect.objectContaining({ id: "invite-batch-checks" })]));
  const { InviteChecks } = await import("./InviteChecks");
  const addresses = new Map<string, ReturnType<typeof invite>>();
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) => {
    if (method === "POST" && body?.operationId) {
      addresses.set(body.operationId, invite("only", body.email));
      throw new Error("Fixture lost the committed reply");
    }
    if (route.includes("/operations/")) return { recovered: true, invite: addresses.get(need(route.split("/").at(-1), "route id")) };
    return fallback(route);
  });
  await act(async () => render(el(), root));
  await fill("pending@acme.test");
  await click("Create invite");
  await text("Mini could not tell whether this invitation was made.");
  await act(async () => render(null, root));
  const saved = structuredClone(fx.saved);
  fx.request.mockClear();
  await act(async () => render(h(InviteChecks, {}), root));
  await text("Check earlier invitations");
  expect(root.querySelector("#invite-emails")).toBeNull();
  expect(fx.request.mock.calls.every(c => c[1] === "GET" && c[2] === "/me")).toBe(true);
  await click("Check earlier invitations");
  await text("Invitation 1: Not confirmed");
  expect(fx.saved).toEqual(saved);
  expect(fx.request.mock.calls.every(c => c[1] === "GET" && c[2] === "/me")).toBe(true);
  await click("Check invitation 1");
  await text("pending@acme.test: pending.");
  expect(codes()).toEqual([]);
  expect(posts()).toEqual([]);
  await click("Close");
  await text("Check earlier invitations");
  expect(root.querySelector("#invite-emails")).toBeNull();
});

it("retires saved invitation controls synchronously when the batch closes", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") throw new Error("Fixture lost the committed reply");
    return fallback(route);
  });
  await act(async () => render(el(), root));
  await fill("pending@acme.test");
  await click("Create invite");
  await text("Mini could not tell whether this invitation was made.");
  await act(async () => render(h(InviteChecks, {}), root));
  await text("Check earlier invitations");
  await click("Check earlier invitations");
  await text("Invitation 1: Not confirmed");
  const kept = structuredClone(fx.saved);
  const close = need(button("Close"), "close saved batch");
  const forget = need(button("Forget these"), "forget saved batch");
  const read = need(button("Check invitation 1"), "check saved recipient");
  fx.request.mockClear();
  await act(async () => { close.click(); forget.click(); read.click(); });
  expect(fx.request).not.toHaveBeenCalled();
  expect(fx.saved).toEqual(kept);
  await click("Check earlier invitations");
  await text("Invitation 1: Not confirmed");
  await click("Forget these");
  await vi.waitFor(() => expect(fx.saved.size).toBe(0));
  expect(posts()).toEqual([]);
});

it("does not fall back to a different organisation when opening invitation checks", async () => {
  const { InviteChecks } = await import("./InviteChecks");
  fx.request.mockResolvedValue({ user: { id: fx.user }, orgs: [
    { id: "different-org", role: "owner" }, { id: fx.org, role: "member" },
  ] });
  await act(async () => render(h(InviteChecks, {}), root));
  await text("You need permission to manage members in this organisation.");
  expect(button("Check earlier invitations")).toBeUndefined();
  expect(root.querySelector("#invite-emails")).toBeNull();
  expect(fx.request.mock.calls.map(c => c.slice(1, 3))).toEqual([["GET", "/me"]]);
});

it("finds the exact live replacement when a saved batch is reopened, never resending or showing a code", async () => {
  let missingRoute = true;
  let children = new Map<string, ReturnType<typeof invite>>();
  const recipient = "one@acme.test";
  const original = invite("original", recipient);
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") return { invite: original, token: "only-shown-once" };
    if (route.includes("/operations/")) return { recovered: true, invite: { ...original, status: "revoked" } };
    if (route.endsWith("/replacement")) {
      const child = children.get(need(route.split("/").at(-2), "route id"));
      if (!child) throw { code: "not_found", status: 404, message: missingRoute ? "No such endpoint." : "Invitation replacement not found." };
      return { recovered: true, invite: child, token: "never-display-this" };
    }
    return fallback(route);
  });
  await act(async () => render(el(), root));
  await fill(recipient);
  await click("Create invite");
  await text(recipient);
  await vi.waitFor(() => expect(codes()).toEqual(["only-shown-once"]));
  await act(async () => render(null, root));
  await act(async () => render(h(InviteChecks, {}), root));
  await text("Check earlier invitations");
  await click("Check earlier invitations");
  await text("Invitation 1: Made");
  expect(codes()).toEqual([]);
  expect(fx.request.mock.calls.filter(c => String(c[2]).endsWith("/replacement"))).toHaveLength(0);
  await click("Check invitation 1");
  await text("Current status not confirmed.");
  expect(root.textContent).not.toContain("one@acme.test: revoked.");
  expect(posts()).toHaveLength(1);

  missingRoute = false;
  await click("Check invitation 1");
  await text("one@acme.test: revoked.");

  children = new Map([
    ["original", invite("child", recipient, "revoked")],
    ["child", invite("grandchild", recipient)],
  ]);
  await click("Check invitation 1");
  await text("one@acme.test: replacement pending.");
  expect(codes()).toEqual([]);
  expect(root.textContent).not.toContain("never-display-this");
  expect(posts()).toHaveLength(1);

  children.set("child", invite("wrong", "someone-else@acme.test"));
  await click("Check invitation 1");
  await text("Current status not confirmed.");
  expect(root.textContent).not.toContain("someone-else@acme.test");
  expect(posts()).toHaveLength(1);
});

if (process.env.MINI_P112_ORIGIN) it("recovers only the missing recipient and enrolls from the replacement on a real disposable Portal", async () => {
  const base = new URL(need(process.env.MINI_P112_ORIGIN, "MINI_P112_ORIGIN"));
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port) throw new Error("Not a disposable loopback Portal");
  const { MINI_P112_ADMIN: admin, MINI_P112_RECIPIENT: recipient, MINI_P112_ORG: org, MINI_P112_WORKSPACE: ws, MINI_P112_ISSUER: user } = process.env;
  if (!admin || !recipient || !org || !ws || !user) throw new Error("Missing disposable identities");
  fx.org = org; fx.workspace = ws; fx.user = user;
  const lostEmail = "lost@acme.test";
  const call = (token: string, method: string, route: string, body?: unknown) => new Promise<FixtureReply>((resolve, reject) => {
    const input = body === undefined ? "" : JSON.stringify(body);
    const url = base.href.replace(/\/$/, "") + route;
    const req = httpRequest(url, { method, headers: { authorization: `Bearer ${token}`,
      ...(input ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(input) } : {}) } }, (res) => {
      let raw = ""; res.setEncoding("utf8"); res.on("data", (b) => { raw += b; });
      res.on("end", () => {
        try {
          const result = JSON.parse(raw);
          res.statusCode === 200 ? resolve(result) : reject({ status: res.statusCode, message: result.error?.message ?? "Portal refused the request" });
        } catch (err) { reject(err); }
      });
    });
    req.on("error", reject); req.setTimeout(2500, () => req.destroy(new Error("Fixture request timed out"))); req.end(input);
  });
  let originalCode = "";
  fx.request.mockImplementation(async (account: string, method: string, route: string, body?: InviteInput) => {
    expect(account).toBe(fx.account);
    const result = await call(admin, method, route, body);
    if (method === "POST" && body?.email === lostEmail) { originalCode = result.token; throw new Error("Fixture discarded the committed reply"); }
    return result;
  });
  await act(async () => render(el(), root));
  await text("Engineering");
  const workspace = [...root.querySelectorAll("label")].find((label) => label.textContent?.includes("Engineering"));
  expect(workspace).toBeDefined();
  await act(async () => need(workspace, "workspace label").click());
  await fill(`first@acme.test ${lostEmail}`);
  await click("Create 2 invites");
  await text("Mini could not tell whether this invitation was made.");
  expect(codes()).toHaveLength(1);
  const firstCode = codes()[0];
  expect(button("Make a new link")).toBeUndefined();
  await click("Check invitation");
  await text("its link cannot be shown again");
  expect(codes()).toEqual([firstCode]);
  await click("Make a new link");
  await vi.waitFor(() => expect(codes()).toHaveLength(2));
  expect(codes()[0]).toBe(firstCode);
  expect(codes()[1]).not.toBe(originalCode);
  const attempts = posts();
  expect(attempts).toHaveLength(3);
  expect((need(attempts[0], "attempt 0")[3] as InviteInput).operationId).not.toBe((need(attempts[1], "attempt 1")[3] as InviteInput).operationId);
  expect(need(attempts[2], "attempt 2")[2]).toMatch(/\/invites\/inv_op_[0-9a-f]{64}\/replacement$/);
  await expect(call(recipient, "POST", "/invites/accept", { token: originalCode })).rejects.toMatchObject({ status: 400 });
  const enrolled = await call(recipient, "POST", "/invites/accept", { token: codes()[1] });
  expect(enrolled.membership.role).toBe("member");
  expect(enrolled.workspaces.map((item: { id: string }) => item.id)).toEqual([ws]);
  const listing = await call(admin, "GET", path());
  expect(listing.invites.filter((i: { email: string; status: string }) => i.email === lostEmail).map((i: { status: string }) => i.status).sort())
    .toEqual(["accepted", "revoked"]);
  expect(listing.invites.filter((i: { email: string }) => i.email === "first@acme.test")).toHaveLength(1);
  await act(async () => { render(null, root); });
  await act(async () => render(el(), root));
  await click("Check earlier invitations");
  await text("Invitation 1: Made");
  await text("Invitation 2: Made");
  expect(codes()).toEqual([]);
  await click("Check invitation 1");
  await text("first@acme.test: pending.");
  expect(posts()).toHaveLength(3);
}, 10000);

if (process.env.MINI_P113_PORTAL) it("resumes an interrupted invitation batch after a private Mini host restart", async () => {
  const { InviteChecks } = await import("./InviteChecks");
  const portal = new URL(need(process.env.MINI_P113_PORTAL, "MINI_P113_PORTAL"));
  const { MINI_P113_HOST: binary, MINI_P113_HOST_SHA256: hash, MINI_P113_APP_SHA256: appHash,
    MINI_P113_ORG: org, MINI_P113_WORKSPACE: ws, MINI_P113_OWNER: owner, MINI_P113_OTHER_ADMIN: otherPerson } = process.env;
  if (portal.protocol !== "http:" || portal.hostname !== "127.0.0.1" || !portal.port || !org || !ws || !owner || !otherPerson
    || !binary || !hash || !appHash || !/^[a-f0-9]{64}$/.test(hash) || !/^[a-f0-9]{64}$/.test(appHash)
    || createHash("sha256").update(readFileSync(binary)).digest("hex") !== hash) {
    throw new Error("Expected pinned private fixture inputs.");
  }
  const appId = "dev.mini.portal";
  const make = () => guardedHostFixture(binary, appId, (c, m, s) => new PortalError(c, m, s));
  const issuerFixture = await make();
  const otherFixture = await make();
  type Running = Awaited<ReturnType<typeof issuerFixture.open>>;
  const verify = async (h: Running) => expect(await h.shell("GET", `/apps/${appId}`))
    .toMatchObject({ id: appId, firstParty: true, enabled: true, sha256: appHash });
  const dashboardHash = process.env.MINI_P114_INVITE_DASHBOARD_SHA256;
  const dashboard = "dev.mini.dashboard";
  const installDashboard = async (runtime: Running) => {
    const response = await runtime.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: dashboard }, trustFirstParty: true });
    if (response.status === "review") await runtime.shell("POST", "/apps/install/confirm", {
      reviewId: response.review.id,
      grants: response.review.capabilities.filter((c: { id: string; autoGranted: boolean }) => !c.autoGranted && c.id === "shell.views").map((c: { id: string }) => c.id),
    });
    expect(await runtime.shell("GET", `/apps/${dashboard}`)).toMatchObject({ id: dashboard, sha256: dashboardHash, enabled: true, firstParty: true });
  };
  const connect = async (h: Running, email: string) => {
    const { id: account } = await h.shell("POST", "/accounts", { portalUrl: portal.origin, email, password: "correct horse" });
    const context = { account, org, workspace: `${account}/${ws}` };
    await h.shell("PUT", "/contexts/active", context);
    if (dashboardHash && email === "other-issuer@acme.test") {
      await installDashboard(h);
      const expectedContext = (await h.shell("GET", "/contexts")).active;
      await expect(h.appRequest("POST", "/cap/shell.views/openHere", { appId, viewId: "invite-batch-checks", expectedContext }, dashboard))
        .rejects.toMatchObject({ status: 404 });
    }
    const installed = await h.shell("POST", "/apps/install", { source: { kind: "catalog", from: "local", packageId: appId }, trustFirstParty: true });
    if (installed.status === "review") await h.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id,
      grants: installed.review.capabilities.filter((x: { id: string; autoGranted: boolean }) => !x.autoGranted && ["storage.kv", "portal.api"].includes(x.id)).map((x: { id: string }) => x.id) });
    await verify(h);
    return context;
  };
  try {
    let author = await issuerFixture.open();
    const authorCtx = await connect(author, "admin@acme.test");
    const other = await otherFixture.open();
    const otherCtx = await connect(other, "other-issuer@acme.test");
    const use = async (runtime: Running, account: string, person: string) => {
      fx.account = account; fx.user = person; fx.org = org; fx.workspace = ws;
      fx.device.kv = await runtime.appKv();
      setAccount(account);
    };
    await use(author, authorCtx.account, owner);
    let drop!: (value: unknown) => void;
    fx.request.mockImplementation(async (account: string, method: string, route: string, body?: InviteInput) => {
      const h = account === authorCtx.account ? author : account === otherCtx.account ? other : undefined;
      if (!h) throw new Error("Unexpected account.");
      const answer = await h.appRequest(method, `/portal/${account}${route}`, body);
      if (method === "POST" && body?.email === "lost-after-commit@acme.test") return new Promise(resolve => { drop = resolve; });
      return answer;
    });
    await act(async () => render(el(), root));
    await fill("confirmed@acme.test lost-after-commit@acme.test untouched@acme.test");
    await click("Create 3 invites");
    await vi.waitFor(() => expect(drop).toBeDefined());
    expect(posts()).toHaveLength(2);
    const key = need(fx.device.key, "device key");
    const onDisk = await need(fx.device.kv, "device kv").get<{ entries: { operation: string; phase: string }[] }>(key, authorCtx.workspace);
    expect(onDisk?.entries.map(x => x.phase)).toEqual(["confirmed", "uncertain", "planned"]);
    expect(JSON.stringify(onDisk)).not.toMatch(/acme\.test|"token"|"url"|"message"/);
    await act(async () => render(null, root));
    await act(async () => drop(undefined));

    const originalOperation = onDisk?.entries[0]?.operation;
    if (!originalOperation) throw new Error("The fixture did not preserve the original operation.");
    const old = await author.appRequest<{ invite: { id: string } }>("GET",
      `/portal/${authorCtx.account}${path()}/operations/${originalOperation}`);
    // Commit an exact replacement, then drop its response rather than applying it in Portal's view.
    await author.appRequest("POST", `/portal/${authorCtx.account}${path()}/${old.invite.id}/replacement`, {});
    const resolved = await author.appRequest<{ invite: { id: string } }>("GET",
      `/portal/${authorCtx.account}${path()}/${old.invite.id}/replacement`);
    expect(resolved.invite.id).not.toBe(old.invite.id);

    const oldPid = author.pid;
    author = await issuerFixture.restart();
    expect(author.pid).not.toBe(oldPid);
    expect((await author.shell("GET", "/contexts")).active).toMatchObject(authorCtx);
    await verify(author);
    if (dashboardHash) {
      await installDashboard(author);
      const expectedContext = (await author.shell("GET", "/contexts")).active;
      const destination = { appId, viewId: "invite-batch-checks", expectedContext };
      const open = (body: unknown) => author.appRequest("POST", "/cap/shell.views/openHere", body, dashboard);
      const exact = await open(destination);
      expect(exact).toMatchObject({ appId, viewId: "invite-batch-checks", slot: "pane", context: expectedContext, sha256: appHash });
      await expect(open({ ...destination, expectedContext: { ...expectedContext, workspace: otherCtx.workspace } })).rejects.toMatchObject({ status: 403 });
      await expect(open({ ...destination, viewId: "not-present" })).rejects.toMatchObject({ status: 404 });
      expect(await (await author.appKv()).get(key, authorCtx.workspace)).toEqual(onDisk);
    }
    await use(other, otherCtx.account, otherPerson);
    await act(async () => render(h(InviteChecks, {}), root));
    await text("Check earlier invitations");
    await click("Check earlier invitations");
    await text("There are no earlier invitations");
    expect(button("Check invitation 2")).toBeUndefined();
    await expect(other.appRequest("GET", `/portal/${otherCtx.account}${path()}/${old.invite.id}/replacement`))
      .rejects.toMatchObject({ status: 404 });
    await act(async () => render(null, root));

    await use(author, authorCtx.account, owner);
    expect(await need(fx.device.kv, "device kv").get(key, authorCtx.workspace)).toEqual(onDisk);
    const beforeOpen = fx.request.mock.calls.length;
    await act(async () => render(h(InviteChecks, {}), root));
    await text("Check earlier invitations");
    await click("Check earlier invitations");
    expect(fx.request.mock.calls.slice(beforeOpen).every(c => c[1] === "GET" && c[2] === "/me")).toBe(true);
    expect(root.querySelector("#invite-emails")).toBeNull();
    await text("Invitation 1: Made");
    await text("Invitation 2: Not confirmed");
    await text("Invitation 3: Not made");
    expect(codes()).toEqual([]);
    expect(button("Check invitation 3")).toBeUndefined();
    await click("Check invitation 2");
    await text("lost-after-commit@acme.test: pending.");
    await text("Invitation 2: Made");
    await click("Check invitation 1");
    await text("confirmed@acme.test: replacement pending.");
    expect(codes()).toEqual([]);
    expect(fx.request).toHaveBeenCalledWith(authorCtx.account, "GET", `${path()}/${old.invite.id}/replacement`, undefined);
    expect(posts()).toHaveLength(2);
    await click("Forget these");
    await vi.waitFor(async () => expect(await need(fx.device.kv, "device kv").get(key, authorCtx.workspace)).toBeUndefined());
    const list = await author.appRequest<{ invites: { email: string; status: string }[] }>("GET", `/portal/${authorCtx.account}${path()}`);
    expect(list.invites.filter(i => i.email === "confirmed@acme.test").map(i => i.status).sort()).toEqual(["pending", "revoked"]);
    expect(list.invites.filter(i => i.email === "lost-after-commit@acme.test").map(i => i.status)).toEqual(["pending"]);
    expect(list.invites.some(i => i.email === "untouched@acme.test")).toBe(false);
    expect(posts()).toHaveLength(2);
  } finally {
    await act(async () => render(null, root));
    await Promise.all([issuerFixture.close(), otherFixture.close()]);
  }
}, 25000);

it("creates an invitation only with the finished welcome message", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string) =>
    method === "POST" ? { invite: invite("first", "one@acme.test"), token: "fixture-only" } : fallback(route));
  await act(() => render(el(), root));
  await fill("one@acme.test");
  const message = need(root.querySelector<HTMLTextAreaElement>("textarea"), "welcome message");
  const create = need(button("Create invite"), "Create invite");
  const before = fx.request.mock.calls.length;
  await act(() => {
    message.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    message.value = "youk";
    message.dispatchEvent(new Event("input", { bubbles: true }));
    create.click();
  });
  expect(fx.request.mock.calls).toHaveLength(before);
  expect(fx.saved.size).toBe(0);
  await act(() => {
    message.value = "ようこそ";
    message.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    expect(posts()).toHaveLength(0);
    create.click(); create.click();
  });
  await vi.waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]).toEqual([fx.account, "POST", path(), expect.objectContaining({ email: "one@acme.test", message: "ようこそ" })]);
});

it("says what people get before anything is made, and hands out every link at once after", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) =>
    method === "POST" ? { invite: invite(String(body?.email), String(body?.email)), token: `code-${body?.email}`, url: `https://p.test/invite/${body?.email}` } : fallback(route));
  const copied: string[] = [];
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  try {
    await act(() => render(el(), root));
    await fill("one@acme.test two@acme.test");
    expect(root.textContent).toContain("2 people join Team as a member. Each link works for 7 days.");
    expect(root.textContent).toContain("It sends no email itself.");
    await click("Create 2 invites");
    await text("2 invitations ready");
    expect(button("Forget and close"), "nothing is left to check").toBeUndefined();
    await vi.waitFor(() => expect(button("Copy all links")?.disabled).toBe(false));
    await click("Copy all links");
    await vi.waitFor(() => expect(copied).toEqual(["one@acme.test: https://p.test/invite/one@acme.test\ntwo@acme.test: https://p.test/invite/two@acme.test"]));
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("invites again after a batch that ended well, and after one the portal said no to", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) => {
    if (method !== "POST") return fallback(route);
    if (body?.email === "here@acme.test") throw new PortalError("conflict", "here@acme.test is already a member.", 409);
    return { invite: invite("made", String(body?.email)), token: "fixture-only" };
  });
  const again = async (email: string) => {
    await act(() => render(null, root));
    await act(() => render(el(), root));
    await fill(email);
    await click("Create invite");
  };
  await again("one@acme.test");
  await text("Invitation ready");
  await again("here@acme.test");
  await text("Not invited. here@acme.test is already a member.");
  expect(button("Check invitation"), "a plain no leaves nothing to check").toBeUndefined();
  await again("two@acme.test");
  await text("Invitation ready");
  expect(posts()).toHaveLength(3);
});

it("keeps a batch that is not confirmed in the way of the next one", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") throw new Error("Reply lost");
    return fallback(route);
  });
  for (const email of ["one@acme.test", "two@acme.test"]) {
    await act(() => render(null, root));
    await act(() => render(el(), root));
    await fill(email);
    await click("Create invite");
    await text(email.startsWith("one") ? "Mini could not tell whether this invitation was made." : "Choose Check earlier invitations first.");
  }
  expect(posts()).toHaveLength(1);
});

it("does not create invitations from an unfinished recipient address", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string) =>
    method === "POST" ? { invite: invite("recipient", "finished@acme.test"), token: "fixture-only" } : fallback(route));
  await act(() => render(el(), root));
  await fill("first@acme.test");
  const input = need(root.querySelector<HTMLInputElement>("#invite-emails"), "recipient");
  const create = need(button("Create invite"), "Create invite");
  const before = fx.request.mock.calls.length;
  const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true });
  await act(async () => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "unfinished@acme.test";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(enter);
    create.click();
  });
  expect(fx.request.mock.calls).toHaveLength(before);
  expect(posts()).toHaveLength(0);
  expect(enter.defaultPrevented).toBe(false);
  expect(fx.saved.size).toBe(0);
  await act(() => {
    input.value = "finished@acme.test";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    create.click();
  });
  await vi.waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]?.[3]).toMatchObject({ email: "finished@acme.test" });
});

it("has the workspace it was opened for ticked, and none that this person cannot see", async () => {
  fx.workspaces = [{ id: "issuer-account/ws1", name: "Design", projects: [] }, { id: "issuer-account/ws2", name: "Sales", projects: [] }];
  fx.request.mockImplementation(async (_account: string, _method: string, route: string) => route === "/me" ? me() : { workspaces: fx.workspaces });
  const ticked = () => [...root.querySelectorAll<HTMLLabelElement>("label")].filter((l) => l.querySelector<HTMLInputElement>("input[type=checkbox]")?.checked).map((l) => l.textContent);
  await act(() => render(h(InviteDialog, { onClose: () => {}, onSent: () => {}, workspace: "ws2" }), root));
  await text("Design");
  expect(ticked()).toEqual(["Sales"]);
  await act(() => render(null, root));
  await act(() => render(h(InviteDialog, { onClose: () => {}, onSent: () => {}, workspace: "ws9" }), root));
  await text("Design");
  expect(ticked()).toEqual([]);
});

it("offers a check of earlier invitations only while one of them is not confirmed", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) =>
    method === "POST" ? { invite: invite("first", need(body, "body").email), token: "made-code" } : fallback(route));
  await act(() => render(el(), root));
  await fill("made@acme.test");
  await click("Create invite");
  await text("Invitation ready");
  await act(() => render(null, root));
  // A batch that ended well is still on the device, and is nothing to check.
  expect(fx.saved.size).toBe(1);
  await act(async () => render(el(), root));
  await text("Invite people to Team");
  expect(button("Check earlier invitations")).toBeUndefined();
  await act(() => render(null, root));
  await leaveUnconfirmed();
  await act(async () => render(el(), root));
  await text("Some earlier invitations are not confirmed.");
  await click("Check earlier invitations");
  await text("Invitation 1: Not confirmed");
  await click("Forget these");
  await vi.waitFor(() => expect(button("Create invite")).toBeDefined());
  expect(button("Check earlier invitations")).toBeUndefined();
});

it("keeps the end date and the message under More options, and says the end date in sight", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string) =>
    method === "POST" ? { invite: invite("first", "new@acme.test") } : fallback(route));
  await act(async () => render(el(), root));
  const more = need(root.querySelector("details"), "more options");
  expect(more.open).toBe(false);
  expect(more.querySelector("summary")?.textContent).toBe("More options");
  expect(more.querySelector("textarea")).not.toBeNull();
  const days = need(more.querySelector("select"), "expiry");
  expect(root.textContent).toContain("works for 7 days.");
  await act(async () => { days.value = "30"; days.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(root.textContent).toContain("works for 30 days.");
  // People, role and workspaces are not in it.
  expect(more.querySelector("#invite-emails, .portal-rolecards")).toBeNull();
  await fill("new@acme.test");
  await click("Create invite");
  await vi.waitFor(() => expect(posts()[0]?.[3]).toMatchObject({ expiresInDays: 30 }));
});

it("lets go of a ticked workspace that a teammate deletes meanwhile, and says so", async () => {
  fx.workspaces = [{ id: "ws1", name: "Design", projects: [] }, { id: "ws2", name: "Sales", projects: [] }];
  let there = fx.workspaces;
  fx.request.mockImplementation(async (_account: string, method: string, route: string, body?: InviteInput) => {
    if (route === "/me") return me();
    if (method !== "POST") return { workspaces: there };
    if (body?.workspaceIds?.includes("ws2")) throw new PortalError("invalid_input", "Workspace ws2 is not in this organisation.", 400);
    return { invite: { ...invite("made", String(body?.email)), workspaceIds: body?.workspaceIds }, token: "fixture-only" };
  });
  const tick = async (name: string) => { await act(async () => need([...root.querySelectorAll("label")].find((l) => l.textContent === name)?.querySelector("input"), name).click()); };
  await act(() => render(el(), root));
  await text("Sales");
  await tick("Design");
  await tick("Sales");
  await fill("one@acme.test");
  there = there.slice(0, 1);
  clearPortalGetCache();
  await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tree"] } })); });
  await text("A workspace you ticked was deleted, so it is not part of this invitation.");
  await click("Create invite");
  await text("Invitation ready");
  expect(posts().map((c) => c[3].workspaceIds)).toEqual([["ws1"]]);
});

it("names no id when a place was deleted at the very moment", async () => {
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (method === "POST") throw new PortalError("invalid_input", "Workspace ws_1f0c is not in this organisation.", 400);
    return fallback(route);
  });
  await act(() => render(el(), root));
  await fill("one@acme.test");
  await click("Create invite");
  await text("Not invited. A workspace this invitation is for was deleted. Invite them again without it.");
  expect(root.textContent).not.toContain("ws_1f0c");
});

it("says who already has an open invitation before a second link is made", async () => {
  fx.request.mockImplementation(async (_account: string, _method: string, route: string) => fallback(route));
  const by = (id: string, name: string) => ({ createdBy: { id, name } });
  const open = [{ ...invite("a", "Ada@acme.test"), state: "pending", ...by("ben", "Ben"), expiresAt: Date.UTC(2100, 0, 5, 12) },
    { ...invite("b", "bo@acme.test"), state: "pending", ...by(fx.user, "Me") }, { ...invite("c", "cy@acme.test"), state: "expired", ...by(fx.user, "Me") }];
  await act(() => render(h(InviteDialog, { onClose: () => {}, onSent: () => {}, open }), root));
  await fill("cy@acme.test ");
  expect(root.textContent).not.toContain("open invitation");
  await fill("ada@acme.test ");
  expect(root.textContent).toContain("Ada@acme.test already has an open invitation from Ben, until ");
  await fill("bo@acme.test ");
  expect(root.textContent).toContain("2 of them already have an open invitation.");
  expect(need(button("Create 3 invites"), "it is only said").disabled).toBe(false);
});

it("gives back what was typed when the sign-in ended meanwhile, once, and never after Cancel", async () => {
  fx.workspaces = [{ id: "ws1", name: "Design", projects: [] }];
  fx.request.mockImplementation(async (_account: string, _method: string, route: string) => route === "/me" ? me() : { workspaces: fx.workspaces });
  const emails = () => [...root.querySelectorAll(".chip")].map((c) => c.textContent);
  const show = () => act(() => render(el(), root)), hide = () => act(() => render(null, root));
  await show();
  await fill("one@acme.test two@acme.test ");
  await act(async () => need([...root.querySelectorAll<HTMLButtonElement>(".portal-cardbtn")].find((b) => b.textContent?.startsWith("Developer")), "role").click());
  // Another page was opened: it was left, not taken away.
  await hide();
  await show();
  expect(emails()).toEqual([]);
  await fill("one@acme.test two@acme.test ");
  await act(async () => need([...root.querySelectorAll<HTMLButtonElement>(".portal-cardbtn")].find((b) => b.textContent?.startsWith("Developer")), "role").click());
  signInEnded(fx.account);
  await hide();
  // Somebody else on this computer sees none of it.
  fx.user = "somebody-else";
  await show();
  expect(emails()).toEqual([]);
  await hide();
  fx.user = "issuer";
  signedInAgain(fx.account);
  await show();
  expect(emails()).toEqual(["one@acme.test", "two@acme.test"]);
  expect(root.querySelector('.portal-cardbtn[aria-pressed="true"]')?.textContent).toContain("Developer");
  await hide();
  await show();
  expect(emails()).toEqual([]);
});

it("puts somebody who is in the organisation already in the places that were picked, with one press", async () => {
  fx.workspaces = [{ id: "ws1", name: "Design", projects: [{ id: "p1", name: "Site" }] }, { id: "ws2", name: "Sales", projects: [] }];
  let gone = true;
  fx.request.mockImplementation(async (_account: string, method: string, route: string) => {
    if (route === "/me") return me();
    if (method === "POST" && route === path()) throw new PortalError("conflict", "here@acme.test is already a member.", 409);
    // In Design already, with a role somebody gave them there.
    if (method === "POST" && route === "/workspaces/ws1/members") throw Object.assign(new PortalError("conflict", "It changed.", 409), { detail: { code: "access_changed", role: "admin" } });
    if (method === "POST") return { members: [] };
    if (route.startsWith("/orgs/org/members")) return { members: gone ? [] : [{ userId: "u7", name: "Hedy", email: "here@acme.test", status: "active" }], nextCursor: null };
    return { workspaces: fx.workspaces };
  });
  await act(() => render(el(), root));
  await text("Sales");
  for (const name of ["Design", "Sales", "Site"]) await act(async () => need([...root.querySelectorAll("label")].find((l) => l.textContent?.startsWith(name))?.querySelector("input"), name).click());
  await fill("here@acme.test");
  await click("Create invite");
  await text("Not invited. here@acme.test is already a member.");
  await vi.waitFor(() => expect(button("Add them to Design, Sales and 1 project")?.disabled).toBe(false));
  await click("Add them to Design, Sales and 1 project");
  await text("Not added. They are not here any more. Invite them again.");
  gone = false;
  await vi.waitFor(() => expect(button("Add them to Design, Sales and 1 project")?.disabled).toBe(false));
  await click("Add them to Design, Sales and 1 project");
  await text("Hedy is in Design, Sales and 1 project now.");
  expect(posts().slice(1).map(([, , route, body]) => [route, body])).toEqual([
    ["/workspaces/ws1/members", { userId: "u7", role: "member", from: null }], ["/workspaces/ws2/members", { userId: "u7", role: "member", from: null }], ["/projects/p1/members", { userId: "u7", role: "member", from: null }]]);
  expect(button("Add them to Design, Sales and 1 project")).toBeUndefined();
});
