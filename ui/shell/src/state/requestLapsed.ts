// A request that lapsed with no answer, told once (Tide, command.html#tide; FLOWS.md NTF-06 "Request expires": "Nobody
// answers → countdown ends → request expires → agent told, Activity records it"). The host lets a request lapse ten
// minutes after it is made and announces it as `request.decided` with status "expired"; the app or agent that asked is
// told by its own wait, and the Requests page lists it under Decided. Until now nothing told the person: the toast and
// the island row simply went. With Tide on, a request this window was showing as waiting that lapses at its own time
// leaves one plain notice ("A request from Release bot expired: …"), with a button that only opens it on the Requests
// page.
//
// It only tells. The request is already settled by the host when the notice appears: nothing here answers, hides, snoozes
// or asks again, and the button only navigates, except in one case below.
//
// Tell the agent (NTF-06's "Tell the agent", round thirty-six): when the request came from a run of Mini's own Agent and
// that app can be steered, the notice's button is Tell the agent instead. Only on that press, one fixed line goes to the
// run through the Agent's own `agent.run.steer.v1`, run as the person like any action the command bar runs, so the usual
// rules and approvals apply: the person missed the request, it was not allowed, and the agent may ask again if it still
// needs it. Asking again is a new request for the person to answer; nothing is approved, retried or answered here. A
// second press sends nothing (the steer carries one id per request), and nothing is sent once Tide is off. What became
// of it is said in a toast: told, the run has ended (with Show in Requests), needs approval, or not allowed. It sends a
// message that cannot be taken back, so it also needs "Requests wait for an answer" (labs.tidesnooze, off): with that
// switch off, the notice keeps Show in Requests.
//
// A run that has already ended (round fifty-four, the "telling a run that has ended" left open): the steer reaches no one,
// so the toast that says so looks up which chat that run belonged to (`agent.run.get.v1`, a read) and offers Write in its
// chat. Only that press opens the Agent at that chat with the same fixed line in its message box as a draft
// (`source: "tide"`, which the Agent never sends, apps/agent/src/core/launch.ts). The person reads it and sends it, or
// not; sending starts a new run in that chat like any message they type. Nothing is sent, approved or retried here, and
// nothing opens once Tide is off. With no chat to find (the read failed, the Agent is off) the toast keeps Show in
// Requests. A request that went for another reason (answered here or elsewhere, its
// asker stopped waiting, its task ended) also arrives as "expired" before its time, and is not called a lapse: only one
// decided at or after its `expiresAt` is.
import type { ApprovalRequest, InvokeResponse, MiniEvent } from "@mini/types";
import { api, explain } from "../api/client";
import { labTide, labTideSnooze } from "./labSignals";
import { getPages } from "./pages";
import { appById, eventTaps, layout, navigate, openView, pendingRequests, toast } from "./store";
import { tellFromOneWindow, watchTideWindows } from "./tideOneWindow";
import { clearSettled, noteSettled, settledShort } from "./tideSettled";
import { appWords, askingApp } from "./askWords";
import { summaryShown } from "./summaryShown";

/** Mini's own Agent app and its steer action (apps/agent/manifest.json). */
export const AGENT_APP = "dev.mini.agent";
export const STEER_ACTION = "agent.run.steer.v1";
/** The Agent's read of one run, which names the chat it belongs to. */
export const RUN_GET_ACTION = "agent.run.get.v1";

/** A request "expired" this long before its own expiry still counts as having lapsed (the host's clock and ours). */
export const LAPSE_SLACK_MS = 2_000;
/** The ids already told, so a repeated event never tells twice. */
const TOLD_MAX = 64;

/** Host times may be seconds or milliseconds. */
const asMs = (t: number) => (t < 1e12 ? t * 1000 : t);

/** "Agent (Coder)" for another agent app; the Agent itself is only "Agent", never "Agent (Agent)". */
export const agentAskerName = (app: string): string => (app === "Agent" ? "Agent" : `Agent (${app})`);

/** The person-facing name of whoever asked. */
export function askerName(r: Pick<ApprovalRequest, "actor">, appName: (id: string) => string | undefined): string {
  const a = r.actor;
  switch (a.kind) {
    case "app": return askingApp(a.appId, appName(a.appId));
    case "agent": return `the ${agentAskerName(appName(a.appId) ?? appWords(a.appId))}`;
    case "external": return a.name || "an outside agent";
    case "user": return "you";
    default: return "Mini";
  }
}

/** The request that lapsed in `ev`, when the event is one: `request.decided`, status "expired", decided at or after its
 *  own expiry, and still in `waiting` (the requests this window was showing as waiting for the person). */
export function lapsedOf(ev: MiniEvent, waiting: readonly Pick<ApprovalRequest, "id">[], now: number): ApprovalRequest | null {
  if (ev.type !== "request.decided") return null;
  const r = ev.request as ApprovalRequest | undefined;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || r.status !== "expired") return null;
  if (!waiting.some((w) => w.id === r.id)) return null;
  if (typeof r.expiresAt !== "number" || !Number.isFinite(r.expiresAt) || r.expiresAt <= 0) return null;
  // When the host decided it: the event's own time (a late delivery doesn't turn a withdrawal into a lapse), else now.
  const at = typeof ev.at === "number" && Number.isFinite(ev.at) && ev.at > 0 ? asMs(ev.at) : now;
  return asMs(r.expiresAt) - LAPSE_SLACK_MS <= at ? r : null;
}

/** The notice's words. A question is "not answered"; anything else was "not allowed", since the host never runs it. */
export function lapsedText(r: Pick<ApprovalRequest, "actor" | "summary" | "kind">, appName: (id: string) => string | undefined): string {
  const who = askerName(r, appName);
  const lead = who === "you" ? "Your request expired" : `A request from ${who} expired`;
  const summary = summaryShown(r).trim();
  const what = summary ? `: ${summary}${/[.?!…]$/.test(summary) ? "" : "."}` : ".";
  const end = r.kind === "question" ? "Nobody answered in time." : "Nobody answered in time, so it was not allowed.";
  return `${lead}${what} ${end}`;
}

/** The Agent run that made `r`, when the Agent can be told about it: an agent actor of Mini's own Agent app, which is
 *  installed, on and offers its steer action. Null for anything else (an app, an outside agent, another app's agent). */
export function agentRunOf(r: Pick<ApprovalRequest, "actor">, apps: ReadonlyMap<string, { enabled: boolean; manifest: { actions?: readonly { id: string }[] } }>): string | null {
  const a = r.actor;
  if (a.kind !== "agent" || a.appId !== AGENT_APP || typeof a.runId !== "string" || !a.runId.trim()) return null;
  const app = apps.get(AGENT_APP);
  if (!app?.enabled || !(app.manifest.actions ?? []).some((x) => x.id === STEER_ACTION)) return null;
  return a.runId;
}

/** The one line Tell the agent sends, in the person's voice: fixed words around the request's own summary. */
export function tellAgentText(r: Pick<ApprovalRequest, "summary" | "kind">): string {
  const summary = (r.summary ?? "").trim().replace(/[.?!…\s]+$/, "").slice(0, 300);
  const what = summary ? ` (${summary})` : "";
  return r.kind === "question"
    ? `I missed your question${what} before it expired, so it went unanswered. If you still need an answer, ask me again.`
    : `I missed your request${what} before it expired, so it was not allowed. If it is still needed, ask me again.`;
}

/** The steer's id, so a doubled press is delivered once (the action's pattern: letters, digits and . _ : -, at most 100). */
export const tellAgentId = (requestId: string): string => `lapsed:${requestId.replace(/[^A-Za-z0-9._:-]/g, "_")}`.slice(0, 100);

/** What became of Tell the agent, in words. `ended`: the run had finished, so nothing reached it. */
export function tellAgentOutcome(res: InvokeResponse): { state: "told" | "ended" | "approval" | "denied"; say: string } {
  if (res.status === "pending") return { state: "approval", say: "Telling the agent needs your approval first. Nothing else was approved." };
  if (res.status === "denied") return { state: "denied", say: `The agent was not told: ${res.error?.message?.trim() || "that was not allowed"}.`.replace(/\.\.$/, ".") };
  const out = res.output as { steered?: unknown } | null;
  if (out && typeof out === "object" && out.steered === false) return { state: "ended", say: "That run has already ended, so the agent was not told." };
  return { state: "told", say: "Told the agent. It reads this at its next step." };
}

/** The chat a run belongs to, from the Agent's read of it: a plain id, or null when the read did not say. */
export function runChatOf(res: InvokeResponse): string | null {
  if (res.status !== "ok") return null;
  const id = (res.output as { conversationId?: unknown } | null)?.conversationId;
  return typeof id === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(id) ? id : null;
}

export interface LapsedDeps {
  steer: (runId: string, text: string, id: string) => Promise<InvokeResponse>;
  /** Read one run (no side effect), to find its chat. */
  runGet: (runId: string) => Promise<InvokeResponse>;
}
const lapsedDeps: LapsedDeps = {
  steer: (runId, text, id) => api.invoke({ action: STEER_ACTION, input: { task: runId, text, id } }),
  runGet: (runId) => api.invoke({ action: RUN_GET_ACTION, input: { task: runId } }),
};
let deps: LapsedDeps = lapsedDeps;
/** Test hook: swap what Tell the agent calls. */
export function setLapsedDepsForTest(d: Partial<LapsedDeps> | null): void { deps = d ? { ...lapsedDeps, ...d } : lapsedDeps; }

/** Requests the agent was told about (or is being told), so a second press sends nothing. */
const toldAgent = new Set<string>();

/** Tell the agent's press: send the one line to the run, once, and say what became of it. Nothing with Tide off. */
export async function tellAgent(r: ApprovalRequest, runId: string, page: boolean): Promise<void> {
  if (!labTide.peek() || !labTideSnooze.peek() || toldAgent.has(r.id)) return;
  toldAgent.add(r.id);
  if (toldAgent.size > TOLD_MAX) toldAgent.delete(toldAgent.values().next().value as string);
  let res: InvokeResponse;
  try {
    res = await deps.steer(runId, tellAgentText(r), tellAgentId(r.id));
  } catch (e) {
    toldAgent.delete(r.id);
    toast(`Could not tell the agent: ${explain(e)}`, { icon: "warn" });
    return;
  }
  const o = tellAgentOutcome(res);
  if (o.state === "denied") toldAgent.delete(r.id);
  if (o.state === "ended") {
    const chat = await endedRunChat(runId);
    if (chat) {
      toast(`${o.say} You can put the line in its chat and send it yourself.`, { icon: "warn", action: "Write in its chat", onAction: () => { writeInChat(r, chat); } });
      return;
    }
  }
  const show = o.state === "ended" && page ? { action: "Show in Requests", onAction: () => navigate(`requests/${r.id}`) } : {};
  toast(o.say, { icon: o.state === "told" ? "check" : o.state === "approval" ? "clock" : "warn", ...show });
}

/** The chat of a run that has ended, while Tide is on and the Agent is installed and on; null when it can't be found. */
async function endedRunChat(runId: string): Promise<string | null> {
  if (!labTide.peek() || !appById.peek().get(AGENT_APP)?.enabled) return null;
  try { return runChatOf(await deps.runGet(runId)); } catch { return null; }
}

/** Write in its chat's press: open the Agent at that chat with the line Tell the agent would have sent, as a draft in
 *  its message box (`source: "tide"`, never sent by the Agent). Nothing once Tide is off or the Agent is off. */
export function writeInChat(r: Pick<ApprovalRequest, "summary" | "kind">, conversationId: string): boolean {
  if (!labTide.peek() || !appById.peek().get(AGENT_APP)?.enabled) return false;
  return openView({ appId: AGENT_APP, viewId: "main", params: { conversationId, prefill: tellAgentText(r), source: "tide" } }) !== null;
}

const told = new Set<string>();

/** Tell the person about one lapsed request: a plain notice, private (Glance-safe shortens it while anyone else may be
 *  looking), whose one button opens the request on the Requests page, or, for a run of Mini's own Agent, tells the agent
 *  on a press. Not while that page is open: it already shows it. */
export function tellLapsed(r: ApprovalRequest): boolean {
  if (told.has(r.id)) return false;
  told.add(r.id);
  if (told.size > TOLD_MAX) told.delete(told.values().next().value as string);
  if (layout.peek().items.some((i) => i.appId === "core" && i.viewId === "requests")) return false;
  const apps = appById.peek();
  const text = lapsedText(r, (id) => apps.get(id)?.manifest.name);
  const page = getPages().some((p) => p.id === "requests");
  const run = labTideSnooze.peek() ? agentRunOf(r, apps) : undefined;
  const action = run
    ? { action: "Tell the agent", onAction: () => { void tellAgent(r, run, page); } }
    : page ? { action: "Show in Requests", onAction: () => navigate(`requests/${r.id}`) } : {};
  toast(text, { icon: "clock", private: true, ...action });
  return true;
}

/** Keep the island's settled line for a lapsed request in this window (state/tideSettled.ts), in every window that was
 *  showing it as waiting. It only shows: the line never offers Tell the agent. */
export function noteLapsedLine(r: ApprovalRequest, now = Date.now()): void {
  const apps = appById.peek();
  noteSettled({ id: r.id, how: "lapsed", at: now, icon: "clock", text: lapsedText(r, (id) => apps.get(id)?.manifest.name), short: settledShort("lapsed", r.kind) });
}

/** Watch host events for lapsed requests while Tide is on. With several Mini windows, one window tells
 *  (state/tideOneWindow.ts). Returns the way to stop. */
export function watchLapsedRequests(): () => void {
  const windows = watchTideWindows();
  const tap = (ev: MiniEvent) => {
    const r = lapsedOf(ev, pendingRequests.peek(), Date.now());
    if (!r) return;
    noteLapsedLine(r);
    tellFromOneWindow(r.id, () => { tellLapsed(r); });
  };
  eventTaps.add(tap);
  return () => { eventTaps.delete(tap); windows(); clearSettled(); };
}

/** Forget which requests were told (tests). */
export function clearLapsedTold(): void { told.clear(); toldAgent.clear(); }
