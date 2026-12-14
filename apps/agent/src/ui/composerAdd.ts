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

// ---------------------------------------------------------------- PDF by path

/** The last part of a typed path, whether it was written with `/` or `\`: how a file chip is named. Empty when the path ends in a separator. */
export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? "";
}

/** The Reader's text action, when one is installed and only reads (the newest version): how a typed `.pdf` path gets its words. */
export function pdfSource(actions: readonly { id: string; sideEffect?: string }[]): string | undefined {
  return actions.filter((a) => /^reader\.text\.v\d+$/.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0]?.id;
}

/**
 * The chip text for what `reader.text.vN` answered: each page under a "[Page N]" heading, never longer than `max`.
 * The Reader budgets only the page text, so the headings and the closing note are made room for here, and a page
 * that does not fit is left out whole. Whenever text was left out, the last line says where it stops; that line is
 * never cut. With no room for any text (`max` under the note's length) the note alone is returned. Undefined when
 * there are no pages with words in them.
 */
export function pdfAttachText(output: unknown, max: number): string | undefined {
  const o = typeof output === "object" && output ? (output as Record<string, unknown>) : undefined;
  if (!o || !Array.isArray(o.pages)) return undefined;
  const blocks: { page: number; text: string }[] = [];
  for (const p of o.pages) {
    const r = typeof p === "object" && p ? (p as Record<string, unknown>) : undefined;
    if (!r || typeof r.page !== "number" || typeof r.text !== "string" || !r.text.trim()) continue;
    const label = tabText(r.label, 40);
    blocks.push({ page: r.page, text: `[Page ${r.page}${label && label !== String(r.page) ? ` (${label})` : ""}]\n${r.text}` });
  }
  if (!blocks.length) return undefined;
  const whole = blocks.map((b) => b.text).join("\n\n");
  const truncated = o.truncated === true;
  if (!truncated && whole.length <= max) return whole;
  const total = typeof o.totalPages === "number" ? o.totalPages : 0;
  const note = (page: number, partial: boolean) => `The PDF goes on: the text stops on page ${page} of ${Math.max(total, page)}${partial ? `, and page ${page} may be cut short` : ""}.`;
  const room = 2 + Math.max(...blocks.map((b) => note(b.page, true).length));
  let body = "";
  let kept = 0;
  for (const b of blocks) {
    const next = kept ? `${body}\n\n${b.text}` : b.text;
    if (next.length > max - room) break;
    body = next;
    kept++;
  }
  // The first page alone is too long: keep its start, and say the page may be cut short.
  const partial = !kept || (truncated && blocks.length === 1);
  const last = blocks[Math.max(kept - 1, 0)].page;
  if (!kept) body = blocks[0].text.slice(0, Math.max(max - room, 0)).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
  return body ? `${body}\n\n${note(last, partial)}` : note(last, partial);
}
