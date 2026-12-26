// Do Not Disturb and per-app alert choices for proactive top-bar activities (AK18). The words and decisions are in proactiveModel.ts;
// the host enforces them (a muted app's trigger starts nothing, Do Not Disturb lets only `urgent` through). This module keeps the
// shell's copy of the settings and writes changes.
import { computed, signal } from "@preact/signals";
import { api } from "../api/client";
import { eventTaps, failToast } from "./store";
import { visibleInterval } from "./visibleInterval";
import {
  ALERTS_KEY, DND_KEY, DND_THROUGH_KEY, DND_UNTIL_KEY, alertsOf, dndOn, dndPatch, dndPatchUntil, dndUntil, overviewOf, patchApp, throughOf, withTrigger,
  type AppAlerts, type Overview,
} from "./proactiveModel";

/** The raw core settings last read; `dnd` and `alerts` are derived from it. */
const settings = signal<Record<string, unknown>>({});
export const dndNow = signal(Date.now());
export const dnd = computed(() => dndOn(settings.value, dndNow.value));
export const dndEnds = computed(() => dndUntil(settings.value, dndNow.value));
export const alertPrefs = computed(() => alertsOf(settings.value));
export const overview = signal<Overview | null>(null);

export function applyProactiveSettings(s: unknown): void {
  if (s && typeof s === "object") settings.value = s as Record<string, unknown>;
  dndNow.value = Date.now();
}

async function save(patch: Record<string, unknown>, before: Record<string, unknown>): Promise<void> {
  settings.value = { ...before, ...patch };
  try { await api.saveCoreSettings(patch); } catch (e) { settings.value = before; failToast(e); }
}

/** Do Not Disturb on (for `ms`, or until turned off) or off. Optimistic: the toggle moves before the save returns. */
export function setDnd(on: boolean, ms?: number): Promise<void> {
  const now = Date.now();
  dndNow.value = now;
  return save(dndPatch(on, now, ms), settings.value);
}

/** Do Not Disturb on until `until` (a time, from `dndChoices`), or until turned off when there is none. */
export function setDndUntil(until?: number): Promise<void> {
  dndNow.value = Date.now();
  return save(dndPatchUntil(until), settings.value);
}

/** The apps that come through Do Not Disturb and quiet time, by the person's choice. */
export const dndThrough = computed<ReadonlySet<string>>(() => new Set(throughOf(settings.value)));
export const letThrough = (appId: string, on: boolean): Promise<void> => {
  const now = [...dndThrough.peek()].filter((x) => x !== appId);
  return save({ [DND_THROUGH_KEY]: on ? [...now, appId] : now }, settings.value);
};

/** Change one app's alert choices (mute, allow urgent, trigger switches). */
export async function setAppAlerts(appId: string, patch: Partial<AppAlerts>): Promise<void> {
  const next = patchApp(alertPrefs.value, appId, patch);
  await save({ [ALERTS_KEY]: next }, settings.value);
  void refreshOverview();
}
export const setTrigger = (appId: string, key: string, on: boolean) => setAppAlerts(appId, { off: withTrigger(alertPrefs.value[appId]?.off ?? [], key, on) });

export async function refreshOverview(): Promise<void> {
  try { overview.value = overviewOf(await api.proactive()); } catch { /* an older host has no overview: Settings shows nothing */ }
}

let wired = false;
/** Read the settings once and again whenever they change; a timed Do Not Disturb is re-checked every 30 s so the chip goes away on its own. */
export function wireProactive(): void {
  if (wired) return;
  wired = true;
  const load = async () => { const cs = await api.coreSettings().catch(() => null); if (cs) applyProactiveSettings(cs); };
  void load();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => k === DND_KEY || k === DND_UNTIL_KEY || k === ALERTS_KEY || k === "dnd" || k === "topbar")) void load();
  });
  // Only the chip reads this clock (the host enforces Do Not Disturb): paused while hidden, caught up when shown.
  visibleInterval(() => { dndNow.value = Date.now(); }, 30_000);
}
