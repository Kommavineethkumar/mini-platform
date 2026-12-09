// "Layouts I had" in the palette (Half-remembered, labs.recall): the layouts recorded on this device that a query finds by
// app name, a cheap time word (yesterday, last week, tuesday, morning) or the room or workspace they stood in. Each row is
// "Bring back this layout"; picking it runs command `recall:<id>` (commands.ts hands that prefix to `runRecallCommand`).
// With the lab off there are no rows.
import type { PaletteItem } from "../state/rank";
import { labRecall } from "../state/labs";
import { recallApps, recallWhen, searchRecall } from "../state/layoutRecall";
import { shapeLabel } from "../state/savedLayouts";
import { recallAppName, recallRecord, restoreRecalled } from "../state/layoutRecallStore";
import { openOnStage } from "../state/stageMode";
import { paletteOpen } from "../state/store";

export const RECALL_PREFIX = "recall:";
/** At most this many rows, one per distinct layout. */
export const RECALL_ROWS = 5;

/** The palette's "Layouts I had" rows for `query` (none for an empty query or with the lab off). */
export function recallPaletteItems(query: string, now = Date.now()): PaletteItem[] {
  if (!labRecall.value || !query.trim()) return [];
  return searchRecall(recallRecord(now), query, now, { limit: RECALL_ROWS, appName: recallAppName }).map(({ entry: e, matched }) => ({
    id: `command:${RECALL_PREFIX}${e.id}`,
    kind: "view" as const,
    title: `Bring back this layout: ${recallApps(e, recallAppName)}`,
    sub: ["Layouts I had", recallWhen(e.at, now), shapeLabel(e), e.room ? `Room ${e.room}` : "", e.workspaceName ?? ""].filter(Boolean).join(" · "),
    // The words that found it, so the palette's own ranking keeps the row ("yesterday" is not in the title).
    keywords: ["layouts i had", "layout", "bring back", ...matched],
    icon: "refresh",
    data: { command: `${RECALL_PREFIX}${e.id}` },
  }));
}

/** Run `recall:<id>`. False for a name that is not one (or with the lab off). */
export function runRecallCommand(name: string): boolean {
  if (!name.startsWith(RECALL_PREFIX) || !labRecall.peek()) return false;
  const id = name.slice(RECALL_PREFIX.length);
  paletteOpen.value = false;
  openOnStage(() => { restoreRecalled(id); });
  return true;
}
