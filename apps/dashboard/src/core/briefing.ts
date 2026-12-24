// The "Today" briefing: what is waiting, running and coming up, read from Requests and the other apps' own widgets.
// Pure: the store gathers the sources (`BriefingInput`), this file turns them into seven lines a person can scan.
// An app that is not installed, is hidden for the audience, or failed to answer becomes a quiet line, never an error card.
import type { RequestsResult } from "../client";
import { clip, timeOfDay } from "./format";
import type { OpenTarget, Tint, WidgetData, WidgetItem } from "./types";

/** One other app's widget, as far as the store could read it. */
export interface AppSource {
  /** False when the app (or that widget of it) is not installed in this workspace. */
  installed: boolean;
  data?: WidgetData;
  error?: string;
  /** The widget's declared privacy, for the audience check the view makes. */
  privacy?: string;
  /** Set by the view when the audience (Presenting, lock screen) may not see this widget in full. */
  hidden?: boolean;
}

export interface BriefingRun { id: string; title?: string; status: string; conversationId?: string; startedAt?: number }

export interface BriefingInput {
  /** Null when the requests could not be asked for at all. */
  requests: RequestsResult | null;
  /** Null when the Agent is not installed (its runs action did not answer). */
  runs: BriefingRun[] | null;
  /** The Agent is installed but its runs could not be read. */
  runsError?: string;
  bots: AppSource; focus: AppSource; due: AppSource; recipes: AppSource; meetings: AppSource;
  /** The store's clock when the sources were read; defaults to Date.now(). */
  now?: number;
  /** UI lifetime of the existing Due soon read; never part of a widget, route or saved layout. */
  boardScope?: string;
}

export type SectionId = "meetings" | "requests" | "runs" | "bots" | "focus" | "due" | "recipes";
export type SectionState = "attention" | "ok" | "idle" | "missing" | "hidden" | "error";

export interface BriefItem { id: string; title: string; badge?: string; tint?: Tint; open?: OpenTarget }
export interface BriefSection {
  id: SectionId; label: string; icon: string; state: SectionState;
  /** How many things in this line want the person (0 when it is only informative). */
  attention: number;
  headline: string; badge: string;
  items: BriefItem[];
  open?: OpenTarget;
}
export interface Briefing { sections: BriefSection[]; attention: number; headline: string }

export const AGENT_APP = "dev.mini.agent";
export const FOCUS_APP = "dev.mini.focus";
export const TEAMBOARD_APP = "dev.mini.teamboard";
export const RECIPES_APP = "dev.mini.recipes";
export const SCHEDULE_APP = "dev.mini.schedule";

/** The app widgets the briefing reads, and the input each is asked with. */
export const BRIEFING_SOURCES: Record<"bots" | "focus" | "due" | "recipes" | "meetings", { app: string; widget: string; input?: Record<string, unknown> }> = {
  bots: { app: AGENT_APP, widget: "bots", input: { limit: 20 } },
  focus: { app: FOCUS_APP, widget: "active" },
  due: { app: TEAMBOARD_APP, widget: "due-soon", input: { days: 7, limit: 20 } },
  recipes: { app: RECIPES_APP, widget: "next-routines", input: { limit: 20 } },
  meetings: { app: SCHEDULE_APP, widget: "next" },
};

const MAX_ITEMS = 3;
const LIBRARY: OpenTarget = { app: "core", view: "library" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listOf = (d: WidgetData | undefined): WidgetItem[] => (d && Array.isArray(d.items) ? d.items.filter((i) => i && typeof i.title === "string") : []);
/** How many there are and the word for it, as the app's own card says them: the rows are only the first of them. */
const saidBy = (d: WidgetData | undefined): { n: number; words: string } | null => (typeof d?.value === "number" && d.subtitle ? { n: d.value, words: d.subtitle } : null);
const needLook = (words: string | undefined): boolean => /^needs? a look$/.test(words ?? "");
const alerting = (i: WidgetItem) => i.tint === "danger" || i.tint === "warn";
const brief = (items: WidgetItem[]): BriefItem[] =>
  items.slice(0, MAX_ITEMS).map((i, n) => ({ id: i.id ?? String(n), title: i.title, ...(i.badge ? { badge: i.badge } : {}), ...(i.tint ? { tint: i.tint } : {}), ...(i.open ? { open: i.open } : {}) }));

type Base = Pick<BriefSection, "id" | "label" | "icon" | "open">;
const line = (base: Base, state: SectionState, headline: string, badge: string, attention = 0, items: BriefItem[] = []): BriefSection => ({ ...base, state, attention, headline, badge, items });

/** The lines every app source shares: not installed, hidden for the audience, failed, or nothing sent. Null when there is data to read. */
function unavailable(base: Base, appName: string, s: AppSource | undefined): BriefSection | null {
  if (!s || !s.installed) return line({ ...base, open: LIBRARY }, "missing", `${appName} is not installed`, "Not installed");
  if (s.hidden) return line(base, "hidden", "Hidden while someone else may be looking", "Hidden");
  if (s.error) return line(base, "error", s.error, "Unavailable");
  if (!s.data) return line(base, "idle", "Nothing to show yet", "Idle");
  return null;
}

function requestsLine(r: RequestsResult | null): BriefSection {
  const base: Base = { id: "requests", label: "Requests", icon: "bell", open: { app: "core", view: "requests" } };
  if (!r || !r.ok) return line(base, "idle", !r || r.reason === "forbidden" ? "Open Requests to see what is waiting" : r.message, "Open");
  const n = r.requests.length;
  if (!n) return line(base, "ok", "Nothing is waiting for your decision", "Clear");
  const high = r.requests.filter((q) => q.risk === "high").length;
  // A request is only ever opened here, never decided: the decision is made in Requests (or Needs you, when the policy allows).
  const items = [...r.requests].sort((a, b) => rank(b.risk) - rank(a.risk) || b.createdAt - a.createdAt).slice(0, MAX_ITEMS)
    .map((q): BriefItem => ({ id: q.id, title: q.summary, ...(q.risk !== "low" ? { badge: `${q.risk.charAt(0).toUpperCase()}${q.risk.slice(1)} risk`, tint: q.risk === "high" ? "danger" : "warn" } : {}), open: { app: "core", view: "requests", params: { request: q.id } } }));
  return line(base, "attention", `${plural(n, "request")} waiting for your decision${high ? ` · ${high} high risk` : ""}`, `${n} waiting`, n, items);
}
const rank = (risk: string) => (risk === "high" ? 2 : risk === "medium" ? 1 : 0);

function runsLine(runs: BriefingRun[] | null, error?: string): BriefSection {
  const base: Base = { id: "runs", label: "Agent runs", icon: "agent", open: { app: AGENT_APP, view: "main" } };
  if (!runs) return line({ ...base, open: LIBRARY }, "missing", "Agent is not installed", "Not installed");
  if (error) return line(base, "error", error, "Unavailable");
  const valid = runs.filter((r) => r && typeof r.id === "string" && typeof r.status === "string");
  const waiting = valid.filter((r) => r.status === "waiting"), running = valid.filter((r) => r.status === "running");
  if (!waiting.length && !running.length) return line(base, "idle", "No runs are active", "Idle");
  const items = [...waiting, ...running].slice(0, MAX_ITEMS).map((r): BriefItem => ({
    id: r.id, title: r.title || "Agent run", badge: r.status === "waiting" ? "Waiting for you" : "Running", tint: r.status === "waiting" ? "warn" : "agent",
    open: { app: AGENT_APP, view: "run", params: { runId: r.id } },
  }));
  const headline = [waiting.length ? `${waiting.length} waiting for you` : "", running.length ? `${running.length} running` : ""].filter(Boolean).join(" · ");
  return waiting.length ? line(base, "attention", headline, `${waiting.length} waiting`, waiting.length, items) : line(base, "ok", headline, `${running.length} running`, 0, items);
}

function botsLine(s: AppSource): BriefSection {
  const base: Base = { id: "bots", label: "Bots", icon: "cpu", open: { app: AGENT_APP, view: "main" } };
  const off = unavailable(base, "Agent", s); if (off) return off;
  const all = listOf(s.data);
  if (!all.length) return line(base, "idle", s.data?.empty?.text ?? "No bots yet", "No bots");
  const alerts = all.filter(alerting), said = saidBy(s.data), n = said && needLook(said.words) ? said.n : alerts.length;
  const words = said && `${said.n} ${said.words}`, headline = words ?? s.data?.footer?.text ?? plural(all.length, "bot");
  return n ? line(base, "attention", headline, plural(n, "alert"), n, brief(alerts)) : line(base, "ok", headline, words ?? plural(all.length, "bot"), 0, []);
}

function focusLine(s: AppSource): BriefSection {
  const base: Base = { id: "focus", label: "Focus", icon: "clock", open: { app: FOCUS_APP, view: "main" } };
  const off = unavailable(base, "Focus", s); if (off) return off;
  const text = (s.data?.markdown ?? "").replace(/^\s*Focus\s*·\s*/i, "").trim();
  if (!text || /^idle$/i.test(text)) return line(base, "idle", "No focus session is running", "Idle");
  return line(base, "ok", `Session in progress · ${text}`, "In focus");
}

function dueLine(s: AppSource): BriefSection {
  const base: Base = { id: "due", label: "Due soon", icon: "kanban", open: { app: TEAMBOARD_APP, view: "main" } };
  const off = unavailable(base, "Board", s); if (off) return off;
  const all = listOf(s.data);
  if (!all.length) return line(base, "idle", s.data?.empty?.text ?? "Nothing is due soon", "Clear");
  const said = saidBy(s.data), n = said?.n ?? all.length, overdue = said ? Number(/(\d+) overdue$/.exec(said.words)?.[1] ?? 0) : all.filter((i) => i.tint === "danger").length;
  return line(base, overdue ? "attention" : "ok", s.data?.footer?.text ?? `${plural(n, "task")} due soon`, overdue ? `${overdue} overdue` : `${n} due`, overdue, brief(all));
}

function recipesLine(s: AppSource): BriefSection {
  const base: Base = { id: "recipes", label: "Next routines", icon: "play", open: { app: RECIPES_APP, view: "main", params: { tab: "routines" } } };
  const off = unavailable(base, "Recipes", s); if (off) return off;
  const all = listOf(s.data);
  if (!all.length) return line(base, "idle", s.data?.empty?.text ?? "No routines are scheduled", "None");
  const failed = all.filter((i) => i.tint === "danger").length, said = saidBy(s.data);
  // What needs a look stands before what runs next, and what is paused after it.
  const next = all.find((i) => typeof i.time === "number") ?? all.find((i) => !alerting(i) && !/^Paused\b/.test(i.subtitle ?? ""));
  if (said?.n === 0) return line(base, "idle", "All routines are paused", "Paused");
  const headline = next ? `Next: ${next.title}${next.badge ? ` · ${next.badge}` : ""}` : "", on = !said ? `${all.length} scheduled` : needLook(said.words) ? `${said.n} ${said.words}` : `${said.n} scheduled`;
  // On a day when some ran by themselves the widget's foot says how many (Recipes' away.ts); otherwise it only opens Recipes.
  const foot = s.data?.footer?.text ?? "", ran = / today$/.test(foot) ? ` · ${foot}` : "";
  return line(base, failed ? "attention" : "ok", failed ? [headline, `${plural(failed, "routine")} failed last time`].filter(Boolean).join(" · ") : `${headline || on}${ran}`, failed ? `${failed} failed` : on, failed, brief(all));
}

/** Schedule's widget refreshes about every minute; data older than this (a stale or paused host) is no longer safe to read as Now or Next. */
const MEETINGS_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Schedule's widget only sends events that have not ended when it was built, so a row that has started is running, even if it began on an
 * earlier day. That holds only while the data is fresh: old data is not read against today's clock.
 */
function meetingsLine(s: AppSource, now: number): BriefSection {
  const base: Base = { id: "meetings", label: "Meetings", icon: "cal", open: { app: SCHEDULE_APP, view: "main" } };
  const off = unavailable(base, "Schedule", s); if (off) return off;
  const built = s.data?.updatedAt;
  if (typeof built === "number" && Number.isFinite(built) && now - built > MEETINGS_MAX_AGE_MS) return line(base, "idle", "Schedule has not refreshed lately", "Idle");
  const today = new Date(now).toDateString();
  const kept = listOf(s.data)
    .flatMap((i) => (typeof i.time === "number" && Number.isFinite(i.time) ? [{ item: i, time: i.time }] : []))
    .sort((a, b) => a.time - b.time)
    .filter((e) => e.time <= now || new Date(e.time).toDateString() === today);
  if (!kept.length) return line(base, "idle", "No meetings today", "None");
  const first = kept[0];
  const headline = first.time <= now ? `Now: ${clip(first.item.title, 60)}` : `Next: ${clip(first.item.title, 60)}, ${timeOfDay(first.time)}`;
  return line(base, "ok", headline, "Today", 0, brief(kept.map((e) => ({ ...e.item, badge: timeOfDay(e.time) }))));
}

/** The briefing, always the same seven lines in the same order, so the card never jumps around. */
export function buildBriefing(input: Partial<BriefingInput> | null | undefined): Briefing {
  const none: AppSource = { installed: false };
  const i = input ?? {};
  const sections = [
    meetingsLine(i.meetings ?? none, i.now ?? Date.now()),
    requestsLine(i.requests ?? null),
    runsLine(Array.isArray(i.runs) ? i.runs : null, i.runsError),
    botsLine(i.bots ?? none), focusLine(i.focus ?? none), dueLine(i.due ?? none), recipesLine(i.recipes ?? none),
  ];
  const attention = sections.reduce((n, s) => n + s.attention, 0);
  const hasError = sections.some((s) => s.state === "error");
  const headline = attention ? `${plural(attention, "thing")} ${attention === 1 ? "needs" : "need"} you`
    : hasError ? "Couldn’t check everything" : "You're all caught up";
  return { sections, attention, headline };
}
