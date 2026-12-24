// Reads an app's own shared room in the person's other places, on their press (state/elsewhere.ts has the rules; CONTRACT § 5,
// `places.count` and `places.read`). It only reads: no room is made, no presence is said, and nothing read is kept, stored or logged.
import { effect } from "@preact/signals";
import type { Context } from "@mini/types";
import { PLACES_HIDE, PLACES_MAX, type OtherPlace, type PlacesAnswer } from "@mini/types/places";
import { HostError, api, req } from "../api/client";
import { handleCentrally, post, type FrameCtx } from "../frame/bridge";
import { sameContext } from "./contextSwitch";
import { liveEntries, mayAsk, otherPlaces, roomPath, roomPrefix, rowsOf, type Place } from "./elsewhere";
import { visibleFrames } from "./frames";
import { onlyYou } from "./projectsStore";
import { contexts } from "./store";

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

/** One place, or null when the person or the app has nothing there (403, 404). Settles at the latest when `signal` aborts. */
async function readPlace(place: Place, appId: string, room: string, signal: AbortSignal): Promise<OtherPlace | null> {
  const stopped = new Promise<never>((_, no) => { signal.addEventListener("abort", () => no(new Error("The place did not answer in time.")), { once: true }); });
  try {
    const rows = await Promise.race([(place.kind === "personal" ? personalRows : teamRows)(place, appId, room, signal), stopped]);
    return { ...place, state: "ready", entries: liveEntries(rows) };
  } catch (e) {
    if (e instanceof HostError && (e.status === 403 || e.status === 404)) return null;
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
