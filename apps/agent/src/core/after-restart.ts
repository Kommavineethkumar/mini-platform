// A job goes on after Mini closed, was updated or crashed (docs/design/agent-long-work.md, "After a restart"): which jobs
// go on by themselves, what became of the step each was cut off in, and what the agent and the person are told. Pure, apart
// from reading the records of helpers that went down with the job.
import { replyText } from "./chat-export";
import { stableStringify } from "./stall";
import type { AgentStore } from "./store";
import type { ActionInfo, CallOutcome, Conversation, FanoutChild, GuardInfo, ResumePoint, ResumeTool, Run, Step, UnsureStep } from "./types";
import { stepTitleWords, UPKEEP_TOOLS, SHOW_UI_TOOL, FIND_TOOLS, ESCALATE_MODEL, SUBMIT_PLAN, SUBMIT_REVIEW, SUBMIT_TASK_GRAPH, FINISH_QUIET_CHECK, WAKE_LIST } from "./virtual-names";

const HOUR = 3_600_000;
/** A job cut off longer ago than this waits for the person's Resume: by then they may have done it another way. */
export const GO_ON_WITHIN_MS = 24 * HOUR;
/** How often a job goes on by itself without having finished a step in between. A step that takes Mini down with it must not do so forever. */
export const GO_ON_TRIES = 2;
/** The host keeps a call's receipt for seven days (crates/mini-host/src/receipts.rs); past this, "never started" is not certain. */
const RECEIPTS_HOLD_MS = 6 * 24 * HOUR;

const finishedSteps = (run: Pick<Run, "steps">) => run.steps.filter((s) => s.kind === "tool" && s.status === "ok").length;

/** Whether a cut-off job goes on without a press: the person's own chat job, cut off a short while ago, not one they held. */
export function goesOnByItself(run: Run, conv: Conversation | undefined, now: number): boolean {
  const point = run.resume;
  if (run.status !== "interrupted" || !point || !conv || conv.lastRunId !== run.id) return false;
  // A bot's firings, other apps' work, helpers and test runs have owners and recoveries of their own. The person's own message to a
  // bot is a job like any other; `resumeRun` refuses one whose claim is not simply its own.
  if (run.origin !== "ui" || point.admission || run.parentRunId || run.triggerSource || run.work || run.mail || run.ephemeral || run.dryRun || point.options?.work) return false;
  if (run.paused || run.takenOver || run.pause) return false;
  // An outside agent may have worked on without Mini: the person looks before it is asked again.
  if (point.providerAttempt && (point.providerAttempt.state === "reported" || !point.providerAttempt.provider || point.providerAttempt.provider.startsWith("acp_"))) return false;
  if (run.provider?.startsWith("acp_") && !point.turn) return false;
  const from = point.cutAt ?? run.endedAt ?? point.heartbeatAt;
  if (now - from > GO_ON_WITHIN_MS) return false;
  const tried = point.byItself;
  return !tried || tried.times < GO_ON_TRIES || finishedSteps(run) > tried.finished;
}

/** The count that ends a job which takes Mini down at the same step again and again. */
export function countGoOn(run: Run): NonNullable<ResumePoint["byItself"]> {
  const finished = finishedSteps(run), tried = run.resume?.byItself;
  return { finished, times: tried && finished <= tried.finished ? tried.times + 1 : 1 };
}

/** "20 minutes", "3 hours", "2 days"; nothing for a gap nobody would notice. */
export function gapWords(ms: number): string | undefined {
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (!(ms >= 2 * 60_000)) return undefined;
  if (ms < HOUR) return unit(Math.round(ms / 60_000), "minute");
  if (ms < 36 * HOUR) return unit(Math.round(ms / HOUR), "hour");
  return unit(Math.round(ms / (24 * HOUR)), "day");
}

/** The line in the thread. */
export function wentOnLine(ms: number): string {
  const gap = gapWords(ms);
  return gap ? `This job was cut off for ${gap}. It went on from where it stopped.` : "This job was cut off. It went on from where it stopped.";
}

export const WENT_ON = "[Mini went on with this job after it was cut off";
/** What the model is told once, after the results of the turn it was cut off in. */
export function wentOnNote(ms: number): string {
  const gap = gapWords(ms);
  return `${WENT_ON}${gap ? `, ${gap} later` : ""}. Steps with a result above are done: do not do them again. ${gap ? "Pages, files, messages and events may have changed since: read again what your next change depends on. " : ""}Commands and helpers that were running have ended.]`;
}

/** The loop's own tools that only set down, show or look up something in the run: after a cut they are simply called again. */
const CALL_AGAIN: ReadonlySet<string> = new Set([
  ...UPKEEP_TOOLS, SHOW_UI_TOOL, FIND_TOOLS, ESCALATE_MODEL, SUBMIT_PLAN, SUBMIT_REVIEW, SUBMIT_TASK_GRAPH, FINISH_QUIET_CHECK, WAKE_LIST,
  "task_output", "task_wait", "agent_status", "agent_wait",
]);
export const callAgain = (name: string): boolean => CALL_AGAIN.has(name);

/** What to do with a call that was sent before the cut, from what the host answers about it. */
export type AfterCut =
  | { is: "done" }
  | { is: "failed"; code?: string }
  /** It never ran: it goes through its permission checks and runs now. */
  | { is: "not_started" }
  | { is: "running" }
  | { is: "unknown" };

export function afterCut(outcome: CallOutcome | undefined, tool: Pick<ResumeTool, "dispatchedAt" | "action">, now: number): AfterCut {
  switch (outcome?.state) {
    case "done": return outcome.outcome === "error" ? { is: "failed", ...(outcome.errorCode ? { code: outcome.errorCode } : {}) } : { is: "done" };
    case "running": return { is: "running" };
    case "not_started": return tool.dispatchedAt !== undefined && now - tool.dispatchedAt < RECEIPTS_HOLD_MS ? { is: "not_started" } : { is: "unknown" };
    default: return { is: "unknown" };
  }
}

/** The app's own actions that only look, by which the agent can see whether a step went through. */
export function lookers(action: ActionInfo | undefined, actions: readonly ActionInfo[]): ActionInfo[] {
  return action ? actions.filter((a) => a.appId === action.appId && a.sideEffect === "none") : [];
}

/** The result of a step nobody can vouch for, when its app can be looked at. */
export function lookFirst(title: string, app: string, looks: readonly string[]): string {
  return `Mini was closed while "${title}" was being done, so it may or may not have happened. Do not call it again yet. Look in ${app} first${looks.length ? ` (for example with ${looks.slice(0, 5).join(", ")})` : ""}. If it is there, go on. If it is not there, call it again: Mini asks the person before it repeats it. If you cannot tell, say so and ask the person.`;
}

/** Whom or what a call acts on, and failing that what it is called. */
const TARGETS = ["to", "recipient", "recipients", "email", "cc", "bcc", "channel", "channelId", "conversation", "conversationId", "chat", "chatId", "thread", "threadId", "url", "path", "file", "id", "taskId", "eventId", "noteId", "itemId", "tabId"];
const NAMES = ["title", "name", "subject", "summary", "date", "start", "at"];
/** One value, a list of them and several in one text say the same thing, in any order: "ana@x.org" and ["Ana@x.org"]. */
const same = (a: unknown, b: unknown) => {
  const flat = (v: unknown) => (Array.isArray(v) ? v : [v]).flatMap((x) => typeof x === "string" ? x.toLowerCase().split(/[,;]/).map((t) => t.trim()).filter(Boolean) : [stableStringify(x)]).sort().join("\n");
  return flat(a) === flat(b);
};
/**
 * Whether a call may do a second time what an unsure step perhaps did: the same action, unless something it acts on, or
 * else its name, is plainly another. A message in other words to the same person is still a second message.
 */
export function mayRepeat(unsure: Pick<UnsureStep, "action" | "input">, action: string, input: unknown): boolean {
  if (unsure.action !== action) return false;
  const a = unsure.input && typeof unsure.input === "object" ? unsure.input as Record<string, unknown> : {};
  const b = input && typeof input === "object" ? input as Record<string, unknown> : {};
  for (const keys of [TARGETS, NAMES]) {
    const both = keys.filter((k) => a[k] !== undefined && b[k] !== undefined);
    if (both.length) return both.every((k) => same(a[k], b[k]));
  }
  return true;
}

const short = (text: string, max = 90) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
/** Whom or what a step was for, in a few words, for the question to the person. */
export function aboutStep(input: unknown): string {
  const i = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const word = (v: unknown): string => typeof v === "string" ? v : Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") : "";
  const said = [...["to", "recipient", "recipients", "email", "channel", "path"], ...NAMES].map((k) => word(i[k])).filter(Boolean).slice(0, 2).map((v) => `“${short(v, 60)}”`);
  return said.join(", ");
}

/** The question before a step that perhaps already happened is done (again). */
export function unsureQuestion(title: string, input: unknown): string {
  const about = aboutStep(input);
  return `“${short(title)}”${about ? ` (${about})` : ""} may already have happened: Mini closed while it was being done. Please check, then choose.`;
}
export const UNSURE_CHOICES = [{ id: "retry", label: "It did not happen, do it now" }, { id: "done", label: "It happened, go on" }, { id: "skip", label: "Leave it out" }];

const CHANGED = (s: Step) => s.kind === "tool" && !!s.action && s.risk !== "read" && !s.virtualKind;
/** What one helper had done when it was cut off, and the steps of it nobody can vouch for. */
function helperReport(name: string, run: Run | undefined, child?: FanoutChild): { text: string; unsure: UnsureStep[] } {
  if (!run) return { text: `- ${name}: ${child?.status === "done" ? `finished. ${child.summary ?? ""}` : "had not started."}`.trim(), unsure: [] };
  const said = replyText(run).trim();
  if (run.status === "done") return { text: `- ${name}: finished. Its report:\n${said || "It gave no report."}`, unsure: [] };
  const did = run.steps.filter((s) => CHANGED(s) && s.status === "ok").map((s) => short(stepTitleWords(s)));
  const cut = run.steps.filter((s) => CHANGED(s) && (s.status === "running" || s.status === "waiting"));
  const looked = run.steps.filter((s) => s.kind === "tool" && s.status === "ok").length - did.length;
  return {
    text: [
      `- ${name}: cut off before it finished.`,
      did.length ? ` It had already done: ${did.slice(-20).join("; ")}. Do not do these again.` : ` It had changed nothing${looked > 0 ? `, only looked at ${looked} thing${looked === 1 ? "" : "s"}` : ""}.`,
      cut.length ? ` It may or may not have done: ${cut.map((s) => short(stepTitleWords(s))).join("; ")}. Look in the app before repeating it.` : "",
      said ? ` Its last words: ${short(said, 1500)}` : "",
    ].join(""),
    unsure: cut.map((s) => ({ action: s.action!, title: short(stepTitleWords(s)), input: s.input, at: s.startedAt })),
  };
}

/** What became of the helpers one call had started, from their own records. */
export async function helpersAfterCut(store: Pick<AgentStore, "getRun" | "listRuns" | "saveRun">, run: Run, step: Step | undefined): Promise<{ text: string; unsure: UnsureStep[]; flagged?: GuardInfo }> {
  const ids = new Map<string, { name: string; child?: FanoutChild }>();
  if (step?.subRunId) ids.set(step.subRunId, { name: step.title });
  const waiting: FanoutChild[] = [];
  for (const child of step?.children ?? []) child.subRunId ? ids.set(child.subRunId, { name: child.title ?? child.task, child }) : waiting.push(child);
  if (step && !ids.size) for (const r of await store.listRuns().catch(() => [])) {
    if (r.parentRunId !== run.id) continue;
    const full = await store.getRun(r.id).catch(() => undefined);
    if (full?.parentStepId === step.id) ids.set(r.id, { name: r.title });
  }
  let flagged: GuardInfo | undefined;
  const reports = [
    ...await Promise.all([...ids].map(async ([id, { name, child }]) => {
      const helper = await store.getRun(id).catch(() => undefined);
      if (helper?.guard?.flagged) flagged = helper.guard;
      const report = helperReport(short(name), helper, child);
      // Its record would say "running" for good: nobody else ends it.
      if (helper && (helper.status === "running" || helper.status === "waiting")) {
        const endedAt = Math.max(helper.startedAt, ...helper.steps.map((s) => s.endedAt ?? s.startedAt));
        await store.saveRun({ ...helper, status: "stopped", reason: "stopped", endedAt, steps: helper.steps.map((s) => s.status === "running" || s.status === "waiting" ? { ...s, status: "stopped" as const, endedAt, error: "Interrupted before its result was recorded." } : s) }).catch(() => undefined);
      }
      return report;
    })),
    ...waiting.map((child) => helperReport(short(child.title ?? child.task), undefined, child)),
  ];
  return {
    text: reports.length
      ? `Mini was closed while this was under way. What is known of each helper:\n${reports.map((r) => r.text).join("\n")}\nGo on with what is left. Start a helper again only for that, and tell it what is already done.`
      : "Mini was closed before this helper started. Start it again if it is still needed.",
    unsure: reports.flatMap((r) => r.unsure),
    ...(flagged ? { flagged } : {}),
  };
}
