// The Dashboard's first-run checklist (flow ONB-14) and its pulse strip, as pure functions of what the Dashboard already
// reads (its own saved flags, the workspace context, the Agent's runs, recent activity). No extra capability: nothing here
// asks the host for more.
import type { ActivityRow, OpenArgs, RequestsResult } from "../client";
import type { Doc } from "./types";
import { runsNeedingYou } from "./needs";

/** Kept in `storage.kv` (per workspace). Dismissed hides the checklist for good. */
export const SETUP_DISMISSED_KEY = "dashboard.setupChecklist.dismissed";
/** What the Dashboard saw the person do that no host state shows: asked the agent, looked through the widgets. */
export const SETUP_PROGRESS_KEY = "dashboard.setupChecklist.progress";

export interface SetupFlags { dismissed: boolean; asked: boolean; explored: boolean }
export type SetupProgress = "asked" | "explored";

export function readSetup(dismissed: unknown, progress: unknown): SetupFlags {
  const p = progress && typeof progress === "object" ? (progress as Record<string, unknown>) : {};
  return { dismissed: dismissed === true, asked: p.asked === true, explored: p.explored === true };
}

export type SetupStepId = "recovery" | "model" | "engine" | "team" | "agent";
/**
 * One step of the checklist. `known: false`: the Dashboard cannot read whether it is done (the host keeps that state for
 * the shell only), so the step never ticks here and its detail says where to look. `open` is the Settings page it opens;
 * a step without one acts in the Dashboard itself.
 */
export interface SetupStep { id: SetupStepId; title: string; detail: string; done: boolean; known: boolean; actionLabel: string; open?: OpenArgs }

export interface SetupInput {
  flags: SetupFlags;
  /** The workspace belongs to an organisation (the SDK's context names an account or org). */
  inOrg: boolean;
  /** `agent.runs.list.v1`'s runs, when the Agent is there. */
  runs?: unknown[] | null;
  activity?: ActivityRow[] | null;
}

const settings = (section: string, row?: string): OpenArgs => ({ app: "core", view: "settings", params: { section, ...(row ? { row } : {}) } });

/** The agent was tried: the person asked from here, or the Agent has a run, or something the agent did shows in activity. */
export const agentTried = (i: Pick<SetupInput, "flags" | "runs" | "activity">): boolean =>
  i.flags.asked || (Array.isArray(i.runs) && i.runs.length > 0) || !!i.activity?.some((a) => a.actorKind === "agent");

/** The five first-run steps, in the order setup's own Done screen names them: recovery key, model, engine, team, agent. */
export function setupSteps(i: SetupInput): SetupStep[] {
  return [
    { id: "recovery", title: "Save your recovery key", detail: "The only way back into sealed items. Settings, Privacy and data shows whether it is saved.", done: false, known: false, actionLabel: "Open", open: settings("privacy", "recovery-key") },
    { id: "model", title: "Connect a model", detail: "Choose what the agent thinks with. Settings, Models shows what is connected.", done: false, known: false, actionLabel: "Open", open: settings("models", "providers") },
    { id: "engine", title: "Choose how Mini shows websites", detail: "Built-in suits most people. Settings, Browser engine shows the one in use.", done: false, known: false, actionLabel: "Open", open: settings("engine", "default-engine") },
    i.inOrg
      ? { id: "team", title: "Invite your team", detail: "This workspace belongs to a team.", done: true, known: true, actionLabel: "Open", open: settings("accounts", "account-status") }
      : { id: "team", title: "Invite your team", detail: "Join a team portal or start one in Settings, Accounts.", done: false, known: true, actionLabel: "Open", open: settings("accounts", "connect-portal") },
    { id: "agent", title: "Try the agent", detail: "Type a question in the box on your dashboard, or open the Agent.", done: agentTried(i), known: true, actionLabel: "Ask" },
  ];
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
