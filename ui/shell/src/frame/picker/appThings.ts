// An app's own things among the launcher's results (CONTRACT § 2 "Launcher search"): which apps are asked, what is made of
// their answers, and where the rows stand.
//
// What a person types goes to no app they did not choose. An app that came with Mini is asked as they type, like the search in
// Mini's own apps. Any other app gets the words only when they press "Look in Books for …" (typedRows.ts), or once they said it
// may always look: that is the row `launch:<app>/*` in `shown` of their launcher settings; in `hidden` it is never asked. An
// answer is data: it is read by `readLauncherScreen`, and a press goes through screenActions.ts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import { launcherSearchOf, readLauncherScreen, type LauncherItem } from "@mini/types/launcher";
import type { LauncherSettings } from "@mini/types/launcherSettings";
import { api } from "../../api/client";
import { CROSS_MIN_CHARS, SEARCH_SOURCE_TIMEOUT_MS } from "../../state/crossSearch";
import { lettingGo } from "../../state/letGo";
import { titleMatch, type PaletteItem } from "../../state/rank";
import type { RecordHome } from "../../state/recordFind";
import { findKindly, hasWords } from "../../state/words";
import type { PaletteGroup } from "../palette/bar";
import { plain } from "./rows";

/** The most rows of one app. */
export const THINGS_PER_APP = 5;
/** The most apps that did not come with Mini whose first press changes something ("Add to Customer list: Ana Ruiz"), one row each. */
export const CHANGES_FROM = 2;
/** Shorter words are one letter from many others (state/words.ts `slipsAllowed`). */
const SLIP_FROM = 4;
/** How long after the last key the apps are asked, as for the search in Mini's own apps. */
const AFTER_MS = 180;

/** The row that stands for an app's things in the person's launcher settings, and the app of such a row. */
export const thingsRow = (appId: string): string => `launch:${appId}/*`;
export const thingsAppOf = (row: string): string | null => /^launch:(.+)\/\*$/.exec(row)?.[1] ?? null;

export interface AppSearch {
  appId: string;
  appName: string;
  /** What its things are listed under. */
  label: string;
  action: string;
  /** Asked as the person types. */
  asked: boolean;
  /** It came with Mini. */
  ours: boolean;
  /** The view a thing with no actions opens. */
  view?: string;
}
interface AppLike { id: string; enabled?: boolean; firstParty?: boolean; manifest: { name: string; views?: readonly { id: string; unlisted?: boolean }[] } }

/** The apps that can be looked in, without those the person hid and those whose action is not offered now. */
export function appSearches(apps: readonly AppLike[], actions: readonly ActionInfo[], s: LauncherSettings): AppSearch[] {
  return apps.flatMap((a) => {
    const search = a.enabled === false ? null : launcherSearchOf(a.manifest), row = thingsRow(a.id);
    if (!search || s.hidden.includes(row) || !actions.some((x) => x.appId === a.id && x.id === search.action && x.sideEffect === "none")) return [];
    const view = (a.manifest.views?.find((v) => v.unlisted !== true) ?? a.manifest.views?.[0])?.id;
    const appName = plain(a.manifest.name);
    return [{ appId: a.id, appName, label: search.title ?? appName, action: search.action, asked: a.firstParty === true || s.shown.includes(row), ours: a.firstParty === true, ...(view ? { view } : {}) }];
  });
}

/** `changes`: from an app that did not come with Mini, and a press changes something at once, or opens the form that will. */
/** `close`: found but for a slip in what was typed ("pasport"), by these words. Listed only when nothing has the words themselves. */
/** `found`: Mini looked for it itself among the app's records (recordThings.ts); the app was not told what was typed. */
export interface ThingData { search: AppSearch; item: LauncherItem; changes?: true; close?: string; found?: RecordHome }
export const thingOf = (it: PaletteItem | undefined): ThingData | null => (it?.kind === "thing" ? (it.data as ThingData) : null);

const wordsOf = (i: LauncherItem): string[] => [i.title, i.subtitle ?? "", ...(i.keywords ?? []), ...(i.tags ?? []).map((t) => t.text)];

/** `most`: how many rows, more where only this app is looked in. The rows of one app's answer for `query`, the best named first. An app that did not search by itself (`search: "app"`) is filtered here. Throws when it is no list. */
export function thingRows(search: AppSearch, output: unknown, query: string, whole = false, most = THINGS_PER_APP): PaletteItem[] {
  const { screen, problems } = readLauncherScreen(output);
  if (screen?.screen !== "list") throw new Error(problems[0] ?? "a search must answer a list");
  const changes = (i: LauncherItem) => !search.ours && (i.actions?.[0]?.do === "run" || i.actions?.[0]?.do === "form");
  const can = screen.sections.flatMap((s) => s.items).filter((i) => i.actions?.length || search.view);
  // `whole`: the app was asked for all it has, to look for a slip in what was typed.
  const near = screen.search === "app" && !whole ? [] : findKindly(can, query, wordsOf, (i) => i.title).filter((r) => r.close && !changes(r.x)).slice(0, most);
  if (near.length || whole) return near.map(({ x: item, close }) => rowFor(search, item, { close }));
  const found = can.filter((i) => screen.search === "app" || hasWords(query, wordsOf(i)))
    .map((item) => ({ item, n: titleMatch(query, item.title) })).sort((a, b) => b.n - a.n).map((x) => x.item);
  // What was found first: Return pressed in passing opens it. One row that adds what was typed follows.
  const add = found.filter(changes).slice(0, 1);
  return [...found.filter((i) => !changes(i)).slice(0, most - add.length), ...add]
    .map((item) => rowFor(search, item, changes(item) ? { changes: true } : {}));
}
export const rowFor = (search: AppSearch, item: LauncherItem, more: Pick<ThingData, "changes" | "close" | "found">): PaletteItem =>
  ({ id: `thing:${search.appId}:${item.id}`, kind: "thing", title: item.title, sub: item.subtitle, icon: item.icon ?? "doc", keywords: item.keywords, data: { search, item, ...more } satisfies ThingData });

/** Rows found but for a slip only stand where no app has the words as they were typed. */
export const exactThings = (rows: PaletteItem[]): PaletteItem[] => { const exact = rows.filter((r) => !thingOf(r)?.close); return exact.length ? exact : rows; };
/** The words a list of nothing but such rows was made for. */
export const thingsInstead = (rows: readonly PaletteItem[]): string | undefined => { const first = rows[0] && thingOf(rows[0])?.close; return first && rows.every((r) => thingOf(r)?.close) ? first : undefined; };

export const changes = (r: PaletteItem): boolean => thingOf(r)?.changes === true;
/** Rows that add what was typed are few, however many apps answer with one: of two apps, those named in the words first. */
export function fewChanges(rows: readonly PaletteItem[], query: string): PaletteItem[] {
  const typed = ` ${query.toLowerCase()} `, named = (r: PaletteItem) => (typed.includes(thingOf(r)?.search.appName.toLowerCase() ?? "") ? 0 : 1);
  const kept = new Set(rows.filter(changes).sort((a, b) => named(a) - named(b)).slice(0, CHANGES_FROM));
  return rows.filter((r) => !changes(r) || kept.has(r));
}

export const thingGroupKey = (appId: string): string => `thing:${appId}`;
/** Each app's things under a heading of their own. */
export function splitThings(groups: PaletteGroup[]): PaletteGroup[] {
  return groups.flatMap((g) => {
    if (g.kind !== "thing" || g.key) return [g];
    const by = new Map<string, PaletteGroup>();
    for (const it of g.items) {
      const { appId, label } = thingOf(it)!.search;
      const own = by.get(appId) ?? { kind: g.kind, key: thingGroupKey(appId), title: label, items: [] };
      own.items.push(it);
      by.set(appId, own);
    }
    return [...by.values()];
  });
}

// ---------------------------------------------------------------- asking

export interface AppThings { rows: PaletteItem[]; failed: readonly string[]; /** An app has answered for the words as they are now. */ answered: boolean; again: () => void }
interface Got { q: string; workspace: string; rows: PaletteItem[]; failed: readonly string[] }
const NOTHING: Got = { q: "", workspace: "", rows: [], failed: [] };

export async function askApp(s: AppSearch, query: string, context: Context | undefined, invoke: typeof api.invoke, whole = false, most = THINGS_PER_APP): Promise<PaletteItem[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("no answer in time")), SEARCH_SOURCE_TIMEOUT_MS); });
    const r = await Promise.race([invoke({ action: s.action, input: { query: whole ? "" : query }, ...(context ? { context } : {}) }), late]);
    if (r.status !== "ok") throw new Error(`answered ${r.status}`);
    return thingRows(s, r.output, query, whole, most);
  } finally { clearTimeout(timer); }
}

/**
 * The things of the apps that may be asked, a moment after typing stops, each app's as it answers. `on`: false while Mini is
 * locked and wherever the list is not the one of everything. `before`: rows are about to come in, so the selected one can be kept.
 */
export function useAppThings({ on, q, searches, workspace, context, opening, before, most = THINGS_PER_APP }: { on: boolean; q: string; searches: readonly AppSearch[]; workspace: string; context?: Context; opening: number; before: () => void; most?: number }): AppThings {
  const query = q.trim();
  const asks = searches.filter((s) => s.asked);
  // Told apart by what is asked: a list read again with the same apps in it asks nobody twice.
  const key = on && query.length >= CROSS_MIN_CHARS && asks.length ? JSON.stringify([workspace, opening, query, asks, most]) : "";
  const [got, setGot] = useState<Got>(NOTHING);
  const [turn, setTurn] = useState(0);
  const now = useRef(workspace);
  now.current = workspace;
  const again = useRef(() => setTurn((n) => n + 1)).current;
  useEffect(() => {
    if (!key) { setGot((g) => (g === NOTHING ? g : NOTHING)); return; }
    let live = true;
    const out = lettingGo(api.invoke);
    const t = setTimeout(() => {
      const rows: PaletteItem[][] = asks.map(() => []), failed: string[] = [];
      let left = asks.length;
      // Nobody has the words as typed: Mini's own apps, which looked for those words alone, say what they have, and a title but for a slip is found.
      const kindly = () => {
        if (!live || failed.length || rows.some((r) => r.length) || query.length < SLIP_FROM) return;
        asks.forEach((s, i) => { if (s.ours) void askApp(s, query, context, out.invoke, true, most).then((r) => {
          if (!live || now.current !== workspace || !r.length) return;
          rows[i] = r;
          before();
          setGot({ q: query, workspace, rows: rows.flat(), failed: [] });
        }, () => {}); });
      };
      asks.forEach((s, i) => void askApp(s, query, context, out.invoke, false, most).then((r) => { rows[i] = r; }, (e) => { if (!live) return; console.warn(`launcher: ${s.action}: ${(e as Error)?.message}`); failed.push(s.label); }).then(() => {
        // An answer for a workspace the person has since left is dropped.
        if (!live || now.current !== workspace) return;
        before();
        setGot({ q: query, workspace, rows: exactThings(fewChanges(rows.flat(), query)), failed: [...failed] });
      }).then(() => { if (--left === 0) kindly(); }));
    }, AFTER_MS);
    return () => { live = false; clearTimeout(t); out.stop(); };
  }, [key, turn]);
  return useMemo(() => {
    if (!key || got.workspace !== workspace) return { rows: [], failed: [], answered: false, again };
    const asked = new Set(asks.map((s) => s.appId));
    // Until the apps answer for the words as they are now, what they found before stays only where it still has them. A row that
    // changes something was made of the words before: Return would add those.
    const rows = got.rows.filter((r) => { const d = thingOf(r)!; return asked.has(d.search.appId) && (got.q === query || (!changes(r) && hasWords(query, wordsOf(d.item)))); });
    return { rows, failed: got.q === query ? got.failed : [], answered: got.q === query, again };
  }, [key, got, workspace]);
}
