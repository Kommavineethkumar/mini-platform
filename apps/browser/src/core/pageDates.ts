// "Add dates from this page": what the page script answered (core/pageDatesScript.ts), checked and put in the one shape Schedule takes
// (`pick.dates`, docs/CONTRACT.md § 3.8). Pure. Everything in the answer is page data: each value is checked for its kind, cut to a
// size, and only ever shown as text.
//
// The page's own event data comes first: schema.org (JSON-LD and microdata), h-event and "add to calendar" links say the day, the
// hour and often the time zone exactly. The lines that name a day go along as they stand; Schedule reads them with the same reader as
// a typed event, and leaves out the ones the event data says already.
import { cellText } from "./pageTables";
import { isWebUrl } from "./url";

/** What is read at most. `json` and `lines` keep the script's answer under the 1 MiB an engine sends back. */
export const DATE_LIMITS = { events: 60, lines: 80, links: 20, line: 300, name: 120, title: 200, place: 200, json: 300_000, jsonOne: 200_000, elements: 60_000, ms: 4000 } as const;

export interface PageRepeat { unit: "day" | "week" | "month" | "year"; every: number; /** The last day it may be on, `YYYY-MM-DD`. */ until?: string; count?: number }
export interface PageEvent {
  title: string;
  /** `YYYY-MM-DD`, or `YYYY-MM-DDTHH:MM` with `Z` or `+HH:MM` after it when the page says so. */
  start: string;
  /** The same; of whole days the last one. */
  end?: string;
  /** The time zone the page names for a time without an offset ("Europe/Lisbon"). */
  zone?: string;
  place?: string;
  /** The event's own page, when it is another one. */
  url?: string;
  /** The page says it is not on at this time. */
  off?: "cancelled" | "postponed";
  repeat?: PageRepeat;
}
/** A line of the page that names a day, and the heading or name it stands under. */
export interface PageLine { text: string; under?: string }
export interface PageDates {
  url: string; events: PageEvent[]; lines: PageLine[];
  /** The page's language, and the day it was written: what "next Friday" on it counts from. */
  lang?: string; written?: string;
  /** Some of the page was too much to read. */
  cut: boolean;
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…" };
/** Titles in JSON-LD often carry the entities or tags of the page they were made from. */
const unmarked = (s: string): string => s.replace(/<[^<>]{0,200}>/g, " ")
  .replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|([a-z]{2,8}));/gi, (all, dec?: string, hex?: string, name?: string) => {
    const code = dec ? Number(dec) : hex ? Number.parseInt(hex, 16) : 0;
    return name ? ENTITY[name.toLowerCase()] ?? all : code > 31 && code < 0x110000 && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : " ";
  });
const line = (v: unknown, max: number): string => {
  const s = typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
  return cellText(unmarked(s.slice(0, max * 8)).replace(/\s+/g, " "), max * 8).slice(0, max).trim();
};

// ------------------------------------------------------------------ days and times as a page writes them

const two = (n: number): string => String(n).padStart(2, "0");
const realDay = (y: number, m: number, d: number): boolean => { const at = new Date(Date.UTC(y, m - 1, d)); return y >= 1970 && y < 2200 && at.getUTCMonth() === m - 1 && at.getUTCDate() === d; };
const MOMENT = /^(\d{4})-?(\d{2})-?(\d{2})(?:(?:T|\s+)(\d{1,2}):?(\d{2})(?::?\d{2}(?:[.,]\d+)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;

/** One moment in the shape Schedule takes, or null for words or a day that is none. */
export function pageMoment(v: unknown): string | null {
  const m = MOMENT.exec(typeof v === "string" ? v.trim() : "");
  if (!m || !realDay(Number(m[1]), Number(m[2]), Number(m[3]))) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  if (m[4] === undefined) return day;
  const h = Number(m[4]), min = Number(m[5]);
  if (h > 23 || min > 59) return null;
  const zone = !m[6] ? "" : /z/i.test(m[6]) ? "Z" : `${m[6].slice(0, 3)}:${m[6].replace(/\D/g, "").slice(2) || "00"}`;
  return `${day}T${two(h)}:${two(min)}${zone}`;
}
const dayOf = (moment: string): string => moment.slice(0, 10);
const clockOf = (moment: string): string => moment.slice(11, 16);

/** Midnight on the dot, to midnight or to the last minute, is how a day is written by a page that has no hour for it. */
function wholeDays(start: string, end: string | null): { start: string; end: string | null } {
  const midnight = clockOf(start) === "00:00" && (!end || ["", "00:00", "23:59"].includes(clockOf(end)));
  if (midnight || !clockOf(start)) return { start: dayOf(start), end: end && dayOf(end) > dayOf(start) ? dayOf(end) : null };
  // A time that ends on a day: the hour of the end is not known.
  return { start, end: end && clockOf(end) ? end : null };
}
const shifted = (day: string, by: number): string => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + by)).toISOString().slice(0, 10);
const ZONE = /^[A-Za-z]{2,20}(?:\/[A-Za-z0-9_+-]{1,30}){1,2}$/;
const zoneOf = (v: unknown): string | undefined => (typeof v === "string" && (ZONE.test(v.trim()) || v.trim() === "UTC") ? v.trim() : undefined);

// ------------------------------------------------------------------ what the page says for machines

const typesOf = (r: Rec): string[] => list(r["@type"]).flatMap((t) => (typeof t === "string" ? [t.replace(/^.*[/:]/, "")] : []));
function placeOf(v: unknown): string {
  const one = list(v).find((x) => !(rec(x) && typesOf(rec(x) as Rec).includes("VirtualLocation"))) ?? list(v)[0];
  const r = rec(one);
  if (!r) { const s = line(one, DATE_LIMITS.place); return /^https?:/i.test(s) ? "" : s; }
  if (typesOf(r).includes("VirtualLocation")) return "Online";
  const a = rec(r.address), town = a ? line(a.addressLocality, 80) : "", street = a ? line(a.streetAddress, 120) : line(r.address, 160);
  const parts = [line(r.name, 120), street, town].filter(Boolean);
  return parts.filter((p, i) => !parts.some((q, j) => j !== i && (q.length > p.length || (q.length === p.length && j < i)) && q.includes(p))).join(", ").slice(0, DATE_LIMITS.place);
}
const STATE: [RegExp, NonNullable<PageEvent["off"]>][] = [[/EventCancell?ed/i, "cancelled"], [/EventPostponed/i, "postponed"]];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const UNIT = { D: "day", W: "week", M: "month", Y: "year" } as const;

interface Draft { title: string; start: unknown; end?: unknown; place?: string; url?: unknown; state?: unknown; zone?: string; repeat?: PageRepeat }
interface Out { events: PageEvent[]; lines: PageLine[]; page: string }

function push(out: Out, d: Draft): void {
  const title = line(d.title, DATE_LIMITS.title), start = pageMoment(d.start);
  if (!start) {
    // "12 March 2027, 7 pm" where a date belongs: words, read as the page's lines are.
    const words = line(d.start, 120);
    if (title && /\d/.test(words) && out.lines.length < DATE_LIMITS.lines) out.lines.push({ text: words, under: title.slice(0, DATE_LIMITS.name) });
    return;
  }
  if (!title || out.events.length >= DATE_LIMITS.events) return;
  const when = wholeDays(start, pageMoment(d.end)), at = typeof d.url === "string" && isWebUrl(d.url) && d.url.length <= 1000 ? d.url : "";
  const off = STATE.find(([re]) => typeof d.state === "string" && re.test(d.state))?.[1];
  const zone = d.zone && clockOf(when.start) && when.start.length === 16 ? d.zone : undefined;
  out.events.push({
    title, start: when.start, ...(when.end ? { end: when.end } : {}), ...(zone ? { zone } : {}), ...(d.place ? { place: d.place } : {}),
    ...(at && at.replace(/[#?].*$/, "") !== out.page.replace(/[#?].*$/, "") ? { url: at } : {}), ...(off ? { off } : {}), ...(d.repeat ? { repeat: d.repeat } : {}),
  });
}

/** schema.org `Schedule`: a class every Tuesday and Thursday is one repeating event for each of the days. */
function scheduled(out: Out, base: Omit<Draft, "start" | "end">, v: unknown): boolean {
  const s = rec(v), from = pageMoment(s?.startDate), every = /^P(\d{1,2})([DWMY])$/i.exec(String(s?.repeatFrequency ?? ""));
  const words = /^(daily|weekly|monthly|yearly|annually)$/i.exec(String(s?.repeatFrequency ?? "").replace(/^.*\//, ""))?.[1]?.toUpperCase();
  if (!s || !from || (!every && !words)) return false;
  const unit = UNIT[(every?.[2]?.toUpperCase() ?? (words === "ANNUALLY" ? "Y" : words === "DAILY" ? "D" : words?.[0]) ?? "W") as keyof typeof UNIT] ?? "week";
  const until = pageMoment(s.endDate), clock = (x: unknown): string => /(?:^|T)(\d\d:\d\d)/.exec(typeof x === "string" ? x : "")?.[1] ?? "";
  const starts = clock(s.startTime) || clock(from), ends = clock(s.endTime), count = Number(s.repeatCount);
  const zone = zoneOf(s.scheduleTimezone) ?? base.zone;
  const repeat: PageRepeat = { unit, every: Math.max(1, Number(every?.[1] ?? 1)), ...(until ? { until: dayOf(until) } : {}), ...(Number.isInteger(count) && count > 0 && count < 1000 ? { count } : {}) };
  const named = unit === "week" ? list(s.byDay).map((d) => WEEKDAYS.indexOf(String(d).replace(/^.*[/:]/, "").toLowerCase())).filter((d) => d >= 0) : [];
  const first = dayOf(from), weekday = new Date(`${first}T00:00Z`).getUTCDay();
  // How often it happens in all is said of the days together, so with several of them it is left to the last day.
  if (named.length > 1) delete repeat.count;
  for (const day of named.length ? [...new Set(named)].slice(0, 7).map((d) => shifted(first, (d - weekday + 7) % 7)) : [first]) {
    if (repeat.until && day > repeat.until) continue;
    push(out, { ...base, ...(zone ? { zone } : {}), start: starts ? `${day}T${starts}` : day, end: starts && ends ? `${ends <= starts ? shifted(day, 1) : day}T${ends}` : undefined, repeat });
  }
  return true;
}

/** Every dated thing in one block of JSON-LD: events with their parts, and the days a product, a job or a ticket names. */
function fromJson(out: Out, v: unknown, depth = 0, within = ""): void {
  if (depth > 12) return;
  if (Array.isArray(v)) { for (const x of v.slice(0, 400)) fromJson(out, x, depth + 1, within); return; }
  const r = rec(v);
  if (!r) return;
  const types = typesOf(r), title = line(r.name, DATE_LIMITS.title) || line(r.headline, DATE_LIMITS.title) || line(r.title, DATE_LIMITS.title) || within;
  const event = types.some((t) => /Event$|^(?:Festival|Hackathon|CourseInstance|EventSeries)$/.test(t));
  if (event) {
    const base = { title, place: placeOf(r.location), url: r.url, state: list(r.eventStatus).map((s) => (typeof s === "string" ? s : String(rec(s)?.["@id"] ?? ""))).join(" "), zone: undefined };
    const parts = list(r.eventSchedule ?? r.courseSchedule).slice(0, 10);
    const some = parts.map((p) => scheduled(out, { ...base, zone: undefined }, p)).some(Boolean);
    if (!some && r.startDate !== undefined) push(out, { ...base, start: r.startDate, end: r.endDate });
    // "Tickets on sale from": worth knowing only while it is ahead, which Schedule sees to.
    if (title) for (const o of list(r.offers).slice(0, 10)) { const from = pageMoment(rec(o)?.validFrom); if (from && !out.events.some((e) => e.title === `Tickets on sale: ${title}` && dayOf(e.start) === dayOf(from))) push(out, { title: `Tickets on sale: ${title}`, start: from, url: rec(o)?.url }); }
  }
  if (title && types.includes("JobPosting") && r.validThrough !== undefined) push(out, { title: `Apply by: ${title}`, start: dayOf(pageMoment(r.validThrough) ?? "") || r.validThrough, url: r.url });
  if (title && r.releaseDate !== undefined && pageMoment(r.releaseDate)) push(out, { title: `Out: ${title}`, start: r.releaseDate, url: r.url });
  for (const [key, x] of Object.entries(r)) if (x && typeof x === "object" && !["location", "address", "offers", "eventSchedule", "courseSchedule", "organizer", "performer", "publisher", "author", "image"].includes(key)) fromJson(out, x, depth + 1, event ? title : within);
}

/** A button that adds the event to Google Calendar or Outlook holds the whole of it in its address. */
function fromLink(out: Out, href: unknown): void {
  let q: URLSearchParams, google: boolean;
  try {
    const u = new URL(String(href));
    google = /(?:^|\.)google\.com$/.test(u.hostname);
    if (!google && !/(?:^|\.)outlook\.(?:live|office)\.com$/.test(u.hostname)) return;
    q = u.searchParams;
  } catch { return; }
  const [start, end] = google ? (q.get("dates") ?? "").split("/") : [q.get("startdt"), q.get("enddt")];
  const title = q.get(google ? "text" : "subject") ?? "", from = pageMoment(start), to = pageMoment(end);
  if (!from) return;
  // A calendar's own whole days end on the day after the last.
  const last = to && !clockOf(from) && !clockOf(to) && to > from ? shifted(to, -1) : to;
  const zone = zoneOf(q.get("ctz"));
  push(out, { title, start: from, end: last, place: line(q.get("location") ?? "", DATE_LIMITS.place), ...(zone ? { zone } : {}) });
}

const sameName = (a: string, b: string): boolean => { const [x, y] = [a, b].map((s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()) as [string, string]; return x === y || (Math.min(x.length, y.length) > 3 && (x.includes(y) || y.includes(x))); };
/** The instant of a moment with an offset, else null: a page may say one event with an offset here and without one there. */
const instant = (s: string): number | null => (s.length > 16 ? Date.parse(s) : null);
function same(a: PageEvent, b: PageEvent): boolean {
  if (!sameName(a.title, b.title) || JSON.stringify(a.repeat) !== JSON.stringify(b.repeat)) return false;
  const [x, y] = [instant(a.start), instant(b.start)];
  if (x !== null && y !== null) return x === y;
  return a.start.slice(0, 16) === b.start.slice(0, 16) || (dayOf(a.start) === dayOf(b.start) && (!clockOf(a.start) || !clockOf(b.start)));
}
/** How much one telling of an event says, for keeping the fuller of two. */
const worth = (e: PageEvent): number => (clockOf(e.start) ? 4 : 0) + (e.start.length > 16 || e.zone ? 4 : 0) + (e.end ? 2 : 0) + (e.off ? 2 : 0) + (e.place ? 1 : 0);

/** What the script answered as events and lines, or null when it is no answer. */
export function readPageDates(raw: unknown): PageDates | null {
  const r = rec(raw);
  if (!r || r.failed === true || typeof r.url !== "string") return null;
  const out: Out = { events: [], lines: [], page: r.url };
  for (const text of list(r.ld).slice(0, 40)) {
    if (typeof text !== "string" || text.length > DATE_LIMITS.jsonOne) continue;
    let v: unknown;
    // Some pages wrap it in a comment or leave a line break inside a text.
    try { v = JSON.parse(text); } catch { try { v = JSON.parse(text.replace(/^\s*(?:<!--|\/\*.*?\*\/|<!\[CDATA\[)|(?:-->|\]\]>)\s*$/g, "").replace(/[\r\n\t]+/g, " ")); } catch { continue; } }
    fromJson(out, v);
  }
  for (const x of list(r.items).slice(0, DATE_LIMITS.events)) { const i = rec(x); if (i) push(out, { title: line(i.name, DATE_LIMITS.title), start: i.startDate, end: i.endDate, place: line(i.location, DATE_LIMITS.place), url: i.url, state: i.eventStatus }); }
  for (const href of list(r.links).slice(0, DATE_LIMITS.links)) fromLink(out, href);
  const events: PageEvent[] = [];
  for (const e of out.events) {
    const at = events.findIndex((o) => same(o, e)), had = events[at];
    if (!had) events.push(e);
    else events[at] = worth(e) > worth(had) ? { ...had, ...e } : { ...e, ...had };
  }
  const lines = [...out.lines, ...list(r.lines).flatMap((x): PageLine[] => {
    const l = rec(x), text = line(l?.text, DATE_LIMITS.line), under = line(l?.under, DATE_LIMITS.name);
    return /\p{N}|\p{L}{3}/u.test(text) ? [{ text, ...(under && under !== text ? { under } : {}) }] : [];
  })].filter((l, i, all) => all.findIndex((o) => o.text === l.text && o.under === l.under) === i).slice(0, DATE_LIMITS.lines);
  const written = pageMoment(r.written), lang = typeof r.lang === "string" && /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8}){0,3}$/i.test(r.lang) ? r.lang.replace(/_/g, "-") : "";
  return { url: r.url, events, lines, ...(lang ? { lang } : {}), ...(written ? { written: dayOf(written) } : {}), cut: r.late === true };
}

/** Whether there is anything for Schedule to look at. */
export const hasDates = (d: PageDates): boolean => d.events.length + d.lines.length > 0;
