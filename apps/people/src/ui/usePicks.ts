// Which people are selected in the list. Cmd or Ctrl and a press, Shift and a press or an arrow, Cmd+A, and "Select people"
// in the More menu all end here. Who is selected stays selected while the person searches or shows one tag, so that people can
// be gathered from several searches; someone who is removed, here or in another view, is let go.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { byName } from "../core/keys";
import type { Contact } from "../types";
import { peopleSaid } from "./words";

/** What the rows of the list need to know. */
export interface RowPicks {
  /** Something is selected, or is about to be: every row shows its box. */
  on: boolean;
  has: (id: string) => boolean;
  /** A press on a row. True when it selected instead of opening. */
  press: (e: MouseEvent, id: string) => boolean;
  /** A key on a row. True when it was one of the selection's. */
  key: (e: KeyboardEvent, id: string) => boolean;
  /** An arrow moved focus from one row to the next: with Shift, everything between is selected. */
  moved: (from: string, to: string, shift: boolean) => void;
  /** Takes all of these in, on top of who is selected; or out again when all of them were in. */
  group: (ids: readonly string[]) => void;
}
export interface Picks extends RowPicks {
  /** The selected people, by name. */
  picked: Contact[];
  /** How many of them the search or the tag leaves out of the list. */
  hidden: number;
  /** For a screen reader, after every change. */
  said: string;
  /** "Select people": from here on every press on a row selects. */
  begin: () => void;
  /** Takes someone in, or out again. */
  toggle: (id: string) => void;
  /** Everyone the list shows now, on top of who is selected already. */
  all: () => void;
  end: () => void;
  /** The row a person was last on while selecting. */
  last: () => string | null;
}

const NONE: ReadonlySet<string> = new Set();
interface State { ids: ReadonlySet<string>; picking: boolean }
const IDLE: State = { ids: NONE, picking: false };

/** `shown`: the ids of the list, in its order. `openId`: whose page is open, which is where a first selection starts. */
export function usePicks(people: Contact[], shown: readonly string[], openId: string | null): Picks {
  const [state, paint] = useState<State>(IDLE);
  // Two presses can come before one drawing, so the state is read from here.
  const now = useRef(state);
  const set = (next: State) => { now.current = next; paint(next); };
  /** Where a range starts, and who was selected before it: a second Shift press moves its end and does not add to it. */
  const anchor = useRef<{ id: string; base: ReadonlySet<string> } | null>(null);
  const used = useRef(false);

  const picked = useMemo(() => (state.ids.size ? byName(people.filter((c) => state.ids.has(c.id))) : []), [people, state.ids]);
  useEffect(() => {
    if (picked.length < state.ids.size) set({ ...now.current, ids: new Set(picked.map((c) => c.id)) });
  }, [picked]);
  const on = state.picking || picked.length > 0;
  if (on) used.current = true;
  const hidden = useMemo(() => { if (!picked.length) return 0; const here = new Set(shown); return picked.reduce((n, c) => n + (here.has(c.id) ? 0 : 1), 0); }, [picked, shown]);

  const start = (id: string) => { anchor.current = { id, base: now.current.ids }; };
  const toggle = (id: string) => {
    const next = new Set(now.current.ids);
    // The open person's row is lit already, so the first press beside it makes two.
    if (!now.current.picking && !next.size && openId && openId !== id && shown.includes(openId)) next.add(openId);
    if (!next.delete(id)) next.add(id);
    set({ ...now.current, ids: next });
    start(id);
  };
  const range = (to: string, from: string | null) => {
    const { ids } = now.current;
    const held = anchor.current && (ids.size || now.current.picking) && shown.includes(anchor.current.id) ? anchor.current
      : { id: from && shown.includes(from) ? from : to, base: ids };
    anchor.current = held;
    const a = shown.indexOf(held.id), b = shown.indexOf(to);
    if (a < 0 || b < 0) return;
    set({ ...now.current, ids: new Set([...held.base, ...shown.slice(Math.min(a, b), Math.max(a, b) + 1)]) });
  };
  const all = () => { set({ ...now.current, ids: new Set([...now.current.ids, ...shown]) }); if (anchor.current) start(anchor.current.id); };

  const group = (ids: readonly string[]) => {
    const next = new Set(now.current.ids), out = ids.every((id) => next.has(id));
    for (const id of ids) if (out) next.delete(id); else next.add(id);
    set({ ...now.current, ids: next });
    if (ids[0]) start(ids[0]);
  };

  return {
    on, picked, group, hidden, toggle, all,
    said: on ? (picked.length ? `${peopleSaid(picked.length)} selected` : "Press people to select them") : used.current ? "Nothing selected" : "",
    has: (id) => state.ids.has(id),
    begin: () => { anchor.current = null; set({ ids: NONE, picking: true }); },
    end: () => { if (now.current !== IDLE) set(IDLE); },
    last: () => anchor.current?.id ?? null,
    press(e, id) {
      if (e.shiftKey) { range(id, openId); return true; }
      const box = e.target instanceof Element && !!e.target.closest("[data-pick-box]");
      if (e.metaKey || e.ctrlKey || now.current.picking || box) { toggle(id); return true; }
      return false;
    },
    key(e, id) {
      if (e.altKey || e.isComposing) return false;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === "a") { e.preventDefault(); if (!on || !anchor.current) start(id); all(); return true; }
      if (mod || !on || e.key !== " ") return false;
      // Kept from the row's own button, which would press itself when the key comes up.
      e.preventDefault();
      if (!e.repeat) { if (e.shiftKey) range(id, id); else toggle(id); }
      return true;
    },
    moved(from, to, shift) {
      if (shift) range(to, from);
      else if (on) start(to);
    },
  };
}
