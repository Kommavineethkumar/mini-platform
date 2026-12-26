// Spoken commands: what an action needs, and the parts of a sentence that say it. Read from the action's own input schema, so every
// app's actions take words the same way: text, a day, a clock time, a moment, a number, yes or no, one of a list, and a thing the app
// knows by an id (chosen by its name). Days and times are read by the kit's own reader of typed sentences. Pure, English words, and
// nothing leaves this device.
import { atMinute, dateOrder, dayInLine, lengthInLine, parseQuickAdd } from "./quickAdd";
import { schemaToFields, type Field } from "./schema";
import { dateValue, timeValue } from "./snoozePick";
import { contentWords, normalize } from "./sayIt";

export type SayFieldKind = "text" | "day" | "clock" | "moment" | "number" | "yesno" | "one" | "thing" | "form";
export interface SayField {
  key: string;
  /** Its name on screen. */
  label: string;
  kind: SayFieldKind;
  required: boolean;
  hint?: string;
  options?: readonly { value: string; label: string }[];
  min?: number;
  max?: number;
  whole?: boolean;
  /** The moment goes to the app as milliseconds, not as text. */
  epoch?: boolean;
  /** It says who gets it: shown first, and named, wherever Mini asks. */
  who?: boolean;
  /** The one the plain words after the command go to. */
  main?: boolean;
  /** Nobody would say or type this one; it is shown only once it has a value. */
  quiet?: boolean;
}

const WHO = /^(to|cc|bcc|recipients?|who|person|people|email|emails|address|contact|chat|channel|assignee|member|members|user|users|with|invitees?|attendees?|audience|team|group|phone|number)$/i;
const MAIN = ["text", "title", "name", "query", "q", "message", "body", "content", "what", "words", "note", "prompt", "question", "subject", "url"];
const QUIET = /^(expected|kin|from$|source|origin|undo|kept$|cursor$|offset$|byte|max[A-Z]|request|session|revision|version|etag)/;

export function sayFields(schema: unknown): SayField[] {
  const props = (schema && typeof schema === "object" ? (schema as { properties?: Record<string, Record<string, unknown>> }).properties : undefined) ?? {};
  const out = schemaToFields(schema).map((f): SayField => {
    const raw = props[f.key] ?? {};
    const about = `${f.description ?? ""} ${String(raw.pattern ?? "")}`;
    const kind = kindOf(f, about);
    // A nameless key ("id") reads as what it is for.
    const label = f.key === "id" ? "Which one" : f.label.replace(/ ids?$/i, "");
    return {
      key: f.key, label, kind, required: f.required, ...(f.description ? { hint: f.description.slice(0, 160) } : {}),
      ...(f.options ? { options: f.options } : {}), ...(f.min !== undefined ? { min: f.min } : {}), ...(f.max !== undefined ? { max: f.max } : {}),
      ...(f.type === "integer" ? { whole: true } : {}), ...(kind === "moment" && f.type !== "string" ? { epoch: true } : {}),
      ...(WHO.test(f.key) ? { who: true } : {}),
      ...(!f.required && (QUIET.test(f.key) || kind === "form" || /^(Reject the write|For Undo only)/.test(f.description ?? "")) ? { quiet: true } : {}),
    };
  });
  const texts = out.filter((f) => f.kind === "text" && !f.quiet);
  const main = texts.find((f) => f.required && !f.who && MAIN.includes(f.key)) ?? texts.find((f) => f.required && !f.who)
    ?? MAIN.map((k) => texts.find((f) => f.key === k && !out.some((x) => x.required && x.kind === "thing"))).find(Boolean);
  if (main) main.main = true;
  return out;
}

function kindOf(f: Field, about: string): SayFieldKind {
  if (f.type === "json") return "form";
  if (f.type === "enum") return "one";
  if (f.type === "boolean") return "yesno";
  if (f.type === "number" || f.type === "integer") return /\b(millisecond|epoch|ms since|unix)/i.test(about) && !/how (long|many)/i.test(about) ? "moment" : "number";
  if (/T17:00|T\[0-9\]|offset from UTC|ISO 8601|RFC ?3339|date and time/i.test(about) || f.format === "date-time") return "moment";
  if (/YYYY-MM-DD/.test(about) || f.format === "date") return "day";
  if (/\bHH:mm\b/i.test(about) || f.format === "time") return "clock";
  if (/^id$|Id$|_id$/.test(f.key) || /\bits id\b|\bThe \w+'?s? id\b/i.test(f.description ?? "")) return "thing";
  return "text";
}

// ---------------------------------------------------------------- one value from words

const reading = (now: number) => ({ now, order: dateOrder() });
const local = (t: number): string => `${dateValue(t)}T${timeValue(t)}`;

/** The moment some words say, and whether a day or a time was among them. */
function whenIn(words: string, now: number): { day: string; time: string | null; rest: string } | null {
  const q = parseQuickAdd(`event ${words}`, reading(now));
  if (q?.kind === "event" && q.start && !(q.needsTime && !dayInLine(words, reading(now)))) return { day: dateValue(q.start), time: q.needsTime ? null : timeValue(q.start), rest: q.title };
  // Words that are only a time and nothing else have no title for the reader above.
  const bare = parseQuickAdd(`event x ${words}`, reading(now));
  if (bare?.kind === "event" && bare.title.trim().toLowerCase() === "x") {
    const day = dayInLine(`x ${words}`, reading(now));
    if (day || !bare.needsTime) return { day: dateValue(bare.start), time: bare.needsTime ? null : timeValue(bare.start), rest: "" };
  }
  const d = dayInLine(words, reading(now)) ?? dayInLine(`x ${words}`, reading(now));
  return d ? { day: dateValue(d.day), time: null, rest: d.title === "x" ? "" : d.title } : null;
}

const YES = new Set(["yes", "yeah", "yep", "true", "on", "sure", "ok", "okay", "please"]);
const NO = new Set(["no", "nope", "false", "off", "not", "dont", "never"]);

/** The value a whole answer gives this field ("tomorrow", "twenty five", "high", "yes"), or null when it cannot be one. */
export function readValue(f: SayField, words: string, now: number): string | null {
  const text = clean(words);
  if (!text) return null;
  const n = normalize(text);
  switch (f.kind) {
    case "text": return text;
    case "day": return whenIn(text, now)?.day ?? null;
    case "clock": return whenIn(text, now)?.time ?? null;
    case "moment": { const w = whenIn(text, now); if (!w) return null; return w.time ? `${w.day}T${w.time}` : local(atMinute(new Date(`${w.day}T00:00`).getTime(), 9 * 60)); }
    case "number": { const m = /-?\d+(?:\.\d+)?/.exec(text.replace(/,(?=\d{3})/g, "")) ?? /\d+/.exec(n); if (!m) return null; return bounded(f, Number(m[0])); }
    case "yesno": { const w = n.split(" ")[0] ?? ""; return YES.has(w) ? "true" : NO.has(w) ? "false" : null; }
    case "one": return option(f.options ?? [], text);
    case "thing": return f.options ? option(f.options, text) : null;
    case "form": return null;
  }
}
function bounded(f: SayField, v: number): string | null {
  if (!Number.isFinite(v) || (f.whole && !Number.isInteger(v)) || (f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max)) return null;
  return String(v);
}

/** The one option some words name: all its words said, or all of what was said in one option alone. */
export function option(options: readonly { value: string; label: string }[], words: string): string | null {
  const said = contentWords(words);
  const plain = normalize(words);
  const exact = options.filter((o) => normalize(o.label) === plain || normalize(o.value) === plain);
  if (exact.length === 1) return exact[0]?.value ?? null;
  if (!said.length) return null;
  const whole = options.filter((o) => { const w = contentWords(o.label); return w.length > 0 && w.every((x) => said.includes(x)); }).sort((a, b) => b.label.length - a.label.length);
  if (whole.length && (whole.length === 1 || (whole[0]?.label.length ?? 0) > (whole[1]?.label.length ?? 0))) return whole[0]?.value ?? null;
  const part = options.filter((o) => { const w = contentWords(o.label); return said.every((x) => w.includes(x)); });
  return part.length === 1 ? (part[0]?.value ?? null) : null;
}

// ---------------------------------------------------------------- a whole sentence

const LINK = new Set(["called", "named", "titled", "saying", "says", "that", "to", "about", "for", "with", "of", "which", "reads", "like"]);
const POLITE = /^\s*(?:(?:hey|ok|okay)\s+)?(?:mini[,\s]+)?(?:(?:please|can you|could you|would you|will you|i want to|i would like to|i'd like to|let's|lets|now)\s+)*/i;
const clean = (s: string): string => s.trim().replace(/^[\s,.:;–—-]+|[\s,.;:!?–—-]+$/g, "").replace(/^[“"'‘](.*)[”"'’]$/, "$1").trim();
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Other ways to name the part a key holds. */
const CALLED: Readonly<Record<string, readonly string[]>> = {
  due: ["due on", "due by", "due"], assignee: ["assigned to", "assign it to", "assignee"], subject: ["with the subject", "subject"], title: ["with the title", "called", "named", "titled"],
  name: ["called", "named"], notes: ["with the note", "with notes", "notes"], column: ["in the column", "column"], limit: ["limit"], place: ["place"], category: ["in the category", "category"],
  minutes: [], amount: [], labels: [], url: ["address"], heading: ["under the heading", "under"], message: ["with the message", "saying"], body: ["with the body", "saying"], reason: ["because"],
};

/**
 * The parts of `text` that fill `fields` of the action called `title`: what each field is given, as text a form would hold. What was
 * not said is not in it. `want`: the plain words left over, for a thing that still has to be looked up by name.
 */
export function readFields(text: string, a: { title: string; appName: string; fields: readonly SayField[] }, now: number): { values: Record<string, string>; want: string } {
  const values: Record<string, string> = {};
  const fields = a.fields.filter((f) => !f.quiet && f.kind !== "form");
  let rest = afterCommand(text.replace(POLITE, ""), `${a.title} ${a.appName}`);
  if (!fields.length) return { values, want: "" };

  const main = fields.find((f) => f.main);
  const who = fields.find((f) => f.who && f.kind === "text");
  // "to Sam saying hello", "Sam a message saying hello"
  if (who) {
    const m = /^(?:to\s+)?(.+?)\s+(?:saying|that says|to say|and say|telling (?:them|her|him))\s+(.+)$/i.exec(rest) ?? /^to\s+(.+?)\s+(?:about|that)\s+(.+)$/i.exec(rest);
    if (m?.[1] && m[2] && main && main !== who) { values[who.key] = clean(dropWords(m[1], a.title)); rest = m[2]; }
    else if (!main || main === who) { const v = clean(rest.replace(/^(?:to|with|for)\s+/i, "")); if (v) values[who.key] = v; rest = ""; }
    else { const t = /^to\s+(.+)$/i.exec(rest); if (t?.[1]) { values[who.key] = clean(t[1]); rest = ""; } }
  }
  // Parts named out loud: "due friday", "column doing", "with the subject lunch".
  const named = fields.flatMap((f) => [...(CALLED[f.key] ?? [f.label.length <= 24 ? f.label.toLowerCase() : "", f.key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()])].filter((n) => n.length > 2).map((n) => ({ f, n }))).sort((x, y) => y.n.length - x.n.length);
  if (named.length) {
    const any = named.map((x) => esc(x.n)).join("|");
    const re = new RegExp(`(?:^|[\\s,]+)(?:and\\s+|with\\s+)?(?:the\\s+|a\\s+)?(${any})(?:\\s+(?:is|to|as|of|at|:|on|by))?\\s+(.+?)(?=(?:[\\s,]+(?:and\\s+|with\\s+)?(?:the\\s+|a\\s+)?(?:${any})\\s)|$)`, "gi");
    const taken: string[] = [];
    for (const m of rest.matchAll(re)) {
      const f = named.find((x) => x.n === (m[1] ?? "").toLowerCase() && values[x.f.key] === undefined)?.f;
      if (!f || (f.main && f.kind === "text" && m.index > 0 && (CALLED[f.key]?.includes((m[1] ?? "").toLowerCase()) !== true))) continue;
      const v = f.kind === "yesno" ? "true" : readValue(f, m[2] ?? "", now);
      if (v !== null) { values[f.key] = v; taken.push(m[0]); }
    }
    for (const t of taken) rest = rest.replace(t, " ");
  }
  // A length ("for 45 minutes"), then a day and a time, wherever they stand.
  const long = fields.find((f) => f.kind === "number" && values[f.key] === undefined && /^(minutes|duration|length|mins|inMinutes)$/i.test(f.key));
  const dayF = fields.find((f) => f.kind === "day" && values[f.key] === undefined);
  const clockF = fields.find((f) => f.kind === "clock" && values[f.key] === undefined);
  const momentF = fields.find((f) => f.kind === "moment" && values[f.key] === undefined);
  if (long) { const l = lengthInLine(rest) ?? lengthInLine(`x ${rest}`); if (l) { const v = bounded(long, l.minutes); if (v) { values[long.key] = v; rest = l.title === "x" ? "" : l.title; } } }
  if (dayF || momentF) {
    const w = whenIn(rest, now);
    if (w) {
      if (dayF) values[dayF.key] = w.day;
      if (clockF && w.time) values[clockF.key] = w.time;
      if (!dayF && momentF && w.time) values[momentF.key] = `${w.day}T${w.time}`;
      if (dayF || w.time) rest = w.rest;
    }
  }
  for (const f of fields) {
    if (values[f.key] !== undefined || !f.required) continue;
    if (f.kind === "number") {
      const m = /(?:^|\s)(-?\d+(?:\.\d+)?)(?=\s|$|%)/.exec(normalizeNumbers(rest));
      if (m?.[1]) { const v = bounded(f, Number(m[1])); if (v) { values[f.key] = v; rest = normalizeNumbers(rest).replace(m[0], " "); } }
    } else if (f.kind === "one") { const v = option(f.options ?? [], rest); if (v) { values[f.key] = v; rest = dropWords(rest, f.options?.find((o) => o.value === v)?.label ?? ""); } }
  }
  const left = clean(withoutApp(clean(rest), a.appName).replace(/^(?:(?:called|named|titled|saying|that says|about|for|to|of)\s+)/i, ""));
  if (main && left && values[main.key] === undefined) values[main.key] = left;
  return { values, want: left };
}

const normalizeNumbers = (s: string): string => s.split(/\s+/).map((w) => (/^[a-z]+$/i.test(w) && /^\d+$/.test(normalize(w)) ? normalize(w) : w)).join(" ");
/** `text` without the words of `names`. */
function dropWords(text: string, names: string): string {
  const drop = new Set(contentWords(names));
  return text.split(/\s+/).filter((w) => { const c = contentWords(w)[0]; return c ? !drop.has(c) : !/^(a|an|the)$/i.test(w); }).join(" ");
}
/** "budget in Notes" is about "budget". */
const withoutApp = (s: string, app: string): string => (app ? s.replace(new RegExp(`(?:^|\\s+)(?:in|to|from|on|with|using)\\s+(?:the\\s+|my\\s+)?${esc(app)}(?:\\s+app)?$`, "i"), "") : s);

/** The words after the ones that name the command: "add a note called Milk" → "Milk", for "Create a note". */
function afterCommand(text: string, names: string): string {
  const w = text.split(/\s+/).filter(Boolean);
  const own = new Set(canonAll(contentWords(names)));
  const isOwn = (x: string | undefined): boolean => { const c = x ? contentWords(x)[0] : undefined; return !!c && own.has(canon(c)); };
  let last = -1;
  // The command's own words stand together at the start; a small word or one stranger ("Sam") may stand between them.
  for (let i = 0, gap = 0; i < w.length && gap < 3; i++) if (isOwn(w[i])) { last = i; gap = 0; } else gap++;
  const strangers = w.slice(0, last + 1).filter((x) => !isOwn(x) && contentWords(x).length > 0);
  let at = last + 1;
  if (at < w.length && LINK.has((w[at] ?? "").toLowerCase()) && !/^to$/i.test(w[at] ?? "")) {
    const that = /^that$/i.test(w[at] ?? "");
    at++;
    if (that && /^(says|reads)$/i.test(w[at] ?? "")) at++;
  }
  return [...strangers, ...w.slice(at)].join(" ");
}

// ---------------------------------------------------------------- one word for another

/** Words that ask for the same thing. */
const SAME: Readonly<Record<string, string>> = {
  create: "add", make: "add", new: "add", write: "add", jot: "add", put: "add", record: "add", save: "add", log: "add",
  find: "search", look: "search", lookup: "search",
  list: "show", see: "show", view: "show", display: "show", read: "show", what: "show", check: "show", tell: "show",
  remove: "delete", erase: "delete", trash: "delete", bin: "delete",
  email: "mail", todo: "task", event: "event", appointment: "event", meeting: "event",
  begin: "start", launch: "open", end: "stop", finish: "complete", done: "complete", tick: "complete", mark: "complete",
  remind: "reminder", rename: "rename", colour: "color",
};
export const canon = (w: string): string => SAME[w] ?? w;
export const canonAll = (list: readonly string[]): string[] => list.map(canon);
export const DOINGS: ReadonlySet<string> = new Set(["add", "search", "show", "delete", "open", "start", "stop", "complete", "send", "share", "rename", "move", "copy", "change", "set", "invite", "publish", "pay", "archive", "pause", "resume", "mail", "run", "compare", "connect", "install", "export", "import", "restore", "undo", "merge", "clear", "pin", "print", "skip", "play", "toggle", "forget", "fork", "test", "approve", "reply", "forward"]);

// ---------------------------------------------------------------- back into the action's input

/** What the fields hold, as the action's input; `missing` are the ones it needs that are empty, `wrong` the ones it cannot take. */
export function inputOf(fields: readonly SayField[], values: Readonly<Record<string, string | undefined>>): { input: Record<string, unknown>; missing: string[]; wrong: string[] } {
  const input: Record<string, unknown> = {}, missing: string[] = [], wrong: string[] = [];
  for (const f of fields) {
    const v = (values[f.key] ?? "").trim();
    if (!v) { if (f.required) missing.push(f.key); continue; }
    if (f.kind === "form") { wrong.push(f.key); continue; }
    if (f.kind === "number") { const n = bounded(f, Number(v)); if (n === null) wrong.push(f.key); else input[f.key] = Number(n); }
    else if (f.kind === "yesno") input[f.key] = v === "true";
    else if (f.kind === "one") {
      if (!f.options?.some((o) => o.value === v)) wrong.push(f.key);
      else input[f.key] = /^-?\d+(\.\d+)?$/.test(v) && f.options.every((o) => /^-?\d+(\.\d+)?$/.test(o.value)) ? Number(v) : v;
    } else if (f.kind === "moment") { const t = new Date(v).getTime(); if (!Number.isFinite(t)) wrong.push(f.key); else input[f.key] = f.epoch ? t : new Date(t).toISOString(); }
    else if (f.kind === "day") { if (/^\d{4}-\d{2}-\d{2}$/.test(v)) input[f.key] = v; else wrong.push(f.key); }
    else if (f.kind === "clock") { if (/^\d{2}:\d{2}$/.test(v)) input[f.key] = v; else wrong.push(f.key); }
    else input[f.key] = v;
  }
  return { input, missing, wrong };
}

/** A field's value as a person reads it. */
export function valueSaid(f: SayField, v: string): string {
  if (!v) return "";
  if (f.kind === "yesno") return v === "true" ? "Yes" : "No";
  if (f.kind === "one" || f.kind === "thing") return f.options?.find((o) => o.value === v)?.label ?? v;
  if (f.kind === "day" || f.kind === "moment") {
    const d = new Date(f.kind === "day" ? `${v}T00:00` : v);
    if (!Number.isFinite(d.getTime())) return v;
    const day = d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
    return f.kind === "day" ? day : `${day}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  }
  if (f.kind === "clock") { const d = new Date(`2026-01-01T${v}`); return Number.isFinite(d.getTime()) ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : v; }
  return v;
}
