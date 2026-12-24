// The photos in the person's own store. A photo never changes once it is kept: another one is another key, and a card holds only
// its id. So an edit, a merge, a removal and their Undo move an id and never copy a picture, and the list is read without them.
//
//   photo/<photo>            one photo, small and square, as an <img> takes it
//   loose/<time and more>    photos that were kept a moment ago and are on no card yet
//   before/<change>/photos   photos a change took off a card: they stay for as long as that change can be undone
//
// A photo goes when no card has it and no change that can still be undone took it off one (`freePhotos`).
import type { WorkerCtx } from "@mini/sdk/worker";
import { problem } from "./access";
import { newId } from "./core/clean";
import { cleanPhoto, isKeptPhoto, PHOTO_BATCH } from "./core/photo";
import { BEFORE, erase, keysOf, pool, readMany, write } from "./store";
import type { Contact } from "./types";

const PHOTO = "photo/";
const LOOSE = "loose/";
const HELD = "/photos";
/** Photos kept for a card that never came (Mini closed in between) are cleared after this long. */
const LOOSE_MS = 3_600_000;

const random = () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 2 ** 32;
/** Starts with its time, so the keys alone say which are old. */
const stamped = (kind: string): string => `${kind}_${Date.now().toString(36).padStart(9, "0")}${newId(random).slice(2, 10)}`;
const isPhotoId = (v: unknown): v is string => typeof v === "string" && /^f_[a-z0-9]{17}$/.test(v);
const isOld = (key: string): boolean => !(Number.parseInt(key.slice(LOOSE.length + 2, LOOSE.length + 11), 36) > Date.now() - LOOSE_MS);
const idsIn = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isPhotoId) : []);

function listed(value: unknown): unknown[] {
  if (!Array.isArray(value) || !value.length || value.length > PHOTO_BATCH.most) throw problem("invalid_input", `Ask for 1 to ${PHOTO_BATCH.most} photos at a time.`);
  return value;
}

/** Keeps photos that are on no card yet, each checked by its bytes, and answers their ids in the same order. */
export async function keepPhotos(ctx: WorkerCtx, value: unknown): Promise<string[]> {
  const photos = listed(value).map((v) => { try { return cleanPhoto(v); } catch (e) { throw problem("invalid_input", (e as Error).message); } });
  const rows = photos.map((data) => ({ id: stamped("f"), data }));
  const ids = rows.map((r) => r.id), mark = LOOSE + stamped("l");
  // The note comes first, so that a photo is never there without anything that knows of it.
  await write(ctx, mark, ids);
  try { await pool(rows, async (r) => { await write(ctx, PHOTO + r.id, r.data); }); }
  catch (e) {
    await pool(ids, async (id) => { await erase(ctx, PHOTO + id); }).then(() => erase(ctx, mark)).catch(() => undefined);
    throw e;
  }
  return ids;
}

/** Photos by id. One that is gone, or is no photo, is left out. */
export async function readPhotos(ctx: WorkerCtx, value: unknown): Promise<Record<string, string>> {
  const ids = [...new Set(listed(value).filter(isPhotoId))];
  const got = await readMany(ctx, ids.map((id) => PHOTO + id));
  return Object.fromEntries(ids.flatMap((id) => { const data = got.get(PHOTO + id); return isKeptPhoto(data) ? [[id, data]] : []; }));
}

/** The photos that were kept and are on no card yet, by the note that names them. */
const looseNotes = async (ctx: WorkerCtx): Promise<Map<string, string[]>> => {
  const keys = await keysOf(ctx, LOOSE);
  return new Map([...(keys.length ? await readMany(ctx, keys) : [])].map(([key, v]) => [key, idsIn(v)]));
};

/** The photo a card of an import came with (`keepPhotos` gave its id). Only one that is on no card yet is taken. */
export async function looseIds(ctx: WorkerCtx, cards: readonly unknown[]): Promise<(card: unknown) => string | undefined> {
  const said = (card: unknown): unknown => (card as { photo?: unknown } | null)?.photo ?? undefined;
  if (!cards.some(said)) return () => undefined;
  const ready = new Set([...(await looseNotes(ctx)).values()].flat());
  return (card) => {
    const id = said(card);
    if (id === undefined) return undefined;
    if (!isPhotoId(id) || !ready.has(id)) throw problem("conflict", "The photos of this file are not ready any more. Start the import again.", "changed");
    return id;
  };
}

/**
 * Runs a change that puts these photos on cards. After it they are ordinary photos; when it did not happen they go again. What
 * is left undone here is cleared with a later change.
 */
export async function withPhotos<T>(ctx: WorkerCtx, ids: readonly string[], change: () => Promise<T>): Promise<T> {
  if (!ids.length) return change();
  const some = new Set(ids);
  const settle = async (drop: boolean) => {
    try {
      const notes = [...await looseNotes(ctx)].filter(([, named]) => named.some((id) => some.has(id)));
      if (drop) await pool(ids, async (id) => { await erase(ctx, PHOTO + id); });
      await pool(notes.filter(([, named]) => named.every((id) => some.has(id))), async ([key]) => { await erase(ctx, key); });
    } catch (e) { ctx.log("photos were not settled", String((e as Error)?.message ?? e)); }
  };
  try {
    const done = await change();
    await settle(false);
    return done;
  } catch (e) {
    // Half done: some cards have theirs, and Recent changes can still take it back.
    if ((e as { detail?: { reason?: unknown } }).detail?.reason !== "half_done") await settle(true);
    throw e;
  }
}

type Card = Pick<Contact, "photo"> | null;
/** Photos on a card before and on none after. One that a merge moves to the other card is not among them. */
export function photosOff(steps: readonly { before: Card; next: Card }[]): string[] {
  const on = new Set(steps.map((s) => s.next?.photo));
  return [...new Set(steps.flatMap((s) => (s.before?.photo && !on.has(s.before.photo) ? [s.before.photo] : [])))];
}

/** Under a change's own keys, so it goes when the change does. */
export const holdPhotos = (ctx: WorkerCtx, change: string, ids: readonly string[]): Promise<unknown> => write(ctx, `${BEFORE}${change}${HELD}`, ids);

/**
 * Erases photos that nobody needs any more: those that the changes `gone` held, those of `off`, and old loose ones. Called
 * before those changes are cleared, so that one that stops half way is done again the next time. Everyone's card is read only
 * when there is such a photo at all.
 */
export async function freePhotos(ctx: WorkerCtx, gone: (change: string) => boolean, off: readonly string[], everyone: () => Promise<Contact[]>): Promise<void> {
  const held = async () => {
    const keys = (await keysOf(ctx, BEFORE)).filter((k) => k.endsWith(HELD));
    const got = keys.length ? await readMany(ctx, keys) : new Map<string, unknown>();
    const ids = (some: string[]) => some.flatMap((k) => idsIn(got.get(k)));
    const is = (k: string) => gone(k.split("/")[1] ?? "");
    return { going: ids(keys.filter(is)), staying: ids(keys.filter((k) => !is(k))) };
  };
  const old = (await keysOf(ctx, LOOSE)).filter(isOld);
  const first = await held();
  const maybe = new Set([...off, ...first.going, ...(old.length ? [...(await readMany(ctx, old)).values()].flatMap(idsIn) : [])]);
  if (maybe.size) {
    const on = (await everyone()).map((c) => c.photo);
    // Asked once more after the cards: someone may have been removed in between, and then their photo is held by that change.
    for (const id of [...first.staying, ...on, ...(await held()).staying]) if (id) maybe.delete(id);
    await pool([...maybe], async (id) => { await erase(ctx, PHOTO + id); });
  }
  await pool(old, async (key) => { await erase(ctx, key); });
}
