// The shell's activity registry (docs/INTEGRATION.md, CONTRACT § 3.11). The host validates `notify/activity` calls and emits
// `island.activity` events; this module is the single owner of what is live. A presenter (the Island app, or the shell's built-in
// one when it is absent) is only told what to show and reports what the person did; the shell routes that to the owning app.
import { batch, computed, signal } from "@preact/signals";
import {
  applyActivityEvent, compactText, dismissActivity, dropApp, emptyActivities, isStale, legacyActivity, orderActivities, sweepActivities,
  type ActivityEventBody, type ActivityState, type LiveActivity,
} from "@mini/sdk/activities";
import type { PresentedActivity } from "@mini/sdk/island";
import { topbarActivities as ta, type AudienceContext } from "@mini/types";
import { runEnding } from "./agentAttentionLogic";
import type { IslandEntry } from "./island";

export const activityState = signal<ActivityState>(emptyActivities());
/**
 * The clock the presented activities are drawn against. It only feeds `isStale` and the ticking `compactText` (countdown, elapsed
 * time), so it moves when one of those would show something different, not on every sweep: everything that reads it re-runs.
 */
export const activityNow = signal(Date.now());

/** The `island.activity` event payload, checked once more here: the shell does not trust the transport blindly. */
export function parseActivityEvent(ev: Record<string, unknown>): { appId: string; body: ActivityEventBody } | null {
  const appId = ev.appId, id = ev.id, op = ev.op;
  if (typeof appId !== "string" || !appId || typeof id !== "string" || !id || ev.v !== 1) return null;
  const rec = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  if (op === "start") { const a = rec(ev.activity); return a && typeof a.title === "string" && typeof a.kind === "string" ? { appId, body: { v: 1, op, id, activity: a as never } } : null; }
  if (op === "update") { const p = rec(ev.patch); return p ? { appId, body: { v: 1, op, id, patch: p } } : null; }
  if (op === "end") { const f = rec(ev.final) ?? {}; const d = typeof ev.dismissAfterMs === "number" ? ev.dismissAfterMs : 5000; return { appId, body: { v: 1, op, id, final: f, dismissAfterMs: d } }; }
  return null;
}

export function receiveActivity(ev: Record<string, unknown>, now = Date.now()): boolean {
  const p = parseActivityEvent(ev);
  if (!p) return false;
  // The clock may not have moved for a while: draw the new state against the current time, in the same update.
  batch(() => { activityState.value = applyActivityEvent(activityState.value, p.appId, p.body, now); activityNow.value = now; });
  return true;
}

/** Who is looking when nothing says otherwise (tests, and a presenter that was not told). */
const CALM: AudienceContext = { locked: false, presenting: false, widgetsWhenLocked: "redact", policy: {} };

/** Whether a button that runs an action as the person works now, for whoever is looking. */
const mayRun = (ctx: AudienceContext): boolean => !ctx.locked && !ctx.presenting;

/**
 * What a proactive activity looks like to whoever is looking (AK18): the shared redaction function decides, so while Mini is locked
 * or Presenting is on a private alert says "Details hidden" and its buttons are off, and a secret one is not drawn at all.
 * The card has no `surface` of its own: it is as private as the person's screen is (the band's short `compact` text is a glance by
 * definition and is kept by `present`). The words of an activity an app started itself are not touched here: they have always been the
 * app's. Its buttons that name an action lose that action, since a presenter only draws them, and are off while Mini is locked or
 * Presenting, as a widget's are: such a press runs as the person.
 */
export function forAudience(a: LiveActivity, ctx: AudienceContext): LiveActivity | null {
  if (!a.proactive) {
    if (!a.actions?.some((x) => x.action !== undefined)) return a;
    const off = !mayRun(ctx);
    return { ...a, actions: a.actions.map(({ id, label, action }) => ({ id, label, ...(off && action !== undefined ? { disabled: true } : {}) })) };
  }
  return ta.present(a as never, { ...ctx, surface: undefined }) as unknown as LiveActivity | null;
}

/** A run that ended without getting to its end has its own mark (as on the shell's own island and its notice), never the tick
 *  and the green a presenter gives an ended entry that names neither. */
function endMark(e: IslandEntry): { icon: string; tint: "danger" | "accent" } | null {
  const how = e.kind === "done" ? runEnding(e.text ?? "").how : "done";
  return how === "done" ? null : how === "failed" ? { icon: "warn", tint: "danger" } : { icon: "stop", tint: "accent" };
}

/** Everything the person can see, in presentation order: live activities, then the old-style `notify/island` states as basic ones. */
export function buildPresented(
  st: ActivityState,
  legacy: readonly IslandEntry[],
  nameOf: (appId: string) => string,
  now: number,
  ctx: AudienceContext = CALM,
): PresentedActivity[] {
  const live: LiveActivity[] = Object.values(st.items).flatMap((a) => { const p = forAudience(a, ctx); return p ? [p] : []; });
  const old = legacy.filter((e) => e.kind !== "rest").map((e, i) => ({ ...legacyActivity({ appId: e.appId, kind: e.kind, text: e.text, progress: e.progress, at: e.at, requestId: e.requestId }, -1 - i, nameOf(e.appId)), ...endMark(e) }));
  return orderActivities([...live, ...old]).map((a) => ({ ...a, appName: nameOf(a.appId), stale: isStale(a, now) })) as PresentedActivity[];
}

// ------------------------------------------------------------ routing what the person does

export interface RouteEnv {
  command(appId: string, name: string, args: unknown, opts?: { open?: boolean; sayIfUnheard?: boolean }): Promise<unknown>;
  openRequest(id: string): void;
  openRequests(): void;
  openApp(appId: string): void;
  dropLegacy(appId: string): void;
  toast(text: string): void;
  /** Run an app action as the person (a button that names one). Absent: the press goes to the app as `activity.action`. */
  invoke?(appId: string, action: string, input: unknown): Promise<unknown>;
  /** Whether the app itself declares this action. The host refuses a live entry that names another's; this checks it again. */
  declares?(appId: string, action: string): boolean;
}

/** Activities the shell made itself, by owner name: what the person does with one is answered here and reaches no app. */
export const shellActivities = new Map<string, (op: "open" | "dismiss" | "action", action: string | undefined, id: string) => void>();
/** The registry without them, for whatever leaves this window: a paired device, the menu bar's popover. `keep`: owners that may. */
export function withoutShellActivities(st: ActivityState, keep: readonly string[] = []): ActivityState {
  const own = Object.values(st.items).filter((a) => shellActivities.has(a.appId) && !keep.includes(a.appId));
  if (!own.length) return st;
  const items = { ...st.items };
  for (const a of own) delete items[a.key];
  return { ...st, items };
}

/** What a presenter reports. Unknown keys and actions the activity did not declare are ignored: the owner only hears real ones. */
export function routeAct(env: RouteEnv, op: string, key: string, action?: string, st = activityState.value, legacy: readonly IslandEntry[] = [], ctx: AudienceContext = CALM): "ok" | "ignored" {
  const a = st.items[key];
  if (!a) {
    // Something a shell-owned kind can start (`core.timer/@new`): its owner decides what the press means.
    const start = /^(.+)\/@new$/.exec(key), starter = start?.[1] ? shellActivities.get(start[1]) : undefined;
    if (starter) { if (op !== "open" && op !== "action") return "ignored"; starter(op, action, "@new"); return "ok"; }
    // an old-style entry: its key is `appId/@island` (apps) or `core.requests/@island`
    const m = /^(.+)\/@island$/.exec(key);
    const e = m && legacy.find((x) => x.appId === m[1]);
    if (!e) return "ignored";
    if (op === "open") { if (e.requestId) env.openRequest(e.requestId); else if (e.appId.startsWith("core")) env.openRequests(); else env.openApp(e.appId); return "ok"; }
    if (op === "dismiss") { if (!e.appId.startsWith("core")) env.dropLegacy(e.appId); return "ok"; }
    return "ignored";
  }
  const own = shellActivities.get(a.appId);
  if (own) {
    if (op !== "open" && op !== "dismiss" && !(op === "action" && a.actions?.some((x) => x.id === action))) return "ignored";
    own(op, action, a.id);
    return "ok";
  }
  if (op === "action") {
    const def = action ? a.actions?.find((x) => x.id === action) : undefined;
    if (!def || a.endedAt) return "ignored";
    if (a.proactive) {
      // A redacted card, or any card while Mini is locked, has inactive buttons (the same function that drew them says so).
      const shown = forAudience(a, ctx) as (LiveActivity & { interactive?: boolean }) | null;
      if (!shown || shown.interactive !== true) return "ignored";
      // The manifest named an action of the app: it runs as the person, so the usual approvals and rules apply.
      if (def.action && env.invoke) { void env.invoke(a.appId, def.action, def.input); return "ok"; }
    } else if (def.action) {
      if (!mayRun(ctx)) return "ignored";
      // Runs as the person, with the usual approvals, and opens nothing: Pause pauses.
      if (env.invoke && env.declares?.(a.appId, def.action)) { void env.invoke(a.appId, def.action, def.input); return "ok"; }
    }
    // The press must reach the app even when it has no open view (a worker-started Cancel): open its main view, as `open` does,
    // and say so when nothing took it, since the island has already closed.
    void env.command(a.appId, "activity.action", { id: a.id, action }, { open: true, sayIfUnheard: true });
    return "ok";
  }
  if (op === "open") { void env.command(a.appId, "activity.open", { id: a.id }, { open: true }); return "ok"; }
  if (op === "dismiss") {
    activityState.value = dismissActivity(st, key);
    void env.command(a.appId, "activity.dismissed", { id: a.id }, { open: false });
    return "ok";
  }
  return "ignored";
}

/** What of an activity depends on the clock: whether it is stale, and its countdown or elapsed time. */
const showsTime = (a: LiveActivity, now: number) => `${isStale(a, now)}|${compactText(a, now)}`;

/** Housekeeping: drop ended entries once their time is up, and everything of an app that went away. Returns whether anything changed. */
export function sweepNow(now = Date.now()): boolean {
  const next = sweepActivities(activityState.value, now);
  const changed = next !== activityState.value;
  const before = activityNow.peek();
  batch(() => {
    if (changed) activityState.value = next;
    if (changed || Object.values(next.items).some((a) => showsTime(a, before) !== showsTime(a, now))) activityNow.value = now;
  });
  return changed;
}
export function forgetApp(appId: string) { activityState.value = dropApp(activityState.value, appId); }

export const hasActivities = computed(() => Object.keys(activityState.value.items).length > 0);
