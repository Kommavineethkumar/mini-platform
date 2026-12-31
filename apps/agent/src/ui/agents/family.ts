// A run's family: every sub-agent it started (a sub-task, the children of a parallel step, a background helper, work
// handed to a bot) and what those started in turn, as one tree a person can read at a glance. Pure: worked out from
// the runs this view already holds, with each piece's state proved the way bots/startedWork.ts proves it.
import { BUILTIN_ROLES } from "../../core/roles";
import { PROJECT_ROLE } from "../../core/project-ask";
import { failureLine } from "../../core/run-failure";
import type { ConversationSummary, Run, RunStatus, Step, Usage } from "../../core/types";
import type { UiState } from "../uiState";
import { pieceState, starterLive, type StartedKind, type StartedState } from "../bots/startedWork";

/** How deep the tree is read. The engine stops at two levels of children; one more is room to spare. */
export const FAMILY_MAX_DEPTH = 3;

export interface AgentNode {
  /** Unique within the root run: the step or job it is read from, or `fanoutChildId` for a child of a parallel step. */
  id: string;
  kind: StartedKind;
  /** Who is doing it: a bot's name, a role's label, or "Sub-agent". */
  name: string;
  /** The task as it was given. */
  task: string;
  /** What it does, in the few words the agent gave it. */
  title?: string;
  /** The role id it was given ("explore", a file role's id, "bot:<id>"), when the record says. */
  role?: string;
  /** The bot doing it, when it is one. */
  botId?: string;
  model?: string;
  state: StartedState;
  /** Waiting for a slot, not for the person: a child of a parallel step whose own run has not begun. */
  queued?: boolean;
  startedAt: number;
  endedAt?: number;
  /** The run to open for it. */
  runId?: string;
  /** One line of where it stands: its last action while going, its report or error once it ended. */
  preview?: string;
  /**
   * While going, the engine's progress line the preview was read from, as written (the step's line, or a parallel child's
   * last action), so where numbers are masked a number its cut ran through can be read against its run (numbersShown.ts
   * `agentMasked`, round two hundred and sixty).
   */
  live?: string;
  /** Input and output tokens together, when known. */
  tokens?: number;
  /** Tool steps taken, when its run is loaded. */
  steps?: number;
  /** 1 for a child of the root run. */
  depth: number;
  children: AgentNode[];
}

export type FamilyView = Pick<UiState, "sessions" | "runs"> & { convs?: readonly Pick<ConversationSummary, "id" | "title" | "bot">[] };

const FROM_RUN: Record<Exclude<RunStatus, "running" | "waiting">, StartedState> = { done: "done", error: "failed", stopped: "stopped", interrupted: "interrupted" };
const open = (status: string | undefined): status is "running" | "waiting" => status === "running" || status === "waiting";
const BOT_ROLE = "bot:";
type ChildJobRecord = NonNullable<Run["childJobs"]>[number];
const total = (t: Usage | undefined): number | undefined => (t && t.inputTokens + t.outputTokens > 0 ? t.inputTokens + t.outputTokens : undefined);
/**
 * Text as one plain line, for a preview: markdown's marks taken off (bold and code marks, heading and list markers at
 * the start of a line, a link down to its text), then the whitespace collapsed. The words are kept; nothing is cut.
 */
export function plainLine(text: string | undefined): string {
  if (!text) return "";
  // The list markers go while each is still at the start of its line, before the lines are joined.
  const numbered = /^\s*(?:#{1,6}[ \t]+|>[ \t]?)?1[.)][ \t]+\S/.test(text);
  const flat = text
    .replace(/^[ \t]*(```|~~~).*$/gm, " ")
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*>[ \t]?/gm, "")
    .replace(/^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, "")
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/`+([^`\n]+)`+/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/(^|[^\w])__([^_\n]+)__(?![\w])/g, "$1$2")
    .replace(/~~([^~\n]+)~~/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return numbered ? unnumbered(flat) : flat;
}

/**
 * A numbered list that reached here already on one line ("First. 2. Second. 3. Third."): the engine's summary of a
 * report collapses its line breaks before it is stored, so the markers of the second item on are no longer at the
 * start of a line. Each is taken off only where it is the next number in turn, so "version 2. Next" in prose stays.
 */
function unnumbered(flat: string): string {
  let next = 2;
  return flat.replace(/(^|\s)(\d{1,3})[.)]\s+(?=\S)/g, (whole, lead: string, n: string) => {
    if (Number(n) !== next) return whole;
    next += 1;
    return lead;
  });
}

/** A piece by what it does ("Check the prices"), so several at once can be told apart; a bot goes by its own name. */
export const agentDoes = (node: Pick<AgentNode, "name" | "title" | "botId">): string => (node.botId ? node.name : node.title || node.name);

/** The few words a step's input gives for it. */
function givenTitle(step: { input?: unknown }): string | undefined {
  const title = step.input && typeof step.input === "object" ? (step.input as Record<string, unknown>).title : undefined;
  return typeof title === "string" && title.trim() ? title.trim() : undefined;
}

/** The task a step handed over, whole, as its input recorded it: a run's title is cut to a line. */
function givenTask(step: { input?: unknown }): string | undefined {
  const input = step.input;
  if (!input || typeof input !== "object") return undefined;
  const task = (input as Record<string, unknown>).task;
  return typeof task === "string" && task.trim() ? task.trim() : undefined;
}

/**
 * A line with the engine's record ids taken out: "Create a note · id n_mxkwfxzvgjwv" reads "Create a note". Only an
 * "id" followed by an id of the engine's shape (a short lowercase prefix, an underscore, a long run of letters and
 * digits) goes, with the separator before it; any other words, numbers and ids are kept.
 */
export function withoutEngineIds(text: string | undefined): string {
  if (!text) return "";
  return text
    .replace(/(^|\s*[·,;]\s*|\s+)\(?\bid:?\s+[a-z]{1,6}_[a-z0-9]{8,}\)?(?=$|[\s.,;·])/g, "")
    .replace(/^\s*[·,;]\s*/, "")
    .trim();
}

const oneLine = (text: string | undefined): string | undefined => plainLine(text) || undefined;

/**
 * The id of a parallel step's child within a run's family. The child's own id (`t1`, `t2`…) is the model's and is
 * unique only inside its step, so a run that fans out twice would otherwise hold two pieces with one id.
 */
export const fanoutChildId = (stepId: string, childId: string): string => `${stepId}:${childId}`;

/** A role id as a person reads it: a built-in role's label, a file role's own name, never a raw "bot:<id>". */
export function roleName(role: string | undefined): string | undefined {
  const id = role?.trim();
  if (!id || id.startsWith(BOT_ROLE)) return undefined;
  if (id.startsWith(PROJECT_ROLE)) return id.slice(PROJECT_ROLE.length);
  const builtin = (BUILTIN_ROLES as Record<string, { label: string } | undefined>)[id];
  return builtin?.label ?? id;
}

/** The bot a step or role names, when there is one: the step's own record first, then a "bot:<id>" role. */
export function botOfRole(role: string | undefined, botId?: string): string | undefined {
  return botId ?? (role?.startsWith(BOT_ROLE) ? role.slice(BOT_ROLE.length) : undefined);
}

/** Who a piece is, as a card names it: the bot's own name, else its role's, else "Sub-agent". Never a raw "bot:<id>". */
export function agentName(convs: FamilyView["convs"], role: string | undefined, botId?: string, botTitle?: string): string {
  const id = botOfRole(role, botId);
  const bot = id ? convs?.find((x) => x.bot && x.id === id) : undefined;
  return botTitle?.trim() || bot?.title.trim() || roleName(role) || "Helper";
}

function reportOf(run: Run | undefined): string | undefined {
  if (!run) return undefined;
  for (let i = run.segments.length - 1; i >= 0; i--) {
    const seg = run.segments[i];
    if (seg?.type === "text" && seg.text.trim()) return seg.text;
  }
  return undefined;
}

function lastAction(run: Run | undefined): string | undefined {
  const step = run?.steps.filter((x) => x.kind === "tool").at(-1);
  return step ? (step.summary ? `${step.title}: ${step.summary}` : step.title) : undefined;
}

/**
 * Why a piece failed, as the line under its state: the engine's report of a failed child leads with "Failed: " (for the
 * parent model), which the state word beside it already says, so it is left out and the reason starts the sentence.
 */
export function failReason(text: string | undefined): string {
  const t = (text ?? "").replace(/^\s*Failed:\s*/i, "");
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
}

function previewOf(state: StartedState, o: { live?: string | undefined; report?: string | undefined; error?: string | undefined; own?: Run | undefined }): string | undefined {
  if (state === "failed") {
    const why = o.error ?? o.own?.error ?? o.report;
    return (why && failReason(oneLine(failureLine(failReason(why))))) || undefined;
  }
  if (open(state)) return oneLine(o.live ?? lastAction(o.own));
  return oneLine(o.report ?? reportOf(o.own));
}

function nodesOf(view: FamilyView, run: Run, live: boolean, depth: number, seen: Set<string>): AgentNode[] {
  if (depth > FAMILY_MAX_DEPTH || seen.has(run.id)) return [];
  seen.add(run.id);
  const botTitle = (id: string | undefined) => (id ? view.convs?.find((x) => x.bot && x.id === id)?.title.trim() || undefined : undefined);
  const below = (runId: string | undefined, state: StartedState): AgentNode[] => {
    const own = runId ? view.runs[runId] : undefined;
    return own ? nodesOf(view, own, open(state), depth + 1, seen) : [];
  };
  const stepCount = (own: Run | undefined) => (own ? own.steps.filter((x) => x.kind === "tool").length : undefined);
  const out: AgentNode[] = [];
  // A delegate sent to the background leaves both a step and a job for one run: it is listed once, from the step.
  const jobOf = new Map((run.childJobs ?? []).flatMap((job) => (job.runId ? [[job.runId, job] as const] : [])));
  const jobState = (job: ChildJobRecord, own: Run | undefined): StartedState =>
    job.state === "running" ? (!live ? "lost" : own?.status === "waiting" ? "waiting" : "running") : job.state === "error" ? "failed" : job.state;
  const listed = new Set<string>();
  for (const step of run.steps) {
    if (step.children?.length) {
      for (const child of step.children) {
        const own = view.runs[child.subRunId];
        const said: StartedState = !open(child.status) ? FROM_RUN[child.status] : own && !open(own.status) ? FROM_RUN[own.status] : live && open(step.status) ? child.status : "lost";
        // A child that began and now asks the person something is waiting for them; one that has not begun is queued.
        const state: StartedState = said === "running" && own?.status === "waiting" ? "waiting" : said;
        const queued = state === "waiting" && child.status === "waiting" && !own?.steps.length;
        const botId = botOfRole(child.role);
        if (child.subRunId) listed.add(child.subRunId);
        out.push({
          id: fanoutChildId(step.id, child.id), kind: "sub-task", name: botTitle(botId) ?? roleName(child.role) ?? "Helper", task: child.task, ...(child.title ? { title: child.title } : {}),
          ...(child.role ? { role: child.role } : {}), ...(botId ? { botId } : {}), ...(child.model ?? own?.model ? { model: child.model ?? own?.model } : {}),
          state, ...(queued ? { queued } : {}), startedAt: child.startedAt, ...(child.endedAt ?? own?.endedAt ? { endedAt: child.endedAt ?? own?.endedAt } : {}), runId: child.subRunId,
          preview: previewOf(state, { live: child.lastAction, report: child.summary, error: child.summary, own }),
          ...(open(state) && child.lastAction !== undefined ? { live: child.lastAction } : {}),
          tokens: total(child.tokens ?? own?.tokens), steps: stepCount(own), depth, children: below(child.subRunId, state),
        });
      }
    } else if (step.subRunId) {
      const own = view.runs[step.subRunId];
      // In the background the step closes as soon as the helper is started, so the job says how the helper stands.
      const job = jobOf.get(step.subRunId);
      const state = job ? jobState(job, own) : pieceState(live, step.status, own?.status);
      const botId = botOfRole(step.subRole, step.subBotId);
      const ended = job ? job.endedAt ?? own?.endedAt : own?.endedAt ?? step.endedAt;
      listed.add(step.subRunId);
      out.push({
        id: step.id, kind: job ? "helper" : step.virtual === "handoff" ? "hand-off" : "sub-task",
        name: step.subBotTitle?.trim() || botTitle(botId) || roleName(step.subRole) || (job ? "Background helper" : "Helper"), task: givenTask(step) ?? (own?.title?.trim() || step.title), ...(givenTitle(step) ? { title: givenTitle(step) } : {}),
        ...(step.subRole ? { role: step.subRole } : {}), ...(botId ? { botId } : {}), ...(own?.model ? { model: own.model } : {}),
        state, startedAt: own?.startedAt ?? step.startedAt, ...(ended ? { endedAt: ended } : {}), runId: step.subRunId,
        preview: previewOf(state, { live: step.summary, report: reportText(step), error: step.error, own }),
        ...(open(state) && step.summary !== undefined ? { live: step.summary } : {}),
        tokens: total(own?.tokens ?? step.tokens), steps: stepCount(own), depth, children: below(step.subRunId, state),
      });
    }
  }
  for (const job of run.childJobs ?? []) {
    if (job.runId && listed.has(job.runId)) continue;
    const own = job.runId ? view.runs[job.runId] : undefined;
    const state = jobState(job, own);
    out.push({
      id: job.id, kind: "helper", name: "Background helper", task: own?.title?.trim() || own?.prompt?.trim() || "Background helper",
      ...(own?.model ? { model: own.model } : {}), state, startedAt: job.startedAt, ...(job.endedAt ? { endedAt: job.endedAt } : {}), ...(job.runId ? { runId: job.runId } : {}),
      preview: previewOf(state, { own }), tokens: total(own?.tokens), steps: stepCount(own), depth, children: below(job.runId, state),
    });
  }
  return out;
}

function reportText(step: Step): string | undefined {
  const out = step.output;
  if (out && typeof out === "object" && "report" in out && typeof (out as { report: unknown }).report === "string") return (out as { report: string }).report;
  return undefined;
}

/**
 * Every sub-agent under this run, as a tree in the order they were started. A piece is called going only while the run
 * above it is being driven (the engine never corrects a child's record when its process dies).
 */
export function runFamily(view: FamilyView, run: Run | undefined, now: number): AgentNode[] {
  if (!run) return [];
  return nodesOf(view, run, starterLive(view, run, now), 1, new Set());
}

/** The tree as rows, parents before their children. */
export function flatFamily(nodes: readonly AgentNode[]): AgentNode[] {
  return nodes.flatMap((n) => [n, ...flatFamily(n.children)]);
}

/** The runs of the family this view has not loaded yet, so their steps and what they started can be read. */
export function familyUnloaded(view: Pick<FamilyView, "runs">, nodes: readonly AgentNode[]): string[] {
  return flatFamily(nodes).flatMap((n) => (n.runId && !view.runs[n.runId] ? [n.runId] : []));
}

export const agentGoing = (node: Pick<AgentNode, "state">): boolean => open(node.state);

/** `going` counts every piece still open; `waiting` is how many of those are held on the person. */
export interface FamilyCounts { total: number; going: number; waiting: number; done: number; failed: number; other: number }

export function familyCounts(nodes: readonly AgentNode[]): FamilyCounts {
  const all = flatFamily(nodes);
  const going = all.filter(agentGoing).length;
  const done = all.filter((n) => n.state === "done").length;
  const failed = all.filter((n) => n.state === "failed" || n.state === "lost").length;
  const waiting = all.filter((n) => n.state === "waiting" && !n.queued).length;
  return { total: all.length, going, waiting, done, failed, other: all.length - going - done - failed };
}

/** The family in a line: "1 waiting for you · 2 working · 3 done · 1 failed". Empty when there is no one. */
export function familyLine(counts: FamilyCounts): string {
  const parts: string[] = [];
  if (counts.waiting) parts.push(`${counts.waiting} waiting for you`);
  if (counts.going - counts.waiting > 0) parts.push(`${counts.going - counts.waiting} working`);
  if (counts.done) parts.push(`${counts.done} done`);
  if (counts.failed) parts.push(`${counts.failed} failed`);
  if (counts.other) parts.push(`${counts.other} stopped`);
  return parts.join(" · ");
}

/**
 * The children of a parallel step in a line, in the family's own words: "1 working · 1 queued · 3 done · 1 failed". A
 * failed child is said as failed, never folded into "finished". Empty when there are none.
 */
export function fanoutLine(children: readonly { status: string }[]): string {
  const n = (...of: string[]) => children.filter((k) => of.includes(k.status)).length;
  const parts: string[] = [];
  const add = (count: number, word: string) => { if (count) parts.push(`${count} ${word}`); };
  add(n("running"), "working");
  add(n("needs-answer"), "waiting for your answer");
  add(n("waiting"), "queued");
  add(n("done"), "done");
  add(n("error"), "failed");
  add(n("stopped", "interrupted"), "stopped");
  add(n("unconfirmed"), "unconfirmed");
  return parts.join(" · ");
}

/**
 * The Agents tab's label: "Agents · 5" for how many the list holds (the same rows the list shows, the same pieces the
 * strip's line counts), else "Agents". Who waits on the person is a mark beside it (`agentsTabWaiting`), not another
 * number, so the tab stays short and its number never means two things.
 */
export function agentsTabLabel(counts: Pick<FamilyCounts, "total">): string {
  return counts.total > 0 ? `Agents · ${counts.total}` : "Agents";
}

/** What the tab's attention mark says aloud: "1 waiting for you", or nothing while no one waits. */
export function agentsTabWaiting(counts: Pick<FamilyCounts, "waiting">): string {
  return counts.waiting > 0 ? `${counts.waiting} waiting for you` : "";
}

/**
 * What a piece's elapsed time is, in the words that go before it: "Working for" while it runs, "Waiting for" while it
 * is held on the person, "Queued" (with no time: it has not begun) while it waits for a slot, "Took" once it ended.
 * The detail's fact uses it as its label; the row and the chip show the same time (`agentElapsed`), with this as its
 * tooltip, so the three never disagree.
 */
export function agentElapsedLabel(node: Pick<AgentNode, "state" | "queued">): "Working for" | "Waiting for" | "Queued" | "Took" {
  if (node.queued) return "Queued";
  if (node.state === "waiting") return "Waiting for";
  return node.state === "running" ? "Working for" : "Took";
}

/** A piece's state in a word, for a row's trailing label. */
export const AGENT_STATE_WORD: Record<StartedState, string> = { running: "Working", waiting: "Waiting for you", done: "Done", failed: "Failed", stopped: "Stopped", interrupted: "Interrupted", lost: "Lost" };

/** A piece's state in a word: one waiting for a slot is queued, one waiting on the person says so. */
export const agentStateWord = (node: Pick<AgentNode, "state" | "queued">): string => (node.queued ? "Queued" : AGENT_STATE_WORD[node.state]);

/** Going pieces first (a parent counts as going while anything under it is), then the order they were started in. */
export function sortFamily(nodes: readonly AgentNode[]): AgentNode[] {
  const active = (n: AgentNode): boolean => agentGoing(n) || n.children.some(active);
  return nodes
    .map((n, i) => ({ n: { ...n, children: sortFamily(n.children) }, i, a: active(n) }))
    .sort((x, y) => Number(y.a) - Number(x.a) || x.i - y.i)
    .map((x) => x.n);
}

/** Elapsed time, compact: "42s", "3m 07s", "1h 05m". */
export function elapsedWords(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** How long something took, for a piece that has ended: "under 1s" where the whole of it was less than a second. */
export function tookWords(ms: number): string {
  return ms < 1000 ? "under 1s" : elapsedWords(ms);
}

/**
 * The role to show beside a piece's name, or nothing where it would only repeat the name: a role's own sub-agent is
 * named by its role already. A bot delegated with a role, or a piece with no role (its kind then), is told apart.
 */
export function rolePill(name: string, word: string | undefined): string | undefined {
  const w = word?.trim();
  return w && w.toLowerCase() !== name.trim().toLowerCase() ? w : undefined;
}
