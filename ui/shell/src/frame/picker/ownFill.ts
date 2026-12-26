// What goes into a command of the person's own when it runs (CONTRACT § 3.17): the answers to what it asks for, the words Mini fills
// in by itself ({today}, {tomorrow}, {time}), and in steps a field of what an earlier step's action answered ({step1.id}). Reads
// the answers out of what is typed beside the command too. Pure.
import type { LauncherOwnAsk, LauncherBody, LauncherStep } from "@mini/types/launcherSettings";
import { addDays, clockSaid, dayAlone, dayInLine, startOfDay, type Reading } from "@mini/kit/src/quickAdd";
import { humanize, schemaToFields, type Field, type FormValues } from "../../state/schema";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** `{what}`, `{today}`, `{step1.note.id}`. */
const NAME = "[a-z][a-z0-9]{0,19}(?:\\.[A-Za-z0-9_]{1,40}){0,3}";
export const tokens = (): RegExp => new RegExp(`\\{(${NAME})\\}`, "g");
const WHOLE = new RegExp(`^\\{(${NAME})\\}$`);
const STEP = /^step([1-8])((?:\.[A-Za-z0-9_]+)*)$/;
/** What Mini fills in by itself, and what a person calls it. */
export const BY_ITSELF: readonly { key: string; title: string }[] = [
  { key: "today", title: "Today’s date" }, { key: "tomorrow", title: "Tomorrow’s date" }, { key: "time", title: "The time now" },
];
/** A day or a time in words ({day.words}: "Fri 2 Jan"), for a sentence; without it, as an app reads it (2027-01-02). */
export const IN_WORDS = ".words";
/** The question or the built-in a name is about: `day` for `{day.words}`. */
export const baseName = (name: string): string => (name.endsWith(IN_WORDS) ? name.slice(0, -IN_WORDS.length) : name);

/** Every name in the braces of `v`, however deep. */
export function namesIn(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === "string") for (const m of v.matchAll(tokens())) out.add(m[1]!);
  else if (Array.isArray(v)) for (const x of v) namesIn(x, out);
  else if (isObj(v)) for (const x of Object.values(v)) namesIn(x, out);
  return out;
}
/** Which earlier step a name is about ({step2.id} → 2), or null. */
export const stepOf = (name: string): number | null => { const m = STEP.exec(name); return m ? Number(m[1]) : null; };

const asText = (v: unknown): string => (typeof v === "string" ? v : v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
type Look = (name: string) => unknown;
/** `look` answers undefined for a name that is not its own: that one stays as it is written. */
const inText = (s: string, look: Look, wrap: (t: string) => string = (t) => t): string => s.replace(tokens(), (all, name: string) => { const v = look(name); return v === undefined ? all : wrap(asText(v)); });
/** A value that is only one name becomes that very value; an answer left empty leaves its field out. */
function inValue(v: unknown, look: Look): unknown {
  if (typeof v === "string") { const only = WHOLE.exec(v)?.[1], found = only ? look(only) : undefined; return found === undefined ? inText(v, look) : found === "" ? undefined : found; }
  if (Array.isArray(v)) return v.map((x) => inValue(x, look)).filter((x) => x !== undefined);
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, inValue(x, look)]).filter(([, x]) => x !== undefined));
  return v;
}
function fillStep<T extends LauncherStep>(s: T, look: Look): T {
  switch (s.do) {
    case "ask": return { ...s, prompt: inText(s.prompt, look) };
    case "link": return { ...s, url: inText(s.url, look, encodeURIComponent) };
    case "run": return s.input ? { ...s, input: inValue(s.input, look) as Obj } : s;
    case "open": return s.params ? { ...s, params: inValue(s.params, look) as Obj } : s;
    default: return s;
  }
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });
const two = (n: number): string => String(n).padStart(2, "0");
export const isoDay = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const isoTime = (t: number): string => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

/** `o` with the answers in it, and what Mini knows by itself. What a step answers is filled in when its turn comes (`fillFromSteps`). */
export function fillOwn<T extends LauncherBody>(o: T, answers: Readonly<Record<string, string>>, now: number): T {
  const next = addDays(startOfDay(now), 1);
  const own: Record<string, string> = { today: isoDay(now), tomorrow: isoDay(next), time: isoTime(now), [`today${IN_WORDS}`]: dayFmt.format(now), [`tomorrow${IN_WORDS}`]: dayFmt.format(next), [`time${IN_WORDS}`]: clockSaid(now) };
  const look: Look = (n) => (Object.hasOwn(answers, n) ? answers[n] : own[n]);
  return o.do === "steps" ? { ...o, steps: o.steps.map((s) => fillStep(s, look)) } : fillStep(o as LauncherStep & T, look);
}

/** A step with what the steps before it answered. `missing`: the step that did not answer what this one needs. */
export function fillFromSteps<T extends LauncherStep>(s: T, answered: readonly unknown[]): { step: T } | { missing: number } {
  let missing = 0;
  const step = fillStep(s, (name) => {
    const m = STEP.exec(name);
    if (!m) return undefined;
    let v: unknown = answered[Number(m[1]) - 1];
    for (const k of m[2]!.split(".").filter(Boolean)) v = isObj(v) && Object.hasOwn(v, k) ? v[k] : undefined;
    if (v === undefined || v === null) { missing ||= Number(m[1]); return ""; }
    return v;
  });
  return missing ? { missing } : { step };
}

/** What was filled in is text; a number or a yes-or-no goes to the action as one. What cannot be read stays, and the action says so. */
export function typedInput(schema: unknown, input: Obj): Obj {
  const by = new Map(schemaToFields(schema).map((f) => [f.key, f]));
  const types = isObj(schema) && isObj(schema.properties) ? schema.properties : {};
  return Object.fromEntries(Object.entries(input).map(([k, v]) => {
    const f = by.get(k), p = types[k];
    const alsoText = isObj(p) && Array.isArray(p.type) && p.type.includes("string");
    if (typeof v === "string" && v.trim() && !alsoText && (f?.type === "number" || f?.type === "integer") && Number.isFinite(Number(v))) return [k, Number(v)];
    if (typeof v === "string" && f?.type === "boolean" && /^(true|false)$/.test(v)) return [k, v === "true"];
    if (typeof v === "number" && f?.type === "string") return [k, String(v)];
    return [k, v];
  }));
}

// ---------------------------------------------------------------- what it asks for

/** The boxes beside the command's name. */
export const askFields = (asks: readonly LauncherOwnAsk[]): Field[] => asks.map((a) => ({
  key: a.key, label: a.title, required: !a.optional,
  ...(a.options ? { type: "enum" as const, options: a.options.map((o) => ({ value: o, label: o })) } : { type: a.kind === "number" ? "number" as const : "string" as const }),
}));
/** "Asks for What, Day and Time". */
export const asksLine = (asks: readonly LauncherOwnAsk[]): string => { const t = asks.map((a) => a.title); return `Asks for ${t.length > 1 ? `${t.slice(0, -1).join(", ")} and ${t.at(-1)}` : t[0]}`; };

const CLOCK = /^(?:at\s+)?(\d{1,2})(?:[:.]?([0-5]\d))?\s*([ap])?\.?(?:m\.?)?$/i;
/** Minutes into the day for "1pm", "13:30", "noon" or "9", or null. */
export function clockOf(typed: string): number | null {
  const t = typed.trim().toLowerCase().replace(/^at\s+/, "");
  if (t === "noon" || t === "midday") return 720;
  if (t === "midnight") return 0;
  const m = CLOCK.exec(t);
  if (!m || (/m/.test(t) && !m[3])) return null;
  let h = Number(m[1]);
  if (m[3] ? h < 1 || h > 12 : h > 23) return null;
  if (m[3]) h = (h % 12) + (m[3] === "p" ? 12 : 0);
  return h * 60 + Number(m[2] ?? 0);
}
/** The start of the day said, "friday" or "2027-01-08", or null. */
export function dayOf(typed: string, r: Reading): number | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typed.trim());
  if (!iso) return dayAlone(typed, r);
  const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  return isoDay(d.getTime()) === typed.trim() ? d.getTime() : null;
}

/** One answer as the steps get it, and as the person reads it back; null when it cannot be read. */
function answerOf(a: LauncherOwnAsk, typed: string, r: Reading): { value: string; said: string } | null {
  const t = typed.trim();
  if (a.kind === "day") { const d = dayOf(t, r); return d === null ? null : { value: isoDay(d), said: dayFmt.format(d) }; }
  if (a.kind === "time") { const m = clockOf(t); return m === null ? null : { value: `${two(Math.floor(m / 60))}:${two(m % 60)}`, said: clockSaid(startOfDay(r.now) + m * 60_000) }; }
  if (a.kind === "number") return Number.isFinite(Number(t.replace(",", "."))) ? { value: String(Number(t.replace(",", "."))), said: t } : null;
  if (a.options) { const o = a.options.find((x) => x.toLowerCase() === t.toLowerCase()); return o === undefined ? null : { value: o, said: o }; }
  return { value: t, said: t };
}
const LIKE = { day: "a day. Try friday, tomorrow or 12 March", time: "a time. Try 1pm or 13:30", number: "a number" } as const;

/** What was given, ready for the steps; `lacks`: one that is needed is still empty; `problem`: one cannot be read, in a sentence. */
export function readAnswers(asks: readonly LauncherOwnAsk[], given: FormValues, r: Reading): { answers: Record<string, string>; lacks?: string } | { problem: string } {
  const answers: Record<string, string> = {};
  let lacks: string | undefined;
  for (const a of asks) {
    const typed = String(given[a.key] ?? "").trim();
    if (!typed) { answers[a.key] = ""; answers[a.key + IN_WORDS] = ""; if (!a.optional) lacks ??= a.key; continue; }
    const v = answerOf(a, typed, r);
    if (!v) return { problem: `${a.title}: Mini could not read “${typed}” as ${a.options ? "one of the choices" : LIKE[a.kind ?? "number"]}.` };
    answers[a.key] = v.value;
    answers[a.key + IN_WORDS] = v.said;
  }
  return { answers, ...(lacks ? { lacks } : {}) };
}
const HOW = { day: "A day can be friday, tomorrow or 12 March.", time: "A time can be 1pm or 13:30." } as const;
/** What Mini understood, while it is typed: "Day: Fri, Jan 2 · Time: 1:00 PM". Before there is any, how a day and a time can be said. */
export function understood(asks: readonly LauncherOwnAsk[], given: FormValues, r: Reading): string {
  const said = asks.flatMap((a) => {
    const typed = String(given[a.key] ?? "").trim(), v = typed && (a.kind === "day" || a.kind === "time") ? answerOf(a, typed, r) : null;
    return v ? [`${a.title}: ${v.said}`] : [];
  }).join("  ·  ");
  return said || (["day", "time"] as const).filter((k) => asks.some((a) => a.kind === k)).map((k) => HOW[k]).join(" ");
}
/** What is typed beside a command, as its row reads it back: "Budget review · Tue, Dec 29 · 3:00 PM", and what it will still ask for. */
export function heard(rest: string, asks: readonly LauncherOwnAsk[], r: Reading): string {
  const given = splitAnswers(rest, asks, r), read = readAnswers(asks, given, r);
  if ("problem" in read) return read.problem;
  const said = asks.flatMap((a) => read.answers[a.key + IN_WORDS] || []), left = asks.filter((a) => !a.optional && !read.answers[a.key]);
  return [...said, ...(left.length ? [asksLine(left)] : [])].join(" · ");
}

const CLOCK_ENDS = /(?:^|\s)(?:at\s+)?(noon|midday|midnight|\d{1,2}(?:[:.]\d{2})?\s*[ap]\.?m?\.?|\d{1,2}:\d{2})$/i;
/**
 * The answers in what is typed beside the command. With commas they come in the order asked: "Lunch, friday, 1pm". Without, a time and
 * a day are found where the words end, and the rest is the first thing asked: "Lunch with Sam friday 1pm".
 */
export function splitAnswers(rest: string, asks: readonly LauncherOwnAsk[], r: Reading): FormValues {
  const out: FormValues = Object.fromEntries(asks.map((a) => [a.key, ""]));
  const text = rest.trim(), parts = text.split(/\s*[,;]\s*/);
  if (!text || !asks.length) return out;
  const choice = (a: LauncherOwnAsk, t: string) => a.options?.find((o) => o.toLowerCase() === t.toLowerCase()) ?? a.options?.find((o) => o.toLowerCase().startsWith(t.toLowerCase())) ?? t;
  if (asks.length > 1 && parts.length > 1) {
    const head = parts.slice(0, asks.length - 1), tail = parts.slice(asks.length - 1).join(", ");
    for (const [i, a] of asks.entries()) { const t = i < asks.length - 1 ? head[i] ?? "" : tail; out[a.key] = a.options && t ? choice(a, t) : t; }
    return out;
  }
  let left = text;
  const time = asks.find((a) => a.kind === "time"), day = asks.find((a) => a.kind === "day"), words = asks.find((a) => !a.kind && !a.options);
  const takeTime = () => { const m = time && !out[time.key] ? CLOCK_ENDS.exec(left) : null; if (time && m && clockOf(m[1]!) !== null) { out[time.key] = m[1]!; left = left.slice(0, m.index).trim(); } };
  takeTime();
  if (day && left) {
    if (dayAlone(left, r) !== null) { out[day.key] = left; left = ""; }
    else { const d = dayInLine(left, r); if (d) { out[day.key] = isoDay(d.day); left = d.title; } }
  }
  takeTime();
  if (!left) return out;
  const to = words ?? asks.find((a) => !out[a.key]);
  if (to) out[to.key] = to.options ? choice(to, left) : left;
  return out;
}

// ---------------------------------------------------------------- what a step answers

export interface Answered { path: string; label: string }
// `message` is for the notice, and is often left out.
const SKIP = new Set(["undo", "version", "already", "created", "ok", "status", "message"]);
const FIRST = ["title", "name", "text", "id", "url", "path"];
const LABEL: Record<string, string> = { title: "Its name", name: "Its name", text: "Its text", id: "The thing itself", url: "Its address", path: "Where it is" };
const simple = (p: unknown): boolean => isObj(p) && !Array.isArray(p.enum) && [p.type].flat().some((t) => t === "string" || t === "number" || t === "integer");
/** The fields of an action's answer that a later step can use, the most useful first: the plain ones, and those of the one thing in it. */
export function answeredBy(output: unknown): Answered[] {
  const props = isObj(output) && isObj(output.properties) ? output.properties : {};
  const found: { path: string; key: string }[] = [];
  for (const [k, p] of Object.entries(props)) {
    if (SKIP.has(k)) continue;
    if (simple(p)) found.push({ path: k, key: k });
    else if (isObj(p) && isObj(p.properties)) for (const [k2, p2] of Object.entries(p.properties)) if (!SKIP.has(k2) && simple(p2)) found.push({ path: `${k}.${k2}`, key: k2 });
  }
  const rank = (k: string) => { const i = FIRST.indexOf(k); return i < 0 ? (/Id$/.test(k) ? 4.5 : FIRST.length) : i; };
  const seen = new Set<string>();
  return found.sort((a, b) => rank(a.key) - rank(b.key)).flatMap(({ path, key }) => {
    const label = LABEL[key] ?? (/Id$/.test(key) ? `The ${humanize(key.slice(0, -2)).toLowerCase()} itself` : humanize(key));
    if (seen.has(label)) return [];
    seen.add(label);
    return [{ path, label }];
  });
}
