// What a run's sub-agents wait on the person for. A sub-agent that calls an action needing approval, or asks a question,
// holds its own run on the person while the run that started it only waits on the sub-agent: the request is the child's,
// raised on the host under the child's run and answered there by request id (askBridge), so the parent's view can show
// the same card and the same review the child's own view would. Pure: read from the runs this view already holds, with
// each piece's liveness proved the way the Agents list proves it (`runFamily`), so a dead run's stale step is never
// offered as live.
import type { Run, RunStatus, Step } from "../core/types";
import { fanoutChildId, flatFamily, runFamily, type AgentNode, type FamilyView } from "./agents/family";
import { answerMasked, shownMasked } from "./numbersShown";

/** One request a sub-agent holds on the person. */
export interface ChildRequest {
  /** The sub-agent's own run, whose step waits. */
  run: Run;
  /** The step that waits: a request to allow an action (`request`) or a question (`ask`). */
  step: Step;
  /** Who asks, as the Agents list names it ("Worker", a bot's name), and which one by what it does ("Helper “Check the prices”"). */
  name: string;
  /** The piece in the root run's family. */
  node: AgentNode;
  /** The root run's own step the request came up through (the delegate or parallel step), when it is one. */
  viaStepId?: string;
}

/** The step a run waits on the person for: open, with a request or a question, and not expired. */
export function heldStep(run: Pick<Run, "status" | "steps"> | undefined, now: number): Step | undefined {
  if (run?.status !== "waiting") return undefined;
  return run.steps.find((x) => x.kind === "tool" && x.status === "waiting" && (!!x.request || !!x.ask)
    && !(x.requestExpiresAt !== undefined && x.requestExpiresAt <= now));
}

/** The root run's own step a top-level piece of its family was read from. */
function viaStep(root: Run, node: AgentNode): string | undefined {
  for (const step of root.steps) {
    if (step.id === node.id) return step.id;
    if (step.children?.some((ch) => fanoutChildId(step.id, ch.id) === node.id)) return step.id;
  }
  return undefined;
}

/**
 * Every request the sub-agents under `root` hold on the person, outermost first: a piece counts while the family says
 * it is waiting (its starter is live, its own run is open), its run is loaded and says it waits, and a step of it waits
 * with a request or a question. The tree is depth-capped and cycle-safe (`runFamily`).
 */
export function childRequests(view: FamilyView, root: Run | undefined, now = Date.now()): ChildRequest[] {
  if (!root) return [];
  const out: ChildRequest[] = [];
  for (const top of runFamily(view, root, now)) {
    const via = viaStep(root, top);
    for (const node of flatFamily([top])) {
      if (node.state !== "waiting" || node.queued || !node.runId) continue;
      const run = view.runs[node.runId];
      const step = heldStep(run, now);
      if (!run || !step) continue;
      out.push({ run, step, name: node.title && !node.botId ? `${node.name} “${shownMasked(node.title)}”` : node.name, node, ...(via ? { viaStepId: via } : {}) });
    }
  }
  return out;
}

/** The first request a run's sub-agents hold on the person, if any. */
export const childRequest = (view: FamilyView, root: Run | undefined, now = Date.now()): ChildRequest | undefined => childRequests(view, root, now)[0];

/** Whether a step of a run hands work to a sub-agent (a sub-task, a hand-off, a parallel step). */
const handsOff = (step: Step): boolean => !!step.subRunId || !!step.children?.length || step.virtual === "delegate" || step.virtual === "handoff" || step.virtualKind === "fanout";

/**
 * A run's status as a person should read it. A run that is going, but only because it waits on a sub-agent that is
 * held on the person, waits for you: every step it has open hands work to a sub-agent, and one of those asks. A run that
 * is also doing something of its own (a tool of its own, or thinking with no step open) keeps its own status.
 */
export function shownRunStatus(view: FamilyView, run: Run | undefined, now = Date.now()): RunStatus | undefined {
  if (!run) return undefined;
  if (run.status !== "running") return run.status;
  // A run read from a partial record (a bot's standing) may carry no steps.
  const open = (run.steps ?? []).filter((x) => x.kind === "tool" && (x.status === "running" || x.status === "waiting"));
  if (!open.length || !open.every(handsOff)) return run.status;
  return childRequest(view, run, now) ? "waiting" : run.status;
}

/**
 * Whether a step of an open run waits on the person through the sub-agent it handed work to: the step is still going,
 * and its sub-agent's run (or, for a parallel step, a child's run that has begun) is held on a request or a question
 * (`heldStep`). The step row then shows it as waiting for you, with no spinner. Runs not loaded say nothing.
 */
export function stepHeldOnPerson(step: Pick<Step, "status" | "subRunId" | "children">, runs: Readonly<Record<string, Run | undefined>> | undefined, now = Date.now()): boolean {
  if (!runs || (step.status !== "running" && step.status !== "waiting")) return false;
  const held = (id: string | undefined) => !!id && !!heldStep(runs[id], now);
  if (step.children?.length) return step.children.some((ch) => ch.status === "running" && held(ch.subRunId));
  return held(step.subRunId);
}

/** The lead line over a sub-agent's card: who asks, and for what. */
export function childAskLine(req: Pick<ChildRequest, "name" | "step">): string {
  if (req.step.virtual === "ask" || req.step.ask) {
    const kind = req.step.ask?.waitFor?.kind;
    if (kind === "sign-in") return `${req.name} needs you to sign in`;
    if (kind === "mfa" || kind === "captcha") return `${req.name} needs you to do a check`;
    return `${req.name} has a question for you`;
  }
  return `${req.name} needs your approval`;
}

/** A step's title as a request card heads it ("Create a note", not "Create a note · Notes"). */
const askedFor = (step: Pick<Step, "title">): string => (step.title.split(" · ")[0] ?? step.title).replace(/\s+/g, " ").trim();

/** Who said yes or no to a request, as the thread's line names them (`Step.resolvedBy`); nobody named when the record does not say. */
const DECIDER_ALLOWED: Record<NonNullable<Step["resolvedBy"]> | "unknown", string> = { person: "You allowed", admin: "An admin allowed", unknown: "Approved" };
/** How the line begins when a request or question ran out: nobody said yes or no. */
export const NO_ANSWER = "No answer in time";
/** Whether a request ran out with nobody's answer (core/loop.ts words it so). */
export const ranOut = (step: Pick<Step, "status" | "error">): boolean => step.status === "denied" && step.error === "The request expired before anyone answered.";
/** Whether a line from `answeredLine` says a request was approved (by whoever the record names), not declined or answered. */
export const isApprovedLine = (line: string): boolean => Object.values(DECIDER_ALLOWED).some((who) => line.startsWith(`${who}: `));
const DECIDER_DECLINED: Record<NonNullable<Step["resolvedBy"]> | "unknown", string> = { person: "You declined", admin: "An admin declined", unknown: "Request declined" };

/**
 * A settled request or question as one quiet line for the thread: "You answered: Work", "You allowed: Create a note",
 * "You declined: Send the mail", "You cancelled: Which folder?". Read only from what the run records (core/loop.ts): a
 * question answered is `ok` with the answer in its summary, one cancelled is `denied`; a request allowed goes on (`running`,
 * then `ok`), one denied is `denied` with "The person denied it" as its error. Who decided a request is the step's
 * `resolvedBy`, from the host's record of the request: the person ("You allowed"), an organization admin ("An admin
 * allowed"); on a step recorded before that or where the host did not say, the decider is not named ("Allowed",
 * "Request declined"). One that ran out says that nobody answered in time, and names nobody. Nothing for a step still waiting, one stopped, a request whose
 * action failed after it (allowed or not is then not on record), and a step that never asked the person. A card or
 * routing number in the agent's question, a choice it offered or the step's title is masked (`shownMasked`,
 * `answerMasked`); what the person wrote themselves stays as written, and the step is never changed.
 */
export function answeredLine(step: Pick<Step, "kind" | "status" | "title" | "request" | "resolvedBy" | "virtual" | "ask" | "summary" | "error">): string | undefined {
  if (step.kind !== "tool") return undefined;
  if (step.virtual === "ask" || step.ask) {
    if (step.status === "denied") return `You cancelled: ${shownMasked((step.ask?.prompt ?? step.title).replace(/\s+/g, " ").trim())}`;
    if (step.status === "error" && step.error === "Nobody answered in time.") return `${NO_ANSWER}: ${shownMasked((step.ask?.prompt ?? step.title).replace(/\s+/g, " ").trim())}`;
    if (step.status !== "ok") return undefined;
    const said = (step.summary ?? "").replace(/\s+/g, " ").trim();
    if (!said) return undefined;
    // A hand-off (sign in, then Done) is answered with "Done": nothing was picked or written.
    if (said === "Done" && step.ask?.waitFor && !step.ask.choices?.length && step.ask.allowText !== true) return "You marked it done";
    return `You answered: ${answerMasked(said, step.ask)}`;
  }
  if (!step.request) return undefined;
  const by = step.resolvedBy ?? "unknown";
  if (step.status === "ok" || step.status === "running") return `${DECIDER_ALLOWED[by]}: ${shownMasked(askedFor(step))}`;
  if (ranOut(step)) return `${NO_ANSWER}, so not done: ${shownMasked(askedFor(step))}`;
  // Only a decider's "no" (core/loop.ts words it "The person denied it", whoever said it): the host refusing the call after
  // it was allowed is nobody's answer.
  if (step.status === "denied" && /^The person denied it/.test(step.error ?? "")) return `${DECIDER_DECLINED[by]}: ${shownMasked(askedFor(step))}`;
  return undefined;
}

/**
 * The step a request card is showing for right now, so the row above it ("Wants to: Create a note") can step aside: the
 * step a run is held on (`heldStep`). The list without it; the list itself when the run holds nothing.
 */
export function withoutHeldStep<T extends Pick<Step, "id">>(steps: readonly T[], run: Pick<Run, "status" | "steps"> | undefined, now = Date.now()): T[] {
  const held = heldStep(run, now);
  return held ? steps.filter((x) => x.id !== held.id) : [...steps];
}
