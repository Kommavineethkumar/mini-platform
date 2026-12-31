// Storage. `group:<id>` holds a group and its sums, `costs:<id>:<month>` its entries of one month, `trash:<id>` what was
// deleted lately, `me` the name the person goes by in a text for others. A list of groups reads the group records alone. Every
// change to a group reads all of it, works out its sums again, and is written in one step, only if the group did not change
// meanwhile; otherwise it starts again. A group a team shares is kept in the same way, but as a copy of what the team's rooms hold:
// only the open app changes it, there first (`TeamWriter`), and everything that reads groups finds the copy here. What a person's own
// group says about Spending stands apart for a shared one, in `mine:<id>`, and is put back in when the group is read.
import type { WorkerCtx } from "@mini/sdk/worker";
import { collabScopeKey } from "@mini/types";
import { isDay, monthOf, MONTHS } from "./days";
import { andWords, besideAll, besideIn, type Cost, ENTRIES_MAX, type Entry, find, freeName, type Group, type GroupPart, isPayment, newestFirst, PEOPLE_MAX, type Person, readEntry, readGroup, readMonth, readPeople, readSpent, sumsOf, unreadParts, unreadRows } from "./group";
import { changesFrom, LIST_ROOM, roomOf, same, TEAM_ENTRIES_MAX, type Whole } from "./team";

const GROUP = "group:";
const groupKey = (id: string): string => GROUP + id;
const monthKey = (id: string, month: string): string => `costs:${id}:${month}`;
const trashKey = (id: string): string => `trash:${id}`;
/** What only this person knows about a group a team shares: which of their shares are in Spending. It never goes to the team. */
const MINE = "mine:";
const mineKey = (id: string): string => MINE + id;
const ME_KEY = "me";

/** Deleted groups and entries can come back this long. */
const KEEP_MS = 7 * 86_400_000;
const TRASH_MAX = 100;
const GROUPS_MAX = 300;
const TRIES = 5;
/** Storage takes values up to 1 MB. */
const MONTH_BYTES = 900_000;

const BUSY = "The group was changed from another place at the same moment. Try again.";
export const refuse = (message: string, code = "invalid_input"): Error => Object.assign(new Error(message), { code });

/** What people owe is never begun again over something that could not be read: it is left as it is, and the person is told. */
const unreadable = (what: string): Error => refuse(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Shared costs, or a backup, may bring it back.`, "conflict");
const PARTS: Record<GroupPart, string> = { people: "The people of", months: "The costs of", team: "Who shares" };

/** What the open app adds to its own calls for a group a team shares (teamRooms.ts). The host's worker has none. */
export interface TeamWriter {
  /** Brings the copy kept here up to what the group's room holds now. */
  fresh(id: string): Promise<void>;
  /** Sends what a change came to, and keeps the result here. False when the group is not as `before` says any more. */
  commit(before: Whole, after: Whole): Promise<boolean>;
}
type Ctx = WorkerCtx & { team?: TeamWriter };

export const notRead = (g: Group): Error => refuse(`“${g.name}” was shared with ${g.team?.place ?? "you"} and has not been read on this computer yet. Open Shared costs while you are online.`, "conflict");

export type Values = Record<string, unknown>;
export const getMany = async (ctx: WorkerCtx, keys: string[]): Promise<Values> => (await ctx.cap<{ values?: Values }>("storage.kv", "getMany", { keys })).values ?? {};
const swap = async (ctx: WorkerCtx, checks: Values, entries: Values, deleteKeys: string[]): Promise<boolean> =>
  (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { checks, entries, deleteKeys })).swapped === true;

/** Every group that is not deleted, or those of `ids`, the ones changed last first. What a project shares is listed in that project alone. */
export async function listGroups(ctx: WorkerCtx, ids?: readonly string[]): Promise<Group[]> {
  const all = (await allGroups(ctx, ids)).filter((g) => !g.deleted && (!g.team || g.team.project === (ctx.context?.project ?? ""))), shared = all.filter((g) => g.team).map((g) => mineKey(g.id));
  const mine = shared.length ? await getMany(ctx, shared) : {};
  return all.map((g) => (g.team ? withMine({ group: g, entries: [] }, readMine(mine[mineKey(g.id)])).group : g));
}

/** Of `groups`, those that the workspace or project in front shares with the person still: a copy may stay here for a moment after that ended. */
export async function teamHere(ctx: WorkerCtx, groups: readonly Group[]): Promise<Group[]> {
  const { account, org, workspace, project } = ctx.context;
  if (!account) return [];
  const scope = collabScopeKey(project ? "project" : "workspace", { account, ...(org ? { orgId: org } : {}), workspaceId: workspace, ...(project ? { projectId: project } : {}) });
  const its = groups.filter((g) => g.team?.scope === scope), shut = (room: string): string => `collab/v1/t/${scope}/${room}/access-removed`;
  if (!its.length) return [];
  const values = await getMany(ctx, [shut(LIST_ROOM), ...its.map((g) => shut(roomOf(g.id)))]);
  return values[shut(LIST_ROOM)] === true ? [] : its.filter((g) => values[shut(roomOf(g.id))] !== true);
}

export async function allGroups(ctx: WorkerCtx, ids?: readonly string[]): Promise<Group[]> {
  const { keys = [] } = ids ? { keys: ids.map(groupKey) } : await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: GROUP });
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

/** The switch for Spending and what was written there, by the cost's id. */
interface Mine { spend?: string; spent: Map<string, NonNullable<Cost["spent"]>> }
function readMine(v: unknown): Mine {
  const { spend, spent } = (typeof v === "object" && v ? v : {}) as { spend?: unknown; spent?: unknown };
  return { ...(isDay(spend) ? { spend } : {}), spent: new Map(Object.entries(typeof spent === "object" && spent ? spent : {}).flatMap(([id, x]) => { const s = readSpent(x); return s ? [[id, s] as const] : []; })) };
}
const lostMine = (v: unknown): boolean => v !== undefined && v !== null && !(typeof v === "object" && !Array.isArray(v) && ["undefined", "object"].includes(typeof (v as { spent?: unknown }).spent));
const mineOf = ({ group, entries }: Whole): Mine => ({ ...(group.spend ? { spend: group.spend } : {}), spent: new Map(entries.flatMap((e) => (!isPayment(e) && e.spent ? [[e.id, e.spent] as const] : []))) });
function withMine({ group, entries }: Whole, m: Mine): Whole {
  return { group: m.spend ? { ...group, spend: m.spend } : group, entries: m.spent.size ? entries.map((e) => { const spent = m.spent.get(e.id); return spent && !isPayment(e) ? { ...e, spent } : e; }) : entries };
}
/** Changes what is kept in `mine:<id>`, from whatever it is by then. */
async function changeMine(ctx: WorkerCtx, id: string, work: (m: Mine) => Mine): Promise<void> {
  const key = mineKey(id);
  for (let i = 0; i < TRIES; i++) {
    const stored = (await getMany(ctx, [key]))[key];
    if (lostMine(stored)) throw unreadable("What you put into Spending from this group");
    const next = work(readMine(stored)), value = JSON.parse(JSON.stringify({ v: 1, spend: next.spend, spent: Object.fromEntries(next.spent) }));
    const empty = !next.spend && !next.spent.size;
    if (empty ? stored === undefined : same(stored, value)) return;
    if (await swap(ctx, { [key]: stored === undefined ? { present: false } : { present: true, value: stored } }, empty ? {} : { [key]: value }, empty ? [key] : [])) return;
  }
  throw refuse(BUSY, "conflict");
}
function mineChanges(before: Whole, after: Whole): { was: Mine; now: Mine; marks: string[] } | null {
  const was = mineOf(before), now = mineOf(after), marks = [...new Set([...was.spent.keys(), ...now.spent.keys()])].filter((k) => !same(was.spent.get(k), now.spent.get(k)));
  return was.spend === now.spend && !marks.length ? null : { was, now, marks };
}
/** Keeps what a change to a shared group did to it. */
async function keepMine(ctx: WorkerCtx, id: string, before: Whole, after: Whole): Promise<void> {
  const changes = mineChanges(before, after);
  if (!changes) return;
  const { was, now, marks } = changes;
  await changeMine(ctx, id, (m) => {
    const spent = new Map(m.spent);
    for (const k of marks) { const s = now.spent.get(k); if (s) spent.set(k, s); else spent.delete(k); }
    const spend = was.spend === now.spend ? m.spend : now.spend;
    return { ...(spend ? { spend } : {}), spent };
  });
}
/** Forgets shares of costs that a teammate deleted, once they are out of Spending. */
export const forget = (ctx: WorkerCtx, id: string, costs: ReadonlySet<string>): Promise<void> => changeMine(ctx, id, (m) => ({ ...m, spent: new Map([...m.spent].filter(([k]) => !costs.has(k))) }));

interface Trashed { at: number; entry: Entry; /** The currency its amounts are in, when the group has another one since. */ currency?: string; /** Those in it who were removed from the group since. */ people?: Person[] }
/** Everyone whom an entry names. */
export const inside = (e: Entry): string[] => (isPayment(e) ? [e.from, e.to] : [...[...e.paid, ...e.of].map(([p]) => p), ...(e.items?.flatMap((i) => i.for) ?? [])]);

/** A group with all its entries, as read, and what a change makes of it. */
export class Draft {
  group: Group;
  readonly trash: Trashed[];
  /** Costs of a shared group that a teammate deleted while my share of them was in Spending. */
  readonly orphans: string[] = [];
  private readonly months = new Map<string, Entry[]>();
  private readonly touched = new Set<string>();
  private readonly most: number;
  /** Rows of a month that cannot be read: they go along with it as they are. */
  private readonly odd = new Map<string, unknown[]>();
  /** What cannot be read at all, in words. While there is something, no entry and no sum is written. */
  private readonly lost: string[];
  private readonly lostParts: GroupPart[];
  private readonly oddTrash: unknown[];
  /** What a newer version wrote in the entries, the people and the group: it goes along wherever they are written again. */
  private readonly more = new Map<string, Values>();
  private readonly morePeople: Map<string, Values>;
  private readonly moreGroup: Values;

  constructor(group: Group, private readonly before: Values, readonly now: number) {
    this.group = group;
    this.most = group.team ? TEAM_ENTRIES_MAX : ENTRIES_MAX;
    this.lostParts = unreadParts(this.stored);
    this.moreGroup = besideIn(this.stored, group);
    this.morePeople = besideAll((this.stored as { people?: unknown } | undefined)?.people, group.people);
    this.lost = this.lostParts.map((p) => `${PARTS[p]} “${group.name}”`);
    for (const m of group.months) {
      const stored = before[monthKey(group.id, m)], odd = unreadRows(stored, m, group.people);
      const read = readMonth(stored, m, group.people);
      this.months.set(m, read);
      for (const [id, more] of besideAll((stored as { entries?: unknown } | undefined)?.entries, read)) this.more.set(id, more);
      if (!odd) this.lost.push(`The costs of ${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)} in “${group.name}”`); else if (odd.length) this.odd.set(m, odd);
    }
    if (group.team) {
      const mine = readMine(before[mineKey(group.id)]), all = new Set(this.entries.map((e) => e.id));
      this.group = withMine({ group, entries: [] }, mine).group;
      for (const [m, es] of this.months) this.months.set(m, withMine({ group, entries: es }, mine).entries);
      if (!group.team.unread) this.orphans.push(...[...mine.spent.keys()].filter((id) => !all.has(id)));
    }
    const items = (before[trashKey(group.id)] as { items?: unknown } | undefined)?.items;
    const read = new Set<unknown>();
    this.trash = (Array.isArray(items) ? items : []).flatMap((t: { at?: unknown; entry?: unknown; currency?: unknown; people?: unknown } | null) => { const gone = readPeople(t?.people).filter((p) => !group.people.some((x) => x.id === p.id)), entry = readEntry(t?.entry, [...group.people, ...gone]); if (entry) read.add(t); return entry && typeof t?.at === "number" && t.at > now - KEEP_MS ? [{ at: t.at, entry, ...(typeof t.currency === "string" ? { currency: t.currency } : {}), ...(gone.length ? { people: gone } : {}) }] : []; });
    this.oddTrash = (Array.isArray(items) ? items : []).filter((t: { at?: unknown; entry?: unknown } | null) => typeof t?.at === "number" && t.at > now - KEEP_MS && !read.has(t));
    for (const [id, more] of besideAll((Array.isArray(items) ? items : []).map((t: { entry?: unknown } | null) => t?.entry), this.trash.map((t) => t.entry))) if (!this.more.has(id)) this.more.set(id, more);
  }

  get lostMine(): boolean { return lostMine(this.before[mineKey(this.group.id)]); }
  /** The group's own record, as it was read. */
  get stored(): unknown { return this.before[groupKey(this.group.id)]; }
  /** For a change that puts something else in the place of all of it. */
  mustBeWhole(): void {
    const [lost] = this.lost;
    if (lost || this.odd.size) throw unreadable(lost ?? `Some costs in “${this.group.name}”`);
  }
  /** Newest first. */
  get entries(): Entry[] { return [...this.months.values()].flat().sort(newestFirst); }

  entry(id: string): Entry {
    const e = this.entries.find((x) => x.id === id);
    if (!e) throw refuse("That entry is not here any more.", "not_found");
    return e;
  }
  put(e: Entry): void {
    if (this.entries.length >= this.most) throw refuse(`“${this.group.name}” is full: ${this.group.team ? "a shared group" : "a group"} holds up to ${this.most} entries. Settle it and start a new group.`, "conflict");
    const month = monthOf(e.date);
    this.touched.add(month);
    this.months.set(month, [...(this.months.get(month) ?? []), e]);
  }
  /** Many at once, as an import does: each on its own would sort all of them every time. */
  putAll(all: readonly Entry[]): void {
    if (this.entries.length + all.length > this.most) throw refuse(`“${this.group.name}” would be too full: a group holds up to ${this.most} entries.`, "conflict");
    for (const e of all) {
      const month = monthOf(e.date), there = this.months.get(month);
      this.touched.add(month);
      if (there) there.push(e); else this.months.set(month, [e]);
    }
  }
  takeAll(ids: ReadonlySet<string>): void {
    for (const [month, all] of this.months) if (all.some((e) => ids.has(e.id))) { this.touched.add(month); this.months.set(month, all.filter((e) => !ids.has(e.id))); }
  }
  /** Other values to write in the same step, each only if it still is what was read of it. Not for a group a team shares: its room is another place. */
  readonly beside: { checks: Values; entries: Values } = { checks: {}, entries: {} };
  take(e: Entry): void {
    const month = monthOf(e.date);
    this.touched.add(month);
    this.months.set(month, (this.months.get(month) ?? []).filter((x) => x.id !== e.id));
  }
  bin(e: Entry): void { this.trash.unshift({ at: this.now, entry: e }); this.trash.splice(TRASH_MAX); }
  unbin(id: string): Entry {
    const i = this.entries.some((e) => e.id === id) ? -1 : this.trash.findIndex((t) => t.entry.id === id), t = this.trash[i], { name, currency } = this.group;
    if (!t) throw refuse("That entry can no longer be brought back.", "not_found");
    // 1,200 yen are not 1,200 dollars.
    if (t.currency && t.currency !== currency) throw refuse(`That was written down in ${t.currency}, and “${name}” is in ${currency} now. Change its currency back to ${t.currency} first.`, "conflict");
    if (this.group.people.length + (t.people?.length ?? 0) > PEOPLE_MAX) throw refuse(`A group can have up to ${PEOPLE_MAX} people, and this brings back ${andWords((t.people ?? []).map((p) => p.name))}.`, "conflict");
    this.trash.splice(i, 1);
    // Without them it would not add up, so they are back in the group as well.
    for (const { me: _me, ...p } of t.people ?? []) this.group = { ...this.group, people: [...this.group.people, { ...p, name: freeName(p.name, this.group.people.map((x) => x.name)) }] };
    return t.entry;
  }

  /** The write: the group with its new sums, and the months that changed. A quiet one keeps the group's place among the others. */
  batch(quiet = false): { entries: Values; deleteKeys: string[] } {
    const { id } = this.group, entries: Values = {}, deleteKeys: string[] = [], [lost] = this.lost, was = readGroup(this.stored);
    if (lost && (this.touched.size || this.lostParts.some((p) => !same(this.group[p] ?? null, was?.[p] ?? null)))) throw unreadable(lost);
    for (const m of this.touched) {
      const kept = [...(this.months.get(m) ?? []).sort(newestFirst).map((e) => this.whole(e)), ...(this.odd.get(m) ?? [])];
      if (!kept.length) { this.months.delete(m); deleteKeys.push(monthKey(id, m)); continue; }
      entries[monthKey(id, m)] = { v: 1, entries: kept };
      if (JSON.stringify(entries[monthKey(id, m)]).length > MONTH_BYTES) throw refuse("That month is full. Settle this group and start a new one.", "conflict");
    }
    this.group = { ...this.group, months: [...this.months.keys()].sort(), sums: lost && was ? was.sums : sumsOf(this.group, this.entries), changed: quiet ? this.group.changed + 1 : this.now };
    const people = this.group.people.map((p) => ({ ...this.morePeople.get(p.id), ...p }));
    entries[groupKey(id)] = { ...this.moreGroup, v: 1, ...this.group, people, ...Object.fromEntries(this.lostParts.map((p) => [p, (this.stored as Values)[p]])) };
    if (was && was.currency !== this.group.currency) for (const t of this.trash) t.currency ??= was.currency;
    const out = was?.people.filter((p) => !this.group.people.some((x) => x.id === p.id)) ?? [];
    if (out.length) for (const t of this.trash) { const its = new Set(inside(t.entry)), people = out.filter((p) => its.has(p.id) && !t.people?.some((x) => x.id === p.id)); if (people.length) t.people = [...(t.people ?? []), ...people]; }
    const items = this.trashed();
    if (items.length) entries[trashKey(id)] = { v: 1, items };
    else if (this.trashToo()) deleteKeys.push(trashKey(id));
    return { entries, deleteKeys };
  }
  /** What is in the trash now, with what is in it and cannot be read. */
  trashed(): unknown[] { return [...this.trash.map((t) => ({ ...t, entry: this.whole(t.entry) })), ...this.oddTrash]; }
  private whole(e: Entry): Entry { const more = this.more.get(e.id); return more ? { ...more, ...e } : e; }
  /** Whether what is kept as the trash may go: not when it could not be read. */
  trashToo(): boolean { const v = this.before[trashKey(this.group.id)] as { items?: unknown } | null | undefined; return v !== undefined && (v === null || Array.isArray(v.items)); }
}

/** Reads a group and all its entries as they are at one moment. */
async function load(ctx: WorkerCtx, id: string, deletedToo: boolean): Promise<Draft> {
  let months: string[] = [];
  for (let i = 0; i < TRIES; i++) {
    const values = await getMany(ctx, [groupKey(id), trashKey(id), mineKey(id), ...months.map((m) => monthKey(id, m))]);
    const group = readGroup(values[groupKey(id)]);
    if (!group || (group.deleted && !deletedToo)) throw refuse("That group is not here any more.", "not_found");
    if (group.months.join() === months.join()) return new Draft(group, values, Date.now());
    months = group.months;
  }
  throw refuse(BUSY, "conflict");
}

export const open = (ctx: WorkerCtx, id: string): Promise<Draft> => load(ctx, id, false);

/** Runs `work` on the group and writes the result in one step. `work` may run again, so it keeps nothing outside; what it gives
 *  back makes the answer, from the group as it was written. */
export async function change<T>(ctx: WorkerCtx, id: string, work: (d: Draft) => () => T, { deletedToo = false, quiet = false } = {}): Promise<T> {
  const { team } = ctx as Ctx;
  for (let i = 0; i < TRIES; i++) {
    await team?.fresh(id);
    const draft = await load(ctx, id, deletedToo), { stored } = draft, before: Whole = { group: draft.group, entries: draft.entries };
    if (before.group.team) {
      if (before.group.team.unread) throw notRead(before.group);
      const answer = work(draft);
      if (Object.keys(draft.beside.entries).length) throw refuse(`“${before.group.name}” is shared with ${before.group.team.place}, so a file cannot change it.`, "conflict");
      draft.batch(quiet);
      const after: Whole = { group: draft.group, entries: draft.entries };
      if (changesFrom(before, after, before.group.team.by).length) {
        // The host's worker cannot reach the team's rooms, and a change to the copy alone would be a cost nobody else sees.
        if (!team) throw refuse(`“${before.group.name}” is shared with ${before.group.team.place}. Open Shared costs to change it.`, "conflict");
        if (draft.lostMine && mineChanges(before, after)) throw unreadable("What you put into Spending from this group");
        if (!(await team.commit(before, after))) continue;
        await keepTrash(ctx, draft);
      }
      await keepMine(ctx, id, before, after);
      return answer();
    }
    const answer = work(draft), { entries, deleteKeys } = draft.batch(quiet);
    // Every change writes the group's own record, so checking that one is checking all of it.
    if (await swap(ctx, { [groupKey(id)]: { present: true, value: stored }, ...draft.beside.checks }, { ...entries, ...draft.beside.entries }, deleteKeys)) return answer();
  }
  throw refuse(BUSY, "conflict");
}

/** What was deleted from a shared group can be brought back by whoever deleted it, so it stays on this computer. */
const keepTrash = async (ctx: WorkerCtx, d: Draft): Promise<unknown> =>
  d.trashed().length ? ctx.cap("storage.kv", "set", { key: trashKey(d.group.id), value: { v: 1, items: d.trashed() } }) : d.trashToo() && ctx.cap("storage.kv", "deleteMany", { keys: [trashKey(d.group.id)] });

// ------------------------------------------------------------------ copies of what a team shares

const monthsOf = ({ group, entries }: Whole): Values => Object.fromEntries(group.months.map((m) => [monthKey(group.id, m), { v: 1, entries: entries.filter((e) => monthOf(e.date) === m) }]));

/** Keeps `next` as this computer's copy of a shared group, writing only what differs. A person's own group is never written over,
 *  and a copy that is gone does not come back, except when `fresh` says that the group was just heard of. True when something changed. */
export async function keepCopy(ctx: WorkerCtx, next: Whole, fresh = false): Promise<boolean> {
  const { id } = next.group, key = groupKey(id), months = monthsOf(next);
  for (let i = 0; i < TRIES; i++) {
    const stored = (await getMany(ctx, [key]))[key], was = readGroup(stored);
    if (was ? !was.team : !fresh) return false;
    const old = (was?.months ?? []).map((m) => monthKey(id, m)), keys = [...new Set([...old, ...Object.keys(months)])], there = keys.length ? await getMany(ctx, keys) : {};
    const entries: Values = Object.fromEntries(Object.entries(months).filter(([k, v]) => !same(there[k], JSON.parse(JSON.stringify(v))))), deleteKeys = old.filter((k) => !(k in months));
    const record = JSON.parse(JSON.stringify({ v: 1, ...next.group }));
    if (!same(stored, record)) entries[key] = record;
    if (!Object.keys(entries).length && !deleteKeys.length) return false;
    if (await swap(ctx, { [key]: stored === undefined ? { present: false } : { present: true, value: stored } }, entries, deleteKeys)) return true;
  }
  return false;
}

/** Lets go of the copy of a group that is not shared with the person any more. Their own groups stay. */
export async function dropCopy(ctx: WorkerCtx, id: string): Promise<boolean> {
  const stored = (await getMany(ctx, [groupKey(id)]))[groupKey(id)], was = readGroup(stored);
  return !!was?.team && swap(ctx, { [groupKey(id)]: { present: true, value: stored } }, {}, [...was.months.map((m) => monthKey(id, m)), trashKey(id), mineKey(id), groupKey(id)]);
}

/** Puts `next` in the place of the whole group `was`: a person's own by the copy of what they shared, or the other way round. What is
 *  in Spending goes along, on this computer. False when the group changed since it was read. */
export async function putInPlace(ctx: WorkerCtx, was: Draft, next: Whole): Promise<boolean> {
  const { id } = was.group, mine = mineOf(was), { spend, spent } = mine, whole = next.group.team ? next : withMine(next, mine), months = monthsOf(whole), apart = !!next.group.team && (!!spend || spent.size > 0);
  return swap(ctx, { [groupKey(id)]: { present: true, value: was.stored } },
    { [groupKey(id)]: { v: 1, ...whole.group }, ...months, ...(apart ? { [mineKey(id)]: { v: 1, ...(spend ? { spend } : {}), spent: Object.fromEntries(spent) } } : {}) },
    [...was.group.months.map((m) => monthKey(id, m)).filter((k) => !(k in months)), trashKey(id), ...(apart ? [] : [mineKey(id)])]);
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
