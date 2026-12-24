// The "More" menu of a person, on their row and on their page.
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import type { PersonRow } from "./core";

export type MenuAsk = "today" | "another-day" | "week" | "month" | "back" | "plan" | "edit" | "delete";
export interface MenuAt { x: number; y: number; row: PersonRow }

const WIDTH = 230;
/** Under the button that opened it, its right edge in line with the button's. */
export function menuAt(e: MouseEvent, row: PersonRow): MenuAt {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.right - WIDTH, y: r.bottom + 4, row };
}

export function PersonMenu({ at: { x, y, row }, plans, onAsk, onClose }: { at: MenuAt; /** Schedule is here to put a talk in. */ plans: boolean; onAsk: (what: MenuAsk, row: PersonRow) => void; onClose: () => void }) {
  const ask = (what: MenuAsk) => () => { onClose(); onAsk(what, row); };
  return (
    <Popover x={x} y={y} width={WIDTH} onClose={onClose} label={`More for ${row.name}`}>
      {!row.talkedToday && <MenuItem icon="check" onClick={ask("today")}>Talked today</MenuItem>}
      <MenuItem icon="history" onClick={ask("another-day")}>Talked on another day…</MenuItem>
      {plans && <MenuItem icon="cal" onClick={ask("plan")}>Plan a time to talk…</MenuItem>}
      {row.hello && <><MenuItem icon="clock" onClick={ask("week")}>Not now, for a week</MenuItem><MenuItem icon="clock" onClick={ask("month")}>Not now, for a month</MenuItem></>}
      {row.later && <MenuItem icon="refresh" onClick={ask("back")}>Show under Say hello again</MenuItem>}
      <MenuSep />
      <MenuItem icon="edit" onClick={ask("edit")}>Edit…</MenuItem>
      <MenuItem icon="trash" danger onClick={ask("delete")}>Delete</MenuItem>
    </Popover>
  );
}
