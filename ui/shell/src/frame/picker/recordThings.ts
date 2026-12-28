// The records of apps made in Builder among the launcher's things, found as the person types (docs/design/builder-app-surfaces.md,
// "Everywhere in Mini"). Mini's window reads the records and looks in them itself (state/recordFindLive.ts), so an app hears nothing of
// what is typed until the person lets it (appThings.ts). An app that may look answers too: its row, which can do more, stands for the
// same record, and a record that the workspace shares only while the workspace says this person may see it.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import type { LauncherItem } from "@mini/types/launcher";
import { CROSS_MIN_CHARS } from "../../state/crossSearch";
import { titleMatch, type PaletteItem } from "../../state/rank";
import { recordsPlace } from "../../state/madeRecords";
import { findRecords, standsBy, type RecordRow } from "../../state/recordFind";
import { forgetFound, listKey, madeApps, NONE_FOUND, searchRecords, type Found, type RecordSearch } from "../../state/recordFindLive";
import { changes, exactThings, rowFor, thingOf, THINGS_PER_APP, type AppSearch, type AppThings, type ThingData } from "./appThings";

/** How long after the first keys the records are read. */
const AFTER_MS = 120;

/** An app's own row for a record that Mini found too: what it says is as Mini read it, what can be done with it is the app's. */
const joined = (own: LauncherItem, r: RecordRow): LauncherItem => ({ ...own, ...r.item, actions: [...(r.item.actions ?? []), ...(own.actions ?? []).filter((a) => a.do !== "open")] });

/** The rows of each app, `most` of one: what Mini found in its records and what it answered itself (`asked`), each record once. */
export function withRecords(asked: readonly PaletteItem[], found: Found, searches: readonly AppSearch[], query: string, most = THINGS_PER_APP): PaletteItem[] {
  const by = new Map<string, RecordRow[]>();
  for (const r of found.rows) { const of = by.get(r.t.appId) ?? []; of.push(r); by.set(r.t.appId, of); }
  const all = searches.flatMap((s) => {
    const theirs = asked.filter((r) => thingOf(r)?.search.appId === s.appId), records = by.get(s.appId) ?? [];
    const made = [...found.lists.values()].some((l) => l.t.appId === s.appId);
    if (!made) return theirs;
    const live = new Map(records.filter((r) => r.home === "team").map((r) => [r.item.id, r])), said = new Set<string>();
    const own = theirs.flatMap((row) => {
      const d = thingOf(row) as ThingData, cut = d.item.id.indexOf(":"), list = cut > 0 ? found.lists.get(listKey({ appId: s.appId, table: d.item.id.slice(0, cut) })) : undefined;
      if (!list || changes(row)) return [row];
      const now = live.get(d.item.id);
      if (!standsBy(list, d.item.id.slice(cut + 1), new Set(now ? [now.id] : []))) return [];
      said.add(d.item.id);
      return [now ? rowFor(s, joined(d.item, now), { ...(d.close ? { close: d.close } : {}), found: "team" }) : row];
    });
    const mine = findRecords(records, query, most + said.size).filter((h) => !said.has(h.row.item.id)).map((h) => rowFor(s, h.row.item, { ...(h.close ? { close: h.close } : {}), found: h.row.home }));
    const add = own.filter(changes), rest = [...own.filter((r) => !changes(r)), ...mine].map((r) => ({ r, n: titleMatch(query, r.title) })).sort((a, b) => b.n - a.n).map((x) => x.r);
    // Those that are close but for a slip stand only where the app has nothing with the words.
    return [...exactThings(rest).slice(0, Math.max(1, most - add.length)), ...add];
  });
  return exactThings(all);
}

/**
 * What the apps answered, with the records Mini found in the apps that keep some. The reading starts with the first words of an opening
 * and goes on while the launcher is open, so a change by a teammate shows. `locked`: nothing is read, and what was read is forgotten.
 */
export function useRecordThings({ on, locked, q, asked, searches, actions, workspace, context, opening, before, most = THINGS_PER_APP }: { on: boolean; locked: boolean; q: string; asked: AppThings; searches: readonly AppSearch[]; actions: readonly ActionInfo[]; workspace: string; context?: Context; opening: number; before: () => void; most?: number }): AppThings {
  const query = q.trim(), wanted = on && !locked && query.length >= CROSS_MIN_CHARS;
  const apps = useMemo(() => madeApps(searches, actions), [searches, actions]);
  // Told apart by what is read: a list of actions read again with the same tables in it starts nothing anew.
  const key = wanted && apps.length ? JSON.stringify([workspace, opening, apps.map((a) => [a.appId, a.view, a.tables.map((t) => [t.list, t.team ?? ""])])]) : "";
  const [got, setGot] = useState<{ key: string; found: Found }>({ key: "", found: NONE_FOUND });
  const reading = useRef<RecordSearch | null>(null), now = useRef(before);
  now.current = before;
  useEffect(() => { if (locked) { forgetFound(); setGot({ key: "", found: NONE_FOUND }); } }, [locked]);
  useEffect(() => {
    if (!key) return;
    const t = setTimeout(() => {
      reading.current = searchRecords(apps, recordsPlace(context), context, `${workspace} ${opening}`, (found) => { now.current(); setGot({ key, found }); });
    }, AFTER_MS);
    return () => { clearTimeout(t); reading.current?.stop(); reading.current = null; };
  }, [key]);
  const found = key && got.key === key ? got.found : null;
  const again = useRef(() => {});
  again.current = () => { asked.again(); reading.current?.again(); };
  const retry = useRef(() => again.current()).current;
  return useMemo(() => {
    if (!key) return asked;
    // Until the records are read nothing an app says of a shared one is taken for so.
    const lists = found ?? { ...NONE_FOUND, settled: false, lists: new Map(apps.flatMap((a) => a.tables.map((t) => [listKey(t), { t, own: "reading" as const, usesTeam: false, team: "reading" as const }] as const))) };
    const name = (id: string) => searches.find((s) => s.appId === id)?.label ?? id;
    return { rows: withRecords(asked.rows, lists, searches, query, most), failed: [...new Set([...asked.failed, ...lists.failed.map(name)])], answered: lists.settled && (asked.answered || !searches.some((s) => s.asked)), again: retry };
  }, [key, asked, found, apps, searches, query, most]);
}
