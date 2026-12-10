// One surface, the model (labs `surface`; apps.html "One surface"; CRITIQUE row 3/5/2). A note in Notes, a sticky on a
// Canvas board and a card on the Team board's personal board can be one object shown up to three ways. This module keeps which items are one object; the store (oneSurfaceStore.ts)
// keeps it in this device's storage and talks to the apps. Pure: no DOM, no signals.
//
// An object has text, a revision that grows with every edit, and its places: at most one item per app (`app`, the app's own
// `scope` such as a workspace or a board, the `item` id, the place's name, the view params that open it there, and the revision
// that item last showed). The apps keep their own items as before; the shell only tells each app the object's text.
//
// The rules, held here:
//   - Only the app that has a place in an object may edit it, see it or leave it; an app names no other app's item.
//   - "Put on …" adds a pending place in the other app; that app makes the item and says where it is. One item per app, and
//     one "Put on …" at a time: a second one waits until the first is taken (or forgotten).
//   - Leaving (a separate copy, or a delete in that app) takes out that app's place only. Nothing is ever deleted elsewhere.
//     An object left with one place is not shared any more and is forgotten (its item stays as it is).
//   - Text is at most SURFACE_TEXT_MAX characters; a longer edit is refused, never cut.
import { SURFACE_TEXT_MAX, isSurfaceApp, isSurfaceId, parseSurfaceParams, surfaceWhere, type SurfaceParams, type SurfacePlaceIn, type SurfaceView } from "@mini/types/oneSurface";

export interface SurfacePlace { app: string; scope: string; item: string; where: string; params: SurfaceParams; rev: number }
export interface SurfaceObject {
  id: string;
  text: string;
  rev: number;
  places: SurfacePlace[];
  /** An app asked to take it ("Put on …"), and when. Forgotten after PENDING_MS. */
  pending?: { app: string; at: number };
}
export interface SurfaceBook { v: 1; objects: SurfaceObject[] }

/** At most this many shared objects are kept; the oldest go first. */
export const MAX_OBJECTS = 500;
/** How long a "Put on …" waits for the other app to take it. */
export const PENDING_MS = 5 * 60_000;

export const emptyBook = (): SurfaceBook => ({ v: 1, objects: [] });

const placeOf = (o: SurfaceObject, app: string): SurfacePlace | undefined => o.places.find((p) => p.app === app);
const replace = (b: SurfaceBook, o: SurfaceObject): SurfaceBook => ({ ...b, objects: b.objects.map((x) => (x.id === o.id ? o : x)) });
const withoutObj = (b: SurfaceBook, id: string): SurfaceBook => ({ ...b, objects: b.objects.filter((x) => x.id !== id) });

/** A new object id: `obj_` and letters and digits. */
export function newSurfaceId(now: number, rnd: () => number = Math.random): string {
  return `obj_${now.toString(36)}${Math.floor(rnd() * 36 ** 6).toString(36).padStart(6, "0")}`.slice(0, 28);
}

/** The object `app`'s item `scope`/`item` belongs to, if any. */
export function objectOfItem(b: SurfaceBook, app: string, scope: string, item: string): SurfaceObject | undefined {
  return b.objects.find((o) => o.places.some((p) => p.app === app && p.scope === scope && p.item === item));
}

export type PutResult =
  | { ok: true; book: SurfaceBook; id: string }
  | { ok: false; reason: string };

/**
 * `from`'s item becomes an object (or is already one) that is on its way to `to`. Refused when `to` is `from`, when the object is
 * already in `to`, when it is still on its way to another app, or when the text is too long for every place to hold it.
 */
export function putOn(b: SurfaceBook, from: string, place: SurfacePlaceIn, text: string, to: string, now: number, toName: string, newId: () => string, nameOf: (app: string) => string = (a) => a): PutResult {
  if (!isSurfaceApp(from) || !isSurfaceApp(to) || from === to) return { ok: false, reason: `It is already in ${toName}.` };
  if (text.length > SURFACE_TEXT_MAX) return { ok: false, reason: `It is too long to show in ${toName}: ${SURFACE_TEXT_MAX.toLocaleString("en")} characters at most.` };
  const was = objectOfItem(b, from, place.scope, place.item);
  const there = was ? placeOf(was, to) : undefined;
  if (there) return { ok: false, reason: `It is already on ${there.where}.` };
  if (was?.pending && was.pending.app !== to) return { ok: false, reason: `It is still on its way to ${nameOf(was.pending.app)}. Try again once it is there.` };
  if (was) {
    const o: SurfaceObject = { ...was, text, rev: was.text === text ? was.rev : was.rev + 1, pending: { app: to, at: now } };
    o.places = o.places.map((p) => (p.app === from ? { ...p, where: place.where, params: place.params, rev: o.rev } : p));
    return { ok: true, book: replace(b, o), id: o.id };
  }
  const id = newId();
  const o: SurfaceObject = { id, text, rev: 1, places: [{ app: from, ...place, rev: 1 }], pending: { app: to, at: now } };
  const objects = [...b.objects, o];
  return { ok: true, book: { ...b, objects: objects.slice(Math.max(0, objects.length - MAX_OBJECTS)) }, id };
}

/**
 * `app` made the item for the pending object `id` at `place`, with the text the object had at revision `rev` (when it was
 * offered; its current one by default). It joins the object showing that revision, so an edit made elsewhere while the app was
 * still making the item (or asking the person) reaches it next, and is never taken back by the older text.
 */
export function taken(b: SurfaceBook, id: string, app: string, place: SurfacePlaceIn, rev?: number): SurfaceBook {
  const o = b.objects.find((x) => x.id === id);
  if (!o || o.pending?.app !== app || placeOf(o, app)) return b;
  const at = rev !== undefined && Number.isSafeInteger(rev) && rev >= 0 ? Math.min(rev, o.rev) : o.rev;
  return replace(b, { ...o, pending: undefined, places: [...o.places, { app, ...place, rev: at }] });
}

/** The pending "Put on …" of `id` did not happen: an object left with one place is forgotten. */
export function notTaken(b: SurfaceBook, id: string): SurfaceBook {
  const o = b.objects.find((x) => x.id === id);
  if (!o?.pending) return b;
  return o.places.length < 2 ? withoutObj(b, id) : replace(b, { ...o, pending: undefined });
}

export type EditResult = { book: SurfaceBook; changed: boolean };

/** `app` changed its item of `id` to `text`: the object takes it and every other place is behind until it follows. */
export function edited(b: SurfaceBook, app: string, id: string, text: string): EditResult {
  const o = b.objects.find((x) => x.id === id);
  const p = o ? placeOf(o, app) : undefined;
  if (!o || !p || text.length > SURFACE_TEXT_MAX) return { book: b, changed: false };
  if (o.text === text) {
    return p.rev === o.rev ? { book: b, changed: false } : { book: replace(b, { ...o, places: o.places.map((x) => (x === p ? { ...x, rev: o.rev } : x)) }), changed: false };
  }
  const rev = o.rev + 1;
  return { book: replace(b, { ...o, text, rev, places: o.places.map((x) => (x.app === app ? { ...x, rev } : x)) }), changed: true };
}

/** `app`'s item of `id` now shows the object as of `rev`. */
export function seen(b: SurfaceBook, app: string, id: string, rev: number): SurfaceBook {
  const o = b.objects.find((x) => x.id === id);
  const p = o && placeOf(o, app);
  if (!o || !p || rev > o.rev || rev <= p.rev) return b;
  return replace(b, { ...o, places: o.places.map((x) => (x === p ? { ...x, rev } : x)) });
}

export interface Left { book: SurfaceBook; left: SurfacePlace[]; forgotten: boolean }

/** `app`'s item leaves `id`. What stays elsewhere is returned (it is never touched); one place left means nothing is shared now. */
export function leave(b: SurfaceBook, app: string, id: string): Left {
  const o = b.objects.find((x) => x.id === id);
  if (!o || !placeOf(o, app)) return { book: b, left: [], forgotten: false };
  const left = o.places.filter((p) => p.app !== app);
  if (left.length < 2 && !o.pending) return { book: withoutObj(b, id), left, forgotten: true };
  if (!left.length) return { book: withoutObj(b, id), left, forgotten: true };
  return { book: replace(b, { ...o, places: left }), left, forgotten: false };
}

/** Forget "Put on …" requests older than PENDING_MS (and an object they leave with one place). */
export function expire(b: SurfaceBook, now: number): SurfaceBook {
  let out = b;
  for (const o of b.objects) if (o.pending && now - o.pending.at > PENDING_MS) out = notTaken(out, o.id);
  return out;
}

/** The place `app` can open for object `id` (the asker must have a place in it too). */
export function placeToOpen(b: SurfaceBook, asker: string, id: string, app: string): SurfacePlace | null {
  const o = b.objects.find((x) => x.id === id);
  return o && placeOf(o, asker) ? placeOf(o, app) ?? null : null;
}

/** What `app` is told: every object with an item there, its text, and where else it lives, by name only. */
export function viewsFor(b: SurfaceBook, app: string, nameOf: (app: string) => string): SurfaceView[] {
  return b.objects.flatMap((o) => {
    const mine = o.places.filter((p) => p.app === app);
    if (!mine.length) return [];
    return [{
      id: o.id, text: o.text, rev: o.rev,
      here: mine.map((p) => ({ scope: p.scope, item: p.item, rev: p.rev })),
      elsewhere: o.places.filter((p) => p.app !== app).map((p) => ({ app: p.app, appName: nameOf(p.app), where: p.where })),
      ...(o.pending ? { pending: { app: o.pending.app, appName: nameOf(o.pending.app) } } : {}),
    }];
  });
}

/** The apps with a place in `id` (or pending), so each can be told it changed. */
export const appsOf = (b: SurfaceBook, id: string): string[] => {
  const o = b.objects.find((x) => x.id === id);
  return o ? [...new Set([...o.places.map((p) => p.app), ...(o.pending ? [o.pending.app] : [])])] : [];
};

/** The book as kept in storage, checked; anything malformed is left out. */
export function parseBook(raw: unknown): SurfaceBook {
  const r = raw as { v?: unknown; objects?: unknown } | null;
  if (r?.v !== 1 || !Array.isArray(r.objects)) return emptyBook();
  const objects: SurfaceObject[] = [];
  const seenIds = new Set<string>();
  for (const x of r.objects as unknown[]) {
    const o = x as Partial<SurfaceObject> | null;
    if (!o || !isSurfaceId(o.id) || seenIds.has(o.id) || typeof o.text !== "string" || o.text.length > SURFACE_TEXT_MAX || !Number.isSafeInteger(o.rev) || !Array.isArray(o.places)) continue;
    const places: SurfacePlace[] = [];
    for (const p of o.places as Partial<SurfacePlace>[]) {
      const where = surfaceWhere(p?.where), params = parseSurfaceParams(p?.params);
      if (!p || !isSurfaceApp(p.app) || typeof p.scope !== "string" || !p.scope || typeof p.item !== "string" || !p.item || !where || !params || !Number.isSafeInteger(p.rev)) continue;
      if (places.some((q) => q.app === p.app)) continue;
      places.push({ app: p.app, scope: p.scope, item: p.item, where, params, rev: Math.min(p.rev as number, o.rev as number) });
    }
    const pending = o.pending && isSurfaceApp(o.pending.app) && Number.isFinite(o.pending.at) ? { app: o.pending.app, at: o.pending.at } : undefined;
    if (places.length + (pending ? 1 : 0) < 2) continue;
    seenIds.add(o.id);
    objects.push({ id: o.id, text: o.text, rev: o.rev as number, places, ...(pending ? { pending } : {}) });
  }
  return { v: 1, objects: objects.slice(-MAX_OBJECTS) };
}
