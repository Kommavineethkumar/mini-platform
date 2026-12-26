// What the calendar goes by, as the person sets it: the column of dates, the one that names a card, the one that colours it, and up to
// three that stand under the name. Everything but the dates may be nothing.
import { Checkbox, Listbox, Popover } from "@mini/kit";
import { refOf } from "../look";
import type { Deck } from "./Card";
import { dateColumns } from "./months";

export const MOST_SHOWN = 3;
const WIDTH = 280;

export function Choices({ deck, at, onSet, onDate, onClose }: { deck: Deck; at: { x: number; y: number }; onSet: (change: Record<string, unknown>) => void; onDate: (col: number) => void; onClose: () => void }) {
  const { sheet } = deck, option = (c: number) => ({ value: String(c), label: sheet.columns[c].name }), others = sheet.columns.map((_, i) => i).filter((c) => c !== deck.date), dates = [...new Set([...dateColumns(sheet), deck.date])].sort((a, b) => a - b);
  const free = others.filter((c) => c !== deck.title && c !== deck.colour), full = deck.show.length >= MOST_SHOWN;
  return (
    <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label="What the calendar shows" onClose={onClose}>
      <div class="cal-choices">
        <Listbox label="Dates from" value={String(deck.date)} options={dates.map(option)} onChange={(v) => onDate(Number(v))} />
        <Listbox label="Name of a card" value={String(deck.title)} options={(others.length ? others : [deck.date]).map(option)} onChange={(v) => onSet({ title: refOf(sheet, Number(v)) })} />
        <Listbox label="Colour" value={String(deck.colour)} options={[{ value: "-1", label: "None" }, ...others.filter((c) => c !== deck.title).map(option)]} onChange={(v) => onSet({ colour: v === "-1" ? null : refOf(sheet, Number(v)) })} />
        {free.length > 0 && <fieldset class="cal-shows">
          <legend class="lbl">Under the name{full ? ` (up to ${MOST_SHOWN})` : ""}</legend>
          <div class="cal-shows-list">{free.map((c) => { const on = deck.show.includes(c); return <Checkbox key={c} size="sm" checked={on} disabled={full && !on} label={sheet.columns[c].name} onChange={(now) => onSet({ show: (now ? [...deck.show, c] : deck.show.filter((x) => x !== c)).sort((a, b) => a - b).map((x) => refOf(sheet, x)) })} />; })}</div>
        </fieldset>}
      </div>
    </Popover>
  );
}
