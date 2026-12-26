// The check-ins from before the ones the page has. The list stays at a project's newest 200, so it opens quickly; the calendar reads on
// from there, a page at a time, as somebody goes back. A person's own are all on this device, so there is nothing to ask for.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { explain, type Context, type Update } from "./core";
import { earlierThan, FEED_MOST, type Client } from "./service";

/** The most that are held at once, beside the newest ones: about two years of a team of ten. */
export const OLDER_MOST = 5_000;
/** What was read so far, kept while another view shows. `end`: nothing comes before it. `cannot`: this portal has no way to ask. */
export interface Older { list: readonly Update[]; end?: boolean; cannot?: boolean }
const NONE: Older = { list: [] };

/** Newest first, as the portal has them: two of one moment go by their id. */
export const isBefore = (a: Pick<Update, "id" | "createdAt">, b: Pick<Update, "id" | "createdAt">): boolean => a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.id < b.id);
const last = (list: readonly Update[]): Update | undefined => list.reduce<Update | undefined>((o, u) => (!o || isBefore(u, o) ? u : o), undefined);

/**
 * What to hold on to when the newest ones were read again: some of `was` are too old for them now, and are earlier ones from here on.
 * With nothing in common there may be a gap, so the earlier ones are read again too.
 */
export function carried(older: Older, was: readonly Update[], feed: readonly Update[]): Older {
  const oldest = last(feed);
  if (!older.list.length || !oldest || was === feed) return older;
  const ids = new Set(feed.map(u => u.id));
  if (!was.some(u => ids.has(u.id))) return NONE;
  const moved = was.filter(u => isBefore(u, oldest)), held = new Set(moved.map(u => u.id));
  return moved.length ? { ...older, list: [...moved, ...older.list.filter(u => !held.has(u.id))] } : older;
}

export interface Earlier { /** The newest ones and all that was read of those before. */ all: Update[]; /** There may be more, and they can be asked for. */ more: boolean; /** Nothing comes before these. */ end: boolean; reading: boolean; problem: string | null; read(): void }

/** `cut`: the newest ones are as many as the portal sends, so there may be more. */
export function useOlderCheckins({ client, ctx, feed, cut, kept }: { client: Client; ctx: Context; feed: Update[]; cut: boolean; kept: { current: { older?: Older } } }): Earlier {
  const [older, setOlder] = useState<Older>(kept.current.older ?? NONE), [reading, setReading] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const was = useRef(feed), busy = useRef(false), live = useRef(true), now = useRef(older);
  const put = (next: Older) => { now.current = next; kept.current.older = next; setOlder(next); };
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => { const before = was.current; was.current = feed; const next = carried(now.current, before, feed); if (next !== now.current) put(next); }, [feed]);

  const all = useMemo(() => {
    const oldest = last(feed);
    if (!cut || !older.list.length || !oldest) return feed;
    const ids = new Set(feed.map(u => u.id));
    return [...feed, ...older.list.filter(u => !ids.has(u.id) && isBefore(u, oldest))];
  }, [feed, cut, older]);
  const more = cut && !older.end && !older.cannot && older.list.length < OLDER_MOST;
  const read = () => {
    const from = last(all);
    if (busy.current || !more || !from) return;
    busy.current = true; setReading(true); setProblem(null);
    void earlierThan(client, ctx, from).then(got => {
      if (!live.current) return;
      const held = new Set(now.current.list.map(u => u.id));
      put(got ? { list: [...now.current.list, ...got.filter(u => !held.has(u.id))], ...(got.length < FEED_MOST ? { end: true } : {}) } : { ...now.current, cannot: true });
    }, e => { if (live.current) setProblem(explain(e) || "The earlier check-ins could not be read."); }).finally(() => { busy.current = false; if (live.current) setReading(false); });
  };
  return { all, more, end: !cut || !!older.end, reading, problem, read };
}
