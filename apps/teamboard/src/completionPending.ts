import type { Kv } from "@mini/sdk";

interface CompletionScope {
  account: string;
  workspace: string;
  project?: string;
  reviewer: string;
}

export interface CompletionBinding {
  taskId: string;
  taskRevision: string;
  workflowRevision: string;
  destination: string;
}

export interface PendingCompletion extends CompletionBinding {
  /** Local ownership marker for removing this entry, not a Portal request ID. */
  generation: string;
}

type Reservation = { kind: "reserved" | "pending"; entry: PendingCompletion };
const LIMIT = 12;
const FIELDS = ["taskId", "taskRevision", "workflowRevision", "destination", "generation"] as const;

function pendingEntry(value: unknown): value is PendingCompletion {
  if (typeof value !== "object" || value === null || Object.keys(value).length !== FIELDS.length) return false;
  return FIELDS.every((field) => {
    if (!(field in value)) return false;
    const text: unknown = Reflect.get(value, field);
    return typeof text === "string" && text.length > 0 && text.length <= 256;
  });
}

/** Only local metadata for an explicit read-only Portal check later. Never stores the task or its contents. */
export function completionPending(kv: Pick<Kv, "get" | "compareExchange">, scope: CompletionScope) {
  const { account, workspace, project, reviewer } = scope;
  if (!account || !workspace || !reviewer) throw new Error("Choose the original account and workspace to check reviewed work.");
  const key = `teamboard.completion-pending.v1:${JSON.stringify([account, workspace, project ?? "", reviewer])}`;

  async function load(): Promise<{ stored: unknown; entries: PendingCompletion[] }> {
    const stored = await kv.get(key, workspace);
    if (stored === undefined) return { stored, entries: [] };
    if (!Array.isArray(stored) || stored.length > LIMIT || !stored.every(pendingEntry)) {
      throw new Error("Mini could not read the saved completion checks.");
    }
    return { stored, entries: stored };
  }

  async function change<T>(decide: (entries: PendingCompletion[]) => { result: T; next?: PendingCompletion[] }): Promise<T> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const { stored, entries } = await load();
      const { result, next } = decide(entries);
      if (!next) return result;
      const swapped = await kv.compareExchange?.(key, stored, next.length ? next : undefined, workspace);
      if (swapped === true) return result;
      if (swapped === undefined) throw new Error("This Mini cannot safely save a completion check.");
    }
    throw new Error("Another Mini pane is updating completion checks. Try again.");
  }

  return {
    list: async () => (await load()).entries,
    reserve({ taskId, taskRevision, workflowRevision, destination }: CompletionBinding): Promise<Reservation> {
      const entry = { taskId, taskRevision, workflowRevision, destination, generation: globalThis.crypto.randomUUID() };
      if (!pendingEntry(entry)) throw new Error("Mini could not save the task’s review revisions.");
      return change<Reservation>((entries) => {
        const pending = entries.find((item) => item.taskId === taskId);
        if (pending) return { result: { kind: "pending", entry: pending } };
        if (entries.length >= LIMIT) throw new Error("Check or discard a pending completion before starting another.");
        return { result: { kind: "reserved", entry }, next: [...entries, entry] };
      });
    },
    clear(entry: PendingCompletion): Promise<boolean> {
      return change((entries) => {
        const next = entries.filter((item) => item.taskId !== entry.taskId || item.generation !== entry.generation);
        return next.length === entries.length ? { result: false } : { result: true, next };
      });
    },
  };
}
