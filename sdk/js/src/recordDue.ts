// When a record of a made app is due, who should hear of it and in which words (docs/design/made-app-due-dates.md). Mini's window
// tells each person with it (ui/shell/src/state/recordDue.ts), and the app's own page says with it what Mini will do
// (teamRecordsPage.ts). All of it is read from the table's declaration and the record, which a teammate may have written. Pure.
import { isArchived } from "@mini/types/archivedRecords";
import { doneIn, saysDone, saysDropped, saysWhose, statusFieldOf } from "@mini/types/recordLinks";
import { numberIn } from "./teamNumbers";
import { saysWho } from "./whoWords";

/** A field as the app declares it. The page knows no options. */
export interface DueFieldFrom { name: string; type: string; words?: string; options?: readonly string[]; /** What its options were called before. */ was?: Readonly<Record<string, string>> }
export interface DueTable { one: string; title: string; fields: readonly DueFieldFrom[] }
export interface Person { id: string; name: string }

/** How many days before a person wants to hear: 0 is on the day. -1: never. */
export type Lead = 0 | 1 | 7 | -1;
export const LEADS: readonly Lead[] = [0, 1, 7, -1];
export const isLead = (v: unknown): v is Lead => LEADS.includes(v as Lead);

export interface Due {
  field: string;
  /** "due", "due back", "next contact"; "" for a plain date. */
  words: string;
  /** As the record has it: `2026-12-31`, or `2026-12-31T15:00`. */
  value: string;
  /** Nobody asked for this one: its name says that something has to be done by then. The others are told only to who asks. */
  sure: boolean;
}

const HOUR = 9, LATE_DAYS = 3;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "") : "");
const split = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();

const STRONG = /\b(?:due|deadline|expires?|expiry|expiration|renews?|renewal|follow ?up|remind|reminder)\b/;
const SOON = /\b(?:next|until|by|cancel|goes out|publish|deliver|delivery|look again|target|ends?|end date)\b/;
/** What has happened, or only says when something begins. */
const PAST = /\b(?:last|previous|created|added|bought|purchased|paid|received|returned|signed|sent|applied|decided|born|birth|birthday|met|starts?|started|begins?|began|from|since|closed|done|completed|finished|delivered|published|issued|joined|hired|made|updated|opened|reported|requested|approved|assigned|taken|lent|borrowed|logged)\b/;
/**
 * The same in the languages an app made in Builder may be in (recordLinks.ts), as the name of the whole field: what is due, what runs out, and
 * what somebody wants to come back to. An accent may be missing: a name in an app's data has none. Such a date is said with the English word.
 */
const ELSEWHERE: readonly (readonly [string, RegExp])[] = [
  ["due", new RegExp(`^(?:${[
    "fa?e?llig(?: am| bis| zum)?|falligkeit|fa?e?lligkeitsdatum|frist|abgabe(?:termin|datum|frist)?|stichtag|zu erledigen bis|bis(?: wann)?",
    "echeance|date d ?echeance|date limite|a faire (?:pour|avant)(?: le)?|a rendre(?: le)?|pour le",
    "vence(?: el| em)?|(?:fecha de |data de )?venc?imi?ento|(?:fecha|data) limite|plazo|prazo|fecha de entrega|data de entrega|para el",
    "scadenza|data di scadenza|scade(?: il)?|entro(?: il)?|termine",
    "vervaldatum|uiterlijk|uiterste datum|inleverdatum",
    "forfaller|forfallodatum|forfalder|forfaldsdato|forfallsdato|sista dag|seneste dato|klart? senast",
    "termin (?:platnosci|wykonania|oddania)|do kiedy",
    "son tarih|vade(?: tarihi)?|teslim tarihi|bitis tarihi",
    "срок(?: сдачи| исполнения| оплаты)?|крайний срок|дедлайн|выполнить до",
    "tenggat(?: waktu)?|jatuh tempo|batas waktu",
    "han|han chot|den han|ngay den han|ngay het han|thoi han",
    "नियत तारीख|नियत तिथि|अंतिम तिथि|अंतिम तारीख|देय तिथि|समय सीमा",
    "கடைசி தேதி|காலக்கெடு|இறுதி தேதி|முடிக்க வேண்டிய தேதி",
    "గడువు|గడువు తేదీ|చివరి తేదీ",
    "تاريخ الاستحقاق|الاستحقاق|الموعد النهائي|آخر موعد|موعد التسليم",
    "期限|期限日|締切|締切日|締め切り|期日|納期|提出日",
    "마감|마감일|기한|납기|납기일",
    "截止|截止日期|截止日|到期|到期日|到期日期|期限|限期|交付日期",
  ].join("|")})$`, "u")],
  ["expires", new RegExp(`^(?:${[
    "la?e?uft ab(?: am)?|ablauf(?:datum)?|gultig bis|gueltig bis|expire(?: le)?|(?:date d ?)?expiration|valable jusqu ?au|caduca(?: el)?|(?:fecha de )?caducidad|valid[oa] hasta|expira(?: em)?|validade|valid[oa] ate|data de validade",
    "valido fino al?|verloopt(?: op)?|geldig tot|utgar|utloper|udlober|giltig till|gyldig til|wygasa|wazn[eya] do|gecerlilik(?: tarihi)?|истекает|действует до|годен до|kedaluwarsa|berlaku hingga|berlaku sampai|het han",
    "समाप्ति तिथि|காலாவதி தேதி|గడువు ముగింపు|تاريخ الانتهاء|ينتهي في|صالح حتى|有効期限|만료|만료일|유효기간|有效期|有效期至|失效日期",
  ].join("|")})$`, "u")],
  ["follow up", new RegExp(`^(?:${[
    "wiedervorlage|erinnerung|nachfassen(?: am)?|na?e?chster kontakt|relance|rappel(?: le)?|prochain contact|prochaine relance|recordatorio|seguimiento|proximo contacto|lembrete|proximo contato|promemoria|prossimo contatto|sollecito",
    "herinnering|volgend contact|paminnelse|nasta kontakt|nasta uppfoljning|naeste kontakt|neste kontakt|przypomnienie|nastepny kontakt|hatirlatma|sonraki gorusme|напоминание|следующий контакт|pengingat|tindak lanjut|nhac(?: lai)?",
    "अनुस्मारक|अगला संपर्क|நினைவூட்டல்|అనుస్మారకం|تذكير|المتابعة|次回連絡|リマインド|리마인더|다음 연락|提醒|下次联系|跟进",
  ].join("|")})$`, "u")],
];
/** Latin letters with nothing on them. Other scripts stay whole. */
const bareName = (s: string): string => s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[\s_'’-]+/g, " ").trim().toLowerCase().replace(/ß/g, "ss").replace(/đ/g, "d").replace(/ı/g, "i").replace(/ł/g, "l").replace(/ø/g, "o")
  .replace(/[a-zÀ-ɏḀ-ỿ]\p{M}*/gu, (c) => c.normalize("NFD").replace(/\p{M}+/gu, "")).normalize("NFC");
const elsewhere = (f: DueFieldFrom): string | undefined => { const names = [f.name, f.words ?? ""].map(bareName); return ELSEWHERE.find(([, are]) => names.some((n) => are.test(n)))?.[0]; };
const isDate = (f: DueFieldFrom): boolean => f.type === "date" || f.type === "datetime";
const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/, TIME = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d$/;

/** Whether a table keeps dates a person can be reminded of, and which of them say so themselves. */
export function dueFieldsOf(t: Pick<DueTable, "fields">): { name: string; words: string; sure: boolean }[] {
  const away = t.fields.some((f) => isDate(f) && split(f.name) === "from");
  return t.fields.filter(isDate).flatMap((f) => {
    const said = split(f.name), strong = STRONG.test(said), other = strong ? undefined : elsewhere(f);
    if (other) return [{ name: f.name, words: other, sure: true }];
    if (!strong && PAST.test(said)) return [];
    // An event that ends at three o'clock is not due at three, and nobody has to do anything on the last day of a holiday.
    const sure = strong || (SOON.test(said) && !(f.type === "datetime" && /\bends?\b/.test(said)) && !(away && said === "until"));
    const words = split(f.name).replace(/^(\w+) next$/, "next $1").replace(/^(?:date|day|when|time)$|\s+(?:date|day|on|at|time)$/g, "").replace(/^(?:date|day)\s+/, "").replace(/^next$/, "").trim();
    return [{ name: f.name, words, sure }];
  });
}

/** An answer that means nothing is left to do, beyond the work being done (recordLinks.ts `saysDone`). */
const OVER = /^(?:expired|retired|sold)$/;
const STATUS = /^(?:status|state|stage|progress|step|column)$/;
const over = (f: DueFieldFrom, v: unknown): boolean => typeof v === "string" && (doneIn(f, v) || saysDropped(v) || OVER.test(split(v)));
/** The record says itself that its work is finished: its status, a tick called done or returned, or the day that happened. */
export function isFinished(t: Pick<DueTable, "fields">, value: Record<string, unknown>): boolean {
  const said = t.fields.filter((f) => f.type === "choice" && STATUS.test(split(f.name))), one = statusFieldOf(t.fields);
  const choice = said.length > 0 || one?.kind === "choice";
  const from = said.length ? said : one ? t.fields.filter((f) => f.name === one.name) : t.fields.filter((f) => f.type === "choice" && !f.options);
  if (from.some((f) => (f.type === "choice" ? over(f, value[f.name]) : value[f.name] === true))) return true;
  // "Paid" is not the end of an order that has a status of its own.
  return t.fields.some((f) => saysDone(split(f.name).replace(/\s+(?:date|day|on|at)$/, "")) && (f.type === "yesno" ? !choice && value[f.name] === true : isDate(f) && typeof value[f.name] === "string" && value[f.name] !== ""));
}

/** The dates of one record that are still ahead of somebody. Samples (`demo`) are nobody's work, and an archived one is out of the way. */
export function duesOf(t: DueTable, value: unknown): Due[] {
  if (!isObject(value) || value.demo === true || isArchived(value) || isFinished(t, value)) return [];
  return dueFieldsOf(t).flatMap((f) => {
    const v = value[f.name];
    return typeof v === "string" && (DATE.test(v) || TIME.test(v)) && dayOf(v) ? [{ field: f.name, words: f.words, value: v, sure: f.sure }] : [];
  });
}

const plain = (s: string): string => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
/** Whose work it is, before who only looks at it or wrote it down. */
const OWNS = /\b(?:owner|assignee|assigned|responsible|who|lead|teammate|taken|with)\b/;
const namesIn = (v: unknown): string[] => (typeof v === "string" ? (v.length <= 400 ? [v, ...v.split(/\s*(?:[,;/&\n]|\band\b)\s*/i)] : []) : Array.isArray(v) ? v.slice(0, 40).filter((x): x is string => typeof x === "string") : isObject(v) ? namesIn(v.name) : []).map(plain).filter(Boolean);

/** Whom a record names: as the one doing it, else in another field for a person. Two people with one name are both meant, since the record cannot tell them apart. */
export function whoNamed(t: Pick<DueTable, "fields">, value: unknown, people: readonly Person[]): Person[] {
  if (!isObject(value)) return [];
  const owns = (f: DueFieldFrom): boolean => OWNS.test(split(f.name)) || saysWhose(split(f.name)) || saysWhose(f.words ?? "");
  const fields = t.fields.filter((f) => !isDate(f) && (saysWho(f.name) || owns(f))), first = fields.filter(owns);
  const named = (some: readonly DueFieldFrom[]): Person[] => {
    const names = new Set(some.flatMap((f) => namesIn(value[f.name])));
    return people.filter((p) => {
      const full = plain(p.name), short = full.split(" ")[0] ?? "";
      return !!full && (names.has(full) || (names.has(short) && people.filter((o) => plain(o.name).split(" ")[0] === short).length === 1));
    });
  };
  const own = named(first);
  return own.length ? own : named(fields.filter((f) => !first.includes(f)));
}
/** Who should hear that a record is due: whoever it names, else who added it. Each person once, whatever says their name. */
export function whoHears(t: Pick<DueTable, "fields">, value: unknown, people: readonly Person[]): Person[] {
  const named = whoNamed(t, value, people);
  return named.length || !isObject(value) ? named : people.filter((p) => p.id === value.addedById);
}

/** The start of the day it is due, where the person is. Null for a day no calendar has. */
export function dayOf(value: string): Date | null {
  const [y = 0, m = 0, d = 0] = value.slice(0, 10).split("-").map(Number), at = new Date(y, m - 1, d);
  return at.getMonth() === m - 1 && at.getDate() === d ? at : null;
}
const later = (day: Date, days: number, hour = 0): Date => new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, hour);
/** When the person wants to hear, and until when it is still news. A time is said an hour before, a day at nine. Null: never. */
export function tellTimes(due: Pick<Due, "value">, lead: Lead): { from: number; until: number } | null {
  const day = dayOf(due.value);
  if (!day || lead < 0) return null;
  const time = TIME.test(due.value) ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(due.value.slice(11, 13)), Number(due.value.slice(14, 16))).getTime() : null;
  return { from: lead === 0 && time !== null ? time - 3_600_000 : later(day, -lead, HOUR).getTime(), until: later(day, LATE_DAYS + 1).getTime() };
}
/** What a person hears without having asked: on the day, of a date that says it is due. */
export const usualLead = (due: Pick<Due, "sure">): Lead => (due.sure ? 0 : -1);

const between = (a: Date, b: Date): number => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86_400_000);
const clock = (value: string): string => new Date(2000, 0, 1, Number(value.slice(11, 13)), Number(value.slice(14, 16))).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const GONE: Readonly<Record<string, string>> = { expires: "expired", ends: "ended", renews: "renewed" };
/** "due today", "due back on Fri, 2 Jan", "deadline tomorrow at 15:00", "was due yesterday". */
export function dueWords(due: Pick<Due, "words" | "value">, now: Date): string {
  const day = dayOf(due.value) ?? now, n = between(now, day), past = n < 0;
  const when = n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : `on ${day.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", ...(day.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) })}`;
  const says = !past ? due.words : (GONE[due.words] ?? (/^due\b/.test(due.words) ? `was ${due.words}` : due.words));
  return `${/\bby$/.test(says) ? `${says} ${when.replace(/^on /, "")}` : says ? `${says} ${when}` : when}${TIME.test(due.value) ? ` at ${clock(due.value)}` : ""}`;
}
/**
 * What the page of a record says of it: "Due tomorrow. Mini reminds Ben on the day." Null without a date that says it is due. Only
 * teammates the record names are said: what this person is told is their own choice, which the page does not know.
 */
export function dueLine(t: DueTable, value: unknown, people: readonly Person[], me: string, now: Date): string | null {
  const due = duesOf(t, value).filter((d) => d.sure).sort((a, b) => a.value.localeCompare(b.value))[0];
  if (!due) return null;
  const says = dueWords(due, now), names = (dayOf(due.value)?.getTime() ?? 0) + 86_400_000 > now.getTime() ? whoNamed(t, value, people).filter((p) => p.id !== me).map((p) => p.name.split(" ")[0] || p.name) : [];
  const who = names.length > 2 ? `${names[0]} and ${names.length - 1} others` : names.join(" and ");
  return `${says.charAt(0).toUpperCase()}${says.slice(1)}.${who ? ` Mini reminds ${who} on the day.` : ""}`;
}
/** What the record is called, as one short line. */
export const dueTitle = (t: Pick<DueTable, "one" | "title">, value: unknown): string => line(isObject(value) ? [numberIn(value), value[t.title]].filter((x) => typeof x === "string" && x).join(" ") : "", 120) || `${t.one.charAt(0).toUpperCase()}${t.one.slice(1)} without a name`;

/** A short name for a text: told apart from the others of one person, and it says nothing of what it stands for. */
export function markOf(...parts: readonly (string | number)[]): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of parts.join("\u0000")) {
    const c = ch.codePointAt(0) ?? 0;
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
