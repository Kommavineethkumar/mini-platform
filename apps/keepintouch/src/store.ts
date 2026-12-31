// Where people are kept, in storage.kv.
//
//   cards:<0-f>      what a row and the dates ahead need of everyone, in 16 parts: home, search and the widget read these and no more
//   page:<id>        the rest of one person: contact details, notes, gift ideas, promises, talks, and how to take back the last few changes
//   gone:<day>:<id>  someone deleted on that day, whole, for 30 days
//
// A person's card and page are always written together, and only if neither changed since they were read.
import type { WorkerCtx } from "@mini/sdk/worker";
import { agreeing, cardOf, COMING_DAYS, fold, PEOPLE_MAX, problem, type Card, type Detail, type Gift, type Note, type OtherDate, type Person, type Promised, type Talk } from "./core";
import { addDays, addMonths, daysBetween, isDay, isEvery, isMonthDay } from "./days";

const CARDS = "cards:";
const PAGE = "page:";
const GONE = "gone:";
const GONE_DAYS = 30;
const GONE_MAX = 500;
/** People read or written in one step. The host takes 500 keys: when deleting, three for each person and two for each part. */
const STEP = 200;
const DELETE_STEP = 100;
/** Characters in one step. The host takes 4 MiB, and a character may be three bytes. */
const STEP_CHARS = 1_000_000;
const TRIES = 6;
/** How many of someone's changes can be taken back. */
const CHANGES_MAX = 8;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const isDate = (v: unknown): v is string => isDay(v) || isMonthDay(v);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);

// ---------------------------------------------------------------- reading what is stored; anything odd in it is left out

const readPromises = (v: unknown): Promised[] => list(v).flatMap((p): Promised[] => (str(p.id) && str(p.text) ? [{ id: p.id as string, text: p.text as string, ...(isDay(p.by) ? { by: p.by } : {}), ...(isDay(p.done) ? { done: p.done } : {}) }] : []));

/** This runs for everyone on each look, so days are only checked where they are few. */
export function readCard(v: unknown): Card | null {
  if (!isObj(v) || !str(v.id) || !str(v.name)) return null;
  const circles = Array.isArray(v.circles) ? v.circles.filter((c): c is string => !!str(c)) : [];
  const dates = list(v.dates).flatMap((d): OtherDate[] => (str(d.title) && isDate(d.date) && (d.yearly !== false || d.date.length === 10) ? [{ title: d.title as string, date: d.date, yearly: d.yearly !== false }] : []));
  return {
    id: v.id as string, name: v.name as string, ...(circles.length ? { circles } : {}), ...(str(v.how) ? { how: v.how as string } : {}), ...(isDate(v.birthday) ? { birthday: v.birthday } : {}),
    ...(dates.length ? { dates } : {}), ...(isEvery(v.every) ? { every: v.every } : {}), ...(isDay(v.since) ? { since: v.since } : {}), ...(isDay(v.later) ? { later: v.later } : {}), ...(isDay(v.last) ? { last: v.last } : {}),
    ...(Array.isArray(v.open) && v.open.length ? { open: readPromises(v.open) } : {}),
  };
}
const inShard = (v: unknown): unknown[] => (isObj(v) && Array.isArray(v.people) ? v.people : []);
const readShard = (v: unknown): Card[] => inShard(v).flatMap((c) => readCard(c) ?? []);

type Page = Pick<Person, "phone" | "phones" | "email" | "emails" | "address" | "notes" | "gifts" | "promises" | "talks"> & { changes: Change[] };
const readDetails = (v: unknown): Detail[] => list(v).flatMap((d): Detail[] => (str(d.value) ? [{ value: d.value as string, ...(str(d.label) ? { label: d.label as string } : {}) }] : []));
export const readPage = (v: unknown): Page => agreeing(pageAsKept(v));
function pageAsKept(v: unknown): Page {
  const p = isObj(v) ? v : {}, phones = readDetails(p.phones), emails = readDetails(p.emails);
  return {
    ...(str(p.phone) ? { phone: p.phone as string } : {}), ...(phones.length ? { phones } : {}), ...(str(p.email) ? { email: p.email as string } : {}), ...(emails.length ? { emails } : {}), ...(str(p.address) ? { address: p.address as string } : {}),
    notes: list(p.notes).flatMap((n): Note[] => (str(n.id) && str(n.text) ? [{ id: n.id as string, text: n.text as string }] : [])),
    gifts: list(p.gifts).flatMap((g): Gift[] => (str(g.id) && str(g.idea) ? [{ id: g.id as string, idea: g.idea as string, ...(isDay(g.given) ? { given: g.given } : {}) }] : [])),
    promises: readPromises(p.promises),
    talks: list(p.talks).flatMap((t): Talk[] => (str(t.id) && isDay(t.date) ? [{ id: t.id as string, date: t.date, ...(str(t.note) ? { note: t.note as string } : {}) }] : [])),
    changes: list(p.changes).filter((c): c is Record<string, unknown> & Change => !!str(c.id) && Array.isArray(c.steps)),
  };
}
const personOf = ({ last: _last, open: _open, ...card }: Card, { changes: _changes, ...page }: Page): Person => ({ ...card, ...page });

// ---------------------------------------------------------------- taking a change back

const FIELDS = ["name", "circles", "how", "birthday", "dates", "every", "since", "later", "phone", "phones", "email", "emails", "address"] as const;
const LISTS = ["notes", "gifts", "promises", "talks"] as const;
type Entry = Note | Gift | Promised | Talk;
/** One field, or one entry of a list, as it was and as it became. Kept with the person, so an old phone number is never in an answer. */
type Step = { field: (typeof FIELDS)[number]; was?: unknown; now?: unknown } | { list: (typeof LISTS)[number]; id: string; at: number; was?: Entry; now?: Entry };
/** `undone`: it was taken back, and `steps` are what that did, so it can be made again. */
export interface Change { id: string; steps: Step[]; undone?: true }

/** As JSON with its keys in order: what comes back from storage may have them in another. */
const plain = (v: unknown): string | undefined => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const eq = (a: unknown, b: unknown) => a === b || plain(a) === plain(b);
export function stepsBetween(was: Person, now: Person): Step[] {
  const steps: Step[] = FIELDS.flatMap((field) => (eq(was[field], now[field]) ? [] : [{ field, was: was[field], now: now[field] }]));
  for (const key of LISTS) {
    const before: Entry[] = was[key], after: Entry[] = now[key];
    if (before === after) continue;
    const later = new Map(after.map((x) => [x.id, x])), earlier = new Set(before.map((x) => x.id));
    before.forEach((x, at) => { const y = later.get(x.id); if (!eq(x, y)) steps.push({ list: key, id: x.id, at, was: x, ...(y ? { now: y } : {}) }); });
    after.forEach((x, at) => { if (!earlier.has(x.id)) steps.push({ list: key, id: x.id, at, now: x }); });
  }
  return steps;
}
/** Puts those things back and leaves everything else. Refused when one of them has been changed again since. */
export function takeBack(p: Person, steps: readonly Step[]): Person {
  const changed = () => problem(`${p.name} has been changed again since, so this cannot be taken back.`, "conflict");
  const next: Person = { ...p };
  for (const s of steps) {
    if ("field" in s) {
      if (!eq(p[s.field], s.now)) throw changed();
      if (s.was === undefined) delete next[s.field]; else Object.assign(next, { [s.field]: s.was });
      continue;
    }
    const entries: Entry[] = [...next[s.list]], i = entries.findIndex((x) => x.id === s.id);
    if (!eq(entries[i], s.now)) throw changed();
    if (i >= 0) entries.splice(i, 1);
    if (s.was) entries.splice(Math.min(s.at, entries.length), 0, s.was);
    Object.assign(next, { [s.list]: entries });
  }
  // A change from before there were several knows the first one only.
  return agreeing(next);
}

/** The change a take-back names, or with `again` the one that was taken back. */
function changeFor(changes: readonly Change[], id: string, again: boolean): Change {
  const c = changes.find((x) => x.id === id);
  if (c?.undone && !again) throw problem("That change was taken back already.", "conflict");
  if (!c || !!c.undone !== again) throw problem(again ? "That change can no longer be made again." : "That change is too long ago to take back.", "not_found");
  return c;
}

// ---------------------------------------------------------------- the host

type Values = Record<string, unknown>;
const getMany = async (ctx: WorkerCtx, keys: string[]): Promise<Values> => (keys.length ? (await ctx.cap<{ values: Values }>("storage.kv", "getMany", { keys })).values : {});
const keysAt = async (ctx: WorkerCtx, prefix: string): Promise<string[]> => (await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix })).keys;
/** `now` as it is written over `kept`, which was read as `was`: what did not change stays as it stands there, whether or not it can be read. */
function over(kept: Values, was: object, now: object): Values {
  const before = was as Values, out: Values = { ...now };
  for (const [k, v] of Object.entries(kept)) if (v !== undefined && v !== null && eq(before[k], out[k])) out[k] = v;
  return out;
}
function peopleOver(kept: unknown, now: readonly Card[]): unknown[] {
  const raw = inShard(kept), at = new Map(raw.flatMap((c) => { const was = readCard(c); return was ? [[was.id, { raw: c as Values, was }] as const] : []; }));
  return [...now.map((c) => { const k = at.get(c.id); return k ? over(k.raw, k.was, c) : c; }), ...raw.filter((c) => !readCard(c))];
}
function pageOver(kept: Values, name: string, next: Values): Values {
  const was: Values = { ...readPage(kept) }, now: Values = { ...readPage(next) }, out: Values = { ...next, ...(kept.changes === undefined ? {} : { changes: next.changes }) };
  for (const [k, v] of Object.entries(kept)) {
    if (v === undefined || v === null || k === "changes" || k === "v") continue;
    if (eq(was[k], now[k])) out[k] = v;
    else if (Array.isArray(v)) out[k] = [...((now[k] as unknown[] | undefined) ?? []), ...v.filter((x) => !((pageAsKept({ [k]: [x] }) as Values)[k] as unknown[] | undefined)?.length)];
    else if ((LISTS as readonly string[]).includes(k)) throw unreadable(`What you wrote about ${name}`, "it");
  }
  return Object.fromEntries(Object.entries(out).filter(([k, v]) => v !== undefined && !((k === "phones" || k === "emails") && !now[k] && Array.isArray(v) && !v.length)));
}
/** Writes and removals that happen together, or not at all when something they were made from has changed. */
async function commit(ctx: WorkerCtx, before: Values, entries: Values, deleteKeys: string[] = []): Promise<boolean> {
  const checks = Object.fromEntries(Object.entries(before).map(([k, value]) => [k, value === undefined ? { present: false } : { present: true, value }]));
  return (await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks, entries, deleteKeys })).swapped;
}
async function trying<T>(work: () => Promise<T | null>): Promise<T> {
  for (let i = 0; i < TRIES; i++) { const out = await work(); if (out !== null) return out; }
  throw problem("This is being changed somewhere else. Try again in a moment.", "conflict");
}

/** Ids end in the part their card is in. */
export const newId = (n = 0): string => `${Date.now().toString(36)}${n.toString(36).padStart(2, "0")}${Math.random().toString(36).slice(2, 6).padEnd(4, "0")}${Math.floor(Math.random() * 16).toString(16)}`;
const partOf = (id: string): string => { const c = String(id).slice(-1); return CARDS + (/[0-9a-f]/.test(c) ? c : "0"); };
const shard = (people: readonly unknown[]) => ({ v: 1, people });

const allCards = async (ctx: WorkerCtx): Promise<unknown[]> => (await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: CARDS, limit: 16 })).entries.flatMap((e) => inShard(e.value));
export const readCards = async (ctx: WorkerCtx): Promise<Card[]> => (await allCards(ctx)).flatMap((c) => readCard(c) ?? []);
/** Only those a month's look ahead can be about, and how many there are in all. The widget has little time, so nobody else is opened. */
export async function readCardsNear(ctx: WorkerCtx, today: string): Promise<{ cards: Card[]; total: number }> {
  const all = await allCards(ctx), months = [today, addMonths(today, 1), addDays(today, COMING_DAYS)].map((d) => d.slice(5, 7));
  const near = all.filter((c) => isObj(c) && (c.every || c.dates || (typeof c.birthday === "string" && months.includes(c.birthday.slice(-5, -3)))));
  return { cards: near.flatMap((c) => readCard(c) ?? []), total: all.length };
}
/** The pages of these people, in steps the host takes. */
export async function readPages(ctx: WorkerCtx, ids: readonly string[]): Promise<Map<string, Page>> {
  const out = new Map<string, Page>();
  for (let i = 0; i < ids.length; i += STEP) {
    const some = ids.slice(i, i + STEP), values = await getMany(ctx, some.map((id) => PAGE + id));
    for (const id of some) out.set(id, readPage(values[PAGE + id]));
  }
  return out;
}
const unreadable = (what: string, it: "it" | "them") => problem(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Keep in touch, or a backup, may bring ${it} back.`, "conflict");
/** What is about to be written over must have been read: what was not is left as it is, and the person is told. */
function whole(v: unknown, list: "people" | "notes", what: string): unknown {
  if (v === undefined || v === null || (isObj(v) && Array.isArray(v[list]))) return v;
  throw unreadable(what, list === "people" ? "them" : "it");
}
const shardToChange = (v: unknown): Card[] => readShard(whole(v, "people", "Some of your people"));
const pageToChange = (v: unknown, name: string): Page => readPage(whole(v, "notes", `What you wrote about ${name}`));
const notThere = () => problem("That person is not here any more.", "not_found");

async function open(ctx: WorkerCtx, id: string) {
  const part = partOf(id), page = PAGE + id, values = await getMany(ctx, [part, page]);
  const cards = shardToChange(values[part]), card = cards.find((c) => c.id === id);
  if (!card) throw notThere();
  return { before: { [part]: values[part], [page]: values[page] }, part, page, cards, card, was: pageToChange(values[page], card.name) };
}
export async function readPerson(ctx: WorkerCtx, id: string): Promise<Person> { const { card, was } = await open(ctx, id); return personOf(card, was); }

/** Changes one person as they are now, and keeps how to take it back. `change` is absent when nothing changed. */
export function changePerson(ctx: WorkerCtx, id: string, make: (p: Person) => Person): Promise<{ person: Person; change?: string }> {
  return trying(async () => {
    const { before, part, page, cards, card, was } = await open(ctx, id);
    const person = personOf(card, was), next = make(person), steps = stepsBetween(person, next);
    if (!steps.length) return { person };
    const change = newId(), nextCard = cardOf(next);
    const changes = [...was.changes, { id: change, steps }].slice(-CHANGES_MAX);
    const ok = await commit(ctx, before, { [part]: shard(peopleOver(before[part], cards.map((c) => (c.id === id ? nextCard : c)))), [page]: isObj(before[page]) ? pageOver(before[page], card.name, pageOf(next, changes)) : pageOf(next, changes) });
    return ok ? { person: next, change } : null;
  });
}
/** Takes one of the last changes back, or with `again` makes one again. It stays under its own id, turned round, so it can go either way. */
export function turnChange(ctx: WorkerCtx, id: string, change: string, again: boolean): Promise<Person> {
  return trying(async () => {
    const { before, part, page, cards, card, was } = await open(ctx, id);
    const person = personOf(card, was), c = changeFor(was.changes, change, again), next = takeBack(person, c.steps), nextCard = cardOf(next);
    const turned: Change = { id: c.id, steps: stepsBetween(person, next), ...(again ? {} : { undone: true }) }, left = pageOf(next, was.changes.map((x) => (x === c ? turned : x)));
    const ok = await commit(ctx, before, { [part]: shard(peopleOver(before[part], cards.map((x) => (x.id === id ? nextCard : x)))), [page]: isObj(before[page]) ? pageOver(before[page], card.name, left) : left });
    return ok ? next : null;
  });
}
const pageOf = (p: Person, changes: Change[] = []) => ({ v: 1, ...(p.phone ? { phone: p.phone } : {}), ...(p.phones ? { phones: p.phones } : {}), ...(p.email ? { email: p.email } : {}), ...(p.emails ? { emails: p.emails } : {}), ...(p.address ? { address: p.address } : {}), notes: p.notes, gifts: p.gifts, ...(p.promises.length ? { promises: p.promises } : {}), talks: p.talks, ...(changes.length ? { changes } : {}) });

/** The parts these people's cards are in, as they are now. */
async function parts(ctx: WorkerCtx, ids: readonly string[]) {
  const keys = [...new Set(ids.map(partOf))], values = await getMany(ctx, keys);
  return { before: Object.fromEntries(keys.map((k) => [k, values[k]])) as Values, cards: new Map(keys.map((k) => [k, shardToChange(values[k])])) };
}
const written = (before: Values, cards: ReadonlyMap<string, Card[]>): Values => Object.fromEntries([...cards].map(([k, people]) => [k, shard(peopleOver(before[k], people))]));
function put(cards: Map<string, Card[]>, p: Person): void { const k = partOf(p.id); cards.set(k, [...(cards.get(k) ?? []), cardOf(p)]); }

/** Runs of a list that fit one step, by how many and by how long they are as text. */
function steps<T>(all: readonly T[], most: number, chars: number, size: (x: T) => number): T[][] {
  const out: T[][] = [];
  let room = 0;
  for (const x of all) {
    const n = size(x), last = out[out.length - 1];
    if (last && last.length < most && n <= room) { last.push(x); room -= n; } else { out.push([x]); room = chars - n; }
  }
  return out;
}
const lengthOf = (v: unknown): number => JSON.stringify(v)?.length ?? 0;

/** `bin` is where someone who comes back was kept, and `kept` how: they come back as they were stored, with how to take back what was changed before they went. */
export async function addPeople(ctx: WorkerCtx, people: readonly { person: Person; bin?: string; kept?: { card: unknown; page: unknown } }[]): Promise<void> {
  for (const some of steps(people, STEP, STEP_CHARS, (p) => lengthOf(p.person))) {
    await trying(async () => {
      const { before, cards } = await parts(ctx, some.map((p) => p.person.id));
      for (const { person } of some) put(cards, person);
      const pages = Object.fromEntries(some.map(({ person, kept }) => [PAGE + person.id, kept?.page ?? pageOf(person)])), entries = written(before, cards);
      for (const { person, kept } of some) if (isObj(kept?.card)) { const at = partOf(person.id), { people: there } = entries[at] as { people: unknown[] }; entries[at] = shard(there.map((c) => (isObj(c) && c.id === person.id ? kept.card : c))); }
      return (await commit(ctx, before, { ...entries, ...pages }, some.flatMap((p) => p.bin ?? []))) ? true : null;
    });
  }
}
export function full(have: number, adding: number): void {
  if (have + adding > PEOPLE_MAX) throw problem(`Keep in touch holds at most ${PEOPLE_MAX} people. There ${have === 1 ? "is" : "are"} ${have} now.`, "conflict");
}

// ---------------------------------------------------------------- deleting, and bringing back

interface Bin { key: string; day: string; id: string }
const binOf = (key: string): Bin => ({ key, day: key.slice(GONE.length, GONE.length + 10), id: key.slice(GONE.length + 11) });
const inBin = async (ctx: WorkerCtx): Promise<Bin[]> => (await keysAt(ctx, GONE)).map(binOf).filter((b) => isDay(b.day) && b.id);
const fresh = (bin: readonly Bin[], today: string): Bin[] => bin.filter((b) => daysBetween(b.day, today) <= GONE_DAYS);
export const countDeleted = async (ctx: WorkerCtx, today: string): Promise<number> => fresh(await inBin(ctx), today).length;

export async function deletePeople(ctx: WorkerCtx, ids: readonly string[], today: string): Promise<Card[]> {
  const out: Card[] = [];
  const sizes = new Map([...await readPages(ctx, ids)].map(([id, page]) => [id, lengthOf(page)]));
  // Each page is named twice: as it was, and in the bin.
  for (const some of steps(ids, DELETE_STEP, STEP_CHARS / 2, (id) => sizes.get(id) ?? 0)) {
    out.push(...await trying(async () => {
      const { before, cards } = await parts(ctx, some), pageKeys = some.map((id) => PAGE + id), pages = await getMany(ctx, pageKeys);
      const leaving = [...cards.values()].flat().filter((c) => some.includes(c.id));
      const raw = new Map(Object.values(before).flatMap(inShard).map((c) => [isObj(c) ? c.id : undefined, c]));
      if (!leaving.length) return [];
      for (const [k, people] of cards) cards.set(k, people.filter((c) => !some.includes(c.id)));
      const bin = Object.fromEntries(leaving.map((c) => [`${GONE}${today}:${c.id}`, { v: 1, card: raw.get(c.id) ?? c, page: pages[PAGE + c.id] ?? null }]));
      return (await commit(ctx, { ...before, ...Object.fromEntries(pageKeys.map((k) => [k, pages[k]])) }, { ...written(before, cards), ...bin }, leaving.map((c) => PAGE + c.id))) ? leaving : null;
    }));
  }
  if (!out.length) throw notThere();
  const bin = (await inBin(ctx)).sort((a, b) => (a.key < b.key ? 1 : -1)), kept = new Set(fresh(bin, today).slice(0, GONE_MAX));
  const old = bin.filter((b) => !kept.has(b)).map((b) => b.key).slice(0, 500);
  if (old.length) await ctx.cap("storage.kv", "deleteMany", { keys: old });
  return out;
}

interface Binned { at: Bin; person: Person; kept: { card: unknown; page: unknown } }
async function readBin(ctx: WorkerCtx, bin: readonly Bin[]): Promise<Binned[]> {
  const out: Binned[] = [];
  for (let i = 0; i < bin.length; i += STEP) {
    const some = bin.slice(i, i + STEP), values = await getMany(ctx, some.map((b) => b.key));
    for (const at of some) { const v = values[at.key], card = isObj(v) ? readCard(v.card) : null; if (card && isObj(v)) out.push({ at, person: personOf(card, readPage(v.page)), kept: { card: v.card, page: v.page } }); }
  }
  return out;
}
/** Those who can still be brought back, the last deleted first. */
export const deletedPeople = async (ctx: WorkerCtx, today: string): Promise<{ at: Bin; person: Person }[]> =>
  (await readBin(ctx, fresh(await inBin(ctx), today))).sort((a, b) => (a.at.day === b.at.day ? (fold(a.person.name) < fold(b.person.name) ? -1 : 1) : a.at.day < b.at.day ? 1 : -1));

export async function restorePeople(ctx: WorkerCtx, ids: readonly string[], today: string): Promise<Person[]> {
  const found = await readBin(ctx, fresh(await inBin(ctx), today).filter((b) => ids.includes(b.id)));
  if (!found.length) throw problem("That person can no longer be brought back.", "not_found");
  full((await readCards(ctx)).length, found.length);
  await addPeople(ctx, found.map((f) => ({ person: f.person, bin: f.at.key, kept: f.kept })));
  return found.map((f) => f.person);
}
