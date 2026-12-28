// What a view over several apps shows, kept in step with the apps: the kinds they share, the records of the ones that are in the view, and
// changing one. A change shows at once. It goes back to what the app says when the app refused it, or has the new value itself.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AppsSource, Changed, KindRead } from "./appsSource";
import { type FromApp, kindId, type ListedView, type MadeKind, type MadeRecord, rolesOf, type Row, rowKeyOf, toRow } from "./appsView";

/** Undefined until they were asked for, null where they could not be. Nothing is asked for without a source. */
export function useKinds(source: AppsSource | undefined, turn = 0): readonly MadeKind[] | null | undefined {
  const [kinds, setKinds] = useState<readonly MadeKind[] | null>();
  useEffect(() => { setKinds(undefined); return source?.kinds(setKinds); }, [source, turn]);
  return kinds;
}

/** One kind of the view as it stands: its records, or why there are none. */
export interface Part { from: FromApp; kind?: MadeKind; read: KindRead }
const EMPTY: KindRead = { state: "loading", records: [], mayWrite: false, people: [] };
/** After this long an app that took a change and did not show it is believed as it is. */
const SHOWN_MS = 5_000;
type Waiting = { fields: Record<string, unknown>; at: number; taken?: boolean };
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

export interface AppsRecords { parts: readonly Part[]; rows: readonly Row[]; people: readonly string[]; loading: boolean; change: (r: Row, fields: Record<string, unknown>) => Promise<Changed>; mayChange: (r: Row) => boolean }

export function useAppsRecords(source: AppsSource, view: ListedView, kinds: readonly MadeKind[] | null | undefined): AppsRecords {
  const [reads, setReads] = useState<ReadonlyMap<string, KindRead>>(new Map());
  const [waiting, setWaiting] = useState<ReadonlyMap<string, Waiting>>(new Map());
  const known = useMemo(() => new Map((kinds ?? []).map((k) => [kindId(k), k])), [kinds]);
  // Which kinds are looked at, in one string: another name for the view, or another field, is no reason to read all of it again.
  const wanted = view.from.map((f) => kindId(f)).filter((id) => known.has(id)).join("\n");
  useEffect(() => {
    const ids = wanted ? wanted.split("\n") : [];
    setReads((was) => new Map([...was].filter(([id]) => ids.includes(id))));
    const stops = ids.map((id) => { const k = known.get(id); return k && source.watch(k, (r) => setReads((was) => new Map(was).set(id, r))); });
    return () => { for (const stop of stops) stop?.(); };
  }, [source, wanted]);

  const parts = useMemo(() => view.from.map((from): Part => {
    const id = kindId(from), kind = known.get(id);
    if (kind) return { from, kind, read: reads.get(id) ?? EMPTY };
    return { from, read: { ...EMPTY, state: kinds === undefined ? "loading" : kinds === null ? "failed" : "none" } };
  }), [view.from, known, kinds, reads]);

  // A change that the app has now, or that it took and shows otherwise, is over.
  useEffect(() => {
    if (!waiting.size) return;
    const has = new Map(parts.flatMap(({ kind, read }) => (kind ? read.records.map((r) => [rowKeyOf(kind, r.id), r] as const) : [])));
    const over = [...waiting].filter(([key, w]) => { const r = has.get(key); return !r || (w.taken && (Object.entries(w.fields).every(([f, v]) => same(r.fields[f], v)) || Date.now() - w.at > SHOWN_MS)); });
    if (over.length) setWaiting((was) => new Map([...was].filter(([key, w]) => !over.some(([k, o]) => k === key && o === w))));
    const timer = setTimeout(() => setWaiting((was) => new Map([...was].filter(([, w]) => !w.taken || Date.now() - w.at < SHOWN_MS))), SHOWN_MS + 100);
    return () => clearTimeout(timer);
  }, [parts, waiting]);

  const rows = useMemo(() => parts.flatMap(({ from, kind, read }) => {
    if (!kind) return [];
    const roles = rolesOf(from, kind);
    return read.records.map((r) => { const w = waiting.get(rowKeyOf(kind, r.id)); return toRow(kind, roles, w ? { ...r, fields: { ...r.fields, ...w.fields } } : r); });
  }), [parts, waiting]);

  const now = useRef({ parts, source }); now.current = { parts, source };
  const change = useCallback(async (row: Row, fields: Record<string, unknown>): Promise<Changed> => {
    const { parts: ps, source: s } = now.current, there: MadeRecord | undefined = ps.find((p) => p.kind && kindId(p.kind) === kindId(row.kind))?.read.records.find((r) => r.id === row.id);
    if (!there) return { ok: false, says: `“${row.title}” is not in ${row.kind.appName} any more.` };
    const mine: Waiting = { fields, at: Date.now() }, mineOnly = (to?: Waiting) => setWaiting((was) => { if (was.get(row.key) !== mine) return was; const next = new Map(was); if (to) next.set(row.key, to); else next.delete(row.key); return next; });
    setWaiting((was) => new Map(was).set(row.key, mine));
    const answer = await s.change(row.kind, row.id, fields, Object.fromEntries(Object.keys(fields).map((f) => [f, there.fields[f]]))).catch((): Changed => ({ ok: false, says: `${row.kind.appName} could not be reached. Nothing was changed.` }));
    mineOnly(answer.ok ? { ...mine, at: Date.now(), taken: true } : undefined);
    return answer;
  }, []);
  const people = useMemo(() => [...new Set(parts.flatMap((p) => p.read.people))], [parts]);
  return {
    parts, rows, people, change, loading: parts.some((p) => p.read.state === "loading"),
    mayChange: (r) => parts.some((p) => p.kind && kindId(p.kind) === kindId(r.kind) && p.read.mayWrite),
  };
}
