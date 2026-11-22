// Which skills governed a run (Prompt 18): each run keeps the skills it was offered, read and invoked, with the version
// and portal scope each had at that moment. The record is written once per use and never refreshed, so a skill
// republished or retracted later leaves past runs saying what they actually followed.
import type { Run, RunSkill, SkillInfo, SkillUseKind } from "./types";

const MAX_RUN_SKILLS = 60;

type SkillRef = Pick<SkillInfo, "id" | "name" | "source" | "version" | "scope" | "scopeId">;

/** Adds `use` of `skill` to the run's record. A version already recorded for the id is kept: the first one governed. */
export function noteSkill(run: Pick<Run, "skills">, skill: SkillRef, use: SkillUseKind): void {
  if (!skill.id || !skill.name) return;
  const list = (run.skills ??= []);
  const known = list.find((s) => s.id === skill.id && (s.version === skill.version || skill.version === undefined || s.version === undefined));
  if (known) {
    if (!known.uses.includes(use)) known.uses.push(use);
    if (known.version === undefined && skill.version !== undefined) known.version = skill.version;
    return;
  }
  if (list.length >= MAX_RUN_SKILLS) return;
  list.push({
    id: skill.id,
    name: skill.name,
    source: skill.source,
    ...(skill.version !== undefined ? { version: skill.version } : {}),
    ...(skill.scope ? { scope: skill.scope } : {}),
    ...(skill.scopeId ? { scopeId: skill.scopeId } : {}),
    uses: [use],
  });
}

/** The output of `agent.skill.read.v1` as a skill reference, matched against the run's listed skills for anything missing. */
export function skillFromReadOutput(output: unknown, listed: SkillInfo[]): SkillRef | undefined {
  if (!output || typeof output !== "object") return undefined;
  const o = output as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name : "";
  const id = typeof o.id === "string" ? o.id : "";
  const known = listed.find((s) => (id ? s.id === id : s.name === name && !s.shadowed));
  if (!known && !id) return undefined;
  const version = typeof o.version === "number" ? o.version : known?.version;
  return {
    id: id || known!.id,
    name: name || known?.name || id,
    source: known?.source ?? (id.startsWith("team:") ? `team:${id.split(":")[1]}` : id.split(":")[0]),
    ...(version !== undefined ? { version } : {}),
    ...(known?.scope ? { scope: known.scope } : {}),
    ...(known?.scopeId ? { scopeId: known.scopeId } : {}),
  };
}

/**
 * How a recorded version compares with what the host lists now for the same context:
 * - `current`: the same version is still live;
 * - `superseded`: a newer version has been published since;
 * - `retracted`: that version is no longer live (the skill is gone, or the latest live version is older);
 * - `unversioned`: a profile or app skill, which has no portal version;
 * - `unknown`: the current list could not be loaded.
 */
export type RunSkillStatus = "current" | "superseded" | "retracted" | "unversioned" | "unknown";

export function runSkillStatus(recorded: RunSkill, current: SkillInfo[] | undefined): RunSkillStatus {
  if (recorded.version === undefined) return "unversioned";
  if (!current) return "unknown";
  const live = current.find((s) => s.id === recorded.id);
  if (!live || live.version === undefined || live.version < recorded.version) return "retracted";
  return live.version > recorded.version ? "superseded" : "current";
}

const USE_ORDER: SkillUseKind[] = ["invoked", "read", "listed"];

/** The skills worth showing first: invoked, then read, then only listed; by name within each. */
export function sortedRunSkills(list: RunSkill[] = []): RunSkill[] {
  const rank = (s: RunSkill) => Math.min(...s.uses.map((u) => USE_ORDER.indexOf(u)));
  return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
