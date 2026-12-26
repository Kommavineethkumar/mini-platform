// What "Back to work" keeps on this device: which tasks this person handed over and when, and whether the line about them was
// seen or put away. It lies in Board's own storage beside the other marks of the workspace that My tasks was open in; nobody
// else is told. What cannot be read or kept leaves the notes on the tasks to say it (cameBack.ts).
import { useEffect, useState } from "preact/hooks";
import { bare } from "./core";
import type { Ctx } from "./core";
import { NOTHING_KEPT, parseKept, type Remembered } from "./cameBack";
import { viewStore } from "./viewStore";

/** Two windows that write at the same moment: how often one of them starts over. */
const TRIES = 6;
type Where = Pick<Ctx, "account" | "org" | "workspace">;
const keyOf = (ctx: Where, meId: string): string => `teamboard.back.${JSON.stringify([bare(ctx.org), meId])}`;
const heard = new Set<() => void>();

export async function readKept(ctx: Where, meId: string): Promise<Remembered> {
  try { return parseKept(await viewStore(ctx.workspace).get(keyOf(ctx, meId)), Date.now()); } catch { return NOTHING_KEPT; }
}

async function write(ctx: Where, meId: string, change: (was: Remembered) => Remembered): Promise<void> {
  const store = viewStore(ctx.workspace), key = keyOf(ctx, meId);
  for (let i = 0; i < TRIES; i++) {
    const raw = await store.get(key), { given, shut } = change(parseKept(raw, Date.now()));
    const next = { given: Object.fromEntries(given.map((g) => [g.id, g.at])), shut };
    try { if (store.compareExchange) { if (await store.compareExchange(key, raw ?? undefined, next)) return; continue; } }
    catch (e) { if ((e as { code?: unknown } | null)?.code !== "unsupported") throw e; }
    await store.set(key, next);
    return;
  }
}
/** One write after another: tasks that go in one press are all kept. */
let last: Promise<void> = Promise.resolve();
export function keepBack(ctx: Where, meId: string, change: (was: Remembered) => Remembered): Promise<void> {
  last = last.then(() => write(ctx, meId, change)).catch(() => { /* the notes on the tasks still say it */ }).then(() => { for (const tell of heard) tell(); });
  return last;
}

/** What is kept, read again whenever this window keeps something. Undefined until it is known. */
export function useKept(ctx: Where, meId: string): Remembered | undefined {
  const [kept, setKept] = useState<Remembered>();
  useEffect(() => {
    if (!meId) return;
    let live = true;
    const read = () => void readKept(ctx, meId).then((now) => { if (live) setKept(now); });
    heard.add(read);
    read();
    return () => { live = false; heard.delete(read); };
  }, [ctx.account, ctx.org, ctx.workspace, meId]);
  return kept;
}
