// The shell's activity registry (docs/INTEGRATION.md, CONTRACT § 3.11). The host validates `notify/activity` calls and emits
// `island.activity` events; this module is the single owner of what is live. A presenter (the Island app, or the shell's built-in
// one when it is absent) is only told what to show and reports what the person did; the shell routes that to the owning app.
import { batch, computed, effect, signal } from "@preact/signals";
import {
  activityKey, applyActivityEvent, compactText, dismissActivity, dropApp, emptyActivities, isStale, isUnsure, legacyActivity, lostAt, orderActivities, sweepActivities,
  type ActivityAction, type ActivityEventBody, type ActivityState, type LiveActivity,
} from "@mini/sdk/activities";
import type { PresentedActivity } from "@mini/sdk/island";
import { topbarActivities as ta, type AudienceContext } from "@mini/types";
import { runEnding } from "./agentAttentionLogic";
import type { IslandEntry } from "./island";
import { applyKept, forgetClosed, parseClosed, parseKept, rememberClosed, wasClosed, type EndedEntry } from "./islandKept";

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

/** The start of each entry that came from the host, by its event's time. Entries Mini made itself have none. */
let known = new Map<string, number>();
/** When an entry that came from the host started, by the host's clock: the same in every window, and after a restart. */
export const startOf = (key: string): number | undefined => known.get(key);
/** What was heard since a read of the host's list began, or null while none is out. */
let heard: { appId: string; body: ActivityEventBody }[] | null = null;
/** The host process whose list was read last. */
let lastSince = 0;
/** Entries the host gave back to this window: they were announced when they came up, so nothing says them again until they change. */
export const givenBack = signal<ReadonlySet<string>>(new Set());
/** What ended lately, the last one first, as the host has it. */
export const endedLately = signal<readonly EndedEntry[]>([]);
const letGo = (key: string) => { if (givenBack.peek().has(key)) givenBack.value = new Set([...givenBack.peek()].filter((k) => k !== key)); };

/** What an event from the host says about the life of its entry. */
function follow(ev: Record<string, unknown>, appId: string, body: ActivityEventBody, now: number): void {
  const key = activityKey(appId, body.id);
  if (typeof ev.at !== "number") return; // Mini's own entry: the host has never heard of it
  heard?.push({ appId, body });
  if (body.op === "update") { if (typeof body.patch.title === "string" && body.patch.title !== activityState.peek().items[key]?.title) letGo(key); return; }
  letGo(key);
  forgetClosed(key, now);
  if (body.op === "start") known.set(key, ev.at); else known.delete(key);
}

export function receiveActivity(ev: Record<string, unknown>, now = Date.now()): boolean {
  const p = parseActivityEvent(ev);
  if (!p) return false;
  follow(ev, p.appId, p.body, now);
  // The clock may not have moved for a while: draw the new state against the current time, in the same update.
  batch(() => { activityState.value = applyActivityEvent(activityState.value, p.appId, p.body, now); activityNow.value = now; });
  return true;
}

/**
 * Take in the live entries that are up, from the host (`read`), when this window starts or comes back: as if their starts had just
 * arrived, without announcing them, and without one the person closed. What is heard while the answer is on its way is newer than it.
 * False when the host could not be asked, or does not know the question.
 */
export async function catchUp(read: () => Promise<unknown>, clock: () => number = Date.now): Promise<boolean> {
  const mine: NonNullable<typeof heard> = [];
  heard = mine;
  try {
    const kept = parseKept(await read());
    if (!kept || heard !== mine) return false; // a later read is out: it has the newer answer
    const now = clock(), keyOf = (e: (typeof mine)[number]) => activityKey(e.appId, e.body.id);
    const settled = new Set(mine.filter((e) => e.body.op !== "update").map(keyOf));
    const r = applyKept(activityState.peek(), kept, { settled, closed: wasClosed, known, sameHost: kept.since === lastSince, now });
    lastSince = kept.since;
    known = r.known;
    // An update that came before its entry was here went nowhere; put on again, it changes nothing the answer had already.
    const state = mine.filter((e) => e.body.op === "update" && !settled.has(keyOf(e))).reduce((st, e) => applyActivityEvent(st, e.appId, e.body, now), r.state);
    batch(() => {
      if (r.added.length) givenBack.value = new Set([...givenBack.peek(), ...r.added]);
      activityState.value = state;
      activityNow.value = now;
      if (JSON.stringify(kept.ended) !== JSON.stringify(endedLately.peek())) endedLately.value = kept.ended;
    });
    return true;
  } catch { return false; } finally { if (heard === mine) heard = null; }
}

/**
 * The person closed an entry in another window of Mini (`raw`: the list that window wrote): it closes here too, when it is the same life
 * of it. That window has told the app already. An entry kept closed there is not opened by the list getting shorter.
 */
export function closedElsewhere(raw: string | null): void {
  const st = activityState.peek();
  const next = Object.entries(parseClosed(raw)).reduce((s, [key, at]) => (s.items[key] && known.get(key) === at ? dismissActivity(s, key) : s), st);
  if (next !== st) activityState.value = next;
}

/** Shows again what the person put away, or one of them: the host still has it, as it stands now. Its app was told, and is not told again. */
export async function showClosed(read: () => Promise<unknown>, key?: string): Promise<void> {
  const st = activityState.peek(), back = key === undefined ? Object.keys(st.dismissed) : st.dismissed[key] ? [key] : [];
  if (!back.length) return;
  for (const k of back) forgetClosed(k);
  activityState.value = { ...st, dismissed: Object.fromEntries(Object.entries(st.dismissed).filter(([k]) => !back.includes(k))) };
  await catchUp(read);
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
    // Nobody may be at it any more, so nothing on it could be stopped or paused.
    if (isUnsure(a) && a.actions) a = { ...a, actions: undefined };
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

/** One as it is shown, with what the registry knows of it: when it was first seen here and last heard of. */
export type ShownEntry = PresentedActivity & Pick<LiveActivity, "seq" | "startedSeenAt" | "updatedAt" | "resumedAt">;

/** Everything the person can see, in presentation order: live activities, then the old-style `notify/island` states as basic ones. */
export function buildPresented(
  st: ActivityState,
  legacy: readonly IslandEntry[],
  nameOf: (appId: string) => string,
  now: number,
  ctx: AudienceContext = CALM,
): ShownEntry[] {
  const live: LiveActivity[] = Object.values(st.items).flatMap((a) => { const p = forAudience(a, ctx); return p ? [p] : []; });
  const old = legacy.filter((e) => e.kind !== "rest").map((e, i) => ({ ...legacyActivity({ appId: e.appId, kind: e.kind, text: e.text, progress: e.progress, at: e.at, requestId: e.requestId }, -1 - i, nameOf(e.appId)), ...endMark(e) }));
  return orderActivities([...live, ...old]).map((a) => ({ ...a, appName: nameOf(a.appId), stale: isStale(a, now) })) as ShownEntry[];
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
  /** A button's action answered: Undo is offered when the answer says how to take it back. */
  ran?(entry: { key: string; appId: string }, button: ActivityAction, answer: unknown): void;
  /** Whether the app itself declares this action. The host refuses a live entry that names another's; this checks it again. */
  declares?(appId: string, action: string): boolean;
}

/** Run the action a button names, as the person, and say what takes it back. `invoke` says itself what went wrong. */
function runButton(env: RouteEnv, a: LiveActivity, def: ActivityAction & { action: string }): void {
  void Promise.resolve(env.invoke?.(a.appId, def.action, def.input)).then((answer) => { if (answer !== undefined) env.ran?.({ key: a.key, appId: a.appId }, def, answer); });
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
    if (!def || a.endedAt || isUnsure(a)) return "ignored";
    if (a.proactive) {
      // A redacted card, or any card while Mini is locked, has inactive buttons (the same function that drew them says so).
      const shown = forAudience(a, ctx) as (LiveActivity & { interactive?: boolean }) | null;
      if (shown?.interactive !== true) return "ignored";
      // The manifest named an action of the app: it runs as the person, so the usual approvals and rules apply.
      if (def.action && env.invoke) { runButton(env, a, { ...def, action: def.action }); return "ok"; }
    } else if (def.action) {
      if (!mayRun(ctx)) return "ignored";
      // Runs as the person, with the usual approvals, and opens nothing: Pause pauses.
      if (env.invoke && env.declares?.(a.appId, def.action)) { runButton(env, a, { ...def, action: def.action }); return "ok"; }
    }
    // The press must reach the app even when it has no open view (a worker-started Cancel): open its main view, as `open` does,
    // and say so when nothing took it, since the island has already closed.
    void env.command(a.appId, "activity.action", { id: a.id, action }, { open: true, sayIfUnheard: true });
    return "ok";
  }
  if (op === "open") { void env.command(a.appId, "activity.open", { id: a.id }, { open: true }); return "ok"; }
  if (op === "dismiss") {
    activityState.value = dismissActivity(st, key);
    const at = known.get(key);
    if (at !== undefined) rememberClosed(key, at);
    void env.command(a.appId, "activity.dismissed", { id: a.id }, { open: false });
    return "ok";
  }
  return "ignored";
}

/** What of an activity depends on the clock: whether it is stale, and its countdown or elapsed time. */
const showsTime = (a: LiveActivity, now: number) => `${isStale(a, now)}|${compactText(a, now)}`;

/** Housekeeping: drop ended entries once their time is up, and everything of an app that went away. Returns whether anything changed. */
export function sweepNow(now = Date.now()): boolean {
  let next = sweepActivities(activityState.value, now);
  // One nobody speaks of any more is over; the host says the same, and lists it with what ended lately. Mini's own end by themselves.
  const lost = Object.values(next.items).filter((a) => !shellActivities.has(a.appId) && now >= (lostAt(a) ?? Number.POSITIVE_INFINITY));
  if (lost.length) {
    const items = { ...next.items };
    for (const a of lost) delete items[a.key];
    next = { ...next, items };
  }
  const over = [...givenBack.peek()].filter((k) => !next.items[k]);
  if (over.length) givenBack.value = new Set([...givenBack.peek()].filter((k) => !over.includes(k)));
  const changed = next !== activityState.value;
  const before = activityNow.peek();
  batch(() => {
    if (changed) activityState.value = next;
    if (changed || Object.values(next.items).some((a) => showsTime(a, before) !== showsTime(a, now))) activityNow.value = now;
  });
  return changed;
}
/**
 * Drop each entry when its time is up: one that ended, or that says itself when it is over. The sweep of once a second rests while this window is hidden, but the notch island and the
 * menu bar are shown from here all the same, and a finished one would stay on them. One timer, and only while there is such a time.
 */
export function sweepEnded(): () => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  const stop = effect(() => {
    clearTimeout(t);
    const due = Object.values(activityState.value.items).flatMap((a) => a.dismissAt ?? (a.endedAt ? [] : a.expiresAt ?? lostAt(a) ?? []));
    if (due.length) t = setTimeout(() => sweepNow(), Math.max(0, Math.min(...due) - Date.now()) + 20);
  });
  return () => { stop(); clearTimeout(t); };
}
export function forgetApp(appId: string) {
  activityState.value = dropApp(activityState.value, appId);
  for (const key of [...known.keys()]) if (key.startsWith(`${appId}/`)) known.delete(key);
}

export const hasActivities = computed(() => Object.keys(activityState.value.items).length > 0);
