// What a screen reader is told of the teammates at the item in front, as a pure function (docs/design/collaboration-framework.md, "On the
// item itself"). The faces in the header come and go without a sound for those who see them; this is the same for those who hear.
//
// It is one sentence at a time and slow on purpose: who only passes by is not said, and neither is who is back after a moment.
import { openSays } from "./peopleHereLogic";

/** Here for this long before it is said, so that somebody going through a list says nothing, and several who come together are one sentence. */
export const JOIN_MS = 3000;
/** Gone for this long before it is said: a window reloaded or a heartbeat missed is no goodbye. */
export const LEAVE_MS = 10_000;
/** Back within this of a goodbye: they come and go, and that is not said again. */
export const QUIET_MS = 120_000;
/** One person's changes to the item are said at most this often. */
export const CHANGED_MS = 300_000;

interface At {
  name: string;
  here: boolean;
  /** They came, or went. */
  since: number;
  /** Counted as here in what was said. */
  told: boolean;
  /** Nothing is said of their coming and going: they are back after a moment, or something else says it. */
  mute: boolean;
  /** When their going was counted. */
  left?: number;
}
export type AtBook = ReadonlyMap<string, At>;

export interface Heard { book: AtBook; say: string; /** When to look again, if nothing happens before; null for never. */ next: number | null }

/**
 * One look at who is at the item. `quiet` names those something else speaks for, like the one this person follows. With `hold` nobody is
 * told anything (the screen is locked, or others see it): the times go on, and what still holds is said once it is over.
 */
export function hearItem(was: AtBook, here: readonly { id: string; name: string }[], now: number, { quiet = [], hold = false }: { quiet?: readonly string[]; hold?: boolean } = {}): Heard {
  const book = new Map(was), ids = new Set(here.map((p) => p.id)), came: At[] = [], went: At[] = [];
  let next: number | null = null;
  const wait = (at: number) => { next = next === null ? at : Math.min(next, at); };
  for (const p of here) {
    const a = was.get(p.id);
    book.set(p.id, a?.here ? { ...a, name: p.name } : { name: p.name, here: true, since: now, told: a?.told ?? false, mute: a?.mute ?? false, ...(a?.left !== undefined ? { left: a.left } : {}) });
  }
  for (const [id, a] of book) if (a.here && !ids.has(id)) book.set(id, { ...a, here: false, since: now });
  for (const [id, a] of book) {
    if (a.here === a.told) {
      if (a.here) continue;
      // Not here, and known not to be: remembered for a while, so that a quick return is no news.
      if (a.left === undefined || now - a.left >= QUIET_MS) book.delete(id); else wait(a.left + QUIET_MS);
      continue;
    }
    if (hold) continue;
    const due = a.since + (a.here ? JOIN_MS : LEAVE_MS);
    if (now < due) { wait(due); continue; }
    if (a.here) {
      const mute = quiet.includes(id) || (a.left !== undefined && now - a.left < QUIET_MS);
      book.set(id, { name: a.name, here: true, since: a.since, told: true, mute });
      if (!mute) came.push(a);
    } else {
      book.set(id, { ...a, told: false, left: now });
      wait(now + QUIET_MS);
      if (!a.mute) went.push(a);
    }
  }
  const say = [came.length ? `${openSays(came)}.` : "", went.length ? `${openSays(went).replace(/ (has|have) this open$/, went.length === 1 ? " no longer has this open" : " no longer have this open")}.` : ""];
  return { book, say: say.filter(Boolean).join(" "), next };
}

/** "Priya changed this", or what the app said they did: "Priya added a card". */
export const changedSays = (e: { by: { name: string }; did: readonly string[] }): string => `${e.by.name} ${e.did.at(-1) ?? "changed this"}.`;
