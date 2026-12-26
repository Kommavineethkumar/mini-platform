// What a person says about themselves, as the Portal keeps it (docs/PORTAL_API.md, "Profiles"), and the words and the picture made of
// it: their time of day, whether it is within their usual hours, and when they are next here. Pure; profileApi.ts reads and writes,
// sections/ProfileCard.tsx and sections/EditProfile.tsx draw.
//
// Hours and days off follow the rules everything else about a team follows (@mini/types/aboutPeople): `awayTimes` is what Schedule and
// the agent's team times leave free, so a profile never calls somebody here while a meeting could not be put there.
import { awayTimes, offsetIn, wrapDay, type Hours } from "@mini/types/aboutPeople";
import { knownZone } from "@mini/types/teamZone";
import { resolveZone } from "@mini/types/zones";
import { isNow, type Days } from "./timeAway";

export const ABOUT_MAX = 600, HELP_MAX = 12, LANGUAGES_MAX = 8, TAG_MAX = 40;
const MIN = 60_000, DAY = 1440;

export interface Profile {
  userId: string;
  /** Only when one person is read: a list has it empty. */
  about: string;
  help: string[];
  languages: string[];
  /** The zone they chose. */
  zone: string | null;
  /** The one Mini noted for their computer, where they chose none and share a workspace with the reader. */
  notedZone: string | null;
  hours: { from: number; to: number } | null;
  updatedAt: number;
  /** One's own: there is a workspace to keep hours in. */
  canSetHours: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const texts = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((t): t is string => typeof t === "string" && !!t.trim()).slice(0, max) : []);
const minute = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < DAY;

/** A profile as the Portal answered it; null for what is none. A zone this computer does not know is no zone here. */
export function normProfile(raw: unknown): Profile | null {
  if (!isRecord(raw) || typeof raw.userId !== "string" || !raw.userId) return null;
  const zone = knownZone(raw.zone), h = isRecord(raw.hours) ? raw.hours : {};
  return {
    userId: raw.userId, about: typeof raw.about === "string" ? raw.about : "", help: texts(raw.help, HELP_MAX), languages: texts(raw.languages, LANGUAGES_MAX),
    zone, notedZone: zone ? null : knownZone(raw.notedZone),
    hours: zone && minute(h.from) && minute(h.to) && h.from !== h.to ? { from: h.from, to: h.to } : null,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0, canSetHours: raw.canSetHours === true,
  };
}
/** Whether they wrote anything. A zone that Mini noted is not theirs. */
export const saysSomething = (p: Profile | null | undefined): boolean => !!p && !!(p.about || p.help.length || p.languages.length || p.zone);

/** Why a search found somebody, where their name and title do not say it. */
export interface FoundBy { kind: "help" | "language"; text: string }
export const foundBy = (raw: unknown): FoundBy | undefined =>
  isRecord(raw) && (raw.kind === "help" || raw.kind === "language") && typeof raw.text === "string" && raw.text ? { kind: raw.kind, text: raw.text } : undefined;
export const foundWords = (f: FoundBy): string => (f.kind === "help" ? `Can help with ${f.text}` : `Speaks ${f.text}`);

// ---------------------------------------------------------------- time

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
/** A minute of the day as the reader writes a time. */
export const clockOf = (m: number): string => clock.format(wrapDay(m) * MIN);
export const myZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** Browsers still give some zones by a name their city no longer has. */
const NOW_CALLED: Record<string, string> = { Calcutta: "Kolkata", Katmandu: "Kathmandu", Rangoon: "Yangon", Saigon: "Ho Chi Minh City", Dacca: "Dhaka", Kiev: "Kyiv", Godthab: "Nuuk", Faeroe: "Faroe" };
/** "Asia/Kolkata" as "Kolkata". */
export const placeOf = (zone: string): string => { const city = zone.split("/").pop() ?? zone; return NOW_CALLED[city] ?? city.replaceAll("_", " "); };

/** "3 h 30 min" */
export function spanWords(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h ? `${h} h` : "", m || !h ? `${m} min` : ""].filter(Boolean).join(" ");
}

export interface TimeThere {
  /** Minutes of their day. */ minute: number;
  time: string;
  place: string;
  /** Their date, where it is another one than the reader's. */ day: "" | "tomorrow" | "yesterday";
  /** "3 h 30 min ahead of you", or that it is the same time. */ apart: string;
  /** Whether they are usually here; absent when they wrote no hours. */ inside?: boolean;
  /** One line on that: "In their working hours until 6:00 PM". */ state?: string;
  /** Their hours on their clock, and on the reader's when that shows another time. */ hours?: string; yours?: string;
  /** Today is one of their days off. */ off?: boolean;
  /** They said that they are away now, whatever the hour. */ away?: boolean;
  /** What the sky is like at that hour, for the picture alone. */ sky: "night" | "dawn" | "day" | "dusk";
}

const skyAt = (m: number): TimeThere["sky"] => (m < 330 || m >= 1230 ? "night" : m < 510 ? "dawn" : m < 1020 ? "day" : "dusk");
const weekday = (ms: number): string => new Intl.DateTimeFormat(undefined, { weekday: "long", timeZone: "UTC" }).format(ms);

/** What time it is for somebody, and whether that is within their usual hours. Null when no zone of theirs is known. `self`: it is the reader's own.
 *  `away`: the days they said they are away. Then nobody is called here, and no return is promised for a day they are gone. */
export function timeThere(p: Pick<Profile, "zone" | "notedZone" | "hours">, now: number, self = false, mine = myZone(), away: readonly Days[] = []): TimeThere | null {
  const zone = p.zone ?? p.notedZone, off = zone ? offsetIn(zone, now) : null, here = offsetIn(mine, now);
  if (!zone || off === null || here === null) return null;
  const local = now + off * MIN, at = wrapDay(Math.floor(now / MIN) + off), by = off - here;
  const days = Math.floor(local / (DAY * MIN)) - Math.floor((now + here * MIN) / (DAY * MIN));
  const out: TimeThere = {
    minute: at, time: clockOf(at), place: placeOf(zone), day: days > 0 ? "tomorrow" : days < 0 ? "yesterday" : "",
    apart: by === 0 ? (self ? "" : "Same time as you") : `${spanWords(Math.abs(by))} ${by > 0 ? "ahead of" : "behind"} ${self ? "this computer" : "you"}`, sky: skyAt(at),
  };
  // The days are read by the reader's own calendar, as everywhere else that says who is away.
  const gone = away.some((a) => isNow(a, new Date(now)));
  if (gone) Object.assign(out, { away: true, inside: false, state: "Away now" });
  if (!p.hours) return out;
  const h: Hours = { ...p.hours, zone }, whose = self ? "your" : "their", next = awayTimes(h, now, now + 5 * DAY * MIN)[0];
  const inside = !next || next.start > now;
  // The next change is told on their clock, the one this line stands under.
  const change = next ? (inside ? next.start : next.end) : 0, there = change + (offsetIn(zone, change) ?? off) * MIN, then = clockOf(Math.floor(there / MIN));
  const wait = Math.ceil((change - now) / MIN), sameDay = Math.floor(there / (DAY * MIN)) === Math.floor(local / (DAY * MIN));
  // Their clock at the next change, read as a day and an hour of its own.
  const turn = new Date(there), back = new Date(turn.getUTCFullYear(), turn.getUTCMonth(), turn.getUTCDate(), turn.getUTCHours(), turn.getUTCMinutes());
  const state = gone ? "Away now" : inside ? `In ${whose} working hours${next ? ` until ${then}` : ""}`
    : `Outside ${whose} working hours${away.some((a) => isNow(a, back)) ? "" : `. ${wait < 60 ? `Back in ${spanWords(wait)}` : sameDay ? `Back at ${then}` : `Back ${wait <= DAY ? "tomorrow" : weekday(there)} at ${then}`}`}`;
  const day = new Date(local).getUTCDay();
  return {
    ...out, inside: inside && !gone, state, hours: `${clockOf(h.from)} to ${clockOf(h.to)}`, off: day === 0 || day === 6,
    ...(by !== 0 && { yours: `${clockOf(h.from - by)} to ${clockOf(h.to - by)} ${self ? "on this computer" : "your time"}` }),
  };
}

/** The hours on a line of one day, in per cent: two pieces when they run past midnight. */
export function hourBands(h: { from: number; to: number }): { left: number; width: number }[] {
  const piece = (from: number, to: number) => ({ left: (from / DAY) * 100, width: ((to - from) / DAY) * 100 });
  return h.from < h.to ? [piece(h.from, h.to)] : [piece(h.from, DAY), ...(h.to ? [piece(0, h.to)] : [])];
}

// ---------------------------------------------------------------- choosing

const fold = (v: string): string => v.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

const CODES = "ar,as,az,bg,bn,bs,ca,cs,cy,da,de,el,en,es,et,eu,fa,fi,fil,fr,ga,gl,gu,ha,he,hi,hr,hu,hy,id,ig,is,it,ja,jv,ka,kk,km,kn,ko,lo,lt,lv,mk,ml,mn,mr,ms,my,nb,ne,nl,or,pa,pl,ps,pt,ro,ru,sd,si,sk,sl,sq,sr,sv,sw,ta,te,th,tl,tr,uk,ur,uz,vi,xh,yo,zh,zu";
let languages: string[] | undefined;
/** Languages by their English names, as they are written in a profile. */
export function languageNames(): string[] {
  if (!languages) {
    try {
      const names = new Intl.DisplayNames(["en"], { type: "language" });
      languages = [...new Set(CODES.split(",").map((c) => names.of(c) ?? "").filter((n) => n.length > 3 || n === "Lao"))].sort((a, b) => a.localeCompare(b));
    } catch { languages = []; }
  }
  return languages;
}

export interface Choice { value: string; label: string; sub?: string }
/** Those that hold every word typed, the ones that begin with it first. */
export function findChoices(all: readonly Choice[], typed: string, max = 6): Choice[] {
  const q = fold(typed.trim()), want = q.split(/[\s/_,]+/).filter(Boolean);
  return all.map((c) => ({ c, t: fold(`${c.label} ${c.sub ?? ""} ${c.value.replace(/[/_]/g, " ")}`) })).filter(({ t }) => want.every((w) => t.includes(w)))
    .map((x) => ({ ...x, n: x.t.startsWith(q) ? 0 : 1 })).sort((a, b) => a.n - b.n).slice(0, max).map(({ c }) => c);
}

const offsetWords = (min: number): string => (min === 0 ? "UTC" : `UTC${min > 0 ? "+" : "−"}${Math.floor(Math.abs(min) / 60)}${min % 60 ? `:${String(Math.abs(min) % 60).padStart(2, "0")}` : ""}`);
export const zoneChoice = (zone: string, now: number): Choice => ({ value: zone, label: placeOf(zone), sub: [zone.includes("/") ? zone.split("/")[0] : "", offsetWords(offsetIn(zone, now) ?? 0)].filter(Boolean).join(", ") });
let zones: string[] | undefined;
/** Zones for what is typed: a city, a country's short name for its time ("IST") or a zone's own name. */
export function findZones(typed: string, now: number): Choice[] {
  zones ??= (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  const named = resolveZone(typed), first = named && knownZone(named.zone), rest = findChoices(zones.map((z) => ({ value: z, label: placeOf(z) })), typed, 6).map((c) => c.value);
  return [...new Set([...(first ? [first] : []), ...rest])].slice(0, 6).map((z) => zoneChoice(z, now));
}

/** `tag` after those that are there. Null when it adds nothing: empty, there already, or no room. */
export function withTag(tags: readonly string[], tag: string, max: number): string[] | null {
  const t = [...tag.replace(/\s+/g, " ").trim()].slice(0, TAG_MAX).join("").trim();
  return t && tags.length < max && !tags.some((x) => fold(x) === fold(t)) ? [...tags, t] : null;
}

export type ProfileFields = Pick<Profile, "about" | "help" | "languages" | "zone" | "hours">;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** What was written here on top of what was saved elsewhere meanwhile: a field nobody touched here takes the newer words. */
export function onTopOf(from: ProfileFields, mine: ProfileFields, newer: ProfileFields): ProfileFields {
  const pick = <K extends keyof ProfileFields>(k: K): ProfileFields[K] => (same(from[k], mine[k]) ? newer[k] : mine[k]);
  const zone = pick("zone");
  return { about: pick("about"), help: pick("help"), languages: pick("languages"), zone, hours: zone ? pick("hours") : null };
}

/** What others already say they can help with, the most used first, so the same thing goes by the same words. */
export function helpWords(all: Iterable<Profile>): Choice[] {
  const by = new Map<string, { text: string; n: number }>();
  for (const p of all) for (const t of p.help) { const k = fold(t), at = by.get(k); if (at) at.n++; else by.set(k, { text: t, n: 1 }); }
  return [...by.values()].sort((a, b) => b.n - a.n || a.text.localeCompare(b.text)).map(({ text }) => ({ value: text, label: text }));
}
/** The tags to show in a row, what a search found in front, and how many are left out. */
export function firstTags(tags: readonly string[], found: FoundBy | undefined, max: number): { show: string[]; more: number } {
  const all = found?.kind === "help" && tags.includes(found.text) ? [found.text, ...tags.filter((t) => t !== found.text)] : [...tags];
  return { show: all.slice(0, max), more: Math.max(0, all.length - max) };
}
/** People whose own name has every word that was typed come before those found by a title or a skill; otherwise the order stays. */
export function namesFirst<T extends { name: string }>(rows: readonly T[], typed: string): T[] {
  const want = fold(typed).split(/\s+/).filter(Boolean);
  if (!want.length) return [...rows];
  const named = (r: T) => { const n = fold(r.name); return want.every((w) => n.includes(w)) ? 0 : 1; };
  return rows.map((r, i) => ({ r, i, n: named(r) })).sort((a, b) => a.n - b.n || a.i - b.i).map(({ r }) => r);
}
