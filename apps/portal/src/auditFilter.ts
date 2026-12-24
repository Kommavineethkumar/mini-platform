// What the Activity page's one search field asks the portal for, and what it matches on the page. The portal knows only
// its own terms: `action` is a recorded name ("member.remove"), `target` a piece of a record id. It finds nothing for
// "Ana", "ana@acme.test" or "removed", which are the words the page shows, so those are looked for in the events already
// loaded. Pure, unit-tested in auditFilter.test.ts.
import { auditWords, isAuditNoun } from "./adminWords";
import { auditMatchesTarget } from "./csv";
import type { AuditRow } from "./types";

/** The recorded action or record id to ask the portal for, or neither when the text is words to look for here. */
export function portalTerms(text: string): { action?: string; target?: string } {
  const t = text.trim().toLowerCase();
  // The first part must be a word these pages know: "ana.lee" and "acme.test" are written the same way.
  if (/^[a-z_]+(\.[a-z_]+)+$/.test(t) && isAuditNoun(t.split(".")[0] ?? "")) return { action: t };
  return /^[a-z]+(_[a-z]+)*_[0-9a-f]{6,}$/.test(t) ? { target: t } : {};
}

/** True when every word typed is somewhere in the event: what was done ("Removed a member"), what it was about, or `words`, what else its line on the page says. */
export function eventMatches(r: AuditRow, text: string, words = ""): boolean {
  const did = `${auditWords(r.action)} ${r.action}`.toLowerCase();
  return text.trim().toLowerCase().split(/\s+/).every((w) => did.includes(w) || auditMatchesTarget(r, w, words));
}

export type AuditGroup = "all" | "people" | "work" | "apps" | "agents" | "devices" | "settings" | "other";

/** The chips over the log, in order, in plain words. */
export const AUDIT_GROUPS: readonly { value: AuditGroup; label: string }[] = [
  { value: "all", label: "All" },
  { value: "people", label: "People" },
  { value: "work", label: "Projects and tasks" },
  { value: "apps", label: "Apps" },
  { value: "agents", label: "Agents" },
  { value: "devices", label: "Devices and sign-in" },
  { value: "settings", label: "Policies and settings" },
  { value: "other", label: "Other" },
];

const GROUP_OF = new Map<string, Exclude<AuditGroup, "all">>(Object.entries({
  member: "people", invite: "people", access_review: "people", user: "people",
  workspace: "work", project: "work", project_update: "work", project_check: "work", milestone: "work", task: "work", board: "work",
  work_order: "work", deliverable: "work", decision: "work", escalation: "work", document_review: "work", portfolio: "work", release_record: "work", boundary_release: "work",
  listing: "apps", package: "apps", template: "apps", rollout: "apps", appconfig: "apps", kit: "apps",
  agent_request: "agents", agent_service: "agents", bot: "agents", skill: "agents", gateway: "agents", compute: "agents", handoff: "agents", joint_run: "agents", agent: "agents", playbook: "agents",
  device: "devices", auth: "devices", idp: "devices", sso: "devices",
  policy: "settings", access: "settings", org: "settings", portal: "settings", health: "settings", federation: "settings", webhook: "settings", webhook_inbox: "settings",
}));

/** The kind of activity a recorded action belongs to, from its first word. An action these pages do not know yet is "other". */
export function auditGroup(action: string): Exclude<AuditGroup, "all"> {
  return GROUP_OF.get(action.split(".")[0] ?? "") ?? "other";
}

/** How many of the rows are of each kind, for the counts on the chips. */
export function auditGroupCounts(rows: readonly { action: string }[]): Record<AuditGroup, number> {
  const n: Record<AuditGroup, number> = { all: rows.length, people: 0, work: 0, apps: 0, agents: 0, devices: 0, settings: 0, other: 0 };
  for (const r of rows) n[auditGroup(r.action)]++;
  return n;
}
