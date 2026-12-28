// One way to read what a project's team keeps in a room, for the parts of a project's Home (docs/design/collaboration-framework.md):
// when its place on the page is nearly on screen, once for two parts that ask together, and again when the page is come back to
// after a while. A Portal without the room, or one that keeps it from this person, has nothing to show, and that is no failure.
import { useEffect, useRef } from "preact/hooks";
import type { CoreEntry } from "@mini/types/coreRoom";
import { parseCoreDoc } from "@mini/types/coreRoom";
import { isForbidden, mini } from "./host";
import { useResource } from "./kitx";
import { useOnScreen } from "./onScreen";
import * as api from "./portal";
import type { Session } from "./session";
import { bare } from "./util";

/** Two parts of one page that ask within this time share the read. */
const SAME_LOOK_MS = 1_000;
/** The rooms say nothing here when they change: what is older than this is read again when the page is next looked at. */
export const STALE_MS = 60_000;

/** Null for what this Portal does not have, or does not give this person. */
export async function quietly<T>(read: Promise<T>): Promise<T | null> {
  try { return await api.orMissing(read); } catch (e) { if (isForbidden(e)) return null; throw e; }
}

const begun = new Map<string, { at: number; read: Promise<unknown> }>();
/** The same read, begun a moment ago by another part of the page, is waited for and not asked twice. */
export function together<T>(key: string, start: () => Promise<T>): Promise<T> {
  const other = begun.get(key);
  if (other && Date.now() - other.at < SAME_LOOK_MS) return other.read as Promise<T>;
  // A read that failed is not waited for again: "Try again" asks.
  const read: Promise<T> = start().catch((e: unknown) => { if (begun.get(key)?.read === read) begun.delete(key); throw e; }).finally(() => { if (begun.get(key)?.read === read) setTimeout(() => { if (begun.get(key)?.read === read) begun.delete(key); }, SAME_LOOK_MS); });
  begun.set(key, { at: Date.now(), read });
  return read;
}
export function forgetRoomReads() { begun.clear(); }
// The Portal said that something is different: what is asked from here on is asked anew. This is heard before any part of a page hears it.
if (typeof window !== "undefined") window.addEventListener("mini:portal.invalidate", forgetRoomReads);

/** A room of a workspace or project as the Portal has it; null where there is no such room. Whoever is `me` asks: another person may be told less. */
export const roomOnce = (account: string, org: string, me: string, scope: { kind: "workspace" | "project"; id: string }, app: string, room: string): Promise<unknown> =>
  together(JSON.stringify([account, bare(me), bare(org), scope.kind, bare(scope.id), app, room]), () => quietly(api.roomInScope(account, bare(org), { kind: scope.kind, id: bare(scope.id) }, app, room)));
/** The entries of a project's room of this app; none where there is no such room. */
export const projectRoom = async (s: Session, project: string, app: string, room: string): Promise<CoreEntry[]> =>
  parseCoreDoc(await roomOnce(s.account, s.org.id, s.me.user.id, { kind: "project", id: project }, app, room)).entries;

/** The Portal's own answer about a project's board, columns and tasks alike, for the parts that need more of it than the list of tasks has. */
export const projectBoardRaw = (s: Session, project: string): Promise<unknown> =>
  together(JSON.stringify([s.account, s.me.user.id, "board", bare(project)]), () => quietly(mini.portal.request<unknown>(s.account, "GET", `/projects/${encodeURIComponent(bare(project))}/board`)));

export interface Look<T> { data: T | undefined; failed: boolean; loading: boolean; again: () => void; /** Put where the part goes until it has been on screen. */ near: ((node: HTMLElement | null) => void) | null }

/** What a part of the page needs, read when it is nearly in sight. What was read stays while it is read again, and when that fails. */
export function useLook<T>(read: () => Promise<T>, deps: unknown[]): Look<T> {
  const [near, seen] = useOnScreen();
  const res = useResource(read, deps, !seen, []);
  const readAt = useRef(0), again = useRef(res.reload);
  readAt.current = res.loadedAt ?? 0;
  again.current = res.reload;
  useEffect(() => {
    try { return mini.onActive?.((active) => { if (active && readAt.current && Date.now() - readAt.current >= STALE_MS) void again.current(); }); }
    catch { return; /* outside the shell nothing says so */ }
  }, []);
  return { data: res.data, failed: !!res.error, loading: res.loading, again: () => void res.reload(), near: seen ? null : near };
}
