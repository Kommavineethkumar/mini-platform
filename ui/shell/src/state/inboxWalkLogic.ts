// Going through the inbox one at a time, as pure functions (no signals, no fetch): the cards in their order, where the person is among
// them, what became of each, and the words at the end. `inboxWalk.ts` does the reading, the marking and the Undo.
//
// One rule: the card in front never changes under the person. What arrives while they go through joins at the end, also when it is
// about the same work as the card in front or as one that is done.

/** What became of a card. `out`: a poll or a look back that was taken out of the inbox and stays on Home. */
export type Did = "read" | "answered" | "snoozed" | "out";
export interface Stop {
  id: string;
  /** The work it is about (`workKey`), or the key of what was asked of everybody. */
  work: string;
  /** The unread notifications it holds. */
  keys: readonly string[];
  did?: Did | undefined;
  /** An answer is on its way: it stays until that is known. */
  asked?: true;
}
export interface Walk {
  stops: readonly Stop[];
  /** The card in front. */
  at: number;
  /** Past the last card: what was done is summed up. */
  over: boolean;
}
/** What is unread now, in the order of the inbox: what waits on the person first. */
export interface Unread { work: string; keys: readonly string[] }

export const NEW_WALK: Walk = { stops: [], at: 0, over: false };

/** Follow what is unread: what arrived joins at the end, and a card nobody got to goes when it was read somewhere else. */
export function follow(walk: Walk, unread: readonly Unread[]): Walk {
  const now = new Set(unread.flatMap((u) => u.keys)), front = walk.over ? undefined : walk.stops[walk.at];
  const stops = walk.stops.filter((s) => s === front || s.did || s.asked || s.keys.some((k) => now.has(k)));
  const same = new Map<string, number>();
  for (const s of walk.stops) same.set(s.work, (same.get(s.work) ?? 0) + 1);
  for (const u of unread) {
    const known = new Set(stops.filter((s) => s.work === u.work).flatMap((s) => s.keys)), keys = u.keys.filter((k) => !known.has(k));
    if (!keys.length) continue;
    const last = stops.map((s) => s.work).lastIndexOf(u.work), s = stops[last];
    // One that is still ahead takes the news in.
    if (s && !s.did && !s.asked && s !== front) { stops[last] = { ...s, keys: [...s.keys, ...keys] }; continue; }
    const n = same.get(u.work) ?? 0;
    same.set(u.work, n + 1);
    stops.push({ id: n ? `${u.work} ${n}` : u.work, work: u.work, keys });
  }
  if (stops.length === walk.stops.length && stops.every((s, i) => s === walk.stops[i])) return walk;
  return { ...walk, stops, at: front ? stops.indexOf(front) : Math.min(walk.at, Math.max(0, stops.length - 1)) };
}

/** One card on or back, whatever became of it. Past the last one is the end, and back from there the last card. */
export function step(walk: Walk, by: 1 | -1): Walk {
  if (walk.over) return by < 0 && walk.stops.length ? { ...walk, over: false, at: walk.stops.length - 1 } : walk;
  const at = walk.at + by;
  return at < 0 ? walk : at >= walk.stops.length ? { ...walk, over: true } : { ...walk, at };
}

/** What became of a card. Done with the one in front, the next that is not done comes, or the end. */
export function dealt(walk: Walk, id: string, did: Did): Walk {
  const i = walk.stops.findIndex((s) => s.id === id);
  if (i < 0) return walk;
  const stops = walk.stops.map((s, n) => (n === i ? { id: s.id, work: s.work, keys: s.keys, did } : s));
  if (walk.over || i !== walk.at) return { ...walk, stops };
  const at = stops.findIndex((s, n) => n > i && !s.did);
  return at < 0 ? { stops, at: i, over: true } : { stops, at, over: false };
}
/** An answer to this card went out, or did not (`false`). */
export const asking = (walk: Walk, id: string): Walk => ({ ...walk, stops: walk.stops.map((s) => (s.id === id && !s.did ? { ...s, asked: true as const } : s)) });
/** Taken back: the card is in front again, with nothing done to it. */
export function takenBack(walk: Walk, id: string): Walk {
  const at = walk.stops.findIndex((s) => s.id === id);
  return at < 0 ? walk : { stops: walk.stops.map((s, i) => (i === at ? { id: s.id, work: s.work, keys: s.keys } : s)), at, over: false };
}
export const leftOf = (walk: Walk): Stop[] => walk.stops.filter((s) => !s.did);
/** Go through what was left, from its first card. */
export function again(walk: Walk): Walk {
  const at = walk.stops.findIndex((s) => !s.did);
  return at < 0 ? walk : { ...walk, at, over: false };
}

/** "3 of 12". */
export const placeWords = (walk: Walk): string => `${walk.at + 1} of ${walk.stops.length}`;
/** How far the line above the cards is, from 0 to 1. */
export const partDone = (walk: Walk): number => (!walk.stops.length ? 0 : walk.over ? 1 : walk.at / walk.stops.length);

const SAY: Record<Did, string> = { read: "read", answered: "answered", out: "taken out", snoozed: "snoozed" };
/** "8 read, 2 answered, 2 snoozed". Empty when nothing was done. */
export function sumWords(walk: Walk): string {
  return (Object.keys(SAY) as Did[]).flatMap((d) => { const n = walk.stops.filter((s) => s.did === d).length; return n ? [`${n} ${SAY[d]}`] : []; }).join(", ");
}
