// The comments of a team board's tasks as they were last read, on this device, so that they can be read without a connection
// (offlineBoard.ts). Only of tasks that somebody opened here, the last ones first to stay.
import type { Comment } from "./core";
import type { KvStore } from "./personal";

/** `at`: when these were read, where the Portal did not answer now. */
export interface ReadTalk { rows: Comment[]; at?: number }
interface Talks { v: 1; tasks: Record<string, { at: number; rows: Comment[] }> }

const TASKS = 40, ROWS = 60, MAX = 400_000;

function talksOf(raw: unknown): Talks {
  const r = raw as Partial<Talks> | null | undefined;
  if (!r || typeof r !== "object" || r.v !== 1 || !r.tasks || typeof r.tasks !== "object") return { v: 1, tasks: {} };
  return { v: 1, tasks: Object.fromEntries(Object.entries(r.tasks).filter(([, t]) => typeof t?.at === "number" && Array.isArray(t.rows))) };
}

/** The newest that fit in one stored value. */
export function fittingTalks(t: Talks, max = MAX): Talks {
  const tasks: Talks["tasks"] = {};
  let size = 0;
  for (const [id, was] of Object.entries(t.tasks).sort((a, b) => b[1].at - a[1].at).slice(0, TASKS)) {
    size += new TextEncoder().encode(JSON.stringify(was)).length;
    if (size > max) break;
    tasks[id] = was;
  }
  return { v: 1, tasks };
}

export function keptTalk(store: KvStore, key: string, clock: () => number) {
  let queue: Promise<unknown> = Promise.resolve();
  const get = async () => talksOf(await store.get(key).catch(() => undefined));
  return {
    read: async (id: string): Promise<ReadTalk | undefined> => { await queue; return (await get()).tasks[id]; },
    /** Null: the person may not read them any more. */
    keep: (id: string, rows: Comment[] | null): Promise<unknown> => {
      queue = queue.then(async () => {
        const all = await get(), was = all.tasks[id], { [id]: _was, ...others } = all.tasks;
        if (rows === null) { if (was) await store.set(key, { v: 1, tasks: others }); return; }
        if (!Array.isArray(rows)) return;
        await store.set(key, fittingTalks({ v: 1, tasks: { ...others, [id]: { at: clock(), rows: rows.slice(-ROWS) } } }));
      }).catch(() => {}); // a full store keeps none of them
      return queue;
    },
    forget: () => { queue = queue.then(() => store.delete?.(key)).catch(() => {}); },
  };
}
