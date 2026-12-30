// Website data in Mini's top bar: an entry that keeps up with a value by itself, with the page closed and the Browser too. The host wakes
// this at the pace of the source; each time the data is read the way every reader gets it (service.ts), so an entry costs a site nothing
// that a widget or an app has not asked already.
import type { Source } from "./core/types";
import { siteOf } from "./core/source";
import { liveWords } from "./core/show";
import { MINUTE } from "../watch/core/types";
import { least } from "./read";
import { fail, serve, type DataAnswer, type DataCtx } from "./service";
import { changeSources, readSources } from "./store";

const SCHEDULE = "data.live", LIVE_MAX = 4;
export const LIVE_ACTION = "browser.sitedata.live.v1", TICK_ACTION = "browser.sitedata.tick.v1";
const idOf = (s: Pick<Source, "id">): string => `data.${s.id}`;
const paceOf = (s: Source): number => Math.max(s.every, least(s, undefined));

/** One timer for all of them, at the pace of the quickest; none when nothing is shown. */
export async function syncLive(ctx: DataCtx, sources: readonly Source[]): Promise<void> {
  const live = sources.filter((s) => s.live);
  if (!live.length) { await ctx.cap("schedule", "remove", { id: SCHEDULE }).catch(() => {}); return; }
  await ctx.cap("schedule", "set", { id: SCHEDULE, action: TICK_ACTION, every: Math.min(...live.map(paceOf)), label: "Keep website data in the top bar up to date" });
}

/** Puts what a source says into its entry. An entry that is not up (Mini was started anew, or it is the first) is started. */
async function show(ctx: DataCtx, s: Source, a: DataAnswer | null, start: boolean): Promise<void> {
  if (!s.live) return;
  const w = a ? liveWords({ name: s.name, site: siteOf(s), fields: a.fields, rows: a.rows, ...(s.one ? { one: true } : {}) }, s.live) : null, id = idOf(s), now = Date.now();
  const body = {
    title: w?.title ?? s.name.slice(0, 80), subtitle: w ? (a?.stale ? "Not up to date" : w.subtitle) : `${siteOf(s)} did not answer yet`, icon: "globe", priority: "low",
    compact: { icon: "globe", text: w?.compact ?? "Waiting", ...(a?.stale || w?.gone ? { tint: "warn" } : {}) },
    // Out of date after two turns were missed.
    staleAt: (a?.at || now) + (3 * paceOf(s) + 2) * MINUTE,
    ...(w?.rows.length ? { expanded: { ...(a?.stale ? { body: a.stale.says.slice(0, 300) } : {}), rows: w.rows } } : {}),
    actions: [{ id: "refresh", label: "Refresh", action: LIVE_ACTION, input: { id: s.id, do: "refresh" } }, { id: "stop", label: "Stop showing", action: LIVE_ACTION, input: { id: s.id, do: "stop" } }],
  };
  if (!start && (await ctx.cap("notify", "activity", { op: "update", id, ...body }))?.up !== false) return;
  await ctx.cap("notify", "activity", { op: "start", id, kind: "generic", ...body });
}
const hide = (ctx: DataCtx, s: Pick<Source, "id">) => ctx.cap("notify", "activity", { op: "end", id: idOf(s), dismissAfterMs: 0 }).catch(() => {});

async function bring(ctx: DataCtx, s: Source, start: boolean, fresh = false): Promise<DataAnswer | null> {
  const a = await serve(ctx, s, fresh ? { fresh: true, byPerson: true } : {}).catch(() => null);
  // The site may have taken a while: what the person stopped or removed meanwhile does not come back.
  const now = (await readSources(ctx)).find((x) => x.id === s.id);
  if (now) await show(ctx, now, a, start);
  return a;
}

/** The person's choice: show a value of this source in the top bar, or stop. */
export async function setLive(ctx: DataCtx, id: string, live: Source["live"] | null): Promise<Source> {
  const s = await changeSources(ctx, (all) => {
    const was = all.find((x) => x.id === id);
    if (!was) throw fail("not_found", "There is no website data with that id. It may have been removed.");
    if (live && !was.live && all.filter((x) => x.live).length >= LIVE_MAX) throw fail("conflict", `The top bar has room for ${LIVE_MAX} of these. Stop showing one first.`, { reason: "too_many" });
    const { live: _l, ...rest } = was, next: Source = live ? { ...rest, live } : rest;
    return { sources: all.map((x) => (x.id === id ? next : x)), result: next };
  });
  if (!s) throw fail("internal", "It could not be saved. Try again.");
  if (s.live) await bring(ctx, s, true); else await hide(ctx, s);
  await syncLive(ctx, await readSources(ctx));
  return s;
}
/** After its name or its pace was changed: the entry and the timer follow. */
export async function keepLive(ctx: DataCtx, s: Source): Promise<void> {
  if (!s.live) return;
  await bring(ctx, s, false);
  await syncLive(ctx, await readSources(ctx));
}
/** After a source was removed: its entry goes too. */
export async function dropLive(ctx: DataCtx, s: Source): Promise<void> {
  if (!s.live) return;
  await hide(ctx, s);
  await syncLive(ctx, await readSources(ctx));
}
export const refreshLive = (ctx: DataCtx, s: Source): Promise<DataAnswer | null> => bring(ctx, s, false, true);

export async function tick(ctx: DataCtx): Promise<{ shown: number; nothingToDo?: true }> {
  const live = (await readSources(ctx)).filter((s) => s.live);
  if (!live.length) { await syncLive(ctx, []); return { shown: 0, nothingToDo: true }; }
  for (const s of live) await bring(ctx, s, false).catch((e) => ctx.log?.("website data: the top bar was not brought in step", String((e as { code?: string })?.code ?? "error")));
  return { shown: live.length, nothingToDo: true };
}
