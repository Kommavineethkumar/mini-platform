import { describe, expect, it, vi } from "vitest";
import type { ContextsTree, InstalledApp, OrgPolicyInfo } from "@mini/types";
import { SOURCE_TEXT, doorModel, fetchInvitePreview, lobbyModel, parsePreview, previewUrl, whoCan, type InvitePreview } from "./door";
import { AREAS } from "../../../../apps/portal/src/policy";
import { PERMISSIONS } from "../../../../apps/portal/src/perms";

const RAW = {
  org: { id: "org_1", name: "Fieldwork Studio", slug: "fieldwork", logoSvg: null, color: null },
  inviter: { name: "Priya Nair", email: "priya@fieldwork.test" },
  email: "ana@fieldwork.test", role: "member", message: "Welcome aboard",
  workspaces: [{ id: "ws_1", name: "Product" }, { id: "ws_2", name: "Design" }],
  projects: [{ id: "p_1", name: "Atlas", workspaceId: "ws_1" }],
  expiresAt: 1_800_000_000_000, status: "pending",
};
const preview = (over: Partial<InvitePreview> = {}): InvitePreview => ({ ...parsePreview(RAW)!, ...over });
const PORTAL = "https://portal.fieldwork.test";
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("the invite preview", () => {
  it("reads the portal's preview and drops what is malformed", () => {
    const p = parsePreview(RAW)!;
    expect(p.org).toEqual({ id: "org_1", name: "Fieldwork Studio", slug: "fieldwork" });
    expect(p.inviter).toEqual({ name: "Priya Nair", email: "priya@fieldwork.test" });
    expect(p.role).toBe("member");
    expect(p.workspaces.map((w) => w.name)).toEqual(["Product", "Design"]);
    expect(p.projects).toEqual([{ id: "p_1", name: "Atlas", workspaceId: "ws_1" }]);
    expect(parsePreview({ ...RAW, inviter: null, workspaces: [{ id: 3 }, "x"], expiresAt: "soon" })).toMatchObject({ inviter: undefined, workspaces: [], expiresAt: undefined });
    expect(parsePreview({ role: "member" })).toBeUndefined();
    expect(parsePreview(null)).toBeUndefined();
    expect(parsePreview("org")).toBeUndefined();
  });

  it("asks the same portal the join uses, for this token only, with a plain GET and no credentials", async () => {
    expect(previewUrl(`${PORTAL}/`, "a b/c")).toBe(`${PORTAL}/portal/v1/invites/a%20b%2Fc/preview`);
    const f = vi.fn(async () => new Response(JSON.stringify(RAW), { status: 200 }));
    const r = await fetchInvitePreview(PORTAL, "tok_123456789012345", f as unknown as typeof fetch);
    expect(r).toMatchObject({ ok: true, preview: { org: { name: "Fieldwork Studio" } } });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${PORTAL}/portal/v1/invites/tok_123456789012345/preview`);
    expect(init.method).toBe("GET");
    expect(init.credentials).toBe("omit");
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
  });

  it("turns every failure into a plain reason", async () => {
    const at = (res: Response | Error) => fetchInvitePreview(PORTAL, "t", (async () => { if (res instanceof Error) throw res; return res; }) as unknown as typeof fetch);
    expect(await at(new TypeError("Failed to fetch"))).toEqual({ ok: false, why: "unreachable", reason: "Mini could not reach the portal to read this invite." });
    expect(await at(new Response("{}", { status: 404 }))).toEqual({ ok: false, why: "unknown", reason: "The portal does not know this invite link." });
    expect(await at(new Response("{}", { status: 429 }))).toMatchObject({ ok: false, why: "busy", reason: expect.stringMatching(/slow down/) });
    expect(await at(new Response("{}", { status: 500 }))).toEqual({ ok: false, why: "odd", reason: "The portal could not show this invite (500)." });
    expect(await at(new Response("not json", { status: 200 }))).toMatchObject({ ok: false });
    expect(await at(new Response(JSON.stringify({ nope: 1 }), { status: 200 }))).toMatchObject({ ok: false });
  });
});

describe("the door's lists", () => {
  it("names who can, from Portal's own role matrix", () => {
    expect(whoCan("members.manage")).toBe("Owners and admins");
    expect(whoCan("agent.decide")).toBe("Owners, admins and approvers");
    expect(whoCan("skills.publish")).toBe("Owners, admins and developers");
    expect(whoCan("listing.public")).toBe("No role");
    expect(whoCan("no.such.permission")).toBe("No role");
  });

  it("a member's door: org, inviter, role, and three lists each with a source and a plain unknown line", () => {
    const m = doorModel({ portalUrl: PORTAL, preview: preview() });
    expect(m).toMatchObject({ org: "Fieldwork Studio", host: "portal.fieldwork.test", inviter: "Priya Nair", inviterEmail: "priya@fieldwork.test", role: "member", roleLabel: "Member", guest: false, message: "Welcome aboard" });
    expect(m.roleBlurb).toBe("Can use org apps and request new ones.");
    expect(m.previewProblem).toBeUndefined();
    expect(m.invalid).toBeUndefined();
    const [manage, see, never] = m.lists;
    expect([manage.title, see.title, never.title]).toEqual(["They can manage", "They can see", "They can't see"]);
    expect(ids(manage.items)).toEqual(["membership", "workspaces", "policy", "agent", "skills", "gateway", "perm:publish"]);
    expect(ids(see.items)).toEqual(["identity", "device", "activity"]);
    expect(ids(never.items)).toEqual(["personal", "compute"]);
    expect(manage.items.find((i) => i.id === "workspaces")).toMatchObject({ source: "invite", detail: expect.stringContaining("Product (Atlas) and Design") });
    expect(manage.items.find((i) => i.id === "policy")!.detail).toContain(`${AREAS.length} areas`);
    for (const a of AREAS) expect(manage.items.find((i) => i.id === "policy")!.detail).toContain(a.label);
    // The "policy" cell of the matrix is something only the org's policy decides for a member.
    const publish = PERMISSIONS.find((p) => p.id === "publish")!;
    expect(manage.items.find((i) => i.id === "perm:publish")).toMatchObject({ title: "Whether you may publish (submit) an app", detail: publish.note });
    expect(see.items.find((i) => i.id === "activity")!.detail).toContain("owners, admins and approvers can read");
    expect(see.items.find((i) => i.id === "identity")!.detail).toContain("portal.fieldwork.test");
    for (const l of m.lists) {
      expect(l.unknown.length).toBeGreaterThan(20);
      for (const i of l.items) expect(SOURCE_TEXT[i.source]).toBeTruthy();
    }
    expect(manage.unknown).toMatch(/cannot be read before you join/);
    expect(never.unknown).toMatch(/anything not named here is unknown/);
  });

  it("a guest gets the word Guest and a shorter list, dropping only what the matrix says does not apply to guests", () => {
    const member = doorModel({ portalUrl: PORTAL, preview: preview() });
    const guest = doorModel({ portalUrl: PORTAL, preview: preview({ role: "guest" }) });
    expect(guest).toMatchObject({ guest: true, roleLabel: "Guest", roleBlurb: "Sees the workspaces they are added to, and changes nothing there." });
    const count = (m: typeof member) => m.lists.reduce((n, l) => n + l.items.length, 0);
    expect(count(guest)).toBeLessThan(count(member));
    expect(ids(guest.lists[0].items)).toEqual(["membership", "workspaces", "policy", "agent", "skills"]);
    expect(ids(guest.lists[1].items)).toEqual(["identity", "device", "activity"]);
    expect(ids(guest.lists[2].items)).toEqual(["personal"]);
  });

  it("an approver's policy cells come from the matrix too", () => {
    const m = doorModel({ portalUrl: PORTAL, preview: preview({ role: "approver" }) });
    expect(ids(m.lists[0].items)).toContain("perm:listing.org");
    expect(ids(m.lists[0].items)).not.toContain("perm:publish");
  });

  it("without a preview it names the portal, says what it could not read, and still lists what Mini knows", () => {
    const m = doorModel({ portalUrl: PORTAL, previewProblem: "Mini could not reach the portal to read this invite." });
    expect(m).toMatchObject({ org: "portal.fieldwork.test", inviter: undefined, role: undefined, roleLabel: "Unknown", guest: false, previewProblem: "Mini could not reach the portal to read this invite." });
    expect(m.lists[0].items.find((i) => i.id === "workspaces")).toMatchObject({ source: "roles", detail: expect.stringContaining("could not read which workspaces") });
    expect(m.lists[0].unknown).toMatch(/could not read which role/);
    // An unknown role does not shorten the lists: Mini under-reports nothing it cannot rule out.
    expect(ids(m.lists[0].items)).toContain("gateway");
    expect(ids(m.lists[2].items)).toContain("compute");
  });

  it("an invite that cannot be used says so in the portal's terms", () => {
    expect(doorModel({ portalUrl: PORTAL, preview: preview({ status: "expired" }) }).invalid).toMatch(/expired/);
    expect(doorModel({ portalUrl: PORTAL, preview: preview({ status: "revoked" }) }).invalid).toMatch(/withdrawn/);
    expect(doorModel({ portalUrl: PORTAL, preview: preview({ status: "accepted" }) }).invalid).toMatch(/already been used/);
    expect(doorModel({ portalUrl: PORTAL, preview: preview({ status: "paused" }) }).invalid).toBe("This invite is paused.");
    expect(doorModel({ portalUrl: PORTAL, preview: preview({ role: "wizard" }) })).toMatchObject({ role: undefined, roleLabel: "wizard" });
  });
});

describe("the lobby", () => {
  const tree: ContextsTree = {
    local: [{ id: "local:ws_1", name: "Personal" }],
    accounts: [{ id: "acct_1", portalUrl: PORTAL, user: { id: "u1", email: "ana@fieldwork.test", name: "Ana" }, orgs: [{ id: "org_1", name: "Fieldwork Studio", role: "member", workspaces: [{ id: "ws_1", name: "Product", role: "member", projects: [{ id: "p_1", name: "Atlas", role: "member" } as never] }] }] }],
    active: { workspace: "local:ws_1" },
  };
  const app = (name: string, required: boolean, scope: InstalledApp["scope"]) => ({ id: name, version: "1", manifest: { name }, scope, enabled: true, required } as unknown as InstalledApp);
  const apps = [app("Agent", true, { kind: "org", id: "org_1" }), app("Team Board", true, { kind: "workspace", id: "ws_1" }), app("Other org's app", true, { kind: "org", id: "org_9" }), app("Notes", false, { kind: "user" })];

  it("shows what is being set up from Mini's own lists, the invite's names until they arrive", () => {
    const l = lobbyModel({ preview: preview(), portalUrl: PORTAL, accountId: "acct_1", tree, apps });
    expect(l).toMatchObject({ org: "Fieldwork Studio", roleLabel: "Member", guest: false, workspaces: ["Product"], workspacesFrom: "mini", required: ["Agent", "Team Board"] });
    expect(l.policy).toEqual({ unknown: expect.stringMatching(/has not fetched Fieldwork Studio's policy yet/) });
    const early = lobbyModel({ preview: preview({ role: "guest" }), portalUrl: PORTAL, tree: { ...tree, accounts: [] }, apps });
    expect(early).toMatchObject({ workspaces: ["Product", "Design"], workspacesFrom: "invite", required: [], guest: true, roleLabel: "Guest" });
  });

  it("reads the policy in force as plain sentences (Policy you can read), only what differs from Mini's defaults", () => {
    const policy: OrgPolicyInfo = { org: "org_1", account: "acct_1", role: "member", fetchedAt: 1, stale: false, policy: { browser: { httpsOnly: true } }, enforcement: {}, warnings: [] };
    const l = lobbyModel({ preview: preview(), portalUrl: PORTAL, accountId: "acct_1", tree, apps, policy });
    expect("sentences" in l.policy).toBe(true);
    const s = (l.policy as { sentences: { id: string; isDefault: boolean }[] }).sentences;
    expect(s.map((x) => x.id)).toContain("browser.httpsOnly");
    expect(s.every((x) => !x.isDefault)).toBe(true);
    // A policy for another org, or one never fetched, is not this org's.
    expect(lobbyModel({ preview: preview(), portalUrl: PORTAL, accountId: "acct_1", tree, apps, policy: { ...policy, org: "org_9" } }).policy).toHaveProperty("unknown");
    expect(lobbyModel({ preview: preview(), portalUrl: PORTAL, accountId: "acct_1", tree, apps, policy: { ...policy, fetchedAt: null } }).policy).toHaveProperty("unknown");
  });
});
