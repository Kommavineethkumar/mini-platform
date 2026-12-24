// Conversations, runs and recipes in storage.kv. Indexes hold summaries; full objects live under their own keys.
import { wordsIn } from "./memory/text";
import { sha256Hex } from "@mini/sdk/sha256";
import { KEY as MEM_KEY } from "./memory/keys";
import { clearBotRunLedger } from "./bot-ledger";
import { BOT_CLEARABLE_FIELDS, type BotField } from "./bot-fields";
import { clampBotIdentity } from "./bot-limits";
import { botLastActiveAt, ensureDeadLetter, fenceDeletedBotDeadLetters, noteTriggerFired, recordTriggerIdempotency, settleRetryingDeadLetter, updateBotHealthAfterRun } from "./bot-engine";
import { botMemoryKey, botStateKey } from "./bot-state";
import { deepCopy } from "./copy";
import { dropPictures } from "./liveboard/pictures";
import { ISSUES_KEY, RING_KEY, alertBotKey, bookOf, bookWithoutRuns, ringOf, ringWithoutRuns, runStampKey, type Ring } from "./run-health-records";
import { HOOK_LOG_KEY, withoutChat, withoutRun } from "./hook-log";
import type { IssueBook } from "./run-health-issues";
import { isReference } from "./brought";
import { scrubRuns, type HintStore } from "./skillHints";
import { deleteRefs, snapshotRefs } from "./snapshots";
import { lastSaid, ROW_SAID_MAX } from "./bot-said";
import { PRUNED_IMAGE } from "./vision";
import { leftOut } from "./stored";
import { workSteps } from "./work-step";
import { readWorktreeTrust, type WorktreeTrust } from "./worktree-config";
import type { BotPastChat, BotPastChatSummary, BotRunAdmission, BotTriggerOutput, BranchInfo, Conversation, ConversationSummary, ConvItem, DeadLetterEntry, FileRecord, KvStore, ModelMessage, Recipe, Run, RunCheckpoint, RunStatus, RunSummary, Step, StartFreshRefusal, StartFreshResult } from "./types";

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
  /** Initial record for a deterministic firing, staged before its prompt save and cleared before model dispatch. */
  initialRun?: Run;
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
  /**
   * `"metadata"`: a short record edit that releases itself (`withBotLock` with `releaseOnError`), not a run. A turn that
   * arrives while only such a claim is held waits briefly for it to clear (`waitForMetadataClaim`). A claim without a kind
   * (every claim an older version wrote) is treated as a run's.
   */
  kind?: "metadata";
}

/** How long a turn waits for a metadata claim to clear before refusing as it does for a run. */
export const METADATA_CLAIM_WAIT_MS = 2000;
const METADATA_CLAIM_POLL_MS = 25;

const asClaim = (v: unknown): Partial<BotClaim> | undefined => (v && typeof v === "object" ? (v as Partial<BotClaim>) : undefined);

/**
 * Wait, for at most `METADATA_CLAIM_WAIT_MS`, while the claim on a bot is only a metadata edit's (`BotClaim.kind`). Resolves
 * `true` once the claim is gone, `false` when a run's (or a sealed, recovering or unknown) claim is held, or a metadata claim
 * outlasts the bound. The caller then tries to take the claim and refuses if it still cannot.
 */
export async function waitForMetadataClaim(kv: Pick<KvStore, "get">, conversationId: string, until = Date.now() + METADATA_CLAIM_WAIT_MS): Promise<boolean> {
  for (;;) {
    const claim = asClaim(await kv.get<unknown>(K.lock(conversationId)));
    if (claim === undefined) return true;
    if (claim.kind !== "metadata" || claim.sealed || claim.recovering) return false;
    if (Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, METADATA_CLAIM_POLL_MS));
  }
}

/** The claim an (interrupted) recovery took over, followed through recoveries of recoveries; the claim itself otherwise. */
function originalClaim(claim: Partial<BotClaim>): Partial<BotClaim> {
  let c = claim;
  for (let depth = 0; depth < 20; depth++) {
    const next = asClaim(c.recovering);
    if (!next) break;
    c = next;
  }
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
  /** Unfinished chats displaced from the recent list. Contains only identities, never transcripts or run payloads. */
  recoveryChats: "conversations-recovery-v1",
  /** Chats that may be missing from `convIndex` (`IndexMark[]`, see `AgentStore.reconcileIndex`). */
  convIndexPending: "conversations-pending",
  /** Chats the person deleted that can still come back, or are being removed (`LeavingChat[]`). */
  leaving: "conversations:leaving",
  conv: (id: string) => `conv:${id}`,
  botState: botStateKey,
  /** A bot's structured working memory (`BotMemoryDoc`, see `bot-state.ts`). */
  botMem: botMemoryKey,
  /** The wake-ups a bot set itself (`core/bot-wakes.ts`, Labs: Wake me later): deleted with the bot, whatever the lab says now. */
  botWakes: (convId: string) => `bot-wakes:${convId}`, // the same key as `botWakesKey` (core/bot-wakes.ts, which imports this module's graph)
  /** What a bot brought its person, and what its looks saw and cost (core/bot-looks.ts): both go with the bot. */
  botJobs: (convId: string) => `bot-jobs:${convId}`, // the same key as `botJobsKey` (core/bot-jobs.ts)
  botUpdates: (convId: string) => `bot-updates:${convId}`, // the same key as `botUpdatesKey` (core/bot-updates.ts)
  botLook: (convId: string) => `bot-look:${convId}`, // the same key as `lookStateKey` (core/bot-look-run.ts, which imports this module)
  /** A schedule's "check first" command, set in Bot Studio (`core/bot-precheck.ts`), and each check's last result. */
  botPrecheck: (convId: string) => `bot-precheck:${convId}`, // the same key as `botPrecheckKey` (core/bot-precheck.ts, which imports this module)
  botPrecheckLast: (convId: string) => `bot-precheck-last:${convId}`, // the same key as `botPrecheckLastKey`
  /** The runs of a bot that wait for its owner's Start, and those its rules declined (core/schedule-queue.ts, which imports this module). */
  botSchedQueue: (convId: string) => `bot-sched-queue:${convId}`, // the same key as `scheduleQueueKey`
  botSchedDeclined: (convId: string) => `bot-sched-declined:${convId}`, // the same key as `declinedKey`
  /** What the waiting ones were asked, and the last window of each schedule: one key each, under these. */
  botSchedEach: (convId: string) => [`bot-sched-firing:${convId}:`, `bot-sched-mark:${convId}:`, `bot-hb-mark:${convId}:`] as const,
  /** A bot's run ledger. */
  botRuns: (convId: string) => `bot-runs:${convId}`,
  /** The answers of several models to one message, side by side (`AnswerCompare[]`, core/answer-compare.ts). */
  answerCompares: (convId: string) => `answer-compares:${convId}`,
  lock: (id: string) => `conv-lock:${id}`,
  runIndex: "runs",
  run: (id: string) => `run:${id}`,
  /** Held from an `agent.ask.v1` taking the run id its caller chose until that ask is over (`ownerExtras` in the worker). */
  askRun: (runId: string) => `ask-run:${runId}`,
  /** The app that started this chat with `agent.ask.v1`, when it is not one of Mini's own (core/app-asks.ts). */
  askedBy: (convId: string) => `asked-by:${convId}`,
  recipes: "recipes",
  /** Setup scripts of `.mini/worktree.json` the person approved, by main checkout (`WorktreeTrust`, core/worktree-config.ts). */
  worktreeTrust: "worktree-trust",
  /** What the Agent counts to offer a skill for a task typed again and again (`HintStore`, `core/skillHints.ts`): hashes of words, never text. */
  skillHints: "skillHints",
  /** Which suggestions the person put away and how often they used an idea, by id (`IdeasKept`, core/ideasNow.ts). */
  ideas: "ideas",
  /** Which skills the person turned off, and the fingerprint of each they read and allowed (`SkillChoices`, core/skillChoices.ts). */
  skillChoices: "skill-choices",
  /** Set by anyone to ask the view that owns the run to stop it (the UI polls it). */
  stop: (runId: string) => `stop:${runId}`,
  /** Pause or resume a run from another view (the Tasks view): `{cmd: "pause" | "resume", at}`; the owner polls it. */
  ctl: (runId: string) => `ctl:${runId}`,
  /** What the person set on the board about a run: when it compacts, its helpers (core/liveboard/tune.ts). */
  tune: (runId: string) => `tune:${runId}`,
  /** Moments of a run that the person can go back to (core/liveboard/moments.ts). */
  moments: (runId: string) => `moments:${runId}`,
  /** Pictures given on the board that the run has not taken yet: their message ids, and each picture (core/liveboard/pictures.ts). */
  pictures: (runId: string) => `pictures:${runId}`,
  picture: (runId: string, id: string) => `picture:${runId}:${id}`,
  /** The work panel of a chat whose setup says how to work (`WorkState`, core/harness/work.ts): deleted with the chat. */
  harness: (convId: string) => `harness:${convId}`,
  /** What such a setup learned (`Kept`, core/harness/kept.ts). */
  harnessKept: (setupId: string) => `harness-kept:${setupId}`,
  /** The chat that last worked by the setup an app brought (core/harness/app.ts). */
  harnessApp: (appId: string) => `harness-app:${appId}`,
  /** The composer's unsent text for a chat (DC3: deleted with it). */
  failedSend: (convId: string) => `failed-send:${convId}`,
  outbox: (convId: string) => `send-outbox:${convId}`,
  draft: (convId: string) => `draft:${convId}`,
  /** The prepared playbook run a chat was started from (`PreparedPlaybookRun`, Prompt 42): every run in it keeps its holds. */
  playbookRun: (convId: string) => `playbook-run:${convId}`,
  /** A context review the person has not launched yet (Prompt 35, `core/context-preview.ts`); `new` is the new-chat slot's. */
  contextDraft: (convId: string) => `context-draft:${convId}`,
  /** Runs waiting for a free slot, so the Tasks view can list them: `[{id, conversationId, title, at, owner}]`. */
  queued: "tasks:queued",
  /**
   * Chats whose record may be saved while the chat list does not have them yet: `[{id, at}]`. Written before the record
   * (so a crash or a failed list write after it always leaves a durable trace), cleared once the list has the chat, and
   * reconciled on every list read by any view or instance (`listConversations`).
   */
  unindexed: "conversations:unindexed",
  /**
   * A deleted chat's permanent tombstone `{at}`, keyed by a digest of its id (`tombstoneKey`), never the id itself: DC3
   * leaves nothing named after a deleted chat. No save or repair may bring its record or list entry back. While its
   * deletion is under way (or stopped part way) it is `Tombstone` with `pending`: the deletion's durable manifest (every
   * run to remove, written before any is touched, append-only) and the chat's list summary, so the route back to finish it
   * never depends on its record or list entry still being there. Only the deleter's completion clears `pending`.
   */
  deleted: (digest: string) => `conv-deleted:${digest}`,
  /** Chats whose deletion began and has not been confirmed done: `[{id, at}]`. Each list read keeps their route back. */
  deleting: "conversations:deleting",
  /**
   * Every run of a chat (indexed or not; sub-agent runs under their root chat, `Run.rootConversationId`): `[runId]`, keyed
   * by a digest of the chat's id (`runRegistryKey`, DC3). Each run is added, and the chat's tombstone read after that,
   * before any of its data (run index entry or record) is written, so a deletion that re-reads the registry after writing
   * its tombstone (`beginDeletion`) always finds it. It goes with the chat.
   */
  runRegistry: (digest: string) => `conv-runs:${digest}`,
  /** A scratch value deletion swaps once per instance to prove the host's compare-and-swap really works (`proveCas`). */
  casProbe: "storage:cas-probe",
  /**
   * The legacy single tombstone catalog: written by earlier versions only (it hit the host's 1 MiB value limit after
   * ~15k deletions), still read so their deletions keep being caught. New deletions go to `tombstoneShard`.
   */
  tombstones: "conversations:tombstones",
  /**
   * The tombstone digests of every chat whose deletion began, appended before anything of it is removed, sharded by the
   * digest's first hex digit and paged (`tombstoneCatalogKey`). Versions older than tombstones write a deleted chat's
   * record, list entry and runs back blindly; reading this lets every list read find such a chat and remove it again
   * (`listConversations`), however long that writer was suspended. Permanent; a full page never changes again.
   */
  tombstoneShard: (shard: string, page: number) => `conversations:tombstones:${shard}:${page}`,
  /** A bot's recent trigger idempotency keys (see `bot-engine.ts`). */
  botIdem: (convId: string) => `bot-idem:${convId}`,
  /** When a bot's recent runs started, for its runs-per-hour limit. */
  botRate: (convId: string) => `bot-rate:${convId}`,
  /** The mail a bot was given and what came of it (`BotMailRecord[]`, core/mail.ts). */
  botMail: (convId: string) => `bot-mail:${convId}`,
  /** When a bot answered each sender by mail on its own, for its answers-per-hour limit. */
  botMailRate: (convId: string) => `bot-mail-rate:${convId}`,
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
  /**
   * A bot's own picture, as a small data URL (see `readBotPicture` in ui/images.ts). A key of its own so the bot's record
   * and the chat list stay small; the record only says there is one (`botIdentity.look.picture`). Never in a pack.
   */
  botPicture: (convId: string) => `bot-pic:${convId}`,
  /**
   * A bot's last few saved versions of who it is and how it behaves (see core/bot-history.ts), newest first. A key of
   * its own so the bot's record stays small; deleted with the bot. Never in a pack.
   */
  botHistory: (convId: string) => `bot-history:${convId}`,
  /**
   * A bot's past chats, filed by "Start fresh" (`AgentStore.startBotFresh`): the list (summaries, newest first) and one
   * key per filed chat, so no filed chat adds to the bot's record or to another's value. Deleted with the bot. Never in
   * a pack.
   */
  botPast: (convId: string) => `bot-past:${convId}`,
  /** Labs: which widgets the person put under which answers (core/liveCards.ts). References only, never what a widget shows. */
  liveCards: (convId: string) => `live-cards:${convId}`,
  botPastChat: (convId: string, pastId: string) => `bot-past:${convId}:${pastId}`,
};

/** Shards of the tombstone catalog (one hex digit of the digest), and entries per page: 4096 × ~67 bytes ≈ 275 KB, well under 1 MiB. */
export const CATALOG_SHARDS = 16;
export const CATALOG_PAGE_MAX = 4096;
/** The catalog page that digest `digest` is appended to (or found in), page `page` of its shard. */
export function tombstoneCatalogKey(digest: string, page: number): string {
  return K.tombstoneShard(digest.slice(0, 1), page);
}

/**
 * What a deleted chat's run record is replaced with, permanently (never removed): the deleter swaps it in by
 * compare-and-swap, and every run save writes by compare-and-swap against what it read, so a save in flight when the
 * deletion finished fails instead of landing an untracked run after it (even if that writer then crashes). It names no id
 * (DC3).
 */
export const RUN_TOMBSTONE = { deletedRun: true } as const;
const isRunTombstone = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v) && (v as { deletedRun?: unknown }).deletedRun === true;

/** Chat deletion on a host without compare-and-swap: refused before anything is written (its manifests could lose ids). */
export class ConversationDeletionUnsupportedError extends Error {
  constructor() {
    super("This host's storage cannot delete chats safely (it has no compare-and-swap); nothing was deleted.");
    this.name = "ConversationDeletionUnsupportedError";
  }
}

/** A chat's tombstone. `pending` until its deleter confirmed every step; `runs`/`summary`/`rev` exist only while pending. */
type Tombstone = { at: number; pending?: true; runs?: string[]; summary?: ConversationSummary; rev?: number };
const asTombstone = (v: unknown): Tombstone | undefined => (v === undefined ? undefined : v && typeof v === "object" ? (v as Tombstone) : { at: 0 });

export { sha256Hex };

const digestCache = new Map<string, string>();
export const tombstoneDigest = (id: string): string => {
  let d = digestCache.get(id);
  if (d === undefined) {
    if (digestCache.size >= 4096) digestCache.clear();
    d = sha256Hex(`mini-agent/conv-tombstone/${id}`);
    digestCache.set(id, d);
  }
  return d;
};
/** The key of chat `id`'s tombstone: a SHA-256 digest, so storage keeps no trace of the id (DC3). */
export function tombstoneKey(id: string): string {
  return K.deleted(tombstoneDigest(id));
}
const runRegistryKeyCache = new Map<string, string>();
/** The key of chat `id`'s registry of unindexed runs (`K.runRegistry`): a digest, as the tombstone's. */
export function runRegistryKey(id: string): string {
  let k = runRegistryKeyCache.get(id);
  if (k === undefined) {
    if (runRegistryKeyCache.size >= 4096) runRegistryKeyCache.clear();
    k = K.runRegistry(sha256Hex(`mini-agent/conv-runs/${id}`));
    runRegistryKeyCache.set(id, k);
  }
  return k;
}
/** A bot's deletion claim in its outbox (`withBotDeletion`): a fence older versions understand, so it is never removed. */
const isDeletionClaim = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v) && (v as { deleted?: unknown }).deleted === true;
/** The owner of run `r`'s data: the chat whose deletion takes it. */
const runOwner = (r: Pick<Run, "conversationId" | "rootConversationId">) => r.rootConversationId ?? r.conversationId;

/**
 * A repair marker whose chat has no record yet is left alone this long: its writer is most likely between the marker and
 * the record. Liveness only, never safety: past it a reconciler fences the marker's save attempt (`FENCE`) before taking
 * the marker out, so a writer suspended for any length of time can never land its record untracked afterwards.
 */
export const REPAIR_GRACE_MS = 10 * 60_000;

/** Inside a stored record: which write try put it there (`<attempt>:<try>`), so an ambiguous write is resolved by readback. */
export const WRITE_ID = "__writeId";
/**
 * Inside a stored record, or alone at a chat's record key with no record (a fence stub): save attempts that may never
 * land their record. A writer re-reads before every compare-and-swap and stops once its attempt is listed here; any
 * attempt whose compare-and-swap is still in flight expects an older value, so it fails. Writers carry the list forward.
 */
export const FENCE = "__fence";

type Fenced = { [FENCE]?: string[]; [WRITE_ID]?: string };
const fencesOf = (v: unknown): string[] => {
  const f = v && typeof v === "object" ? (v as Fenced)[FENCE] : undefined;
  return Array.isArray(f) ? f.filter((x): x is string => typeof x === "string") : [];
};
/** A real chat record (not a fence stub, not nothing). */
const isRecord = (v: unknown): v is Conversation & Fenced => !!v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string";
/** A stored record as callers see it: no write identity, no fence list. */
function bareRecord(v: unknown): Conversation | undefined {
  if (!isRecord(v)) return undefined;
  const { [WRITE_ID]: _w, [FENCE]: _f, ...rest } = v as Conversation & Fenced;
  return withoutTokens(rest as Conversation);
}
/** JSON with sorted keys: whether two stored values are the same value, as the host's compare-and-swap compares them. */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x)) ?? "undefined";
}
/**
 * Whether `e` is the host refusing compare-and-swap itself (not a failure of one swap): an adapter's own refusal, a
 * missing op, or a host whose `storage.kv` has no such operation (`unknown_op`: `invalid_input`, naming the op).
 */
export const unsupportedAtomic = (e: unknown) => {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  if (code === "not_found" || code === "unsupported_atomic_response") return true;
  return code === "invalid_input" && typeof message === "string" && (
    message.includes("no operation `compareExchange`") || message.includes("no operation `compareExchangeMany`")
  );
};

/** Keys of one chat's stored data, for deleting it (DC3). */
export const convKeys = (convId: string) => [
  K.conv(convId), K.draft(convId), K.contextDraft(convId), K.failedSend(convId), K.outbox(convId), K.botState(convId), K.botMem(convId), K.botWakes(convId), K.botUpdates(convId), K.botJobs(convId), K.botLook(convId), K.botPrecheck(convId), K.botPrecheckLast(convId), K.botSchedQueue(convId), K.botSchedDeclined(convId), K.botRuns(convId), MEM_CHAT_KEY(convId), K.botIdem(convId), K.botRate(convId), K.botReconcile(convId),
  K.botMail(convId), K.botMailRate(convId), K.playbookRun(convId), K.botPicture(convId), K.botHistory(convId), K.botPast(convId), K.askedBy(convId), K.liveCards(convId), K.harness(convId), K.answerCompares(convId),
];

/** Out-of-band keys a run holds: its steps' (`out:<runId>:<stepId>` spilled outputs) and its helpers' reports (`child-result:<job>`). */
export function runRefs(run: Pick<Run, "steps" | "childJobs"> | undefined): string[] {
  return [
    ...(run?.steps ?? []).flatMap((s) => [s.outputRef, s.keptRef]).filter((r) => typeof r === "string" && r.startsWith("out:")),
    ...(run?.childJobs ?? []).map((j) => j.resultRef).filter((r) => typeof r === "string" && r.startsWith("child-result:")),
  ] as string[];
}

/** The task graphs a run proposed (`K_GRAPH`, core/task-graph.ts): each says what was asked and what its helpers found. */
const graphRefs = (run: Pick<Run, "steps">): string[] =>
  run.steps.flatMap((s) => {
    const id = s.action === "agent.task_graph.submit.v1" ? (s.output as { id?: unknown } | undefined)?.id : undefined;
    return typeof id === "string" && id ? [`task-graph:${id}`] : [];
  });

/** Out-of-band keys a chat's checkpoints hold (`snap:<runId>:<n>:before|after`). */
export function checkpointRefs(checkpoints: readonly RunCheckpoint[] | undefined): string[] {
  return (checkpoints ?? []).flatMap((c) => c.files.flatMap(snapshotRefs));
}

export const MAX_INDEX = 500;
type RecoveryChat = { id: string; runId: string };

function recoveryChat(c: Pick<ConversationSummary, "id" | "lastRunId" | "lastStatus">): RecoveryChat | undefined {
  return c.lastRunId && (c.lastStatus === "running" || c.lastStatus === "waiting" || c.lastStatus === "interrupted")
    ? { id: c.id, runId: c.lastRunId } : undefined;
}

/** The most past chats a bot keeps (`AgentStore.startBotFresh`); at the limit a fresh start is refused, never an old chat dropped. */
export const BOT_PAST_MAX = 20;
const PAST_TITLE_MAX = 80;

/** Chat `c`'s transcript as the record "Start fresh" files: the thread, the branches' items, and the checkpoints. */
function pastChatOf(c: Conversation, now: number): BotPastChat {
  const all = [...c.items, ...(c.branches ?? []).flatMap((b) => b.items)];
  const first = c.items[0] ?? all[0];
  const said = c.items.find((it) => it.kind === "user");
  const at = all.map((it) => it.at).filter((n) => Number.isFinite(n));
  // The same transcript files under the same id, so a fresh start that stopped part way is finished by the next one
  // instead of filing a second copy. The first item's time is part of it: item ids alone may repeat between chats.
  const id = `${(first?.at ?? c.updatedAt).toString(36)}-${(first?.id ?? "x").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40)}`;
  return {
    id,
    title: (said?.kind === "user" ? said.text : "").replace(/\s+/g, " ").trim().slice(0, PAST_TITLE_MAX),
    filedAt: now,
    startedAt: at.length ? Math.min(...at) : c.createdAt,
    endedAt: at.length ? Math.max(...at) : c.updatedAt,
    messages: c.items.filter((it) => it.kind === "user").length,
    runs: c.items.filter((it) => it.kind === "run").length,
    items: c.items,
    ...(c.branches?.length ? { branches: c.branches.map((b) => ({ id: b.id, label: b.label, items: b.items })) } : {}),
    ...(c.checkpoints?.length ? { checkpoints: c.checkpoints } : {}),
  };
}

const pastSummary = ({ items: _items, branches: _branches, checkpoints: _checkpoints, ...rest }: BotPastChat): BotPastChatSummary => rest;

/** What a fresh start takes out of a bot's record: the transcript and everything that describes it. The bot itself stays. */
const FRESH_CLEARS = ["context", "compactions", "lastRunId", "lastStatus", "executionOwner", "doneAt", "seenAt", "todo", "goal", "goalRevision", "activePlan", "activeGraphId", "forkOf", "branches", "activeBranchId", "checkpoints", "marks", "replayUndo", "replayStepUndo", "replayStepUndoEarlier", "fileNotes"] as const satisfies readonly (keyof Conversation)[];
export const TERMINAL: ReadonlySet<RunStatus> = new Set(["done", "stopped", "error"]);
/** How long an entry of `K.queued` speaks for a waiting run: its window writes it again well inside this, and one that
 * closed while waiting leaves an entry that every reader then passes over. */
export const QUEUED_FRESH_MS = 20_000;
/** A saved chat is one storage value and the host takes at most 1 MiB: older images give way well below that. */
export const MAX_CONVERSATION_BYTES = 750_000;
/** The latest turn keeps its own images while the saved chat still fits under this, close to the host's limit. */
export const MAX_LATEST_TURN_BYTES = 950_000;
/** Over this, checkpoints lose their inline file previews (full copies stay out of band), then kept branches their history. */
export const MAX_COMPACT_STATE_BYTES = 800_000;
const TRIMMED_ITEM_TEXT = 200;
/** What a chat's unsent words may take: under the host's 1 MiB in any script (three bytes a letter), and more than one message can carry. */
export const MAX_DRAFT_CHARS = 300_000;

const PRUNED_BLOCK = { type: "text", text: PRUNED_IMAGE } as const;
const encoder = new TextEncoder();
/** UTF-8 size of a value as storage keeps it. Most letters outside English take two or three bytes, so its length says too little. */
export const jsonBytes = (v: unknown): number => encoder.encode(JSON.stringify(v)).byteLength;

/** Where the latest turn starts in the history: the person's last message (the run's tool results and steering follow it). */
function latestTurnStart(history: readonly ModelMessage[]): number {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role === "user" && (typeof m.content === "string" || m.content.some((b) => b.type !== "tool_result"))) return i;
  }
  return history.length;
}

/** Text over this gives way in the stored copy of a chat or a run that would not fit one storage value. */
const CUT_TEXT = 400;
const cutText = (s: string): string => (s.length > CUT_TEXT * 2 ? `${s.slice(0, CUT_TEXT)}…[${s.length - CUT_TEXT} characters not kept: this job was very long]` : s);
/** A call's input with its long texts cut: what it was about stays (a path, a title). */
const cutInput = (v: unknown): unknown =>
  typeof v === "string" ? cutText(v) : Array.isArray(v) ? v.map(cutInput) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cutInput(x)])) : v;

/** A run's record is one storage value too. Under this many steps it always fits. */
const RUN_FITS_STEPS = 20;
/** The newest steps keep everything for as long as the older ones can make room. */
const RUN_WHOLE_STEPS = 10;
/** What a step keeps of a value that gave way, marked the way `storable` marks one (core/prompt.ts). */
const cutValue = (v: unknown): unknown => {
  const s = JSON.stringify(v);
  return s === undefined || s.length <= CUT_TEXT * 2 ? v : { _truncated: true, preview: s.slice(0, CUT_TEXT) };
};

/** A step's answer with its long parts cut. The way back that an app named in it stays usable (core/replay-inverse.ts). */
const cutOutput = (v: unknown): unknown => {
  if (!v || typeof v !== "object" || Array.isArray(v) || !("undo" in v) || (JSON.stringify(v.undo)?.length ?? 0) > CUT_TEXT * 5) return cutValue(v);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "undo" ? x : cutValue(x)]));
};

/**
 * The copy of a run that goes to storage. A job of many steps gives up detail oldest first, down to
 * `MAX_CONVERSATION_BYTES`: the files' text around a change, then what a step returned, then the change itself and what
 * the step was given. Every step stays, with what it was, how it ended and its error. `r` itself is never changed.
 */
export function storableRun(r: Run): Run {
  if (r.steps.length < RUN_FITS_STEPS) return r;
  let size = jsonBytes(r);
  if (size <= MAX_CONVERSATION_BYTES) return r;
  const steps = r.steps.slice();
  const passes: ((s: Step) => Step)[] = [
    (s) => { if (!s.diff?.beforeText && !s.diff?.afterText) return s; const { beforeText: _b, afterText: _a, ...diff } = s.diff; return { ...s, diff }; },
    (s) => (s.output === undefined ? s : { ...s, output: cutOutput(s.output) }),
    (s) => (s.diff && s.diff.unified.length > CUT_TEXT * 2 ? { ...s, diff: { ...s.diff, unified: s.diff.unified.slice(0, CUT_TEXT), complete: false } } : s),
    (s) => (s.input === undefined ? s : { ...s, input: cutValue(s.input) }),
  ];
  for (const end of [steps.length - RUN_WHOLE_STEPS, steps.length]) {
    for (const pass of passes) {
      for (let i = 0; i < end && size > MAX_CONVERSATION_BYTES; i++) {
        const was = steps[i];
        const next = pass(was);
        if (next === was) continue;
        size -= jsonBytes(was) - jsonBytes(next);
        steps[i] = next;
      }
    }
  }
  return { ...r, steps };
}

/**
 * The copy of a chat that goes to storage. When the chat is too big for one storage value, images give way oldest first:
 * the thread's thumbnails, then what the model was shown, down to `MAX_CONVERSATION_BYTES`. The latest turn (the
 * person's last message and what its run added) keeps its images while the chat still fits `MAX_LATEST_TURN_BYTES`.
 * Last, the oldest steps of a very long job are cut short, so that the job can always be saved.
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
      const it = items[i];
      if (it.kind !== "user" || !it.attachments) continue;
      const attachments = it.attachments.slice();
      for (let j = 0; j < attachments.length && size > limit; j++) {
        const a = attachments[j];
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
      const m = history[i];
      if (typeof m.content === "string") continue;
      const content = m.content.slice();
      for (let j = 0; j < content.length && size > limit; j++) {
        const b = content[j];
        if (b.type === "image") {
          size -= jsonBytes(b) - jsonBytes(PRUNED_BLOCK);
          content[j] = { ...PRUNED_BLOCK };
          history[i] = { ...m, content };
        } else if (b.type === "tool_result" && Array.isArray(b.content)) {
          const inner = b.content.slice();
          for (let k = 0; k < inner.length && size > limit; k++) {
            const x = inner[k];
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
      const cp = checkpoints[i];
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
  for (let i = items.length - 1; i >= 0 && lastUser < 0; i--) if (items[i].kind === "user") lastUser = i;
  const turn = latestTurnStart(history);
  dropThumbnails(0, Math.max(0, lastUser), MAX_CONVERSATION_BYTES);
  dropImages(0, turn, MAX_CONVERSATION_BYTES);
  stripCheckpoints(MAX_COMPACT_STATE_BYTES);
  trimBranches(MAX_COMPACT_STATE_BYTES);
  // Only when the latest turn alone is still too big does it give up images too (its thumbnails first).
  dropThumbnails(Math.max(0, lastUser), items.length, MAX_LATEST_TURN_BYTES);
  dropImages(turn, history.length, MAX_LATEST_TURN_BYTES);
  // A very long job: what its first steps returned, then what they were given, is cut short in the stored copy.
  for (let i = 0; i < history.length && size > MAX_LATEST_TURN_BYTES; i++) {
    const m = history[i];
    if (typeof m.content === "string") continue;
    const content = m.content.map((b) => (b.type === "tool_result" && typeof b.content === "string" ? { ...b, content: cutText(b.content) } : b.type === "tool_use" ? { ...b, input: cutInput(b.input) } : b));
    size -= jsonBytes(m.content) - jsonBytes(content);
    history[i] = { ...m, content };
  }
  return { ...c, items, history, ...(checkpoints ? { checkpoints } : {}), ...(branches ? { branches } : {}) };
}

/**
 * A copy of `c` with what the person edits in the chat list (pin, archive, name, project, memory, seen) taken from the
 * stored chat `cur`, so a run's long-held copy never writes over those edits.
 */
function withStoredListFields(c: Conversation, cur: Conversation | undefined): Conversation {
  if (!cur) return c;
  const out: Conversation = { ...c, pinned: cur.pinned, archived: cur.archived, project: cur.project, projectId: cur.projectId, projectWorkspace: cur.projectWorkspace, memoryOff: cur.memoryOff, canvas: cur.canvas ?? c.canvas, planFirst: cur.planFirst ?? c.planFirst };
  if (cur.goalRevision !== c.goalRevision) {
    out.goal = cur.goal;
    out.goalRevision = cur.goalRevision;
  }
  if (cur.leaving) out.leaving = cur.leaving;
  else delete out.leaving;
  if (out.projectId === undefined) delete out.projectId;
  if (out.projectWorkspace === undefined) delete out.projectWorkspace;
  if (out.memoryOff === undefined) delete out.memoryOff;
  if (out.canvas === undefined) delete out.canvas;
  if (out.planFirst === undefined) delete out.planFirst;
  if (cur.seenAt !== undefined && cur.seenAt > (c.seenAt ?? 0)) out.seenAt = cur.seenAt;
  if (cur.titleSet) {
    out.title = cur.title;
    out.titleSet = true;
  }
  if (out.botScheduleHint === undefined) out.botScheduleHint = cur.botScheduleHint;
  return out;
}

const LIST_FIELDS = ["leaving", "pinned", "archived", "project", "projectId", "projectWorkspace", "memoryOff", "canvas", "planFirst", "seenAt", "title", "titleSet", "botScheduleHint", "goal", "goalRevision"] as const satisfies readonly (keyof Conversation)[];

/** Keep a copy someone holds for long (a run's) in step with the list fields its save took from storage. */
export function adoptListFields(held: Conversation, saved: Conversation): void {
  for (const k of LIST_FIELDS) {
    if (saved[k] === undefined) Reflect.deleteProperty(held, k);
    else Object.assign(held, { [k]: saved[k] });
  }
}

/** The fields of a run's index entry that matter to the Tasks view; the index is rewritten only when they change. */
function indexSignature(r: Run): string {
  return JSON.stringify([r.status, workSteps(r), r.endedAt ?? 0, !!r.paused, !!r.takenOver, r.title]);
}

export function runSummary(r: Run): RunSummary {
  return {
    id: r.id,
    conversationId: r.conversationId,
    title: r.title,
    status: r.status,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    steps: workSteps(r),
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
  const ownBot = !!c.bot && !c.mailOf && !c.workOf;
  const activeAt = ownBot ? botLastActiveAt(c) : undefined;
  const said = ownBot ? lastSaid(c, ROW_SAID_MAX) : "";
  return {
    id: c.id,
    ...(ownBot ? { bot: true } : {}),
    ...(c.mailOf ? { mailOf: c.mailOf } : {}),
    ...(c.workOf ? { workOf: c.workOf } : {}),
    ...(c.setup?.work ? { setup: { id: c.setup.id, name: c.setup.name } } : {}),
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
    ...(c.leaving ? { leaving: { ...c.leaving } } : {}),
    ...(c.pinned ? { pinned: true } : {}),
    ...(c.archived ? { archived: true } : {}),
    ...(c.project ? { project: c.project } : {}),
    ...(c.projectId ? { projectId: c.projectId } : {}),
    ...(c.projectWorkspace ? { projectWorkspace: c.projectWorkspace } : {}),
    ...(c.memoryOff ? { memoryOff: true } : {}),
    ...(isUnread(c) ? { unread: true } : {}),
    ...(c.interactionMode && c.interactionMode !== "act" ? { interactionMode: c.interactionMode } : {}),
    ...(c.permission ? { permission: c.permission } : {}),
    ...(c.planFirst !== undefined ? { planFirst: c.planFirst } : {}),
    ...(c.forkOf ? { forkOf: { conversationId: c.forkOf.conversationId, title: c.forkOf.title } } : {}),
    ...(c.branches?.length ? { branchCount: c.branches.length } : {}),
    ...(c.worktree ? { worktree: { ...c.worktree } } : {}),
    ...(c.botPersona ? { botPersona: c.botPersona } : {}),
    ...(c.botHealth ? { botHealth: withoutCountedRuns(c.botHealth) } : {}),
    ...(activeAt !== undefined ? { lastActiveAt: activeAt } : {}),
    ...(said ? { botSaid: said } : {}),
    ...(c.freshAt ?{ freshAt: c.freshAt } : {}),
    ...(triggers ? { botTriggersCount: triggers } : {}),
    ...(c.botTriggers?.length && !triggers ? { botTriggersOff: true } : {}),
    ...listIdentity(c.botIdentity),
    ...(c.bot && c.botLooks ? { botLooks: c.botLooks } : {}),
  };
}

/** The parts of a bot's identity its row in the chat list draws, read as leniently as the Studio reads them. */
function listIdentity(stored: unknown): Pick<ConversationSummary, "botIdentity"> {
  const identity = clampBotIdentity(stored);
  if (!identity?.tagline && !identity?.look) return {};
  return { botIdentity: { ...(identity.tagline ? { tagline: identity.tagline } : {}), ...(identity.look ? { look: { ...identity.look } } : {}) } };
}

/** The names the v2 contracts use for the two summaries. */
export const summaryOf = convSummary;
export const runSummaryOf = runSummary;

/** A run whose record names another chat (one a fork copied from its source). A record that names none is the chat's. */
const ownedElsewhere = (run: Run | undefined, convId: string) => typeof run?.conversationId === "string" && !!run.conversationId && run.conversationId !== convId;

/** The sub-agent runs a run started: delegate and hand-off steps, and every child of a parallel fan-out. */
export function childRunIds(run: Pick<Run, "steps"> | undefined): string[] {
  const ids: string[] = [];
  for (const st of run?.steps ?? []) {
    if (st.subRunId) ids.push(st.subRunId);
    for (const child of st.children ?? []) if (child.subRunId) ids.push(child.subRunId);
  }
  return ids;
}

/** Run ids a chat's thread lists, on its active branch and on every kept branch. */
function threadRunIds(c: { items?: readonly ConvItem[]; branches?: readonly { items: readonly ConvItem[] }[] } | undefined): Set<string> {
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

const isSchedule = (v: unknown): v is import("./types").ChatSchedule => { const s = v as Partial<import("./types").ChatSchedule> | null; return typeof s === "object" && s !== null && typeof s.id === "string" && typeof s.chatId === "string" && typeof s.expression === "string"; };
/** The schedules that can be read. A list that is none at all has none to show; a change to it is refused (`leftOut`). */
const schedulesIn = (stored: unknown): import("./types").ChatSchedule[] => (Array.isArray(stored) ? stored.filter(isSchedule) : []);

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
    if (code === "not_found" || (code === "invalid_input" && unsupportedAtomic(e))) {
      if (o.atomic) throw atomicUnavailable(key);
      await kv.set(key, next);
      return true;
    }
    if (code !== "unsupported_atomic_response") throw e;
    if (JSON.stringify(await kv.get<unknown>(key)) === JSON.stringify(next)) return true;
    throw Object.assign(new Error(`Could not confirm whether ${key} was saved: storage gave no compare-and-swap result. Nothing more was written.`), { code: "atomic_outcome_unknown", detail: { key } });
  }
}

function upsert<T extends { id: string }>(list: T[], item: T, sortKey: (x: T) => number): T[] {
  const next = list.filter((x) => x.id !== item.id);
  next.push(item);
  next.sort((a, b) => sortKey(b) - sortKey(a));
  return next.slice(0, MAX_INDEX);
}

type ExecutionOwner = Conversation["executionOwner"];

export function sameExecutionOwner(a: ExecutionOwner, b: ExecutionOwner): boolean {
  return a?.runId === b?.runId && a?.ownerId === b?.ownerId && a?.generation === b?.generation;
}

interface ConversationSaveOptions {
  raw?: boolean;
  expectedExecution?: ExecutionOwner;
  /** Check scheduled admission against the exact chat version the initial prompt save will replace. */
  admit?: (current: Conversation) => Promise<void>;
}

/**
 * A chat's record was written, but the chat list (its index) could not be updated after it. The chat holds what was
 * saved (`committed`, as `saveConversation` would have returned it), so a caller must treat that save as done, never as
 * failed (a message it carried is in the chat). The list is repaired later (`reindexConversation`).
 */
export class ConversationIndexError extends Error {
  constructor(readonly committed: Conversation, readonly cause: unknown) {
    super(`The chat was saved, but the chat list could not be updated (${cause instanceof Error ? cause.message : String(cause)}).`);
    this.name = "ConversationIndexError";
  }
}

/** What the person chose in the question before a deletion; done only once the time to undo it is over. */
export interface LeavingChoices { forgetMemory?: boolean; deleteFiles?: boolean }
/** A chat the person deleted that is not removed yet (`K.leaving`). `by` and `at`: the view removing it, and when it last said so. */
export interface LeavingChat { id: string; title: string; token: string; until: number; choices: LeavingChoices; hidden?: true; by?: string; at?: number; tried?: string[] }
/** How long a view that began to remove a chat is left to it before another takes over. */
export const LEAVING_LEASE_MS = 60_000;
/** The longest time to undo. An end further away than this (the clock was set back) counts as over. */
export const LEAVING_MOST_MS = 60_000;
export const leavingOver = (r: Pick<LeavingChat, "until" | "by">, now: number): boolean => !!r.by || r.until <= now || r.until - now > LEAVING_MOST_MS;

const leavingRows = (v: unknown): LeavingChat[] => (Array.isArray(v) ? (v as (Partial<LeavingChat> | null)[]) : [])
  .filter((r): r is LeavingChat => typeof r?.id === "string" && typeof r.token === "string" && typeof r.until === "number")
  .map((r) => ({ ...r, title: typeof r.title === "string" ? r.title : "", choices: r.choices && typeof r.choices === "object" ? r.choices : {} }));

/**
 * A chat the person just deleted takes only what its own last run still has to write (it is being stopped, perhaps in
 * another view), so an undo finds it whole. A new message, or a copy that holds less, is refused as for a deleted chat.
 */
const refusedWhileLeaving = (c: Conversation, cur: Conversation | undefined, o: ConversationSaveOptions): boolean =>
  !!cur?.leaving && (!!o.raw || !!cur.leaving.going || !cur.lastRunId || c.lastRunId !== cur.lastRunId || c.createdAt !== cur.createdAt || c.items.length < cur.items.length);

/** The chat was deleted (it has a tombstone): it is never saved or listed again, from any view or instance. */
export class ConversationDeletedError extends Error {
  readonly code = "not_found";
  constructor(readonly conversationId: string) {
    super("That chat was deleted.");
    this.name = "ConversationDeletedError";
  }
}

/**
 * The chat's record write had an unknown outcome (its storage call failed after it may have landed) and it could not be
 * settled: no readback showed this write, and storage could not be fenced against it landing later. The message it
 * carried may be in the chat: callers keep it as possibly sent, never as unsent. Its repair marker (if any) is kept.
 */
export class ConversationWriteUncertainError extends Error {
  constructor(readonly conversation: Conversation, readonly cause: unknown) {
    super(`It is not known whether the chat was saved (${cause instanceof Error ? cause.message : String(cause)}).`);
    this.name = "ConversationWriteUncertainError";
  }
}

/**
 * This save attempt was fenced by a reconciler (its marker outlived `REPAIR_GRACE_MS` with no record): it did not and
 * never will write the record. Definitive: nothing of it was saved.
 */
export class ConversationFencedError extends Error {
  constructor(readonly conversationId: string) {
    super("The chat could not be saved: this save was held up so long that it was cancelled. Nothing of it was saved.");
    this.name = "ConversationFencedError";
  }
}

/** A durable repair marker: `attempt` names the save that wrote it (markers of older versions have none). */
type RepairMarker = { id: string; attempt?: string; at: number };
const sameMarker = (a: RepairMarker, b: RepairMarker) => a.id === b.id && a.attempt === b.attempt && a.at === b.at;
export type CandidateKeys = (words: readonly string[]) => Promise<readonly string[] | undefined>;

export class AgentStore {
  // Serialize writes per key so overlapping saves from one process never interleave read-modify-write.
  private chain = new Map<string, Promise<unknown>>();
  /** Runs this instance registered already (`registerRun`): `<chat>\n<run>`. */
  private registered = new Set<string>();
  /** Whether this host's compare-and-swap was seen to answer (`proveCas`); proven once, kept for the instance. */
  private casProven = false;
  /** The index signature each run was last indexed with (see `indexSignature`). */
  private indexed = new Map<string, string>();
  private readonly now: () => number;
  /** `onIndexError` hears of a chat whose index entry could not be updated after its save committed (it is marked for `reconcileIndex`). */
  constructor(readonly kv: KvStore, private readonly o: {
    now?: () => number;
    onIndexError?: (id: string, error: unknown) => void;
    candidateKeys?: CandidateKeys;
    /** A chat's deletion is complete: what other apps keep for it can go. Its failure never fails the deletion. */
    onDeleted?: (id: string) => Promise<void>;
  } = {}) {
    this.now = o.now ?? Date.now;
  }

  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chain.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.chain.set(key, next.catch(() => undefined));
    return next;
  }

  /** A bot edit/delete must exclude turns in every view and worker. */
  async withBotLock<T>(id: string, fn: () => Promise<T>, releaseOnError = false, force = false): Promise<T> {
    if (!force && !(await this.keptConversation(id))?.bot) return fn();
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (!cas) throw new Error("Atomic storage is unavailable.");
    const owner: BotClaim = { id: globalThis.crypto.randomUUID(), at: Date.now(), ...(releaseOnError ? { kind: "metadata" as const } : {}) };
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

  private async updateIndex<T>(key: string, update: (items: T[]) => T[] | Promise<T[]>): Promise<void> {
    await this.serial(key, async () => {
      for (let tries = 0; tries < 100; tries++) {
        const current = await this.kv.get<T[]>(key);
        const next = await update(key === K.convIndex ? (await this.chatList(current)) as T[] : Array.isArray(current) ? current : []);
        // Older hosts cannot atomically maintain indexes (`swapOrSet`). Bot claims themselves never fall back.
        if (await swapOrSet(this.kv, key, current, next)) return;
      }
      throw new Error(`Could not update ${key} after concurrent changes.`);
    });
  }

  /**
   * The chats of a stored list. One that is there and cannot be read (cut short, or kept by a newer Mini) is made again from the
   * chats themselves: taking it for an empty one would leave every chat but the next out of the list. Throws when that cannot be
   * done, so that nothing is written over it.
   */
  private async chatList(stored: unknown): Promise<ConversationSummary[]> {
    if (Array.isArray(stored)) return stored as ConversationSummary[];
    if (stored === undefined || stored === null) return [];
    if (!this.kv.list) throw new Error("Your list of chats could not be read. Nothing was changed, and your chats are still kept.");
    const prefix = K.conv(""), ids = (await this.kv.list(prefix)).map((key) => key.slice(prefix.length)), found: ConversationSummary[] = [];
    for (let i = 0; i < ids.length; i += 20) {
      for (const chat of await Promise.all(ids.slice(i, i + 20).map(async (id) => ((await this.isDeleted(id)) ? undefined : bareRecord(await this.rawRecord(id)))))) {
        // One damaged chat must not keep the others out.
        if (chat) try { found.push(convSummary(chat)); } catch { /* it stays stored */ }
      }
    }
    return found.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_INDEX);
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
    if (!(await this.keptConversation(id))?.bot || !this.kv.compareExchange) return false;
    return this.withBotLock(id, async () => {
      if (!(await this.keptConversation(id))?.bot) return false;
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
        new Error(`The run stopped while ${open.length === 1 ? "an action was" : `${open.length} actions were`} waiting for approval (${open.join(", ")}). Someone may still approve ${open.length === 1 ? "it" : "them"} and the action run. Answer or withdraw each one in Requests, then confirm each one here.`),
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
      if (runId && original.initialRun?.id === runId && original.initialRun.conversationId === id) {
        await this.repairInitialRun(original.initialRun, cas);
      }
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

  /** Complete storage only. A recovered checkpoint goes through the normal interruption and manual Resume flow. */
  private async repairInitialRun(initial: Run, cas: NonNullable<KvStore["compareExchange"]>): Promise<void> {
    const { id: runId, conversationId } = initial;
    const chat = await this.keptConversation(conversationId);
    if (!chat?.bot || chat.lastRunId !== runId ||
        !chat.items.some((item) => item.kind === "run" && item.runId === runId && item.at === initial.startedAt)) return;

    let saved = await this.getRun(runId);
    if (!saved) {
      const owner = initial.resume && { runId, ownerId: initial.resume.ownerId, generation: initial.resume.generation };
      if (!sameExecutionOwner(chat.executionOwner, owner)) return;
      await this.registerRun(conversationId, runId);
      await this.refuseRunOfDeleted(initial, conversationId);
      // A delayed initial write and recovery can only fill the same empty slot. An existing record or tombstone wins.
      saved = await cas(K.run(runId), undefined, initial) ? initial : await this.getRun(runId);
    }
    if (saved?.id !== runId || saved.conversationId !== conversationId) {
      throw new Error("The saved prompt's run record could not be confirmed.");
    }
    await this.refreshRunIndex(runId);
    await this.refuseRunOfDeleted(saved, conversationId);
  }

  /** The chat has a tombstone (`deleteConversation`), finished or not. */
  async isDeleted(id: string): Promise<boolean> {
    return (await this.kv.get<unknown>(tombstoneKey(id))) !== undefined;
  }

  /** `pending` while the chat's deletion has not finished (its deleter is at work, or stopped part way), `done` after. */
  async deletionState(id: string): Promise<"none" | "pending" | "done"> {
    const t = await this.kv.get<{ pending?: unknown }>(tombstoneKey(id));
    return t === undefined ? "none" : t && typeof t === "object" && t.pending === true ? "pending" : "done";
  }

  /** Chats with a durable repair marker (`K.unindexed`). */
  async pendingRepairs(): Promise<RepairMarker[]> {
    const v = await this.kv.get<RepairMarker[]>(K.unindexed);
    return Array.isArray(v) ? v.filter((m) => m && typeof m.id === "string") : [];
  }

  /** Add this save's own marker next to any other writer's (never replacing one: each writer removes only its own). */
  private addMarker(m: RepairMarker): Promise<void> {
    return this.updateIndex<RepairMarker>(K.unindexed, (list) => [...list.filter((x) => !sameMarker(x, m)), m]);
  }

  /** Take out exactly marker `m` (by its writer's attempt), never another writer's marker of the same chat. */
  private removeMarker(m: RepairMarker): Promise<void> {
    return this.updateIndex<RepairMarker>(K.unindexed, (list) => list.filter((x) => !sameMarker(x, m)));
  }

  /** Compare-and-swap, or `undefined` when this host has none (or cannot say whether it swapped): callers fall back. */
  private async tryCas(key: string, expected: unknown, replacement: unknown): Promise<boolean | undefined> {
    if (!this.kv.compareExchange) return undefined;
    try {
      return await this.kv.compareExchange(key, expected, replacement);
    } catch (e) {
      if (unsupportedAtomic(e)) return undefined;
      throw e;
    }
  }

  /** The chat's stored record value, as is (a record, a fence stub, or nothing). */
  private rawRecord(id: string): Promise<unknown> {
    return this.kv.get<unknown>(K.conv(id));
  }

  /**
   * Make sure save attempt `attempt` of chat `id` never lands its record from now on: `fenced` once storage lists it in
   * the record key's fences (a stub when there is no record), `landed` if the current record is that attempt's own write
   * (it already landed; nothing of it is left in flight). `unsupported` on a host without atomic storage, whose writers
   * cannot be fenced at all (they write without compare-and-swap either).
   */
  private async fenceAttempt(id: string, attempt: string): Promise<"fenced" | "landed" | "unsupported"> {
    for (let tries = 0; tries < 20; tries++) {
      const v = await this.rawRecord(id);
      if (fencesOf(v).includes(attempt)) return "fenced";
      const w = v && typeof v === "object" ? (v as Fenced)[WRITE_ID] : undefined;
      if (typeof w === "string" && w.startsWith(`${attempt}:`)) return "landed";
      const fences = [...fencesOf(v), attempt];
      const next = isRecord(v) ? { ...v, [FENCE]: fences } : { [FENCE]: fences };
      const r = await this.tryCas(K.conv(id), v, next);
      if (r === undefined) return "unsupported";
      if (r) return "fenced";
    }
    throw new Error("The chat's record changed too often to be fenced.");
  }

  /**
   * Remove a deleted chat's record. A record that carries fences becomes a content-free fence stub instead of nothing:
   * resetting it to nothing would let an attempt that read nothing before the tombstone land its compare-and-swap (ABA).
   */
  private async deleteRecord(id: string): Promise<void> {
    for (let tries = 0; tries < 20; tries++) {
      const v = await this.rawRecord(id);
      if (v === undefined || (!isRecord(v) && fencesOf(v).length)) return;
      const fences = fencesOf(v);
      const r = await this.tryCas(K.conv(id), v, fences.length ? { [FENCE]: fences } : undefined);
      if (r) return;
      if (r === undefined) { if (fences.length) await this.kv.set(K.conv(id), { [FENCE]: fences }); else await this.kv.delete?.(K.conv(id)); return; }
    }
    throw new Error("The chat's record changed too often to be removed.");
  }

  /**
   * A deleted chat (tombstone): its list entry and record go (again: a save or repair racing the deletion may have put
   * them back after the deleter removed them). Each marker of `markers` (a save attempt of this chat) is fenced first and
   * only then taken out, so its writer can never land the record later untracked, however long it was suspended. Live
   * writers are fenced too: the chat is gone, none of them may save it. A marker of an older version (no attempt) is
   * taken out once the record is gone, as before (such writers do not use compare-and-swap, so no fence holds them).
   */
  private async settleDeleted(id: string, markers: RepairMarker[]): Promise<void> {
    for (const m of markers) if (m.attempt) await this.fenceAttempt(id, m.attempt);
    await this.deleteRecord(id);
    await updateKv<RecoveryChat[]>(this.kv, K.recoveryChats, (rows) =>
      rows?.some((row) => row.id === id) ? rows.filter((row) => row.id !== id) : undefined);
    // The list entry goes last: a failure here leaves the markers, so a reconciler tries the whole thing again.
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
    for (const m of markers) await this.removeMarker(m);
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
   * The chat index, after bringing in any chat whose index entry may be missing (`reconcileIndex`) and any chat with a
   * durable repair marker (`K.unindexed`). A reconcile that fails leaves the list as it is; the chats stay marked and are
   * tried again on the next list.
   */
  async listSchedules(): Promise<import("./types").ChatSchedule[]> {
    return schedulesIn(await this.kv.get<unknown>("agent:schedules:v1"));
  }

  private async mutateSchedules(change: (list: import("./types").ChatSchedule[]) => import("./types").ChatSchedule[] | false): Promise<boolean> {
    const key = "agent:schedules:v1";
    for (let attempt = 0; attempt < 20; attempt++) {
      const previous = await this.kv.get<unknown>(key), changed = change(schedulesIn(previous));
      if (changed === false) return false;
      const next = [...changed, ...leftOut(previous, isSchedule, "Your schedules")];
      if (!this.kv.compareExchange) { await this.kv.set(key, next); return true; }
      if (await this.kv.compareExchange(key, previous, next)) return true;
    }
    throw new Error("Schedules changed concurrently; try again.");
  }

  async saveSchedule(schedule: import("./types").ChatSchedule, expectedNextRunAt?: number): Promise<boolean> {
    return this.mutateSchedules(list => {
      if (expectedNextRunAt !== undefined && !list.some(s => s.id === schedule.id && s.enabled && s.nextRunAt === expectedNextRunAt)) return false;
      return [...list.filter(s => s.id !== schedule.id), schedule];
    });
  }

  async deleteSchedule(id: string): Promise<void> {
    await this.mutateSchedules(list => list.filter(s => s.id !== id));
  }

  async listConversations(): Promise<ConversationSummary[]> {
    const [pending, repairs, deleting, initialIndex, initialDigests] = await Promise.all([
      this.kv.get<unknown>(K.convIndexPending).catch(() => undefined),
      this.pendingRepairs().catch(() => []),
      this.kv.get<{ id?: unknown }[]>(K.deleting).catch(() => undefined),
      this.kv.get<ConversationSummary[]>(K.convIndex).then(
        (v) => ({ ok: true as const, v }),
        (err: unknown) => ({ ok: false as const, err }),
      ),
      this.catalogDigests().then(
        (v) => ({ ok: true as const, v }),
        (err: unknown) => ({ ok: false as const, err }),
      ),
    ]);
    let mutated = false;
    if (Array.isArray(pending) && pending.length) {
      await this.reconcileIndex().catch(() => undefined);
      mutated = true;
    }
    // Reconcile durable repair markers first: a chat saved by any view whose list write failed (or that crashed after
    // its record) is listed again from its record; a deleted one never is.
    const ids = new Set(repairs.map((m) => m.id));
    // A deletion under way (or stopped part way, in any view) keeps its route back: listed until it is confirmed done.
    for (const d of deleting ?? []) if (d && typeof d.id === "string") ids.add(d.id);
    if (ids.size) {
      for (const id of ids) await this.reindexConversation(id).catch(() => undefined);
      mutated = true;
    }
    let v: ConversationSummary[] | undefined;
    if (mutated) {
      v = await this.kv.get<ConversationSummary[]>(K.convIndex);
    } else if (initialIndex.ok) {
      v = initialIndex.v;
    } else {
      throw initialIndex.err;
    }
    const recent = await this.chatList(v);
    if (v && !Array.isArray(v)) await this.tryCas(K.convIndex, v, recent).catch(() => undefined);
    const list = await this.withRecoveryChats(recent);
    const digests = mutated
      ? await this.catalogDigests()
      : initialDigests.ok
        ? initialDigests.v
        : (() => { throw initialDigests.err; })();
    const back = await this.writtenBackByOlderVersions(list, digests);
    return list.filter((x) => !x.leaving && !back.has(x.id));
  }

  /**
   * Both the chat and run lists are bounded. Before a chat's last route to an unfinished run can leave
   * the chat index, save its identity separately. A failed write stops the index swap and keeps its
   * existing repair mark. On a lost race the extra identity is harmless: readers consult the chat.
   * This also protects unfinished entries written by earlier versions as they age out.
   */
  private async upsertChat(list: ConversationSummary[], item: ConversationSummary): Promise<ConversationSummary[]> {
    const next = upsert(list, item, (c) => c.updatedAt);
    if (list.length < MAX_INDEX) return next;
    const kept = new Set(next.map((c) => c.id));
    const displaced = [...list.filter((c) => c.id !== item.id), item]
      .filter((c) => !kept.has(c.id)).map(recoveryChat).filter((r): r is RecoveryChat => !!r);
    if (displaced.length) await this.rememberRecoveryChats(displaced);
    return next;
  }

  private async rememberRecoveryChats(displaced: RecoveryChat[]): Promise<void> {
    await updateKv<RecoveryChat[]>(this.kv, K.recoveryChats, (rows = []) => {
      const add = displaced.filter((r) => !rows.some((row) => row.id === r.id && row.runId === r.runId));
      return add.length ? [...rows, ...add] : undefined;
    });
  }

  /** Reopen only displaced, still-current chats. A stale cleanup must never remove another writer's new run. */
  private async withRecoveryChats(recent: ConversationSummary[]): Promise<ConversationSummary[]> {
    const rows = await this.kv.get<RecoveryChat[]>(K.recoveryChats);
    if (!rows?.length) return recent;
    const listed = new Map(recent.map((c) => [c.id, c]));
    const keep: RecoveryChat[] = [];
    for (const row of rows) {
      const seen = listed.get(row.id);
      if (seen && seen.lastRunId === row.runId && recoveryChat(seen)) {
        keep.push(row);
        continue;
      }
      const chat = await this.keptConversation(row.id);
      const deletion = await this.kv.get<unknown>(tombstoneKey(row.id));
      // A pending deletion still needs a route back for retries even if the record is already gone.
      const pending = asTombstone(deletion);
      if (deletion !== undefined && !pending?.pending) continue;
      const summary = chat ? convSummary(chat) : pending?.summary;
      if (!summary || summary.id !== row.id || summary.lastRunId !== row.runId || !recoveryChat(summary)) continue;
      keep.push(row);
      if (!seen) listed.set(row.id, summary);
    }
    // A concurrent registration or a failed cleanup simply leaves extra work for the next read.
    if (keep.length !== rows.length) await this.tryCas(K.recoveryChats, rows, keep).catch(() => undefined);
    return listed.size === recent.length ? recent : [...listed.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * Chats of `list` (and of the run index) that were deleted, written back by a version older than tombstones (it saves
   * blindly, with no repair marker): their deletion runs again, so the record, list entry and runs go once more. They are
   * never listed, even when that cleanup fails (it is tried again on the next list read). Throws when the tombstones
   * cannot be read: a list that cannot rule out a deleted chat is not shown.
   */
  private async writtenBackByOlderVersions(list: ConversationSummary[], prefetchedDigests?: Set<string>): Promise<Set<string>> {
    const digests = prefetchedDigests ?? (await this.catalogDigests());
    const back = new Set<string>();
    if (!digests.size) return back;
    const ids = new Set([...list.map((x) => x.id), ...(await this.rawRuns()).map((r) => r.conversationId)]);
    for (const id of ids) {
      // Pending deletions keep their own route back (`K.deleting`): only finished ones written back are taken again.
      if (!id || !digests.has(tombstoneDigest(id)) || (await this.deletionState(id)) !== "done") continue;
      back.add(id);
      await this.deleteConversation(id).catch(() => undefined);
    }
    return back;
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
        const raw = await this.rawRecord(id);
        // A fence stub (see `FENCE`) is no chat; a deleted chat has nothing to index (its deletion owns its route back).
        const stored = isRecord(raw) ? raw : undefined;
        if (!stored && (await this.deletionState(id)) !== "none") {
          drop.push(...mine);
          continue;
        }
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
  /** A chat, as every view, search and agent may see it: one the person just deleted (`leaving`) is not there. */
  async getConversation(id: string): Promise<Conversation | undefined> {
    const stored = bareRecord(await this.rawRecord(id));
    return stored && !stored.leaving ? withoutTokens(stored) : undefined;
  }
  /** The chat as stored, one the person just deleted included: only for the store's own upkeep and for that deletion. */
  async keptConversation(id: string): Promise<Conversation | undefined> {
    const stored = bareRecord(await this.rawRecord(id));
    return stored ? withoutTokens(stored) : undefined;
  }

  // ---------------------------------------------------------------- a chat just deleted, that can still come back

  /**
   * Every chat the person deleted that is not removed yet. One that is marked in the chat list but not in this list (its
   * entry was lost) is in it too, with its time over and no choices, so nothing hidden is ever forgotten.
   */
  async leavingChats(): Promise<LeavingChat[]> {
    const [rows, index] = await Promise.all([this.kv.get<unknown>(K.leaving), this.kv.get<ConversationSummary[]>(K.convIndex)]);
    const out = leavingRows(rows);
    const known = new Set(out.map((r) => r.id));
    for (const x of Array.isArray(index) ? index : []) if (x?.leaving && !known.has(x.id)) out.push({ id: x.id, title: x.title, token: "", until: 0, choices: {} });
    return out;
  }

  /** Did the person delete chat `id` a moment ago? For what is found by a run's id, not through its chat. */
  async isLeaving(id: string): Promise<boolean> {
    return leavingRows(await this.kv.get<unknown>(K.leaving)).some((r) => r.id === id) && !!(await this.keptConversation(id))?.leaving;
  }

  private changeLeaving(change: (rows: LeavingChat[]) => LeavingChat[] | undefined): Promise<unknown> {
    return updateKv<unknown>(this.kv, K.leaving, (cur) => change(leavingRows(cur)));
  }

  /**
   * Take chat `id` away from every list, search, view and agent at once, and keep what is stored until `until`. Its entry
   * is written first (with the person's `choices`), then the chat's own mark, which hides it: a stop between the two leaves
   * the chat in the list, and never one hidden that nobody removes. Undefined when there is no such chat.
   */
  async leaveConversation(id: string, choices: LeavingChoices, until: number): Promise<LeavingChat | undefined> {
    const c = await this.getConversation(id);
    if (!c) return undefined;
    const row: LeavingChat = { id, title: c.title, token: globalThis.crypto.randomUUID(), until, choices };
    await this.changeLeaving((rows) => [...rows.filter((r) => r.id !== id), row]);
    let mine = false;
    const marked = await this.modifyConversation(id, (cur) => {
      mine = !cur.leaving;
      if (!mine) return false;
      cur.leaving = { token: row.token, until };
    });
    // Written again once the chat is hidden: other views follow this entry, and one that looked between the two looks again.
    await this.changeLeaving((rows) => (marked && mine ? rows.map((r) => (r.token === row.token ? { ...r, hidden: true } : r)) : rows.filter((r) => r.token !== row.token)));
    return marked && mine ? row : undefined;
  }

  /** Bring back a chat the person just deleted, as it was. False once its removal began (in any view): one swap decides. */
  async returnConversation(id: string): Promise<boolean> {
    let back = false;
    await this.modifyConversation(id, (cur) => {
      back = !!cur.leaving && !cur.leaving.going;
      if (!back) return false;
      delete cur.leaving;
    });
    if (back) await this.changeLeaving((rows) => rows.filter((r) => r.id !== id));
    return back;
  }

  /**
   * The time to undo is over (or the person closed the line, `now`): from here the chat cannot come back, and view `by`
   * removes it. One view at a time: another that began less than `LEAVING_LEASE_MS` ago is left to finish, and one that
   * stopped part way (it was closed, or crashed) is taken over. Undefined when there is nothing for this view to do.
   */
  async claimLeaving(id: string, by: string, now = false): Promise<LeavingChat | undefined> {
    const row = (await this.leavingChats()).find((r) => r.id === id);
    if (!row) return undefined;
    const at = this.now();
    const held = (r: LeavingChat | undefined) => !!r?.by && r.by !== by && Math.abs(at - (r.at ?? 0)) < LEAVING_LEASE_MS;
    if (held(row)) return undefined;
    if (!now && !leavingOver(row, at)) return undefined;
    if (!(await this.isDeleted(id))) {
      const c = await this.keptConversation(id);
      if (!c?.leaving) {
        // Undone, or never marked (a stop before the mark, which leaves the chat listed). A view may be about to mark it.
        if (at - row.until >= LEAVING_LEASE_MS) await this.changeLeaving((rows) => rows.filter((r) => r.token !== row.token));
        return undefined;
      }
      let going = false;
      await this.modifyConversation(id, (cur) => {
        going = !!cur.leaving;
        if (!cur.leaving || cur.leaving.going) return false;
        cur.leaving = { ...cur.leaving, going: true };
      });
      if (!going) return undefined;
    }
    let mine: LeavingChat | undefined;
    await this.changeLeaving((rows) => {
      const cur = rows.find((r) => r.id === id) ?? row;
      mine = held(cur) ? undefined : { ...cur, by, at };
      return mine ? [...rows.filter((r) => r.id !== id), mine] : undefined;
    });
    return mine;
  }

  /** A file of chat `id` is about to be deleted: noted first, so a removal taken up again never asks for it twice. */
  async leavingFileTried(id: string, file: string): Promise<void> {
    await this.changeLeaving((rows) => rows.map((r) => (r.id === id ? { ...r, at: this.now(), tried: [...(r.tried ?? []), file] } : r)));
  }

  /** Chat `id` is removed: nothing is left to do for it. */
  async forgetLeaving(id: string): Promise<void> {
    if (leavingRows(await this.kv.get<unknown>(K.leaving)).some((r) => r.id === id)) await this.changeLeaving((rows) => rows.filter((r) => r.id !== id));
  }
  /**
   * Save a chat. A run holds its chat in memory for a long time, so the fields the person edits in the list meanwhile
   * (pin, archive, name, project, seen) are taken from what is stored instead of being written over. `c` is never
   * changed (a too-big chat is trimmed in the stored copy only, see `storableConversation`); the result is `c` with
   * the stored list fields, before any trimming.
   *
   * Throws `ConversationDeletedError` / `ConversationFencedError` / a plain error when nothing was saved,
   * `ConversationIndexError` when the record holds the save but the list may not, and `ConversationWriteUncertainError`
   * when it is not known whether the record holds it.
   */
  saveConversation(c: Conversation, o: ConversationSaveOptions = {}): Promise<Conversation> {
    return this.serial(K.conv(c.id), () => this.writeConversation(c, o));
  }

  /**
   * Compare-and-swap like every other chat write (`casConversation`), so a list-field edit (pin, archive, name, project,
   * seen) another view or worker lands between the read and the write is merged on the retry instead of written over.
   */
  private async writeConversation(c: Conversation, o: ConversationSaveOptions): Promise<Conversation> {
    const id = c.id;
    // Fast atomic path for an already-listed conversation: 1 getMany + 1 compareExchangeMany atomically commits the
    // record, updates the index, and guards against concurrent deletion in a single host transaction (no indexPending
    // markers or second full-conversation read needed). Falls back to the multi-step path on new chats, contention,
    // or hosts without compareExchangeMany.
    if (this.kv.getMany && this.kv.compareExchangeMany) {
      const tKey = tombstoneKey(id);
      const cKey = K.conv(id);
      const batch = await this.kv.getMany([K.convIndex, cKey, tKey]).catch(() => undefined);
      if (batch) {
        const [indexRaw, observed, tomb] = batch;
        if (tomb !== undefined && tomb !== null) throw new ConversationDeletedError(id);
        const index = indexRaw as ConversationSummary[] | undefined;
        const listed = Array.isArray(index) && index.some((x) => x.id === id);
        if (listed) {
          const current = bareRecord(observed);
          if (!o.admit || current) {
            if (refusedWhileLeaving(c, current, o)) throw new ConversationDeletedError(id);
            if (o.admit && current) await o.admit(current);
            const owner = current?.executionOwner;
            if (o.expectedExecution && (current?.lastRunId !== o.expectedExecution.runId || !sameExecutionOwner(owner, o.expectedExecution))) throw new ConversationFencedError(id);
            if (!o.expectedExecution && c.executionOwner && owner && (current.lastStatus === "running" || current.lastStatus === "waiting") && !sameExecutionOwner(owner, c.executionOwner)) throw new Error("This chat already has a running task.");
            const v = globalThis.crypto.randomUUID();
            const attempt = globalThis.crypto.randomUUID();
            const next = o.raw ? c : withStoredListFields(c, current);
            const fences = fencesOf(observed);
            const stored = { ...stamped(next, observed, v), [WRITE_ID]: `${attempt}:0`, ...(fences.length ? { [FENCE]: fences } : {}) };
            const nextSummary = convSummary(next);
            const prevIdx = index.findIndex((x) => x.id === id);
            const nextIndex = await this.upsertChat(index, nextSummary);
            const indexChanged = nextIndex.length !== index.length
              || prevIdx < 0
              || nextIndex[prevIdx]?.id !== id
              || JSON.stringify(index[prevIdx]) !== JSON.stringify(nextSummary);
            const ops: { key: string; expected: unknown; value: unknown }[] = [
              { key: tKey, expected: undefined, value: undefined },
              { key: cKey, expected: observed, value: stored },
            ];
            if (indexChanged) ops.push({ key: K.convIndex, expected: index, value: nextIndex });
            try {
              if (await this.kv.compareExchangeMany(ops)) return next;
            } catch (e) {
              if (!unsupportedAtomic(e)) {
                const r = await this.settleAmbiguous(cKey, observed, `${attempt}:0`, true).catch(() => "uncertain" as const);
                if (r === "landed") {
                  await this.indexConversation(id).catch((err: unknown) => this.reportIndexError(id, err));
                  return next;
                }
                if (r === "fenced") throw e;
                throw new ConversationWriteUncertainError(next, e);
              }
            }
          }
        }
      }
    }

    // Every save is marked before it commits (`IndexMark`) and stamps its token into the stored chat: if it commits and its
    // index entry then fails, or the process dies between the two, the next list brings it in. A mark that fails saves nothing.
    const v = globalThis.crypto.randomUUID();
    // Not listed yet (a new chat, or one whose earlier list write failed): a durable repair marker goes first too, so the
    // record is never written without a trace that outlives this view (a failure here fails the save, nothing written).
    const index = await this.kv.get<ConversationSummary[]>(K.convIndex);
    const listed = Array.isArray(index) && index.some((x) => x.id === id);
    if (await this.isDeleted(id)) throw new ConversationDeletedError(id);
    const attempt = globalThis.crypto.randomUUID();
    const marker: RepairMarker | undefined = listed ? undefined : { id, attempt, at: this.now() };
    if (marker) await this.addMarker(marker);
    let mark: IndexMark;
    try {
      mark = await this.markIndexPending(id, v);
    } catch (e) {
      if (marker) await this.removeMarker(marker).catch(() => undefined);
      throw e;
    }
    let next: Conversation;
    try {
      next = await this.commitRecord(c, o, attempt, v);
    } catch (e) {
      if (e instanceof ConversationWriteUncertainError) {
        // The record may hold this save (or may still get it): the markers stay, so whichever way it went, a reconciler
        // lists it, or fences it once stale (and removes a deleted chat's record again).
        throw e;
      }
      // Definitively not written (refused, fenced, or every compare-and-swap lost): its own markers can go.
      if (marker) await this.removeMarker(marker).catch(() => undefined);
      await this.clearIndexMarks([mark]).catch(() => undefined);
      throw e;
    }
    // The record is the chat: from here the save happened, whatever the list does. A failed index entry is reported to
    // `onIndexError` and left marked for `reconcileIndex` (reporting the save as failed would have callers save again).
    const indexed = await this.indexAfterCommit(id, mark);
    // A deletion that landed meanwhile (in any view) is checked whatever the list write did: a list write that failed
    // must not skip it, or the deleted transcript would stay. Its own attempt landed already, so fencing it is moot.
    let deletion: "none" | "pending" | "done";
    try {
      deletion = await this.deletionState(id);
    } catch (e) {
      // Not known whether a deletion raced this save. The record holds the save, so it is reported saved; the markers stay
      // for a reconciler, which settles a deleted chat from them.
      this.reportIndexError(id, e);
      return next;
    }
    if (deletion !== "none") {
      // The person deleted the chat: what this save put back goes once the deletion is done; while it is under way its
      // deleter owns the record and route (a failure leaves the markers for a reconciler).
      const markers = marker ? [marker] : [];
      await (deletion === "pending" ? this.keepDeletionRoute(id, markers) : this.settleDeleted(id, markers)).catch(() => undefined);
      throw new ConversationDeletedError(id);
    }
    // Not listed: the repair marker stays, and the next list read puts the chat in from its record and clears it. A marker
    // left behind otherwise (this failing) is harmless: the next list read finds its write landed and clears it.
    if (marker && indexed) await this.removeMarker(marker).catch(() => undefined);
    return next;
  }

  /**
   * Save new chats (ids nothing has used before) with their list entries, many in one write: an import of hundreds would
   * otherwise write the whole list again for each. All of `chats` or none. Refused as `list_full` when the list has no room,
   * because the list keeps the newest and would drop others. The caller keeps `chats` within what one write may hold.
   */
  async addConversations(chats: readonly Conversation[]): Promise<void> {
    const full = (n: number): void => { if (n + chats.length > MAX_INDEX) throw Object.assign(new Error("The chat list has no room for that many more chats."), { code: "list_full" }); };
    if (!this.kv.compareExchangeMany) {
      full((await this.listConversations()).length);
      for (const c of chats) await this.saveConversation(c);
      return;
    }
    const records = chats.map((c) => ({ key: K.conv(c.id), expected: undefined, value: { ...storableConversation(c), [WRITE_ID]: `${globalThis.crypto.randomUUID()}:0` } }));
    for (let tries = 0; tries < 20; tries++) {
      const list = await this.kv.get<ConversationSummary[]>(K.convIndex), now = await this.chatList(list);
      full(now.length);
      const next = [...now, ...chats.map(convSummary)].sort((a, b) => b.updatedAt - a.updatedAt);
      if (await this.kv.compareExchangeMany([{ key: K.convIndex, expected: list, value: next }, ...records])) return;
    }
    throw new Error("The chat list kept changing. Try again.");
  }

  /**
   * Delete chats that nobody has touched since they were saved (`untouched`), many in one write. Only for a chat with no
   * runs, so its record is all there is of it; one with an unsent message counts as touched. The rest are left and named in
   * `stayed`. Undefined where storage cannot do it, and the caller deletes them one by one.
   */
  async removeUntouched(ids: readonly string[], untouched: (c: Conversation) => boolean, tell?: (done: number) => void): Promise<{ gone: string[]; stayed: string[] } | undefined> {
    const { getMany, compareExchangeMany } = this.kv;
    if (!getMany || !compareExchangeMany) return undefined;
    const out = { gone: [] as string[], stayed: [] as string[] };
    for (let at = 0; at < ids.length;) {
      let took = 0;
      for (let tries = 0; ; tries++) {
        if (tries >= 20) throw new Error("The chat list kept changing. Try again.");
        const some = ids.slice(at, at + 30), n = some.length;
        const [list, ...rest] = await getMany.call(this.kv, [K.convIndex, ...some.map(K.conv), ...some.flatMap((id) => [K.draft(id), K.outbox(id), K.failedSend(id)])]);
        const ops: { key: string; expected: unknown; value: unknown }[] = [], gone: string[] = [], stayed: string[] = [];
        // One write takes 4 MB with what it expects to find: large chats go a few at a time.
        let bytes = JSON.stringify(list ?? null).length * 6;
        took = 0;
        for (const [i, id] of some.entries()) {
          const raw = rest[i], chat = bareRecord(raw), unsent = rest.slice(n + i * 3, n + i * 3 + 3).some((v) => (Array.isArray(v) ? v.length : !!v));
          const size = raw ? JSON.stringify(raw).length * 3 : 0;
          if (took && bytes + size > 3_500_000) break;
          took++;
          if (!chat) continue;
          if (unsent || chat.lastRunId || !untouched(chat)) { stayed.push(id); continue; }
          bytes += size;
          gone.push(id);
          ops.push({ key: K.conv(id), expected: raw, value: undefined }, { key: tombstoneKey(id), expected: undefined, value: { at: this.now() } });
        }
        if (gone.length) {
          const left = new Set(gone), now = Array.isArray(list) ? (list as ConversationSummary[]) : [];
          ops.push({ key: K.convIndex, expected: list, value: now.filter((c) => !left.has(c.id)) });
          if (!(await compareExchangeMany.call(this.kv, ops))) continue;
        }
        out.gone.push(...gone);
        out.stayed.push(...stayed);
        break;
      }
      at += took;
      tell?.(at);
    }
    return out;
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
  private async indexAfterCommit(id: string, mark: IndexMark): Promise<boolean> {
    try {
      await this.indexConversation(id);
    } catch (e) {
      this.reportIndexError(id, e);
      return false;
    }
    await this.clearIndexMarks([mark]).catch((e: unknown) => this.reportIndexError(id, e));
    return true;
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
        const list = await this.chatList(current);
        const stored = bareRecord(await this.rawRecord(id));
        const next = stored ? await this.upsertChat(list, convSummary(stored)) : list.filter((x) => x.id !== id);
        if (JSON.stringify(next) === JSON.stringify(list) && Array.isArray(current)) return;
        if (await this.swap(K.convIndex, current ?? undefined, next)) return;
      }
      throw new Error(`Could not update ${K.convIndex} after concurrent changes.`);
    });
  }

  /**
   * Write the chat's record with compare-and-swap against what was read right before (the tombstone checked after that
   * read, so a record that disappeared under a deleter fails the swap or shows the tombstone). Each try carries its own
   * write identity (`WRITE_ID`), so a storage call that fails ambiguously is resolved by reading back: this write landed,
   * or the value is fenced against it ever landing (a definitive failure, its error thrown), or it stays uncertain.
   */
  private async commitRecord(c: Conversation, o: ConversationSaveOptions, attempt: string, v: string): Promise<Conversation> {
    const key = K.conv(c.id);
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (o.admit && !cas) throw atomicUnavailable(key);
    let atomic = !!cas;
    for (let tries = 0; tries < 20; tries++) {
      const observed = await this.rawRecord(c.id);
      if (fencesOf(observed).includes(attempt)) throw new ConversationFencedError(c.id);
      if (await this.isDeleted(c.id)) throw new ConversationDeletedError(c.id);
      const current = bareRecord(observed);
      if (refusedWhileLeaving(c, current, o)) throw new ConversationDeletedError(c.id);
      if (o.admit) {
        if (!current) throw new ConversationDeletedError(c.id);
        await o.admit(current);
      }
      const owner = current?.executionOwner;
      if (o.expectedExecution && (current?.lastRunId !== o.expectedExecution.runId || !sameExecutionOwner(owner, o.expectedExecution))) throw new ConversationFencedError(c.id);
      if (!o.expectedExecution && c.executionOwner && owner && (current.lastStatus === "running" || current.lastStatus === "waiting") && !sameExecutionOwner(owner, c.executionOwner)) throw new Error("This chat already has a running task.");
      const next = o.raw ? c : withStoredListFields(c, current);
      const writeId = `${attempt}:${tries}`;
      const fences = fencesOf(observed);
      const stored = { ...stamped(next, observed, v), [WRITE_ID]: writeId, ...(fences.length ? { [FENCE]: fences } : {}) };
      try {
        if (!atomic) { await this.kv.set(key, stored); return next; }
        if (await cas!(key, observed, stored)) return next;
        continue;
      } catch (e) {
        if (atomic && unsupportedAtomic(e)) {
          if (o.admit) throw atomicUnavailable(key);
          atomic = false;
          tries--;
          continue;
        }
        const r = await this.settleAmbiguous(key, observed, writeId, atomic).catch(() => "uncertain" as const);
        if (r === "landed") return next;
        // Fenced: it can never land, so it definitively failed (not retried: storage just failed it).
        if (r === "fenced") throw e;
        throw new ConversationWriteUncertainError(next, e);
      }
    }
    throw new Error("The chat changed too often to be saved; nothing was saved.");
  }

  /**
   * A record write `writeId` (expecting `observed`) failed without saying whether it landed. Read back: its own write
   * identity means it `landed`. Otherwise it may still land later, unless storage no longer holds `observed`: a value
   * with a write identity or fence list never comes back once replaced, so then it can never land (`fenced`). Still
   * `observed`, the same value is swapped for one with a new identity, which fences it the same way. Nothing (`observed`
   * undefined) can come back (a deletion), so a changed value then proves nothing: `uncertain`, as without atomic storage.
   */
  private async settleAmbiguous(key: string, observed: unknown, writeId: string, atomic: boolean): Promise<"landed" | "fenced" | "uncertain"> {
    const cas = this.kv.compareExchange?.bind(this.kv);
    for (let tries = 0; tries < 5; tries++) {
      const v = await this.kv.get<unknown>(key);
      if (v && typeof v === "object" && (v as Fenced)[WRITE_ID] === writeId) return "landed";
      if (!atomic || !cas) return "uncertain";
      if (canon(v) !== canon(observed)) return observed === undefined ? "uncertain" : "fenced";
      const fence = `fence:${globalThis.crypto.randomUUID()}`;
      const replacement = isRecord(v) ? { ...v, [WRITE_ID]: fence } : { [FENCE]: [...fencesOf(v), fence] };
      if (await cas(key, v, replacement)) return "fenced";
    }
    return "uncertain";
  }

  /**
   * Put chat `id` in the chat list from its stored record (its first save may have written the record but not the list,
   * `ConversationIndexError`). Idempotent: the entry is derived from the record as stored now (after any save of it in
   * flight here), never from a copy held in memory. A deleted chat (tombstone) is taken out of the list instead, even if
   * a racing save wrote it back. Markers are taken out only when their attempt is proven unable to land untracked: its
   * own write is the current record, or it was fenced (only past `REPAIR_GRACE_MS`, a liveness choice: a younger one's
   * writer is left to finish). A marker added while this runs is never touched. True once the list has it.
   */
  reindexConversation(id: string): Promise<boolean> {
    return this.serial(K.conv(id), async () => {
      const markers = (await this.pendingRepairs()).filter((m) => m.id === id);
      const deletion = await this.deletionState(id);
      if (deletion === "pending") return this.keepDeletionRoute(id, markers);
      if (deletion === "done") { await this.settleDeleted(id, markers); await this.forgetDeleting(id); return false; }
      const stale = (m: RepairMarker) => this.now() - m.at >= REPAIR_GRACE_MS;
      const done: RepairMarker[] = [];
      for (const m of markers) {
        if (!m.attempt) {
          // An older version's marker: those writers cannot be fenced (plain writes), so it goes once stale or listed.
          if (stale(m) || isRecord(await this.rawRecord(id))) done.push(m);
          continue;
        }
        if (!stale(m)) {
          const v = await this.rawRecord(id);
          const w = v && typeof v === "object" ? (v as Fenced)[WRITE_ID] : undefined;
          if (typeof w === "string" && w.startsWith(`${m.attempt}:`)) done.push(m);
          continue;
        }
        await this.fenceAttempt(id, m.attempt);
        done.push(m);
      }
      const stored = bareRecord(await this.rawRecord(id));
      if (stored) {
        await this.updateIndex<ConversationSummary>(K.convIndex, (list) => this.upsertChat(list, convSummary(stored)));
        // A deletion that landed while this ran: its deleter may have cleaned up before the entry above was written.
        const late = await this.deletionState(id);
        if (late === "pending") return this.keepDeletionRoute(id, markers);
        if (late === "done") { await this.settleDeleted(id, markers); await this.forgetDeleting(id); return false; }
      }
      for (const m of done) await this.removeMarker(m);
      return !!stored;
    });
  }
  /**
   * A deletion not finished (`pending`): its deleter may be at work, or may have crashed part way, at any step. Only the
   * deleter's completion (`completeDeletion`) says it is done; the record being gone proves nothing (it may never have been
   * written, or a racing step may have removed it before the runs were). So the chat stays listed, from its record or
   * else from the summary its tombstone keeps, as the route back to finish it; only the markers' save attempts are fenced
   * (none of them may land a record now) and taken out. True while the chat is listed.
   */
  private async keepDeletionRoute(id: string, markers: RepairMarker[]): Promise<boolean> {
    for (const m of markers) if (m.attempt) await this.fenceAttempt(id, m.attempt);
    const stored = bareRecord(await this.rawRecord(id));
    const summary = stored ? convSummary(stored) : asTombstone(await this.kv.get<unknown>(tombstoneKey(id)))?.summary;
    if (summary) await this.updateIndex<ConversationSummary>(K.convIndex, (list) => (list.some((x) => x.id === id) ? list : this.upsertChat(list, summary)));
    for (const m of markers) if (m.attempt || this.now() - m.at >= REPAIR_GRACE_MS) await this.removeMarker(m);
    // Its deleter may have finished meanwhile (after taking the entry out): what was put back above goes again. One that
    // finishes after this read takes the entry out itself once it is done (`completeDeletion`).
    if ((await this.deletionState(id)) === "done") {
      await this.settleDeleted(id, []);
      await this.forgetDeleting(id);
      return false;
    }
    return !!summary;
  }

  /** Everything the chat's runs made (files, from the runs' ledgers), and the ids of those runs, before the chat is deleted. */
  async chatFiles(id: string): Promise<{ files: FileRecord[]; runIds: string[] }> {
    const { runIds, runs } = await this.ownedRuns(id, await this.keptConversation(id));
    const files: FileRecord[] = [];
    for (const run of runs) for (const f of run.files ?? []) files.push(f);
    return { files, runIds: [...runIds] };
  }

  /**
   * Add runs `add` to chat `id`'s deletion manifest, creating its tombstone (`pending`, with `summary` for the route back)
   * if there is none: one compare-and-swap, append-only, so concurrent deleters and late run saves only ever add ids and
   * none is lost however they interleave or crash. `touch` writes even when nothing is new (`rev`), so a completion that
   * read the tombstone before this fails its swap and looks again (`completeDeletion`). A finished deletion is returned
   * as it is (nothing can be added to it). Never written without compare-and-swap: a host that refuses it fails this
   * with `ConversationDeletionUnsupportedError` and nothing is written (a blind write could lose a concurrent append).
   */
  private async recordManifest(id: string, add: Iterable<string>, o: { summary?: ConversationSummary; touch?: boolean } = {}): Promise<Tombstone> {
    const key = tombstoneKey(id);
    const ids = [...add];
    for (let tries = 0; tries < 50; tries++) {
      const cur = await this.kv.get<unknown>(key);
      const t = asTombstone(cur);
      if (t && t.pending !== true) return t;
      const summary = t?.summary ?? o.summary;
      const next: Tombstone = {
        at: typeof t?.at === "number" ? t.at : this.now(),
        pending: true,
        runs: [...new Set([...(t?.runs ?? []), ...ids])],
        ...(summary ? { summary } : {}),
        ...(o.touch || t?.rev !== undefined ? { rev: (t?.rev ?? 0) + (o.touch ? 1 : 0) } : {}),
      };
      if (t && canon(t) === canon(next)) return t;
      const r = await this.tryCas(key, cur, next);
      if (r === undefined) throw new ConversationDeletionUnsupportedError();
      if (r) return next;
    }
    throw new Error("The chat's deletion changed too often to be recorded; nothing of it was removed.");
  }
  /**
   * The runs a chat owns, with their sub-agent runs: those its thread (any branch) lists and those the index files under
   * it. A run a fork copied from its source chat stays the source's: its record names the other chat, so deleting the
   * fork never deletes it (nor the files it made).
   */
  private async ownedRuns(id: string, c: Conversation | undefined): Promise<{ runIds: Set<string>; runs: Run[] }> {
    const roots = threadRunIds(c);
    // A bot's filed chats list runs its transcript no longer does; they are still its runs, and go with it.
    if (c?.bot) for (const p of await this.pastChatRecords(id)) for (const rid of threadRunIds(p)) roots.add(rid);
    // Runs of this chat that the transcript no longer lists (a crashed start, an older version) are in the index.
    for (const r of await this.rawRuns()) if (r.conversationId === id) roots.add(r.id);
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

  /**
   * Every run of chat `id` storage can name now: the ones it owns (its transcript's and the run index's, sub-agent runs
   * included, never a run a fork copied from another chat: `ownedRuns`) and its registry's.
   */
  private async scanRuns(id: string, c: Conversation | undefined): Promise<Set<string>> {
    const ids = new Set((await this.ownedRuns(id, c)).runIds);
    for (const rid of await this.registeredRuns(id)) ids.add(rid);
    return ids;
  }

  /** Chat `id`'s registered runs (`K.runRegistry`). */
  private async registeredRuns(id: string): Promise<string[]> {
    const v = await this.kv.get<unknown>(runRegistryKey(id));
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  }

  /**
   * Name run `rid` in chat `id`'s registry (once per instance), before any of its data is written. The caller reads the
   * chat's tombstone after this returns (`saveRun`): a registration that lands after a deletion re-read the registry
   * (`beginDeletion`) also lands after its tombstone, so that read refuses the save before any data is written.
   */
  private async registerRun(id: string, rid: string): Promise<void> {
    const mark = `${id}\n${rid}`;
    if (this.registered.has(mark)) return;
    await this.updateIndex<string>(runRegistryKey(id), (list) => (list.includes(rid) ? list : [...list, rid]));
    this.registered.add(mark);
  }

  /** Take runs `rids` (all of them when omitted) out of chat `id`'s registry; an empty registry goes. */
  private async unregisterRuns(id: string, rids?: Set<string>): Promise<void> {
    const key = runRegistryKey(id);
    for (let tries = 0; tries < 50; tries++) {
      const cur = await this.kv.get<unknown>(key);
      if (cur === undefined) return;
      const left = rids && Array.isArray(cur) ? cur.filter((x) => !rids.has(x as string)) : [];
      if (Array.isArray(cur) && left.length === cur.length) return;
      const r = await this.tryCas(key, cur, left.length ? left : undefined);
      if (r === undefined) { if (left.length) await this.kv.set(key, left); else await this.deleteKey(key); return; }
      if (r) return;
    }
    throw new Error("The chat's run registry changed too often to be cleared.");
  }

  /**
   * Swap run `rid`'s record for the permanent `RUN_TOMBSTONE` by compare-and-swap. A save in flight either landed before
   * (and is overwritten here) or reads a changed value and its own swap fails (`writeRun`): nothing lands after, even if
   * that writer crashes before its post-check.
   */
  private async fenceRun(rid: string): Promise<void> {
    const key = K.run(rid);
    for (let tries = 0; tries < 50; tries++) {
      const cur = await this.kv.get<unknown>(key);
      if (isRunTombstone(cur)) return;
      const r = await this.tryCas(key, cur, RUN_TOMBSTONE);
      if (r === undefined) throw new ConversationDeletionUnsupportedError();
      if (r) return;
    }
    throw new Error("A task record kept changing while the chat was being deleted. Delete it again to finish.");
  }

  /**
   * Prove, before any deletion state is written, that this host's compare-and-swap answers: a host adapter may define
   * `compareExchange` and still refuse the operation (`unsupportedAtomic`), and deletion must fail closed then with
   * nothing written. A swap that answers `false` (a racing probe) proves it as well as `true`.
   */
  private async proveCas(): Promise<void> {
    if (this.casProven) return;
    if (!this.kv.compareExchange) throw new ConversationDeletionUnsupportedError();
    const cur = await this.kv.get<unknown>(K.casProbe);
    const r = await this.tryCas(K.casProbe, cur, { at: this.now() });
    if (r === undefined) throw new ConversationDeletionUnsupportedError();
    this.casProven = true;
  }

  /** Write run `r` by compare-and-swap against what was read; a fenced (deleted) run is never written over. */
  private async writeRun(r: Run, owner: string | undefined): Promise<void> {
    const key = K.run(r.id);
    for (let tries = 0; tries < 50; tries++) {
      const cur = await this.kv.get<unknown>(key);
      if (isRunTombstone(cur)) throw new ConversationDeletedError(owner ?? r.conversationId);
      const held = cur && typeof cur === "object" ? (cur as Run).resume : undefined;
      if (held && (!r.resume || held.ownerId !== r.resume.ownerId || held.generation !== r.resume.generation)) {
        throw new Error("This run was taken over by another owner.");
      }
      const ok = await this.tryCas(key, cur, r);
      // No compare-and-swap: deletion is refused on such a host (`beginDeletion`), so no fence can exist to lose.
      if (ok === undefined) { await this.kv.set(key, r); return; }
      if (ok) return;
    }
    throw new Error("The task record changed too often to be saved.");
  }

  /**
   * Append `digest` to its catalog shard: the first page of its shard with room, by compare-and-swap (concurrent
   * appenders retry; none loses another's digest). Full pages never change again.
   */
  private async catalogTombstone(digest: string): Promise<void> {
    for (let page = 0, tries = 0; tries < 10_000; tries++) {
      const key = tombstoneCatalogKey(digest, page);
      const cur = await this.kv.get<unknown>(key);
      const list = Array.isArray(cur) ? cur.filter((d): d is string => typeof d === "string") : [];
      if (list.includes(digest)) return;
      if (list.length >= CATALOG_PAGE_MAX) { page++; continue; }
      const r = await this.tryCas(key, cur, [...list, digest]);
      if (r === undefined) throw new ConversationDeletionUnsupportedError();
      if (r) return;
    }
    throw new Error("The deleted-chat catalog changed too often to be updated.");
  }

  /** Full catalog pages, cached: they never change again. */
  private readonly fullPages = new Map<string, string[]>();

  /** Read several keys in one round trip where the host can (`getMany`), else all at once with `get`. Missing keys
   * read as `undefined`. Read failures throw. */
  private async readMany(keys: readonly string[]): Promise<unknown[]> {
    if (!keys.length) return [];
    if (this.kv.getMany) return (await this.kv.getMany(keys)).map((v) => v ?? undefined);
    return Promise.all(keys.map((k) => this.kv.get<unknown>(k)));
  }

  /** Every catalogued tombstone digest: the legacy single catalog and every page of every shard. Read failures throw.
   * Each round reads the next page of every shard still going in one batch, so a listing costs one round trip in the
   * usual case (no shard has a full page yet) instead of one per shard. */
  private async catalogDigests(): Promise<Set<string>> {
    const out = new Set<string>();
    const add = (list: readonly string[]) => { for (const d of list) out.add(d); };
    const shards = new Map<string, number>(Array.from({ length: CATALOG_SHARDS }, (_, s) => [s.toString(16), 0]));
    let legacy = true;
    while (shards.size || legacy) {
      const pending: [shard: string, page: number][] = [];
      for (const [shard, first] of shards) {
        // Cached full pages never change: skip past them to the first page that still has to be read.
        let page = first;
        for (;;) {
          const full = this.fullPages.get(K.tombstoneShard(shard, page));
          if (!full) break;
          add(full);
          page++;
        }
        pending.push([shard, page]);
      }
      const keys = [...(legacy ? [K.tombstones] : []), ...pending.map(([shard, page]) => K.tombstoneShard(shard, page))];
      const values = await this.readMany(keys);
      if (legacy) {
        const v = values.shift();
        if (Array.isArray(v)) for (const d of v) if (typeof d === "string") out.add(d);
        legacy = false;
      }
      for (const [i, [shard, page]] of pending.entries()) {
        const v = values[i];
        if (!Array.isArray(v)) { shards.delete(shard); continue; }
        const list = v.filter((d): d is string => typeof d === "string");
        add(list);
        if (list.length < CATALOG_PAGE_MAX) { shards.delete(shard); continue; }
        this.fullPages.set(K.tombstoneShard(shard, page), list);
        shards.set(shard, page + 1);
      }
    }
    return out;
  }

  /** Delete `key`; throws on a host that cannot delete (a deletion is never reported done with data left). */
  private async deleteKey(key: string): Promise<void> {
    if (!this.kv.delete) throw new Error("Storage cannot delete chat data; the chat was not fully deleted.");
    await this.kv.delete(key);
  }

  /**
   * `runs` closed over the sub-runs they started (each read before anything is removed), every one found recorded in the
   * manifest first (`recordManifest`) while the deletion is pending, so removing a parent never loses its children's ids.
   */
  private async closeManifest(id: string, runs: Set<string>, pending: boolean): Promise<Set<string>> {
    const seen = new Set<string>();
    for (;;) {
      const found: string[] = [];
      for (const rid of runs) {
        if (seen.has(rid)) continue;
        seen.add(rid);
        for (const st of (await this.getRun(rid))?.steps ?? []) if (st.subRunId && !runs.has(st.subRunId)) found.push(st.subRunId);
      }
      if (!found.length) return runs;
      if (pending) await this.recordManifest(id, found);
      for (const f of found) runs.add(f);
    }
  }

  /**
   * Begin (or resume) chat `id`'s deletion before anything of it is removed: its tombstone, holding the durable manifest of
   * every run to remove (sub-runs included) and its list summary, then the chat in the deletions under way (`K.deleting`),
   * so whichever step a deleter crashes at, or races another deleter at, the run ids and the route back survive. Returns
   * the runs to remove (for a deletion already done, the ones storage still names: stragglers of racing saves).
   */
  private async beginDeletion(id: string, c: Conversation | undefined): Promise<Set<string>> {
    // Fail closed before anything is written: without compare-and-swap the manifest, registry and catalog updates can
    // lose ids to a concurrent writer, and run records cannot be fenced (`RUN_TOMBSTONE`), so safety cannot be proven.
    await this.proveCas();
    const scanned = await this.scanRuns(id, c);
    let t = await this.recordManifest(id, scanned, { ...(c ? { summary: convSummary(c) } : {}) });
    if (t.pending === true) {
      // Read again now that the tombstone is there: a run registered before it was written is named here, and one
      // registered after it reads the tombstone before writing anything (`saveRun`). Nothing escapes both.
      const late = [...(await this.scanRuns(id, undefined))].filter((rid) => !scanned.has(rid) && !t.runs?.includes(rid));
      if (late.length) t = await this.recordManifest(id, late);
    }
    await this.catalogTombstone(tombstoneDigest(id));
    const pending = t.pending === true;
    const runs = await this.closeManifest(id, new Set(pending ? t.runs ?? [] : scanned), pending);
    if (pending) await this.updateIndex<{ id: string; at: number }>(K.deleting, (list) => (list.some((x) => x.id === id) ? list : [...list, { id, at: this.now() }]));
    return runs;
  }

  /** What the runs `runs` and the chat's checkpoints keep (snapshots, images, helpers' reports, task graphs) goes, before the run records that name it do. */
  private async deleteRunRefs(c: Pick<Conversation, "checkpoints"> | undefined, runs: Set<string>): Promise<void> {
    const recs: Run[] = [];
    for (const rid of runs) { const r = await this.getRun(rid); if (r) recs.push(r); }
    await deleteRefs(this.kv, [...recs.flatMap(runRefs), ...recs.flatMap(graphRefs), ...checkpointRefs(c?.checkpoints)]);
  }

  /** The runs `runs` go (traces, stop and pause flags), and only then the run index entries of them and of chat `id`. */
  private async removeRuns(id: string, runs: Set<string>): Promise<void> {
    // Newest found first: sub-runs before the runs that started them, so even a reader without the manifest (an older
    // version) can still find what is left from a parent.
    for (const rid of [...runs].reverse()) {
      await this.fenceRun(rid);
      await this.deleteKey(K.stop(rid));
      await this.deleteKey(K.ctl(rid));
      await this.deleteKey(K.tune(rid));
      await this.deleteKey(K.moments(rid));
      await dropPictures(this.kv, rid);
    }
    if ((await this.rawRuns()).some((r) => r.conversationId === id || runs.has(r.id))) {
      await this.updateIndex<RunSummary>(K.runIndex, (list) => list.filter((r) => r.conversationId !== id && !runs.has(r.id)));
    }
    // The runs no longer count toward a skill offer. A task the person said "Not now" to stays dismissed.
    // Advisory data: a failure here must never keep a deletion pending. A run id left behind is harmless (the draft skips missing runs).
    await updateKv<HintStore>(this.kv, K.skillHints, (cur) => scrubRuns(cur, runs)).catch(() => undefined);
    await this.removeRunHealth(runs, `bot:${id}`);
  }

  /**
   * Deletes what one finished run's steps read, wrote and sent, its helpers' too, and what the automatic checks noted about
   * it. The run stays in its chat with its answer, its time and its cost; the copies that undo its changes belong to the
   * chat's checkpoints and stay as well. Answers with the run as it is now, or nothing when it is gone or still going.
   */
  async clearRunRecord(id: string, now = Date.now()): Promise<Run | undefined> {
    const seen = new Set<string>();
    const clear = async (rid: string): Promise<Run | undefined> => {
      if (seen.has(rid)) return undefined;
      seen.add(rid);
      const run = await this.getRun(rid);
      if (!run || !TERMINAL.has(run.status)) return undefined;
      // The parts go before the record that names them: cut off halfway, the record still leads to what is left.
      for (const child of childRunIds(run)) await clear(child);
      await deleteRefs(this.kv, runRefs(run));
      await this.deleteKey(K.moments(rid));
      await dropPictures(this.kv, rid);
      const last = run.segments.map((g) => g.type).lastIndexOf("step");
      const answer = run.segments.slice(last + 1).filter((g) => g.type === "text");
      const { todo: _t, plan: _p, review: _r, attempts: _a, changeSet: _c, consumedContext: _x, bgTasks: _b, childJobs: _j, deliveries: _d, ranWith: _w, guard, ...rest } = run;
      const next: Run = { ...rest, steps: [], segments: answer.length ? answer : run.segments.filter((g) => g.type === "text").slice(-1), cleared: now, ...(guard ? { guard: { ...guard, reasons: [] } } : {}) };
      await this.saveRun(next);
      if (withoutRun(await this.kv.get<unknown>(HOOK_LOG_KEY), rid)) await updateKv<unknown>(this.kv, HOOK_LOG_KEY, (log) => withoutRun(log, rid));
      return next;
    };
    return clear(id);
  }

  /**
   * Run health keeps nothing of a deleted chat (every caller of `removeRuns` is a deletion): the runs' stamps, their ring
   * rows, the Issues and alert state of the chat when it is a bot (`subject`), and the runs' ids in other Issues (the `chats` ones). With no
   * `subject` (a filed chat of a bot that lives on) the bot's own Issues stay, and only the deleted runs' ids leave them.
   * Last, and never fails the deletion: a malformed ring or book counts as empty, and storage that refuses the swaps keeps
   * its ring and book (a row ages out; the stamps, the records that count, go anyway).
   */
  private async removeRunHealth(runs: Set<string>, subject?: string): Promise<void> {
    for (const rid of runs) {
      try { await this.kv.delete?.(runStampKey(rid)); } catch { /* the 30-day sweep takes it */ }
    }
    if (subject?.startsWith("bot:")) {
      try { await this.kv.delete?.(alertBotKey(subject.slice(4))); } catch { /* a bot's alert state is a few numbers: left behind, never read again */ }
    }
    try {
      await updateKvAtomic<Ring>(this.kv, RING_KEY, (cur) => {
        const ring = ringOf(cur);
        return ring.rows.some((r) => runs.has(r.runId)) ? ringWithoutRuns(ring, runs) : undefined;
      });
    } catch { /* left to age out */ }
    try {
      await updateKvAtomic<IssueBook>(this.kv, ISSUES_KEY, (cur) => {
        const book = bookOf(cur);
        return book.issues.some((i) => i.subject === subject || i.runIds.some((r) => runs.has(r))) ? bookWithoutRuns(book, runs, subject) : undefined;
      });
    } catch { /* left to age out */ }
  }

  private async removeQueued(id: string): Promise<void> {
    await this.serial(K.queued, async () => {
      const q = await this.kv.get<{ conversationId?: string }[]>(K.queued);
      if (Array.isArray(q) && q.some((x) => x.conversationId === id)) await this.kv.set(K.queued, q.filter((x) => x.conversationId !== id));
    });
  }

  /**
   * The deleter's very last step, the only one that ends `pending`: every run of the manifest (including ones a late save
   * appended, `refuseRunOfDeleted`) is confirmed gone, with its run index entry, and the tombstone is swapped to `{at}`
   * against exactly the value those checks read (an append meanwhile fails the swap, and it looks again). Then the chat
   * leaves the list (again: a repair may have put its route back meanwhile) and the deletions under way.
   */
  private async completeDeletion(id: string): Promise<void> {
    const key = tombstoneKey(id);
    let done = false;
    let purges = 0;
    for (let tries = 0; tries < 50 && !done; tries++) {
      const cur = await this.kv.get<unknown>(key);
      const t = asTombstone(cur);
      if (!t || t.pending !== true) { done = true; break; }
      const runs = new Set(t.runs ?? []);
      const left: string[] = [];
      for (const rid of runs) {
        // A run is gone once its record is the permanent run tombstone (a missing record is not proof: a save in flight
        // could still land it untracked) and its flags are gone.
        if (!isRunTombstone(await this.kv.get<unknown>(K.run(rid)))) { left.push(rid); continue; }
        for (const k of [K.stop(rid), K.ctl(rid), K.tune(rid), K.moments(rid), K.pictures(rid)]) if ((await this.kv.get<unknown>(k)) !== undefined) { left.push(rid); break; }
      }
      const index = await this.rawRuns();
      const registry = await this.registeredRuns(id);
      // Runs indexed or registered for the chat that the manifest does not have yet (saved after it was written): recorded
      // first.
      const strays = [...index.filter((r) => r.conversationId === id).map((r) => r.id), ...registry].filter((rid) => !runs.has(rid));
      if (strays.length) { await this.recordManifest(id, strays); continue; }
      if (left.length || index.some((r) => runs.has(r.id))) {
        if (++purges > 5) throw new Error("Some of the chat's task records could not be removed. Delete it again to finish.");
        await this.removeRuns(id, await this.closeManifest(id, runs, true));
        continue;
      }
      // Every run is gone: the registry goes, and then everything else kept for the chat is confirmed gone too, read back
      // (a host without compare-and-swap, or an older version writing meanwhile, may have left or put back some of it).
      if ((await this.kv.get<unknown>(runRegistryKey(id))) !== undefined) { await this.unregisterRuns(id); continue; }
      const leftovers = await this.leftoversOf(id);
      if (leftovers.length) {
        if (++purges > 5) throw new Error("Some of the chat's data could not be removed. Delete it again to finish.");
        await this.dropChatKeys(id);
        await this.settleMarkersOf(id);
        continue;
      }
      const finished: Tombstone = { at: typeof t.at === "number" ? t.at : this.now() };
      const r = await this.tryCas(key, cur, finished);
      if (r === undefined) { await this.kv.set(key, finished); done = true; }
      else done = r;
    }
    if (!done) throw new Error("The chat's runs kept changing while it was being deleted. Delete it again to finish.");
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
    await this.forgetDeleting(id);
    try { await this.o.onDeleted?.(id); } catch { /* the chat is gone whatever another app answers */ }
  }

  /**
   * What is still kept for chat `id` besides its runs: its record (a content-free fence stub is not data), its other keys
   * (a bot's deletion claim stays: older versions honor it), and its repair markers. Read back, never assumed.
   */
  private async leftoversOf(id: string): Promise<string[]> {
    const out: string[] = [];
    if (isRecord(await this.rawRecord(id))) out.push(K.conv(id));
    for (const k of convKeys(id)) {
      if (k === K.conv(id)) continue;
      const v = await this.kv.get<unknown>(k);
      if (v !== undefined && !(k === K.outbox(id) && isDeletionClaim(v))) out.push(k);
    }
    if ((await this.pendingRepairs()).some((m) => m.id === id)) out.push(K.unindexed);
    return out;
  }

  /** What a bot's waiting firings were asked goes, while their list still names them; then, where keys can be listed, what no list names. */
  private async dropWaitingFirings(id: string): Promise<void> {
    const rows = await this.kv.get<unknown>(K.botSchedQueue(id));
    const [firing] = K.botSchedEach(id);
    for (const r of Array.isArray(rows) ? rows : []) if (typeof r?.id === "string") await this.deleteKey(`${firing}${r.id}`.slice(0, 400));
    for (const prefix of K.botSchedEach(id)) {
      try { for (const k of (await this.kv.list?.(prefix)) ?? []) await this.deleteKey(k); } catch { return; }
    }
  }

  /** Chat `id`'s keys other than its record go; its outbox stays only while it holds a bot's deletion claim. */
  private async dropChatKeys(id: string): Promise<void> {
    // A bot's filed chats first, while their list still names them: the list is one of `convKeys` and goes below.
    await this.dropPastChats(id);
    await this.dropWaitingFirings(id);
    for (const k of convKeys(id)) {
      if (k === K.conv(id)) continue;
      if (k === K.outbox(id) && isDeletionClaim(await this.kv.get<unknown>(k))) continue;
      await this.deleteKey(k);
    }
    // What the automatic checks did in this chat goes with it; the rest of their log stays.
    if (withoutChat(await this.kv.get<unknown>(HOOK_LOG_KEY), id)) await updateKv<unknown>(this.kv, HOOK_LOG_KEY, (log) => withoutChat(log, id));
  }

  /** Chat `id` leaves the deletions under way (its deletion is done). */
  private async forgetDeleting(id: string): Promise<void> {
    const list = await this.kv.get<{ id?: unknown }[]>(K.deleting);
    if (Array.isArray(list) && list.some((x) => x?.id === id)) await this.updateIndex<{ id: string }>(K.deleting, (l) => l.filter((x) => x.id !== id));
  }

  /**
   * Run `r` of chat `owner` (its root chat for a sub-agent run), when that chat's deletion began: while it is pending the
   * run joins the manifest (always touching it, so a completion racing this save looks again and removes it); once it is
   * done the run came too late for the manifest and goes now, with its index and registry entries. Either way the save
   * fails (`ConversationDeletedError`): a run never goes on for a deleted chat. Fails closed: a tombstone that cannot be
   * read, or a manifest or removal that fails, fails the save with that error, never as if no deletion were there.
   */
  private async refuseRunOfDeleted(r: Run, owner: string): Promise<void> {
    const t = asTombstone(await this.kv.get<unknown>(tombstoneKey(owner)));
    if (!t) return;
    const after = t.pending === true ? await this.recordManifest(owner, [r.id], { touch: true }) : t;
    if (after.pending !== true) {
      await this.removeRuns(owner, new Set([r.id]));
      await this.unregisterRuns(owner, new Set([r.id]));
    }
    throw new ConversationDeletedError(owner);
  }

  /**
   * Delete a chat and everything kept for it (DC3): the transcript, every run (the traces, with sub-agent runs and their
   * stop and pause flags), the run index entries that carry its usage, its unsent draft, and its queued starts. Other
   * chats are untouched, and so are files the agent made in the person's folders.
   *
   * The tombstone with the run manifest goes first (`beginDeletion`): every save and repair checks it after its own
   * writes, so none of them can bring the chat back however they interleave with this, in any view or instance. Then its
   * queued starts and keys; the run records, and only after them their index entries; `beforeUnlist` (what the caller
   * keeps elsewhere for the chat, such as unsent messages in every view); the record and list entry; and last the
   * completion. A failure or crash at any step leaves the deletion pending and listed, and calling this again finishes it.
   */
  async deleteConversation(id: string, o: { beforeUnlist?: () => Promise<void> } = {}): Promise<void> {
    // Before anything is written: a host that cannot delete would report a chat gone that storage still keeps.
    if (!this.kv.delete) throw new Error("Storage cannot delete chat data; the chat was not deleted.");
    const c = await this.keptConversation(id);
    if (c?.bot) return this.deleteBotConversation(id, c, o);
    const runs = await this.beginDeletion(id, c);
    await this.removeQueued(id);
    await this.dropChatKeys(id);
    await this.deleteRunRefs(c, runs);
    await this.removeRuns(id, runs);
    await o.beforeUnlist?.();
    await this.settleMarkersOf(id);
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
    await this.completeDeletion(id);
  }

  /**
   * The deleter's step for the record: it goes (fence-aware, `deleteRecord`) and every repair marker of the chat is fenced
   * and then taken out (`settleDeleted`), never just removed: a save in flight could otherwise land its record after it
   * untracked. A failure fails the deletion (it stays pending and listed; the markers stay durable, and a retry or the next
   * list read settles them the same way): a marker whose attempt may still land is never left behind a completed deletion.
   */
  private async settleMarkersOf(id: string): Promise<void> {
    await this.deleteRecord(id);
    const markers = (await this.pendingRepairs()).filter((m) => m.id === id);
    await this.settleDeleted(id, markers);
  }

  /** A bot's deletion: as a chat's, except that its outbox (the deletion claim, `withBotDeletion`) stays to the end. */
  private async deleteBotConversation(id: string, c: Conversation, o: { beforeUnlist?: () => Promise<void> }): Promise<void> {
    // First, and fenced for good: its failed runs go with it (nothing is left to retry them on), and every dead letter
    // write for it from now on, however delayed (a rate-limit hold, a run's follow-up), is refused by the same swap.
    await fenceDeletedBotDeadLetters(this.kv, id, Date.now());
    const runs = await this.beginDeletion(id, c);
    await this.removeQueued(id);
    await this.dropChatKeys(id);
    await clearBotRunLedger(this.kv, id);
    await this.deleteRunRefs(c, runs);
    await this.removeRuns(id, runs);
    await this.finishBotDeletion(id, o);
  }

  /**
   * A bot's deletion past its data (also the retry of one whose record is already gone): the manifest's runs are confirmed
   * gone, `beforeUnlist` runs (unsent messages kept for the bot in every view), and only then do the record and list entry
   * go and the deletion completes. A failure or crash before that leaves the deletion pending and listed: its route back.
   */
  async finishBotDeletion(id: string, o: { beforeUnlist?: () => Promise<void> } = {}): Promise<void> {
    if (!this.kv.delete) throw new Error("Storage cannot delete bot data.");
    await this.removeRuns(id, await this.beginDeletion(id, await this.keptConversation(id)));
    await this.dropChatKeys(id);
    await o.beforeUnlist?.();
    await this.settleMarkersOf(id);
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
    await this.completeDeletion(id);
  }

  // ---------------------------------------------------------------- a bot's past chats ("Start fresh")

  /** Bot `id`'s filed chats, newest first. */
  async listBotPastChats(id: string): Promise<BotPastChatSummary[]> {
    const v = await this.kv.get<unknown>(K.botPast(id));
    return Array.isArray(v) ? v.filter((p): p is BotPastChatSummary => !!p && typeof p === "object" && typeof (p as { id?: unknown }).id === "string") : [];
  }

  /** One filed chat in full; undefined when it is not kept. */
  async getBotPastChat(id: string, pastId: string): Promise<BotPastChat | undefined> {
    const v = await this.kv.get<BotPastChat>(K.botPastChat(id, pastId));
    return v && typeof v === "object" && Array.isArray(v.items) ? v : undefined;
  }

  /** Every filed chat of bot `id` that can be read. */
  private async pastChatRecords(id: string): Promise<BotPastChat[]> {
    const out: BotPastChat[] = [];
    for (const p of await this.listBotPastChats(id)) { const rec = await this.getBotPastChat(id, p.id); if (rec) out.push(rec); }
    return out;
  }

  /** Why bot `c` cannot be started fresh now; undefined when it can. */
  private async freshRefusal(c: Conversation, o: { claimed?: boolean } = {}): Promise<StartFreshRefusal | undefined> {
    if (!c.bot) return "not_a_bot";
    const outbox = await this.kv.get<unknown>(K.outbox(c.id));
    if (isDeletionClaim(outbox)) return "deleting";
    if (!c.items.length && !c.branches?.some((b) => b.items.length)) return "empty";
    // By the run's status, not by `executionOwner`: a finished run leaves its owner on the record.
    if (c.lastStatus && !TERMINAL.has(c.lastStatus)) return "running";
    // A turn in any window holds the bot's claim; so does an interrupted one, until a person has looked at it.
    if (!o.claimed && (await this.kv.get<unknown>(K.lock(c.id))) !== undefined) return "running";
    if ((Array.isArray(outbox) && outbox.length) || (await this.kv.get<unknown>(K.failedSend(c.id))) !== undefined) return "unsent";
    // Each window republishes its waiting runs; an entry past the window has none behind it (it closed while waiting).
    const queued = await this.kv.get<{ conversationId?: string; at?: number }[]>(K.queued);
    const now = this.now();
    if (Array.isArray(queued) && queued.some((q) => q?.conversationId === c.id && typeof q.at === "number" && now - q.at < QUEUED_FRESH_MS)) return "queued";
    const kept = await this.listBotPastChats(c.id);
    if (kept.length >= BOT_PAST_MAX && !kept.some((p) => p.id === pastChatOf(c, 0).id)) return "full";
    return undefined;
  }

  /**
   * Start bot `id` fresh: its transcript is filed as a past chat and its chat is emptied, so it opens with the greeting
   * and starters again. Everything else of the bot stays as it is: its id, settings, identity, triggers, schedules,
   * health, mail, and every key stored beside it (memory, state, picture, saved versions, the unsent draft).
   *
   * Refused, with nothing changed, while a run is going, waiting or interrupted, while messages are saved to send or
   * work is queued for it, and once it keeps `BOT_PAST_MAX` past chats (`StartFreshRefusal`). Nothing is stopped or
   * dropped to make room for a fresh start.
   *
   * The filed chat holds the thread, the branches' items and the checkpoints (whose file copies become its own), in a
   * key of its own: it adds nothing to the bot's record, its list summary or its context. Its runs stay the bot's runs.
   * The list entry is written first, then the chat, then the emptied record, all under the bot's claim: a stop at any
   * point leaves the transcript in the chat, and starting fresh again files it under the same id.
   */
  async startBotFresh(id: string): Promise<StartFreshResult> {
    const seen = await this.keptConversation(id);
    if (!seen) return { ok: false, reason: "not_found" };
    const early = await this.freshRefusal(seen);
    if (early) return { ok: false, reason: early };
    return this.withBotLock(id, async (): Promise<StartFreshResult> => {
      const c = await this.keptConversation(id);
      if (!c) return { ok: false, reason: "not_found" };
      const why = await this.freshRefusal(c, { claimed: true });
      if (why) return { ok: false, reason: why };
      const past = pastChatOf(c, this.now());
      const summary = pastSummary(past);
      await this.updateIndex<BotPastChatSummary>(K.botPast(id), (list) => [summary, ...list.filter((p) => p.id !== summary.id)]);
      await this.kv.set(K.botPastChat(id, past.id), past);
      const conversation = await this.modifyConversation(id, (cur) => {
        cur.items = [];
        cur.history = [];
        for (const k of FRESH_CLEARS) delete cur[k];
        cur.updatedAt = this.now();
        cur.freshAt = cur.updatedAt;
      });
      if (!conversation) throw new Error("The bot was removed while its chat was being filed.");
      return { ok: true, past: summary, conversation };
    }, true);
  }

  /**
   * Delete one filed chat of bot `id`: the file copies its checkpoints and runs keep, its runs (sub-agent runs with
   * them; never one the live chat lists, nor one that is another chat's), their run list entries, the chat itself, and
   * last its list entry, so a deletion that stops part way stays listed and deleting it again finishes it. False when
   * there is no such chat.
   */
  async deleteBotPastChat(id: string, pastId: string): Promise<boolean> {
    // One deletion of this chat at a time in this view. A queue of its own: `updateIndex` queues on the list's key.
    return this.serial(`${K.botPastChat(id, pastId)}#delete`, async () => {
      const rec = await this.getBotPastChat(id, pastId);
      if (!rec && !(await this.listBotPastChats(id)).some((p) => p.id === pastId)) return false;
      if (rec) {
        const live = threadRunIds(await this.keptConversation(id));
        const runs = new Set<string>();
        const visit = async (rid: string, root: boolean): Promise<void> => {
          if (runs.has(rid) || live.has(rid)) return;
          const run = await this.getRun(rid);
          if (root && ownedElsewhere(run, id)) return;
          runs.add(rid);
          for (const sub of childRunIds(run)) await visit(sub, false);
        };
        for (const rid of threadRunIds(rec)) await visit(rid, true);
        await this.deleteRunRefs(rec, runs);
        for (const rid of [...runs].reverse()) {
          await this.fenceRun(rid);
          await this.deleteKey(K.stop(rid));
          await this.deleteKey(K.ctl(rid));
          await this.deleteKey(K.tune(rid));
          await this.deleteKey(K.moments(rid));
          await dropPictures(this.kv, rid);
        }
        if ((await this.rawRuns()).some((r) => runs.has(r.id))) await this.updateIndex<RunSummary>(K.runIndex, (list) => list.filter((r) => !runs.has(r.id)));
        await this.unregisterRuns(id, runs);
        await this.removeRunHealth(runs);
        await this.deleteKey(K.botPastChat(id, pastId));
      }
      await this.updateIndex<BotPastChatSummary>(K.botPast(id), (list) => list.filter((p) => p.id !== pastId));
      return true;
    });
  }

  /** Every filed chat of `id` goes, with the file copies its checkpoints keep (its runs are in the deletion's manifest). */
  private async dropPastChats(id: string): Promise<void> {
    for (const p of await this.listBotPastChats(id)) {
      const rec = await this.getBotPastChat(id, p.id);
      if (rec) await deleteRefs(this.kv, checkpointRefs(rec.checkpoints));
      await this.deleteKey(K.botPastChat(id, p.id));
    }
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
    const v = globalThis.crypto.randomUUID();
    // Fast 2-RPC atomic path when the host supports getMany + compareExchangeMany and the chat is already listed.
    if (this.kv.getMany && this.kv.compareExchangeMany) {
      const tKey = tombstoneKey(id);
      const batch = await this.kv.getMany([K.convIndex, key, tKey]).catch(() => undefined);
      if (batch) {
        const [indexRaw, observed, tomb] = batch;
        if (tomb !== undefined && tomb !== null) return undefined;
        const stored = isRecord(observed) ? bareRecord(observed) : undefined;
        if (!stored) return undefined;
        const index = indexRaw as ConversationSummary[] | undefined;
        const prevIdx = Array.isArray(index) ? index.findIndex((x) => x.id === id) : -1;
        if (Array.isArray(index) && prevIdx >= 0) {
          const clone = deepCopy(stored) as Conversation;
          const next = edit(clone);
          if (next === false) return stored;
          const fences = fencesOf(observed);
          const value = { ...stamped(next, observed, v), ...(fences.length ? { [FENCE]: fences } : {}) };
          const nextSummary = convSummary(next);
          const nextIndex = await this.upsertChat(index, nextSummary);
          const indexChanged = nextIndex.length !== index.length
            || nextIndex[prevIdx]?.id !== id
            || JSON.stringify(index[prevIdx]) !== JSON.stringify(nextSummary);
          const ops: { key: string; expected: unknown; value: unknown }[] = [
            { key: tKey, expected: undefined, value: undefined },
            { key, expected: observed, value },
          ];
          if (indexChanged) ops.push({ key: K.convIndex, expected: index, value: nextIndex });
          try {
            if (await this.kv.compareExchangeMany(ops)) return withoutTokens(next);
          } catch (e) {
            if (!unsupportedAtomic(e)) throw e;
          }
        }
      }
    }
    // Marked before its first swap, like every save (`IndexMark`); a change that ends up writing nothing clears its mark.
    let mark: IndexMark | undefined;
    const unmark = async () => { if (mark) await this.clearIndexMarks([mark]).catch(() => undefined); };
    for (let tries = 0; tries < 100; tries++) {
      const observed = await this.rawRecord(id);
      // A fence stub (see `FENCE`) is no chat, and a deleted chat is never changed.
      const stored = isRecord(observed) ? bareRecord(observed) : undefined;
      if (!stored || (await this.isDeleted(id))) {
        await unmark();
        return undefined;
      }
      const clone = deepCopy(stored) as Conversation;
      const next = edit(clone);
      if (next === false) {
        await unmark();
        return stored;
      }
      mark ??= await this.markIndexPending(id, v);
      // The save fences of the record are carried forward, so a change never lets a fenced save attempt back in.
      const fences = fencesOf(observed);
      const value = { ...stamped(next, observed, v), ...(fences.length ? { [FENCE]: fences } : {}) };
      if (!await this.swap(key, observed, value)) continue;
      await this.indexAfterCommit(id, mark);
      // A deletion that landed meanwhile takes what this change put back.
      const deletion = await this.deletionState(id).catch(() => "none" as const);
      if (deletion !== "none") {
        await (deletion === "pending" ? this.keepDeletionRoute(id, []) : this.settleDeleted(id, [])).catch(() => undefined);
        return undefined;
      }
      return withoutTokens(next);
    }
    await unmark();
    throw new Error(`Could not update ${key} after concurrent changes.`);
  }

  /** Keep a chat's list fields (pin, archive, name, project, seen) in step with its stored object. */
  async updateConversation(id: string, patch: Partial<Pick<Conversation, "pinned" | "archived" | "title" | "titleSet" | "project" | "projectId" | "projectWorkspace" | "memoryOff" | "canvas" | "planFirst" | "seenAt" | "worktree" | "quietChecks" | BotField>>): Promise<Conversation | undefined> {
    return this.serial(K.conv(id), () => this.casConversation(id, (c) => {
      const next: Conversation = { ...c, ...patch };
      if (patch.pinned === false) delete next.pinned;
      if (patch.archived === false) delete next.archived;
      if (patch.project === "") {
        delete next.project;
        delete next.projectId;
        delete next.projectWorkspace;
      }
      if (next.projectId !== c.projectId || next.projectWorkspace !== c.projectWorkspace || next.worktree?.path !== c.worktree?.path) delete next.projectContext;
      if (patch.memoryOff === false) delete next.memoryOff;
      if ("worktree" in patch && !patch.worktree) delete next.worktree;
      if ("botModel" in patch && !patch.botModel) delete next.botModel;
      if ("botTriageModel" in patch && !patch.botTriageModel) delete next.botTriageModel;
      if ("botScheduleHint" in patch && !patch.botScheduleHint) delete next.botScheduleHint;
      if ("botAllowedActions" in patch && !patch.botAllowedActions?.length) delete next.botAllowedActions;
      if ("botMailAllow" in patch && !patch.botMailAllow?.length) delete next.botMailAllow;
      if ("botWorkRules" in patch && !patch.botWorkRules) delete next.botWorkRules;
      // `0` is a real value for the numeric limits (no limit); only an explicit `undefined` clears one of these.
      for (const k of BOT_CLEARABLE_FIELDS) if (k in patch && patch[k] === undefined) delete next[k];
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
    await this.keepForChat(convId, K.draft(convId), text.slice(0, MAX_DRAFT_CHARS));
  }

  /** The saved copy of a message of this chat that did not go through. */
  async setFailedSend(convId: string, message: unknown): Promise<void> {
    await this.keepForChat(convId, K.failedSend(convId), message);
  }

  /**
   * Keep `value` beside chat `convId`. A window still open on a chat deleted in another one goes on typing in it: what it saves
   * would outlast the chat with nothing left to delete it by. The chat's tombstone is read after the write, so whichever of the
   * two came first, the value goes.
   */
  private async keepForChat(convId: string, key: string, value: unknown): Promise<void> {
    await this.kv.set(key, value);
    if (await this.isDeleted(convId)) await this.kv.delete?.(key);
  }

  /** Several chats with the runs in them, for a search that shows the messages themselves. One that is gone is left out. */
  async chatsWithRuns(ids: readonly string[]): Promise<Map<string, { conv: Conversation; runs: Map<string, Run> }>> {
    const convs = (await this.readMany(ids.map((id) => K.conv(id)))).map((v) => bareRecord(v));
    const runs = await this.getRuns(convs.flatMap((c) => (c?.items ?? []).flatMap((i) => (i.kind === "run" ? [i.runId] : []))));
    return new Map(convs.flatMap((conv, i) => (conv ? [[ids[i]!, { conv, runs }] as const] : [])));
  }
  /** The chats the index names for these words; undefined when it can't say. */
  async chatsHolding(words: readonly string[]): Promise<Set<string> | undefined> {
    const prefix = K.conv(""), keys = await this.o.candidateKeys?.(words);
    return keys && new Set(keys.map((k) => k.slice(prefix.length)));
  }

  /** Chats whose title or messages contain every word of `query` (newest first), with a short excerpt. */
  async searchConversations(query: string, limit = 30, conversationIds?: readonly string[]): Promise<{ id: string; title: string; excerpt?: string }[]> {
    return (await this.fullTextSearch(query, { limit, conversationIds })).map((h) => ({ id: h.id, title: h.title, excerpt: h.preview }));
  }

  /**
   * Full-text search for other apps (`agent.conversations.search.v1`): chats where every word of `query` appears in the
   * title or anywhere in the messages (what the person typed and the model's text replies), ignoring case. Chats whose
   * title holds every word come first, then the rest, each newest first. A hit's `preview` holds the words its title
   * lacks, so a caller that filters on `title + summary + preview` (the shell's palette) keeps every hit.
   *
   * `candidateKeys` is an optional index lookup: given the query's words it answers with the `conv:` keys of every chat
   * whose record could hold them. An unusable answer starts a scan, which can check again once if the scan runs long.
   * Every kept record is still checked, so order, scope and excerpts are preserved. The first lookup can fail the
   * search. If the retry fails, the scan continues.
   *
   * `since` and `until` (milliseconds, both inclusive) keep only chats last updated inside that window. With a window and
   * no words, every chat in it is a hit (newest first, the preview its opening message), so "what did we talk about last
   * Tuesday" needs no keyword.
   */
  async fullTextSearch(query: string, o: { limit?: number; includeBots?: boolean; conversationIds?: readonly string[]; candidateKeys?: CandidateKeys; since?: number; until?: number } = {}): Promise<ConversationSearchHit[]> {
    const words = searchWords(query);
    const since = typeof o.since === "number" && Number.isFinite(o.since) ? o.since : undefined;
    const until = typeof o.until === "number" && Number.isFinite(o.until) ? o.until : undefined;
    if (!words.length && since === undefined && until === undefined) return [];
    const limit = typeof o.limit === "number" && Number.isFinite(o.limit) ? Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.floor(o.limit))) : DEFAULT_SEARCH_LIMIT;
    const list = (await this.listConversations()).filter((s) => (o.includeBots !== false || !s.bot) && (!o.conversationIds || o.conversationIds.includes(s.id))
      && (since === undefined || s.updatedAt >= since) && (until === undefined || s.updatedAt <= until)).sort((a, b) => b.updatedAt - a.updatedAt);
    const inTitle = (s: ConversationSummary, w: string) => (s.title ?? "").toLowerCase().includes(w);
    const titled = list.filter((s) => words.every((w) => inTitle(s, w)));
    const hits: ConversationSearchHit[] = [];
    const titledIds = new Set(titled.map((s) => s.id));
    let rest = list.filter((s) => !titledIds.has(s.id));
    // Ask the index only when it can save reads: title hits alone do not fill the limit (each is a hit without its
    // record), and more chats are left than a few batches of eight would cover. The index is asked about one of the
    // words, and that word may sit in a chat's title rather than its record, so a chat with any word in its title stays.
    const candidateKeys = o.candidateKeys ?? this.o.candidateKeys;
    const narrow = (rows: ConversationSummary[], keys: readonly string[]) => {
      const indexed = new Set(keys);
      return rows.filter((s) => indexed.has(K.conv(s.id)) || words.some((w) => inTitle(s, w)));
    };
    let retryAt = 0;
    if (candidateKeys && titled.length < limit && rest.length > SEARCH_INDEX_MIN_CANDIDATES) {
      const keys = await candidateKeys(words);
      if (keys) rest = narrow(rest, keys);
      else retryAt = Date.now() + SEARCH_INDEX_RETRY_MS;
    }
    let candidates = [...titled, ...rest];
    for (let offset = 0; offset < candidates.length && hits.length < limit;) {
      // Bound relay round trips without reading more candidates than could still fit in the result: one `getMany` per
      // batch where the host has it, else that batch's `get`s at once. A fence-only stub or missing key reads as no record.
      const batch = candidates.slice(offset, offset + Math.min(8, limit - hits.length));
      const conversations = (await this.readMany(batch.map((s) => K.conv(s.id)))).map((v) => bareRecord(v));
      for (const [i, s] of batch.entries()) {
        const c = conversations[i];
        const missing = words.filter((w) => !inTitle(s, w));
        if (!c && missing.length) continue;
        const texts = c ? conversationTexts(c) : [];
        const body = missing.length ? texts.join("\n").toLowerCase() : "";
        if (missing.every((w) => body.includes(w))) hits.push(searchHit(s, texts, missing));
      }
      offset += batch.length;
      if (candidateKeys && retryAt && hits.length < limit && candidates.length - offset > SEARCH_INDEX_MIN_CANDIDATES
          && Date.now() >= retryAt) {
        // The host can build a cold index while this scan reads records. Retry once on a long scan, with no delay.
        retryAt = 0;
        const keys = await candidateKeys(words).catch(() => undefined);
        if (keys) {
          candidates = narrow(candidates.slice(offset), keys);
          offset = 0;
        }
      }
    }
    return hits;
  }

  /**
   * The chats that hold most of a question's words, best first, for a question no chat holds every word of ("what did we
   * decide about the boiler?"). A word that few chats hold counts for more, one in the title for more still; everyday words
   * do not count, and a word's ending does not matter. When no chat holds half of what was asked, there is no answer; when one
   * does, others that hold a fair part of what it holds come too, as what a person asks about is often spread over chats.
   */
  async nearestTextSearch(query: string, o: { limit?: number; conversationIds: readonly string[]; candidateKeys?: CandidateKeys; since?: number; until?: number }): Promise<ConversationSearchHit[]> {
    const words = questionWords(query);
    if (!words.length) return [];
    const open = new Set(o.conversationIds);
    let list = (await this.listConversations()).filter((s) => open.has(s.id) && s.updatedAt >= (o.since ?? -Infinity) && s.updatedAt <= (o.until ?? Infinity));
    const inTitle = (s: ConversationSummary, w: string) => holdsWord((s.title ?? "").toLowerCase(), w);
    if (o.candidateKeys && list.length > SEARCH_INDEX_MIN_CANDIDATES) {
      // The index is asked word by word: a chat with any of them may be the one. A word it cannot answer for means every chat.
      const keys = await Promise.all(words.map((w) => o.candidateKeys!([w])));
      if (keys.every((k) => k)) {
        const some = new Set(keys.flatMap((k) => k ?? []));
        list = list.filter((s) => some.has(K.conv(s.id)) || words.some((w) => inTitle(s, w)));
      }
    }
    const read: { s: ConversationSummary; texts: string[]; title: string[]; body: string[]; times: Map<string, number>; size: number }[] = [];
    for (let at = 0; at < list.length; at += 8) {
      const batch = list.slice(at, at + 8);
      const records = (await this.readMany(batch.map((s) => K.conv(s.id)))).map((v) => bareRecord(v));
      for (const [i, s] of batch.entries()) {
        const texts = records[i] ? conversationTexts(records[i]) : [];
        const said = texts.join("\n").toLowerCase();
        const title = words.filter((w) => inTitle(s, w)), times = new Map(words.map((w) => [w, timesSaid(said, w, 50)])), body = words.filter((w) => !title.includes(w) && times.get(w));
        // Only what a hit is made of is kept: the chats may be many and long.
        if (title.length || body.length) read.push({ s, texts: body.length ? [searchSnippet(texts, body)] : texts.slice(0, 1), title, body, times, size: said.length });
      }
    }
    // A word that no chat holds is often only said another way, so it counts against every chat by half.
    const worth = new Map(words.map((w) => {
      const holds = read.filter((r) => r.title.includes(w) || r.body.includes(w)).length;
      return [w, Math.log(1 + (list.length + 1) / (1 + holds)) * (holds ? 1 : 0.5)];
    }));
    const sum = (ws: readonly string[]) => ws.reduce((n, w) => n + worth.get(w)!, 0);
    const all = sum(words);
    const usual = read.reduce((n, r) => n + r.size, 0) / read.length || 1;
    // Said again and again, a word is what the chat was about; said once in a very long chat, it was in passing (BM25).
    const about = (r: (typeof read)[number]) => words.reduce((n, w) => {
      const times = r.times.get(w) ?? 0;
      return n + (worth.get(w)! * times * 2.2) / (times + 1.2 * (0.5 + (0.5 * r.size) / usual));
    }, 0);
    const held = (r: (typeof read)[number]) => sum(r.title) + sum(r.body);
    const best = Math.max(0, ...read.map(held));
    if (best < all / 2) return [];
    return read.filter((r) => held(r) >= best * NEAR_BEST)
      .map((r) => ({ r, score: 0.5 * sum(r.title) + about(r) }))
      .sort((a, b) => b.score - a.score || b.r.s.updatedAt - a.r.s.updatedAt)
      .slice(0, Math.max(1, Math.min(MAX_SEARCH_LIMIT, o.limit ?? DEFAULT_SEARCH_LIMIT)))
      .map(({ r }) => searchHit(r.s, r.texts, r.body));
  }

  private async rawRuns(): Promise<RunSummary[]> {
    const v = await this.kv.get<RunSummary[]>(K.runIndex);
    return Array.isArray(v) ? v : [];
  }
  async listRuns(): Promise<RunSummary[]> {
    const v = await this.rawRuns();
    if (!v.length) return [];
    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < v.length; i++) {
      const cid = v[i].conversationId;
      if (!seen.has(cid)) { seen.add(cid); uniqueIds.push(cid); }
    }
    const deleted = new Map<string, boolean>();
    if (this.kv.getMany && uniqueIds.length > 1) {
      // The chats just deleted (`leaving`) come with the tombstones, in the same read.
      const keys = [...uniqueIds.map((id) => tombstoneKey(id)), K.leaving];
      const found = await this.kv.getMany(keys).catch(() => undefined);
      if (found) {
        for (let i = 0; i < uniqueIds.length; i++) {
          deleted.set(uniqueIds[i], found[i] !== undefined && found[i] !== null);
        }
        for (const r of leavingRows(found[uniqueIds.length])) deleted.set(r.id, true);
        return v.filter((run) => !deleted.get(run.conversationId));
      }
    }
    for (const cid of uniqueIds) deleted.set(cid, await this.isDeleted(cid));
    for (const r of leavingRows(await this.kv.get<unknown>(K.leaving))) deleted.set(r.id, true);
    return v.filter((run) => !deleted.get(run.conversationId));
  }
  async getRun(id: string, { readOnly = false }: { readOnly?: boolean } = {}): Promise<Run | undefined> {
    const v = await this.kv.get<unknown>(K.run(id));
    if (v === undefined || v === null || isRunTombstone(v)) return undefined;
    const original = v as Run;
    // History previews show what was saved; only recovery-capable callers settle expired children.
    if (readOnly) return original;
    const now = Date.now();
    const ownerGone = !["running", "waiting"].includes(original.status)
      || (original.resume !== undefined && now - original.resume.heartbeatAt > 30_000);
    const orphaned = (job: NonNullable<Run["childJobs"]>[number]) => job.state === "running"
      && job.ownerDeadlineAt !== undefined && (ownerGone || now >= job.ownerDeadlineAt);
    if (!original.childJobs?.some(orphaned)) return original;
    // The resume heartbeat expires after 30s; the host deadline also bounds
    // owners that crashed before their first heartbeat. Persist atomically so
    // resume's ownership CAS sees this same record.
    const run = { ...original, childJobs: original.childJobs.map((job) => orphaned(job)
      ? { ...job, state: "stopped" as const, endedAt: Math.min(now, job.ownerDeadlineAt ?? now) } : job) };
    if (this.kv.compareExchange && !await this.kv.compareExchange(K.run(id), original, run)) return this.getRun(id);
    return run;
  }
  /** Batch-fetch multiple runs in one `kv.getMany` round-trip, falling back to `getRun` only for orphaned childJobs repair. */
  async getRuns(ids: readonly string[]): Promise<Map<string, Run>> {
    const out = new Map<string, Run>();
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      if (id && !seen.has(id)) { seen.add(id); unique.push(id); }
    }
    if (!unique.length) return out;
    const raw = await this.readMany(unique.map((id) => K.run(id)));
    const now = Date.now();
    const needsRepair: string[] = [];
    for (let i = 0; i < unique.length; i++) {
      const v = raw[i];
      if (v === undefined || v === null || isRunTombstone(v)) continue;
      const original = v as Run;
      const ownerGone = !["running", "waiting"].includes(original.status)
        || (original.resume !== undefined && now - original.resume.heartbeatAt > 30_000);
      const hasOrphan = original.childJobs?.some((job) => job.state === "running"
        && job.ownerDeadlineAt !== undefined && (ownerGone || now >= job.ownerDeadlineAt));
      if (hasOrphan) needsRepair.push(unique[i]);
      else out.set(unique[i], original);
    }
    if (needsRepair.length) {
      const repaired = await Promise.all(needsRepair.map((id) => this.getRun(id)));
      for (let i = 0; i < needsRepair.length; i++) {
        const r = repaired[i];
        if (r) out.set(needsRepair[i], r);
      }
    }
    return out;
  }
  /** Repair an index entry without rewriting a run a live owner may be changing. */
  async refreshRunIndex(id: string): Promise<void> {
    const run = await this.getRun(id);
    if (!run) return;
    this.indexed.delete(id);
    await this.admitIndexEntry(run, runOwner(run));
  }
  /**
   * Save run `r`. Saves of one run are serialized (each writes the run as it is when its turn comes). Every run (indexed
   * or not) is first named in its chat's registry (its root chat, for a sub-agent run), and only then is the chat's
   * tombstone read: a run of a deleted chat is never written, and a deletion that began before the registration landed
   * re-reads the registry after its tombstone (`beginDeletion`), so whatever this save writes next, even if it crashes
   * right after, is in that deletion's manifest and goes with it.
   *
   * The record is written by compare-and-swap (`writeRun`): once a deletion fenced it (`RUN_TOMBSTONE`) nothing lands.
   * The run index entry is admitted the same way (`admitIndexEntry`): it is written and the record is read after it, and
   * the deleter fences the record before it clears the index, so an entry that lands after that clearing sees the fence
   * and is taken out again. The global index is rewritten only when the run is new to this store or its summary fields
   * (status, steps, end, paused, taken over, title) changed: never for a token or child-progress update alone.
   * `index: false` keeps the run out of the index entirely (sub-agents, Test Bench sandboxes). After the writes the
   * tombstone is read again: a deletion that began meanwhile gets the run (manifest, or removal once done) and the save
   * fails. Every failure of these steps fails the save.
   */
  saveRun(run: Run, index = true): Promise<void> {
    return this.serial(K.run(run.id), async () => {
      const r = storableRun(run);
      const owner = runOwner(r);
      if (owner) await this.registerRun(owner, r.id);
      // Fast 2-RPC atomic path: read run + optional tombstone + optional runIndex in 1 getMany,
      // then atomically guard against deletion + swap run + update runIndex in 1 compareExchangeMany.
      if (this.kv.getMany && this.kv.compareExchangeMany) {
        const signature = index ? indexSignature(r) : "";
        const needIndex = index && this.indexed.get(r.id) !== signature;
        const rKey = K.run(r.id);
        const tKey = owner ? tombstoneKey(owner) : undefined;
        const keys = [rKey];
        if (tKey) keys.push(tKey);
        if (needIndex) keys.push(K.runIndex);
        const batch = await this.kv.getMany(keys).catch(() => undefined);
        if (batch) {
          let cursor = 0;
          const cur = batch[cursor++];
          const tomb = tKey ? batch[cursor++] : undefined;
          const indexRaw = needIndex ? batch[cursor++] : undefined;
          if (tomb !== undefined && tomb !== null) {
            await this.refuseRunOfDeleted(r, owner);
          }
          if (isRunTombstone(cur)) throw new ConversationDeletedError(owner ?? r.conversationId);
          const held = cur && typeof cur === "object" ? (cur as Run).resume : undefined;
          if (held && (!r.resume || held.ownerId !== r.resume.ownerId || held.generation !== r.resume.generation)) {
            throw new Error("This run was taken over by another owner.");
          }
          let canFastCommit = true;
          let nextList: RunSummary[] | undefined;
          if (needIndex) {
            const list = Array.isArray(indexRaw) ? (indexRaw as RunSummary[]) : [];
            nextList = upsert(list, runSummary(r), (x) => x.startedAt);
            // Fall back to admitIndexEntry only on the rare save that evicts a displaced entry from MAX_INDEX.
            if (list.length >= MAX_INDEX) {
              const kept = new Set(nextList.map((x) => x.id));
              if (list.some((x) => x && !kept.has(x.id) && x.id !== r.id)) canFastCommit = false;
            }
          }
          if (canFastCommit) {
            const ops: { key: string; expected: unknown; value: unknown }[] = [];
            if (tKey) ops.push({ key: tKey, expected: undefined, value: undefined });
            ops.push({ key: rKey, expected: cur, value: r });
            if (needIndex && nextList) ops.push({ key: K.runIndex, expected: indexRaw, value: nextList });
            try {
              if (await this.kv.compareExchangeMany(ops)) {
                if (needIndex) this.indexed.set(r.id, signature);
                return;
              }
            } catch (e) {
              if (!unsupportedAtomic(e)) throw e;
            }
          }
        }
      }
      if (owner) await this.refuseRunOfDeleted(r, owner);
      await this.writeRun(r, owner);
      if (index) await this.admitIndexEntry(r, owner);
      if (owner) await this.refuseRunOfDeleted(r, owner);
    });
  }

  /**
   * Write run `r`'s index entry, then read its record: a fenced record means a deletion took the run and may already have
   * cleared the index (it fences first, `removeRuns`), so the entry is taken out again and the save fails. A writer that
   * crashes between the two leaves at most an entry of a deleted top-level chat; the next chat list read deletes that
   * chat again (`writtenBackByOlderVersions`), clearing it. The index keeps the newest MAX_INDEX runs. Finished runs
   * with a retained owning chat stay readable outside the index and are removed by that chat's deletion manifest.
   * Only detached finished runs may be pruned here. A run still going is never deleted here.
   */
  private async admitIndexEntry(r: Run, owner: string | undefined): Promise<void> {
    const signature = indexSignature(r);
    if (this.indexed.get(r.id) === signature) return;
    let evicted: RunSummary[] = [];
    await this.updateIndex<RunSummary>(K.runIndex, async (list) => {
      const next = upsert(list, runSummary(r), (x) => x.startedAt);
      const kept = new Set(next.map((x) => x.id));
      const displaced = list.filter((x) => x && !kept.has(x.id) && x.id !== r.id);
      evicted = displaced.filter((x) => TERMINAL.has(x.status));
      // An older version may already have dropped a chat while its unfinished run is still listed.
      // Preserve that last route on upgrade too, before committing the run index swap.
      const unfinished = displaced.filter((x) => !x.parentRunId && !TERMINAL.has(x.status));
      if (unfinished.length) {
        const chats = await this.kv.get<ConversationSummary[]>(K.convIndex);
        const missing = unfinished.filter((x) => !chats?.some((c) => c.id === x.conversationId && c.lastRunId === x.id && recoveryChat(c)));
        if (missing.length) await this.rememberRecoveryChats(missing.map((x) => ({ id: x.conversationId, runId: x.id })));
      }
      return next;
    });
    if (isRunTombstone(await this.kv.get<unknown>(K.run(r.id)))) {
      await this.updateIndex<RunSummary>(K.runIndex, (list) => list.filter((x) => x.id !== r.id));
      throw new ConversationDeletedError(owner ?? r.conversationId);
    }
    this.indexed.set(r.id, signature);
    if (!evicted.length || !this.kv.delete) return;
    for (const old of evicted) {
      try {
        const rec = await this.getRun(old.id);
        if (!rec) continue; // already gone (or fenced by a deletion): nothing to take out
        const chat = runOwner(rec);
        if (chat && await this.keptConversation(chat)) continue;
        await deleteRefs(this.kv, runRefs(rec));
        await this.kv.delete(K.run(old.id));
        await this.kv.delete(K.stop(old.id));
        await this.kv.delete(K.ctl(old.id));
        await this.kv.delete(K.tune(old.id));
        await this.kv.delete(K.moments(old.id));
        await dropPictures(this.kv, old.id);
        this.indexed.delete(old.id);
      } catch {
        // Best effort: a record left behind costs space, never correctness.
      }
    }
  }

  /** The setup scripts the person approved for worktree threads, by main checkout. */
  async worktreeTrust(): Promise<WorktreeTrust> {
    return readWorktreeTrust(await this.kv.get<unknown>(K.worktreeTrust));
  }
  /** Change the approved setup scripts. `change` gets the stored list; returning it unchanged writes nothing. */
  async saveWorktreeTrust(change: (trust: WorktreeTrust) => WorktreeTrust): Promise<void> {
    await this.serial(K.worktreeTrust, async () => {
      const trust = await this.worktreeTrust();
      const next = change(trust);
      if (next !== trust) await this.kv.set(K.worktreeTrust, next);
    });
  }

  async listRecipes(): Promise<Recipe[]> {
    const v = await this.kv.get<Recipe[]>(K.recipes);
    return Array.isArray(v) ? v : [];
  }
  async saveRecipe(r: Recipe): Promise<void> {
    await this.serial(K.recipes, async () => {
      const stored = await this.kv.get<unknown>(K.recipes);
      const odd = leftOut(stored, isRecord, "Your recipes"), list = ((stored ?? []) as unknown[]).filter(isRecord);
      await this.kv.set(K.recipes, [...[r, ...list.filter((x) => x.id !== r.id)].slice(0, 200), ...odd]);
    });
  }
}

/** In-memory KvStore (tests, previews). */
/** Object keys sorted, recursively: how Mini's host hands back stored JSON (serde_json without preserve_order). */
const sortKeys = (v: unknown): unknown => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])])) : v;
export class MemoryKv implements KvStore {
  data = new Map<string, unknown>();
  /** `sortKeys`: store values the way the real host does, keys sorted, so key-order assumptions show up in tests. */
  constructor(private readonly o: { sortKeys?: boolean } = {}) {}
  private sorted = (v: unknown) => (this.o.sortKeys ? sortKeys(deepCopy(v)) : deepCopy(v));
  async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
    if (JSON.stringify(this.data.get(key)) !== JSON.stringify(this.o.sortKeys ? sortKeys(expected) : expected)) return false;
    if (replacement === undefined) this.data.delete(key);
    else this.data.set(key, this.sorted(replacement));
    return true;
  }
  async get<T>(key: string): Promise<T | undefined> {
    const v = this.data.get(key);
    return v === undefined ? undefined : (deepCopy(v) as T);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, this.sorted(value));
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
  async list(prefix: string): Promise<string[]> {
    return [...this.data.keys()].filter((key) => key.startsWith(prefix));
  }
}

export function titleFrom(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return "New chat";
  const first = t.split(/(?<=[.?!])\s/)[0] ?? t;
  const s = first.length <= 60 ? first : first.slice(0, 57).replace(/\s+\S*$/, "").replace(/[\ud800-\udbff]$/, "") + "…";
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
/** Search asks its index only with more than this many chats still to read: up to here that is four batches of eight, about what the lookup costs. */
export const SEARCH_INDEX_MIN_CANDIDATES = 32;
/** Give the cold build time to finish while the scan is already reading chats. */
const SEARCH_INDEX_RETRY_MS = 650;
/** About how long a search preview is; it grows only when the words it must show are far apart. */
export const SEARCH_PREVIEW_CHARS = 160;
/** How much of what the best chat holds another must hold to come back beside it (scored in test/long-memory). */
const NEAR_BEST = 0.4;
/** Context kept around each further word a preview has to show, after its first window. */
const EXTRA_FRAGMENT_CONTEXT = 30;

/** The distinct lower-case words of a query. */
export function searchWords(query: unknown): string[] {
  return typeof query === "string" ? [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))] : [];
}

/** Words a question is made of that say nothing of what it is about. */
const EVERYDAY = new Set("a about after again ago agree agreed all also am an and any are as at be been before but by can chat chats choose chose chosen conversation could decide decided did discuss discussed do does earlier else find for from get gave give got had has have he her him his how i if in into is it its just last like long look me mine my no not of on one or our ours out remember said same say she should so some talk talked talking tell that the their them then there these they thing things this those time to told up us was we week went were what when where which who why will with would yesterday you your".split(" "));

/** The words a question is about, without their endings and without the everyday ones. */
export function questionWords(query: unknown): string[] {
  if (typeof query !== "string") return [];
  const words = wordsIn(query.toLowerCase());
  return [...new Set(words.filter((w) => !EVERYDAY.has(w)).map((w) => (w.length > 4 ? w.replace(/(?:ings?|ed|es|s|e)$/, "") : w)))].slice(0, 16);
}

/** What may follow a short word for it to be the same one ("work", "works", "working", not "worktop"). */
const ENDING = /^\p{L}?(?:e|es|s|ed|er|ers|ing|ings|en)?(?![\p{L}\p{M}\p{N}])/u;

/** Does a (lower-case) text hold this word, with any ending? */
const holdsWord = (text: string, word: string): boolean => timesSaid(text, word, 1) > 0;

/** How often a (lower-case) text says this word, with any ending, counted up to `most`. */
function timesSaid(text: string, word: string, most: number): number {
  let n = 0;
  for (let at = text.indexOf(word); at >= 0 && n < most; at = text.indexOf(word, at + 1)) {
    if ((at === 0 || !/[\p{L}\p{M}\p{N}]/u.test(text[at - 1])) && (word.length > 4 || ENDING.test(text.slice(at + word.length, at + word.length + 8)))) n++;
    // Languages written without spaces have no word starts to go by.
    else if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(word)) n++;
  }
  return n;
}

/** A chat's message text, whitespace collapsed: what the person typed and the text of the model's history (no tool traffic or reasoning). */
export function conversationTexts(c: Pick<Conversation, "items" | "history" | "brought">): string[] {
  const out = new Set<string>();
  const add = (t: unknown) => {
    if (typeof t !== "string") return;
    const s = t.replace(/\s+/g, " ").trim();
    if (s) out.add(s);
  };
  for (const t of c.brought?.turns ?? []) add(t.text);
  for (const it of c.items ?? []) if (it.kind === "user") add(it.text);
  for (const m of c.history ?? []) {
    if (c.brought && isReference(m)) continue;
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
