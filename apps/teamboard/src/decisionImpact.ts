// The exact, already authorized decision read is the only source of impact evidence.
import { isTeamWorkspace } from "@mini/types/workspace";
import type { Task } from "./core";
import type { DecisionRecord, DecisionVersion, ReviewedWork } from "./decisions";

const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(v);
const versionNumber = (v: number) => Number.isSafeInteger(v) && v > 0;

type Context = { account?: string; org?: string; workspace?: string; project?: string } | null | undefined;
export type DecisionImpactScope = { account: string; workspace: string; project: string; task: string; key: string };

export function decisionImpactScope(c: Context, t: Task, actor: string): DecisionImpactScope | undefined {
  // Portal task rows carry their organization even though older/personal Board task types do not require it.
  const org = (t as Task & { orgId?: string }).orgId;
  if (!isTeamWorkspace(c) || !id(c.account) || !id(org) || !id(actor) || !id(t.id) ||
      !id(t.workspaceId) || !id(t.projectId) || c.workspace !== `${c.account}/${t.workspaceId}` ||
      (c.org !== org && c.org !== `${c.account}/${org}`) ||
      (c.project !== t.projectId && c.project !== `${c.account}/${t.projectId}`)) return;
  return { account: c.account, workspace: t.workspaceId, project: t.projectId, task: t.id,
    key: JSON.stringify([c.account, org, c.workspace, t.projectId, t.id, actor]) };
}

export type DecisionImpactBinding = { version: number; base: number; proof: string };

// Keep read permissions on evidence out of the identity: the same immutable version can gain or lose readable links.
function revisionProof(v: DecisionVersion) {
  if (!id(v.createdBy?.id) || !id(v.owner?.id) || !Number.isSafeInteger(v.createdAt) || v.createdAt < 0 ||
      typeof v.outcome !== "string" || !v.outcome.trim() || typeof v.rationale !== "string" ||
      (v.reviewDate !== null && typeof v.reviewDate !== "string") || !Array.isArray(v.evidence) ||
      v.evidence.some(e => !id(e?.id) || (e.kind !== "task" && e.kind !== "snapshot"))) return;
  return JSON.stringify([v.taskId, v.version, v.baseVersion, v.createdAt, v.createdBy.id, v.owner.id, v.outcome,
    v.rationale, v.reviewDate, v.evidence.map(e => [e.kind, e.id])]);
}

export function decisionImpactBinding(value: unknown, s: DecisionImpactScope, version: number): DecisionImpactBinding | undefined {
  const rec = value as DecisionRecord | null;
  if (rec?.decision?.taskId !== s.task || rec.decision.workspaceId !== s.workspace || rec.decision.projectId !== s.project ||
      !Array.isArray(rec.versions) || !versionNumber(version)) return;
  const base = rec.current;
  if (!base || base.taskId !== s.task || !versionNumber(base.version) || base.status !== "approved" ||
      base.current !== true || base.superseded !== false || version <= base.version) return;
  const bases = rec.versions.filter(v => v?.version === base.version);
  const choices = rec.versions.filter(v => v?.version === version);
  const knownBase = bases[0], proposed = choices[0];
  if (bases.length !== 1 || !knownBase || knownBase.status !== "approved" || knownBase.current !== true ||
      choices.length !== 1 || !proposed || proposed.taskId !== s.task || proposed.baseVersion !== base.version ||
      proposed.status !== "suggested" || proposed.canDecide !== true || proposed.stale !== false ||
      proposed.current !== false || proposed.superseded !== false) return;
  const before = revisionProof(base), after = revisionProof(proposed);
  if (before && after && revisionProof(knownBase) === before) return { version, base: base.version, proof: JSON.stringify([before, after]) };
}

export type ImpactWork = { id: string; title: string };

export function confirmedAffectedWork(value: unknown, scope: DecisionImpactScope, expected: DecisionImpactBinding): ImpactWork[] | undefined {
  const actual = decisionImpactBinding(value, scope, expected.version);
  if (!actual || actual.base !== expected.base || actual.proof !== expected.proof) return;
  const rows = (value as DecisionRecord).reviewedWork;
  if (!Array.isArray(rows)) return;
  const visible = new Map<string, ImpactWork>();
  for (const row of rows as (ReviewedWork & { readable?: unknown })[]) {
    if (!row || (row.kind !== "task" && row.kind !== "snapshot") || !versionNumber(row.version) || typeof row.stillApplies !== "boolean") return;
    if (row.kind !== "task" || row.version !== expected.base || !row.stillApplies || row.readable === false) continue;
    if ((row.readable !== undefined && row.readable !== true) || !id(row.id) || typeof row.title !== "string" || !row.title.trim()) return;
    const earlier = visible.get(row.id);
    if (earlier && earlier.title !== row.title) return;
    if (!earlier) visible.set(row.id, { id: row.id, title: row.title });
  }
  return [...visible.values()];
}
