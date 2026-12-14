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

// ---------------------------------------------------------------- @tab

/** An open tab the "@" list can offer: its title and its site, never its address or its id as a label. */
export interface OpenTab { id: string; title: string; host: string }

/** One line of plain text: control, direction and zero-width characters dropped, spaces folded, cut to `max` with an ellipsis. */
export function tabText(s: unknown, max: number): string {
  const t = (typeof s === "string" ? s : "").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** Most tabs the "@" list reads in; the menu itself shows far fewer. */
const MAX_OPEN_TABS = 50;

/**
 * The person's tabs the "@" list may offer, from what `browser.tabs.list.v1` answered: web pages only, newest first.
 * Agent tabs and private tabs are never offered. A snoozed or sleeping tab is left out too, because reading it would end
 * the snooze or wake it. The address stays here: a row carries its site only.
 */
export function openTabsFrom(raw: unknown): OpenTab[] {
  const rows = typeof raw === "object" && raw ? (raw as { tabs?: unknown }).tabs : undefined;
  if (!Array.isArray(rows)) return [];
  const found: (OpenTab & { last: number })[] = [];
  for (const r of rows) {
    if (typeof r !== "object" || !r) continue;
    const t = r as Record<string, unknown>;
    if (typeof t.id !== "string" || !t.id || t.agent === true || t.private === true || t.snoozedUntil || t.sleeping === true) continue;
    let host: string;
    try {
      const u = new URL(String(t.url));
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      host = u.hostname.replace(/^www\./, "");
    } catch { continue; }
    found.push({ id: t.id, title: tabText(t.title, 60) || host, host, last: typeof t.lastActive === "number" ? t.lastActive : -Infinity });
  }
  return found.sort((a, b) => b.last - a.last).slice(0, MAX_OPEN_TABS).map(({ id, title, host }) => ({ id, title, host }));
}

/** What a tab that could not be read says, in words that never claim who decided (a Stop also reads as a denial). */
export function tabReadError(status: string, code?: string): string {
  if (status === "pending") return "Waiting for an answer in the Browser.";
  if (code === "not_found") return "That tab was closed.";
  if (code === "request_expired") return "There was no answer in time. Try again.";
  if (code === "request_denied" || code === "forbidden") return "That tab was not shared.";
  return "Could not read that tab.";
}
