// Moving one project to another Portal (Prompt 37): the shapes of the export preview, the bundle
// and the import receipt, plus the pure rules the dialogs use. The portal does the real checks
// (format, version, integrity, who may read); this only gives early, plain-words answers.
// Wire format: crates/mini-portal/src/service/project_transfer.rs.

export const BUNDLE_FORMAT = "mini.project-export";
/** 2 added decision records (`payload.decisions`). */
export const BUNDLE_VERSION = 2;

/** Something the export leaves behind, with a reason the owner can read. */
export interface MoveExcluded { what: string; count?: number | null; reason: string }
/** A person on the source portal, by display name only (email stays behind). */
export interface MoveIdentity { sourceUserId: string; name: string; usedAs: string[] }
export interface PreviewArtifact { id: string; title: string; kind: string; eligible: boolean; selected: boolean; reason?: string | null }

/** `GET /projects/{p}/export`: what an export would carry and what stays behind. */
export interface ExportPreview {
  format: string; version: number;
  project: { id: string; name: string };
  counts: Record<string, number>;
  artifacts: PreviewArtifact[];
  identities: MoveIdentity[];
  excluded: MoveExcluded[];
  unavailableLinks: number;
}

export interface MoveManifest {
  format: string; version: number; exportId: string; createdAt: number; createdBy: string;
  source: { orgId: string; workspaceId: string; projectId: string; projectName: string };
  payloadSha256: string;
  counts: Record<string, number>;
  identities: MoveIdentity[];
  excluded: MoveExcluded[];
  unavailableLinks: number;
}
/** `POST /projects/{p}/export`: the file the owner carries to the other portal. */
export interface MoveBundle { manifest: MoveManifest; payload: unknown }

/** Source person → destination member id, or `null` to leave them behind. */
export type IdentityMap = Record<string, string | null>;
/** While mapping: `undefined` means "not decided yet", which blocks the import. */
export type IdentityChoice = Record<string, string | null | undefined>;

export interface ReceiptIdentity extends MoveIdentity { mappedTo: string | null }
export interface NotApplied { sourceUserId: string; as: string; taskSourceId?: string; reason: string }
export interface ImportReceipt {
  exportId: string; payloadSha256: string;
  source: MoveManifest["source"];
  project: { id: string; name: string; workspaceId?: string; leadUserId?: string | null };
  moved: Record<string, number>;
  expected: Record<string, number>;
  artifacts: { sourceId: string; id: string; title: string; link?: string | null }[];
  identities: ReceiptIdentity[];
  lead: { sourceUserId: string; mappedTo: string | null; applied: boolean; rule: string } | null;
  notApplied: NotApplied[];
  assigneesDropped: number;
  unavailableLinks: number;
  excluded: MoveExcluded[];
  grantsCarried: false;
  alreadyImported: boolean;
  access: { projectMembers: { userId: string; name: string; role: string }[]; inherited: string };
}

/** Plain words for a role a person played in the project. */
const USED_AS: Record<string, string> = { lead: "lead", assignee: "assignee", author: "check-in author" };
export const usedAsText = (usedAs: string[]): string => usedAs.map((u) => USED_AS[u] ?? u).join(", ");

/** Read a bundle file. Errors are sentences for the person who picked the file. */
export function parseBundle(text: string): { bundle: MoveBundle } | { error: string } {
  let raw: any;
  try { raw = JSON.parse(text); } catch { return { error: "This file is not a project export (it is not JSON)." }; }
  const m = raw?.manifest;
  if (!m || typeof m !== "object" || raw.payload === undefined) return { error: "This file is not a project export (no manifest and payload)." };
  if (m.format !== BUNDLE_FORMAT) return { error: "This file is not a Mini project export." };
  if (m.version !== BUNDLE_VERSION) return { error: `This export is version ${String(m.version)}; this Portal app reads version ${BUNDLE_VERSION}.` };
  if (!m.source || typeof m.exportId !== "string" || !Array.isArray(m.identities) || !Array.isArray(m.excluded)) return { error: "The export's manifest is incomplete." };
  return { bundle: raw as MoveBundle };
}

/** Everyone in the manifest starts undecided: nobody is mapped by name or email behind the owner's back. */
export const initialChoice = (ids: MoveIdentity[]): IdentityChoice => Object.fromEntries(ids.map((i) => [i.sourceUserId, undefined]));

/** People still to decide (map or leave behind). The import stays disabled until this is empty. */
export const undecided = (ids: MoveIdentity[], choice: IdentityChoice): MoveIdentity[] => ids.filter((i) => choice[i.sourceUserId] === undefined);

/** Roles in a decision record. The portal refuses to leave these people behind rather than rewrite who decided. */
export const DECISION_ROLES = ["decision owner", "decision author", "decider", "decision reviewer"];

/** People in a decision role who are set to be left behind; the import stays disabled until each one is mapped. */
export const mustBeMapped = (ids: MoveIdentity[], choice: IdentityChoice): MoveIdentity[] =>
  ids.filter((i) => choice[i.sourceUserId] === null && i.usedAs.some((u) => DECISION_ROLES.includes(u)));

/** The map the portal expects: every source person, each mapped or explicitly `null`. */
export function identityMap(ids: MoveIdentity[], choice: IdentityChoice): IdentityMap | null {
  if (undecided(ids, choice).length || mustBeMapped(ids, choice).length) return null;
  return Object.fromEntries(ids.map((i) => [i.sourceUserId, choice[i.sourceUserId] ?? null]));
}

/** The same destination member chosen for two different source people (allowed, but worth a second look). */
export function sharedTargets(choice: IdentityChoice): string[] {
  const seen = new Map<string, number>();
  for (const v of Object.values(choice)) if (v) seen.set(v, (seen.get(v) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([k]) => k);
}

/** Artifacts the owner can tick; the rest are listed with the reason they stay behind. */
export const eligibleArtifacts = (p: ExportPreview): PreviewArtifact[] => p.artifacts.filter((a) => a.eligible);

/** The file name for a bundle: the project name, readable, plus the export id so two exports never collide. */
export function bundleFileName(m: MoveManifest): string {
  const slug = m.source.projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "project";
  return `${slug}-${m.exportId}.miniproject.json`;
}

const COUNT_WORDS: Record<string, [string, string]> = {
  tasks: ["task", "tasks"], milestones: ["milestone", "milestones"], dependencies: ["dependency", "dependencies"],
  projectUpdates: ["check-in", "check-ins"], artifacts: ["shared artifact", "shared artifacts"],
  decisions: ["decision record", "decision records"],
};
const COUNT_ORDER = ["tasks", "milestones", "dependencies", "projectUpdates", "artifacts", "decisions"];
/** "3 tasks, 1 milestone, …" in a fixed order; keys the app does not know are kept at the end. */
export function countsText(c: Record<string, number>): string {
  const keys = [...COUNT_ORDER.filter((k) => k in c), ...Object.keys(c).filter((k) => !COUNT_ORDER.includes(k)).sort()];
  return keys.map((k) => { const n = c[k] ?? 0; const w = COUNT_WORDS[k]; return `${n} ${w ? w[n === 1 ? 0 : 1] : k}`; }).join(", ");
}

/** Counts where fewer arrived than the manifest promised (none after a clean import). */
export function shortfall(r: Pick<ImportReceipt, "moved" | "expected">): string[] {
  return Object.keys(r.expected).filter((k) => (r.moved[k] ?? 0) < (r.expected[k] ?? 0));
}

/** The three answers both owners need: what moved, what stayed behind, who has access now. */
export function receiptSummary(r: ImportReceipt): { moved: string; stayed: string[]; access: string[] } {
  const stayed = r.excluded.map((e) => (e.count != null ? `${e.what} (${e.count}): ${e.reason}` : `${e.what}: ${e.reason}`));
  if (r.unavailableLinks > 0) stayed.push(`${r.unavailableLinks} link${r.unavailableLinks === 1 ? "" : "s"} to things that did not move, marked unavailable`);
  const behind = r.identities.filter((i) => !i.mappedTo);
  if (behind.length) stayed.push(`People left unmapped: ${behind.map((i) => i.name).join(", ")}`);
  if (r.assigneesDropped > 0) stayed.push(`${r.assigneesDropped} task assignment${r.assigneesDropped === 1 ? "" : "s"} not applied (no mapping or no access here)`);
  if (r.lead && !r.lead.applied) stayed.push(`Lead not applied: ${r.lead.rule}`);
  const access = [
    ...r.access.projectMembers.map((m) => `${m.name} (${m.role})`),
    r.access.inherited,
    "No access was copied from the source portal.",
  ];
  return { moved: countsText(r.moved), stayed, access };
}
