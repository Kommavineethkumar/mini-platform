// An import on an organisation's board. The portal has no import, so each task is made the way a person makes one, one after
// another, and what was made is noted on this device after every single one. Taking it back deletes them one after another too,
// each through the portal's own reviewed deletion, so a task somebody changed in that moment stays. No window in here.
import { type ImportRecord, type NewCard, type Plan, planOf, type TakenBack } from "./bringPlan";
import type { Left } from "./bringBasket";
import { IMPORT_VIA, knownOn } from "./bringBoard";
import { explain } from "./core";
import type { Task } from "./core";
import type { BoardApi } from "./portal";
import type { KvStore } from "./personal";
import { mayHaveSaved } from "./severalTasks";

/** Tasks one import adds to a shared board. The same file again goes on where it stopped. */
export const TEAM_MAX = 200;
const IMPORTS_KEPT = 15;

export interface Made { id: string; key: string; /** The board's stamp on it when it was made. */ at: number }
export interface TeamImport extends ImportRecord { tasks: Made[] }
const keyOf = (board: string): string => `brought:${board}`;

const isMade = (v: unknown): v is Made => { const m = v as Made | null; return typeof m === "object" && m !== null && typeof m.id === "string" && typeof m.key === "string" && typeof m.at === "number"; };
const isImport = (v: unknown): v is TeamImport => { const r = v as TeamImport | null; return typeof r === "object" && r !== null && typeof r.id === "string" && typeof r.from === "string" && typeof r.at === "number" && Array.isArray(r.tasks) && r.tasks.every(isMade); };
export async function teamImports(store: KvStore, board: string): Promise<TeamImport[]> {
  const got = await store.get<unknown>(keyOf(board));
  return Array.isArray(got) ? got.filter(isImport) : [];
}
/** Keeps one import's note as it is now; without tasks it is forgotten. */
async function note(store: KvStore, board: string, r: TeamImport): Promise<void> {
  const rest = (await teamImports(store, board)).filter((x) => x.id !== r.id);
  await store.set(keyOf(board), r.tasks.length ? [{ ...r, count: r.tasks.length }, ...rest].slice(0, IMPORTS_KEPT) : rest);
}

export function planOnTeam(cards: readonly NewCard[], left: readonly Left[], tasks: readonly Task[], imports: readonly TeamImport[]): Plan {
  const here = new Set(tasks.map((t) => t.id)), notes = imports.flatMap((r) => r.tasks.filter((m) => here.has(m.id))), noted = new Set(notes.map((m) => m.key)), ids = new Set(notes.map((m) => m.id)), same = knownOn(tasks);
  // One whose answer was lost has no note, but it carries Board's own mark and the same words. One with a note is known by its
  // key alone: a file may well hold another "Follow up".
  const unnoted = new Set(tasks.filter((t) => t.via === IMPORT_VIA && !ids.has(t.id)).map((t) => `${t.title}\n${t.notes}`));
  let n = 0;
  return planOf(cards, left, (c) => noted.has(c.key) || same(c) || unnoted.has(`${c.title}\n${c.notes.trimEnd()}`), () => ++n <= TEAM_MAX, "later");
}

export interface TeamRun {
  store: KvStore; board: string;
  /** Goes on until this says so; the one under way is finished first. */
  stopped: () => boolean;
  progress: (done: number, of: number) => void;
}
export interface TeamAdd extends TeamRun {
  add: (card: NewCard) => Promise<Task>;
  /** The board as it is now. */
  read: () => Promise<Task[]>;
  found: (t: Task) => void;
  meId: string;
}
export interface TeamAdded { record: TeamImport; /** The board turned these down, and why. */ refused: { title: string; why: string }[]; /** Why it stopped before the end. */ error: string | null }

export async function addToTeam(cards: readonly NewCard[], from: string, now: number, o: TeamAdd): Promise<TeamAdded> {
  const record: TeamImport = { id: `imp_${now.toString(36)}`, from: from.slice(0, 120), at: now, count: 0, tasks: [] };
  const out: TeamAdded = { record, refused: [], error: null };
  const before = new Set((await o.read()).map((t) => t.id));
  const keep = async (card: NewCard, t: Task): Promise<void> => {
    before.add(t.id);
    record.tasks.push({ id: t.id, key: card.key, at: t.updatedAt });
    record.count = record.tasks.length;
    await note(o.store, o.board, record);
  };
  for (const [i, card] of cards.entries()) {
    if (o.stopped()) break;
    o.progress(i, cards.length);
    try { await keep(card, await o.add(card)); }
    catch (e) {
      if (mayHaveSaved(e)) {
        // The answer was lost. Look before saying anything: it may be there.
        const now_ = await o.read().catch(() => null);
        const there = now_?.find((t) => !before.has(t.id) && t.title === card.title && t.column === card.column && (!o.meId || t.createdBy?.id === o.meId));
        if (there) { o.found(there); await keep(card, there); continue; }
        out.error = now_ ? `“${card.title}” was not added. ${explain(e)}` : `“${card.title}” may not have been added, and the board could not be read to see. Import the file again later: what is there is not added twice.`;
        break;
      }
      // Turned down for what it says: the others may be fine.
      if ((e as { code?: unknown } | null)?.code === "invalid_input") { out.refused.push({ title: card.title, why: explain(e) }); continue; }
      out.error = explain(e);
      break;
    }
  }
  return out;
}

export interface TeamBack extends TakenBack { from: string; error: string | null; /** Not reached: they can still be taken back. */ rest: number }
export async function takeBackTeam(record: TeamImport, o: TeamRun & { api: Pick<BoardApi, "board" | "previewDeletion" | "deleteReviewedTask">; keep: (task: string) => boolean; gone: (task: string) => void }): Promise<TeamBack> {
  const { previewDeletion, deleteReviewedTask } = o.api, out: TeamBack = { removed: 0, kept: 0, from: record.from, error: null, rest: 0 };
  if (!previewDeletion || !deleteReviewedTask) return { ...out, rest: record.tasks.length, error: "This board cannot take back several tasks at once. Delete them one by one." };
  const now = new Map((await o.api.board()).tasks.map((t) => [t.id, t]));
  let left = [...record.tasks];
  const total = left.length;
  for (const made of record.tasks) {
    if (o.stopped()) break;
    o.progress(total - left.length, total);
    const t = now.get(made.id);
    if (t && (t.updatedAt !== made.at || t.commentCount > 0 || o.keep(t.id))) out.kept++;
    else if (t) {
      try {
        const review = await previewDeletion(t.id);
        if (review.commentCount > 0 || review.title !== t.title) out.kept++;
        else { await deleteReviewedTask(t.id, review.reviewedDeletion); out.removed++; o.gone(t.id); }
      } catch (e) {
        const code = (e as { code?: unknown } | null)?.code;
        if (code === "conflict") out.kept++; // changed in this moment
        else if (code !== "not_found") { out.error = explain(e); break; }
      }
    }
    left = left.filter((m) => m !== made);
    await note(o.store, o.board, { ...record, tasks: left });
  }
  out.rest = left.length;
  return out;
}
