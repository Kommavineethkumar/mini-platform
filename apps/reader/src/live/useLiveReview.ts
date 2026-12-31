// Live reviews: the shared room of the review that is open (people.ts says what it carries), the reads it asks for
// (refetch.ts), and what is new since. App holds this, not the panel: following somebody goes on with the panel closed.
//
// Nothing here is needed for a review to work. With no room (an older Mini, one that could not be opened, no connection) the
// hook reports nobody. Nobody can say then that something was written, so while the panel is on screen it looks by itself now
// and then (ALONE_MS). It does with a room too, far less often: a comment written in the Portal app is said by nobody.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import type { ActiveReview, ReviewPanelProps } from "../ReviewPanel";
import { sha256Hex, type ReviewView } from "../review";
import { arrivalWords, markSeen, parseSignal, type PeerLike, type News, type Reader, readersOf, readNews, type ReviewPlace, roomName, scopeFits, signalOf } from "./people";
import { makeRefetcher, type ReadResult, type Refetcher } from "./refetch";

type Refresh = NonNullable<ReviewPanelProps["commentRefresh"]>;
export type Connection = "off" | "live" | "offline";

export interface LiveReview {
  connection: Connection;
  /** The other people reading, by name. */
  people: Reader[];
  /** Keys (people.ts: noteKey, replyKeyOf) of what came since the review was opened here and has not been seen. */
  fresh: ReadonlySet<string>;
  seen(keys: readonly string[]): void;
  /** This person's comment or reply is confirmed: tell the others to look. */
  written(): void;
  /** The Portal no longer lets this person read the comments. */
  denied: boolean;
  /** The panel was told so itself, by a refresh the person asked for. */
  deny(): void;
  /** Set by the panel: true while it is in the middle of something that a fresh review must not disturb. */
  busy: { current: (() => boolean) | undefined };
}

const SETTLE_PAGE_MS = 400;
/** How often the panel looks for new comments while there is no room to be told in. */
export const ALONE_MS = 30_000;
/** With a room, one look in so many is taken. */
export const WITH_ROOM = 4;
const NONE: ReadonlySet<string> = new Set();
const collabApi = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;

export function useLiveReview(p: { refresh: Refresh | undefined; active: ActiveReview | null; page: number; announce(text: string): void }): LiveReview {
  const context = mini.context;
  const latest = useRef(p);
  latest.current = p;
  const view = p.active?.view;
  const reviewId = p.refresh ? view?.review.id : undefined;
  const at: ReviewPlace | null = reviewId && context?.account && context.org && context.workspace && context.project
    ? { account: context.account, org: context.org, workspace: context.workspace, project: context.project } : null;
  const key = at && reviewId ? JSON.stringify([at.account, at.org, at.workspace, at.project, reviewId]) : "";

  const [connection, setConnection] = useState<Connection>("off");
  const [peers, setPeers] = useState<readonly PeerLike[]>([]);
  const [me, setMe] = useState<string>();
  const [deniedView, setDeniedView] = useState<ReviewView>();
  const denied = !!view && deniedView === view;
  const busy = useRef<() => boolean>();
  const room = useRef<CollabRoom<unknown, unknown> | null>(null);
  const fetcher = useRef<Refetcher>();
  /** When each session last moved, in this window's own count. */
  const moved = useRef(new Map<string, number>());
  const wrote = useRef({ key: "", count: 0 });

  const publish = useCallback(() => {
    const open = latest.current.active, r = room.current;
    if (!open || !r || r.status === "closed") return;
    try { r.setPresence({ live: signalOf(open.revision, latest.current.page, wrote.current.count) }); } catch { /* the room is closing */ }
  }, []);

  useEffect(() => {
    const c = collabApi();
    if (!key || !at || !reviewId || denied) return;
    if (wrote.current.key !== key) wrote.current = { key, count: 0 };
    let gone = false, turn = 0;
    let offs: (() => void)[] = [];
    let greet: ReturnType<typeof setTimeout> | undefined;
    const places = new Map<string, string>(), counts = new Map<string, number>();
    let ticks = 0, askedRevision = 0, wasOffline = false;
    const scope = () => { try { return c?.scope(); } catch { return undefined; } };

    const read = async (): Promise<ReadResult> => {
      const { refresh, active } = latest.current;
      if (!active || !refresh?.current() || busy.current?.()) return "held";
      let fresh: ReviewView;
      try { fresh = await refresh.read(); }
      catch (e) {
        const status = (e as { status?: number } | null)?.status;
        if (status !== 401 && status !== 403 && status !== 404) return "failed";
        if (gone || latest.current.active?.view !== active.view || !refresh.current()) return "held";
        setDeniedView(active.view);
        return "over";
      }
      if (gone) return "over";
      // Something else changed the review meanwhile (a comment sent here, another revision): this answer may be the older one.
      if (latest.current.active?.view !== active.view || !refresh.current() || busy.current?.()) return "held";
      if (!refresh.matches(fresh) || JSON.stringify(fresh) === JSON.stringify(active.view)) return "same";
      refresh.apply(fresh);
      return "new";
    };
    const hidden = () => document.visibilityState === "hidden";
    const refetcher = makeRefetcher({ read, hidden });
    fetcher.current = refetcher;

    const drop = () => {
      for (const off of offs) off();
      offs = [];
      clearTimeout(greet); greet = undefined;
      const r = room.current;
      room.current = null;
      places.clear(); counts.clear(); moved.current.clear();
      if (r && r.status !== "closed") {
        // Said first, so the others stop showing this person at once and not when their last word runs out.
        try { r.setPresence({ live: null }); } catch { /* closing */ }
        r.close();
      }
    };
    const none = () => { setConnection("off"); setPeers([]); };

    const onPresence = () => {
      const r = room.current;
      if (!r) return;
      const now = r.presence() as readonly PeerLike[];
      let told = false, newcomer = false;
      for (const peer of now) {
        const { place, wrote: n } = parseSignal(peer.live);
        const spot = place ? `${place.revision}/${place.page}` : "";
        if (!places.has(peer.session)) newcomer = true;
        if (places.get(peer.session) !== spot) { places.set(peer.session, spot); moved.current.set(peer.session, ++ticks); }
        if ((counts.get(peer.session) ?? 0) !== n) { counts.set(peer.session, n); told = true; }
        const known = latest.current.active?.view.review.latestRevision ?? 0;
        if (place && place.revision > known && place.revision !== askedRevision) { askedRevision = place.revision; told = true; }
      }
      const here = new Set(now.map((x) => x.session));
      for (const session of [...places.keys()]) if (!here.has(session)) { places.delete(session); moved.current.delete(session); }
      if (told) refetcher.ask("told");
      // Somebody who just came learns who is here now, not at the next heartbeat. Spread out: everybody here does this.
      if (newcomer) greet ??= setTimeout(() => { greet = undefined; publish(); }, 100 + Math.random() * 800);
      setPeers(now.slice());
    };
    const onStatus = () => {
      const r = room.current;
      if (!r) return;
      if (r.status === "closed" || r.status === "access-removed") {
        // Whether the comments may still be read is the Portal's to say, not the room's.
        if (r.status === "access-removed") refetcher.ask("back");
        none();
        return;
      }
      if (r.status === "loading") return; // what was said before still holds
      if (r.status === "live" && wasOffline) refetcher.ask("back");
      wasOffline = r.status === "offline";
      setConnection(wasOffline ? "offline" : "live");
    };
    const open = async () => {
      if (!c) return;
      const mine = ++turn;
      const stale = () => gone || mine !== turn;
      drop();
      none();
      const s = scope();
      setMe(scopeFits(s, at) ? s?.self?.id : undefined);
      if (!scopeFits(s, at)) return;
      try {
        const name = roomName(await sha256Hex(new TextEncoder().encode(reviewId)));
        if (stale() || !scopeFits(scope(), at)) return;
        const r = await c.room(name);
        if (stale() || !scopeFits(r.scope, at) || !scopeFits(scope(), at)) { r.close(); return; }
        room.current = r;
        offs = [r.subscribe("presence", onPresence), r.subscribe("status", onStatus)];
        publish();
        onStatus();
        onPresence();
      } catch { /* No room for this review: it works as it does without one. */ }
    };
    void open();
    // The panel says what it is busy with (`busy`) from when it is on screen until it is closed.
    let looks = 0;
    const alone = setInterval(() => {
      if (busy.current && !hidden() && (++looks % WITH_ROOM === 0 || room.current?.status !== "live")) refetcher.ask("back");
    }, ALONE_MS);
    const offScope = c?.onScope((s) => {
      if (!room.current || room.current.status === "closed" || s.key !== room.current.scope.key) void open();
    });
    const onVisibility = () => {
      if (!hidden()) {
        if (!room.current) { void open(); if (busy.current) refetcher.ask("back"); }
        else refetcher.ask("back");
      }
      refetcher.visibility();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", onVisibility);
      offScope?.();
      clearInterval(alone);
      refetcher.stop();
      if (fetcher.current === refetcher) fetcher.current = undefined;
      drop();
      none();
    };
    // `at` and `reviewId` are in the key.
  }, [key, denied, publish]);

  // Where this window is, once it has settled: scrolling past ten pages is not ten messages.
  const revision = p.active?.revision;
  useEffect(() => {
    if (connection === "off") return;
    const t = setTimeout(publish, SETTLE_PAGE_MS);
    return () => clearTimeout(t);
  }, [connection, revision, p.page, publish]);

  const written = useCallback(() => { wrote.current.count++; publish(); }, [publish]);

  const deny = useCallback(() => setDeniedView(latest.current.active?.view), []);

  // ---- what is new ---------------------------------------------------------------------------------------------------
  const [news, setNews] = useState<News | null>(null);
  const newsNow = useRef<News | null>(null);
  useLayoutEffect(() => {
    if (!view || !reviewId) return;
    const { news: next, came } = readNews(newsNow.current, view, me);
    if (next !== newsNow.current) { newsNow.current = next; setNews(next); }
    const words = arrivalWords(came);
    if (words) latest.current.announce(words);
  }, [view, reviewId, me]);
  const seen = useCallback((keys: readonly string[]) => {
    const now = newsNow.current;
    if (!now) return;
    const next = markSeen(now, keys);
    if (next !== now) { newsNow.current = next; setNews(next); }
  }, []);

  const people = useMemo(() => readersOf(peers, me, moved.current), [peers, me]);
  const fresh = news && news.review === reviewId && news.fresh.size ? news.fresh : NONE;
  return useMemo(() => ({ connection, people, fresh, seen, written, denied, deny, busy }), [connection, people, fresh, seen, written, denied, deny]);
}
