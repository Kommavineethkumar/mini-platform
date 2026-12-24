// Pick several notes (Labs): which notes are picked. Always rows the list shows now, as in Files (apps/files/src/pick/): another
// filter, search or workspace starts with none, and a row that leaves the list is let go, which is said.
import { useEffect, useRef, useState } from "preact/hooks";
import type { NoteView } from "../core";

export interface Picks {
  picked: NoteView[];
  /** What the person should know about what is picked: rows that left, or notes older than the listed ones. */
  note: string;
  has(id: string): boolean;
  toggle(id: string): void;
  /** Everything from the last picked (or open) row to `id`, on top of what was picked before that row. */
  range(id: string, from: string | null): void;
  all(note?: string): void;
  clear(): void;
  /** Where the next range starts, without picking anything. */
  startAt(id: string): void;
}

const NONE: ReadonlySet<string> = new Set();

/** `rows`: the list as it is drawn, or null while it is being read (then nothing is let go). */
export function usePicks(on: boolean, scope: string, rows: readonly NoteView[] | null): Picks {
  const shown = rows ?? [];
  const [state, paint] = useState<{ scope: string; ids: ReadonlySet<string>; note: string }>({ scope, ids: NONE, note: "" });
  const now = useRef(state);
  const anchor = useRef<{ scope: string; id: string; base: ReadonlySet<string> }>();
  const set = (ids: ReadonlySet<string>, note = "") => { now.current = { scope, ids, note }; paint(now.current); };
  const live = on && state.scope === scope ? state.ids : NONE;
  const current = () => new Set(on && now.current.scope === scope ? shown.filter((row) => now.current.ids.has(row.id)).map((row) => row.id) : []);
  useEffect(() => {
    const held = now.current;
    if (!held.ids.size) return;
    if (!on || held.scope !== scope) { set(NONE); return; }
    if (!rows) return;
    const here = new Set(rows.map((row) => row.id));
    const kept = [...held.ids].filter((id) => here.has(id)), gone = held.ids.size - kept.length;
    if (gone) set(new Set(kept), kept.length ? `${gone} picked ${gone === 1 ? "note" : "notes"} left this list, so ${gone === 1 ? "it is" : "they are"} not picked now.` : "");
  }, [on, scope, rows]);
  const picked = live.size ? shown.filter((row) => live.has(row.id)) : [];
  return {
    picked,
    note: picked.length ? state.note : "",
    has: (id) => live.has(id),
    toggle(id) {
      if (!on) return;
      const next = current();
      if (!next.delete(id)) next.add(id);
      anchor.current = { scope, id, base: next };
      set(next);
    },
    range(id, from) {
      if (!on) return;
      const shows = (at: string | undefined | null) => shown.some((row) => row.id === at);
      const held = anchor.current?.scope === scope && shows(anchor.current.id) ? anchor.current : { scope, id: from && shows(from) ? from : id, base: current() };
      anchor.current = held;
      const a = shown.findIndex((row) => row.id === held.id), b = shown.findIndex((row) => row.id === id);
      if (a < 0 || b < 0) return;
      set(new Set([...held.base, ...shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((row) => row.id)]));
    },
    all(note) { if (on) set(new Set(shown.map((row) => row.id)), note); },
    clear() { anchor.current = undefined; set(NONE); },
    startAt(id) { if (on) anchor.current = { scope, id, base: current() }; },
  };
}
