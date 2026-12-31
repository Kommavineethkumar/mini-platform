// Contact cards (.vcf): reads vCard 2.1 (Outlook and older phones), 3.0 (RFC 2426) and 4.0 (RFC 6350), and
// writes 3.0. Pure: text in, drafts out, never throws on a bad file. The card parts shared with core/csv.ts (limits, days,
// labels, addresses) are here too, so that both kinds of file are held to the same rules.
//
// Why 3.0 is written and not 4.0: Apple Contacts and Google Contacts write 3.0 themselves and Outlook reads it, while 4.0
// is read in part or refused. What 3.0 has no word for is written the way Apple does, which Google also writes:
// `item1.EMAIL` with `item1.X-ABLabel` for a person's own label, `X-ABDATE` for a day other than the birthday, and
// `X-APPLE-OMIT-YEAR=1604` for a day without a year (1604 is a leap year, so 29 February is a real day in it).
//
// The whole name goes in the "given" part of N. Splitting "Asha Rao" into family and given names would be a guess, and a
// wrong one for many people; apps that show N still show the name as the person wrote it.
//
// A photo is taken out of the file only when someone asks for it: a file of a thousand photos is read as fast as one without.
//
// Not written: `starred`. It is the person's private mark in Mini, and a contacts file is made to be handed on. The card's id and times stay here too.
import { LIMITS, type Contact, type Detail, type Draft, type FileRead, type NamedDay, type Related, type YearDay } from "../types";
import { addRelated, fileWord } from "./links";
import { pictureIn } from "./photo";
import { zoneOf } from "./zones";

// ------------------------------------------------------------------ text and limits

export const nothingRead = (problem?: string): FileRead => ({ drafts: [], empty: 0, left: {}, shortened: 0, ...(problem ? { problem } : {}) });
export const TOO_MANY = `This file has more than ${LIMITS.people.toLocaleString("en-US")} cards. Split it into smaller files and import them one at a time.`;

/** One line: line breaks and tabs become a space, other control characters go. Spaces inside are left as written. */
export const oneLine = (s: string): string => s.replace(/[\t\n\r\v\f\u0085\u2028\u2029]+/g, " ").replace(/[\p{Cc}\uFEFF]/gu, "").trim();
const manyLines = (s: string): string => s.replace(/\r\n?|[\u0085\u2028\u2029]/g, "\n").replace(/[^\P{Cc}\n\t]|\uFEFF/gu, "").trim();
/** Phones wrap copied numbers in marks that turn the reading direction. They are not part of a number or an address. */
const plainValue = (s: string): string => oneLine(s.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, ""));

/** At most `max` UTF-16 units, never half of a surrogate pair. */
export function cutTo(s: string, max: number): string {
  if (s.length <= max) return s;
  const last = s.charCodeAt(max - 1);
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max).trimEnd();
}

// ------------------------------------------------------------------ labels

const LABELS = new Map(Object.entries({
  work: "work", business: "work", home: "home", personal: "home", mobile: "mobile", cell: "mobile", cellular: "mobile", iphone: "mobile", pcs: "mobile",
  fax: "fax", homefax: "fax", workfax: "fax", otherfax: "fax", other: "other", main: "other", pager: "other", car: "other",
}));
/** A label another app wrote, as one of the plain words when it is one ("Work Fax" is "fax"), else as written. */
export function plainLabel(text: string): string {
  const s = oneLine(text).replace(/^\*\s*/, "");
  return LABELS.get(s.toLowerCase().replace(/[\s_-]+/g, "")) ?? s;
}
const typeLabel = (types: string[]): string => {
  const found = new Set(types.map((t) => LABELS.get(t.toLowerCase())));
  return ["mobile", "fax", "work", "home", "other"].find((l) => found.has(l)) ?? "";
};
/** An X-ABLabel. Apple's own words come wrapped (`_$!<HomePage>!$_`); the person's own come as typed. */
function appleLabel(text: string): string {
  const s = oneLine(text);
  if (!s.startsWith("_$!<") || !s.endsWith(">!$_") || s.length < 9) return s;
  const word = s.slice(4, -4);
  return LABELS.get(word.toLowerCase()) ?? word.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}
/** The label of a day, which starts with a capital when it is Apple's word ("Anniversary"). */
const appleDayLabel = (text: string): string => { const s = appleLabel(text); return s === oneLine(text) ? s : s.charAt(0).toUpperCase() + s.slice(1); };

// ------------------------------------------------------------------ names and addresses

const EAST_ASIAN = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]+$/u;
/** A name from its parts in the order people write it: "Dr. Asha Meera Rao", and family name first in Chinese, Japanese and Korean. */
export function nameFrom(p: { prefix?: string; given?: string; middle?: string; family?: string; suffix?: string }): string {
  const [prefix, given, middle, family, suffix] = [p.prefix, p.given, p.middle, p.family, p.suffix].map((s) => oneLine(s ?? ""));
  if (family && given && EAST_ASIAN.test(family) && EAST_ASIAN.test(given)) return [prefix, family + middle + given, suffix].filter(Boolean).join(" ");
  return [prefix, given, middle, family, suffix].filter(Boolean).join(" ");
}

export interface AddressParts { box?: string; extended?: string; street?: string; city?: string; region?: string; code?: string; country?: string }
/** Several lines as one, each trimmed of the comma it ended with. */
export function joinLines(s: string): string {
  if (!/[\r\n]/.test(s)) return s;
  return s.split(/[\r\n]/).map((l) => { let t = l.trim(); while (t.endsWith(",")) t = t.slice(0, -1).trimEnd(); return t; }).filter(Boolean).join(", ");
}
/** "12 Lake Road, Flat 4, Chennai, Tamil Nadu 600001, India". The postcode follows the region (or the town) without a comma. */
export function addressFrom(a: AddressParts): string {
  const t = (s?: string) => oneLine(joinLines(s ?? ""));
  const [city, region, code] = [t(a.city), t(a.region), t(a.code)];
  const place = region ? [city, [region, code].filter(Boolean).join(" ")] : [[city, code].filter(Boolean).join(" ")];
  return [t(a.box), t(a.street), t(a.extended), ...place, t(a.country)].filter(Boolean).join(", ");
}

// ------------------------------------------------------------------ days

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_WORDS: Record<string, number> = Object.fromEntries(
  ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
    .flatMap((w, i) => [[w, i + 1], [MONTHS[i], i + 1]] as [string, number][]).concat([["sept", 9]]),
);
const NUMERIC = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?\.?$/;

/** What a written day was read as. `unclear` says what could not be told from it. */
export interface DayRead { day?: YearDay; unclear?: "date" | "year" }
export type DayOrder = "day first" | "month first";

/** Years that stand for "no year": Apple's 1604, and the 0000 and 0001 of programs that had to write something. */
const noYear = (y: number): boolean => y === 1604 || y <= 1;
function realDay(month: number, day: number, year?: string): DayRead {
  const short = year !== undefined && year.length < 4;
  const y = year === undefined || short || noYear(Number(year)) ? undefined : Number(year);
  const longest = month === 2 ? (y === undefined || (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  if (month < 1 || month > 12 || day < 1 || day > longest) return { unclear: "date" };
  // "04-May-90" could be 1990 or 1890: the day is kept and the year is not.
  return { day: { month, day, ...(y === undefined ? {} : { year: y }) }, ...(short ? { unclear: "year" as const } : {}) };
}

/** Which way round "13/04/1990" is written, when the text itself shows it. */
export function dayOrderOf(text: string): DayOrder | undefined {
  const m = text.length > 40 ? null : NUMERIC.exec(text.trim());
  if (!m || (Number(m[1]) > 12) === (Number(m[2]) > 12)) return undefined;
  return Number(m[1]) > 12 ? "day first" : "month first";
}

/** A day as another app wrote it. "03/04/1990" is read only when `order` says which part is the day; nothing is guessed. */
export function readDay(text: string, order?: DayOrder): DayRead {
  let s = text.trim();
  if (s.length > 60) return { unclear: "date" };
  // A time after the date: 1985-05-04T00:00:00Z, 19850504T000000, 5/4/1985 0:00.
  s = s.replace(/^([\d/.-]{4,10})(?:T|\s+(?=\d{1,2}:)).*$/, "$1");
  // A spreadsheet's long date has the day of the week in front: "Friday, March 14, 1986".
  s = s.replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]{0,6}\.?,? +(?=\S)/i, "");
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return realDay(Number(m[2]), Number(m[3]), m[1]);
  m = /^--(\d{2})-?(\d{2})$/.exec(s);
  if (m) return realDay(Number(m[1]), Number(m[2]));
  m = NUMERIC.exec(s);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const way = dayOrderOf(s) ?? order;
    if (a !== b && !way) return { unclear: "date" };
    return way === "month first" ? realDay(a, b, m[3]) : realDay(b, a, m[3]);
  }
  // 4 May 1990, 4th May, 04-May-90; then May 4, 1990.
  m = /^(\d{1,2})(?:st|nd|rd|th)?[ .-]{1,2}(?:of )?([a-z]{3,9})\.?(?:[ ,-]{1,2}(\d{4}|\d{2}))?$/i.exec(s);
  if (m && MONTH_WORDS[m[2].toLowerCase()]) return realDay(MONTH_WORDS[m[2].toLowerCase()], Number(m[1]), m[3]);
  m = /^([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?(?:[ ,]{1,2}(\d{4}))?$/i.exec(s);
  if (m && MONTH_WORDS[m[1].toLowerCase()]) return realDay(MONTH_WORDS[m[1].toLowerCase()], Number(m[2]), m[3]);
  return { unclear: "date" };
}

// ------------------------------------------------------------------ one card, held to the limits

export type DetailList = "emails" | "phones" | "links" | "addresses";
type TextField = "name" | "nickname" | "company" | "role";

/** What a photo is counted as when the file has only its address on the web. */
export const LINKED_PHOTO = "linked photo";

/** Collects one card and, on `done`, adds it to `read` (or counts it as empty). Counts are the card's own until then. */
export class Card {
  private draft: Draft;
  private left = new Set<string>();
  private cuts = 0;
  constructor(private read: FileRead, fileName: string) {
    this.draft = { name: "", emails: [], phones: [], links: [], addresses: [], tags: [], dates: [], from: { kind: "file", name: fileName } };
  }
  private fit(s: string, max: number): string {
    if (s.length > max) this.cuts++;
    return cutTo(s, max);
  }
  /** A list that is full takes no more; the value is counted with the shortened ones. */
  private full(list: unknown[], max: number): boolean {
    if (list.length < max) return false;
    this.cuts++;
    return true;
  }
  /** A part of the card People does not keep, by a plain word. Counted once a card. */
  leave(word: string): void { this.left.add(word); }
  has(field: TextField): boolean { return Boolean(this.draft[field]); }
  text(field: TextField, value: string): void {
    const s = this.fit(oneLine(value), field === "name" ? LIMITS.name : LIMITS.short);
    if (s) this.draft[field] = s;
  }
  about(value: string): void {
    const s = this.fit(manyLines(value), LIMITS.about);
    if (s) this.draft.about = s;
  }
  detail(to: DetailList, value: string, label = ""): void {
    const v = this.fit(to === "addresses" ? oneLine(joinLines(value)) : plainValue(value), LIMITS.detail);
    const list = this.draft[to];
    if (!v || list.some((d) => d.value === v) || this.full(list, LIMITS.details)) return;
    const l = this.fit(oneLine(label), LIMITS.short);
    list.push(l ? { value: v, label: l } : { value: v });
  }
  /** The first picture of a card. A link to one is never followed. */
  picture(raw: () => string): void {
    const found = pictureIn(raw);
    if (found === "none") return;
    if (typeof found === "string") this.leave(found === "link" ? LINKED_PHOTO : "photo");
    else if (this.draft.picture) this.leave("second photo");
    else this.draft.picture = found;
  }
  /** Someone the card names, and what they are to the person on it. */
  related(name: string, word: string): void {
    const n = this.fit(plainValue(name), LIMITS.name), w = this.fit(fileWord(word), LIMITS.tag);
    if (!n) return;
    const list = this.draft.related ?? [];
    if (list.length >= LIMITS.linked) { this.cuts++; return; }
    addRelated(list, { name: n, word: w });
    this.draft.related = list;
  }
  /** Google's own groups ("myContacts", "* starred") are not words the person chose. */
  tag(value: string): void {
    const s = this.fit(oneLine(value), LIMITS.tag);
    if (!s || s.startsWith("* ") || s.toLowerCase() === "mycontacts") return;
    const { tags } = this.draft;
    if (!tags.some((t) => t.toLowerCase() === s.toLowerCase()) && !this.full(tags, LIMITS.tags)) tags.push(s);
  }
  /** A time zone by its name. "-05:00" says how far it was on the day of writing and not whether that changes in summer: left out and counted. */
  zone(value: string): void {
    const zone = zoneOf(oneLine(value));
    if (zone) this.draft.zone ??= zone; else this.leave("unclear time zone");
  }
  /** A birthday (no label) or a named day. A day that cannot be told is left out and counted. */
  day(read: DayRead, label?: string): void {
    if (read.unclear) this.leave(`unclear ${read.unclear}`);
    if (!read.day) return;
    if (label === undefined) { this.draft.birthday ??= read.day; return; }
    const { dates } = this.draft;
    const day: NamedDay = { ...read.day, label: this.fit(oneLine(label), LIMITS.short) || "Date" };
    if (dates.some((d) => d.label === day.label && d.month === day.month && d.day === day.day && d.year === day.year)) return;
    if (!this.full(dates, LIMITS.dates)) dates.push(day);
  }
  done(): void {
    const d = this.draft;
    // The email or the company says more than a number, so a number is the last to stand in for a name.
    if (!d.name) this.text("name", d.nickname ?? d.emails[0]?.value ?? d.company ?? d.phones[0]?.value ?? "");
    if (!d.name) { this.read.empty++; return; }
    this.read.drafts.push(d);
    this.read.shortened += this.cuts;
    for (const word of this.left) this.read.left[word] = (this.read.left[word] ?? 0) + 1;
  }
}

// ------------------------------------------------------------------ reading: lines

interface Prop { group: string; name: string; types: string[]; params: Record<string, string>; value: string; /** The value of a photo, as it stands in the file. */ raw?: () => string }

/** Splits at a separator that is not inside double quotes. */
function splitQuoted(s: string, sep: string): string[] {
  const out: string[] = [];
  let from = 0, quoted = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"') quoted = !quoted;
    else if (s[i] === sep && !quoted) { out.push(s.slice(from, i)); from = i + 1; }
  }
  out.push(s.slice(from));
  return out;
}

/** The colon that ends the name and its parameters: the first outside quotes, or the first of all when a quote is never closed. */
function colonOf(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) return i;
  }
  return line.indexOf(":");
}

/** `item1.TEL;TYPE=work,voice;PREF=1:+1 555 0100`, and the bare parameters of 2.1 (`TEL;WORK;VOICE:`). Null when it is no such line. */
function readLine(line: string): Prop | null {
  const colon = colonOf(line);
  if (colon < 1) return null;
  const [head, ...rest] = splitQuoted(line.slice(0, colon), ";");
  const dot = head.lastIndexOf(".");
  const prop: Prop = { group: dot < 0 ? "" : head.slice(0, dot).trim().toLowerCase(), name: head.slice(dot + 1).trim().toUpperCase(), types: [], params: {}, value: line.slice(colon + 1) };
  if (!prop.name) return null;
  for (const part of rest) {
    const eq = part.indexOf("=");
    const value = part.slice(eq + 1).replace(/"/g, "").trim();
    const key = eq < 0 ? (/^(quoted-printable|base64|8bit|7bit)$/i.test(value) ? "ENCODING" : "TYPE") : part.slice(0, eq).trim().toUpperCase();
    if (key === "TYPE") prop.types.push(...value.split(",").map((t) => t.trim()).filter(Boolean));
    else prop.params[key] ??= value;
  }
  return prop;
}

const decoders = new Map<string, TextDecoder | null>();
function decoderOf(charset: string): TextDecoder | null {
  const key = charset.toLowerCase();
  if (!decoders.has(key) && decoders.size < 50) {
    try { decoders.set(key, new TextDecoder(key, { fatal: true })); } catch { decoders.set(key, null); }
  }
  return decoders.get(key) ?? null;
}
/** Bytes as text: in the character set the file names, else UTF-8, else Latin-1 as Windows writes it, which any bytes are. */
export function decodeBytes(bytes: Uint8Array, charset = "utf-8"): string {
  for (const name of [charset, "utf-8"]) {
    try { const text = decoderOf(name)?.decode(bytes); if (text !== undefined) return text; } catch { /* not in this character set: try the next */ }
  }
  return new TextDecoder("windows-1252").decode(bytes);
}

function fromQuotedPrintable(s: string, charset?: string): string {
  if (!s.includes("=")) return s;
  const out: string[] = [];
  let bytes: number[] = [];
  const flush = () => { if (bytes.length) { out.push(decodeBytes(Uint8Array.from(bytes), charset)); bytes = []; } };
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    const hex = code === 61 ? s.slice(i + 1, i + 3) : "";
    if (/^[0-9a-f]{2}$/i.test(hex)) { bytes.push(Number.parseInt(hex, 16)); i += 2; }
    else if (code < 128) bytes.push(code);
    else { flush(); out.push(s[i]); }
  }
  flush();
  return out.join("");
}

/** `\n` is a line break; `\\`, `\,`, `\;` and Apple's `\:` are the character; any other backslash is itself. */
const unescapeText = (s: string): string => s.includes("\\") ? s.replace(/\\([\\,;:nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c)) : s;

const isQuotedPrintable = (p: Prop): boolean => /^q/i.test(p.params.ENCODING ?? "");
function textOf(p: Prop, raw = p.value): string {
  return unescapeText(isQuotedPrintable(p) ? fromQuotedPrintable(raw, p.params.CHARSET) : raw);
}
/** The parts of a structured value, split where the separator is not escaped, each then read as text. */
function partsOf(p: Prop, sep: ";" | ","): string[] {
  const out: string[] = [];
  let from = 0;
  for (let i = 0; i < p.value.length; i++) {
    if (p.value[i] === "\\") i++;
    else if (p.value[i] === sep) { out.push(p.value.slice(from, i)); from = i + 1; }
  }
  out.push(p.value.slice(from));
  return out.map((s) => textOf(p, s));
}

// ------------------------------------------------------------------ reading: cards

/** Parts People does not keep, by the word the person is told. They are skipped while reading. */
const LEFT: Record<string, string> = { SOUND: "sound", LOGO: "logo", KEY: "key", AGENT: "assistant's card" };
/** One person under a property of its own, as phones, Outlook, Evolution and KDE write it: X-SPOUSE, X-MS-MANAGER, X-KADDRESSBOOK-X-AssistantsName. */
const ONE_RELATED = /^X-(?:MS-|EVOLUTION-|KADDRESSBOOK-X-)?(SPOUSE|MANAGER|ASSISTANT|CHILD)(?:S?NAME)?$/;
/** Android's numbers for what someone is; 0 has a word beside it. */
const ANDROID_RELATED = ["", "assistant", "brother", "child", "partner", "father", "friend", "manager", "mother", "parent", "partner", "referred by", "relative", "sister", "partner"];
/** Chat names as older programs wrote them: a bare name under a property of its own. */
const CHAT: Record<string, [label: string, scheme: string]> = {
  "X-SKYPE": ["Skype", "skype:"], "X-SKYPE-USERNAME": ["Skype", "skype:"], "X-JABBER": ["Jabber", "xmpp:"], "X-GTALK": ["Google Talk", "xmpp:"], "X-GOOGLE-TALK": ["Google Talk", "xmpp:"],
  "X-AIM": ["AIM", "aim:"], "X-ICQ": ["ICQ", "icq:"], "X-YAHOO": ["Yahoo", "ymsgr:"], "X-MSN": ["MSN", "msnim:"], "X-QQ": ["QQ", "qq:"],
};
const NOT_A_SERVICE = new Set(["pref", "internet", "home", "work", "other", "personal", "business"]);

/** "tel:+1-555-555-0100;ext=12" as a person writes it. */
function phoneOf(value: string): string {
  if (!/^\s*tel:/i.test(value)) return value;
  const [number, ...rest] = value.trim().slice(4).split(";");
  const ext = rest.find((r) => /^ext=/i.test(r))?.slice(4);
  let plain = number;
  try { plain = decodeURIComponent(number); } catch { /* a stray percent sign: as written */ }
  return ext ? `${plain} ext. ${ext}` : plain;
}

function cardDay(p: Prop): DayRead {
  const read = readDay(textOf(p));
  const omitted = Number(p.params["X-APPLE-OMIT-YEAR"]);
  if (read.day?.year !== undefined && read.day.year === omitted) return { day: { month: read.day.month, day: read.day.day } };
  return read;
}

function fill(card: Card, props: Prop[]): void {
  const labels = new Map<string, string>();
  for (const p of props) if (p.name === "X-ABLABEL" && p.group) labels.set(p.group, textOf(p));
  const own = (p: Prop): string => appleLabel(labels.get(p.group) ?? "");
  const labelOf = (p: Prop): string => own(p) || typeLabel(p.types);
  const serviceOf = (p: Prop): string => own(p) || p.params["SERVICE-TYPE"] || p.params["X-SERVICE-TYPE"] || p.types.find((t) => !NOT_A_SERVICE.has(t.toLowerCase())) || typeLabel(p.types);
  const notes: string[] = [], titles: string[] = [], printed: Prop[] = [];
  let built = "", addresses = 0;

  for (const p of props) {
    if (p.name === "PHOTO") { if (p.raw) card.picture(p.raw); continue; }
    if (LEFT[p.name]) { card.leave(LEFT[p.name]); continue; }
    if (/^b/i.test(p.params.ENCODING ?? "")) { card.leave("unreadable text"); continue; }
    switch (p.name) {
      case "FN": if (!card.has("name")) card.text("name", textOf(p)); break;
      case "N": {
        const [family, given, middle, prefix, suffix] = partsOf(p, ";");
        built ||= nameFrom({ family, given, middle: middle?.replace(/,/g, " "), prefix, suffix });
        break;
      }
      case "NICKNAME": if (!card.has("nickname")) card.text("nickname", partsOf(p, ",").map(oneLine).filter(Boolean).join(", ")); break;
      case "EMAIL": card.detail("emails", textOf(p).replace(/^\s*mailto:/i, ""), labelOf(p)); break;
      case "TEL": card.detail("phones", phoneOf(textOf(p)), labelOf(p)); break;
      case "URL": card.detail("links", textOf(p), labelOf(p)); break;
      case "IMPP": card.detail("links", textOf(p), serviceOf(p)); break;
      case "SOCIALPROFILE": case "X-SOCIALPROFILE": {
        // Apple writes `x-apple:name` when it knows the person's name there and no address.
        const value = textOf(p);
        card.detail("links", /^x-apple:/i.test(value) ? p.params["X-USER"] || value.slice(8) : value, serviceOf(p));
        break;
      }
      case "ADR": {
        const [box, extended, street, city, region, code, country] = partsOf(p, ";");
        const line = addressFrom({ box, extended, street, city, region, code, country }) || unescapeText(p.params.LABEL ?? "");
        if (line) addresses++;
        card.detail("addresses", line, labelOf(p));
        break;
      }
      case "LABEL": printed.push(p); break;
      case "ORG": {
        // The department is dropped, and said so: a company that reads "Example Ltd, Design" on one card and
        // "Example Ltd" on the next is two companies to a person looking for everyone at one.
        const [company, ...units] = partsOf(p, ";").map(oneLine);
        if (units.some(Boolean)) card.leave("department");
        if (!card.has("company")) card.text("company", company);
        else if (company) card.leave("second company");
        break;
      }
      case "TITLE": case "ROLE": { const t = oneLine(textOf(p)); if (t && !titles.includes(t)) titles.push(t); break; }
      case "NOTE": notes.push(textOf(p)); break;
      case "CATEGORIES": for (const t of partsOf(p, ",")) card.tag(t); break;
      case "BDAY": if (p.value.trim()) card.day(cardDay(p)); break;
      case "ANNIVERSARY": case "X-ANNIVERSARY": case "X-MS-ANNIVERSARY": case "X-EVOLUTION-ANNIVERSARY": case "X-ABDATE":
        if (p.value.trim()) card.day(cardDay(p), appleDayLabel(labels.get(p.group) ?? "") || (p.name === "X-ABDATE" ? "Date" : "Anniversary"));
        break;
      case "RELATED": {
        // 4.0 can point at another card or an address instead of naming anyone. Such a pointer is no name to show.
        const name = textOf(p);
        if (p.params.VALUE?.toLowerCase() !== "text" && /^\s*(?:urn|uuid|https?|mailto|tel|data|file|cid|geo):/i.test(name)) { card.leave("unnamed connection"); break; }
        // "me" is the person's own other card.
        if (!p.types.some((t) => t.toLowerCase() === "me")) card.related(name, own(p) || relatedWord(p.types));
        break;
      }
      case "X-ABRELATEDNAMES": card.related(textOf(p), own(p) || relatedWord(p.types)); break;
      case "TZ": if (p.value.trim()) card.zone(textOf(p)); break;
      case "X-ANDROID-CUSTOM": {
        const [kind, value = "", type, label] = partsOf(p, ";");
        if (kind.endsWith("/nickname") && !card.has("nickname")) card.text("nickname", value);
        if (kind.endsWith("/relation")) card.related(value, ANDROID_RELATED[Number(type)] || label || "");
        if (kind.endsWith("/contact_event") && value) card.day(readDay(value), type === "3" ? undefined : type === "1" ? "Anniversary" : label || "Date");
        break;
      }
      default:
        if (ONE_RELATED.test(p.name)) card.related(textOf(p), ONE_RELATED.exec(p.name)?.[1].toLowerCase() ?? "");
        else if (CHAT[p.name]) { const [label, scheme] = CHAT[p.name]; const name = oneLine(textOf(p)); if (name) card.detail("links", scheme + name, label); }
    }
  }
  if (!card.has("name")) card.text("name", built);
  if (titles.length) card.text("role", titles.join(", "));
  if (notes.length) card.about(notes.join("\n"));
  // LABEL is the printed form of an ADR beside it. It is read only when there is no ADR to read.
  if (!addresses) for (const p of printed) card.detail("addresses", textOf(p), labelOf(p));
}

/** The first type that says something. */
const relatedWord = (types: string[]): string => types.map(fileWord).find(Boolean) ?? "";

const isGroup = (props: Prop[]): boolean => props.some((p) => (p.name === "KIND" || p.name === "X-ADDRESSBOOKSERVER-KIND") && p.value.trim().toLowerCase() === "group");

const BASE64_LINE = /^[A-Za-z0-9+/]+={0,2}[ \t]*$/;

export function readVcard(text: string, fileName: string): FileRead {
  const read = nothingRead();
  let props: Prop[] | null = null;
  let cards = 0, nested = 0, tooMany = false;

  const close = () => {
    if (!props) return;
    if (isGroup(props)) read.left.group = (read.left.group ?? 0) + 1;
    else { const card = new Card(read, fileName); fill(card, props); card.done(); }
    props = null;
  };
  const take = (line: string, raw?: () => string) => {
    const p = readLine(line);
    if (!p) return;
    if (raw) p.raw = raw;
    const mark = (p.name === "BEGIN" || p.name === "END") && p.value.trim().toUpperCase() === "VCARD" ? p.name : "";
    if (mark === "BEGIN") {
      // 2.1 puts a whole card inside AGENT. Any other BEGIN inside a card means that the END was lost.
      if (props && (nested || props.at(-1)?.name === "AGENT")) { nested++; return; }
      close();
      if (++cards > LIMITS.people) { tooMany = true; return; }
      props = [];
    } else if (mark === "END") { if (nested) nested--; else close(); }
    else if (props && !nested) props.push(p);
  };

  // One logical line is gathered from its folded pieces: a piece that starts with a space goes on from the one before, and
  // so does the piece after a quoted-printable "=" at the end. Of a photo only the start is gathered, and where its value stands.
  let pieces: string[] = [], quoted = false, media = false, valued = false, from = 0, to = 0;
  const flush = () => {
    if (pieces.length) { const [a, b] = [from, to]; take(pieces.join(""), media && valued ? () => text.slice(a, b) : undefined); }
    pieces = [];
  };
  /** `end`: where the piece ends in the text. */
  const add = (piece: string, end: number) => {
    if (media && valued) { to = end; return; }
    const colon = media ? piece.indexOf(":") : -1;
    if (colon < 0) { pieces.push(piece); return; }
    valued = true;
    from = end - piece.length + colon + 1;
    to = end;
    pieces.push(piece.slice(0, colon + 1));
  };
  const breaks = /\r\n|\n|\r/g;
  for (let at = 0; at <= text.length && !tooMany;) {
    const end = breaks.exec(text), stop = end ? end.index : text.length;
    const line = text.slice(at, stop);
    at = end ? breaks.lastIndex : text.length + 1;
    const last = quoted && pieces.length ? pieces[pieces.length - 1].trimEnd() : "";
    const soft = last.endsWith("=");
    if (soft) pieces[pieces.length - 1] = last.slice(0, -1);
    // A last "=" that had nothing to join is followed by an empty line, or by the end of the card.
    if (soft && line && !/^END:VCARD\s*$/i.test(line)) pieces.push(line);
    else if ((line[0] === " " || line[0] === "\t") && pieces.length) add(line.slice(1), stop);
    // 2.1 may go on with a photo at the very start of a line. No other line is without a colon.
    else if (media && valued && BASE64_LINE.test(line)) add(line, stop);
    else {
      flush();
      if (!line) continue;
      const head = line.slice(0, 200);
      media = /^(?:[\w-]+\.)?(?:PHOTO|SOUND|LOGO|KEY)[;:]/i.test(head);
      quoted = !media && /^[^:]*QUOTED-PRINTABLE/i.test(head);
      valued = false;
      add(line, stop);
    }
  }
  flush();
  if (tooMany) return nothingRead(TOO_MANY);
  close();
  return cards ? read : nothingRead("There are no contact cards in this file. Export your contacts again as a vCard (.vcf) or CSV file.");
}

// ------------------------------------------------------------------ writing

const escapeText = (s: string): string => manyLines(s).replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");
/** An address on the web is not text: a comma in it is left alone, so that an app which does not unescape still opens it. */
const escapeLink = (s: string): string => oneLine(s).replace(/\\/g, "\\\\");

/** One line folded to at most 75 bytes, never inside a character. The lines after the first start with a space. */
function fold(line: string): string {
  if (line.length <= 25) return line;
  const out: string[] = [];
  // Plain ASCII, as a photo is: every character is one byte.
  if (/^[\x20-\x7e]*$/.test(line)) {
    out.push(line.slice(0, 75));
    for (let i = 75; i < line.length; i += 74) out.push(line.slice(i, i + 74));
    return out.join("\r\n ");
  }
  let from = 0, size = 0, i = 0;
  while (i < line.length) {
    const code = line.codePointAt(i) ?? 0;
    const bytes = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (size + bytes > 75) { out.push(line.slice(from, i)); from = i; size = 1; }
    size += bytes;
    i += code > 0xffff ? 2 : 1;
  }
  out.push(line.slice(from));
  return out.join("\r\n ");
}

const two = (n: number): string => String(n).padStart(2, "0");
const dayValue = (d: YearDay): string => d.year === undefined ? `;X-APPLE-OMIT-YEAR=1604:1604-${two(d.month)}-${two(d.day)}` : `:${String(d.year).padStart(4, "0")}-${two(d.month)}-${two(d.day)}`;

const TYPES = new Map([["work", "WORK"], ["home", "HOME"]]);
const PHONE_TYPES = new Map([...TYPES, ["mobile", "CELL"], ["fax", "FAX"]]);
const APPLE_WORDS = new Map([["other", "_$!<Other>!$_"], ["Anniversary", "_$!<Anniversary>!$_"]]);
/** Words Apple has of its own, which an iPhone then shows in its language. */
const APPLE_RELATED = new Map(["Partner", "Parent", "Child", "Friend", "Manager", "Assistant", "Mother", "Father", "Sister", "Brother"].map((w) => [w.toLowerCase(), `_$!<${w}>!$_`]));

/**
 * The people as one vCard 3.0 file. Reading it back gives the same cards, but for `starred` (see the top).
 * `short` is for a code to scan, where every byte makes the squares smaller: no PRODID, no folded lines, and a label only
 * when the format has a word for it. `relatedTo`: the names of who someone is connected to, and `photoOf`: their photo as a
 * `data:` address. Neither ever goes in a code.
 */
export function writeVcard(people: Contact[], short = false, relatedTo?: (c: Contact) => readonly Related[], photoOf?: (c: Contact) => string | undefined): string {
  const out: string[] = [];
  for (const c of people) {
    let items = 0;
    /** A line under a label of the person's own: `item1.NAME…` and `item1.X-ABLabel:…`. */
    const labelled = (line: string, label: string, words = APPLE_WORDS) => { items++; out.push(`item${items}.${line}`, `item${items}.X-ABLabel:${words.get(label) ?? escapeText(oneLine(label))}`); };
    const details = (list: Detail[], name: string, value: (s: string) => string, types = TYPES, always = "") => {
      for (const d of list) {
        const type = d.label === undefined ? "" : (types.get(d.label) ?? "");
        const line = `${name}${always}${type && `;TYPE=${type}`}:${value(d.value)}`;
        if (d.label && !type && !short) labelled(line, d.label); else out.push(line);
      }
    };
    const name = escapeText(oneLine(c.name));
    out.push("BEGIN:VCARD", "VERSION:3.0", ...(short ? [] : ["PRODID:-//Mini//People//EN"]), `N:;${name};;;`, `FN:${name}`);
    if (c.nickname) out.push(`NICKNAME:${escapeText(oneLine(c.nickname))}`);
    if (c.company) out.push(`ORG:${escapeText(oneLine(c.company))}`);
    if (c.role) out.push(`TITLE:${escapeText(oneLine(c.role))}`);
    details(c.emails, "EMAIL", (s) => escapeText(oneLine(s)), TYPES, short ? "" : ";TYPE=INTERNET");
    details(c.phones, "TEL", (s) => escapeText(oneLine(s)), PHONE_TYPES);
    details(c.links, "URL", escapeLink);
    // The address is one line here, so it goes whole in the street part. Taking it apart would be a guess.
    details(c.addresses, "ADR", (s) => `;;${escapeText(oneLine(s))};;;;`);
    if (c.birthday) out.push(`BDAY${dayValue(c.birthday)}`);
    for (const d of c.dates) labelled(`X-ABDATE${dayValue(d)}`, d.label);
    for (const r of short ? [] : relatedTo?.(c) ?? []) {
      const line = `X-ABRELATEDNAMES:${escapeText(oneLine(r.name))}`;
      if (r.word) labelled(line, r.word, APPLE_RELATED); else out.push(line);
    }
    // In 3.0 a TZ is an offset unless it says that it is text.
    if (c.zone) out.push(`TZ;VALUE=text:${escapeText(c.zone)}`);
    if (c.about) out.push(`NOTE:${escapeText(c.about)}`);
    if (c.tags.length) out.push(`CATEGORIES:${c.tags.map((t) => escapeText(oneLine(t))).join(",")}`);
    const photo = short ? undefined : /^data:image\/(\w+);base64,(.+)$/.exec(photoOf?.(c) ?? "");
    if (photo) out.push(`PHOTO;ENCODING=b;TYPE=${photo[1].toUpperCase()}:${photo[2]}`);
    out.push("END:VCARD");
  }
  return out.map((l) => `${short ? l : fold(l)}\r\n`).join("");
}
