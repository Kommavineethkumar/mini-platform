// Conversations, runs and recipes in storage.kv. Indexes hold summaries; full objects live under their own keys.
import { KEY as MEM_KEY } from "./memory/engine";
import { clearBotRunLedger } from "./bot-ledger";
import { botMemoryKey, botStateKey } from "./bot-state";
import { deleteRefs, snapshotRefs } from "./snapshots";
import { PRUNED_IMAGE } from "./vision";
import type { BranchInfo, Conversation, ConversationSummary, ConvItem, DeadLetterEntry, FileRecord, KvStore, ModelMessage, Recipe, Run, RunCheckpoint, RunStatus, RunSummary } from "./types";

const MEM_CHAT_KEY = MEM_KEY.chat;

export const K = {
  convIndex: "conversations",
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
  /** Bot runs that failed for good, for every bot of the workspace: `DeadLetterEntry[]`, newest first. */
  botDlq: "bot-dlq",
};

/** Keys of one chat's stored data, for deleting it (DC3). */
export const convKeys = (convId: string) => [
  K.conv(convId), K.draft(convId), K.failedSend(convId), K.outbox(convId), K.botState(convId), K.botMem(convId), K.botRuns(convId), MEM_CHAT_KEY(convId), K.botIdem(convId), K.botRate(convId),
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
    ...(c.botHealth ? { botHealth: { ...c.botHealth } } : {}),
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

/** A run ended (or waits for the person) after the chat was last seen. */
export function isUnread(c: Pick<Conversation, "doneAt" | "seenAt" | "lastStatus">): boolean {
  if (c.lastStatus === "waiting") return true;
  return !!c.doneAt && c.doneAt > (c.seenAt ?? 0);
}

/**
 * Read-modify-write of one storage value: compare-and-swap where the host has it (retried on contention), a plain set on
 * hosts without atomic storage. `update` gets the value as stored now and returns the next one, or `undefined` to leave
 * it as it is. Resolves with the value now stored. For ledgers and control records, never for bot claims (no fallback there).
 */
export async function updateKv<T>(kv: KvStore, key: string, update: (cur: T | undefined) => T | undefined): Promise<T | undefined> {
  for (let tries = 0; tries < 50; tries++) {
    const cur = await kv.get<T>(key);
    const next = update(cur);
    if (next === undefined) return cur;
    if (!kv.compareExchange) {
      await kv.set(key, next);
      return next;
    }
    try {
      if (await kv.compareExchange(key, cur, next)) return next;
    } catch (e) {
      if (!["not_found", "unsupported_atomic_response"].includes((e as { code?: string })?.code ?? "")) throw e;
      await kv.set(key, next);
      return next;
    }
  }
  throw new Error(`Could not update ${key} after concurrent changes.`);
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
  constructor(readonly kv: KvStore) {}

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
      // Metadata edits cannot dispatch host actions; do not strand a claim if their write fails.
      if (releaseOnError) await cas(K.lock(id), owner, undefined);
      throw e;
    }
    if (!await cas(K.lock(id), owner, undefined)) throw new Error("Bot claim changed before release.");
    return result;
  }

  private async updateIndex<T>(key: string, update: (items: T[]) => T[]): Promise<void> {
    await this.serial(key, async () => {
      for (let tries = 0; tries < 100; tries++) {
        const current = await this.kv.get<T[]>(key);
        const next = update(Array.isArray(current) ? current : []);
        if (!this.kv.compareExchange) { await this.kv.set(key, next); return; }
        try {
          if (await this.kv.compareExchange(key, current, next)) return;
        } catch (e) {
          // Older hosts cannot atomically maintain indexes. Bot claims themselves never fall back.
          if (!["not_found", "unsupported_atomic_response"].includes((e as { code?: string })?.code ?? "")) throw e;
          await this.kv.set(key, next); return;
        }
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

  async recoverBotLock(id: string, observed: unknown): Promise<boolean> {
    if (!observed || !this.kv.compareExchange) return false;
    return this.kv.compareExchange(K.lock(id), observed, undefined);
  }

  async listConversations(): Promise<ConversationSummary[]> {
    const v = await this.kv.get<ConversationSummary[]>(K.convIndex);
    return Array.isArray(v) ? v : [];
  }
  async getConversation(id: string): Promise<Conversation | undefined> {
    return (await this.kv.get<Conversation>(K.conv(id))) ?? undefined;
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

  private async writeConversation(c: Conversation, o: { raw?: boolean }): Promise<Conversation> {
    const next = o.raw ? c : withStoredListFields(c, await this.kv.get<Conversation>(K.conv(c.id)));
    const stored = storableConversation(next);
    await this.kv.set(K.conv(c.id), stored);
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => upsert(list, convSummary(stored), (x) => x.updatedAt));
    return next;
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
    // Its failed runs go with it: nothing is left to retry them on.
    const dlq = await this.kv.get<DeadLetterEntry[]>(K.botDlq);
    if (Array.isArray(dlq) && dlq.some((e) => e?.conversationId === id)) {
      await this.updateIndex<DeadLetterEntry>(K.botDlq, (list) => list.filter((e) => e.conversationId !== id));
    }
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
    return this.serial(K.conv(id), async () => {
      const c = await this.getConversation(id);
      if (!c || fn(c) === false) return c;
      await this.writeConversation(c, { raw: true });
      return c;
    });
  }

  /** Keep a chat's list fields (pin, archive, name, project, seen) in step with its stored object. */
  async updateConversation(id: string, patch: Partial<Pick<Conversation, "pinned" | "archived" | "title" | "titleSet" | "project" | "projectId" | "projectWorkspace" | "memoryOff" | "seenAt" | "botRole" | "botInstructions" | "botMode" | "botModel" | "botTriageModel" | "botScheduleHint" | "botAllowedActions" | "quietChecks" | V2BotField>>): Promise<Conversation | undefined> {
    return this.serial(K.conv(id), async () => {
      const c = await this.getConversation(id);
      if (!c) return undefined;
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
      await this.writeConversation(next, { raw: true });
      return next;
    });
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
