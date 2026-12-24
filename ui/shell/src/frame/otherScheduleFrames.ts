// Your events from other workspaces, beside this one's in Schedule (lab `labs.otherSchedules`; docs/design/other-schedules.md). An app's
// view knows only its own workspace, so Schedule names the days it shows and the shell reads the person's other places for them, each through
// that place's own Schedule, and tells this one view what it found: titles and times of the person's own events (state/otherSchedules.ts).
//
// Which places are "other" goes by the view's OWN workspace (a pane can show another than the one in front). Nothing is told while someone
// else may be looking (presenting, locked, someone beside the person): `{}` once, and all of it again when that is over. The answer lives in
// memory for a minute, is written nowhere, and no other app and not the Agent hears of it.
import { effect } from "@preact/signals";
import type { Context } from "@mini/types";
import { api } from "../api/client";
import { sameContext } from "../state/contextSwitch";
import { labOtherSchedules } from "../state/labSignals";
import { liveFrames } from "../state/liveFrames";
import { DAYS_A_CALL, EVENTS_ACTION, EVENTS_A_CALL, dayParts, otherPlaces, shapeAnswer, toldPlace, type OtherPlace, type Shaped, type ToldPlace } from "../state/otherSchedules";
import { OTHERS_ASKED, OTHERS_OPEN, SCHEDULE_APP_ID } from "../state/otherSchedulesMsg";
import { openOtherWorkspace } from "../state/otherWorkspace";
import { onlyYou } from "../state/projectsStore";
import { contexts, isRuntimeWindow, maxPanes, openView } from "../state/store";
import { allFrames, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { wireLabBroadcast } from "./labBroadcast";

/** The word on the switch, `{on}`, and what was found, `{places}` or `{}` (apps/schedule/src/useOtherPlaces.ts). */
export const OTHERS_LAB = "labs.otherSchedules";
export const OTHERS_TOLD = "labs.otherSchedules.places";
export const CALLS_AT_ONCE = 4;
export const CALL_TIMEOUT_MS = 6000;
export const CACHE_MS = 60_000;

/** What a view asked and was told. `owed`: it asked and has not heard back. `places`: where each key it was told leads. */
interface Asked { from: string; to: string; context: Context; turn: number; told: string; owed: boolean; places: Map<string, Context> }
const asked = new Map<FrameCtx, Asked>();
const on = () => labOtherSchedules.peek() && onlyYou.peek();

// ---------------------------------------------------------------- reading a place

const cache = new Map<string, { at: number; place: Promise<ToldPlace | null> }>();
let running = 0;
const waiting: (() => void)[] = [];
/** At most `CALLS_AT_ONCE` of these at a time. */
async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (running >= CALLS_AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try { return await run(); }
  finally { const next = waiting.shift(); if (next) next(); else running--; }
}

const ABSENT = Symbol("no Schedule there");
/** One call. Null when it failed or took too long. */
async function call(p: OtherPlace, days: { from: string; to: string }): Promise<Shaped | null | typeof ABSENT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), CALL_TIMEOUT_MS); });
    const r = await Promise.race([api.invoke({ action: EVENTS_ACTION, input: { ...days, limit: EVENTS_A_CALL }, context: p.context }), late]);
    return r?.status === "ok" ? shapeAnswer(r.output, p) : null;
  } catch (e) {
    return (e as { code?: unknown } | null)?.code === "not_found" ? ABSENT : null;
  } finally { clearTimeout(timer); }
}
/** The days, in as many calls as it takes: one that held more than an answer can is asked again in halves. */
async function readDays(p: OtherPlace, from: string, to: string, wanted: () => boolean, most = DAYS_A_CALL): Promise<(Shaped | null)[] | typeof ABSENT> {
  const parts = await Promise.all(dayParts(from, to, most).map(async (d) => {
    const a = await inTurn(async () => (wanted() ? call(p, d) : null));
    if (a === ABSENT) return ABSENT;
    if (!a?.more || d.from === d.to) return [a];
    return readDays(p, d.from, d.to, wanted, Math.ceil(dayParts(d.from, d.to, 1).length / 2));
  }));
  return parts.some((x) => x === ABSENT) ? ABSENT : (parts as (Shaped | null)[][]).flat();
}
/** What there is to tell of a place, or null where Schedule is not installed. One that did not answer is asked again next time. */
function read(p: OtherPlace, from: string, to: string): Promise<ToldPlace | null> {
  const key = `${p.key}|${p.onlyMe}|${p.name}|${p.color}|${from}|${to}`, had = cache.get(key), now = Date.now();
  if (had && now - had.at < CACHE_MS) return had.place;
  for (const [k, c] of cache) if (now - c.at >= CACHE_MS) cache.delete(k);
  const forget = () => { if (cache.get(key)?.place === place) cache.delete(key); };
  // Days nobody looks at any more are not read, and what was not read is not kept.
  const wanted = () => {
    const still = on() && [...asked.values()].some((a) => a.from === from && a.to === to);
    if (!still) forget();
    return still;
  };
  const place: Promise<ToldPlace | null> = Promise.resolve().then(() => readDays(p, from, to, wanted)).then((a) => {
    const told = a === ABSENT ? null : toldPlace(p, a);
    if (told?.state === "unavailable") forget();
    return told;
  });
  cache.set(key, { at: now, place });
  return place;
}

// ---------------------------------------------------------------- telling a view

const NOTHING = "{}";
/** Only what changed since the last time, unless the view asked and is owed an answer. */
function tell(ctx: FrameCtx, a: Asked, word: { places?: ToldPlace[] }): void {
  const sig = JSON.stringify(word);
  if (!a.owed && sig === a.told) return;
  a.told = sig;
  a.owed = false;
  post(ctx, { type: "command", name: OTHERS_TOLD, args: word });
}
/** Take back what a view was told. */
function hush(ctx: FrameCtx, a: Asked): void {
  a.turn++;
  a.places.clear();
  tell(ctx, a, {});
}
async function refresh(ctx: FrameCtx, a: Asked): Promise<void> {
  if (!on()) { hush(ctx, a); return; }
  const turn = ++a.turn, { from, to, context } = a;
  // Late for other days, another workspace, a closed view or a lab that went off: dropped.
  const wanted = () => asked.get(ctx) === a && a.turn === turn && on() && sameContext(ctx.context, context);
  const places = otherPlaces(contexts.peek(), context);
  const told = await Promise.all(places.map((p) => read(p, from, to)));
  if (!wanted()) return;
  a.places = new Map(places.flatMap((p, i) => (told[i] ? [[p.key, p.context] as const] : [])));
  tell(ctx, a, { places: told.filter((t): t is ToldPlace => t !== null) });
}

/**
 * Open an event in the place it lives: in a pane beside this one where there is room for two, else by going to that workspace. The place has
 * to be one this very view was told about.
 */
function openThere(ctx: FrameCtx, place: string, id: string, day: string): void {
  const context = on() ? asked.get(ctx)?.places.get(place) : undefined;
  if (!context) return;
  const params = { eventId: id, day };
  if (!isRuntimeWindow && maxPanes.peek() > 1 && openOtherWorkspace({ context, app: SCHEDULE_APP_ID, view: "main", params })) return;
  openView({ appId: SCHEDULE_APP_ID, viewId: "main", params, context });
}

let wired = false;
/** Idempotent. */
export function wireOtherScheduleFrames(): void {
  if (wired) return;
  wired = true;
  wireLabBroadcast(labOtherSchedules, OTHERS_LAB, (appId) => appId === SCHEDULE_APP_ID);
  effect(() => {
    const lab = labOtherSchedules.value, alone = onlyYou.value;
    void contexts.value; void liveFrames.value;
    const live = new Set(allFrames());
    if (!lab || !alone) cache.clear();
    for (const [ctx, a] of [...asked]) {
      if (!live.has(ctx)) { asked.delete(ctx); continue; }
      if (lab && alone) { void refresh(ctx, a); continue; }
      hush(ctx, a);
      if (!lab) asked.delete(ctx);
    }
  });
  // A new document starts knowing nothing.
  onFrameReady((ctx) => { asked.delete(ctx); });
  tapFrameMessages((ctx, msg) => {
    if (ctx.appId !== SCHEDULE_APP_ID || !labOtherSchedules.peek()) return;
    if (msg.type === OTHERS_OPEN) { openThere(ctx, msg.place, msg.id, msg.day); return; }
    if (msg.type !== OTHERS_ASKED || !ctx.context) return;
    const had = asked.get(ctx);
    // Asked from another workspace than before: what it was told of the last one goes first.
    if (had && !sameContext(had.context, ctx.context)) hush(ctx, had);
    const a: Asked = { from: msg.from, to: msg.to, context: ctx.context, turn: 0, told: had?.told ?? NOTHING, owed: true, places: had?.places ?? new Map() };
    asked.set(ctx, a);
    void refresh(ctx, a);
  });
}
