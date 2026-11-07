// Conversations, runs and recipes in storage.kv. Indexes hold summaries; full objects live under their own keys.
import type { Conversation, ConversationSummary, KvStore, Recipe, Run, RunSummary } from "./types";

export const K = {
  convIndex: "conversations",
  conv: (id: string) => `conv:${id}`,
  runIndex: "runs",
  run: (id: string) => `run:${id}`,
  recipes: "recipes",
  /** Set by anyone to ask the view that owns the run to stop it (the UI polls it). */
  stop: (runId: string) => `stop:${runId}`,
};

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
  };
}

export function convSummary(c: Conversation): ConversationSummary {
  return { id: c.id, title: c.title, updatedAt: c.updatedAt, lastRunId: c.lastRunId, lastStatus: c.lastStatus };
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
  async saveConversation(c: Conversation): Promise<void> {
    await this.kv.set(K.conv(c.id), c);
    await this.serial(K.convIndex, async () => {
      const list = await this.listConversations();
      await this.kv.set(K.convIndex, upsert(list, convSummary(c), (x) => x.updatedAt));
    });
  }
  async deleteConversation(id: string): Promise<void> {
    const c = await this.getConversation(id);
    await this.serial(K.convIndex, async () => {
      const list = await this.listConversations();
      await this.kv.set(K.convIndex, list.filter((x) => x.id !== id));
    });
    if (this.kv.delete) {
      await this.kv.delete(K.conv(id));
      for (const it of c?.items ?? []) if (it.kind === "run") await this.kv.delete(K.run(it.runId));
    }
    await this.serial(K.runIndex, async () => {
      const runs = await this.listRuns();
      await this.kv.set(K.runIndex, runs.filter((r) => r.conversationId !== id));
    });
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
