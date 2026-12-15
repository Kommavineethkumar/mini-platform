// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastHost } from "./kitx";
import { SsoSection } from "./sections/Governance";
import { canCloseReview, decisionError, reviewProgress, reviewScopeLabel, reviewScopes, secureUrl, ssoBody, ssoDirty, ssoDraft, ssoErrors, webhookUrlError, mappingErrors, parseSnapshot, planSummary } from "./governance";
import { normReview, normSso, setAccount } from "./portal";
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
    expect(mappingErrors([ok], ["w1"])).toBeNull();
    expect(mappingErrors([{ ...ok, group: " " }], ["w1"])).toMatch(/group name/);
    expect(mappingErrors([{ ...ok, workspaceId: "zz" }], ["w1"])).toMatch(/workspace/);
    expect(mappingErrors([{ ...ok, role: "owner" }], ["w1"])).toMatch(/role/);
    expect(mappingErrors([ok, ok], ["w1"])).toMatch(/twice/);
  });
  it("reads a pasted snapshot strictly", () => {
    expect(parseSnapshot('{"eng":["a"]}')).toEqual({ groups: { eng: ["a"] } });
    expect(parseSnapshot("nope")).toHaveProperty("error");
    expect(parseSnapshot("[]")).toHaveProperty("error");
    expect(parseSnapshot('{"eng":"a"}')).toHaveProperty("error");
  });
  it("summarises a plan including removals", () => {
    const p = { applied: false, gain: [{}], change: [], lose: [{}, {}], removeFromOrganization: ["u"], removalEffects: null, protected: [], protectedNotes: [], pendingSignIn: [], skippedGroups: [] } as never;
    expect(planSummary(p)).toBe("1 gain, 0 change role, 2 lose access, 1 leave the organization");
  });
});

const ssoWire = vi.hoisted(() => vi.fn());
vi.mock("./session", () => ({ useSession: () => ({ org: { id: "sso-fixture-org" } }) }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()),
  mini: { portal: { request: ssoWire } },
}));

const ssoRoot = document.createElement("div");
const ssoRoute = "/orgs/sso-fixture-org/sso";
const callback = "https://portal.test/portal/v1/auth/oidc/fixture/callback";
const savedSso = { enabled: true, issuer: "https://login.example.test", clientId: "mini", clientSecretSet: true, jitProvisioning: false, redirectUri: callback };
const renderedButtons = () => [...ssoRoot.querySelectorAll("button")];
const saveButton = () => renderedButtons().find(b => /^Save single sign-on(?: settings)?$/.test(b.textContent ?? ""));
const paintSso = async (editable = true) => {
  setAccount("sso-fixture");
  await act(async () => { render(h("div", null, h(SsoSection, { editable }), h(ToastHost, null)), ssoRoot); });
};
const expectNoCallback = () => {
  expect(ssoRoot.textContent).not.toContain(callback);
  expect(ssoRoot.querySelector(`a[href="${callback}"]`)).toBeNull();
  expect(renderedButtons().some(b => /copy/i.test(b.getAttribute("aria-label") ?? b.textContent ?? ""))).toBe(false);
};
afterEach(() => { render(null, ssoRoot); setAccount(""); ssoWire.mockReset(); });

describe("P3837 mounted company sign-in settings", () => {
  it.each([
    ["enabled", savedSso, "Settings saved"],
    ["configured but off", { ...savedSso, enabled: false }, "Settings saved"],
    ["no saved settings", { enabled: false, redirectUri: callback }, "Not configured"],
  ] as const)("does not present a ready sign-in or actionable callback for %s metadata", async (_label, sso, status) => {
    ssoWire.mockResolvedValueOnce({ sso });
    await paintSso();
    await vi.waitFor(() => expect(saveButton()).toBeDefined());
    expect(ssoRoot.textContent).not.toMatch(/People sign in with your identity provider|Members see Sign in with your organisation/);
    expectNoCallback();
    expect(ssoRoot.textContent).toContain(status);
    expect(ssoRoot.textContent).toContain("does not verify that company sign-in works");
    expect(saveButton()?.disabled).toBe(true);
    expect(ssoWire.mock.calls.map(([account, method, path]) => [account, method, path])).toEqual([["sso-fixture", "GET", ssoRoute]]);
  });

  it("confirms that the existing deliberate enabled-settings save was saved, not activated", async () => {
    ssoWire.mockResolvedValueOnce({ sso: savedSso }).mockResolvedValueOnce({ sso: { ...savedSso, clientId: "mini-edited" } });
    await paintSso();
    const field = () => [...ssoRoot.querySelectorAll("input")].find(i => i.value === "mini");
    await vi.waitFor(() => expect(field()).toBeDefined());
    await act(async () => {
      const input = field()!;
      input.value = "mini-edited";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(saveButton()?.disabled).toBe(false);
    await act(async () => { saveButton()?.click(); });
    await vi.waitFor(() => expect(saveButton()?.disabled).toBe(true));
    expect(ssoWire.mock.calls.filter(([, method]) => method === "PUT")).toEqual([
      ["sso-fixture", "PUT", ssoRoute, { enabled: true, issuer: savedSso.issuer, authorizationEndpoint: "",
        tokenEndpoint: "", clientId: "mini-edited", defaultRole: "member", jitProvisioning: false }],
    ]);
    expect(ssoRoot.textContent).not.toContain("Single sign-on is on");
    await vi.waitFor(() => expect(ssoRoot.textContent).toContain("Single sign-on settings saved"));
    expectNoCallback();
    expect(ssoWire.mock.calls).toHaveLength(2);
  });

  it("keeps unavailable and read-only settings non-actionable", async () => {
    ssoWire.mockRejectedValueOnce({ code: "not_found", status: 404, message: "No such endpoint." });
    await paintSso();
    await vi.waitFor(() => expect(ssoRoot.textContent).toContain("Not available"));
    expect(saveButton()).toBeUndefined();
    expectNoCallback();
    expect(ssoWire.mock.calls).toHaveLength(1);
    await act(async () => { render(null, ssoRoot); });
    setAccount("");
    ssoWire.mockResolvedValueOnce({ sso: savedSso });
    await paintSso(false);
    await vi.waitFor(() => expect(ssoRoot.textContent).toContain("Only owners and admins"));
    expect(saveButton()).toBeUndefined();
    expect([...ssoRoot.querySelectorAll("input")].every(i => i.disabled)).toBe(true);
    expectNoCallback();
    expect(ssoWire.mock.calls.map(([, method]) => method)).toEqual(["GET", "GET"]);
  });
});
