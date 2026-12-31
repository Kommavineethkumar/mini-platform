// The "More" menu of a person, on their row and on their page.
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { PersonRow } from "./core";
import { type Every, RHYTHMS } from "./days";
import { capital } from "./glances";

export type MenuAsk = "today" | "another-day" | "week" | "month" | "back" | "plan" | "countdown" | "edit" | "delete";
export interface MenuAt { x: number; y: number; row: PersonRow }

const WIDTH = 230;
/** Under the button that opened it, its right edge in line with the button's. */
export function menuAt(e: MouseEvent, row: PersonRow): MenuAt {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.right - WIDTH, y: r.bottom + 4, row };
}

export function PersonMenu({ at: { x, y, row }, plans, onAsk, onEvery, onClose }: { at: MenuAt; /** How often to talk to them, chosen here. */ onEvery: (row: PersonRow, every: Every | "none") => void; /** Schedule is here to put a talk in. */ plans: boolean; onAsk: (what: MenuAsk, row: PersonRow) => void; onClose: () => void }) {
  const ask = (what: MenuAsk) => () => { onClose(); onAsk(what, row); };
  const [often, setOften] = useState(false), rows = useRef<HTMLDivElement>(null);
  // The row that was pressed is gone: the keyboard goes to what is chosen now, else to the first.
  useEffect(() => { if (often) (rows.current?.querySelector<HTMLElement>('[aria-current="true"]') ?? rows.current?.querySelector<HTMLElement>("button"))?.focus(); }, [often]);
  if (often) return (
    <Popover key="often" x={x} y={y} width={WIDTH} onClose={onClose} label={`How often to talk to ${row.name}`}>
      <div ref={rows}>
        {RHYTHMS.map((r) => <MenuItem key={r.id} check={row.every === r.id} onClick={() => { onClose(); if (row.every !== r.id) onEvery(row, r.id); }}>{capital(r.text)}</MenuItem>)}
        {row.every && <><MenuSep /><MenuItem onClick={() => { onClose(); onEvery(row, "none"); }}>No set time</MenuItem></>}
      </div>
    </Popover>
  );
  return (
    <Popover x={x} y={y} width={WIDTH} onClose={onClose} label={`More for ${row.name}`}>
      {!row.talkedToday && <MenuItem icon="chat" onClick={ask("today")}>Talked today</MenuItem>}
      <MenuItem icon="history" onClick={ask("another-day")}>Talked on another day…</MenuItem>
      {plans && <MenuItem icon="cal" onClick={ask("plan")}>Plan a time to talk…</MenuItem>}
      {row.birthday && <MenuItem icon="clock" onClick={ask("countdown")}>Count down to the birthday</MenuItem>}
      {row.hello && <><MenuItem icon="clock" onClick={ask("week")}>Not now, for a week</MenuItem><MenuItem icon="clock" onClick={ask("month")}>Not now, for a month</MenuItem></>}
      {row.later && <MenuItem icon="refresh" onClick={ask("back")}>Show under Say hello again</MenuItem>}
      <MenuSep />
      <MenuItem icon="refresh" onClick={() => setOften(true)}>How often to talk…</MenuItem>
      <MenuItem icon="edit" onClick={ask("edit")}>Edit…</MenuItem>
      <MenuItem icon="trash" danger onClick={ask("delete")}>Delete</MenuItem>
    </Popover>
  );
}
