// The side nav, one layer above sections. A nav item owns one or more sections (`perms.ts`); with more than one, the
// open page shows them as tabs. Who may open a section is still decided per section (`sectionsFor`): an item is listed
// when the person can open at least one of its sections, and offers only those. Pure data and helpers (unit-tested).
import { sectionsFor, type SectionDef, type SectionId } from "./perms";

export type NavId =
  | "home" | "messages" | "projects" | "people" | "library" | "requests" | "agentwork"
  | "overview" | "approvals" | "access" | "adminws" | "apps" | "policies" | "activity" | "organisation"
  | "server";

export type NavGroup = SectionDef["group"];

export interface NavItemDef { id: NavId; label: string; icon: string; group: NavGroup; sections: SectionId[] }

/** A nav item as one person sees it: only the sections they may open, in tab order. Never empty. */
export interface NavItem { id: NavId; label: string; icon: string; group: NavGroup; sections: SectionDef[] }

/** Every nav item, in nav order, with the sections it owns in tab order. Each section belongs to exactly one item. */
export const NAV_ITEMS: NavItemDef[] = [
  { id: "home", label: "Home", icon: "org", group: "org", sections: ["home"] },
  { id: "messages", label: "Messages", icon: "mail", group: "org", sections: ["messages"] },
  { id: "projects", label: "Projects", icon: "kanban", group: "org", sections: ["projects"] },
  { id: "people", label: "People", icon: "users", group: "org", sections: ["people", "workspaces", "thanks"] },
  { id: "library", label: "Library", icon: "book", group: "org", sections: ["shared", "announcements", "knowledge", "teambots"] },
  { id: "requests", label: "Requests", icon: "flag", group: "org", sections: ["requests"] },
  // `releases` is only in SECTIONS while RELEASE_READINESS_ENABLED is on, so it drops out of this item by itself.
  { id: "agentwork", label: "Agent work", icon: "zap", group: "org", sections: ["controlroom", "jointruns", "compute", "rollouts", "releases"] },
  { id: "overview", label: "Overview", icon: "grid", group: "admin", sections: ["overview"] },
  { id: "approvals", label: "Approvals", icon: "hand", group: "admin", sections: ["approvals"] },
  { id: "access", label: "People and access", icon: "user", group: "admin", sections: ["members", "offboarding", "groups", "devices"] },
  { id: "adminws", label: "Workspaces", icon: "layers", group: "admin", sections: ["adminws"] },
  { id: "apps", label: "Apps", icon: "box", group: "admin", sections: ["catalog", "appsettings"] },
  { id: "policies", label: "Policies", icon: "shield", group: "admin", sections: ["policies", "gateway"] },
  { id: "activity", label: "Activity", icon: "history", group: "admin", sections: ["audit"] },
  { id: "organisation", label: "Organisation", icon: "gear", group: "admin", sections: ["organisation"] },
  { id: "server", label: "Server", icon: "server", group: "operator", sections: ["server"] },
];

/** The nav items made from the sections a person may open (`allowed`, from `sectionsFor`). */
export function navFrom(allowed: SectionDef[]): NavItem[] {
  const out: NavItem[] = [];
  for (const def of NAV_ITEMS) {
    const sections = def.sections.flatMap((id) => allowed.filter((s) => s.id === id));
    if (sections.length) out.push({ id: def.id, label: def.label, icon: def.icon, group: def.group, sections });
  }
  return out;
}

/** The nav a person sees, in order: each item with the sections (tabs) they may open. */
export function navFor(role: string | undefined, isOperator = false): NavItem[] {
  return navFrom(sectionsFor(role, isOperator));
}

/** The nav item that owns a section. */
export function navItemOf(section: SectionId): NavItemDef | undefined {
  return NAV_ITEMS.find((n) => n.sections.includes(section));
}

/** True when the item shows a tab strip: the person can open more than one of its sections. */
export const hasTabs = (item: NavItem) => item.sections.length > 1;

/** Admin and operator items sit behind one "Admin" row in the nav, closed until opened or until something there waits. */
export const isAdminItem = (item: { group: NavGroup }) => item.group !== "org";

/** The fold (`fold.tsx`) that remembers whether the nav's Admin row is open. */
export const ADMIN_FOLD = "nav-admin";

/** A group's heading: the organisation's name, "Admin" or "Operator". */
export const groupLabel = (group: NavGroup, orgName: string) => (group === "org" ? orgName : group === "admin" ? "Admin" : "Operator");
