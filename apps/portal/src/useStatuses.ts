// Reads what teammates say of themselves (statuses.ts) for every place that shows or picks a person, from one read shared by the page:
// a room for each workspace the reader is in. An extra: while it is on its way, or when it failed, nothing is said and nothing waits.
import { useEffect, useState } from "preact/hooks";
import { isForbidden, mini } from "./host";
import * as api from "./portal";
import type { Session } from "./session";
import { newestStatuses, statusPlaces, statusesIn, statusesOf, type Status } from "./statuses";
import { inTurn } from "./teamItems";
import { bare } from "./util";

/** The rooms say nothing when they change (no scope of `portal.invalidate` is theirs), so what is older than this is read again when it is next looked at. */
const STALE_MS = 60_000;
/** Rooms read at the same time. */
const AT_ONCE = 4;
/** How often a status on show is looked at again: it may be over, or end today by now. */
const LOOK_MS = 30_000;

interface Read { rooms: ReadonlyMap<string, readonly Status[]>; all: ReadonlyMap<string, Status>; at: number }
/** By person, organisation and workspaces, so nothing of one account or of a workspace one has left shows again. */
const kept = new Map<string, Read>();
const KEPT_MAX = 8;
const begun = new Set<string>();
const heard = new Set<() => void>();
/** Test hook: forget what was read. */
export function forgetStatuses() { kept.clear(); begun.clear(); }

/** A room's statuses; null when it could not be read. A Portal without these rooms, or one that is not this person's to read, has none. */
async function readRoom(account: string, org: string, place: string): Promise<Status[] | null> {
  const path = `/orgs/${encodeURIComponent(org)}/collab/workspace/${encodeURIComponent(place)}/core/status`;
  try { return statusesIn(await api.orMissing(mini.portal.request<unknown>(account, "GET", path)), place, Date.now()); }
  catch (e) { return isForbidden(e) ? [] : null; }
}

async function look(key: string, account: string, org: string, places: readonly string[]): Promise<void> {
  const was = kept.get(key);
  if (begun.has(key) || (was && Date.now() - was.at < STALE_MS)) return;
  begun.add(key);
  try {
    const rooms = new Map(await inTurn(places, AT_ONCE, async (place) => [place, await readRoom(account, org, place) ?? was?.rooms.get(place) ?? []] as const));
    kept.delete(key);
    kept.set(key, { rooms, all: newestStatuses([...rooms.values()].flat()), at: Date.now() });
    for (const old of kept.keys()) { if (kept.size <= KEPT_MAX) break; kept.delete(old); }
  } finally { begun.delete(key); }
  for (const draw of [...heard]) draw();
}

/**
 * What these people say of themselves now, by their bare id. Read while `on`; `who` may be empty until somebody is picked. The session
 * is handed over: what a Popover draws has none of its own.
 */
export function useStatuses(s: Session, who: readonly string[], on = true): { said: ReadonlyMap<string, Status>; now: number } {
  const org = bare(s.org.id);
  const [, tick] = useState(0);
  let front: string | undefined;
  try { front = mini.context?.workspace; } catch { /* outside the shell nothing is in front */ }
  const places = on ? statusPlaces(s.org.workspaces, front) : [];
  const key = JSON.stringify([s.account, org, bare(s.me.user.id), ...[...places].sort()]);
  useEffect(() => {
    if (!places.length) return;
    const draw = () => tick((n) => n + 1), read = () => { void look(key, s.account, org, places); };
    heard.add(draw);
    read();
    let off: (() => void) | undefined;
    try { off = mini.onActive?.((active) => { if (active) read(); }); } catch { /* outside the shell nothing says so */ }
    return () => { heard.delete(draw); off?.(); };
  }, [key]);
  const now = Date.now(), said = statusesOf(places.length ? kept.get(key)?.all : undefined, who, now), shows = said.size > 0;
  useEffect(() => {
    if (!shows) return;
    try { return mini.activeInterval?.(() => tick((n) => n + 1), LOOK_MS); } catch { return; /* it ends when it is next drawn */ }
  }, [shows]);
  return { said, now };
}
