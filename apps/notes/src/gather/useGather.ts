// What "Your sources" lists (gather/): every `kept.items` app asked as the panel opens and again as the person searches, and
// the quotes of the notes already here. It lives in this view's memory while the panel is open and goes with it. The calls,
// their time box and what is refused are the shelf's (kept/client.ts); nothing is asked while the panel is closed.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, sourceKey, type SourceRef } from "@mini/sdk";
import { KEPT_LIMITS, type KeptItem, type KeptProvider, type KeptSource } from "@mini/sdk/kept";
import type { NoteView } from "../core";
import type { KeptClient, KeptReason } from "../kept/client";
import { keptClient } from "../kept/host";
import { SHELF_QUERY_MS } from "../shelf/useShelf";
import { reasonWords } from "../shelf/model";
import { citesOf } from "../sources/parse";
import { fromKept, fromNotes, gatherAll, type Gathered } from "./model";

/** Rows asked of an app at a time, and how many times over with nothing searched for: a search looks through all of it. */
const ASK = 50, ASK_LIST = KEPT_LIMITS.listItems, LISTS_MOST = 4;
/** Places looked into for each quote kept from them: those the note cites, then the pages an app lists by their first highlight. */
const CITED_MOST = 4, PAGES_MOST = 30;
/** Together, so a long list of pages is not asked for all at once. */
const AT_ONCE = 4;

export interface Trouble { app: string; appId: string; words: string; retry: boolean }
export interface Gather {
  rows: Gathered[];
  /** The rows their own app found for the search, where the words that match may not be shown. */
  found: ReadonlySet<string>;
  loading: boolean;
  trouble: Trouble | null;
  retry: () => void;
  /** `wholeRow`, of the app that keeps it. */
  whole: (g: Gathered) => Promise<Gathered>;
}

const subjectOf = (p: SourceRef) => (p.kind === "page" ? { kind: "page" as const, url: p.url } : p.kind === "document" ? { kind: "document" as const, path: p.path } : null);

/** `work` on each of `list`, a few at a time. */
async function eachOf<T>(list: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, list.length) }, async () => { while (next < list.length) await work(list[next++] as T); }));
}

export function useGather({ notes, openId, text, query, shared, clientOf = keptClient }: {
  notes: readonly NoteView[] | null; openId: string | null;
  /** The note as the panel opened: what it cites is asked about once. */
  text: string; query: string;
  /** Other people read the note: what an app keeps for the person alone, with no page or PDF to open, is left out. */
  shared: boolean; clientOf?: () => KeptClient;
}): Gather {
  const [kept, setKept] = useState<ReadonlyMap<string, Gathered>>(new Map());
  const [found, setFound] = useState<{ query: string; keys: ReadonlySet<string> }>({ query: "", keys: new Set() });
  const [asking, setAsking] = useState(0);
  const [failed, setFailed] = useState<ReadonlyMap<string, { app: string; reason: KeptReason }>>(new Map());
  const [attempt, setAttempt] = useState(0);
  const cited = useRef(text); cited.current = text;
  const looked = useRef(new Set<string>());
  // Another workspace keeps other things: everything is asked again.
  const visit = useRef(0);
  useEffect(() => mini.on?.("context", () => { visit.current++; looked.current.clear(); setKept(new Map()); setFailed(new Map()); setAttempt((n) => n + 1); }), []);
  useEffect(() => () => { visit.current = -1; }, []);

  const asked = useAsked(query.trim());
  useEffect(() => {
    let live = true;
    const mine = visit.current, here = () => live && visit.current === mine;
    const client = clientOf();
    setAsking((n) => n + 1);
    void (async () => {
      const keys = new Set<string>();
      await Promise.all((await client.providers()).map(async (provider) => {
        const r = await client.list(provider, { limit: ASK_LIST, ...(asked ? { query: asked } : {}) });
        if (!here()) return;
        setFailed((was) => {
          const next = new Map(was);
          if (r.ok || r.reason === "absent") next.delete(provider.appId); else next.set(provider.appId, { app: provider.appName, reason: r.reason });
          return next;
        });
        if (!r.ok) return;
        const sources = new Map(r.value.sources.map((s) => [s.id, s]));
        const items = [...r.value.items];
        for (let next = r.value.nextCursor, n = 1; !asked && next && n < LISTS_MOST; n++) {
          const more = await client.list(provider, { limit: ASK_LIST, cursor: next });
          if (!here()) return;
          if (!more.ok) break;
          items.push(...more.value.items); next = more.value.nextCursor;
        }
        const first = items.flatMap((i) => fromKept(i, provider, sources.get(i.source)) ?? []);
        for (const g of first) keys.add(g.key);
        setKept((was) => new Map([...was, ...first.filter((g) => !looked.current.has(g.key)).map((g) => [g.key, g] as const)]));
        setFound({ query: asked, keys: new Set(keys) });
        await openPages(client, provider, sources, first, here);
      }));
    })().catch(() => { /* an app's own trouble: its rows are not there */ }).finally(() => { if (visit.current >= 0) setAsking((n) => n - 1); });
    return () => { live = false; };
  }, [asked, attempt]);

  /** A page listed by its first highlight becomes a row for each of them, and so does every place the note cites. */
  const openPages = async (client: KeptClient, provider: KeptProvider, sources: ReadonlyMap<string, KeptSource>, first: readonly Gathered[], here: () => boolean) => {
    if (!provider.about) return;
    const mine = citesOf(cited.current).map((c) => c.place).filter((p, i, all) => all.findIndex((q) => sourceKey(q) === sourceKey(p)) === i).slice(0, CITED_MOST);
    const pages = first.filter((g) => g.first).slice(0, PAGES_MOST);
    const places = [...pages.map((g) => ({ place: g.place as SourceRef, from: g as Gathered | null })), ...mine.map((place) => ({ place, from: null }))];
    await eachOf(places, async ({ place, from }) => {
      const subject = subjectOf(place), once = `${provider.appId}\n${sourceKey(place)}`;
      if (!subject || looked.current.has(once)) return;
      looked.current.add(once);
      const r = await client.about(provider, subject, ASK);
      if (!here()) { looked.current.delete(once); return; }
      if (!r.ok) return;
      const items: KeptItem[] = r.value.sections.flatMap((s) => s.items);
      const each = items.flatMap((i) => fromKept(i, provider, sources.get(i.source)) ?? []).filter((g) => g.words);
      const listed = from ?? first.find((g) => g.first && g.place && sourceKey(g.place) === sourceKey(place));
      if (!each.length) return;
      // The page's own row stood for its highlights: they are here now, so it is not drawn again.
      if (listed) looked.current.add(listed.key);
      setKept((was) => { const next = new Map(was); if (listed) next.delete(listed.key); for (const g of each) { const match = g.match ?? was.get(g.key)?.match; next.set(g.key, match ? { ...g, match } : g); } return next; });
    });
  };

  const quotes = useMemo(() => fromNotes(notes ?? [], openId), [notes, openId]);
  const rows = useMemo(() => gatherAll([...kept.values()].filter((g) => !shared || g.kind !== "app"), quotes), [kept, quotes, shared]);
  const whole = useCallback((g: Gathered) => wholeRow(clientOf(), g), []);
  const retry = useCallback(() => { clientOf().refresh({ held: true }); looked.current.clear(); setAttempt((n) => n + 1); }, []);
  const [appId, bad] = [...failed][0] ?? [];
  const say = appId && bad ? reasonWords(bad.reason, bad.app) : null;
  return {
    rows, found: found.query === asked ? found.keys : NONE, loading: asking > 0,
    trouble: say && bad && appId ? { app: bad.app, appId, words: say.title, retry: say.retry } : null, retry, whole,
  };
}
const NONE: ReadonlySet<string> = new Set();

/** A row's words in full: asked of its app when it gave only the start of them. What there is, still marked cut, when it cannot. */
export async function wholeRow(client: KeptClient, g: Gathered): Promise<Gathered> {
  if (!g.cut || !g.ask) return g;
  const r = await client.item(g.ask.provider, g.ask.source, g.ask.id);
  const text = r.ok ? r.value.text?.trim() : "";
  // An answer as long as one may be was cut at that length.
  return text ? { ...g, words: text, cut: text.length >= KEPT_LIMITS.itemText } : g;
}

/** The search as the apps are asked it: a moment after the person stops typing. */
export function useAsked(query: string): string {
  const [asked, setAsked] = useState(query);
  useEffect(() => {
    if (query === asked) return;
    const t = setTimeout(() => setAsked(query), SHELF_QUERY_MS);
    return () => clearTimeout(t);
  }, [query, asked]);
  return asked;
}
