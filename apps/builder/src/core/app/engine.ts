// Orchestrator for the html app engine (build plan §1.12, with plan-review item 10). One `runTurn`
// takes the person's ask from request to committed snapshot: stream the reply, parse it, apply edits
// or take the whole document, sanitise, check, derive capabilities, smoke-run, repair, commit.
//
// The model and the smoke run are injected, so tests drive the whole loop with fakes and no DOM.
// Repairs are bounded: one turn for edit blocks that did not fit, a cut-off first reply gets one
// retry, and errors from the checks or the smoke run get at most two. After that what works is kept
// with status `failed`. A stop (the signal aborts) commits nothing and hands the ask back.
import type { ModelChunk } from "@mini/sdk";
import type { AppDraft, CapDraft, Draft, TurnStatus } from "../types";
import { checkApp } from "./check";
import { applyEdits, type EditFailure, preferFullDocument } from "./edits";
import { type AppHeader, parseReply } from "./format";
import { commit, MAX_PLAN_CHARS, withApp } from "./history";
import { patternText, pickPatterns } from "./patterns";
import { appSites, deriveCaps } from "./permissions";
import {
  CHANGE_PLAN_MAX_TOKENS,
  changePlanMessages,
  cleanChangePlan,
  clip,
  doneWhen,
  isLargeChange,
  planQuestion,
  REVIEW_MAX_TOKENS,
  reviewHolds,
  reviewMessages,
  storedBrief,
} from "./plan";
import { splitPointed } from "../point";
import { type AskedUse, type CatalogAction, addedUses as addedCrossApp, catalogText, useProblems } from "./crossApp";
import {
  BRIEF_MAX_TOKENS,
  briefMessages,
  cleanBrief,
  createMessages,
  editMessages,
  isSmallMemory,
  maxTokens,
  PLANNING_THINKING,
  type PromptMessage,
  REQUEST_OPTIONS,
  type Repair,
  type RepairProblem,
  repairMessages,
  SMALL_MEMORY_NOTE,
  SMALL_MEMORY_SOURCE_BYTES,
  type Thinking,
} from "./prompt";
import { STEPS_ASK_CHANGE, STEPS_ASK_NEW, type StepsRead, stepReader, stripSteps } from "../planSteps";
import { approvalAsks } from "./reach";
import { sanitize } from "./sanitize";
import { type AppUse, addedUses as addedDeclaredUses, checkUses, effectiveUses, usesCapabilities } from "./uses";

/** Options for one model request. `temperature` is `REQUEST_OPTIONS`; `thinking` is on for planning turns only. */
export interface ModelOptions {
  maxTokens: number;
  signal: AbortSignal;
  temperature: number;
  thinking: Thinking;
}

/** Streams one reply. Wraps `mini.model.complete` in the app; a fake in tests. */
export type EngineModel = (messages: PromptMessage[], options: ModelOptions) => AsyncIterable<ModelChunk>;

/** A problem the smoke run found. Only errors (no `severity`, or `"error"`) start a repair. */
export interface SmokeProblem extends RepairProblem {
  severity?: "error" | "warn";
}

export interface TurnRequest {
  draft: Draft;
  ask: string;
  model: EngineModel;
  signal: AbortSignal;
  /** One plain progress line at a time, for the thread. */
  emit: (line: string) => void;
  /** Runs the app in a hidden frame (§1.10). Absent: no smoke run. */
  smoke?: (html: string, signal: AbortSignal) => Promise<readonly SmokeProblem[]>;
  /**
   * Asked when an edit gives the app a capability it did not have (§1.7), and when a new app or an edit
   * reaches the internet (one `net.fetch:<site>` per new website), uses the AI model (which Mini does
   * not grant without asking), or declares a use with hosts or folders (core/app/uses.ts): true is Allow,
   * false is Not now, which drops the turn. Absent: it is kept.
   * `asks` is the detail of the declared-use asks (hosts, folders, reason) for the words the person reads.
   */
  approve?: (added: readonly string[], asks: readonly CapDraft[]) => Promise<boolean>;
  /** The model's context window from `mini.models.catalog()`, when known (§1.4). */
  contextWindow?: number;
  /** App notes (Labs): the person's notes for this app, sent below the change. Absent or empty: nothing is added. */
  appNotes?: readonly string[];
  /**
   * Plan first: before a new app is written, one extra model turn works the request out into a full build brief (the
   * use case, the data, each feature, what Mini offers for it), and the app is written from that. Only for a new app
   * and never for a small-memory model. A plan that fails or says nothing is skipped; the build goes on without it.
   */
  plan?: boolean;
  /**
   * With `plan`: the planner may answer a new app's request with one question in place of a plan, when the request cannot
   * be built sensibly without it. Nothing is written then; the result carries `question` and hands the ask back. Never
   * for a small-memory model. Absent: the planner decides everything itself.
   */
  clarify?: boolean;
  /**
   * The question the planner asked last time. `ask` is then the person's first words with their answer under them
   * (`withAnswer` in plan.ts), and the planner may not ask again, whatever `clarify` says.
   */
  answered?: string;
  /**
   * Check against the plan: once the app passes the checks and the smoke run, one more model turn reads it against the
   * plan's DONE WHEN list and may fix what is missing. The fix is kept only when it applies cleanly and the app still
   * passes; otherwise the app stays as it was. Skipped with no plan, for a small-memory model, and for a file too large
   * to send inside the token budget.
   */
  review?: boolean;
  /** Examples by use case: add the one or two structural patterns that fit the request (patterns.ts) to a new app's prompt. */
  patterns?: boolean;
  /** Called once with the plan this turn was made from (the brief, or a large change's plan), as soon as it is known. */
  onPlan?: (plan: string) => void;
  /**
   * Cross-app data (core/app/crossApp.ts): the read-only actions of other apps on this Mini. The planner is shown them,
   * and an app may `mini.use` only these. Absent: every `mini.use` is a problem the model is asked to take out.
   */
  actions?: readonly CatalogAction[];
  /**
   * Asked before an app that reads from other apps' actions it did not read from before is kept, a new app included:
   * true is Allow, false is Not now, which drops the turn. Absent: it is kept (Mini's install review still asks).
   */
  approveUses?: (added: readonly AskedUse[]) => Promise<boolean>;
  /**
   * Watch it work (Labs): the reply so far, each time more of it arrives, for every reply that writes or repairs the app
   * (not the planning or review turns). `round` counts those replies from 1. Absent: nothing is called.
   */
  onReply?: (text: string, round: number) => void;
  /**
   * Watch it work (Labs): the SEARCH texts of the edits the person said to leave out while the reply was arriving. Read
   * when each reply is put together; an edit whose SEARCH text is in it is dropped. When every edit of a reply is left
   * out, nothing is changed and the ask is handed back as a stop. Absent: every edit is applied.
   */
  leave?: () => ReadonlySet<string>;
  /**
   * Steps made for each build (Labs, `labsPlanSteps`; core/planSteps.ts): the writing reply is asked to plan its own steps on
   * an `@@STEPS` line and mark each with `@@STEP n`, and this hears what the reply says so far as it streams (only the
   * person's own writing reply; never a plan, review or repair turn). The lines are taken out before the reply is used.
   * Not asked of a small-memory model. Absent: the request and the reply are exactly as before.
   */
  steps?: (read: StepsRead) => void;
}

export interface TurnResult {
  draft: Draft;
  status: TurnStatus;
  /** False when nothing was saved: a stop, Not now, or a reply that left nothing to keep. */
  committed: boolean;
  /** The ask, handed back so the composer can refill, whenever nothing was committed. */
  ask?: string;
  /** What is still wrong when `status` is `failed`. */
  problems: RepairProblem[];
  /** Plain notes for the person (the small-memory note, what the sanitiser changed). */
  notes: string[];
  /** The planner's one question, when it asked in place of planning (`clarify`). Nothing was committed; `ask` is handed back. */
  question?: string;
  /** Watch it work: the SEARCH texts of edits that were really left out, so the person is told only what is true. */
  leftOut?: string[];
}

/** The host refused the model call: no grant, not declared, or an organisation rule. */
export class ModelAccessError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ModelAccessError";
    this.code = code;
  }
}

/** Error codes from `complete()` that mean the person must change a setting, not retry (plan-review 10). */
export const ACCESS_CODES: ReadonlySet<string> = new Set(["capability_not_granted", "capability_not_declared", "denied_by_rule"]);

export const PROGRESS = {
  reading: "Reading your request…",
  planning: "Reading your request and planning the app…",
  planningChange: "Reading your request and planning the change…",
  reviewing: "Checking the app against the plan…",
  reviewFix: "Fixing what the plan asked for…",
  writing: "Writing the app…",
  editMiss: "Fixing an edit that didn't fit…",
  done: "Done",
} as const;

/** Most repair turns for errors from the checks or the smoke run. */
export const MAX_PROBLEM_REPAIRS = 2;
/** Steps made for each build: the press hears about more ink each time this many more characters arrive. */
const STEPS_INK_EVERY = 400;
/** A "Writing the app… (N lines)" line is emitted each time this many more characters arrive. */
const PROGRESS_EVERY_CHARS = 2048;

const writingLines = (lines: number) => `${PROGRESS.writing} (${lines} ${lines === 1 ? "line" : "lines"})`;
const fixingProblem = (message: string) => `Fixing a problem: ${message}`;

class Stopped extends Error {}

/** A document or edits that could be read, ready for the checks. */
interface Candidate {
  html: string;
  header: AppHeader;
  say?: string;
  fixes: readonly string[];
  /** Declarations in the reply that were refused (core/app/uses.ts), each a sentence the model can act on. */
  useProblems: readonly string[];
}

/** The source a reply's edit blocks apply to. Absent on the first turn. */
type Base = Pick<AppDraft, "header" | "html">;

/** A reply read against its base: a candidate, or what went wrong and the one repair worth asking for. */
type Interpreted =
  | { ok: true; candidate: Candidate }
  | { ok: false; problems: RepairProblem[]; retry?: { repair: Repair; base?: Base }; allLeft?: boolean };

const NOTHING_LEFT: ReadonlySet<string> = new Set();

export async function runTurn(request: TurnRequest): Promise<TurnResult> {
  const { draft, ask, signal } = request;
  if (draft.visual) throw new Error("This draft was made in the visual studio, so it cannot also hold an html app.");
  const app = draft.app;
  const notes: string[] = [];
  // Watch it work: each reply that writes the app is shown as it arrives, and the edits the person left out are dropped.
  let round = 0;
  const leftOut: string[] = [];
  const watched = () => {
    round += 1;
    const r = round;
    // With Steps made for each build on too, the step lines are not part of what is watched.
    return request.onReply ? (text: string) => request.onReply?.(request.steps ? stripSteps(text) : text, r) : undefined;
  };
  const leave = () => request.leave?.() ?? NOTHING_LEFT;
  const unchanged = (status: TurnStatus, problems: RepairProblem[] = []): TurnResult => ({
    draft,
    status,
    committed: false,
    ask,
    problems,
    notes,
  });

  try {
    request.emit(PROGRESS.reading);
    if (isSmallMemory(request.contextWindow)) {
      notes.push(SMALL_MEMORY_NOTE);
      if (app && bytes(app.html) > SMALL_MEMORY_SOURCE_BYTES) {
        return unchanged("failed", [
          { code: "html.size", message: `${SMALL_MEMORY_NOTE} This app is over ${SMALL_MEMORY_SOURCE_BYTES / 1024} KB, so choose a larger model to change it.` },
        ]);
      }
    }

    const current = app?.html ?? "";
    const small = isSmallMemory(request.contextWindow);
    const planning = Boolean(request.plan) && !small;
    // The plan the app is built from (a new app) or already has (a change), and the plan of this change when it is large.
    let brief: string | undefined;
    let changePlan: string | undefined;
    if (!app && planning) {
      const planned = await planBrief(request);
      if (planned.question) return { ...unchanged("stopped"), question: planned.question };
      brief = planned.brief;
    } else if (app && !small) {
      brief = storedBrief(app);
      if (planning && brief && isLargeChange(splitPointed(ask).said)) changePlan = await planChange(request, brief);
    }
    /** What this turn keeps as its plan: the brief of a new app, or the plan of a large change. */
    const plan = app ? changePlan : brief;
    if (plan) request.onPlan?.(plan);
    let sent = app
      ? editMessages({ header: app.header, turns: app.turns.slice(0, app.head + 1) }, current, ask, request.appNotes, {
          ...(brief ? { brief } : {}),
          ...(changePlan ? { change: changePlan } : {}),
        })
      : createMessages(ask, request.appNotes, brief, request.patterns && !small ? pickPatterns(ask, brief).map(patternText) : undefined);
    // Steps made for each build: the writing reply plans its own steps. Its lines are stripped from every reply of this turn.
    const strip = Boolean(request.steps);
    if (request.steps && !small) sent = withAsk(sent, app ? STEPS_ASK_CHANGE : STEPS_ASK_NEW);
    let reply = await stream(request, sent, current, true, undefined, undefined, watched());
    let fixes = 0;

    // Read the reply. A cut-off first reply gets one retry; edits that miss get one repair turn.
    let read = interpret(reply, app, leave(), leftOut, strip);
    if (!read.ok && read.allLeft) return unchanged("stopped");
    if (!read.ok && read.retry) {
      if (read.retry.repair.kind === "edit-miss") request.emit(PROGRESS.editMiss);
      sent = repairMessages(sent, reply, read.retry.repair);
      reply = await stream(request, sent, read.retry.base?.html ?? current, false, undefined, undefined, watched());
      fixes += 1;
      read = interpret(reply, read.retry.base, leave(), leftOut, strip);
      if (!read.ok && read.allLeft) return unchanged("stopped");
    }
    if (!read.ok) return unchanged("failed", read.problems);

    // Sanitise, check and smoke-run; errors get up to two repair turns.
    let candidate = clean(read.candidate, notes);
    let problems = await findProblems(request, candidate);
    for (let round = 0; problems.length > 0 && round < MAX_PROBLEM_REPAIRS; round += 1) {
      request.emit(fixingProblem(problems[0].message));
      sent = repairMessages(sent, reply, { kind: "problems", problems });
      reply = await stream(request, sent, candidate.html, false, undefined, undefined, watched());
      fixes += 1;
      const next = interpret(reply, { header: candidate.header, html: candidate.html }, leave(), leftOut, strip);
      if (!next.ok) continue; // The repair did not fit; the last good candidate stands.
      candidate = clean({ ...next.candidate, say: candidate.say ?? next.candidate.say }, notes);
      problems = await findProblems(request, candidate);
    }

    // Check against the plan: one bounded turn, only for an app that already works. What it changes is kept only when it
    // applies cleanly and the app still passes.
    if (request.review && plan && !small && problems.length === 0) {
      const better = await reviewAgainstPlan(request, candidate, plan, notes);
      if (better) {
        candidate = better;
        fixes += 1;
      }
    }

    // Capabilities come from the code, never from the model's header.
    // What was allowed before is what the app's current file uses, not what its header remembers: after an undo the
    // header may still list a permission the file no longer uses, and adding it again must ask again.
    const prev = app ? deriveCaps(app.html, [], []).caps : [];
    const caps = deriveCaps(candidate.html, [ask], prev, app ? appSites(app.html) : []);
    // Cross-app data: an app that still names an action it may not read from is never kept, because the ids in its code
    // become its manifest. Checked before anything is asked, so the person never allows a turn that is then dropped.
    // An action the app already read from stays allowed while the list of actions cannot be read.
    const refused = useProblems(candidate.html, request.actions, app?.html);
    if (refused.length > 0) return unchanged("failed", refused);
    // What the app declares in its header and really calls (core/app/uses.ts): the manifest keeps only the uses both
    // halves agree on, and each one new since the app's current file is asked about with its reason and hosts.
    const declared = effectiveUses(candidate.html, candidate.header.uses);
    const newUses = addedDeclaredUses(declared, app ? effectiveUses(app.html, app.header.uses) : []);
    const reachAsks = usesCapabilities(declared.filter((use) => newUses.includes(use.id)));
    const asks = [...approvalAsks(caps, Boolean(app)), ...reachAsks.map((c) => c.id)];
    if (asks.length > 0 && request.approve && !(await request.approve(asks, reachAsks))) return unchanged("stopped");
    const uses = addedCrossApp(app?.html, candidate.html, request.actions);
    if (uses.length > 0 && request.approveUses && !(await request.approveUses(uses))) return unchanged("stopped");
    check(signal);

    const status: TurnStatus = problems.length > 0 ? "failed" : "done";
    let next: AppDraft;
    try {
      next = await commit(app, {
        html: candidate.html,
        header: withUses({ ...candidate.header, permissions: caps.caps }, declared),
        ask,
        ...(candidate.say ? { say: candidate.say } : {}),
        status,
        fixes,
        added: [...caps.added, ...newUses],
        reply: strip ? stripSteps(reply) : reply,
        ...(plan ? { plan } : {}),
      });
    } catch (e) {
      return unchanged("failed", [...problems, { code: "html.size", message: (e as Error).message }]);
    }
    request.emit(PROGRESS.done);
    return {
      draft: withApp(draft, next),
      status,
      committed: true,
      problems: status === "failed" ? problems : [],
      notes,
      ...(leftOut.length ? { leftOut } : {}),
    };
  } catch (e) {
    if (e instanceof Stopped || signal.aborted) return unchanged("stopped");
    throw e;
  }
}

/**
 * The planning turn (plan first): the request worked out into a build brief, or, when the request allows it, the one
 * question the planner needs answered first. A stop or a refusal from the host ends the turn as it would on any request;
 * any other failure, or a reply with no plan in it, gives neither and the app is written from the request alone.
 */
async function planBrief(request: TurnRequest): Promise<{ brief?: string; question?: string }> {
  request.emit(PROGRESS.planning);
  // One question at most, ever: an ask that already carries an answer may not be met with another.
  const mayAsk = Boolean(request.clarify) && !request.answered;
  try {
    const messages = briefMessages(request.ask, request.appNotes, { mayAsk, ...(request.answered ? { answered: request.answered } : {}) }, catalogText(request.actions, request.ask));
    const reply = await stream(request, messages, "", false, BRIEF_MAX_TOKENS, PLANNING_THINKING);
    const question = mayAsk ? planQuestion(reply) : null;
    if (question) return { question };
    const brief = cleanBrief(reply);
    return brief ? { brief: clip(brief, MAX_PLAN_CHARS) } : {};
  } catch (e) {
    if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted) throw e;
    return {};
  }
}

/**
 * The planning turn before a large change: a short plan that fits the change into the app's brief. Bounded and skippable
 * like `planBrief`: a failure or an empty reply gives undefined, and the change is made from the person's words alone.
 */
async function planChange(request: TurnRequest, brief: string): Promise<string | undefined> {
  request.emit(PROGRESS.planningChange);
  try {
    const reply = await stream(request, changePlanMessages(brief, request.ask, request.appNotes), "", false, CHANGE_PLAN_MAX_TOKENS, PLANNING_THINKING);
    return cleanChangePlan(reply) ?? undefined;
  } catch (e) {
    if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted) throw e;
    return undefined;
  }
}

/**
 * The review turn: the plan's DONE WHEN statements and the file, answered with "all hold" or with edit blocks. Gives the
 * fixed candidate only when the edits apply cleanly and the result still passes the checks and the smoke run; anything
 * else (nothing to check, a file too large for the budget, a failed request, edits that miss, a fix that breaks the app)
 * gives undefined and the app stays as it was.
 */
async function reviewAgainstPlan(request: TurnRequest, candidate: Candidate, plan: string, notes: string[]): Promise<Candidate | undefined> {
  const messages = reviewMessages(doneWhen(plan), candidate.html);
  if (!messages) return undefined;
  request.emit(PROGRESS.reviewing);
  try {
    const reply = await stream(request, messages, candidate.html, false, REVIEW_MAX_TOKENS);
    if (reviewHolds(reply)) return undefined;
    const parsed = parseReply(reply);
    if (parsed.kind !== "edits") return undefined;
    const edited = applyEdits(candidate.html, parsed.blocks);
    if (!edited.ok) return undefined;
    request.emit(PROGRESS.reviewFix);
    const found: string[] = [];
    const fixed = clean({ ...candidate, html: edited.html }, found);
    if (fixed.html === candidate.html || (await findProblems(request, fixed)).length > 0) return undefined;
    for (const note of found) if (!notes.includes(note)) notes.push(note);
    return fixed;
  } catch (e) {
    if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted) throw e;
    return undefined;
  }
}

/** Stream one reply, emitting progress on the person's own turn. Model errors are thrown. */
async function stream(
  request: TurnRequest,
  messages: PromptMessage[],
  source: string,
  progress: boolean,
  limit = maxTokens(source),
  thinking: Thinking = REQUEST_OPTIONS.thinking,
  onText?: (text: string) => void,
): Promise<string> {
  const { signal } = request;
  check(signal);
  let text = "";
  let shown = 0;
  // Steps made for each build: the person's own writing reply is read for its steps as it streams.
  const steps = progress ? request.steps : undefined;
  const reader = steps ? stepReader() : undefined;
  let told: StepsRead | undefined;
  const tell = (now: StepsRead) => {
    if (!steps || (told && told.plan === now.plan && told.at === now.at && told.marked === now.marked && now.ink - told.ink < STEPS_INK_EVERY)) return;
    told = now;
    steps(now);
  };
  try {
    for await (const chunk of request.model(messages, { ...REQUEST_OPTIONS, thinking, maxTokens: limit, signal })) {
      check(signal);
      if (chunk.type === "error") throw modelError(chunk.error?.code, chunk.error?.message ?? chunk.message);
      if (chunk.type !== "text") continue;
      if (progress && text === "" && chunk.text !== "") request.emit(PROGRESS.writing);
      text += chunk.text;
      onText?.(text);
      if (reader) tell(reader.push(chunk.text));
      if (progress && text.length - shown >= PROGRESS_EVERY_CHARS) {
        shown = text.length - (text.length % PROGRESS_EVERY_CHARS);
        request.emit(writingLines(text.split("\n").length));
      }
    }
  } catch (e) {
    if (signal.aborted) throw new Stopped();
    if (e instanceof ModelAccessError) throw e;
    const code = (e as { code?: unknown } | null)?.code;
    if (typeof code === "string" && ACCESS_CODES.has(code)) throw modelError(code, (e as Error).message);
    throw e;
  }
  check(signal);
  // The last of the ink, so the press ends on what was really written.
  if (reader && steps && told?.ink !== reader.read().ink) {
    told = reader.read();
    steps(told);
  }
  return text;
}

/** `messages` with `ask` added under the last message the person sent (Steps made for each build). */
function withAsk(messages: PromptMessage[], ask: string): PromptMessage[] {
  const last = messages.map((m) => m.role).lastIndexOf("user");
  return messages.map((m, i) => (i === last ? { ...m, content: `${m.content}\n\n${ask}` } : m));
}

function modelError(code: string | undefined, message: string | undefined): Error {
  const text = message?.trim() || "The model could not answer.";
  return code && ACCESS_CODES.has(code) ? new ModelAccessError(code, text) : new Error(text);
}

function check(signal: AbortSignal): void {
  if (signal.aborted) throw new Stopped();
}

/**
 * Turn a reply into a candidate. With a `base`, edit blocks apply to it; a whole document may still win (§1.3). With `strip`,
 * the reply's step lines (core/planSteps.ts) are taken out first.
 */
function interpret(raw: string, base: Base | undefined, leave: ReadonlySet<string> = NOTHING_LEFT, leftOut: string[] = [], strip = false): Interpreted {
  const reply = strip ? stripSteps(raw) : raw;
  const whole = base ? preferFullDocument(base.html, reply) : null;
  const parsed = parseReply(whole ?? reply);
  // Watch it work: the edits the person said to leave out are dropped before any is applied.
  if (parsed.kind === "edits" && leave.size > 0) {
    const kept = parsed.blocks.filter((b) => !leave.has(b.search));
    for (const b of parsed.blocks) if (leave.has(b.search) && !leftOut.includes(b.search)) leftOut.push(b.search);
    if (kept.length === 0) return { ok: false, problems: [], allLeft: true };
    parsed.blocks = kept;
  }
  switch (parsed.kind) {
    case "full":
      return { ok: true, candidate: { html: parsed.html, header: parsed.header, say: parsed.say, fixes: parsed.fixes, useProblems: parsed.useProblems ?? [] } };
    case "edits": {
      if (!base) return { ok: false, problems: [{ code: "format.no-html", message: "The reply changed an app that does not exist yet." }] };
      const result = applyEdits(base.html, parsed.blocks);
      // An `@@USES` line replaces the list; without one the app keeps what it declared.
      const header = parsed.uses ? withUses(base.header, parsed.uses) : base.header;
      if (result.ok) return { ok: true, candidate: { html: result.html, header, say: parsed.say, fixes: [], useProblems: parsed.useProblems ?? [] } };
      return {
        ok: false,
        problems: result.failures.map(missProblem),
        retry: { repair: { kind: "edit-miss", failures: result.failures }, base: { header: base.header, html: result.partial } },
      };
    }
    case "error": {
      const problems = [{ code: `format.${parsed.code}`, message: parsed.detail }];
      // Only the first reply of a new app is asked again in full (§1.4).
      return parsed.code === "truncated" && !base ? { ok: false, problems, retry: { repair: { kind: "truncated" } } } : { ok: false, problems };
    }
  }
}

function missProblem(miss: EditFailure): RepairProblem {
  const which = `Edit ${miss.block + 1}`;
  return miss.code === "ambiguous"
    ? { code: "edit.ambiguous", message: `${which} matched more than one place.` }
    : { code: "edit.not-found", message: `${which} did not match the app.` };
}

/** `header` with `uses` as its declared list; the field is left out when the list is empty. */
function withUses(header: AppHeader, uses: readonly AppUse[]): AppHeader {
  const { uses: _old, ...rest } = header;
  return uses.length > 0 ? { ...rest, uses: [...uses] } : rest;
}

/** Sanitise a candidate (§1.5) and keep the notes for the person. */
function clean(candidate: Candidate, notes: string[]): Candidate {
  const result = sanitize(candidate.html);
  for (const note of result.notes) if (!notes.includes(note)) notes.push(note);
  return { ...candidate, html: result.html };
}

/** Errors from the checks (§1.6) and the smoke run (§1.10). Warnings never start a repair. */
async function findProblems(request: TurnRequest, candidate: Candidate): Promise<RepairProblem[]> {
  const found: RepairProblem[] = checkApp(candidate.html, candidate.header, candidate.fixes)
    .filter((problem) => problem.severity === "error")
    .map(({ severity: _severity, ...problem }) => problem);
  found.push(...useProblems(candidate.html, request.actions, request.draft.app?.html));
  found.push(...checkUses(candidate.html, candidate.header.uses, candidate.useProblems));
  if (found.length > 0 || !request.smoke) return found;
  check(request.signal);
  const smoked = await request.smoke(candidate.html, request.signal);
  check(request.signal);
  return smoked.filter((problem) => problem.severity !== "warn").map(({ severity: _severity, ...problem }) => problem);
}

const bytes = (text: string): number => new TextEncoder().encode(text).length;
