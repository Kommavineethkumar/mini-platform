// An import on the personal board: the tasks and the record of them are written together, in one change of the board's one value,
// so an import is there in full or not at all. Taking it back removes the tasks nobody touched since. Pure on the board's state.
import { type NewCard, type Plan, planOf, type TakenBack } from "./bringPlan";
import type { Left } from "./bringBasket";
import { bare } from "./core";
import { type PersonalImport, type PersonalState, makeTask, taskId } from "./personal";

/** The writer of an imported task: not the person's own words, so one of their bots starts on it only when they say so. */
export const IMPORT_WRITER = "external:Imported file";
/** The same on a shared board: the portal is told that Board made it and not the person's own hand. */
export const IMPORT_VIA = "dev.mini.teamboard";
/** A value in storage holds 1 MB, and the whole board is one. An import leaves room to go on working. */
export const BOARD_BYTES = 900_000;
export const BOARD_TASKS = 2_000;
const IMPORTS_KEPT = 10;

/** Bytes of a text in UTF-8, counted without an encoder: the worker has none. */
export function bytesOf(text: string): number {
  let n = text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) continue;
    // A pair of halves is two units and four bytes.
    n += c < 0x800 || (c >= 0xd800 && c <= 0xdfff) ? 1 : 2;
  }
  return n;
}

/** What is on the board of a file already: tasks an earlier import made, and for Board's own file the very tasks it was made of. */
export function knownOn(tasks: readonly { id: string; brought?: { key: string } }[]): (card: Pick<NewCard, "key">) => boolean {
  const keys = new Set(tasks.flatMap((t) => [`mini:${t.id}`, ...(t.brought ? [t.brought.key] : [])]));
  return (card) => keys.has(card.key);
}

const taskFor = (s: PersonalState, ws: string, card: NewCard, by: string, now: number, seq: number, order: number, milestoneId: string | undefined) => makeTask(ws, taskId(now, seq), now, {
  title: card.title, column: card.column, order, notes: card.notes, due: card.due, labels: card.labels, fields: card.fields, writtenBy: [IMPORT_WRITER], brought: { by, key: card.key },
  ...(milestoneId ? { milestoneId } : {}),
});

/** What of these cards is new on this board, and what still fits. */
export function planOnBoard(s: PersonalState, ws: string, cards: readonly NewCard[], left: readonly Left[]): Plan {
  let bytes = bytesOf(JSON.stringify(s)) + 500, tasks = s.tasks.length;
  return planOf(cards, left, knownOn(s.tasks), (card) => {
    bytes += bytesOf(JSON.stringify(taskFor(s, ws, card, "imp_00000000000", Date.now(), 9999, 9999, "ms_00000000000000"))) + 1;
    return ++tasks <= BOARD_TASKS && bytes <= BOARD_BYTES;
  });
}

export interface ImportInto { cards: readonly NewCard[]; left: readonly Left[]; from: string; /** Keep them together under a milestone with this name. */ milestone?: string | undefined }
export interface Imported { id: string; plan: Plan }

/** Adds what is new. Planned again on the board as it is now, so a task added meanwhile is not added twice. */
export function importInto(s: PersonalState, ws: string, now: number, input: ImportInto): Imported {
  const plan = planOnBoard(s, ws, input.cards, input.left);
  const next = (): number => { s.seq += 1; return s.seq; };
  const id = `imp_${now.toString(36)}${next().toString(36)}`;
  if (!plan.add.length) return { id, plan };
  const title = input.milestone?.trim().slice(0, 120);
  let made: string | undefined, milestoneId = title ? s.milestones?.find((m) => m.status === "open" && m.title.toLowerCase() === title.toLowerCase())?.id : undefined;
  if (title && !milestoneId) {
    made = milestoneId = `ms_${now.toString(36)}${next().toString(36).padStart(3, "0")}`;
    s.milestones = [...(s.milestones ?? []), { id: made, workspaceId: bare(ws), projectId: null, title, description: "", dueDate: null, status: "open", createdAt: now, updatedAt: now }];
  }
  const ends = new Map<string, number>();
  for (const t of s.tasks) ends.set(t.column, Math.max(ends.get(t.column) ?? 0, t.order + 1));
  for (const card of plan.add) {
    const order = ends.get(card.column) ?? 0;
    ends.set(card.column, order + 1);
    s.tasks.push(taskFor(s, ws, card, id, now, next(), order, milestoneId));
  }
  const record: PersonalImport = { id, from: input.from.slice(0, 120), at: now, count: plan.add.length, ...(made ? { milestoneId: made } : {}) };
  s.imports = [record, ...(s.imports ?? [])].slice(0, IMPORTS_KEPT);
  return { id, plan };
}

/**
 * Removes what one import added. A task the person changed, moved, commented on, gave to someone or tied to another task is
 * theirs now and stays; so does one the caller names (`keep`: something is linked to it that the board itself does not hold).
 */
export function takeBack(s: PersonalState, id: string, keep: (task: string) => boolean = () => false): (TakenBack & { from: string }) | null {
  const record = s.imports?.find((r) => r.id === id);
  if (!record) return null;
  const mine = s.tasks.filter((t) => t.brought?.by === id), ids = new Set(mine.map((t) => t.id));
  const tied = new Set((s.deps ?? []).flatMap((d) => [d.taskId, d.dependsOn]).filter((t) => ids.has(t)));
  const gone = new Set(mine.filter((t) => t.updatedAt === t.createdAt && !t.commentCount && !t.work && !tied.has(t.id) && !keep(t.id)).map((t) => t.id));
  s.tasks = s.tasks.filter((t) => !gone.has(t.id));
  s.imports = s.imports?.filter((r) => r.id !== id);
  const { milestoneId } = record;
  if (milestoneId && !s.tasks.some((t) => t.milestoneId === milestoneId)) s.milestones = s.milestones?.filter((m) => m.id !== milestoneId || m.updatedAt !== m.createdAt);
  return { removed: gone.size, kept: mine.length - gone.size, from: record.from };
}
