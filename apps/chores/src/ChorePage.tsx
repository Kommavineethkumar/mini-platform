// One chore: when it is due, how often it really gets done, its notes, and every time it was done. Beside the list where there is
// room (App.tsx), else in a sheet over it.
import { AsideTime, Button, EmptyPanel, IconButton, ListRow, Skeleton, useDelayed, useKeepFocus, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { moveRows } from "./ChoreList";
import type { ChoreRow } from "./core";
import { capital, dateBeside, fullDate } from "./days";
import { menuAt, type MenuAt } from "./ChoreMenu";
import { useSettled } from "./motion";
import { useRowStops } from "@mini/kit/src/rowStops";
import type { Entry } from "./worker";
import { chores, explain } from "./useChores";
import { lastYear } from "./year";
import { YearPicture } from "./YearPicture";

const SHOWN = 12;
export const ALL = 4000;

export interface ChorePageProps { row: ChoreRow; today: string; version: number; onDone: (row: ChoreRow) => void; onDoneOn: (row: ChoreRow) => void; onResume: (row: ChoreRow) => void; onMenu: (at: MenuAt) => void; onEntry: (row: ChoreRow, entry: Entry) => void }

export function ChorePage({ row, today, version, onDone, onDoneOn, onResume, onMenu, onEntry }: ChorePageProps) {
  const [history, setHistory] = useState<Entry[] | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState(""), [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    chores.call("chores.last.v1", { id: row.id, limit: ALL }).then((r) => { if (live) { setHistory(r.history); setError(""); } }, (e) => { if (live) setError(explain(e)); });
    return () => { live = false; };
  }, [row.id, version, tries]);
  const page = useRef<HTMLDivElement>(null);
  useKeepFocus(page);
  const times = useRef<HTMLElement>(null), shown = all ? history : history?.slice(0, SHOWN);
  useRowStops(times);
  useListMotion(times, shown?.map((e) => e.date) ?? [], { ready: !!history });
  const state = useRef<HTMLParagraphElement>(null);
  useSettled(state, `${row.when} ${row.doneToday}`);
  const slow = useDelayed(!history);
  const paused = row.status === "paused", on = paused ? "" : dateBeside(row.due, today, row.when);
  const year = useMemo(() => (history ? lastYear(history.map((e) => e.date), today, row) : null), [history, today, row.every, row.unit]);
  const facts = [
    ["How often", capital(row.rhythm) + (row.season ? `, only ${row.season}` : "")],
    // Said once: by the line over the year where that has enough to go by.
    ["Really done", row.usually && (history || error) && !year?.usually ? `Usually ${row.usually}` : ""],
    ["Place", row.place ?? ""],
  ].filter(([, v]) => v);
  return (
    <div ref={page} class="ch-page">
      <p ref={state} class="ch-state">{capital(row.when)}{on && <span class="muted"> · {on}</span>}{row.doneToday && !paused ? <span class="muted"> · done today</span> : null}</p>
      <div class="ch-acts">
        {paused ? <Button onClick={() => onResume(row)}>Turn on again</Button>
          : <Button icon={row.doneToday ? "check" : undefined} disabled={row.doneToday} onClick={() => onDone(row)}>{row.doneToday ? "Done today" : "Done"}</Button>}
        <Button haspopup="dialog" onClick={() => onDoneOn(row)}>Done on another day</Button>
        {!paused && <Button haspopup="menu" onClick={(e) => onMenu(menuAt(e, row, "not-now"))}>Not now</Button>}
        <IconButton icon="more" label={`More for ${row.name}`} haspopup="menu" onClick={(e) => onMenu(menuAt(e, row))} />
      </div>
      {!paused && row.due && <AsideTime host={mini} date={{ id: row.id, title: row.name, day: row.due < today ? today : row.due, open: { view: "main", params: { chore: row.id } } }} />}
      <dl class="ch-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {row.notes && <section><h3 class="ch-group mini-home-label">Notes</h3><p class="ch-notes">{row.notes}</p></section>}
      {year && <YearPicture year={year} />}
      <section ref={times}>
        <h3 class="ch-group mini-home-label">History</h3>
        {error ? <EmptyPanel size="compact" kind="error" title="The history could not be read" body={error} action={{ label: "Try again", onClick: () => setTries((n) => n + 1) }} /> : !history ? slow && <Skeleton height={34} />
          : history.length === 0 ? <p class="muted ch-none">No dates yet. Press Done once it is done, or give the day it was last done.</p>
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          : <ul class="ch-history" role="list" onKeyDown={moveRows}>{shown?.map((e) => (
              <li key={e.date} data-flip-key={e.date}><ListRow wrap data-col="open" title={fullDate(e.date)} sub={e.note} meta="Change" aria-label={`Change ${fullDate(e.date)}${e.note ? `, ${e.note}` : ""}`} onClick={() => onEntry(row, e)} /></li>
            ))}</ul>}
        {history && history.length > SHOWN && !all && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show all ${history.length}`}</Button>}
      </section>
    </div>
  );
}
