// Reads an app's own shared room in the person's other places, or one of its rooms in one of them, on their press
// (state/elsewhere.ts has the rules; CONTRACT § 5, `places.count`, `places.read` and `places.look`). It only reads: no room is made, no presence is said, and nothing read is kept, stored or logged.
import { effect } from "@preact/signals";
import type { Context } from "@mini/types";
import { PLACES_HIDE, PLACES_MAX, type LookAnswer, type OtherPlace, type PlacesAnswer } from "@mini/types/places";
import { HostError, api, req } from "../api/client";
import { handleCentrally, post, type FrameCtx } from "../frame/bridge";
import { sameContext } from "./contextSwitch";
import { liveEntries, lookEntries, mayAsk, mayLook, otherPlaces, roomPath, roomPrefix, rowsOf, type Place } from "./elsewhere";
import { visibleFrames } from "./frames";
import { onlyYou } from "./projectsStore";
import { contexts } from "./store";
import { mayGo } from "./takeTo";

/** Places read at the same time, how long one may take, and how long all of them may. The SDK waits a little longer than that. */
export const LANES = 4;
export const ONE_MS = 8_000;
export const ALL_MS = 20_000;
/** Keys one `getMany` may name (crates/mini-caps/src/kv.rs). */
const MANY_KEYS = 500;

type Asker = Pick<FrameCtx, "appId" | "itemId" | "context">;
type Rows = [string, unknown][];

/** A team place: the portal answers with the person's own rights there. */
async function teamRows(place: Place, appId: string, room: string, signal: AbortSignal): Promise<Rows> {
  const rows = rowsOf(await req<unknown>("GET", roomPath(place, appId, room), undefined, { signal }));
  if (!rows) throw new Error("The portal's answer is not a room.");
  return rows;
}

/**
 * A personal place: the app's own storage there. The host ties the token to that workspace, so the calls cannot land in another one.
 * It is made for no view that exists ("elsewhere"), so it can touch none of the frame's pages.
 */
async function personalRows(place: Place, appId: string, room: string, signal: AbortSignal): Promise<Rows> {
  const { token, context } = await api.appToken(appId, { id: "elsewhere", instance: "elsewhere", context: place.context });
  if (!sameContext(context, place.context)) throw new Error("The app token was issued for a different workspace.");
  const prefix = roomPrefix(room), expectedWorkspace = place.context.workspace;
  const { keys } = await api.capAs<{ keys: string[] }>(token, "storage.kv", "list", { prefix, expectedWorkspace }, signal);
  const rows: Rows = [];
  for (let i = 0; i < keys.length; i += MANY_KEYS) {
    const { values } = await api.capAs<{ values: Record<string, unknown> }>(token, "storage.kv", "getMany", { keys: keys.slice(i, i + MANY_KEYS), expectedWorkspace }, signal);
    for (const [k, v] of Object.entries(values)) rows.push([k.slice(prefix.length), v]);
  }
  return rows;
}

/** The rows of `room` in one place. Settles at the latest when `signal` aborts. */
function rowsIn(place: Place, appId: string, room: string, signal: AbortSignal): Promise<Rows> {
  const stopped = new Promise<never>((_, no) => { signal.addEventListener("abort", () => no(new Error("The place did not answer in time.")), { once: true }); });
  return Promise.race([(place.kind === "personal" ? personalRows : teamRows)(place, appId, room, signal), stopped]);
}
/** The person or the app has nothing there. */
const nothingThere = (e: unknown): boolean => e instanceof HostError && (e.status === 403 || e.status === 404);

/** One place, or null when the person or the app has nothing there (403, 404). */
async function readPlace(place: Place, appId: string, room: string, signal: AbortSignal): Promise<OtherPlace | null> {
  try {
    return { ...place, state: "ready", entries: liveEntries(await rowsIn(place, appId, room, signal)) };
  } catch (e) {
    if (nothingThere(e)) return null;
    return { ...place, state: "failed", entries: [] };
  }
}

/** Every place, `LANES` at a time, in the order given. What has not answered when the time is up counts as failed. */
async function readPlaces(places: readonly Place[], appId: string, room: string): Promise<OtherPlace[]> {
  const out: (OtherPlace | null)[] = places.map((p) => ({ ...p, state: "failed", entries: [] }));
  const running = new Set<AbortController>();
  const queue = places.entries();
  let over = false;
  const end = setTimeout(() => { over = true; for (const c of running) c.abort(); }, ALL_MS);
  const lane = async () => {
    while (!over) {
      const { done, value } = queue.next();
      if (done) return;
      const [i, place] = value, stop = new AbortController(), t = setTimeout(() => stop.abort(), ONE_MS);
      running.add(stop);
      out[i] = await readPlace(place, appId, room, stop.signal);
      clearTimeout(t);
      running.delete(stop);
    }
  };
  await Promise.all(Array.from({ length: LANES }, lane));
  clearTimeout(end);
  return out.filter((p) => p !== null);
}

/** The place the frame itself works in: its own, which in a pane of another workspace is not the window's. Null off screen. */
const hereOf = (from: Asker): Context | null => (visibleFrames.peek().has(from.itemId) && from.context) || null;

/** How many other places there are, for an app that is answered, on screen, while only the person is looking; else 0. */
export function countElsewhere(from: Asker): number {
  const here = hereOf(from);
  return here && mayAsk(from.appId) && onlyYou.peek() ? otherPlaces(contexts.peek(), here).length : 0;
}

async function read(from: Asker, room: string, here: Context): Promise<PlacesAnswer> {
  const all = otherPlaces(contexts.peek(), here);
  const places = await readPlaces(all.slice(0, PLACES_MAX), from.appId, room);
  // Reading takes seconds: the person may have locked Mini or started presenting meanwhile.
  if (!onlyYou.peek()) return { ok: false, reason: "hidden" };
  return { ok: true, places, ...(all.length > PLACES_MAX ? { more: all.length - PLACES_MAX } : {}) };
}

const reading = new WeakMap<Asker, Promise<PlacesAnswer>>();

/** The room in the person's other places. A frame that asks again while it is being read gets the same answer, not a second reading. */
export function readElsewhere(from: Asker, room: string): Promise<PlacesAnswer> {
  const no = (reason: "hidden" | "refused" | "failed") => Promise.resolve<PlacesAnswer>({ ok: false, reason });
  if (!mayAsk(from.appId, room)) return no("refused");
  if (!onlyYou.peek()) return no("hidden");
  const here = hereOf(from);
  if (!here) return no("failed");
  const now = reading.get(from) ?? read(from, room, here).finally(() => reading.delete(from));
  reading.set(from, now);
  return now;
}

const looking = new WeakMap<Asker, AbortController>();

/**
 * One room of the app in ONE of the person's other places. What people wrote in a team's place is read only for a place of the same
 * organisation, so an app cannot carry it out of there (`mayGo`, as for `places.take` the other way). A frame looks into one room at a
 * time: a new look ends the one before.
 */
export async function lookElsewhere(from: Asker, context: Context, room: string): Promise<LookAnswer> {
  if (!mayLook(from.appId, room)) return { ok: false, reason: "refused" };
  if (!onlyYou.peek()) return { ok: false, reason: "hidden" };
  const here = hereOf(from);
  if (!here) return { ok: false, reason: "failed" };
  const place = otherPlaces(contexts.peek(), here).find((p) => sameContext(p.context, context));
  if (!place || !mayGo("words", place.context, here)) return { ok: false, reason: "refused" };
  looking.get(from)?.abort();
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), ONE_MS);
  looking.set(from, stop);
  let answer: LookAnswer;
  try { answer = lookEntries(await rowsIn(place, from.appId, room, stop.signal)); }
  catch (e) { answer = { ok: false, reason: nothingThere(e) ? "gone" : "failed" }; }
  finally { clearTimeout(t); if (looking.get(from) === stop) looking.delete(from); }
  // The person may have locked Mini or started presenting while it was read.
  return onlyYou.peek() ? answer : { ok: false, reason: "hidden" };
}

/** Frames that were given an answer and may still show it, by view id. A frame that closed is only told in vain. */
const shown = new Map<string, FrameCtx>();
effect(() => {
  if (onlyYou.value) return;
  for (const ctx of shown.values()) post(ctx, { type: "command", name: PLACES_HIDE });
  shown.clear();
});

handleCentrally("places.count", (ctx, msg) => post(ctx, { type: "places.count.result", re: msg.id, count: countElsewhere(ctx) }));
handleCentrally("places.read", (ctx, msg) => { void readElsewhere(ctx, msg.room).then((answer) => {
  if (answer.ok) shown.set(ctx.itemId, ctx);
  post(ctx, { type: "places.read.result", re: msg.id, answer });
}); });
handleCentrally("places.look", (ctx, msg) => { void lookElsewhere(ctx, msg.context, msg.room).then((answer) => {
  if (answer.ok) shown.set(ctx.itemId, ctx);
  post(ctx, { type: "places.look.result", re: msg.id, answer });
}); });
