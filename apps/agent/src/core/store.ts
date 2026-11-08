// Conversations, runs and recipes in storage.kv. Indexes hold summaries; full objects live under their own keys.
import { KEY as MEM_KEY } from "./memory/engine";
import type { Conversation, ConversationSummary, FileRecord, KvStore, Recipe, Run, RunSummary } from "./types";

const MEM_CHAT_KEY = MEM_KEY.chat;

export const K = {
  convIndex: "conversations",
  conv: (id: string) => `conv:${id}`,
  runIndex: "runs",
  run: (id: string) => `run:${id}`,
  recipes: "recipes",
  /** Set by anyone to ask the view that owns the run to stop it (the UI polls it). */
  stop: (runId: string) => `stop:${runId}`,
  /** Pause or resume a run from another view (the Tasks view): `{cmd: "pause" | "resume", at}`; the owner polls it. */
  ctl: (runId: string) => `ctl:${runId}`,
  /** The composer's unsent text for a chat (DC3: deleted with it). */
  draft: (convId: string) => `draft:${convId}`,
  /** Runs waiting for a free slot, so the Tasks view can list them: `[{id, conversationId, title, at, owner}]`. */
  queued: "tasks:queued",
};

/** Keys of one chat's stored data, for deleting it (DC3). */
export const convKeys = (convId: string) => [K.conv(convId), K.draft(convId), MEM_CHAT_KEY(convId)];

const MAX_INDEX = 500;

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

  async listConversations(): Promise<ConversationSummary[]> {
    const v = await this.kv.get<ConversationSummary[]>(K.convIndex);
    return Array.isArray(v) ? v : [];
  }
  async getConversation(id: string): Promise<Conversation | undefined> {
    return (await this.kv.get<Conversation>(K.conv(id))) ?? undefined;
  }
  /**
   * Save a chat. A run holds its chat in memory for a long time, so the fields the person edits in the list meanwhile
   * (pin, archive, name, project, seen) are taken from what is stored instead of being written over.
   */
  saveConversation(c: Conversation, o: { raw?: boolean } = {}): Promise<void> {
    return this.serial(K.conv(c.id), () => this.writeConversation(c, o));
  }

  private async writeConversation(c: Conversation, o: { raw?: boolean }): Promise<void> {
    if (!o.raw) {
      const cur = await this.kv.get<Conversation>(K.conv(c.id));
      if (cur) {
        c.pinned = cur.pinned;
        c.archived = cur.archived;
        c.project = cur.project;
        c.projectId = cur.projectId;
        c.projectWorkspace = cur.projectWorkspace;
        c.memoryOff = cur.memoryOff;
        if (c.projectId === undefined) delete c.projectId;
        if (c.projectWorkspace === undefined) delete c.projectWorkspace;
        if (c.memoryOff === undefined) delete c.memoryOff;
        if (cur.seenAt !== undefined && cur.seenAt > (c.seenAt ?? 0)) c.seenAt = cur.seenAt;
        if (cur.titleSet) {
          c.title = cur.title;
          c.titleSet = true;
        }
      }
    }
    await this.kv.set(K.conv(c.id), c);
    await this.serial(K.convIndex, async () => {
      const list = await this.listConversations();
      await this.kv.set(K.convIndex, upsert(list, convSummary(c), (x) => x.updatedAt));
    });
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
    const runIds = new Set<string>();
    for (const it of c?.items ?? []) if (it.kind === "run") runIds.add(it.runId);
    // Runs of this chat that the transcript no longer lists (a crashed start, an older version) are in the index.
    for (const r of await this.listRuns()) if (r.conversationId === id) runIds.add(r.id);
    for (const rid of [...runIds]) {
      const run = await this.getRun(rid);
      for (const st of run?.steps ?? []) if (st.subRunId) runIds.add(st.subRunId);
    }
    await this.serial(K.convIndex, async () => {
      const list = await this.listConversations();
      await this.kv.set(K.convIndex, list.filter((x) => x.id !== id));
    });
    await this.serial(K.runIndex, async () => {
      const runs = await this.listRuns();
      await this.kv.set(K.runIndex, runs.filter((r) => r.conversationId !== id && !runIds.has(r.id)));
    });
    await this.serial(K.queued, async () => {
      const q = await this.kv.get<{ conversationId?: string }[]>(K.queued);
      if (Array.isArray(q) && q.some((x) => x.conversationId === id)) await this.kv.set(K.queued, q.filter((x) => x.conversationId !== id));
    });
    if (!this.kv.delete) return;
    for (const k of convKeys(id)) await this.kv.delete(k);
    for (const rid of runIds) {
      await this.kv.delete(K.run(rid));
      await this.kv.delete(K.stop(rid));
      await this.kv.delete(K.ctl(rid));
    }
  }

  /** Keep a chat's list fields (pin, archive, name, project, seen) in step with its stored object. */
  async updateConversation(id: string, patch: Partial<Pick<Conversation, "pinned" | "archived" | "title" | "titleSet" | "project" | "projectId" | "projectWorkspace" | "memoryOff" | "seenAt">>): Promise<Conversation | undefined> {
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
    await this.serial(K.runIndex, async () => {
      const list = await this.listRuns();
      await this.kv.set(K.runIndex, upsert(list, runSummary(r), (x) => x.startedAt));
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
