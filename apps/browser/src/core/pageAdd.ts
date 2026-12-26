// "Add from this page…": one row for all a page can give. Here is what counts as one thing. A page says the same thing in several
// ways: the days of a booking are also "dates", and so is the day an article was written or a bill is due. Pure; the live half is
// src/pageAdd.ts.
import { hasBooking, type PageBookings } from "./pageBooking";
import { hasDates, type PageDates } from "./pageDates";
import type { Offer } from "./pageOffers";
import { monthsOf } from "../shop/core/bill";

// ---------------------------------------------------------------- the days a line names

interface Day { y?: number; m: number; d: number }
const two = (n: number): string => String(n).padStart(2, "0");
const isoOf = (x: Day): string => `${x.y}-${two(x.m)}-${two(x.d)}`;
const real = (x: Day): boolean => x.m >= 1 && x.m <= 12 && x.d >= 1 && x.d <= 31;

const ANY = new Map<string, { names: ReadonlyMap<string, number>; any: string }>();
/** The month names of a language, and English. */
function months(lang: string): { names: ReadonlyMap<string, number>; any: string } {
  const had = ANY.get(lang);
  if (had) return had;
  const names = new Map([...monthsOf("en"), ...monthsOf(lang)]);
  const any = [...names.keys()].sort((x, y) => y.length - x.length).map((s) => s.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&")).join("|"), made = { names, any };
  ANY.set(lang, made);
  return made;
}

/** The days a line names, each with the ways to read it (3/4 is two). Null when it names none that can be read, like "next Friday". */
export function daysIn(text: string, lang = "en"): Day[][] | null {
  const { names, any } = months(lang), out: Day[][] = [], year = "(?:\\.?,?\\s*(?:de\\s+)?(20\\d\\d))?";
  let rest = text;
  const take = (re: RegExp, read: (m: RegExpExecArray) => Day[][]): void => {
    rest = rest.replace(re, (...a) => { const m = a.slice(0, -2) as unknown as RegExpExecArray; out.push(...read(m).map((ways) => ways.filter(real)).filter((ways) => ways.length)); return " ; "; });
  };
  const at = (y: string | undefined, m: number, d: string): Day => ({ ...(y ? { y: Number(y) } : {}), m, d: Number(d) });
  take(/(?<!\d)(20\d\d)\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?!\d)/g, (m) => [[at(m[1], Number(m[2]), m[3] ?? "")]]);
  take(/(?<![\d./-])(\d{1,2})([./-])(\d{1,2})\2((?:20)?\d\d)(?![\d./-])/g, (m) => {
    const y = (m[4] ?? "").length === 2 ? `20${m[4]}` : m[4], a = m[1] ?? "", b = m[3] ?? "";
    return [[at(y, Number(b), a), at(y, Number(a), b)]];
  });
  const month = (w: string | undefined): number => names.get((w ?? "").toLowerCase()) ?? 0, nth = "(?:st|nd|rd|th|er|º|ª|\\.)?";
  take(new RegExp(`(?<!\\d)(\\d{1,2})${nth}(?:\\s*[-–—&,/]\\s*(\\d{1,2})${nth})?\\s*(?:of |de |d'|d’)?\\s*(?<!\\p{L})(${any})(?![\\p{L}\\p{M}])${year}`, "giu"),
    (m) => [m[1], m[2]].flatMap((d) => (d ? [[at(m[4], month(m[3]), d)]] : [])));
  take(new RegExp(`(?<![\\p{L}\\p{M}])(${any})\\.?\\s+(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?${year}`, "giu"), (m) => [[at(m[3], month(m[1]), m[2] ?? "")]]);
  return out.length ? out : null;
}

// ---------------------------------------------------------------- what the page holds

/** Words of a booking that is the reader's own, and not of a page where one could book. */
const OWN = /\byour (?:trip|booking|reservation|stay|flight|journey|itinerary|e-?tickets?|tickets?|order)\b|\b(?:booking|reservation|confirmation|order|ticket|record) (?:ref(?:erence)?|code|number|no\b|id\b|locator|#)|\bpnr\b|\be-?tickets?\b|\bitinerary\b|\bboarding pass\b|\b(?:booking|reservation)(?: is| has been)? confirmed\b|\bcheck[- ]?in\b[\s\S]*\bcheck[- ]?out\b/i;
/** Whether the page plainly holds a booking: its data says so, or its words do. A page about one event is not one. */
export const holdsBooking = (b: PageBookings): boolean =>
  hasBooking(b) && (b.own === true || b.bookings.some((x) => x.type !== "ticket") || OWN.test(b.lines.join("\n")));

/** A page about one thing repeats its days in a few lines. More of them are a list to choose from. */
const FEW = 4;
const fold = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

export interface Held { dates?: PageDates; /** What the dates are of, in a few words: first the ones that belong to nothing else here. */ datesOf?: string; booking?: PageBookings }

/**
 * Which of the two rows, dates and a booking, stand beside what else the page offers. With nothing else, each is what it always was:
 * any day a page names can go to Schedule, and any words of a booking to Trips. Beside other things, only what is really there.
 */
export function heldOn(o: { dates: PageDates | null; booking: PageBookings | null; offers: readonly Offer[]; today: string; dayOf(ms: number): string }): Held {
  const dates = o.dates && hasDates(o.dates) ? o.dates : null, some = o.booking && hasBooking(o.booking) ? o.booking : null;
  const booking = some && (holdsBooking(some) || (!dates && !o.offers.length)) ? some : null;
  const others = o.offers.filter((x) => x.kind !== "table");
  if (!dates || (!booking && !others.length)) return { ...(dates ? { dates, datesOf: datesSaid(dates) } : {}), ...(booking ? { booking } : {}) };

  const days = new Set<string>(), titles = new Set<string>();
  const day = (v: number | string | undefined): void => { if (v !== undefined) days.add(typeof v === "number" ? o.dayOf(v) : v.slice(0, 10)); };
  for (const b of booking?.bookings ?? []) { day(b.start); day(b.end); titles.add(fold(b.title)); }
  let events = 0;
  for (const x of others) {
    if (x.kind === "event") { events++; day(x.start); day(x.end); titles.add(fold(x.title)); }
    else if (x.kind === "bill") {
      day(x.bill.next);
      // A day that can be read two ways is the bill's in either reading.
      for (const w of daysIn(x.bill.said ?? "")?.flat() ?? []) if (w.y !== undefined) day(isoOf(w));
      if (x.bill.trial && "until" in x.bill.trial) day(x.bill.trial.until);
    }
  }
  day(dates.written);
  const isKnown = (ways: readonly Day[]): boolean => ways.some((w) => [...days].some((d) => Number(d.slice(5, 7)) === w.m && Number(d.slice(8, 10)) === w.d && (w.y === undefined || Number(d.slice(0, 4)) === w.y)));
  const isPast = (ways: readonly Day[]): boolean => ways.every((w) => w.y !== undefined && isoOf(w) < o.today);
  const looseEvents = dates.events.filter((e) => !titles.has(fold(e.title)) && !days.has(e.start.slice(0, 10)) && ((e.end ?? e.start).slice(0, 10) >= o.today || !!e.repeat));
  const looseLines = dates.lines.filter((l) => { const named = daysIn(l.text, dates.lang); return !named || named.some((ways) => !isKnown(ways) && !isPast(ways)); });
  // Words alone say no day of the booking, so a few loose lines beside them are taken as its own.
  const itsOwn = !!booking && !booking.bookings.some((b) => b.start) && !looseEvents.length && looseLines.length <= FEW;
  // Of several events, Schedule takes the ones that are ticked in one go: a way the single rows do not have.
  const keep = events > 1 || (!itsOwn && looseEvents.length + looseLines.length > 0);
  const own = looseEvents.length + looseLines.length ? { ...dates, events: looseEvents, lines: looseLines } : dates;
  return { ...(keep ? { dates, datesOf: datesSaid(own) } : {}), ...(booking ? { booking } : {}) };
}

// ---------------------------------------------------------------- a row in words

const short = (s: string): string => (s.length > 60 ? `${s.slice(0, 59).trimEnd()}…` : s);
function named(all: readonly string[], most: number): string {
  const once = all.filter((s, i) => s && all.findIndex((x) => fold(x) === fold(s)) === i), more = once.length - most;
  return once.slice(0, most).map(short).join(", ") + (more > 0 ? ` and ${more} more` : "");
}
function datesSaid(d: PageDates): string {
  return named([...d.events.map((e) => e.title), ...d.lines.map((l) => l.under || l.text)], 2);
}
export const bookingSaid = (b: PageBookings): string => named(b.bookings.map((x) => x.title), 2);
