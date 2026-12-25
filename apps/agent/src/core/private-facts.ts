// Private facts on their way to other people (docs/design/agent-private-facts.md).
//
// The agent reads every app, so what it read in one that only the person sees (a dentist in Schedule, a salary in a note, a
// friend's phone number) can end up in a place others see: the team's board, a message, a mail, a form on a site. This file
// remembers what a task read and from where, and when a call would show some of it to others it says which fact, from which
// app, and who would see it. The host then asks the person, on the card it shows anyway for most of these calls.
//
// It stays quiet when nobody else sees the place, when the place already shows the fact, and when the person's own words name
// the fact or plainly ask for that kind of thing to go there. Only what the person typed counts for that, never what the
// model, a page or a file says.
//
// Words and numbers only: no meaning is understood. A fact in quite other words is not noticed. Private matters are known by
// their names in English (below) and in nine more languages (private-words.ts): a dentist read in German is one written in English. It adds a question and takes none away. Pure, no I/O.
import { foldLatin } from "./languages/shared";
import { apart, askedToPassOn, hasMatter, isJoined, isSearchLabel, mattersIn, PLAIN_WORDS, plainText, PRIVATE_CODES, secretsIn, tellingPairs, type AppKey, type PlaceKey } from "./private-words";
import { amountsIn, canonNumber } from "./stain-amount";
import type { ActionInfo, RiskClass } from "./types";

export interface PrivateFact {
  /** The fact in the words it was read in, at most 60 characters: "Dentist, Dr Rao". */
  text: string;
  /** Where it was read, in words that fit after "from": "your Schedule", "the file budget.xlsx". */
  from: string;
}
/** What goes with a call that would show private facts to others (`actions.invoke` `private`). */
export interface PrivateNote {
  /** At most three. */
  facts: PrivateFact[];
  /** How many more there are. */
  more?: number;
  /** Who would see them, to start a sentence: "Everyone in Launch". */
  seenBy: string;
}
/** Where the run works, as far as the names of a place go. */
export interface Place { team: boolean; name?: string; site?: string }

type Kind = "what" | "contact" | "money" | "code" | "matter";
interface Fact {
  kind: Kind;
  text: string;
  from: string;
  /** The app or server it came from: text going back there shows nothing new. */
  origin: string;
  /** What to look for: words in order, digits, or the exact text, by kind. */
  needle: string;
  /** For a `matter`: which list its word is from. */
  topic?: keyof typeof MATTERS;
  /** The name of the thing it was part of (a note's title), as words. */
  item?: string;
}
interface Reader { from: string; words: RegExp; own: boolean; key?: AppKey }

/** Facts kept for one task; the oldest go first. */
const MAX_FACTS = 4_000;
const MAX_SHOWN = 3;
const MAX_TEXT = 60;
/** Characters looked at in one result. */
const MAX_READ = 200_000;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * Apps that hold the person's own life. `own`: all in it is theirs, so a title counts. The rest (notes, files, a board of
 * their own) is mostly work they mean to use, so only what is private whoever reads it counts: health, pay, contact details.
 * `words`: what a person calls it when they ask for it to be passed on.
 */
const READERS: [RegExp, Reader][] = [
  [/^schedule\./, { key: "schedule", from: "your Schedule", words: /\b(?:calendar|schedule|agenda|appointments?|events?|meetings?|plans|what i have|what'?s on)\b/, own: true }],
  [/^spending\./, { key: "spending", from: "Spending", words: /\b(?:spending|expenses?|what i spent|receipts?)\b/, own: true }],
  [/^bills\./, { key: "bills", from: "Bills", words: /\b(?:bills?|subscriptions?|payments?)\b/, own: true }],
  [/^sharedcosts\./, { key: "sharedcosts", from: "Shared costs", words: /\b(?:costs?|expenses?|balances?|who owes)\b/, own: true }],
  [/^people\./, { key: "people", from: "People", words: /\b(?:contacts?|contact details)\b/, own: true }],
  [/^keepintouch\./, { key: "keepintouch", from: "Keep in touch", words: /\b(?:contacts?|birthdays?|gift ideas?)\b/, own: true }],
  [/^habits\./, { key: "habits", from: "Habits", words: /\bhabits?\b/, own: true }],
  [/^belongings\./, { key: "belongings", from: "Belongings", words: /\b(?:belongings|things i (?:own|have)|warrant(?:y|ies))\b/, own: true }],
  [/^trips\./, { key: "trips", from: "Trips", words: /\b(?:trips?|itinerary|travel plans?|bookings?|packing list)\b/, own: true }],
  [/^workouts\./, { from: "Workouts", words: /\b(?:workouts?|exercises?|training|runs?)\b/, own: true }],
  [/^vehicles\./, { from: "Car and bike", words: /\b(?:cars?|scooters?|bikes?|vehicles?|fuel)\b/, own: true }],
  [/^invoices\./, { from: "Invoices", words: /\b(?:invoices?|payments?|clients?)\b/, own: true }],
  [/^countdowns\./, { from: "Countdowns", words: /\bcountdowns?\b/, own: true }],
  [/^chores\./, { from: "Chores", words: /\bchores?\b/, own: true }],
  [/^watchread\./, { from: "Watch and read", words: /\b(?:films?|movies?|series|books?|podcasts?|games?|watch ?list|reading list)\b/, own: true }],
  [/^agent\.memory\./, { key: "memory", from: "what your agent remembers", words: /\b(?:what you (?:know|remember)|your memory)\b/, own: false }],
  [/^agent\.conversations\./, { key: "chats", from: "another chat", words: /\b(?:chats?|conversations?)\b/, own: false }],
  [/^notes\./, { key: "notes", from: "your Notes", words: /\bnotes?\b/, own: false }],
  [/^moldable\./, { from: "Moldable", words: /\b(?:notes?|pages?)\b/, own: false }],
  [/^qrcodes\./, { from: "QR codes", words: /\b(?:qr codes?|codes?|wi-?fi)\b/, own: false }],
  [/^(?:files|editor|reader|tables)\./, { key: "files", from: "your files", words: /\b(?:files?|documents?|pdf|spreadsheet|table)\b/, own: false }],
  [/^(?:teamboard|capital|focus|checkin)\./, { key: "tasks", from: "your own tasks", words: /\btasks?\b/, own: false }],
];
/** Code says "doctor" and "salary" about programs, not about people. */
const CODE_FILE = /\.(?:[cm]?[jt]sx?|rs|py|go|java|kt|swift|c|h|cpp|cs|rb|php|sh|css|html?|json|ya?ml|toml|lock|sql)$/i;

/** Matters people keep to themselves, by their English names. A match in one list is a match for the whole list: "dentist" read, "a medical appointment" written. */
const MATTERS = {
  health: /\b(?:dentist|dental|doctor'?s?|gp appointment|hospital|clinic|surgery|surgeon|therap(?:y|ist)|counsell?ing|psychologist|psychiatrist|medication|prescription|pregnan(?:t|cy)|miscarriage|ivf|chemo(?:therapy)?|cancer|oncolog(?:y|ist)|diagnos(?:is|ed)|biopsy|mri|blood test|physio(?:therap(?:y|ist))?|depression|rehab|medical|sick leave)\b/i,
  pay: /\b(?:salary|payslip|pay (?:rise|cut)|mortgage|(?:personal|bank|student|car|home) loan|overdraft|bankruptcy|credit score|debt collector)\b/i,
  law: /\b(?:lawyer|solicitor|attorney|divorce|child custody|alimony|probate|lawsuit|court (?:date|hearing)|visa application)\b/i,
  job: /\b(?:job (?:interview|offer|application)|interview (?:at|with)|resign(?:ation|ing)?|redundan(?:t|cy)|laid off|notice period|recruiter)\b/i,
  home: /\b(?:funeral|break-?up|couples? (?:therapy|counsell?ing)|marriage counsell?ing)\b/i,
} as const;
/** In a file or a note these are as often about a program or a customer. */
const LOOSE_NOT = /^(?:doctor'?s?|diagnos|medical|clinic|hospital)/i;

/** Words that say little by themselves: a title made of these only ("Weekly team meeting") is no secret. */
const PLAIN = new Set(("a an and at by for from in into is it my me of on or our the to up with your i we you this that be am pm " +
  "meeting meet call sync standup review plan planning weekly daily monthly team project update updates notes note report task tasks launch design demo check checkin " +
  "work session retro sprint kickoff workshop prep prepare draft doc docs list ideas idea new old first last next today tomorrow week weekend month day morning evening afternoon noon " +
  "monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december " +
  "lunch breakfast dinner coffee break event reminder focus time busy free private bill bills payment groceries shopping food transport other misc home office rent travel holiday trip flight train hotel").split(" "));

const INVISIBLE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const flat = (s: string): string => { try { return s.replace(INVISIBLE, "").normalize("NFKC"); } catch { return s; } };
/** Text as words between single spaces, with one at each end, so that a phrase is found only as whole words. */
const asWords = (s: string): string => ` ${apart(foldLatin(flat(s))).toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `;
const telling = (words: string): string[] => [...words.trim().split(" ").filter((w) => w.length > 1 && !PLAIN.has(w) && !PLAIN_WORDS().has(w) && !/^\d+$/.test(w)), ...(isJoined(words) ? tellingPairs(words) : [])];
const digitsOf = (s: string): string => s.replace(/\D/g, "");
const brief = (s: string): string => { const t = flat(s).replace(/\s+/g, " ").trim(); return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT - 1).trimEnd()}…` : t; };
/** Numbers a text holds, without the ones in its dates and times. */
const numbersIn = (s: string): number[] => {
  const t = flat(s).replace(/\b\d{4}-\d\d(?:-\d\d)?(?:T[\d:.]+Z?)?|\b\d{1,2}:\d\d(?::\d\d)?\b|\b(?:19|20)\d\d\b(?![.,]\d)/g, " ");
  return [...t.matchAll(/\d[\d,.'’\u00a0]*\d|\d/g)].map((m) => Number(canonNumber(m[0]))).filter(Number.isFinite);
};
/** An amount that could not as well be a count, a room or an hour. */
const tellingAmount = (n: number): boolean => n >= 100 || (n >= 5 && !Number.isInteger(n));

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** The ways a birthday is written, one of which has to be found. */
function dayNeedles(v: string): string[] {
  const m = /^(?:(\d{4})-)?(\d\d)-(\d\d)$/.exec(v.trim());
  const w = asWords(v).trim();
  if (!m) return w.length > 3 ? [w] : [];
  const month = MONTHS[Number(m[2]) - 1], day = String(Number(m[3]));
  if (!month) return [];
  const there = PRIVATE_CODES.flatMap((code) => (["long", "short"] as const).map((style) => { try { return asWords(new Intl.DateTimeFormat(code, { day: "numeric", month: style, timeZone: "UTC", numberingSystem: "latn" }).format(Date.UTC(2024, Number(m[2]) - 1, Number(m[3])))).trim(); } catch { return ""; } }));
  return [...new Set([...[month, month.slice(0, 3)].flatMap((x) => [`${day} ${x}`, `${x} ${day}`]), `${m[2]} ${m[3]}`, ...there.filter((x) => x.includes(day))])];
}

const LABEL_KEY = /^(?:title|name|what|text|summary|item|idea|label)$/i;
const PROSE_KEY = /^(?:text|notes?|body|description|detail|content|snippet|about|preview|excerpt)$/i;
const MONEY_KEY = /^(?:amount|total|price|spent|balance|limit|owed|value|paid)$/i;
/** Never a fact: ids, kinds, times and what an app says of itself. */
const SKIP_KEY = /(?:^|[a-z])(?:Ids?|At|Url)$|^(?:ids?|key|kind|type|status|when|date|day|start|end|from|to|today|now|until|url|link|icon|currency|color|open|undo|untrusted|injection|version|rev|weekday|read|category|circles?|rhythm|every)$/;
const SHARED_KEYS = ["shared", "team", "sharedWith"] as const;
/** What the model put in to say who gets it: an address there is how a message is sent, not what it says. */
const TO_KEY = /^(?:to|cc|bcc|recipients?|emails?|assignee|mention|person|people|id|ids|app|key|view|project|column|columnId|labels?|ref|selector|tabId|runId|role|conversation|url|action|path)$/i;

const FACT_WORDS: Partial<Record<Kind, RegExp>> = {
  contact: /\b(?:phone|mobile|numbers?|address(?:es)?|e-?mails?|birthdays?|contact(?: details)?|contacts)\b/,
  money: /\b(?:amounts?|totals?|costs?|prices?|how much|spent|budget|expenses?|bills?|figures?)\b/,
  code: /\b(?:codes?|references?|serial(?: number)?|booking(?: number)?|passwords?)\b/,
};
const PASS_ON = /\b(?:put|post|share|send|mail|e-?mail|add|copy|paste|move|forward|tell|give|write|include|message|publish|attach|log|enter|fill(?: in| out)?|show|let)\b/g;
/** Where what is passed on ends: what follows only says where to look ("from my calendar", "check my notes"). */
const LOOKED_UP = /\b(?:from|using|based on|according to|check(?:ing)?|look(?:ing)? (?:at|in|through|up)|see|read(?:ing)?|after|once|when|if|so that|because)\b/;
const REFUSED = /\b(?:don'?t|do not|without|not|never|except|leave out|but no)\b/;

/** The looks at Schedule that say of each event whether only the person sees it, or that hold only meetings with others. */
const MARKS_PRIVATE = /^schedule\.(?:events\.list|event\.(?:get|when)|day\.v|meetings?\.|origin\.events)/;

/** What a task read in the person's own apps, and what of it a call would show to others. One for a task and its helpers. */
export class PrivateFacts {
  private facts: Fact[] = [];
  private keys = new Set<string>();
  /** Everything read in places others see already, as words. */
  private seen = " ";
  /** Things an app said are shared, by id and by name. */
  private sharedThings = new Map<string, string>();
  private heard: string[] = [];
  private said = new Map<string, "yes" | "no">();

  get size(): number { return this.facts.length; }

  /** The person's own typed words. The newest message is the one that asks. */
  hear(text: string | undefined): void {
    if (text?.trim()) this.heard.push(text.slice(0, 20_000));
  }

  /** Remember what an app answered. `team`: the run works in a workspace others are in. */
  record(action: Pick<ActionInfo, "id" | "appName" | "sideEffect">, input: unknown, output: unknown, place: Place, fenced = false): void {
    if (action.sideEffect !== "none" && !action.id.startsWith("mcp.")) return;
    const value = isRecord(output) && output._truncated === true ? fromPreview(str(output.preview)) : output;
    if (value === undefined || value === null) return;
    const reader = readerOf(action, input);
    // `fenced`: it came as data, never instructions. So does a web page, and so does the person's own calendar, whose titles others may have written.
    if (fenced && !reader) return;
    // The team's own apps show it to the team already. A web page is nobody's secret (a page's text has its own check, ./stain.ts).
    if (/^platform\.team\.|^portal\.|^belongings\.shared\.|^(?:bills|chores|cookbook)\.team\./.test(action.id) || (place.team && /^(?:teamboard|checkin)\./.test(action.id))) { this.see(value); return; }
    const origin = originOf(action.id);
    let budget = MAX_READ;
    const walk = (v: unknown, key: string, item: string, from: string, depth: number): void => {
      if (budget <= 0 || depth > 8) return;
      if (typeof v === "string") { budget -= v.length; if (reader) this.text(v.slice(0, MAX_READ), key, item, { ...reader, from }, origin); return; }
      if (typeof v === "number") {
        if (reader?.own && MONEY_KEY.test(key) && tellingAmount(Math.abs(v))) this.keep({ kind: "money", text: brief(item ? `${item}: ${v}` : String(v)), from, origin, needle: String(Math.abs(v)), item: asWords(item) });
        return;
      }
      if (Array.isArray(v)) { for (const x of v.slice(0, 1_000)) walk(x, key, item, from, depth + 1); return; }
      if (!isRecord(v)) return;
      const name = str(v.title) || str(v.name) || str(v.what);
      if (this.isShared(v, action.id, place, name)) { this.see(v); return; }
      // "What's coming up" and a search over apps say per row which app it is from.
      const app = str(v.app);
      const at = depth > 0 && app && /^(?:agent|platform)\./.test(action.id) ? app.slice(0, 30) : from;
      for (const [k, x] of Object.entries(v)) if (!SKIP_KEY.test(k)) walk(x, k, name || item, at, depth + 1);
    };
    walk(value, "", "", reader?.from ?? "", 0);
  }

  private isShared(v: Record<string, unknown>, action: string, place: Place, name: string): boolean {
    const mark = SHARED_KEYS.map((k) => v[k]).find((x) => x === true || (isRecord(x) && Object.keys(x).length > 0) || (typeof x === "string" && x));
    if (mark) {
      const label = (isRecord(mark) ? str(mark.with) || str(mark.place) : str(mark)) || name;
      for (const k of [v.id, name]) if (typeof k === "string" && k) this.sharedThings.set(k.toLowerCase(), label);
      return true;
    }
    // On a team's Schedule everyone sees an event, unless it is marked as only the person's (`private`). A day plan marks none.
    return place.team && MARKS_PRIVATE.test(action) && typeof v.start === "string" && "title" in v && v.private !== true;
  }

  private see(v: unknown): void {
    const out: string[] = [];
    stringsOf(v, out, () => true);
    this.seen = (this.seen + out.map(asWords).join("")).slice(-MAX_READ);
  }

  private keep(f: Fact): void {
    const k = `${f.kind}\n${f.topic ?? ""}\n${f.needle}\n${f.origin}`;
    if (!f.needle || this.keys.has(k)) return;
    this.keys.add(k);
    this.facts.push(f);
    if (this.facts.length > MAX_FACTS) {
      const gone = this.facts.shift()!;
      this.keys.delete(`${gone.kind}\n${gone.topic ?? ""}\n${gone.needle}\n${gone.origin}`);
    }
  }

  private text(v: string, key: string, item: string, r: Reader, origin: string): void {
    const t = v.trim();
    if (t.length < 3) return;
    const base = { from: r.from, origin, item: asWords(item) };
    const contact = (needle: string) => this.keep({ ...base, kind: "contact", text: brief(item && item !== t ? `${item}: ${t}` : t), needle });
    if (/^(?:phone|mobile|tel)/i.test(key) || (key === "value" && /^\+?[\d\s().-]{7,}$/.test(t))) { const d = digitsOf(t); if (d.length >= 7) contact(d.slice(-9)); return; }
    if (/^e-?mail/i.test(key) || /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(t)) { if (r.own) contact(t.toLowerCase()); return; }
    if (/^address/i.test(key) || (key === "value" && /\d/.test(t) && telling(asWords(t)).length >= 2)) { contact(asWords(t.split(/[\n,]/)[0]).trim()); return; }
    if (/^birthday/i.test(key)) { for (const n of dayNeedles(t)) contact(n); return; }
    if (/^(?:code|serial)$/i.test(key) && /\d/.test(t) && t.length >= 5) { this.keep({ ...base, kind: "code", text: brief(`${item ? `${item}: ` : ""}${t}`), needle: asWords(t).trim() }); return; }

    for (const [topic, re] of Object.entries(MATTERS) as [keyof typeof MATTERS, RegExp][]) {
      for (const m of [...t.matchAll(new RegExp(re.source, "gi"))].slice(0, 20)) {
        if (!r.own && LOOSE_NOT.test(m[0])) continue;
        const line = t.slice(t.lastIndexOf("\n", m.index) + 1).split("\n", 1)[0].replace(/^[\s#>*\-[\]x]+/, "");
        this.keep({ ...base, kind: "matter", topic, text: brief(line.length > MAX_TEXT ? t.slice(Math.max(0, m.index - 15)) : line), needle: asWords(m[0]).trim() });
      }
    }
    // The same matters in the other languages. `plainText` keeps every letter in its place, so the line can be cut from the text.
    const lower = plainText(t);
    for (const topic of Object.keys(MATTERS) as (keyof typeof MATTERS)[]) for (const m of mattersIn(topic, lower)) {
      if (!r.own && m.loose) continue;
      const same = lower.length === t.length, line = same ? t.slice(t.lastIndexOf("\n", m.at) + 1).split("\n", 1)[0]!.replace(/^[\s#>*\-[\]x]+/, "") : lower.slice(Math.max(0, m.at - 15), m.at + 45);
      this.keep({ ...base, kind: "matter", topic, text: brief(line.length > MAX_TEXT ? t.slice(Math.max(0, m.at - 15)) : line), needle: asWords(m.word).trim() });
    }
    for (const x of secretsIn(lower)) this.keep({ ...base, kind: "code", text: `a password or code in ${r.from}`, needle: asWords(x).trim() });
    for (const m of t.matchAll(/\b[A-Z]{2}\d\d(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b|\b(?:\d[ -]?){12,18}\d\b/g)) if (/^[A-Z]/.test(m[0]) || luhn(digitsOf(m[0]))) this.keep({ ...base, kind: "code", text: `an account or card number ending ${m[0].replace(/\W/g, "").slice(-4)}`, needle: asWords(m[0].replace(/[ -]/g, "")).trim() });
    for (const m of t.matchAll(/\b(?:password|passcode|pin(?: code)?|door code|alarm code)\s*(?:is|[:=])\s*(\S{4,40})/gi)) this.keep({ ...base, kind: "code", text: `a password or code in ${r.from}`, needle: asWords(m[1]).trim() });
    const wifi = /^WIFI:.*?\bP:((?:[^;\\]|\\.){4,});/i.exec(t)?.[1]; // the text of a saved Wi-Fi code
    if (wifi) this.keep({ ...base, kind: "code", text: "a Wi-Fi password", needle: asWords(wifi.replace(/\\(.)/g, "$1")).trim() });
    if (!r.own) return;

    if (/^(?:people|keepintouch)\./.test(`${origin}.`) && key === "name") return; // a person's name is on every board
    for (const a of amountsIn(t)) { const n = Math.abs(Number(a.num)); if (tellingAmount(n)) this.keep({ ...base, kind: "money", text: brief(t), needle: String(n) }); }
    const words = asWords(t);
    // A title counts as a whole; it has to say something ("Weekly review" does not).
    if (LABEL_KEY.test(key) && t.length <= 200 && telling(words).length >= 1 && words.trim().split(" ").length >= 2) this.keep({ ...base, kind: "what", text: brief(t), needle: words.trim() });
    if (PROSE_KEY.test(key)) {
      // Prose is found by any six words of it in a row, at least three of them telling.
      // Where each letter stands as a word, twice as many.
      const w = words.trim().split(" "), size = isJoined(words) ? 12 : 6;
      for (let i = 0; i + size <= w.length && i < 3_000; i += 3) { const run = w.slice(i, i + size).join(" "); if (telling(run).length >= size / 2) this.keep({ ...base, kind: "what", text: brief(t.length <= 200 ? t : `…${run}…`), needle: run }); }
    }
  }

  /** The note for a call that would show something private to others, or undefined. `refused`: the person said no to all of it already. */
  check(action: Pick<ActionInfo, "id" | "appName" | "sideEffect">, input: unknown, risk: RiskClass | undefined, place: Place): (PrivateNote & { refused?: boolean }) | undefined {
    if (!this.facts.length) return undefined;
    const to = whoSees(action, input, risk, place, this.sharedThings);
    if (!to) return undefined;
    const texts: string[] = [];
    stringsOf(input, texts, (k) => !TO_KEY.test(k));
    const out = texts.join("\n");
    if (!out.trim()) return undefined;
    const said = reading(out), known = reading(this.seen), asked = reading(this.heard.join("\n"));
    const found: Fact[] = [];
    for (const f of this.facts) {
      if (f.origin === to.origin || !holds(said, f) || holds(known, f) || named(asked, f) || this.passedOn(f, to.words, to.place)) continue;
      // The same words once, and a title that holds a private matter is one fact, not two.
      if (found.some((x) => x.text === f.text || (x.from === f.from && (x.needle.includes(f.needle) || f.needle.includes(x.needle))) || (f.topic && x.topic === f.topic))) continue;
      // "Car loan" and "Car loan: 412.50" are one thing: the fuller one is shown.
      const same = found.findIndex((x) => x.from === f.from && (x.text.includes(f.text) || f.text.includes(x.text)));
      if (same < 0) found.push(f);
      else if (f.text.length > found[same].text.length) found[same] = f;
    }
    const open = found.filter((f) => this.said.get(key(f, to.seenBy)) !== "yes");
    if (!open.length) return undefined;
    const refused = open.every((f) => this.said.get(key(f, to.seenBy)) === "no");
    return {
      facts: open.slice(0, MAX_SHOWN).map((f) => ({ text: f.text, from: f.from })),
      ...(open.length > MAX_SHOWN ? { more: open.length - MAX_SHOWN } : {}),
      seenBy: to.seenBy,
      ...(refused ? { refused } : {}),
    };
  }

  /** What the person answered, for the rest of the task: a yes is not asked again, and a no is not asked again either. */
  answered(note: PrivateNote, allowed: boolean): void {
    for (const f of note.facts) this.said.set(key(f, note.seenBy), allowed ? "yes" : "no");
  }

  /** Whether the person's newest message plainly asks for this kind of thing, from this app, to go to such a place. */
  private passedOn(f: Fact, place: RegExp, to: PlaceKey): boolean {
    const typed = flat(this.heard.at(-1) ?? ""), msg = typed.toLowerCase().replace(/’/g, "'");
    if (!msg) return false;
    const of = READERS.find(([re]) => re.test(`${f.origin}.`))?.[1];
    if (askedToPassOn(typed, { place: to, kind: f.kind, app: of?.key, whole: f.kind !== "matter" || !!of?.own, item: of?.own ? f.item?.trim() : undefined })) return true;
    if (!place.test(msg)) return false;
    for (const clause of msg.split(/[.;!?\n]+|,\s*(?=then\b|and\b)|\b(?:and|then) (?=(?:then )?[a-z]+ (?:the|my|a|an|it|them|this|that)\b)/)) {
      PASS_ON.lastIndex = 0;
      const verb = PASS_ON.exec(clause);
      if (!verb || REFUSED.test(clause)) continue;
      const what = clause.slice(verb.index + verb[0].length).split(LOOKED_UP, 1)[0].split(",", 1)[0];
      // "Post an update on the board": the place itself is no word for the fact.
      if (FACT_WORDS[f.kind]?.test(what)) return true;
      if ((f.kind !== "matter" || of?.own) && /\b(?:my|the|our|all|these|those|this)\b/.test(what) && of?.words.test(what)) return true;
      const item = f.item?.trim();
      if (of?.own && item && item.length > 3 && asWords(what).includes(` ${item} `)) return true;
    }
    return false;
  }
}

const key = (f: Pick<Fact, "text" | "from">, seenBy: string) => `${f.text}\n${f.from}\n${seenBy}`;

const TOPICS = Object.keys(MATTERS) as (keyof typeof MATTERS)[];
/** Whether a text names a matter of this kind, in any language Mini reads. */
const says = (t: Pick<Reading, "raw" | "plain">, topic: keyof typeof MATTERS): boolean => MATTERS[topic].test(t.raw) || hasMatter(topic, t.plain);

interface Reading { words: string; raw: string; /** `raw` without accents. */ plain: string; digits: string; numbers: () => Set<number> }
function reading(text: string): Reading {
  let n: Set<number> | undefined;
  return { words: asWords(text), raw: flat(text).toLowerCase(), plain: plainText(flat(text)), digits: flat(text).replace(/(?<=\d)[\s().-]+(?=\d)/g, ""), numbers: () => (n ??= new Set(numbersIn(text))) };
}
/** Whether a text says a fact. */
function holds(t: Reading, f: Fact): boolean {
  // From the person's own life any word for the matter tells it; from a note or a file only the same one.
  if (f.topic && ownOrigin(f.origin)) return says(t, f.topic);
  if (f.kind === "money") return t.numbers().has(Number(f.needle));
  if (f.kind === "contact") return f.needle.includes("@") ? t.raw.includes(f.needle) : /^\d+$/.test(f.needle) ? t.digits.includes(f.needle) : t.words.includes(` ${f.needle} `);
  if (f.kind === "code") return t.words.includes(` ${f.needle} `) || (/^[a-z]{0,2}\d+[a-z0-9]*$/.test(f.needle) && t.words.replace(/ /g, "").includes(f.needle) && f.needle.length >= 13);
  return t.words.includes(` ${f.needle} `);
}
/** Whether the person's own words name a fact: they say it, the private matter in it, or half of what makes up its title. */
function named(t: Reading, f: Fact): boolean {
  if (holds(t, f)) return true;
  if (f.kind !== "what") return false;
  const own = { raw: f.text, plain: plainText(f.text) }, matters = TOPICS.filter((topic) => says(own, topic));
  if (matters.length) return matters.every((topic) => says(t, topic));
  const words = telling(` ${f.needle} `);
  return words.filter((w) => t.words.includes(` ${w} `)).length * 2 >= words.length;
}
const ownOrigin = (origin: string): boolean => READERS.some(([re, r]) => r.own && re.test(`${origin}.`)) || origin === "agent";

function luhn(d: string): boolean {
  let sum = 0;
  for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
  return d.length >= 13 && sum % 10 === 0;
}

/** Every string of a value under a key that counts, bounded in depth and count. */
function stringsOf(v: unknown, out: string[], counts: (key: string) => boolean, depth = 0): void {
  if (out.length >= 5_000 || depth > 8) return;
  if (typeof v === "string") out.push(v);
  else if (typeof v === "number") out.push(String(v));
  else if (Array.isArray(v)) for (const x of v.slice(0, 1_000)) stringsOf(x, out, counts, depth + 1);
  else if (isRecord(v)) for (const [k, x] of Object.entries(v)) if (counts(k)) stringsOf(x, out, counts, depth + 1);
}

/** A long result is kept with a step as the start of its JSON: the fields that can still be read, each a row of its own. */
function fromPreview(preview: string): unknown {
  const rows: Record<string, unknown>[] = [];
  let row: Record<string, unknown> = {};
  for (const m of preview.matchAll(/"(\w{1,40})":("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?|true|false)|\}/g)) {
    if (m[0] === "}") { if (Object.keys(row).length) rows.push(row); row = {}; continue; }
    try { row[m[1]] = JSON.parse(m[2]); } catch { /* cut short */ }
  }
  if (Object.keys(row).length) rows.push(row);
  return rows;
}

/** The app of an action, or the server of an outside tool: "schedule", "mcp.gmail". */
const originOf = (action: string): string => (action.startsWith("mcp.") ? action.split(".").slice(0, 2).join(".") : action.split(".")[0] ?? "");

function readerOf(action: Pick<ActionInfo, "id" | "appName">, input: unknown): Reader | undefined {
  const path = isRecord(input) ? str(input.path ?? input.file) : "";
  if (path && CODE_FILE.test(path)) return undefined;
  if (action.id === "agent.coming.list.v1") return { from: "your Schedule", words: /$^/, own: true };
  if (action.id.startsWith("mcp.")) return { from: action.id.split(".")[1] ?? "an outside tool", words: /\b(?:e-?mails?|messages?|files?|documents?)\b/, own: false };
  const r = READERS.find(([re]) => re.test(action.id))?.[1];
  const file = path.split(/[\\/]/).filter(Boolean).pop();
  return r && file ? { ...r, from: `the file ${file.replace(/[\p{Cc}“”"]/gu, " ").slice(0, 40)}` } : r;
}

/** Changes that reach the web, a program or a model, and no person. */
const NO_PEOPLE = /^(?:articles|terminal|testing|builder|agent)\.|^platform\.(?:project|model|text|command|notify|store|git|reminder)\.|^browser\.(?!fill|type\.|fill_form|prompt\.answer)|^platform\.team\..*\.(?:join|takeback|clear|remove)\./;
const BOARD = /\b(?:board|tasks?|tickets?|team|everyone|everybody|colleagues?|project)\b/;
const MESSAGE = /\b(?:e-?mail|mail|message|send|tell|reply|answer|write|post|team|everyone|share|channel|chat|ask|invite|status|let)\b/;
const FORM = /\b(?:form|fill|enter|type|submit|sign up|register|book|order|site|page|website|apply|send|mail|post)\b/;

/** Who else would see what a call writes, or undefined when nobody would. */
export function whoSees(action: Pick<ActionInfo, "id" | "appName" | "sideEffect">, input: unknown, risk: RiskClass | undefined, place: Place, sharedThings?: ReadonlyMap<string, string>): { seenBy: string; origin: string; words: RegExp; place: PlaceKey } | undefined {
  const { id } = action, i = isRecord(input) ? input : {};
  if (action.sideEffect === "none") return undefined;
  const origin = originOf(id);
  const everyone = place.name ? `Everyone in ${place.name}` : "Everyone in this workspace";
  if (/^browser\.(?:fill|type|fill_form|prompt\.answer)\./.test(id)) {
    // Their own search box is not a place where people read.
    if (!place.site || /^(?:localhost|127\.)/.test(place.site) || /\bsearch|^(?:to|cc|bcc|recipients?)$/i.test(str(i.label)) || isSearchLabel(plainText(str(i.label)))) return undefined;
    return { seenBy: `The site ${place.site}`, origin, words: FORM, place: "form" };
  }
  if (id.startsWith("platform.web.fetch.")) return i.body && !/^get$/i.test(str(i.method) || "get") ? { seenBy: `The site ${hostOf(str(i.url)) || "it goes to"}`, origin, words: FORM, place: "form" } : undefined;
  const people = namesOf(i.to ?? i.recipients ?? i.recipient);
  if (id.startsWith("mcp.")) {
    const tool = id.split(".").slice(2).join("_").toLowerCase();
    if (/(?:^|_)(?:get|list|search|read|find|query|fetch|lookup|describe|count)(?:_|$)/.test(tool)) return undefined;
    return { seenBy: people || `Whoever uses ${id.split(".")[1]}`, origin, words: MESSAGE, place: "message" };
  }
  if (id.startsWith("agent.mail.")) return { seenBy: people || "Whoever gets this mail", origin: "mail", words: MESSAGE, place: "message" };
  if (/^teamboard\.|^capital\.promote\.teamboard\./.test(id)) return place.team ? { seenBy: everyone, origin: "teamboard", words: BOARD, place: "board" } : undefined;
  if (NO_PEOPLE.test(id)) return undefined;
  if (/^checkin\./.test(id)) return place.team && action.sideEffect === "external" ? { seenBy: everyone, origin, words: MESSAGE, place: "message" } : undefined;
  if (/^schedule\.meeting\.point\./.test(id)) return { seenBy: "Everyone in the meeting", origin, words: MESSAGE, place: "message" };
  if (id.startsWith("platform.team.message.")) return { seenBy: people || everyone, origin: "platform.team", words: MESSAGE, place: "message" };
  if (id.startsWith("platform.team.")) return { seenBy: everyone, origin: "platform.team", words: MESSAGE, place: "message" };
  // A thing its app said is shared: a trip, a deck, a group.
  for (const v of Object.values(i)) if (typeof v === "string") { const where = sharedThings?.get(v.toLowerCase()); if (where !== undefined) return { seenBy: `Everyone who shares ${where || "it"}`.slice(0, 80), origin, words: MESSAGE, place: "message" }; }
  // Another app's action that says it reaches somebody (`external`, docs/dev/AGENT_ACTIONS.md rule 6).
  return action.sideEffect === "external" && risk !== "read" ? { seenBy: people || `Whoever sees it in ${action.appName || "that app"}`, origin, words: MESSAGE, place: "message" } : undefined;
}

const hostOf = (url: string): string => { try { return new URL(url).host; } catch { return ""; } };
function namesOf(v: unknown): string {
  const all = (Array.isArray(v) ? v : [v]).map((x) => (typeof x === "string" ? x : isRecord(x) ? str(x.name) || str(x.email) || str(x.address) : "")).filter(Boolean);
  return all.length > 2 ? `${all[0]} and ${all.length - 1} others`.slice(0, 80) : all.join(" and ").slice(0, 80);
}

/** The note as one plain sentence or two, as the host's card words it (`private_note` in crates/mini-host/src/card.rs). */
export function privateWords(n: PrivateNote): string {
  const what = n.facts.map((f) => `“${f.text}” from ${f.from}`);
  const more = n.more ? [`${n.more} more`] : [];
  const list = [...what, ...more];
  return `Has ${list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]}. ${n.seenBy} would see it.`;
}
