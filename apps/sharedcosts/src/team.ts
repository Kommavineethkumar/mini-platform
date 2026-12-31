// A group a team shares, as its rooms hold it, and as the rest of the app knows it. One room lists the shared groups; each group
// has a room of its own, with one entry for its name (`g`), one for each person (`p.<id>`) and one for each cost or payment
// (`e.<id>`), so two people who write at the same moment do not touch the same entry. What a teammate's Mini wrote is read here as
// carefully as what was stored: anything may be missing, too long or made up. Pure.
import { isCurrency } from "@mini/types/currencies";
import { type Kept, readKept, sameBudget } from "./budget";
import { isDay, monthOf } from "./days";
import { type Entry, freeName, type Group, GROUP_NAME_MAX, isPayment, isTripId, ME, NAME_MAX, newestFirst, NO_SUMS, NOTE_MAX, oneLine, type Person, readEntry, sumsOf, type Team, type Teammate, WHAT_MAX } from "./group";

export const LIST_ROOM = "groups";
export const roomOf = (group: string): string => `group.${group}`;
/** A room holds 2,000 entries. The people and the name take some of them. */
export const TEAM_ENTRIES_MAX = 1900;

/** A shared group in the list of them. */
export interface Listed {
  v: 1; name: string; currency: string; by: Teammate; at: number; archived?: true; trip?: string;
  /** Changes with every change to the group, so who has it off screen hears that there is something to read. */
  changed?: number;
}
/** An entry of a room, as much of it as matters here. */
export interface Row { id: string; value: unknown; at: number; by?: string }
/** A group with its entries. */
export interface Whole { group: Group; entries: Entry[] }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const line = (v: unknown, most: number): string => (typeof v === "string" ? oneLine(v).slice(0, most).trim() : "");
const teammate = (v: unknown): Teammate | null => (isObj(v) && typeof v.id === "string" && v.id ? { id: v.id, name: line(v.name, NAME_MAX) || "Someone" } : null);

/** A group's id becomes part of a room's name and of keys in storage, so only the kind this app makes will do. */
export const isGroupId = (v: string): boolean => /^g_[a-z0-9]{1,40}$/.test(v);
const isEntryOf = (id: string, group: string): boolean => id.startsWith(`${group}.`) && /^[\w-]{1,64}$/.test(id.slice(group.length + 1));

// ------------------------------------------------------------------ reading the rooms

export function readListed(id: string, v: unknown): Listed | null {
  const by = isObj(v) ? teammate(v.by) : null, name = isObj(v) ? line(v.name, GROUP_NAME_MAX) : "";
  if (!isObj(v) || !isGroupId(id) || !by || !name || !isCurrency(v.currency)) return null;
  return { v: 1, name, currency: v.currency, by, at: typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0, ...(v.archived === true ? { archived: true as const } : {}), ...(isTripId(v.trip) ? { trip: v.trip } : {}), ...(typeof v.changed === "number" ? { changed: v.changed } : {}) };
}

interface Head { name: string; currency: string; archived: boolean; trip?: string; settleBy?: string; /** With its `plan` as the one item of a list, so that the Portal never puts two people's together (`toRow`). */ kept: Kept }
function readHead(v: unknown): Head | null {
  const name = isObj(v) ? line(v.name, GROUP_NAME_MAX) : "";
  return isObj(v) && name && isCurrency(v.currency) ? { name, currency: v.currency, archived: v.archived === true, ...(isTripId(v.trip) ? { trip: v.trip } : {}), ...(isDay(v.settleBy) ? { settleBy: v.settleBy } : {}), kept: readKept(v.budget, list(v.plan)[0]) } : null;
}
interface TeamPerson { id: string; name: string; pos: number; user?: string; hasLeft?: true; /** Taken out of the group. */ gone: boolean }
function readPerson(id: string, v: unknown): TeamPerson | null {
  const name = isObj(v) ? line(v.name, NAME_MAX) : "";
  if (!isObj(v) || !name || !/^[\w-]{1,64}$/.test(id)) return null;
  return { id, name, pos: typeof v.pos === "number" && Number.isFinite(v.pos) ? v.pos : 0, ...(typeof v.user === "string" && v.user ? { user: v.user } : {}), ...(v.hasLeft === true ? { hasLeft: true as const } : {}), gone: v.gone === true };
}

/** Who is in a group, as its room says it, without the ones taken out. */
export const peopleIn = (rows: readonly Row[]): TeamPerson[] => rows.flatMap((r) => { const p = r.id.startsWith("p.") ? readPerson(r.id.slice(2), r.value) : null; return p && !p.gone ? [p] : []; });

/** Whether a room should take a value: a reason when it cannot be read at all. */
export const listProblem = (id: string, v: unknown): string | null => (readListed(id, v) ? null : "It is not a shared group.");
export function groupProblem(id: string, v: unknown): string | null {
  const ok = id === "g" ? readHead(v) : id.startsWith("p.") ? readPerson(id.slice(2), v) : id.startsWith("e.") ? isObj(v) && (Array.isArray(v.cost) || Array.isArray(v.payment)) : null;
  return ok ? null : "It is not part of a shared group.";
}

/**
 * A cost or payment for the room. What has to fit together (the amount, who paid, how it is split) goes as one piece inside a
 * list: the Portal puts two people's changes to one entry together field by field, but never inside a list, so an amount from one
 * and a split from the other cannot end up in the same cost.
 */
function toRow(e: Entry, by: Teammate): Obj {
  const { id: _id, date, at, note, by: _by, spent: _mine, ...rest } = { spent: undefined, ...e }, base = { v: 1, date, at, by, ...(note ? { note } : {}) };
  if (isPayment(e)) return { ...base, payment: [{ from: e.from, to: e.to, amount: e.amount, ...(e.got ? { got: e.got } : {}) }] };
  const { what, ...cost } = rest as { what: string };
  return { ...base, what, cost: [cost] };
}
/** The entry's fields as storage has them, still unchecked. */
function flat(id: string, v: unknown): Obj {
  const o = isObj(v) ? v : {}, money = list(o.cost ?? o.payment)[0];
  return { ...(isObj(money) ? money : {}), spent: undefined, id, date: o.date, at: o.at, by: teammate(o.by), what: line(o.what, WHAT_MAX), note: typeof o.note === "string" ? o.note.slice(0, NOTE_MAX) : "" };
}
/** Everyone an unchecked entry names. */
const named = (o: Obj): string[] => ("from" in o ? [o.from, o.to] : [...[...list(o.paid), ...list(o.of)].map((s) => list(s)[0]), ...list(o.items).flatMap((i) => (isObj(i) ? list(i.for) : []))]).filter((x): x is string => typeof x === "string" && x !== "");

/** What the room of a group holds, or null when it holds none: its first entry has not come, or the sharing has ended. */
export function fromRoom(id: string, rows: readonly Row[], team: Omit<Team, "unread">): Whole | null {
  const head = readHead(rows.find((r) => r.id === "g")?.value);
  if (!head) return null;
  const flats = rows.flatMap((r) => { const e = r.id.slice(2); return r.id.startsWith("e.") && isEntryOf(e, id) ? [flat(e, r.value)] : []; });
  const all = rows.flatMap((r) => (r.id.startsWith("p.") ? readPerson(r.id.slice(2), r.value) ?? [] : [])).sort((a, b) => a.pos - b.pos || (a.id < b.id ? -1 : 1));
  // Someone taken out while a teammate wrote them into a cost is back: without them its parts would not add up.
  const inUse = new Set(flats.flatMap(named)), kept = all.filter((p) => !p.gone || inUse.has(p.id));
  for (const x of [...inUse].sort()) if (!kept.some((p) => p.id === x)) kept.push({ id: x, name: "Someone", pos: 0, gone: false });
  const people: Person[] = [];
  for (const p of kept) people.push({ id: p.id, name: freeName(p.name, people.map((x) => x.name)), ...(p.user ? { user: p.user } : {}), ...(p.user && p.user === team.self && !people.some((x) => x.me) ? { me: true as const } : {}), ...(p.hasLeft ? { hasLeft: true as const } : {}) });
  if (!people.length) return null;
  const entries = flats.flatMap((o) => readEntry(o, people) ?? []).sort(newestFirst);
  let last: { at: number; payer: string } | null = null;
  for (const e of entries) if (!isPayment(e) && e.paid.length === 1 && e.paid[0] && (!last || e.at > last.at)) last = { at: e.at, payer: e.paid[0][0] };
  const group: Group = {
    id, name: head.name, currency: head.currency, people, months: [...new Set(entries.map((e) => monthOf(e.date)))].sort(), ...(head.archived ? { archived: true as const } : {}), ...(head.trip ? { trip: head.trip } : {}), ...(head.settleBy ? { settleBy: head.settleBy } : {}), ...head.kept,
    changed: Math.floor(Math.max(0, ...rows.map((r) => r.at))), ...(last ? { last: last.payer } : {}), sums: NO_SUMS, team,
  };
  return { group: { ...group, sums: sumsOf(group, entries) }, entries };
}

/** A shared group nobody here has looked into yet: its name, and that it is not read. */
export const unreadCopy = (id: string, l: Listed, place: Pick<Team, "scope" | "project" | "place" | "self">): Group => ({
  id, name: l.name, currency: l.currency, people: [], months: [], ...(l.archived ? { archived: true as const } : {}), ...(l.trip ? { trip: l.trip } : {}), changed: Math.floor(l.at), sums: NO_SUMS, team: { ...place, by: l.by, unread: true },
});

// ------------------------------------------------------------------ sharing, and back

/** The same entry with one person's id changed. */
function renamed(e: Entry, was: string, now: string): Entry {
  const to = (id: string): string => (id === was ? now : id);
  return isPayment(e) ? { ...e, from: to(e.from), to: to(e.to) } : { ...e, paid: e.paid.map(([p, n]) => [to(p), n] as const), of: e.of.map(([p, n]) => [to(p), n] as const), ...(e.items ? { items: e.items.map((i) => ({ ...i, for: i.for.map(to) })) } : {}) };
}

/** A person's own group as everyone may read it: "Me" becomes a person like the others, with a name and `id`. */
export function toShare({ group, entries }: Whole, self: Teammate, id: string): Whole {
  const me = group.people.find((p) => p.me), others = group.people.filter((p) => p !== me).map((p) => p.name);
  const people = group.people.map((p): Person => (p === me ? { id, name: freeName(p.name === ME ? line(self.name, NAME_MAX) || "Someone" : p.name, others), user: self.id } : { id: p.id, name: p.name, ...(p.hasLeft ? { hasLeft: p.hasLeft } : {}) }));
  // They wrote down themselves what they got, so nobody has to ask them.
  const known = (e: Entry): Entry => (isPayment(e) && e.to === id ? { ...e, got: self.id } : e);
  return { group: { ...group, people }, entries: entries.map((e) => (me ? known(renamed(e, me.id, id)) : e)) };
}

/** Everything a group's room holds, for a group from `toShare`. */
export function rowsFor({ group, entries }: Whole, self: Teammate): { id: string; value: Obj }[] {
  return [
    { id: "g", value: headRow(group) },
    ...group.people.map((p, pos) => ({ id: `p.${p.id}`, value: { v: 1, name: p.name, pos, ...(p.user ? { user: p.user } : {}), ...(p.hasLeft ? { hasLeft: true } : {}) } })),
    ...entries.map((e) => ({ id: `e.${e.id}`, value: toRow(e, e.by ?? self) })),
  ];
}
const headRow = (g: Group): Obj => ({ v: 1, name: g.name, currency: g.currency, archived: !!g.archived, ...(g.trip ? { trip: g.trip } : {}), ...(g.settleBy ? { settleBy: g.settleBy } : {}), ...(g.budget ? { budget: g.budget } : {}), ...(g.plan ? { plan: [g.plan] } : {}) });
export const listedFrom = (g: Group, by: Teammate, at: number): Listed => ({ v: 1, name: g.name, currency: g.currency, by, at, ...(g.archived ? { archived: true as const } : {}), ...(g.trip ? { trip: g.trip } : {}) });

/** A shared group as a person's own again: whoever they are in it is "Me", and nothing says who the others are in the workspace. */
export function toOwn({ group, entries }: Whole): Whole {
  const { team: _team, ...rest } = group, me = group.people.find((p) => p.me);
  const others = group.people.filter((p) => p !== me).map((p): Person => ({ id: p.id, name: p.name, ...(p.hasLeft ? { hasLeft: p.hasLeft } : {}) }));
  const own = (e: Entry): Entry => { const { by: _by, got: _got, question: _question, ...kept } = { got: undefined, question: undefined, ...e }; return kept as Entry; };
  const out: Group = { ...rest, people: [{ id: "me", name: ME, me: true }, ...others], ...(me && group.last === me.id ? { last: "me" } : {}) };
  const back = entries.map((e) => own(me ? renamed(e, me.id, "me") : e));
  return { group: { ...out, sums: sumsOf(out, back) }, entries: back };
}

// ------------------------------------------------------------------ one change

/** A change to one entry of the room: its new value from the one there, or null to take it out. `was`: how it read before. */
export interface Change { id: string; was: string | null; value: ((there: Obj) => Obj) | null }

/** How one entry of the room reads, in a form that can be compared: the same for the same content, whoever wrote it. */
export function reads(id: string, value: unknown): string | null {
  if (value === undefined) return null;
  if (id === "g") return JSON.stringify(readHead(value));
  if (id.startsWith("p.")) { const p = readPerson(id.slice(2), value); return p && !p.gone ? `${p.name}${p.hasLeft ? ", who has left" : ""}` : null; }
  const o = flat(id.slice(2), value);
  return entryReads(readEntry(o, named(o).map((x) => ({ id: x, name: x }))));
}
const entryReads = (e: Entry | null | undefined): string | null => { if (!e) return null; const { by: _by, spent: _mine, ...rest } = { spent: undefined, ...e }; return JSON.stringify(rest); };

/** As `reads`, without what teammates said about the entry: a question about a cost, or that a payment came. */
export function readsAlone(id: string, value: unknown): string {
  const { question: _question, got: _got, ...rest } = JSON.parse(reads(id, value) ?? "{}") as Obj;
  return JSON.stringify(rest);
}

/** What a change to a group comes to, entry by entry of its room. */
export function changesFrom(before: Whole, after: Whole, self: Teammate): Change[] {
  const out: Change[] = [], a = before.group, b = after.group;
  if (a.name !== b.name || a.currency !== b.currency || !!a.archived !== !!b.archived || a.trip !== b.trip || a.settleBy !== b.settleBy || !sameBudget(a, b)) out.push({ id: "g", was: null, value: (there) => ({ ...there, ...headRow(b), ...(a.trip && !b.trip ? { trip: null } : {}), ...(a.settleBy && !b.settleBy ? { settleBy: null } : {}), ...(a.budget && !b.budget ? { budget: null } : {}), ...(!b.plan && there.plan ? { plan: null } : {}) }) });
  for (const p of b.people) {
    const was = a.people.find((x) => x.id === p.id);
    if (!was) out.push({ id: `p.${p.id}`, was: null, value: () => ({ v: 1, name: p.name, pos: Math.floor(b.changed / 1000), ...(p.user ? { user: p.user } : {}) }) });
    else if (was.name !== p.name || !!was.hasLeft !== !!p.hasLeft) out.push({ id: `p.${p.id}`, was: null, value: (there) => ({ ...there, ...(was.name === p.name ? {} : { name: p.name }), ...(!!was.hasLeft === !!p.hasLeft ? {} : { hasLeft: !!p.hasLeft }) }) });
  }
  // Marked, and kept: a teammate may be writing them into a cost right now (`fromRoom`).
  for (const p of a.people) if (!b.people.some((x) => x.id === p.id)) out.push({ id: `p.${p.id}`, was: null, value: (there) => ({ ...there, gone: true }) });
  const had = new Map(before.entries.map((e) => [e.id, e])), has = new Set(after.entries.map((e) => e.id));
  for (const e of after.entries) {
    const was = had.get(e.id), now = entryReads(e), then = entryReads(was);
    if (now !== then) out.push({ id: `e.${e.id}`, was: then, value: () => toRow(e, was?.by ?? e.by ?? self) });
  }
  for (const e of before.entries) if (!has.has(e.id)) out.push({ id: `e.${e.id}`, was: entryReads(e), value: null });
  return out;
}

/** Whether two answers say the same, whatever order their fields came in. */
export function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return a === b;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]));
}
