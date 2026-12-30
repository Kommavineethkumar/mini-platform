// The rows of one table of the team while its page is open: what is in them as a sheet for the grid, who else is on which cell,
// and every change by hand. Two people in different cells never lose anything to each other; in the same cell the first one's
// words stay and the second one is told, with theirs in hand (`lost`). Nothing here is answered to an agent or a model.
import { peerHue } from "@mini/kit";
import type { CollabScope } from "@mini/sdk";
import { usePast } from "@mini/past";
import type { FileSheet, RowSort } from "@mini/tables";
import type { GridLive, GridPeer } from "@mini/tables/view";
import { useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { dayFirst } from "./api";
import { newKey, text as cleaned } from "./made";
import { find, newTable, order, withChanges } from "./parts";
import { badRemoved, badRow, betweenMany, CAP, idOf, inOrder, type Listed, pastOf, type Placed, makeRoom, roomOf, rowFits, rowKey, type TeamRow, toKeep, withCell } from "./teamTables";
import { codeOf, roomWords, useTeamRoom } from "./useTeamRoom";

type Cell = { id: string; col: string; was: string; now: string };
/** What the person did, to take back: only where it is still as they left it. */
type Step = { kind: "cells"; cells: Cell[]; added: Placed[] } | { kind: "removed"; rows: Placed[]; /** What the copies of them are kept under. */ kept: string[] };
/** Words that did not get in, and what can be done with them. */
export interface Lost { key: number; title: string; words: string; again?: { label: string; act: () => void } }
export type Said = { toast: (text: string) => void; undo: (text: string, act: () => void) => void; did: (words: string) => void };

const KEEP = 100;
const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;
const equal = (a: TeamRow, b: TeamRow) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every((x) => a[x] === b[x]); };

export function useTeamRows(team: CollabScope, table: Listed, say: Said) {
  const { room, rs, unopened, retry } = useTeamRoom<TeamRow>(roomOf(table.id), team.key, badRow, true);
  // What anybody removes is kept beside the table for 30 days. A removal never waits for that copy.
  const past = usePast<Placed[]>(room ?? null, { valid: badRemoved, same: () => false, name: pastOf(table.id) });
  const [, paint] = useReducer((n: number) => n + 1, 0);
  const me = team.self?.id ?? "";

  // ---- rows by number: the grid knows a row by a number, which one row keeps for as long as the page is open ----
  const numbers = useRef(new Map<string, number>()), ids = useRef(new Map<number, string>()), next = useRef(0);
  const numberOf = (id: string, wanted?: number): number => {
    const have = numbers.current.get(id);
    if (have !== undefined) return have;
    const n = wanted ?? next.current;
    numbers.current.set(id, n); ids.current.set(n, id); next.current = Math.max(next.current, n + 1);
    return n;
  };
  const placed = useMemo(() => rs.entries.map((e): Placed => ({ id: idOf(e.id), row: e.value })).sort(inOrder), [rs.entries]);
  const all = useMemo(() => placed.map((p) => numberOf(p.id)), [placed]);
  const at = useMemo(() => new Map(all.map((n, i) => [n, i + 1])), [all]);

  const shape = table.columns.map((c) => c.name).join("\u0001");
  const [base, setBase] = useState<FileSheet>();
  useEffect(() => {
    let live = true;
    void newTable({ columns: table.columns.map((c) => c.name), rows: [] }, { dayFirst: dayFirst() }).then((t) => t.sheet(0)).then((s) => { if (live) setBase(s); });
    return () => { live = false; };
  }, [shape]);
  const sheet = useMemo(() => {
    if (!base) return undefined;
    const cells = new Map<string, string>();
    for (const [i, { row }] of placed.entries()) { const n = all[i]; for (const [c, col] of table.columns.entries()) { const words = row[col.id]; if (words || !c) cells.set(`${n}:${c}`, words ?? ""); } }
    return withChanges(base, { cells });
  }, [base, placed, all]);

  // ---- which rows, and in what order: worked out when it is asked for and then held, so that nothing moves under a person typing ----
  const [sort, setSort] = useState<RowSort | null>(null), [words, setWords] = useState("");
  const wanted = words.trim(), view = `${sort ? JSON.stringify(sort) : ""}\u0001${wanted}`;
  const held = useRef<{ view: string; rows: readonly number[]; seen: ReadonlySet<number>; ready: boolean }>({ view: "", rows: [], seen: new Set(), ready: false });
  const mine = useRef(new Set<number>());
  const rows = useMemo(() => {
    if (!sheet) return [];
    if (!wanted && !sort) { held.current = { view, rows: all, seen: new Set(all), ready: true }; return all; }
    const h = held.current;
    let out: readonly number[];
    if (h.view !== view || !h.ready) out = order(sheet, find(sheet, wanted, all), sort);
    else {
      const here = new Set(all), fresh = all.filter((n) => !h.seen.has(n)), fits = wanted ? new Set(find(sheet, wanted, fresh)) : null;
      const now = [...h.rows.filter((n) => here.has(n)), ...fresh.filter((n) => !fits || fits.has(n) || mine.current.has(n))];
      out = now.length === h.rows.length && now.every((n, i) => n === h.rows[i]) ? h.rows : now;
    }
    held.current = { view, rows: out, seen: new Set(all), ready: true };
    return out;
  }, [sheet, all, view]);

  // ---- who else is where ----
  const names = useRef(new Map<string, string>());
  for (const p of rs.peers) names.current.set(p.id, p.name);
  const nameOf = (id: string | undefined): string => (id && names.current.get(id)) || "Somebody";
  const cols = new Map(table.columns.map((c, i) => [c.id, i]));
  const newest = new Map<string, { at: number; peer: GridPeer }>();
  for (const p of rs.peers) {
    const [r = "", c = ""] = p.selection ?? [], row = numbers.current.get(r), col = cols.get(c);
    if (p.id === me || row === undefined || col === undefined || !at.has(row) || (newest.get(p.id)?.at ?? -1) > (p.at ?? 0)) continue;
    newest.set(p.id, { at: p.at ?? 0, peer: { row, col, name: p.name.trim() || "Somebody", hue: peerHue(p.hue), ...(p.editing ? { typing: true } : {}) } });
  }
  const peers = [...newest.values()].map((x) => x.peer);
  const now = useRef({ room, table, rows, all, placed, sheet, readOnly: rs.readOnly }); now.current = { room, table, rows, all, placed, sheet, readOnly: rs.readOnly };
  const onAt = useRef((spot: { row: number; col: number; typing: boolean } | null) => {
    const n = now.current, id = spot && ids.current.get(spot.row), col = spot && n.table.columns[spot.col]?.id;
    try { n.room?.setPresence({ selection: id && col ? [id, col] : [], editing: spot?.typing ? n.table.name : null }); } catch { /* a room that closed: its faces went with it */ }
  });
  const live: GridLive = { peers, number: (row) => at.get(row) ?? 0, total: all.length, view, onAt: onAt.current };

  // ---- words that did not get in ----
  const [lost, setLost] = useState<Lost[]>([]);
  const key = useRef(0);
  const lose = (l: Omit<Lost, "key">) => setLost((all) => [...all, { key: ++key.current, ...l }]);
  const settle = (k: number) => setLost((l) => l.filter((x) => x.key !== k));

  // ---- taking back ----
  const steps = useRef<Step[]>([]);
  /** Changes on their way. Each is a step only once it is there, so Undo waits for them: else it would take back the change before. */
  const going = useRef(new Set<Promise<unknown>>());
  const track = <T,>(p: Promise<T>): Promise<T> => { going.current.add(p); const off = () => { going.current.delete(p); }; p.then(off, off); return p; };
  const did = (s: Step) => { steps.current = [...steps.current, s].slice(-KEEP); paint(0); };

  const nowOf = (id: string): TeamRow | undefined => now.current.room?.get(rowKey(id))?.value;
  // One object for as long as the past is: what is in it is read when it is asked for.
  const removed = useMemo(() => past && {
    get state() { return past.state; }, get canWrite() { return past.canWrite; }, open: past.open, back: past.back, forget: past.forget,
    deleted: () => past.deleted(() => false).filter((g) => g.value.some((r) => !nowOf(r.id))),
  }, [past]);
  const last = (): string => now.current.placed.at(-1)?.row.o ?? "";
  const tooMany = (more: number): string => (now.current.placed.length + more <= CAP.rows ? "" : `A team’s table can have at most ${CAP.rows.toLocaleString("en-US")} rows, so nothing was added.`);
  const full = (more: number): boolean => { const why = tooMany(more); if (why) say.toast(why); return !!why; };
  /** New rows, with the numbers the grid gave them where it did. */
  const add = async (rows: Placed[], wantedNumbers: (number | undefined)[] = []): Promise<boolean> => {
    const { room } = now.current;
    if (!room || !rows.length || full(rows.length)) return false;
    for (const [i, r] of rows.entries()) mine.current.add(numberOf(r.id, wantedNumbers[i]));
    // A row that a teammate put back at the same time stays as they have it. Away, the room itself knows which version is there.
    if (room.status !== "live") { for (const r of rows) await room.update(rowKey(r.id), r.row); return true; }
    try { await room.batch(rows.map((r) => ({ op: "set" as const, id: rowKey(r.id), value: r.row, ifSeq: 0 }))); }
    catch (e) { if (codeOf(e) !== "collab_conflict" || rows.some((r) => !nowOf(r.id))) throw e; }
    return true;
  };
  /** Keys for `n` rows before the one at `i`, after making room for them there where there is none left. */
  const placesAt = async (i: number, n: number): Promise<string[]> => {
    const { room, placed } = now.current, { places, moved } = makeRoom(placed, i, n), was = new Map(placed.map((p) => [p.id, p.row]));
    // Only where a row stands changes: what a teammate types in it meanwhile stays.
    if (room && moved.length) await room.batch(moved.map((p) => ({ op: "set" as const, id: rowKey(p.id), value: p.row, base: was.get(p.id) as TeamRow })));
    return places;
  };
  const wordsIn = (row: TeamRow): string => now.current.table.columns.map((c) => row[c.id]).filter(Boolean).join(", ");
  const asRow = (cells: TeamRow) => ({ label: "Add it as a row", act: () => { const row = { id: newKey(), row: { ...cells, o: betweenMany(last(), "", 1)[0] ?? "z" } }; track(add([row]).then((ok) => { if (ok) { did({ kind: "cells", cells: [], added: [row] }); say.did("added a row"); } }, (e) => lose({ title: roomWords(e), words: wordsIn(cells) }))); } });

  /** One cell. `was`: what it said when the person began, which is what theirs is held against. */
  const put = async (id: string, col: string, raw: string, was?: string): Promise<void> => {
    const { room } = now.current, words = cleaned(raw, MAX_TYPED), here = nowOf(id);
    if (!room) return;
    if (!here) { if (words) lose({ title: `${nameOf(room.removedBy?.(rowKey(id))?.by)} removed this row while you were typing.`, words, again: asRow({ o: "z", [col]: words }) }); return; }
    const there = here[col] ?? "", before = was ?? there;
    if (words === before || words === there) return;
    const clash = (by: string | undefined, theirs: string) => lose({ title: `${nameOf(by)} changed this cell while you were typing.`, words, again: { label: "Use mine", act: () => void track(put(id, col, words, theirs)) } });
    // Somebody's words came while this person was typing: the Portal takes what is written on the newest version, so it is asked here.
    if (there !== before) { clash(room.get(rowKey(id))?.by, there); return; }
    const row = withCell(here, col, words);
    if (!rowFits(row)) { lose({ title: `That is too long for a cell of a team’s table. It can hold ${CAP.cell.toLocaleString("en-US")} characters.`, words }); return; }
    try {
      await room.update(rowKey(id), row, { base: here });
      did({ kind: "cells", cells: [{ id, col, was: before, now: words }], added: [] });
      say.did("changed a cell");
    } catch (e) {
      const entry = room.get(rowKey(id));
      if (codeOf(e) !== "collab_conflict" || !entry) { lose({ title: roomWords(e), words, again: { label: "Try again", act: () => void track(put(id, col, words)) } }); return; }
      const theirs = entry.value[col] ?? "";
      if (theirs === words) return;
      clash(entry.by, theirs);
    }
  };

  /** The last thing done, or `step`. */
  const undo = async (which?: Step): Promise<void> => {
    if (!which) while (going.current.size) await Promise.allSettled([...going.current]);
    const { room } = now.current, step = which ?? steps.current.at(-1);
    if (!step || !room || !steps.current.includes(step)) return;
    steps.current = steps.current.filter((s) => s !== step);
    paint(0);
    let done = 0;
    try {
      if (step.kind === "removed") {
        const gone = step.rows.filter((r) => !nowOf(r.id));
        if (gone.length && await add(gone)) { done = gone.length; for (const of of step.kept) void past?.back(of); }
      } else {
        const byRow = new Map<string, TeamRow>();
        for (const c of step.cells) { const row = byRow.get(c.id) ?? nowOf(c.id); if (row && (row[c.col] ?? "") === c.now) { byRow.set(c.id, withCell(row, c.col, c.was)); done++; } }
        const added = step.added.filter((r) => { const v = nowOf(r.id); return v && equal({ ...v, o: "" }, { ...r.row, o: "" }); });
        done += added.length;
        const ops = [...[...byRow].map(([id, value]) => ({ op: "set" as const, id: rowKey(id), value, base: nowOf(id) as TeamRow })), ...added.map((r) => { const e = room.get(rowKey(r.id)); return { op: "del" as const, id: rowKey(r.id), ...(e && !e.pending ? { ifSeq: e.seq } : {}) }; })];
        if (ops.length) await room.batch(ops);
      }
      if (done) say.did("took back a change"); else say.toast("It was changed again since, so it was left as it is.");
    } catch (e) { say.toast(`${roomWords(e)} Nothing was taken back.`); }
  };

  useEffect(() => {
    if (!room) return;
    const offs = [
      // Changes made while away that the Portal did not take: this is the only copy of the words.
      room.subscribe("refused", ({ writes }) => {
        for (const w of writes) {
          if (w.op !== "set" || badRow(w.id, w.value)) continue;
          const value = w.value as TeamRow, there = room.get(w.id)?.value;
          const cells: TeamRow = { o: "z" };
          for (const c of now.current.table.columns) { const v = value[c.id]; if (v && v !== there?.[c.id]) cells[c.id] = v; }
          const words = wordsIn(cells);
          if (words) lose({ title: "A change you made while you were away did not get to your team.", words, again: asRow(cells) });
        }
      }),
      room.subscribe("replaced", () => { steps.current = []; paint(0); }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room]);

  // The list says how many rows were shared. With none of them here, and the Portal never heard from, they are not known on this device.
  const heard = useRef(false);
  if (rs.status === "live" || placed.length) heard.current = true;
  return {
    /** Offline, in a table this device never had: an empty grid would say that the team's table is empty. */
    unseen: rs.status === "offline" && !heard.current && table.rows > 0,
    /** Rows with a change of this person's that is not at the Portal yet. */
    waiting: useMemo(() => (room?.entries() ?? []).filter((e) => e.pending).length, [room, rs.entries, rs.status]),
    sheet: rs.status === "loading" ? undefined : sheet, rows, live, peers, sort, setSort, words, setWords, all, unopened, retry, status: rs.status,
    mayWrite: !!room && !rs.readOnly && rs.status !== "access-removed" && rs.status !== "closed",
    lost: lost[0], settle, canUndo: steps.current.length > 0, undo: () => undo(),
    /** The rows in the table's own order. */
    placed,
    type: (row: number, col: number, text: string, was?: string) => {
      const id = ids.current.get(row), c = table.columns[col]?.id;
      if (id && c) void track(put(id, c, text, was)); else void track(typeAll([{ row, col, text }]));
    },
    typeAll: (cells: { row: number; col: number; text: string }[]) => track(typeAll(cells)),
    addRow: () => { const row = { id: newKey(), row: { o: betweenMany(last(), "", 1)[0] ?? "z" } }; track(add([row]).then((ok) => { if (ok) { did({ kind: "cells", cells: [], added: [row] }); say.did("added a row"); } }, (e) => say.toast(`${roomWords(e)} The row was not added.`))); },
    /** The number of the new row, or null when there was no room for one. */
    insertRow: (beside: number, below: boolean): Promise<number | null> => track((async () => {
      const id = ids.current.get(beside), i = now.current.placed.findIndex((p) => p.id === id);
      if (i < 0) return null;
      if (full(1)) return null;
      const row = { id: newKey(), row: { o: "z" } };
      try { row.row.o = (await placesAt(below ? i + 1 : i, 1))[0] ?? "z"; if (!(await add([row]))) return null; } catch (e) { say.toast(`${roomWords(e)} The row was not added.`); return null; }
      did({ kind: "cells", cells: [], added: [row] });
      say.did("added a row");
      return numberOf(row.id);
    })()),
    /** The same rows once more, under the last of them. The number of the first new one, or null when they did not get in. */
    duplicateRows: (numbers: readonly number[]): Promise<number | null> => track((async () => {
      const some = numbers.flatMap((n) => { const id = ids.current.get(n), row = id && nowOf(id); return row ? [{ id: id as string, row }] : []; });
      const i = now.current.placed.findIndex((p) => p.id === some.at(-1)?.id);
      if (i < 0) return null;
      if (full(some.length)) return null;
      const rows = some.map((r): Placed => ({ id: newKey(), row: { ...r.row } }));
      try { for (const [k, o] of (await placesAt(i + 1, some.length)).entries()) rows[k].row.o = o; if (!(await add(rows))) return null; } catch (e) { say.toast(`${roomWords(e)} Nothing was added.`); return null; }
      did({ kind: "cells", cells: [], added: rows });
      say.did(`added ${many(rows.length, "row")}`);
      return numberOf(rows[0]?.id ?? "");
    })()),
    /** What was removed and can come back; undefined where nothing is kept. It is gone as long as one of its rows is. */
    removed,
    /** Puts removed rows where they were, those that are still gone. It rejects with words for the person. */
    async bringBack(rows: readonly Placed[]): Promise<void> {
      const gone = rows.filter((r) => !nowOf(r.id)), why = tooMany(gone.length);
      if (why) throw new Error(why);
      try { if (gone.length && !(await add(gone))) throw new Error("no room"); } catch (e) { throw new Error(`${roomWords(e)} Nothing was brought back.`); }
      if (gone.length) say.did(`brought back ${many(gone.length, "row")}`);
    },
    removeRows: (numbers: number[]): Promise<void> => track((async () => {
      const { room, placed } = now.current, gone = new Set(numbers.map((n) => ids.current.get(n))), rows = placed.filter((p) => gone.has(p.id));
      if (!room || !rows.length) return;
      try { await room.batch(rows.map((r) => ({ op: "del" as const, id: rowKey(r.id) }))); } catch (e) { say.toast(`${roomWords(e)} Nothing was removed.`); return; }
      const kept = toKeep(rows).map((some) => { const of = newKey(); void past?.keep(of, some).catch(() => { /* there is Undo, and one thing less in the list */ }); return of; });
      const step: Step = { kind: "removed", rows, kept };
      did(step);
      say.did(`removed ${many(rows.length, "row")}`);
      say.undo(`Removed ${many(rows.length, "row")}`, () => void undo(step));
    })()),
  };

  /** Pasted or cleared: one step to take back, and rows that are not there yet are put at the end. */
  async function typeAll(cells: { row: number; col: number; text: string }[]): Promise<void> {
    const { room } = now.current;
    if (!room || !cells.length) return;
    const changed = new Map<string, { base: TeamRow; row: TeamRow }>(), fresh = new Map<number, TeamRow>(), list: Cell[] = [];
    for (const { row: n, col, text } of cells) {
      const c = table.columns[col]?.id, id = ids.current.get(n), words = cleaned(text, MAX_TYPED);
      if (!c) continue;
      if (!id) { fresh.set(n, withCell(fresh.get(n) ?? { o: "z" }, c, words)); continue; }
      const base = changed.get(id)?.base ?? nowOf(id);
      if (!base || (base[c] ?? "") === words) continue;
      changed.set(id, { base, row: withCell(changed.get(id)?.row ?? base, c, words) });
      list.push({ id, col: c, was: base[c] ?? "", now: words });
    }
    const order = [...fresh.keys()].sort((a, b) => a - b), places = betweenMany(last(), "", order.length);
    const added = order.map((n, i): Placed => ({ id: newKey(), row: { ...(fresh.get(n) as TeamRow), o: places[i] ?? "z" } }));
    if ([...[...changed.values()].map((x) => x.row), ...added.map((a) => a.row)].some((r) => !rowFits(r))) { say.toast("Some of these cells are too long for a team’s table, so nothing was changed."); return; }
    if (added.length && full(added.length)) return;
    if (!list.length && !added.length) return;
    try {
      if (added.length) await add(added, order);
      if (changed.size) await room.batch([...changed].map(([id, { base, row }]) => ({ op: "set" as const, id: rowKey(id), value: row, base })));
      did({ kind: "cells", cells: list, added });
      say.did(list.length ? `changed ${many(list.length, "cell")}` : `added ${many(added.length, "row")}`);
    } catch (e) { say.toast(`${roomWords(e)} Not all of it got in. Look the table over, then paste again.`); }
  }
}
/** Longer than a cell may be, so that what does not fit is said and not cut. */
const MAX_TYPED = 32_000;
export type TeamRows = ReturnType<typeof useTeamRows>;
