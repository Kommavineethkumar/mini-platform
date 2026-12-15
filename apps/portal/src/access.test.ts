// @vitest-environment happy-dom
import { Fragment, h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_ACCESS, accessBody, accessDirty, draftFromAccess, parseDomains, validateAccess } from "./access";
import { putOrgAccess, setAccount } from "./portal";
import { ToastHost } from "./kitx";
import type { OrgAccess } from "./types";

import { AccessSettings } from "./sections/AccessSettings";

const { load, write } = vi.hoisted(() => ({ load: vi.fn(), write: vi.fn() }));
let currentSession = { account: "fixture-account", me: { user: { id: "fixture-actor" } }, org: { id: "fixture-org" },
  portalOrigin: "https://initial.fixture.test", go: vi.fn() };
vi.mock("./session", () => ({ useSession: () => currentSession }));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), orgAccess: load }));
vi.mock("@mini/sdk", async original => ({
  ...await original<typeof import("@mini/sdk")>(), mini: { portal: { request: write } },
}));

const saved: OrgAccess = { joinMode: "domain_auto_join", allowedDomains: ["acme.com", "eng.acme.com"], ssoProvider: { kind: "oidc", issuerUrl: "https://idp.acme.com", clientId: "mini", enforceSso: false } };

describe("domains", () => {
  it("normalises, dedupes and separates the unusable", () => {
    expect(parseDomains(" @Acme.com, acme.com\neng.acme.co.uk; ")).toEqual({ domains: ["acme.com", "eng.acme.co.uk"], invalid: [] });
    expect(parseDomains("acme, a_b.com, gmail.com, -x.com")).toEqual({ domains: [], invalid: ["acme", "a_b.com", "gmail.com", "-x.com"] });
  });
});

describe("validation", () => {
  const d = draftFromAccess(saved);
  it("accepts the saved settings", () => expect(validateAccess(d)).toEqual({}));
  it("needs a domain for the domain modes, not for invitations", () => {
    expect(validateAccess({ ...d, domains: "" }).domains).toMatch(/at least one/);
    expect(validateAccess({ ...d, joinMode: "invite_only", domains: "" })).toEqual({});
  });
  it("refuses public mail providers with a reason", () => {
    expect(validateAccess({ ...d, domains: "gmail.com" }).domains).toMatch(/public mail provider/);
    expect(validateAccess({ ...d, domains: "gmail.com, outlook.com" }).domains).toMatch(/are public mail providers/);
    expect(validateAccess({ ...d, domains: "not_a_domain" }).domains).toMatch(/Not a valid domain/);
  });
  it("needs a safe issuer and a client id once SSO is on", () => {
    expect(validateAccess({ ...d, issuerUrl: "http://idp.acme.com" }).issuerUrl).toBeTruthy();
    expect(validateAccess({ ...d, issuerUrl: "https://u:p@idp.acme.com" }).issuerUrl).toBeTruthy();
    expect(validateAccess({ ...d, issuerUrl: "http://localhost:9000/realm" }).issuerUrl).toBeUndefined();
    expect(validateAccess({ ...d, clientId: " " }).clientId).toBeTruthy();
    expect(validateAccess({ ...d, sso: false, issuerUrl: "", clientId: "" })).toEqual({});
  });
});

describe("body and dirty state", () => {
  it("builds the PUT body", () => {
    expect(accessBody(draftFromAccess(saved))).toEqual(saved);
    expect(accessBody({ ...draftFromAccess(saved), sso: false }).ssoProvider).toBeNull();
    expect(accessBody({ ...draftFromAccess(saved), domains: "ACME.com, acme.com" }).allowedDomains).toEqual(["acme.com"]);
  });
  it("is clean until something changes", () => {
    const d = draftFromAccess(saved);
    expect(accessDirty(d, saved)).toBe(false);
    expect(accessDirty({ ...d, domains: "acme.com, eng.acme.com" }, saved)).toBe(false);
    expect(accessDirty({ ...d, enforceSso: true }, saved)).toBe(true);
    expect(accessDirty({ ...d, joinMode: "domain_request" }, saved)).toBe(true);
    expect(accessDirty(draftFromAccess(DEFAULT_ACCESS), DEFAULT_ACCESS)).toBe(false);
  });
});

describe("api", () => {
  it("is exported for the section", () => expect(typeof putOrgAccess).toBe("function"));
});

it("validates the latest domain before saving joining settings, even before repaint", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  load.mockResolvedValue({ access: saved, canEdit: true });
  write.mockResolvedValue({ access: { ...saved, allowedDomains: ["research.example"] }, canEdit: true });
  setAccount(currentSession.account);
  try {
    await mountSaveFixture(root);
    await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
    const domains = root.querySelector("textarea");
    const save = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save access settings");
    if (!domains || !save) throw new Error("Missing access domain field or save button");
    const type = (value: string) => { domains.value = value; domains.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => type("engineering.example"));
    await act(() => { type("gmail.com"); save.click(); });
    expect(write).not.toHaveBeenCalled();
    expect(root.textContent).toContain("public mail provider");
    await act(() => { type("research.example"); save.click(); save.click(); });
    expect(write).toHaveBeenCalledExactlyOnceWith(currentSession.account, "PUT", "/orgs/fixture-org/access", { ...saved, allowedDomains: ["research.example"] });
    await vi.waitFor(() => expect(root.textContent).toContain(savedMessage));
  } finally {
    await cleanSaveFixture(root);
  }
});

const receipt = (domains: string[], extras: Partial<OrgAccess> = {}) => ({
  canEdit: true, access: { ...saved, allowedDomains: domains, ...extras },
});
const draftDomain = "proposed.fixture.test";
const savedMessage = "Access settings saved";
const unconfirmedMessage = "Portal couldn’t confirm these access settings were saved. Your draft is still here.";

function mountSaveFixture(root: HTMLElement) {
  return act(async () => { render(h(Fragment, {}, h(AccessSettings, {}), h(ToastHost, {})), root); });
}

async function enterDomain(root: HTMLElement, value: string) {
  const input = await vi.waitFor(() => {
    const field = root.querySelector("textarea");
    if (!field) throw new Error("Missing editable domain");
    return field;
  });
  await act(async () => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function saveIn(root: HTMLElement) {
  return [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save access settings")!;
}
async function cleanSaveFixture(root: HTMLElement) {
  await act(async () => { for (const button of root.querySelectorAll("button")) if (button.textContent?.trim() === "Dismiss") button.click(); });
  await act(async () => { render(null, root); });
  root.remove(); load.mockReset(); write.mockReset(); setAccount("");
}

it.each([
  ["previous policy", receipt(saved.allowedDomains)],
  ["missing response", {}],
  ["missing write authority", { access: receipt([draftDomain]).access }],
  ["authority false", { ...receipt([draftDomain]), canEdit: false }],
  ["missing domains", { canEdit: true, access: { joinMode: saved.joinMode, ssoProvider: saved.ssoProvider } }],
  ["unconfirmed join mode", receipt([draftDomain], { joinMode: "domain_request" })],
  ["different SSO fields", receipt([draftDomain], { ssoProvider: { kind: "oidc", issuerUrl: "https://other.fixture.test", clientId: "mini", enforceSso: false } })],
  ["missing explicit null SSO", { canEdit: true, access: { joinMode: saved.joinMode, allowedDomains: [draftDomain] } }],
] as const)("keeps the verified Joining policy and draft after an unconfirmed save (%s)", async (kind, reply) => {
  const root = document.body.appendChild(document.createElement("div"));
  const original = kind === "missing explicit null SSO" ? { ...saved, ssoProvider: null } : saved;
  load.mockResolvedValue({ access: original, canEdit: true });
  write.mockResolvedValue(reply);
  setAccount(currentSession.account);
  try {
    await mountSaveFixture(root);
    await enterDomain(root, draftDomain);
    await act(async () => { saveIn(root).click(); });
    await vi.waitFor(() => expect(root.textContent?.includes(savedMessage) || root.textContent?.includes(unconfirmedMessage)).toBe(true));
    expect(root.textContent).not.toContain(savedMessage);
    expect(root.textContent).toContain(unconfirmedMessage);
    expect(saveIn(root).disabled).toBe(false);
    expect(root.querySelector("textarea")?.value).toBe(draftDomain);
    expect(root.textContent).not.toContain("Only owners and admins can change how people join");
    expect(load).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledExactlyOnceWith(currentSession.account, "PUT", "/orgs/fixture-org/access", { ...original, allowedDomains: [draftDomain] });
  } finally { await cleanSaveFixture(root); }
});

it.each([saved.ssoProvider, null])("marks only a deliberate exact Joining receipt saved and clean (SSO: %j)", async (ssoProvider) => {
  const root = document.body.appendChild(document.createElement("div"));
  load.mockResolvedValue(receipt(saved.allowedDomains, { ssoProvider }));
  write.mockResolvedValue(receipt([draftDomain], { ssoProvider }));
  setAccount(currentSession.account);
  try {
    await mountSaveFixture(root);
    await enterDomain(root, "@Proposed.fixture.test, proposed.fixture.test");
    await act(async () => { saveIn(root).click(); saveIn(root).click(); });
    await vi.waitFor(() => {
      expect(root.textContent).toContain(savedMessage);
      expect(saveIn(root).disabled).toBe(true);
      expect(root.querySelector("textarea")?.value).toBe(draftDomain);
    });
    expect(root.textContent).not.toContain(unconfirmedMessage);
    expect(write).toHaveBeenCalledExactlyOnceWith(currentSession.account, "PUT", "/orgs/fixture-org/access", { ...saved, ssoProvider, allowedDomains: [draftDomain] });
  } finally { await cleanSaveFixture(root); }
});

it("does not tell a newer Joining editor that its predecessor's held receipt saved", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: (v: unknown) => void;
  const held = new Promise(resolve => { finish = resolve; });
  const initial = currentSession;
  let domains = saved.allowedDomains;
  load.mockImplementation(async () => receipt(domains));
  write.mockReturnValue(held);
  setAccount(initial.account);
  try {
    await mountSaveFixture(root);
    await enterDomain(root, draftDomain);
    await act(async () => { saveIn(root).click(); });
    expect(write).toHaveBeenCalledTimes(1);
    domains = ["new-account.fixture.test"];
    currentSession = { ...initial, account: "other-fixture-account", me: { user: { id: "other-fixture-actor" } }, portalOrigin: "https://other.fixture.test" };
    setAccount(currentSession.account);
    await mountSaveFixture(root);
    await enterDomain(root, "new-draft.fixture.test");
    await act(async () => { finish(receipt([draftDomain])); });
    expect(root.querySelector("textarea")?.value).toBe("new-draft.fixture.test");
    expect(root.textContent).not.toContain(savedMessage);
    expect(root.textContent).not.toContain(unconfirmedMessage);
    expect(write).toHaveBeenCalledTimes(1);
  } finally { currentSession = initial; await cleanSaveFixture(root); }
});
