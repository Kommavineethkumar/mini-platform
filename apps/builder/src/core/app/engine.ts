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
import { commit, withApp } from "./history";
import { deriveCaps } from "./permissions";
import {
  BRIEF_MAX_TOKENS,
  briefMessages,
  cleanBrief,
  createMessages,
  editMessages,
  isSmallMemory,
  maxTokens,
  type PromptMessage,
  REQUEST_OPTIONS,
  type Repair,
  type RepairProblem,
  repairMessages,
  SMALL_MEMORY_NOTE,
  SMALL_MEMORY_SOURCE_BYTES,
} from "./prompt";
import { sanitize } from "./sanitize";
import { type AppUse, addedUses, checkUses, effectiveUses, usesCapabilities } from "./uses";

/** Options for one model request. `temperature` and `thinking` are `REQUEST_OPTIONS`. */
export interface ModelOptions {
  maxTokens: number;
  signal: AbortSignal;
  temperature: number;
  thinking: "off";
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
   * Asked when an edit gives the app a capability it did not have (§1.7), and when a new app reaches outside itself
   * (core/app/uses.ts): true is Allow, false is Not now, which drops the change. Absent: the change is kept.
   * `added` is the ids; `asks` is the same requests in full (hosts, folders, reason) for the words the person reads.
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
  writing: "Writing the app…",
  editMiss: "Fixing an edit that didn't fit…",
  done: "Done",
} as const;

/** Most repair turns for errors from the checks or the smoke run. */
export const MAX_PROBLEM_REPAIRS = 2;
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
  | { ok: false; problems: RepairProblem[]; retry?: { repair: Repair; base?: Base } };

export async function runTurn(request: TurnRequest): Promise<TurnResult> {
  const { draft, ask, signal } = request;
  if (draft.visual) throw new Error("This draft was made in the visual studio, so it cannot also hold an html app.");
  const app = draft.app;
  const notes: string[] = [];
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
    const brief = !app && request.plan && !isSmallMemory(request.contextWindow) ? await planBrief(request) : undefined;
    let sent = app
      ? editMessages({ header: app.header, turns: app.turns.slice(0, app.head + 1) }, current, ask, request.appNotes)
      : createMessages(ask, request.appNotes, brief);
    let reply = await stream(request, sent, current, true);
    let fixes = 0;

    // Read the reply. A cut-off first reply gets one retry; edits that miss get one repair turn.
    let read = interpret(reply, app);
    if (!read.ok && read.retry) {
      if (read.retry.repair.kind === "edit-miss") request.emit(PROGRESS.editMiss);
      sent = repairMessages(sent, reply, read.retry.repair);
      reply = await stream(request, sent, read.retry.base?.html ?? current, false);
      fixes += 1;
      read = interpret(reply, read.retry.base);
    }
    if (!read.ok) return unchanged("failed", read.problems);

    // Sanitise, check and smoke-run; errors get up to two repair turns.
    let candidate = clean(read.candidate, notes);
    let problems = await findProblems(request, candidate);
    for (let round = 0; problems.length > 0 && round < MAX_PROBLEM_REPAIRS; round += 1) {
      request.emit(fixingProblem(problems[0].message));
      sent = repairMessages(sent, reply, { kind: "problems", problems });
      reply = await stream(request, sent, candidate.html, false);
      fixes += 1;
      const next = interpret(reply, { header: candidate.header, html: candidate.html });
      if (!next.ok) continue; // The repair did not fit; the last good candidate stands.
      candidate = clean({ ...next.candidate, say: candidate.say ?? next.candidate.say }, notes);
      problems = await findProblems(request, candidate);
    }

    // Storage and notifications come from the code, never from the model's header. Anything that reaches outside the app
    // must be both declared (with a reason) and called.
    const prev = app?.header.permissions ?? [];
    const caps = deriveCaps(candidate.html, [ask], prev);
    const uses = effectiveUses(candidate.html, candidate.header.uses);
    const reach = addedUses(uses, app ? effectiveUses(app.html, app.header.uses) : []);
    const added: string[] = [...caps.added, ...reach];
    // An edit asks about anything new; a new app asks only when it reaches outside itself.
    if (request.approve && (app ? added.length > 0 : reach.length > 0)) {
      const asks: CapDraft[] = [
        ...caps.added.map((id): CapDraft => ({ id, reason: "" })),
        ...usesCapabilities(uses.filter((use) => reach.includes(use.id))),
      ];
      if (!(await request.approve(added, asks))) return unchanged("stopped");
    }
    check(signal);

    const status: TurnStatus = problems.length > 0 ? "failed" : "done";
    let next: AppDraft;
    try {
      next = await commit(app, {
        html: candidate.html,
        header: withUses({ ...candidate.header, permissions: caps.caps }, uses),
        ask,
        ...(candidate.say ? { say: candidate.say } : {}),
        status,
        fixes,
        added,
        reply,
      });
    } catch (e) {
      return unchanged("failed", [...problems, { code: "html.size", message: (e as Error).message }]);
    }
    request.emit(PROGRESS.done);
    return { draft: withApp(draft, next), status, committed: true, problems: status === "failed" ? problems : [], notes };
  } catch (e) {
    if (e instanceof Stopped || signal.aborted) return unchanged("stopped");
    throw e;
  }
}

/**
 * The planning turn (plan first): the request worked out into a build brief. A stop or a refusal from the host ends the
 * turn as it would on any request; any other failure, or a reply with no plan in it, gives undefined and the app is
 * written from the request alone.
 */
async function planBrief(request: TurnRequest): Promise<string | undefined> {
  request.emit(PROGRESS.planning);
  try {
    return cleanBrief(await stream(request, briefMessages(request.ask, request.appNotes), "", false, BRIEF_MAX_TOKENS)) ?? undefined;
  } catch (e) {
    if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted) throw e;
    return undefined;
  }
}

/** Stream one reply, emitting progress on the person's own turn. Model errors are thrown. */
async function stream(request: TurnRequest, messages: PromptMessage[], source: string, progress: boolean, limit = maxTokens(source)): Promise<string> {
  const { signal } = request;
  check(signal);
  let text = "";
  let shown = 0;
  try {
    for await (const chunk of request.model(messages, { ...REQUEST_OPTIONS, maxTokens: limit, signal })) {
      check(signal);
      if (chunk.type === "error") throw modelError(chunk.error?.code, chunk.error?.message ?? chunk.message);
      if (chunk.type !== "text") continue;
      if (progress && text === "" && chunk.text !== "") request.emit(PROGRESS.writing);
      text += chunk.text;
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
  return text;
}

function modelError(code: string | undefined, message: string | undefined): Error {
  const text = message?.trim() || "The model could not answer.";
  return code && ACCESS_CODES.has(code) ? new ModelAccessError(code, text) : new Error(text);
}

function check(signal: AbortSignal): void {
  if (signal.aborted) throw new Stopped();
}

/** Turn a reply into a candidate. With a `base`, edit blocks apply to it; a whole document may still win (§1.3). */
function interpret(reply: string, base: Base | undefined): Interpreted {
  const whole = base ? preferFullDocument(base.html, reply) : null;
  const parsed = parseReply(whole ?? reply);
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
  found.push(...checkUses(candidate.html, candidate.header.uses, candidate.useProblems));
  if (found.length > 0 || !request.smoke) return found;
  check(request.signal);
  const smoked = await request.smoke(candidate.html, request.signal);
  check(request.signal);
  return smoked.filter((problem) => problem.severity !== "warn").map(({ severity: _severity, ...problem }) => problem);
}

const bytes = (text: string): number => new TextEncoder().encode(text).length;
