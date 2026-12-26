import { describe, expect, it } from "vitest";
import { ICONS } from "@mini/kit";
import { ADMIN_FOLD, NAV_ITEMS, groupLabel, hasTabs, isAdminItem, navFor, navFrom, navItemOf } from "./nav";
import { ORG_ROLES, RELEASE_READINESS_ENABLED, SECTIONS, canOpenSection, sectionsFor, type SectionDef } from "./perms";

/** The nav as "Label: tab, tab" lines, so a failure reads like the nav itself. */
const shape = (role: string | undefined, op = false) => navFor(role, op).map((n) => `${n.label}: ${n.sections.map((s) => s.id).join(", ")}`);

function navEntry(role: string, id: string) {
  const item = navFor(role).find(n => n.id === id);
  if (!item) throw new Error(`Missing ${id} navigation item for ${role}`);
  return item;
}

const ORG = [
  "Home: home", "Messages: messages", "Projects: projects", "People: people, workspaces, thanks",
  "Library: shared, announcements, knowledge, teambots", "Requests: requests", "Agent work: controlroom, jointruns, compute, rollouts",
];
const ADMIN = [
  "Overview: overview", "Approvals: approvals", "People and access: members, offboarding, groups, devices", "Workspaces: adminws",
  "Apps: catalog, appsettings", "Policies: policies, gateway", "Activity: audit", "Organisation: organisation",
];

describe("the nav model", () => {
  it("every section belongs to exactly one nav item, so every section id still routes", () => {
    const owned = NAV_ITEMS.flatMap((n) => n.sections);
    expect(new Set(owned).size).toBe(owned.length);
    for (const s of SECTIONS) expect(owned, s.id).toContain(s.id);
    for (const s of SECTIONS) expect(navItemOf(s.id)?.sections, s.id).toContain(s.id);
  });
  it("a nav item sits in the group of all its sections", () => {
    for (const n of NAV_ITEMS) for (const id of n.sections) {
      const def = SECTIONS.find((s) => s.id === id);
      if (def) expect(def.group, `${n.id} / ${id}`).toBe(n.group);
    }
  });
  it("nav ids are unique and every item has its own icon from the kit", () => {
    expect(new Set(NAV_ITEMS.map((n) => n.id)).size).toBe(NAV_ITEMS.length);
    expect(new Set(NAV_ITEMS.map((n) => n.icon)).size).toBe(NAV_ITEMS.length);
    for (const n of NAV_ITEMS) expect(Object.keys(ICONS), n.id).toContain(n.icon);
  });
  it("labels are sentence case", () => {
    for (const n of NAV_ITEMS) expect(n.label, n.id).toMatch(/^[A-Z][a-z]+( [a-z]+)*$/);
  });
  it("finds the nav item of a section", () => {
    expect(navItemOf("knowledge")?.id).toBe("library");
    expect(navItemOf("devices")?.id).toBe("access");
    expect(navItemOf("gateway")?.id).toBe("policies");
    expect(navItemOf("workspaces")?.id).toBe("people");
    expect(navItemOf("adminws")?.id).toBe("adminws");
    expect(navItemOf("home")?.id).toBe("home");
  });
});

describe("the nav by role", () => {
  it("a member sees seven items, with Agent work last", () => {
    for (const r of ["member", "developer", "", undefined]) expect(shape(r), String(r)).toEqual(ORG);
    expect(navFor("member")).toHaveLength(7);
    expect(navFor("member").at(-1)?.label).toBe("Agent work");
  });
  it("a guest sees the same org items as a member and nothing of Admin", () => {
    expect(shape("guest")).toEqual(ORG);
    expect(navFor("guest").some((n) => n.group !== "org")).toBe(false);
  });
  it("owner and admin see fifteen items", () => {
    for (const r of ["owner", "admin"]) {
      expect(shape(r), r).toEqual([...ORG, ...ADMIN]);
      expect(navFor(r)).toHaveLength(15);
    }
  });
  it("an approver sees Overview, Approvals, Apps with Catalog alone, and Activity", () => {
    expect(shape("approver")).toEqual([...ORG, "Overview: overview", "Approvals: approvals", "Apps: catalog", "Activity: audit"]);
    expect(hasTabs(navEntry("approver", "apps"))).toBe(false);
    expect(hasTabs(navEntry("admin", "apps"))).toBe(true);
  });
  it("Server is for the operator, whatever the org role, and comes last", () => {
    expect(shape("member", true)).toEqual([...ORG, "Server: server"]);
    expect(shape("owner", true)).toEqual([...ORG, ...ADMIN, "Server: server"]);
    expect(navFor("owner").some((n) => n.id === "server")).toBe(false);
  });
  it("shows exactly the sections the role may open, each once", () => {
    for (const r of [...ORG_ROLES, undefined]) for (const op of [false, true]) {
      const tabs = navFor(r, op).flatMap((n) => n.sections.map((s) => s.id));
      expect([...tabs].sort(), `${String(r)} ${op}`).toEqual(sectionsFor(r, op).map((s) => s.id).sort());
      for (const id of tabs) expect(canOpenSection(id, r, op)).toBe(true);
      for (const n of navFor(r, op)) expect(n.sections.length).toBeGreaterThan(0);
    }
  });
  it("only items with more than one permitted section have tabs", () => {
    expect(navFor("admin").filter(hasTabs).map((n) => n.label)).toEqual(["People", "Library", "Agent work", "People and access", "Apps", "Policies"]);
    expect(navFor("member").filter(hasTabs).map((n) => n.label)).toEqual(["People", "Library", "Agent work"]);
  });
  it("tab labels are the sections' own labels", () => {
    const tabs = (id: string) => navEntry("admin", id).sections.map((s) => s.label);
    expect(tabs("people")).toEqual(["People", "Workspaces", "Thanks"]);
    expect(tabs("library")).toEqual(["Shared", "Announcements", "Knowledge", "Team bots"]);
    expect(tabs("agentwork")).toEqual(["Agent runs", "Runs with partners", "Shared compute", "App rollouts"]);
    expect(tabs("access")).toEqual(["Members", "Offboarding", "Groups and roles", "Devices"]);
    expect(tabs("apps")).toEqual(["Catalog", "App settings"]);
    expect(tabs("policies")).toEqual(["Policies", "AI budgets"]);
    expect(tabs("adminws")).toEqual(["Workspaces"]);
    expect(tabs("activity")).toEqual(["Activity"]);
    expect(tabs("requests")).toEqual(["Requests"]);
  });
});

describe("Release readiness in the nav", () => {
  const releases: SectionDef = { id: "releases", label: "Release readiness", icon: "flag", group: "org" };
  it("is not a tab while the flag is off", () => {
    expect(RELEASE_READINESS_ENABLED).toBe(false);
    for (const r of [...ORG_ROLES, undefined]) for (const op of [false, true])
      expect(navFor(r, op).flatMap((n) => n.sections.map((s) => s.id))).not.toContain("releases");
  });
  it("is the last Agent work tab once the section is allowed (the flag on)", () => {
    const nav = navFrom([...sectionsFor("member"), releases]);
    expect(nav).toHaveLength(7);
    expect(nav.find((n) => n.id === "agentwork")?.sections.map((s) => s.label)).toEqual(["Agent runs", "Runs with partners", "Shared compute", "App rollouts", "Release readiness"]);
    expect(navItemOf("releases")?.id).toBe("agentwork");
  });
});

describe("the Admin row", () => {
  it("holds the admin and operator items and nothing of the organisation's", () => {
    expect(navFor("owner", true).filter(isAdminItem).map((n) => n.id)).toEqual(["overview", "approvals", "access", "adminws", "apps", "policies", "activity", "organisation", "server"]);
    expect(navFor("member").some(isAdminItem)).toBe(false);
  });

  it("is remembered under one fold id, and groups have plain headings", () => {
    expect(ADMIN_FOLD).toBe("nav-admin");
    expect(groupLabel("org", "Acme")).toBe("Acme");
    expect(groupLabel("admin", "Acme")).toBe("Admin");
    expect(groupLabel("operator", "Acme")).toBe("Operator");
  });
});
