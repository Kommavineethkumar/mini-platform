// People's worker: the person's contacts in `storage.person`, every change kept with what was there before so that it can be
// taken back, and the two places outside the app that show them (a widget, a launcher screen). docs/design/people.md.
//
// Keys:
//   p/<id>            one contact
//   day/<id>          the days of a contact that has some (widget.ts `DayCard`), written and removed with it
//   notsame           pair keys of cards the person said are two people
//   me                the card that is the person's own, and what they last ticked to show of it (`Mine`)
//   change/<id>       one change: its words, the `updatedAt` each contact got, and what was there before
//   before/<id>/<n>   what was there before, when it is too much for one value
//
// Two calls at once: each contact is a key of its own, so changes to different people never touch. `storage.person` has no
// compare-and-set, so two saves of the same contact in the same moment can both pass the `was` check and the later one wins
// (the earlier one is still under Recent changes); two "not the same person" presses in the same moment can lose one, which is
// then asked again; and two large imports at once can together pass the limit.
import { defineWorker, type WorkerActions, type WorkerCtx } from "@mini/sdk/worker";
import { callerOf, failed, problem, refused } from "./access";
import { cleanDraft, cleanTag, newId } from "./core/clean";
import { nextTalk } from "./core/days";
import { findPeople } from "./core/find";
import { fold } from "./core/keys";
import { pairKey } from "./core/same";
import { findScreen } from "./launcherScreen";
import { LIMITS, type Change, type Contact, type Draft, type Mine, type PeopleActions } from "./types";
import { type DayCard, dayCardOf, isDay, localDay, nameOf, oneLine, soonWidget } from "./widget";

/** The contract as a plain object type: an interface has no index signature, which `defineWorker` asks for. */
type Actions = { [K in keyof PeopleActions]: PeopleActions[K] };

const STORE = "storage.person";
const PERSON = "p/";
const DAY = "day/";
const NOTSAME = "notsame";
const ME = "me";
const CHANGE = "change/";
const BEFORE = "before/";

/** Keys the host takes in one `getMany`. */
const MANY_KEYS = 500;
/** Calls to the host in flight. */
const IN_FLIGHT = 16;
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

// ---------------------------------------------------------------- the store

/** Run `fn` over `items` with a few in flight. The first failure stops new work, and is thrown once what had started is over. */
async function pool<T>(items: readonly T[], fn: (item: T) => Promise<void>): Promise<void> {
  const waiting = items[Symbol.iterator]();
  const errors: unknown[] = [];
  await Promise.all(Array.from({ length: Math.min(IN_FLIGHT, items.length) }, async () => {
    // Taken one at a time: no `return` is called on the shared iterator, as a `for of` over it would.
    for (let item = waiting.next(); !item.done; item = waiting.next()) {
      try { await fn(item.value); } catch (e) { errors.push(e); }
      if (errors.length) return;
    }
  }));
  if (errors.length) throw errors[0];
}

const keysOf = async (ctx: WorkerCtx, prefix: string): Promise<string[]> => (await ctx.cap<{ keys: string[] }>(STORE, "list", { prefix })).keys;

const read = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>(STORE, "get", { key })).value ?? null;

/**
 * Everything People keeps the person typed, imported or pressed for themselves, in the window in front of them: no agent can
 * reach these writes (`callerOf`) and nothing is taken from a workspace's own data. That is what `aboutMe` says to the host
 * (personscope.rs, D19): without it a contact could not be saved while an organisation's workspace is open.
 */
const write = (ctx: WorkerCtx, key: string, value: unknown): Promise<unknown> => ctx.cap(STORE, "set", { key, value, aboutMe: true });
const erase = (ctx: WorkerCtx, key: string): Promise<unknown> => ctx.cap(STORE, "delete", { key });

/** The host lacks the operation (an older Mini): the only failure a read goes on from. */
const unsupported = (e: unknown) => /has no operation|unknown op/i.test(String((e as Error)?.message ?? e));

/** The stored values of `keys`, many at once; one by one on a Mini whose person storage cannot. A key that is gone is left out. */
async function readMany(ctx: WorkerCtx, keys: readonly string[]): Promise<Map<string, unknown>> {
  const found = new Map<string, unknown>();
  let many = true;
  for (let i = 0; many && i < keys.length; i += MANY_KEYS) {
    try {
      const { values } = await ctx.cap<{ values: Record<string, unknown> }>(STORE, "getMany", { keys: keys.slice(i, i + MANY_KEYS) });
      for (const [k, v] of Object.entries(values)) if (v !== null) found.set(k, v);
    } catch (e) {
      if (!unsupported(e)) throw e;
      many = false;
    }
  }
  if (!many) await pool(keys, async (k) => { const v = await read(ctx, k); if (v !== null) found.set(k, v); });
  return found;
}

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

/** Writes a contact, or removes it, and its days with it. */
async function put(ctx: WorkerCtx, id: string, next: Contact | null, was: Contact | null): Promise<void> {
  await (next ? write(ctx, PERSON + id, next) : erase(ctx, PERSON + id));
  const days = next && dayCardOf(next);
  if (days) await write(ctx, DAY + id, days);
  else if (was && dayCardOf(was)) await erase(ctx, DAY + id);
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

// ---------------------------------------------------------------- changes and undo

/** One contact in a change: what it was and what it became; null is "not there". */
interface Step { id: string; before: Contact | null; next: Contact | null }

interface Kept {
  change: Change;
  /** What was there before. A contact that is in `after` only was added. In `before/` keys instead when `parts` says how many. */
  before: { id: string; value: Contact }[];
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
async function commit(ctx: WorkerCtx, at: number, label: string, steps: Step[], failure: string, into: string | null = null): Promise<Change> {
  const change: Change = { id: changeId(at), at, label, count: steps.length };
  const gone = steps.filter((s) => !s.next).map((s) => s.id);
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
  const started: Step[] = [];
  try {
    if (kept.parts) for (const [n, part] of parts.entries()) await write(ctx, `${BEFORE}${change.id}/${n}`, part);
    await write(ctx, CHANGE + change.id, kept);
    await pool(steps, async (s) => { started.push(s); await put(ctx, s.id, s.next, s.before); });
  } catch (e) {
    ctx.log("a change was taken back", String((e as Error)?.message ?? e));
    try {
      await pool(started, (s) => put(ctx, s.id, s.before, s.next));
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
    const live = new Set(await liveChanges(ctx, at));
    const heads = new Set((await keysOf(ctx, CHANGE)).map((k) => k.slice(CHANGE.length)));
    await dropChanges(ctx, (id) => !live.has(id) && (heads.has(id) || !(madeAt(id) > at - ORPHAN_MS)));
  } catch (e) { ctx.log("old changes were not cleared", String((e as Error)?.message ?? e)); }
  return change;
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
  const now = await contactsOf(ctx, kept.after.map((a) => a.id));
  const steps: Step[] = [];
  let undone = 0;
  let left = 0;
  for (const { id: who, updatedAt } of kept.after) {
    const old = before.get(who) ?? null;
    const there = now.get(who) ?? null;
    // Already as it was: an undo that stopped half way goes on from here.
    if ((there?.updatedAt ?? null) === (old?.updatedAt ?? null)) undone++;
    else if ((there?.updatedAt ?? null) !== updatedAt) left++;
    else steps.push({ id: who, before: there, next: old });
  }
  const more = steps.filter((s) => !s.before).length - steps.filter((s) => !s.next).length;
  if (more > 0) await room(ctx, more);
  try {
    await pool(steps, async (s) => { await put(ctx, s.id, s.next, s.before); undone++; });
  } catch (e) {
    ctx.log("undo stopped", String((e as Error)?.message ?? e));
    throw failed("Undo stopped half way, and can still finish.", e, "half_done");
  }
  if (undone) {
    try {
      if (kept.notsame?.length) await write(ctx, NOTSAME, [...new Set([...await pairsOf(ctx), ...kept.notsame])]);
      const mine = await mineOf(ctx);
      // The mark goes back with its card, unless the person has marked another since. What they ticked last stays.
      if (kept.me && (mine?.id ?? null) === kept.me.to) await write(ctx, ME, { ...kept.me.was, ...(mine?.show ? { show: mine.show } : {}) });
      else if (mine && !(await contactsOf(ctx, [mine.id])).size) await erase(ctx, ME);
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

const changedSince = (message: string) => problem("conflict", message, "changed");

/** After every contact it follows, so an edit in the same millisecond, or after the clock went back, still counts as one. */
const timeAfter = (...was: (Contact | undefined)[]) => Math.max(Date.now(), ...was.map((c) => (c?.updatedAt ?? 0) + 1));

const listOf = (v: unknown, name: string): unknown[] => {
  if (!Array.isArray(v)) throw problem("invalid_input", `${name} must be a list.`);
  return v;
};

// ---------------------------------------------------------------- the actions

const NOT_SAVED = "Mini could not save this, so nothing was changed.";

const actions: WorkerActions<Actions> = {
  async "people.list.v1"(_input, ctx) {
    return { people: await everyone(ctx) };
  },

  async "people.save.v1"(input, ctx) {
    const draft = cleaned(input?.contact);
    const { id } = input.contact;
    if (id === undefined || id === null) {
      const taken = await room(ctx, 1);
      const at = Date.now();
      const contact: Contact = { ...draft, from: draft.from ?? { kind: "typed" }, id: freshId(taken), createdAt: at, updatedAt: at };
      return { contact, change: await commit(ctx, at, `Added ${nameOf(contact)}`, [{ id: contact.id, before: null, next: contact }], NOT_SAVED) };
    }
    const old = await contactOf(ctx, id);
    if (typeof input.was === "number" && input.was !== old.updatedAt) {
      throw changedSince(`${nameOf(old)} was changed somewhere else since you opened it. Open it again to see the change, then edit it.`);
    }
    const at = timeAfter(old);
    const from = draft.from ?? old.from;
    const contact: Contact = { ...draft, ...(from ? { from } : {}), id: old.id, createdAt: old.createdAt, updatedAt: at };
    return { contact, change: await commit(ctx, at, `Changed ${nameOf(contact)}`, [{ id: old.id, before: old, next: contact }], NOT_SAVED) };
  },

  async "people.remove.v1"(input, ctx) {
    const ids = [...new Set(listOf(input?.ids, "ids"))].filter(isId);
    const found = [...(await contactsOf(ctx, ids)).values()];
    const [first] = found;
    if (!first) throw problem("not_found", "These contacts are not in People any more.");
    const label = `Removed ${found.length === 1 ? nameOf(first) : people(found.length)}`;
    return { change: await commit(ctx, Date.now(), label, found.map((c) => ({ id: c.id, before: c, next: null })), "Mini could not remove this, so nothing was changed.") };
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

  async "people.import.v1"(input, ctx) {
    const add = listOf(input?.add, "add");
    const fill = listOf(input?.fill, "fill");
    const file = oneLine(typeof input.fileName === "string" ? input.fileName : "", 120) || "a file";
    if (!add.length && !fill.length) throw problem("invalid_input", "There is nothing new to keep in this file.");
    const taken = await room(ctx, add.length);
    const at = Date.now();
    const steps = add.map((value, i): Step => {
      const draft = cleaned(value, `Card ${i + 1} of the file: `);
      const id = freshId(taken);
      return { id, before: null, next: { ...draft, from: draft.from?.kind === "file" ? draft.from : { kind: "file", name: file }, id, createdAt: at, updatedAt: at } };
    });
    const ids = fill.map((c) => (isRecord(c) && isId(c.id) ? c.id : ""));
    if (new Set(ids).size < ids.length) throw problem("invalid_input", "The same contact is in the list twice.");
    const olds = await contactsOf(ctx, ids);
    for (const [i, value] of fill.entries()) {
      const old = olds.get(ids[i] ?? "");
      // The plan was made from the card as it was then, and carries its time: anything else would write over a later edit.
      if (!old || (value as Contact).updatedAt !== old.updatedAt) {
        throw changedSince("Your contacts changed since you looked this file over. Choose the file again to see what it would do now.");
      }
      const draft = cleaned(value, `${nameOf(old)}: `);
      const from = draft.from ?? old.from;
      steps.push({ id: old.id, before: old, next: { ...draft, ...(from ? { from } : {}), id: old.id, createdAt: old.createdAt, updatedAt: timeAfter(old) } });
    }
    const label = `${add.length ? "Imported" : "Updated"} ${people(steps.length)} from ${file}`;
    return { added: add.length, filled: fill.length, change: await commit(ctx, at, label, steps, "Mini could not import this file, so nothing from it was kept.") };
  },

  async "people.merge.v1"(input, ctx) {
    if (input?.keep === input?.drop) throw problem("invalid_input", "Choose two different contacts to merge.");
    const [keep, drop] = [await contactOf(ctx, input.keep), await contactOf(ctx, input.drop)];
    const draft = cleaned(input.result);
    const at = timeAfter(keep, drop);
    const from = draft.from ?? keep.from;
    const contact: Contact = { ...draft, ...(from ? { from } : {}), id: keep.id, createdAt: keep.createdAt, updatedAt: at };
    const change = await commit(ctx, at, `Merged two cards for ${nameOf(contact)}`, [{ id: keep.id, before: keep, next: contact }, { id: drop.id, before: drop, next: null }], "Mini could not merge these, so both cards are as they were.", keep.id);
    return { contact, change };
  },

  async "people.notsame.v1"(input, ctx) {
    if (input?.a === input?.b) throw problem("invalid_input", "Choose two different contacts to keep apart.");
    const [a, b] = [await contactOf(ctx, input.a), await contactOf(ctx, input.b)];
    const pair = pairKey(a.id, b.id);
    const pairs = await pairsOf(ctx);
    if (!pairs.includes(pair)) await write(ctx, NOTSAME, [...pairs, pair].slice(-PAIRS_MAX));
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

  async "people.talked.v1"(input, ctx) {
    if (!isDay(input?.on)) throw problem("invalid_input", "The day must look like 2026-12-24.");
    const old = await contactOf(ctx, input.id);
    const name = nameOf(old);
    const { keepUp, ...rest } = old;
    if (!keepUp) throw problem("invalid_input", `There is no reminder to talk with ${name} again. Set one on their page first.`);
    const next = nextTalk(keepUp, input.on);
    const at = timeAfter(old);
    const contact: Contact = { ...rest, ...(next ? { keepUp: next } : {}), updatedAt: at };
    return { contact, change: await commit(ctx, at, `Talked with ${name}`, [{ id: old.id, before: old, next: contact }], NOT_SAVED) };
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

  async "people.widget.soon.v1"(input, ctx) {
    const keys = await keysOf(ctx, DAY);
    const me = keys.length ? await mineOf(ctx) : null;
    const cards = [...(await readMany(ctx, keys)).values()].filter((c): c is DayCard => isRecord(c) && typeof c.id === "string" && Array.isArray(c.dates))
      // Nobody has to be reminded to talk with themselves.
      .map((c) => { if (c.id !== me?.id) return c; const { keepUp: _own, ...rest } = c; return rest; });
    const any = cards.length > 0 || (await keysOf(ctx, PERSON)).length > 0;
    return soonWidget(cards, isDay(input?.today) ? input.today : localDay(new Date()), Date.now(), any);
  },

  async "people.launcher.find.v1"(input, ctx) {
    const query = typeof input?.query === "string" ? input.query.trim().slice(0, 200) : "";
    const all = await everyone(ctx);
    return { ...findScreen(findPeople(all, query), all.length > 0) };
  },
};

/**
 * Every action checks its caller before anything else. The host opens an app's person storage only to the app's own code
 * (personscope.rs `owner`), never to a call that runs as the person, which is how the shell asks for a launcher screen: such a
 * call is passed to the same action once more, as People. `ctx.invoke` keeps an agent an agent, so this lets nobody else in.
 */
function guarded(all: WorkerActions<Actions>): WorkerActions<Actions> {
  const out: Record<string, unknown> = {};
  for (const [id, run] of Object.entries(all) as [string, (input: unknown, ctx: WorkerCtx) => unknown][]) {
    out[id] = async (input: unknown, ctx: WorkerCtx) => {
      const caller = callerOf(ctx.actor, ctx.task);
      if (caller === "other") throw refused();
      return caller === "app" ? run(input, ctx) : ctx.invoke(id, input ?? {});
    };
  }
  return out as WorkerActions<Actions>;
}

export default defineWorker<Actions>(guarded(actions));
