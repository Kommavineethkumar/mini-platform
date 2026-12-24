// The same requests sent to two servers, and what differs in the answers, by what they mean and not letter by letter: a group's
// order says nothing, entries of a list are matched by their id, and 12.5 is 12.50. What changes on every call (times, request
// ids) is found by asking the first server twice, and left out.
import { statusWords } from "./checks";
import { type Json, parseJson, sayPlace } from "./json";
import { type Deps, type Outcome, runAll } from "./run";
import { scrubText, secretName } from "./secrets";
import type { Answer, Collection, Req, ValueSet } from "./types";
import { labelOf, splitUrl } from "./address";
import { fill, lookIn } from "./values";

/** One thing that differs. `key` names the place for all entries of a list at once (`$.teas[].price`), and is what "ignore" keeps. */
export interface Diff { key: string; where: string; says: string; /** How many more like it, in other entries of the same list. */ more?: number }
export const sayDiff = (d: Diff): string => `${d.where} ${d.says}${d.more ? `, and ${d.more} more like it` : ""}`;

/** Headers that change what a client does. The rest (dates, request ids, the server's name) says nothing about the answer. */
const HEADERS = /^(?:content-type|content-language|content-disposition|cache-control|location|www-authenticate|allow|vary|retry-after|link|deprecation|sunset|access-control-.*|strict-transport-security|content-security-policy|x-content-type-options|x-frame-options)$/;

// ---------------------------------------------------------------- JSON by meaning

const BIG = "\u0001n:";
/** JSON read without losing digits: a number longer than JavaScript holds is kept as it is written. */
function read(text: string): Json | undefined {
  const exact = text.replace(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (m) => (m[0] === '"' || m.length < 16 || String(Number(m)) === m ? m : `"\\u0001n:${m}"`));
  return (parseJson(exact) ?? parseJson(text))?.value;
}
const isBig = (v: Json): v is string => typeof v === "string" && v.startsWith(BIG);
type Kind = "text" | "number" | "flag" | "null" | "list" | "group";
const kindOf = (v: Json): Kind => (v === null ? "null" : Array.isArray(v) ? "list" : typeof v === "string" ? (isBig(v) ? "number" : "text") : typeof v === "number" ? "number" : typeof v === "boolean" ? "flag" : "group");
const cut = (s: string): string => (s.length > 80 ? `${s.slice(0, 80)}…` : s);
const plain = (v: Json): string => { const k = kindOf(v); return k === "list" ? `a list of ${(v as Json[]).length}` : k === "group" ? "a group of values" : isBig(v) ? v.slice(BIG.length) : typeof v === "string" ? cut(v) : String(v); };
const said = (v: Json): string => (kindOf(v) === "text" ? `“${plain(v)}”` : plain(v));
/** A value beside one of another kind: "12.50 as text". */
const saidAs = (v: Json): string => { const k = kindOf(v); return k === "text" ? `${v === "" ? "empty" : plain(v)} as text` : k === "number" ? `${plain(v)} as a number` : plain(v); };

type Obj = { [k: string]: Json };
const isObj = (v: Json | undefined): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const IDS = ["id", "_id", "uuid", "key", "code", "slug", "sku", "name"];
/** The field both lists can be matched by: every entry has one, no two alike, and at least one is on both sides. */
function idOf(a: readonly Json[], b: readonly Json[]): string | undefined {
  const ids = (list: readonly Json[], f: string) => list.map((x) => (isObj(x) && (typeof x[f] === "string" || typeof x[f] === "number") ? String(x[f]) : undefined));
  return IDS.find((f) => { const x = ids(a, f), y = ids(b, f), whole = (l: (string | undefined)[]) => !l.includes(undefined) && new Set(l).size === l.length; return whole(x) && whole(y) && x.some((v) => y.includes(v)); });
}
/** A place as both what it is called and the key it is ignored by. */
interface At { words: string; key: string; secret: boolean }
const into = (at: At, k: string): At => ({ words: `${at.words}${at.words ? "." : ""}${sayPlace([k])}`, key: `${at.key}${/^[A-Za-z_]\w*$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`}`, secret: at.secret || secretName(k) });
const entry = (at: At, which: string): At => ({ ...at, words: `${at.words || "the list"}[${which}]`, key: `${at.key}[]` });
const settled = (v: Json): string => JSON.stringify(v, (_k, x: Json) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) : x));

interface Hosts { a: string; b: string }
/** Each server naming itself (`"self": "https://test.example.com/…"`) is the same thing said by both. */
const bare = (s: string, host: string): string => (host ? s.split(host).join("\u0002") : s);

function walk(a: Json, b: Json, at: At, hosts: Hosts, out: Diff[]): void {
  const where = at.words || "The answer", put = (says: string, key = at.key, w = where): void => { out.push({ key, where: w, says }); };
  const ka = kindOf(a), kb = kindOf(b);
  if (ka !== kb) { put(at.secret ? "has another value" : a === null ? `was null, now ${said(b)}` : b === null ? `was ${said(a)}, now null` : ka === "list" || ka === "group" || kb === "list" || kb === "group" ? `was ${said(a)}, now ${said(b)}` : `was ${plain(a)}, now ${saidAs(b)}`); return; }
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(a)) { const next = into(at, k); if (Object.hasOwn(b, k)) walk(a[k] as Json, b[k] as Json, next, hosts, out); else put(next.secret ? "is gone" : `is gone, was ${said(a[k] as Json)}`, next.key, next.words); }
    for (const k of Object.keys(b)) if (!Object.hasOwn(a, k)) { const next = into(at, k); put(next.secret ? "is new" : `is new: ${said(b[k] as Json)}`, next.key, next.words); }
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) { lists(a, b, at, hosts, out, put); return; }
  if (typeof a === "string" && typeof b === "string" && !isBig(a) ? bare(a, hosts.a) === bare(b, hosts.b) : a === b) return;
  put(at.secret ? "has another value" : `was ${said(a)}, now ${said(b)}`);
}
function lists(a: Json[], b: Json[], at: At, hosts: Hosts, out: Diff[], put: (says: string, key?: string) => void): void {
  const by = idOf(a, b), other = () => put("has the same entries in another order", `${at.key}#order`);
  if (by) {
    const id = (x: Json) => String((x as Obj)[by]), mine = new Map(a.map((x) => [id(x), x])), theirs = new Map(b.map((x) => [id(x), x])), name = (x: Json) => `${by} ${cut(plain((x as Obj)[by] as Json))}`;
    for (const x of a) { const y = theirs.get(id(x)); if (y === undefined) put(`no longer has ${name(x)}`, `${at.key}[]`); else walk(x, y, entry(at, name(x)), hosts, out); }
    for (const x of b) if (!mine.has(id(x))) put(`now has ${name(x)}`, `${at.key}[]`);
    const both = (l: Json[], o: Map<string, Json>) => l.map(id).filter((x) => o.has(x)).join("\u0000");
    if (both(a, theirs) !== both(b, mine)) put(a.length === b.length && mine.size === theirs.size && [...mine.keys()].every((k) => theirs.has(k)) ? "has the same entries in another order" : "has its entries in another order", `${at.key}#order`);
    return;
  }
  const flat = (l: readonly Json[]) => l.every((x) => x === null || typeof x !== "object");
  if (a.length === b.length && a.length > 1) { const s = (l: Json[]) => l.map(settled); if (s(a).join() !== s(b).join() && s(a).sort().join() === s(b).sort().join()) { other(); return; } }
  if (flat(a) && flat(b) && a.length + b.length <= 400) {
    const left = b.map((x) => bare(settled(x), hosts.b)), gone = a.filter((x) => { const i = left.indexOf(bare(settled(x), hosts.a)); if (i < 0) return true; left.splice(i, 1); return false; }), rest = a.map((x) => bare(settled(x), hosts.a)), came = b.filter((x) => { const i = rest.indexOf(bare(settled(x), hosts.b)); if (i < 0) return true; rest.splice(i, 1); return false; });
    if (gone.length === 1 && came.length === 1) { put(at.secret ? "has another value in it" : `had ${said(gone[0] as Json)}, now ${said(came[0] as Json)}`, `${at.key}[]`); return; }
    for (const x of gone) put(at.secret ? "has one value less" : `no longer has ${said(x)}`, `${at.key}[]`);
    for (const x of came) put(at.secret ? "has one value more" : `now has ${said(x)}`, `${at.key}[]`);
    return;
  }
  for (let i = 0; i < Math.min(a.length, b.length); i++) walk(a[i] as Json, b[i] as Json, entry(at, String(i)), hosts, out);
  if (a.length !== b.length) put(`had ${a.length} ${a.length === 1 ? "entry" : "entries"}, now ${b.length}`, `${at.key}#length`);
}

// ---------------------------------------------------------------- two answers

const hostOf = (a: Answer): string => splitUrl(a.url).authority;
const header = (a: Answer, name: string): string | undefined => Object.entries(a.headers).find(([k]) => k.toLowerCase() === name)?.[1];
const type = (v: string): string => v.toLowerCase().replace(/\s*;\s*/g, "; ").replace(/"/g, "");
/** Lists of words in a header are the same in any order and any case. */
const loose = (name: string, v: string): string => (/^(?:cache-control|vary|allow|access-control-allow-.*)$/.test(name) ? v.toLowerCase().split(",").map((x) => x.trim()).filter(Boolean).sort().join(", ") : name === "content-type" ? type(v) : v.trim());

/** Several entries that differ the same way are one difference: the first is shown, the others counted. */
function gathered(all: readonly Diff[]): Diff[] {
  const out = new Map<string, Diff>();
  for (const d of all) { const old = out.get(d.key); if (old) old.more = (old.more ?? 0) + 1; else out.set(d.key, { ...d }); }
  return [...out.values()];
}
export function compareAnswers(a: Answer, b: Answer): Diff[] {
  const out: Diff[] = [], hosts = { a: hostOf(a), b: hostOf(b) };
  if (a.status !== b.status) out.push({ key: "status", where: "Status", says: `was ${a.status} ${statusWords(a.status)}, now ${b.status} ${statusWords(b.status)}` });
  for (const name of [...new Set([a, b].flatMap((x) => Object.keys(x.headers).map((k) => k.toLowerCase())))].filter((k) => HEADERS.test(k)).sort()) {
    const x = header(a, name), y = header(b, name), where = `Header ${name}`, key = `header:${name}`;
    if (x === undefined) out.push({ key, where, says: `is new: ${cut(y ?? "")}` });
    else if (y === undefined) out.push({ key, where, says: `is gone, was ${cut(x)}` });
    else if (loose(name, bare(x, hosts.a)) !== loose(name, bare(y, hosts.b))) out.push({ key, where, says: `was ${cut(x)}, now ${cut(y)}` });
  }
  if (a.text === undefined || b.text === undefined) {
    if (a.base64 !== b.base64 || a.text !== b.text) out.push({ key: "text", where: "The file", says: a.size === b.size ? "is another one of the same size" : `was ${a.size} bytes, now ${b.size}` });
    return out;
  }
  const x = read(a.text), y = read(b.text), found: Diff[] = [];
  if (x !== undefined && y !== undefined) walk(x, y, { words: "", key: "$", secret: false }, hosts, found);
  else if (x !== undefined || y !== undefined) found.push({ key: "text", where: "The answer", says: `was ${x !== undefined ? "JSON" : a.text.trim() ? "not JSON" : "empty"}, now ${y !== undefined ? "JSON" : b.text.trim() ? "not JSON" : "empty"}` });
  else if (bare(a.text, hosts.a) !== bare(b.text, hosts.b)) {
    const p = bare(a.text, hosts.a).split(/\r?\n/), q = bare(b.text, hosts.b).split(/\r?\n/), i = p.findIndex((l, n) => l !== q[n]);
    found.push({ key: "text", where: "The text", says: i >= 0 ? `differs, first on line ${i + 1}` : `was ${p.length} lines, now ${q.length}` });
  }
  return [...out, ...gathered(found)];
}

/** Is this place, or one it is in, among those left out? */
export const leftOut = (key: string, keys: Iterable<string>): boolean => { for (const k of keys) if (key === k || (key.startsWith(k) && /^[.[#]/.test(key.slice(k.length)))) return true; return false; };
/** A place that is left out, for a person: "teas[].price", "header cache-control". */
export const sayKey = (key: string): string => (key === "status" ? "the status" : key === "text" ? "the text" : key.startsWith("header:") ? `header ${key.slice(7)}` : key === "$" ? "the answer" : key.replace(/^\$\.?/, "").replace(/#order$/, " in another order").replace(/#length$/, " having more or fewer entries"));

// ---------------------------------------------------------------- a whole collection

export const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
export const changesData = (r: Req): boolean => !r.page && !SAFE.has(r.method);
export interface Compared { id: string; /** Everything that differs and does not change by itself; `steady` are the places that do. */ diffs: Diff[]; steady: string[]; /** Why nothing can be said about this one. */ not?: string }

const addressOf = (r: Req, set: ValueSet): string => fill(r.url, lookIn(set, {}), []);
/** Why comparing would say nothing, before anything is sent. */
export function whyNotCompare(c: Collection, a: ValueSet | undefined, b: ValueSet | undefined): string | null {
  if (!a || !b || a.id === b.id) return "Choose two different sets of values.";
  const asked = c.requests.filter((r) => !r.page);
  if (!asked.length) return "Page checks cannot be compared, and there is nothing else in this collection.";
  return asked.every((r) => addressOf(r, a) === addressOf(r, b)) ? `Both sets lead to the same addresses. Write the server as a value, like {{base}}, in each request, and give it another address in “${b.name}”.` : null;
}

export interface CompareHooks { step?: (done: number, total: number) => void; stopped?: () => boolean }
/** Two calls that show what changes by itself are at least this far apart, so a time in seconds has moved on. */
export const APART_MS = 1100;

/**
 * Goes through the collection three times: the first server, the second, and the first again. The two calls to the first server are
 * the farthest apart, so whatever changed by itself between the servers' calls has changed between those two as well.
 */
export async function compareRun(c: Collection, a: ValueSet, b: ValueSet, deps: Deps, o: { changes: boolean }, hooks: CompareHooks = {}, wait: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<Compared[] | null> {
  const asked: Collection = { ...c, stopOnFail: false, requests: c.requests.filter((r) => !r.page && (o.changes || !changesData(r))).map((r) => ({ ...r, checks: [] })) }, total = asked.requests.length * 3;
  let done = 0;
  const pass = async (set: ValueSet) => new Map((await runAll(asked, set, deps, { stopped: hooks.stopped, done: () => hooks.step?.(++done, total) })).outcomes.map((x) => [x.id, x]));
  const from = deps.now(), one = await pass(a), two = await pass(b), left = APART_MS - (deps.now() - from);
  if (left > 0 && !hooks.stopped?.()) await wait(left);
  const again = await pass(a);
  if (hooks.stopped?.()) return null;
  return c.requests.map((r): Compared => {
    const none = { id: r.id, diffs: [], steady: [] };
    if (r.page) return { ...none, not: "Page checks are not compared" };
    if (!asked.requests.some((x) => x.id === r.id)) return { ...none, not: "Left out, because it changes data" };
    if (addressOf(r, a) === addressOf(r, b)) return { ...none, not: "Goes to the same address with both sets of values" };
    return pair(r.id, one.get(r.id), two.get(r.id), again.get(r.id), a.name, b.name);
  });
}
function pair(id: string, x: Outcome | undefined, y: Outcome | undefined, z: Outcome | undefined, nameA: string, nameB: string): Compared {
  const none = { id, diffs: [], steady: [] }, why = (o: Outcome | undefined, name: string) => `${name}: ${o?.why ?? "nothing came"}`;
  if (x?.answer && y?.answer) {
    // A second call that brought no answer shows nothing about what changes by itself, so nothing is called a difference on its word.
    if (!z?.answer) return { ...none, not: `Not certain. ${why(z, nameA)} the second time it was asked` };
    if (x.answer.status !== z.answer.status) return { ...none, not: `Not certain. ${nameA} answered ${x.answer.status} the first time and ${z.answer.status} the second` };
    const steady = compareAnswers(x.answer, z.answer).map((d) => d.key);
    return { id, diffs: compareAnswers(x.answer, y.answer).filter((d) => !leftOut(d.key, steady)), steady };
  }
  if (x?.state === "error" && y?.answer && z?.state === "error") return { ...none, diffs: [{ key: "answer", where: "An answer", says: `came only from ${nameB}. ${why(x, nameA)}` }] };
  if (x?.answer && y?.state === "error") return { ...none, diffs: [{ key: "answer", where: "An answer", says: `came only from ${nameA}. ${why(y, nameB)}` }] };
  return { ...none, not: why(x?.answer ? y : x, x?.answer ? nameB : nameA) };
}

export const seen = (x: Compared, ignore: readonly string[] = []): Diff[] => x.diffs.filter((d) => !leftOut(d.key, ignore));
/** "2 of 14 answers differ." and what could not be compared. */
export function saysCompare(rows: readonly Compared[], ignored: (id: string) => readonly string[]): { head: string; rest: string } {
  const sure = rows.filter((r) => !r.not), n = sure.length, bad = sure.filter((r) => seen(r, ignored(r.id)).length).length, not = rows.length - n;
  const head = !n ? "Nothing could be compared." : bad ? (n === 1 ? "The one answer differs." : `${bad} of ${n} answers ${bad === 1 ? "differs" : "differ"}.`) : n === 1 ? "The one answer is the same." : n === 2 ? "Both answers are the same." : `All ${n} answers are the same.`;
  return { head, rest: not && n ? `${not} ${not === 1 ? "was" : "were"} not compared.` : "" };
}
export function reportCompare(c: Collection, rows: readonly Compared[], names: { a: string; b: string }, when: string): string {
  const ignored = (id: string) => c.requests.find((r) => r.id === id)?.ignore ?? [], { head, rest } = saysCompare(rows, ignored);
  const lines = [`${c.name}: ${head}${rest ? ` ${rest}` : ""}`, `${when}. Was: ${names.a}. Now: ${names.b}.`, ""];
  for (const x of rows) { const r = c.requests.find((q) => q.id === x.id), d = seen(x, ignored(x.id)); if (r && (d.length || x.not)) lines.push(`${x.not ? "Not compared" : "Differs"}  ${labelOf(r)}`, ...(x.not ? [`    ${x.not}.`] : d.map((y) => `    ${sayDiff(y)}`))); }
  return scrubText(`${lines.join("\n").trim()}\n`);
}
