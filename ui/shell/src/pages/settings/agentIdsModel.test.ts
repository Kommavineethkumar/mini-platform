import { describe, expect, it } from "vitest";
import { byAgent, docText, fenceText, grantLine, issuerProblem, keyLine, liveGrants, nextKeyText, nextStep, rotateConfirmText, rotationUntil, workspaceChoices, type AgentIdGrant } from "./agentIdsModel";
import { bodyOf, draftOfServer, emptyMcpDraft, validateMcp, type McpServer } from "./mcpServersModel";

const g = (over: Partial<AgentIdGrant>): AgentIdGrant => ({ at: 1, jti: "j", sub: "wimse://i/agent/dev.mini.agent", agentId: "dev.mini.agent", nickname: "Mini Agent", server: "tickets", audience: "https://auth.example.com", scope: null, expiresAt: 46, ...over });

describe("Agent IDs", () => {
  it("says how long the old key stays published after a rotation", () => {
    expect(rotationUntil(1_000, 60)).toBe(61_000);
    expect(rotationUntil(0)).toBe(24 * 60 * 60 * 1000);
    const text = rotateConfirmText("Dec 10, 09:00", "https://ids.example.com/mini/jwks.json");
    expect(text).toContain("until Dec 10, 09:00");
    expect(text).toContain("republish them at https://ids.example.com/mini/jwks.json");
    expect(rotateConfirmText("later")).toContain("where you host them");
  });

  it("shows the signing key, and the old one only while it is published", () => {
    const fmt = (ms: number) => `t${ms}`;
    expect(keyLine("abc", undefined, 0, fmt)).toBe("Key abc signs every ID.");
    const prev = { kid: "old", retiredAt: 0, until: 100 };
    expect(keyLine("abc", prev, 50, fmt)).toBe("Key abc signs every ID. The old key old stays published until t100.");
    expect(keyLine("abc", prev, 100, fmt)).toBe("Key abc signs every ID.");
  });

  it("names a key published ahead, and says a leaked rotation takes the old key out at once", () => {
    const fmt = (ms: number) => `t${ms}`;
    const next = { kid: "nxt", preparedAt: 5 };
    expect(keyLine("abc", undefined, 0, fmt, next)).toBe("Key abc signs every ID. Key nxt is published ahead and signs after the next rotation.");
    expect(keyLine("abc", { kid: "old", retiredAt: 0, until: 100 }, 50, fmt, next)).toBe("Key abc signs every ID. Key nxt is published ahead and signs after the next rotation. The old key old stays published until t100.");
    expect(keyLine(undefined, undefined, 0, fmt, next)).toBe("Mini makes a key the first time it signs an ID.");
    const planned = rotateConfirmText("Dec 10", undefined, { nextKid: "nxt" });
    expect(planned).toContain("The key published ahead (nxt) signs from now on");
    expect(planned).toContain("until Dec 10");
    const leaked = rotateConfirmText("Dec 10", "https://ids.example.com/mini/jwks.json", { leaked: true, nextKid: "nxt" });
    expect(leaked).toContain("leaves the public keys at once, with no grace period");
    expect(leaked).toContain("(nxt) is thrown away too");
    expect(leaked).not.toContain("until Dec 10");
    expect(leaked).toContain("republish them at https://ids.example.com/mini/jwks.json now");
    expect(rotateConfirmText("Dec 10", undefined, { leaked: true })).not.toContain("thrown away");
    expect(nextKeyText("nxt")).toBe("Key nxt is in the public keys now and signs after the next rotation. Copy the public keys and republish them where you host them.");
  });

  it("checks the issuer address the way the host does", () => {
    expect(issuerProblem("")).toBeUndefined();
    expect(issuerProblem("https://ids.example.com/mini")).toBeUndefined();
    expect(issuerProblem("http://ids.example.com")).toMatch(/https/);
    expect(issuerProblem("https://ids.example.com/")).toMatch(/\//);
    expect(issuerProblem("https://u:p@ids.example.com")).toMatch(/password/);
    expect(issuerProblem("https://ids.example.com?x=1")).toMatch(/\?/);
    expect(issuerProblem("not a url")).toMatch(/full address/);
  });

  it("groups recent grants by agent, newest first", () => {
    const rows = byAgent([g({ at: 5 }), g({ at: 9, server: "docs" }), g({ at: 7, sub: "wimse://i/agent/external.cc", agentId: "external.cc", nickname: "Claude Code" })]);
    expect(rows.map((r) => r.name)).toEqual(["Mini Agent", "Claude Code"]);
    expect(rows[0]).toMatchObject({ count: 2, last: 9, servers: ["tickets", "docs"] });
    expect(grantLine(g({ scope: "tickets:read" }))).toBe("Mini Agent → tickets (tickets:read)");
    expect(docText({ a: 1 })).toBe('{\n  "a": 1\n}');
  });

  it("live badges empty as an ID runs out and vanish when it ends", () => {
    const live = liveGrants([g({ jti: "a", at: 0, expiresAt: 45_000 }), g({ jti: "b", at: 10_000, expiresAt: 55_000 }), g({ jti: "c", at: -60_000, expiresAt: -15_000 })], 22_500);
    expect(live.map((l) => l.grant.jti)).toEqual(["b", "a"]);
    expect(live[1].left).toBeCloseTo(0.5);
    expect(live[1].seconds).toBe(23);
    expect(liveGrants([g({ at: 0, expiresAt: 45_000 })], 45_000)).toEqual([]);
  });

  it("offers every workspace by the host's id and says the fence in words", () => {
    const tree = { local: [{ id: "local:ws_home", name: "Personal" }], accounts: [{ id: "acct_1", portalUrl: "", user: { id: "u", email: "", name: "" }, orgs: [{ id: "org_b", name: "Acme", role: "member", workspaces: [{ id: "acct_1/ws_b", name: "Support", role: "member", projects: [] }] }] }], active: { workspace: "local:ws_home" } };
    const c = workspaceChoices(tree);
    expect(c).toEqual([{ id: "local:ws_home", label: "Personal" }, { id: "acct_1/ws_b", label: "Acme › Support" }]);
    expect(workspaceChoices(null)).toEqual([]);
    expect(fenceText([], c)).toBe("Agents in any workspace");
    expect(fenceText(["acct_1/ws_b", "local:ws_gone"], c)).toBe("Only agents in Acme › Support, local:ws_gone");
  });

  it("says what is missing", () => {
    expect(nextStep({ enabled: false, issuer: null }, 0)).toBeUndefined();
    expect(nextStep({ enabled: true, issuer: null }, 0)).toMatch(/address/);
    expect(nextStep({ enabled: true, issuer: "https://i.example.com" }, 0)).toMatch(/Edit a server above/);
    expect(nextStep({ enabled: true, issuer: "https://i.example.com" }, 1)).toBeUndefined();
  });

  it("an MCP server keeps its Agent ID sign-in through an edit", () => {
    const s: McpServer = { name: "tickets", transport: "http", url: "https://mcp.example.com/mcp", env: {}, headers: {}, enabled: true, consented: true, status: "idle", sideEffect: "external", tools: [], wag: { tokenUrl: "https://auth.example.com/token", audience: "https://auth.example.com", scope: "tickets:read", workspaces: ["local:ws_work"] } };
    const d = draftOfServer(s);
    expect(d.wag).toBe(true);
    expect(bodyOf(d)).toEqual({ url: "https://mcp.example.com/mcp", sideEffect: "external", wag: { tokenUrl: "https://auth.example.com/token", audience: "https://auth.example.com", scope: "tickets:read", workspaces: ["local:ws_work"] } });
    expect(validateMcp(d, [], true)).toEqual({});
    expect(bodyOf({ ...d, wag: false }).wag).toBeUndefined();
  });

  it("asks for https addresses and no shared Authorization header", () => {
    const d = { ...emptyMcpDraft(), name: "t", transport: "http" as const, url: "http://mcp.example.com", wag: true, headers: "Authorization: Bearer vault:vi_1" };
    const e = validateMcp(d, [], false);
    expect(e.url).toMatch(/https/);
    expect(e.wagTokenUrl).toBeTruthy();
    expect(e.wagAudience).toBeTruthy();
    expect(validateMcp({ ...d, url: "https://mcp.example.com", wagTokenUrl: "https://a/token", wagAudience: "https://a" }, [], false).headers).toMatch(/Authorization/);
  });
});
