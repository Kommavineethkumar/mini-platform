// Conversations, runs and recipes in storage.kv. Indexes hold summaries; full objects live under their own keys.
import { KEY as MEM_KEY } from "./memory/engine";
import { clearBotRunLedger } from "./bot-ledger";
import { ensureDeadLetter, fenceDeletedBotDeadLetters, noteTriggerFired, recordTriggerIdempotency, settleRetryingDeadLetter, updateBotHealthAfterRun } from "./bot-engine";
import { botMemoryKey, botStateKey } from "./bot-state";
import { deleteRefs, snapshotRefs } from "./snapshots";
import { PRUNED_IMAGE } from "./vision";
import type { BotRunAdmission, BotTriggerOutput, BranchInfo, Conversation, ConversationSummary, ConvItem, DeadLetterEntry, FileRecord, KvStore, ModelMessage, Recipe, Run, RunCheckpoint, RunStatus, RunSummary } from "./types";

const MEM_CHAT_KEY = MEM_KEY.chat;

/** Why a holder sealed its claim instead of releasing it (see `BotClaim.sealed`). */
export type ClaimSealReason =
  /** The turn threw: its outcome and its last saves are unconfirmed. */
  | "turn_failed"
  /** Written by older versions only: an action whose outcome is unknown now leaves the claim unsealed. */
  | "outcome_unknown"
  /** The run ended in an error, was stopped, or stopped waiting for a decision. */
  | "run_unfinished"
  /** The run's health / trigger count could not be confirmed saved. */
  | "accounting_failed"
  /** A settings change failed part way. */
  | "change_failed"
  /** The run's own follow-up writes (dead letter, idempotency record, retry status) failed: see `BotClaim.reconcile`. */
  | "follow_up_failed";

/** The firing a sealed run's claim still has to count on its trigger (see `noteTriggerFired`). */
export interface ClaimTriggerAccount {
  id: string;
  fireId: string;
  firedAt: number;
}

/**
 * What a run's holder could not finish writing after its turn (its caller's follow-up: dead letter, trigger idempotency
 * record, dead-letter retry status), kept on its claim in the same compare-and-swap that seals it (or, when the run's
 * outcome is unknown, on its unsealed claim), so the run cannot be released without it. A recovery moves it to the bot's
 * reconcile log (`K.botReconcile`) before releasing the claim (`AgentStore.recoverBotLock`).
 */
export interface ClaimReconcile {
  at: number;
  reason: "follow_up_failed";
  /** The follow-up's error. */
  error: string;
  /** The run the follow-up was for (its record holds the prompt, status and result). */
  runId?: string;
  /** Whether the turn itself threw (no run result reached the follow-up). */
  turnFailed?: boolean;
  /** Which follow-up, and the ids it was writing for. */
  followUp?: { kind: "trigger" | "handoff" | "dead_letter_retry"; source?: string; triggerId?: string; fireId?: string; idempotencyKey?: string; deadLetterId?: string };
  /**
   * The exact writes the follow-up meant to make, each idempotent, so a recovery can finish them before it releases the
   * claim (`AgentStore.recoverBotLock`). A reconcile without it cannot be repaired by Mini: its release needs the person's
   * word that they reconciled it by hand (`reconciled`).
   */
  repair?: FollowUpRepair;
}

/**
 * Follow-up writes a recovery finishes before releasing a claim. Every one is idempotent and never undoes a later change:
 * a dead letter is written under its own id only if it is not there yet, a trigger's idempotency record keeps its key
 * (so the event never runs twice), and a dead letter's retry status is settled only while it is still `retrying`.
 */
export interface FollowUpRepair {
  deadLetters?: DeadLetterEntry[];
  /** `fireId`: the firing that claimed the key; a repair never settles a key another firing has claimed since. */
  idempotency?: { key: string; at: number; result: BotTriggerOutput; fireId?: string };
  /** `attemptId`: the retry that owned the entry; a repair settles it only while that retry still owns it. */
  retry?: { deadLetterId: string; patch: Partial<DeadLetterEntry>; attemptId?: string };
}

/** How a reconcile record kept in the bot's log was closed when its claim was released. */
export interface ReconcileLogEntry extends ClaimReconcile {
  resolution?: { at: number; how: "repaired" | "acknowledged" };
}

/** Reconcile records kept per bot (newest first). */
const MAX_RECONCILE_ENTRIES = 100;

/**
 * The value of a bot's claim (`K.lock`): its owner (a run id `run_…` for a turn, a random id for a settings change).
 *
 * Storage has no fence that would stop a holder's later writes and no record of whether a holder is alive, so the only
 * proof that a held claim is safe to take away is one its holder writes itself: `sealed`, set by compare-and-swap on its
 * own claim after its last write for this bot (the turn and its memory writes have returned, its record update is done
 * or abandoned). A sealed claim waits for a person to check what the run did; an unsealed one may still have a live
 * writer behind it, however old it is.
 */
export interface BotClaim {
  id: string;
  at: number;
  /**
   * The trigger firing this run counts, written with the claim before the turn starts: however the turn ends (it throws,
   * its holder dies, its own count is unconfirmed), the release of this claim can count the firing exactly once.
   */
  trigger?: ClaimTriggerAccount;
  /**
   * What admitted this run (a keyed firing, a dead-letter retry), written with the claim before anything runs: whoever
   * recovers the claim, or a key or retry it left unsettled, can tell which admission it belongs to.
   */
  admission?: BotRunAdmission;
  /** Set by its holder after its last write for this bot. `trigger` is kept for claims sealed by an older version. */
  sealed?: { at: number; reason: ClaimSealReason; trigger?: ClaimTriggerAccount };
  /** Follow-up writes this run's holder could not finish (see `ClaimReconcile`). */
  reconcile?: ClaimReconcile;
  /**
   * Side-effect approval requests pending on the host for this run. Each is written here (compare-and-swap on the claim)
   * before the run waits on it, and taken off once the host answers it, so a holder that dies while waiting still names
   * it. On the run's end, the requests the host never confirmed withdrawn stay: someone may still approve one and the
   * host run its action. Such a claim is never sealed; whoever releases it must first make sure each is answered or gone.
   */
  unresolvedRequests?: string[];
  /** A recovery's claim (`recover_…`): the claim it took over, whose run it counts before releasing (`recoverBotLock`). */
  recovering?: unknown;
}

const asClaim = (v: unknown): Partial<BotClaim> | undefined => (v && typeof v === "object" ? (v as Partial<BotClaim>) : undefined);

/** The claim an (interrupted) recovery took over, followed through recoveries of recoveries; the claim itself otherwise. */
function originalClaim(claim: Partial<BotClaim>): Partial<BotClaim> {
  let c = claim;
  for (let depth = 0; depth < 20 && asClaim(c.recovering); depth++) c = asClaim(c.recovering)!;
  return c;
}

/** Every approval request a claim (or a claim an interrupted recovery took over) names as left pending on the host. */
function claimRequests(claim: Partial<BotClaim>): string[] {
  const out = new Set<string>();
  let c: Partial<BotClaim> | undefined = claim;
  for (let depth = 0; depth < 21 && c; depth++, c = asClaim(c.recovering)) {
    for (const r of Array.isArray(c.unresolvedRequests) ? c.unresolvedRequests : []) if (typeof r === "string" && r) out.add(r);
  }
  return [...out];
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * A chat whose index entry may be behind its stored copy, and when it was marked (see `AgentStore.reconcileIndex`). Every
 * chat save writes its own mark, with its own token `v`, before the save commits, and stamps `v` into the stored chat in
 * the same write (`INDEX_TOKENS`): a mark whose token the stored chat carries belongs to a save that committed.
 */
interface IndexMark {
  id: string;
  at: number;
  /** The token of the save that wrote this mark (absent on marks written by older versions). */
  v?: string;
}

/**
 * A mark whose save never committed (it failed, or its writer died before committing), or whose token has left the
 * stored chat's recent tokens, is dropped after this long.
 */
const INDEX_MARK_TTL_MS = 24 * 60 * 60_000;
/**
 * Marks kept at most. A mark is never evicted to make room (it may cover a save still on its way): a full list first
 * drops marks past `INDEX_MARK_TTL_MS`, then reconciles the index, and a save that still finds no room is refused before
 * it writes anything (`index_marks_full`).
 */
export const MAX_INDEX_MARKS = 1000;
/** The stored chat's field with the tokens of its latest saves (newest first), never part of the chat callers see. */
const INDEX_TOKENS = "indexTokens";
/** Save tokens a stored chat keeps. */
const MAX_INDEX_TOKENS = 16;

const asIndexMarks = (v: unknown): IndexMark[] =>
  Array.isArray(v) ? v.filter((m): m is IndexMark => !!m && typeof m === "object" && typeof (m as IndexMark).id === "string" && typeof (m as IndexMark).at === "number") : [];
const sameMark = (a: IndexMark, b: IndexMark) => a.id === b.id && a.at === b.at && a.v === b.v;

/** The save tokens stored with a chat (see `IndexMark`). */
function storedTokens(stored: unknown): string[] {
  const v = stored && typeof stored === "object" ? (stored as Record<string, unknown>)[INDEX_TOKENS] : undefined;
  return Array.isArray(v) ? v.filter((t): t is string => typeof t === "string") : [];
}

/** A stored chat as callers see it: without its save tokens. */
function withoutTokens(stored: Conversation): Conversation {
  if (!(INDEX_TOKENS in stored)) return stored;
  const { [INDEX_TOKENS]: _tokens, ...rest } = stored as Conversation & Record<string, unknown>;
  return rest as Conversation;
}

/** The value to store for a chat saved with token `v`: its storable copy, stamped with `v` before its earlier tokens. */
function stamped(next: Conversation, previous: unknown, v: string): Conversation {
  return { ...storableConversation(withoutTokens(next)), [INDEX_TOKENS]: [v, ...storedTokens(previous).filter((t) => t !== v)].slice(0, MAX_INDEX_TOKENS) } as Conversation;
}

/** Count an ended run in the bot's record: its health and, when given, its trigger's firing. Idempotent; `false` when nothing changed. */
function accountRun(c: Conversation, run: Run, now: number, trigger?: ClaimTriggerAccount): boolean {
  if (!c.bot) return false;
  let changed = false;
  if (run.origin === "worker" && !run.dryRun && !c.botHealth?.countedRunIds?.includes(run.id)) {
    updateBotHealthAfterRun(c, run, now);
    changed = true;
  }
  if (trigger && noteTriggerFired(c, trigger.id, trigger.fireId, run.status, trigger.firedAt)) changed = true;
  return changed;
}

export const K = {
  convIndex: "conversations",
  /** Chats that may be missing from `convIndex` (`IndexMark[]`, see `AgentStore.reconcileIndex`). */
  convIndexPending: "conversations-pending",
  conv: (id: string) => `conv:${id}`,
  botState: botStateKey,
  /** A bot's structured working memory (`BotMemoryDoc`, see `bot-state.ts`). */
  botMem: botMemoryKey,
  /** A bot's run ledger. */
  botRuns: (convId: string) => `bot-runs:${convId}`,
  lock: (id: string) => `conv-lock:${id}`,
  runIndex: "runs",
  run: (id: string) => `run:${id}`,
  recipes: "recipes",
  /** Set by anyone to ask the view that owns the run to stop it (the UI polls it). */
  stop: (runId: string) => `stop:${runId}`,
  /** Pause or resume a run from another view (the Tasks view): `{cmd: "pause" | "resume", at}`; the owner polls it. */
  ctl: (runId: string) => `ctl:${runId}`,
  /** The composer's unsent text for a chat (DC3: deleted with it). */
  failedSend: (convId: string) => `failed-send:${convId}`,
  outbox: (convId: string) => `send-outbox:${convId}`,
  draft: (convId: string) => `draft:${convId}`,
  /** Runs waiting for a free slot, so the Tasks view can list them: `[{id, conversationId, title, at, owner}]`. */
  queued: "tasks:queued",
  /** A bot's recent trigger idempotency keys (see `bot-engine.ts`). */
  botIdem: (convId: string) => `bot-idem:${convId}`,
  /** When a bot's recent runs started, for its runs-per-hour limit. */
  botRate: (convId: string) => `bot-rate:${convId}`,
  /**
   * Bot runs that failed for good, for every bot of the workspace: `DeadLetterEntry[]`, newest first, then their fences and
   * prune count (see `bot-engine.ts`). A key of its own, never written by an older version: an older writer rebuilds its
   * whole value from the entries alone (dropping every fence and the prune count) and evicts entries still to handle.
   */
  botDlq: "bot-dlq:v2",
  /**
   * The older version's dead letters (plain `DeadLetterEntry[]`, no fences). Read here as read-only `legacy` entries and
   * written only to drop a deleted bot's entries or by an explicit import (`importLegacyDeadLetters`).
   */
  botDlqLegacy: "bot-dlq",
  /**
   * A dead letter id's durable tombstone (`{fenced, at, reason?}`, see `bot-engine.ts`): a fence moved out of `botDlq`.
   * One per id, never deleted (not even with its bot's chat): a writer paused for any length of time must still see it.
   */
  botDlqFence: (id: string) => `bot-dlq-fence:${id}`,
  /** Follow-up writes recovered runs left unfinished (`ClaimReconcile[]`, newest first, see `AgentStore.recoverBotLock`). */
  botReconcile: (convId: string) => `bot-reconcile:${convId}`,
};

/** Keys of one chat's stored data, for deleting it (DC3). */
export const convKeys = (convId: string) => [
  K.conv(convId), K.draft(convId), K.failedSend(convId), K.outbox(convId), K.botState(convId), K.botMem(convId), K.botRuns(convId), MEM_CHAT_KEY(convId), K.botIdem(convId), K.botRate(convId), K.botReconcile(convId),
];

/** Out-of-band keys a run's steps hold (`out:<runId>:<stepId>` spilled outputs). */
export function runRefs(run: Pick<Run, "steps"> | undefined): string[] {
  return (run?.steps ?? []).map((s) => s.outputRef).filter((r): r is string => typeof r === "string" && r.startsWith("out:"));
}

/** Out-of-band keys a chat's checkpoints hold (`snap:<runId>:<n>:before|after`). */
export function checkpointRefs(checkpoints: readonly RunCheckpoint[] | undefined): string[] {
  return (checkpoints ?? []).flatMap((c) => c.files.flatMap(snapshotRefs));
}

const MAX_INDEX = 500;
const TERMINAL: ReadonlySet<RunStatus> = new Set(["done", "stopped", "error"]);
/** A saved chat is one storage value and the host takes at most 1 MiB: older images give way well below that. */
export const MAX_CONVERSATION_BYTES = 750_000;
/** The latest turn keeps its own images while the saved chat still fits under this, close to the host's limit. */
export const MAX_LATEST_TURN_BYTES = 950_000;
/** Over this, checkpoints lose their inline file previews (full copies stay out of band), then kept branches their history. */
export const MAX_COMPACT_STATE_BYTES = 800_000;
const TRIMMED_ITEM_TEXT = 200;

const PRUNED_BLOCK = { type: "text", text: PRUNED_IMAGE } as const;
const encoder = new TextEncoder();
/** UTF-8 size of a value as storage keeps it (never less than its JSON length). */
const jsonBytes = (v: unknown): number => encoder.encode(JSON.stringify(v)).byteLength;

/** Where the latest turn starts in the history: the person's last message (the run's tool results and steering follow it). */
function latestTurnStart(history: readonly ModelMessage[]): number {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]!;
    if (m.role === "user" && (typeof m.content === "string" || m.content.some((b) => b.type !== "tool_result"))) return i;
  }
  return history.length;
}

/**
 * The copy of a chat that goes to storage. When the chat is too big for one storage value, images give way oldest first:
 * the thread's thumbnails, then what the model was shown, down to `MAX_CONVERSATION_BYTES`. The latest turn (the
 * person's last message and what its run added) keeps its images while the chat still fits `MAX_LATEST_TURN_BYTES`.
 * `c` itself is never changed, nor anything it holds: a run keeps showing the model this turn's images.
 */
export function storableConversation(c: Conversation): Conversation {
  let size = jsonBytes(c);
  if (size <= MAX_CONVERSATION_BYTES) return c;
  const items = c.items.slice();
  const history = c.history.slice();
  // Each step changes copies only (of the item or message it touches) and counts exactly what it saved.
  const dropThumbnails = (from: number, to: number, limit: number) => {
    for (let i = from; i < to && size > limit; i++) {
      const it = items[i]!;
      if (it.kind !== "user" || !it.attachments) continue;
      const attachments = it.attachments.slice();
      for (let j = 0; j < attachments.length && size > limit; j++) {
        const a = attachments[j]!;
        if (a.kind !== "image" || a.data === undefined) continue;
        const { data: _data, mediaType: _mediaType, ...label } = a;
        size -= jsonBytes(a) - jsonBytes(label);
        attachments[j] = label;
        items[i] = { ...it, attachments };
      }
    }
  };
  const dropImages = (from: number, to: number, limit: number) => {
    for (let i = from; i < to && size > limit; i++) {
      const m = history[i]!;
      if (typeof m.content === "string") continue;
      const content = m.content.slice();
      for (let j = 0; j < content.length && size > limit; j++) {
        const b = content[j]!;
        if (b.type === "image") {
          size -= jsonBytes(b) - jsonBytes(PRUNED_BLOCK);
          content[j] = { ...PRUNED_BLOCK };
          history[i] = { ...m, content };
        } else if (b.type === "tool_result" && Array.isArray(b.content)) {
          const inner = b.content.slice();
          for (let k = 0; k < inner.length && size > limit; k++) {
            const x = inner[k]!;
            if (x.type !== "image") continue;
            size -= jsonBytes(x) - jsonBytes(PRUNED_BLOCK);
            inner[k] = { ...PRUNED_BLOCK };
            content[j] = { ...b, content: inner };
            history[i] = { ...m, content };
          }
        }
      }
    }
  };
  // Inline checkpoint previews, oldest checkpoint first: their full copies live out of band (`snap:` keys).
  let checkpoints: RunCheckpoint[] | undefined;
  const stripCheckpoints = (limit: number) => {
    if (!c.checkpoints?.length) return;
    checkpoints ??= c.checkpoints.slice();
    for (let i = 0; i < checkpoints.length && size > limit; i++) {
      const cp = checkpoints[i]!;
      if (!cp.files.some((f) => f.beforeContent !== undefined || f.afterContent !== undefined)) continue;
      const files = cp.files.map(({ beforeContent: _b, afterContent: _a, ...meta }) => meta);
      const next = { ...cp, files };
      size -= jsonBytes(cp) - jsonBytes(next);
      checkpoints[i] = next;
    }
  };
  // Kept branches that are not on screen, least recently used first: their model history goes, their thread stays
  // (each message cut short, attachments dropped) and their summary says what happened.
  let branches: BranchInfo[] | undefined;
  const trimBranches = (limit: number) => {
    if (!c.branches?.length) return;
    branches ??= c.branches.slice();
    const order = branches.map((b, i) => ({ b, i })).filter(({ b }) => b.id !== c.activeBranchId && (b.history.length || b.items.length)).sort((x, y) => x.b.updatedAt - y.b.updatedAt);
    for (const { b, i } of order) {
      if (size <= limit) break;
      const items = b.items.map((it): ConvItem => (it.kind === "user" ? { kind: "user", id: it.id, text: it.text.length > TRIMMED_ITEM_TEXT ? `${it.text.slice(0, TRIMMED_ITEM_TEXT - 1)}…` : it.text, at: it.at } : it));
      const next: BranchInfo = { ...b, items, history: [], summary: b.summary ?? "Older branch: its model history was trimmed to fit storage." };
      size -= jsonBytes(b) - jsonBytes(next);
      branches[i] = next;
    }
  };
  let lastUser = -1;
  for (let i = items.length - 1; i >= 0 && lastUser < 0; i--) if (items[i]!.kind === "user") lastUser = i;
  const turn = latestTurnStart(history);
  dropThumbnails(0, Math.max(0, lastUser), MAX_CONVERSATION_BYTES);
  dropImages(0, turn, MAX_CONVERSATION_BYTES);
  stripCheckpoints(MAX_COMPACT_STATE_BYTES);
  trimBranches(MAX_COMPACT_STATE_BYTES);
  // Only when the latest turn alone is still too big does it give up images too (its thumbnails first).
  dropThumbnails(Math.max(0, lastUser), items.length, MAX_LATEST_TURN_BYTES);
  dropImages(turn, history.length, MAX_LATEST_TURN_BYTES);
  return { ...c, items, history, ...(checkpoints ? { checkpoints } : {}), ...(branches ? { branches } : {}) };
}

/**
 * A copy of `c` with what the person edits in the chat list (pin, archive, name, project, memory, seen) taken from the
 * stored chat `cur`, so a run's long-held copy never writes over those edits.
 */
function withStoredListFields(c: Conversation, cur: Conversation | undefined): Conversation {
  if (!cur) return c;
  const out: Conversation = { ...c, pinned: cur.pinned, archived: cur.archived, project: cur.project, projectId: cur.projectId, projectWorkspace: cur.projectWorkspace, memoryOff: cur.memoryOff };
  if (out.projectId === undefined) delete out.projectId;
  if (out.projectWorkspace === undefined) delete out.projectWorkspace;
  if (out.memoryOff === undefined) delete out.memoryOff;
  if (cur.seenAt !== undefined && cur.seenAt > (c.seenAt ?? 0)) out.seenAt = cur.seenAt;
  if (cur.titleSet) {
    out.title = cur.title;
    out.titleSet = true;
  }
  if (out.botScheduleHint === undefined) out.botScheduleHint = cur.botScheduleHint;
  return out;
}

const LIST_FIELDS = ["pinned", "archived", "project", "projectId", "projectWorkspace", "memoryOff", "seenAt", "title", "titleSet", "botScheduleHint"] as const satisfies readonly (keyof Conversation)[];

/** Keep a copy someone holds for long (a run's) in step with the list fields its save took from storage. */
export function adoptListFields(held: Conversation, saved: Conversation): void {
  for (const k of LIST_FIELDS) {
    if (saved[k] === undefined) Reflect.deleteProperty(held, k);
    else Object.assign(held, { [k]: saved[k] });
  }
}

/** The fields of a run's index entry that matter to the Tasks view; the index is rewritten only when they change. */
function indexSignature(r: Run): string {
  return JSON.stringify([r.status, r.steps.filter((s) => s.kind === "tool").length, r.endedAt ?? 0, !!r.paused, !!r.takenOver, r.title]);
}

export function runSummary(r: Run): RunSummary {
  return {
    id: r.id,
    conversationId: r.conversationId,
    title: r.title,
    status: r.status,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    steps: r.steps.filter((s) => s.kind === "tool").length,
    tokens: r.tokens,
    origin: r.origin,
    ...(r.paused ? { paused: true } : {}),
    ...(r.takenOver ? { takenOver: true } : {}),
    ...(r.parentRunId ? { parentRunId: r.parentRunId } : {}),
    ...(r.interactionMode && r.interactionMode !== "act" ? { interactionMode: r.interactionMode } : {}),
    ...(r.model ? { model: r.model } : {}),
    ...(r.dryRun ? { dryRun: true } : {}),
    ...(r.triggerSource ? { triggerSource: r.triggerSource } : {}),
    ...(r.error ? { error: r.error.slice(0, 500) } : {}),
  };
}

export function convSummary(c: Conversation): ConversationSummary {
  const triggers = c.botTriggers?.filter((t) => t.enabled).length ?? 0;
  return {
    id: c.id,
    ...(c.bot ? { bot: true } : {}),
    ...(c.botRole ? { botRole: c.botRole } : {}),
    ...(c.botMode ? { botMode: c.botMode } : {}),
    ...(c.botModel ? { botModel: c.botModel } : {}),
    ...(c.botTriageModel ? { botTriageModel: c.botTriageModel } : {}),
    ...(c.botScheduleHint !== undefined ? { botScheduleHint: c.botScheduleHint } : {}),
    ...(c.botAllowedActions ? { botAllowedActions: [...c.botAllowedActions] } : {}),
    ...(c.quietChecks ? { quietChecks: { ...c.quietChecks } } : {}),
    title: c.title,
    updatedAt: c.updatedAt,
    lastRunId: c.lastRunId,
    lastStatus: c.lastStatus,
    ...(c.pinned ? { pinned: true } : {}),
    ...(c.archived ? { archived: true } : {}),
    ...(c.project ? { project: c.project } : {}),
    ...(c.projectId ? { projectId: c.projectId } : {}),
    ...(c.memoryOff ? { memoryOff: true } : {}),
    ...(isUnread(c) ? { unread: true } : {}),
    ...(c.interactionMode && c.interactionMode !== "act" ? { interactionMode: c.interactionMode } : {}),
    ...(c.forkOf ? { forkOf: { conversationId: c.forkOf.conversationId, title: c.forkOf.title } } : {}),
    ...(c.branches?.length ? { branchCount: c.branches.length } : {}),
    ...(c.botPersona ? { botPersona: c.botPersona } : {}),
    ...(c.botHealth ? { botHealth: withoutCountedRuns(c.botHealth) } : {}),
    ...(triggers ? { botTriggersCount: triggers } : {}),
  };
}

/** The names the v2 contracts use for the two summaries. */
export const summaryOf = convSummary;
export const runSummaryOf = runSummary;

/** A run whose record names another chat (one a fork copied from its source). A record that names none is the chat's. */
const ownedElsewhere = (run: Run | undefined, convId: string) => typeof run?.conversationId === "string" && !!run.conversationId && run.conversationId !== convId;

/** The sub-agent runs a run started: delegate and hand-off steps, and every child of a parallel fan-out. */
function childRunIds(run: Pick<Run, "steps"> | undefined): string[] {
  const ids: string[] = [];
  for (const st of run?.steps ?? []) {
    if (st.subRunId) ids.push(st.subRunId);
    for (const child of st.children ?? []) if (child.subRunId) ids.push(child.subRunId);
  }
  return ids;
}

/** Run ids a chat's thread lists, on its active branch and on every kept branch. */
function threadRunIds(c: Conversation | undefined): Set<string> {
  const ids = new Set<string>();
  for (const it of c?.items ?? []) if (it.kind === "run") ids.add(it.runId);
  for (const b of c?.branches ?? []) for (const it of b.items) if (it.kind === "run") ids.add(it.runId);
  return ids;
}

/** A bot's health for a summary: the run ids kept to count each run once are bookkeeping, not shown anywhere. */
function withoutCountedRuns(h: NonNullable<Conversation["botHealth"]>): NonNullable<Conversation["botHealth"]> {
  const { countedRunIds: _counted, ...rest } = h;
  return rest;
}

/** A run ended (or waits for the person) after the chat was last seen. */
export function isUnread(c: Pick<Conversation, "doneAt" | "seenAt" | "lastStatus">): boolean {
  if (c.lastStatus === "waiting") return true;
  return !!c.doneAt && c.doneAt > (c.seenAt ?? 0);
}

/**
 * Read-modify-write of one storage value: compare-and-swap where the host has it (retried on contention), a plain set on
 * hosts without atomic storage. `update` gets the value as stored now and returns the next one, or `undefined` to leave
 * it as it is. Resolves with the value now stored. For indexes and logs whose loss is repairable, never for bot claims or
 * the safety records of `updateKvAtomic`.
 */
export async function updateKv<T>(kv: KvStore, key: string, update: (cur: T | undefined) => T | undefined): Promise<T | undefined> {
  return readModifyWrite(kv, key, update, false);
}

/**
 * `updateKv` for records that decide whether something runs (idempotency keys, dead-letter retries, runs per hour): only
 * by compare-and-swap. A host without atomic storage is refused (`atomic_unavailable`) before anything is written: a plain
 * write there could let two firings of one event, or two retries of one dead letter, both run.
 */
export async function updateKvAtomic<T>(kv: KvStore, key: string, update: (cur: T | undefined) => T | undefined): Promise<T | undefined> {
  return readModifyWrite(kv, key, update, true);
}

async function readModifyWrite<T>(kv: KvStore, key: string, update: (cur: T | undefined) => T | undefined, atomic: boolean): Promise<T | undefined> {
  if (atomic && !kv.compareExchange) throw atomicUnavailable(key);
  for (let tries = 0; tries < 50; tries++) {
    const cur = await kv.get<T>(key);
    const next = update(cur);
    if (next === undefined) return cur;
    if (await swapOrSet(kv, key, cur, next, { atomic })) return next;
  }
  throw new Error(`Could not update ${key} after concurrent changes.`);
}

const atomicUnavailable = (key: string) =>
  Object.assign(new Error(`This host cannot safely change ${key}: atomic storage is unavailable. Nothing was written.`), { code: "atomic_unavailable", detail: { key } });

/**
 * Write `next` where `expected` is still stored. Resolves `false` when another writer got there first.
 * - A host without atomic storage (no `compareExchange`, or one whose host has no such operation: `not_found`, raised
 *   before anything is written) gets a plain write, as before.
 * - A host that answered a compare-and-swap without saying whether it swapped (`unsupported_atomic_response`) may have
 *   committed it, and another writer may have committed a swap on top since: a plain write there could undo either. The
 *   value is read back; when it is `next`, the write stands. Otherwise the outcome is unknown and this throws
 *   `atomic_outcome_unknown` instead of writing: the caller must not repeat a non-idempotent change on it.
 * With `atomic`, a host without compare-and-swap is refused (`atomic_unavailable`) instead of getting a plain write.
 */
export async function swapOrSet(kv: KvStore, key: string, expected: unknown, next: unknown, o: { atomic?: boolean } = {}): Promise<boolean> {
  if (!kv.compareExchange) {
    if (o.atomic) throw atomicUnavailable(key);
    await kv.set(key, next);
    return true;
  }
  try {
    return await kv.compareExchange(key, expected, next);
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code === "not_found") {
      if (o.atomic) throw atomicUnavailable(key);
      await kv.set(key, next);
      return true;
    }
    if (code !== "unsupported_atomic_response") throw e;
    if (JSON.stringify(await kv.get<unknown>(key)) === JSON.stringify(next)) return true;
    throw Object.assign(new Error(`Could not confirm whether ${key} was saved: storage gave no compare-and-swap result. Nothing more was written.`), { code: "atomic_outcome_unknown", detail: { key } });
  }
}

const V2_BOT_FIELDS = ["botPersona", "botFallbackModel", "botThinking", "botMaxSteps", "botTokenBudget", "botMaxRunsPerHour", "botCircuitThreshold", "botSkills", "botTriggers", "botHandoffs", "botHealth", "botOutputSchema", "botTestCases"] as const satisfies readonly (keyof Conversation)[];
type V2BotField = (typeof V2_BOT_FIELDS)[number];

function upsert<T extends { id: string }>(list: T[], item: T, sortKey: (x: T) => number): T[] {
  const next = list.filter((x) => x.id !== item.id);
  next.push(item);
  next.sort((a, b) => sortKey(b) - sortKey(a));
  return next.slice(0, MAX_INDEX);
}

export class AgentStore {
  // Serialize writes per key so overlapping saves from one process never interleave read-modify-write.
  private chain = new Map<string, Promise<unknown>>();
  /** The index signature each run was last indexed with (see `indexSignature`). */
  private indexed = new Map<string, string>();
  /** `onIndexError` hears of a chat whose index entry could not be updated after its save committed (it is marked for `reconcileIndex`). */
  constructor(readonly kv: KvStore, private readonly o: { onIndexError?: (id: string, error: unknown) => void } = {}) {}

  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chain.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.chain.set(key, next.catch(() => undefined));
    return next;
  }

  /** A bot edit/delete must exclude turns in every view and worker. */
  async withBotLock<T>(id: string, fn: () => Promise<T>, releaseOnError = false, force = false): Promise<T> {
    if (!force && !(await this.getConversation(id))?.bot) return fn();
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (!cas) throw new Error("Atomic storage is unavailable.");
    const owner = { id: globalThis.crypto.randomUUID(), at: Date.now() };
    if (!await cas(K.lock(id), undefined, owner)) throw new Error("This bot has an active or interrupted run. Check it before recovery.");
    let result: T;
    try { result = await fn(); }
    catch (e) {
      // Metadata edits cannot dispatch host actions; do not strand a claim if their write fails. Any other change that
      // failed part way is sealed: this holder writes nothing more, and a person checks what it changed.
      const after: BotClaim | undefined = releaseOnError ? undefined : { ...owner, sealed: { at: Date.now(), reason: "change_failed" } };
      await cas(K.lock(id), owner, after).catch(() => false);
      throw e;
    }
    if (!await cas(K.lock(id), owner, undefined)) throw new Error("Bot claim changed before release.");
    return result;
  }

  /**
   * Make an engine-owned change to a bot's record (health, trigger state) while its claim excludes every turn: a turn
   * saves its whole in-memory chat, so a change made beside a live turn would be written over. A free claim is taken for
   * the change. A claim still held by `keptRun` (a run of this caller that has returned and handed its claim back,
   * `RunOptions.keepBotClaim`) is this caller's own, unsealed claim: the change runs under it, and the caller then
   * releases or seals it. Any other holder, or a sealed claim (its holder promised to write nothing more), refuses.
   */
  async withBotRecordClaim<T>(id: string, fn: () => Promise<T>, keptRun?: string): Promise<T> {
    const held = await this.kv.get<unknown>(K.lock(id));
    if (held === undefined || held === null) return this.withBotLock(id, fn, true);
    const claim = asClaim(held);
    if (!keptRun || claim?.id !== keptRun || claim.sealed) throw new Error("This bot has an active or interrupted run. Check it before recovery.");
    return fn();
  }

  /**
   * Release the claim a clean run handed to its caller (`RunOptions.keepBotClaim`) once the caller's record update is
   * confirmed saved. Only that run's own unsealed claim is released; resolves `false` when the claim is no longer it.
   */
  async releaseRunClaim(id: string, runId: string): Promise<boolean> {
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (!cas) throw new Error("Atomic storage is unavailable.");
    const held = await this.kv.get<unknown>(K.lock(id));
    const claim = asClaim(held);
    if (claim?.id !== runId || claim.sealed) return false;
    return cas(K.lock(id), held, undefined);
  }

  /**
   * Seal a run's own claim after its holder's last write for this bot (see `BotClaim`): the claim stays held, now with
   * the holder's proof that it writes nothing more, for a person to check the run and release it (`recoverBotLock`).
   * `o.trigger` is a firing the holder could not confirm counted; the release counts it. `o.reconcile` is what the holder
   * could not finish writing, sealed with the claim in one write (`ClaimReconcile`). Resolves `false` when the claim is
   * no longer this run's unsealed claim.
   */
  async sealRunClaim(id: string, runId: string, reason: ClaimSealReason, o: { trigger?: ClaimTriggerAccount; reconcile?: ClaimReconcile } = {}): Promise<boolean> {
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (!cas) throw new Error("Atomic storage is unavailable.");
    const held = await this.kv.get<unknown>(K.lock(id));
    const claim = asClaim(held);
    if (claim?.id !== runId || claim.sealed) return false;
    const sealed: BotClaim = { ...(held as BotClaim), ...(o.reconcile ? { reconcile: o.reconcile } : {}), sealed: { at: Date.now(), reason, ...(o.trigger ? { trigger: o.trigger } : {}) } };
    return cas(K.lock(id), held, sealed);
  }

  /**
   * Keep what a run's holder could not finish writing on its own claim, left unsealed (its outcome is unknown, so no seal
   * may promise it has stopped). Resolves `false` when the claim is no longer this run's unsealed claim.
   */
  async noteRunClaimReconcile(id: string, runId: string, reconcile: ClaimReconcile): Promise<boolean> {
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (!cas) throw new Error("Atomic storage is unavailable.");
    const held = await this.kv.get<unknown>(K.lock(id));
    const claim = asClaim(held);
    if (claim?.id !== runId || claim.sealed) return false;
    return cas(K.lock(id), held, { ...(held as BotClaim), reconcile });
  }

  /** Follow-up writes recovered runs left unfinished, newest first (see `ClaimReconcile`). */
  async listBotReconcile(id: string): Promise<ReconcileLogEntry[]> {
    const v = await this.kv.get<unknown>(K.botReconcile(id));
    return Array.isArray(v) ? (v as ReconcileLogEntry[]) : [];
  }

  private async updateIndex<T>(key: string, update: (items: T[]) => T[]): Promise<void> {
    await this.serial(key, async () => {
      for (let tries = 0; tries < 100; tries++) {
        const current = await this.kv.get<T[]>(key);
        const next = update(Array.isArray(current) ? current : []);
        // Older hosts cannot atomically maintain indexes (`swapOrSet`). Bot claims themselves never fall back.
        if (await swapOrSet(this.kv, key, current, next)) return;
      }
      throw new Error(`Could not update ${key} after concurrent changes.`);
    });
  }

  /** One atomic value contains both the index and payloads; never fall back to non-atomic writes. */
  async updateOutbox<T extends { id: string }>(id: string, update: (items: T[]) => T[]): Promise<T[]> {
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (!cas) throw new Error("Atomic storage is unavailable.");
    const key = K.outbox(id);
    for (let n = 0; n < 100; n++) {
      const old = await this.kv.get<T[]>(key);
      if (old !== undefined && !Array.isArray(old)) throw new Error("Invalid outbox data.");
      const next = update(old ?? []);
      if (await cas(key, old, next)) return next;
    }
    throw new Error("Outbox changed too often; message was not sent.");
  }

  /** A permanent tombstone wins the same CAS as message admission, including stale views. */
  async withBotDeletion<T>(id: string, fn: (check: () => Promise<void>) => Promise<T>): Promise<T> {
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (!cas) throw new Error("Atomic storage is unavailable.");
    const key = K.outbox(id);
    for (let n = 0; n < 100; n++) {
      const old = await this.kv.get<unknown>(key);
      const previous = old as { deleted?: boolean; id?: string; started?: boolean } | undefined;
      if (old !== undefined && !Array.isArray(old) && (!previous?.deleted || !previous.id)) throw new Error("Invalid deletion claim.");
      if (Array.isArray(old) && old.length) throw new Error("Resolve saved messages before deleting this bot.");
      const tombstone = previous?.deleted ? previous : { deleted: true, id: globalThis.crypto.randomUUID() };
      if (!await cas(key, old, tombstone)) continue;
      const check = async () => {
        if (!await cas(key, tombstone, { ...tombstone, started: true })) throw new Error("Deletion claim changed; bot was not deleted.");
      };
      return fn(check);
    }
    throw new Error("Outbox changed too often; bot was not deleted.");
  }

  async recoverBotDeletion(id: string, observed: unknown): Promise<boolean> {
    if (!observed || typeof observed !== "object" || (observed as { deleted?: unknown }).deleted !== true || (observed as { started?: unknown }).started) return false;
    if (!(await this.getConversation(id))?.bot || !this.kv.compareExchange) return false;
    return this.withBotLock(id, async () => {
      if (!(await this.getConversation(id))?.bot) return false;
      return this.kv.compareExchange!(K.outbox(id), observed, []);
    }, true);
  }

  /**
   * Release a stuck claim, comparing the exact value the person saw. Fails closed: storage has no fence that would stop
   * a stale holder's later writes (chat saves, memory writes, actions on other systems) and no record of whether the
   * holder is alive, so no age, run record or chat state proves that a holder has stopped. A claim is released only when
   * - its holder sealed it (`BotClaim.sealed`): the holder's own proof that it writes nothing more; or
   * - the person attests the holder has stopped (`holderStopped`: they know the window or worker that held it is gone,
   *   e.g. it crashed or was restarted). That is their judgment, not something Mini can check.
   * Anything else is refused with `holder_unconfirmed`. Two more checks fail closed whoever holds the claim:
   * - approval requests the run left pending on the host (`BotClaim.unresolvedRequests`) may still be approved and run
   *   their action: each one must be named in `resolvedRequests`, the person's word that they answered or withdrew it
   *   (`unresolved_requests` otherwise). Stopping the holder does not stop the host from running an approved request;
   * - follow-up writes the run left undone (`BotClaim.reconcile`) are finished first from their recorded repair
   *   (`FollowUpRepair`). One with no repair Mini can make needs `reconciled`, the person's word that they settled it by
   *   hand (`reconcile_unrepaired` otherwise). A repair that fails puts the observed claim back and throws
   *   (`reconcile_failed`): the bot is never released with a follow-up that could let its event run twice.
   *
   * Before the release, an ended run is counted in the bot's record (health, and the trigger firing a sealed claim names)
   * exactly once: the count is idempotent, so a retried or concurrent recovery, or a holder whose own count did land
   * unconfirmed, never counts it twice. Resolves `false` when the claim is no longer the observed one.
   */
  async recoverBotLock(id: string, observed: unknown, o: { holderStopped?: boolean; resolvedRequests?: readonly string[]; reconciled?: boolean } = {}): Promise<boolean> {
    const cas = this.kv.compareExchange?.bind(this.kv);
    const claim = asClaim(observed);
    if (!claim || !cas) return false;
    if (JSON.stringify(await this.kv.get<unknown>(K.lock(id))) !== JSON.stringify(observed)) return false;
    // The claim a recovery took over is the one whose run is counted: an interrupted recovery is recovered for it.
    const original = originalClaim(claim);
    const runId = typeof original.id === "string" && original.id.startsWith("run_") ? original.id : undefined;
    const unresolvedRequests = claimRequests(claim);
    const reconcile = original.reconcile;
    const detail = {
      conversation: id,
      ...(runId ? { runId } : {}),
      ...(claim.recovering ? { interruptedRecovery: true } : {}),
      ...(reconcile ? { reconcile } : {}),
      ...(unresolvedRequests.length ? { unresolvedRequests } : {}),
      ...(original.admission ? { admission: original.admission } : {}),
    };
    if (!claim.sealed && !o.holderStopped) {
      throw Object.assign(
        new Error("Mini can't confirm that whatever holds this bot has stopped: it never recorded that it finished. If it is still running, releasing now lets it overwrite newer changes. Release it only if you know the window or worker that ran it has closed, crashed or restarted."),
        { code: "conflict", detail: { reason: "holder_unconfirmed", ...detail } },
      );
    }
    const resolved = new Set(o.resolvedRequests ?? []);
    const open = unresolvedRequests.filter((r) => !resolved.has(r));
    if (open.length) {
      throw Object.assign(
        new Error(`The run stopped while ${open.length === 1 ? "an action was" : `${open.length} actions were`} waiting for approval (${open.join(", ")}). Someone may still approve ${open.length === 1 ? "it" : "them"} and the host run the action. Answer or withdraw each request on the host, then confirm each one here.`),
        { code: "conflict", detail: { reason: "unresolved_requests", ...detail, openRequests: open } },
      );
    }
    if (reconcile && !reconcile.repair && !o.reconciled) {
      throw Object.assign(
        new Error("The run left follow-up writes undone that Mini cannot finish by itself (its dead letter, idempotency record or retry status). Check them and settle them by hand, then confirm here."),
        { code: "conflict", detail: { reason: "reconcile_unrepaired", ...detail } },
      );
    }
    // The recovery takes the claim over first, by compare-and-swap on the exact value seen: of two recoveries of one
    // claim only one gets it, so only one counts the run, and none writes after another released it. The recovery's
    // own claim is unsealed: a recovery that dies part way leaves the bot held, and releasing that needs the person's
    // word that it stopped (`holderStopped`), like any other unsealed claim.
    const mine: BotClaim = { id: `recover_${globalThis.crypto.randomUUID()}`, at: Date.now(), recovering: observed };
    if (!await cas(K.lock(id), observed, mine)) return false;
    try {
      // Nothing else writes the chat while the recovery holds the claim. An unended run is not counted: how it ended is unknown.
      const run = runId ? await this.getRun(runId) : undefined;
      if (run && TERMINAL.has(run.status) && typeof run.endedAt === "number") {
        const trigger = original.trigger ?? original.sealed?.trigger;
        await this.modifyConversation(id, (c) => (accountRun(c, run, Date.now(), trigger) ? undefined : false));
      }
      // Unfinished follow-up writes are finished (idempotently) and logged before the claim goes, however often an
      // interrupted recovery is retried, so releasing the claim never loses them or lets the event run twice.
      if (reconcile) {
        if (reconcile.repair) await this.applyFollowUpRepair(id, reconcile.repair);
        const entry: ReconcileLogEntry = { ...reconcile, resolution: { at: Date.now(), how: reconcile.repair ? "repaired" : "acknowledged" } };
        const same = (e: ClaimReconcile) => e.at === reconcile.at && e.runId === reconcile.runId;
        await updateKv<ReconcileLogEntry[]>(this.kv, K.botReconcile(id), (cur) => {
          const list = Array.isArray(cur) ? cur : [];
          return list.some(same) ? undefined : [entry, ...list].slice(0, MAX_RECONCILE_ENTRIES);
        });
      }
    } catch (e) {
      // Nothing was released: the claim goes back to what the person saw, for them to try again.
      await cas(K.lock(id), mine, observed).catch(() => false);
      throw Object.assign(new Error(`The bot was not released: ${errText(e)}`), { code: "conflict", detail: { reason: "reconcile_failed", ...detail }, cause: e });
    }
    if (!await cas(K.lock(id), mine, undefined)) throw new Error("The recovery's claim on this bot changed before release; check the bot.");
    return true;
  }

  /** Finish a run's follow-up writes from their recorded repair (see `FollowUpRepair`). Every write is idempotent. */
  private async applyFollowUpRepair(id: string, repair: FollowUpRepair): Promise<void> {
    for (const entry of repair.deadLetters ?? []) await ensureDeadLetter(this.kv, entry);
    // Settled now, not when the event first came in: a run held for more than a day still answers repeats of its
    // event for a full day after its release.
    if (repair.idempotency) {
      const { key, at, result, fireId } = repair.idempotency;
      await recordTriggerIdempotency(this.kv, id, key, Date.now(), result, { firstAt: at, ...(fireId ? { fireId } : {}) });
    }
    if (repair.retry) await settleRetryingDeadLetter(this.kv, repair.retry.deadLetterId, repair.retry.patch, repair.retry.attemptId);
  }

  /**
   * The chat index, after bringing in any chat whose index entry may be missing (`reconcileIndex`). A reconcile that
   * fails leaves the list as it is; the chats stay marked and are tried again on the next list.
   */
  async listConversations(): Promise<ConversationSummary[]> {
    const pending = await this.kv.get<unknown>(K.convIndexPending).catch(() => undefined);
    if (Array.isArray(pending) && pending.length) await this.reconcileIndex().catch(() => undefined);
    const v = await this.kv.get<ConversationSummary[]>(K.convIndex);
    return Array.isArray(v) ? v : [];
  }

  /**
   * Index every chat marked as possibly behind the index (`K.convIndexPending`, see `IndexMark`). Each entry is built from
   * the chat as stored now, so this never repeats or changes a save. A mark is cleared only when its save is known to have
   * committed before this index pass (the stored chat carries its token: the entry just built covers it), or once it is
   * older than `INDEX_MARK_TTL_MS`. A mark whose save may still be on its way (its token is not stored yet) stays: if that
   * save commits and its writer dies before indexing it, the next list still brings it in. Resolves with the chats
   * indexed and those that still failed (left marked).
   */
  async reconcileIndex(): Promise<{ indexed: string[]; failed: string[] }> {
    const marks = asIndexMarks(await this.kv.get<unknown>(K.convIndexPending));
    const indexed: string[] = [];
    const failed: string[] = [];
    const drop: IndexMark[] = [];
    const now = Date.now();
    for (const id of new Set(marks.map((m) => m.id))) {
      const mine = marks.filter((m) => m.id === id);
      try {
        // Read before indexing: a token seen here belongs to a save the index pass below reads after.
        const stored = await this.kv.get<unknown>(K.conv(id));
        if (stored) await this.indexConversation(id);
        const tokens = storedTokens(stored);
        for (const m of mine) if (now - m.at > INDEX_MARK_TTL_MS || (stored && (m.v === undefined || tokens.includes(m.v)))) drop.push(m);
        if (stored) indexed.push(id);
      } catch (e) {
        failed.push(id);
        this.reportIndexError(id, e);
      }
    }
    if (drop.length) await this.clearIndexMarks(drop).catch(() => undefined);
    return { indexed, failed };
  }

  /**
   * Mark a chat as possibly behind the index before a save with token `v` (see `IndexMark`). Every save keeps its own
   * mark beside any other's, and no mark is ever evicted for it (`MAX_INDEX_MARKS`). Throws when the mark is not
   * confirmed saved, or there is no room for it: the save must not go ahead without it.
   */
  private async markIndexPending(id: string, v: string): Promise<IndexMark> {
    const mark: IndexMark = { id, at: Date.now(), v };
    for (let attempt = 0; attempt < 2; attempt++) {
      let full = false;
      await updateKv<IndexMark[]>(this.kv, K.convIndexPending, (cur) => {
        const all = asIndexMarks(cur);
        const live = all.filter((m) => mark.at - m.at <= INDEX_MARK_TTL_MS);
        full = live.length >= MAX_INDEX_MARKS;
        if (!full) return [...live, mark];
        return live.length < all.length ? live : undefined;
      });
      if (!full) return mark;
      // Committed saves' marks are cleared by an index pass; marks of saves still on their way stay.
      if (attempt === 0) await this.reconcileIndex().catch(() => undefined);
    }
    throw Object.assign(new Error("Too many chat saves are waiting for the chat list to catch up, so this save was not made. Try again in a moment."), {
      code: "index_marks_full",
      detail: { conversation: id, limit: MAX_INDEX_MARKS },
    });
  }

  /** Clear exactly these marks; any other mark (another save's, or a newer one of the same chat) stays. */
  private async clearIndexMarks(marks: IndexMark[]): Promise<void> {
    await updateKv<IndexMark[]>(this.kv, K.convIndexPending, (cur) => {
      const list = asIndexMarks(cur);
      const next = list.filter((m) => !marks.some((d) => sameMark(d, m)));
      return next.length === list.length ? undefined : next;
    });
  }

  private reportIndexError(id: string, error: unknown): void {
    try {
      this.o.onIndexError?.(id, error);
    } catch {
      // a listener never changes how a save ended
    }
  }
  async getConversation(id: string): Promise<Conversation | undefined> {
    const stored = await this.kv.get<Conversation>(K.conv(id));
    return stored ? withoutTokens(stored) : undefined;
  }
  /**
   * Save a chat. A run holds its chat in memory for a long time, so the fields the person edits in the list meanwhile
   * (pin, archive, name, project, seen) are taken from what is stored instead of being written over. `c` is never
   * changed (a too-big chat is trimmed in the stored copy only, see `storableConversation`); the result is `c` with
   * the stored list fields, before any trimming.
   */
  saveConversation(c: Conversation, o: { raw?: boolean } = {}): Promise<Conversation> {
    return this.serial(K.conv(c.id), () => this.writeConversation(c, o));
  }

  /**
   * Compare-and-swap like every other chat write (`casConversation`), so a list-field edit (pin, archive, name, project,
   * seen) another view or worker lands between the read and the write is merged on the retry instead of written over.
   */
  private async writeConversation(c: Conversation, o: { raw?: boolean }): Promise<Conversation> {
    const key = K.conv(c.id);
    // Every save is marked before it commits (`IndexMark`): if it commits and its index entry then fails, or the process
    // dies between the two, the next list brings it in. A mark that fails saves nothing.
    const v = globalThis.crypto.randomUUID();
    const mark = await this.markIndexPending(c.id, v);
    for (let tries = 0; tries < 100; tries++) {
      const stored = (await this.kv.get<Conversation>(key)) ?? undefined;
      const next = o.raw ? withoutTokens(c) : withStoredListFields(withoutTokens(c), stored ? withoutTokens(stored) : undefined);
      if (!await this.swap(key, stored, stamped(next, stored, v))) continue;
      await this.indexAfterCommit(c.id, mark);
      return next;
    }
    // Nothing committed (every swap was refused): the mark has nothing to cover.
    await this.clearIndexMarks([mark]).catch(() => undefined);
    throw new Error(`Could not save ${key} after concurrent changes.`);
  }

  /** `swapOrSet` on this store's storage. */
  private swap(key: string, expected: unknown, next: unknown): Promise<boolean> {
    return swapOrSet(this.kv, key, expected, next);
  }

  /**
   * Index a chat whose save has committed. The save stands whether or not its index entry follows: reporting it as failed
   * would have callers save again (a stale second save, a count made twice). A failed entry keeps the save's mark, made
   * before it committed, for `reconcileIndex`, and is reported to `onIndexError`; the next list rebuilds it from the
   * stored chat. Once the entry is in (built from a read made after this save committed), only this save's own mark is
   * cleared: another save's mark, which may cover a save not indexed yet, stays.
   */
  private async indexAfterCommit(id: string, mark: IndexMark): Promise<void> {
    try {
      await this.indexConversation(id);
    } catch (e) {
      this.reportIndexError(id, e);
      return;
    }
    await this.clearIndexMarks([mark]).catch((e: unknown) => this.reportIndexError(id, e));
  }

  /**
   * Bring a chat's index entry in step with the chat as stored now. The summary is built from a read of the chat made
   * after the index was read and is swapped in only if the index is still that one: a writer that indexes late (after a
   * newer save of the same chat was indexed) fails its swap and retries from the newer chat, so the index never goes
   * back to an older summary. A chat that is gone leaves the index.
   */
  private indexConversation(id: string): Promise<void> {
    return this.serial(K.convIndex, async () => {
      for (let tries = 0; tries < 100; tries++) {
        const current = await this.kv.get<ConversationSummary[]>(K.convIndex);
        const list = Array.isArray(current) ? current : [];
        const stored = await this.kv.get<Conversation>(K.conv(id));
        const next = stored ? upsert(list, convSummary(stored), (x) => x.updatedAt) : list.filter((x) => x.id !== id);
        if (JSON.stringify(next) === JSON.stringify(list) && Array.isArray(current)) return;
        if (await this.swap(K.convIndex, current ?? undefined, next)) return;
      }
      throw new Error(`Could not update ${K.convIndex} after concurrent changes.`);
    });
  }
  /**
   * Delete a chat and everything kept for it (DC3): the transcript, every run (the traces, with sub-agent runs and their
   * stop and pause flags), the run index entries that carry its usage, its unsent draft, and its queued starts.
   * Other chats are untouched. Files the agent made in the person's folders are not touched either.
   */
  /** Everything the chat's runs made (files, from the runs' ledgers), and the ids of those runs, before the chat is deleted. */
  async chatFiles(id: string): Promise<{ files: FileRecord[]; runIds: string[] }> {
    const { runIds, runs } = await this.ownedRuns(id, await this.getConversation(id));
    const files: FileRecord[] = [];
    for (const run of runs) for (const f of run.files ?? []) files.push(f);
    return { files, runIds: [...runIds] };
  }

  /**
   * The runs a chat owns, with their sub-agent runs: those its thread (any branch) lists and those the index files under
   * it. A run a fork copied from its source chat stays the source's: its record names the other chat, so deleting the
   * fork never deletes it (nor the files it made).
   */
  private async ownedRuns(id: string, c: Conversation | undefined): Promise<{ runIds: Set<string>; runs: Run[] }> {
    const roots = threadRunIds(c);
    // Runs of this chat that the transcript no longer lists (a crashed start, an older version) are in the index.
    for (const r of await this.listRuns()) if (r.conversationId === id) roots.add(r.id);
    const runIds = new Set<string>();
    const runs: Run[] = [];
    const visit = async (rid: string, root: boolean): Promise<void> => {
      if (runIds.has(rid)) return;
      const run = await this.getRun(rid);
      if (root && ownedElsewhere(run, id)) return;
      runIds.add(rid);
      if (!run) return;
      runs.push(run);
      for (const sub of childRunIds(run)) await visit(sub, false);
    };
    for (const rid of roots) await visit(rid, true);
    return { runIds, runs };
  }

  async deleteConversation(id: string): Promise<void> {
    const c = await this.getConversation(id);
    if (c?.bot) return this.deleteBotConversation(id, c);
    const { runIds, runs } = await this.ownedRuns(id, c);
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
    await this.updateIndex<RunSummary>(K.runIndex, (runs) => runs.filter((r) => r.conversationId !== id && !runIds.has(r.id)));
    await this.serial(K.queued, async () => {
      const q = await this.kv.get<{ conversationId?: string }[]>(K.queued);
      if (Array.isArray(q) && q.some((x) => x.conversationId === id)) await this.kv.set(K.queued, q.filter((x) => x.conversationId !== id));
    });
    if (!this.kv.delete) return;
    for (const k of convKeys(id)) if (!c?.bot || k !== K.outbox(id)) await this.kv.delete(k);
    await deleteRefs(this.kv, [...runs.flatMap(runRefs), ...checkpointRefs(c?.checkpoints)]);
    for (const rid of runIds) {
      await this.kv.delete(K.run(rid));
      await this.kv.delete(K.stop(rid));
      await this.kv.delete(K.ctl(rid));
    }
  }

  /** Keep parents until descendants are gone, so interrupted cleanup can be retried. */
  private async deleteBotConversation(id: string, c: Conversation): Promise<void> {
    if (!this.kv.delete) throw new Error("Storage cannot delete bot data.");
    // First, and fenced for good: its failed runs go with it (nothing is left to retry them on), and every dead letter
    // write for it from now on, however delayed (a rate-limit hold, a run's follow-up), is refused by the same swap.
    await fenceDeletedBotDeadLetters(this.kv, id, Date.now());
    const roots = threadRunIds(c);
    for (const r of await this.listRuns()) if (r.conversationId === id) roots.add(r.id);
    const visited = new Set<string>();
    const removeRun = async (rid: string, root: boolean): Promise<void> => {
      if (visited.has(rid)) return;
      const run = await this.getRun(rid);
      if (root && ownedElsewhere(run, id)) return;
      visited.add(rid);
      for (const sub of childRunIds(run)) await removeRun(sub, false);
      await deleteRefs(this.kv, runRefs(run));
      await this.kv.delete!(K.stop(rid));
      await this.kv.delete!(K.ctl(rid));
      await this.kv.delete!(K.run(rid));
    };
    for (const rid of roots) await removeRun(rid, true);
    await this.serial(K.queued, async () => {
      const q = await this.kv.get<{ conversationId?: string }[]>(K.queued);
      if (Array.isArray(q) && q.some((x) => x.conversationId === id)) await this.kv.set(K.queued, q.filter((x) => x.conversationId !== id));
    });
    await clearBotRunLedger(this.kv, id);
    for (const k of convKeys(id)) if (k !== K.outbox(id) && k !== K.conv(id)) await this.kv.delete(k);
    await deleteRefs(this.kv, checkpointRefs(c.checkpoints));
    await this.updateIndex<RunSummary>(K.runIndex, (runs) => runs.filter((r) => r.conversationId !== id && !visited.has(r.id)));
    await this.kv.delete(K.conv(id));
    await this.finishBotDeletion(id);
  }

  async finishBotDeletion(id: string): Promise<void> {
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
  }

  /**
   * Change a stored chat in place: `fn` gets the chat as stored now and edits it (return `false` to leave it unsaved).
   * For fields that change outside a run (a bot's health and trigger state, its branches), where a patch built from
   * an older copy would undo edits made meanwhile. Writes the chat as given (no list-field merge).
   */
  modifyConversation(id: string, fn: (c: Conversation) => void | false): Promise<Conversation | undefined> {
    return this.serial(K.conv(id), () => this.casConversation(id, (c) => (fn(c) === false ? false : c)));
  }

  /**
   * Compare-and-swap the stored chat: `edit` gets a fresh copy of what is stored now and returns the next chat (or `false`
   * to leave it). Retried when another process wrote in between, so edits from other views and workers are never lost.
   * Hosts without atomic storage fall back to a plain write, as `updateKv` does.
   */
  private async casConversation(id: string, edit: (c: Conversation) => Conversation | false): Promise<Conversation | undefined> {
    const key = K.conv(id);
    // Marked before its first swap, like every save (`IndexMark`); a change that ends up writing nothing clears its mark.
    let mark: IndexMark | undefined;
    const v = globalThis.crypto.randomUUID();
    const unmark = async () => { if (mark) await this.clearIndexMarks([mark]).catch(() => undefined); };
    for (let tries = 0; tries < 100; tries++) {
      const stored = await this.kv.get<Conversation>(key);
      if (!stored) {
        await unmark();
        return undefined;
      }
      const next = edit(withoutTokens(JSON.parse(JSON.stringify(stored)) as Conversation));
      if (next === false) {
        await unmark();
        return withoutTokens(stored);
      }
      mark ??= await this.markIndexPending(id, v);
      if (!await this.swap(key, stored, stamped(next, stored, v))) continue;
      await this.indexAfterCommit(id, mark);
      return withoutTokens(next);
    }
    await unmark();
    throw new Error(`Could not update ${key} after concurrent changes.`);
  }

  /** Keep a chat's list fields (pin, archive, name, project, seen) in step with its stored object. */
  async updateConversation(id: string, patch: Partial<Pick<Conversation, "pinned" | "archived" | "title" | "titleSet" | "project" | "projectId" | "projectWorkspace" | "memoryOff" | "seenAt" | "botRole" | "botInstructions" | "botMode" | "botModel" | "botTriageModel" | "botScheduleHint" | "botAllowedActions" | "quietChecks" | V2BotField>>): Promise<Conversation | undefined> {
    return this.serial(K.conv(id), () => this.casConversation(id, (c) => {
      const next: Conversation = { ...c, ...patch };
      if (patch.pinned === false) delete next.pinned;
      if (patch.archived === false) delete next.archived;
      if (patch.project === "") {
        delete next.project;
        delete next.projectId;
        delete next.projectWorkspace;
      }
      if (patch.memoryOff === false) delete next.memoryOff;
      if ("botModel" in patch && !patch.botModel) delete next.botModel;
      if ("botTriageModel" in patch && !patch.botTriageModel) delete next.botTriageModel;
      if ("botScheduleHint" in patch && !patch.botScheduleHint) delete next.botScheduleHint;
      if ("botAllowedActions" in patch && !patch.botAllowedActions?.length) delete next.botAllowedActions;
      // `0` is a real value for the numeric limits (no limit); only an explicit `undefined` clears a v2 field.
      for (const k of V2_BOT_FIELDS) if (k in patch && patch[k] === undefined) delete next[k];
      return next;
    }));
  }

  async getDraft(convId: string): Promise<string> {
    const v = await this.kv.get<string>(K.draft(convId));
    return typeof v === "string" ? v : "";
  }
  async setDraft(convId: string, text: string): Promise<void> {
    if (!text.trim()) {
      await this.kv.delete?.(K.draft(convId));
      return;
    }
    await this.kv.set(K.draft(convId), text.slice(0, 20_000));
  }

  /** Chats whose title or messages contain every word of `query` (newest first), with a short excerpt. */
  async searchConversations(query: string, limit = 30): Promise<{ id: string; title: string; excerpt?: string }[]> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const out: { id: string; title: string; excerpt?: string }[] = [];
    for (const sum of (await this.listConversations()).slice(0, 200)) {
      if (out.length >= limit) break;
      const title = sum.title.toLowerCase();
      if (words.every((w) => title.includes(w))) {
        out.push({ id: sum.id, title: sum.title });
        continue;
      }
      const c = await this.getConversation(sum.id);
      if (!c) continue;
      const texts = c.items.filter((i): i is Extract<typeof i, { kind: "user" }> => i.kind === "user").map((i) => i.text);
      const hit = texts.find((t) => words.every((w) => t.toLowerCase().includes(w)));
      if (hit) {
        const at = hit.toLowerCase().indexOf(words[0]);
        out.push({ id: sum.id, title: sum.title, excerpt: (at > 30 ? "…" : "") + hit.slice(Math.max(0, at - 30), at + 90).replace(/\s+/g, " ").trim() });
      }
    }
    return out;
  }

  /**
   * Full-text search for other apps (`agent.conversations.search.v1`): chats where every word of `query` appears in the
   * title or anywhere in the messages (what the person typed and the model's text replies), ignoring case. Chats whose
   * title holds every word come first, then the rest, each newest first. A hit's `preview` holds the words its title
   * lacks, so a caller that filters on `title + summary + preview` (the shell's palette) keeps every hit.
   */
  async fullTextSearch(query: string, o: { limit?: number; includeBots?: boolean } = {}): Promise<ConversationSearchHit[]> {
    const words = searchWords(query);
    if (!words.length) return [];
    const limit = typeof o.limit === "number" && Number.isFinite(o.limit) ? Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.floor(o.limit))) : DEFAULT_SEARCH_LIMIT;
    const list = (await this.listConversations()).filter((s) => o.includeBots !== false || !s.bot).sort((a, b) => b.updatedAt - a.updatedAt);
    const inTitle = (s: ConversationSummary, w: string) => (s.title ?? "").toLowerCase().includes(w);
    const titled = list.filter((s) => words.every((w) => inTitle(s, w)));
    const hits: ConversationSearchHit[] = [];
    for (const s of titled.slice(0, limit)) {
      const c = await this.getConversation(s.id);
      hits.push(searchHit(s, c ? conversationTexts(c) : [], []));
    }
    const titledIds = new Set(titled.map((s) => s.id));
    for (const s of list) {
      if (hits.length >= limit) break;
      if (titledIds.has(s.id)) continue;
      const missing = words.filter((w) => !inTitle(s, w));
      const c = await this.getConversation(s.id);
      if (!c) continue;
      const texts = conversationTexts(c);
      const body = texts.join("\n").toLowerCase();
      if (missing.every((w) => body.includes(w))) hits.push(searchHit(s, texts, missing));
    }
    return hits;
  }

  async listRuns(): Promise<RunSummary[]> {
    const v = await this.kv.get<RunSummary[]>(K.runIndex);
    return Array.isArray(v) ? v : [];
  }
  async getRun(id: string): Promise<Run | undefined> {
    return (await this.kv.get<Run>(K.run(id))) ?? undefined;
  }
  /**
   * Save a run record. Saves of one run are serialized (each writes the run as it is when its turn comes), and the
   * global index is rewritten only when the run is new to this store or its summary fields (status, steps, end,
   * paused, taken over, title) changed: never for a token or child-progress update alone. `index: false` keeps the run
   * out of the index entirely (sub-agents, Test Bench sandboxes).
   */
  saveRun(r: Run, index = true): Promise<void> {
    return this.serial(K.run(r.id), async () => {
      await this.kv.set(K.run(r.id), r);
      if (!index) return;
      const signature = indexSignature(r);
      if (this.indexed.get(r.id) === signature) return;
      // The index keeps the newest MAX_INDEX runs; the records of finished runs that fall out of it go too, so they never
      // pile up unreachable. A run still going (or waiting) is never deleted here.
      let evicted: RunSummary[] = [];
      await this.updateIndex<RunSummary>(K.runIndex, (list) => {
        const next = upsert(list, runSummary(r), (x) => x.startedAt);
        const kept = new Set(next.map((x) => x.id));
        evicted = list.filter((x) => x && !kept.has(x.id) && x.id !== r.id && TERMINAL.has(x.status));
        return next;
      });
      this.indexed.set(r.id, signature);
      if (!evicted.length || !this.kv.delete) return;
      for (const old of evicted) {
        try {
          await deleteRefs(this.kv, runRefs(await this.getRun(old.id)));
          await this.kv.delete(K.run(old.id));
          await this.kv.delete(K.stop(old.id));
          await this.kv.delete(K.ctl(old.id));
          this.indexed.delete(old.id);
        } catch {
          // Best effort: a record left behind costs space, never correctness.
        }
      }
    });
  }

  async listRecipes(): Promise<Recipe[]> {
    const v = await this.kv.get<Recipe[]>(K.recipes);
    return Array.isArray(v) ? v : [];
  }
  async saveRecipe(r: Recipe): Promise<void> {
    await this.serial(K.recipes, async () => {
      const list = await this.listRecipes();
      await this.kv.set(K.recipes, [r, ...list.filter((x) => x.id !== r.id)].slice(0, 200));
    });
  }
}

/** In-memory KvStore (tests, previews). */
export class MemoryKv implements KvStore {
  data = new Map<string, unknown>();
  async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
    if (JSON.stringify(this.data.get(key)) !== JSON.stringify(expected)) return false;
    if (replacement === undefined) this.data.delete(key);
    else this.data.set(key, structuredClone(replacement));
    return true;
  }
  async get<T>(key: string): Promise<T | undefined> {
    const v = this.data.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
}

export function titleFrom(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return "New chat";
  const first = t.split(/(?<=[.?!])\s/)[0] ?? t;
  const s = first.length <= 60 ? first : first.slice(0, 57).replace(/\s+\S*$/, "") + "…";
  return s.replace(/[.]$/, "");
}

// ---------------------------------------------------------------- full-text search (agent.conversations.search.v1)

/** One chat a full-text search found. `preview` is a snippet of its messages, `summary` a one-line description. */
export interface ConversationSearchHit {
  id: string;
  title: string;
  preview: string;
  summary: string;
  bot: boolean;
  updatedAt: number;
}

export const DEFAULT_SEARCH_LIMIT = 10;
export const MAX_SEARCH_LIMIT = 50;
/** About how long a search preview is; it grows only when the words it must show are far apart. */
export const SEARCH_PREVIEW_CHARS = 160;
/** Context kept around each further word a preview has to show, after its first window. */
const EXTRA_FRAGMENT_CONTEXT = 30;

/** The distinct lower-case words of a query. */
export function searchWords(query: unknown): string[] {
  return typeof query === "string" ? [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))] : [];
}

/** A chat's message text, whitespace collapsed: what the person typed and the text of the model's history (no tool traffic or reasoning). */
export function conversationTexts(c: Pick<Conversation, "items" | "history">): string[] {
  const out = new Set<string>();
  const add = (t: unknown) => {
    if (typeof t !== "string") return;
    const s = t.replace(/\s+/g, " ").trim();
    if (s) out.add(s);
  };
  for (const it of c.items ?? []) if (it.kind === "user") add(it.text);
  for (const m of c.history ?? []) {
    if (typeof m.content === "string") add(m.content);
    else if (Array.isArray(m.content)) for (const b of m.content) if (b?.type === "text") add(b.text);
  }
  return [...out];
}

/** `text[start, end)` with an ellipsis on each side that was cut. */
function fragment(text: string, start: number, end: number): string {
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

/**
 * A snippet of `texts` that contains every word of `words` (each must occur in some text): a first window of about
 * `max` characters around the spot that shows the most words, then a short fragment for each word still missing.
 */
export function searchSnippet(texts: readonly string[], words: readonly string[], max = SEARCH_PREVIEW_CHARS): string {
  const parts: string[] = [];
  let left = [...new Set(words.map((w) => w.toLowerCase()).filter(Boolean))];
  while (left.length) {
    let best: { text: string; start: number; end: number; covered: string[] } | undefined;
    for (const original of texts) {
      const low = original.toLowerCase();
      // Lower-casing can change a string's length (rare scripts): then the lower-case text is shown, so indexes line up.
      const text = low.length === original.length ? original : low;
      for (const w of left) {
        const at = low.indexOf(w);
        if (at < 0) continue;
        const width = parts.length ? Math.min(max, w.length + 2 * EXTRA_FRAGMENT_CONTEXT) : max;
        const lead = parts.length ? EXTRA_FRAGMENT_CONTEXT : Math.min(40, Math.max(0, Math.floor((max - w.length) / 2)));
        let start = Math.max(0, at - lead);
        const end = Math.min(low.length, Math.max(start + width, at + w.length));
        if (end - start < width) start = Math.max(0, end - width);
        const window = low.slice(start, end);
        const covered = left.filter((x) => window.includes(x));
        if (!best || covered.length > best.covered.length) best = { text, start, end, covered };
      }
    }
    if (!best) break;
    parts.push(fragment(best.text, best.start, best.end));
    const covered = new Set(best.covered);
    left = left.filter((w) => !covered.has(w));
  }
  return parts.join(" ");
}

/** The opening of a chat (its first message), for a hit whose title already holds every word. */
function leadSnippet(texts: readonly string[], max = SEARCH_PREVIEW_CHARS): string {
  const first = texts[0] ?? "";
  return first.length <= max ? first : `${first.slice(0, max - 1).trimEnd()}…`;
}

function searchHit(s: ConversationSummary, texts: readonly string[], missing: readonly string[]): ConversationSearchHit {
  return {
    id: s.id,
    title: s.title,
    preview: missing.length ? searchSnippet(texts, missing) : leadSnippet(texts),
    summary: s.bot ? ["Bot", s.botRole?.slice(0, 80)].filter(Boolean).join(" · ") : s.project ? `Project · ${s.project}` : "Agent conversation",
    bot: !!s.bot,
    updatedAt: s.updatedAt,
  };
}
