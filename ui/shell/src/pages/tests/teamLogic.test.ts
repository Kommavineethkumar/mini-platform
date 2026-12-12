import { describe, expect, it, vi } from "vitest";
import { HostError } from "../../api/client";
import { createTeamSpace, defaultTeamName, NAME_MAX, teamError, teamGaps, validateTeamForm, type TeamGap } from "../common/teamLogic";

const user = { id: "u", email: "ada@acme.co.uk", name: "Ada Lovelace" };
const acct = (orgs: unknown[], status = "online") => ({ id: "acc1", portalUrl: "http://127.0.0.1:7420", user, orgs, status });
const tree = (accounts: unknown[]) => ({ local: [], accounts, active: {} }) as never;

describe("teamGaps", () => {
  it("finds a portal with no organisation", () => expect(teamGaps(tree([acct([])])).map((g) => g.kind)).toEqual(["no-org"]));
  it("finds an organisation with no workspace and whether the person may add one", () => {
    const g = teamGaps(tree([acct([{ id: "o1", name: "Acme", role: "member", workspaces: [] }, { id: "o2", name: "B", role: "Owner", workspaces: [] }])]));
    expect(g.map((x) => x.kind === "no-workspace" && x.canCreate)).toEqual([false, true]);
  });
  it("is empty when every organisation has a workspace, when signed out, and with no accounts", () => {
    expect(teamGaps(tree([acct([{ id: "o", name: "A", role: "owner", workspaces: [{ id: "w" }] }])]))).toEqual([]);
    expect(teamGaps(tree([acct([], "signed_out")]))).toEqual([]);
    expect(teamGaps(null)).toEqual([]);
  });
});

describe("names", () => {
  const named = (email: string, name = "Ada Lovelace") => defaultTeamName({ user: { id: "u", email, name } });
  it("suggests the company from a work address", () => {
    expect(named("ada@acme.co.uk")).toBe("Acme");
    expect(named("ada@acme.test")).toBe("Acme");
  });
  it("never names the team after a mail provider", () => {
    for (const d of ["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "zoho.com", "aol.com", "mail.com", "qq.com", "163.com", "yahoo.com", "yahoo.co.uk", "gmx.de", "gmx.net", "yandex.ru", "Gmail.COM"]) {
      expect(named(`ada@${d}`), d).toBe("Ada Lovelace team");
    }
  });
  it("never names the team after an IP address or localhost", () => {
    for (const d of ["127.0.0.1", "10.1.2.3", "[::1]", "localhost", "box.localhost", "mini.local"]) expect(named(`ada@${d}`), d).toBe("Ada Lovelace team");
  });
  it("leaves the field empty when there is no work domain and no name", () => {
    expect(named("ada@gmail.com", "")).toBe("");
    expect(named("ada@gmail.com", "   ")).toBe("");
    expect(named("", "")).toBe("");
    expect(named("not-an-address", "")).toBe("");
  });
  it("keeps a long display name within the limit", () => expect(named("a@gmail.com", "x".repeat(80)).length).toBeLessThanOrEqual(NAME_MAX));
  it("validates the fields the gap needs", () => {
    const noOrg = { kind: "no-org", account: acct([]) } as unknown as TeamGap;
    expect(validateTeamForm({ team: " ", workspace: "General" }, noOrg).team).toBeTruthy();
    expect(validateTeamForm({ team: "A", workspace: "x".repeat(61) }, noOrg).workspace).toBeTruthy();
    const noWs = { kind: "no-workspace", account: acct([]), org: { id: "o" }, canCreate: true } as unknown as TeamGap;
    expect(validateTeamForm({ team: "", workspace: "general" }, noWs, ["General"]).workspace).toMatch(/already/);
    expect(validateTeamForm({ team: "", workspace: "General" }, noWs)).toEqual({});
  });
  it("explains a refusal in the step's words", () => {
    const g = { kind: "no-org", account: acct([]) } as unknown as TeamGap;
    expect(teamError(new HostError(403, { code: "forbidden", message: "x" } as never), g)).toMatch(/runs this portal/);
    expect(teamError(new HostError(409, { code: "conflict", message: "x" } as never), g)).toMatch(/taken/);
  });
});

describe("createTeamSpace", () => {
  it("creates the organisation, then the workspace, refreshing after each", async () => {
    const calls: string[] = [];
    const api = {
      portal: vi.fn(async (_a: string, m: string, p: string) => { calls.push(`${m} ${p}`); return p === "orgs" ? { org: { id: "org_1" } } : { workspace: { id: "ws_1" } }; }),
      refreshAccount: vi.fn(async () => { calls.push("refresh"); }),
    };
    const ctx = await createTeamSpace(api, { kind: "no-org", account: acct([]) } as never, { team: " Acme ", workspace: "General" });
    expect(calls).toEqual(["POST orgs", "refresh", "POST orgs/org_1/workspaces", "refresh"]);
    expect(api.portal).toHaveBeenCalledWith("acc1", "POST", "orgs", { name: "Acme" });
    expect(ctx).toEqual({ account: "acc1", org: "org_1", workspace: "acc1/ws_1" });
  });
  it("only makes the workspace when the organisation exists", async () => {
    const api = { portal: vi.fn(async () => ({ workspace: { id: "ws_9" } })), refreshAccount: vi.fn(async () => ({})) };
    await createTeamSpace(api, { kind: "no-workspace", account: acct([]), org: { id: "o 1" }, canCreate: true } as never, { team: "", workspace: "Ops" });
    expect(api.portal).toHaveBeenCalledOnce();
    expect(api.portal).toHaveBeenCalledWith("acc1", "POST", "orgs/o%201/workspaces", { name: "Ops" });
  });
});
