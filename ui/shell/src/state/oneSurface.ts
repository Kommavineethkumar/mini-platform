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
//   - A place left by a delete is held for HOLD_MS, so the person's Undo in that app can bring the same item back into the
//     object (`restored`). While it is held the object is kept even with one place, which shows nothing linked there.
//   - Text is at most SURFACE_TEXT_MAX characters; a longer edit is refused, never cut. The app says its item grew past that
//     (`grown`), so the other places can say why they show an older text.
//   - An edit from a place that had not seen the object's newest text is joined with it when the two changes are clearly apart
//     (`joinTexts`, from the text that place last showed): every place then follows the joined text, and the person can undo the
//     join (`unjoin`). Anything else overtakes it: the edit shows, and the text it overtook is
//     kept (`others`) until the person chooses (`choose`). An object with a choice waiting is kept even with one place left.
//   - A place follows its workspace (`followWorkspaces`): a renamed one renames its canvas, a deleted one takes its places away.
import * as MINI from "@mini/types/appIds";
import { SURFACE_OTHERS_MAX, SURFACE_TEXT_MAX, boardWhere, isSurfaceApp, isSurfaceId, parseSurfaceParams, surfaceWhere, type SurfaceParams, type SurfacePlaceIn, type SurfaceView } from "@mini/types/oneSurface";
import { joinTexts } from "@mini/types/textMerge";

export interface SurfacePlace { app: string; scope: string; item: string; where: string; params: SurfaceParams; rev: number;
  /** While this place is behind (`rev` under the object's): the text it last showed. */
  base?: string;
  /** Its item is longer than an object carries now, so its text is not shared until it is shorter. */
  long?: true;
}
/** A text the object had until a place that had not seen it changed it too, and the app it came from. */
export interface SurfaceOther { app: string; text: string }
export interface SurfaceObject {
  id: string;
  text: string;
  rev: number;
  places: SurfacePlace[];
  /** An app asked to take it ("Put on …"), and when. Forgotten after PENDING_MS. */
  pending?: { app: string; at: number };
  /** Places left because their item was deleted there, and when: that app's Undo may bring the item back. Forgotten after HOLD_MS. */
  gone?: (SurfacePlace & { at: number })[];
  /** Versions kept for the person to choose from, oldest first. */
  others?: SurfaceOther[];
  /** Earlier texts of the object that a place which is behind may still say it shows (`seen`), so what it writes on from is known. */
  past?: { rev: number; text: string }[];
  /** The person chose a version while only one place was left: the object is forgotten once that place shows it. */
  last?: true;
}
export interface SurfaceBook { v: 1; objects: SurfaceObject[] }

/** At most this many shared objects are kept; the oldest go first. */
export const MAX_OBJECTS = 500;
/** How long a "Put on …" waits for the other app to take it. */
export const PENDING_MS = 5 * 60_000;
/** How long a place left by a delete waits for that app's Undo to bring the item back. */
export const HOLD_MS = 30 * 60_000;

/** At most this many earlier texts of an object are kept; the oldest go first. */
export const PAST_MAX = 5;

export const emptyBook = (): SurfaceBook => ({ v: 1, objects: [] });

const placeOf = (o: SurfaceObject, app: string): SurfacePlace | undefined => o.places.find((p) => p.app === app);
const replace = (b: SurfaceBook, o: SurfaceObject): SurfaceBook => ({ ...b, objects: b.objects.map((x) => (x.id === o.id ? o : x)) });
const withoutObj = (b: SurfaceBook, id: string): SurfaceBook => ({ ...b, objects: b.objects.filter((x) => x.id !== id) });
/** `o` without `app`'s held place (it has a live one again, or its hold ran out). */
const ungone = (o: SurfaceObject, app: string): SurfaceObject => {
  const gone = o.gone?.filter((g) => g.app !== app);
  const { gone: _, ...rest } = o;
  return gone?.length ? { ...rest, gone } : rest;
};
/** Still shared: two places, or one with a put on its way, a deleted place its app's Undo may bring back, or a choice to finish. */
const shared = (o: SurfaceObject): boolean => o.places.length >= 2 || (o.places.length === 1 && (!!o.pending || !!o.gone?.length || !!o.others?.length || !!o.last));
/** `p` showing the object as of `rev`; `base` is what it shows when that is not the newest text. */
const showing = (p: SurfacePlace, rev: number, base?: string): SurfacePlace => {
  const { base: _b, long: _l, ...rest } = p;
  return { ...rest, rev, ...(base === undefined ? {} : { base }) };
};
/** `o` with `text` as its next revision. What it read until now is kept while a place may still say it shows that. */
const moveOn = (o: SurfaceObject, text: string): SurfaceObject => ({ ...o, text, rev: o.rev + 1, past: [...(o.past ?? []), { rev: o.rev, text: o.text }] });
/** `o` without the earlier texts no place can say it shows any more: a place only ever moves on from the one it shows. */
const forgetPast = (o: SurfaceObject): SurfaceObject => {
  const { past, ...rest } = o;
  const left = past?.filter((x) => o.places.some((p) => p.rev < x.rev)).slice(-PAST_MAX);
  return left?.length ? { ...rest, past: left } : rest;
};
/** `o` put back in the book, or forgotten when nothing is shared (or waiting for the person) any more. */
const settle = (b: SurfaceBook, o: SurfaceObject): SurfaceBook => {
  const { last, ...rest } = o;
  const next = forgetPast(last && o.places.some((p) => p.rev < o.rev) ? o : rest);
  return shared(next) ? replace(b, next) : withoutObj(b, o.id);
};
/** `o` without the versions waiting for a choice, or with `others` in their place. */
const withOthers = (o: SurfaceObject, others: SurfaceOther[]): SurfaceObject => {
  const { others: _, ...rest } = o;
  return others.length ? { ...rest, others } : rest;
};

/** A new object id: `obj_` and letters and digits. */
export function newSurfaceId(now: number, rnd: () => number = Math.random): string {
  return `obj_${now.toString(36)}${Math.floor(rnd() * 36 ** 6).toString(36).padStart(6, "0")}`.slice(0, 28);
}

/** The object `app`'s item `scope`/`item` belongs to, if any. */
export function objectOfItem(b: SurfaceBook, app: string, scope: string, item: string): SurfaceObject | undefined {
  return b.objects.find((o) => o.places.some((p) => p.app === app && p.scope === scope && p.item === item));
}

export type PutResult =
  | { ok: true; book: SurfaceBook; id: string; joined?: Joined }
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
    // The text here may be newer than the object's, or have overtaken an edit made elsewhere: the same rules as any edit.
    const { book: at, joined } = edited(b, from, was.id, text);
    const cur = at.objects.find((x) => x.id === was.id);
    if (cur) return { ok: true, id: cur.id, ...(joined ? { joined } : {}), book: replace(at, { ...cur, pending: { app: to, at: now }, places: cur.places.map((p) => (p.app === from ? { ...p, where: place.where, params: place.params } : p)) }) };
  }
  const id = newId();
  const o: SurfaceObject = { id, text, rev: 1, places: [{ app: from, ...place, rev: 1 }], pending: { app: to, at: now } };
  const objects = [...b.objects, o];
  return { ok: true, book: { ...b, objects: objects.slice(Math.max(0, objects.length - MAX_OBJECTS)) }, id };
}

/**
 * `app` made the item for the pending object `id` at `place`, with the text the object had at revision `rev` (when it was
 * offered; its current one by default). It joins the object showing that revision, so an edit made elsewhere while the app was
 * still making the item (or asking the person) reaches it next, and is never taken back by the older text. `text` is what it
 * was offered, so a change the person makes to the new item meanwhile is known from one it has not followed yet.
 */
export function taken(b: SurfaceBook, id: string, app: string, place: SurfacePlaceIn, rev?: number, text?: string): SurfaceBook {
  const o = b.objects.find((x) => x.id === id);
  if (!o || o.pending?.app !== app || placeOf(o, app)) return b;
  const at = rev !== undefined && Number.isSafeInteger(rev) && rev >= 0 ? Math.min(rev, o.rev) : o.rev;
  return replace(b, { ...ungone(o, app), pending: undefined, places: [...o.places, { app, ...place, rev: at, ...(at < o.rev && text !== undefined ? { base: text } : {}) }] });
}

/** The pending "Put on …" of `id` did not happen: an object left with one place is forgotten. */
export function notTaken(b: SurfaceBook, id: string): SurfaceBook {
  const o = b.objects.find((x) => x.id === id);
  if (!o?.pending) return b;
  const left = { ...o, pending: undefined };
  return shared(left) ? replace(b, left) : withoutObj(b, id);
}

/** Two edits joined into one text: the object's revision then, and the two versions, the one whose edit was just heard first. */
export interface Joined { rev: number; versions: [SurfaceOther, SurfaceOther] }

export interface EditResult {
  book: SurfaceBook;
  changed: boolean;
  /** The text this edit overtook, kept for the person to choose from: the place had not seen it yet. */
  kept?: string;
  /** This edit and the text it had not seen were joined: every place, this one too, is behind until it follows. */
  joined?: Joined;
  /** Nothing new is in it: the place only has not followed the newest text yet and is to be told it again. */
  behind?: true;
}

/**
 * `app` changed its item of `id` to `text`: the object takes it and every other place is behind until it follows. When this
 * place had not seen the object's newest text, both changed at once. Changes that are clearly apart are joined, while no choice
 * waits already. Otherwise the newest text is kept in `others`, never dropped, unless it has no words or this one holds it whole.
 */
export function edited(b: SurfaceBook, app: string, id: string, text: string): EditResult {
  const o = b.objects.find((x) => x.id === id);
  const p = o ? placeOf(o, app) : undefined;
  if (!o || !p || text.length > SURFACE_TEXT_MAX) return { book: b, changed: false };
  if (o.text === text) {
    return p.rev === o.rev && !p.long ? { book: b, changed: false } : { book: settle(b, { ...o, places: o.places.map((x) => (x === p ? showing(x, o.rev) : x)) }), changed: false };
  }
  const behind = p.rev < o.rev;
  if (behind && text === p.base) return { book: b, changed: false, behind: true };
  const from = o.places.find((x) => x !== p && x.rev === o.rev)?.app ?? o.places.find((x) => x !== p)?.app ?? app;
  const join = behind && p.base !== undefined && !o.others?.length ? joinTexts(p.base, text, o.text) : null;
  if (join !== null && join !== text && join.length <= SURFACE_TEXT_MAX) {
    // This place shows its own words until it follows the joined text, so it stays behind and is known to show them.
    const wrote = { ...showing(p, p.rev), base: text };
    if (join === o.text) return { book: settle(b, { ...o, places: o.places.map((x) => (x === p ? wrote : x)) }), changed: false, behind: true };
    const next = moveOn({ ...o, places: o.places.map((x) => (x === p ? wrote : x.rev === o.rev ? { ...x, base: o.text } : x)) }, join);
    return { book: settle(b, next), changed: true, joined: { rev: next.rev, versions: [{ app, text }, { app: from, text: o.text }] } };
  }
  const rev = o.rev + 1;
  const words = o.text.trim();
  const kept = behind && join !== text && words && !text.includes(words) ? o.text : undefined;
  // A version is settled once it shows again, and once the place that wrote it has written on from it.
  const others = (o.others ?? []).filter((x) => x.text !== text && x.text !== p.base && x.text !== kept);
  if (kept !== undefined) others.push({ app: from, text: kept });
  const places = o.places.map((x) => (x === p ? showing(x, rev) : x.rev === o.rev ? { ...x, base: o.text } : x));
  return { book: settle(b, withOthers({ ...moveOn(o, text), places }, others.slice(-SURFACE_OTHERS_MAX))), changed: true, ...(kept === undefined ? {} : { kept }) };
}

/**
 * `app`'s item of `id` now shows the object as of `rev`. That can be older than what the shell had it at: the app followed a
 * text that crossed an edit of its own on the way. Its messages arrive in order, so the last one is what it shows.
 */
export function seen(b: SurfaceBook, app: string, id: string, rev: number): SurfaceBook {
  const o = b.objects.find((x) => x.id === id);
  const p = o && placeOf(o, app);
  if (!o || !p || rev > o.rev || rev === p.rev) return b;
  const text = rev < o.rev ? o.past?.find((x) => x.rev === rev)?.text : undefined;
  return settle(b, { ...o, places: o.places.map((x) => (x === p ? showing(x, rev, text) : x)) });
}

/** `app`'s item of `id` grew past what an object carries, or fits again. */
export function grown(b: SurfaceBook, app: string, id: string, long: boolean): SurfaceBook {
  const o = b.objects.find((x) => x.id === id);
  const p = o && placeOf(o, app);
  if (!o || !p || !!p.long === long) return b;
  const { long: _, ...rest } = p;
  return replace(b, { ...o, places: o.places.map((x) => (x === p ? (long ? { ...rest, long: true as const } : rest) : x)) });
}

export type ChooseResult = { ok: true; book: SurfaceBook } | { ok: false; reason: string };

/**
 * The person, in `app`, keeps one version of `id`: the one shown now (`pick` 0) or one of `others` (1 on), which then reaches
 * every place like any edit. The versions not chosen are removed: the person had them side by side. Refused when the object
 * moved on since `rev`, the revision they were looking at, so words they never saw are not dropped.
 */
export function choose(b: SurfaceBook, app: string, id: string, rev: number, pick: number): ChooseResult {
  const o = b.objects.find((x) => x.id === id);
  const other = pick > 0 ? o?.others?.[pick - 1] : undefined;
  if (!o || !placeOf(o, app) || !o.others?.length || rev !== o.rev || (pick > 0 && !other)) return { ok: false, reason: "It changed again while you were choosing. Look at the versions once more." };
  const next = withOthers(o, []);
  if (!other) return { ok: true, book: settle(b, next) };
  const places = o.places.map((x) => (x.rev === o.rev ? { ...x, base: o.text } : x));
  return { ok: true, book: settle(b, { ...moveOn(next, other.text), places, ...(places.length === 1 ? { last: true as const } : {}) }) };
}

/**
 * The person undoes a join of `id`: the two versions wait for a choice, as if they had not been joined. When nothing was written
 * since, the first of them shows; otherwise the text there is now stays, and both wait beside it, so nothing typed since is lost.
 * The object is left as it is when it is gone or a choice waits already.
 */
export function unjoin(b: SurfaceBook, id: string, j: Joined): SurfaceBook {
  const o = b.objects.find((x) => x.id === id);
  if (!o || o.others?.length) return b;
  const [mine, theirs] = j.versions;
  if (o.rev !== j.rev) return replace(b, withOthers(o, j.versions.filter((v) => v.text !== o.text)));
  // The place that wrote the first version may not have followed the join yet: it shows that text already.
  const places = o.places.map((x) => (x.rev === o.rev ? { ...x, base: o.text } : x.base === mine.text ? showing(x, o.rev + 1) : x));
  return settle(b, { ...withOthers(moveOn(o, mine.text), [theirs]), places });
}

/**
 * A join heard right after `was`, by a place that wrote on before it had followed that one: still the same two versions, one of
 * them longer now, so it is said and undone once. Null when this one stands on its own. `before` is the book `next` was heard in.
 */
export function sameJoin(before: SurfaceBook, id: string, was: Joined | undefined, next: Joined): Joined | null {
  const o = before.objects.find((x) => x.id === id);
  if (!o || !was || was.rev !== o.rev) return null;
  const [now] = next.versions;
  const base = placeOf(o, now.app)?.base;
  const i = was.versions.findIndex((v) => v.app === now.app && v.text === base);
  const other = was.versions[1 - i];
  return i < 0 || !other ? null : { rev: next.rev, versions: [now, other] };
}

/** What a linked item is in each app, in Mini's words. */
const ITEM_WORDS: Readonly<Record<string, string>> = { [MINI.notes]: "note", [MINI.canvas]: "sticky", [MINI.teamboard]: "card" };
/** "Your note and its sticky both changed, so Mini joined them.": the one line a join says, the note first. */
export function joinWords(j: Joined): string {
  const [a, b] = Object.keys(ITEM_WORDS).filter((app) => j.versions.some((v) => v.app === app)).map((app) => ITEM_WORDS[app]);
  return a && b ? `Your ${a} and its ${b} both changed, so Mini joined them.` : "Your note changed in two places, so Mini joined them.";
}

/** The workspace a place is in, or "" when its scope does not say. A workspace on this device has an id that starts `local:`. */
function workspaceOf(p: Pick<SurfacePlace, "scope">): string {
  if (p.scope.startsWith("p:")) return p.scope.slice(2);
  const board = "personal:board:";
  if (!p.scope.startsWith(board)) return p.scope;
  const id = p.scope.slice(board.length);
  return id === "default" ? "" : `local:${id}`;
}

/**
 * Places follow their workspace: `names` are the workspaces there are now. A canvas is called after its workspace, so a rename
 * renames it; a workspace deleted from this device took its notes and boards with it, so its places leave. A team's workspace
 * that is not listed is left alone: its account may only be signed out.
 */
export function followWorkspaces(b: SurfaceBook, names: ReadonlyMap<string, string>): SurfaceBook {
  let out = b;
  const lost = (p: SurfacePlace): boolean => { const ws = workspaceOf(p); return ws.startsWith("local:") && !names.has(ws); };
  const named = (p: SurfacePlace): SurfacePlace => {
    const name = p.scope.startsWith("p:") ? names.get(workspaceOf(p)) : undefined;
    const where = name === undefined ? p.where : surfaceWhere(boardWhere(name));
    return where === p.where ? p : { ...p, where };
  };
  for (const o of b.objects) {
    const places = o.places.filter((p) => !lost(p)).map(named);
    const gone = o.gone?.filter((p) => !lost(p));
    if (places.length === o.places.length && places.every((p, i) => p === o.places[i]) && gone?.length === o.gone?.length) continue;
    const { gone: _, ...rest } = o;
    const next: SurfaceObject = { ...rest, places, ...(gone?.length ? { gone } : {}) };
    out = places.length && shared(next) ? replace(out, next) : withoutObj(out, o.id);
  }
  return out;
}

export interface Left { book: SurfaceBook; left: SurfacePlace[]; forgotten: boolean }

/**
 * `app`'s item leaves `id`. What stays elsewhere is returned (it is never touched); one place left means nothing is shared now.
 * With `deletedAt` the item was deleted in its app: its place is held until HOLD_MS after that, so the app's Undo can bring the
 * same item back (`restored`).
 */
export function leave(b: SurfaceBook, app: string, id: string, deletedAt?: number): Left {
  const o = b.objects.find((x) => x.id === id);
  const mine = o && placeOf(o, app);
  if (!o || !mine) return { book: b, left: [], forgotten: false };
  const left = o.places.filter((p) => p.app !== app);
  const kept = ungone({ ...o, places: left }, app);
  const next: SurfaceObject = deletedAt !== undefined && Number.isFinite(deletedAt) ? { ...kept, gone: [...(kept.gone ?? []), { ...mine, ...(mine.rev === o.rev ? { base: o.text } : {}), at: deletedAt }] } : kept;
  if (!left.length || !shared(next)) return { book: withoutObj(b, id), left, forgotten: true };
  return { book: replace(b, next), left, forgotten: false };
}

export type RestoreResult = { ok: true; book: SurfaceBook } | { ok: false; reason: string };

/**
 * `app`'s item, deleted there and held since (`leave` with `deletedAt`), is back: the person's Undo. It rejoins `id` showing the
 * revision it last showed, so an edit made elsewhere meanwhile reaches it next and the older text never undoes it. Refused when
 * nothing is held for that very item (another item, another object, or the hold ran out), when the app has an item in the object
 * again, or when the item is already in another object.
 */
export function restored(b: SurfaceBook, app: string, id: string, place: SurfacePlaceIn, now: number): RestoreResult {
  const o = b.objects.find((x) => x.id === id);
  const g = o?.gone?.find((x) => x.app === app && x.scope === place.scope && x.item === place.item);
  if (!o || !g || now - g.at > HOLD_MS || now < g.at) return { ok: false, reason: "the link it had has run out" };
  if (placeOf(o, app) || o.pending?.app === app) return { ok: false, reason: "it is there again already" };
  if (objectOfItem(b, app, place.scope, place.item)) return { ok: false, reason: "it is linked to something else now" };
  const back: SurfacePlace = { app, ...place, rev: Math.min(g.rev, o.rev), ...(g.rev < o.rev && g.base !== undefined ? { base: g.base } : {}) };
  return { ok: true, book: replace(b, { ...ungone(o, app), places: [...o.places, back] }) };
}

/** Forget "Put on …" requests older than PENDING_MS and places held longer than HOLD_MS (and an object they leave with one place). */
export function expire(b: SurfaceBook, now: number): SurfaceBook {
  let out = b;
  for (const o of b.objects) {
    if (o.pending && now - o.pending.at > PENDING_MS) out = notTaken(out, o.id);
    const cur = out.objects.find((x) => x.id === o.id);
    if (!cur?.gone?.some((g) => now - g.at > HOLD_MS)) continue;
    let held = cur;
    for (const g of cur.gone) if (now - g.at > HOLD_MS) held = ungone(held, g.app);
    out = shared(held) ? replace(out, held) : withoutObj(out, o.id);
  }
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
      here: mine.map((p) => ({ scope: p.scope, item: p.item, rev: p.rev, ...(p.base === undefined ? {} : { base: p.base }), ...(p.long ? { long: true as const } : {}) })),
      elsewhere: o.places.filter((p) => p.app !== app).map((p) => ({ app: p.app, appName: nameOf(p.app), where: p.where, ...(p.long ? { long: true as const } : {}) })),
      ...(o.others?.length ? { others: o.others.map((x) => ({ where: placeOf(o, x.app)?.where ?? nameOf(x.app), text: x.text })) } : {}),
      ...(o.pending ? { pending: { app: o.pending.app, appName: nameOf(o.pending.app) } } : {}),
    }];
  });
}

/** The apps with a place in `id` (or pending), so each can be told it changed. */
export const appsOf = (b: SurfaceBook, id: string): string[] => {
  const o = b.objects.find((x) => x.id === id);
  return o ? [...new Set([...o.places.map((p) => p.app), ...(o.pending ? [o.pending.app] : [])])] : [];
};

/** What a kept place adds beside where it is: the text it last showed, and that its item is too long now. */
const extras = (p: Partial<SurfacePlace>): Pick<SurfacePlace, "base" | "long"> => ({
  ...(typeof p.base === "string" && p.base.length <= SURFACE_TEXT_MAX ? { base: p.base } : {}), ...(p.long === true ? { long: true as const } : {}),
});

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
      places.push({ app: p.app, scope: p.scope, item: p.item, where, params, rev: Math.min(p.rev as number, o.rev as number), ...extras(p) });
    }
    const pending = o.pending && isSurfaceApp(o.pending.app) && Number.isFinite(o.pending.at) ? { app: o.pending.app, at: o.pending.at } : undefined;
    const gone: (SurfacePlace & { at: number })[] = [];
    for (const g of Array.isArray(o.gone) ? (o.gone as Partial<SurfacePlace & { at: number }>[]) : []) {
      const where = surfaceWhere(g?.where), params = parseSurfaceParams(g?.params);
      if (!g || !isSurfaceApp(g.app) || places.some((p) => p.app === g.app) || gone.some((x) => x.app === g.app)) continue;
      if (typeof g.scope !== "string" || !g.scope || typeof g.item !== "string" || !g.item || !where || !params || !Number.isSafeInteger(g.rev) || !Number.isFinite(g.at)) continue;
      gone.push({ app: g.app, scope: g.scope, item: g.item, where, params, rev: Math.min(g.rev as number, o.rev as number), ...extras(g), at: g.at as number });
    }
    const others = (Array.isArray(o.others) ? (o.others as Partial<SurfaceOther>[]) : []).flatMap((x) => (x && isSurfaceApp(x.app) && typeof x.text === "string" && x.text.length <= SURFACE_TEXT_MAX ? [{ app: x.app, text: x.text }] : [])).slice(-SURFACE_OTHERS_MAX);
    const past = (Array.isArray(o.past) ? (o.past as { rev: number; text: string }[]) : []).filter((x) => x && Number.isSafeInteger(x.rev) && x.rev < (o.rev as number) && typeof x.text === "string" && x.text.length <= SURFACE_TEXT_MAX).map((x) => ({ rev: x.rev, text: x.text })).slice(-PAST_MAX);
    const obj: SurfaceObject = { id: o.id, text: o.text, rev: o.rev as number, places, ...(pending ? { pending } : {}), ...(gone.length ? { gone } : {}), ...(others.length ? { others } : {}), ...(past.length ? { past } : {}), ...(o.last === true ? { last: true as const } : {}) };
    if (!places.length || !shared(obj)) continue;
    seenIds.add(o.id);
    objects.push(obj);
  }
  return { v: 1, objects: objects.slice(-MAX_OBJECTS) };
}
