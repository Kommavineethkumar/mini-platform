import { describe, expect, it } from "vitest";
import type { Actor, ContextsTree } from "@mini/types";
import { actorGroup, actorLabel } from "../common/actors";
import { capabilityInfo } from "../common/capabilities";
import { HostError } from "../../api/client";
import { connectError, humanError } from "../common/errors";
import { bytes, dayHeading, expiresIn, formatCountdown, humanizeId, plural } from "../common/format";
import { approverFor, canSelfApprove, findActive, installScopes, orgIndex, publishScopes, scopeLabel, scopeParam } from "../common/scopes";
import { fallbackIcon, iconSource, svgDataUrl } from "../common/svg";

const tree = (over: Partial<ContextsTree["active"]> = {}, role = "member", wsRole = "member"): ContextsTree => ({
  local: [{ id: "local:ws_1", name: "Mini planning" }],
  accounts: [{
    id: "acct_1", portalUrl: "https://acme.test", user: { id: "u1", email: "v@acme.test", name: "V" },
    orgs: [{ id: "org_1", name: "Acme", role, workspaces: [{ id: "ws_eng", name: "Engineering", role: wsRole, projects: [{ id: "p_1", name: "Mini 1.4", role: "member" }] }] }],
  }],
  active: { workspace: "local:ws_1", ...over },
});

describe("format", () => {
  it("formats countdowns", () => {
    expect(formatCountdown(1000 + 14 * 60_000 + 52_000, 1000)).toBe("14:52");
    expect(formatCountdown(1000 + 3_725_000, 1000)).toBe("1:02:05");
    expect(formatCountdown(5000, 5000)).toBe("Expired");
    expect(formatCountdown(4000, 5000)).toBe("Expired");
    expect(formatCountdown(61_000, 0)).toBe("01:01");
  });
  it("says when a request expires", () => {
    expect(expiresIn(15 * 60_000, 0)).toBe("expires in 15 min");
    expect(expiresIn(40_000, 0)).toBe("expires in 40 s");
    expect(expiresIn(2 * 3_600_000, 0)).toBe("expires in 2 h");
    expect(expiresIn(0, 10)).toBe("expired");
    // The last half minute of an hour rounds up to the hour, never to "60 min".
    expect(expiresIn(59 * 60_000 + 29_000, 0)).toBe("expires in 59 min");
    expect(expiresIn(59 * 60_000 + 30_000, 0)).toBe("expires in 1 h");
    expect(expiresIn(3_599_000, 0)).toBe("expires in 1 h");
  });
  it("formats sizes and words", () => {
    expect(bytes(512)).toBe("512 B");
    expect(bytes(3.2 * 1024 * 1024)).toBe("3.2 MB");
    expect(bytes(undefined)).toBe("Unknown");
    // Just under a unit steps up to it, never "1024 KB" or "1024 MB".
    expect(bytes(1024 * 1024 - 1)).toBe("1.0 MB");
    expect(bytes(1024 * 1024 - 513)).toBe("1023 KB");
    expect(bytes(1024 ** 3 - 1)).toBe("1.0 GB");
    expect(bytes(1023 * 1024 * 1024)).toBe("1023 MB");
    expect(plural(1, "view")).toBe("1 view");
    expect(plural(3, "view")).toBe("3 views");
    expect(humanizeId("dev.mini.team-board")).toBe("Team board");
  });
  it("labels days", () => {
    const now = new Date(2026, 10, 7, 12).getTime();
    expect(dayHeading(now - 3600_000, now)).toBe("Today");
    expect(dayHeading(now - 86_400_000, now)).toBe("Yesterday");
  });
});

describe("scopes", () => {
  it("local context offers just me and this workspace", () => {
    const o = installScopes(tree());
    expect(o.map((x) => x.value)).toEqual(["user", "workspace:local:ws_1"]);
    expect(o.every((x) => !x.disabled)).toBe(true);
  });
  it("members of an org workspace cannot install for the workspace or project", () => {
    const o = installScopes(tree({ account: "acct_1", org: "org_1", workspace: "ws_eng", project: "p_1" }));
    expect(o.map((x) => x.scope.kind)).toEqual(["user", "workspace", "project"]);
    expect(o[0]!.disabled).toBeUndefined();
    expect(o[1]!.disabled).toMatch(/admin/);
    expect(o[2]!.disabled).toMatch(/manager/);
  });
  it("workspace admins and org admins can", () => {
    const wsAdmin = installScopes(tree({ account: "acct_1", org: "org_1", workspace: "ws_eng", project: "p_1" }, "member", "admin"));
    expect(wsAdmin.every((x) => !x.disabled)).toBe(true);
    const orgAdmin = installScopes(tree({ account: "acct_1", org: "org_1", workspace: "ws_eng" }, "owner", "member"));
    expect(orgAdmin.map((x) => x.value)).toEqual(["user", "workspace:ws_eng"]);
    expect(orgAdmin[1]!.disabled).toBeUndefined();
  });
  it("no tree means just me", () => {
    expect(installScopes(undefined)).toHaveLength(1);
    expect(findActive(undefined)).toBeUndefined();
  });
  it("labels and params", () => {
    const t = tree({ account: "acct_1", org: "org_1", workspace: "ws_eng" });
    expect(scopeLabel({ kind: "user" }, t)).toBe("Just me");
    expect(scopeLabel({ kind: "workspace", id: "ws_eng" }, t)).toBe("Engineering");
    expect(scopeLabel({ kind: "org", id: "org_1" }, t)).toBe("Acme");
    expect(scopeParam({ kind: "user" })).toBe("user");
    expect(scopeParam({ kind: "project", id: "p_1" })).toBe("project:p_1");
    expect(orgIndex(t)).toMatchObject({ org_1: "org_1", ws_eng: "org_1", p_1: "org_1" });
  });
  it("publish scopes and approvers", () => {
    const acct = tree().accounts[0]!;
    const s = publishScopes(acct);
    expect(s.map((x) => x.scope.kind)).toEqual(["user", "org", "workspace", "project"]);
    expect(approverFor("user").needsApproval).toBe(false);
    expect(approverFor("org").who).toMatch(/owner or admin/);
    expect(canSelfApprove(acct, s[0]!)).toBe(true);
    expect(canSelfApprove(acct, s[1]!)).toBe(false); // member
    const admin = tree({}, "admin").accounts[0]!;
    expect(canSelfApprove(admin, publishScopes(admin)[1]!)).toBe(true);
    expect(publishScopes(undefined)).toHaveLength(1);
  });
  it("guests cannot publish to the org", () => {
    const g = tree({}, "guest").accounts[0]!;
    expect(publishScopes(g)).toHaveLength(1);
  });
});

describe("svg", () => {
  it("only turns real svg into a data url", () => {
    expect(svgDataUrl('<svg viewBox="0 0 16 16"><path d="M0 0"/></svg>')).toMatch(/^data:image\/svg\+xml;utf8,/);
    expect(svgDataUrl("<div onclick=x>")).toBeUndefined();
    expect(svgDataUrl("<svg>" + "x".repeat(70_000) + "</svg>")).toBeUndefined();
  });
  it("never uses non-svg strings", () => {
    expect(iconSource("javascript:alert(1)")).toBeUndefined();
    expect(iconSource("/api/v1/apps/x/icon")).toEqual({ kind: "url", url: "/api/v1/apps/x/icon" });
    expect(iconSource(undefined)).toBeUndefined();
  });
  it("falls back to a glyph", () => {
    expect(fallbackIcon("Terminal", "developer")).toBe("term");
    expect(fallbackIcon("Whatever", "data")).toBe("db");
    expect(fallbackIcon(undefined, undefined)).toBe("box");
  });
});

describe("capabilities", () => {
  it("writes plain sentences", () => {
    expect(capabilityInfo("net.fetch", { hosts: ["api.vellum.dev"] }).sentence).toBe("Send and receive data with api.vellum.dev");
    expect(capabilityInfo("host.fs", { roots: ["${workspace}"], mode: "rw" })).toMatchObject({ sensitive: true, title: "Files (read and change)" });
    expect(capabilityInfo("host.fs", { roots: ["~/Docs"], mode: "r" }).sensitive).toBe(false);
    expect(capabilityInfo("net.fetch", { hosts: ["*"] }).sensitive).toBe(true);
    expect(capabilityInfo("storage.kv").sentence).toMatch(/own data/);
    expect(capabilityInfo("host.process", { commands: ["git", "node", "npm", "cargo"] }).sentence).toBe("Run programs on this computer: git, node, npm and 1 more");
    expect(capabilityInfo("host.process", { commands: ["prettier"], projectPrograms: true }).sentence).toBe("Run programs on this computer: prettier, also the copies a project brings with it");
    expect(capabilityInfo("something.new", { reason: "Because" })).toMatchObject({ sensitive: true, sentence: "Not recognised by this version of Mini, so it cannot say what this reaches. The app says: Because" });
  });
  it("reads constraints given under `constraints` (install reviews)", () => {
    expect(capabilityInfo("net.fetch", { constraints: { hosts: ["a.test"] } } as never).sentence).toContain("a.test");
  });
});

describe("actors and errors", () => {
  it("labels actors", () => {
    const ext: Actor = { kind: "external", agentId: "ag_1", name: "Claude Code" };
    expect(actorLabel(ext)).toBe("Claude Code");
    expect(actorLabel({ kind: "user" })).toBe("You");
    expect(actorLabel({ kind: "app", appId: "dev.mini.notes" }, { "dev.mini.notes": "Notes" })).toBe("Notes");
    expect(actorLabel({ kind: "app", appId: "dev.mini.notes" })).toBe("Notes");
    expect(actorGroup(ext)).toBe("agent");
    expect(actorGroup({ kind: "agent", runId: "r", appId: "a" })).toBe("agent");
    expect(actorGroup({ kind: "system" })).toBe("system");
  });
  it("turns errors into plain words", () => {
    expect(humanError(new HostError(404, { code: "not_found", message: "" }))).toMatch(/no longer exists/);
    expect(humanError(new HostError(400, { code: "invalid_input", message: "name is required" }))).toBe("name is required");
    expect(humanError(new HostError(408, { code: "request_expired", message: "x" }))).toMatch(/expired/);
    expect(humanError(new TypeError("Failed to fetch"))).toMatch(/cannot reach/);
    expect(humanError("boom")).toBe("boom");
  });
});

describe("connectError (portal join and sign in)", () => {
  // Shapes follow crates/mini-host/src/portal.rs: the portal's code and message, plus detail.portalStatus.
  const mk = (code: string, message: string, detail?: Record<string, unknown>, status = 502) => new HostError(status, { code, message, detail } as never);
  const up = (message: string, portalStatus?: number) => mk("upstream_error", message, portalStatus ? { portalStatus } : undefined);

  it("reads a portal 401 as a wrong email or password, while a host 401 and humanError keep the host meaning", () => {
    expect(connectError(mk("unauthenticated", "Email or password is incorrect.", { portalStatus: 401 }, 401)).message).toMatch(/email or password/);
    expect(connectError(mk("unauthenticated", "Sign in again.", undefined, 401)).message).toMatch(/lost its connection/);
    expect(humanError(mk("unauthenticated", "x", { portalStatus: 401 }, 401))).toMatch(/lost its connection/);
  });
  it("turns transport text into one plain sentence and keeps the raw text as detail", () => {
    for (const [raw, status, re] of [
      ["Could not reach the portal: io: Connection refused (os error 61)", undefined, /could not reach the portal/],
      ["Could not reach the portal: io: Connection refused (os error 111)", undefined, /could not reach the portal/],
      ["Could not reach the portal: io: failed to lookup address information: nodename nor servname provided, or not known", undefined, /could not find that portal address/],
      ["Could not reach the portal: timeout: global", undefined, /took too long/],
      ["Could not reach the portal: tls: invalid peer certificate: UnknownIssuer", undefined, /secure connection/],
      ["The portal refused the request.", 404, /does not look like a Mini portal/],
      ["No such endpoint.", 404, /does not look like a Mini portal/],
      ["Portal did not return a token.", undefined, /did not sign you in/],
      ["The portal refused the request.", 426, /newer version of Mini/],
      ["The portal refused the request.", 503, /had a problem/],
    ] as const) {
      const r = connectError(up(raw, status));
      expect(r.message, raw).toMatch(re);
      expect(r.detail).toBe(raw);
    }
  });
  it("uses the portal's stable codes for registration and invites", () => {
    expect(connectError(mk("conflict", "An account with this email already exists. Sign in instead.", { portalStatus: 409 }, 409)).message).toMatch(/Choose Sign in/);
    expect(connectError(mk("forbidden", "Registration on this portal needs an invite.", { portalStatus: 403 }, 403)).message).toMatch(/only accepts people with an invite/);
    expect(connectError(mk("not_found", "This invite link is not valid.", { portalStatus: 404 }, 404)).message).toMatch(/invite link is not valid/);
    expect(connectError(mk("invalid_input", "Portal address must start with http:// or https://", undefined, 400)).message).toMatch(/must start with http/);
    expect(connectError(mk("forbidden", "x", { code: "device_pending", portalStatus: 403 }, 403)).message).toMatch(/administrator must approve/);
    expect(connectError(mk("rate_limited", "Slow down.", { retryAfterMs: 30000 }, 429)).message).toBe("Too many attempts. Wait 30 seconds, then try again.");
  });
  it("passes other errors through humanError and names a cancel", () => {
    expect(connectError(mk("conflict", "This invite was already accepted.", undefined, 409)).message).toBe("This invite was already accepted.");
    expect(connectError(mk("invalid_input", "This invite has expired. Ask the person who invited you to send a new one.", undefined, 400)).message).toMatch(/has expired/);
    expect(connectError(new TypeError("Failed to fetch")).message).toMatch(/cannot reach its host/);
    expect(connectError(new DOMException("aborted", "AbortError")).message).toMatch(/Cancelled/);
  });
});
