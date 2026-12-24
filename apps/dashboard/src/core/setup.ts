// The Dashboard's setup steps (flow ONB-14, under "What do you want to do first?") and its pulse strip, as pure functions of
// what the Dashboard already reads (its own saved flags, the workspace context, the Agent's runs and whether it has a model,
// recent activity). No extra capability: nothing here asks the host for more.
import { isDone } from "./recent";
import type { ActivityRow, OpenArgs, RequestsResult } from "../client";
import type { Doc } from "./types";
import { runsNeedingYou } from "./needs";

/** Kept in `storage.kv` (per workspace). Dismissed hides the checklist for good. */
export const SETUP_DISMISSED_KEY = "dashboard.setupChecklist.dismissed";
/** What the Dashboard saw the person do that no host state shows: asked the agent, looked through the widgets. */
export const SETUP_PROGRESS_KEY = "dashboard.setupChecklist.progress";

export interface SetupFlags { dismissed: boolean; asked: boolean; explored: boolean; /** The goals started from the first card (sdk/types/startGoals.ts), oldest first. */ goals: string[] }
export type SetupProgress = "asked" | "explored";

export function readSetup(dismissed: unknown, progress: unknown): SetupFlags {
  const p = progress && typeof progress === "object" ? (progress as Record<string, unknown>) : {};
  const goals = Array.isArray(p.goals) ? [...new Set(p.goals.filter((g): g is string => typeof g === "string"))].slice(0, 20) : [];
  return { dismissed: dismissed === true, asked: p.asked === true, explored: p.explored === true, goals };
}
/** What is kept of it (`SETUP_PROGRESS_KEY`). */
export const savedSetup = (f: SetupFlags) => ({ asked: f.asked, explored: f.explored, ...(f.goals.length ? { goals: f.goals } : {}) });

export type SetupStepId = "recovery" | "model" | "engine" | "team" | "agent";
/**
 * One setup step. `known: false`: the Dashboard cannot read whether it is done (the host keeps that for the shell only), so it
 * is a link to its place in Settings and never an unticked box. `open` is the page it opens; a step without one acts here.
 */
export interface SetupStep { id: SetupStepId; title: string; detail: string; done: boolean; known: boolean; actionLabel: string; open?: OpenArgs }

export interface SetupInput {
  flags: SetupFlags;
  /** The workspace belongs to an organisation (the SDK's context names an account or org). */
  inOrg: boolean;
  /** Whether the Agent has a model (`agent.ready.v1`); null when it could not say. */
  model?: boolean | null;
  /** `agent.runs.list.v1`'s runs, when the Agent is there. */
  runs?: unknown[] | null;
  activity?: ActivityRow[] | null;
}

const settings = (section: string, row?: string, more?: Record<string, unknown>): OpenArgs => ({ app: "core", view: "settings", params: { section, ...(row ? { row } : {}), ...more } });

/** The agent was tried: the person asked from here, or the Agent has a run, or something the agent did shows in activity. */
export const agentTried = (i: Pick<SetupInput, "flags" | "runs" | "activity">): boolean =>
  i.flags.asked || (Array.isArray(i.runs) && i.runs.length > 0) || !!i.activity?.some((a) => a.actorKind === "agent");

/** The setup steps: first what the Dashboard can see is done or not, then the links to what it cannot. */
export function setupSteps(i: SetupInput): SetupStep[] {
  const steps: SetupStep[] = [
    { id: "model", title: "Connect a model", detail: "So the agent can answer questions and do things for you.", done: i.model === true, known: typeof i.model === "boolean", actionLabel: typeof i.model === "boolean" ? "Connect" : "Open", open: settings("models", "providers", { connect: "found" }) },
    { id: "agent", title: "Ask the agent something", detail: "It can work with your notes, tabs and files.", done: agentTried(i), known: true, actionLabel: "Ask" },
    { id: "recovery", title: "Save your recovery key", detail: "So you can always get back to what Mini keeps locked.", done: false, known: false, actionLabel: "Open", open: settings("privacy", "recovery-key") },
    i.inOrg
      ? { id: "team", title: "Your team", detail: "This workspace belongs to a team. See your account and who runs it.", done: false, known: false, actionLabel: "Open", open: settings("accounts", "account-status") }
      : { id: "team", title: "Work with your team", detail: "So you can share boards, notes and apps. Join a team or start one.", done: false, known: false, actionLabel: "Open", open: settings("accounts", "connect-portal") },
    { id: "engine", title: "Choose how websites open", detail: "The built-in way suits most people. Another can help when a site does not work.", done: false, known: false, actionLabel: "Open", open: settings("engine", "default-engine") },
  ];
  return [...steps.filter((s) => s.known), ...steps.filter((s) => !s.known)];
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
    const today = act.filter((a) => isDone(a) && a.at >= midnight.getTime()); // not what apps read and do by themselves
    const n = today.length;
    const agents = today.filter((a) => a.actorKind === "agent" || a.actorKind === "external").length;
    const failed = today.filter((a) => a.result === "denied" || a.result === "error").length;
    out.push({
      id: "activity", label: "Activity", value: n, status: failed ? "warn" : agents ? "agent" : "neutral",
      parts: n ? [...parts([["You", n - agents], ["Agents", agents]], n, true), ...parts([["Denied or failed", failed]], n)] : [],
      note: act.length >= ACTIVITY_CAP ? `Since midnight, from the latest ${ACTIVITY_CAP} events.` : "Since midnight.",
    });
  } else {
    out.push({ id: "activity", label: "Activity", value: null, status: "neutral", parts: [], note: pulse ? "Activity is not available." : "Loading activity…" });
  }
  return out;
}
