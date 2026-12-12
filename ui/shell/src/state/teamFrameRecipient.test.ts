import type { AccountNode } from "@mini/types";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { encodeTeamFrameLink, type TeamFrameLocation } from "./teamFrameLink";
import { enrolledPortalFingerprint, resolveTeamFrameRecipient } from "./teamFrameRecipient";

const PORTAL = "https://team.portal.invalid:8443/mini";
const RECIPIENT = "acct_recipient";
const ORG = `org_${"a".repeat(32)}`;
const WS = `ws_${"b".repeat(32)}`;
const PROJECT = `prj_${"c".repeat(32)}`;
const OTHER_ORG = `org_${"d".repeat(32)}`;
const OTHER_WS = `ws_${"e".repeat(32)}`;
const OTHER_PROJECT = `prj_${"f".repeat(32)}`;

const hash = (base: string) => createHash("sha256").update("mini.team-frame.portal-base.v1\0").update(base).digest("hex");
const link = (over: Partial<TeamFrameLocation> = {}) => encodeTeamFrameLink({
  portalFingerprint: hash(PORTAL), orgId: ORG, workspaceId: WS, projectId: PROJECT, frameId: "facilitator:1", ...over,
});
const receipt = () => ({ project: { id: PROJECT, orgId: ORG, workspaceId: WS } });
const expected = { account: RECIPIENT, org: ORG, workspace: `${RECIPIENT}/${WS}`, project: PROJECT };

function account(id = RECIPIENT, portalUrl = PORTAL): AccountNode {
  return {
    id, portalUrl, status: "online", user: { id: `user_${id}`, name: "Teammate", email: "member@example.invalid" },
    orgs: [{
      id: ORG, name: "Team", role: "member",
      workspaces: [{
        id: `${id}/${WS}`, portalId: WS, name: "Workspace", role: "member",
        projects: [{ id: PROJECT, name: "Project", role: "member" }],
      }],
    }],
  };
}

function destination() {
  const a = account();
  const org = a.orgs[0];
  const ws = org?.workspaces[0];
  const project = ws?.projects[0];
  if (!org || !ws || !project) throw new Error("Incomplete destination fixture");
  return { a, org, ws, project };
}

describe("enrolled Portal base identity", () => {
  it("matches SHA-256 of the domain and full exact enrolled base, neither origin-only nor an inferred alias", async () => {
    await expect(enrolledPortalFingerprint(PORTAL)).resolves.toBe(hash(PORTAL));
    for (const other of ["https://team.portal.invalid:8443", "https://team.portal.invalid:8443/alternate", "https://team.portal.invalid:9443/mini", "https://alias.portal.invalid:8443/mini", "https://TEAM.portal.invalid:8443/mini"]) {
      await expect(enrolledPortalFingerprint(other)).resolves.toBe(hash(other));
      expect(hash(other)).not.toBe(hash(PORTAL));
    }
  });

  it("can identify the existing numeric loopback fixture without contacting it", async () => {
    const local = "http://127.0.0.1:43112/portal";
    await expect(enrolledPortalFingerprint(local)).resolves.toBe(hash(local));
    await expect(enrolledPortalFingerprint(local.replace("http://", "https://"))).resolves.not.toBe(hash(local));
  });

  it.each([
    "https://member:secret@team.portal.invalid",
    "https://@team.portal.invalid",
    "https://team.portal.invalid?",
    "https://team.portal.invalid#",
    " https://team.portal.invalid",
    "https://team.portal.invalid/",
    "https://team.portal.invalid\\alternate",
    "http://team.portal.invalid/mini",
    "https://team.portal.invalid:99999",
  ])("does not fingerprint an unsupported enrolled base: %s", async (invalid) => {
    await expect(enrolledPortalFingerprint(invalid)).resolves.toBeNull();
  });
});

describe("Canvas team-frame recipient resolver", () => {
  it("returns only the recipient's local context after a single normal authenticated project read", async () => {
    const read = vi.fn(async () => receipt());
    const sameIdsOnOtherPortal = account("acct_other", "https://other.portal.invalid:8443/mini");
    await expect(resolveTeamFrameRecipient(link(), [sameIdsOnOtherPortal, account()], read)).resolves.toEqual(expected);
    expect(read.mock.calls).toEqual([[RECIPIENT, PROJECT]]);
  });

  it("an offline snapshot is never proof, but a single recovered authenticated read can confirm it", async () => {
    const read = vi.fn(async () => receipt());
    await expect(resolveTeamFrameRecipient(link(), [{ ...account(), status: "offline" }], read)).resolves.toEqual(expected);
    expect(read.mock.calls).toEqual([[RECIPIENT, PROJECT]]);
  });

  it("returns no context until the normal authenticated receipt arrives", async () => {
    let resolve!: (value: unknown) => void;
    let started!: () => void;
    const called = new Promise<void>(r => { started = r; });
    const read = vi.fn(() => { started(); return new Promise<unknown>(r => { resolve = r; }); });
    let answered = false;
    const pending = resolveTeamFrameRecipient(link(), [account()], read).then(r => { answered = true; return r; });
    await called;
    expect(answered).toBe(false);
    resolve(receipt());
    await expect(pending).resolves.toEqual(expected);
  });

  it.each([
    ["no local account", () => []],
    ["different Portal with the same raw IDs", () => [account(RECIPIENT, "https://team.portal.invalid:8443/decoy")]],
    ["signed-out account", () => [{ ...account(), status: "signed_out" }]],
    ["unapproved device", () => [{ ...account(), status: "pending_approval" }]],
    ["two possible signed-in identities", () => [account(), account("acct_second")]],
    ["two possible identities including a signed-out one", () => [account(), { ...account("acct_second"), status: "signed_out" }]],
    ["duplicate local account handle", () => [account(), account(RECIPIENT, "https://other.portal.invalid:8443/mini")]],
    ["matching workspace suffix only", () => { const { a, ws } = destination(); delete ws.portalId; return [a]; }],
    ["workspace belongs to a different local account", () => { const { a, ws } = destination(); ws.id = `acct_other/${WS}`; return [a]; }],
    ["matching workspace and project under a different org", () => { const { a, org } = destination(); org.id = OTHER_ORG; return [a]; }],
    ["matching project under a different workspace", () => { const { a, ws } = destination(); ws.portalId = OTHER_WS; return [a]; }],
    ["missing project with the same name elsewhere", () => { const { a, project } = destination(); project.id = OTHER_PROJECT; return [a]; }],
    ["duplicate destination project rows", () => { const { a, ws, project } = destination(); ws.projects.push({ ...project }); return [a]; }],
  ] as const)("does not read or fall back with %s", async (_what, enrolled) => {
    const read = vi.fn(async () => receipt());
    await expect(resolveTeamFrameRecipient(link(), enrolled(), read)).resolves.toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("does not read for an invalid, local or unexpected-view wire input", async () => {
    const read = vi.fn(async () => receipt());
    for (const input of [null, "https://team.portal.invalid:8443/mini", "mini://open?app=dev.mini.canvas&view=main&go=facilitator:1", link()?.replace("team-frame", "main")]) {
      await expect(resolveTeamFrameRecipient(input, [account()], read)).resolves.toBeNull();
    }
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    ["a different project", { project: { ...receipt().project, id: OTHER_PROJECT } }],
    ["a different org", { project: { ...receipt().project, orgId: OTHER_ORG } }],
    ["a different workspace", { project: { ...receipt().project, workspaceId: OTHER_WS } }],
    ["a partial receipt", { project: { id: PROJECT, workspaceId: WS } }],
    ["no receipt", null],
  ])("refuses %s even when cached membership matches", async (_what, response) => {
    const read = vi.fn(async () => response);
    await expect(resolveTeamFrameRecipient(link(), [account()], read)).resolves.toBeNull();
    expect(read.mock.calls).toEqual([[RECIPIENT, PROJECT]]);
  });

  it("refuses an unavailable or no-longer-authorized project without trying another account or a duplicate read", async () => {
    for (const message of ["unavailable", "not authorized"]) {
      const read = vi.fn().mockRejectedValue(new Error(message));
      await expect(resolveTeamFrameRecipient(link(), [account()], read)).resolves.toBeNull();
      expect(read.mock.calls).toEqual([[RECIPIENT, PROJECT]]);
    }
  });
});
