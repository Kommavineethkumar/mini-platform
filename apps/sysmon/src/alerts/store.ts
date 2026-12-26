// Where the limits and past alerts are kept (the app's own storage.kv), and the one place that judges and speaks: the look Mini
// takes every five minutes (timeline/actions.ts). The open page only shows and changes them, so the two never both speak.
//
// What is told is written before it is said, with a turn number that another writer would have moved: a second look, or a page that
// changes a limit at that moment, makes this one start over instead of saying it twice. A look that changes nothing writes nothing.
import type { MetricsDisk } from "../core/types";
import type { UseRecord } from "../timeline/record";
import type { Cap } from "../timeline/store";
import { type AlertState, type Episode, judge, noAlerts, packAlerts, prune, unpackAlerts } from "./model";
import { backNotice, overNotice } from "./words";

export const ALERTS_KEY = "use.alerts", ALERTS_TURN_KEY = "use.alertsTurn";

export interface LoadedAlerts { state: AlertState; turn: unknown }
export async function loadAlerts(cap: Cap): Promise<LoadedAlerts> {
  const { values } = await cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: [ALERTS_KEY, ALERTS_TURN_KEY] });
  return { state: unpackAlerts(values?.[ALERTS_KEY]) ?? noAlerts(), turn: values?.[ALERTS_TURN_KEY] ?? null };
}
async function save(cap: Cap, s: AlertState, turn: unknown, now: number): Promise<boolean> {
  const next = (typeof turn === "number" && Number.isFinite(turn) ? turn : 0) + 1;
  const { swapped } = await cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", {
    checks: { [ALERTS_TURN_KEY]: turn === null ? { present: false } : { present: true, value: turn } },
    entries: { [ALERTS_KEY]: packAlerts(prune(s, now)), [ALERTS_TURN_KEY]: next },
  });
  return swapped;
}

/** One change by the person, on top of whatever was written meanwhile. */
export async function changeAlerts(cap: Cap, now: number, f: (s: AlertState) => AlertState): Promise<AlertState> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { state, turn } = await loadAlerts(cap), next = f(state);
    if (next === state) return state;
    if (await save(cap, next, turn, now)) return prune(next, now);
  }
  throw new Error("That could not be saved. Try again.");
}

/** What a press on a notice opens: Diagnostics, at that moment (core/momentAsk.ts). */
const viewOf = (e: Episode) => ({ viewId: "diagnostics", params: { show: "moment", what: e.what, at: Math.round(e.topAt) } });

/** The largest folder. One that was not measured is not guessed at. */
async function largestFolder(cap: Cap): Promise<Pick<Episode, "part" | "folder">> {
  const disk = await cap<MetricsDisk>("host.metrics", "disk", {}).catch(() => null);
  const top = [...(disk?.categories ?? [])].sort((a, b) => b.bytes - a.bytes)[0];
  return top && top.bytes > 0 ? { part: top.label, folder: top.id } : { part: null, folder: null };
}

/** One look at the limits, with the record as it is now. Answers how many notices were shown. */
export async function lookAtLimits(cap: Cap, record: UseRecord, now: number): Promise<number> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { state, turn } = await loadAlerts(cap), j = judge(state, record, now);
    if (!state.on) return 0;
    const held = j.state.episodes.filter((e) => e.to === null && e.told === "held" && !j.opened.includes(e)), quiet = state.quietUntil > now;
    if (j.state === state && (!held.length || quiet)) return 0;
    const back = j.ended.filter((e) => e.end === "calm" && e.told === "yes"), over = [...held, ...j.opened];
    // A host that cannot say whether Do Not Disturb is on holds notices outside the window back by itself.
    const hush = quiet || ((over.length > 0 || back.length > 0) && (await cap<{ on?: unknown }>("notify", "dnd", {}).then((d) => d?.on === true, () => false)));
    if (hush && j.state === state) return 0;
    const folder = j.opened.some((e) => e.what === "disk") ? await largestFolder(cap) : null;
    const tell = new Map((hush ? [] : over).map((e) => [e.id, true]));
    const next = { ...j.state, episodes: j.state.episodes.map((e) => ({ ...e, ...(folder && e.what === "disk" && j.opened.some((o) => o.id === e.id) ? folder : {}), ...(tell.has(e.id) ? { told: "yes" as const } : {}) })) };
    if (!(await save(cap, next, turn, now))) continue;
    if (hush) return 0;
    let shown = 0;
    if (back[0]) { await cap("notify", "toast", { text: backNotice(back), action: "Show", view: viewOf(back[0]), deliver: true }).then(() => { shown++; }, () => undefined); }
    const said = next.episodes.filter((e) => tell.has(e.id));
    if (said[0]) {
      try { await cap("notify", "toast", { text: overNotice(said, now), action: "Show", view: viewOf(said[0]), deliver: true }); shown++; }
      // Said once is the rule, so it is not tried again every five minutes; the list and the page say that it was not shown.
      catch { await changeAlerts(cap, now, (s) => ({ ...s, episodes: s.episodes.map((e) => (tell.has(e.id) ? { ...e, told: "failed" as const } : e)) })).catch(() => undefined); }
    }
    return shown;
  }
  return 0;
}
