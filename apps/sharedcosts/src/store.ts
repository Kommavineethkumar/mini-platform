// Storage. `group:<id>` holds a group and its sums, `costs:<id>:<month>` its entries of one month, `trash:<id>` what was
// deleted lately, `me` the name the person goes by in a text for others. A list of groups reads the group records alone. Every
// change to a group reads all of it, works out its sums again, and is written in one step, only if the group did not change
// meanwhile; otherwise it starts again.
import type { WorkerCtx } from "@mini/sdk/worker";
import { monthOf } from "./days";
import { andWords, ENTRIES_MAX, type Entry, find, type Group, newestFirst, readEntry, readGroup, readMonth, sumsOf } from "./group";

const GROUP = "group:";
const groupKey = (id: string): string => GROUP + id;
const monthKey = (id: string, month: string): string => `costs:${id}:${month}`;
const trashKey = (id: string): string => `trash:${id}`;
const ME_KEY = "me";

/** Deleted groups and entries can come back this long. */
const KEEP_MS = 7 * 86_400_000;
const TRASH_MAX = 100;
const GROUPS_MAX = 300;
const TRIES = 5;
/** Storage takes values up to 1 MB. */
const MONTH_BYTES = 900_000;

export const refuse = (message: string, code = "invalid_input"): Error => Object.assign(new Error(message), { code });

export type Values = Record<string, unknown>;
export const getMany = async (ctx: WorkerCtx, keys: string[]): Promise<Values> => (await ctx.cap<{ values?: Values }>("storage.kv", "getMany", { keys })).values ?? {};
const swap = async (ctx: WorkerCtx, checks: Values, entries: Values, deleteKeys: string[]): Promise<boolean> =>
  (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { checks, entries, deleteKeys })).swapped === true;

/** Every group that is not deleted, the ones changed last first. */
export async function listGroups(ctx: WorkerCtx): Promise<Group[]> { return (await allGroups(ctx)).filter((g) => !g.deleted); }

async function allGroups(ctx: WorkerCtx): Promise<Group[]> {
  const { keys = [] } = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: GROUP });
  const values = keys.length ? await getMany(ctx, keys.slice(0, 500)) : {};
  return Object.values(values).flatMap((v) => readGroup(v) ?? []).sort((a, b) => b.changed - a.changed);
}

/** The group a name or an id means. Without one: the only group in use. */
export async function whichGroup(ctx: WorkerCtx, given: unknown): Promise<Group> {
  if (given !== undefined && typeof given !== "string") throw refuse("group is a group's name or id.");
  const all = await listGroups(ctx), used = all.filter((g) => !g.archived), names = (gs: readonly Group[]): string => andWords(gs.map((g) => `“${g.name}”`));
  if (!given?.trim()) {
    const [one] = used;
    if (one && used.length === 1) return one;
    throw refuse(used.length ? `Which group? There are ${names(used)}.` : "There is no group yet. Make one first, with the people who share the costs.");
  }
  const found = find(all, given), inUse = found.filter((g) => !g.archived), [one] = inUse.length ? inUse : found;
  if (!one) throw refuse(all.length ? `There is no group “${given}”. There are ${names(used.length ? used : all)}.` : "There is no group yet. Make one first, with the people who share the costs.", "not_found");
  if ((inUse.length || found.length) > 1) throw refuse(new Set(found.map((g) => g.name)).size > 1 ? `“${given}” could be ${found.map((g) => `“${g.name}”`).join(" or ")}. Give the full name.` : `There are several groups called “${one.name}”. Give the id: ${found.map((g) => `${g.id} (with ${andWords(g.people.filter((p) => !p.me).map((p) => p.name))})`).join(" or ")}.`);
  return one;
}

interface Trashed { at: number; entry: Entry }

/** A group with all its entries, as read, and what a change makes of it. */
export class Draft {
  group: Group;
  readonly trash: Trashed[];
  private readonly months = new Map<string, Entry[]>();
  private readonly touched = new Set<string>();

  constructor(group: Group, private readonly before: Values, readonly now: number) {
    this.group = group;
    for (const m of group.months) this.months.set(m, readMonth(before[monthKey(group.id, m)], m, group.people));
    const items = (before[trashKey(group.id)] as { items?: unknown } | undefined)?.items;
    this.trash = (Array.isArray(items) ? items : []).flatMap((t: { at?: unknown; entry?: unknown } | null) => { const entry = readEntry(t?.entry, group.people); return entry && typeof t?.at === "number" && t.at > now - KEEP_MS ? [{ at: t.at, entry }] : []; });
  }

  /** Newest first. */
  get entries(): Entry[] { return [...this.months.values()].flat().sort(newestFirst); }

  entry(id: string): Entry {
    const e = this.entries.find((x) => x.id === id);
    if (!e) throw refuse("That entry is not here any more.", "not_found");
    return e;
  }
  put(e: Entry): void {
    if (this.entries.length >= ENTRIES_MAX) throw refuse(`“${this.group.name}” is full: a group holds up to ${ENTRIES_MAX} entries. Settle it and start a new group.`, "conflict");
    const month = monthOf(e.date);
    this.touched.add(month);
    this.months.set(month, [...(this.months.get(month) ?? []), e]);
  }
  /** Many at once, as an import does: each on its own would sort all of them every time. */
  putAll(all: readonly Entry[]): void {
    if (this.entries.length + all.length > ENTRIES_MAX) throw refuse(`“${this.group.name}” would be too full: a group holds up to ${ENTRIES_MAX} entries.`, "conflict");
    for (const e of all) {
      const month = monthOf(e.date), there = this.months.get(month);
      this.touched.add(month);
      if (there) there.push(e); else this.months.set(month, [e]);
    }
  }
  takeAll(ids: ReadonlySet<string>): void {
    for (const [month, all] of this.months) if (all.some((e) => ids.has(e.id))) { this.touched.add(month); this.months.set(month, all.filter((e) => !ids.has(e.id))); }
  }
  /** Other values to write in the same step, each only if it still is what was read of it. */
  readonly beside: { checks: Values; entries: Values } = { checks: {}, entries: {} };
  take(e: Entry): void {
    const month = monthOf(e.date);
    this.touched.add(month);
    this.months.set(month, (this.months.get(month) ?? []).filter((x) => x.id !== e.id));
  }
  bin(e: Entry): void { this.trash.unshift({ at: this.now, entry: e }); this.trash.splice(TRASH_MAX); }
  unbin(id: string): Entry {
    const i = this.trash.findIndex((t) => t.entry.id === id), [t] = i < 0 ? [] : this.trash.splice(i, 1);
    if (!t) throw refuse("That entry can no longer be brought back.", "not_found");
    return t.entry;
  }

  /** The write: the group with its new sums, and the months that changed. */
  batch(): { entries: Values; deleteKeys: string[] } {
    const { id } = this.group, entries: Values = {}, deleteKeys: string[] = [];
    for (const m of this.touched) {
      const kept = (this.months.get(m) ?? []).sort(newestFirst);
      if (!kept.length) { this.months.delete(m); deleteKeys.push(monthKey(id, m)); continue; }
      entries[monthKey(id, m)] = { v: 1, entries: kept };
      if (JSON.stringify(entries[monthKey(id, m)]).length > MONTH_BYTES) throw refuse("That month is full. Settle this group and start a new one.", "conflict");
    }
    this.group = { ...this.group, months: [...this.months.keys()].sort(), sums: sumsOf(this.group, this.entries), changed: this.now };
    entries[groupKey(id)] = { v: 1, ...this.group };
    if (this.trash.length) entries[trashKey(id)] = { v: 1, items: this.trash };
    else if (this.before[trashKey(id)] !== undefined) deleteKeys.push(trashKey(id));
    return { entries, deleteKeys };
  }
}

/** Reads a group and all its entries as they are at one moment. */
async function load(ctx: WorkerCtx, id: string, deletedToo: boolean): Promise<{ draft: Draft; stored: unknown }> {
  let months: string[] = [];
  for (let i = 0; i < TRIES; i++) {
    const values = await getMany(ctx, [groupKey(id), trashKey(id), ...months.map((m) => monthKey(id, m))]);
    const stored = values[groupKey(id)], group = readGroup(stored);
    if (!group || (group.deleted && !deletedToo)) throw refuse("That group is not here any more.", "not_found");
    if (group.months.join() === months.join()) return { draft: new Draft(group, values, Date.now()), stored };
    months = group.months;
  }
  throw refuse("The group was changed from another place at the same moment. Try again.", "conflict");
}

export const open = async (ctx: WorkerCtx, id: string): Promise<Draft> => (await load(ctx, id, false)).draft;

/** Runs `work` on the group and writes the result in one step. `work` may run again, so it keeps nothing outside; what it gives
 *  back makes the answer, from the group as it was written. */
export async function change<T>(ctx: WorkerCtx, id: string, work: (d: Draft) => () => T, deletedToo = false): Promise<T> {
  for (let i = 0; i < TRIES; i++) {
    const { draft, stored } = await load(ctx, id, deletedToo);
    const answer = work(draft), { entries, deleteKeys } = draft.batch();
    // Every change writes the group's own record, so checking that one is checking all of it.
    if (await swap(ctx, { [groupKey(id)]: { present: true, value: stored }, ...draft.beside.checks }, { ...entries, ...draft.beside.entries }, deleteKeys)) return answer();
  }
  throw refuse("The group was changed from another place at the same moment. Try again.", "conflict");
}

export async function create(ctx: WorkerCtx, group: Group): Promise<void> {
  if ((await allGroups(ctx)).length >= GROUPS_MAX) throw refuse(`There can be up to ${GROUPS_MAX} groups. Delete one that is no longer needed.`, "conflict");
  if (!(await swap(ctx, { [groupKey(group.id)]: { present: false } }, { [groupKey(group.id)]: { v: 1, ...group } }, []))) throw refuse("The group could not be saved. Try again.", "conflict");
}

/** A new group that already has entries, written in one step. */
export async function createWith(ctx: WorkerCtx, group: Group, fill: (d: Draft) => void): Promise<Group> {
  if ((await allGroups(ctx)).length >= GROUPS_MAX) throw refuse(`There can be up to ${GROUPS_MAX} groups. Delete one that is no longer needed.`, "conflict");
  const draft = new Draft(group, {}, Date.now());
  fill(draft);
  const { entries, deleteKeys } = draft.batch();
  if (!(await swap(ctx, { [groupKey(group.id)]: { present: false }, ...draft.beside.checks }, { ...entries, ...draft.beside.entries }, deleteKeys))) throw refuse("The group could not be saved. Try again.", "conflict");
  return draft.group;
}

/** Lets go of groups that were deleted long enough ago. */
export async function sweep(ctx: WorkerCtx): Promise<void> {
  for (const g of await allGroups(ctx)) {
    if (g.deleted && g.deleted < Date.now() - KEEP_MS) await ctx.cap("storage.kv", "deleteMany", { keys: [...g.months.map((m) => monthKey(g.id, m)), trashKey(g.id), groupKey(g.id)] });
  }
}

export async function myName(ctx: WorkerCtx): Promise<string | null> {
  const v = (await getMany(ctx, [ME_KEY]))[ME_KEY] as { name?: unknown } | undefined;
  return typeof v?.name === "string" && v.name ? v.name : null;
}
export async function keepMyName(ctx: WorkerCtx, name: string): Promise<void> { await ctx.cap("storage.kv", "set", { key: ME_KEY, value: { v: 1, name } }); }
