// "Keep it together": one habit that a few people in a team workspace or project choose to keep, and a cheer for each other.
// The rules, without a page or a room.
//
// What is shared, in the team room "together":
//   h:<habit>                    its name and how often, for whoever wants to keep it too
//   m:<habit>:<tag>:<person>     that this person keeps it, since when, and which of the last 7 days they did it
//   c:<habit>:<to>:<from>        a cheer from one person to another, for one day
//   g:<habit>                    how many times in a week they want to do it, all of them added up; anyone who keeps it may change it
//   u:<habit>                    the last day they keep it together, and the day that was agreed; anyone who keeps it may change it
//   s:<habit>                    the day they start it, set by who shared it; before that day others can join
//   a:<person>                   that this person is away from everything they keep here, and the day they are back; said by themselves
//   t: and i:                    a time to do it together, and who is in (meet.ts)
//   r:<habit>                    the days in a row they kept it going between them (between.ts)
//   n:<habit>:<person>           a line this person wrote about the newest day they did it; it is taken away again two days later
// While a habit has a last day, `m:` also says how many days its person did it since that was agreed, so it can be added up at the end.
// Never a day before the person joined, never a skip, a pause or a day not done, and nothing of any other habit.
// Whose an entry is comes from the `by` the Portal recorded: one whose id names somebody else is not shown.
//
// Which habits are kept together is stored on this computer, for each place (a workspace, or a project in it). What the room holds
// is always worked out from that and from the habits as they are, so a tick from the launcher, a widget or the Agent is put right
// the next time Habits is open. A worker cannot open a room, so nothing is written while it is closed.
// `tag` tells a person's own computers apart: each writes its own entry, and they are read as one.
import { aimIn, aimOut, AMOUNT_MAX, type Every, type HabitView, howOften, NAME_MAX, oneLine, UNIT_MAX } from "./core";
import { type Run, RUN_DAYS, runNext, runWords } from "./between";
import { inId, type In, isIn, isOn, isSuggested, type Meet, meetId, PLACE_MAX, type Suggested, whenWords } from "./meet";
import { DAY_IDS, type DayId, dateText, longDate, mondayOf, parseDate, shortDate, weekdayOf, wordList } from "./days";

export const ROOM = "together";
const PERSON_MAX = 200;
const SEEN_DAYS = 7;
export const GOAL_MAX = 999;
export const WORDS_MAX = 140;
/** The furthest a last day can be. */
export const END_DAYS = 366;
const TAG = /^[a-z0-9]{1,24}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** What others see of the habit itself. */
export interface SharedHabit { name: string; every: Every; days: DayId[]; times: number; amount: number; unit: string }
/** A habit as it stands in the room: a Mini of the version before refuses the whole habit for an amount above 999, so a larger one is
 *  written beside it (aimOut), and it shows 999 there. */
const habitOut = (h: SharedHabit): SharedHabit & { aim?: number } => ({ ...h, ...aimOut(h.amount) });
const habitIn = (h: SharedHabit): SharedHabit => { const { aim: _aim, ...rest } = h as SharedHabit & { aim?: number }; return { ...rest, amount: aimIn(h as unknown as Record<string, unknown>) }; };
/** Days done since `from`, while the habit has a last day. */
export interface Sum { from: string; days: number }
export interface Member { name: string; since: string; done: string[]; sum?: Sum }
export interface Cheer { name: string; day: string }
export interface Goal { times: number }
/** `from`: the day the last day was agreed, and counting began. */
export interface End { from: string; until: string }
/** The first day they keep it together. */
export interface Start { from: string }
export interface Row { from: string; to: string }
/** `back`: the first day they are there again. */
export interface Away { name: string; from: string; back: string }
export interface Words { day: string; text: string }
export interface RoomEntry { id: string; by: string; value: unknown }
export type Op = { op: "set"; id: string; value: SharedHabit | Member | Cheer | Goal | End | Words | Away | Suggested | In | Row | Start } | { op: "del"; id: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isDate = (v: unknown): v is string => typeof v === "string" && DATE.test(v) && parseDate(v) !== null;
const isText = (v: unknown, max: number): v is string => typeof v === "string" && [...v].length <= max;
const isWhole = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

const isHabit = (v: unknown): v is SharedHabit => isObj(v) && isText(v.name, NAME_MAX) && oneLine(v.name, NAME_MAX) !== ""
  && (v.every === "day" || v.every === "days" || v.every === "week") && Array.isArray(v.days) && v.days.length <= 7 && v.days.every((d) => DAY_IDS.includes(d))
  && (v.every !== "days" || v.days.length > 0) && isWhole(v.times, v.every === "week" ? 1 : 0, 7) && isWhole(v.amount, 1, AMOUNT_MAX) && isText(v.unit, UNIT_MAX);
const isSum = (v: unknown): v is Sum => isObj(v) && isDate(v.from) && isWhole(v.days, 0, 9999);
const isMember = (v: unknown): v is Member => isObj(v) && isText(v.name, PERSON_MAX) && isDate(v.since) && Array.isArray(v.done) && v.done.length <= SEEN_DAYS && v.done.every(isDate)
  && (v.sum === undefined || isSum(v.sum));
const isCheer = (v: unknown): v is Cheer => isObj(v) && isText(v.name, PERSON_MAX) && isDate(v.day);
const isWords = (v: unknown): v is Words => isObj(v) && isDate(v.day) && isText(v.text, WORDS_MAX) && cleanWords(v.text) !== "";
const isGoal = (v: unknown): v is Goal => isObj(v) && isWhole(v.times, 1, GOAL_MAX);
const isEnd = (v: unknown): v is End => isObj(v) && isDate(v.from) && isDate(v.until) && v.from <= v.until;

const isStart = (v: unknown): v is Start => isObj(v) && isDate(v.from);
const isRow = (v: unknown): v is Row => isObj(v) && isDate(v.from) && isDate(v.to) && v.from <= v.to && (parseDate(v.to) ?? 0) - (parseDate(v.from) ?? 0) < RUN_DAYS;
const isAway = (v: unknown): v is Away => isObj(v) && isText(v.name, PERSON_MAX) && isDate(v.from) && isDate(v.back) && v.from < v.back;

/** For the room: why a value is not one of ours, or null. */
export function entryProblem(id: string, value: unknown): string | null {
  const good = id.startsWith("h:") ? isHabit(value) : id.startsWith("m:") ? isMember(value) : id.startsWith("c:") ? isCheer(value) : id.startsWith("g:") ? isGoal(value) : id.startsWith("u:") ? isEnd(value) : id.startsWith("s:") ? isStart(value) : id.startsWith("r:") ? isRow(value) : id.startsWith("n:") ? isWords(value) : id.startsWith("a:") ? isAway(value) : id.startsWith("t:") ? isSuggested(value) : id.startsWith("i:") ? isIn(value) : false;
  return good ? null : "not an entry of a habit kept together";
}

const habitId = (id: string) => `h:${id}`;
const memberId = (id: string, tag: string, person: string) => `m:${id}:${tag}:${person}`;
export const cheerId = (id: string, to: string, from: string) => `c:${id}:${to}:${from}`;
export const wordsId = (id: string, person: string) => `n:${id}:${person}`;
export const awayId = (person: string) => `a:${person}`;
export const goalId = (id: string) => `g:${id}`;
export const rowId = (id: string) => `r:${id}`;
export const startId = (id: string) => `s:${id}`;
export const endId = (id: string) => `u:${id}`;
/** The habit an entry is about. */
const about = (entryId: string) => entryId.split(":")[1] ?? "";

// ---------------------------------------------------------------- what is kept on this computer

/** One of the person's habits, kept together in one place. `made`: it was first shared from here, so its name there follows it. */
/** `seen`: the shared habit as the person last knew it, so that a change by who shared it is told once (changed.ts). */
export interface Link { habit: string; place: string; id: string; since: string; made: boolean; seen?: SharedHabit }
export interface Links { tag: string; list: readonly Link[] }
const NOTHING: Links = { tag: "", list: [] };
const LINKS_MAX = 200;

export function parseLinks(stored: unknown): Links {
  if (!isObj(stored) || typeof stored.tag !== "string" || !TAG.test(stored.tag) || !Array.isArray(stored.list)) return NOTHING;
  const list = stored.list.flatMap((l): Link[] => (isObj(l) && typeof l.habit === "string" && typeof l.place === "string" && typeof l.id === "string" && TAG.test(l.id) && isDate(l.since)
    ? [{ habit: l.habit, place: l.place, id: l.id, since: l.since, made: l.made === true, ...(isHabit(l.seen) ? { seen: habitIn(l.seen) } : {}) }] : []));
  return { tag: stored.tag, list };
}
export const LINKS = { key: "together", parse: parseLinks, pack: (l: Links): unknown => ({ v: 1, tag: l.tag, list: l.list.map((x) => (x.seen ? { ...x, seen: habitOut(x.seen) } : x)) }) };

/** One more kept together. A habit is in a place once, and so is what it is kept as. */
export const linked = (l: Links, link: Link, tag: string): Links =>
  ({ tag: l.tag || tag, list: [...l.list.filter((x) => x.place !== link.place || (x.habit !== link.habit && x.id !== link.id)), link].slice(-LINKS_MAX) });
export const unlinked = (l: Links, link: Pick<Link, "place" | "id">): Links =>
  (l.list.some((x) => x.place === link.place && x.id === link.id) ? { ...l, list: l.list.filter((x) => x.place !== link.place || x.id !== link.id) } : l);

// ---------------------------------------------------------------- what everyone sees

export interface Person { id: string; name: string; me: boolean; done: Set<string>; away?: { from: number; back: number }; /** The most any of their computers counted. */ sum?: Sum }
export interface CheerFor { from: string; name: string; to: string; day: string }
export interface Group { id: string; habit: SharedHabit; /** Who set how it is: the one who shared it. */ from: string; people: Person[]; cheers: CheerFor[]; /** Times in a week, everyone added up. */ goal?: number; /** The last day they keep it together. */ end?: { from: number; until: number }; /** The day they start it together, also once it has come. */ start?: number; /** The days in a row as they are remembered. */ run?: Run; /** What people wrote about a day, by who wrote it. */ words: Map<string, Words>; /** Times to do it together, whether over or not. */ meets: Meet[] }

// Characters that steer the direction of the text round them: a name may not turn the line about.
const STEER = /[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
export const cleanPerson = (name: string): string => oneLine(name.replace(STEER, " "), PERSON_MAX) || "Someone";

/** One line, as it is sent and as it is shown. */
export const cleanWords = (text: string): string => oneLine(text.replace(STEER, " "), WORDS_MAX);

export const cleanPlace = (text: string): string => oneLine(text.replace(STEER, " "), PLACE_MAX);

/** Every habit somebody keeps here, by name; the person looking comes first among its people. */
export function groups(entries: readonly RoomEntry[], me: string | undefined): Group[] {
  const all = new Map<string, Group>(), away = new Map<string, Person["away"]>();
  for (const e of entries) {
    if (e.id.startsWith("h:") && isHabit(e.value)) all.set(about(e.id), { id: about(e.id), habit: { ...habitIn(e.value), name: oneLine(e.value.name.replace(STEER, " "), NAME_MAX) || "A habit" }, from: e.by, people: [], cheers: [], words: new Map(), meets: [] });
  }
  for (const e of entries) if (e.id === awayId(e.by) && isAway(e.value)) away.set(e.by, { from: parseDate(e.value.from) ?? 0, back: parseDate(e.value.back) ?? 0 });
  for (const e of entries) {
    const g = e.id.startsWith("a:") ? undefined : all.get(about(e.id));
    if (!g) continue;
    if (e.id === goalId(g.id) && isGoal(e.value)) g.goal = e.value.times;
    else if (e.id === endId(g.id) && isEnd(e.value)) g.end = { from: parseDate(e.value.from) ?? 0, until: parseDate(e.value.until) ?? 0 };
    else if (e.id === startId(g.id) && e.by === g.from && isStart(e.value)) g.start = parseDate(e.value.from) ?? 0;
    else if (e.id === rowId(g.id) && isRow(e.value)) g.run = { from: parseDate(e.value.from) ?? 0, to: parseDate(e.value.to) ?? 0 };
    else if (e.id === wordsId(g.id, e.by) && isWords(e.value)) g.words.set(e.by, { day: e.value.day, text: cleanWords(e.value.text) });
    else if (e.id === meetId(g.id, e.by) && isSuggested(e.value)) g.meets.push({ from: e.by, name: "", mine: e.by === me, at: e.value.at, place: cleanPlace(e.value.place ?? ""), ins: [] });
    else if (e.id.startsWith("m:") && isMember(e.value)) {
      const [, , tag = ""] = e.id.split(":"), { name, since, done, sum } = e.value;
      if (e.id !== memberId(g.id, tag, e.by)) continue;
      const days = done.filter((d) => d >= since), was = g.people.find((p) => p.id === e.by);
      if (!was) g.people.push({ id: e.by, name: cleanPerson(name), me: e.by === me, done: new Set(days), away: away.get(e.by), sum });
      else {
        for (const d of days) was.done.add(d);
        // Two computers of one person may have counted the same days, and one may still have an older count.
        if (sum && (!was.sum || was.sum.from < sum.from || (was.sum.from === sum.from && was.sum.days < sum.days))) was.sum = sum;
      }
    } else if (e.id.startsWith("c:") && isCheer(e.value)) {
      const to = e.id.slice(`c:${g.id}:`.length, -(e.by.length + 1));
      if (to && to !== e.by && e.id === cheerId(g.id, to, e.by)) g.cheers.push({ from: e.by, name: cleanPerson(e.value.name), to, day: e.value.day });
    }
  }
  const kept = [...all.values()].filter((g) => g.people.length), said = new Map(entries.filter((e) => e.id.startsWith("i:")).map((e) => [e.id, e]));
  for (const g of kept) {
    g.people.sort((a, b) => Number(b.me) - Number(a.me) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
    // Only of people who keep it, and in only for the time as it is now.
    g.meets = g.meets.flatMap((m) => {
      const who = g.people.find((p) => p.id === m.from);
      const isInFor = ({ id }: Person) => { const e = id === m.from ? undefined : said.get(inId(g.id, m.from, id)); return e?.by === id && isIn(e.value) && e.value.at === m.at; };
      return who ? [{ ...m, name: who.name, ins: g.people.filter(isInFor).map(({ id, name, me: self }) => ({ id, name, me: self })) }] : [];
    }).sort((a, b) => a.at - b.at || (a.from < b.from ? -1 : 1));
  }
  return kept.sort((a, b) => a.habit.name.localeCompare(b.habit.name) || (a.id < b.id ? -1 : 1));
}

/** The day to cheer somebody on for: the newest they did it, when that was today or yesterday. Theirs may already be tomorrow. */
export function newsOf(person: Person, today: number): { day: string; when: "today" | "yesterday" } | null {
  for (const back of [-1, 0, 1]) { const day = dateText(today - back); if (person.done.has(day)) return { day, when: back === 1 ? "yesterday" : "today" }; }
  return null;
}
/** What this person wrote about their newest day. */
export function wordsOf(g: Group, person: Person, today: number): string {
  const words = g.words.get(person.id);
  return words && words.day === newsOf(person, today)?.day ? words.text : "";
}
/** Who cheered this person on for their newest day. */
export function cheersFor(g: Group, person: Person, today: number): CheerFor[] {
  const news = newsOf(person, today);
  return news ? g.cheers.filter((c) => c.to === person.id && c.day === news.day).sort((a, b) => a.name.localeCompare(b.name)) : [];
}
export interface DayCount { day: number; count: number }
const sevenFrom = (g: Group, first: number): DayCount[] =>
  Array.from({ length: SEEN_DAYS }, (_, i) => first + i).map((day) => ({ day, count: g.people.filter((p) => p.done.has(dateText(day))).length }));
/** How many did it on each of the last 7 days, today last. */
export const lastDays = (g: Group, today: number): DayCount[] => sevenFrom(g, today - SEEN_DAYS + 1);
/** And in this week, Monday to Sunday. What people share goes back 7 days, so a whole week is always there. */
export const weekDays = (g: Group, today: number): DayCount[] => sevenFrom(g, mondayOf(today));
export const timesIn = (days: readonly DayCount[]): number => days.reduce((n, d) => n + d.count, 0);
/** Times a week when all of them do it as often as they mean to. */
export const mostInWeek = ({ habit, people }: Group): number => people.length * (habit.every === "week" ? habit.times : habit.every === "days" ? new Set(habit.days).size : 7);
/** The person is away now, and says when they are back. Their day may already be tomorrow. */
export const isAwayOn = (p: Person, today: number): boolean => !!p.away && p.away.from <= today + 1 && today < p.away.back;
/** Who is away now. */
export const awayNow = (g: Group, today: number): Person[] => g.people.filter((p) => isAwayOn(p, today));
/** The day they start it together, while it is still to come. */
export const startsOn = (g: Pick<Group, "start">, today: number): number | undefined => (g.start !== undefined && g.start > today ? g.start : undefined);
/** They started in the middle of this week. */
export const startedInWeek = (g: Group, today: number): boolean => g.start !== undefined && g.start <= today && g.start > mondayOf(today);
/** The goal for this week: what they set, less the share of the days before they started, or on which somebody is away. */
export function goalNow(g: Group, today: number): number | undefined {
  if (!g.goal || startsOn(g, today) !== undefined) return undefined;
  const { habit } = g, monday = mondayOf(today), week = Array.from({ length: SEEN_DAYS }, (_, i) => monday + i);
  const due = habit.every === "days" ? week.filter((d) => habit.days.includes(DAY_IDS[weekdayOf(d)] as DayId)) : week;
  const off = g.people.reduce((n, { away }) => n + due.filter((d) => d < (g.start ?? d) || (away && away.from <= d && d < away.back)).length, 0);
  return Math.max(1, Math.round(g.goal * (1 - off / (due.length * g.people.length || 1))));
}
/** How the week goes against what they set out to do. Never what is missing, or whose it is. */
export function goalWords(done: number, goal: number): string {
  if (done < goal) return `${done} of ${goal} this week, between you`;
  return `You reached ${goal} this week, between you${done > goal ? `, and went on to ${done}` : ""}`;
}

const didIt = (g: Group) => (day: number) => { const text = dateText(day); return g.people.some((p) => p.done.has(text)); };
/** "12 days in a row", once somebody did it on every one of them, and "" before it is worth a word. Nothing is said when it ends. */
export const rowWords = (g: Group, today: number): string => (g.people.length > 1 ? runWords(g.habit, didIt(g), g.run, today) : "");

export const isOver = (g: Group, today: number): boolean => !!g.end && g.end.until < today;
/** How often they did it, all of them, since they agreed on a last day. */
export function timesUntil(g: Group): number {
  const { end } = g;
  if (!end) return 0;
  return g.people.reduce((n, { sum }) => n + (sum?.from === dateText(end.from) ? Math.min(sum.days, end.until - end.from + 1) : 0), 0);
}
const often = (n: number): string => (n === 1 ? "once" : `${n} times`);
/** Where they are on the way to the last day, and what it came to once it is over. */
export function endWords(g: Group, today: number): { when: string; came: string } | null {
  if (!g.end) return null;
  const { until } = g.end, left = until - today, n = timesUntil(g);
  if (left < 0) return { when: `You kept it together until ${longDate(until, today)}.`, came: n ? `Done ${often(n)} between you.` : "" };
  return { when: left === 0 ? "Today is the last day." : `Until ${longDate(until, today)}, ${left === 1 ? "1 day" : `${left} days`} left.`, came: n ? `Done ${often(n)} between you so far.` : "" };
}

const SOON_MS = 86_400_000;
/** The times that are still to come, or have only just started. */
export const meetsNow = (g: Group, now: number): Meet[] => g.meets.filter((m) => isOn(m.at, now));
/** Who will be there, apart from the person looking. */
const peopleOf = (m: Meet): string[] => [...(m.mine ? [] : [m.name]), ...m.ins.filter((p) => !p.me).map((p) => p.name)];
/** Whose idea a time was, and who else is in. */
export function meetWords(m: Meet): string {
  const first = m.mine ? "You suggested it" : `${m.name} suggested it`, self = m.ins.some((p) => p.me), rest = m.ins.filter((p) => !p.me).map((p) => p.name);
  if (!m.ins.length) return `${first}.`;
  return `${first}, and ${names([...rest, ...(self ? ["you"] : [])])} ${m.ins.length > 1 || self ? "are" : "is"} in.`;
}

const SHOWN = 3;
/** "Asha, Ben and 4 others". */
export function names(list: readonly string[]): string {
  return list.length <= SHOWN ? wordList([...list]) : `${list.slice(0, SHOWN - 1).join(", ")} and ${list.length - SHOWN + 1} others`;
}
export const others = (g: Group): string[] => g.people.filter((p) => !p.me).map((p) => p.name);
export const oftenOf = (h: SharedHabit): string => howOften({ from: 0, every: h.every, days: h.days.map((d) => DAY_IDS.indexOf(d)).sort((a, b) => a - b), times: h.times, amount: h.amount, unit: h.unit });

/** "until 31 January", while that day is still to come. */
export const untilWords = (g: Group, today: number): string => (g.end && !isOver(g, today) ? `until ${shortDate(g.end.until, today)}` : "");

/** What a habit kept together adds to its line in the list: a cheer, or who it is kept with. `changed`: what somebody changed about it. */
export function noteWith(g: Group, today: number, now: number, changed = ""): string {
  const me = g.people.find((p) => p.me), cheered = me ? cheersFor(g, me, today).map((c) => c.name) : [];
  const [meet] = meetsNow(g, now), coming = meet && (meet.mine ? meet.ins.length > 0 : meet.ins.some((p) => p.me)), when = meet ? whenWords(meet.at, now) : "";
  if (meet && !coming) return meet.mine ? `you suggested doing it together ${when}` : `${meet.name} suggests doing it together ${when}`;
  if (meet && meet.at < now + SOON_MS) return `together ${when} with ${names(peopleOf(meet))}`;
  if (changed) return changed;
  if (cheered.length) return `${names(cheered)} cheered you on`;
  const rest = others(g);
  if (!rest.length) return "";
  const goal = goalNow(g, today), n = timesUntil(g);
  const more = isOver(g, today) ? (n ? `done ${often(n)} together` : "") : goal ? `${timesIn(weekDays(g, today))} of ${goal} together this week` : untilWords(g, today);
  return `with ${names(rest)}${more ? `, ${more}` : ""}`;
}

// ---------------------------------------------------------------- what to write

export const sharedOf = (h: HabitView): SharedHabit => ({ name: h.name, every: h.every, days: h.every === "days" ? [...h.days] : [], times: h.every === "week" ? h.times : 0, amount: h.amount, unit: h.unit });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** A time that is over leaves the room once nobody's clock can still show it. */
const MEET_KEPT_MS = 86_400_000;
const orderedHabit = (h: SharedHabit) => [h.name, h.every, h.days, h.times, h.amount, h.unit];

/**
 * What this computer should change in the room, from what is kept here and the habits as they are; nothing when it is all true.
 * `counts`: the days done since a last day was agreed, by what the habit is kept as; one not counted yet stays as it is there.
 * Only the person's own entries are written. A habit nobody keeps any more leaves with the last of them.
 */
export function wanted(o: { entries: readonly RoomEntry[]; me: string; name: string; place: string; links: Links; habits: readonly HabitView[]; today: number; now?: number; counts?: ReadonlyMap<string, Sum> }): Op[] {
  const { entries, me, links, today, now = Date.now() } = o, ops: Op[] = [];
  const at = new Map(entries.map((e) => [e.id, e])), name = [...o.name].slice(0, PERSON_MAX).join("");
  const mine = new Set<string>();
  for (const link of links.list) {
    const habit = link.place === o.place ? o.habits.find((h) => h.id === link.habit && h.status !== "stopped") : undefined;
    if (!habit) continue;
    const key = memberId(link.id, links.tag, me), was = at.get(key), there = at.get(habitId(link.id));
    mine.add(key);
    const end = at.get(endId(link.id))?.value, from = isEnd(end) ? end.from : undefined, before = was?.by === me && isMember(was.value) ? was.value.sum : undefined;
    const sum = [o.counts?.get(link.id), before].find((s) => s && s.from === from);
    const shared = sharedOf(habit), sets = link.made && (!there || there.by === me);
    // They start on the day the habit of who shared it does. Once that has come it stays: nothing before it is anybody's to see.
    const day = at.get(startId(link.id)), read = isStart(day?.value) && day.by === there?.by ? day.value.from : undefined;
    const start = sets && habit.from > dateText(today) ? habit.from : sets && read && read > dateText(today) ? undefined : read;
    if (start !== read) ops.push(start ? { op: "set", id: startId(link.id), value: { from: start } } : { op: "del", id: startId(link.id) });
    const since = sinceOf(link, start);
    const next: Member = { name, since, done: habit.recent.filter((d) => d.state === "done" && d.date >= since).map((d) => d.date), ...(sum ? { sum: { from: sum.from, days: sum.days } } : {}) };
    if (!was || was.by !== me || !isMember(was.value) || !same([was.value.name, was.value.since, was.value.done, was.value.sum?.from, was.value.sum?.days], [next.name, next.since, next.done, next.sum?.from, next.sum?.days])) ops.push({ op: "set", id: key, value: next });
    if (!there || !isHabit(there.value) || (link.made && there.by === me && !same(orderedHabit(habitIn(there.value)), orderedHabit(shared)))) ops.push({ op: "set", id: habitId(link.id), value: habitOut(shared) });
  }
  // From what everybody sees, so only once the person's own days there are right.
  if (!ops.length) for (const g of groups(entries, me)) {
    const next = mine.has(memberId(g.id, links.tag, me)) && g.people.length > 1 ? runNext(g.habit, didIt(g), g.run, today) : undefined;
    if (next !== undefined) ops.push(next ? { op: "set", id: rowId(g.id), value: { from: dateText(next.from), to: dateText(next.to) } } : { op: "del", id: rowId(g.id) });
  }
  const left = new Set<string>();
  for (const e of entries) {
    if (e.by === me && e.id.startsWith("m:") && links.tag && e.id === memberId(about(e.id), links.tag, me) && !mine.has(e.id)) { ops.push({ op: "del", id: e.id }); left.add(about(e.id)); }
  }
  const gone = new Set(ops.flatMap((op) => (op.op === "del" ? [op.id] : [])));
  const kept = (id: string, by?: string) => [...mine].some((k) => about(k) === id) || entries.some((e) => e.id.startsWith(`m:${id}:`) && !gone.has(e.id) && (by === undefined || e.by === by));
  for (const id of left) if (!kept(id)) for (const key of [habitId(id), goalId(id), endId(id), startId(id), rowId(id)]) if (at.has(key)) ops.push({ op: "del", id: key });
  // Being away counts for the week it was in. After that, or when nothing is kept here any more, nobody needs to know.
  const away = at.get(awayId(me));
  if (away?.by === me && (!isAway(away.value) || (parseDate(away.value.back) ?? 0) <= mondayOf(today) || (!mine.size && !entries.some((e) => e.by === me && e.id.startsWith("m:") && !gone.has(e.id))))) ops.push({ op: "del", id: away.id });
  // In for a time that was called off, or is another one now.
  const answersNothing = (e: RoomEntry) => { const to = at.get(e.id.replace(/^i:/, "t:").slice(0, -(me.length + 1)))?.value; return e.id.startsWith("i:") && !(isSuggested(to) && isIn(e.value) && to.at === e.value.at); };
  for (const e of entries) {
    if (!/^[cnti]:/.test(e.id)) continue;
    const id = about(e.id);
    const old = e.by === me && (/^[ti]:/.test(e.id) ? !(isSuggested(e.value) || isIn(e.value)) || e.value.at + MEET_KEPT_MS < now || answersNothing(e) : !(isCheer(e.value) || isWords(e.value)) || (parseDate(e.value.day) ?? 0) < today - 2);
    // A cheer, a line about a day or a time to do it together goes with its habit, and a person's own when they leave it.
    if (old || (left.has(id) && (!kept(id) || (e.by === me && !kept(id, me))))) ops.push({ op: "del", id: e.id });
  }
  return ops;
}

/** From when others see the days of a habit: never before the person joined, nor before they all start. */
export const sinceOf = (link: Pick<Link, "since">, start: string | undefined): string => (start && start > link.since ? start : link.since);

/** The days of one habit that count towards a last day: done, from the day it was agreed or the person joined, up to that last day. */
export function countFor(end: { from: number; until: number }, since: string, days: readonly { date: string; state: string }[]): Sum {
  const from = dateText(end.from), first = since > from ? since : from, last = dateText(end.until);
  return { from, days: days.filter((d) => d.state === "done" && d.date >= first && d.date <= last).length };
}

/** The habit of the person's own that goes by the name of a shared one, for keeping that instead of adding it twice. */
export const sameName = <T extends { name: string }>(list: readonly T[], name: string): T | undefined => list.find((h) => h.name.toLowerCase() === name.toLowerCase());
