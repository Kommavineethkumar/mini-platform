// People's worker: the person's contacts in `storage.person`, every change kept with what was there before so that it can be
// taken back, and the screen of Mini's launcher that shows them. docs/design/people.md.
//
// Keys:
//   p/<id>            one contact
//   link/<id>         two people who belong together, once for both (core/links.ts). The id says who they are, so a person's
//                     links are found from the keys alone, and the contacts are read without them
//   notsame           pair keys of cards the person said are two people
//   me                the card that is the person's own, and what they last ticked to show of it (`Mine`)
//   group/<id>        a saved group: its name and rules, never who is in it (core/groups.ts)
//   agent             { lookup: false } once the person turned off that Mini's Agent looks people up when they ask
//   photo/<id>, loose/<id>   photos, beside the cards (photoStore.ts). A card holds the id of its own
//   glance            whom the widget reads, only while there are more people than it can read (glance.ts)
//   change/<id>       one change: its words, the `updatedAt` each contact got, and what was there before
//   before/<id>/<n>   what was there before, when it is too much for one value
//
// Two calls at once: each contact is a key of its own, so changes to different people never touch. `storage.person` has no
// compare-and-set, so two saves of the same contact in the same moment can both pass the `was` check and the later one wins
// (the earlier one is still under Recent changes); two "not the same person" presses in the same moment can lose one, which is
// then asked again; and two large imports at once can together pass the limit.
import { defineWorker, type WorkerActions, type WorkerCtx } from "@mini/sdk/worker";
import { agentAsks, callerOf, cannotOpen, failed, notAsked, problem, refused, turnedOff } from "./access";
import { besideOf } from "./beside-client";
import { cleanDraft, cleanTag, newId } from "./core/clean";
import { findPeople } from "./core/find";
import { cleanGroup, isGroupId, readGroup } from "./core/groups";
import { fold } from "./core/keys";
import { cleanName, cleanRelated, cleanWord, connect, connectionsOf, endsOf, isLinkId, type LinkHow, type LinkStep, moveLinks, whoIsNamed, type Wanted } from "./core/links";
import { cleanAsked, cleanFields, lookUp } from "./core/lookup";
import { nameOf, oneLine } from "./core/named";
import { pairKey } from "./core/same";
import { idsToRead, keepGlance } from "./glance";
import { findScreen, namesFor, pickRows, reachOf } from "./launcherScreen";
import { freePhotos, holdPhotos, keepPhotos, looseIds, photosOff, readPhotos, withPhotos } from "./photoStore";
import { BEFORE, erase, keysOf, pool, read, readMany, write } from "./store";
import { LIMITS, type Change, type Contact, type Draft, type Link, type Mine, type PeopleActions, type Related, type SavedGroup } from "./types";
import { yourPeople } from "./widget";

/** The contract as a plain object type: an interface has no index signature, which `defineWorker` asks for. */
type Actions = { [K in keyof PeopleActions]: PeopleActions[K] };

const PERSON = "p/";
const LINK = "link/";
const NOTSAME = "notsame";
const ME = "me";
const GROUP = "group/";
const AGENT = "agent";
const CHANGE = "change/";

/** Characters of JSON in one stored value: at most three bytes each, so it stays under the host's 1 MB. */
const VALUE_CHARS = 300_000;
const PAIRS_MAX = 10_000;
/** Details of one card that can be ticked: four lists, the company and the birthday, with room to spare. */
const SHOWN_MAX = 4 * LIMITS.details + 10;
const DAY_MS = 86_400_000;
/** Parts of a change that never got its record (Mini stopped in between) are cleared after this long. */
const ORPHAN_MS = 3_600_000;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const random = () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 2 ** 32;
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

// ---------------------------------------------------------------- the store (store.ts), as cards and links

const isContact = (v: unknown, id: string): v is Contact =>
  isRecord(v) && v.id === id && typeof v.name === "string" && typeof v.updatedAt === "number"
  && [v.emails, v.phones, v.links, v.addresses, v.tags, v.dates].every(Array.isArray);

const isId = (v: unknown): v is string => typeof v === "string" && /^c_[a-z0-9]{16}$/.test(v);

async function contactsOf(ctx: WorkerCtx, ids: readonly string[]): Promise<Map<string, Contact>> {
  const got = await readMany(ctx, ids.map((id) => PERSON + id));
  const out = new Map<string, Contact>();
  for (const id of ids) { const v = got.get(PERSON + id); if (isContact(v, id)) out.set(id, v); }
  return out;
}

async function everyone(ctx: WorkerCtx): Promise<Contact[]> {
  const ids = (await keysOf(ctx, PERSON)).map((k) => k.slice(PERSON.length));
  const all = [...(await contactsOf(ctx, ids)).values()];
  if (all.length < ids.length) ctx.log(`${ids.length - all.length} contacts could not be read`);
  return all;
}

const isLink = (v: unknown, id: string): v is Link =>
  isRecord(v) && v.id === id && isId(v.of) && (isId(v.to) || typeof v.name === "string") && (v.word === undefined || typeof v.word === "string") && typeof v.updatedAt === "number";

async function linksAt(ctx: WorkerCtx, ids: readonly string[]): Promise<Map<string, Link>> {
  const got = await readMany(ctx, ids.map((id) => LINK + id));
  const out = new Map<string, Link>();
  for (const id of ids) { const v = got.get(LINK + id); if (isLink(v, id)) out.set(id, v); }
  return out;
}

const linkIds = async (ctx: WorkerCtx): Promise<string[]> => (await keysOf(ctx, LINK)).map((k) => k.slice(LINK.length)).filter(isLinkId);

/** Every link of these people. */
async function linksWith(ctx: WorkerCtx, who: Iterable<string>): Promise<Link[]> {
  const some = new Set(who);
  if (!some.size) return [];
  return [...(await linksAt(ctx, (await linkIds(ctx)).filter((id) => endsOf(id).some((end) => some.has(end))))).values()];
}

/** Writes a contact or a link, or removes it. */
async function put(ctx: WorkerCtx, id: string, next: Contact | Link | null): Promise<void> {
  const key = (isLinkId(id) ? LINK : PERSON) + id;
  await (next ? write(ctx, key, next) : erase(ctx, key));
}

const pairsOf = async (ctx: WorkerCtx): Promise<string[]> => {
  const v = await read(ctx, NOTSAME);
  return Array.isArray(v) ? v.filter((p): p is string => typeof p === "string") : [];
};

/** The mark as it is kept. Its card may be gone for a moment: whoever shows it looks. */
async function mineOf(ctx: WorkerCtx): Promise<Mine | null> {
  const v = await read(ctx, ME);
  if (!isRecord(v) || !isId(v.id)) return null;
  return { id: v.id, ...(Array.isArray(v.show) ? { show: v.show.filter((k): k is string => typeof k === "string") } : {}) };
}

/** On until it was turned off: what is there is only ever `{ lookup: false }`. */
async function agentMay(ctx: WorkerCtx): Promise<boolean> {
  const v = await read(ctx, AGENT);
  return !(isRecord(v) && v.lookup === false);
}

/** Who `id` belongs with, by name. */
async function connectedTo(ctx: WorkerCtx, id: string) {
  const links = await linksWith(ctx, [id]);
  const names = await contactsOf(ctx, [...new Set(links.flatMap((l) => endsOf(l.id)))]);
  return connectionsOf(id, links, (other) => { const c = names.get(other); return c && nameOf(c); });
}

// ---------------------------------------------------------------- changes and undo

/** One contact in a change: what it was and what it became; null is "not there". A link is kept in a change the same way. */
interface Step { id: string; before: Contact | null; next: Contact | null }

interface Kept {
  change: Change;
  /** What was there before. A contact that is in `after` only was added. In `before/` keys instead when `parts` says how many. */
  before: { id: string; value: Contact | Link }[];
  parts?: number;
  /** The `updatedAt` the change left each contact with; null: removed. Anything else there now was edited since. */
  after: { id: string; updatedAt: number | null }[];
  /** "Two people" pairs that went with a removed contact. */
  notsame?: string[];
  /** The mark on the person's own card, when that card went, and the card it moved to (a merge); null: it went too. */
  me?: { was: Mine; to: string | null };
}

/** A change's id starts with its time, so the keys alone say which are the newest and which are too old. */
const changeId = (at: number) => `u_${at.toString(36).padStart(9, "0")}${newId(random).slice(2, 10)}`;
const isChangeId = (v: unknown): v is string => typeof v === "string" && /^u_[a-z0-9]{17}$/.test(v);
const madeAt = (id: string) => Number.parseInt(id.slice(2, 11), 36);

/** The changes that can still be undone, newest first. */
async function liveChanges(ctx: WorkerCtx, now: number): Promise<string[]> {
  const ids = (await keysOf(ctx, CHANGE)).map((k) => k.slice(CHANGE.length)).filter(isChangeId);
  return ids.filter((id) => madeAt(id) > now - LIMITS.changeDays * DAY_MS).sort().reverse().slice(0, LIMITS.changes);
}

/** `rows` cut into lists that each fit one stored value. */
function inParts<T>(rows: readonly T[]): T[][] {
  const out: T[][] = [];
  let part: T[] = [];
  let size = 0;
  for (const row of rows) {
    const chars = JSON.stringify(row).length + 1;
    if (!out.length || size + chars > VALUE_CHARS) { part = []; out.push(part); size = 0; }
    part.push(row);
    size += chars;
  }
  return out;
}

async function dropChanges(ctx: WorkerCtx, gone: (id: string) => boolean): Promise<void> {
  const keys = [...await keysOf(ctx, CHANGE), ...await keysOf(ctx, BEFORE)];
  await pool(keys.filter((k) => gone(k.split("/")[1] ?? "")), async (k) => { await erase(ctx, k); });
}

/**
 * Makes a change. Its record is written first, so whatever happens next (a full disk, Mini closing half way) can be taken
 * back. When a write fails, what was written is taken back here and the caller says that nothing was kept. `into`: the card
 * that a removed one was merged into, which takes over the mark of the person's own card.
 */
async function commit(ctx: WorkerCtx, at: number, label: string, cards: Step[], failure: string, links: LinkStep[] = [], into: string | null = null): Promise<Change> {
  const steps: (Step | LinkStep)[] = [...cards, ...links];
  const change: Change = { id: changeId(at), at, label, count: cards.length || links.length };
  const gone = cards.filter((s) => !s.next).map((s) => s.id);
  const pairs = gone.length ? await pairsOf(ctx) : [];
  const loose = pairs.filter((p) => gone.some((id) => p.includes(id)));
  const mine = gone.length ? await mineOf(ctx) : null;
  const me = mine && gone.includes(mine.id) ? { was: mine, to: into } : null;
  const before = steps.flatMap((s) => (s.before ? [{ id: s.id, value: s.before }] : []));
  const parts = inParts(before);
  const kept: Kept = {
    change, before: parts.length > 1 ? [] : before, ...(parts.length > 1 ? { parts: parts.length } : {}),
    after: steps.map((s) => ({ id: s.id, updatedAt: s.next?.updatedAt ?? null })), ...(loose.length ? { notsame: loose } : {}), ...(me ? { me } : {}),
  };
  const photos = photosOff(cards);
  const started: (Step | LinkStep)[] = [];
  try {
    if (photos.length) await holdPhotos(ctx, change.id, photos);
    if (kept.parts) for (const [n, part] of parts.entries()) await write(ctx, `${BEFORE}${change.id}/${n}`, part);
    await write(ctx, CHANGE + change.id, kept);
    await pool(steps, async (s) => { started.push(s); await put(ctx, s.id, s.next); });
  } catch (e) {
    ctx.log("a change was taken back", String((e as Error)?.message ?? e));
    try {
      await pool(started, (s) => put(ctx, s.id, s.before));
    } catch {
      throw problem("internal", "Mini could not finish this, and could not take back all of it. Open Recent changes in People and press Undo.", "half_done");
    }
    await dropChanges(ctx, (id) => id === change.id).catch(() => undefined);
    throw failed(failure, e, "nothing_kept");
  }
  // From here on it is housekeeping: a failure leaves something small behind and never undoes what the person did.
  try {
    if (me) await (me.to ? write(ctx, ME, { ...me.was, id: me.to }) : erase(ctx, ME));
    if (loose.length) await write(ctx, NOTSAME, pairs.filter((p) => !loose.includes(p)));
    await keepGlance(ctx, cards, (await keysOf(ctx, PERSON)).length, () => everyone(ctx));
    const live = new Set(await liveChanges(ctx, at));
    const heads = new Set((await keysOf(ctx, CHANGE)).map((k) => k.slice(CHANGE.length)));
    const old = (id: string) => !live.has(id) && (heads.has(id) || !(madeAt(id) > at - ORPHAN_MS));
    await freePhotos(ctx, old, [], () => everyone(ctx));
    await dropChanges(ctx, old);
  } catch (e) { ctx.log("old changes were not cleared", String((e as Error)?.message ?? e)); }
  return change;
}

/**
 * What an undo does to the links. A connection changed since stays, like a card that was edited. One whose other person was
 * removed since waits with that removal, so both come back whichever is undone first; and a card that goes takes along the
 * links it got since. A change of one connection alone says why it cannot be taken back.
 */
async function linksBack(ctx: WorkerCtx, kept: Kept, before: ReadonlyMap<string, Link>, cards: readonly Step[], stay: ReadonlySet<string>): Promise<LinkStep[]> {
  const touched = kept.after.filter((a) => isLinkId(a.id));
  const alone = touched.length === kept.after.length;
  const gone = new Set(cards.filter((s) => !s.next).map((s) => s.id));
  if (!touched.length && !gone.size) return [];
  const now = await linksAt(ctx, touched.map((a) => a.id));
  const steps = new Map<string, LinkStep>();
  for (const { id, updatedAt } of touched) {
    const old = before.get(id) ?? null;
    const there = now.get(id) ?? null;
    if ((there?.updatedAt ?? null) === (old?.updatedAt ?? null)) continue;
    if ((there?.updatedAt ?? null) === updatedAt && !endsOf(id).every((end) => stay.has(end))) steps.set(id, { id, before: there, next: old });
    else if (alone) throw changedSince("This connection was changed since, so it stays as it is.");
  }
  for (const link of await linksWith(ctx, gone)) if (!steps.has(link.id)) steps.set(link.id, { id: link.id, before: link, next: null });
  const back = [...steps.values()].flatMap((s) => (s.next ? [s.next] : []));
  const here = await contactsOf(ctx, [...new Set(back.flatMap((l) => endsOf(l.id)))]);
  for (const c of cards) if (c.next) here.set(c.id, c.next); else here.delete(c.id);
  for (const link of back) {
    const missing = endsOf(link.id).find((end) => !here.has(end));
    if (!missing) continue;
    if (alone) throw problem("not_found", "One of these two is not in People any more, so the connection cannot come back.");
    steps.delete(link.id);
    await waitWith(ctx, missing, link);
  }
  return [...steps.values()];
}

/** Adds a link to the change that removed `who`, as if it had gone then. Once that change is too old to undo, the link is gone too. */
async function waitWith(ctx: WorkerCtx, who: string, link: Link): Promise<void> {
  for (const id of await liveChanges(ctx, Date.now())) {
    const kept = await read(ctx, CHANGE + id) as Kept | null;
    if (!kept?.after.some((a) => a.id === who && a.updatedAt === null)) continue;
    if (kept.after.some((a) => a.id === link.id)) return;
    const row = { id: link.id, value: link };
    if (kept.parts) await write(ctx, `${BEFORE}${id}/${kept.parts}`, [row]);
    await write(ctx, CHANGE + id, {
      ...kept, ...(kept.parts ? { parts: kept.parts + 1 } : { before: [...kept.before, row] }), after: [...kept.after, { id: link.id, updatedAt: null }],
    } satisfies Kept);
    return;
  }
}

async function undo(ctx: WorkerCtx, id: unknown): Promise<{ undone: number; kept: number }> {
  const kept = isChangeId(id) && madeAt(id) > Date.now() - LIMITS.changeDays * DAY_MS ? await read(ctx, CHANGE + id) as Kept | null : null;
  if (!kept) throw problem("not_found", `This change can no longer be undone. People keeps the last ${LIMITS.changes} for ${LIMITS.changeDays} days.`);
  const rows = [...kept.before];
  if (kept.parts) {
    const keys = Array.from({ length: kept.parts }, (_, n) => `${BEFORE}${kept.change.id}/${n}`);
    const got = await readMany(ctx, keys);
    if (got.size < keys.length) throw problem("not_found", "Part of what was there before is missing, so this change cannot be undone.");
    for (const k of keys) rows.push(...got.get(k) as Kept["before"]);
  }
  const before = new Map(rows.map((b) => [b.id, b.value]));
  const cards = kept.after.filter((a) => !isLinkId(a.id));
  const now = await contactsOf(ctx, cards.map((a) => a.id));
  const steps: Step[] = [];
  const stay = new Set<string>();
  let undone = 0;
  for (const { id: who, updatedAt } of cards) {
    const old = (before.get(who) ?? null) as Contact | null;
    const there = now.get(who) ?? null;
    // Already as it was: an undo that stopped half way goes on from here.
    if ((there?.updatedAt ?? null) === (old?.updatedAt ?? null)) undone++;
    else if ((there?.updatedAt ?? null) !== updatedAt) stay.add(who);
    else steps.push({ id: who, before: there, next: old });
  }
  const left = stay.size;
  // When every card of the change stays as it is now, so does what connects them.
  const links = left && !undone && !steps.length ? [] : await linksBack(ctx, kept, before as Map<string, Link>, steps, stay);
  const more = steps.filter((s) => !s.before).length - steps.filter((s) => !s.next).length;
  if (more > 0) await room(ctx, more);
  try {
    await pool(steps, async (s) => { await put(ctx, s.id, s.next); undone++; });
    await pool(links, (s) => put(ctx, s.id, s.next));
  } catch (e) {
    ctx.log("undo stopped", String((e as Error)?.message ?? e));
    throw failed("Undo stopped half way, and can still finish.", e, "half_done");
  }
  // A change of nothing but a connection.
  if (!cards.length) undone = 1;
  if (undone) {
    try {
      if (kept.notsame?.length) await write(ctx, NOTSAME, [...new Set([...await pairsOf(ctx), ...kept.notsame])]);
      const mine = await mineOf(ctx);
      // The mark goes back with its card, unless the person has marked another since. What they ticked last stays.
      if (kept.me && (mine?.id ?? null) === kept.me.to) await write(ctx, ME, { ...kept.me.was, ...(mine?.show ? { show: mine.show } : {}) });
      else if (mine && !(await contactsOf(ctx, [mine.id])).size) await erase(ctx, ME);
      await keepGlance(ctx, steps, (await keysOf(ctx, PERSON)).length, () => everyone(ctx));
      await freePhotos(ctx, (c) => c === kept.change.id, photosOff(steps), () => everyone(ctx));
      await dropChanges(ctx, (c) => c === kept.change.id);
    } catch (e) { ctx.log("the undone change was not cleared", String((e as Error)?.message ?? e)); }
  }
  return { undone, kept: left };
}

// ---------------------------------------------------------------- checking what comes in

function cleaned(value: unknown, which = ""): Draft {
  try { return cleanDraft(value); } catch (e) { throw problem("invalid_input", which + String((e as Error)?.message ?? e)); }
}

function tagged(value: unknown): string {
  try { return cleanTag(value ?? undefined); } catch (e) { throw problem("invalid_input", String((e as Error)?.message ?? e)); }
}

/** A name or a word for a connection, checked by `clean`. */
function said<T>(clean: () => T, which = ""): T {
  try { return clean(); } catch (e) { throw problem("invalid_input", which + String((e as Error)?.message ?? e)); }
}

const linkHow = (at: number, names: ReadonlyMap<string, Pick<Contact, "name">>): LinkHow => ({ at, nameOf: (id) => names.get(id)?.name, freshId: () => newId(random) });

/** Refuses links beyond the limit. */
async function linkRoom(ctx: WorkerCtx, steps: readonly LinkStep[]): Promise<void> {
  const more = steps.filter((s) => !s.before).length - steps.filter((s) => !s.next).length;
  if (more > 0 && (await linkIds(ctx)).length + more > LIMITS.links) throw problem("conflict", `People keeps up to ${LIMITS.links.toLocaleString("en")} connections, and these do not fit.`, "too_many");
}

/**
 * The links an import makes of the names its cards give. A name becomes a link to a card only when exactly one person has it,
 * in the file or here already; otherwise it stays a name.
 */
async function linksOfImport(ctx: WorkerCtx, at: number, steps: readonly Step[], related: ReadonlyMap<string, Related[]>): Promise<LinkStep[]> {
  if (!related.size) return [];
  const all = new Map((await everyone(ctx)).map((c) => [c.id, c]));
  for (const s of steps) if (s.next) all.set(s.id, s.next);
  const find = whoIsNamed(all.values());
  const wanted = [...related].flatMap(([of, list]) => list.map(({ name, word }): Wanted => {
    const to = find(name, of);
    return { of, ...(to ? { to } : { name }), ...(word ? { word } : {}) };
  }));
  const links = connect(await linksWith(ctx, wanted.flatMap((w) => [w.of, w.to ?? w.of])), wanted, { ...linkHow(at, all), fill: true });
  await linkRoom(ctx, links);
  return links;
}

async function room(ctx: WorkerCtx, adding: number): Promise<Set<string>> {
  const ids = new Set((await keysOf(ctx, PERSON)).map((k) => k.slice(PERSON.length)));
  if (ids.size + adding > LIMITS.people) {
    throw problem("conflict", `People keeps up to ${LIMITS.people} contacts. There are ${ids.size} now, so ${adding} more ${adding === 1 ? "does" : "do"} not fit. Remove some first.`, "too_many");
  }
  return ids;
}

function freshId(taken: Set<string>): string {
  for (;;) {
    const id = newId(random);
    if (!taken.has(id)) { taken.add(id); return id; }
  }
}

async function contactOf(ctx: WorkerCtx, id: unknown): Promise<Contact> {
  const found = isId(id) ? (await contactsOf(ctx, [id])).get(id) : undefined;
  if (!found) throw problem("not_found", "This contact is not in People any more. If it was removed by mistake, press Undo under Recent changes.");
  return found;
}

/** A link and what its two people are called. */
async function linkOf(ctx: WorkerCtx, id: unknown): Promise<{ link: Link; of: string; name: string }> {
  const link = isLinkId(id) ? (await linksAt(ctx, [id])).get(id) : undefined;
  if (!link) throw problem("not_found", "This connection is not there any more.");
  const who = await contactsOf(ctx, endsOf(link.id));
  const called = (end: string | undefined) => { const c = end && who.get(end); return c ? nameOf(c) : "someone"; };
  return { link, of: called(link.of), name: link.name ?? called(link.to) };
}

const changedSince = (message: string) => problem("conflict", message, "changed");

/** After every contact it follows, so an edit in the same millisecond, or after the clock went back, still counts as one. */
const timeAfter = (...was: (Contact | undefined)[]) => Math.max(Date.now(), ...was.map((c) => (c?.updatedAt ?? 0) + 1));

const listOf = (v: unknown, name: string): unknown[] => {
  if (!Array.isArray(v)) throw problem("invalid_input", `${name} must be a list.`);
  return v;
};

// ---------------------------------------------------------------- the actions

/** A card's photo, as a part of the next one. It never comes from what a view sends as the card. */
const photoOf = ({ photo }: Pick<Contact, "photo">): Pick<Contact, "photo"> => (photo ? { photo } : {});

/** Every field of a card that this version knows. */
const KNOWN: Record<keyof Contact, true> = {
  id: true, name: true, nickname: true, emails: true, phones: true, links: true, addresses: true, company: true, role: true, about: true, tags: true,
  birthday: true, dates: true, zone: true, starred: true, photo: true, from: true, createdAt: true, updatedAt: true,
};
/** What a newer version wrote in a card beside those: it goes along when the card is written again. */
const beyond = (c: Contact): object => Object.fromEntries(Object.entries(c).filter(([k]) => !Object.hasOwn(KNOWN, k)));

const LOOKUP: keyof Actions = "people.lookup.v1";
const NOT_SAVED = "Mini could not save this, so nothing was changed.";

const actions: WorkerActions<Actions> = {
  async "people.list.v1"(_input, ctx) {
    return { people: await everyone(ctx) };
  },

  async "people.save.v1"(input, ctx) {
    const draft = cleaned(input?.contact);
    const { id } = input.contact;
    /** Kept only once nothing else can refuse the card, and gone again when it is not saved. */
    const keepPhoto = async () => (input.photo === undefined ? [] : (await actions["people.photos.keep.v1"]({ photos: [input.photo] }, ctx)).ids);
    if (id === undefined || id === null) {
      const taken = await room(ctx, 1);
      const photos = await keepPhoto();
      const at = Date.now();
      const contact: Contact = { ...draft, ...photoOf({ photo: photos[0] }), from: draft.from ?? { kind: "typed" }, id: freshId(taken), createdAt: at, updatedAt: at };
      return { contact, change: await withPhotos(ctx, photos, () => commit(ctx, at, `Added ${nameOf(contact)}`, [{ id: contact.id, before: null, next: contact }], NOT_SAVED)) };
    }
    const old = await contactOf(ctx, id);
    if (typeof input.was === "number" && input.was !== old.updatedAt) {
      throw changedSince(`${nameOf(old)} was changed somewhere else since you opened it. Open it again to see the change, then edit it.`);
    }
    const photos = await keepPhoto();
    const at = timeAfter(old);
    const from = draft.from ?? old.from;
    const contact: Contact = { ...beyond(old), ...draft, ...photoOf(photos.length ? { photo: photos[0] } : old), ...(from ? { from } : {}), id: old.id, createdAt: old.createdAt, updatedAt: at };
    return { contact, change: await withPhotos(ctx, photos, () => commit(ctx, at, `Changed ${nameOf(contact)}`, [{ id: old.id, before: old, next: contact }], NOT_SAVED)) };
  },

  async "people.remove.v1"(input, ctx) {
    const ids = [...new Set(listOf(input?.ids, "ids"))].filter(isId);
    const found = [...(await contactsOf(ctx, ids)).values()];
    const [first] = found;
    if (!first) throw problem("not_found", "These contacts are not in People any more.");
    const label = `Removed ${found.length === 1 ? nameOf(first) : people(found.length)}`;
    const links = (await linksWith(ctx, found.map((c) => c.id))).map((l) => ({ id: l.id, before: l, next: null }));
    return { change: await commit(ctx, Date.now(), label, found.map((c) => ({ id: c.id, before: c, next: null })), "Mini could not remove this, so nothing was changed.", links) };
  },

  async "people.tag.v1"(input, ctx) {
    const ids = [...new Set(listOf(input?.ids, "ids"))].filter(isId);
    const add = tagged(input.add);
    const off = fold(tagged(input.remove));
    if (!add && !off) throw problem("invalid_input", "Type a tag first.");
    const found = [...(await contactsOf(ctx, ids)).values()];
    if (!found.length) throw problem("not_found", "These contacts are not in People any more.");
    const steps: Step[] = [];
    let same = 0;
    let full = 0;
    for (const old of found) {
      const tags = off ? old.tags.filter((t) => fold(t) !== off) : [...old.tags];
      const more = add !== "" && !tags.some((t) => fold(t) === fold(add));
      const fits = tags.length < LIMITS.tags;
      if (more && fits) tags.push(add);
      if (more && !fits) full++;
      else if (!more && tags.length === old.tags.length) same++;
      if (tags.length === old.tags.length && tags.every((t, i) => t === old.tags[i])) continue;
      steps.push({ id: old.id, before: old, next: { ...old, tags, updatedAt: timeAfter(old) } });
    }
    const [first] = steps;
    if (!first?.next) return { changed: 0, same, full, change: null };
    const who = steps.length === 1 ? nameOf(first.next) : people(steps.length);
    const label = add ? `Added the tag “${add}” to ${who}` : `Took the tag “${tagged(input.remove)}” off ${who}`;
    return { changed: steps.length, same, full, change: await commit(ctx, Date.now(), label, steps, NOT_SAVED) };
  },

  "people.photos.v1": async (input, ctx) => ({ photos: await readPhotos(ctx, input?.ids) }),

  async "people.photos.keep.v1"(input, ctx) {
    try { return { ids: await keepPhotos(ctx, input?.photos) }; }
    catch (e) { throw (e as { code?: unknown }).code === "invalid_input" ? e : failed("Mini could not keep the photos, so nothing was changed.", e, "nothing_kept"); }
  },

  async "people.photo.set.v1"(input, ctx) {
    const old = await contactOf(ctx, input?.id);
    const { photo: was, ...rest } = old;
    if (input.photo === undefined) throw problem("invalid_input", "Choose a photo first.");
    const step = (photo?: string) => ({ ...rest, ...(photo ? { photo } : {}), updatedAt: timeAfter(old) });
    if (input.photo === null) {
      if (!was) return { contact: old, change: null };
      const contact = step();
      return { contact, change: await commit(ctx, Date.now(), `Took the photo off ${nameOf(old)}`, [{ id: old.id, before: old, next: contact }], NOT_SAVED) };
    }
    const { ids } = await actions["people.photos.keep.v1"]({ photos: [input.photo] }, ctx);
    const contact = step(ids[0]);
    const label = was ? `Changed the photo of ${nameOf(old)}` : `Added a photo of ${nameOf(old)}`;
    return { contact, change: await withPhotos(ctx, ids, () => commit(ctx, Date.now(), label, [{ id: old.id, before: old, next: contact }], NOT_SAVED)) };
  },

  async "people.import.v1"(input, ctx) {
    const add = listOf(input?.add, "add");
    const fill = listOf(input?.fill, "fill");
    const file = oneLine(typeof input.fileName === "string" ? input.fileName : "", 120) || "a file";
    if (!add.length && !fill.length) throw problem("invalid_input", "There is nothing new to keep in this file.");
    const taken = await room(ctx, add.length);
    const photoIn = await looseIds(ctx, [...add, ...fill]);
    const at = Date.now();
    const related = new Map<string, Related[]>();
    const named = (id: string, value: unknown, which: string) => {
      const list = said(() => cleanRelated((value as Draft).related), which);
      if (list.length) related.set(id, list);
    };
    const steps = add.map((value, i): Step => {
      const draft = cleaned(value, `Card ${i + 1} of the file: `);
      const id = freshId(taken);
      named(id, value, `Card ${i + 1} of the file: `);
      return { id, before: null, next: { ...draft, ...photoOf({ photo: photoIn(value) }), from: draft.from?.kind === "file" ? draft.from : { kind: "file", name: file }, id, createdAt: at, updatedAt: at } };
    });
    const ids = fill.map((c) => (isRecord(c) && isId(c.id) ? c.id : ""));
    if (new Set(ids).size < ids.length) throw problem("invalid_input", "The same contact is in the list twice.");
    const olds = await contactsOf(ctx, ids);
    for (const [i, value] of fill.entries()) {
      const old = olds.get(ids[i] ?? "");
      // The plan was made from the card as it was then, and carries its time: anything else would write over a later edit.
      if (!old || (value as Contact).updatedAt !== old.updatedAt) {
        throw changedSince("Your contacts changed since you looked this over. Start the import again to see what it would do now.");
      }
      const draft = cleaned(value, `${nameOf(old)}: `);
      named(old.id, value, `${nameOf(old)}: `);
      const from = draft.from ?? old.from;
      // The photo that is on the card stays: a file adds one only where there is none.
      steps.push({ id: old.id, before: old, next: { ...beyond(old), ...draft, ...photoOf(old.photo ? old : { photo: photoIn(value) }), ...(from ? { from } : {}), id: old.id, createdAt: old.createdAt, updatedAt: timeAfter(old) } });
    }
    const label = `${add.length ? "Imported" : "Updated"} ${people(steps.length)} from ${file}`;
    const photos = steps.flatMap((s) => (s.next?.photo && !s.before?.photo ? [s.next.photo] : []));
    const change = await withPhotos(ctx, photos, async () => commit(ctx, at, label, steps, "Mini could not import this, so nothing was kept.", await linksOfImport(ctx, at, steps, related)));
    return { added: add.length, filled: fill.length, change };
  },

  async "people.merge.v1"(input, ctx) {
    if (input?.keep === input?.drop) throw problem("invalid_input", "Choose two different contacts to merge.");
    const [keep, drop] = [await contactOf(ctx, input.keep), await contactOf(ctx, input.drop)];
    const draft = cleaned(input.result);
    const at = timeAfter(keep, drop);
    const from = draft.from ?? keep.from;
    const contact: Contact = { ...beyond(drop), ...beyond(keep), ...draft, ...photoOf(keep.photo ? keep : drop), ...(from ? { from } : {}), id: keep.id, createdAt: keep.createdAt, updatedAt: at };
    const old = await linksWith(ctx, [keep.id, drop.id]);
    const names = (await contactsOf(ctx, [...new Set(old.flatMap((l) => endsOf(l.id)))])).set(keep.id, contact);
    const links = moveLinks(old, drop.id, keep.id, linkHow(at, names));
    const change = await commit(ctx, at, `Merged two cards for ${nameOf(contact)}`, [{ id: keep.id, before: keep, next: contact }, { id: drop.id, before: drop, next: null }], "Mini could not merge these, so both cards are as they were.", links, keep.id);
    return { contact, change };
  },

  async "people.links.v1"(_input, ctx) {
    const ids = await linkIds(ctx);
    return { links: [...(await linksAt(ctx, ids)).values()] };
  },

  async "people.connect.v1"(input, ctx) {
    const word = said(() => cleanWord(input?.word));
    const of = await contactOf(ctx, input.of);
    const other = input.to === undefined || input.to === null ? undefined : await contactOf(ctx, input.to);
    if (other?.id === of.id) throw problem("invalid_input", "Choose someone else to connect them with.");
    const name = other ? nameOf(other) : said(() => cleanName(input.name));
    const at = Date.now();
    const had = await linksWith(ctx, [of.id, ...(other ? [other.id] : [])]);
    const names = new Map([of, ...(other ? [other] : [])].map((c) => [c.id, c]));
    const links = connect(had, [{ of: of.id, ...(other ? { to: other.id } : { name }), ...(word ? { word } : {}) }], linkHow(at, names));
    if (!links.length) return { change: null };
    await linkRoom(ctx, links);
    const label = links.some((s) => s.before && s.next) ? `Changed how ${nameOf(of)} and ${name} are connected` : `Connected ${nameOf(of)} and ${name}`;
    return { change: await commit(ctx, at, label, [], NOT_SAVED, links) };
  },

  async "people.disconnect.v1"(input, ctx) {
    const { link, of, name } = await linkOf(ctx, input?.link);
    return { change: await commit(ctx, Date.now(), `${of} and ${name} are no longer connected`, [], NOT_SAVED, [{ id: link.id, before: link, next: null }]) };
  },

  async "people.connect.card.v1"(input, ctx) {
    const { link, name } = await linkOf(ctx, input?.link);
    if (link.name === undefined) throw problem("invalid_input", `${name} has a card already.`);
    const taken = await room(ctx, 1);
    const at = Date.now();
    const contact: Contact = { ...cleaned({ name: link.name, from: { kind: "typed" } }), id: freshId(taken), createdAt: at, updatedAt: at };
    const links = connect([link], [{ of: link.of, to: contact.id }], linkHow(at, new Map([[contact.id, contact]])));
    return { contact, change: await commit(ctx, at, `Added ${name}`, [{ id: contact.id, before: null, next: contact }], NOT_SAVED, links) };
  },

  async "people.notsame.v1"(input, ctx) {
    if (input?.a === input?.b) throw problem("invalid_input", "Choose two different contacts to keep apart.");
    const [a, b] = [await contactOf(ctx, input.a), await contactOf(ctx, input.b)];
    const pair = pairKey(a.id, b.id);
    const pairs = await pairsOf(ctx);
    if (input.again === true) { if (pairs.includes(pair)) await write(ctx, NOTSAME, pairs.filter((p) => p !== pair)); }
    else if (!pairs.includes(pair)) await write(ctx, NOTSAME, [...pairs, pair].slice(-PAIRS_MAX));
    return { ok: true };
  },

  async "people.notsame.list.v1"(_input, ctx) {
    return { pairs: await pairsOf(ctx) };
  },

  "people.undo.v1": (input, ctx) => undo(ctx, input?.change),

  async "people.changes.v1"(_input, ctx) {
    const keys = (await liveChanges(ctx, Date.now())).map((id) => CHANGE + id);
    const got = await readMany(ctx, keys);
    return { changes: keys.flatMap((k) => { const kept = got.get(k) as Kept | undefined; return kept?.change ? [kept.change] : []; }) };
  },

  async "people.me.v1"(_input, ctx) {
    const me = await mineOf(ctx);
    return { me: me && (await contactsOf(ctx, [me.id])).size ? me : null };
  },

  async "people.me.set.v1"(input, ctx) {
    if (input?.me === null) { await erase(ctx, ME); return { me: null }; }
    const { id } = await contactOf(ctx, input?.me?.id);
    const { show } = input.me;
    if (show !== undefined && !(Array.isArray(show) && show.length <= SHOWN_MAX && show.every((k) => typeof k === "string" && k.length <= LIMITS.detail + 20))) {
      throw problem("invalid_input", "What to show of a card must be a list of its details.");
    }
    const me: Mine = { id, ...(show ? { show } : {}) };
    try { await write(ctx, ME, me); } catch (e) { throw failed(NOT_SAVED, e, "nothing_kept"); }
    return { me };
  },

  async "people.groups.v1"(_input, ctx) {
    const keys = await keysOf(ctx, GROUP);
    const got = await readMany(ctx, keys);
    const groups = keys.flatMap((k) => readGroup(got.get(k), k.slice(GROUP.length)) ?? []);
    if (groups.length < keys.length) ctx.log(`${keys.length - groups.length} saved groups could not be read`);
    return { groups };
  },

  async "people.groups.save.v1"(input, ctx) {
    const draft = said(() => cleanGroup(input?.group));
    const { id, createdAt } = input.group;
    if (id !== undefined && !isGroupId(id)) throw problem("invalid_input", "That is not a saved group.");
    const old = id === undefined ? null : readGroup(await read(ctx, GROUP + id), id);
    if (!old && (await keysOf(ctx, GROUP)).length >= LIMITS.groups) throw problem("conflict", `People keeps up to ${LIMITS.groups} groups. Delete one first.`, "too_many");
    const at = Date.now();
    const group: SavedGroup = { ...draft, id: id ?? `g_${newId(random).slice(2)}`, createdAt: old?.createdAt ?? (id !== undefined && typeof createdAt === "number" ? createdAt : at), updatedAt: at };
    try { await write(ctx, GROUP + group.id, group); } catch (e) { throw failed(NOT_SAVED, e, "nothing_kept"); }
    return { group };
  },

  async "people.groups.remove.v1"(input, ctx) {
    if (!isGroupId(input?.id)) throw problem("invalid_input", "That is not a saved group.");
    try { await erase(ctx, GROUP + input.id); } catch (e) { throw failed("Mini could not delete this, so nothing was changed.", e, "nothing_kept"); }
    return { ok: true };
  },

  /** Reads only, and says nothing in the log about who was asked for. */
  async "people.lookup.v1"(input, ctx) {
    const name = said(() => cleanAsked(input?.name));
    const fields = said(() => cleanFields(input.fields));
    try {
      if (ctx.actor.kind === "agent" && !(await agentMay(ctx))) throw turnedOff();
      const asked = { name, fields, now: Date.now(), here: new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" };
      const people = await everyone(ctx);
      return await lookUp(people, asked, (id) => connectedTo(ctx, id), (c, field) => besideOf(ctx, c, field, { ...asked, people }));
    } catch (e) {
      const { code, detail } = e as { code?: unknown; detail?: { reason?: unknown } };
      if (detail?.reason === "turned_off") throw e;
      throw code === "forbidden" ? cannotOpen() : failed("Mini could not look this up.", e, "not_read");
    }
  },

  "people.agent.v1": async (_input, ctx) => ({ on: await agentMay(ctx) }),

  async "people.agent.set.v1"(input, ctx) {
    if (typeof input?.on !== "boolean") throw problem("invalid_input", "Say whether the Agent may look people up.");
    try { await (input.on ? erase(ctx, AGENT) : write(ctx, AGENT, { lookup: false })); } catch (e) { throw failed(NOT_SAVED, e, "nothing_kept"); }
    return { on: input.on };
  },

  async "people.launcher.find.v1"(input, ctx) {
    const query = typeof input?.query === "string" ? input.query.trim().slice(0, 200) : "";
    const all = await everyone(ctx);
    return { ...findScreen(findPeople(all, query), all.length > 0) };
  },

  async "people.pick.v1"(input, ctx) {
    const query = typeof input?.query === "string" ? input.query : "";
    const [all, mine] = await Promise.all([everyone(ctx), mineOf(ctx)]);
    return pickRows(findPeople(all.filter((p) => p.id !== mine?.id), query), all.length > (mine ? 1 : 0));
  },

  async "people.launcher.names.v1"(input, ctx) {
    const [all, me] = await Promise.all([everyone(ctx), mineOf(ctx)]);
    return namesFor(all, typeof input?.query === "string" ? input.query.slice(0, 200) : "", Array.isArray(input?.emails) ? input.emails : [], me?.id);
  },

  async "people.launcher.reach.v1"(input, ctx) {
    return { value: reachOf(await contactOf(ctx, input?.id), input?.what) };
  },

  async "people.add.v1"(input, ctx) {
    const { contact, change } = await actions["people.save.v1"]({ contact: cleaned({ name: input?.name }) }, ctx);
    return { contact, undo: { action: "people.undo.v1", input: { change: change.id }, title: "Take the person off again" } };
  },

  async "people.star.v1"(input, ctx) {
    const old = await contactOf(ctx, input?.id);
    if (typeof input.starred !== "boolean") throw problem("invalid_input", "The star is either on or off.");
    if ((old.starred ?? false) === input.starred) return { changed: false, undo: null };
    const { starred: _was, ...rest } = old;
    const next: Contact = { ...rest, ...(input.starred ? { starred: true } : {}), updatedAt: timeAfter(old) };
    await commit(ctx, Date.now(), `${input.starred ? "Starred" : "Took the star off"} ${nameOf(old)}`, [{ id: old.id, before: old, next }], NOT_SAVED);
    return { changed: true };
  },

  async "people.widget.yours.v1"(_input, ctx) {
    const ids = (await keysOf(ctx, PERSON)).map((k) => k.slice(PERSON.length));
    const [some, mine] = await Promise.all([idsToRead(ctx, ids).then((read) => contactsOf(ctx, read)), mineOf(ctx)]);
    return yourPeople([...some.values()], ids.length, mine?.id ?? null, new Intl.DateTimeFormat().resolvedOptions().timeZone, Date.now());
  },
};

/**
 * Every action checks its caller before anything else. The host opens an app's person storage only to the app's own code
 * (personscope.rs `owner`), never to a call that runs as the person, which is how the shell asks for a launcher screen: such a
 * call is passed to the same action once more, as People. `ctx.invoke` keeps an agent an agent, so this lets nobody else in.
 * A lookup asked for in the person's chat runs as the Agent (access.ts `agentAsks`), and for that call the host lends the store
 * for reading (personscope.rs `lend`).
 */
function guarded(all: WorkerActions<Actions>): WorkerActions<Actions> {
  const out: Record<string, unknown> = {};
  for (const [id, run] of Object.entries(all) as [string, (input: unknown, ctx: WorkerCtx) => unknown][]) {
    out[id] = async (input: unknown, ctx: WorkerCtx) => {
      const caller = callerOf(ctx.actor, ctx.task);
      if (caller === "other") {
        if (id !== LOOKUP) throw refused();
        if (!agentAsks(ctx.actor, ctx.task, input)) throw notAsked();
        return run(input, ctx);
      }
      return caller === "app" ? run(input, ctx) : ctx.invoke(id, input ?? {});
    };
  }
  return out as WorkerActions<Actions>;
}

export default defineWorker<Actions>(guarded(actions));
