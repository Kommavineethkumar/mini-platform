// The Dashboard's first-run checklist and its pulse strip, as pure functions of what the Dashboard already reads
// (the layout, Needs you's requests, recent activity). No extra capability: nothing here asks the host for more.
import type { ActivityRow, RequestsResult } from "../client";
import type { Doc } from "./types";
import { runsNeedingYou } from "./needs";

/** Kept in `storage.kv` (per workspace). Dismissed hides the checklist for good. */
export const SETUP_DISMISSED_KEY = "dashboard.setupChecklist.dismissed";
/** Steps the layout cannot show by itself: the person asked the agent, or looked through the widgets. */
export const SETUP_PROGRESS_KEY = "dashboard.setupChecklist.progress";

export interface SetupFlags { dismissed: boolean; asked: boolean; explored: boolean }
export type SetupProgress = "asked" | "explored";

export function readSetup(dismissed: unknown, progress: unknown): SetupFlags {
  const p = progress && typeof progress === "object" ? (progress as Record<string, unknown>) : {};
  return { dismissed: dismissed === true, asked: p.asked === true, explored: p.explored === true };
}

export type SetupStepId = "ask" | "widgets" | "customize" | "requests";
export interface SetupStep { id: SetupStepId; title: string; detail: string; done: boolean; actionLabel: string }

export interface SetupInput { flags: SetupFlags; doc: Doc; fixed: boolean; requests: RequestsResult | null; /** Agent runs, so the step counts what the Needs you widget counts. */ runs?: unknown[] | null }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Three or four steps, each something the person can do here now. A fixed (org-set) layout drops the layout steps. */
export function setupSteps({ flags, doc, fixed, requests, runs }: SetupInput): SetupStep[] {
  const steps: SetupStep[] = [
    { id: "ask", title: "Ask the agent something", detail: "Type a question in the box on your dashboard, or open the Agent.", done: flags.asked, actionLabel: "Ask" },
  ];
  if (!fixed) {
    steps.push(
      { id: "widgets", title: "Add a widget from your apps", detail: "Apps put live numbers and lists on your dashboard.", done: flags.explored || doc.items.some((i) => i.ref.t !== "builtin"), actionLabel: "Browse widgets" },
      { id: "customize", title: "Make the layout yours", detail: "Move, resize or remove tiles to fit how you work.", done: doc.edited, actionLabel: "Customize" },
    );
  }
  // Only when Dashboard may read requests: a step the person could never tick would be noise.
  if (requests?.ok) {
    const n = requests.requests.length;
    const r = runsNeedingYou(runs).length;
    const parts = [n ? plural(n, "request") : "", r ? plural(r, "agent run") : ""].filter(Boolean).join(" and ");
    steps.push({ id: "requests", title: "Clear what needs you", detail: parts ? `${parts} waiting for you.` : "Nothing is waiting for your decision.", done: n + r === 0, actionLabel: "Review" });
  }
  return steps;
}

// ---------------------------------------------------------------- pulse

export interface PulseData { requests: RequestsResult | null; activity: ActivityRow[] | null; at: number; /** `agent.runs.list.v1`'s runs, when the Agent is there. */ runs?: unknown[] | null }
export interface PulsePart { label: string; value: number; share: number }
export interface PulseMetric { id: "needs" | "widgets" | "activity"; label: string; value: number | null; status: "ok" | "warn" | "danger" | "agent" | "neutral"; parts: PulsePart[]; note: string }

const parts = (rows: [string, number][], total: number, keepZero = false): PulsePart[] =>
  rows.filter(([, v]) => keepZero || v > 0).map(([label, value]) => ({ label, value, share: total > 0 ? value / total : 0 }));

const QUESTION_KINDS = new Set(["question", "ask", "ask_user", "input"]);
const ACTIVITY_CAP = 200;

export function pulseMetrics(doc: Doc, pulse: PulseData | null, now: number): PulseMetric[] {
  const out: PulseMetric[] = [];

  const req = pulse?.requests;
  if (req && req.ok) {
    const list = req.requests;
    const questions = list.filter((r) => QUESTION_KINDS.has(r.kind)).length;
    const high = list.filter((r) => r.risk === "high").length;
    // The same count as the Needs you widget: requests plus agent runs that need you (core/needs.ts).
    const runs = runsNeedingYou(pulse?.runs).length;
    const total = list.length + runs;
    out.push({
      id: "needs", label: "Needs you", value: total, status: high ? "danger" : total ? "warn" : "ok",
      parts: total ? parts([["Approvals", list.length - questions], ["Questions", questions], ["Agent runs", runs], ["High risk", high]], total) : [],
      note: total ? (runs && !list.length ? "Agent runs waiting for you." : "Requests and runs waiting for you.") : "Nothing is waiting for you.",
    });
  } else {
    out.push({ id: "needs", label: "Needs you", value: null, status: "neutral", parts: [], note: req && !req.ok ? req.message : "Loading requests…" });
  }

  const by = (t: string) => doc.items.filter((i) => i.ref.t === t).length;
  const total = doc.items.length;
  out.push({
    id: "widgets", label: "Widgets", value: total, status: "neutral",
    parts: parts([["From apps", by("app")], ["Built in", by("builtin")], ["Custom", by("custom")], ["Pinned actions", by("action")]], total),
    note: "Tiles on this dashboard.",
  });

  const act = pulse?.activity;
  if (act) {
    const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
    const today = act.filter((a) => a.at >= midnight.getTime());
    const n = today.length;
    const who = (k: string) => today.filter((a) => a.actorKind === k).length;
    const you = who("user"), agents = who("agent");
    const failed = today.filter((a) => a.result === "denied" || a.result === "error").length;
    out.push({
      id: "activity", label: "Activity", value: n, status: failed ? "warn" : agents ? "agent" : "neutral",
      parts: n ? [...parts([["You", you], ["Agents", agents], ["Apps", n - you - agents]], n, true), ...parts([["Denied or failed", failed]], n)] : [],
      note: act.length >= ACTIVITY_CAP ? `Since midnight, from the latest ${ACTIVITY_CAP} events.` : "Since midnight.",
    });
  } else {
    out.push({ id: "activity", label: "Activity", value: null, status: "neutral", parts: [], note: pulse ? "Activity is not available." : "Loading activity…" });
  }
  return out;
}
