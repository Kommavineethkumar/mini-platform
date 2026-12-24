// What watched pages had to say is kept in one value for all of them. Two things must not happen to it. A page that changes at every
// look must not push out what another page said this morning, before the summary tells of it. And it must not outgrow what the host takes
// of one value, a megabyte: 300 events of a page in Tamil or Japanese, at three bytes a letter, are more, and then no check could be
// saved any more. So the newest of each page stays, and of the rest the oldest give up their words first and then go. Pure.
import { EVENTS_KEPT, type WatchEvent } from "./types";

/** Bytes for all events together: well within the host's limit for one value (crates/mini-caps/src/kv.rs `MAX_VALUE_BYTES`). */
export const EVENTS_BYTES = 600_000;

/** How long a text is as UTF-8, which is what the host counts. */
export function bytesOf(s: string): number {
  let n = s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 0x7f) n += c > 0x7ff && (c < 0xd800 || c > 0xdfff) ? 2 : 1; }
  return n;
}
const size = (e: WatchEvent): number => bytesOf(JSON.stringify(e)) + 1;
/** One line of what is new and of what is gone: enough to say what it was, and to know the same news again. */
const short = (e: WatchEvent): WatchEvent => ({ ...e, ...(e.added ? { added: e.added.slice(0, 1) } : {}), ...(e.gone ? { gone: e.gone.slice(0, 1) } : {}), ...(e.posts ? { posts: { n: e.posts.n, list: e.posts.list.slice(0, 1) } } : {}) });

/** The events that are kept, oldest first. `watched`: the watches there are; the newest event of each is what the person is shown, and keeps all its words. */
export function fitEvents(events: readonly WatchEvent[], watched: ReadonlySet<string>, room = EVENTS_BYTES, most = EVENTS_KEPT): WatchEvent[] {
  let all = 0;
  const rows = events.map((e) => { const bytes = size(e); all += bytes; return { e, bytes }; });
  let over = events.length - most;
  if (over <= 0 && all <= room) return [...events];
  const newest = new Map(events.map((e) => [e.watch.id, e])), stays = (e: WatchEvent) => watched.has(e.watch.id) && newest.get(e.watch.id) === e;
  const old = rows.filter((r) => !stays(r.e)), gone = new Set<unknown>();
  const drop = (r: (typeof rows)[number]) => { all -= r.bytes; over--; gone.add(r); };
  for (const r of old) if (over > 0) drop(r);
  for (const r of old) { if (all <= room) break; if (gone.has(r)) continue; const e = short(r.e), bytes = size(e); all += bytes - r.bytes; r.e = e; r.bytes = bytes; }
  for (const r of [...old, ...rows]) { if (all <= room && over <= 0) break; if (!gone.has(r)) drop(r); }
  return rows.flatMap((r) => (gone.has(r) ? [] : [r.e]));
}
