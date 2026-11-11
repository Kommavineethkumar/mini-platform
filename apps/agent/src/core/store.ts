// Conversations, runs and recipes in storage.kv. Indexes hold summaries; full objects live under their own keys.
import { KEY as MEM_KEY } from "./memory/engine";
import { botStateKey } from "./bot-state";
import { PRUNED_IMAGE } from "./vision";
import type { Conversation, ConversationSummary, FileRecord, KvStore, ModelMessage, Recipe, Run, RunSummary } from "./types";

const MEM_CHAT_KEY = MEM_KEY.chat;

export const K = {
  convIndex: "conversations",
  conv: (id: string) => `conv:${id}`,
  botState: botStateKey,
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
};

/** Keys of one chat's stored data, for deleting it (DC3). */
export const convKeys = (convId: string) => [K.conv(convId), K.draft(convId), K.failedSend(convId), K.outbox(convId), K.botState(convId), MEM_CHAT_KEY(convId)];

const MAX_INDEX = 500;
/** A saved chat is one storage value and the host takes at most 1 MiB: older images give way well below that. */
export const MAX_CONVERSATION_BYTES = 750_000;
/** The latest turn keeps its own images while the saved chat still fits under this, close to the host's limit. */
export const MAX_LATEST_TURN_BYTES = 950_000;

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
  let lastUser = -1;
  for (let i = items.length - 1; i >= 0 && lastUser < 0; i--) if (items[i]!.kind === "user") lastUser = i;
  const turn = latestTurnStart(history);
  dropThumbnails(0, Math.max(0, lastUser), MAX_CONVERSATION_BYTES);
  dropImages(0, turn, MAX_CONVERSATION_BYTES);
  // Only when the latest turn alone is still too big does it give up images too (its thumbnails first).
  dropThumbnails(Math.max(0, lastUser), items.length, MAX_LATEST_TURN_BYTES);
  dropImages(turn, history.length, MAX_LATEST_TURN_BYTES);
  return { ...c, items, history };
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
  };
}

export function convSummary(c: Conversation): ConversationSummary {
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
  };
}

/** A run ended (or waits for the person) after the chat was last seen. */
export function isUnread(c: Pick<Conversation, "doneAt" | "seenAt" | "lastStatus">): boolean {
  if (c.lastStatus === "waiting") return true;
  return !!c.doneAt && c.doneAt > (c.seenAt ?? 0);
}

function upsert<T extends { id: string }>(list: T[], item: T, sortKey: (x: T) => number): T[] {
  const next = list.filter((x) => x.id !== item.id);
  next.push(item);
  next.sort((a, b) => sortKey(b) - sortKey(a));
  return next.slice(0, MAX_INDEX);
}

export class AgentStore {
  // Serialize writes per key so overlapping saves from one process never interleave read-modify-write.
  private chain = new Map<string, Promise<unknown>>();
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
    const c = await this.getConversation(id);
    const runIds = new Set<string>();
    for (const it of c?.items ?? []) if (it.kind === "run") runIds.add(it.runId);
    for (const r of await this.listRuns()) if (r.conversationId === id) runIds.add(r.id);
    const files: FileRecord[] = [];
    for (const rid of [...runIds]) {
      const run = await this.getRun(rid);
      for (const st of run?.steps ?? []) if (st.subRunId) runIds.add(st.subRunId);
      for (const f of run?.files ?? []) files.push(f);
    }
    return { files, runIds: [...runIds] };
  }

  async deleteConversation(id: string): Promise<void> {
    const c = await this.getConversation(id);
    if (c?.bot) return this.deleteBotConversation(id, c);
    const runIds = new Set<string>();
    for (const it of c?.items ?? []) if (it.kind === "run") runIds.add(it.runId);
    // Runs of this chat that the transcript no longer lists (a crashed start, an older version) are in the index.
    for (const r of await this.listRuns()) if (r.conversationId === id) runIds.add(r.id);
    for (const rid of [...runIds]) {
      const run = await this.getRun(rid);
      for (const st of run?.steps ?? []) if (st.subRunId) runIds.add(st.subRunId);
    }
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
    await this.updateIndex<RunSummary>(K.runIndex, (runs) => runs.filter((r) => r.conversationId !== id && !runIds.has(r.id)));
    await this.serial(K.queued, async () => {
      const q = await this.kv.get<{ conversationId?: string }[]>(K.queued);
      if (Array.isArray(q) && q.some((x) => x.conversationId === id)) await this.kv.set(K.queued, q.filter((x) => x.conversationId !== id));
    });
    if (!this.kv.delete) return;
    for (const k of convKeys(id)) if (!c?.bot || k !== K.outbox(id)) await this.kv.delete(k);
    for (const rid of runIds) {
      await this.kv.delete(K.run(rid));
      await this.kv.delete(K.stop(rid));
      await this.kv.delete(K.ctl(rid));
    }
  }

  /** Keep parents until descendants are gone, so interrupted cleanup can be retried. */
  private async deleteBotConversation(id: string, c: Conversation): Promise<void> {
    if (!this.kv.delete) throw new Error("Storage cannot delete bot data.");
    const roots = new Set(c.items.filter((it) => it.kind === "run").map((it) => (it as { runId: string }).runId));
    for (const r of await this.listRuns()) if (r.conversationId === id) roots.add(r.id);
    const visited = new Set<string>();
    const removeRun = async (rid: string): Promise<void> => {
      if (visited.has(rid)) return;
      visited.add(rid);
      const run = await this.getRun(rid);
      for (const step of run?.steps ?? []) if (step.subRunId) await removeRun(step.subRunId);
      await this.kv.delete!(K.stop(rid));
      await this.kv.delete!(K.ctl(rid));
      await this.kv.delete!(K.run(rid));
    };
    for (const rid of roots) await removeRun(rid);
    await this.serial(K.queued, async () => {
      const q = await this.kv.get<{ conversationId?: string }[]>(K.queued);
      if (Array.isArray(q) && q.some((x) => x.conversationId === id)) await this.kv.set(K.queued, q.filter((x) => x.conversationId !== id));
    });
    for (const k of convKeys(id)) if (k !== K.outbox(id) && k !== K.conv(id)) await this.kv.delete(k);
    await this.updateIndex<RunSummary>(K.runIndex, (runs) => runs.filter((r) => r.conversationId !== id && !visited.has(r.id)));
    await this.kv.delete(K.conv(id));
    await this.finishBotDeletion(id);
  }

  async finishBotDeletion(id: string): Promise<void> {
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
  }

  /** Keep a chat's list fields (pin, archive, name, project, seen) in step with its stored object. */
  async updateConversation(id: string, patch: Partial<Pick<Conversation, "pinned" | "archived" | "title" | "titleSet" | "project" | "projectId" | "projectWorkspace" | "memoryOff" | "seenAt" | "botRole" | "botInstructions" | "botMode" | "botModel" | "botTriageModel" | "botScheduleHint" | "botAllowedActions" | "quietChecks">>): Promise<Conversation | undefined> {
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

  async listRuns(): Promise<RunSummary[]> {
    const v = await this.kv.get<RunSummary[]>(K.runIndex);
    return Array.isArray(v) ? v : [];
  }
  async getRun(id: string): Promise<Run | undefined> {
    return (await this.kv.get<Run>(K.run(id))) ?? undefined;
  }
  async saveRun(r: Run, index = true): Promise<void> {
    await this.kv.set(K.run(r.id), r);
    if (!index) return;
    await this.updateIndex<RunSummary>(K.runIndex, (list) => upsert(list, runSummary(r), (x) => x.startedAt));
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
