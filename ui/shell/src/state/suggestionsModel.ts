// Widget suggestions: the ledger, the limits and the candidates (docs/design/app-kinds.md § 7.3 B, AK10, D29; DECISIONS D32).
// No signals, no DOM, no clock of its own (every function takes `now`): unit-tested (suggestionsModel.test.ts).
//
// Two sources, one ledger. An app suggests a widget of its own (`mini.widgets.suggest`, or a `relevance` rule on a widget surface);
// Mini suggests from local usage counters (counts of apps opened and actions pressed, never content). Only the shell shows, only the
// person adds: nothing in this file places anything.
//
//   Limits  per app 3 a day and 1 an hour (the 4th in a day is dropped); across apps and usage together 6 a day; one visible per app;
//           the same suggestion dismissed twice is dropped for good; "Not now" hides it for 7 days; it expires at `until`.
//   Blocked while locked, Presenting, in Do Not Disturb, when the organisation says `dashboard.proactive: off`, and for usage suggestions
//           when the person switched them off. A blocked suggestion is dropped at intake and hidden if already waiting.
import { SUGGESTION_LIMITS as L, cleanReason, relevanceHolds, relevanceOf, type SuggestionCard, type SuggestionKind, type SuggestionSource } from "@mini/types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A suggestion waiting on a shelf. */
export interface Suggestion {
  id: string;
  source: SuggestionSource;
  kind: SuggestionKind;
  app: string;
  widget?: string;
  action?: string;
  reason: string;
  createdAt: number;
  /** Expires then (ms). */
  until: number;
}

/** What was shown, dismissed and refused. Small and kept in the core settings (`dashboard.suggestions.state`). */
export interface Ledger {
  /** Suggestions that became visible, newest last; kept 48 hours. */
  shown: { id: string; app: string; source: SuggestionSource; at: number }[];
  /** Times each suggestion was dismissed ("Not now"). */
  dismissed: Record<string, number>;
  /** Hidden until (ms). */
  snoozed: Record<string, number>;
  /** Already added by the person: never suggested again. */
  added: string[];
  neverApps: string[];
  neverUsage: boolean;
}

export interface SuggestionState { ledger: Ledger; visible: Suggestion[] }

export const emptyState = (): SuggestionState => ({ ledger: { shown: [], dismissed: {}, snoozed: {}, added: [], neverApps: [], neverUsage: false }, visible: [] });

/** Who is looking and what the person and the organisation allow. */
export interface Gate {
  locked: boolean;
  presenting: boolean;
  /** Mini's Do Not Disturb is on (`GET /api/v1/usage` → `focus`, the host's `proactive::dnd_active`): nothing new is taken in or shown. */
  focus?: boolean;
  /** `GET /api/v1/usage` → `proactive`: the organisation's `dashboard.proactive`. */
  proactive: boolean;
  /** `dashboard.suggestions.usage`. */
  usageOn: boolean;
}

export type DropReason =
  | "policy" | "locked" | "presenting" | "focus" | "never" | "usage_off" | "added" | "dismissed" | "snoozed" | "expired"
  | "one_visible" | "app_hour" | "app_day" | "day" | "invalid";
export type Outcome = { accepted: true; refreshed?: boolean } | { accepted: false; reason: DropReason };

/** The words for a dropped suggestion (returned to the app that sent it). */
export const DROP_TEXT: Record<DropReason, string> = {
  policy: "Your organization has turned suggestions off.", locked: "Mini is locked.", presenting: "Mini is in Presenting mode.", focus: "Do Not Disturb is on.",
  never: "The person asked not to be shown suggestions for this app.", usage_off: "Usage suggestions are off.", added: "This widget was already added.",
  dismissed: "The person dismissed this suggestion twice.", snoozed: "The person said not now.", expired: "The suggestion had already expired.",
  one_visible: "This app already has a suggestion on screen.", app_hour: "At most one suggestion an hour from one app.",
  app_day: "At most three suggestions a day from one app.", day: "At most six suggestions a day.", invalid: "The suggestion is not valid.",
};

/** The reason a gate blocks everything, if it does. */
export function blockedBy(g: Gate): DropReason | null {
  if (!g.proactive) return "policy";
  if (g.locked) return "locked";
  if (g.presenting) return "presenting";
  if (g.focus) return "focus";
  return null;
}

const prune = (l: Ledger, now: number): Ledger => ({ ...l, shown: l.shown.filter((s) => s.at > now - 2 * DAY) });

export interface Candidate {
  id: string;
  source: SuggestionSource;
  kind: SuggestionKind;
  app: string;
  widget?: string;
  action?: string;
  reason: string;
  /** Ms; absent: the default life. */
  until?: number;
}

/**
 * Offer a suggestion. Returns the new state and what happened. Counting happens here, when a suggestion first becomes visible; a
 * suggestion that is already visible is refreshed (new words, new expiry) and not counted again.
 */
export function offer(st: SuggestionState, c: Candidate, now: number, gate: Gate): { state: SuggestionState; outcome: Outcome } {
  const drop = (reason: DropReason) => ({ state: st, outcome: { accepted: false, reason } as Outcome });
  const reason = cleanReason(c.reason);
  if (!c.id || !c.app || !reason) return drop("invalid");
  const until = c.until && Number.isFinite(c.until) ? Math.min(c.until, now + 30 * DAY) : now + L.defaultTtlHours * HOUR;
  if (until <= now) return drop("expired");
  const blocked = blockedBy(gate);
  if (blocked) return drop(blocked);
  const lg = prune(st.ledger, now);
  if (lg.neverApps.includes(c.app)) return drop("never");
  if (c.source === "usage" && (lg.neverUsage || !gate.usageOn)) return drop(lg.neverUsage ? "never" : "usage_off");
  if (lg.added.includes(c.id)) return drop("added");
  if ((lg.dismissed[c.id] ?? 0) >= L.dismissalsToDrop) return drop("dismissed");
  if ((lg.snoozed[c.id] ?? 0) > now) return drop("snoozed");

  const same = st.visible.find((v) => v.id === c.id);
  if (same) {
    const visible = st.visible.map((v) => (v.id === c.id ? { ...v, reason, until } : v));
    return { state: { ledger: lg, visible }, outcome: { accepted: true, refreshed: true } };
  }
  if (st.visible.some((v) => v.app === c.app && v.until > now)) return drop("one_visible");
  if (c.source === "app") {
    const mine = lg.shown.filter((s) => s.source === "app" && s.app === c.app);
    if (mine.some((s) => s.at > now - HOUR)) return drop("app_hour");
    if (mine.filter((s) => s.at > now - DAY).length >= L.perAppPerDay) return drop("app_day");
  }
  if (lg.shown.filter((s) => s.at > now - DAY).length >= L.perDay) return drop("day");

  const s: Suggestion = { id: c.id, source: c.source, kind: c.kind, app: c.app, widget: c.widget, action: c.action, reason, createdAt: now, until };
  return { state: { ledger: { ...lg, shown: [...lg.shown, { id: c.id, app: c.app, source: c.source, at: now }] }, visible: [...st.visible, s] }, outcome: { accepted: true } };
}

/** Expired suggestions leave the shelf. */
export function expire(st: SuggestionState, now: number): SuggestionState {
  const visible = st.visible.filter((v) => v.until > now);
  return visible.length === st.visible.length ? st : { ...st, visible };
}

/** What a shelf may draw right now: nothing while blocked, otherwise the live suggestions, oldest first. */
export function shelf(st: SuggestionState, now: number, gate: Gate): Suggestion[] {
  if (blockedBy(gate)) return [];
  return st.visible
    .filter((v) => v.until > now && !st.ledger.neverApps.includes(v.app) && (v.source !== "usage" || (gate.usageOn && !st.ledger.neverUsage)))
    .slice()
    .sort((a, b) => a.createdAt - b.createdAt);
}

// ---------------------------------------------------------------- what the person does

const without = (st: SuggestionState, pred: (v: Suggestion) => boolean): Suggestion[] => st.visible.filter((v) => !pred(v));

/** "Not now": hidden for 7 days; the second time the same suggestion is dismissed it is dropped for good. */
export function notNow(st: SuggestionState, id: string, now: number): SuggestionState {
  const ledger = { ...st.ledger, dismissed: { ...st.ledger.dismissed, [id]: (st.ledger.dismissed[id] ?? 0) + 1 }, snoozed: { ...st.ledger.snoozed, [id]: now + L.notNowDays * DAY } };
  return { ledger, visible: without(st, (v) => v.id === id) };
}
/** "Don't suggest this" for an app: nothing more from it, and what waits goes. */
export function neverForApp(st: SuggestionState, app: string): SuggestionState {
  return { ledger: { ...st.ledger, neverApps: st.ledger.neverApps.includes(app) ? st.ledger.neverApps : [...st.ledger.neverApps, app] }, visible: without(st, (v) => v.app === app) };
}
/** "Don't suggest from my usage": no usage suggestion any more (the shell also switches the counters off). */
export function neverUsage(st: SuggestionState): SuggestionState {
  return { ledger: { ...st.ledger, neverUsage: true }, visible: without(st, (v) => v.source === "usage") };
}
/** The person added it (or built it): done, never suggested again. */
export function markAdded(st: SuggestionState, id: string): SuggestionState {
  return { ledger: { ...st.ledger, added: st.ledger.added.includes(id) ? st.ledger.added : [...st.ledger.added, id] }, visible: without(st, (v) => v.id === id) };
}

// ---------------------------------------------------------------- candidates

/** What the model needs to know about an installed app. */
export interface AppInfo {
  id: string;
  name: string;
  enabled: boolean;
  widgets: { id: string; title: string; action?: string }[];
  actions: { id: string; title: string; sideEffect?: string }[];
  /** `surfaces[]` of type widget with a `relevance` rule: `{widget, relevance}`. */
  relevance: { widget: string; relevance: unknown }[];
}

export interface UsageApp { app: string; opens: number; actions: { action: string; count: number }[] }

const key = (app: string, widget: string) => `${app}/${widget}`;

/**
 * Mini's own suggestions from the counters. Per app at most one: an action pressed often (build a widget for it), else an app opened
 * often (add its widget, or build one when it has none). `placed` is `app/widget` keys already on the sidebar or in the top bar.
 * The words name an app and an action; they never contain content (the counters hold none).
 */
export function usageCandidates(summary: UsageApp[], apps: Map<string, AppInfo>, placed: ReadonlySet<string>): Candidate[] {
  const out: Candidate[] = [];
  for (const u of summary) {
    const app = apps.get(u.app);
    if (!app || !app.enabled) continue;
    const widgetActions = new Set(app.widgets.map((w) => w.action).filter(Boolean));
    const hot = u.actions
      .filter((a) => a.count >= L.usageActions)
      .map((a) => ({ a, def: app.actions.find((x) => x.id === a.action) }))
      .find((x) => x.def && (x.def.sideEffect ?? "none") === "none" && !widgetActions.has(x.a.action));
    if (hot?.def) {
      out.push({ id: `usage:build:${u.app}/${hot.a.action}`, source: "usage", kind: "build", app: u.app, action: hot.a.action, reason: `You use "${hot.def.title}" often` });
      continue;
    }
    if (u.opens >= L.usageOpens) {
      const free = app.widgets.find((w) => !placed.has(key(u.app, w.id)));
      if (free) out.push({ id: `usage:add:${key(u.app, free.id)}`, source: "usage", kind: "add", app: u.app, widget: free.id, reason: `You open ${app.name} often` });
      else if (!app.widgets.length) out.push({ id: `usage:build:${u.app}`, source: "usage", kind: "build", app: u.app, reason: `You open ${app.name} often` });
    }
  }
  return out;
}

/**
 * Suggestions apps asked for with a `relevance` rule on a widget surface. A rule with a condition needs the widget's data (`data` by
 * `app/widget`); without it the rule cannot be judged and is skipped. A rule with no condition always holds.
 */
export function relevanceCandidates(apps: Iterable<AppInfo>, data: ReadonlyMap<string, unknown>, placed: ReadonlySet<string>, now: number): Candidate[] {
  const out: Candidate[] = [];
  for (const a of apps) {
    if (!a.enabled) continue;
    for (const r of a.relevance) {
      const w = a.widgets.find((x) => x.id === r.widget);
      const rule = relevanceOf(r.relevance);
      if (!w || !rule || placed.has(key(a.id, w.id))) continue;
      if (rule.when && !data.has(key(a.id, w.id))) continue;
      if (relevanceHolds(rule, data.get(key(a.id, w.id)))) out.push({ id: `app:${key(a.id, w.id)}`, source: "app", kind: "add", app: a.id, widget: w.id, reason: rule.reason, until: now + L.defaultTtlHours * HOUR });
    }
  }
  return out;
}

/** What an app's own `mini.widgets.suggest({widget, reason, until, level})` becomes. The widget must be one of the app's. */
export function appCandidate(app: AppInfo | undefined, msg: { widget: string; reason: string; until?: number; level?: string }): Candidate | null {
  if (!app || !app.enabled) return null;
  if (msg.level !== undefined && msg.level !== "glance") return null; // suggestions are shown at glance level: nothing else is accepted
  if (!app.widgets.some((w) => w.id === msg.widget)) return null;
  return { id: `app:${key(app.id, msg.widget)}`, source: "app", kind: "add", app: app.id, widget: msg.widget, reason: msg.reason, until: msg.until };
}

/** What a shelf draws for a suggestion: names, never data. */
export function cardOf(s: Suggestion, apps: Map<string, AppInfo>): SuggestionCard | null {
  const app = apps.get(s.app);
  if (!app) return null;
  const w = s.widget ? app.widgets.find((x) => x.id === s.widget) : undefined;
  if (s.kind === "add" && !w) return null;
  const act = s.action ? app.actions.find((x) => x.id === s.action) : undefined;
  return { id: s.id, source: s.source, kind: s.kind, app: s.app, appName: app.name, widget: s.widget, widgetTitle: w?.title, action: s.action, actionTitle: act?.title, reason: s.reason, createdAt: s.createdAt };
}

// ---------------------------------------------------------------- storage

export const STATE_KEY = "dashboard.suggestions.state";
export const USAGE_KEY = "dashboard.suggestions.usage";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strs = (v: unknown, max = 200): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 300).slice(0, max) : []);
const nums = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (isObj(v)) for (const [k, n] of Object.entries(v)) if (typeof n === "number" && Number.isFinite(n) && Object.keys(out).length < 500) out[k] = n;
  return out;
};

/** Read what was saved, leniently: anything unreadable is an empty state. */
export function parseState(v: unknown): SuggestionState {
  if (!isObj(v)) return emptyState();
  const l = isObj(v.ledger) ? v.ledger : {};
  const shown = Array.isArray(l.shown) ? l.shown.filter(isObj).flatMap((s) => (typeof s.id === "string" && typeof s.app === "string" && typeof s.at === "number" ? [{ id: s.id, app: s.app, source: (s.source === "usage" ? "usage" : "app") as SuggestionSource, at: s.at }] : [])).slice(-100) : [];
  const visible = Array.isArray(v.visible)
    ? v.visible.filter(isObj).flatMap((s) => (typeof s.id === "string" && typeof s.app === "string" && typeof s.reason === "string" && typeof s.createdAt === "number" && typeof s.until === "number"
      ? [{ id: s.id, source: (s.source === "usage" ? "usage" : "app") as SuggestionSource, kind: (s.kind === "build" ? "build" : "add") as SuggestionKind, app: s.app, widget: typeof s.widget === "string" ? s.widget : undefined, action: typeof s.action === "string" ? s.action : undefined, reason: cleanReason(s.reason), createdAt: s.createdAt, until: s.until }]
      : [])).slice(0, 12)
    : [];
  return { ledger: { shown, dismissed: nums(l.dismissed), snoozed: nums(l.snoozed), added: strs(l.added), neverApps: strs(l.neverApps), neverUsage: l.neverUsage === true }, visible };
}
