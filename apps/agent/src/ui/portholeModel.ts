// Labs: Porthole (app setting `labsPorthole`, off by default; Settings › Labs). After a reference Vinny shared of an agent's
// background task shown in chat: one card per run with the plan as a checklist that fills in as steps finish, the step
// it is on, a small window onto the page or app it is acting in, a short status line, collapse, and a Stop that halts it.
// This file is the pure part: what the card says, read from the run the Agent already keeps. Nothing here acts: the card's
// Stop calls the same stop as the composer's, and the live picture only reads the run's own Browser tab (Porthole.tsx).
import type { Run, Step, TodoItem } from "../core/types";
import { imageFromOutput } from "./images";
import { stepName } from "./shadesModel";

/** Read like `labsShades`: only `true` turns it on. */
export const portholeOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.labsPorthole === true;

/** The card's state, as its dot and words show it. */
export type Phase = "working" | "waiting" | "paused" | "done" | "stopped" | "failed";

export function phaseOf(run: Run): Phase {
  switch (run.status) {
    case "done": return "done";
    case "stopped": return "stopped";
    case "error": case "interrupted": return "failed";
    case "waiting": return "waiting";
    default: return run.paused || run.takenOver || run.pause ? "paused" : (run.steps ?? []).some((s) => s.status === "waiting") ? "waiting" : "working";
  }
}

/** A run that is still going (its Stop means something). */
export const isLive = (p: Phase): boolean => p === "working" || p === "waiting" || p === "paused";

/** The dot beside the place: what a glance should take from it. */
export const PHASE_DOT: Record<Phase, { label: string; tone: "live" | "wait" | "still" | "bad" }> = {
  working: { label: "Live", tone: "live" },
  waiting: { label: "Waiting for you", tone: "wait" },
  paused: { label: "Paused", tone: "wait" },
  done: { label: "Done", tone: "still" },
  stopped: { label: "Stopped", tone: "still" },
  failed: { label: "Ended with an error", tone: "bad" },
};

/** One line of the checklist the card shows. */
export interface PlanLine { key: string; text: string; state: "done" | "now" | "next" | "blocked" | "stopped"; note?: string }

const TODO_STATE: Record<TodoItem["status"], PlanLine["state"]> = { done: "done", in_progress: "now", pending: "next", blocked: "blocked" };

function fallbackStepState(status: Step["status"], live: boolean): PlanLine["state"] {
  switch (status) {
    case "running":
    case "waiting": return live ? "now" : "next";
    case "denied":
    case "error": return "blocked";
    case "stopped": return "stopped";
    default: return "done";
  }
}

/**
 * The plan as the card lists it: the checklist the model keeps when it keeps one; otherwise the steps it has taken, the
 * newest few, so a run without a checklist still shows its path. An ended run has no step "now".
 */
export function planLines(run: Run, max = 6): { lines: PlanLine[]; fromSteps: boolean; hidden: number } {
  const live = isLive(phaseOf(run));
  const todo = run.todo ?? [];
  if (todo.length) {
    const lines = todo.map((t, i): PlanLine => {
      const state = TODO_STATE[t.status] ?? "next";
      return { key: t.id ?? `t${i}`, text: t.text, state: !live && state === "now" ? "next" : state, ...(t.status === "blocked" && t.blockedReason ? { note: t.blockedReason } : {}) };
    });
    return { lines, fromSteps: false, hidden: 0 };
  }
  const steps = (run.steps ?? []).filter((s) => s.kind !== "model");
  const shown = steps.slice(-max);
  const lines = shown.map((s): PlanLine => ({
    key: s.id,
    text: stepName(s),
    state: fallbackStepState(s.status, live),
    ...(s.status === "denied" ? { note: "Not allowed" } : s.status === "error" && s.error ? { note: s.error.slice(0, 120) } : {}),
  }));
  return { lines, fromSteps: true, hidden: steps.length - shown.length };
}

/** How far along the plan is: for the ring in the card's head. `total` 0 means there is no plan to count. */
export function progressOf(run: Run): { done: number; total: number } {
  const todo = run.todo ?? [];
  return { done: todo.filter((t) => t.status === "done").length, total: todo.length };
}

/** The step the card says it is on: the one running or waiting, else the checklist's current item. */
export function currentStep(run: Run): string | undefined {
  const steps = run.steps ?? [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s && s.kind !== "model" && (s.status === "running" || s.status === "waiting")) return stepName(s);
  }
  return run.todo?.find((t) => t.status === "in_progress")?.text;
}

/** The short status line under the card's title, in the run's own words where it has them. */
export function statusLine(run: Run): string {
  const p = phaseOf(run);
  const steps = run.steps ?? [];
  if (p === "done") {
    // A plain reply took no steps: "Done in 0 steps" reads like a fault.
    const n = steps.filter((s) => s.kind !== "model").length;
    return n === 0 ? "Done" : `Done in ${n} step${n === 1 ? "" : "s"}`;
  }
  if (p === "stopped") return "You stopped it";
  if (p === "failed") return run.error ? `Ended: ${run.error.replace(/\s+/g, " ").slice(0, 80)}` : "Ended with an error";
  if (run.takenOver) return "You have the tab; it waits until you hand it back";
  if (run.pause) return "Paused at its token budget";
  if (run.paused) return "Paused";
  const waiting = [...steps].reverse().find((s) => s.status === "waiting");
  if (waiting) return waiting.virtual === "ask" ? "Asking you something" : `Waiting for you to allow ${stepName(waiting).replace(/^./, (x) => x.toLowerCase())}`;
  const going = [...steps].reverse().find((s) => s.status === "running" && s.kind !== "model");
  if (going?.virtual === "delegate") {
    // Report actual activity and results, without counting waiting or finished children as at work.
    const kids = going.children ?? [];
    if (kids.length) {
      const count = (...statuses: Run["status"][]) => kids.filter((k) => statuses.includes(k.status)).length;
      const phases = [
        [count("running"), "working"],
        [count("waiting"), "waiting"],
        [count("done"), "returned"],
        [count("error"), "failed"],
        [count("stopped", "interrupted"), "stopped"],
      ] as const;
      const summary = phases.filter(([n]) => n > 0).map(([n, phase]) => `${n} ${phase}`).join(", ");
      return summary ? `Sub-agents: ${summary}` : "Sub-agent progress unavailable";
    }
    return "A sub-agent is working on it";
  }
  if (going) return verbFor(going);
  return "Thinking";
}

/** "Running a command", "Reading a page": what a tool step is doing, by the app it is in. */
export function verbFor(s: Pick<Step, "action" | "title">): string {
  const a = s.action ?? "";
  if (/^browser\.(navigate|tab\.new)/.test(a)) return "Opening a page";
  if (/^browser\.(read|snapshot|page\.compare)/.test(a)) return "Reading a page";
  if (/^browser\.(click|type|press|select|scroll|hover|fill)/.test(a)) return "Working the page";
  if (/^browser\.screenshot/.test(a)) return "Looking at the page";
  if (/^terminal\./.test(a)) return "Running a command";
  if (/^(files|fs|editor)\.(read|open|list|search)/.test(a)) return "Reading files";
  if (/^(files|fs|editor)\./.test(a)) return "Changing files";
  if (/^mail\./.test(a)) return "In Mail";
  if (/^web\.|search/.test(a)) return "Searching";
  return stepName(s);
}

/** Where the run is acting: the app, and for the Browser the site, read from its newest step that touched one. */
export interface Place { app: string; label: string; icon: string; url?: string; title?: string; stepId: string; tabId?: string }

const APP_ICON: Record<string, string> = { browser: "globe", terminal: "term", notes: "note", files: "folder", editor: "code", mail: "mail", schedule: "cal", canvas: "layers", reader: "reader", vault: "key", dashboard: "chart" };

const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
function asRecord(v: unknown): Record<string, unknown> | undefined {
  if (typeof v === "string" && v.trimStart().startsWith("{")) {
    try { return rec(JSON.parse(v)); } catch { return undefined; }
  }
  return rec(v);
}
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** The host of a web address, without "www.", or undefined when it is not one. */
export function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    return u.hostname.replace(/^www\./, "") || undefined;
  } catch { return undefined; }
}

const appName = (id: string): string => id.replace(/[-_]/g, " ").replace(/^./, (x) => x.toUpperCase());

export function placeOf(run: Run): Place | undefined {
  const steps = run.steps ?? [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s?.kind !== "tool" || !s.action) continue;
    const app = s.action.split(".")[0];
    if (!app) continue;
    if (app !== "browser") return { app, label: appName(app), icon: APP_ICON[app] ?? "box", stepId: s.id };
    // The Browser: the address and title the step reported, else the one it was asked to open. Earlier browser steps fill
    // in what this one did not say (a click reports no address; the page is the one opened before it).
    let url: string | undefined, title: string | undefined, tabId: string | undefined;
    for (let j = i; j >= 0 && (!url || !tabId); j--) {
      const t = steps[j];
      if (t?.kind !== "tool" || !t.action?.startsWith("browser.")) continue;
      const out = asRecord(t.output);
      const inp = asRecord(t.input);
      url ??= str(out?.url) ?? (t.action.startsWith("browser.navigate") ? str(inp?.url) : undefined);
      title ??= str(out?.title);
      tabId ??= str(out?.tabId) ?? str(inp?.tabId);
    }
    tabId ??= run.tabId;
    const host = hostOf(url);
    return { app, label: host ?? "Browser", icon: "globe", ...(url ? { url } : {}), ...(title ? { title } : {}), stepId: s.id, ...(tabId ? { tabId } : {}) };
  }
  return undefined;
}

/** One stop on the run's way: a site or an app it worked in, in order. */
export interface WakeStop { key: string; label: string; icon: string; stepIds: string[] }

/** Where a single tool step was, by itself: the site for a Browser step that names one, else the app. */
function stopOf(s: Step, lastHost: string | undefined): { label: string; icon: string } | undefined {
  if (s.kind !== "tool" || !s.action) return undefined;
  const app = s.action.split(".")[0];
  if (!app) return undefined;
  if (app !== "browser") return { label: appName(app), icon: APP_ICON[app] ?? "box" };
  const out = asRecord(s.output);
  const host = hostOf(str(out?.url) ?? (s.action.startsWith("browser.navigate") ? str(asRecord(s.input)?.url) : undefined)) ?? lastHost;
  return { label: host ?? "Browser", icon: "globe" };
}

/**
 * The run's wake: the sites and apps it went through, in order, a stop for each change of place (going back to a site
 * makes a new stop), the newest `max`. The card shows it under the window, so you can see where it has been.
 */
export function wakeOf(run: Run, max = 6): { stops: WakeStop[]; hidden: number } {
  const stops: WakeStop[] = [];
  let lastHost: string | undefined;
  for (const s of run.steps ?? []) {
    const at = stopOf(s, lastHost);
    if (!at) continue;
    if (at.icon === "globe" && at.label !== "Browser") lastHost = at.label;
    const prev = stops[stops.length - 1];
    if (prev && prev.label === at.label && prev.icon === at.icon) prev.stepIds.push(s.id);
    else stops.push({ key: s.id, label: at.label, icon: at.icon, stepIds: [s.id] });
  }
  return { stops: stops.slice(-max), hidden: Math.max(0, stops.length - max) };
}

/** The newest picture the run itself took (a Browser screenshot it kept in a step), as a data URL. */
export function lastPicture(run: Run): { src: string; stepId: string } | undefined {
  const steps = run.steps ?? [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s?.kind !== "tool" || !s.action?.startsWith("browser.screenshot")) continue;
    const img = imageFromOutput(s.output, true);
    if (img) return { src: `data:${img.mediaType};base64,${img.data}`, stepId: s.id };
  }
  return undefined;
}

/** Every picture the run itself kept (its own Browser screenshots), oldest first, the newest `max`. */
export function picturesOf(run: Run, max = 6): { src: string; stepId: string }[] {
  const out: { src: string; stepId: string }[] = [];
  for (const s of run.steps ?? []) {
    if (s.kind !== "tool" || !s.action?.startsWith("browser.screenshot")) continue;
    const img = imageFromOutput(s.output, true);
    if (img) out.push({ src: `data:${img.mediaType};base64,${img.data}`, stepId: s.id });
  }
  return out.slice(-max);
}

/** How long to wait between two live pictures of the same run. */
export const PEEK_GAP_MS = 6000;

/**
 * Whether the card may ask the Browser for a picture of the run's tab now: only while the card is open and the run is
 * working (not waiting on you, paused or taken over), only for the run's own tab, once for each new Browser step, not
 * more often than `PEEK_GAP_MS`, and never again for this run once a try failed.
 */
export function shouldPeek(o: { open: boolean; phase: Phase; place: Place | undefined; lastStepId?: string; lastAt?: number; now: number; failed: boolean; available: boolean }): boolean {
  if (!o.open || !o.available || o.failed || o.phase !== "working") return false;
  if (o.place?.app !== "browser" || !o.place.tabId) return false;
  if (o.lastStepId === o.place.stepId) return false;
  return o.lastAt === undefined || o.now - o.lastAt >= PEEK_GAP_MS;
}
