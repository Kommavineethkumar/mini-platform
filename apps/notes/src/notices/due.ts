// What a person is still to be told, kept on this device from the moment it is written until the message is on its way: Notes can
// be closed in between. One key for each, so two windows never write over each other's. Only what names it is kept,
// never the words: the notice is made again from the comment itself, if that is still there.
import { mini } from "@mini/sdk";
import { shortHash } from "@mini/types/itemDiscussion";

const PREFIX = "notice-due:";
/** Older than this, it is no news any more and is let go. */
export const DUE_MS = 86_400_000;
interface Due { v: 1; seed: string; at: number }

/** Where what is due from one person's writing in one room is kept. */
export const dueAt = (room: string, me: string): string => `${PREFIX}${shortHash(`${room} ${me}`)}:`;
const keyOf = (at: string, seed: string): string => at + shortHash(seed);

export function keepDue(at: string, seed: string): void {
  void Promise.resolve().then(() => mini.kv.set(keyOf(at, seed), { v: 1, seed, at: Date.now() } satisfies Due)).catch(() => { /* told while Notes stays open, as ever */ });
}
export function dropDue(at: string, seed: string): void {
  void Promise.resolve().then(() => mini.kv.delete(keyOf(at, seed))).catch(() => { /* let go of another day */ });
}
/** What was left when Notes was closed, a day old at most; what is older goes. */
export async function readDue(at: string, now = Date.now()): Promise<string[]> {
  const out: string[] = [];
  for (const key of await mini.kv.list(at)) {
    const d = await mini.kv.get<Partial<Due> | null>(key);
    if (d?.v === 1 && typeof d.seed === "string" && typeof d.at === "number" && d.at <= now && now - d.at <= DUE_MS) out.push(d.seed);
    else await mini.kv.delete(key);
  }
  return out;
}
