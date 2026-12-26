// What opens over the calendar: a card's menu, "Move to another day…", every row of a full day; and what stands there when the table
// has no dates to go by.
import { Button, Dialog, EmptyPanel, Field, MenuItem, MenuSep, Popover } from "@mini/kit";
import { useState } from "preact/hooks";
import type { ViewProps } from "../registry";
import { refOf, TABLE } from "../look";
import { type CardActs, Cards, type Deck, wordsOn } from "./Card";
import { dayAt, dayName, shortDay } from "./months";

export function CardMenu({ at, from, dated, movable, onOpen, onTable, onMove, onDays, onNone, onClose }: { at: { x: number; y: number }; from: HTMLElement; dated: boolean; movable: boolean; onOpen?: () => void; onTable: () => void; onMove: () => void; onDays: (by: number) => void; onNone: () => void; onClose: () => void }) {
  const row = (act: () => void) => () => { onClose(); act(); };
  return (
    <Popover x={at.x} y={at.y} width={240} label="Row" from={from} onClose={onClose}>
      {onOpen && <MenuItem icon="popout" onClick={row(onOpen)}>Open</MenuItem>}
      <MenuItem icon="grid" onClick={row(onTable)}>Show in the table</MenuItem>
      {movable && <>
        <MenuSep />
        <MenuItem icon="cal" onClick={row(onMove)}>{dated ? "Move to another day…" : "Choose a day…"}</MenuItem>
        {dated && <>
          <MenuItem icon="right" shortcut="Alt+→" onClick={row(() => onDays(1))}>A day later</MenuItem>
          <MenuItem icon="down" shortcut="Alt+↓" onClick={row(() => onDays(7))}>A week later</MenuItem>
          <MenuSep />
          <MenuItem icon="x" onClick={row(onNone)}>Take the date off</MenuItem>
        </>}
      </>}
    </Popover>
  );
}

/** The day a date field says, or null while it is no day a person means. */
const dayIn = (v: string): number | null => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return m && Number(m[1]) >= 1000 ? dayAt(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null; };

export function MoveDialog({ title, start, says, onMove, onClose }: { title: string; /** "2026-04-03" */ start: string; /** What the cell will read. */ says: (day: number) => string; onMove: (day: number) => void; onClose: () => void }) {
  const [value, setValue] = useState(start), [tried, setTried] = useState(false), day = dayIn(value);
  const go = () => { setTried(true); if (day !== null) onMove(day); };
  return (
    <Dialog title="Move to another day" sub={title.length > 90 ? `${title.slice(0, 89)}…` : title} width={360} typed={[value]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={go}>Move</Button></>}>
      <Field label="Day" type="date" value={value} onInput={setValue} onEnter={go} autoFocus error={tried && day === null ? "Choose a real day." : undefined} hint={day === null ? undefined : `${dayName(day)}. The cell will say “${says(day)}”.`} />
    </Dialog>
  );
}

/** Any day, typed or picked: a year away is one press and not twelve. */
export function GoTo({ start, at, onGo, onClose }: { start: string; at: { x: number; y: number }; onGo: (day: number) => void; onClose: () => void }) {
  const [value, setValue] = useState(start), [tried, setTried] = useState(false), day = dayIn(value);
  const go = () => { setTried(true); if (day !== null) onGo(day); };
  return (
    <Popover x={at.x} y={at.y} width={240} role="dialog" label="Go to a day" onClose={onClose}>
      <div class="cal-go"><Field label="Go to a day" type="date" value={value} onInput={setValue} onEnter={go} autoFocus error={tried && day === null ? "Choose a real day." : undefined} /><Button kind="primary" onClick={go}>Go</Button></div>
    </Popover>
  );
}

export function DayRows({ day, rows, deck, acts, movable, at, onAdd, onClose }: { day: number; rows: readonly number[]; deck: Deck; acts: CardActs; movable: (row: number) => boolean; at: { x: number; y: number }; onAdd?: () => void; onClose: () => void }) {
  return (
    <Popover x={at.x} y={at.y} width={320} role="dialog" label={`${dayName(day)}, ${rows.length} rows`} onClose={onClose}>
      <div class="cal-pop" data-of={day}>
        <div class="cal-pop-h"><b>{dayName(day)}</b><span class="cal-n">{rows.length.toLocaleString("en-US")}</span></div>
        <div class="cal-pop-list"><Cards rows={rows} deck={deck} acts={acts} tab movable={rows.length > 0 && movable(rows[0])} /></div>
        {onAdd && <Button size="sm" kind="ghost" icon="plus" onClick={onAdd}>Add a row on {shortDay(day)}</Button>}
      </div>
    </Popover>
  );
}
export const titleOfRow = (deck: Deck, row: number): string => wordsOn(deck, row).title;

/** A table without dates. There are two ways on: give it a column for them, or look at it another way. */
export function NoDates({ desk, canType, onSet }: Pick<ViewProps, "desk" | "canType" | "onSet">) {
  const add = async (): Promise<void> => {
    const col = await desk.addColumn();
    if (col === null) return;
    const names = new Set(desk.view()?.shown.columns.map((c) => c.name));
    let name = "Date";
    for (let n = 2; names.has(name); n++) name = `Date ${n}`;
    await desk.renameColumn(col, name);
    const now = desk.view()?.shown;
    if (now?.columns[col]) onSet({ date: refOf(now, col) });
  };
  const table = { label: "See it as a table", onClick: () => desk.setLook(TABLE) };
  return (
    <EmptyPanel fill icon="cal" level={2} title="This table has no dates yet" body="A calendar puts each row on its day, so it needs a column of dates, such as when something is due."
      action={canType ? { label: "Add a date column", onClick: () => void add() } : table} secondary={canType ? table : undefined} />
  );
}
