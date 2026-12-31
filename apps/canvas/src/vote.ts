// Dot vote (Labs, `labsVote`, off by default): the quickest way for a group to choose. Someone starts a vote from the
// command menu and everyone on the board gets three dots; a click on a sticky note or shape gives it one of yours, and
// a second click takes it back. Until the starter shows the votes, each person sees only their own dots, so nobody
// follows the crowd; then every dot appears at once in its voter's colour, with a count, and the leaders are named.
// Nothing is written to the board: the vote travels in its starter's presence (`live.vote`) and each person's dots in
// their own (`live.ballot`), so it all goes when the starter ends it or leaves. Whoever only looks at another app for a while has not
// left (quietPeers.ts).
import type { CollabPeer } from "@mini/types";
import { isShapeId, type ShapeId } from "./model";

/** The Canvas app's own Labs switch (manifest setting `labsVote`): only an explicit `true` turns it on. */
export const voteLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsVote === true;

/** How many dots each person has. */
export const VOTE_DOTS = 3;
/** The most dots a vote can hand out, which is also the most a ballot may carry. */
export const VOTE_DOTS_MAX = 10;
/** The most voters' dots drawn on one shape; past this the count says the rest. */
export const VOTE_DOTS_SHOWN = 5;

/** What the starter's presence carries: when the vote began (their clock), how many dots each person has, and whether the votes are shown. */
export interface LiveVote { s: number; dots: number; shown: boolean }
/** What each voter's presence carries: which vote, and the shapes they gave a dot. */
export interface LiveBallot { v: string; picks: ShapeId[] }

type Peer = Pick<CollabPeer, "id" | "live"> & { name?: string; hue?: number };

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** A person's running vote, when their presence carries a well-formed one. */
export function liveVote(peer: Pick<CollabPeer, "live">): LiveVote | null {
  const v = (peer.live as { vote?: unknown } | null | undefined)?.vote as Partial<LiveVote> | null | undefined;
  if (!v || typeof v !== "object") return null;
  if (!finite(v.s) || v.s <= 0 || !finite(v.dots) || !Number.isInteger(v.dots) || v.dots < 1 || v.dots > VOTE_DOTS_MAX || typeof v.shown !== "boolean") return null;
  return { s: v.s, dots: v.dots, shown: v.shown };
}

/** A person's dots, when their presence carries a well-formed ballot: no repeats, no more than any vote hands out. */
export function liveBallot(peer: Pick<CollabPeer, "live">): LiveBallot | null {
  const b = (peer.live as { ballot?: unknown } | null | undefined)?.ballot as Partial<LiveBallot> | null | undefined;
  if (!b || typeof b !== "object" || typeof b.v !== "string" || b.v.length > 200 || !Array.isArray(b.picks)) return null;
  if (b.picks.length > VOTE_DOTS_MAX || !b.picks.every(isShapeId) || new Set(b.picks).size !== b.picks.length) return null;
  return { v: b.v, picks: [...b.picks] };
}

/** The name a vote goes by in ballots: who started it and when. */
export const voteKey = (by: string, s: number): string => `${by}:${s}`;

/** A new vote, from `now`; `s` only grows, so a reader never takes a new vote for an old one. */
export const newVote = (now: number, last = 0): LiveVote => ({ s: Math.max(now, last + 1), dots: VOTE_DOTS, shown: false });

/** The vote the board is running. */
export interface Running { key: string; by: string; who: string; hue: number; mine: boolean; s: number; dots: number; shown: boolean }

/**
 * The vote everyone takes part in: the one started first among mine and everyone's on the board (two people starting at
 * once settle on the same one). Null when there is none.
 */
export function runningVote(mine: LiveVote | null, self: { key: string; hue: number }, peers: readonly Peer[]): Running | null {
  const all: Running[] = [];
  if (mine) all.push({ key: voteKey(self.key, mine.s), by: self.key, who: "You", hue: self.hue, mine: true, ...mine });
  for (const p of peers) {
    const v = liveVote(p), by = p.id;
    if (v) all.push({ key: voteKey(by, v.s), by, who: p.name || "Someone", hue: p.hue ?? 0, mine: false, ...v });
  }
  all.sort((a, b) => a.s - b.s || a.by.localeCompare(b.by));
  return all[0] ?? null;
}

/** My dots after a click on `id`: a dot taken back if it had one, given if I have one left, else unchanged (`full`). */
export function togglePick(picks: readonly ShapeId[], id: ShapeId, dots: number): { picks: ShapeId[]; given: boolean; full: boolean } {
  if (picks.includes(id)) return { picks: picks.filter((p) => p !== id), given: false, full: false };
  if (picks.length >= dots) return { picks: [...picks], given: false, full: true };
  return { picks: [...picks, id], given: true, full: false };
}

/** Whether a shape of this kind takes a dot: anything on the board but a frame or a connector. */
export const votable = (kind: string | undefined): boolean => !!kind && kind !== "frame" && kind !== "connector" && kind !== "drawing";

/**
 * Everyone's dots in a vote, as one list of voters: mine first, then each other person's. Somebody who has the board open twice, on two
 * computers, is one voter with one person's dots, and every screen leaves out the same ones when there are more.
 */
export function voters(run: Running, mine: { hue: number; picks: readonly ShapeId[] }, peers: readonly Peer[], self?: string): { hue: number; picks: readonly ShapeId[] }[] {
  const me = { hue: mine.hue, given: [mine.picks] }, people = new Map<string, { hue: number; given: (readonly ShapeId[])[] }>();
  for (const p of peers) {
    const b = liveBallot(p);
    if (!b || b.v !== run.key) continue;
    const who = p.id === self ? me : people.get(p.id);
    if (who) who.given.push(b.picks);
    else people.set(p.id, { hue: p.hue ?? 0, given: [b.picks] });
  }
  const one = (given: readonly (readonly ShapeId[])[]) => { const had = given.filter((g) => g.length); return (had.length < 2 ? had[0] ?? [] : [...new Set(had.flat())].sort()).slice(0, run.dots); };
  return [me, ...people.values()].map(({ hue, given }) => ({ hue, picks: one(given) }));
}

/** How many people have given at least one dot. */
export const votedCount = (all: readonly { picks: readonly ShapeId[] }[]): number => all.filter((v) => v.picks.length > 0).length;

/** What the board draws on one shape. */
export interface VoteMark { id: ShapeId; hues: number[]; count: number; lead: boolean }

/**
 * The dots on the board: before the votes are shown, only mine (one dot each, in my colour); once shown, every voter's
 * dot on each shape, the count, and which shapes lead. Shapes that are gone are left out by `exists`.
 */
export function voteMarks(run: Running, all: readonly { hue: number; picks: readonly ShapeId[] }[], exists: (id: ShapeId) => boolean): VoteMark[] {
  const counted = run.shown ? all : all.slice(0, 1);
  const by = new Map<ShapeId, number[]>();
  for (const v of counted) for (const id of v.picks) if (exists(id)) by.set(id, [...(by.get(id) ?? []), v.hue]);
  const top = run.shown ? Math.max(0, ...[...by.values()].map((h) => h.length)) : 0;
  return [...by].map(([id, hues]) => ({ id, hues, count: hues.length, lead: top > 0 && hues.length === top }));
}

/** The shapes in order of dots, most first, ties kept in board order; only once shown. */
export function ranking(marks: readonly VoteMark[]): VoteMark[] {
  return [...marks].sort((a, b) => b.count - a.count);
}

/** What a screen reader hears when the votes are shown: the leaders by name, and how many dots each has. */
export function resultWords(marks: readonly VoteMark[], name: (id: ShapeId) => string): string {
  const top = ranking(marks).slice(0, 3);
  if (!top.length) return "Votes shown. Nobody gave a dot.";
  const dot = (n: number) => (n === 1 ? "1 dot" : `${n} dots`);
  return `Votes shown. ${top.map((m) => `${name(m.id)}, ${dot(m.count)}`).join("; ")}.`;
}

/** "2 dots left", "No dots left": how many of my dots I still have. */
export function dotsLeft(run: Pick<Running, "dots">, mine: number): string {
  const left = Math.max(0, run.dots - mine);
  return left === 0 ? "No dots left" : left === 1 ? "1 dot left" : `${left} dots left`;
}

/** The dots a person may know are on a shape, as it is drawn for them: their own while the vote runs, everyone's once shown. */
export function dotsOn(run: Pick<Running, "shown">, mark: Pick<VoteMark, "count" | "lead"> | undefined): string {
  if (!run.shown) return mark ? "with your dot" : "";
  return mark ? `${mark.count === 1 ? "1 dot" : `${mark.count} dots`}${mark.lead ? ", in the lead" : ""}` : "no dots";
}

/** The note's middle words: how many dots I have left before the votes are shown, and how many have voted. */
export function voteWords(run: Running, mine: number, voted: number): string {
  if (run.shown) return voted === 1 ? "1 person voted" : `${voted} people voted`;
  return `${dotsLeft(run, mine)} · ${voted === 1 ? "1 person" : `${voted} people`} voted`;
}
