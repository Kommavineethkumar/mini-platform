// Proactive top-bar activities, the person's side (docs/design/app-kinds.md § 7.5, AK18; CONTRACT § 3.11 "Proactive activities").
// Pure: the settings the person controls (Do Not Disturb, and per app: mute, urgent, trigger switches) and the words next to them.
// state/proactive.ts wires this to signals and the host. The host enforces all of it (crates/mini-host/src/proactive.rs); the shell
// only writes the settings and shows them.

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Mini's one Do Not Disturb: `dnd.enabled` (a switch) and `dnd.until` (a time, for "for an hour"). The native notifications read the same two. */
export const DND_KEY = "dnd.enabled";
export const DND_UNTIL_KEY = "dnd.until";
/** The apps that still come through it, by id. The host lets their alerts and native notifications pass, and quiet time their notices and requests. */
export const DND_THROUGH_KEY = "dnd.through";
export const throughOf = (settings: unknown): string[] => { const v = isObj(settings) ? settings[DND_THROUGH_KEY] : undefined; return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && !!x))] : []; };
/** `{ "<appId>": { muted?, urgent?, off?: ["<activity>/<trigger>"] } }`. */
export const ALERTS_KEY = "topbar.alerts";

export interface AppAlerts { muted: boolean; urgent: boolean; off: string[] }
export const NO_PREFS: AppAlerts = { muted: false, urgent: false, off: [] };

export function dndOn(settings: unknown, now: number): boolean {
  if (!isObj(settings)) return false;
  if (settings[DND_KEY] === true) return true;
  const until = settings[DND_UNTIL_KEY];
  return typeof until === "number" && until > now;
}

/** The end time of a timed Do Not Disturb that is still running, or undefined. */
export function dndUntil(settings: unknown, now: number): number | undefined {
  if (!isObj(settings) || settings[DND_KEY] === true) return undefined;
  const until = settings[DND_UNTIL_KEY];
  return typeof until === "number" && until > now ? until : undefined;
}

/** "Until this evening" ends at 6:00 pm, "until tomorrow" at 8:00 am, in this computer's time. */
export const EVENING_HOUR = 18;
export const MORNING_HOUR = 8;
/** "Until this evening" is offered while at least this much of the day is left before it. */
const EVENING_MIN_MS = 30 * 60_000;

export type DndChoiceId = "1h" | "evening" | "tomorrow" | "on";
export interface DndChoice { id: DndChoiceId; label: string; /** When it ends; none for "until I turn it off". */ until?: number }

/** 6:00 pm today, while that is at least half an hour away; else undefined. */
export function eveningEnd(now: number): number | undefined {
  const d = new Date(now);
  const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), EVENING_HOUR, 0, 0, 0).getTime();
  return at - now >= EVENING_MIN_MS ? at : undefined;
}

/** 8:00 am the next day. */
export function tomorrowEnd(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, MORNING_HOUR, 0, 0, 0).getTime();
}

/** How long Do Not Disturb can be turned on for (NTF-08): an hour, until this evening (while it is still day), until tomorrow, until turned off. */
export function dndChoices(now: number): DndChoice[] {
  const evening = eveningEnd(now);
  return [
    { id: "1h", label: "For 1 hour", until: now + 3_600_000 },
    ...(evening ? [{ id: "evening" as const, label: "Until this evening", until: evening }] : []),
    { id: "tomorrow", label: "Until tomorrow", until: tomorrowEnd(now) },
    { id: "on", label: "Until I turn it off" },
  ];
}

/** A time as this computer writes it: "6:00 PM", "18:00". */
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** When a running Do Not Disturb ends, in words: "until 6:00 PM", "until tomorrow, 8:00 AM", "until Fri 8:00 AM", "until you turn it off". */
export function dndEndText(until: number | undefined, now: number): string {
  if (until === undefined) return "until you turn it off";
  const a = new Date(now), b = new Date(until);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(b) - day(a)) / 86_400_000);
  if (days <= 0) return `until ${clock(until)}`;
  if (days === 1) return `until tomorrow, ${clock(until)}`;
  return `until ${b.toLocaleDateString([], { weekday: "short" })} ${clock(until)}`;
}

/** The settings that turn Do Not Disturb on until `until` (a time), or until turned off when there is none. */
export function dndPatchUntil(until?: number): Record<string, unknown> {
  return until ? { [DND_KEY]: false, [DND_UNTIL_KEY]: until } : { [DND_KEY]: true, [DND_UNTIL_KEY]: null };
}

/** The settings that turn Do Not Disturb on (for `ms`, or until turned off) or off. A key set to `null` is deleted by the host. */
export function dndPatch(on: boolean, now: number, ms?: number): Record<string, unknown> {
  if (!on) return { [DND_KEY]: false, [DND_UNTIL_KEY]: null };
  return dndPatchUntil(ms ? now + ms : undefined);
}

export function alertsOf(settings: unknown): Record<string, AppAlerts> {
  const raw = isObj(settings) ? settings[ALERTS_KEY] : undefined;
  const out: Record<string, AppAlerts> = {};
  if (!isObj(raw)) return out;
  for (const [id, v] of Object.entries(raw)) {
    if (!isObj(v)) continue;
    out[id] = { muted: v.muted === true, urgent: v.urgent === true, off: Array.isArray(v.off) ? v.off.filter((x): x is string => typeof x === "string") : [] };
  }
  return out;
}

/** The alerts object to save after one change to one app. An app left at the defaults has no entry. */
export function patchApp(all: Record<string, AppAlerts>, appId: string, patch: Partial<AppAlerts>): Record<string, Record<string, unknown>> {
  const next: Record<string, AppAlerts> = { ...all, [appId]: { ...(all[appId] ?? NO_PREFS), ...patch } };
  const out: Record<string, Record<string, unknown>> = {};
  for (const [id, p] of Object.entries(next)) {
    if (!p.muted && !p.urgent && !p.off.length) continue;
    out[id] = { ...(p.muted ? { muted: true } : {}), ...(p.urgent ? { urgent: true } : {}), ...(p.off.length ? { off: [...new Set(p.off)].sort() } : {}) };
  }
  return out;
}

/** A trigger key (`activity/trigger`) added to or removed from the list of switched-off ones. */
export function withTrigger(off: readonly string[], key: string, on: boolean): string[] {
  const rest = off.filter((k) => k !== key);
  return on ? rest : [...rest, key];
}

// ------------------------------------------------------------ what the host's overview says (GET /api/v1/proactive)

export interface TriggerRow { id: string; key: string; on: string; when?: string; minIntervalSec: number; off: boolean }
export interface ActivityRow { id: string; title: string; priority: string; privacy: string; triggers: TriggerRow[] }
export interface AppRow {
  appId: string; name: string; enabled: boolean; firstParty: boolean; consent: boolean; muted: boolean; live: number;
  urgent: { allowed: boolean; builtIn: boolean };
  dropped: Record<string, number>;
  activities: ActivityRow[];
}
export interface Overview { dnd: boolean; policyAllowed: boolean; apps: AppRow[] }

export function overviewOf(raw: unknown): Overview {
  const o = isObj(raw) ? raw : {};
  const apps = Array.isArray(o.apps) ? o.apps.filter(isObj) : [];
  return {
    dnd: o.dnd === true,
    policyAllowed: !(isObj(o.policy) && o.policy.allowed === false),
    apps: apps.map((a) => ({
      appId: String(a.appId ?? ""), name: String(a.name ?? a.appId ?? ""), enabled: a.enabled !== false, firstParty: a.firstParty === true, consent: a.consent === true,
      muted: a.muted === true, live: typeof a.live === "number" ? a.live : 0,
      urgent: { allowed: isObj(a.urgent) && a.urgent.allowed === true, builtIn: isObj(a.urgent) && a.urgent.builtIn === true },
      dropped: isObj(a.dropped) ? (a.dropped as Record<string, number>) : {},
      activities: (Array.isArray(a.activities) ? a.activities.filter(isObj) : []).map((x) => ({
        id: String(x.id ?? ""), title: String(x.title ?? ""), priority: String(x.priority ?? "normal"), privacy: String(x.privacy ?? "private"),
        triggers: (Array.isArray(x.triggers) ? x.triggers.filter(isObj) : []).map((t) => ({
          id: String(t.id ?? ""), key: String(t.key ?? ""), on: String(t.on ?? ""), ...(typeof t.when === "string" ? { when: t.when } : {}),
          minIntervalSec: typeof t.minIntervalSec === "number" ? t.minIntervalSec : 60, off: t.off === true,
        })),
      })),
    })),
  };
}

/** `app:session.ended` as people read it. */
export function describeTrigger(t: Pick<TriggerRow, "on" | "when" | "minIntervalSec">): string {
  const [kind, ...rest] = t.on.split(":");
  const name = rest.join(":");
  const what = kind === "app" ? `when the app reports ${name}` : kind === "schedule" ? (name === "*" ? "when any of its routines runs" : `when its routine ${name} runs`) : `when ${name} happens`;
  const gap = t.minIntervalSec >= 3600 ? `${Math.round(t.minIntervalSec / 3600)} h` : t.minIntervalSec >= 60 ? `${Math.round(t.minIntervalSec / 60)} min` : `${t.minIntervalSec} s`;
  return `${what}${t.when ? ` and ${t.when.replace("!=", " is not ").replace("=", " is ")}` : ""}, at most once every ${gap}`;
}

/** The counts of what the host held back, in a sentence, or "". Reasons the person chose (mute, Do Not Disturb) are named as such. */
export function droppedLine(d: Record<string, number>): string {
  const label: Record<string, string> = { muted: "muted", dnd: "held by Do Not Disturb", trigger_off: "switched off", interval: "too soon after the last", coalesce: "folded into one", app_hour: "over the hourly limit", app_day: "over the daily limit", all_apps_hour: "over the all-apps limit", no_consent: "not allowed", policy: "turned off by your organisation" };
  const parts = Object.entries(d).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${label[k] ?? k}`);
  return parts.join(", ");
}
