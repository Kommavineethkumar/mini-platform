// Recipes in Mini's sidebar (flow TAB-30; CONTRACT § 3.4, capability `shell.sidebar`): the recipes that are running now
// and the ones run lately, one row per recipe, titles only. The worker publishes them after each run starts and ends and
// whenever the recipes change; picking a row sends `sidebar.activate` back here and the view opens that recipe.
// Pure and shared by the worker (the rows) and the views (the row id).
import type { SidebarEntry } from "@mini/types";
import { within } from "./clock";
import type { RunRecord } from "./core";

/** Rows for recipes run lately, besides the running ones. A handful. */
export const RECENT_IN_SIDEBAR = 5;
/** At most this many running rows. */
export const RUNNING_IN_SIDEBAR = 5;
/**
 * A running mark older than this is a run that ended without clearing it (the worker was stopped mid-run): it is shown no
 * longer, and the next publish drops it.
 */
export const RUNNING_STALE_MS = 30 * 60_000;

/** A run in progress, kept under `running:<runId>` from the start of its steps to its end. */
export interface RunningMark {
  runId: string; recipeId: string; at: number;
  /** For its record when it is cut off (cutOff.ts): whose run it is, how it began and when its call's time is up. */
  routineId?: string; via?: RunRecord["via"]; until?: number;
  /** "Run again" of a missed start: the host may fire the routine while it goes. */
  again?: boolean;
  /** A step of another recipe asked for it: that one, and the ones around it in turn (innerRuns.ts). */
  above?: string[];
}

const ROW = "recipe:";
/** The sidebar row of a recipe. */
export const rowId = (recipeId: string): string => `${ROW}${recipeId}`;
/** The recipe a row names, or undefined for any other id. */
export const recipeOfRow = (id: unknown): string | undefined => (typeof id === "string" && id.startsWith(ROW) && id.length > ROW.length ? id.slice(ROW.length) : undefined);

/** What the ids of the drafts' rows start with (src/ui/drafts.ts): the view that holds one publishes it, never the worker. */
export const DRAFT_ROW = "draft:";
/** The draft a row names, or undefined for any other id. */
export const draftOfRow = (id: unknown): string | undefined => (typeof id === "string" && id.startsWith(DRAFT_ROW) && id.length > DRAFT_ROW.length ? id.slice(DRAFT_ROW.length) : undefined);

/** Is this mark a run still going at `now`? */
export const isLive = (m: RunningMark, now: number): boolean => within(m.at, now, RUNNING_STALE_MS);

/** What a finished run's row says: a fixed word for its outcome, never the run's own text. */
export function outcomeWord(status: RunRecord["status"]): string | undefined {
  switch (status) {
    case "ok": return "Ran";
    case "partial": return "Partly done";
    case "error": return "Did not finish";
    case "handoff": return "Handed to the Agent";
    case "waiting": return "Waiting for your answer";
    default: return undefined;
  }
}

/**
 * The rows: running recipes first (newest start first, `state.loading`), then recipes run lately (newest run first), one
 * row per recipe, at most `RUNNING_IN_SIDEBAR` + `RECENT_IN_SIDEBAR`; among them a run that waits for the person comes first. A recipe whose title is unknown (deleted, hidden)
 * has no row; a skipped run (paused, held for Focus) is not a run of the recipe. Titles and fixed words only: no inputs,
 * outputs, prompts or summaries. A question of a recipe that another one runs is asked once, on the outer one's row. Pure, tested.
 */
export function recipeEntries(
  runs: readonly Pick<RunRecord, "recipeId" | "at" | "status" | "inside">[],
  running: readonly RunningMark[],
  titleOf: (recipeId: string) => string | undefined,
  now: number,
): SidebarEntry[] {
  const out: SidebarEntry[] = [];
  const seen = new Set<string>();
  const live = running.filter((m) => m && typeof m.recipeId === "string" && Number.isFinite(m.at) && isLive(m, now)).sort((a, b) => b.at - a.at);
  for (const m of live) {
    const title = m.recipeId && !seen.has(m.recipeId) ? titleOf(m.recipeId) : undefined;
    if (!title || out.length >= RUNNING_IN_SIDEBAR) continue;
    seen.add(m.recipeId);
    out.push({ id: rowId(m.recipeId), kind: "item", title, subtitle: "Running", lastActiveAt: m.at, state: { loading: true } });
  }
  let recent = 0;
  const done = runs.filter((r) => r && typeof r.recipeId === "string" && Number.isFinite(r.at) && r.status !== "skipped"
    && !(r.status === "waiting" && r.inside)).sort((a, b) => Number(b.status === "waiting") - Number(a.status === "waiting") || b.at - a.at);
  for (const r of done) {
    if (recent >= RECENT_IN_SIDEBAR) break;
    const title = r.recipeId && !seen.has(r.recipeId) ? titleOf(r.recipeId) : undefined;
    if (!title) continue;
    seen.add(r.recipeId);
    recent++;
    const word = outcomeWord(r.status);
    out.push({ id: rowId(r.recipeId), kind: "item", title, ...(word ? { subtitle: word } : {}), lastActiveAt: r.at, ...(r.status === "waiting" ? { state: { asks: true, unread: true } } : {}) });
  }
  return out;
}
