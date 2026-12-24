// Quiet hour (labs.quiet; frontier.html#quiet-hour): a timed Do Not Disturb that keeps a faithful account. While it runs, Mini
// holds back notices (toasts), the missed-notices line and agent requests that can wait, and lets through only what it has a
// reason to: an answer to something you had just done, or a request that holds up a task that is running. When the hour ends
// the account says what was held, from whom, what came through and why. Requests are never answered for you: a held request
// is still waiting when you come back. Pure: state/quietHour.ts wires this to the store, Do Not Disturb and the host.
import { askingApp } from "./askWords";
import type { Actor, ApprovalRequest } from "@mini/types";

/** The lengths offered in the Controls menu and the command bar. */
export const QUIET_LENGTHS: readonly { id: string; label: string; minutes: number }[] = [
  { id: "30", label: "For 30 minutes", minutes: 30 },
  { id: "60", label: "For 1 hour", minutes: 60 },
  { id: "90", label: "For 90 minutes", minutes: 90 },
];
export const QUIET_DEFAULT_MINUTES = 60;

/** A notice raised this soon after your own click or key press is an answer to it ("Saved", "Could not move that tab"), so it
 *  comes through: holding it would leave you wondering whether what you did worked. */
export const ANSWER_WINDOW_MS = 3000;
/** The account keeps at most this many entries, oldest out first; it says how many it dropped. */
export const QUIET_MAX = 200;

/** How Do Not Disturb stood when the hour began, so ending early can put it back. */
export type DndBefore = { kind: "off" } | { kind: "on" } | { kind: "timed"; until: number };

export interface QuietRun {
  startedAt: number;
  endsAt: number;
  minutes: number;
  dndBefore: DndBefore;
  /** Requests already waiting when the hour began: not counted (they were not held back; you had already been told). */
  before: string[];
}

export type QuietKind = "notice" | "missed" | "request";
export type QuietOutcome = "held" | "through";

export interface QuietEntry {
  id: string;
  kind: QuietKind;
  outcome: QuietOutcome;
  /** Who it came from, by name ("Mini" for the shell itself). */
  from: string;
  text: string;
  at: number;
  /** Why it came through, in a sentence. Held entries carry none: being held is the rule, not the exception. */
  why?: string;
  /** The words came from an app or a request (Glance-safe shortens them while anyone else may be looking). */
  private?: boolean;
  icon?: string;
  requestId?: string;
  /** A notice's action ("Undo") and until when it is good (epoch ms). */
  action?: string;
  onAction?: () => void;
  actionUntil?: number;
}

/** Why the hour ended. */
export type QuietEnd = "time" | "you" | "dnd-off" | "lab-off";

/** What Do Not Disturb held for one app, from the host's own counts (it keeps only a count, never what the alert said). */
export interface DndHeld { appId: string; name: string; n: number }

export interface QuietAccount {
  startedAt: number;
  endedAt: number;
  plannedEnd: number;
  endedBy: QuietEnd;
  entries: QuietEntry[];
  /** Entries dropped because the account was full. */
  dropped: number;
  /** null: the host's counts could not be read, so the account says so rather than claiming none. */
  dndHeld: DndHeld[] | null;
  /** What became of each held request by the time you were back. */
  requestState: Record<string, RequestState>;
}

export type RequestState = "waiting" | "approved" | "denied" | "expired" | "answered" | "gone";

// ------------------------------------------------------------------ deciding

/** A notice raised while the hour runs: held, unless it answers something you had just done. */
export function noticeVerdict(lastInputAt: number | null, now: number): { outcome: QuietOutcome; why?: string } {
  if (lastInputAt != null && now - lastInputAt >= 0 && now - lastInputAt <= ANSWER_WINDOW_MS) return { outcome: "through", why: "It answered something you had just done." };
  return { outcome: "held" };
}

/** The app a request's asker belongs to, if any. */
export function requestApp(r: Pick<ApprovalRequest, "actor" | "appId">): string | undefined {
  const a = r.actor as Actor | undefined;
  if (a && (a.kind === "agent" || a.kind === "app")) return a.appId;
  return r.appId;
}

/** Who asked, by name. */
export function requestFrom(r: Pick<ApprovalRequest, "actor" | "appId">, appName: (id: string) => string): string {
  const a = r.actor as Actor | undefined;
  if (a?.kind === "external") return a.name || "An outside agent";
  if (a?.kind === "user") return "You";
  if (a?.kind === "system") return "Mini";
  if (a?.kind === "app") return askingApp(a.appId, appName(a.appId));
  const app = requestApp(r);
  return app ? appName(app) : "Mini";
}

/** A request arriving while the hour runs. It comes through only when it holds up a task that is running now: the request names
 *  a task and its app says it is working. Everything else waits, unanswered, for the account. Neither way is it answered. */
export function requestVerdict(
  r: Pick<ApprovalRequest, "actor" | "appId" | "task">,
  working: ReadonlySet<string>,
  appName: (id: string) => string,
): { outcome: QuietOutcome; why?: string } {
  const app = requestApp(r);
  if (r.task && app && working.has(app)) return { outcome: "through", why: `It holds up a task that is running in ${appName(app)}, which cannot go on without your answer.` };
  return { outcome: "held" };
}

/** Add an entry, keeping the newest QUIET_MAX. */
export function addEntry(list: readonly QuietEntry[], e: QuietEntry, dropped: number): { list: QuietEntry[]; dropped: number } {
  const next = [...list, e];
  const over = Math.max(0, next.length - QUIET_MAX);
  return { list: over ? next.slice(over) : next, dropped: dropped + over };
}

// ------------------------------------------------------------------ Do Not Disturb

/** The Do Not Disturb settings to write when the hour starts, or null to leave them alone (already on for at least as long). */
export function dndForStart(before: DndBefore, now: number, endsAt: number): { ms: number } | null {
  if (before.kind === "on") return null;
  if (before.kind === "timed" && before.until >= endsAt) return null;
  return { ms: Math.max(1000, endsAt - now) };
}

/** What to do with Do Not Disturb when the hour ends early (by you): put back how it stood, or leave it. */
export function dndForEarlyEnd(before: DndBefore, now: number): { on: false } | { on: true; ms: number } | null {
  if (before.kind === "on") return null;
  if (before.kind === "timed") return before.until > now ? { on: true, ms: before.until - now } : { on: false };
  return { on: false };
}

/** The host's `dropped.dnd` counts per app, then the difference over the hour. Apps with nothing held are left out. */
export function dndCounts(apps: readonly { appId: string; name: string; dropped: Record<string, number> }[]): Record<string, { name: string; n: number }> {
  const out: Record<string, { name: string; n: number }> = {};
  for (const a of apps) out[a.appId] = { name: a.name, n: typeof a.dropped?.dnd === "number" ? a.dropped.dnd : 0 };
  return out;
}
export function dndDiff(before: Record<string, { name: string; n: number }>, after: Record<string, { name: string; n: number }>): DndHeld[] {
  const out: DndHeld[] = [];
  for (const [appId, a] of Object.entries(after)) {
    // A count lower than at the start means the host started over (a restart): count from zero rather than go negative.
    const was = before[appId]?.n ?? 0;
    const n = a.n >= was ? a.n - was : a.n;
    if (n > 0) out.push({ appId, name: a.name, n });
  }
  return out.sort((x, y) => y.n - x.n || x.name.localeCompare(y.name));
}

// ------------------------------------------------------------------ the account, in words

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function minutesText(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return "less than a minute";
  if (m < 60) return plural(m, "minute");
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${plural(h, "hour")} ${plural(r, "minute")}` : plural(h, "hour");
}

export const END_TEXT: Record<QuietEnd, string> = {
  time: "The quiet hour ran its full length.",
  you: "You ended the quiet hour early.",
  "dnd-off": "The quiet hour ended early because Do Not Disturb was turned off.",
  "lab-off": "The quiet hour ended early because Labs › Quiet hour was turned off.",
};

export interface AccountCounts { held: number; through: number; waiting: number; dnd: number }

export function accountCounts(a: Pick<QuietAccount, "entries" | "dndHeld" | "requestState">): AccountCounts {
  const held = a.entries.filter((e) => e.outcome === "held").length;
  const through = a.entries.filter((e) => e.outcome === "through").length;
  const waiting = a.entries.filter((e) => e.kind === "request" && e.requestId && a.requestState[e.requestId] === "waiting").length;
  const dnd = (a.dndHeld ?? []).reduce((s, d) => s + d.n, 0);
  return { held, through, waiting, dnd };
}

/** The account's first sentence. */
export function accountHeadline(a: QuietAccount): string {
  const c = accountCounts(a);
  // The length opens the sentence, and "less than a minute" would otherwise start it in lower case.
  const length = minutesText(a.endedAt - a.startedAt);
  const away = `${length.charAt(0).toUpperCase()}${length.slice(1)} quiet.`;
  if (!c.held && !c.through && !c.dnd) return `${away} Nothing arrived, so nothing was held back.`;
  const parts: string[] = [];
  if (c.held) parts.push(`Mini held back ${plural(c.held, "thing")}`);
  if (c.dnd) parts.push(`Do Not Disturb held ${plural(c.dnd, "alert")} from apps`);
  let s = `${away} ${parts.length ? `${parts.join(", and ")}.` : "Nothing was held back."}`;
  s += c.through ? ` ${plural(c.through, "thing")} came through, each with its reason below.` : " Nothing came through.";
  if (c.waiting) s += ` ${c.waiting === 1 ? "1 request is" : `${c.waiting} requests are`} still waiting for your answer.`;
  return s;
}

export const REQUEST_STATE_TEXT: Record<RequestState, string> = {
  waiting: "Still waiting for your answer. Nothing was answered for you.",
  approved: "Answered elsewhere while you were quiet: allowed.",
  denied: "Answered elsewhere while you were quiet: declined.",
  answered: "Answered elsewhere while you were quiet.",
  expired: "It ran out of time while you were quiet; nothing was allowed.",
  gone: "It is no longer waiting.",
};

/** A request's state from the host's record (`status`/`decision`), or "gone" when the host no longer lists it. */
export function requestStateOf(r: Pick<ApprovalRequest, "status" | "decision" | "kind"> | undefined, stillPending: boolean): RequestState {
  if (stillPending) return "waiting";
  if (!r) return "gone";
  if (r.status === "pending") return "waiting";
  if (r.status === "expired") return "expired";
  if (r.kind === "question") return "answered";
  if (r.decision === "deny" || r.status === "denied") return "denied";
  if (r.status === "allowed") return "approved";
  return "answered";
}

/** Whether a held notice's action can still run at `now`, and if not, why. */
export function entryAction(e: Pick<QuietEntry, "action" | "onAction" | "actionUntil">, now: number): { live: true } | { live: false; why: string } | null {
  if (!e.action) return null;
  if (e.onAction && e.actionUntil != null && now < e.actionUntil) return { live: true };
  return { live: false, why: `${e.action} ran out.` };
}

export const hm = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
