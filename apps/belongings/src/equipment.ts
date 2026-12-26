// The team's shared equipment: what is in the room, who has each thing, and what may be done with it. Pure.
//
// Room `equipment` of the workspace or project in front. A thing is one entry, `i:<id>`; for one shared from a person's own list the id
// is that thing's own, so the app knows it is shared without writing that down. Who would like to have it is one entry each,
// `a:<thing>~<person>`, so two people who ask at the same moment never write over each other. Its small picture is one more, `p:<thing>`,
// so handing a thing over does not send it again. When it was last seen is `s:<thing>` (check.ts), and that it needs
// somebody else to look after it is `o:<thing>` (keeper.ts), its regular care is `r:<thing>` (care.ts), and that it is asked back is `b:<thing>` (recall.ts).
// Things that go together are one entry, `g:<id>` (together.ts), and what somebody looks for is `w:<id>` (wanted.ts). The room lets everyone who may write change every entry: "Ask first" and
// "looks after it" are the team's agreement, shown and kept to here, not a lock.
import { CARE_DUE, CARE_MAX, type Care, careDue, caresNow, isOften, nextCare } from "./care";
import { CHECK_KEY, type Check, checkOf, lastSeen, looker, lostText, type Seen, toLook } from "./check";
import { addDays, dateSpan, dateText, daysBetween, isDay } from "./days";
import { NEEDS, type Offer, offerIsOver, offerOf } from "./keeper";
import { isThumb } from "./photos";
import { askedBack, askedBackText, type Recall, recallIsOver, recallOf } from "./recall";
import { fold, NAME_MAX, PLACE_MAX } from "./thing";
import { type Goes, type Group, groupIsOver, groupsOf, isGroup } from "./together";
import { type Want, wantIsOver } from "./wanted";

export const ROOM = "equipment";
export const ABOUT_MAX = 300;
export const ASK_MAX = 120;
export const FAULT_MAX = 200;
const PERSON_MAX = 120;
const ID_MAX = 100;
/** How many earlier holders are kept with a thing. */
const HAD_MAX = 10;
/** How many bookings a thing takes, how far ahead, and how many days each. */
export const BOOK_MAX = 12;
export const AHEAD_DAYS = 365;
export const LONG_DAYS = 60;

export interface Person { id: string; name: string }
export interface Holder extends Person { since: string; /** The day they said it is back. */ back?: string }
export interface Had extends Person { since: string; until: string }
/** Days somebody has put their name on, both ends included. */
export interface Booking extends Person { from: string; to: string }
/** Somebody said that it does not work. */
export interface Fault extends Person { on: string; note?: string }
export interface Item {
  kind: "item"; name: string;
  /** Where it is when nobody has it. */
  place?: string; about?: string;
  /** Who looks after it. */
  owner: Person;
  /** They hand it out themselves. Left out: anyone takes it. */
  ask?: true;
  holder?: Holder;
  /** Newest first. */
  had?: Had[];
  /** The days it is booked for, soonest first. They sit in the thing itself, so two people can not book the same day at once. */
  next?: Booking[];
  /** Left out while it works. */
  fault?: Fault;
}
/** Someone would like to have it. `no`: who said not now; that person wrote the entry last. */
export interface Ask { kind: "ask"; name: string; note?: string; no?: string }
/** A small square picture of a thing. */
export interface Picture { kind: "picture"; url: string }
export type Value = Item | Ask | Picture | Seen | Check | Offer | Care | Recall | Group | Want;
/** What the app needs of an entry of the room. */
export interface Entry { id: string; value: Value; seq: number; by: string; at: number; pending?: boolean }

export interface AskRow extends Person { key: string; seq: number; at: number; note?: string; no?: string }
export interface Row { key: string; seq: number; item: Item; picture?: string; /** Oldest first, those that wait for an answer. */ asks: AskRow[]; /** My own, answered or not. */ mine?: AskRow;
  /** Who said where it is last, and when. */ last?: ReturnType<typeof lastSeen>; /** Everyone was asked to look, and nobody has looked for this one since. */ look?: true;
  /** Somebody else is wanted to look after it. */ offer?: Offer; /** What it needs every so often. */ care?: Care; /** Whoever has it is asked to bring it back. */ recall?: Recall; /** What it goes together with. */ goes?: Goes }

export const itemKey = (id: string): string => `i:${id}`;
export const askKey = (item: string, person: string): string => `a:${item.slice(2)}~${person}`;
export const pictureKey = (item: string): string => `p:${item.slice(2)}`;
export const newId = (): string => crypto.randomUUID();

// ---------------------------------------------------------------- what may be in the room

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Control characters, and those that turn the direction of the text around them. */
const HIDDEN = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;
export const clean = (s: string, max: number): string => s.replace(HIDDEN, " ").replace(/\s+/g, " ").trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trim();
const line = (v: unknown, max: number): v is string => typeof v === "string" && v !== "" && v === clean(v, max);
const maybe = (v: unknown, ok: (v: unknown) => boolean): boolean => v === undefined || ok(v);
const person = (v: unknown): v is Person => isObj(v) && typeof v.id === "string" && v.id !== "" && v.id.length <= ID_MAX && line(v.name, PERSON_MAX);
const only = (v: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(v).every((k) => keys.includes(k));

/** Why an entry may not be in the room; null when it may. Everything in it was typed on somebody's computer, so all of it is checked. */
export function entryProblem(id: string, value: unknown): string | null {
  if (!isObj(value)) return "Not an entry";
  if (id.startsWith("i:")) {
    if (value.kind !== "item" || id.length < 3 || id.length > ID_MAX || id.includes("~")) return "Not a thing";
    if (!only(value, ["kind", "name", "place", "about", "owner", "ask", "holder", "had", "next", "fault"])) return "More than a thing has";
    if (!line(value.name, NAME_MAX) || !maybe(value.place, (v) => line(v, PLACE_MAX)) || !maybe(value.about, (v) => line(v, ABOUT_MAX))) return "Not its words";
    if (!person(value.owner) || !maybe(value.ask, (v) => v === true)) return "Nobody looks after it";
    if (!maybe(value.holder, (v) => person(v) && isDay((v as Holder).since) && maybe((v as Holder).back, isDay))) return "Not a holder";
    if (!maybe(value.had, (v) => Array.isArray(v) && v.length <= HAD_MAX && v.every((h) => person(h) && isDay((h as Had).since) && isDay((h as Had).until)))) return "Not who had it";
    if (!maybe(value.next, (v) => Array.isArray(v) && v.length > 0 && v.length <= BOOK_MAX && v.every((b, i) => person(b) && isDay((b as Booking).from) && isDay((b as Booking).to) && (b as Booking).from <= (b as Booking).to
      && (i === 0 || (v[i - 1] as Booking).to < (b as Booking).from)))) return "Not its booked days";
    if (!maybe(value.fault, (v) => person(v) && isDay((v as Fault).on) && maybe((v as Fault).note, (n) => line(n, FAULT_MAX)))) return "Not what is wrong with it";
    return null;
  }
  if (id.startsWith("p:")) return value.kind === "picture" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "url"]) && isThumb(value.url) ? null : "Not a picture";
  if (id === CHECK_KEY) return value.kind === "check" && only(value, ["kind", "id", "name", "on"]) && person(value) && isDay(value.on) ? null : "Not an ask to look";
  if (id.startsWith("s:")) return value.kind === "seen" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "id", "name", "on", "not"]) && person(value) && isDay(value.on) && maybe(value.not, (v) => v === true) ? null : "Not when it was seen";
  if (id.startsWith("o:")) return value.kind === "offer" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "id", "name", "on", "of"]) && person(value) && isDay(value.on) && typeof value.of === "string" && value.of !== "" && value.of.length <= ID_MAX ? null : "Not a thing to look after";
  if (id.startsWith("b:")) return value.kind === "recall" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "id", "name", "on", "by", "of"]) && person(value) && isDay(value.on) && isDay(value.by) && typeof value.of === "string" && value.of !== "" && value.of.length <= ID_MAX ? null : "Not a thing asked back";
  if (id.startsWith("g:")) return value.kind === "group" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "id", "name", "of"]) && person(value) && isGroup(value.of, ID_MAX - 2) ? null : "Not things that go together";
  if (id.startsWith("w:")) return value.kind === "want" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "id", "name", "what", "on", "by", "have"]) && person(value) && line(value.what, NAME_MAX) && isDay(value.on) && isDay(value.by)
    && maybe(value.have, (v) => person(v) && only(v as unknown as Record<string, unknown>, ["id", "name", "thing"]) && typeof (v as { thing?: unknown }).thing === "string" && (v as unknown as { thing: string }).thing !== "" && (v as unknown as { thing: string }).thing.length <= ID_MAX - 2) ? null : "Not what somebody looks for";
  if (id.startsWith("r:")) return value.kind === "care" && id.length > 2 && id.length <= ID_MAX && !id.includes("~") && only(value, ["kind", "id", "name", "what", "every", "on", "done"]) && person(value) && line(value.what, CARE_MAX) && isOften(value.every) && isDay(value.on) && maybe(value.done, (v) => v === true) ? null : "Not its regular care";
  if (!/^a:[^~]+~.+$/.test(id) || value.kind !== "ask") return "Not an ask";
  if (!only(value, ["kind", "name", "note", "no"])) return "More than an ask has";
  return line(value.name, PERSON_MAX) && maybe(value.note, (v) => line(v, ASK_MAX)) && maybe(value.no, (v) => line(v, PERSON_MAX)) ? null : "Not an ask";
}

/** Every thing with who asks for it, by name. An ask counts only when the person it names wrote it, or when it was answered. */
export function rowsOf(entries: readonly Entry[], me: string, today: string): Row[] {
  const check = checkOf(entries, today), seen = new Map<string, Seen>(entries.flatMap((e) => (e.value.kind === "seen" ? [[itemKey(e.id.slice(2)), e.value]] : [])));
  const offers = new Map<string, Offer>(entries.flatMap((e) => (e.value.kind === "offer" ? [[itemKey(e.id.slice(2)), e.value]] : [])));
  const cares = new Map<string, Care>(entries.flatMap((e) => (e.value.kind === "care" ? [[itemKey(e.id.slice(2)), e.value]] : [])));
  const recalls = new Map<string, Recall>(entries.flatMap((e) => (e.value.kind === "recall" ? [[itemKey(e.id.slice(2)), e.value]] : [])));
  const groups = groupsOf(entries), asks = new Map<string, AskRow[]>(), pictures = new Map<string, string>(entries.flatMap((e) => (e.value.kind === "picture" ? [[itemKey(e.id.slice(2)), e.value.url]] : [])));
  for (const e of entries) {
    if (e.value.kind !== "ask") continue;
    const at = e.id.indexOf("~"), thing = `i:${e.id.slice(2, at)}`, id = e.id.slice(at + 1);
    if (e.by !== id && e.value.no === undefined) continue;
    const { name, note, no } = e.value;
    asks.set(thing, [...(asks.get(thing) ?? []), { key: e.id, seq: e.seq, at: e.at, id, name, ...(note ? { note } : {}), ...(no ? { no } : {}) }]);
  }
  return entries.flatMap((e): Row[] => {
    if (e.value.kind !== "item") return [];
    const all = (asks.get(e.id) ?? []).filter((a) => a.id !== (e.value as Item).holder?.id), mine = all.find((a) => a.id === me), picture = pictures.get(e.id);
    const last = lastSeen(e.value, seen.get(e.id)), look = toLook(e.value, seen.get(e.id), check), offer = offerOf(e.value, offers.get(e.id)), care = cares.get(e.id), recall = recallOf(e.value, recalls.get(e.id)), goes = groups.get(e.id);
    return [{ key: e.id, seq: e.seq, item: e.value, ...(picture ? { picture } : {}), asks: all.filter((a) => !a.no).sort((a, b) => a.at - b.at || a.key.localeCompare(b.key)), ...(mine ? { mine } : {}), ...(last ? { last } : {}), ...(look ? { look } : {}), ...(offer ? { offer } : {}), ...(care ? { care } : {}), ...(recall ? { recall } : {}), ...(goes ? { goes } : {}) }];
  }).sort((a, b) => fold(a.item.name).localeCompare(fold(b.item.name)) || a.key.localeCompare(b.key));
}
/** My pictures of what is no longer shared, when I last saw such a thing or what care it needed, what I wanted somebody else to look after and somebody does, what I asked back and is, what I looked for and have, and my asks that are over: I have the thing now, or it is no longer shared. Whoever asked clears it away, so handing over can be undone. */
export const leftOver = (entries: readonly Entry[], me: string, today: string): Entry[] =>
  entries.filter((e) => {
    if (e.value.kind === "want") return e.value.id === me && wantIsOver(e, entries, today);
    if (e.value.kind === "picture" || e.value.kind === "seen" || e.value.kind === "care") return e.by === me && !entries.some((i) => i.id === `i:${e.id.slice(2)}`);
    if (e.value.kind === "offer") return e.by === me && offerIsOver(e, entries);
    if (e.value.kind === "recall") return e.by === me && recallIsOver(e, entries);
    if (e.value.kind === "group") return e.by === me && groupIsOver(e, entries);
    if (e.value.kind !== "ask" || !e.id.endsWith(`~${me}`)) return false;
    const thing = entries.find((i) => i.id === `i:${e.id.slice(2, e.id.indexOf("~"))}`)?.value;
    return thing?.kind !== "item" || thing.holder?.id === me;
  });

// ---------------------------------------------------------------- who may do what

export interface Me extends Person { /** Looks after the workspace, so may put right what a teammate who left can not. */ manages: boolean }
export const looksAfter = (item: Item, me: Me): boolean => item.owner.id === me.id || me.manages;
export const has = (item: Item, me: Me): boolean => item.holder?.id === me.id;
/** Free, nobody else has put their name on today, and it works. One that does not is taken away by whoever looks after it. */
export const mayTake = (item: Item, me: Me, today: string): boolean => !item.holder && (!item.ask || item.owner.id === me.id) && (!item.fault || looksAfter(item, me)) && (bookedOn(item, today)?.id ?? me.id) === me.id;
/** Booking days goes by the same agreement as taking it. */
export const mayBook = (item: Item, me: Me): boolean => !item.ask || looksAfter(item, me);
export const mayUnbook = (item: Item, b: Booking, me: Me): boolean => b.id === me.id || looksAfter(item, me);
/** Who is asked when somebody would like to have it: whoever looks after it, and whoever has it when nobody hands it out. */
export const mayHand = (item: Item, me: Me): boolean => looksAfter(item, me) || (!item.ask && has(item, me));
/** Whose answer an ask waits for, in words. */
export const askWhom = (item: Item): Person => (item.ask || !item.holder ? item.owner : item.holder);

/** Something here waits for me: somebody asks and I am the one who answers, what I have was due back, is asked back or is booked by the next one, or
 *  what I booked or asked for is there to be taken, or what I look after does not work, was not found or needs its regular care, or I am asked to look for it. */
export function needsMe(row: Row, me: Me, today: string): "asks" | "due" | "recall" | "next" | "booked" | "free" | "fault" | "lost" | "care" | "look" | null {
  const { item } = row;
  if (row.asks.some((a) => a.id !== me.id) && askWhom(item).id === me.id) return "asks";
  if (has(item, me) && item.holder?.back && item.holder.back < today) return "due";
  if (askedBack(row, me)) return "recall";
  if (has(item, me) && wants(item, today)) return "next";
  if (item.fault && item.owner.id === me.id) return "fault";
  if (row.last?.not && item.owner.id === me.id && row.last.id !== me.id) return "lost";
  if (!item.holder && !item.fault && bookedOn(item, today)?.id === me.id) return "booked";
  if (row.mine && !row.mine.no && mayTake(item, me, today)) return "free";
  if (caresNow(row, me, today)) return "care";
  return row.look && looker(item).id === me.id ? "look" : null;
}

/** What the morning reminder says of the team's things: due back today, mine from today, wanted by the next person tomorrow, and mine to look
 *  after but said to be broken yesterday, or to be looked for since yesterday, or due for its regular care today: each of those is told once. */
export interface Morning { back: number; mine: number; wanted: number; broken: number; look: number; care: number }
export function morningOf(entries: readonly Entry[], me: string, today: string): Morning {
  const items = entries.flatMap((e) => (e.value.kind === "item" ? [e.value] : [])), held = items.filter((i) => i.holder?.id === me), asked = rowsOf(entries, me, today).filter((r) => r.recall?.by === today && r.item.holder?.id === me).map((r) => r.item), tomorrow = addDays(today, 1);
  return {
    back: held.filter((i) => i.holder?.back === today || asked.includes(i)).length,
    mine: items.filter((i) => i.holder?.id !== me && !i.fault && i.next?.some((b) => b.id === me && b.from === today)).length,
    // One that is due back today is said already.
    wanted: held.filter((i) => i.holder?.back !== today && !asked.includes(i) && i.next?.some((b) => b.id !== me && b.from === tomorrow)).length,
    broken: items.filter((i) => i.owner.id === me && i.fault && i.fault.id !== me && i.fault.on === addDays(today, -1)).length,
    look: checkOf(entries, today)?.on === addDays(today, -1) ? rowsOf(entries, me, today).filter((r) => r.look && looker(r.item).id === me).length : 0,
    care: entries.filter((e) => e.value.kind === "care" && nextCare(e.value) === today && entries.some((i) => i.id === itemKey(e.id.slice(2)) && i.value.kind === "item" && i.value.owner.id === me && !i.value.fault)).length,
  };
}

// ---------------------------------------------------------------- booked days

/** The bookings that are not over. */
export const booked = (item: Item, today: string): Booking[] => (item.next ?? []).filter((b) => b.to >= today);
export const bookedOn = (item: Item, day: string): Booking | undefined => item.next?.find((b) => b.from <= day && day <= b.to);
/** Who else is waiting for what somebody has: their days start by tomorrow. */
export const wants = (item: Item, today: string): Booking | undefined => booked(item, today).find((b) => b.id !== item.holder?.id && b.from <= addDays(today, 1));
/** Why these days can not be booked, as a sentence; empty when they can. */
export function bookProblem(item: Item, from: string, to: string, me: Me, today: string): string {
  if (!isDay(from) || !isDay(to)) return "Pick the first and the last day.";
  if (from < today) return "Pick today or a later day.";
  if (to < from) return "The last day comes before the first.";
  if (daysBetween(today, to) > AHEAD_DAYS) return "Pick days within a year.";
  if (daysBetween(from, to) >= LONG_DAYS) return `Book ${LONG_DAYS} days or fewer at a time.`;
  const clash = booked(item, today).find((b) => b.from <= to && from <= b.to);
  if (clash) return `${clash.id === me.id ? "You have" : `${clash.name} has`} booked ${spanText(clash, today)}. Pick other days.`;
  return booked(item, today).length >= BOOK_MAX ? "It is booked many times already. Take one away first." : "";
}
/** The first day from tomorrow that nobody has booked, after the day it is due back: what the form begins with. */
export function firstFree(item: Item, me: Me, today: string): string {
  const back = item.holder?.id !== me.id ? item.holder?.back ?? "" : "", days = booked(item, today);
  let day = addDays(back > today ? back : today, 1);
  for (const b of days) if (b.from <= day && day <= b.to) day = addDays(b.to, 1);
  return day;
}
const withDays = (item: Item, next: readonly Booking[]): Item => { const { next: _, ...rest } = item; return next.length ? { ...rest, next: [...next].sort((a, b) => a.from.localeCompare(b.from)) } : rest; };
export const book = (item: Item, who: Person, from: string, to: string, today: string): Item => withDays(item, [...booked(item, today), { id: who.id, name: who.name, from, to }]);
export const unbook = (item: Item, b: Booking, today: string): Item => withDays(item, booked(item, today).filter((x) => x.id !== b.id || x.from !== b.from));

// ---------------------------------------------------------------- what changes

const without = <K extends keyof Item>(item: Item, key: K): Item => { const { [key]: _, ...rest } = item; return rest as Item; };
/** Nobody has it any more; who had it is remembered. A day that is not over yet counts as one. */
export function setDown(item: Item, today: string): Item {
  const h = item.holder;
  if (!h) return item;
  const had = [{ id: h.id, name: h.name, since: h.since, until: h.since > today ? h.since : today }, ...(item.had ?? [])].slice(0, HAD_MAX);
  return { ...without(item, "holder"), had };
}
/** Whoever booked today is seen to have it, back by the last day they booked. */
export function handTo(item: Item, to: Person, today: string): Item {
  const mine = bookedOn(item, today), theirs = mine?.id === to.id ? mine : undefined;
  return { ...withDays(setDown(item, today), booked(item, today).filter((b) => b !== theirs)), holder: { id: to.id, name: to.name, since: today, ...(theirs && theirs.to > today ? { back: theirs.to } : {}) } };
}
export function backBy(item: Item, day: string): Item {
  if (!item.holder) return item;
  const { back: _, ...holder } = item.holder;
  return { ...item, holder: day ? { ...holder, back: day } : holder };
}
/** Said again, it is the newest words that stand. Empty words are fine: that it does not work is the news. */
export function broken(item: Item, who: Person, note: string, today: string): Item {
  const words = clean(note, FAULT_MAX);
  return { ...item, fault: { id: who.id, name: who.name, on: today, ...(words ? { note: words } : {}) } };
}
export const lookedAfterBy = (item: Item, who: Person): Item => ({ ...item, owner: { id: who.id, name: who.name } });
export const works = (item: Item): Item => without(item, "fault");
export interface Told { name: string; place: string; about: string; ask: boolean; /** Its small picture, empty for none. It is kept beside the thing. */ picture: string }
/** What was typed, as it is kept. The rest of the thing stays. */
export function tell<T extends Pick<Item, "owner"> & Partial<Item>>(item: T, t: Told): Item {
  const place = clean(t.place, PLACE_MAX), about = clean(t.about, ABOUT_MAX);
  return {
    kind: "item", name: clean(t.name, NAME_MAX), owner: item.owner, ...(place ? { place } : {}), ...(about ? { about } : {}), ...(t.ask ? { ask: true as const } : {}),
    ...(item.holder ? { holder: item.holder } : {}), ...(item.had ? { had: item.had } : {}), ...(item.next ? { next: item.next } : {}), ...(item.fault ? { fault: item.fault } : {}),
  };
}
export const askOf = (row: Pick<Row, "key">, me: Person, note: string): { id: string; value: Ask } => {
  const words = clean(note, ASK_MAX);
  return { id: askKey(row.key, me.id), value: { kind: "ask", name: me.name, ...(words ? { note: words } : {}) } };
};
/** What is said of it is the same, whoever has it. */
export const sameWords = (a: Item, b: Item): boolean => a.name === b.name && a.place === b.place && a.about === b.about && a.ask === b.ask;
/** The Portal gives an entry's fields back in an order of its own. */
export const inOrder = (v: unknown): unknown => (Array.isArray(v) ? v.map(inOrder) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, inOrder(v[k])])) : v);
export const sameItem = (a: Item, b: Item): boolean => JSON.stringify(inOrder(a)) === JSON.stringify(inOrder(b));

// ---------------------------------------------------------------- in words

/** From this many days ahead a booking is said in the list. */
const SOON_DAYS = 14;
/** "3 Jan", "3 to 5 Jan", "30 Dec to 2 Jan". */
export function spanText({ from, to }: Pick<Booking, "from" | "to">, today: string): string {
  if (from === to) return dateText(to, today);
  return from.slice(0, 7) === to.slice(0, 7) ? dateSpan(from, to, today) : `${dateText(from, today)} to ${dateText(to, today)}`;
}
/** What is wrong with it and who said so: "Ben, 3 Dec: The lamp is gone". Empty while it works. */
export const faultText = (item: Item, me: Pick<Person, "id">, today: string): string =>
  item.fault ? `${item.fault.id === me.id ? "You" : item.fault.name}, ${item.fault.on >= today ? "today" : dateText(item.fault.on, today)}${item.fault.note ? `: ${item.fault.note}` : ""}` : "";
/** "Ben has it since 3 Dec, back by 5 Jan". A free thing says who has put their name on it next, and one that is broken says that first. */
export function stateText(item: Item, me: Me, today: string): string {
  const h = item.holder;
  if (item.fault) return h ? `Does not work. ${stateText(works(item), me, today)}` : "Does not work";
  if (!h) {
    const now = bookedOn(item, today), next = booked(item, today)[0];
    if (now) return `${now.id === me.id ? "You have" : `${now.name} has`} booked it ${now.to === today ? "for today" : `until ${dateText(now.to, today)}`}`;
    return next && daysBetween(today, next.from) <= SOON_DAYS ? `Free until ${dateText(next.from, today)}, then booked by ${next.id === me.id ? "you" : next.name}` : "Free";
  }
  const who = h.id === me.id ? "You have" : `${h.name} has`, since = h.since >= today ? "since today" : `since ${dateText(h.since, today)}`;
  return `${who} it ${since}${!h.back ? "" : h.back < today ? `, was due back ${dateText(h.back, today)}` : h.back === today ? ", back today" : `, back by ${dateText(h.back, today)}`}`;
}
export const asksText = (asks: readonly AskRow[]): string =>
  asks.length === 0 ? "" : asks.length === 1 ? `${asks[0]?.name} asks for it` : `${asks[0]?.name} and ${asks.length === 2 ? asks[1]?.name : `${asks.length - 1} others`} ask for it`;
/** A free thing that somebody hands out themselves says so where it says it is free. */
const asksFirst = ({ item, last }: Row, me: Me, today: string): string =>
  item.ask && item.owner.id !== me.id && !item.holder && !item.fault && !last?.not && !bookedOn(item, today) ? `ask ${item.owner.name} first` : "";
/** The second line of a row in the list. */
export const rowText = (row: Row, me: Me, today: string): string =>
  [(!row.item.holder && lostText(row, me, today)) || stateText(row.item, me, today), asksFirst(row, me, today), row.item.holder ? "" : row.item.place, asksText(row.asks.filter((a) => a.id !== me.id)), askedBackText(row, today), row.offer ? NEEDS : "", !row.item.fault && careDue(row.care, today) ? CARE_DUE : ""].filter(Boolean).join(" · ");
export function sumText(rows: readonly Row[]): string {
  const out = rows.filter((r) => r.item.holder).length;
  return `${rows.length} ${rows.length === 1 ? "thing" : "things"}${out ? `, ${out} in use` : ""}`;
}
export const search = (rows: readonly Row[], query: string): Row[] => {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return rows.filter(({ item, last, offer, care, recall }) => { const all = fold([item.name, item.place, item.about, item.fault ? `does not work broken ${item.fault.note ?? ""}` : "", last?.not ? "not found lost" : "", offer ? NEEDS : "", recall ? "asked back" : "", care?.what, item.holder?.name, item.owner.name].filter(Boolean).join(" ")); return words.every((w) => all.includes(w)); });
};
