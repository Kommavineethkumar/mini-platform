// What the Activity page's two text filters ask the portal for, and what they match on the page. The portal knows only
// its own terms: `action` is a recorded name or the first part of one ("member.remove", "member"), `target` a kind of
// thing or a piece of its record id. It finds nothing for "Ana", "ana@acme.test" or "removed", which are the words the
// page shows, so those are looked for in the events already loaded. Pure, unit-tested in auditFilter.test.ts.
import { auditWords, isAuditNoun } from "./adminWords";

/** The recorded name to ask the portal for, or undefined when the text is plain words to look for here. `linked` is the filter a link opened the page with: always the portal's own term. */
export function serverAction(text: string, linked?: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  if (t === linked?.trim()) return t;
  const low = t.toLowerCase();
  return isAuditNoun(low) || /^[a-z_]+(\.[a-z_]+)+$/.test(low) ? low : undefined;
}

/** The kind of thing or the record id to ask the portal for, or undefined when the text is a name or an email to look for here. */
export function serverTarget(text: string, linked?: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  if (t === linked?.trim()) return t;
  const low = t.toLowerCase();
  return isAuditNoun(low) || /^[a-z]+(_[a-z]+)*_[0-9a-f]{6,}$/.test(low) ? low : undefined;
}

/** True when every word typed is in what the page says for an action ("Removed a member") or in its recorded name. */
export function matchesAction(action: string, text: string): boolean {
  const hay = `${auditWords(action)} ${action}`.toLowerCase();
  return text.trim().toLowerCase().split(/\s+/).every((w) => hay.includes(w));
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
