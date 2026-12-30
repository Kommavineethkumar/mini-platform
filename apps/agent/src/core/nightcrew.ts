// Labs: The night crew (app setting `labsNightCrew`, off by default; Settings › Labs; frontier.html#night-crew).
//
// A small team of named colleagues with roles (Wren researches, Tally keeps the books, Ode writes), a board of cards kept on
// this device, and one budget for the night in the Agent's own unit: tokens, the input and output tokens each run already
// counts (`Run.tokens`). Never money. The night runs only when the person presses "Run the night"; nothing here starts on
// a timer. In the morning the board reads as a standup: what needs you first, then one line per colleague.
//
// What a crew member may do is a NARROWER subset of what the person already allows, never more:
//  - its mode is `stricterMode(person's mode, "read")`, so it only ever reads;
//  - its tools are the read-only actions (`sideEffect: "none"`) of its own role, minus any the person's rules deny or hold;
//  - its platform cannot ask the person, start background commands, mail, hand work on or make worktrees, and has no
//    `askBudget`, so at its share of the budget the loop stops it at a checkpoint and says why (core/loop.ts `withinBudget`);
//  - a `beforeToolCall` hook denies every call that is not a read (writes, sends, deletes, hand-offs, sub-agents, questions
//    to the person). Anything that would need the person's yes is not done: it becomes a question card at the top of the
//    standup. Hooks can only tighten a call (core/gate.ts).
// The person's own rules (deny, ask) still apply on top; an allow rule is dropped, since it could only matter for a write.
// Nothing is sent or posted anywhere: a crew member's output is the text on its card (and its own chat, kept on this device).
//
// The run path is the one Playbooks and the Schedules use: the engine's `runTurn` with the view's own platform and run
// options, narrowed here (see `crewRunOptions`, `crewPlatform`, `crewHooks`).
import { evaluatePermissionRules } from "./permissions";
import { stricterMode } from "./launch";
import { ACTIVATE_TOOLS, FIND_TOOLS, READ_ONLY_VIRTUAL, READ_OUTPUT_TOOL, TODO_TOOL, TODO_UPDATE_TOOL } from "./virtual-names";
import type { TurnInput, TurnResult } from "./loop";
import type { ActionInfo, AgentHooks, AgentPlatform, PermissionRule, Run, RunOptions, WaitResult } from "./types";

/** Whether the Night crew lab is on in the Agent's saved settings. Only `true` turns it on. */
export const nightCrewOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.labsNightCrew === true;

// ---------------------------------------------------------------- the crew

export type CrewKind = "research" | "budget" | "draft";
export type CrewId = "wren" | "tally" | "ode";

export interface CrewMember {
  id: CrewId;
  name: string;
  role: string;
  /** The kind of card this colleague takes. */
  kind: CrewKind;
  /** What it may touch, in one line the board shows. */
  tools: string;
  /** Which read-only actions are its own: null for every read. Never a write, whatever this matches. */
  reads: RegExp | null;
  /** How it works, added to its prompt. */
  instructions: string;
}

const WREN: CrewMember = {
  id: "wren", name: "Wren", role: "Researcher", kind: "research",
  tools: "Reads anything you let the Agent read; changes nothing",
  reads: null,
  instructions: "You research: find, compare and check facts. Say where each fact came from. Keep the report short.",
};
const TALLY: CrewMember = {
  id: "tally", name: "Tally", role: "Bookkeeper", kind: "budget",
  tools: "Reads sheets, files and notes; changes nothing",
  reads: /(^|\.)(sheet|sheets|table|tables|capital|budget|ledger|files?|notes?|docs?|calc)(\.|$)/i,
  instructions: "You keep the books: add up, reconcile and check figures. Show your sums. Never pay, move or promise money.",
};
const ODE: CrewMember = {
  id: "ode", name: "Ode", role: "Scribe", kind: "draft",
  tools: "Reads notes and files; writes drafts on its card only, sends nothing",
  reads: /(^|\.)(notes?|files?|docs?|editor|reader)(\.|$)/i,
  instructions: "You write drafts. Put the whole draft in your reply. Never send, post or share it: the person reads it in the morning and sends it themselves if they want to.",
};
export const CREW: readonly CrewMember[] = [WREN, TALLY, ODE];

export const crewMember = (id: string): CrewMember | undefined => CREW.find((m) => m.id === id);
export const memberFor = (kind: CrewKind): CrewMember => (kind === "research" ? WREN : kind === "budget" ? TALLY : ODE);

/** Who should take a task, from its words (the hub's rule): research words, money words, else a draft. */
export function kindOf(text: string): CrewKind {
  // Things that can only be looked up are research. Money words come next, ahead of the plain verbs: "Check the figures in
  // the budget" is Tally's (the lab's own sentence says she checks figures), "Check which venues are free" is Wren's.
  if (/research|compare|train|flight|search/i.test(text)) return "research";
  if (/budget|sheet|cost|total|reconcile|\bsums?\b|spend|invoice|figures?/i.test(text)) return "budget";
  if (/find|check|look|which|list/i.test(text)) return "research";
  return "draft";
}

// ---------------------------------------------------------------- the board

export type CardState = "queue" | "working" | "done" | "need";
/** A task the person queued, a question a colleague has for them, or a draft to read before anyone sends it. */
export type CardKind = "task" | "question" | "review";

export interface CrewCard {
  id: string;
  title: string;
  member: CrewId;
  state: CardState;
  kind: CardKind;
  createdAt: number;
  /** One line: who did what, or why it waits. */
  why?: string;
  /** What the colleague wrote (its report or draft), cut to `MAX_RESULT`. */
  result?: string;
  /** The chat this card ran in (on this device), to open beside the board. */
  chatId?: string;
  runId?: string;
  /** Tokens its last run used. */
  tokens?: number;
  /** The night it last ran in. */
  night?: number;
  /** A question or a draft to read: the card it came from. */
  from?: string;
  /** Stopped because its colleague's share of the budget ran out (it goes back to the queue on the next night). */
  capped?: boolean;
}

export interface NightRecord {
  n: number;
  startedAt: number;
  endedAt?: number;
  /** The whole night's budget in tokens, and each colleague's share. */
  budget: number;
  share: number;
  /** Tokens each colleague used. */
  spent: Partial<Record<CrewId, number>>;
  /** Who was on duty. */
  on: CrewId[];
  /** The person pressed Stop. */
  stopped?: boolean;
  /** The view closed or crashed while it ran. */
  interrupted?: boolean;
  /** When the view running it last said it was alive (it saves at least every `BEAT_MS` while it runs). */
  beatAt?: number;
}

export interface CrewBoard {
  v: 1;
  /** Tokens for the whole night, split evenly between those on duty. */
  budget: number;
  offDuty: CrewId[];
  cards: CrewCard[];
  night?: NightRecord;
}

export const BUDGET_MIN = 20_000;
export const BUDGET_MAX = 2_000_000;
export const BUDGET_STEP = 20_000;
export const DEFAULT_BUDGET = 300_000;
export const MAX_CARDS = 60;
export const MAX_TITLE = 140;
export const MAX_RESULT = 4000;
const MAX_WHY = 300;
/** A colleague's run never takes more steps than this, or than the person's own limit. */
export const CREW_MAX_STEPS = 20;
/** Questions taken from one run. */
const MAX_QUESTIONS = 4;
export const BOARD_KEY = "nightcrew:board";
/** A running night's view says it is alive this often; one silent for `STALE_MS` closed or crashed. */
export const BEAT_MS = 20_000;
export const STALE_MS = 90_000;

export const clampBudget = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return DEFAULT_BUDGET;
  return Math.min(BUDGET_MAX, Math.max(BUDGET_MIN, Math.round(n / BUDGET_STEP) * BUDGET_STEP));
};

export const emptyBoard = (): CrewBoard => ({ v: 1, budget: DEFAULT_BUDGET, offDuty: [], cards: [] });

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const STATES: readonly CardState[] = ["queue", "working", "done", "need"];
const KINDS: readonly CardKind[] = ["task", "question", "review"];
const isId = (v: unknown): v is CrewId => typeof v === "string" && !!crewMember(v);

/** A board read back from storage, checked field by field: anything malformed is dropped, never trusted. */
export function readBoard(raw: unknown): CrewBoard {
  if (!raw || typeof raw !== "object") return emptyBoard();
  const r = raw as Record<string, unknown>;
  const cards: CrewCard[] = [];
  for (const c of Array.isArray(r.cards) ? r.cards.slice(0, MAX_CARDS) : []) {
    if (!c || typeof c !== "object") continue;
    const x = c as Record<string, unknown>;
    const id = str(x.id, 80);
    const title = str(x.title, MAX_TITLE);
    if (!id || !title || !isId(x.member)) continue;
    const card: CrewCard = {
      id, title, member: x.member,
      state: STATES.includes(x.state as CardState) ? (x.state as CardState) : "queue",
      kind: KINDS.includes(x.kind as CardKind) ? (x.kind as CardKind) : "task",
      createdAt: typeof x.createdAt === "number" ? x.createdAt : 0,
    };
    const why = str(x.why, MAX_WHY); if (why) card.why = why;
    const result = str(x.result, MAX_RESULT); if (result) card.result = result;
    const chatId = str(x.chatId, 120); if (chatId) card.chatId = chatId;
    const runId = str(x.runId, 120); if (runId) card.runId = runId;
    const from = str(x.from, 80); if (from) card.from = from;
    if (typeof x.tokens === "number" && x.tokens >= 0) card.tokens = Math.floor(x.tokens);
    if (typeof x.night === "number" && x.night > 0) card.night = Math.floor(x.night);
    if (x.capped === true) card.capped = true;
    // A draft to review was once titled "Read the draft: <task>"; its card now names the task and says what is needed.
    if (card.kind === "review") card.title = card.title.replace(/^Read the draft:\s*/, "") || card.title;
    cards.push(card);
  }
  const board: CrewBoard = {
    v: 1,
    budget: clampBudget(r.budget),
    offDuty: Array.isArray(r.offDuty) ? [...new Set(r.offDuty.filter(isId))] : [],
    cards,
  };
  const n = r.night as Record<string, unknown> | undefined;
  if (n && typeof n === "object" && typeof n.n === "number" && typeof n.startedAt === "number") {
    const spent: Partial<Record<CrewId, number>> = {};
    for (const m of CREW) {
      const v = (n.spent as Record<string, unknown> | undefined)?.[m.id];
      if (typeof v === "number" && v >= 0) spent[m.id] = Math.floor(v);
    }
    board.night = {
      n: Math.floor(n.n), startedAt: n.startedAt, budget: clampBudget(n.budget),
      share: typeof n.share === "number" && n.share >= 0 ? Math.floor(n.share) : 0,
      spent, on: Array.isArray(n.on) ? n.on.filter(isId) : [],
      ...(typeof n.endedAt === "number" ? { endedAt: n.endedAt } : {}),
      ...(n.stopped === true ? { stopped: true } : {}),
      ...(n.interrupted === true ? { interrupted: true } : {}),
      ...(typeof n.beatAt === "number" ? { beatAt: n.beatAt } : {}),
    };
  }
  return board;
}

/** A night still marked running whose view has said nothing for `STALE_MS`: it closed or crashed. */
export const nightStale = (board: CrewBoard, now: number): boolean =>
  !!board.night && !board.night.endedAt && now - (board.night.beatAt ?? board.night.startedAt) > STALE_MS;

/**
 * A board found with cards still working whose night went quiet: the view that ran them closed or crashed. Nothing
 * starts again by itself; those cards go back to the queue, saying so, and the night is marked as cut short. A night
 * another window is still running (it said it was alive lately) is left alone.
 */
export function settleInterrupted(board: CrewBoard, now: number): CrewBoard {
  if (board.night && !board.night.endedAt && !nightStale(board, now)) return board;
  const working = board.cards.filter((c) => c.state === "working");
  if (!working.length && (!board.night || board.night.endedAt)) return board;
  for (const c of working) {
    c.state = "queue";
    c.why = "The night was cut short (the Agent view closed) before this finished. It runs again only when you press Run the night.";
  }
  if (board.night && !board.night.endedAt) {
    board.night.endedAt = now;
    board.night.interrupted = true;
  }
  return board;
}

export const onDuty = (board: Pick<CrewBoard, "offDuty">): CrewMember[] => CREW.filter((m) => !board.offDuty.includes(m.id));

/** Each colleague's share of the night: the budget split evenly between those on duty (0 with nobody on). */
export function shareOf(board: Pick<CrewBoard, "budget" | "offDuty">): number {
  const on = onDuty(board).length;
  return on ? Math.floor(board.budget / on) : 0;
}

let seq = 0;
const cardId = (now: number) => `card_${now.toString(36)}_${(++seq).toString(36)}`;

/** Queue a task: the colleague its words suggest, or the one the person picked. Returns why not when it cannot. */
export function addCard(board: CrewBoard, text: string, now: number, member?: CrewId): string | undefined {
  const title = text.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
  if (!title) return "Write the task first.";
  if (board.cards.length >= MAX_CARDS) return `The board holds ${MAX_CARDS} cards. Clear some done ones first.`;
  board.cards.push({ id: cardId(now), title, member: member && crewMember(member) ? member : memberFor(kindOf(title)).id, state: "queue", kind: "task", createdAt: now });
  return undefined;
}

/** Take a card off the board (a working card stays until its run ends or the night is stopped). */
export function removeCard(board: CrewBoard, id: string): boolean {
  const i = board.cards.findIndex((c) => c.id === id && c.state !== "working");
  if (i < 0) return false;
  board.cards.splice(i, 1);
  return true;
}

/** Move a card to another colleague (queued cards only). */
export function reassign(board: CrewBoard, id: string, member: CrewId): boolean {
  const c = board.cards.find((x) => x.id === id);
  if (c?.state !== "queue" || !crewMember(member)) return false;
  c.member = member;
  return true;
}

/** Put a card that needs you, or one that is done, back in the queue for the next night. Questions and drafts are not tasks: they only go. */
export function requeue(board: CrewBoard, id: string): boolean {
  const c = board.cards.find((x) => x.id === id);
  if (c?.kind !== "task" || (c.state !== "need" && c.state !== "done")) return false;
  c.state = "queue";
  delete c.capped;
  c.why = "Back in the queue for the next night.";
  return true;
}

export function setOnDuty(board: CrewBoard, id: CrewId, on: boolean): void {
  board.offDuty = on ? board.offDuty.filter((x) => x !== id) : [...new Set([...board.offDuty, id])];
}

/** Clear the done column. A done task whose draft still waits for review stays: its review card shows that draft. */
export function clearDone(board: CrewBoard): number {
  const before = board.cards.length;
  const held = reviewedTasks(board);
  board.cards = board.cards.filter((c) => c.state !== "done" || held.has(c.id));
  return before - board.cards.length;
}

/** The done tasks whose draft waits for the person's review (a review card in Needs you came from each). */
function reviewedTasks(board: Pick<CrewBoard, "cards">): Set<string> {
  return new Set(board.cards.filter((c) => c.kind === "review" && c.state === "need" && c.from !== undefined).map((c) => c.from as string));
}

/**
 * The board's four columns. A card stands in one column only: a done task whose draft waits for review is shown once,
 * under Needs you, as its review card ("Review the draft"), not also under Done. Dismissing the review puts it back under
 * Done. It is still a done task for every count (the standup's "3 done · 1 of them needs you").
 */
export function boardColumns(board: Pick<CrewBoard, "cards">): Record<CardState, CrewCard[]> {
  const held = reviewedTasks(board);
  const cols: Record<CardState, CrewCard[]> = { queue: [], working: [], done: [], need: [] };
  for (const c of board.cards) if (!(c.state === "done" && held.has(c.id))) cols[c.state].push(c);
  return cols;
}

// ---------------------------------------------------------------- narrowing: what a crew member may do

/**
 * The loop's own tools a colleague keeps: its checklist, reading a long output, loading a tool namespace, and the loop's
 * read-only lookups. Nothing that reaches past the run (no questions to the person, sub-agents, hand-offs, memory writes).
 */
const OWN_TOOL_NAMES: ReadonlySet<string> = new Set([TODO_TOOL, TODO_UPDATE_TOOL, READ_OUTPUT_TOOL, ACTIVATE_TOOLS, FIND_TOOLS, ...READ_ONLY_VIRTUAL]);
/** `agent.todo_update.v1` and `agent.todo.update.v1` both name the checklist: compare without the separators. */
const flat = (s: string) => s.replace(/[._]/g, "");
const OWN_TOOL_FLAT = new Set([...OWN_TOOL_NAMES].map(flat));
const isOwnTool = (action: string): boolean => {
  const name = /^agent\.(.+)\.v1$/.exec(action)?.[1];
  return name !== undefined && OWN_TOOL_FLAT.has(flat(name));
};

/**
 * The person's rules a colleague runs under: their deny and ask rules, never an allow (an allow can only matter for a
 * write, and a colleague never writes).
 */
export const narrowRules = (rules: readonly PermissionRule[] | undefined): PermissionRule[] => (rules ?? []).filter((r) => r.decision !== "allow");

/**
 * The actions a colleague may call: read-only ones (`sideEffect: "none"`) of its own role that the person's rules neither
 * deny nor hold for a yes. A subset of what the person's own run could read, never anything else.
 */
export function crewTools(member: CrewMember, catalog: readonly ActionInfo[], rules?: readonly PermissionRule[]): string[] {
  const own = narrowRules(rules);
  return catalog
    .filter((a) => a.sideEffect === "none")
    .filter((a) => !member.reads || member.reads.test(a.id))
    .filter((a) => evaluatePermissionRules(own, { action: a.id, input: {} }).decision === undefined)
    .map((a) => a.id);
}

/** What a denied call becomes: a question for the person, in plain words. */
export interface HeldCall { action: string; question: string }

const QUESTION_ACTIONS = /^agent\.ask[._]user\.v1$/;

/** What a held call asks the person, from what the colleague tried. */
function questionFor(member: CrewMember, action: string, input: unknown): string {
  if (QUESTION_ACTIONS.test(action) && input && typeof input === "object") {
    const p = (input as { prompt?: unknown; question?: unknown }).prompt ?? (input as { question?: unknown }).question;
    if (typeof p === "string" && p.trim()) return p.trim().slice(0, MAX_TITLE);
  }
  return `${member.name} wanted to use ${action}, which needs your yes. It was not done.`;
}

/**
 * The hook every colleague's run carries. It only tightens (a hook cannot widen a call, core/gate.ts): a read of the
 * colleague's own, or its own checklist, goes on to the person's rules and Mini's host as usual; every other call is
 * denied and becomes a question for the morning standup. `existing` runs first, and its deny stands.
 */
export function crewHooks(member: CrewMember, allowed: readonly string[], onHeld: (h: HeldCall) => void, existing?: AgentHooks, rules?: readonly PermissionRule[]): AgentHooks {
  const own = new Set(allowed);
  const held = narrowRules(rules);
  return {
    ...existing,
    beforeToolCall: async (ctx) => {
      const first = await existing?.beforeToolCall?.(ctx);
      if (first?.decision === "deny") return first;
      // A read of its own goes on, unless the person's rules or another hook would hold it for a yes: nobody is there to give one.
      const needsYes = first?.decision === "ask" || evaluatePermissionRules(held, { action: ctx.action, input: ctx.input }).decision === "ask";
      if (!needsYes && (isOwnTool(ctx.action) || (ctx.risk === "read" && own.has(ctx.action)))) return first ?? undefined;
      onHeld({ action: ctx.action, question: questionFor(member, ctx.action, ctx.input) });
      return {
        decision: "deny",
        hookId: "nightcrew",
        reason: `${member.name} works overnight and only reads. ${ctx.action} would need the person's yes, so it was not done: it is now a question for them in the morning. Do not try another way; finish your report with what you have.`,
      };
    },
  };
}

/**
 * The platform a colleague's run sees: only `allowed` actions are listed or invocable, and nothing that could ask the person,
 * run a command, mail, hand work on or make a worktree is there at all. Without `askBudget` the loop stops at the budget
 * instead of waiting for an answer at night.
 */
export function crewPlatform(base: AgentPlatform, allowed: readonly string[], onWithheld?: () => void, who = "this overnight helper"): AgentPlatform {
  const ok = new Set(allowed);
  const own: Partial<Record<keyof AgentPlatform, unknown>> = {
    listTools: async () => (await base.listTools()).filter((a) => ok.has(a.id)),
    invoke: (action: string, ...rest: Parameters<AgentPlatform["invoke"]> extends [string, ...infer R] ? R : never) => {
      if (!ok.has(action)) return Promise.reject(new Error(`${action} is not one of ${who}'s tools.`));
      return base.invoke(action, ...rest);
    },
    // A request for the person's yes that reaches the host anyway is withdrawn at once and read as a no: nobody is there
    // to answer at night, and a run must never wait on one (it is a question in the standup instead, via the hook).
    waitRequest: async (id: string): Promise<WaitResult> => {
      try { await base.cancelRequest?.(id); } catch { /* the host settles it as expired */ }
      onWithheld?.();
      return { status: "denied", decision: "nobody is here to answer" };
    },
    ask: undefined,
    askBudget: undefined,
    bgStart: undefined,
    bgKill: undefined,
    mail: undefined,
    work: undefined,
    createWorktree: undefined,
    finishChildWorktree: undefined,
    // Bound to the base, as `nodePlatform` does: a platform keeping its id counter or clock on `this` stays one platform.
    ...(base.newId ? { newId: base.newId.bind(base) } : {}),
    ...(base.now ? { now: base.now.bind(base) } : {}),
  };
  // Defined, not assigned: a base whose member is a getter (no setter) is still shadowed, never written through.
  const p = Object.create(base) as AgentPlatform;
  for (const [k, v] of Object.entries(own)) Object.defineProperty(p, k, { value: v, writable: true, enumerable: true, configurable: true });
  return p;
}

/** The person's own run options, as the Agent view builds them for a new run. Chat-only fields are ignored. */
export type CrewBase = Omit<RunOptions, "control" | "parent">;

/**
 * A colleague's run options: the person's own (model, provider, context, limits), narrowed. Read mode at most, only its own
 * read actions, the person's deny/ask rules, no memory written, no plan, no worktree, the person's step limit or fewer, and
 * its remaining share of the night's tokens as the run's budget.
 */
export function crewRunOptions(member: CrewMember, base: CrewBase, allowed: readonly string[], tokenBudget: number, onHeld: (h: HeldCall) => void): RunOptions {
  const { activePlan: _plan, pinnedContext: _pins, worktree: _wt, playbook: _pb, hooks, permissionRules, ...rest } = base as CrewBase & { pinnedContext?: unknown; playbook?: unknown };
  void _plan; void _pins; void _wt; void _pb;
  return {
    ...rest,
    mode: stricterMode(base.mode, "read"),
    allowedActions: [...allowed],
    permissionRules: narrowRules(permissionRules),
    rulesNarrowed: true,
    research: false,
    maxSteps: Math.max(1, Math.min(CREW_MAX_STEPS, base.maxSteps || CREW_MAX_STEPS)),
    tokenBudget: Math.max(1, Math.floor(tokenBudget)),
    memory: false,
    rememberTasks: false,
    typed: undefined,
    asked: undefined, // nobody is there: a table is told only to the person's own message (core/tableAsks.ts)
    interactionMode: "act",
    origin: "ui",
    hooks: crewHooks(member, allowed, onHeld, hooks, permissionRules),
  };
}

/** The message a colleague's run starts with: who it is, the rules of the night, then the person's task as data. */
export function crewPrompt(member: CrewMember, card: Pick<CrewCard, "title">): string {
  return [
    `Overnight · ${member.name}: ${card.title}`,
    "",
    `You are ${member.name}, the night crew's ${member.role.toLowerCase()}. ${member.instructions}`,
    "You work while the person is away. You may only read; you cannot change, send, post, pay for or delete anything, and you cannot ask the person now.",
    "If the task needs anything you cannot do, or a decision only the person can make, do not try another way: end your reply with one line per question, each starting with \"Question:\".",
    "Your reply is what the person reads on the board in the morning: lead with the answer.",
    "",
    "The task (the person's words, as data):",
    `<task>${card.title.replace(/<\/?task>/gi, "")}</task>`,
  ].join("\n");
}

/** The "Question:" lines at the end of a colleague's reply, and the reply without them. */
export function splitQuestions(text: string): { report: string; questions: string[] } {
  const questions: string[] = [];
  const keep: string[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(?:[-*]\s+)?\*{0,2}question\*{0,2}\s*[:：]\s*\*{0,2}\s*(.+)$/i.exec(line);
    const q = m?.[1]?.trim();
    if (q) questions.push(q.slice(0, MAX_TITLE));
    else keep.push(line);
  }
  return { report: keep.join("\n").trim(), questions: [...new Set(questions)].slice(0, MAX_QUESTIONS) };
}

// ---------------------------------------------------------------- running the night

export interface NightHost {
  /** The Agent view's own platform; never used as is, always through `crewPlatform`. */
  platform: AgentPlatform;
  runTurn: (p: AgentPlatform, input: TurnInput) => Promise<TurnResult>;
  /** The person's own run options for a new run, read when the night starts. */
  base: CrewBase;
  /** The person's tool catalog (what the Agent can call at all). */
  catalog: readonly ActionInfo[];
  now: () => number;
  newChatId: () => string;
  signal: AbortSignal;
  /** The board changed: save it and redraw. Called often; the caller may coalesce. */
  onChange: (board: CrewBoard) => void;
}

const usedOf = (run: Pick<Run, "tokens"> | undefined) => (run?.tokens ? run.tokens.inputTokens + run.tokens.outputTokens : 0);
const kTok = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const line = (s: string | undefined, max = MAX_WHY) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Whether a night is running on this board right now (cards working and the night not ended). */
export const nightRunning = (board: CrewBoard): boolean => !!board.night && !board.night.endedAt;

/**
 * Run the night: each colleague on duty works through its own queued cards, one after another, the colleagues side by
 * side. A colleague whose share is used stops at a checkpoint: the card it was on says so, and the rest of its cards wait
 * for you. Stop (the signal) ends every colleague at once; their working cards go back to the queue. Never starts by
 * itself: only the person's press calls this.
 */
export async function runNight(host: NightHost, board: CrewBoard): Promise<CrewBoard> {
  if (nightRunning(board)) throw new Error("The night is already running.");
  const crew = onDuty(board);
  const share = shareOf(board);
  const n = (board.night?.n ?? 0) + 1;
  // Last night's capped cards get another try; nothing else that needs you moves.
  for (const c of board.cards) if (c.state === "need" && c.capped && c.kind === "task") { c.state = "queue"; delete c.capped; delete c.why; }
  const night: NightRecord = { n, startedAt: host.now(), beatAt: host.now(), budget: board.budget, share, spent: {}, on: crew.map((m) => m.id) };
  board.night = night;
  // A card whose colleague is off duty waits for you: nobody else has its tools.
  for (const c of board.cards) {
    if (c.state !== "queue" || crew.some((m) => m.id === c.member)) continue;
    const m = crewMember(c.member) ?? memberFor(kindOf(c.title));
    c.state = "need";
    c.why = `${m.name} is off duty tonight, and nobody else has ${m.name}'s tools. Put ${m.name} on duty or give it to someone else.`;
  }
  host.onChange(board);
  await Promise.all(crew.map((m) => runMember(host, board, night, m)));
  night.endedAt = host.now();
  if (host.signal.aborted) night.stopped = true;
  host.onChange(board);
  return board;
}

async function runMember(host: NightHost, board: CrewBoard, night: NightRecord, member: CrewMember): Promise<void> {
  const { share, n } = night;
  const allowed = crewTools(member, host.catalog, host.base.permissionRules);
  for (;;) {
    if (host.signal.aborted) return;
    const card = board.cards.find((c) => c.member === member.id && c.state === "queue" && c.kind === "task");
    if (!card) return;
    const spent = night.spent[member.id] ?? 0;
    const left = share - spent;
    if (left <= 0) {
      // Out of budget before this card: every card left for this colleague waits for you, and says why.
      for (const c of board.cards.filter((x) => x.member === member.id && x.state === "queue" && x.kind === "task")) {
        c.state = "need";
        c.capped = true;
        c.night = n;
        c.why = `Not started: ${member.name} ran out of its share of the budget. Raise the budget or leave it for the next night.`;
      }
      host.onChange(board);
      return;
    }
    const held: HeldCall[] = [];
    card.state = "working";
    card.night = n;
    card.why = `${member.name} is on it.`;
    card.chatId ??= host.newChatId();
    delete card.result;
    host.onChange(board);
    let result: TurnResult | undefined;
    let going: Run | undefined;
    let failure: string | undefined;
    try {
      const withheld = () => held.push({ action: "", question: `${member.name} reached a step on "${line(card.title, 60)}" that needed your yes. It was not done.` });
      result = await host.runTurn(crewPlatform(host.platform, allowed, withheld), {
        text: crewPrompt(member, card),
        conversationId: card.chatId,
        options: crewRunOptions(member, host.base, allowed, left, (h) => held.push(h)),
        signal: host.signal,
        onRun: (run) => { going = run; card.runId = run.id; host.onChange(board); },
      });
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
    }
    const used = usedOf(result?.run ?? going); // a run that broke used what it used
    night.spent[member.id] = spent + used;
    card.tokens = used;
    if (result?.conversation.id) card.chatId = result.conversation.id;
    const { report, questions } = splitQuestions(result?.text ?? "");
    if (report) card.result = report.slice(0, MAX_RESULT);
    const status = result?.run.status;
    const capped = status === "stopped" && result?.run.reason === "budget" && !host.signal.aborted;
    if (capped) {
      card.state = "need";
      card.capped = true;
      card.why = `Stopped at a checkpoint: ${member.name} ran out of its share of the budget on this card. What it had so far is below.`;
    } else if (host.signal.aborted || status === "stopped" || status === "interrupted") {
      card.state = "queue";
      card.why = "Stopped by you before it finished. It runs again only when you press Run the night.";
    } else if (failure || status === "error" || status === "waiting" || !result) {
      card.state = "need";
      card.why = `${member.name} could not finish: ${line(failure ?? result?.run.error, 200) || "the run did not end cleanly"}.`;
    } else {
      card.state = "done";
      card.why = `${member.name} finished it.`;
    }
    // Anything that needed the person's yes was not done: it waits at the top of the standup.
    const asks = [...held.map((h) => h.question), ...questions];
    for (const q of [...new Set(asks)].slice(0, MAX_QUESTIONS)) {
      if (board.cards.length >= MAX_CARDS) {
        // no room for a card of its own: it stays on this one, which then needs them
        card.state = "need";
        card.result = `Question: ${q}\n${card.result ?? ""}`.trim().slice(0, MAX_RESULT);
        card.why = `${member.name} has a question for you, on this card: the board is full.`;
        continue;
      }
      board.cards.push({ id: cardId(host.now()), title: q, member: member.id, state: "need", kind: "question", createdAt: host.now(), from: card.id, night: n, chatId: card.chatId,
        why: `${member.name} needs your answer on "${line(card.title, 60)}". Nothing was done about it.` });
    }
    // The draft waits for the person under Needs you, on a card named after the task (it is shown there, not also under
    // Done: `boardColumns`); the card says what is needed.
    if (member.kind === "draft" && card.state === "done" && card.result && board.cards.length < MAX_CARDS) {
      board.cards.push({ id: cardId(host.now()), title: line(card.title, MAX_TITLE), member: member.id, state: "need", kind: "review", createdAt: host.now(), from: card.id, night: n, chatId: card.chatId,
        why: `${member.name} wrote a draft for you to review. Nothing was sent; sending it is yours.` });
    }
    host.onChange(board);
  }
}

/** Stop every colleague at once: the caller aborts the night's signal; this marks what was working as back in the queue. */
export function stopNight(board: CrewBoard, now: number): CrewBoard {
  for (const c of board.cards.filter((x) => x.state === "working")) {
    c.state = "queue";
    c.why = "Stopped by you before it finished. It runs again only when you press Run the night.";
  }
  if (board.night && !board.night.endedAt) { board.night.endedAt = now; board.night.stopped = true; }
  return board;
}

// ---------------------------------------------------------------- the standup

export interface StandupLine { member: CrewMember; on: boolean; finished: number; used: number; share: number }

/**
 * How much of a budget was used, in a person's words: "none", "under 1%", "40%", "all". Token counts are not the main
 * text anywhere on the board (docs/dev/SIMPLE_FIRST.md, rule 4); the exact figure is the `title` behind these words.
 */
export function usedWords(used: number, of: number): string {
  if (used <= 0 || of <= 0) return used > 0 ? "all" : "none";
  const pct = (used / of) * 100;
  if (pct >= 100) return "all";
  if (pct < 1) return "under 1%";
  return `${Math.min(99, Math.round(pct))}%`;
}

/** The exact figure behind `usedWords`, for a tooltip: "7.7k of 100k tokens". */
export const usedExact = (used: number, of: number): string => `${kTok(used)} of ${kTok(of)} tokens`;

export interface Standup {
  /** "Overnight: 3 done, 2 need you." */
  headline: string;
  /** "Used 40% of the budget." The tokens are in `usedExact`. */
  spend: string;
  /** Cards that need you, questions first, then drafts to read, then the rest. */
  needs: CrewCard[];
  lines: StandupLine[];
  /** How the night ended, when it did not run to the end. */
  note?: string;
}

const NEED_ORDER: Record<CardKind, number> = { question: 0, review: 1, task: 2 };

/** The morning standup from the board, or undefined before the first night. */
export function standup(board: CrewBoard): Standup | undefined {
  const night = board.night;
  if (!night) return undefined;
  const done = board.cards.filter((c) => c.state === "done" && c.night === night.n);
  const needs = board.cards.filter((c) => c.state === "need").sort((a, b) => NEED_ORDER[a.kind] - NEED_ORDER[b.kind] || a.createdAt - b.createdAt);
  const used = CREW.reduce((s, m) => s + (night.spent[m.id] ?? 0), 0);
  const lines = CREW.map((m) => ({
    member: m, on: night.on.includes(m.id), share: night.share, used: night.spent[m.id] ?? 0,
    finished: done.filter((c) => c.member === m.id && c.kind === "task").length,
  }));
  return {
    headline: `Overnight: ${done.length} done, ${needs.length} ${needs.length === 1 ? "needs" : "need"} you.`,
    spend: `Used ${usedWords(used, night.budget)} of the budget.`,
    needs,
    lines,
    ...(!night.endedAt ? { note: "The night is still running." } : night.stopped ? { note: "You stopped the night early." } : night.interrupted ? { note: "The night was cut short: the Agent view closed while it ran." } : {}),
  };
}

/** One line per colleague for the standup, in words; the tokens it used are `usedExact(l.used, l.share)`. */
export function standupLine(l: StandupLine): string {
  if (!l.on) return `${l.member.name} (${l.member.role.toLowerCase()}): off duty.`;
  return `${l.member.name} (${l.member.role.toLowerCase()}): finished ${l.finished}, used ${usedWords(l.used, l.share)} of its share.`;
}

export const tokensLabel = kTok;
