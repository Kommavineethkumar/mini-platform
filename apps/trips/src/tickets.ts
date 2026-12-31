// The tickets of a booking: up to four pictures, like a boarding pass or a voucher. `ticket:<trip>/<booking>` says which, and the
// pictures stand beside the ones of the journal. As those, only this view reads and writes them: they never pass through an action, so
// neither an agent nor another app nor a team is given them. A booking that is deleted leaves its tickets here for as long as it can
// come back, so they are there again with its Undo.
import { problem } from "./core";
import { type PhotoRef, readPhoto } from "./journal";
import { addPicture, change, dropPictures, entriesAt, type Kv, type Picture } from "./journalStore";

export const TICKETS_MAX = 4;
/** `cuts`: pictures taken off lately, which wait for an Undo. `gone`: when its booking was first missed. */
export interface Ticket { v: 1; photos: PhotoRef[]; cuts?: { id: string; at: number }[]; gone?: number }
export type Tickets = ReadonlyMap<string, Ticket>;

/** A picture taken off waits a day for its Undo; those of a deleted booking wait as long as a deleted trip does. */
const CUT_MS = 86_400_000, GONE_MS = 30 * CUT_MS;
const at = (trip: string): string => `ticket:${trip}/`;
export const isTicketKey = (key: string): boolean => key.startsWith("ticket:");

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Null when it cannot be read: then it is never written over. */
export function readTicket(v: unknown): Ticket | null {
  if (!isObj(v) || v.v !== 1 || !Array.isArray(v.photos)) return null;
  const cuts = (Array.isArray(v.cuts) ? v.cuts : []).filter((c): c is { id: string; at: number } => isObj(c) && typeof c.id === "string" && typeof c.at === "number");
  return { v: 1, photos: v.photos.flatMap(readPhoto), ...(cuts.length ? { cuts } : {}), ...(typeof v.gone === "number" ? { gone: v.gone } : {}) };
}

export async function readTickets(kv: Kv, trip: string): Promise<Tickets> {
  const from = at(trip).length;
  return new Map((await entriesAt(kv, at(trip))).flatMap(({ key, value }) => { const t = readTicket(value); return t ? [[key.slice(from), t] as const] : []; }));
}
/** The bookings of a trip that have a ticket. */
export const ticketed = async (kv: Kv, trip: string): Promise<Set<string>> => new Set([...(await readTickets(kv, trip))].flatMap(([id, t]) => (t.photos.length ? [id] : [])));

export const changeTicket = (kv: Kv, trip: string, booking: string, work: (was: Ticket) => Ticket): Promise<{ before: Ticket; after: Ticket }> =>
  change(kv, at(trip) + booking, (value) => {
    const read = readTicket(value);
    if (value !== undefined && value !== null && !read) throw problem("The tickets of this booking could not be read, so nothing was changed. An update of Trips, or a backup, may bring them back.", "conflict");
    const before = read ?? { v: 1 as const, photos: [] }, { cuts, gone, photos } = work(before);
    const after: Ticket = { v: 1, photos, ...(cuts?.length ? { cuts } : {}), ...(gone === undefined ? {} : { gone }) };
    return { value: photos.length || cuts?.length ? after : undefined, out: { before, after } };
  }, "The tickets are");

export const TOO_MANY = `A booking keeps up to ${TICKETS_MAX} pictures. Remove one first.`;
export async function addTicket(kv: Kv, trip: string, booking: string, photo: PhotoRef, picture: Picture): Promise<void> {
  await addPicture(kv, trip, photo.id, picture);
  try {
    await changeTicket(kv, trip, booking, (t) => { if (t.photos.length >= TICKETS_MAX) throw problem(TOO_MANY); return { ...t, photos: [...t.photos, photo] }; });
  } catch (e) { await dropPictures(kv, trip, [photo.id]).catch(() => {}); throw e; }
}
/** For the Undo of what was just added: nothing of it stays. */
export async function dropTickets(kv: Kv, trip: string, booking: string, ids: readonly string[]): Promise<void> {
  await changeTicket(kv, trip, booking, (t) => ({ ...t, photos: t.photos.filter((p) => !ids.includes(p.id)) }));
  await dropPictures(kv, trip, ids);
}
/** Takes one off. Its picture waits, and the answer puts it back in its place. Null when it is off already. */
export async function takeOff(kv: Kv, trip: string, booking: string, id: string, now: number): Promise<(() => Promise<void>) | null> {
  const { before } = await changeTicket(kv, trip, booking, (t) => (t.photos.some((p) => p.id === id) ? { ...t, photos: t.photos.filter((p) => p.id !== id), cuts: [...(t.cuts ?? []), { id, at: now }] } : t));
  const place = before.photos.findIndex((p) => p.id === id), was = before.photos[place];
  return was ? async () => {
    await changeTicket(kv, trip, booking, (t) => {
      if (t.photos.some((p) => p.id === id)) return t;
      if (t.photos.length >= TICKETS_MAX) throw problem(TOO_MANY);
      return { ...t, photos: [...t.photos.slice(0, place), was, ...t.photos.slice(place)], cuts: (t.cuts ?? []).filter((c) => c.id !== id) };
    });
  } : null;
}

/** Lets go of pictures that were taken off a while ago, and of the tickets of a booking that is deleted for good. `bookings`: the ones
 *  that the trip has now. */
export async function tidyTickets(kv: Kv, trip: string, all: Tickets, bookings: ReadonlySet<string>, now: number): Promise<void> {
  for (const [booking, t] of all) {
    const here = bookings.has(booking), over = !here && t.gone !== undefined && now - t.gone > GONE_MS;
    const old = over ? [...t.photos, ...(t.cuts ?? [])].map((x) => x.id) : (t.cuts ?? []).filter((c) => now - c.at > CUT_MS).map((c) => c.id);
    if (!old.length && here === (t.gone === undefined)) continue;
    const { after } = await changeTicket(kv, trip, booking, ({ gone, photos, cuts }) => ({
      v: 1, photos: over ? photos.filter((p) => !old.includes(p.id)) : photos, cuts: (cuts ?? []).filter((c) => !old.includes(c.id)), ...(here ? {} : { gone: gone ?? now }),
    }));
    await dropPictures(kv, trip, old.filter((id) => !after.photos.some((p) => p.id === id)));
  }
}
