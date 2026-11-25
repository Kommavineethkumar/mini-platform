// A list a bot keeps (its triggers, its handoffs) is written as a whole, so a person's edit of it must not flatten what
// changed in it elsewhere since. These are the pure parts of that: what a person changed is kept as the list they
// started from and the list they have now, and `layOver` lays exactly that difference over the list as it is when they
// save. Items are told apart by their `id`.

type Item = { id: string };

/** One person's unsaved edit of a list: the list as it was when they began, and the list they have made of it. */
export type ListEdit<T extends Item> = { was: T[]; list: T[] };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The fields of an item that differ between two copies of it. */
function changedFields<T extends Item>(was: T, now: T): (keyof T)[] {
  const keys = new Set([...Object.keys(was), ...Object.keys(now)]) as Set<keyof T>;
  return [...keys].filter((k) => !same(was[k], now[k]));
}

/**
 * The list as it is now with this person's changes laid over it: what they removed is removed, a field they changed
 * is changed on the item as it is now (a field they did not touch stays as it is now), what they added is appended
 * after it, and an item that is gone from the list is not brought back by an edit. At most `max` items are kept;
 * `left` is whatever they added that no longer fits.
 */
export function layOver<T extends Item>(was: readonly T[], draft: readonly T[], now: readonly T[], max: number): { list: T[]; left: T[] } {
  const wasById = new Map(was.map((x) => [x.id, x]));
  const draftById = new Map(draft.map((x) => [x.id, x]));
  const list = now.filter((x) => !wasById.has(x.id) || draftById.has(x.id)).map((x) => {
    const before = wasById.get(x.id);
    const after = draftById.get(x.id);
    if (!before || !after) return x;
    const next = { ...x };
    for (const k of changedFields(before, after)) {
      if (k in after) next[k] = after[k];
      else delete next[k];
    }
    return next;
  });
  const have = new Set(list.map((x) => x.id));
  const added = draft.filter((x) => !wasById.has(x.id) && !have.has(x.id));
  const room = Math.max(0, max - list.length);
  return { list: [...list, ...added.slice(0, room)], left: added.slice(room) };
}

/** The list a person sees: their edit laid over the list as it is now, or the list itself when they have not edited it. */
export function shownList<T extends Item>(edit: ListEdit<T> | undefined, now: readonly T[]): T[] {
  return edit ? layOver(edit.was, edit.list, now, Number.POSITIVE_INFINITY).list : [...now];
}

/**
 * The edit after one more change: the list as it is now becomes what the person started from (so it carries what
 * changed elsewhere), and `change` is made to the list they see, which is that list with their earlier changes on it.
 */
export function editList<T extends Item>(edit: ListEdit<T> | undefined, now: readonly T[], change: (shown: T[]) => T[]): ListEdit<T> {
  return { was: [...now], list: change(shownList(edit, now)) };
}

/** Whether the list a person sees differs from the list as it is now. */
export function listChanged<T extends Item>(edit: ListEdit<T> | undefined, now: readonly T[]): boolean {
  return !!edit && !same(shownList(edit, now), now);
}

/**
 * The list to write when the person saves: their edit laid over the list as it is now, or nothing when there is
 * nothing to write. It says so, in words, when what they added no longer fits under the limit.
 */
export function listToWrite<T extends Item>(edit: ListEdit<T> | undefined, now: readonly T[], max: number, what: string): T[] | undefined {
  if (!edit) return undefined;
  const { list, left } = layOver(edit.was, edit.list, now, max);
  if (left.length) throw new Error(`Something else filled the list first: a bot holds at most ${max} ${what}.`);
  return same(list, now) ? undefined : list;
}
