import { describe, expect, it } from "vitest";
import { canCloseReview, decisionError, reviewProgress, reviewScopeLabel, reviewScopes, secureUrl, ssoBody, ssoDirty, ssoDraft, ssoErrors, webhookUrlError, mappingProblem, parseSnapshot, planSummary } from "./governance";
import { normReview, normSso } from "./portal";
import type { AccessReviewItem, MeOrg } from "./types";

describe("single sign-on", () => {
  const saved = normSso({ sso: { enabled: true, issuer: "https://login.example.com", clientId: "mini", clientSecretSet: true, defaultRole: "member", jitProvisioning: false } });
  it("reads the portal's shape and never holds the secret", () => {
    expect(saved).toMatchObject({ enabled: true, clientSecretSet: true, jitProvisioning: false, authorizationEndpoint: "" });
    expect(ssoDraft(saved).clientSecret).toBe("");
    expect(normSso(null)).toMatchObject({ enabled: false, defaultRole: "member", jitProvisioning: true });
  });
  it("needs an issuer, client id and (the first time) a secret to turn on", () => {
    const d = { ...ssoDraft(null), enabled: true };
    expect(Object.keys(ssoErrors(d, false)).sort()).toEqual(["clientId", "clientSecret", "issuer"]);
    expect(ssoErrors({ ...d, issuer: "https://login.example.com", clientId: "c" }, true)).toEqual({});
    expect(ssoErrors({ ...ssoDraft(null), issuer: "http://login.example.com" }, false).issuer).toMatch(/https/);
    expect(ssoErrors({ ...ssoDraft(null), tokenEndpoint: "ftp://x" }, false).tokenEndpoint).toMatch(/https/);
    expect(ssoErrors({ ...ssoDraft(null), defaultRole: "owner" }, false).defaultRole).toBeTruthy();
    expect(ssoErrors(ssoDraft(null), false)).toEqual({});
  });
  it("sends the secret only when typed and spots changes", () => {
    expect(ssoBody(ssoDraft(saved))).not.toHaveProperty("clientSecret");
    expect(ssoBody({ ...ssoDraft(saved), clientSecret: "s3" })).toMatchObject({ clientSecret: "s3" });
    expect(ssoDirty(ssoDraft(saved), saved)).toBe(false);
    expect(ssoDirty({ ...ssoDraft(saved), jitProvisioning: true }, saved)).toBe(true);
    expect(ssoDirty({ ...ssoDraft(saved), clientSecret: "new" }, saved)).toBe(true);
  });
  it("accepts https and local http only", () => {
    expect(secureUrl("https://idp.example.com/realms/a")).toBe(true);
    expect(secureUrl("http://localhost:8080")).toBe(true);
    expect(secureUrl("http://idp.example.com")).toBe(false);
    expect(secureUrl("https://u:p@idp.example.com")).toBe(false);
    expect(secureUrl("nope")).toBe(false);
  });
});

describe("webhooks", () => {
  it("are https addresses without credentials", () => {
    expect(webhookUrlError("https://siem.example.com/hook")).toBeNull();
    expect(webhookUrlError("")).toMatch(/Enter/);
    expect(webhookUrlError("http://siem.example.com")).toMatch(/https/);
    expect(webhookUrlError("https://a:b@siem.example.com")).toMatch(/credentials/);
    expect(webhookUrlError("siem")).toMatch(/not a web address/);
  });
});

describe("access reviews", () => {
  const org: MeOrg = { id: "o", name: "Acme", role: "member", workspaces: [{ id: "acct/ws_a", name: "Alpha", role: "admin", projects: [] }, { id: "acct/ws_b", name: "Beta", role: "member", projects: [] }] };
  const items: AccessReviewItem[] = [
    { userId: "u1", name: "A", email: "a@x.io", role: "member", decision: "keep", note: "On the team" },
    { userId: "u2", name: "B", email: "b@x.io", role: "member", decision: "remove", note: "Left" },
    { userId: "u3", name: "C", email: "c@x.io", role: "guest", decision: null },
  ];
  it("offers org reviews to admins and workspace reviews to that workspace's admins", () => {
    expect(reviewScopes(org)).toEqual([{ value: "ws:ws_a", label: "Workspace · Alpha" }]);
    expect(reviewScopes({ ...org, role: "admin" }).map((x) => x.value)).toEqual(["org", "ws:ws_a", "ws:ws_b"]);
  });
  it("counts progress and closes only when every member is decided", () => {
    expect(reviewProgress(items)).toMatchObject({ total: 3, decided: 2, keep: 1, remove: 1, left: 1, pct: 67 });
    expect(reviewProgress(undefined, { total: 10, decided: 4 })).toMatchObject({ total: 10, decided: 4, pct: 40 });
    expect(canCloseReview({ status: "open" }, items)).toBe(false);
    expect(canCloseReview({ status: "open" }, items.map((i) => ({ ...i, decision: "keep" as const })))).toBe(true);
    expect(canCloseReview({ status: "closed" }, items.map((i) => ({ ...i, decision: "keep" as const })))).toBe(false);
  });
  it("needs a reason for every decision", () => {
    expect(decisionError("", "x")).toMatch(/keep or remove/);
    expect(decisionError("remove", " ")).toMatch(/lose access/);
    expect(decisionError("keep", "ok")).toMatch(/still needs/);
    expect(decisionError("keep", "Runs the on-call rota")).toBeNull();
    expect(decisionError("keep", "x".repeat(501))).toMatch(/500/);
  });
  it("reads reviews and their rows from either wrapper", () => {
    const r = normReview({ review: { id: "ar_1", scopeKind: "workspace", scopeId: "ws_a", status: "open", createdAt: 5 }, items: [{ user: { id: "u1", name: "A", email: "a@x.io" }, role: "member", decision: "maybe" }] });
    expect(r).toMatchObject({ id: "ar_1", scopeKind: "workspace", status: "open" });
    expect(r.items![0]).toMatchObject({ userId: "u1", name: "A", decision: null });
    expect(reviewScopeLabel(r, org)).toBe("Workspace · Alpha");
    expect(reviewScopeLabel({ scopeKind: "org" }, org)).toBe("Whole organisation");
  });
});

describe("identity-provider group mappings", () => {
  const ok = { group: "eng", workspaceId: "w1", role: "member" };
  it("checks rows before saving", () => {
    expect(mappingProblem([ok], ["w1"])).toBeNull();
    expect(mappingProblem([{ ...ok, group: " " }], ["w1"])?.problem).toMatch(/group name/);
    expect(mappingProblem([{ ...ok, workspaceId: "zz" }], ["w1"])?.problem).toMatch(/workspace/);
    expect(mappingProblem([{ ...ok, role: "owner" }], ["w1"])?.problem).toMatch(/role/);
    expect(mappingProblem([ok, ok], ["w1"])?.problem).toMatch(/twice/);
  });
  it("reads a pasted snapshot strictly", () => {
    expect(parseSnapshot('{"eng":["a"]}')).toEqual({ groups: { eng: ["a"] } });
    expect(parseSnapshot("nope")).toHaveProperty("error");
    expect(parseSnapshot("[]")).toHaveProperty("error");
    expect(parseSnapshot('{"eng":"a"}')).toHaveProperty("error");
  });
  it("summarises a plan including removals", () => {
    const p = { applied: false, gain: [{}], change: [], lose: [{}, {}], removeFromOrganization: ["u"], removalEffects: null, protected: [], protectedNotes: [], pendingSignIn: [], skippedGroups: [] } as never;
    expect(planSummary(p)).toBe("1 gain, 0 change role, 2 lose access, 1 leave the organisation");
  });
});
