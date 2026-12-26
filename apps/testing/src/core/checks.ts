// Checks: what each one says as a sentence, whether an answer keeps to it, and what came instead when it does not.
import { type Json, getAt, parseJson, plainOf, rawAt, sayPlace } from "./json";
import { secretPlace } from "./secrets";
import { type Answer, type Check, type CheckOp, type Path, type ValueKind, newId } from "./types";
import { type Lookup, fill, namesIn } from "./values";

export interface CheckResult { id: string; ok: boolean; expected: string; got: string; at?: string; lost?: boolean }

export type JsonKind = "text" | "number" | "flag" | "nothing" | "list" | "group";
export const kindOf = (v: Json): JsonKind => (v === null ? "nothing" : Array.isArray(v) ? "list" : typeof v === "string" ? "text" : typeof v === "number" ? "number" : typeof v === "boolean" ? "flag" : "group");
export const KIND_WORDS: Record<JsonKind, string> = { text: "text", number: "a number", flag: "true or false", nothing: "null", list: "a list", group: "a group of values" };

// ---------------------------------------------------------------- making one

export const statusCheck = (status: number): Check => ({ id: newId("k"), on: "status", op: "is", value: String(status) });
/** A limit a server that answered in `ms` keeps to on a slower day: at least twice as long, on a round number. */
export function limitFor(ms: number): number {
  const steps = [100, 200, 300, 500, 1000, 2000, 3000, 5000, 10_000, 20_000, 30_000, 60_000];
  return steps.find((s) => s >= ms * 2) ?? Math.ceil((ms * 2) / 10_000) * 10_000;
}
export const timeCheck = (ms: number): Check => ({ id: newId("k"), on: "time", op: "within", value: String(limitFor(ms)) });
export const headerCheck = (name: string, value: string): Check => ({ id: newId("k"), on: "header", op: "is", name, value });
export const textCheck = (value = ""): Check => ({ id: newId("k"), on: "text", op: "contains", value });

const MAX_IS = 2000;
/** What can be checked about a value someone pressed, the most useful first. */
export function offersFor(path: Path, at: string, raw: string): { label: string; check: Check }[] {
  const v = parseJson(raw)?.value;
  if (v === undefined) return [];
  const kind = kindOf(v), base = { on: "body" as const, path, at }, secret = secretPlace({ on: "body", path });
  const make = (op: CheckOp, value = "", k?: ValueKind): Check => ({ id: newId("k"), ...base, op, value, ...(k ? { kind: k } : {}) });
  const type = { label: `is any ${kind === "text" ? "text" : kind === "number" ? "number" : KIND_WORDS[kind].replace(/^a /, "")}`, check: make("type", kind) };
  const there = { label: "is there", check: make("exists") };
  const same = { label: kind === "nothing" ? "is null" : kind === "flag" ? `is ${raw}` : "is exactly this", check: make("is", plainOf(raw), kind === "list" || kind === "group" ? "json" : kind) };
  if (secret) return [type, there];
  if (kind === "list") { const n = (v as Json[]).length; return [{ label: n ? `has at least ${n === 1 ? "1 entry" : `${n} entries`}` : "has at least 1 entry", check: make("atLeast", String(Math.max(1, n))) }, type, ...(raw.length <= MAX_IS && !n ? [{ label: "is an empty list", check: make("is", "[]", "json") }] : [])]; }
  if (kind === "group") return [there, type];
  if (kind === "text") return [...(raw.length <= MAX_IS ? [same] : []), { label: "contains…", check: make("contains", (v as string).slice(0, 80)) }, type, there];
  return [same, ...(kind === "nothing" ? [] : [type]), there];
}

/** The ways a check can be turned into another about the same place. */
export function opsFor(c: Check): { op: CheckOp; label: string }[] {
  if (c.on === "status") return [{ op: "is", label: "is" }, { op: "success", label: "is a success" }];
  if (c.on === "time") return [{ op: "within", label: "within" }];
  if (c.on === "text") return [{ op: "contains", label: "contains" }];
  if (c.on === "header") return [{ op: "is", label: "is" }, { op: "contains", label: "contains" }, { op: "exists", label: "is there" }];
  return [{ op: "is", label: "is" }, { op: "contains", label: "contains" }, { op: "type", label: "is any" }, { op: "atLeast", label: "has at least" }, { op: "exists", label: "is there" }, { op: "missing", label: "is not there" }];
}
export const TYPES: { value: JsonKind; label: string }[] = [{ value: "text", label: "text" }, { value: "number", label: "number" }, { value: "flag", label: "true or false" }, { value: "list", label: "list" }, { value: "group", label: "group of values" }];
export const needsValue = (c: Check): boolean => c.op === "is" || c.op === "contains" || c.op === "within" || c.op === "atLeast";

/** The check with another way of looking, and a value that makes sense for it. */
export function withOp(c: Check, op: CheckOp): Check {
  const { kind, lost, ...rest } = c;
  if (op === "type") return { ...rest, op, value: kind === "json" || !kind ? "text" : kind };
  if (op === "exists" || op === "missing" || op === "success") return { ...rest, op, value: "" };
  if (op === "atLeast") return { ...rest, op, value: /^\d+$/.test(c.value) ? c.value : "1" };
  const old = c.op === "type" ? "" : c.value;
  return { ...rest, op, value: old, ...(op === "is" && c.on === "body" ? { kind: kind ?? guess(old) } : {}), ...(lost ? { lost } : {}) };
}
const guess = (v: string): ValueKind => (v === "null" ? "nothing" : v === "true" || v === "false" ? "flag" : /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(v) ? "number" : "text");
/** The check with the value a person typed. Text stays text ("42" in quotes), a number that is no longer one becomes text. */
export function withValue(c: Check, value: string): Check {
  const { lost: _lost, ...rest } = c;
  if (c.op !== "is" || c.on !== "body") return { ...rest, value };
  return { ...rest, value, kind: c.kind === "text" ? "text" : c.kind === "json" ? (parseJson(value) ? "json" : "text") : guess(value) };
}

// ---------------------------------------------------------------- in words

/** What the check is about: "Status", "Header content-type", "user.name". */
export const subjectOf = (c: Check): string => (c.on === "status" ? "Status" : c.on === "time" ? "Answers" : c.on === "text" ? "The answer" : c.on === "header" ? `Header ${c.name ?? ""}` : sayPlace(c.path ?? []));
const inQuotes = (c: Check): boolean => c.op === "contains" || (c.op === "is" && ((c.on === "body" && c.kind === "text") || c.on === "header"));
const cut = (s: string, n = 120): string => (s.length > n ? `${s.slice(0, n)}…` : s);
const said = (c: Check, v = c.value): string => (inQuotes(c) ? `“${cut(v)}”` : cut(v));

export function sentence(c: Check): string {
  const who = subjectOf(c);
  if (c.lost) return `${who} ${c.op === "contains" ? "contains" : "is"} a value that was not kept`;
  switch (c.op) {
    case "within": return `Answers within ${sayMs(Number(c.value))}`;
    case "success": return "Status is a success";
    case "type": return `${who} is any ${TYPES.find((t) => t.value === c.value)?.label ?? c.value}`;
    case "exists": return `${who} is there`;
    case "missing": return `${who} is not there`;
    case "atLeast": return `${who} has at least ${c.value === "1" ? "1 entry" : `${c.value} entries`}`;
    default: return `${who} ${c.op} ${said(c)}`;
  }
}
export const sayMs = (ms: number): string => (ms >= 10_000 ? `${Math.round(ms / 1000)} s` : ms >= 1000 ? `${(Math.round(ms / 100) / 10).toString()} s` : `${Math.round(ms)} ms`);

const STATUS: Record<number, string> = { 100: "Continue", 200: "OK", 201: "Created", 202: "Accepted", 204: "No content", 206: "Part of the content", 301: "Moved for good", 302: "Found elsewhere", 303: "See another address", 304: "Not changed", 307: "Moved for now", 308: "Moved for good", 400: "Bad request", 401: "Not signed in", 402: "Payment needed", 403: "Not allowed", 404: "Not found", 405: "Method not allowed", 406: "Not acceptable", 408: "Timed out", 409: "Conflict", 410: "Gone", 411: "Length needed", 412: "Condition failed", 413: "Body too large", 415: "Type not supported", 418: "I'm a teapot", 422: "Could not be processed", 423: "Locked", 425: "Too early", 428: "Condition needed", 429: "Too many requests", 431: "Headers too large", 451: "Not available for legal reasons", 500: "Server error", 501: "Not built", 502: "Bad gateway", 503: "Not available", 504: "Gateway timed out" };
export const statusWords = (s: number): string => STATUS[s] ?? (s >= 500 ? "Server error" : s >= 400 ? "Refused" : s >= 300 ? "Moved" : s >= 200 ? "Success" : "Answered");

// ---------------------------------------------------------------- holding an answer to it

export interface Subject { answer: Answer; json?: { value: Json } | null }
/** An answer is read once, however often its checks are changed: one of 10 MB takes a moment. */
const read = new WeakMap<Answer, Subject>();
export function subjectFor(answer: Answer): Subject {
  let s = read.get(answer);
  if (!s) { s = { answer, json: answer.text === undefined ? null : parseJson(answer.text) }; read.set(answer, s); }
  return s;
}
export const headerOf = (a: Answer, name: string): string | undefined => { const k = Object.keys(a.headers).find((h) => h.toLowerCase() === name.trim().toLowerCase()); return k === undefined ? undefined : a.headers[k]; };

const NOTHING = "nothing there";
/** JSON with its keys in order, so two groups that hold the same are the same. */
const settled = (v: Json): string => JSON.stringify(v, (_k, x: Json) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const sameNumber = (a: string, b: string): boolean => { const x = Number(a), y = Number(b); return a.trim() === b.trim() || (x === y && Number.isSafeInteger(Math.trunc(x))); };

export function evaluate(c: Check, s: Subject): CheckResult {
  const { answer: a } = s, base = { id: c.id, ...(c.at ? { at: c.at } : {}) };
  const out = (ok: boolean, expected: string, got: string): CheckResult => ({ ...base, ok, expected, got });
  if (c.lost) return { ...base, ok: false, expected: "a value that was not kept", got: "nothing to compare with", lost: true };
  if (c.on === "status") return c.op === "success" ? out(a.status >= 200 && a.status < 300, "a success", String(a.status)) : out(String(a.status) === c.value.trim(), c.value.trim() || "a number", String(a.status));
  if (c.on === "time") { const max = Number(c.value); return out(a.ms <= max, `an answer within ${sayMs(max)}`, sayMs(a.ms)); }
  if (c.on === "text") return out((a.text ?? "").includes(c.value), `“${cut(c.value)}” somewhere in it`, a.text ? "an answer without it" : "an empty answer");
  if (c.on === "header") {
    const v = headerOf(a, c.name ?? ""), hide = secretPlace(c), got = v === undefined ? "no such header" : hide ? "a different value" : `“${cut(v)}”`;
    if (c.op === "exists") return out(v !== undefined, "it to be there", got);
    return c.op === "contains" ? out(v?.toLowerCase().includes(c.value.toLowerCase()) ?? false, `something with “${cut(c.value)}”`, got) : out(v === c.value, `“${cut(c.value)}”`, got);
  }
  if (!s.json) return out(c.op === "missing", expectation(c), a.text ? "an answer that is not JSON" : "an empty answer");
  const path = c.path ?? [], v = getAt(s.json.value, path), raw = v === undefined ? undefined : rawAt(a.text ?? "", path) ?? JSON.stringify(v);
  const got = v === undefined ? NOTHING : secretPlace(c) ? "a different value" : typeof v === "string" ? `“${cut(v)}”` : Array.isArray(v) ? `a list of ${v.length}` : v && typeof v === "object" ? "a group of values" : cut(raw ?? "");
  if (c.op === "exists") return out(v !== undefined, expectation(c), got);
  if (c.op === "missing") return out(v === undefined, expectation(c), got);
  if (v === undefined) return out(false, expectation(c), NOTHING);
  if (c.op === "type") return out(kindOf(v) === c.value, expectation(c), kindOf(v) === c.value ? got : KIND_WORDS[kindOf(v)]);
  if (c.op === "atLeast") return out(Array.isArray(v) && v.length >= Number(c.value), expectation(c), Array.isArray(v) ? (v.length === 1 ? "1 entry" : `${v.length} entries`) : got);
  if (c.op === "contains") return out(typeof v === "string" ? v.includes(c.value) : Array.isArray(v) ? v.some((x) => (typeof x === "string" ? x : JSON.stringify(x)) === c.value) : (raw ?? "").includes(c.value), expectation(c), got);
  if (c.kind === "number") return out(typeof v === "number" && sameNumber(raw ?? "", c.value), expectation(c), got);
  if (c.kind === "text") return out(v === c.value, expectation(c), got);
  if (c.kind === "json") { const w = parseJson(c.value); return out(!!w && settled(w.value) === settled(v), Array.isArray(w?.value) && !w.value.length ? "an empty list" : expectation(c), got); }
  return out(raw === c.value.trim() || (c.kind === undefined && (v === c.value || (typeof v === "number" && sameNumber(raw ?? "", c.value)))), expectation(c), got);
}
function expectation(c: Check): string {
  if (c.op === "exists") return "it to be there";
  if (c.op === "missing") return "nothing there";
  if (c.op === "type") return KIND_WORDS[c.value as JsonKind] ?? c.value;
  if (c.op === "atLeast") return `at least ${c.value === "1" ? "1 entry" : `${c.value} entries`}`;
  if (c.op === "contains") return `something with ${said(c)}`;
  return said(c) || "a value";
}
/** "Expected 200, got 500". */
export const gotLine = (r: Pick<CheckResult, "expected" | "got">): string => `expected ${r.expected}, got ${r.got}`;

/** A check that compares with a value (`{{expected}}`), with that value in place, or the names that have none. */
export function fillCheck(c: Check, look: Lookup): { check: Check; missing: string[] } {
  if (!namesIn(c.value).length) return { check: c, missing: [] };
  const missing: string[] = [], value = fill(c.value, look, missing).trim();
  // A cell in a table is only text: "is {{total}}" holds for the number 12 as for the text "12", so the check loses its kind.
  const { kind, ...rest } = c;
  return { check: c.on === "body" && c.op === "is" && kind !== "json" ? { ...rest, value } : { ...c, value }, missing };
}
