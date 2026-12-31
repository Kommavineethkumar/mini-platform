import type { LauncherAnswer, WidgetData } from "@mini/types";
import { type LinkedItem, linkedItems, mineKey, whoAsksLinked } from "@mini/sdk/linked";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { isStill, leftAs } from "@mini/sdk/undo";
import { addDays, dateText, isDay, localDay, yearOf } from "./days";
import { findScreen, goalWidget, placeKey, underwayWidget } from "./glances";
import { GOAL_KINDS, type GoalKind, goalName, type Goals, goalsOver, type GoalStand, goalWords, readGoals, standsOf, withGoals } from "./goals";
import type { Given } from "./listFile";
import { asWritten, compareRows, KIND_WORD, listsOf, type OwnList, pickOne, type Row, rowOf, search, STATE_WORD, summaryText, type Wanted, upNextOf, type Year, yearsOf } from "./rows";
import {
  asGiven, fieldsBack, findByName, fold, KINDS, LENGTHS, LIST_MAX, listNames, type Length, type Move, moveTo, newTitle, nextOne, notOut, problem, quoted, readTitle, Shelf, type State, STATES, type Title, type TitleFields, titleOver, TITLES_MAX, type Verdict, withFields, upNext } from "./title";
import { holds, latestFirst, readThoughts, type Thought, thoughtsGiven, type ThoughtFields, thoughtFields, THOUGHTS_MAX, thoughtsOver, withThought } from "./thoughts";
import { understandLines } from "./understand";
import { type Fact, reviewYears, yearReview } from "./year";

/** How to take a change back: one of these actions with its input (CONTRACT, "Undo from the bar"). The view's toast runs it too. */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
export interface Changed { title: Row; /** Null when nothing was changed. */ undo: Undo | null }
export interface Deleted { id: string; name: string; when: string }
export interface LastImport { id: string; name: string; on: string; count: number }
interface Which { id?: string; name?: string }
/** What a title is given with. An empty text or 0 takes a detail away. */
export interface Details {
  name?: string; kind?: Title["kind"]; by?: string; from?: string; where?: string; year?: number; length?: Length | ""; notes?: string; /** Its place in "Up next", as Undo gives it back. */ next?: number; /** The day it comes out. */ out?: string; /** The last day they have it. */ until?: string; /** The whole list of the lists it is on. */ lists?: string[];
  season?: number; episode?: number; episodes?: number; chapter?: number; chapters?: number; page?: number; pages?: number;
}
export interface Dates { state?: State; added?: string; began?: string; ended?: string; stopped?: boolean; verdict?: Verdict | ""; before?: string[] }

/** A thought with the title it was kept from. */
export interface ThoughtOf extends Thought { title: string; name: string }
export interface YearAnswer { year: number; count: number; text: string; beside: string | null; months: { month: string; count: number; titles: string[] }[]; loved: string[]; facts: Fact[]; goals: GoalStand[]; years: number[] }

export type Actions = {
  "watchread.add.v1": { input: Details & { text?: string }; output: { titles: Row[]; already: string[]; undo: Undo | null } };
  "watchread.list.v1": { input: Wanted & { limit?: number }; output: { today: string; summary: string; titles: Row[]; count: number; total: number; years: Year[]; goals: Goals; lists: OwnList[]; deleted: number } };
  "watchread.pick.v1": { input: Omit<Wanted, "state" | "year" | "soon"> & { not?: string[] }; output: { title: Row | null; of: number } };
  "watchread.move.v1": { input: Which & { to: State; on?: string; stopped?: boolean; verdict?: Verdict | ""; notes?: string }; output: Changed };
  "watchread.next.v1": { input: Which & { season?: boolean; /** For a button: the place it showed. */ at?: string }; output: Changed };
  "watchread.upnext.v1": { input: Which & { to: "first" | "last" | "off" }; output: Changed };
  "watchread.update.v1": { input: Details & Dates & { id: string; expected?: Record<string, unknown> }; output: Changed };
  "watchread.delete.v1": { input: Which & { ids?: string[] }; output: { names: string[]; undo: Undo } };
  "watchread.deleted.v1": { input: Record<string, never>; output: { deleted: Deleted[] } };
  "watchread.restore.v1": { input: { ids: string[] }; output: { names: string[] } };
  "watchread.import.v1": { input: { import?: string; name?: string; titles: Given[] }; output: { import: string; added: string[]; already: string[]; undo: Undo | null } };
  "watchread.import.last.v1": { input: Record<string, never>; output: { last: LastImport | null } };
  "watchread.import.undo.v1": { input: { import: string }; output: { removed: number; message: string } };
  "watchread.year.v1": { input: { year?: number }; output: YearAnswer };
  "watchread.goal.set.v1": { input: { year?: number; expected?: Record<string, unknown> } & Partial<Record<GoalKind, number>>; output: { year: number; goals: GoalStand[]; undo: Undo | null } };
  "watchread.lists.change.v1": { input: { list?: string; to?: string; restore?: string }; output: { list: string | null; count: number; undo: Undo | null } };
  "watchread.thoughts.list.v1": { input: Which & { query?: string; limit?: number; skip?: number }; output: { thoughts: ThoughtOf[]; count: number } };
  "watchread.thoughts.add.v1": { input: Which & { text: string; at?: string; quote?: boolean; /** For Undo: one that was deleted, as it was. */ again?: { id?: string; on?: string } }; output: { thought: ThoughtOf; undo: Undo } };
  "watchread.thoughts.change.v1": { input: { id: string; thought: string; text?: string; at?: string; quote?: boolean; expected?: Record<string, unknown> }; output: { thought: ThoughtOf; undo: Undo | null } };
  "watchread.thoughts.delete.v1": { input: { id: string; thought: string }; output: { undo: Undo } };
  "watchread.widget.goal.v1": { input: Record<string, never>; output: WidgetData };
  "watchread.widget.underway.v1": { input: Record<string, never>; output: WidgetData };
  "watchread.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "watchread.launcher.find.v1": { input: { query?: string; filter?: string }; output: LauncherAnswer };
};

const AT: Record<State, string> = { waiting: "w:", underway: "u:", finished: "f:" };
const BIN = "bin:", IMPORTED = "import", GOALS = "goals", UNLISTED = "unlisted", SAID = "said:";
const BIN_DAYS = 30;
/** Keys in one step, and pairs in one read: the host's own limits. */
const BATCH = 500, READ = 2000;
/** Titles in one step that checks, writes and deletes: three keys each, under the host's limit of 500. */
const SWAP = 160;
/** Titles in one call. */
const PART_MAX = 400;
const TRIES = 5;

const today = () => localDay(Date.now());
const notThere = () => problem("That title is not in your list any more.", "not_found");
const keyOf = (t: Pick<Title, "id" | "state">): string => AT[t.state] + t.id;
/** Later ids sort after earlier ones; of titles added together the first one sorts last, so that it stands on top as it was written. */
const newId = (at: number, nth = 0) => `${at.toString(36)}${(PART_MAX - nth).toString(36).padStart(2, "0")}${Math.random().toString(36).slice(2, 6).padEnd(4, "0")}`;

const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value;
const keysAt = async (ctx: WorkerCtx, prefix: string): Promise<string[]> => (await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix })).keys;
const chunks = <T>(all: readonly T[], n: number): T[][] => Array.from({ length: Math.ceil(all.length / n) }, (_, i) => all.slice(i * n, (i + 1) * n));

/** Every record under a prefix, however many there are. */
async function readUnder(ctx: WorkerCtx, prefix: string): Promise<{ key: string; value: unknown }[]> {
  const { entries } = await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: READ });
  if (entries.length === READ) {
    const last = entries[READ - 1]?.key ?? "", rest = (await keysAt(ctx, prefix)).filter((k) => k > last);
    for (const keys of chunks(rest, BATCH)) entries.push(...Object.entries((await ctx.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys })).values).map(([key, value]) => ({ key, value })));
  }
  return entries;
}
const readState = async (ctx: WorkerCtx, state: State): Promise<Title[]> => (await readUnder(ctx, AT[state])).flatMap((e) => readTitle(e.value, state) ?? []);
/** What to look for, with a word that is no kind, length or state refused: nothing would fit it, and "you have no films" would be wrong. */
function known<T extends Wanted>(input: T | undefined): Partial<T> {
  const one = (name: "kind" | "length" | "state", all: readonly string[]) => { if (input?.[name] && !all.includes(input[name])) throw problem(`“${name}” is ${all.slice(0, -1).join(", ")} or ${all.at(-1)}.`); };
  one("kind", KINDS); one("length", LENGTHS); one("state", STATES);
  return input ?? {};
}
const readAll = async (ctx: WorkerCtx, states: readonly State[] = STATES): Promise<Title[]> => (await Promise.all(states.map((s) => readState(ctx, s)))).flat();

/** Writes and deletes together or not at all, as long as `checks` still hold. */
const swap = async (ctx: WorkerCtx, checks: Record<string, unknown>, entries: Record<string, unknown>, deleteKeys: string[] = []): Promise<boolean> =>
  (await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: Object.fromEntries(Object.entries(checks).map(([k, value]) => [k, { present: true, value }])), entries, deleteKeys })).swapped;

/** The stored titles with these ids, each with its key and its value as it is now. */
async function stored(ctx: WorkerCtx, ids: readonly string[]): Promise<{ key: string; value: unknown; title: Title }[]> {
  const found: { key: string; value: unknown; title: Title }[] = [];
  for (const some of chunks(ids.flatMap((id) => STATES.map((s) => [AT[s] + id, s] as const)), 498)) {
    const { values } = await ctx.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys: some.map(([k]) => k) });
    for (const [key, state] of some) { const title = readTitle(values[key], state); if (title) found.push({ key, value: values[key], title }); }
  }
  return found;
}

/** Changes one title as it is now. Someone else changing it in the same moment means reading it again, never overwriting them. */
async function change(ctx: WorkerCtx, id: string, make: (t: Title) => Title): Promise<{ before: Title; after: Title }> {
  for (let i = 0; i < TRIES; i++) {
    const [now] = await stored(ctx, [id]);
    if (!now) throw notThere();
    const made = make(now.title);
    if (made === now.title) return { before: made, after: made };
    // Changed by the person: it stays when the import that brought it is taken back.
    const { in: _in, ...after } = made, key = keyOf(after);
    if (await swap(ctx, { [now.key]: now.value }, { [key]: titleOver(now.value, now.title, after) }, key === now.key ? [] : [now.key])) return { before: now.title, after };
  }
  throw problem("This title is being changed somewhere else. Try again in a moment.", "conflict");
}

async function idOf(ctx: WorkerCtx, i: Which | undefined): Promise<string> {
  return typeof i?.id === "string" && i.id ? i.id : findByName(await readAll(ctx), i?.name).id;
}

function changed(before: Title, after: Title, words: string): Changed {
  const input = fieldsBack(after, before);
  return { title: rowOf(after, today()), undo: Object.keys(input).length ? { action: "watchread.update.v1", input: { id: after.id, ...input, expected: leftAs(asGiven(after, Object.keys(input))) }, title: words } : null };
}

/** Changes each of these titles as it is now, and answers which were. One that somebody else changes in that moment is read again. */
async function changeEach(ctx: WorkerCtx, ids: readonly string[], make: (t: Title) => Title): Promise<string[]> {
  const done: string[] = [];
  for (const some of chunks(ids, SWAP)) {
    for (let i = 0; ; i++) {
      const there = (await stored(ctx, some)).map((s) => ({ ...s, made: make(s.title) })).filter((s) => s.made !== s.title);
      if (!there.length || await swap(ctx, Object.fromEntries(there.map((s) => [s.key, s.value])), Object.fromEntries(there.map((s) => [s.key, titleOver(s.value, s.title, s.made)])))) { done.push(...there.map((s) => s.title.id)); break; }
      if (i >= TRIES) throw problem("Your titles are being changed somewhere else. Try again in a moment.", "conflict");
    }
  }
  return done;
}

/** Adds what is not there yet, and says what was. */
async function addNew(ctx: WorkerCtx, given: readonly (TitleFields & { thoughts?: unknown })[], mark?: string): Promise<{ added: Title[]; already: Title[] }> {
  const at = Date.now(), day = today(), all = await readAll(ctx), shelf = new Shelf<Title>(all), added: Title[] = [], already: Title[] = [];
  const own = listsOf(all), said: Record<string, unknown> = {};
  given.forEach((f, i) => {
    const t = newTitle(newId(at, i), Array.isArray(f.lists) ? { ...f, lists: asWritten(f.lists, own) } : f, day), there = shelf.find(t);
    if (there) { already.push(there); return; }
    // Before anything is written: one that cannot be kept is said, and nothing is half there.
    const kept = thoughtsGiven(f.thoughts, day, (nth) => `${at.toString(36)}${nth.toString(36).padStart(2, "0")}${Math.random().toString(36).slice(2, 6).padEnd(4, "0")}`);
    if (kept.length) said[SAID + t.id] = { v: 1, items: kept };
    shelf.add(t); added.push(mark ? { ...t, in: mark } : t);
  });
  if (all.length + added.length > TITLES_MAX) throw problem(`Watch and read holds up to ${TITLES_MAX} titles, and there are ${all.length}. Delete some you no longer need first.`, "conflict");
  // What was kept goes first: without its title nobody sees it, and a title without it would look whole.
  if (Object.keys(said).length) await ctx.cap("storage.kv", "setMany", { entries: said });
  if (added.length) await ctx.cap("storage.kv", "setMany", { entries: Object.fromEntries(added.map((t) => [keyOf(t), t])) });
  return { added, already };
}

/** Where a title already stands, for the sentence that says why it was not added again. */
const standsIn = (t: Title, day: string): string => (t.state === "finished" ? `finished${t.ended ? ` ${dateText(t.ended, day)}` : ""}` : t.state === "underway" ? "under way" : `in “${STATE_WORD.waiting}”`);

// ---------------------------------------------------------------- deleted titles wait 30 days

interface Bin { on: string; title: Title; /** As it is stored, with what cannot be read here. */ stored: object }
async function readBin(ctx: WorkerCtx): Promise<{ key: string; bin: Bin }[]> {
  return (await readUnder(ctx, BIN)).flatMap(({ key, value }) => {
    const v = value as { on?: unknown; title?: { state?: unknown } } | null, state = STATES.find((s) => s === v?.title?.state), title = state && readTitle(v?.title, state);
    return title && isDay(v?.on) ? [{ key, bin: { on: v.on, title, stored: v.title as object } }] : [];
  });
}

async function remove(ctx: WorkerCtx, ids: readonly string[]): Promise<Title[]> {
  const day = today(), gone: Title[] = [];
  const old = (await readBin(ctx)).filter(({ bin }) => bin.on < addDays(day, -BIN_DAYS)).map(({ key }) => key);
  // What was kept from a title goes for good with it, and not before.
  for (const keys of chunks(old.map((k) => SAID + k.slice(BIN.length)), BATCH)) await ctx.cap("storage.kv", "deleteMany", { keys });
  for (const keys of chunks(old, BATCH)) await ctx.cap("storage.kv", "deleteMany", { keys });
  for (const some of chunks(ids, SWAP)) {
    const there = await stored(ctx, some);
    // In one step: a title is never in neither place.
    if (there.length && !await swap(ctx, Object.fromEntries(there.map((t) => [t.key, t.value])), Object.fromEntries(there.map(({ title, value }) => [BIN + title.id, { v: 1, on: day, title: { ...value as object, state: title.state } }])), there.map((t) => t.key))) throw problem("One of these is being changed somewhere else. Try again in a moment.", "conflict");
    gone.push(...there.map((t) => t.title));
  }
  if (!gone.length) throw notThere();
  return gone;
}

/** Lists that were taken away, the last one first: that one is the value itself, as it was before there were more. */
interface Unlisted { id: string; name: string; ids: string[] }
const UNLISTED_MAX = 8;
async function unlisted(ctx: WorkerCtx): Promise<Unlisted[]> {
  const v = (await get(ctx, UNLISTED)) as (Partial<Unlisted> & { earlier?: unknown }) | null;
  return [v, ...(Array.isArray(v?.earlier) ? v.earlier as (Partial<Unlisted> | null)[] : [])].flatMap((l) => (typeof l?.id === "string" && typeof l.name === "string" && Array.isArray(l.ids) ? [{ id: l.id, name: l.name, ids: l.ids.map(String) }] : []));
}

const lastImport = async (ctx: WorkerCtx): Promise<LastImport | null> => { const v = (await get(ctx, IMPORTED)) as Partial<LastImport> | null; return v && typeof v.id === "string" && typeof v.name === "string" && isDay(v.on) && Number.isInteger(v.count) ? v as LastImport : null; };
/** Changes what was kept from one title as it is now, and answers what `make` did. */
async function changeThoughts<T>(ctx: WorkerCtx, id: string, make: (all: Thought[]) => { all: Thought[]; made: T }): Promise<T> {
  const key = SAID + id;
  for (let i = 0; i < TRIES; i++) {
    const value = await get(ctx, key), { all, made } = make(readThoughts(value));
    const checks = { [key]: value === null || value === undefined ? { present: false } : { present: true, value } }, items = thoughtsOver(value, all);
    if ((await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks, entries: items.length ? { [key]: { v: 1, items } } : {}, deleteKeys: items.length ? [] : [key] })).swapped) return made;
  }
  throw problem("This is being changed somewhere else. Try again in a moment.", "conflict");
}
async function titleOf(ctx: WorkerCtx, i: Which | undefined): Promise<Title> {
  if (typeof i?.id !== "string" || !i.id) return findByName(await readAll(ctx), i?.name);
  const [there] = await stored(ctx, [i.id]);
  if (!there) throw notThere();
  return there.title;
}
const ofTitle = (t: Thought, title: Title): ThoughtOf => ({ ...t, title: title.id, name: title.name });
const notKept = () => problem("That is not kept any more.", "not_found");
const goalsNow = async (ctx: WorkerCtx): Promise<Goals> => readGoals(await get(ctx, GOALS));
/** The year asked for: this one when none is said, and none after the next, which can have a goal already. */
function yearAsked(v: unknown): number {
  const now = yearOf(today());
  if (v === undefined || v === null || v === 0) return now;
  if (!Number.isInteger(v) || (v as number) < 1900 || (v as number) > now + 1) throw problem(`Give the year as a number up to ${now}, or ${now + 1} for the goals of the next one.`);
  return v as number;
}
const titles = (n: number): string => `${n} ${n === 1 ? "title" : "titles"}`;

export default defineWorker<Actions>({
  async "watchread.add.v1"(input, ctx) {
    const { text, ...fields } = input ?? {}, day = today();
    if (typeof text === "string" && text.length > 100_000) throw problem("That is too long to add at once. Add it in smaller parts.");
    const lines = typeof text === "string" ? understandLines(text, await knownIn(ctx)) : [];
    if (!lines.length && !fields.name) throw problem("Say what to add, like “Dune book from Ravi”.");
    if (lines.length > PART_MAX) throw problem(`Add up to ${PART_MAX} titles at a time. These are ${lines.length}.`);
    // A field given beside the text wins, and goes for every line.
    const { added, already } = await addNew(ctx, lines.length ? lines.map(({ got }) => ({ ...got, ...fields })) : [fields]);
    if (!added.length && already.length === 1 && already[0]) throw problem(`${quoted(already[0].name)} is already here: ${standsIn(already[0], day)}.`, "conflict");
    const [one] = added;
    return {
      titles: added.map((t) => rowOf(t, day)), already: already.map((t) => t.name),
      undo: one ? { action: "watchread.delete.v1", input: { ids: added.map((t) => t.id) }, title: `Remove ${added.length === 1 ? quoted(one.name) : titles(added.length)} again` } : null,
    };
  },

  async "watchread.list.v1"(input, ctx) {
    const { limit = 50, ...wanted } = known(input), day = today();
    const [all, bin, goals] = await Promise.all([readAll(ctx), keysAt(ctx, BIN), goalsNow(ctx)]), rows = all.map((t) => rowOf(t, day)), found = search(rows, wanted).sort(compareRows);
    return { today: day, summary: summaryText(rows), titles: found.slice(0, Math.min(TITLES_MAX, Math.max(1, Math.floor(limit)))), count: found.length, total: rows.length, years: yearsOf(rows), goals, lists: listsOf(rows), deleted: bin.length };
  },

  async "watchread.pick.v1"(input, ctx) {
    const { not = [], ...wanted } = known(input), day = today();
    const fits = search((await readState(ctx, "waiting")).map((t) => rowOf(t, day)), wanted).filter((r) => !r.soon);
    return { title: pickOne(fits, Array.isArray(not) ? not : [], Math.random()), of: fits.length };
  },

  async "watchread.move.v1"(input, ctx) {
    const { to, ...how } = input ?? {}, { before, after } = await change(ctx, await idOf(ctx, input), (t) => moveTo(t, to, how satisfies Move, today()));
    return changed(before, after, `Put ${quoted(after.name)} back as it was`);
  },

  async "watchread.next.v1"(input, ctx) {
    const { before, after } = await change(ctx, await idOf(ctx, input), (t) => (input.at !== undefined && input.at !== placeKey(t) ? t : nextOne(t, input.season === true, today())));
    return changed(before, after, `Move ${quoted(after.name)} back`);
  },

  async "watchread.upnext.v1"(input, ctx) {
    const id = await idOf(ctx, input), all = await readState(ctx, "waiting"), { before, after } = await change(ctx, id, (t) => upNext(t, input?.to, all, Date.now()));
    return changed(before, after, after.next ? `Put ${quoted(after.name)} back where it was` : `Put ${quoted(after.name)} up next again`);
  },

  async "watchread.update.v1"(input, ctx) {
    const { id, expected, ...fields } = input ?? {};
    if (Array.isArray(fields.lists) && fields.lists.length) fields.lists = asWritten(fields.lists, listsOf(await readAll(ctx))) as string[];
    const { before, after } = await change(ctx, String(id), (t) => {
      if (!isStill(expected, asGiven(t, Object.keys(expected ?? {})))) throw problem(`${quoted(t.name)} was changed again since, so it was left as it is.`, "conflict");
      return withFields(t, fields, today());
    });
    return changed(before, after, `Change ${quoted(before.name)} back`);
  },

  async "watchread.delete.v1"(input, ctx) {
    const gone = await remove(ctx, Array.isArray(input?.ids) ? input.ids.map(String) : [await idOf(ctx, input)]), [one] = gone;
    return { names: gone.map((t) => t.name), undo: { action: "watchread.restore.v1", input: { ids: gone.map((t) => t.id) }, title: `Bring back ${gone.length === 1 && one ? quoted(one.name) : titles(gone.length)}` } };
  },

  async "watchread.deleted.v1"(_input, ctx) {
    const day = today(), all = (await readBin(ctx)).map(({ bin }) => bin).filter((b) => b.on >= addDays(day, -BIN_DAYS)).sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0));
    return { deleted: all.map(({ on, title }) => ({ id: title.id, name: title.name, when: `Deleted ${dateText(on, day)}` })) };
  },

  async "watchread.restore.v1"(input, ctx) {
    const ids = new Set(Array.isArray(input?.ids) ? input.ids.map(String) : []), back = (await readBin(ctx)).filter(({ bin }) => ids.has(bin.title.id));
    if (!back.length) throw problem("That was deleted for good, or is already back.", "not_found");
    for (const some of chunks(back, SWAP)) await swap(ctx, {}, Object.fromEntries(some.map(({ bin }) => [keyOf(bin.title), bin.stored])), some.map(({ key }) => key));
    return { names: back.map(({ bin }) => bin.title.name) };
  },

  async "watchread.import.v1"(input, ctx) {
    const given: unknown = input?.titles;
    if (!Array.isArray(given) || !given.length || given.length > PART_MAX) throw problem(`Import 1 to ${PART_MAX} titles at a time.`);
    const id = typeof input.import === "string" && /^[a-z0-9]{8,24}$/.test(input.import) ? input.import : newId(Date.now()), name = (typeof input.name === "string" ? input.name.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, 120) : "") || "a list";
    const { added, already } = await addNew(ctx, given as TitleFields[], id), last = await lastImport(ctx);
    if (added.length) await ctx.cap("storage.kv", "set", { key: IMPORTED, value: { id, name, on: today(), count: added.length + (last?.id === id ? last.count : 0) } satisfies LastImport });
    return { import: id, added: added.map((t) => t.id), already: already.map((t) => t.name), undo: added.length ? { action: "watchread.import.undo.v1", input: { import: id }, title: `Take back the titles from ${name}`.slice(0, 80) } : null };
  },

  async "watchread.import.last.v1"(_input, ctx) { return { last: await lastImport(ctx) }; },

  async "watchread.import.undo.v1"(input, ctx) {
    const last = await lastImport(ctx), mine = input?.import ? (await readAll(ctx)).filter((t) => t.in === input.import) : [];
    if (mine.length) await remove(ctx, mine.map((t) => t.id));
    if (last?.id === input?.import) await ctx.cap("storage.kv", "delete", { key: IMPORTED });
    const left = last?.id === input?.import ? (last?.count ?? 0) - mine.length : 0;
    return { removed: mine.length, message: `${mine.length ? `${titles(mine.length)} taken back` : "Nothing was taken back"}.${left > 0 ? ` ${titles(left)} you changed or deleted since ${left === 1 ? "was" : "were"} left as ${left === 1 ? "it is" : "they are"}.` : ""}` };
  },

  async "watchread.year.v1"(input, ctx) {
    const year = yearAsked(input?.year), day = today(), [all, goals] = await Promise.all([readAll(ctx), goalsNow(ctx)]), rows = all.map((t) => rowOf(t, day));
    const r = yearReview(rows, year, goals[year], day);
    return {
      year, count: r.count, text: r.text, beside: r.beside ?? null, loved: r.loved.map((x) => x.name), facts: r.facts, goals: r.goals, years: reviewYears(rows, goals, day),
      months: r.months.filter((m) => m.endings.length).map((m) => ({ month: m.name, count: m.endings.length, titles: m.endings.map((e) => e.row.name) })),
    };
  },

  async "watchread.goal.set.v1"(input, ctx) {
    const { year: asked, expected, ...given } = input ?? {}, year = yearAsked(asked), day = today(), touched = GOAL_KINDS.filter((k) => given[k] !== undefined);
    if (!touched.length) throw problem("Say how many, and of what, like 24 books.");
    for (let i = 0; i < TRIES; i++) {
      const stored = await get(ctx, GOALS), all = readGoals(stored), was = Object.fromEntries(touched.map((k) => [k, all[year]?.[k] ?? 0]));
      if (!isStill(expected, was)) throw problem(`Your goals for ${year} were changed again since, so they were left as they are.`, "conflict");
      const next = withGoals(all, year, given), now = Object.fromEntries(touched.map((k) => [k, next[year]?.[k] ?? 0]));
      const value = goalsOver(stored, next, year, touched), same = JSON.stringify(was) === JSON.stringify(now);
      if (!same) {
        const checks = { [GOALS]: stored === null || stored === undefined ? { present: false } : { present: true, value: stored } };
        if (!(await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks, entries: { [GOALS]: value }, deleteKeys: [] })).swapped) continue;
      }
      const rows = (await readAll(ctx, ["finished", "underway", "waiting"])).map((t) => rowOf(t, day)), [one] = touched, before = one && was[one];
      const words = touched.length === 1 && one ? (before ? `Set the goal back to ${goalWords(one, before)}` : `Take the goal for “${goalName(one)}” away again`) : `Put your goals for ${year} back`;
      return { year, goals: standsOf(next[year], rows, year, day), undo: same ? null : { action: "watchread.goal.set.v1", input: { year, ...was, expected: leftAs(now) }, title: words } };
    }
    throw problem("Your goals are being changed somewhere else. Try again in a moment.", "conflict");
  },

  async "watchread.lists.change.v1"(input, ctx) {
    const { list, to, restore } = input ?? {};
    // The way back from a list that was taken away: its titles are kept, for they can be too many for an Undo to carry.
    if (restore) {
      const kept = (await unlisted(ctx)).find((l) => l.id === restore);
      if (!kept) throw problem("That list cannot be brought back any more.", "not_found");
      const { name } = kept, back = await changeEach(ctx, kept.ids, (t) => { const lists = listNames([...(t.lists ?? []), name]); return lists.length === (t.lists?.length ?? 0) ? t : { ...t, lists }; });
      return { list: name, count: back.length, undo: { action: "watchread.lists.change.v1", input: { list: name, to: "" }, title: `Take the list ${quoted(name)} away again` } };
    }
    const all = await readAll(ctx), lists = listsOf(all), found = typeof list === "string" ? lists.find((l) => fold(l.name) === fold(list.trim())) : undefined;
    if (!found) throw problem(lists.length ? `There is no list called ${quoted(String(list ?? "").trim())}. There is ${lists.slice(0, 5).map((l) => quoted(l.name)).join(", ")}.` : "There are no lists yet. Put a title on one first.", "not_found");
    if (typeof to !== "string") throw problem("Say the new name of the list, or leave it empty to take the list away.");
    const ids = all.filter((t) => t.lists?.some((l) => fold(l) === fold(found.name))).map((t) => t.id), others = (t: Title) => (t.lists ?? []).filter((l) => fold(l) !== fold(found.name));
    if (!to.trim()) {
      const id = newId(Date.now());
      await ctx.cap("storage.kv", "set", { key: UNLISTED, value: { id, name: found.name, ids, earlier: (await unlisted(ctx)).slice(0, UNLISTED_MAX - 1) } });
      const gone = await changeEach(ctx, ids, (t) => { const { lists: _l, ...rest } = t, left = others(t); return left.length === (t.lists?.length ?? 0) ? t : { ...rest, ...(left.length ? { lists: left } : {}) }; });
      return { list: null, count: gone.length, undo: { action: "watchread.lists.change.v1", input: { restore: id }, title: `Bring back the list ${quoted(found.name)}` } };
    }
    const [name] = listNames([to]);
    if (!name) throw problem(`The name of a list can be at most ${LIST_MAX} characters.`);
    if (lists.some((l) => l !== found && fold(l.name) === fold(name))) throw problem(`There is a list called ${quoted(name)} already. Choose another name.`, "conflict");
    if (name === found.name) return { list: name, count: found.count, undo: null };
    const done = await changeEach(ctx, ids, (t) => (t.lists ? { ...t, lists: t.lists.map((l) => (fold(l) === fold(found.name) ? name : l)) } : t));
    return { list: name, count: done.length, undo: { action: "watchread.lists.change.v1", input: { list: name, to: found.name }, title: `Call the list ${quoted(found.name)} again` } };
  },

  async "watchread.thoughts.list.v1"(input, ctx) {
    const query = typeof input?.query === "string" ? input.query : "", most = Math.min(1000, Math.max(1, Math.floor(input?.limit ?? THOUGHTS_MAX))), found: ThoughtOf[] = [];
    if (input?.id || input?.name) { const title = await titleOf(ctx, input); found.push(...latestFirst(readThoughts(await get(ctx, SAID + title.id))).map((t) => ofTitle(t, title))); }
    else {
      const titles = new Map((await readAll(ctx)).map((t) => [t.id, t]));
      for (const keys of chunks((await keysAt(ctx, SAID)).filter((k) => titles.has(k.slice(SAID.length))), 50)) {
        const { values } = await ctx.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys });
        for (const k of keys) { const title = titles.get(k.slice(SAID.length)); if (title) found.push(...latestFirst(readThoughts(values[k])).map((t) => ofTitle(t, title))); }
      }
      found.sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0));
    }
    const hits = found.filter((t) => holds(t, query));
    const from = Number.isInteger(input?.skip) && (input?.skip as number) > 0 ? (input?.skip as number) : 0;
    return { thoughts: hits.slice(from, from + most), count: hits.length };
  },

  async "watchread.thoughts.add.v1"(input, ctx) {
    const { text, at, quote, again } = input ?? {}, title = await titleOf(ctx, input), back = typeof again?.id === "string" && /^[a-z0-9]{8,24}$/.test(again.id) ? again.id : undefined;
    const made = withThought({ id: back ?? newId(Date.now()), text: "", on: isDay(again?.on) && again.on <= today() ? again.on : today() }, { text, ...(at === undefined ? {} : { at }), ...(quote === undefined ? {} : { quote }) });
    await changeThoughts(ctx, title.id, (all) => {
      if (all.length >= THOUGHTS_MAX) throw problem(`There is room for ${THOUGHTS_MAX} from one title. Delete one first.`, "conflict");
      return { all: [...all.filter((t) => t.id !== made.id), made].sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : a.id < b.id ? -1 : 1)), made: null };
    });
    return { thought: ofTitle(made, title), undo: { action: "watchread.thoughts.delete.v1", input: { id: title.id, thought: made.id }, title: `Take that away from ${quoted(title.name)} again` } };
  },

  async "watchread.thoughts.change.v1"(input, ctx) {
    const { id, thought, expected, ...fields } = input ?? {}, title = await titleOf(ctx, { id: String(id) });
    const { was, now } = await changeThoughts(ctx, title.id, (all) => {
      const was = all.find((t) => t.id === thought);
      if (!was) throw notKept();
      if (!isStill(expected, thoughtFields(was))) throw problem("That was changed again since, so it was left as it is.", "conflict");
      const now = withThought(was, fields satisfies ThoughtFields);
      return { all: all.map((t) => (t === was ? now : t)), made: { was, now } };
    });
    const before = thoughtFields(was), after = thoughtFields(now), changed = (Object.keys(before) as (keyof typeof before)[]).filter((k) => before[k] !== after[k]);
    const only = (f: typeof before) => Object.fromEntries(changed.map((k) => [k, f[k]]));
    return { thought: ofTitle(now, title), undo: changed.length ? { action: "watchread.thoughts.change.v1", input: { id: title.id, thought: now.id, ...only(before), expected: leftAs(only(after)) }, title: "Change that back" } : null };
  },

  async "watchread.thoughts.delete.v1"(input, ctx) {
    const title = await titleOf(ctx, { id: String(input?.id) });
    const gone = await changeThoughts(ctx, title.id, (all) => { const gone = all.find((t) => t.id === input.thought); if (!gone) throw notKept(); return { all: all.filter((t) => t !== gone), made: gone }; });
    return { undo: { action: "watchread.thoughts.add.v1", input: { id: title.id, ...thoughtFields(gone), again: { id: gone.id, on: gone.on } }, title: `Keep that from ${quoted(title.name)} again` } };
  },

  async "watchread.widget.goal.v1"(_input, ctx) {
    const day = today(), year = yearOf(day), goals = (await goalsNow(ctx))[year];
    return goalWidget(goals ? standsOf(goals, (await readAll(ctx)).map((t) => rowOf(t, day)), year, day) : [], year);
  },

  async "watchread.widget.underway.v1"(_input, ctx) {
    const day = today(), underway = (await readState(ctx, "underway")).map((t) => rowOf(t, day));
    if (underway.length) return underwayWidget(underway, null, true, day);
    // What the person put up next, or one that is the idea all day.
    const waiting = (await readState(ctx, "waiting")).filter((t) => !notOut(t, day)), [chosen] = upNextOf(waiting), first = [...day].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1_000_003, 7);
    const idea = chosen ?? waiting[first % Math.max(1, waiting.length)] ?? null;
    return underwayWidget([], idea && rowOf(idea, day), waiting.length > 0 || (await Promise.all([AT.waiting, AT.finished].map((at) => keysAt(ctx, at)))).some((k) => k.length > 0), day);
  },

  // What it is, who made it and how far the person is, never their notes, their verdict or who told them of it.
  async "watchread.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const day = today();
    return linkedItems(input, (await readAll(ctx)).map((t) => rowOf(t, day)).sort(compareRows).map((r) => ({
      key: mineKey(r.id), title: r.name, kind: KIND_WORD[r.kind].one, ...(r.by || r.year ? { detail: r.by ? `By ${r.by}` : String(r.year) } : {}),
      state: { label: r.soon ? "Not out yet" : STATE_WORD[r.state], tone: r.state === "finished" ? "ok" as const : r.state === "underway" ? "progress" as const : "neutral" as const },
      facts: [...(r.at ? [{ label: "You are at", value: r.at }] : []), ...(r.where ? [{ label: "Where", value: r.where }] : []), ...(r.by && r.year ? [{ label: "Year", value: String(r.year) }] : [])],
    })));
  },
  async "watchread.launcher.find.v1"(input, ctx) {
    const day = today();
    return findScreen((await readAll(ctx)).map((t) => rowOf(t, day)), String(input?.query ?? ""), KINDS.find((k) => k === input?.filter), day);
  },
});

/** Who told the person about titles, and where they find them, so far. Read from what is still open: the names they use now. */
async function knownIn(ctx: WorkerCtx) {
  const open = await readAll(ctx, ["waiting", "underway"]);
  return { thisYear: Number(today().slice(0, 4)), today: today(), from: open.flatMap((t) => t.from ?? []), lists: open.flatMap((t) => t.lists ?? []), where: open.flatMap((t) => t.where ?? []) };
}
