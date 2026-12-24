// What Mini's Agent is told of a person beside their card, when the person asks: what Keep in touch has on them, the meetings
// that name them, and when both sides have time for a call. Pure: beside-client.ts asks the other apps, lookup.ts puts the answer
// together. Two people of one name are never made one: what Keep in touch has is given only when it is this person's, by the rule
// of the person's page (`whoIs`), and otherwise the names are given to ask about, and nothing of what is kept under them.
import type { BesideField, Contact, Lookup } from "../types";
import { hasOwnName, inTouch, type InTouch, type Meant } from "./keepintouch";
import { nameWords } from "./keys";
import { type Answer, gather, localTime, type Why } from "./together";
import { clockWords, type There, timeThere } from "./zones";

export const BESIDE: readonly BesideField[] = ["keepintouch", "meetings", "calltimes"];
/** The most of each thing that is said. */
const LISTED = 10, MEETINGS = 5, MAYBE = 3;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const recs = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** A part of the answer: what there is, or why there is none. `ask`: a sentence on how to go on. */
export interface Part { found?: Partial<Lookup>; unread?: string; ask?: string }

const APP: Record<BesideField, string> = { keepintouch: "Keep in touch", meetings: "Schedule", calltimes: "Schedule" };
export const notRead = (field: BesideField, why: Why): Part =>
  ({ unread: why === "absent" ? `${APP[field]} is not installed.` : why === "refused" ? `People is not allowed to read ${APP[field]}.` : `${APP[field]} could not be read.` });

// ---------------------------------------------------------------- Keep in touch

/** Someone else in People has the same name, so a name alone does not say whose page there it is. */
export function hasNamesake(c: Contact, people: readonly Contact[]): boolean {
  const name = nameWords(c.name).join(" ");
  return people.some((p) => p.id !== c.id && nameWords(p.name).join(" ") === name);
}

/** What to search for when nobody there has the whole name: the first name, and what the person calls them. */
export const otherNames = (c: Contact): string[] =>
  !hasOwnName(c) ? [] : [...new Set([nameWords(c.name)[0] ?? "", (c.nickname ?? "").trim()])].filter((s) => s.length > 1);

/** Those a search for one of `otherNames` found who go by a part of this name, or by the nickname. */
export function mayBe(c: Contact, answers: readonly unknown[]): InTouch[] {
  const own = new Set(nameWords(c.name)), nick = nameWords(c.nickname ?? "").join(" ");
  const fits = (name: string): boolean => { const words = nameWords(name); return !!words.length && (words.every((w) => own.has(w)) || words.join(" ") === nick); };
  const all = answers.flatMap((a) => recs(isObj(a) ? a.people : undefined)).flatMap((v) => inTouch(v) ?? []).filter((r) => fits(r.name));
  return [...new Map(all.map((r) => [r.id, r])).values()];
}

const listed = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Nobody there is surely this person. */
export function touchUnsure(c: Contact, meant: Exclude<Meant, { at: "found" | "away" | "failed" }>, maybe: readonly InTouch[] = []): Part {
  if (meant.at === "unsure") {
    const other = meant.why === "birthday" ? "someone of this name with another birthday" : meant.why === "namesake" ? "someone of this name, and People has more than one person called that" : "several people of this name";
    return { found: { maybe: [c.name] }, ask: `Keep in touch has ${other}, so it is not clear whose notes those are. Ask the person who is meant before you use them.` };
  }
  if (!maybe.length) return {};
  const names = maybe.slice(0, MAYBE).map((r) => r.name);
  return { found: { maybe: names }, ask: `Keep in touch has ${listed(names)}, who may be the same person or someone else. Ask the person, and until they say so do not speak of them as one.` };
}

/** The page of this one person there, as much of it as an answer needs. `person` is another app's word: only what is known of it is read. */
export function touchOf(who: InTouch, person: unknown): Part {
  const p = isObj(person) ? person : {};
  const words = (v: unknown, key: string, open: (x: Record<string, unknown>) => boolean = () => true): string[] => recs(v).filter(open).map((x) => text(x[key]).trim()).filter(Boolean).slice(-LISTED);
  const gifts = words(p.gifts, "idea", (g) => !g.given), notes = words(p.notes, "text");
  const promises = recs(p.promises).filter((x) => !x.done && text(x.text).trim()).slice(0, LISTED).map((x) => ({ text: text(x.text).trim(), ...(text(x.by) ? { by: text(x.by) } : {}) }));
  const [last] = recs(p.talks), said = text(last?.note).trim();
  return { found: { keepintouch: {
    id: who.id, name: who.name, ...(who.birthday ? { birthday: who.birthday } : {}), ...(who.last ? { lastTalked: who.last } : {}), ...(said ? { said } : {}), ...(who.rhythm ? { rhythm: who.rhythm } : {}),
    ...(text(p.hello) ? { sayHelloSince: text(p.hello) } : {}),
    ...(gifts.length ? { gifts } : {}), ...(promises.length ? { promises } : {}), ...(notes.length ? { notes } : {}),
  } } };
}

// ---------------------------------------------------------------- Schedule

const pad = (n: number): string => String(n).padStart(2, "0");
const stamp = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

const shared = (a: Answer): Answer => (a.ok && isObj(a.value) ? { ok: true, value: { ...a.value, events: recs(a.value.events).filter((e) => e.private !== true) } } : a);

/** The coming meetings that name them, by the rule of the person's page: an email or a full name written out. An Only me event is left out, also where Schedule gives it. */
export function meetingsOf(c: Contact, events: readonly Answer[], now: number): Part {
  const bad = events.find((a) => !a.ok), none: Answer = { ok: true, value: {} };
  if (bad && !bad.ok) return notRead("meetings", bad.why);
  const { rows, missing } = gather(c, { events: events.map(shared), notes: [], tasks: none }, now);
  if (missing.some((m) => m.app === "Schedule")) return notRead("meetings", "failed");
  const coming = rows.filter((r) => r.kind === "meeting" && r.at !== undefined && (r.until ?? r.at) > now).sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).slice(0, MEETINGS);
  return coming.length ? { found: { meetings: coming.map((r) => ({ title: r.title, start: stamp(r.at ?? 0), why: r.why })) } } : {};
}

/** A call that is not work: any day, from 9:00 to 20:00 on both clocks. */
const FROM = 9 * 60, TO = 20 * 60, DAY = 1440;
export const CALL_MINUTES = 30, CALL_DAYS = 7;
const TIMES = 5;

export interface CallAsk { minutes: number; days: number; limit: number; after: string; before: string; weekends: true }
const clock = (m: number): string => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
/** What Schedule is asked, on the person's own clock. Null when no hour of a day suits both. */
export function callAsk(zone: string | undefined, here: string, now: number): CallAsk | null {
  const ahead = zone ? (timeThere(zone, here, now)?.ahead ?? 0) : 0;
  // Their hours on this clock, on whichever day they overlap: with eleven hours each there is one stretch, or two short ones and the longer counts.
  const spans = [-DAY, 0, DAY].map((day) => ({ from: Math.max(FROM, FROM - ahead + day), to: Math.min(TO, TO - ahead + day) })).filter((s) => s.to - s.from >= CALL_MINUTES);
  const best = spans.sort((a, b) => b.to - b.from - (a.to - a.from))[0];
  return best ? { minutes: CALL_MINUTES, days: CALL_DAYS, limit: 20, after: clock(best.from), before: clock(best.to), weekends: true } : null;
}

export const NO_HOUR = "No hour between 9:00 and 20:00 here is between 9:00 and 20:00 where they are.";
const suits = (t: There): boolean => t.minute >= FROM && t.minute + CALL_MINUTES <= TO;

/** Open times for a call, each with the time it is there when that is another. A clock that changes on the way is looked at again. */
export function callTimes(zone: string | undefined, here: string, answer: Answer): Part {
  if (!answer.ok) return notRead("calltimes", answer.why);
  const v = isObj(answer.value) ? answer.value : {};
  if (text(v.problem)) return notRead("calltimes", "failed");
  const times = recs(v.times).flatMap((t) => {
    const start = text(t.start), end = text(t.end), at = localTime(start);
    if (at === undefined || !end) return [];
    const there = zone ? timeThere(zone, here, at) : null;
    if (there && !suits(there)) return [];
    return [{ start, end, ...(there?.ahead ? { there: `${clockWords(there.minute, false)}${there.day > 0 ? " the next day" : there.day < 0 ? " the day before" : ""}` } : {}) }];
  }).slice(0, TIMES);
  return {
    found: { calltimes: times },
    ...(times.length ? (zone ? {} : { ask: "The card does not say where they are, so only the person's own hours were looked at." }) : { ask: `Schedule has no open half hour for a call in the next ${CALL_DAYS} days.` }),
  };
}
