// Make a table from these files (Labs): one folder's table while it is open. It reads what is new, keeps what the person puts right, and
// tells the sheet what there is to show.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { askAgent } from "../askfolder/askAgent";
import { problemOf, type Problem } from "../askfolder/request";
import { cellAt, MOST_ASKED, partFor, readGiven, requestFor, type Part } from "./agent";
import { findNamed, firstColumns, NEEDED, setFor, SETS, sharedLabels, type Column, type SetId } from "./columns";
import { readPaper, type Reading } from "./find";
import { empty, follow, markOf, withFixes, type Fix, type Had, type Mine } from "./keep";
import { placeOf, type Paper } from "./paper";
import { readItem, type Store } from "./read";
import type { Item, Sorted } from "./sources";
import { settle, type ColumnId, type RowValues, type Value } from "./table";

export interface Row { path: string; name: string; item: Item; state: "waiting" | "read" | "no-text" | "failed"; why?: string; values: RowValues; out: boolean; reading?: Reading; skipped?: number }
export type Phase = { at: "opening" } | { at: "reading"; done: number; total: number; stopping?: boolean } | { at: "ready"; stopped?: number };
const AT_ONCE = 3;
const EMPTY: Value = { v: "", sure: true };

export interface Asked { column: Column; parts: Part[]; more: number }
export interface Session {
  phase: Phase; rows: Row[]; set: SetId; columns: Column[]; mine: Mine;
  /** Files read this time beside ones that were read before. */
  fresh: number;
  /** Labels the files share that are no column yet. */
  offers: { name: string; n: number }[];
  kept: boolean;
  stop: () => void; goOn: () => void;
  fix: (path: string, id: ColumnId, fix: Fix | undefined) => void;
  include: (paths: readonly string[], on: boolean) => void;
  fine: (id: string) => void;
  choose: (set: SetId, columns: Column[]) => void;
  /** The files a named column is still empty in, with the lines that would go to the Agent. */
  prepare: (column: Column) => Promise<Asked>;
  ask: (asked: Asked, signal: AbortSignal, onPending: (waits: boolean) => void) => Promise<{ found: number } | { problem: Problem }>;
}

export const cellOf = (row: Row, id: ColumnId): Value => row.values[id] ?? EMPTY;

export function useSession(sorted: Sorted, store: Store, monthFirst: boolean): Session {
  const items = useMemo(() => [...sorted.read, ...sorted.pictures], []);
  const [phase, setPhase] = useState<Phase>({ at: "opening" });
  const [mine, putMine] = useState<Mine>(empty), [turn, setTurn] = useState(0), [fresh, setFresh] = useState(0), [kept, setKept] = useState(true);
  const had = useRef(new Map<string, Had>()), papers = useRef(new Map<string, Paper>()), live = useRef(true), running = useRef(0), now = useRef(mine);
  now.current = mine;
  const draw = () => { if (live.current) setTurn((n) => n + 1); };
  const change = (next: (mine: Mine) => Mine) => { now.current = next(now.current); putMine(now.current); };
  const keepHad = () => store.had(had.current).catch(() => { if (live.current) setKept(false); });

  // Kept a moment after the last change, and at once when the table closes.
  const loaded = useRef(false), saved = useRef(mine);
  const keepMine = () => { if (!loaded.current || saved.current === now.current) return; saved.current = now.current; store.mine(now.current).then(() => { if (live.current) setKept(true); }, () => { if (live.current) setKept(false); }); };
  useEffect(() => { if (!loaded.current) return; const t = setTimeout(keepMine, 400); return () => clearTimeout(t); }, [mine]);

  const own = (columns: readonly Column[] | undefined) => (columns ?? []).filter((c) => c.id.startsWith("own:"));
  const lookFor = (h: Had, paper: Paper, columns: readonly Column[]) => { const named = { ...h.named }; for (const c of columns) if (!(c.id in named)) named[c.id] = findNamed(paper, c.name) ?? null; h.named = named; };
  const paperFor = async (item: Item, go: () => boolean): Promise<Paper | undefined> => {
    const held = papers.current.get(item.path);
    if (held) return held;
    const got = await readItem(item, go);
    if ("paper" in got) { papers.current.set(item.path, got.paper); return got.paper; }
    return undefined;
  };

  /** Reads what is not read yet, and looks for the named columns in what is. */
  const read = async () => {
    const run = ++running.current, go = () => live.current && running.current === run, columns = own(now.current.columns);
    const lacks = (item: Item) => { const h = had.current.get(item.path); return !h || h.mark !== markOf(item) || (h.state === "read" && columns.some((c) => !(c.id in (h.named ?? {})))); };
    const todo = items.filter(lacks);
    if (!todo.length) { setPhase({ at: "ready" }); return; }
    let done = 0, next = 0, drawn = 0;
    setPhase({ at: "reading", done, total: todo.length });
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, async () => {
      while (next < todo.length && go()) {
        const item = todo[next++];
        if (!item) break;
        const before = had.current.get(item.path), same = before?.mark === markOf(item) && before.state === "read" ? before : undefined;
        if (same) { const paper = await paperFor(item, go); if (!go()) break; if (paper) lookFor(same, paper, columns); else for (const c of columns) same.named = { [c.id]: null, ...same.named }; }
        else {
          const got = await readItem(item, go);
          if (!go()) break;
          const h: Had = { mark: markOf(item), state: "none" in got ? "no-text" : "failed" in got ? "failed" : "read", ...("failed" in got ? { why: got.failed } : {}) };
          if ("paper" in got) { papers.current.set(item.path, got.paper); h.reading = readPaper(got.paper); if (got.skipped) h.skipped = got.skipped; lookFor(h, got.paper, columns); }
          had.current.set(item.path, h);
        }
        done++;
        // Drawn a few times a second, however fast the files go by, and the window gets its turn.
        if (Date.now() - drawn > 160) { drawn = Date.now(); setPhase((p) => (p.at === "reading" ? { ...p, done } : p)); draw(); await new Promise((ok) => setTimeout(ok, 0)); }
      }
    }));
    if (running.current !== run || !live.current) return;
    finish(todo.length - done);
  };
  const finish = (left: number) => {
    if (!now.current.columns) {
      const readings = [...had.current.values()].flatMap((h) => h.reading ?? []), set = setFor(readings);
      if (readings.length) {
        const columns = set === "own" ? firstColumns(readings) : SETS[set].columns;
        change((m) => ({ ...m, set, columns }));
        // Its own labels are looked for in every file, also where they are written another way.
        if (own(columns).length && !left) { void read(); return; }
      }
    }
    setPhase({ at: "ready", ...(left > 0 ? { stopped: left } : {}) });
    draw();
    void keepHad();
  };

  useEffect(() => {
    live.current = true;
    void (async () => {
      const got = await store.load().catch(() => ({ mine: empty(), had: new Map<string, Had>() }));
      if (!live.current) return;
      const here = items.map((item) => ({ path: item.path, mark: markOf(item) })), known = here.filter((f) => got.had.get(f.path)?.mark === f.mark).length;
      const first = follow(got.mine, here, got.had);
      had.current = got.had; now.current = saved.current = first; loaded.current = true;
      putMine(first);
      const again = here.filter((f) => got.had.get(f.path)?.mark !== f.mark).length;
      setFresh(known ? again : 0);
      await read();
    })();
    return () => { keepMine(); live.current = false; running.current++; void keepHad(); };
  }, []);

  const rows = useMemo(() => {
    const read = items.flatMap((item) => { const h = had.current.get(item.path); return h?.reading && h.state === "read" ? [{ path: item.path, reading: h.reading }] : []; }), values = settle(read, monthFirst), out = new Set(mine.out);
    return items.map((item): Row => {
      const h = had.current.get(item.path), base: RowValues = { ...values.get(item.path) };
      for (const [id, fact] of Object.entries(h?.named ?? {})) if (fact) base[id as ColumnId] = fact;
      return { path: item.path, name: item.name, item, state: h?.mark === markOf(item) || (h && phase.at === "ready") ? h.state : "waiting", ...(h?.why ? { why: h.why } : {}), ...(h?.reading ? { reading: h.reading } : {}), ...(h?.skipped ? { skipped: h.skipped } : {}), values: withFixes(base, mine.fixes[item.path]), out: out.has(item.path) };
    });
  }, [turn, mine, phase.at]);
  const set = mine.set ?? "own", columns = mine.columns ?? [];
  const offers = useMemo(() => (phase.at === "ready" ? sharedLabels(rows.flatMap((r) => (r.reading && !r.out ? [r.reading] : [])), new Set(columns.map((c) => c.id))) : []), [rows, columns, phase.at]);
  const item = (path: string) => items.find((i) => i.path === path);

  return {
    phase, rows, set, columns, mine, fresh, offers, kept,
    stop: () => { if (phase.at !== "reading") return; running.current++; finish(phase.total - phase.done); },
    goOn: () => void read(),
    fix: (path, id, fix) => change((m) => {
      const { [id]: _, ...rest } = m.fixes[path] ?? {}, at = item(path);
      return { ...m, fixes: { ...m.fixes, [path]: fix ? { ...rest, [id]: fix } : rest }, marks: at ? { ...m.marks, [path]: markOf(at) } : m.marks };
    }),
    include: (paths, on) => change((m) => ({ ...m, out: on ? m.out.filter((p) => !paths.includes(p)) : [...new Set([...m.out, ...paths])] })),
    fine: (id) => change((m) => ({ ...m, fine: [...m.fine.slice(-400), id] })),
    choose: (next, cols) => {
      const more = own(cols).some((c) => !own(now.current.columns).some((d) => d.id === c.id));
      change((m) => ({ ...m, set: next, columns: cols }));
      if (more && phase.at !== "reading") void read();
    },
    prepare: async (column) => {
      const blank = rows.filter((r) => !r.out && r.state === "read" && !cellOf(r, column.id).v), parts: Part[] = [];
      for (const row of blank.slice(0, MOST_ASKED)) { const paper = await paperFor(row.item, () => live.current); if (paper) parts.push(partFor(row.name, row.path, paper, column.name)); }
      return { column, parts: parts.filter((p) => p.lines.length), more: Math.max(0, blank.length - MOST_ASKED) };
    },
    ask: async ({ column, parts }, signal, onPending) => {
      try {
        const raw = await askAgent(requestFor(column.name, parts), { signal, onPending: () => onPending(true), onAllowed: () => onPending(false) });
        const got = readGiven(raw, parts, (path, n, from, to) => { const paper = papers.current.get(path), line = paper?.lines[n], at = line && cellAt(line, from, to), cell = at && line.cells[at.at]; return paper && line && at && cell ? placeOf(paper, line, cell, at.from, at.to) : undefined; });
        if ("problem" in got) return got;
        change((m) => ({ ...m, fixes: { ...m.fixes, ...Object.fromEntries(got.given.map((g) => [g.path, { ...m.fixes[g.path], [column.id]: { v: g.v, by: "agent" as const, at: g.at, line: g.line } }])) }, marks: { ...m.marks, ...Object.fromEntries(got.given.flatMap((g) => { const i = item(g.path); return i ? [[g.path, markOf(i)]] : []; })) } }));
        return { found: got.given.length };
      } catch (e) { return { problem: problemOf(e) }; }
    },
  };
}

/** The cells that wait for a look, file by file: what is not certain, and what a table like this should not lack. */
export function toCheck(rows: readonly Row[], columns: readonly Column[], set: SetId): { path: string; id: ColumnId }[] {
  const needed = NEEDED[set];
  return rows.flatMap((row) => (row.out || row.state !== "read" ? [] : columns.flatMap(({ id }) => { const cell = row.values[id]; return cell ? (cell.sure ? [] : [{ path: row.path, id }]) : needed.includes(id) ? [{ path: row.path, id }] : []; })));
}
