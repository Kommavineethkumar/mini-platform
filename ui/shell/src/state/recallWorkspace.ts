// Half-remembered in "Search this workspace" (labs.recall; command.html#recall lists SRC-20 among the flows it changes).
// The scoped search reads only the workspace in front (P8), so its "Layouts I had" and "Things I had" rows read only the
// layouts recorded there: a layout from another workspace never shows, and so never opens, from the scoped search.
// Pure: it reads the record it is given and keeps nothing. Widening to everything ("Search everything") shows the rest.
import type { RecallRecord } from "./layoutRecall";

/**
 * The record with only the layouts recorded in `workspace`. Undefined means no scope: the same record. An empty id is a
 * workspace like any other (the default one), never "every workspace".
 */
export function recallInWorkspace(r: RecallRecord, workspace: string | undefined): RecallRecord {
  if (workspace === undefined) return r;
  if (r.entries.every((e) => e.workspace === workspace)) return r;
  return { entries: r.entries.filter((e) => e.workspace === workspace) };
}

/** The heading over Half-remembered's rows in the scoped search: "What you had open in Design". */
export const scopedRecallTitle = (workspaceName: string | undefined): string => `What you had open in ${workspaceName?.trim() || "this workspace"}`;

/** What a screen reader hears for that heading, with the count: "What you had open in Design, 2 results". */
export const scopedRecallLabel = (workspaceName: string | undefined, count: number): string => `${scopedRecallTitle(workspaceName)}, ${count} ${count === 1 ? "result" : "results"}`;
