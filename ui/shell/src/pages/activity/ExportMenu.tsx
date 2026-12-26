// "Export list": the events the list stands for, in three kinds of file. The page holds only what was scrolled to, so the rest of
// the log is read first, in the time and under the filters picked, and the button says how far it is.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ActivityEvent } from "@mini/types";
import { Button, MenuItem, Popover } from "@mini/kit";
import { api } from "../../api/client";
import { announce } from "../../state/announce";
import { plural } from "../common/format";
import { humanError } from "../common/errors";
import type { PageProps } from "../common/shell";
import { applyFilter, boundsOf, exportPayload, isLookUp, type Filter } from "./logic";
import { fileName, toReport, toTable, type ExportKind, type ExportWords } from "./exportFile";
import { askRunMarks } from "./runTitles";
import { taskOf } from "./stories";

const READ = 1000;
/** The most events one file holds. */
export const EXPORT_MAX = 20_000;
const MENU_W = 300;

/** Everything the filter lets through, newest first; `on` hears how many were found so far and says whether to go on. */
export async function readAll(f: Filter, lookUps: boolean, on: (found: number) => boolean): Promise<{ events: ActivityEvent[]; capped: boolean } | null> {
  const events: ActivityEvent[] = [];
  const { since, until } = boundsOf(f);
  let at: ActivityEvent | undefined;
  for (;;) {
    const read = await api.activity({ since, app: f.app || undefined, limit: READ, ...(at ? { before: at.at, beforeId: at.id } : until !== undefined ? { before: until } : {}) });
    for (const e of applyFilter(read, f)) if (lookUps || !isLookUp(e)) events.push(e);
    if (!on(events.length)) return null;
    if (events.length >= EXPORT_MAX) return { events: events.slice(0, EXPORT_MAX), capped: events.length > EXPORT_MAX || read.length >= READ };
    at = read[read.length - 1];
    if (!at || read.length < READ) return { events, capped: false };
  }
}

function save(name: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportMenu({ filter, lookUps, filters, words, disabled, toast }: { filter: Filter; lookUps: boolean; /** The filters in words, for the head of the report. */ filters: string; words: ExportWords; disabled: boolean; toast: PageProps["toast"] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [found, setFound] = useState<number | null>(null);
  const go = useRef(0);
  useEffect(() => () => { go.current++; }, []);
  const stop = () => { go.current++; setFound(null); announce("Stopped. No file was saved."); };
  const run = async (kind: ExportKind) => {
    setAt(null);
    const mine = ++go.current;
    setFound(0);
    try {
      const all = await readAll(filter, lookUps, (n) => { if (go.current !== mine) return false; setFound(n); return true; });
      if (!all || go.current !== mine) return;
      if (!all.events.length) { setFound(null); toast("There is nothing to save with these filters."); return; }
      const w = kind !== "json" && all.events.some((e) => taskOf(e)) ? { ...words, marks: new Map([...(words.marks ?? []), ...(await askRunMarks())]) } : words;
      if (go.current !== mine) return;
      setFound(null);
      if (kind === "json") { const f = exportPayload(all.events, words.names); save(f.name, f.body, "application/json"); }
      else if (kind === "table") save(fileName("csv"), toTable(all.events, w), "text/csv;charset=utf-8");
      else save(fileName("md"), toReport(all.events, w, { filters, capped: all.capped }), "text/markdown;charset=utf-8");
      toast(all.capped ? `Saved the newest ${all.events.length.toLocaleString()} events. Pick a shorter time for the older ones.` : `Saved ${plural(all.events.length, "event").replace(/^\d+/, (n) => Number(n).toLocaleString())}`);
    } catch (e) {
      if (go.current !== mine) return;
      setFound(null);
      toast(`Mini could not read all of the activity, so no file was saved. ${humanError(e)}`, { label: "Try again", run: () => { void run(kind); } }, "error");
    }
  };
  if (found !== null) return <Button icon="x" title="Stop, and save nothing" onClick={stop}>{found ? `Reading, ${found.toLocaleString()} so far` : "Reading…"}</Button>;
  return <>
    <Button icon="download" disabled={disabled} haspopup="menu" expanded={!!at} title="Save what the list shows as a file"
      onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, r.right - MENU_W), y: r.bottom + 4 }); }}>Export list</Button>
    {at && <Popover x={at.x} y={at.y} width={MENU_W} label="Export list" onClose={() => setAt(null)}>
      <MenuItem icon="doc" sub="A summary, what went wrong, then day by day" onClick={() => void run("report")}>Report to read</MenuItem>
      <MenuItem icon="grid" sub="A row for each event, for Excel or Sheets" onClick={() => void run("table")}>Spreadsheet (CSV)</MenuItem>
      <MenuItem icon="file" sub="The log as written, with every detail" onClick={() => void run("json")}>Full record (JSON)</MenuItem>
    </Popover>}
  </>;
}
