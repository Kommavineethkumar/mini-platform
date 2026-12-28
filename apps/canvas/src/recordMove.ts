// A record of an app the team made, as a card of a board (things.ts `record`): how it is now, from what Mini read for this person
// (`mini.shared.look`), and its status changed from the card (`mini.shared.set`). The value it had is sent with the new one, so what a
// teammate set in the meantime stays, also for Undo. Mini decides who may change it: someone who may only look has nothing to choose from.
import { mini } from "@mini/sdk";
import { type Looked, lookedWhy, type RecordCard, recordLine, withChoice } from "@mini/types/recordCard";
import type { TaskColumn, TaskMoves } from "./taskMove";
import { keptOn, oneTitle, recordApp, type KnownThing, type RecordThing, type ThingPlace, type ThingState } from "./things";

/** Whether this Mini can say how a record is. An older one does not. */
export const recordsHere = (): boolean => { try { return typeof (mini.shared as Partial<typeof mini.shared> | undefined)?.look === "function"; } catch { return false; /* not hosted yet */ } };

const idOf = (value: unknown): string => JSON.stringify(value ?? null);
/** What its status can be, as columns are for a task; none for someone who may only look. */
function movesOf(r: RecordCard): TaskMoves | null {
  const s = r.status;
  return s?.choices.length ? { at: idOf(s.value), columns: s.choices.map((c) => ({ id: idOf(c.value), name: c.label, ...(c.done ? { done: true as const } : {}) })) } : null;
}
export function recordNow(r: RecordCard, now: number): KnownThing {
  const moves = movesOf(r);
  return { is: "known", title: oneTitle(r.title), line: recordLine(r, now), record: r, ...(r.status?.label ? { state: r.status.label } : {}), ...(r.status?.done ? { done: true as const } : {}), ...(moves ? { moves } : {}) };
}
export function lookedState(t: RecordThing, l: Looked, now: number): ThingState {
  if (l.is === "here") return recordNow(l.record, now);
  if (l.is === "gone") return { is: "gone" };
  return { is: "unread", why: lookedWhy(l, recordApp(t)), ...(l.is === "noApp" ? { off: true as const } : {}), ...(l.is === "closed" ? { shut: true as const } : {}), ...(l.is === "away" && l.record ? { was: recordNow(l.record, now) } : {}) };
}

/** The card once its status is this, until the record is read again. */
export function recordTo(state: KnownThing, to: TaskColumn): KnownThing {
  const { done: _, state: __, ...rest } = state, value = state.record?.status?.choices.find((c) => idOf(c.value) === to.id), at = { ...(state.moves as TaskMoves), at: to.id };
  return { ...rest, moves: at, ...(value && state.record ? { record: withChoice(state.record, value) } : {}), ...(to.name ? { state: to.name } : {}), ...(to.done ? { done: true as const } : {}) };
}
/** Nothing: what a status that was never set goes back to. */
export const UNSET: TaskColumn = { id: "null", name: "" };

/** Why it was not set, in Mini's words, and whether somebody else changed it. */
export class NotSet extends Error { constructor(why: string, readonly moved: boolean) { super(why); this.name = "NotSet"; } }
export async function setStatus(t: RecordThing, field: string, to: string, from: string): Promise<void> {
  const r = await mini.shared.set({ app: t.app, key: t.key, fields: { [field]: JSON.parse(to) }, expect: { [field]: JSON.parse(from) } });
  if (!r.ok) throw new NotSet(r.why, r.moved === true);
}

/** What a board keeps of its name: a board is read by everyone it is shared with, and not all of them may see the record. */
export const keptTitle = (r: RecordCard): string => oneTitle(r.limited ? `A record in ${r.appName}` : r.title);
/** The card of a record, as it goes on this board. */
export const recordThing = (r: RecordCard, here: ThingPlace, shared: ThingPlace | null): RecordThing =>
  keptOn({ kind: "record", app: r.app, key: r.key, from: r.appName, title: keptTitle(r), place: { workspace: here.workspace } }, shared) as RecordThing;
/** What these records are called, each by its app and key, for ones that came as a link. */
export async function recordNames(things: readonly RecordThing[]): Promise<ReadonlyMap<string, RecordCard>> {
  const looked = !recordsHere() ? null : await mini.shared.look(things.map(({ app, key }) => ({ app, key }))).catch(() => null);
  return new Map((looked ?? []).flatMap((l) => { const r = l.is === "here" || l.is === "away" ? l.record : undefined; return r ? [[`${r.app} ${r.key}`, r] as const] : []; }));
}
