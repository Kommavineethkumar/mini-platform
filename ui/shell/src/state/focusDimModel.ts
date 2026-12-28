// Focus dims the world (labs.focusdim; apps.html#focus-dim, CRITIQUE: it owns the notification hold and Quiet focus is its "one
// pane lit" setting). A focus block lowers the light on every pane but the one you chose, holds Mini's notices until the block
// ends and then hands them back as one digest. Two kinds of thing are never held silently: a mention of you and an approval or
// question waiting for you. They pass through as a soft dot on the band chip, never a banner, and wait in the digest with one
// press to open each. Nothing held is ever answered, approved or declined for you, and nothing tells anyone you are focusing.
// Pure: state/focusDim.ts wires this to the store, the inbox and the Focus app. The deciding rules for notices and requests are
// Quiet hour's (quietHourModel.ts), reused here so the two holds agree.
import type { ApprovalRequest } from "@mini/types";
import type { InboxNote } from "./inboxLogic";
import type { ViewItem } from "./layout";
import { minutesText, noticeVerdict, requestStateOf, type RequestState } from "./quietHourModel";
import { summaryShown } from "./summaryShown";

export { minutesText, hm, requestFrom } from "./quietHourModel";

// ------------------------------------------------------------------ the dial

/** How dark the other panes go, in percent of a black scrim. The hub's one dial: 20 to 90, 62 by default. */
export const SCRIM_MIN = 20;
export const SCRIM_MAX = 90;
export const SCRIM_DEFAULT = 62;

/** A scrim strength from anything (a slider, saved prefs): whole percent within the dial, the default when unreadable. */
export function clampScrim(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return SCRIM_DEFAULT;
  return Math.min(SCRIM_MAX, Math.max(SCRIM_MIN, Math.round(n)));
}

/** The lengths the start sheet offers (the Focus app's own presets start blocks there instead). */
export const FOCUS_LENGTHS: readonly number[] = [25, 50, 90];
export const FOCUS_DEFAULT_MINUTES = 25;

/** What the person chose last time, kept on this device. `followFocusApp`: a block started in the Focus app dims the world too. */
export interface FocusPrefs { scrim: number; onePaneLit: boolean; minutes: number; followFocusApp: boolean }
export const DEFAULT_PREFS: FocusPrefs = { scrim: SCRIM_DEFAULT, onePaneLit: false, minutes: FOCUS_DEFAULT_MINUTES, followFocusApp: true };

export function parsePrefs(raw: unknown): FocusPrefs {
  let v: unknown = raw;
  if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { v = null; } }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ...DEFAULT_PREFS };
  const o = v as Record<string, unknown>;
  const minutes = typeof o.minutes === "number" && FOCUS_LENGTHS.includes(o.minutes) ? o.minutes : DEFAULT_PREFS.minutes;
  return {
    scrim: o.scrim === undefined ? DEFAULT_PREFS.scrim : clampScrim(o.scrim),
    onePaneLit: o.onePaneLit === true,
    minutes,
    followFocusApp: o.followFocusApp !== false,
  };
}

// ------------------------------------------------------------------ the lit pane

/** The pane to keep lit when a block starts: the one asked for if it is open, else the focused pane. When the Focus app itself
 *  has focus (its Start was just pressed), the light goes to the pane beside it: lighting the timer would dim the work. */
export function pickLit(items: readonly Pick<ViewItem, "id" | "appId" | "slot">[], want: string | null | undefined, focusedId: string | null | undefined, avoidApp?: string): string | null {
  const panes = items.filter((i) => i.slot === "pane" || i.slot === "dock");
  if (want && panes.some((i) => i.id === want)) return want;
  const f = panes.find((i) => i.id === focusedId);
  if (f && (!avoidApp || f.appId !== avoidApp)) return f.id;
  const other = panes.find((i) => !avoidApp || i.appId !== avoidApp);
  return other?.id ?? f?.id ?? panes[0]?.id ?? null;
}

/** Every pane that goes dim: all of them but the lit one. A lit pane that has closed dims nothing, so the screen never goes all
 *  dark while you look for it. */
export function dimmedIds(items: readonly Pick<ViewItem, "id">[], lit: string | null): Set<string> {
  if (!lit || !items.some((i) => i.id === lit)) return new Set();
  return new Set(items.filter((i) => i.id !== lit).map((i) => i.id));
}

// ------------------------------------------------------------------ the run

/** Why a block ended. */
export type FocusEnd = "time" | "you" | "focus-app" | "lab-off";

export interface FocusRun {
  startedAt: number;
  /** When it ends; null while the Focus app has its timer paused (the light stays down, the clock waits). */
  endsAt: number | null;
  minutes: number;
  /** The pane kept lit, and its name as it was when the block began. */
  lit: string | null;
  litName: string;
  scrim: number;
  onePaneLit: boolean;
  /** Started from the Focus app's timer (it follows that timer), or from Mini itself. */
  from: "shell" | "focus-app";
  /** Requests and inbox rows already there when the block began: not counted, you had already been told. */
  before: string[];
}

/** What the block took in. `held`: kept back silently for the digest. `dot`: passed through as a soft dot (a mention of you, or
 *  an approval or question waiting for you). `through`: a notice that answered your own click, shown as usual. */
export type FocusOutcome = "held" | "dot" | "through";
export type FocusKind = "notice" | "missed" | "request" | "mention" | "approval" | "inbox";

export interface FocusEntry {
  id: string;
  kind: FocusKind;
  outcome: FocusOutcome;
  from: string;
  text: string;
  at: number;
  why?: string;
  private?: boolean;
  icon?: string;
  /** A local approval request (opens its review). */
  requestId?: string;
  /** An inbox row (opens what it is about). */
  inboxKey?: string;
  /** The app or pane that raised a notice (the digest offers Open). */
  source?: { app: string; item?: string; workspace?: string };
  action?: string;
  onAction?: () => void;
  actionUntil?: number;
}

/** The digest keeps at most this many entries, oldest out first; it says how many it dropped. */
export const FOCUS_MAX = 200;

export function addFocusEntry(list: readonly FocusEntry[], e: FocusEntry, dropped: number): { list: FocusEntry[]; dropped: number } {
  if (list.some((x) => x.id === e.id)) return { list: [...list], dropped };
  const next = [...list, e];
  const over = Math.max(0, next.length - FOCUS_MAX);
  return { list: over ? next.slice(over) : next, dropped: dropped + over };
}

/** A notice raised during the block: held for the digest, unless it answers something you had just done (Quiet hour's rule). */
export function focusNoticeVerdict(lastInputAt: number | null, now: number): { outcome: FocusOutcome; why?: string } {
  const v = noticeVerdict(lastInputAt, now);
  return v.outcome === "through" ? { outcome: "through", ...(v.why ? { why: v.why } : {}) } : { outcome: "held" };
}

/** A request arriving during the block waits for your answer, so it is never silent: a soft dot, never a toast or the island's
 *  banner, and never answered. A question is said as one. */
export function requestEntry(r: Pick<ApprovalRequest, "id" | "summary" | "kind">, from: string, at: number): FocusEntry {
  return { id: `r${r.id}`, kind: "request", outcome: "dot", from, text: summaryShown(r), at, requestId: r.id, private: true, icon: "agent", why: r.kind === "question" ? "A question waiting for your answer." : "An approval waiting for you." };
}

/** How an inbox row passes a block: a mention of you, or an approval waiting for you, is a soft dot; anything else (an
 *  assignment, a bot's progress) waits silently for the digest. */
export function inboxOutcome(n: Pick<InboxNote, "kind">): { kind: FocusKind; outcome: FocusOutcome; why?: string } {
  if (n.kind === "task" || n.kind === "message") return { kind: "mention", outcome: "dot", why: "It mentions you." };
  if (n.kind === "app_review" || n.kind === "app_offer") return { kind: "approval", outcome: "dot", why: "It waits for your answer." };
  if (n.kind === "review_requested" || n.kind === "assigned_plan_revision_ready") return { kind: "approval", outcome: "dot", why: "It waits for your review." };
  return { kind: "inbox", outcome: "held" };
}

/** The soft dot's count: things that pass through for you. */
export const dotCount = (log: readonly FocusEntry[]): number => log.filter((e) => e.outcome === "dot").length;
export const heldCount = (log: readonly FocusEntry[]): number => log.filter((e) => e.outcome === "held").length;

// ------------------------------------------------------------------ the Focus app's timer

export const FOCUS_APP = "dev.mini.focus";

/** What the Focus app's island line says about its timer: running with whole minutes left ("Focus · 25m left"), paused, or
 *  nothing it can read. The Focus worker writes these lines (apps/focus/src/worker.ts). */
export function focusAppTimer(text: string | undefined): { state: "running"; minutes: number } | { state: "paused" } | null {
  const t = (text ?? "").trim();
  if (/^Focus\s*·\s*paused$/i.test(t)) return { state: "paused" };
  const m = /^Focus\s*·\s*(\d{1,3})m left$/i.exec(t);
  if (!m) return null;
  const minutes = Number(m[1]);
  return minutes >= 1 && minutes <= 180 ? { state: "running", minutes } : null;
}

// ------------------------------------------------------------------ the digest

export interface FocusDigest {
  startedAt: number;
  endedAt: number;
  plannedEnd: number | null;
  endedBy: FocusEnd;
  litName: string;
  entries: FocusEntry[];
  dropped: number;
  /** What became of each request by the time the block ended (never answered by Mini). */
  requestState: Record<string, RequestState>;
  /** The Focus app's timer could not be finished along with an early end (it says so rather than hide it). */
  focusAppNote?: string;
}

export { requestStateOf, type RequestState };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const FOCUS_END_TEXT: Record<FocusEnd, string> = {
  time: "The block ran its full length.",
  you: "You ended the block early.",
  "focus-app": "The block ended with the Focus app's timer.",
  "lab-off": "The block ended because Labs › Focus dims the world was turned off.",
};

/** The digest's first sentence. */
export function digestHeadline(d: Pick<FocusDigest, "startedAt" | "endedAt" | "entries" | "requestState">): string {
  const lead = `${minutesText(d.endedAt - d.startedAt)} focused.`;
  const dots = d.entries.filter((e) => e.outcome === "dot");
  const held = heldCount(d.entries);
  if (!dots.length && !held) return `${lead} Nothing waited, so nothing was held.`;
  const parts: string[] = [];
  if (dots.length) parts.push(`${plural(dots.length, "thing")} waited for you`);
  if (held) parts.push(`${plural(held, "notice")} ${held === 1 ? "was" : "were"} held`);
  let s = `${lead} ${parts.join(", and ")}.`;
  const waiting = dots.filter((e) => e.requestId && d.requestState[e.requestId] === "waiting").length;
  if (waiting) s += ` ${waiting === 1 ? "1 request is" : `${waiting} requests are`} still waiting for your answer; nothing was answered for you.`;
  return s;
}

export const FOCUS_REQUEST_TEXT: Record<RequestState, string> = {
  waiting: "Still waiting for your answer. Nothing was answered for you.",
  approved: "Answered elsewhere during the block: allowed.",
  denied: "Answered elsewhere during the block: declined.",
  answered: "Answered elsewhere during the block.",
  expired: "It ran out of time during the block; nothing was allowed.",
  gone: "It is no longer waiting.",
};

/** Whether a held notice's action can still run at `now`, and if not, why. */
export function focusEntryAction(e: Pick<FocusEntry, "action" | "onAction" | "actionUntil">, now: number): { live: true } | { live: false; why: string } | null {
  if (!e.action) return null;
  if (e.onAction && e.actionUntil != null && now < e.actionUntil) return { live: true };
  return { live: false, why: `${e.action} ran out during the block.` };
}

/** The chip's words: when it ends (or that the Focus app's timer is paused) and what it has held so far. */
export function chipText(run: Pick<FocusRun, "endsAt">, held: number, at: (t: number) => string): string {
  return `Focus · ${run.endsAt == null ? "paused" : at(run.endsAt)}${held ? ` · ${held} held` : ""}`;
}

/** The chip's accessible name: what pressing does, then the soft dot in words. */
export function chipLabel(held: number, dots: number): string {
  let s = `End focus block now. ${plural(held, "notice")} held so far.`;
  if (dots) s += ` ${dots === 1 ? "1 thing is" : `${dots} things are`} waiting for you.`;
  return s;
}
