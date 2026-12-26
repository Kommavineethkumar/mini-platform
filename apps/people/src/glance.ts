// Whom the widget needs to read. A widget has 50 ms of processor time a run, and a card costs about 0.03 of it, so past `READ_ALL`
// cards the ones that are starred and the last ones added are kept by id under a key of their own, moved on with every change.
// It only says where to look: what the widget shows comes from the cards, so an id too many is left out there.
import type { WorkerCtx } from "@mini/sdk/worker";
import { erase, read, write } from "./store";
import type { Contact } from "./types";

const KEY = "glance";
/** Up to this many people the widget reads every card. */
export const READ_ALL = 400;
/** Starred ids that are kept: far more than a widget has rows, so that the ones it is a good time to call are among them. */
const STARRED = 200;
const LATELY = 6;

interface Look { starred: string[]; lately: string[] }
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);

async function lookOf(ctx: WorkerCtx): Promise<Look | null> {
  const v = await read(ctx, KEY) as Partial<Look> | null;
  return v && typeof v === "object" ? { starred: strings(v.starred), lately: strings(v.lately) } : null;
}

/** The ids to read of `ids`: all of them, or the ones that are kept. */
export async function idsToRead(ctx: WorkerCtx, ids: readonly string[]): Promise<readonly string[]> {
  if (ids.length <= READ_ALL) return ids;
  const kept = await lookOf(ctx);
  if (!kept) return ids.slice(0, READ_ALL);
  const here = new Set(ids);
  return [...new Set([...kept.starred, ...kept.lately])].filter((id) => here.has(id));
}

/** After a change: `cards` as they were and are, `count` people now. `everyone` is read only when nothing was kept before. */
export async function keepGlance(ctx: WorkerCtx, cards: readonly { id: string; before: Contact | null; next: Contact | null }[], count: number, everyone: () => Promise<Contact[]>): Promise<void> {
  if (!cards.length) return;
  const was = await lookOf(ctx);
  if (count <= READ_ALL) { if (was) await erase(ctx, KEY); return; }
  let look: Look;
  if (was) {
    const changed = new Set(cards.map((c) => c.id));
    const gone = new Set(cards.filter((c) => !c.next).map((c) => c.id));
    const fresh = cards.filter((c) => !c.before && c.next).slice(-LATELY).reverse();
    look = {
      starred: [...cards.filter((c) => c.next?.starred).map((c) => c.id), ...was.starred.filter((id) => !changed.has(id))],
      lately: [...new Set([...fresh.map((c) => c.id), ...was.lately.filter((id) => !gone.has(id))])],
    };
  } else {
    const all = await everyone();
    look = { starred: all.filter((c) => c.starred).map((c) => c.id), lately: [...all].sort((a, b) => b.createdAt - a.createdAt).map((c) => c.id) };
  }
  const next = { starred: look.starred.slice(0, STARRED), lately: look.lately.slice(0, LATELY) };
  if (JSON.stringify(next) !== JSON.stringify(was)) await write(ctx, KEY, next);
}
