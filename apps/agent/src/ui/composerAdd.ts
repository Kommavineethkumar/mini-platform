/**
 * The composer's "Add to this message" menu and "/" list, as data (flows AGT-03 and AGT-30).
 *
 * - `attachedLine`: the line under the composer, "3 attached · about 9.8k tokens", sized by the same estimate the run's
 *   context review gives each attachment (`attachmentTokens`, AGT-18).
 * - `slashSkillFilter`, `hasTeamSkills`, `skillSource`: the All / Mine / Team chips over the "/" list and each skill's
 *   source label. Mine is every skill that is not a team skill (your skills folder and your installed apps).
 * - `savableLastRun`: the open chat's last run when it has finished and has a message to keep, for the list's
 *   "Save last run as skill…" row, which does what the run view's "Save as recipe" does (`saveRunMessage`).
 */
import { attachmentTokens } from "../core/context-review";
import { sourceLabel, usable, type SlashSuggestion } from "../core/skills";
import type { ContextAttachment, Run, SkillInfo } from "../core/types";
import { tokenText } from "./contextSummary";
import type { SavedRecipe } from "./uiState";

/** "3 attached · about 9.8k tokens"; empty when nothing is attached. */
export function attachedLine(attachments: readonly ContextAttachment[]): string {
  if (!attachments.length) return "";
  const tokens = attachments.reduce((n, a) => n + attachmentTokens(a), 0);
  return `${attachments.length} attached · ${tokenText(tokens)}`;
}

export type SlashFilter = "all" | "mine" | "team";
export const SLASH_FILTERS: [SlashFilter, string][] = [["all", "All"], ["mine", "Mine"], ["team", "Team"]];

export const isTeamSkill = (s: Pick<SkillInfo, "source">) => s.source.startsWith("team:");

/** The chips show only when a team skill can be typed. */
export const hasTeamSkills = (skills: readonly SkillInfo[]) => usable([...skills]).some(isTeamSkill);

/** The skill a "/" row names (the typed one, never a shadowed duplicate). */
const skillNamed = (name: string, skills: readonly SkillInfo[]) => usable([...skills]).find((k) => k.name === name);

/** Where a skill row comes from, in words: "from your skills folder", "from your team (halden)". */
export function skillSource(name: string, skills: readonly SkillInfo[]): string | undefined {
  const k = skillNamed(name, skills);
  return k ? `from ${sourceLabel(k.source, k.scope)}` : undefined;
}

/** All keeps every row; Mine and Team keep only the skills of that kind. */
export function slashSkillFilter(items: SlashSuggestion[], skills: readonly SkillInfo[], filter: SlashFilter): SlashSuggestion[] {
  if (filter === "all") return items;
  return items.filter((it) => {
    if (it.kind !== "skill") return false;
    const k = skillNamed(it.name, skills);
    return !!k && isTeamSkill(k) === (filter === "team");
  });
}

/** The open chat's last run, when it has finished and has a message to save; undefined otherwise. */
export function savableLastRun(s: { conv?: { lastRunId?: string } | null; runs?: Record<string, Run | undefined> }): Run | undefined {
  const id = s.conv?.lastRunId;
  const run = id ? s.runs?.[id] : undefined;
  if (!run?.prompt || run.status === "running" || run.status === "waiting") return undefined;
  return run;
}

/** The row's own words for the run it would save. */
export function lastRunTitle(run: Pick<Run, "title" | "prompt">): string {
  const t = (run.title || run.prompt).replace(/\s+/g, " ").trim();
  return t.length > 48 ? `${t.slice(0, 47)}…` : t;
}

/** What saving a run says once it is done: the same words wherever the save was started. */
export function saveRunMessage(r: SavedRecipe): string {
  if (r.where === "unconfirmed") return "Recipes didn’t confirm the save. Check Recipes before trying again.";
  return r.where === "recipes" ? `Saved “${r.title}” to Recipes` : r.where === "pending" ? "Saving the recipe waits for your OK in Requests" : `Saved “${r.title}” as a recipe`;
}
