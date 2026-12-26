// Island activities (CONTRACT § 3.11, version 1): Live-Activity-style entries for the top band.
//
//   const a = await mini.activities.start({ id: "sync", kind: "progress", title: "Syncing", progress: 0.1, actions: [{ id: "pause", label: "Pause" }] });
//   await a.update({ progress: 0.5 });
//   mini.activities.onAction(({ id, action }) => action === "pause" && pause());
//   await a.end({ final: { title: "Synced", tint: "ok" } });
//
// This file holds three things that must never drift apart, so they live in one place that the host's tests, the shell and
// the Island app all import:
//   1. `parseActivityCall`: the validation of a `notify/activity` call. The Rust side (crates/mini-caps notify.rs) is checked
//      against the same cases (sdk/js/contract/island-activities.cases.json).
//   2. The registry model (`applyActivityEvent`, `orderActivities`, limits, expiry): pure, immutable, used by the shell.
//   3. The app-side client (`makeActivities`) with its fallback to the old `notify/island` call.
import type { CapCaller } from "./caps";
import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";

export const ACTIVITY_VERSION = 1;
export const ACTIVITY_KINDS = ["progress", "timer", "recording", "media", "agent", "download", "call", "generic"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export const ACTIVITY_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type ActivityPriority = (typeof ACTIVITY_PRIORITIES)[number];
export const ACTIVITY_TINTS = ["accent", "agent", "ok", "warn", "danger"] as const;
export type ActivityTint = (typeof ACTIVITY_TINTS)[number];
export const PRIORITY_RANK: Record<ActivityPriority, number> = { low: 0, normal: 1, high: 2, urgent: 3 };

export interface ActivityAction {
  id: string;
  label: string;
  /**
   * One of your app's own declared actions: Mini runs it as the person when the button is pressed (the usual rules and approvals), with
   * no view of your app opened. Without it, and on an older Mini, the press reaches your app as `activity.action`, so keep `onAction`
   * too. While Mini is locked or Presenting such a button is switched off. A presenter never sees `action` or `input`.
   */
  action?: string;
  /** The action's input, an object. */
  input?: unknown;
  /** Said once the button's `action` worked ("5 minutes added"), at most 80 characters. Without it, a press says nothing unless it can be undone. */
  done?: string;
  /** Set when the shell shows the card with its actions switched off (the screen is locked, or someone else may be looking). */
  disabled?: boolean;
}
export interface ActivityCompact { icon?: string; text?: string; tint?: ActivityTint }
export interface ActivityExpanded { body?: string; rows?: { label: string; value: string }[] }
/** Work of known steps: `total` of them (2 to 12), `done` finished, so step `done + 1` is the one going on. */
export interface ActivitySteps { total: number; done: number; /** What each step is called, one for every step, at most 40 characters each. */ labels?: string[] }

/** What `start` takes. Only `id`, `kind` and `title` are required. */
export interface ActivitySpec {
  /** Unique within your app: 1–64 of letters, digits and `. _ : -`. */
  id: string;
  kind: ActivityKind;
  /** ≤ 80 characters. */
  title: string;
  /** ≤ 120. */
  subtitle?: string;
  /** 0..1. Leave it out (or `null`) for "unknown": the presenter shows an indeterminate bar. */
  progress?: number | null;
  /** Milliseconds since 1970. */
  startedAt?: number;
  /** When a timer ends or the work is expected to; the presenter counts down to it. */
  endsAt?: number;
  /** After this the presenter dims the entry as out of date (ActivityKit's `staleDate`). */
  staleAt?: number;
  /** At most 3. A press runs the button's own `action`, or is delivered to your app as `command activity.action {id, action}`. */
  actions?: ActivityAction[];
  /** Default `normal`. Decides the order and which entry the island shows first. */
  priority?: ActivityPriority;
  /** A kit icon name; default is your app's icon. */
  icon?: string;
  tint?: ActivityTint;
  /** The small presentation in the band (icon, ≤ 24 characters of text, tint). */
  compact?: ActivityCompact;
  /** The card shown when the person opens it: a body (≤ 300) and up to 4 label/value rows. */
  expanded?: ActivityExpanded;
  /** Drawn as a row of steps. An older Mini drops it, so send `progress` or a `subtitle` ("Step 2 of 4") beside it. */
  steps?: ActivitySteps;
}
/** What `update` takes: any of the fields above except `id` and `kind`; `null` clears an optional one. */
export type ActivityPatch = { [K in Exclude<keyof ActivitySpec, "id" | "kind">]?: ActivitySpec[K] | null };
export interface ActivityEndOptions {
  /** The last words to show: `title`, `subtitle`, `progress`, `icon`, `tint`, `compact`. */
  final?: Pick<ActivityPatch, "title" | "subtitle" | "progress" | "icon" | "tint" | "compact">;
  /** How long the final state stays in the band: 0–30 000 ms, default 5000. */
  dismissAfterMs?: number;
}

/** The normalised activity, as the host emits it and the shell stores it. `priority` is always present. */
export type Activity = Omit<ActivitySpec, "priority" | "progress"> & {
  priority: ActivityPriority;
  progress?: number;
  /** Proactive activities (AK18): when the host takes it away if nobody did (ms since 1970). */
  expiresAt?: number;
  /** Proactive activities (AK18): which manifest activity and trigger made it, and how private its text is. */
  proactive?: ProactiveInfo;
};
export type ProactivePrivacy = "public" | "private" | "secret";
export interface ProactiveInfo { activity: string; trigger: string; privacy: ProactivePrivacy }

// ---------------------------------------------------------------- validation (mirrors crates/mini-caps notify.rs)

const FIELDS = ["op", "id", "kind", "title", "subtitle", "progress", "startedAt", "endsAt", "staleAt", "actions", "priority", "icon", "tint", "compact", "expanded", "steps", "final", "dismissAfterMs"];
const SHARED = ["title", "subtitle", "progress", "startedAt", "endsAt", "staleAt", "actions", "priority", "icon", "tint", "compact", "expanded", "steps"];
const LIMIT = { id: 64, title: 80, subtitle: 120, actions: 3, actionLabel: 24, actionName: 128, actionDone: 80, compactText: 24, body: 300, rows: 4, rowLabel: 32, rowValue: 80, stepsMin: 2, steps: 12, stepLabel: 40, bytes: 4096, time: 4_102_444_800_000, dismiss: 30_000 };
export const DISMISS_DEFAULT_MS = 5000;
const ID = /^[A-Za-z0-9._:-]{1,64}$/;
const ACTION_ID = /^[a-z0-9._-]{1,64}$/;
const ICON = /^[a-z0-9-]{1,40}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /\p{Cc}/u;

class Bad extends Error {}
const bad = (m: string): never => { throw new Bad(m); };
const text = (v: unknown, k: string, max: number): string | undefined => {
  if (typeof v !== "string" || [...v].length > max || CONTROL.test(v)) bad(`\`${k}\` must be text of at most ${max} characters`);
  const t = (v as string).trim();
  return t || undefined;
};
const choice = <T extends string>(v: unknown, k: string, allowed: readonly T[]): T => (allowed.includes(v as T) ? (v as T) : bad(`\`${k}\` must be one of ${allowed.join(", ")}`));
const time = (v: unknown, k: string): number => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= LIMIT.time ? v : bad(`\`${k}\` must be a time in milliseconds since 1970`));
const icon = (v: unknown, k: string): string => (typeof v === "string" && ICON.test(v) ? v : bad(`\`${k}\` must be an icon name like download`));

function actions(v: unknown): ActivityAction[] {
  if (!Array.isArray(v) || v.length > LIMIT.actions) bad(`\`actions\` must be a list of at most ${LIMIT.actions} {id, label} items`);
  const out: ActivityAction[] = [];
  for (const a of v as unknown[]) {
    const o = isRecord(a) ? a : {};
    if (typeof o.id !== "string" || !ACTION_ID.test(o.id)) bad("every action needs an `id` of lowercase letters, digits and . _ -");
    if (out.some((x) => x.id === o.id)) bad(`action \`${o.id}\` is listed twice`);
    const label = text(o.label ?? null, "label", LIMIT.actionLabel) ?? bad("every action needs a `label`");
    const one: ActivityAction = { id: o.id as string, label };
    if (o.action != null) {
      if (typeof o.action !== "string" || !o.action || [...o.action].length > LIMIT.actionName) bad("an action's `action` must name one of the app's own actions");
      one.action = o.action as string;
      if (o.input != null) one.input = isRecord(o.input) ? o.input : bad("an action's `input` must be an object");
      if (o.done != null) { const done = text(o.done, "done", LIMIT.actionDone); if (done) one.done = done; }
    }
    out.push(one);
  }
  return out;
}
function compact(v: unknown): ActivityCompact {
  if (!isRecord(v)) bad("`compact` must be an object {icon?, text?, tint?}");
  const o = v as Record<string, unknown>, out: ActivityCompact = {};
  if (o.icon != null) out.icon = icon(o.icon, "compact.icon");
  if (o.text != null) { const t = text(o.text, "compact.text", LIMIT.compactText); if (t) out.text = t; }
  if (o.tint != null) out.tint = choice(o.tint, "compact.tint", ACTIVITY_TINTS);
  return out;
}
function expanded(v: unknown): ActivityExpanded {
  if (!isRecord(v)) bad("`expanded` must be an object {body?, rows?}");
  const o = v as Record<string, unknown>, out: ActivityExpanded = {};
  if (o.body != null) { const t = text(o.body, "expanded.body", LIMIT.body); if (t) out.body = t; }
  if (o.rows != null) {
    if (!Array.isArray(o.rows) || o.rows.length > LIMIT.rows) bad(`\`expanded.rows\` must be a list of at most ${LIMIT.rows} {label, value} items`);
    out.rows = (o.rows as unknown[]).map((r) => {
      const x = isRecord(r) ? r : {};
      return { label: text(x.label ?? null, "expanded.rows.label", LIMIT.rowLabel) ?? bad("every row needs a `label`"), value: text(x.value ?? null, "expanded.rows.value", LIMIT.rowValue) ?? bad("every row needs a `value`") };
    });
  }
  return out;
}
function steps(v: unknown): ActivitySteps {
  const o = isRecord(v) ? v : {}, whole = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
  const { total, done } = o;
  if (!whole(total, LIMIT.stepsMin, LIMIT.steps) || !whole(done, 0, total)) return bad(`\`steps\` must be {total, done, labels?}: ${LIMIT.stepsMin} to ${LIMIT.steps} steps, \`done\` at most \`total\``);
  if (o.labels == null) return { total, done };
  if (!Array.isArray(o.labels) || o.labels.length !== total) bad("`steps.labels` must name every step, in order");
  return { total, done, labels: (o.labels as unknown[]).map((l) => text(l, "steps.labels", LIMIT.stepLabel) ?? bad("every step needs a name in `steps.labels`")) };
}

function fields(args: Record<string, unknown>, keys: string[], clearable: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (!(k in args)) continue;
    const v = args[k];
    if (v === null || v === undefined) { if (clearable && k !== "title" && k !== "priority" && v === null) out[k] = null; continue; }
    switch (k) {
      case "title": out.title = text(v, "title", LIMIT.title) ?? bad("`title` cannot be empty"); break;
      case "subtitle": { const t = text(v, "subtitle", LIMIT.subtitle); if (t) out.subtitle = t; else if (clearable) out.subtitle = null; break; }
      case "progress": out.progress = typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : bad("`progress` is a fraction between 0 and 1 (or null for unknown)"); break;
      case "startedAt": case "endsAt": case "staleAt": out[k] = time(v, k); break;
      case "actions": out.actions = actions(v); break;
      case "priority": out.priority = choice(v, "priority", ACTIVITY_PRIORITIES); break;
      case "icon": out.icon = icon(v, "icon"); break;
      case "tint": out.tint = choice(v, "tint", ACTIVITY_TINTS); break;
      case "compact": out.compact = compact(v); break;
      case "expanded": out.expanded = expanded(v); break;
      case "steps": out.steps = steps(v); break;
    }
  }
  if (typeof out.startedAt === "number" && typeof out.endsAt === "number" && out.endsAt < out.startedAt) bad("`endsAt` cannot be before `startedAt`");
  return out;
}

/** The event the host emits (without `appId`). */
export type ActivityEventBody =
  | { v: number; op: "start"; id: string; activity: Activity }
  | { v: number; op: "update"; id: string; patch: Record<string, unknown> }
  | { v: number; op: "end"; id: string; final: Record<string, unknown>; dismissAfterMs: number };

export type ParsedActivityCall = { ok: true; event: ActivityEventBody; ignored: string[] } | { ok: false; error: string };

/** Validate and normalise a `notify/activity` call exactly like the host does. Unknown fields are reported in `ignored`, never an error. */
export function parseActivityCall(args: unknown): ParsedActivityCall {
  try {
    if (!isRecord(args)) bad("the activity call must be an object");
    const a = args as Record<string, unknown>;
    const ignored = Object.keys(a).filter((k) => !FIELDS.includes(k));
    if (typeof a.id !== "string" || !ID.test(a.id)) bad(`\`id\` is required: 1–${LIMIT.id} characters from letters, digits and . _ : -`);
    const id = a.id as string;
    const size = (o: unknown, what: string) => { if (JSON.stringify(o).length > LIMIT.bytes) bad(`the ${what} is larger than ${LIMIT.bytes} bytes`); };
    switch (a.op) {
      case "start": {
        const kind = choice(a.kind, "kind", ACTIVITY_KINDS);
        if (a.title == null) bad("`title` is required to start an activity");
        const f = fields(a, SHARED, false);
        const activity = { priority: "normal", ...f, id, kind } as unknown as Activity;
        size(activity, "activity");
        return { ok: true, ignored, event: { v: ACTIVITY_VERSION, op: "start", id, activity } };
      }
      case "update": {
        if ("kind" in a) bad("`kind` cannot change; end the activity and start another");
        const patch = fields(a, SHARED, true);
        if (!Object.keys(patch).length) bad("an update needs at least one field to change");
        size(patch, "update");
        return { ok: true, ignored, event: { v: ACTIVITY_VERSION, op: "update", id, patch } };
      }
      case "end": {
        const final = a.final == null ? {} : fields(isRecord(a.final) ? (a.final as Record<string, unknown>) : bad("`final` must be an object"), ["title", "subtitle", "progress", "icon", "tint", "compact"], false);
        const d = a.dismissAfterMs;
        const dismissAfterMs = d == null ? DISMISS_DEFAULT_MS : typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= LIMIT.dismiss ? d : bad(`\`dismissAfterMs\` is 0 to ${LIMIT.dismiss}`);
        return { ok: true, ignored, event: { v: ACTIVITY_VERSION, op: "end", id, final, dismissAfterMs } };
      }
      default: return bad("`op` must be start, update or end");
    }
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}

// ---------------------------------------------------------------- the registry (pure; the shell owns the one instance)

export const MAX_PER_APP = 8;
export const MAX_TOTAL = 32;
/** An activity that is never ended goes away after this long (ActivityKit's 8 hours). */
export const MAX_AGE_MS = 8 * 3600_000;
export const DEFAULT_VISIBLE = 3;

export interface LiveActivity extends Activity {
  /** `appId/id`. */
  key: string;
  appId: string;
  /** Order of first start; ties in priority keep the earlier one in front so the band does not jump around. */
  seq: number;
  startedSeenAt: number;
  updatedAt: number;
  /** Set by `end`: the final state is showing until `dismissAt`. */
  endedAt?: number;
  dismissAt?: number;
  /** `legacy`: made from an old `notify/island` call. */
  source: "api" | "legacy";
  /** When Mini came back up, for an entry kept from before that nothing has been heard of since. Its app's next word clears it. */
  resumedAt?: number;
  /** Legacy only: what the old state word was, and the request an old "needs you" entry opens. */
  legacy?: { state: string; requestId?: string };
}

export interface ActivityState { items: Record<string, LiveActivity>; seq: number; dismissed: Record<string, true> }
export const emptyActivities = (): ActivityState => ({ items: {}, seq: 0, dismissed: {} });
export const activityKey = (appId: string, id: string) => `${appId}/${id}`;

function applyPatch(a: LiveActivity, patch: Record<string, unknown>): LiveActivity {
  const next: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(patch)) { if (v === null) delete next[k]; else next[k] = v; }
  return next as unknown as LiveActivity;
}

/** The rank used to pick what to evict: lowest priority, ended before running, then oldest. */
const evictOrder = (a: LiveActivity, b: LiveActivity) =>
  PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || (a.endedAt ? 0 : 1) - (b.endedAt ? 0 : 1) || a.seq - b.seq;

function enforceLimits(items: Record<string, LiveActivity>, appId: string, keep: string): Record<string, LiveActivity> {
  let next = items;
  const evict = (pool: LiveActivity[]) => {
    const victim = pool.filter((x) => x.key !== keep).sort(evictOrder)[0];
    if (!victim) return;
    next = { ...next }; delete next[victim.key];
  };
  while (Object.values(next).filter((x) => x.appId === appId).length > MAX_PER_APP) evict(Object.values(next).filter((x) => x.appId === appId));
  while (Object.keys(next).length > MAX_TOTAL) evict(Object.values(next));
  return next;
}

/** Apply one validated `island.activity` event. Pure. Unknown ids on `update`/`end`, and anything the person dismissed, are ignored. */
export function applyActivityEvent(st: ActivityState, appId: string, ev: ActivityEventBody, now: number): ActivityState {
  const key = activityKey(appId, ev.id);
  const cur = st.items[key];
  switch (ev.op) {
    case "start": {
      if (st.dismissed[key]) { const { [key]: _gone, ...dismissed } = st.dismissed; st = { ...st, dismissed }; }
      const seq = cur && !cur.endedAt ? cur.seq : st.seq + 1;
      const a: LiveActivity = { ...ev.activity, key, appId, seq, startedSeenAt: cur?.startedSeenAt ?? now, updatedAt: now, source: "api" };
      return { ...st, seq: Math.max(st.seq, seq), items: enforceLimits({ ...st.items, [key]: a }, appId, key) };
    }
    case "update": {
      if (!cur || cur.endedAt || st.dismissed[key]) return st;
      return { ...st, items: { ...st.items, [key]: { ...applyPatch(cur, ev.patch), resumedAt: undefined, updatedAt: now } } };
    }
    case "end": {
      if (st.dismissed[key]) { const { [key]: _gone, ...dismissed } = st.dismissed; return { ...st, dismissed }; }
      if (!cur) return st;
      if (ev.dismissAfterMs === 0) { const { [key]: _gone, ...items } = st.items; return { ...st, items }; }
      const ended = applyPatch(cur, ev.final);
      if (typeof ev.final.progress !== "number" && cur.kind !== "timer") delete (ended as Partial<LiveActivity>).progress;
      return { ...st, items: { ...st.items, [key]: { ...ended, actions: undefined, resumedAt: undefined, endedAt: now, dismissAt: now + ev.dismissAfterMs, updatedAt: now } } };
    }
  }
}

/** Remove what has run out: ended entries after their dismissal time, and anything older than `MAX_AGE_MS`. */
export function sweepActivities(st: ActivityState, now: number): ActivityState {
  const dead = Object.values(st.items).filter((a) => (a.dismissAt !== undefined && now >= a.dismissAt) || (a.source === "api" && now - a.startedSeenAt > MAX_AGE_MS) || (a.expiresAt !== undefined && !a.endedAt && now >= a.expiresAt));
  if (!dead.length) return st;
  const items = { ...st.items };
  for (const a of dead) delete items[a.key];
  return { ...st, items };
}

/** The person closed this one. It stays hidden until its app ends it or starts it again. Returns the activity, to tell its app. */
export function dismissActivity(st: ActivityState, key: string): ActivityState {
  if (!st.items[key]) return st;
  const { [key]: _gone, ...items } = st.items;
  return { ...st, items, dismissed: { ...st.dismissed, [key]: true } };
}

/** An app was stopped, disabled or removed: nothing of it stays. */
export function dropApp(st: ActivityState, appId: string): ActivityState {
  const items = Object.fromEntries(Object.entries(st.items).filter(([, a]) => a.appId !== appId));
  const dismissed = Object.fromEntries(Object.entries(st.dismissed).filter(([k]) => !k.startsWith(`${appId}/`)));
  return Object.keys(items).length === Object.keys(st.items).length && Object.keys(dismissed).length === Object.keys(st.dismissed).length ? st : { ...st, items, dismissed };
}

/** Highest priority first; running before ended; then the one that started first. Does not mutate. */
export function orderActivities<T extends LiveActivity>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority] || (a.endedAt ? 1 : 0) - (b.endedAt ? 1 : 0) || a.seq - b.seq || a.key.localeCompare(b.key));
}

/** The first `max` entries and how many are left out (they sit behind "+n" in the presenter). */
export function selectVisible<T extends LiveActivity>(list: readonly T[], max = DEFAULT_VISIBLE): { shown: T[]; more: number } {
  const ordered = orderActivities(list);
  const n = Math.max(1, Math.floor(max));
  return { shown: ordered.slice(0, n), more: Math.max(0, ordered.length - n) };
}

type Timed = Pick<LiveActivity, "staleAt" | "endedAt"> & Partial<Pick<LiveActivity, "kind" | "progress" | "steps" | "resumedAt" | "endsAt" | "expiresAt">>;
/** Somebody has to be at work for it to be true (a copy, a run), unlike a countdown or a notice, which stand by themselves. */
export const isWork = (a: Partial<Pick<LiveActivity, "kind" | "progress" | "steps">>): boolean =>
  a.kind === "progress" || a.kind === "agent" || a.kind === "download" || (a.kind !== "timer" && (a.progress !== undefined || a.steps !== undefined));
/** Work from before Mini was started again that its app has not spoken of since: nobody may be at it any more. */
export const isUnsure = (a: Timed): boolean => !a.endedAt && a.resumedAt !== undefined && isWork(a);
export const isStale = (a: Timed, now: number) => !a.endedAt && (isUnsure(a) || (a.staleAt !== undefined && now >= a.staleAt));

/** An out-of-date entry nobody brings up to date is over after this long. */
export const LOST_AFTER_MS = 30 * 60_000;
/** The same for a countdown that ran out after Mini was started again, with nobody to say so. */
export const TIME_UP_MS = 2 * 60_000;
/** When an entry its app no longer speaks of is over (mirrors crates/mini-caps notify_live.rs), or undefined. An alert has its own end. */
export function lostAt(a: Timed): number | undefined {
  if (a.endedAt || a.expiresAt !== undefined) return undefined;
  const at = [
    ...(a.staleAt !== undefined ? [a.staleAt + LOST_AFTER_MS] : []),
    ...(isUnsure(a) && a.resumedAt !== undefined ? [a.resumedAt + LOST_AFTER_MS] : []),
    ...(a.resumedAt !== undefined && a.endsAt !== undefined && !isWork(a) ? [a.endsAt + TIME_UP_MS] : []),
  ];
  return at.length ? Math.min(...at) : undefined;
}

/** `m:ss` or `h:mm:ss` for a countdown (never negative). */
export function formatRemaining(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}
/** `m:ss` / `h:mm:ss` for time elapsed since `startedAt`. */
export const formatElapsed = (ms: number) => formatRemaining(Math.max(0, Math.floor(ms / 1000)) * 1000);

/** The short trailing text of the compact presentation: the app's `compact.text`, else a timer, else the percentage. */
export function compactText(a: LiveActivity, now: number): string {
  if (a.compact?.text) return a.compact.text;
  if (a.endsAt !== undefined && !a.endedAt) return formatRemaining(a.endsAt - now);
  if (a.kind === "timer" || a.kind === "recording" || a.kind === "call") { if (a.startedAt !== undefined && !a.endedAt) return formatElapsed(now - a.startedAt); }
  if (a.progress !== undefined) return `${Math.round(a.progress * 100)}%`;
  return "";
}

/** The kit icon for a kind when the app gave none. */
export const KIND_ICON: Record<ActivityKind, string> = { progress: "refresh", timer: "clock", recording: "mic", media: "play", agent: "agent", download: "download", call: "users", generic: "bell" };

// ---------------------------------------------------------------- old `notify/island` calls as basic activities

const LEGACY_PRIORITY: Record<string, ActivityPriority> = { needs: "urgent", listening: "high", working: "normal", done: "low", admin: "low" };
const LEGACY_KIND: Record<string, ActivityKind> = { needs: "generic", listening: "recording", working: "progress", done: "generic", admin: "generic" };
export const LEGACY_ID = "@island";
export const LEGACY_DONE_TTL_MS = 10_000;

export interface LegacyEntry { appId: string; kind: string; text: string; progress?: number; at: number; requestId?: string }

/** An old island entry (`needs`, `listening`, `working`, `done`, `admin`) as the basic activity it has always been. */
export function legacyActivity(e: LegacyEntry, seq: number, title: string): LiveActivity {
  const done = e.kind === "done", text = e.text || title;
  return {
    key: activityKey(e.appId, LEGACY_ID), appId: e.appId, id: LEGACY_ID, kind: LEGACY_KIND[e.kind] ?? "progress", title: text.length > LIMIT.title ? `${text.slice(0, LIMIT.title - 1).trimEnd()}…` : text,
    priority: LEGACY_PRIORITY[e.kind] ?? "normal", ...(e.progress !== undefined ? { progress: e.progress } : {}),
    ...(e.kind === "needs" ? { tint: "agent" as const } : e.kind === "done" ? { tint: "ok" as const } : {}),
    seq, startedSeenAt: e.at, updatedAt: e.at, ...(done ? { endedAt: e.at, dismissAt: e.at + LEGACY_DONE_TTL_MS } : {}),
    source: "legacy", legacy: { state: e.kind, requestId: e.requestId },
  };
}

// ---------------------------------------------------------------- the app-side client

type Handle = (name: string, fn: (args: unknown) => unknown) => () => void;

export interface ActivityHandle {
  readonly id: string;
  update(patch: ActivityPatch): Promise<void>;
  end(opts?: ActivityEndOptions): Promise<void>;
}
export interface MiniActivities {
  /** Start (or replace) an activity. Resolves with a handle. Validates first and throws `invalid_input` with the reason. */
  start(spec: ActivitySpec): Promise<ActivityHandle>;
  update(id: string, patch: ActivityPatch): Promise<void>;
  end(id: string, opts?: ActivityEndOptions): Promise<void>;
  /** The person pressed one of the entry's action buttons. Return value is the command's answer. */
  onAction(fn: (e: { id: string; action: string }) => unknown): () => void;
  /** The person opened the entry (clicked its body). Without a listener Mini opens your app's main view. */
  onOpen(fn: (e: { id: string }) => unknown): () => void;
  /** The person dismissed the entry. Do not start it again for the same thing unless something new happened. */
  onDismiss(fn: (e: { id: string }) => unknown): () => void;
  /**
   * Tell the host something happened, so a proactive activity declared in your manifest (`topbar.activities`, trigger
   * `on: "app:<name>"`) may show. The host decides: Do Not Disturb, mute, rate limits and the person's consent all apply, and
   * the call succeeds either way. On a host that has no proactive activities (it answers 404) `fallback` is shown instead as
   * the single old `notify/island` entry; without a `fallback` nothing is shown. Resolves with what was used.
   */
  trigger(name: string, data?: Record<string, unknown>, fallback?: ActivityFallback): Promise<"sent" | "fallback" | "none">;
  /**
   * How this host shows activities: `full` (the `activity` op exists), `basic` (an older host: calls fall back to the single
   * `notify/island` entry, and `actions`, `compact`, `expanded`, several entries at once are lost), `unknown` before the first call.
   */
  readonly support: "unknown" | "full" | "basic";
}

/** What an older host can show for a trigger: one line, as `notify/island` has always done. */
export interface ActivityFallback { kind?: ActivityKind; title: string; priority?: ActivityPriority }

const NO_OP = /no operation|unknown op/i;
const isMissingOp = (e: unknown) => e instanceof MiniApiError && e.code === "invalid_input" && NO_OP.test(e.message);

/** An activity as the single old `notify/island` entry (what an older host can still show). */
export function toLegacyIsland(a: Pick<ActivitySpec, "kind" | "title" | "progress" | "priority">): { state: string; text: string; progress?: number } {
  const state = a.priority === "urgent" ? "needs" : a.kind === "recording" ? "listening" : "working";
  return { state, text: a.title, ...(typeof a.progress === "number" ? { progress: a.progress } : {}) };
}

export function makeActivities(c: CapCaller, handle: Handle): MiniActivities {
  let support: MiniActivities["support"] = "unknown";
  const specs = new Map<string, Pick<ActivitySpec, "kind" | "title" | "progress" | "priority">>();
  const sets = { action: new Set<(e: { id: string; action: string }) => unknown>(), open: new Set<(e: { id: string }) => unknown>(), dismiss: new Set<(e: { id: string }) => unknown>() };
  const offs: Partial<Record<keyof typeof sets, () => void>> = {};

  async function send(args: Record<string, unknown>): Promise<void> {
    const p = parseActivityCall(args);
    if (!p.ok) throw new MiniApiError("invalid_input", p.error);
    if (support !== "basic") {
      try { await c.cap("notify", "activity", args); support = "full"; return; } catch (e) {
        if (!isMissingOp(e)) throw e;
        support = "basic"; // an older host: from now on use the old call
      }
    }
    await legacy(p.event);
  }
  async function legacy(ev: ActivityEventBody) {
    if (ev.op === "start") { specs.set(ev.id, ev.activity); await c.cap("notify", "island", toLegacyIsland(ev.activity)); return; }
    const cur = specs.get(ev.id);
    if (!cur) return;
    if (ev.op === "update") {
      const next = { ...cur, ...(typeof ev.patch.title === "string" ? { title: ev.patch.title } : {}), ...("progress" in ev.patch ? { progress: (ev.patch.progress as number | null) ?? undefined } : {}), ...(typeof ev.patch.priority === "string" ? { priority: ev.patch.priority as ActivityPriority } : {}) };
      specs.set(ev.id, next);
      await c.cap("notify", "island", toLegacyIsland(next));
    } else {
      specs.delete(ev.id);
      const title = typeof ev.final.title === "string" ? ev.final.title : cur.title;
      await c.cap("notify", "island", ev.dismissAfterMs === 0 ? { state: "rest", text: "" } : { state: "done", text: title });
    }
  }

  const listen = (kind: keyof typeof sets, name: string, run: (a: Record<string, unknown>) => unknown) => {
    (offs[kind] ??= handle(name, (args) => { const a = isRecord(args) ? args : {}; let out: unknown = { ok: true }; for (const f of [...sets[kind]] as ((e: never) => unknown)[]) { const r = f(run(a) as never); if (r !== undefined) out = r; } return out; }));
  };
  const sub = <F>(kind: keyof typeof sets, name: string, fn: F, run: (a: Record<string, unknown>) => unknown) => {
    (sets[kind] as Set<unknown>).add(fn);
    listen(kind, name, run);
    return () => { (sets[kind] as Set<unknown>).delete(fn); if (!sets[kind].size && offs[kind]) { offs[kind]!(); offs[kind] = undefined; } };
  };
  const idOf = (a: Record<string, unknown>) => String(a.id ?? "");

  let proactive: "unknown" | "yes" | "no" = "unknown";
  const api: MiniActivities = {
    get support() { return support; },
    async trigger(name, data, fallback) {
      if (typeof name !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(name)) throw new MiniApiError("invalid_input", "`name` is 1 to 64 characters of letters, digits and . _ : -");
      if (proactive !== "no") {
        try {
          await c.request("POST", "/api/v1/app-events", data ? { name, data } : { name });
          proactive = "yes";
          return "sent";
        } catch (e) {
          // 404 is a host from before proactive activities; anything else (a bad name, a network error) is the caller's to see.
          if (!(e instanceof MiniApiError && e.status === 404)) throw e;
          proactive = "no";
        }
      }
      if (!fallback) return "none";
      const f = fallback;
      const old = toLegacyIsland({ kind: f.kind ?? "generic", title: f.title, priority: f.priority });
      await c.cap("notify", "island", { state: f.priority === "urgent" ? "needs" : "done", text: old.text });
      return "fallback";
    },
    async start(spec) {
      await send({ op: "start", ...spec });
      return { id: spec.id, update: (patch) => api.update(spec.id, patch), end: (o) => api.end(spec.id, o) };
    },
    update: (id, patch) => send({ op: "update", id, ...patch }),
    end: (id, opts = {}) => send({ op: "end", id, ...opts }),
    onAction: (fn) => sub("action", "activity.action", fn, (a) => ({ id: idOf(a), action: String(a.action ?? "") })),
    onOpen: (fn) => sub("open", "activity.open", fn, (a) => ({ id: idOf(a) })),
    onDismiss: (fn) => sub("dismiss", "activity.dismissed", fn, (a) => ({ id: idOf(a) })),
  };
  return api;
}
