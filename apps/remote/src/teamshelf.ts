// "Team shelf" on the paired phone (docs/design/collaboration-framework.md, "Team shelf"): the few things the workspace or project in
// front is working from, and one press to have one open on the computer. The pure part that the phone (ui/TeamShelf.tsx) and the
// computer's shell (ui/shell/src/state/phoneShelf.ts) share.
//
// The computer publishes it in its Remote state as one more status item (`SHELF_STATUS`), so it reaches paired phones and nothing else.
// The phone sends back `focus_app {appId: "core", viewId: "shelf", openIfClosed: false, params}`: the host marks it as from a paired
// phone and refuses it from one that may only read. A press names a thing the phone was shown, never one of its own.
import { plain } from "./runcard";

export const SHELF_STATUS = "core.shelf";
export const SHELF_VIEW = "shelf";
/** As many as a shelf holds (`SHELF_MAX`). */
export const ON_PHONE_MAX = 24;

export interface Kept {
  /** Made up on the computer: nothing of the thing's key is in it. */
  id: string;
  title: string;
  /** Its app, by name. */
  app: string;
  /** What the team wrote beside it. */
  note?: string;
  /** Who kept it: "you", or a teammate's name. */
  by: string;
  /** Why it does not open on the computer. */
  off?: string;
}
export interface ShelfLast { cmd: string; ok: boolean; say: string }
export interface ShelfDigest {
  v: 1;
  /** Made up on the computer for the place in front, so a press meant for one team never reaches another. */
  place: string;
  where: string;
  /** In the team's own order. */
  items: Kept[];
  /** The computer cannot reach the team now: it may have changed. */
  old?: true;
  last: ShelfLast | null;
}
export interface ShelfWire { shelf: 1; place: string; /** This press's own id, so a retried or doubled command acts once. */ cmd: string; id: string }

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const id = (v: unknown): v is string => typeof v === "string" && ID.test(v);

export const shelfCommand = (params: ShelfWire) => ({ op: "focus_app" as const, appId: "core", viewId: SHELF_VIEW, openIfClosed: false, target: "host" as const, params });

/** A press read back on the computer. Only this shape; anything else is ignored. */
export const parseShelfWire = (raw: unknown): ShelfWire | null =>
  isObj(raw) && raw.shelf === 1 && id(raw.place) && id(raw.cmd) && id(raw.id) ? { shelf: 1, place: raw.place, cmd: raw.cmd, id: raw.id } : null;

export const shelfItem = (d: ShelfDigest) => ({ appId: SHELF_STATUS, appName: "Team shelf", icon: "bookmark", shelf: d });

/** Read back defensively (it crossed the host and the relay). Null when it is not one. */
export function parseShelfDigest(raw: unknown): ShelfDigest | null {
  if (!isObj(raw) || raw.v !== 1 || !id(raw.place)) return null;
  const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, ON_PHONE_MAX).flatMap((i): Kept[] => {
    if (!isObj(i) || !id(i.id)) return [];
    const title = plain(i.title, 200), note = plain(i.note, 300), off = plain(i.off, 120);
    return title ? [{ id: i.id, title, app: plain(i.app, 60), by: plain(i.by, 160), ...(note ? { note } : {}), ...(off ? { off } : {}) }] : [];
  });
  const l = raw.last, last = isObj(l) && id(l.cmd) ? { cmd: l.cmd, ok: l.ok === true, say: plain(l.say, 240) } : null;
  return { v: 1, place: raw.place, where: plain(raw.where, 80), items, ...(raw.old === true ? { old: true as const } : {}), last };
}

/** "Launch plan and 2 others", for the row at rest. */
export function shelfSays(d: ShelfDigest): string {
  const [first] = d.items, others = d.items.length - 1;
  if (!first) return "";
  return others ? `${first.title} and ${others} ${others === 1 ? "other" : "others"}` : first.title;
}

/** Split the computer's status items into this and the rest. */
export function takeShelfDigest<T>(items: readonly T[]): { digest: ShelfDigest | null; rest: T[] } {
  let digest: ShelfDigest | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === SHELF_STATUS) { digest ??= parseShelfDigest(it.shelf); continue; }
    rest.push(it);
  }
  return { digest, rest };
}
