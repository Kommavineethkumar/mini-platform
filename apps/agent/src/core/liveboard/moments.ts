// Live board: moments of a run that the person can go back to. Canvas keeps how a chat's board looked; this keeps what the run was doing
// then, how far the chat's history went, and the picture as the Agent had it, so that another way can be tried from there in a chat of its own.
import type { AgentStore } from "../store";
import { K } from "../store";
import type { Conversation, KvStore, Run } from "../types";
import { forkConversation, type ForkResult } from "../branch";
import type { StopPoint } from "./gates";
import type { LiveBoardDoc, LiveBoardState } from "./types";

/** The part of a drawing that another run can go on from. */
export type BoardSeed = Pick<LiveBoardDoc, "title" | "steps" | "board"> & { from: { conversationId: string; at: number } };
export interface Moment {
  id: string; at: number;
  /** What it was doing, in a few words. */
  text: string;
  /** How many messages the chat's history held, and after how many compactions. */
  n: number; gen: number;
  /** Its picture in `docs`. */
  doc: number;
  /** Noted in the middle of a turn. The next note of the same picture knows more of the chat, and takes its place. */
  early?: true;
  /** The stop points that were down. */
  gates?: StopPoint[];
}
export interface MomentBook { moments: Moment[]; docs: string[] }

const MAX_MOMENTS = 40, MAX_BYTES = 300_000, WORDS = 80;
const short = (s: string): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > WORDS ? `${t.slice(0, WORDS - 1)}…` : t; };
const size = (b: MomentBook): number => b.docs.reduce((n, d) => n + d.length, 0);

/** What a run was doing when it stood like this. */
export function doingWords(run: Pick<Run, "steps">, before: LiveBoardDoc | undefined, now: LiveBoardDoc): string {
  const was = new Map(before?.steps.map((s) => [s.id, s.status])), turned = (to: string) => now.steps.find((s) => s.status === to && was.get(s.id) !== to);
  const doing = turned("doing"), done = turned("done");
  if (doing) return short(doing.text);
  if (done) return short(`Done: ${done.text}`);
  if (now.board && !before?.board) return "Drew the board";
  if (JSON.stringify(now.board) !== JSON.stringify(before?.board)) return "Changed the board";
  const last = run.steps.filter((s) => s.kind === "tool" && !s.virtual).at(-1);
  return last ? short(last.title) : "Started";
}

/** The book with one more moment, thinned from its oldest end to what one record may hold. The same book when the board says nothing new. */
export function addMoment(book: MomentBook, m: Omit<Moment, "doc">, doc: LiveBoardDoc): MomentBook {
  const seed = JSON.stringify({ title: doc.title, steps: doc.steps, ...(doc.board ? { board: doc.board } : {}) }), at = book.docs.lastIndexOf(seed);
  const last = book.moments.at(-1);
  if (last && at === last.doc) return last.early && !m.early ? { ...book, moments: [...book.moments.slice(0, -1), { ...m, id: last.id, at: last.at, text: last.text, doc: at }] } : book;
  const next: MomentBook = { docs: at >= 0 ? [...book.docs] : [...book.docs, seed], moments: [...book.moments, { ...m, doc: at >= 0 ? at : book.docs.length }] };
  while (next.moments.length > 1 && (next.moments.length > MAX_MOMENTS || size(next) > MAX_BYTES)) {
    // The first one stays: where it began is worth going back to.
    const [gone] = next.moments.splice(1, 1);
    if (!next.moments.some((x) => x.doc === gone.doc)) { next.docs.splice(gone.doc, 1); next.moments = next.moments.map((x) => (x.doc > gone.doc ? { ...x, doc: x.doc - 1 } : x)); }
  }
  return next;
}

export async function readMoments(kv: KvStore, runId: string): Promise<MomentBook> {
  const v = await kv.get<MomentBook>(K.moments(runId));
  return v && Array.isArray(v.moments) && Array.isArray(v.docs) ? v : { moments: [], docs: [] };
}

/** The chat still holds everything it knew then: nothing of it was summed up or cut away since. */
const whole = (conv: Conversation, m: Moment): boolean => m.gen === (conv.compactions ?? 0) && m.n <= conv.history.length;
const RUNS = 12;
export interface MomentRow { id: string; task: string; at: number; text: string; /** Another way can be tried from here. */ open: boolean }
export async function listMoments(kv: KvStore, conv: Conversation): Promise<MomentRow[]> {
  const runs = conv.items.flatMap((i) => (i.kind === "run" ? [i.runId] : [])).slice(-RUNS), books = await Promise.all(runs.map((id) => readMoments(kv, id)));
  return books.flatMap((b, i) => b.moments.map((m) => ({ id: m.id, task: runs[i], at: m.at, text: m.text, open: whole(conv, m) }))).sort((a, b) => a.at - b.at);
}

/** A new chat that knows what this one knew at that moment, with the board as it was. The first chat is left as it is. */
export async function forkAtMoment(store: AgentStore, kv: KvStore, conversationId: string, at: { task: string; moment: string }, o: { title?: string; now: number; newId: (prefix: string) => string }): Promise<ForkResult> {
  const conv = await store.getConversation(conversationId);
  if (!conv) return { ok: false, reason: "not_found" };
  const i = conv.items.findIndex((x) => x.kind === "run" && x.runId === at.task), book = i < 0 ? undefined : await readMoments(kv, at.task), m = book?.moments.find((x) => x.id === at.moment);
  if (!book || !m) return { ok: false, reason: "item_not_found" };
  if (!whole(conv, m)) return { ok: false, reason: "compacted" };
  const seed = { ...(JSON.parse(book.docs[m.doc]) as Omit<BoardSeed, "from">), from: { conversationId, at: m.at } };
  const note = { kind: "note" as const, id: o.newId("note"), at: o.now, text: `Another way, from "${conv.title}" as it was at: ${m.text}. Files that were changed after that are as they are now.` };
  return forkConversation(store, conversationId, { now: o.now, newId: o.newId, ...(o.title ? { title: o.title } : {}), cut: { items: [...conv.items.slice(0, i), note], history: conv.history.slice(0, m.n), boardSeed: seed, gates: m.gates ?? [] } });
}

/** The state a run starts its drawing from, so that its own checklist takes the steps over. */
export const seedState = (seed: BoardSeed): Pick<LiveBoardState, "origin"> & { doc: Pick<LiveBoardDoc, "title" | "steps" | "board"> } => ({
  doc: { title: seed.title, steps: seed.steps, ...(seed.board ? { board: seed.board } : {}) },
  origin: Object.fromEntries(seed.steps.map((s) => [s.id, "todo" as const])),
});
export const seedWords = "This chat goes on from an earlier moment of another one, to try another way. The board is as it was then. Follow what the person asks now, and change the board where the new way differs. Files may have changed since: look before you rely on them.";
