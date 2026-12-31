// Where the journal is kept: `journal:<trip>/<day>` for a day, `journal:<trip>/book` for the whole of it, and for each photo a picture to
// look at and a smaller one for the pages, each a value of its own that is read only when it is shown. The view reads and writes these
// itself: photos and what is written never pass through an action, so neither an agent nor another app nor a team is given them.
import { type Book, type DayPage, emptyJournal, isBlank, type Journal, readBook, readPage } from "./journal";
import { problem } from "./core";

/** `mini` in the view, and the worker's context, both. */
export interface Kv { cap: <T>(capability: "storage.kv", op: string, args: Record<string, unknown>) => Promise<T> }
export interface Picture { large: string; small: string }

const BOOK = "book", TRIES = 8, DELETE_AT_ONCE = 100;
/** Pictures taken off wait this long for an Undo. */
const CUT_MS = 86_400_000;
const at = (trip: string): string => `journal:${trip}/`;
const largeKey = (trip: string, id: string): string => `photo:${trip}/${id}`;
const smallKey = (trip: string, id: string): string => `small:${trip}/${id}`;
export const isJournalKey = (key: string): boolean => /^(journal|photo|small):/.test(key);

const PHOTO = "data:image/jpeg;base64,/9j/";
/** A JPEG by its first bytes and nothing but the letters of one: it is given to an <img>, and written into the file that is saved. */
export const isPicture = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && v.startsWith(PHOTO) && /^[A-Za-z0-9+/]+={0,2}$/.test(v.slice("data:image/jpeg;base64,".length));
export const LARGE_MAX = 520 * 1024;
export const SMALL_MAX = 72 * 1024;
/** The picture of a ticket is kept larger: the code on it has to be read by a machine. */
export const TICKET_LARGE_MAX = 900 * 1024;

export const keysAt = async (kv: Kv, prefix: string): Promise<string[]> => (await kv.cap<{ keys?: string[] }>("storage.kv", "list", { prefix })).keys ?? [];
async function deleteKeys(kv: Kv, keys: readonly string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += DELETE_AT_ONCE) await kv.cap("storage.kv", "deleteMany", { keys: keys.slice(i, i + DELETE_AT_ONCE) });
}
export const entriesAt = async (kv: Kv, prefix: string) => (await kv.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: 1000 })).entries;

export async function readJournal(kv: Kv, trip: string): Promise<Journal> {
  const j = emptyJournal();
  for (const { key, value } of await entriesAt(kv, at(trip))) {
    if (key === at(trip) + BOOK) j.book = readBook(value);
    else { const p = readPage(value); if (p) j.pages.set(p.day, p); }
  }
  return j;
}

/** Changes one value, and starts again when another window changed it meanwhile. */
export async function change<T>(kv: Kv, key: string, work: (was: unknown) => { value: unknown; out: T }, of = "Your journal is"): Promise<T> {
  for (let i = 0; i < TRIES; i++) {
    const { values = {} } = await kv.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: [key] }), there = Object.hasOwn(values, key);
    const { value, out } = work(values[key]);
    const r = await kv.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: { [key]: there ? { present: true, value: values[key] } : { present: false } }, entries: value === undefined ? {} : { [key]: value }, ...(value === undefined && there ? { deleteKeys: [key] } : {}) });
    if (r.swapped) return out;
  }
  throw problem(`${of} being changed in another window. Try again in a moment.`, "conflict");
}
/** What was there and cannot be read is never written over. */
const unreadable = () => problem("What is kept for this day could not be read, so nothing was changed. An update of Trips, or a backup, may bring it back.", "conflict");

/** Changes the page of a day. Answers with the page as it was and as it is. An empty page is taken away. */
export const changePage = (kv: Kv, trip: string, day: string, work: (was: DayPage) => DayPage): Promise<{ before: DayPage; after: DayPage }> =>
  change(kv, at(trip) + day, (value) => {
    const read = readPage(value);
    if (value !== undefined && value !== null && !read) throw unreadable();
    const before = read ?? { v: 1 as const, day, photos: [] }, after = work(before);
    return { value: isBlank(after) ? undefined : after, out: { before, after } };
  });
export const changeBook = (kv: Kv, trip: string, work: (was: Book) => Book): Promise<{ before: Book; after: Book }> =>
  change(kv, at(trip) + BOOK, (value) => { const before = readBook(value), after = readBook(work(before)); return { value: Object.keys(after).length > 1 ? after : undefined, out: { before, after } }; });

export async function addPicture(kv: Kv, trip: string, id: string, p: Picture): Promise<void> {
  await kv.cap("storage.kv", "set", { key: largeKey(trip, id), value: p.large });
  await kv.cap("storage.kv", "set", { key: smallKey(trip, id), value: p.small });
}
export async function readPictures(kv: Kv, trip: string, ids: readonly string[], large: boolean): Promise<Map<string, string>> {
  const key = large ? largeKey : smallKey, { values = {} } = await kv.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: ids.map((id) => key(trip, id)) });
  return new Map(ids.flatMap((id) => { const v = values[key(trip, id)]; return isPicture(v, large ? TICKET_LARGE_MAX : SMALL_MAX) ? [[id, v] as const] : []; }));
}
export const dropPictures = (kv: Kv, trip: string, ids: readonly string[]): Promise<void> => deleteKeys(kv, ids.flatMap((id) => [largeKey(trip, id), smallKey(trip, id)]));

/** Lets the pictures go that were taken off a while ago and stand on no page any more. */
export async function tidy(kv: Kv, trip: string, j: Journal, now: number): Promise<void> {
  const old = (j.book.cuts ?? []).filter((c) => now - c.at > CUT_MS);
  if (!old.length) return;
  const gone = new Set(old.map((c) => c.id)), used = new Set([...j.pages.values()].flatMap((p) => p.photos.map((x) => x.id)));
  await dropPictures(kv, trip, [...gone].filter((id) => !used.has(id)));
  await changeBook(kv, trip, ({ cuts, ...b }) => { const left = (cuts ?? []).filter((c) => !gone.has(c.id)); return { ...b, ...(left.length ? { cuts: left } : {}) }; });
}

export const hasJournal = async (kv: Kv, trip: string): Promise<boolean> => (await keysAt(kv, at(trip))).length > 0;
/** For a trip that is deleted for good: with the tickets of its bookings (tickets.ts). */
export async function forgetJournal(kv: Kv, trip: string): Promise<void> {
  await deleteKeys(kv, (await Promise.all([at(trip), `ticket:${trip}/`, largeKey(trip, ""), smallKey(trip, "")].map((p) => keysAt(kv, p)))).flat());
}
/** A trip that is not shared any more goes on as one of the person's own, under another id: the journal goes along, and the tickets do. */
export async function moveJournal(kv: Kv, from: string, to: string): Promise<void> {
  for (const name of ["journal", "ticket", "photo", "small"]) {
    const was = `${name}:${from}/`;
    for (const key of await keysAt(kv, was)) {
      const { values = {} } = await kv.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: [key] });
      if (Object.hasOwn(values, key)) await kv.cap("storage.kv", "set", { key: `${name}:${to}/${key.slice(was.length)}`, value: values[key] });
    }
  }
  await forgetJournal(kv, from);
}
