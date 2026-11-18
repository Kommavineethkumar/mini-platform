import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY, draftFromPolicy, isEntry, normMyFederation, normOrgFederation, parseEntries, policyBody, policyDirty, policySummary, validatePolicy } from "./federation";
import { myFederation, orgFederation, putMyFederation, putOrgFederation } from "./portal";

describe("entries", () => {
  it("are the portal's grammar: a portal, one org on it, this portal's other orgs, or anyone", () => {
    for (const ok of ["*", "portal.example.com", "portal.example.com:8443", "portal.example.com/acme", "local", "local/beta", "127.0.0.1:7420"]) expect(isEntry(ok), ok).toBe(true);
    for (const bad of ["http://x.test", "x.test/a/b", "x.test/-a", "*/acme", "a b", "x.test:0", "x.test:99999", "-x.test", "x..test", ""]) expect(isEntry(bad), bad).toBe(false);
  });

  it("are cleaned and deduplicated, and the bad ones named", () => {
    expect(parseEntries(" Portal.Example.com/, portal.example.com\nLOCAL/Acme; http://x ")).toEqual({ entries: ["portal.example.com", "local/acme"], invalid: ["http://x"] });
    const d = { enabled: true, allow: "x.test, nope nope2 nope3 nope4/a/b", deny: "" };
    expect(validatePolicy({ ...d, allow: "x.test" })).toEqual({});
    expect(validatePolicy({ ...d, allow: "x.test/a/b" }).allow).toMatch(/x\.test\/a\/b/);
  });
});

describe("the form", () => {
  const saved = { enabled: true, allow: ["portal.example.com", "local/beta"], deny: ["portal.example.com/evil"] };
  it("round-trips the saved policy and sees changes", () => {
    const d = draftFromPolicy(saved);
    expect(policyBody(d)).toEqual(saved);
    expect(policyDirty(d, saved)).toBe(false);
    expect(policyDirty({ ...d, enabled: false }, saved)).toBe(true);
    expect(policyDirty({ ...d, deny: "" }, saved)).toBe(true);
    expect(policyDirty(draftFromPolicy(DEFAULT_POLICY), DEFAULT_POLICY)).toBe(false);
  });

  it("says in one line what gets through", () => {
    const on = { enabled: true, host: "mini.acme.com" };
    expect(policySummary({ enabled: false, host: null }, saved)).toMatch(/does not exchange/);
    expect(policySummary(on, DEFAULT_POLICY)).toMatch(/nobody outside/);
    expect(policySummary(on, { enabled: true, allow: ["*"], deny: ["bad.test"] })).toBe("Mail with any organization except bad.test.");
    expect(policySummary(on, saved)).toBe("Mail with portal.example.com, local/beta, except portal.example.com/evil.");
  });
});

describe("answers", () => {
  it("are read defensively", () => {
    expect(normOrgFederation(null)).toEqual({ portal: { enabled: false, host: null }, canEdit: false, policy: { enabled: false, allow: [], deny: [] } });
    expect(normOrgFederation({ portal: { enabled: true, host: "a.test" }, canEdit: true, policy: { enabled: true, allow: ["*", 3], deny: [], updatedAt: 5 } }))
      .toEqual({ portal: { enabled: true, host: "a.test" }, canEdit: true, policy: { enabled: true, allow: ["*"], deny: [], updatedAt: 5 } });
    expect(normMyFederation({ portal: { enabled: true, host: null }, receiveOrg: { id: "org_1", slug: "acme", name: "Acme" }, chosen: null, address: "user:u1" }))
      .toEqual({ portal: { enabled: true, host: null }, receiveOrg: { id: "org_1", slug: "acme", name: "Acme" }, chosen: null, address: "user:u1" });
  });

  it("have API calls for the section", () => {
    for (const f of [orgFederation, putOrgFederation, myFederation, putMyFederation]) expect(typeof f).toBe("function");
  });
});
