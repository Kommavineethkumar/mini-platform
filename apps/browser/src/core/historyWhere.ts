// Which workspace a visit was in (Labs: History by workspace; docs/design/history-by-workspace.md). Mini keeps the pages of every
// workspace in one list; the Browser's own list is kept per workspace. A new visit says its workspace in Mini's list. An older one does
// not, and is only known to be from here when this workspace's own list has it: nothing is guessed. Pure; the live half is
// ../historyWhere.ts, the choice on the page is ../ui/HistoryWhere.tsx.
import { mergeHistory, sameVisitNear } from "./hostHistory";
import type { HistoryEntry } from "./types";

export interface HistoryPlaces {
  /** This workspace's visits, oldest first. */
  here: HistoryEntry[];
  /** Mini's visits that do not say their workspace and are not in this workspace's own list. */
  unplaced: HistoryEntry[];
  /** Some visit says it was in another workspace. */
  elsewhere: boolean;
}

export function historyPlaces(own: HistoryEntry[], host: readonly HistoryEntry[], workspace: string): HistoryPlaces {
  const known = sameVisitNear(own);
  return {
    here: mergeHistory(own, host.filter((h) => h.workspace === workspace)),
    unplaced: host.filter((h) => !h.workspace && !known(h)),
    elsewhere: host.some((h) => !!h.workspace && h.workspace !== workspace),
  };
}

/** The command the shell tells the Browser the person's workspaces with (ui/shell/src/frame/workspaceNamesFrames.ts). */
export const WORKSPACE_NAMES_COMMAND = "labs.workspaceNames";
const MAX_WORKSPACES = 500;
/** The workspaces the person can open now, by id. A name is empty while someone else may be looking. */
export type WorkspaceNames = ReadonlyMap<string, string>;
/** What the shell said, or null when the switch is off there or the message does not read. */
export function readWorkspaceNames(args: unknown): WorkspaceNames | null {
  const list = (args as { workspaces?: unknown } | null | undefined)?.workspaces;
  if (!Array.isArray(list)) return null;
  return new Map(list.slice(0, MAX_WORKSPACES).flatMap((w: { id?: unknown; name?: unknown } | null) =>
    (typeof w?.id === "string" && w.id ? [[w.id, typeof w.name === "string" ? w.name.trim().slice(0, 80) : ""] as const] : [])));
}

/** What a row in "All workspaces" says of its workspace: "" for this one and for one nobody noted. A workspace the person cannot open now is never named. */
export const placeWords = (h: Pick<HistoryEntry, "workspace">, here: string | undefined, names: WorkspaceNames | null): string =>
  !h.workspace || h.workspace === here ? "" : `in ${names?.get(h.workspace) || "another workspace"}`;

/** The line at the end of "This workspace" about the pages it cannot place, or "". */
export function unplacedLine(unplaced: readonly HistoryEntry[], now = Date.now()): string {
  if (!unplaced.length) return "";
  const day = new Date(unplaced.reduce((a, h) => Math.max(a, h.visitedAt), 0));
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() + 1);
  const from = day.getTime() > now ? "some earlier pages"
    : `some pages from before ${day.toLocaleDateString(undefined, { day: "numeric", month: "long", ...(day.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) })}`;
  return `Mini did not note the workspace of ${from}. They are under All workspaces.`;
}
/** The same, beside a deletion that leaves them. */
export const UNPLACED_STAY = "Pages Mini noted no workspace for stay under All workspaces.";
