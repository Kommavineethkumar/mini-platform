// The sources rail's state: which apps answer `kept.items` here and their sources, the source the person is looking at,
// its rows (paged with the app's own cursor, searched by passing `query` to the app), and the row they opened.
//
// Everything here lives in this view's memory only, as the client's answers do (kept/client.ts): nothing is written to
// disk, handed to Notes' worker, or put in Notes' search, so `notes.list.v1`, `notes.search.v1` and `notes.about.v1`
// never return another app's rows, and no agent or other app can read them through Notes.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { KEPT_LIMITS, type KeptDetail, type KeptItem, type KeptProvider } from "@mini/sdk/kept";
import { MEMO_MS, type KeptClient, type KeptReason } from "../kept/client";
import { keptClient } from "../kept/host";
import { reasonWords, sameKey, type RailProvider, type ShelfKey } from "./model";

/** Rows asked for at a time: a page of a source, or the whole of a private source's first page (it is grouped). */
export const SHELF_PAGE = 50;
export const SHELF_PAGE_GROUPED = 100;
/** How long the search box waits after a keystroke before asking the app. */
export const SHELF_QUERY_MS = 220;
/**
 * Coming back to the view (focus, the pane shown again) looks again at most this often: answers younger than this are
 * the client's memo's anyway, so looking sooner would only redraw the same rows. Coming back from a row opened in its
 * app, an app answering again after the person's yes in Requests, and Refresh look at once.
 */
export const WAKE_MS = MEMO_MS;

export interface ShelfRows {
  /** The key and query these rows answer: shown only while both still hold. */
  key: ShelfKey; query: string;
  items: KeptItem[]; total?: number; next?: string;
  /** Asking (first page or more). */
  loading: boolean;
  /** Why the app gave nothing usable on the last ask. */
  reason?: KeptReason;
  /** Why "Show more" failed (the rows already shown stay). */
  moreReason?: KeptReason;
}

export interface ShelfDetailState { key: ShelfKey; id: string; loading: boolean; value?: KeptDetail; reason?: KeptReason }

export interface Shelf {
  /** Apps that answer here, with their sources; null until the first look. */
  rail: RailProvider[] | null;
  railLoading: boolean;
  key: ShelfKey | null;
  query: string;
  queryVisit: number;
  rows: ShelfRows | null;
  /** The row opened (its detail), by id. */
  selected: string | null;
  detail: ShelfDetailState | null;
  open(key: ShelfKey, item?: string | null): void;
  leave(): void;
  setQuery(q: string): void;
  startQueryComposition(): void;
  endQueryComposition(q: string): void;
  more(): void;
  retry(): void;
  retryDetail(failed: ShelfDetailState): void;
  select(id: string | null): void;
  /** A `source` view param: opened once the rail says that app and source are here; otherwise every note shows. */
  want(key: ShelfKey | null, item?: string | null): void;
  refreshRail(): void;
  /** The person pressed Refresh: every app is asked again now, an app waiting for their answer in Requests too. */
  refresh(): void;
  /** A row was opened in `appId`'s own view: coming back, that app is asked again (the person may have changed it there). */
  opened(appId: string): void;
  provider(appId: string): KeptProvider | undefined;
}

/** `clientOf` is for tests; the view uses the one client it shares with "Kept about this". */
/** A private source (Agent memory) is grouped in its view, so a bigger first page is asked for. */
export function pageOf(key: ShelfKey, rail: readonly RailProvider[] | null): number {
  const src = rail?.find((r) => r.provider.appId === key.appId)?.sources?.find((s) => s.id === key.source);
  return src?.private ? SHELF_PAGE_GROUPED : SHELF_PAGE;
}

/** Whether `key` is still offered by the rail: its app answered and named that source. Unknown (the app did not answer this time) counts as yes. */
function stillOffered(key: ShelfKey, rail: readonly RailProvider[]): boolean {
  const p = rail.find((r) => r.provider.appId === key.appId);
  return !!p && (p.sources === null || p.sources.some((s) => s.id === key.source));
}

function queryContext() {
  const c = mini.context;
  return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]);
}

export function useShelf(clientOf: () => KeptClient = keptClient): Shelf {
  const [rail, setRail] = useState<RailProvider[] | null>(null);
  const [railLoading, setRailLoading] = useState(false);
  const [key, setKeyState] = useState<ShelfKey | null>(null);
  const [query, setQueryState] = useState("");
  const [asked, setAsked] = useState("");
  const askedRef = useRef(asked); askedRef.current = asked;
  const [queryComposing, setQueryComposing] = useState(false);
  const queryComposition = useRef(false);
  const stopQueryComposition = () => { queryComposition.current = false; setQueryComposing(false); };
  const queryVisitRef = useRef(0);
  const [queryVisit, setQueryVisit] = useState(0);
  const sourceForQuery = useRef<ShelfKey | null>(null);
  const contextForQuery = useRef(queryContext());
  const retireQueryVisit = () => {
    setQueryVisit(++queryVisitRef.current);
    stopQueryComposition();
  };
  const setKey = (next: ShelfKey | null) => {
    if ((sourceForQuery.current || next) && !sameKey(sourceForQuery.current, next)) {
      sourceForQuery.current = next;
      retireQueryVisit();
    }
    setKeyState(next);
  };
  const [rows, setRows] = useState<ShelfRows | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<ShelfDetailState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const detailRef = useRef(detail); detailRef.current = detail;
  const railRef = useRef(rail); railRef.current = rail;
  const railLoadingRef = useRef(railLoading); railLoadingRef.current = railLoading;
  const keyRef = useRef(key); keyRef.current = key;
  const rowsRef = useRef(rows); rowsRef.current = rows;
  /** A deep link waiting for the rail. */
  const wanted = useRef<{ key: ShelfKey; item: string | null } | null>(null);
  const railAsk = useRef(0);
  /** The app a row was opened in, until the person comes back. */
  const away = useRef<string | null>(null);
  /** When coming back last looked again. */
  const lastWake = useRef(0);
  const listAsk = useRef(0);
  const detailAsk = useRef(0);

  const providerOf = (appId: string) => railRef.current?.find((r) => r.provider.appId === appId)?.provider;

  const refreshRail = useCallback(() => {
    const mine = ++railAsk.current;
    setRailLoading(true);
    void (async () => {
      let out: RailProvider[] = [];
      try {
        const client = clientOf();
        const providers = await client.providers();
        out = await Promise.all(providers.map(async (provider) => ({ provider, sources: await client.sources(provider).catch(() => null) })));
      } catch { out = []; }
      if (mine !== railAsk.current) return;
      setRail(out); setRailLoading(false);
      const w = wanted.current;
      if (w) {
        wanted.current = null;
        const p = out.find((r) => r.provider.appId === w.key.appId);
        if (p?.sources?.some((s) => s.id === w.key.source)) { setKey(w.key); setQueryState(""); setAsked(""); setSelected(w.item); }
        else setKey(null); // not here: every note shows
      }
      // The source in view went away (the app was switched off, another workspace): back to every note.
      const k = keyRef.current;
      if (k && !stillOffered(k, out)) { setKey(null); setSelected(null); }
    })();
  }, []);

  const open = useCallback((k: ShelfKey, item: string | null = null) => {
    if (!sameKey(keyRef.current, k)) { setQueryState(""); setAsked(""); setRows(null); }
    setKey(k); setSelected(item); setDetail(null);
  }, []);
  const leave = useCallback(() => { wanted.current = null; setKey(null); setSelected(null); setDetail(null); setQueryState(""); setAsked(""); }, []);
  const want = useCallback((k: ShelfKey | null, item: string | null = null) => {
    if (!k) { leave(); return; }
    const r = railRef.current;
    if (r && !railLoadingRef.current) {
      if (r.find((p) => p.provider.appId === k.appId)?.sources?.some((s) => s.id === k.source)) open(k, item);
      else leave();
      return;
    }
    wanted.current = { key: k, item };
    refreshRail();
  }, []);

  const hasProvider = !!key && !!rail?.some((r) => r.provider.appId === key.appId);

  // The search box asks the app a moment after the person stops typing.
  useEffect(() => {
    if (queryComposing || query === asked) return;
    const t = setTimeout(() => { if (queryVisit === queryVisitRef.current && !queryComposition.current) setAsked(query); }, SHELF_QUERY_MS);
    return () => clearTimeout(t);
  }, [query, asked, queryComposing, queryVisit]);

  // A source's first page, for this key and query.
  useEffect(() => {
    if (!key) { setRows(null); return; }
    const provider = providerOf(key.appId);
    if (!provider) return;
    const mine = ++listAsk.current;
    const q = asked.trim();
    // Asked again (Try again, Refresh, coming back): as many rows as are shown, so pages already loaded are not lost.
    const was = rowsRef.current;
    const again = !!was && sameKey(was.key, key) && was.query === q;
    const limit = Math.max(pageOf(key, railRef.current), again ? Math.min(was.items.length, KEPT_LIMITS.listItems) : 0);
    setRows(again ? { ...was, loading: true, reason: undefined } : { key, query: q, items: [], loading: true });
    void clientOf().list(provider, { source: key.source, limit, ...(q ? { query: q } : {}) }).then((r) => {
      if (mine !== listAsk.current) return;
      if (!r.ok) { setRows({ key, query: q, items: [], loading: false, reason: r.reason }); return; }
      const items = r.value.items.filter((i) => i.source === key.source);
      setRows({ key, query: q, items, ...(r.value.total !== undefined ? { total: r.value.total } : {}), ...(r.value.nextCursor ? { next: r.value.nextCursor } : {}), loading: false });
    });
  }, [key?.appId, key?.source, asked, attempt, hasProvider]);

  const more = useCallback(() => {
    const cur = rowsRef.current;
    const k = keyRef.current;
    if (!cur || !k || !cur.next || cur.loading || !sameKey(cur.key, k)) return;
    const provider = providerOf(k.appId);
    if (!provider) return;
    const mine = ++listAsk.current;
    const client = clientOf();
    if (cur.moreReason === "malformed") client.refresh({ appId: k.appId });
    const loading: ShelfRows = { ...cur, loading: true, moreReason: undefined };
    rowsRef.current = loading;
    setRows(loading);
    void client.list(provider, { source: k.source, limit: pageOf(k, railRef.current), cursor: cur.next, ...(cur.query ? { query: cur.query } : {}) }).then((r) => {
      if (mine !== listAsk.current) return;
      if (!r.ok || r.value.nextCursor === cur.next) {
        setRows({ ...cur, loading: false, moreReason: r.ok ? "malformed" : r.reason });
        return;
      }
      const seen = new Set(cur.items.map((i) => i.id));
      const items = [...cur.items, ...r.value.items.filter((i) => i.source === k.source && !seen.has(i.id))];
      const { next: _drop, moreReason: _oldFailure, ...rest } = cur;
      setRows({ ...rest, items, ...(r.value.total !== undefined ? { total: r.value.total } : {}), ...(r.value.nextCursor ? { next: r.value.nextCursor } : {}), loading: false });
    });
  }, []);

  // The opened row's fuller text and facts, from the app's item action when it has one; the row alone otherwise.
  useEffect(() => {
    if (!key || !selected) { setDetail(null); return; }
    const provider = providerOf(key.appId);
    if (!provider?.item) { setDetail({ key, id: selected, loading: false, reason: "absent" }); return; }
    const mine = ++detailAsk.current;
    setDetail({ key, id: selected, loading: true });
    void clientOf().item(provider, key.source, selected).then((r) => {
      if (mine !== detailAsk.current) return;
      setDetail(r.ok ? { key, id: selected, loading: false, value: r.value } : { key, id: selected, loading: false, reason: r.reason });
    });
  }, [key?.appId, key?.source, selected, attempt, detailAttempt, hasProvider]);

  const retryDetail = useCallback((failed: ShelfDetailState) => {
    if (detailRef.current !== failed || !sameKey(keyRef.current, failed.key)
        || !failed.reason || !reasonWords(failed.reason, "").retry) return;
    detailRef.current = null;
    clientOf().refresh({ appId: failed.key.appId });

    setDetail({ key: failed.key, id: failed.id, loading: true });
    setDetailAttempt(n => n + 1);
  }, []);

  /** Look again: the rail, and the source and row in view. */
  const again = useCallback(() => { refreshRail(); if (keyRef.current) setAttempt((n) => n + 1); }, []);

  const refresh = useCallback(() => {
    away.current = null; lastWake.current = Date.now();
    clientOf().refresh({ held: true });
    again();
  }, []);

  // Coming back to the view. What another app keeps changes while Notes is out of sight, so the rail and the source in
  // view are asked again, at most every `WAKE_MS`; the client's memo and time box still hold, so nothing storms.
  const wake = useCallback(() => {
    const client = clientOf();
    const back = away.current;
    away.current = null;
    if (back) client.refresh({ appId: back });
    // A request the person may have answered in Requests since: that app gets one more try (once).
    const released = client.retryHeld();
    const at = Date.now();
    if (!back && !released && at - lastWake.current < WAKE_MS) return;
    lastWake.current = at;
    client.refresh({ olderThan: WAKE_MS });
    again();
  }, []);

  // Another workspace: forget every answer and look again.
  useEffect(() => {
    const off = mini.on?.("context", () => { clientOf().forget(); const now = queryContext();
      if (now !== contextForQuery.current) {
        contextForQuery.current = now;
        if (queryComposition.current) setQueryState(askedRef.current);
        retireQueryVisit();
      } setRows(null); detailAsk.current++; detailRef.current = null; setDetail(null); setSelected(null); refreshRail(); }) ?? (() => {});
    const offVis = mini.on?.("visibility", (v: boolean) => { if (v) wake(); }) ?? (() => {});
    const onFocus = () => wake();
    window.addEventListener("focus", onFocus);
    lastWake.current = Date.now();
    refreshRail();
    return () => { off(); offVis(); window.removeEventListener("focus", onFocus); };
  }, []);

  return {
    rail, railLoading, key, query, queryVisit, rows, selected, detail,
    open, leave, want, more, refreshRail, refresh, retryDetail,
    opened: (appId) => { away.current = appId; },
    setQuery: (value) => { if (queryVisit === queryVisitRef.current) setQueryState(value); },
    startQueryComposition: () => { if (queryVisit !== queryVisitRef.current) return; queryComposition.current = true; setQueryComposing(true); },
    endQueryComposition: (value) => {
      if (queryVisit !== queryVisitRef.current || !queryComposition.current) return;
      setQueryState(value);
      stopQueryComposition();
    },
    retry: () => setAttempt((n) => n + 1),
    select: (id) => setSelected(id),
    provider: providerOf,
  };
}
