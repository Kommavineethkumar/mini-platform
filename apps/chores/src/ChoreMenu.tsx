// The menus of a chore: "More" on a row and beside its page, and "Not now", which only holds the ways to put it off.
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { putOffTo, type ChoreRow, type PutOffBy } from "./core";
import { dateText } from "./days";

export type MenuAsk = "done-on" | "not-today" | PutOffBy | "put-off" | "put-back" | "ask-hand" | "help" | "on-it" | "not-on-it" | "note" | "edit" | "pause" | "share" | "delete";
export interface MenuAt { x: number; y: number; row: ChoreRow; only?: "not-now" }

const WIDTH = 230;
/** Under the button that opened it, its right edge in line with the button's. */
export function menuAt(e: MouseEvent, row: ChoreRow, only?: "not-now"): MenuAt {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: only ? r.left : r.right - WIDTH, y: r.bottom + 4, row, ...(only ? { only } : {}) };
}

/** `doneToday`: this person marked it done today. `shareWith`: the team this chore can be shared with. `shared`: it is on their list already, where nothing is deleted for good. `hand`: this person can ask for a hand with it, or give one. `onIt`: this person can say that they are doing it now, or take that back. */
export function ChoreMenu({ at, today, doneToday, shareWith, shared, hand, onIt, onAsk, onClose }: { at: MenuAt; today: string; doneToday: boolean; shareWith?: string; shared?: boolean; hand?: "ask-hand" | "help"; onIt?: "on-it" | "not-on-it"; onAsk: (what: MenuAsk, row: ChoreRow) => void; onClose: () => void }) {
  const { row, only } = at;
  const ask = (what: MenuAsk) => () => { onClose(); onAsk(what, row); };
  const away = (by: PutOffBy, words: string) => <MenuItem icon="clock" sub={dateText(putOffTo(row, by, today), today)} onClick={ask(by)}>{only ? words : `Put off ${words.toLowerCase()}`}</MenuItem>;
  const waits = row.status !== "paused" && <>
    {away("few-days", "A few days")}{away("week", "A week")}{only && away("month", "A month")}
    <MenuItem icon="cal" onClick={ask("put-off")}>{only ? "Until a day…" : "Put off until a day…"}</MenuItem>
    {row.putOff && <MenuItem icon="history" onClick={ask("put-back")}>Back to its own date</MenuItem>}
  </>;
  return (
    <Popover x={at.x} y={at.y} width={WIDTH} onClose={onClose} label={only ? `Put off ${row.name}` : `More for ${row.name}`}>
      {only ? waits : <>
        {doneToday && <MenuItem icon="undo" onClick={ask("not-today")}>Not done today</MenuItem>}
        {onIt && <MenuItem icon={onIt === "on-it" ? "play" : "undo"} onClick={ask(onIt)}>{onIt === "on-it" ? "I’m on it" : "I’m not on it"}</MenuItem>}
        <MenuItem icon="check" onClick={ask("done-on")}>Done on another day…</MenuItem>
        {hand && <MenuItem icon="users" onClick={ask(hand)}>{hand === "help" ? "I’ll do it" : "Ask for a hand…"}</MenuItem>}
        {shared && <MenuItem icon="note" onClick={ask("note")}>Note for next time…</MenuItem>}
        {waits}
        <MenuSep />
        <MenuItem icon="edit" onClick={ask("edit")}>Edit…</MenuItem>
        {shareWith && <MenuItem icon="share" onClick={ask("share")}>{`Share with ${shareWith}…`}</MenuItem>}
        <MenuItem icon={row.status === "paused" ? "play" : "pause"} onClick={ask("pause")}>{row.status === "paused" ? "Turn on again" : shared ? "Pause for everyone" : "Pause"}</MenuItem>
        <MenuItem icon="trash" danger onClick={ask("delete")}>{shared ? "Take off the shared list" : "Delete"}</MenuItem>
      </>}
    </Popover>
  );
}
