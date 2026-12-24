// "Compare in a reading table" (@mini/sdk/readingTable): the PDFs of this workspace as the rows of a table in Notes, from the start
// screen and from the excerpts picked in Study. Offered only where Notes makes such tables (its switch in Labs), which is asked with
// nothing of a PDF in the question. On the press Notes gets the paths and titles, and the person ticks the ones to compare there.
import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import { START_TABLE, readingTablesOn, startReadingTable, type TableHost } from "@mini/sdk/readingTable";

export interface TableDoc { path: string; title?: string }
const host = mini as unknown as TableHost & typeof mini;

export function compareInTable(docs: readonly TableDoc[], pick = false): boolean {
  return startReadingTable(host, docs.map((d) => ({ kind: "document" as const, path: d.path, ...(d.title ? { title: d.title } : {}) })), pick);
}

/** Whether tables can be made here; asked again when an app or its switch may have changed. */
export function useReadingTables(want: boolean): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!want) return;
    let live = true;
    const ask = () => void Promise.resolve().then(() => readingTablesOn(host)).then((yes) => { if (live) setOn(yes); }, () => {});
    ask();
    window.addEventListener("focus", ask);
    const off = (mini as Partial<typeof mini>).on?.("apps.changed", ask);
    return () => { live = false; window.removeEventListener("focus", ask); off?.(); };
  }, [want]);
  return want && on;
}

/** On the start screen, once there are two PDFs to compare. */
export function CompareRow({ docs }: { docs: readonly TableDoc[] }) {
  const paths = new Set(docs.map((d) => d.path)), on = useReadingTables(paths.size > 1);
  return on ? <div class="compare-row"><Button size="sm" kind="ghost" icon="grid" onClick={() => compareInTable(docs, true)}>{START_TABLE}</Button></div> : null;
}
