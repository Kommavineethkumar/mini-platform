import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { AREAS, AREA_GROUPS, ENFORCEMENT, FIELDS, PORTAL_ENFORCEMENT, enforcementNote, enforcerOf, defaultValues, diffPolicy, formToJson, jsonToForm, policyDelta, splitPolicyRows, validate, STAIN_SLA_ERROR, adminWaitMinutes, stainToJson } from "./policy";

describe("policy form <-> json", () => {
  it("round-trips every area's defaults", () => {
    for (const a of AREAS) {
      const v = defaultValues(a.id);
      const json = formToJson(a.id, v);
      const back = jsonToForm(a.id, json);
      expect(back.warnings).toEqual([]);
      expect(formToJson(a.id, back.values, back.extra)).toEqual(json);
    }
  });

  it("keeps unknown keys untouched", () => {
    const f = jsonToForm("devices", { minVersion: "1.4.0", legacyFlag: { a: 1 } });
    expect(f.extra).toEqual({ legacyFlag: { a: 1 } });
    expect(formToJson("devices", f.values, f.extra)).toMatchObject({ minVersion: "1.4.0", legacyFlag: { a: 1 } });
  });

  it("a_portal_form_save_keeps_the_key", () => {
    // `models.allowedClaudeAccounts` is enforced by the host and has no form row yet, so saving the form must not drop it.
    const json = { allowedProviders: ["local"], allowedClaudeAccounts: ["acme.com", "ana@acme.com"] };
    const f = jsonToForm("models", json);
    expect(f.extra).toEqual({ allowedClaudeAccounts: ["acme.com", "ana@acme.com"] });
    expect(formToJson("models", f.values, f.extra)).toMatchObject({ allowedClaudeAccounts: ["acme.com", "ana@acme.com"] });
    expect(ENFORCEMENT).not.toHaveProperty("models.allowedClaudeAccounts");
  });

  it("falls back to defaults and warns on wrong types", () => {
    const f = jsonToForm("data", { auditRetentionDays: "lots", allowExport: "yes" });
    expect(f.values.auditRetentionDays).toBe(365);
    expect(f.values.allowExport).toBe(true);
    expect(f.warnings).toHaveLength(2);
    expect(jsonToForm("agent", "nope").warnings).toHaveLength(1);
    expect(jsonToForm("agent", null).warnings).toEqual([]);
  });

  it("cleans rules and tags", () => {
    const f = jsonToForm("agent", {
      highRisk: [{ action: " terminal.run git push ", decision: "admin", slaMinutes: 30 }, { action: "" }, "x", { action: "mail.send", decision: "weird", slaMinutes: -4 }],
      domains: ["*.acme.com", " *.acme.com ", ""],
    });
    expect(f.values.highRisk).toEqual([
      { action: "terminal.run git push", appliesTo: "Everyone", decision: "admin", routeTo: "approvers", slaMinutes: 30 },
      { action: "mail.send", appliesTo: "Everyone", decision: "admin", routeTo: "approvers", slaMinutes: 30 },
    ]);
    expect(f.values.domains).toEqual(["*.acme.com"]);
  });

  it("reads text from web pages as member, admin or blocked, member by default", () => {
    const member = { decision: "member", routeTo: "approvers", slaMinutes: 30 };
    expect(defaultValues("agent").stain).toEqual(member);
    expect(jsonToForm("agent", { stain: "blocked" }).values.stain).toEqual({ ...member, decision: "blocked", stored: "blocked" });
    const odd = jsonToForm("agent", { stain: "sometimes" });
    expect(odd.values.stain).toEqual(member);
    expect(odd.warnings).toHaveLength(1);
    expect(formToJson("agent", { ...defaultValues("agent"), stain: "admin" }).stain).toBe("admin");
    expect(enforcerOf("agent", "stain")).toBe("host");
  });

  it("reads the longer form of text from web pages the way the host does", () => {
    const stain = (v: unknown) => jsonToForm("agent", { stain: v });
    expect(stain({ decision: "admin", routeTo: "admins", slaMinutes: 15 }).values.stain).toMatchObject({ decision: "admin", routeTo: "admins", slaMinutes: 15 });
    expect(stain({ decision: "admin" }).values.stain).toMatchObject({ decision: "admin", routeTo: "approvers", slaMinutes: 30 });
    // stain_rule: an unknown route goes to the approvers, an SLA that is not a whole number above 0 is 30, the word is trimmed and folded
    const loose = stain({ decision: " Admin ", routeTo: "elsewhere", slaMinutes: -4 });
    expect(loose.values.stain).toMatchObject({ decision: "admin", routeTo: "approvers", slaMinutes: 30 });
    expect(loose.warnings).toEqual([]);
    expect(stain({ decision: "admin", slaMinutes: "15" }).values.stain).toMatchObject({ slaMinutes: 30 });
    expect(stain({ decision: "blocked", routeTo: "admins" }).values.stain).toMatchObject({ decision: "blocked" });
    const noDecision = stain({ routeTo: "admins" });
    expect(noDecision.values.stain).toMatchObject({ decision: "member" });
    expect(noDecision.warnings).toHaveLength(1);
    expect(stain(3).values.stain).toMatchObject({ decision: "member" });
  });

  it("saves text from web pages as the plain word unless Admin approves goes elsewhere or slower", () => {
    const save = (stain: unknown) => formToJson("agent", { ...defaultValues("agent"), stain: stain as never }).stain;
    expect(save({ decision: "admin", routeTo: "approvers", slaMinutes: 30 })).toBe("admin");
    expect(save({ decision: "member", routeTo: "admins", slaMinutes: 5 })).toBe("member");
    expect(save({ decision: "blocked", routeTo: "admins", slaMinutes: 5 })).toBe("blocked");
    expect(save({ decision: "admin", routeTo: "admins", slaMinutes: 30 })).toEqual({ decision: "admin", routeTo: "admins", slaMinutes: 30 });
    expect(save({ decision: "admin", routeTo: "approvers", slaMinutes: 120 })).toEqual({ decision: "admin", routeTo: "approvers", slaMinutes: 120 });
    // a stored string round-trips untouched, so existing orgs see no change
    expect(formToJson("agent", jsonToForm("agent", { stain: "admin" }).values).stain).toBe("admin");
    expect(diffPolicy("agent", { stain: "admin" }, { stain: { decision: "admin", routeTo: "approvers", slaMinutes: 30 } })).toEqual([]);
    expect(diffPolicy("agent", { stain: "admin" }, { stain: { decision: "admin", routeTo: "admins", slaMinutes: 15 } })).toEqual(["~ Text from web pages: Admin approves (approvers, answer within 30 min) → Admin approves (admins, answer within 15 min)"]);
  });
});

describe("validate", () => {
  it("accepts defaults", () => {
    for (const a of AREAS) expect(validate(a.id, defaultValues(a.id))).toEqual({});
  });
  it("takes no odd way of writing the agent's sites, which Mini reads all the same from a list published another way", () => {
    for (const odd of ["https://shop.example/", "shop.example.", "shop.example:443", "münchen.example", "not a site"]) expect(validate("agent", { ...defaultValues("agent"), domains: [odd] }).domains, odd).toBe(`"${odd}" is not a valid domain.`);
    // What is no text is shown, not taken for "any site": Mini holds agents to that list.
    expect(jsonToForm("agent", { domains: [" shop.example ", 3] }).values.domains).toEqual(["shop.example", "3"]);
  });
  it("flags bad numbers, versions, domains", () => {
    const d = defaultValues("devices");
    expect(validate("devices", { ...d, minVersion: "1.4" }).minVersion).toBeTruthy();
    expect(validate("devices", { ...d, blockAfterDays: 0 }).blockAfterDays).toBeTruthy();
    expect(validate("devices", { ...d, minVersion: "1.4.0", blockAfterDays: 7 })).toEqual({});
    expect(validate("agent", { ...defaultValues("agent"), domains: ["not a domain"] }).domains).toBeTruthy();
    expect(validate("browser", { ...defaultValues("browser"), blockedDomains: ["pastebin.com"] })).toEqual({});
  });
  it("needs one agent mode and one provider", () => {
    expect(validate("agent", { ...defaultValues("agent"), allowAsk: false, allowFull: false, allowRead: false }).allowAsk).toBeTruthy();
    expect(validate("models", { ...defaultValues("models"), allowedProviders: [] }).allowedProviders).toBeTruthy();
  });
  it("rejects duplicate or empty rule actions", () => {
    const r = { action: "a", appliesTo: "Everyone", decision: "admin" as const, routeTo: "approvers" as const, slaMinutes: 30 };
    expect(validate("agent", { ...defaultValues("agent"), highRisk: [r, r] }).highRisk).toMatch(/twice/);
    expect(validate("agent", { ...defaultValues("agent"), highRisk: [{ ...r, action: " " }] }).highRisk).toBeTruthy();
  });
  // `invoke` in crates/mini-host/src/dispatch.rs holds a request routed to the admins for `sla.clamp(1, 24 * 60).max(10)` minutes.
  it("refuses an SLA for text from web pages this Mac would not keep (10 minutes to 24 hours), only when an admin approves", () => {
    const err = (slaMinutes: number, decision = "admin") => validate("agent", { ...defaultValues("agent"), stain: { decision: decision as "admin", routeTo: "admins", slaMinutes } }).stain;
    for (const bad of [0, -5, 1, 9, 1441, 10_080, 10_081, Number.NaN, 10.5]) expect(err(bad), String(bad)).toBe(STAIN_SLA_ERROR);
    for (const ok of [10, 30, 45, 1440]) expect(err(ok), String(ok)).toBeUndefined();
    expect(err(0, "member")).toBeUndefined();
    expect(err(0, "blocked")).toBeUndefined();
    expect([-4, 1, 9, 10, 45, 1440, 1441, 10_080].map(adminWaitMinutes)).toEqual([10, 10, 10, 10, 45, 1440, 1440, 1440]);
    // An emptied or half-typed field is not a number of minutes: the host falls back to its default, and so does the wait shown.
    expect([Number.NaN, 10.5, Number.POSITIVE_INFINITY, null, undefined, "45"].map(adminWaitMinutes)).toEqual([30, 30, 30, 30, 30, 30]);
  });

  it("writes a stored rule back as it was when the draft is about another rule", () => {
    // Every spelling here is one `stain_rule` accepts; a save that only moves `allowFull` must not respell any of them.
    const spellings: unknown[] = [
      "member", "admin", "blocked", " Admin ", "BLOCKED",
      { decision: "admin" },
      { decision: "admin", routeTo: "approvers", slaMinutes: 30 },
      { decision: "admin", routeTo: "admins", slaMinutes: 15 },
      { decision: "admin", routeTo: "admins", slaMinutes: 15, note: "kept" },
      { decision: "admin", routeTo: "elsewhere", slaMinutes: -4 },
      { decision: "admin", slaMinutes: null },
      { decision: "admin", slaMinutes: 5 },
      { decision: "admin", routeTo: "admins", slaMinutes: 10_081 },
      { decision: "blocked", routeTo: "admins", slaMinutes: 15 },
      { decision: "member", routeTo: "admins", slaMinutes: 15 },
    ];
    for (const stored of spellings) {
      const form = jsonToForm("agent", { stain: stored, allowFull: true });
      expect(form.warnings, JSON.stringify(stored)).toEqual([]);
      const values = { ...form.values, allowFull: false };
      expect(validate("agent", values).stain, JSON.stringify(stored)).toBeUndefined();
      const saved = formToJson("agent", values, form.extra);
      expect(saved.stain, JSON.stringify(stored)).toEqual(stored);
      expect(saved.allowFull).toBe(false);
      expect(diffPolicy("agent", { stain: stored, allowFull: true }, saved).filter((l) => l.includes("Text from web pages"))).toEqual([]);
    }
  });

  it("respells a stored rule only once it is edited, and puts it back when the edit is undone", () => {
    const stored = { decision: "admin", routeTo: "admins", slaMinutes: 15, note: "kept" };
    const read = jsonToForm("agent", { stain: stored }).values.stain as { decision: string; routeTo: string; slaMinutes: number };
    expect(stainToJson({ ...read, slaMinutes: 45 })).toEqual({ decision: "admin", routeTo: "admins", slaMinutes: 45 });
    expect(stainToJson({ ...read, decision: "member" })).toBe("member");
    expect(stainToJson({ ...{ ...read, slaMinutes: 45 }, slaMinutes: 15 })).toEqual(stored);
    // An edit to a rule read out of range is held to the range; left alone it is not.
    const low = jsonToForm("agent", { stain: { decision: "admin", slaMinutes: 5 } }).values;
    expect(validate("agent", low).stain).toBeUndefined();
    expect(validate("agent", { ...low, stain: { ...(low.stain as object), slaMinutes: 6 } as never }).stain).toBe(STAIN_SLA_ERROR);
    // A value the host does not understand is reset, as the warning says.
    const odd = jsonToForm("agent", { stain: "sometimes" });
    expect(formToJson("agent", odd.values, odd.extra).stain).toBe("member");
  });
});

describe("diffPolicy", () => {
  it("lists changes in words", () => {
    const before = formToJson("agent", { ...defaultValues("agent"), domains: ["*.acme.io"] });
    const after = formToJson("agent", {
      ...defaultValues("agent"), allowFull: false, domains: ["*.acme.com"],
      highRisk: [{ action: "terminal.run git push", appliesTo: "Engineering", decision: "admin", routeTo: "approvers", slaMinutes: 30 }],
    });
    const lines = diffPolicy("agent", before, after);
    expect(lines).toContain("~ Make changes in Mini: on → off");
    expect(lines).toContain("+ Domains the agent may act on: *.acme.com");
    expect(lines).toContain("− Domains the agent may act on: *.acme.io");
    expect(lines.some((l) => l.startsWith("+ terminal.run git push"))).toBe(true);
    expect(diffPolicy("agent", after, after)).toEqual([]);
  });
  it("treats a missing policy as defaults", () => {
    expect(diffPolicy("data", undefined, formToJson("data", defaultValues("data")))).toEqual([]);
  });
});

describe("splitPolicyRows", () => {
  it("separates draft and latest published", () => {
    const s = splitPolicyRows([
      { version: 1, isDraft: false, json: {} }, { version: 3, isDraft: false, json: {} }, { version: 4, isDraft: true, json: {} },
    ]);
    expect(s.published?.version).toBe(3);
    expect(s.draft?.version).toBe(4);
    expect(s.history.map((r) => r.version)).toEqual([3, 1]);
  });
});

describe("field table", () => {
  it("has unique keys per area", () => {
    for (const a of AREAS) {
      const keys = FIELDS[a.id].map((f) => f.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe("publishing area", () => {
  it("uses the keys the portal server reads", () => {
    expect(Object.keys(formToJson("publishing", defaultValues("publishing"))).sort()).toEqual(["approverCanApproveOrg", "memberShare", "publishRequires"]);
    const f = jsonToForm("publishing", { publishRequires: "developer", approverCanApproveOrg: true, memberShare: false });
    expect(f.warnings).toEqual([]);
    expect(f.values).toEqual({ publishRequires: "developer", approverCanApproveOrg: true, memberShare: false });
    // A policy published before the switch existed lets members share, as the portal server reads it.
    expect(jsonToForm("publishing", { publishRequires: "member" }).values.memberShare).toBe(true);
    expect(validate("publishing", f.values)).toEqual({});
  });
});

describe("devices.allowDeveloperMode", () => {
  it("is a toggle that defaults to allowed and is enforced by the host", () => {
    const f = FIELDS.devices.find((x) => x.key === "allowDeveloperMode")!;
    expect(f.kind).toBe("toggle");
    expect(f.title).toBe("Developer mode");
    expect(defaultValues("devices").allowDeveloperMode).toBe(true);
    expect(enforcerOf("devices", "allowDeveloperMode")).toBe("host");
    // an organisation that switches it off publishes a real false, which the host reads
    const f2 = jsonToForm("devices", { allowDeveloperMode: false });
    expect(f2.warnings).toEqual([]);
    expect(formToJson("devices", f2.values).allowDeveloperMode).toBe(false);
  });
});

describe("notifications.details", () => {
  it("is a choice between each person and never, enforced by the host", () => {
    const f = FIELDS.notifications.find((x) => x.key === "details")!;
    expect(f.kind).toBe("select");
    expect(defaultValues("notifications").details).toBe("allow");
    expect(enforcerOf("notifications", "details")).toBe("host");
    expect(AREAS.some((a) => a.id === "notifications")).toBe(true);
    expect(formToJson("notifications", jsonToForm("notifications", { details: "never" }).values)).toEqual({ details: "never" });
  });
});

describe("background.allow", () => {
  it("is a toggle that defaults to allowed and is enforced by the host", () => {
    const f = FIELDS.background.find((x) => x.key === "allow")!;
    expect(f.kind).toBe("toggle");
    expect(defaultValues("background").allow).toBe(true);
    expect(enforcerOf("background", "allow")).toBe("host");
    expect(AREAS.some((a) => a.id === "background")).toBe(true);
    // an organisation that switches it off publishes a real false, which the host reads (both Background settings lock off)
    const f2 = jsonToForm("background", { allow: false });
    expect(f2.warnings).toEqual([]);
    expect(formToJson("background", f2.values)).toEqual({ allow: false });
  });
});

describe("top bar alerts (AK18)", () => {
  it("is a host-enforced toggle that defaults to on and round-trips", () => {
    expect(enforcerOf("topbar", "proactive")).toBe("host");
    expect(formToJson("topbar", jsonToForm("topbar", {}).values)).toEqual({ proactive: true });
    expect(formToJson("topbar", jsonToForm("topbar", { proactive: false }).values)).toEqual({ proactive: false });
  });
});

describe("every policy key says who enforces it", () => {
  const keys = AREAS.flatMap((a) => FIELDS[a.id].map((f) => `${a.id}.${f.key}`));
  it("has an entry for each form field and no entry without a field", () => {
    expect([...keys].sort()).toEqual([...Object.keys(ENFORCEMENT), ...Object.keys(PORTAL_ENFORCEMENT)].sort());
    for (const k of Object.keys(PORTAL_ENFORCEMENT)) expect(ENFORCEMENT[k], k).toBeUndefined();
  });
  it("labels the keys that are not enforced yet", () => {
    expect(enforcementNote("browser", "allowExtensions")).toBe("Not enforced yet.");
    expect(enforcementNote("data", "allowExport")).toBe("Not enforced yet.");
    expect(enforcementNote("data", "syncEnabled")).toBe("Not enforced yet.");
    expect(enforcementNote("agent", "highRisk")).toMatch(/Mini on members/);
    expect(enforcerOf("devices", "minVersion")).toBe("warn");
    expect(enforcerOf("publishing", "publishRequires")).toBe("portal");
    expect(enforcementNote("browser", "httpsOnly")).toMatch(/app/);
  });
  it("says so for the keys that now have a reader", () => {
    for (const [area, key] of [["agent", "domains"], ["data", "auditRetentionDays"], ["data", "blockSecretsInPrompts"], ["models", "defaultModel"]] as const) {
      expect(enforcerOf(area, key), `${area}.${key}`).toBe("host");
    }
    expect(enforcerOf("devices", "approval")).toBe("portal");
    expect(enforcementNote("devices", "approval")).toBe("Enforced by this portal.");
  });
  it("matches the host's ENFORCEMENT table (crates/mini-host/src/policy.rs)", () => {
    const src = readFileSync(new URL("../../../crates/mini-host/src/policy.rs", import.meta.url), "utf8");
    const block = /pub const ENFORCEMENT[^=]*=\s*&\[([\s\S]*?)\];/.exec(src)![1];
    const host = Object.fromEntries([...block.matchAll(/\("([^"]+)",\s*"([^"]+)"\)/g)].map((m) => [m[1], m[2]]));
    expect(host).toEqual(ENFORCEMENT);
  });
  it("round-trips the dashboard area", () => {
    const f = jsonToForm("dashboard", { startPage: "newtab", inlineApprovals: "off" });
    expect(f.warnings).toEqual([]);
    expect(formToJson("dashboard", f.values)).toEqual({ startPage: "newtab", inlineApprovals: "off", "audience.person": "full", "audience.locked": "full", "audience.presenting": "full", "audience.team": "full", proactive: "on" });
    // widget suggestions (AK10): on unless the organisation says off; the host reads it (`dashboard_proactive`)
    expect(formToJson("dashboard", jsonToForm("dashboard", { proactive: "off" }).values).proactive).toBe("off");
    expect(jsonToForm("dashboard", { proactive: "sometimes" }).warnings).toHaveLength(1);
    expect(enforcerOf("dashboard", "proactive")).toBe("host");
    // what widgets may show to each audience (AK9): a ceiling the host reads, flat dotted keys like the retention ones
    const a = jsonToForm("dashboard", { "audience.locked": "glance", "audience.team": "hidden" });
    expect(a.warnings).toEqual([]);
    expect(formToJson("dashboard", a.values)["audience.locked"]).toBe("glance");
    expect(formToJson("dashboard", a.values)["audience.team"]).toBe("hidden");
    expect(jsonToForm("dashboard", { "audience.locked": "sometimes" }).warnings).toHaveLength(1);
    expect(enforcerOf("dashboard", "audience.locked")).toBe("host");
    expect(jsonToForm("dashboard", { startPage: "elsewhere" }).warnings).toHaveLength(1);
  });
});

describe("devices.approval", () => {
  it("is the choice the portal reads: auto, if_compliant or manual", () => {
    const f = FIELDS.devices.find((x) => x.key === "approval")!;
    expect(f.kind === "select" && f.options.map((o) => o.value)).toEqual(["auto", "if_compliant", "manual"]);
    expect(formToJson("devices", { ...defaultValues("devices"), approval: "manual" }).approval).toBe("manual");
    expect("requireApproval" in formToJson("devices", defaultValues("devices"))).toBe(false);
  });
  it("shows an older stored `requireApproval` as the choice it meant, and does not write the old key back", () => {
    const on = jsonToForm("devices", { requireApproval: true, minVersion: "1.2.0" });
    expect(on.values.approval).toBe("manual");
    expect(on.warnings.join(" ")).toMatch(/older/);
    expect("requireApproval" in formToJson("devices", on.values, on.extra)).toBe(false);
    expect(jsonToForm("devices", { requireApproval: false }).values.approval).toBe("auto");
    // when both are there the form's own key wins and the leftover goes
    const both = jsonToForm("devices", { requireApproval: true, approval: "auto" });
    expect(both.values.approval).toBe("auto");
    expect(both.warnings).toEqual([]);
    expect("requireApproval" in formToJson("devices", both.values, both.extra)).toBe(false);
  });
});

describe("snapshot retention (owner decision 4)", () => {
  it("defaults to keeping snapshots until deleted, with no maximum", () => {
    const v = defaultValues("data");
    expect(v.defaultSnapshotRetentionDays).toBe(0);
    expect(v.maxSnapshotRetentionDays).toBe(0);
    expect(validate("data", v)).toEqual({});
  });
  it("round-trips and is applied by the portal", () => {
    const f = jsonToForm("data", { defaultSnapshotRetentionDays: 30, maxSnapshotRetentionDays: 90 });
    expect(f.warnings).toEqual([]);
    expect(formToJson("data", f.values)).toMatchObject({ defaultSnapshotRetentionDays: 30, maxSnapshotRetentionDays: 90 });
    expect(enforcerOf("data", "defaultSnapshotRetentionDays")).toBe("portal");
    expect(enforcementNote("data", "maxSnapshotRetentionDays")).toBe("Enforced by this portal.");
    expect(diffPolicy("data", { defaultSnapshotRetentionDays: 30 }, { defaultSnapshotRetentionDays: 14 })).toEqual(["~ Shared snapshots: keep for: 30 days → 14 days"]);
  });
  it("keeps the default within the maximum", () => {
    const v = { ...defaultValues("data"), maxSnapshotRetentionDays: 60 };
    expect(validate("data", { ...v, defaultSnapshotRetentionDays: 30 })).toEqual({});
    expect(validate("data", { ...v, defaultSnapshotRetentionDays: 90 }).defaultSnapshotRetentionDays).toMatch(/60 days or fewer/);
    expect(validate("data", { ...v, defaultSnapshotRetentionDays: 0 }).defaultSnapshotRetentionDays).toMatch(/60 days or fewer/);
    expect(validate("data", { ...v, maxSnapshotRetentionDays: -1 }).maxSnapshotRetentionDays).toMatch(/whole number/);
  });
});


describe("snapshot storage allowance", () => {
  it("defaults off and preserves a valid published byte limit", () => {
    expect(defaultValues("data").snapshotPayloadLimitBytes).toBe(0);
    const f = jsonToForm("data", { snapshotPayloadLimitBytes: 4096 });
    expect(formToJson("data", f.values).snapshotPayloadLimitBytes).toBe(4096);
    expect(enforcerOf("data", "snapshotPayloadLimitBytes")).toBe("portal");
    expect(validate("data", f.values)).toEqual({});
  });
  it("rejects negative and fractional limits", () => {
    const v = defaultValues("data");
    expect(validate("data", { ...v, snapshotPayloadLimitBytes: -1 }).snapshotPayloadLimitBytes).toBeTruthy();
    expect(validate("data", { ...v, snapshotPayloadLimitBytes: 1.5 }).snapshotPayloadLimitBytes).toBeTruthy();
  });
});

describe("policy area groups", () => {
  it("puts every area under exactly one of a few plain headings", () => {
    expect(AREA_GROUPS.map((g) => g.label)).toEqual(["Agent and AI", "Apps and publishing", "Devices and data", "Look and alerts"]);
    expect(AREA_GROUPS.flatMap((g) => g.areas.map((a) => a.id)).sort()).toEqual(AREAS.map((a) => a.id).sort());
    for (const g of AREA_GROUPS) expect(g.areas.length, g.label).toBeGreaterThan(0);
  });
});

describe("policyDelta", () => {
  it("says for each setting what it becomes and what it was", () => {
    const before = formToJson("agent", { ...defaultValues("agent"), domains: ["*.acme.io"], highRisk: [{ action: "git push", appliesTo: "Everyone", decision: "member", routeTo: "approvers", slaMinutes: 30 }] });
    const after = formToJson("agent", { ...defaultValues("agent"), allowFull: false, domains: ["*.acme.com"], stain: "admin", highRisk: [{ action: "git push", appliesTo: "Engineering", decision: "admin", routeTo: "admins", slaMinutes: 20 }] });
    expect(policyDelta("agent", before, after)).toEqual([
      { key: "allowFull", title: "Make changes in Mini", next: "off", was: "on" },
      { key: "highRisk", title: "Agents doing “git push”", next: "an admin decides within 20 min (Engineering)", was: "the person decides",
        rule: { was: { action: "git push", appliesTo: "Everyone", decision: "member", routeTo: "approvers", slaMinutes: 30 }, now: { action: "git push", appliesTo: "Engineering", decision: "admin", routeTo: "admins", slaMinutes: 20 } } },
      { key: "stain", title: "Text from web pages", next: "an approver decides within 30 min", was: "the person decides" },
      { key: "domains", title: "Domains the agent may act on", next: "adds *.acme.com; removes *.acme.io", was: "" },
    ]);
    expect(policyDelta("agent", after, after)).toEqual([]);
    expect(policyDelta("models", undefined, { maxTokensPerRun: 5000 })).toEqual([{ key: "maxTokensPerRun", title: "Token limit per run", next: "5000 tokens", was: "no limit" }]);
  });

  it("finds a difference exactly when the comparison behind the draft does", () => {
    for (const a of AREAS) for (const f of FIELDS[a.id]) {
      const was = defaultValues(a.id), now = { ...was, [f.key]: f.kind === "toggle" ? !f.default : f.kind === "select" ? f.options.find((o) => o.value !== f.default)?.value ?? "" : f.kind === "number" ? f.max : f.kind === "tags" || f.kind === "multi" ? [] : f.default };
      expect(policyDelta(a.id, was, now).length > 0, `${a.id}.${f.key}`).toBe(diffPolicy(a.id, was, now).length > 0);
    }
  });
});

describe("the words over each policy", () => {
  it("say in one short line what a policy and each of its settings do, and who notices", () => {
    for (const a of AREAS) {
      expect(a.blurb.length, a.id).toBeLessThanOrEqual(120);
      expect(a.affects, a.id).toMatch(/^(Everyone|People)/);
      for (const f of FIELDS[a.id]) {
        expect(f.sub, `${a.id}.${f.key}`).toBeTruthy();
        expect((f.sub ?? "").length, `${a.id}.${f.key}`).toBeLessThanOrEqual(150);
        expect(f.sub, `${a.id}.${f.key}`).not.toMatch(/SLA|payload|grants|ceiling|\bnative\b/);
      }
    }
  });
});
