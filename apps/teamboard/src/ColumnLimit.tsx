// Room in a column (Labs): the numbers as kept on this device, the count in a column's header that is also the way to set
// one, and the small panel that opens from it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, NumberField, Popover } from "@mini/kit";
import { NO_ROOM, ROOM_MAX, ROOM_MIN, overBy, parseColumnRoom, roomCount, roomLabel, validRoom, withRoom } from "./columnRoom";
import type { ColumnRoom } from "./columnRoom";
import type { KvStore } from "./personal";

export interface RoomState {
  on: boolean;
  /** A column's number, or null when it has none or cannot have one (Done). */
  of: (column: string) => number | null;
  offered: (column: string) => boolean;
  choose: (column: string, n: number | null) => void;
}

export function useColumnRoom({ on, store, storeKey, doneColumn, onUnsaved }: { on: boolean; store: KvStore; storeKey: string; doneColumn: string | undefined; onUnsaved: () => void }): RoomState {
  const [room, setRoom] = useState<ColumnRoom>(NO_ROOM);
  // What was chosen while the board is open wins over a read that comes back later.
  const chosen = useRef(new Map<string, number | null>());
  const saving = useRef<Promise<void>>(Promise.resolve());
  const mine = (from: ColumnRoom) => [...chosen.current].reduce((r, [column, n]) => withRoom(r, column, n), from);
  useEffect(() => {
    if (!on) return;
    let live = true;
    store.get(storeKey).then((raw) => { if (live) setRoom(mine(parseColumnRoom(raw))); }).catch(() => { /* nothing remembered here: no numbers */ });
    return () => { live = false; };
  }, [on, store, storeKey]);
  const offered = (column: string) => on && column !== doneColumn;
  return {
    on, offered,
    of: (column) => (offered(column) ? room[column] ?? null : null),
    choose: (column, n) => {
      chosen.current.set(column, n);
      setRoom((r) => withRoom(r, column, n));
      // Another window may have set a number for another column: only this one is changed in what is stored.
      saving.current = saving.current.then(async () => { await store.set(storeKey, { columns: withRoom(parseColumnRoom(await store.get(storeKey)), column, n) }); }).catch(onUnsaved);
    },
  };
}

/** The count in a column's header. It opens the panel, and says in words when the column holds too many. */
export function RoomCount({ name, count, shown, room, open, onOpen }: { name: string; count: number; shown: number; room: number | null; open: boolean; onOpen: (opener: HTMLElement) => void }) {
  const over = overBy(count, room), label = roomLabel(name, count, room);
  return (
    <button type="button" class="col-room" data-over={over ? "" : undefined} aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={label} onClick={(e) => onOpen(e.currentTarget)}>
      <span class="num">{roomCount(count, room, shown)}</span>
      {over > 0 && <span class="col-over"><Icon name="warn" size={12} /> {over} over</span>}
    </button>
  );
}

export function RoomPanel({ name, room, opener, onChoose, onClose }: { name: string; room: number | null; opener: HTMLElement; onChoose: (n: number | null) => void; onClose: () => void }) {
  const [value, setValue] = useState(room);
  const [bad, setBad] = useState(false);
  const [at] = useState(() => { const r = opener.getBoundingClientRect(); return { x: Math.max(8, Math.min(r.left, window.innerWidth - 268)), y: r.bottom + 4 }; });
  // Focus goes back to the count it was opened from, whichever way the panel closes.
  useEffect(() => () => { setTimeout(() => { if (opener.isConnected && (document.activeElement === document.body || !document.activeElement)) opener.focus({ preventScroll: true }); }, 0); }, []);
  const choose = (n: number | null) => { onChoose(n); onClose(); };
  return (
    <Popover role="dialog" modal label={`How many cards ${name} should hold`} x={at.x} y={at.y} width={260} onClose={onClose}>
      <form class="col-room-form" noValidate onSubmit={(e) => { e.preventDefault(); if (value === null || validRoom(value)) choose(value); else setBad(true); }}>
        <NumberField label={`Cards in ${name} at once`} value={value} min={ROOM_MIN} max={ROOM_MAX} step={1} steppers placeholder="Any number" error={bad ? `Use a whole number from ${ROOM_MIN} to ${ROOM_MAX}, or leave it empty.` : undefined}
          onInput={(n) => { setBad(false); setValue(n); }} />
        <p class="muted">A number for you, kept on this device. Nobody else on the board sees it, and it stops nothing: a card can still go into a full column.</p>
        <div class="col-room-acts">
          {room !== null && <Button size="sm" kind="ghost" onClick={() => choose(null)}>Remove the number</Button>}
          <Button size="sm" kind="primary" type="submit">Save</Button>
        </div>
      </form>
    </Popover>
  );
}
