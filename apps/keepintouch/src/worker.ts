import { type DatesInput, type DatesList, datesInRange, datesRefused, mayReadDates, parseDatesInput } from "@mini/sdk/dates";
import { linkedItems, mineKey, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import {
  addGift, addNote, addPromise, addTalk, alsoCalled, byHello, byName, changePromise, changeTalk, circlesOf, COMING_DAYS, comingAll, findByName, fold, fromFile, gone, matches, newPerson, notNowUntil, owedAll, parseBy, parseIdea, parseNote, parsePast, parsePromise, parseSaid,
  cardOf, passedAll, problem, reminderText, removeEntry, rowOf, summaryText, withFields, withoutTalk, wordsOf,
  detailsOf, type Card, type Coming, type Detail, type Gift, type Incoming, type NewPerson, type Note, type NotNow, type OtherDate, type Owed, type Passed, type Person, type PersonFields, type PersonRow, type Promised, type Talk,
} from "./core";
import { dateText, localDay, weekday } from "./days";
import { peopleDates } from "./forSchedule";
import { capital, comingWidget, findScreen, PAGE_ROWS } from "./glances";
import { APP, remind } from "./remind";
import { addPeople, changePerson, countDeleted, deletedPeople, deletePeople, full, newId, readCards, readCardsNear, readPages, readPerson, restorePeople, turnChange } from "./store";

/** How to take a change back: one of these actions with its input (CONTRACT, "Undo from the bar"). The view's toast runs it too. */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
/** `phones` and `emails`: all of them with their labels, the first one first. Absent for somebody with one that has no label. */
export interface Contact { phone?: string; phones?: Detail[]; email?: string; emails?: Detail[]; address?: string }
/** One person whole. `contact` only when it was asked for; `has` always says what there is. */
export interface PersonOut extends PersonRow { dates: OtherDate[]; notes: Note[]; gifts: Gift[]; promises: Promised[]; talks: Talk[]; talksInAll: number; has: ("phone" | "email" | "address")[]; contact?: Contact }
export interface Changed { person: PersonRow; undo?: Undo }
/** The same asked for twice by an assistant: it is there, and nothing was added. */
type Added = Omit<Changed, "undo"> & { already?: true; undo?: Undo | null };
/** A date ahead, with what is worth knowing before it: the gift ideas that were not given yet. */
export interface Ahead extends Coming { gifts?: string[] }
export interface Home { today: string; summary: string; coming: Coming[]; /** Promises that are not done yet. */ promises: Owed[]; /** Birthdays of the last week with no talk since. */ passed: Passed[]; people: PersonRow[]; circles: { name: string; count: number }[]; deleted: number }
export interface Found extends PersonRow { /** The note, gift idea or promise the words were found in. */ found?: string; /** The asked address that is theirs. */ is?: string }
interface Which { id?: string; name?: string }
interface Many { ids?: string[] }
interface Named { id: string; name: string }
export type Whole = Omit<Person, "id" | "since" | "later">;

export type Actions = {
  "keepintouch.home.v1": { input: Record<string, never>; output: Home };
  "keepintouch.coming.v1": { input: { days?: number }; output: { today: string; days: number; coming: Ahead[]; promises: Owed[]; hello: PersonRow[] } };
  "keepintouch.people.search.v1": { input: { query?: string; circle?: string; limit?: number; emails?: string[] }; output: { people: Found[]; total: number } };
  "keepintouch.person.get.v1": { input: Which & { contact?: boolean; talks?: number }; output: { person: PersonOut; also?: string[] } };
  "keepintouch.talked.v1": { input: Which & { date?: string; note?: string; talked?: boolean }; output: Omit<Changed, "undo"> & { /** Null: it was noted already. */ undo: Undo | null; date: string; already: boolean } };
  "keepintouch.person.add.v1": { input: NewPerson & { sameName?: boolean }; output: Changed };
  "keepintouch.person.update.v1": { input: PersonFields & { id: string }; output: Changed };
  "keepintouch.notnow.v1": { input: Which & { for?: NotNow; clear?: boolean }; output: Changed };
  "keepintouch.note.add.v1": { input: Which & { text: string }; output: Added };
  "keepintouch.note.update.v1": { input: { id: string; note: string; text: string }; output: Changed };
  "keepintouch.gift.add.v1": { input: Which & { idea: string; given?: string }; output: Added };
  "keepintouch.gift.update.v1": { input: { id: string; gift: string; idea?: string; given?: string }; output: Changed };
  "keepintouch.promise.add.v1": { input: Which & { text: string; by?: string }; output: Added & { promise: string } };
  "keepintouch.promise.update.v1": { input: { id: string; promise: string; text?: string; by?: string; done?: string }; output: Changed };
  "keepintouch.talk.update.v1": { input: { id: string; talk: string; date?: string; note?: string }; output: Changed };
  "keepintouch.entry.remove.v1": { input: { id: string; entry: string }; output: Changed };
  "keepintouch.undo.v1": { input: { id: string; change: string; again?: boolean }; output: { person: PersonRow; undo: Undo } };
  "keepintouch.person.delete.v1": { input: Which & Many; output: { deleted: Named[]; undo: Undo } };
  "keepintouch.person.restore.v1": { input: Which & Many; output: { restored: Named[]; undo: Undo } };
  "keepintouch.deleted.v1": { input: Record<string, never>; output: { people: (Named & { when: string })[] } };
  "keepintouch.people.import.v1": { input: { people: Incoming[] }; output: { added: Named[]; undo: Undo } };
  "keepintouch.people.export.v1": { input: { after?: number }; output: { people: Whole[]; next?: number } };
  "keepintouch.dates.list.v1": { input: DatesInput; output: DatesList };
  "keepintouch.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "keepintouch.remind.v1": { input: Record<string, never>; output: { sent: boolean } };
  "keepintouch.widget.coming.v1": { input: Record<string, never>; output: WidgetData };
  "keepintouch.launcher.find.v1": { input: { query?: string; cursor?: string }; output: LauncherAnswer };
};

const SEARCH_MAX = 200;
const IMPORT_MAX = 200;
/** People whose gift ideas are read for one look ahead, and the most ideas given for each. */
const GIFTS_FOR = 100, GIFTS_EACH = 5;

const today = () => localDay(Date.now());
/** The person themselves, in the launcher, or in this app's own view. */
const isTheirs = ({ actor }: WorkerCtx): boolean => actor.kind === "user" || (actor.kind === "app" && actor.appId === APP);

async function idOf(ctx: WorkerCtx, i: Which | undefined): Promise<string> {
  if (typeof i?.id === "string" && i.id) return i.id;
  if (typeof i?.name !== "string") throw problem("Say who, by their name.");
  return findByName(await readCards(ctx), i.name).id;
}
async function idsOf(i: Which & Many, among: () => Promise<readonly Named[]>): Promise<string[]> {
  if (i?.ids !== undefined) {
    if (!Array.isArray(i.ids) || !i.ids.length || i.ids.some((x) => typeof x !== "string")) throw problem("Say who, as a list of ids.");
    return i.ids;
  }
  return [i?.id || findByName(await among(), i?.name ?? "").id];
}

/** Runs one change on one person and answers with their row and the way back. */
async function change(ctx: WorkerCtx, id: string, make: (p: Person) => Person, title: (p: Person) => string): Promise<Changed> {
  const r = await changePerson(ctx, id, make);
  return { person: rowOf(cardOf(r.person), today()), ...(r.change ? { undo: { action: "keepintouch.undo.v1", input: { id, change: r.change }, title: title(r.person) } } : {}) };
}
/** Adds one entry, `make`, unless an assistant asks for one that is there. A person who types it twice gets two. */
async function adding<T extends { id: string }>(ctx: WorkerCtx, id: string, same: (p: Person) => T | undefined, make: (p: Person) => Person, title: (p: Person) => string): Promise<Added & { there?: T }> {
  let there: T | undefined;
  const r = await change(ctx, id, (p) => { there = isTheirs(ctx) ? undefined : same(p); return there ? p : make(p); }, title);
  return there ? { person: r.person, already: true, undo: null, there } : r;
}
const plainly = <T,>({ there: _there, ...r }: Added & { there?: T }): Added => r;
const named = (people: readonly Named[]): Named[] => people.map(({ id, name }) => ({ id, name }));
const who = (people: readonly Named[]): string => (people.length === 1 && people[0] ? people[0].name : `${people.length} people`);
const undoAdd = (people: readonly Named[]): Undo => ({ action: "keepintouch.person.delete.v1", input: { ids: people.map((p) => p.id) }, title: `Remove ${who(people)} again` });

function wholeNumber(v: unknown, or: number, max: number, what: string): number {
  if (v === undefined) return or;
  if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > max) throw problem(`${what} is a whole number from 1 to ${max}.`);
  return v as number;
}

function outOf(p: Person, day: string, contact: boolean, talks: number): PersonOut {
  const { phone, phones, email, emails, address } = p;
  return {
    ...rowOf(cardOf(p), day), dates: p.dates ?? [], notes: p.notes, gifts: p.gifts, promises: p.promises, talks: p.talks.slice(-talks).reverse(), talksInAll: p.talks.length,
    has: [...(phone ? ["phone" as const] : []), ...(email ? ["email" as const] : []), ...(address ? ["address" as const] : [])],
    ...(contact ? { contact: { ...(phone ? { phone } : {}), ...(phones ? { phones } : {}), ...(email ? { email } : {}), ...(emails ? { emails } : {}), ...(address ? { address } : {}) } } : {}),
  };
}

/** Everyone who fits, by name: their row, else a note, a gift idea, a promise or what was said in a talk, the latest first. Contact details are never looked through. */
async function search(ctx: WorkerCtx, query: string, circle = ""): Promise<Found[]> {
  const day = today(), words = wordsOf(query), wanted = fold(circle.trim());
  const rows = (await readCards(ctx)).filter((c) => !wanted || c.circles?.some((x) => fold(x) === wanted)).map((c) => rowOf(c, day)).sort(byName);
  if (!words.length) return rows;
  const hits = rows.filter((r) => matches(r, words)), rest = rows.filter((r) => !matches(r, words));
  const pages = await readPages(ctx, rest.map((r) => r.id));
  const inside = rest.flatMap((r): Found[] => {
    const page = pages.get(r.id), found = [...(page?.notes ?? []).map((n) => n.text), ...(page?.gifts ?? []).map((g) => g.idea), ...(page?.promises ?? []).map((x) => x.text), ...(page?.talks ?? []).flatMap((t) => (t.note ? [t.note] : [])).reverse()].find((t) => { const f = fold(t); return words.every((w) => f.includes(w)); });
    return found ? [{ ...r, found }] : [];
  });
  return [...hits, ...inside];
}

const EMAILS_MAX = 20;
/** Says whose address one of `emails` is. Whoever asks has the address already, so nothing they do not know is in the answer. */
async function withAsked(ctx: WorkerCtx, people: Found[], emails: unknown): Promise<Found[]> {
  const key = (e: unknown) => (typeof e === "string" && e.includes("@") ? e.trim().toLowerCase() : "");
  const asked = new Set(Array.isArray(emails) ? emails.slice(0, EMAILS_MAX).map(key).filter(Boolean) : []);
  if (!asked.size || !people.length) return people;
  const pages = await readPages(ctx, people.map((p) => p.id));
  return people.map((p) => { const mine = detailsOf(pages.get(p.id) ?? {}, "email").map((d) => key(d.value)).find((e) => asked.has(e)); return mine ? { ...p, is: mine } : p; });
}

export default defineWorker<Actions>({
  async "keepintouch.home.v1"(_input, ctx) {
    const day = today(), [cards, deleted] = await Promise.all([readCards(ctx), countDeleted(ctx, day)]);
    const coming = comingAll(cards, day, COMING_DAYS);
    const people = cards.map((c) => rowOf(c, day)).sort(byName);
    return { today: day, summary: summaryText(coming, people.length, people.filter((r) => r.hello).length), coming, promises: owedAll(cards, day), passed: passedAll(cards, day), people, circles: circlesOf(cards), deleted };
  },

  async "keepintouch.coming.v1"(input, ctx) {
    const day = today(), days = wholeNumber(input?.days, COMING_DAYS, 366, "How many days to look ahead"), cards = await readCards(ctx);
    const coming = comingAll(cards, day, days), pages = await readPages(ctx, [...new Set(coming.map((c) => c.id))].slice(0, GIFTS_FOR));
    const ideas = (id: string) => (pages.get(id)?.gifts ?? []).filter((g) => !g.given).slice(-GIFTS_EACH).map((g) => g.idea);
    return { today: day, days, coming: coming.map((c) => { const gifts = ideas(c.id); return { ...c, ...(gifts.length ? { gifts } : {}) }; }), promises: owedAll(cards, day, days), hello: cards.map((c) => rowOf(c, day)).filter((r) => r.hello).sort(byHello) };
  },

  async "keepintouch.people.search.v1"(input, ctx) {
    const limit = wholeNumber(input?.limit, 50, SEARCH_MAX, "How many people to give"), all = await search(ctx, String(input?.query ?? ""), String(input?.circle ?? ""));
    return { people: await withAsked(ctx, all.slice(0, limit), input?.emails), total: all.length };
  },

  async "keepintouch.person.get.v1"(input, ctx) {
    const talks = wholeNumber(input?.talks, 10, 1000, "How many talks to give");
    const id = await idOf(ctx, input), person = outOf(await readPerson(ctx, id), today(), input?.contact === true, talks);
    const also = input?.id ? [] : alsoCalled(await readCards(ctx), input?.name ?? "", id);
    return { person, ...(also.length ? { also } : {}) };
  },

  async "keepintouch.talked.v1"(input, ctx) {
    const day = today(), date = input?.date ? parsePast(input.date, day) : day, note = parseSaid(input?.note), id = await idOf(ctx, input);
    let already = false;
    // The way back from one press on a widget, which cannot know the entry's id.
    if (input?.talked === false) { const r = await change(ctx, id, (p) => withoutTalk(p, date), (p) => `Note again that you talked to ${p.name}`); return { ...r, undo: r.undo ?? null, date, already }; }
    const r = await change(ctx, id, (p) => { const t = addTalk(p, newId(), date, note); already = t.already; return t.person; }, (p) => `Take back that you talked to ${p.name} ${date === day ? "today" : `on ${dateText(date, day)}`}`);
    return { ...r, undo: r.undo ?? null, date, already };
  },

  async "keepintouch.person.add.v1"(input, ctx) {
    const day = today(), cards = await readCards(ctx), { sameName, ...fields } = input ?? {};
    const p = newPerson(newId(), fields, day, circlesOf(cards).map((c) => c.name));
    if (!sameName && cards.some((c) => fold(c.name) === fold(p.name))) throw problem(`${p.name} is here already. If this is someone else with the same name, set sameName, or add what tells them apart to the name.`, "conflict");
    full(cards.length, 1);
    await addPeople(ctx, [{ person: p }]);
    return { person: rowOf(cardOf(p), day), undo: undoAdd([p]) };
  },

  async "keepintouch.person.update.v1"(input, ctx) {
    const day = today(), { id, ...fields } = input ?? {};
    if (typeof id !== "string") throw problem("Say who to change.");
    const known = fields.circles === undefined ? [] : circlesOf(await readCards(ctx)).map((c) => c.name);
    return change(ctx, id, (p) => withFields(p, fields, day, known), (p) => `Change ${p.name} back`);
  },

  async "keepintouch.notnow.v1"(input, ctx) {
    const day = today(), by = input?.for;
    if (!input?.clear && by !== "week" && by !== "month") throw problem("Say for how long: week or month.");
    return change(ctx, await idOf(ctx, input), ({ later: _was, ...p }) => (input.clear || !by ? p : { ...p, later: notNowUntil(by, day) }), (p) => `Show ${p.name} under “Say hello” as before`);
  },

  async "keepintouch.note.add.v1"(input, ctx) {
    const text = parseNote(input?.text);
    return plainly(await adding(ctx, await idOf(ctx, input), (p) => p.notes.find((n) => n.text === text), (p) => addNote(p, newId(), text), (p) => `Remove this note about ${p.name} again`));
  },
  async "keepintouch.note.update.v1"(input, ctx) {
    const text = parseNote(input?.text);
    return change(ctx, input.id, (p) => { if (!p.notes.some((n) => n.id === input.note)) throw gone("note"); return { ...p, notes: p.notes.map((n) => (n.id === input.note ? { ...n, text } : n)) }; }, () => "Change the note back");
  },
  async "keepintouch.gift.add.v1"(input, ctx) {
    const idea = parseIdea(input?.idea), given = input?.given ? parsePast(input.given, today()) : undefined;
    return plainly(await adding(ctx, await idOf(ctx, input), (p) => p.gifts.find((g) => g.idea === idea && g.given === given), (p) => addGift(p, newId(), idea, given), (p) => `Remove this gift idea for ${p.name} again`));
  },
  async "keepintouch.gift.update.v1"(input, ctx) {
    const { idea, given } = input ?? {}, day = today();
    const set = { ...(idea === undefined ? {} : { idea: parseIdea(idea) }), ...(given ? { given: parsePast(given, day) } : {}) };
    return change(ctx, input.id, (p) => {
      if (!p.gifts.some((g) => g.id === input.gift)) throw gone("gift idea");
      return { ...p, gifts: p.gifts.map((g) => { if (g.id !== input.gift) return g; const { given: was, ...rest } = g; return { ...rest, ...(was && given !== "" ? { given: was } : {}), ...set }; }) };
    }, () => "Change the gift idea back");
  },
  async "keepintouch.promise.add.v1"(input, ctx) {
    const said = parsePromise(input?.text), by = input?.by ? parseBy(input.by, today()) : undefined, promise = newId();
    const { there, ...r } = await adding(ctx, await idOf(ctx, input), (p) => p.promises.find((x) => x.text === said && x.by === by && !x.done), (p) => addPromise(p, promise, said, by), (p) => `Remove this promise to ${p.name} again`);
    return { ...r, promise: there?.id ?? promise };
  },
  async "keepintouch.promise.update.v1"(input, ctx) {
    const { text, by, done } = input ?? {}, day = today();
    const set = { ...(text === undefined ? {} : { text: parsePromise(text) }), ...(by === undefined ? {} : { by: by && parseBy(by, day) }), ...(done === undefined ? {} : { done: done && parsePast(done, day) }) };
    return change(ctx, input.id, (p) => changePromise(p, input.promise, set), (p) => (done ? `Not done yet, for ${p.name}` : "Change the promise back"));
  },
  async "keepintouch.talk.update.v1"(input, ctx) {
    const date = input?.date === undefined ? undefined : parsePast(input.date, today()), note = input?.note === undefined ? undefined : parseSaid(input.note);
    return change(ctx, input.id, (p) => { const t = p.talks.find((x) => x.id === input.talk); if (!t) throw gone("talk"); return changeTalk(p, t.id, date ?? t.date, note ?? t.note ?? ""); }, () => "Change that talk back");
  },
  "keepintouch.entry.remove.v1": (input, ctx) => change(ctx, input?.id, (p) => removeEntry(p, input.entry), () => "Put it back"),

  async "keepintouch.undo.v1"(input, ctx) {
    const { id, change } = input ?? {}, again = input?.again === true, person = await turnChange(ctx, id, change, again);
    return { person: rowOf(cardOf(person), today()), undo: { action: "keepintouch.undo.v1", input: { id, change, ...(again ? {} : { again: true }) }, title: again ? `Take the change to ${person.name} back` : `Make the change to ${person.name} again` } };
  },

  async "keepintouch.person.delete.v1"(input, ctx) {
    const people = await deletePeople(ctx, await idsOf(input, () => readCards(ctx)), today());
    return { deleted: named(people), undo: { action: "keepintouch.person.restore.v1", input: { ids: people.map((p) => p.id) }, title: `Bring back ${who(people)}` } };
  },
  async "keepintouch.person.restore.v1"(input, ctx) {
    const day = today(), people = await restorePeople(ctx, await idsOf(input, async () => (await deletedPeople(ctx, day)).map((d) => d.person)), day);
    return { restored: named(people), undo: undoAdd(people) };
  },
  async "keepintouch.deleted.v1"(_input, ctx) {
    const day = today();
    return { people: (await deletedPeople(ctx, day)).map(({ at, person }) => ({ id: person.id, name: person.name, when: at.day === day ? "deleted today" : `deleted ${dateText(at.day, day)}` })) };
  },

  async "keepintouch.people.import.v1"(input, ctx) {
    const wanted = input?.people, day = today();
    if (!Array.isArray(wanted) || !wanted.length || wanted.length > IMPORT_MAX) throw problem(`Give from 1 to ${IMPORT_MAX} people at a time.`);
    const cards = await readCards(ctx);
    full(cards.length, wanted.length);
    const known = circlesOf(cards).map((c) => c.name), people = wanted.map((f, i) => fromFile(newId(i), f ?? { name: "" }, day, known));
    await addPeople(ctx, people.map((person) => ({ person })));
    return { added: named(people), undo: undoAdd(people) };
  },
  async "keepintouch.people.export.v1"(input, ctx) {
    if (!isTheirs(ctx)) throw problem("Everyone's details at once are only for the person, from Keep in touch itself: More, then Export.", "forbidden");
    const from = Math.max(0, Math.floor(input?.after ?? 0)), cards: Card[] = (await readCards(ctx)).sort(byName), some = cards.slice(from, from + IMPORT_MAX), pages = await readPages(ctx, some.map((c) => c.id));
    const people = some.map(({ id, last: _l, since: _s, later: _w, ...card }): Whole => { const { changes: _c, ...page } = pages.get(id) ?? { notes: [], gifts: [], promises: [], talks: [], changes: [] }; return { ...card, ...page }; });
    return { people, ...(from + some.length < cards.length ? { next: from + some.length } : {}) };
  },

  async "keepintouch.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input);
    return { icon: "users", dates: datesInRange(peopleDates(await readCards(ctx), range, today()), range) };
  },

  // A name and when they last talked, and nothing else the person keeps about them: the list it is shown in may be on a shared screen.
  async "keepintouch.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const day = today(), people = (await readCards(ctx)).map((c) => rowOf(c, day)).sort(byName);
    return linkedItems(input, people.map((p) => ({ key: mineKey(p.id), title: p.name, kind: "Person", ...(p.lastText ? { detail: capital(p.lastText) } : {}) })));
  },

  async "keepintouch.remind.v1"(_input, ctx) {
    return remind(ctx, async (day, hello) => {
      const cards = await readCards(ctx);
      const owed = owedAll(cards, day, 1).flatMap(({ days }) => (days === undefined ? [] : [{ kind: "promise" as const, days }]));
      return reminderText([...comingAll(cards, day, 1), ...owed], hello && weekday(day) === "Monday" ? cards.filter((c) => rowOf(c, day).hello).length : 0);
    });
  },

  async "keepintouch.widget.coming.v1"(_input, ctx) {
    const day = today(), { cards, total } = await readCardsNear(ctx, day);
    return comingWidget(cards, day, total);
  },
  async "keepintouch.launcher.find.v1"(input, ctx) {
    const day = today(), from = Math.max(0, Number.parseInt(input?.cursor ?? "0", 10) || 0), all = await search(ctx, String(input?.query ?? "")), some = all.slice(from, from + PAGE_ROWS), pages = await readPages(ctx, some.map((r) => r.id));
    // Copying a phone number or an email is for the person at the launcher. An agent asks for one person instead.
    const theirs = isTheirs(ctx), people = some.map((row) => { const p = pages.get(row.id); return { row, notes: p?.notes ?? [], ...(theirs && p ? { phones: detailsOf(p, "phone"), emails: detailsOf(p, "email") } : {}) }; });
    return findScreen(people, day, from + some.length < all.length ? String(from + some.length) : undefined);
  },
});
