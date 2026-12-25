// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_ACCESS, accessBody, accessDirty, draftFromAccess, parseDomains, validateAccess } from "./access";
import { putOrgAccess } from "./portal";
import { PortalError } from "./host";
import type { OrgAccess } from "./types";

import { AccessSettings } from "./sections/AccessSettings";

const { load, write } = vi.hoisted(() => ({ load: vi.fn(), write: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ org: { id: "fixture-org" }, go: vi.fn() }) }));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), orgAccess: load, putOrgAccess: write }));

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
  write.mockResolvedValue({ access: saved, canEdit: true });
  try {
    await act(() => render(h(AccessSettings, {}), root));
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
    expect(write).toHaveBeenCalledExactlyOnceWith("fixture-org", { allowedDomains: ["research.example"] }, { allowedDomains: saved.allowedDomains });
  } finally {
    await act(() => render(null, root));
    root.remove();
    load.mockReset();
    write.mockReset();
  }
});

it("keeps the typed domains when a teammate saved others first, shows theirs, and saves on the second press", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  load.mockResolvedValue({ access: saved, canEdit: true });
  write.mockRejectedValueOnce(new PortalError("conflict", "Changed", 409, { reason: "field_conflict", field: "allowedDomains", current: ["theirs.example"], conflicts: { allowedDomains: ["theirs.example"] } }))
    .mockResolvedValue({ access: { ...saved, allowedDomains: ["mine.example"] }, canEdit: true });
  try {
    await act(() => render(h(AccessSettings, {}), root));
    await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
    const domains = root.querySelector("textarea");
    if (!domains) throw new Error("Missing access domain field");
    const save = () => act(async () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save access settings")?.click());
    await act(() => { domains.value = "mine.example"; domains.dispatchEvent(new Event("input", { bubbles: true })); });
    await save();
    await vi.waitFor(() => expect(root.textContent).toContain("Allowed email domains: theirs.example"));
    expect(domains.value).toBe("mine.example");
    await save();
    expect(write.mock.calls).toEqual([["fixture-org", { allowedDomains: ["mine.example"] }, { allowedDomains: saved.allowedDomains }], ["fixture-org", { allowedDomains: ["mine.example"] }, { allowedDomains: ["theirs.example"] }]]);
    await vi.waitFor(() => expect(root.textContent).not.toContain("theirs.example"));
  } finally {
    await act(() => render(null, root));
    root.remove();
    load.mockReset();
    write.mockReset();
  }
});
