// Pick several files (Labs): which rows are picked. Always rows the list shows now: another folder, workspace, filter or
// search starts with none, and a row that goes away is let go.
import { useEffect, useRef, useState } from "preact/hooks";

export interface PickRow { path: string; kind: string; size: number; name?: string; blocked?: boolean; blockReason?: string }

export interface Picks {
  picked: PickRow[];
  /** Blocked rows a range or "all" left out, in words, or nothing. */
  note: string;
  has(path: string): boolean;
  toggle(row: PickRow): void;
  /** Everything from the last picked (or open) row to `path`, on top of what was picked before that row. */
  range(path: string, from: string | null): void;
  all(): void;
  /** These and nothing else, of the rows the list shows. */
  these(paths: readonly string[]): void;
  clear(): void;
  /** Where the next range starts, without picking anything. */
  startAt(path: string): void;
}

const NONE: ReadonlySet<string> = new Set();
export const leafName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const leftOut = (rows: readonly PickRow[]) => {
  const n = rows.filter((row) => row.blocked).length;
  return n ? `${n} blocked ${n === 1 ? "item" : "items"} left out.` : "";
};

export function usePicks(on: boolean, scope: string, shown: readonly PickRow[], refuse: (words: string) => void): Picks {
  const [state, paint] = useState<{ scope: string; paths: ReadonlySet<string>; note: string }>({ scope, paths: NONE, note: "" });
  const now = useRef(state);
  const anchor = useRef<{ scope: string; path: string; base: ReadonlySet<string> }>();
  const set = (paths: ReadonlySet<string>, note = "") => { now.current = { scope, paths, note }; paint(now.current); };
  const live = on && state.scope === scope ? state.paths : NONE;
  const picked = live.size ? shown.filter((row) => live.has(row.path) && !row.blocked) : [];
  const current = () => new Set(on && now.current.scope === scope ? shown.filter((row) => now.current.paths.has(row.path)).map((row) => row.path) : []);
  useEffect(() => {
    const held = now.current;
    if (!held.paths.size) return;
    if (!on || held.scope !== scope) { set(NONE); return; }
    const here = new Set(shown.map((row) => row.path));
    const kept = [...held.paths].filter((path) => here.has(path));
    if (kept.length !== held.paths.size) set(new Set(kept), held.note);
  }, [on, scope, shown]);
  return {
    picked,
    note: picked.length ? state.note : "",
    has: (path) => live.has(path),
    toggle(row) {
      if (!on) return;
      if (row.blocked) { refuse(`“${leafName(row.path)}” can't be picked. ${row.blockReason ?? "It is blocked."}`); return; }
      const next = current();
      if (!next.delete(row.path)) next.add(row.path);
      anchor.current = { scope, path: row.path, base: next };
      set(next);
    },
    range(path, from) {
      if (!on) return;
      const held = anchor.current?.scope === scope && shown.some((row) => row.path === anchor.current?.path) ? anchor.current
        : { scope, path: from !== null && shown.some((row) => row.path === from) ? from : path, base: current() };
      anchor.current = held;
      const a = shown.findIndex((row) => row.path === held.path), b = shown.findIndex((row) => row.path === path);
      if (a < 0 || b < 0) return;
      const rows = shown.slice(Math.min(a, b), Math.max(a, b) + 1);
      set(new Set([...held.base, ...rows.filter((row) => !row.blocked).map((row) => row.path)]), leftOut(rows));
    },
    all() {
      if (!on) return;
      set(new Set(shown.filter((row) => !row.blocked).map((row) => row.path)), leftOut(shown));
    },
    these(paths) {
      if (!on) return;
      const wanted = new Set(paths);
      anchor.current = undefined;
      set(new Set(shown.filter((row) => wanted.has(row.path) && !row.blocked).map((row) => row.path)));
    },
    clear() { anchor.current = undefined; set(NONE); },
    startAt(path) { if (on) anchor.current = { scope, path, base: current() }; },
  };
}
