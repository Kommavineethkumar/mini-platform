// "A few pages ready": from Read later, a few pages chosen at the time the person set, with their words on this device by then. The pure
// part: what is kept, which pages are chosen and why, and every change to it. The worker's run is ../laterReadyRun.ts, the view's side
// ../laterReady.ts, the list ui/LaterReady.tsx; why it is as it is, docs/design/reading-ready.md.
//
// The pile below it is never held against anyone. Nothing here counts what is unread, and nothing is ever late: a page that was offered
// and left goes back to the list without a mark and rests before it is offered again. A list nobody opened is replaced by the next one,
// and after three of those Mini still makes the list but loads nothing and says nothing.
import { dayOf, momentOf, nextRepeat, readRepeat, repeatSaid, type SnoozeRepeat } from "@mini/types/snoozeRepeat";
import { LATER_END } from "./laterCopy";
import { cleanMinutes, isWaiting, savedWords, type LaterItem, type LaterList } from "./readLater";
import { hostOf } from "./url";

/** `started`: they began to read it. `new`: saved in the last days. `short`: a few minutes. `earlier`: from further down the list. */
export type Why = "started" | "new" | "short" | "earlier";
export interface ReadyPick { id: string; why: Why; /** What it is about, a line of the page itself. */ about?: string }
/** The pages that are ready now. */
export interface ReadyPack {
  at: number;
  picks: ReadyPick[];
  /** The person has had the list in front of them. */
  seen?: true;
  /** A notice is still to be sent: it waits for the end of quiet hours, and is let go once they looked. */
  tell?: true;
}
/** Why a page could not be got ready. `gone`: its site has no such page any more. */
export type Cannot = "gone" | "closed" | "failed";
export interface LaterReady {
  v: 1;
  when: SnoozeRepeat;
  /** The day of the next time. */
  day: string;
  count: number;
  /** Send a notice when the pages are ready. */
  tell: boolean;
  /** The person's yes: their AI service may read a page's sentences to pick the one that says what it is about. */
  model?: true;
  pack?: ReadyPack;
  /** Pages that are not offered before then. */
  rest: Record<string, number>;
  /** Pages without words that could not be read, and until when Mini does not try again. */
  cannot: Record<string, { why: Cannot; until: number }>;
  /** Lists in a row that nobody opened. */
  unopened: number;
}

export const COUNTS = [2, 3, 5] as const;
export const COUNT = 3;
const MIN = 60_000, DAY = 24 * 60 * MIN;
/** Words start to be fetched this long before the time: a page may take half a minute, and other background pages go first. */
export const READY_LEAD_MS = 12 * MIN;
/** A time that passed while the computer slept, or had no network, still counts later that day or this long after. */
export const READY_LATE_MS = 3 * 60 * MIN;
/** Nothing could be loaded: asked again this much later, while the time still counts. */
export const READY_AGAIN_MS = 15 * MIN;
/** After this many lists in a row that nobody opened, nothing is loaded and nothing is said. */
export const QUIET_AFTER = 3;
/** A page that was offered and left rests this long. One the person passed over rests longer. */
export const OFFERED_REST_MS = 3 * DAY, PASSED_REST_MS = 14 * DAY;
/** A page this short is a short one, and one longer than the other is a long one: at most one of those is in a list. */
const SHORT = 5, LONG = 20;
const NEW_MS = 7 * DAY;
const KEPT_MAX = 600;

// ---------------------------------------------------------------- as it is kept

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const WHYS: ReadonlySet<unknown> = new Set<Why>(["started", "new", "short", "earlier"]);
const countOf = (v: unknown): number => (num(v) && v >= 1 && v <= 5 ? Math.round(v) : COUNT);

function readPack(v: unknown): ReadyPack | undefined {
  if (!isObj(v) || !num(v.at) || !Array.isArray(v.picks)) return undefined;
  const seen = new Set<string>();
  const picks = v.picks.flatMap((p): ReadyPick[] => {
    if (!isObj(p) || typeof p.id !== "string" || !p.id || seen.has(p.id) || !WHYS.has(p.why)) return [];
    seen.add(p.id);
    return [{ id: p.id, why: p.why as Why, ...(typeof p.about === "string" && p.about ? { about: p.about.slice(0, 400) } : {}) }];
  }).slice(0, 5);
  return { at: v.at, picks, ...(v.seen === true ? { seen: true as const } : {}), ...(v.tell === true ? { tell: true as const } : {}) };
}

/** What was kept, checked. Null when it is off, or not something this Mini knows. */
export function readReady(raw: unknown): LaterReady | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const when = readRepeat(raw.when);
  if (!when || typeof raw.day !== "string" || momentOf(raw.day, "12:00") === null) return null;
  const pack = readPack(raw.pack);
  return {
    v: 1, when, day: raw.day, count: countOf(raw.count), tell: raw.tell !== false, ...(raw.model === true ? { model: true as const } : {}), ...(pack ? { pack } : {}),
    rest: Object.fromEntries(Object.entries(isObj(raw.rest) ? raw.rest : {}).filter((e): e is [string, number] => num(e[1])).slice(-KEPT_MAX)),
    cannot: Object.fromEntries(Object.entries(isObj(raw.cannot) ? raw.cannot : {}).flatMap(([id, c]) => (isObj(c) && (c.why === "gone" || c.why === "closed" || c.why === "failed") && num(c.until) ? [[id, { why: c.why, until: c.until }] as const] : [])).slice(-KEPT_MAX)),
    unopened: num(raw.unopened) && raw.unopened > 0 ? Math.floor(raw.unopened) : 0,
  };
}

export interface ReadyChoice { when: SnoozeRepeat; day: string; count: number; tell: boolean; model: boolean }
/** The person's choice, on top of what there was: the pages that are ready now stay. */
export function withChoice(was: LaterReady | null, c: ReadyChoice): LaterReady {
  const { model: _, ...rest } = was ?? { v: 1 as const, rest: {}, cannot: {}, unopened: 0, model: undefined };
  return { ...rest, when: c.when, day: c.day, count: countOf(c.count), tell: c.tell, ...(c.model ? { model: true as const } : {}) };
}

/** Rests that are over, and what is kept for rows that are gone, are let go. */
export function tidyReady(s: LaterReady, list: LaterList, now: number): LaterReady {
  const here = new Set(list.items.map((x) => x.id));
  return {
    ...s,
    rest: Object.fromEntries(Object.entries(s.rest).filter(([id, until]) => here.has(id) && until > now)),
    cannot: Object.fromEntries(Object.entries(s.cannot).filter(([id, c]) => here.has(id) && c.until > now)),
  };
}

// ---------------------------------------------------------------- when

/** The next time, by the clock where the person is now. */
export const readyAt = (s: Pick<LaterReady, "day" | "when">): number => momentOf(s.day, s.when.at) ?? nextRepeat(s.when, 0);
const nextDay = (s: LaterReady, after: number): LaterReady => ({ ...s, day: dayOf(nextRepeat(s.when, after)) });
/** Leave this time out. */
export const passTime = (s: LaterReady, now: number): LaterReady => nextDay(s, Math.max(now, readyAt(s)));

/**
 * What the clock says. `wait`: nothing before `at`. `load`: soon, so words may be fetched. `due`: now. `missed`: that time is over; the
 * next one stands.
 */
export function clockSays(s: LaterReady, now: number): { is: "wait"; at: number } | { is: "load" | "due" | "missed" } {
  let at = readyAt(s);
  if (at - now > READY_LEAD_MS) return { is: "wait", at: at - READY_LEAD_MS };
  if (at > now) return { is: "load" };
  // However many were missed, only the last one can still count.
  for (let next = nextRepeat(s.when, Math.max(at, now - 27 * 60 * MIN)); next <= now; next = nextRepeat(s.when, next)) at = next;
  return { is: dayOf(at) === dayOf(now) || now - at <= READY_LATE_MS ? "due" : "missed" };
}
/** Whether another try is still worth it, when nothing could be made ready. */
export const mayTryAgain = (s: LaterReady, now: number): boolean => now - readyAt(s) < READY_LATE_MS && now + READY_AGAIN_MS < nextRepeat(s.when, now);

// ---------------------------------------------------------------- which pages

const started = (x: LaterItem): boolean => !!x.place && x.place.done > 0.02 && x.place.done < LATER_END;
/** The pages that may be offered now. `words`: only those whose words are on this device. */
export function mayOffer(list: LaterList, s: LaterReady, now: number, o: { words?: boolean; not?: ReadonlySet<string> } = {}): LaterItem[] {
  return list.items.filter((x) => isWaiting(x) && !o.not?.has(x.id) && (s.rest[x.id] ?? 0) <= now && (x.copyAt ? true : !o.words && (s.cannot[x.id]?.until ?? 0) <= now));
}

/** A number that is the same all day and another one tomorrow, so that the older part of a long list takes turns. */
const turn = (day: string): number => { let n = 0; for (const c of day) n = (n * 31 + c.charCodeAt(0)) >>> 0; return n; };

/**
 * Choose `n` pages, each for a reason of its own that can be told: one they began, one saved lately, then a short one and one from
 * further down, by turns. No two of one site while others are there, and one long page at most. The same day and list give the same pages.
 */
export function choosePages(items: readonly LaterItem[], n: number, now: number, beside: readonly LaterItem[] = []): ReadyPick[] {
  const byNew = [...items].sort((a, b) => b.addedAt - a.addedAt || a.id.localeCompare(b.id)), day = turn(dayOf(now));
  const out: ReadyPick[] = [], taken: LaterItem[] = [...beside];
  const free = (x: LaterItem, strict: boolean): boolean => !taken.includes(x) && !out.some((p) => p.id === x.id)
    && (!strict || (!taken.some((t) => hostOf(t.url) === hostOf(x.url)) && !((x.minutes ?? 0) > LONG && taken.some((t) => (t.minutes ?? 0) > LONG))));
  const take = (why: Why, from: readonly LaterItem[], strict: boolean): boolean => {
    const x = out.length < n ? from.find((i) => free(i, strict)) : undefined;
    if (!x) return false;
    out.push({ id: x.id, why });
    taken.push(x);
    return true;
  };
  const isNew = (x: LaterItem) => now - x.addedAt < NEW_MS;
  const begun = byNew.filter(started), lately = byNew.filter(isNew), short = byNew.filter((x) => x.minutes !== undefined && x.minutes <= SHORT);
  // The older ones from another place each day, so the bottom of a long list comes up as often as its middle.
  const old = byNew.filter((x) => !isNew(x)), at = old.length ? day % old.length : 0, earlier = [...old.slice(at), ...old.slice(0, at)];
  const last: [Why, readonly LaterItem[]][] = [["short", short], ["earlier", earlier]];
  if (day % 2) last.reverse();
  for (const strict of [true, false]) {
    if (!beside.length || beside.every((x) => !started(x))) { if (!out.some((p) => p.why === "started")) take("started", begun, strict); }
    for (let more = true; more && out.length < n;) {
      more = false;
      for (const [why, from] of [["new", lately] as const, ...last]) if (take(why, from, strict)) more = true;
    }
  }
  const order: Record<Why, number> = { started: 0, new: 1, short: 2, earlier: 3 };
  return out.sort((a, b) => order[a.why] - order[b.why]);
}

// ---------------------------------------------------------------- the list that is ready

const rested = (rest: LaterReady["rest"], ids: readonly string[], until: number): LaterReady["rest"] => ({ ...rest, ...Object.fromEntries(ids.map((id) => [id, until])) });

/** These pages are ready. `byPerson`: they asked for them now, so the next time stands and nothing is sent. */
export function putPack(s: LaterReady, picks: readonly ReadyPick[], now: number, byPerson: boolean): LaterReady {
  const next = byPerson ? s : nextDay(s, now);
  const unopened = byPerson ? 0 : s.pack && !s.pack.seen ? s.unopened + 1 : 0;
  const { pack: _, ...rest } = next;
  // Nothing to offer is nothing to show and nothing to say. The pages of last time stay for whoever still wants them.
  if (!picks.length) return next;
  return {
    ...rest, unopened, rest: rested(s.rest, picks.map((p) => p.id), now + OFFERED_REST_MS),
    pack: { at: now, picks: [...picks], ...(byPerson ? { seen: true as const } : s.tell && unopened < QUIET_AFTER ? { tell: true as const } : {}) },
  };
}
export const isQuiet = (s: LaterReady): boolean => (s.pack && !s.pack.seen ? s.unopened + 1 : 0) >= QUIET_AFTER;

/** The person has the list in front of them: no notice is needed any more. */
export function seePack(s: LaterReady): LaterReady {
  if (!s.pack || (s.pack.seen && !s.pack.tell && !s.unopened)) return s;
  const { tell: _, ...pack } = s.pack;
  return { ...s, unopened: 0, pack: { ...pack, seen: true } };
}
export function toldPack(s: LaterReady): LaterReady {
  if (!s.pack?.tell) return s;
  const { tell: _, ...pack } = s.pack;
  return { ...s, pack };
}
/** "Not today": the page leaves this list and rests. It stays on Read later. */
export function skipPick(s: LaterReady, id: string, now: number): LaterReady {
  return s.pack?.picks.some((p) => p.id === id) ? { ...s, rest: rested(s.rest, [id], now + PASSED_REST_MS), pack: { ...s.pack, picks: s.pack.picks.filter((p) => p.id !== id) } } : s;
}
/** Another page in the place of `id`. */
export function swapPick(s: LaterReady, id: string, to: ReadyPick, now: number): LaterReady {
  if (!s.pack?.picks.some((p) => p.id === id) || s.pack.picks.some((p) => p.id === to.id)) return s;
  return { ...s, rest: rested(rested(s.rest, [id], now + PASSED_REST_MS), [to.id], now + OFFERED_REST_MS), pack: { ...s.pack, picks: s.pack.picks.map((p) => (p.id === id ? to : p)) } };
}
/** Undo of a skip or a swap: the list as it was, unless a new one came meanwhile. */
export function undoPick(s: LaterReady, before: LaterReady): LaterReady {
  if (!s.pack || !before.pack || s.pack.at !== before.pack.at) return s;
  const back = before.pack.picks.filter((p) => !s.pack?.picks.some((q) => q.id === p.id)).map((p) => p.id), gone = s.pack.picks.filter((p) => !before.pack?.picks.some((q) => q.id === p.id)).map((p) => p.id);
  const rest = { ...s.rest };
  for (const id of gone) delete rest[id];
  for (const id of back) { const was = before.rest[id]; if (was === undefined) delete rest[id]; else rest[id] = was; }
  return { ...s, rest, pack: { ...s.pack, picks: before.pack.picks } };
}

/** The rows of the list that are still to read, in its order. One that was read, or taken off Read later, is simply not there. */
export const packRows = (s: LaterReady | null | undefined, list: LaterList): { pick: ReadyPick; item: LaterItem }[] =>
  (s?.pack?.picks ?? []).flatMap((pick) => { const item = list.items.find((x) => x.id === pick.id); return item && isWaiting(item) ? [{ pick, item }] : []; });

// ---------------------------------------------------------------- in words

const month = (at: number, now: number): string => new Date(at).toLocaleDateString([], { month: "long", ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
/** Why this page is on the list. No count of days for an old one: it says where the page is from, not how long it has waited. */
export function whyWords(why: Why, x: Pick<LaterItem, "addedAt">, now: number): string {
  if (why === "started") return "You started this one";
  if (why === "short") return "A short one";
  if (why === "new") { const saved = savedWords(x.addedAt, now); return `You saved it ${/^(Today|Yesterday)$/.test(saved) ? saved.toLowerCase() : saved}`; }
  const same = month(x.addedAt, now) === month(now, now);
  return same ? "From earlier this month" : `From your list in ${month(x.addedAt, now)}`;
}

/** About how long the pages take together: the minutes left of one that was begun. Undefined while one of them is not known. */
export function minutesOf(items: readonly Pick<LaterItem, "minutes" | "place">[]): number | undefined {
  let sum = 0;
  for (const x of items) { if (!x.minutes) return undefined; sum += Math.max(1, x.minutes * (1 - (x.place?.done ?? 0))); }
  return cleanMinutes(sum);
}
const lasts = (m: number): string => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`);
/** "3 pages, about 14 min". */
export function packWords(items: readonly Pick<LaterItem, "minutes" | "place">[]): string {
  const m = items.length ? minutesOf(items) : undefined;
  return `${items.length} ${items.length === 1 ? "page" : "pages"}${m ? `, about ${lasts(m)}` : ""}`;
}
export const readySaid = (s: Pick<LaterReady, "when">): string => repeatSaid(s.when);
