// Holds one step to the person's rules (person-rules.ts): reads what a call books, sends, pays for, deletes, installs, changes or
// opens, when, for whom and where, and says whether a rule stops it or wants the person's yes. Pure.
//
// A rule can only tighten: the answer is nothing, "ask" or "stop". What a rule names and the call does not say in a way code can
// read (a time in words, an id in place of a name) is never waved through: the person is asked. What a script, a recipe or a
// click on a website goes on to do is not in the call, so it is not seen here; the agent has read the rule, and the sheet says so.
import { classifyActionRisk } from "./permissions";
import { commandsOf, deletes, installs, sends } from "./ready-hooks";
import type { PersonRule, RuleCheck, RuleKind, RuleOutcome, RuleWhen } from "./person-rules";
import type { ActionInfo, RiskClass } from "./types";

export interface RuledCall { action: string; input: unknown; risk?: RiskClass; info?: Partial<Pick<ActionInfo, "appId" | "appName" | "sideEffect">>; /** The site a browser step is on. */ host?: string }
export interface RuleClock { now: number; tzOffsetMinutes?: number }
export interface RuleHit { rule: PersonRule; then: "stop" | "ask"; reason: string }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const DAY = 1440;

// ---------------------------------------------------------------- the time on the person's clock

/** A moment as minutes of the person's own clock since 1970, so that a day and an hour can be read off it. */
const atHome = (clock: RuleClock) => clock.tzOffsetMinutes === undefined || clock.tzOffsetMinutes === -new Date(clock.now).getTimezoneOffset();
function localMinutes(ms: number, clock: RuleClock): number {
  // Where this runs on the person's own time zone, its rules for summer time hold for a date months away too.
  const offset = atHome(clock) || clock.tzOffsetMinutes === undefined ? -new Date(ms).getTimezoneOffset() : clock.tzOffsetMinutes;
  return Math.floor(ms / 60_000) + offset;
}
const dayOf = (m: number) => (((Math.floor(m / DAY) + 4) % 7) + 7) % 7; // 1 January 1970 was a Thursday
const minuteOf = (m: number) => ((m % DAY) + DAY) % DAY;

/** What a value says about a time: a whole moment, a day, an hour of the day, or something nobody but a person can read. */
type Said = { at: number; loose?: true } | { date: number } | { time: number } | "unclear" | undefined;

/** A moment on the person's clock. Where only today's distance from UTC is known, a date weeks away may be an hour off. */
const moment = (ms: number, clock: RuleClock): { at: number; loose?: true } => ({ at: localMinutes(ms, clock), ...(atHome(clock) || Math.abs(ms - clock.now) < 7 * 864e5 ? {} : { loose: true as const }) });

function readTime(v: unknown, clock: RuleClock): Said {
  if (v === undefined || v === null || v === "" || typeof v === "boolean") return undefined;
  if (typeof v === "number") return !Number.isFinite(v) ? "unclear" : v > 1e11 ? moment(v, clock) : v > 1e9 ? moment(v * 1000, clock) : "unclear";
  if (isRecord(v)) {
    const zone = v.timeZone ?? v.timezone;
    const got = readTime(v.dateTime ?? v.datetime ?? v.date ?? v.at ?? v.value, clock);
    return zoned(got, typeof zone === "string" ? zone : undefined, v.dateTime ?? v.datetime, clock);
  }
  if (typeof v !== "string") return "unclear";
  const s = v.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(s);
  if (m) {
    const day = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 60_000;
    if (!Number.isFinite(day)) return "unclear";
    if (m[4] === undefined) return { date: day };
    const wall = day + Number(m[4]) * 60 + Number(m[5]);
    if (!m[6]) return { at: wall };
    const off = /^z$/i.test(m[6]) ? 0 : (m[6][0] === "-" ? -1 : 1) * (Number(m[6].slice(1, 3)) * 60 + Number(m[6].slice(-2)));
    return moment((wall - off) * 60_000, clock);
  }
  m = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap])?\.?(?:m\.?)?$/i.exec(s);
  if (m && (m[2] || m[3])) {
    let h = Number(m[1]);
    if (m[3]) h = (h % 12) + (m[3].toLowerCase() === "p" ? 12 : 0);
    return h < 24 && Number(m[2] ?? 0) < 60 ? { time: h * 60 + Number(m[2] ?? 0) } : "unclear";
  }
  if (/^\d{10,13}$/.test(s)) return readTime(Number(s), clock);
  return "unclear";
}

/** A wall time that names its own time zone, on the person's clock. */
function zoned(got: Said, zone: string | undefined, raw: unknown, clock: RuleClock): Said {
  if (!zone || !got || got === "unclear" || !("at" in got) || typeof raw !== "string" || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw.trim())) return got;
  try {
    const guess = got.at * 60_000;
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(guess).map((p) => [p.type, p.value]));
    const shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
    return Number.isFinite(shown) ? moment(guess - (shown - guess), clock) : "unclear";
  } catch {
    return "unclear"; // a zone this runtime does not know
  }
}

const START = ["start", "startsAt", "startAt", "starts_at", "start_at", "startDateTime", "start_datetime", "startTime", "start_time", "begin", "beginsAt", "dateTime", "datetime", "scheduledFor", "scheduled_for", "when", "at", "from"];
const DATE = ["date", "day", "startDate", "start_date", "once"];
const TIME = ["time", "fromTime", "from_time", "startTime", "start_time", "start", "startsAt", "startAt", "starts_at", "start_at", "begin", "beginsAt", "from", "when", "daily", "at"];
const END = ["end", "endsAt", "endAt", "ends_at", "end_at", "endDateTime", "end_datetime", "endTime", "end_time", "toTime", "until"];
const LONG = ["minutes", "durationMinutes", "duration_minutes", "duration"];
const LATER = ["sendAt", "send_at", "scheduledFor", "scheduled_for", "scheduleAt", "schedule_at", "deliverAt", "publishAt", "publish_at"];
const first = (o: Record<string, unknown>, keys: readonly string[], clock: RuleClock, ok: (s: Exclude<Said, undefined>) => boolean): Said => {
  let unclear = false;
  for (const k of keys) {
    const got = readTime(k in o && isRecord(o[k]) ? o[k] : zonedField(o, k), clock);
    if (got === "unclear") unclear = true;
    else if (got && ok(got)) return got;
  }
  return unclear ? "unclear" : undefined;
};
/** A field of an input that names the zone beside it, not inside it. */
const zonedField = (o: Record<string, unknown>, k: string): unknown => {
  const zone = o.timeZone ?? o.timezone ?? o.time_zone;
  return typeof zone === "string" && typeof o[k] === "string" && /T/.test(o[k] as string) ? { dateTime: o[k], timeZone: zone } : o[k];
};

/** A stretch of the person's clock. `allDay`: only days are known. `anyDay`: only the hour is. */
interface Span { start: number; end: number; /** May be an hour off. */ loose?: true; allDay?: true; anyDay?: true }
type SpanRead = Span | "unclear" | "none";

/** Fields that carry a change or the thing itself, one level down. */
const INNER = ["event", "meeting", "booking", "resource", "body", "requestBody", "patch", "changes", "updates", "fields", "values", "data", "params", "input"];
/** A field that seems to say an hour, in a way nothing here reads ("startMinutes", "new_start", "hour"). */
const HOURLY = (k: string, v: unknown, clock: RuleClock): boolean => {
  if (v === undefined || v === null || v === "" || typeof v === "boolean" || DATE.includes(k) || LONG.includes(k) || END.includes(k)) return false;
  if (!/start|begin|hour|time/i.test(k) || /zone|_?tz$|all_?day|date$|created|updated|modified/i.test(k)) return false;
  const got = readTime(v, clock);
  return !(got && typeof got === "object" && "date" in got);
};
const hourly = (v: unknown, clock: RuleClock, depth = 0): boolean => isRecord(v) && depth < 4 && Object.entries(v).some(([k, x]) => HOURLY(k, x, clock) || hourly(x, clock, depth + 1));

/** Actions that only book what is listed in them: a day plan, and what a new trip starts with. Its own days are no booking. */
const LISTED: Record<string, readonly string[]> = { "schedule.day.save.v1": ["blocks"], "trips.add.v1": ["bookings", "plan"] };
const HOUR_IN_WORDS = /\d[:.]\d{2}|\d\s*[ap]\.?m\b/i;
/** What such a call books, each with the day the call names for all of it. A block left where it is and an idea with no time are left out. */
function listed(c: RuledCall, clock: RuleClock): unknown[] | undefined {
  const lists = LISTED[c.action], { input } = c;
  if (!lists) return undefined;
  if (!isRecord(input)) return [];
  return lists.flatMap((k) => (Array.isArray(input[k]) ? input[k] : [])).filter((x) => !isRecord(x) || (x.change !== "keep" && (bookedAt(x, clock) !== "none" || HOUR_IN_WORDS.test(String(x.text ?? ""))))).map((x) => (isRecord(x) && c.action === "schedule.day.save.v1" ? { date: input.date, ...x } : x));
}

/** When each thing is that a call books: the call itself, and a list of events in it. */
function bookedAll(c: RuledCall, clock: RuleClock): SpanRead[] {
  const { input } = c, only = listed(c, clock);
  if (only) return only.slice(0, 200).map((x) => bookedAt(x, clock));
  const lists = isRecord(input) ? Object.entries(input).flatMap(([k, v]) => (Array.isArray(v) && /^(?:events?|meetings?|bookings?|appointments?|items|entries|slots|times)$/i.test(k) ? v : [])) : [];
  const own = bookedAt(input, clock);
  return lists.length ? [...(own === "none" ? [] : [own]), ...lists.slice(0, 200).map((x) => bookedAt(x, clock))] : [own];
}

/** When what a call books is. */
export function bookedAt(input: unknown, clock: RuleClock): SpanRead {
  if (!isRecord(input)) return "unclear";
  for (const k of INNER) if (isRecord(input[k])) { const inner = bookedAt({ ...(input.timeZone ? { timeZone: input.timeZone } : {}), ...(input[k] as object) }, clock); if (inner !== "none") return inner; }
  const whole = first(input, START, clock, (s) => typeof s === "object" && "at" in s);
  const date = first(input, [...DATE, ...START], clock, (s) => typeof s === "object" && "date" in s);
  const time = first(input, TIME, clock, (s) => typeof s === "object" && "time" in s);
  const long = LONG.map((k) => input[k]).find((v): v is number => typeof v === "number" && v > 0) ?? 0;
  let start: number, anyDay = false;
  if (whole && whole !== "unclear" && "at" in whole) start = whole.at;
  else if (date && date !== "unclear" && "date" in date) {
    if (time === "unclear") return "unclear";
    if (!time || !("time" in time)) {
      const to = first(input, ["to", ...END, "endDate", "end_date"], clock, (s) => typeof s === "object" && "date" in s);
      const last = to && to !== "unclear" && "date" in to && to.date > date.date ? to.date : date.date;
      if (hourly(input, clock)) return "unclear";
      return { start: date.date, end: last + DAY, allDay: true };
    }
    start = date.date + time.time;
  } else if (time && time !== "unclear" && "time" in time) { start = time.time; anyDay = true; }
  else return whole === "unclear" || date === "unclear" || time === "unclear" ? "unclear" : "none";
  const stop = first(input, END, clock, (s) => typeof s === "object" && ("at" in s || "time" in s));
  let end = start + long;
  if (stop && stop !== "unclear") end = "at" in stop ? stop.at : "time" in stop ? start - minuteOf(start) + stop.time + (stop.time < minuteOf(start) ? DAY : 0) : end;
  return { start, end: Math.max(end, start + 1), ...(whole && whole !== "unclear" && "at" in whole && whole.loose ? { loose: true as const } : {}), ...(anyDay ? { anyDay: true as const } : {}) };
}

const within = (w: RuleWhen, at: number): boolean => {
  const m = minuteOf(at);
  const clock = w.from === undefined || w.to === undefined || (w.from < w.to ? m >= w.from && m < w.to : m >= w.from || m < w.to);
  // Past midnight still belongs to the evening it began in: Friday night runs into Saturday morning.
  const night = clock && w.from !== undefined && w.to !== undefined && w.from > w.to && m < w.to;
  return clock && (!w.days || w.days.includes(dayOf(night ? at - DAY : at)));
};

/** Longer than this it is a stay or a trip, not something to sit through: only when it begins counts. */
const LONG_SPAN = 12 * 60;

/** Whether a rule's time covers this stretch; "unclear" when the call does not say what the rule is about. */
function timeHit(w: RuleWhen, span: SpanRead): boolean | "unclear" {
  if (span === "unclear" || span === "none") return "unclear";
  if (span.anyDay && w.days) return "unclear";
  if (span.allDay) {
    if (!w.days) return false; // no hour, so nothing an hour could be too early for
    const hits: boolean[] = [];
    for (let d = span.start; d < span.end && hits.length < 366; d += DAY) hits.push(w.days.includes(dayOf(d)));
    if (w.only) return hits.some((h) => !h);
    return hits.some(Boolean) && (w.from !== undefined ? "unclear" : true);
  }
  if (span.loose) {
    const { loose: _, ...sure } = span;
    const each = [-60, 0, 60].map((by) => timeHit(w, { ...sure, start: span.start + by, end: span.end + by }));
    return each.every((x) => x === each[0]) ? each[0] : "unclear";
  }
  const end = span.end - span.start > LONG_SPAN ? span.start + 1 : span.end;
  const at = [end - 1];
  for (let m = span.start; m < end; m += 5) at.push(m);
  return w.only ? at.some((m) => !within(w, m)) : at.some((m) => within(w, m));
}

// ---------------------------------------------------------------- what kind of step it is

const wordsIn = (c: RuledCall): string[] => {
  const parts = [c.action];
  if (isRecord(c.input)) for (const k of ["tool", "toolName", "method", "operation", "op"]) if (typeof c.input[k] === "string") parts.push(c.input[k] as string);
  return parts.join(".").replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !/^v\d+$/.test(w));
};
const BOOKS = /^(?:schedule\.event\.(?!delete|remove)|capital\.hour\.(?:plan|update|move)|trips\.(?:booking|plan)\.(?:add|update|move)|platform\.team\.meeting\.(?:invite|answer))/;
const BOOK_THING = new Set(["event", "events", "meeting", "meetings", "appointment", "appointments", "booking", "bookings", "reservation", "reservations", "calendar"]);
const BOOK_DOES = new Set(["create", "add", "book", "plan", "schedule", "set", "update", "move", "reschedule", "invite", "reserve", "insert", "new", "edit", "patch", "quick", "accept", "respond", "make"]);
const NOT_BOOKING = new Set(["delete", "remove", "cancel", "list", "get", "search", "find", "note", "notes", "point", "undo", "restore", "read", "comment", "decline"]);
const PAYS = new Set(["buy", "pay", "purchase", "checkout", "subscribe", "transfer", "donate", "payout", "spend", "charge"]);
const PAY_THING = new Set(["payment", "payments", "charge", "money", "donation"]);
const PAY_DOES = new Set(["create", "make", "send", "submit", "add", "place", "confirm", "initiate", "execute", "new"]);
/** What a person calls deleting, in the words of actions that Mini can take back. */
const LETS_GO = new Set(["trash", "forget"]);
const GIVES_BACK = new Set(["restore", "undo", "list", "look"]);
/** The loop's own tools and notes: the agent's bookkeeping, not a step a rule is about. */
const OWN = /^(?:agent\.(?!mail\.send|bash_background)|platform\.(?:notify|guide|actions)\.)/;

const RISK = (c: RuledCall): RiskClass => c.risk ?? classifyActionRisk(c.action, c.info as ActionInfo | undefined, c.input);

export function kindsOf(c: RuledCall): Set<RuleKind> {
  const out = new Set<RuleKind>();
  if (OWN.test(c.action)) return out;
  const risk = RISK(c), words = wordsIn(c), verbs = words.slice(1);
  out.add("open");
  const commands = commandsOf(c.action, c.input);
  if (commands) {
    out.add("change");
    if (commands.some(deletes)) out.add("delete");
    if (commands.some(sends)) out.add("send");
    if (commands.some(installs)) out.add("install");
    return out;
  }
  if (risk === "read") return out;
  out.add("change");
  if (risk === "destructive" || (verbs.some((w) => LETS_GO.has(w)) && !verbs.some((w) => GIVES_BACK.has(w)))) out.add("delete");
  if (risk === "send_publish") out.add("send");
  if (verbs.some((w) => w === "install")) out.add("install");
  if (verbs.some((w) => PAYS.has(w)) || (words.some((w) => PAY_THING.has(w)) && verbs.some((w) => PAY_DOES.has(w))) || (verbs.includes("order") && verbs.some((w) => w === "create" || w === "place" || w === "submit"))) out.add("pay");
  if (LISTED[c.action] ? (LISTED[c.action] as readonly string[]).some((k) => isRecord(c.input) && Array.isArray(c.input[k]) && c.input[k].length > 0) : BOOKS.test(c.action) || (words.some((w) => BOOK_THING.has(w)) && verbs.some((w) => BOOK_DOES.has(w)) && !words.some((w) => NOT_BOOKING.has(w)))) {
    const answer = isRecord(c.input) ? c.input.answer ?? c.input.response ?? c.input.responseStatus : undefined;
    if (typeof answer !== "string" || !/^(?:cannot|can'?t|no\b|declin)/i.test(answer)) out.add("book");
  }
  return out;
}
/** A change to something booked says a time only when it moves it. */
const movesOnly = (c: RuledCall) => wordsIn(c).some((w) => w === "update" || w === "edit" || w === "patch" || w === "invite" || w === "respond");

// ---------------------------------------------------------------- where, for whom, how much

const RECIPIENT = /^(?:to|cc|bcc|recipients?|attendees?|guests?|invitees?|people|persons?|participants?|members?|contacts?|with|who|emails?|address(?:es)?|names?|mention|assignee|phone|phone_?number|user|users|channel|chat|conversation|handle|username|displayname|.*(?:recipient|attendee|guest|invitee|participant).*|.*(?:e?mails?|phone))$/i;
/** Whole messages in one field, with their "To:" inside. */
const RAW = /^(?:raw|mime|rfc822|eml)$/i;
/** A name alone may be the name of anything. */
const BARE = /^(?:names?|displayname)$/i;
const PHONE = /^\+?[\d\s().-]{7,}$/;
const TITLE = /^(?:title|summary|subject|name)$/i;
const ID_LIKE = /^(?:[a-z]{1,8}[_:-])?(?=[^\s@]*\d)[0-9a-z_-]{8,}$/i;

function textAt(input: unknown, key: RegExp): string[] {
  const out: string[] = [];
  const walk = (v: unknown, named: boolean, depth: number) => {
    if (depth > 6 || out.length > 500) return;
    if (typeof v === "string") { if (named && v.trim()) out.push(v.trim()); }
    else if (Array.isArray(v)) for (const x of v) walk(x, named, depth + 1);
    else if (isRecord(v)) for (const [k, x] of Object.entries(v)) walk(x, key.test(k.replace(/[_-]?(?:ids?|list)$/i, "")), depth + 1);
  };
  walk(input, false, 0);
  return out;
}

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const wordsOf = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Whether what a call says names this person: every word of their name, or their address, or its company (`@acme.com`). */
export function namesPerson(said: string, person: string): boolean {
  const who = fold(person.trim());
  if (who.startsWith("@")) return fold(said).split(/[\s,;<>()]+/).some((w) => w.endsWith(who) || w.endsWith(`.${who.slice(1)}`));
  if (who.includes("@")) return fold(said).split(/[\s,;<>()]+/).includes(who);
  const has = wordsOf(said), want = wordsOf(person);
  return want.length > 0 && want.every((w) => has.includes(w));
}

function peopleHit(check: RuleCheck, c: RuledCall): boolean | "unclear" {
  const people = check.people ?? [];
  // A command says whom it writes to among its words, if it does.
  const commands = commandsOf(c.action, c.input);
  if (commands) {
    const named = (s: string) => people.some((p) => namesPerson(s, p));
    const hit = commands.some((x) => named(x.words.join(" ")));
    // Taken from a file or another command: whom it goes to is not in the words.
    const hidden = commands.some((x) => sends(x) && x.words.some((w) => /[$`]|^@/.test(w)));
    if (!check.othersOnly) return hit || (hidden ? "unclear" : false);
    return commands.some((x) => x.words.some((w) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(w) && !named(w))) || (hit ? (hidden ? "unclear" : false) : true);
  }
  const said = textAt(c.input, RECIPIENT);
  const idLike = (s: string) => ID_LIKE.test(s) || PHONE.test(s);
  const readable = said.flatMap((s) => s.split(/[,;<>&]\s*|\s+and\s+/i)).map((s) => s.trim()).filter((s) => s && !idLike(s) && !/^me$/i.test(s));
  const hidden = said.some(idLike) || textAt(c.input, RAW).length > 0;
  if (check.othersOnly) return readable.some((s) => !people.some((p) => namesPerson(s, p))) || (hidden ? "unclear" : readable.length || check.kind === "book" ? false : "unclear");
  if (readable.some((s) => people.some((p) => namesPerson(s, p)))) return true;
  if (check.kind === "book") return textAt(c.input, TITLE).some((s) => people.some((p) => !p.includes("@") && namesPerson(s, p))) || (hidden ? "unclear" : false);
  const bare = new Set(textAt(c.input, BARE));
  return hidden || !readable.some((s) => !bare.has(s)) ? "unclear" : false;
}

const appKey = (id: string) => fold(id.replace(/^dev\.mini\./, ""));
function appHit(apps: NonNullable<RuleCheck["apps"]>, c: RuledCall): boolean {
  const lead = fold(c.action.split(".")[0] ?? "");
  const second = lead === "mcp" ? fold(c.action.split(".")[1] ?? "") : "";
  return apps.some((a) => a.id === c.info?.appId || appKey(a.id) === lead || (!!c.info?.appName && fold(c.info.appName) === fold(a.name)) || (!!second && (second === appKey(a.id) || second === fold(a.name))));
}

const hostOf = (s: string): string | undefined => {
  try { return new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`).hostname.toLowerCase().replace(/^www\./, ""); } catch { return undefined; }
};
const onSite = (host: string | undefined, sites: readonly string[]) => !!host && sites.some((s) => host === s || host.endsWith(`.${s}`));
function siteHit(sites: readonly string[], c: RuledCall): boolean {
  const said = textAt(c.input, /^(?:url|urls|href|link|website|site|domain|host|address)$/i);
  for (const cmd of commandsOf(c.action, c.input) ?? []) said.push(...cmd.words.filter((w) => /\.[a-z]{2,}/i.test(w)));
  if (said.some((s) => onSite(hostOf(s), sites))) return true;
  // A step in the tab the agent is on, when it does not say another address.
  return !said.length && /^browser\./.test(c.action) && onSite(c.host?.toLowerCase().replace(/^www\./, ""), sites);
}

/** An amount as it is written here or there: "1,200.50", "1.200,50", "$ 40". */
function amountOf(v: string): number | undefined {
  const s = v.replace(/[^\d.,]/g, "").replace(/[.,]$/, "");
  if (!/\d/.test(s)) return undefined;
  const n = Number(/,\d{1,2}$/.test(s) || /\.\d{3},/.test(s) ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, ""));
  return Number.isFinite(n) ? n : undefined;
}
/** Whether a call costs more than `over`. Several prices or a number of pieces with no total leave it unclear. */
function costHit(input: unknown, over: number): boolean | "unclear" {
  const found: number[] = [];
  let total = false, many = false;
  const walk = (v: unknown, key: string, depth: number) => {
    const named = /(?:amount|total|price|cost|sum|value)$/i.test(key);
    if (depth > 5) return;
    const n = typeof v === "number" ? Math.abs(v) : typeof v === "string" && named ? amountOf(v) : undefined;
    if (n !== undefined && Number.isFinite(n)) {
      if (named) { found.push(n); if (/total$/i.test(key)) total = true; }
      else if (/^(?:quantity|qty|count|units|pieces|nights|seats|tickets)$/i.test(key) && n > 1) many = true;
    } else if (Array.isArray(v)) for (const x of v) walk(x, "", depth + 1);
    else if (isRecord(v)) for (const [k, x] of Object.entries(v)) walk(x, named && !/quantity|qty/i.test(k) ? `${k}_value` : k, depth + 1);
  };
  walk(input, "", 0);
  if (found.some((n) => n > over)) return true;
  return !found.length || (!total && (many || found.length > 1)) ? "unclear" : false;
}

// ---------------------------------------------------------------- one rule, one call

/** Whether a check is about this call. "unclear" when it may be, and only the person can tell. */
export function checkHits(check: RuleCheck, c: RuledCall, clock: RuleClock): boolean | "unclear" {
  if (!kindsOf(c).has(check.kind)) return false;
  if (check.apps?.length && !appHit(check.apps, c)) return false;
  if (check.sites?.length && !siteHit(check.sites, c)) return false;
  let unclear = false;
  const part = (hit: boolean | "unclear"): boolean => { if (hit === "unclear") unclear = true; return hit !== false; };
  if (check.people?.length && !part(peopleHit(check, c))) return false;
  if (check.over !== undefined) { if (!part(costHit(c.input, check.over))) return false; }
  if (check.when) {
    let spans: SpanRead[];
    if (check.kind === "book") {
      spans = bookedAll(c, clock);
      // A change that names no time moves nothing, unless something in it looks like one.
      if (spans.every((x) => x === "none") && movesOnly(c)) { if (!hourly(c.input, clock)) return false; }
    } else {
      const later = isRecord(c.input) ? first(c.input, LATER, clock, (x) => typeof x === "object" && "at" in x) : undefined;
      const at = later && later !== "unclear" && "at" in later ? later.at : localMinutes(clock.now, clock);
      spans = [later === "unclear" ? "unclear" : { start: at, end: at + 1 }];
    }
    const hits = spans.map((x) => timeHit(check.when!, x));
    if (!part(hits.includes(true) ? true : hits.includes("unclear") ? "unclear" : false)) return false;
  }
  return unclear ? "unclear" : true;
}

const ACTION_ID = /^[a-z][\w-]*(?:\.[\w-]+)+$/i;
/** The call, and the calls it carries: an action that runs others names them in its input. */
function callsIn(c: RuledCall): RuledCall[] {
  const out: RuledCall[] = [c];
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || out.length > 200) return;
    if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (isRecord(v)) {
      const id = v.action ?? v.actionId;
      if (typeof id === "string" && ACTION_ID.test(id)) out.push({ action: id, input: v.input ?? v.args ?? v.arguments ?? {}, ...(c.host ? { host: c.host } : {}) });
      for (const x of Object.values(v)) walk(x, depth + 1);
    }
  };
  walk(c.input, 0);
  return out;
}

const quoted = (r: PersonRule) => `“${r.text}”`;

/** What the person's rules say about a call: the strictest one, or nothing. */
export function judgeCall(rules: readonly PersonRule[], call: RuledCall, clock: RuleClock): RuleHit | undefined {
  let ask: RuleHit | undefined;
  for (const c of callsIn(call)) for (const rule of rules) {
    if (!rule.on || !rule.check) continue;
    const hit = checkHits(rule.check, c, clock);
    if (hit === true && rule.check.then === "stop") return { rule, then: "stop", reason: `Your rule ${quoted(rule)} stopped this step.` };
    if (hit && !ask) ask = { rule, then: "ask", reason: hit === "unclear" && rule.check.then === "stop" ? `Your rule ${quoted(rule)} may be about this step, and Mini cannot tell. You decide.` : `Your rule ${quoted(rule)} asks you first.` };
  }
  return ask;
}

export const outcomeOf = (h: RuleHit): RuleOutcome => (h.then === "stop" ? "stopped" : "asked");
