// Reading for Decisions and actions (outcomes.ts): which sessions are read and when, and what is remembered of them in this view.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { frameHidden } from "@mini/kit";
import { mini, type MiniCollab } from "@mini/sdk";
import { breakoutLab } from "./breakout";
import type { MadeCardTask } from "./cardTaskItems";
import { GROUPS, readingOrder, readSession, type Found, type FoundIn, type GroupBy } from "./outcomes";
import { onDevice } from "./kept";
import { leaveAt, libraryPlace } from "./librarySpot";
import type { Listed, SessionInfo, SessionList } from "./model";
import { parkLab } from "./park";
import type { Room } from "./rooms";
import { lookedAt } from "./waitingFor";

/** This many sessions are read at first, and as many more at each press of "Read older sessions". */
export const READ_AT_ONCE = 60;
/** How many rooms are open at the same time. */
const LANES = 3;
/** A session read less than this long ago, and not opened since, is not read again. */
export const FRESH_FOR_MS = 60_000;

interface Kept { at: number; found: FoundIn }
/** What was read, by place and person, then by session. In this view's memory alone. */
const known = new Map<string, Map<string, Kept>>();
/** Tests start with nothing read. */
export const forgetLibrary = (): void => { known.clear(); leaveAt(null); };

const GROUP_KEY = "creative.library.group";
export const groupKept = (): GroupBy => { const v = onDevice.getItem(GROUP_KEY); return (GROUPS as readonly string[]).includes(v ?? "") ? (v as GroupBy) : "session"; };
export const keepGroup = (g: GroupBy): void => onDevice.setItem(GROUP_KEY, g);

const setting = (on: (s: Readonly<Record<string, unknown>>) => boolean): boolean => { try { return on(mini.settings); } catch { return false; /* not hosted yet */ } };
const outOfSight = (): boolean => frameHidden() || document.visibilityState === "hidden";

export interface Library {
  /** What the sessions of this list gave, those that were read, in the order of `order`. */
  found: readonly Found[];
  /** The sessions as they are shown: on now, then the newest first. */
  order: readonly Listed[];
  /** How many of the sessions to read were read, and how many that is. */
  read: number; toRead: number;
  /** Reading now, and whether anything was read here before. */
  reading: boolean;
  /** Sessions that could not be read this time and never were. */
  failed: number;
  /** Older sessions not read yet. */
  older: number;
  readOlder(): void;
  /** How many sessions are read at most, for coming back. */
  limit: number;
  again(): void;
  /** A card's task was made here just now: its row says so at once. */
  made(session: string, card: string, task: MadeCardTask): void;
  /** Reads one session again now. */
  refresh(session: string): void;
}

/** Reads the sessions of `list` while the screen shows: at once, on coming back to it after a while, and never on a timer. */
export function useLibrary(room: Room<SessionInfo>, list: SessionList, start: number = READ_AT_ONCE): Library {
  const scope = room.scope.key, place = libraryPlace(room);
  const [limit, setLimit] = useState(start), [, draw] = useState(0);
  const [reading, setReading] = useState(true);
  const failed = useRef(new Set<string>());
  const order = useMemo(() => readingOrder(list), [list]);
  const want = useMemo(() => order.slice(0, limit), [order, limit]);
  const now = useRef({ want, order, scope, place });
  now.current = { want, order, scope, place };
  // One change of what is known gives one new list, however many sessions there are.
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const self = useMemo(() => {
    let alive = false, turn = 0, busy = false, more = false;
    const again = async (all: boolean): Promise<void> => {
      if (!alive || outOfSight()) return;
      if (busy) { more = true; return; }
      busy = true;
      const mine = ++turn, { scope: at, place: here, order: listed } = now.current, ids = new Set(listed.map((r) => r.session));
      const have = known.get(here) ?? new Map<string, Kept>();
      known.set(here, have);
      const t = Date.now();
      const due = now.current.want.filter(({ session }) => {
        const k = have.get(session);
        return !k || (all ? t - k.at > 1500 : t - k.at >= FRESH_FOR_MS || (lookedAt(at, session) ?? 0) >= k.at || (k.found.until !== undefined && k.found.until <= t));
      });
      // Those never read come first: the screen fills before it is brought up to date.
      due.sort((a, b) => Number(have.has(a.session)) - Number(have.has(b.session)));
      const current = () => alive && mine === turn && now.current.place === here;
      if (due.length) setReading(true);
      const collab = (mini as { collab?: MiniCollab }).collab, o = { park: setting(parkLab), tables: setting(breakoutLab), listed: (s: string) => ids.has(s) };
      let shownAt = 0, waits: ReturnType<typeof setTimeout> | undefined;
      // A few at a time, so a long list is drawn a handful of times and not once for each session.
      const show = () => {
        if (waits) return;
        waits = setTimeout(() => { waits = undefined; shownAt = Date.now(); if (current()) bump(); }, Math.max(0, 120 - (Date.now() - shownAt)));
      };
      const lane = async () => {
        for (let row = due.shift(); row && current() && !outOfSight(); row = due.shift()) {
          const got = await readSession(collab, at, { row, ...o });
          if (!current()) return;
          if (got) { have.set(row.session, { at: Date.now(), found: got }); failed.current.delete(row.session); } else if (!have.has(row.session)) failed.current.add(row.session);
          show();
        }
      };
      await Promise.all(Array.from({ length: LANES }, lane));
      clearTimeout(waits);
      busy = false;
      if (!alive) return;
      bump();
      if (more) { more = false; void again(false); return; }
      setReading(false);
    };
    return { again, start: () => { alive = true; }, stop: () => { alive = false; } };
  }, []);

  useEffect(() => { self.start(); return self.stop; }, [self]);
  const wanted = want.map((r) => `${r.session}:${r.kind}`).join("\n");
  useEffect(() => { failed.current.clear(); draw((n) => n + 1); }, [place]);
  useEffect(() => { void self.again(false); }, [self, place, wanted]);
  useEffect(() => {
    let off: (() => void) | undefined, first = true;
    // A moment later, once the page itself knows that it is on screen again.
    try { off = mini.onActive((active) => { if (active && !first) setTimeout(() => { void self.again(false); }, 0); first = false; }); } catch { /* a host that does not say */ }
    return () => off?.();
  }, [self]);

  const have = known.get(place);
  // What turns over at a set time (a writing round) is read again then.
  const until = useMemo(() => { const at = want.flatMap((r) => have?.get(r.session)?.found.until ?? []).filter((u) => u > Date.now()); return at.length ? Math.min(...at) : null; }, [want, have, version]);
  useEffect(() => {
    if (until === null) return;
    const timer = setTimeout(() => { void self.again(false); }, Math.min(2 ** 31 - 1, Math.max(0, until - Date.now()) + 400));
    return () => clearTimeout(timer);
  }, [until, self]);

  const found = useMemo(() => want.flatMap((r) => have?.get(r.session)?.found.items ?? []), [want, have, version]);
  const read = want.reduce((n, r) => n + (have?.has(r.session) ? 1 : 0), 0);
  return {
    found, order, read, toRead: want.length, reading, failed: want.filter((r) => failed.current.has(r.session)).length, older: Math.max(0, order.length - want.length),
    limit, readOlder: () => setLimit((l) => l + READ_AT_ONCE),
    again: () => { failed.current.clear(); void self.again(true); },
    made: (session, card, task) => {
      const k = have?.get(session);
      if (!k) return;
      have?.set(session, { ...k, found: { ...k.found, items: k.found.items.map((f) => (f.card === card ? { ...f, task } : f)) } });
      bump();
    },
    refresh: (session) => { const k = have?.get(session); if (k) { have?.set(session, { ...k, at: 0 }); void self.again(false); } },
  };
}
