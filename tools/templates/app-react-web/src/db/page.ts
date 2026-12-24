// The page's database: opened once, kept in step with other windows and the app's actions, and read with useDb().
import { useSyncExternalStore } from "react";
import { mini } from "../mini.js";
import { kvStore } from "./kv.ts";
import { open } from "./schema.ts";

export type AppDb = Awaited<ReturnType<typeof open>>;
/** Set once `openPage()` is done, which main.tsx waits for. */
export let db: AppDb;

let stop: (() => void) | undefined;
export async function openPage(): Promise<void> {
  const workspace = mini.context.workspace;
  const next = await open(kvStore((c, op, args) => mini.cap(c, op, args), workspace), { retry: true });
  stop?.();
  db = next;
  const news = mini.on("storage.changed", (e) => { if (!e?.key || e.key === "db.head") next.look(); });
  const missed = mini.onResync(() => next.look());
  const leaving = (e: BeforeUnloadEvent) => { if (next.status.waiting) e.preventDefault(); };
  addEventListener("beforeunload", leaving);
  stop = () => { news(); missed(); removeEventListener("beforeunload", leaving); next.close(); };
}

/** The database, and a new look at it after every change here, in another window or by an action. */
export function useDb(): AppDb { useSyncExternalStore(db.subscribe, () => db.version); return db; }
