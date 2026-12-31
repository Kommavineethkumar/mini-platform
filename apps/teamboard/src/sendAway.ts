// What waited on this device without a connection (offlineBoard.ts), sent while no board is open: Mini asks for it when it is back
// online (`teamboard.waiting.send.v1`). It goes out the way an open board sends it. What only a board does with a change that is
// saved, telling who follows the task and the automatic steps, is written down here and done when that board opens next.
import type { Happened } from "./autoStep";
import { type Heard, hearing } from "./follows";
import { noticing } from "./noticing";
import { type Me, offlineBoard, outOfIt } from "./offlineBoard";
import type { KvStore } from "./personal";
import type { BoardApi } from "./portal";

/** Where the waiting changes of a place's board are kept. */
export const waitingKey = (account: string, project: string): string => `teamboard.offline.${account}.${project || "workspace"}`;
const awayKey = (key: string) => `${key}/away`;
/** Older than this, nobody is told of a change any more. */
const KEEP_MS = 864e5, MAX = 100;

/** Sent with no board open. `sentAs`: the Portal's id of each task that was only here. */
export interface Away { at: number; heard: Heard[]; steps: Happened[]; sentAs: Record<string, string> }
export interface SentAway { sent: number; refused: number; left: number }

function awayOf(raw: unknown): Away {
  const a = raw as Partial<Away> | null | undefined;
  return a && typeof a.at === "number" && Array.isArray(a.heard) && Array.isArray(a.steps) && a.sentAs && typeof a.sentAs === "object" ? a as Away : { at: 0, heard: [], steps: [], sentAs: {} };
}

export async function sendAway(o: { api: BoardApi; store: KvStore; key: string; me: () => Promise<Me>; clock?: () => number; newId?: () => string }): Promise<SentAway> {
  const clock = o.clock ?? Date.now, raw = await o.store.get(o.key) as { ops?: { id?: unknown; kind?: unknown }[]; says?: unknown[]; refused?: unknown[] } | undefined;
  const ops = Array.isArray(raw?.ops) ? raw.ops : [], says = Array.isArray(raw?.says) ? raw.says.length : 0, before = Array.isArray(raw?.refused) ? raw.refused.length : 0;
  if (!ops.length && !says) return { sent: 0, refused: 0, left: 0 };
  const heard: Heard[] = [], steps: Happened[] = [];
  let sent = 0;
  const known = (id: string) => board.known(id);
  const board = offlineBoard(noticing(hearing(o.api, known, (h) => heard.push(h)), known, new Set(), (h) => steps.push(h)), { store: o.store, key: o.key, me: o.me, onSent: (n) => { sent = n; }, ...(o.clock ? { clock: o.clock } : {}), ...(o.newId ? { newId: o.newId } : {}) });
  try {
    try { await board.read(); }
    catch (e) { return outOfIt(e) ? { sent: 0, refused: Math.max(0, board.now().refused.length - before), left: board.now().count } : { sent: 0, refused: 0, left: ops.length + says }; } // still not reached: it waits on
    const now = board.now();
    const sentAs = Object.fromEntries(ops.flatMap((op) => { const id = typeof op.id === "string" ? op.id : "", to = id && board.sentAs(id); return to ? [[id, to]] : []; }));
    if (heard.length || steps.length || Object.keys(sentAs).length) {
      const was = awayOf(await o.store.get(awayKey(o.key))), old = clock() - was.at > KEEP_MS;
      await o.store.set(awayKey(o.key), { at: clock(), heard: [...(old ? [] : was.heard), ...heard].slice(-MAX), steps: [...(old ? [] : was.steps), ...steps].slice(-MAX), sentAs: { ...was.sentAs, ...sentAs } } satisfies Away);
    }
    return { sent, refused: Math.max(0, now.refused.length - before), left: now.count };
  } finally { board.close(); }
}

/** The Portal's id of each task that went out while no board was open, until somebody takes the rest (`takeAway`). */
export const sentAwayAs = (store: KvStore, key: string): Promise<Record<string, string>> => store.get(awayKey(key)).then((raw) => awayOf(raw).sentAs, () => ({}));

/** What was sent while no board was open, once: whoever asks first has it. */
export async function takeAway(store: KvStore, key: string, clock = Date.now): Promise<Away | null> {
  const raw = await store.get(awayKey(key)).catch(() => undefined);
  if (raw === undefined || raw === null) return null;
  const swap = store.compareExchange?.(awayKey(key), raw, null) ?? Promise.resolve(undefined);
  // An older host cannot swap: then the last of two windows that ask at the same moment may have it too.
  const mine = await swap.catch((e: unknown) => ((e as { code?: unknown } | null)?.code === "unsupported" ? undefined : false));
  if (mine === false) return null;
  if (mine === undefined) await store.set(awayKey(key), null);
  const a = awayOf(raw);
  return clock() - a.at > KEEP_MS ? { ...a, heard: [], steps: [] } : a;
}
