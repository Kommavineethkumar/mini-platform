// Labs, "Pretend server": a collection that answers in the place of the real server. What is kept of each answer, how a request
// becomes a place to answer at, and the table the host matches calls against (`net.listen`, crates/mini-caps/src/listen.rs).
// Nothing here talks to anyone.
import { hostOf, readQuery, splitUrl, withScheme } from "./address";
import { carriesSecret, scrubText, scrubUrl, secretName } from "./secrets";
import { type Answer, type Collection, type Method, type Req, newId } from "./types";
import { type Lookup, namesIn } from "./values";

/** How an answer behaves. The first is an ordinary answer; the others are what a program has to survive. */
export type Mood = "normal" | "slow" | "fail" | "busy" | "expired" | "drop" | "broken";
export interface Expect { op: "exactly" | "atLeast"; n: number }
/** One kept answer. `req` is the request it answers, which says the method and the address; one without it says its own. */
export interface Given {
  id: string; req?: string; method: Method; path: string;
  /** Answers only when what stands after the `?` of its address is asked too. */
  query?: boolean;
  status: number; headers: [string, string][]; body: string;
  mood: Mood;
  /** Slow: how long. Too many requests: when to come back. */
  seconds: number;
  /** The mood holds for the first so many calls. 0: always. */
  times: number;
  expect?: Expect;
}
export interface Pretend { port?: number; answers: Given[] }
export const NO_PRETEND: Pretend = { answers: [] };

export const MAX_GIVEN = 300_000;
/** One value in Mini's storage holds a megabyte. */
export const MAX_KEPT = 900_000;
/** What stands where a password or a key was. A program that needs one gets something, and it opens nothing. */
export const STAND_IN = "pretend-key";
const DOTS = "••••••";

export const MOODS: { value: Mood; label: string }[] = [
  { value: "normal", label: "Answers normally" }, { value: "slow", label: "Answers slowly" }, { value: "fail", label: "Fails (500)" }, { value: "busy", label: "Says too many requests (429)" },
  { value: "expired", label: "Says the sign-in expired (401)" }, { value: "drop", label: "Hangs up" }, { value: "broken", label: "Sends broken text" },
];
export const TIMES: { value: string; label: string }[] = [{ value: "0", label: "Every time" }, { value: "1", label: "The first time" }, { value: "2", label: "The first 2 times" }, { value: "3", label: "The first 3 times" }, { value: "5", label: "The first 5 times" }];
export const SLOW: { value: string; label: string }[] = ["1", "3", "10", "30", "60"].map((s) => ({ value: s, label: s === "1" ? "1 second" : `${s} seconds` }));

export const newGiven = (more: Partial<Given> = {}): Given => ({ id: newId("g"), method: "GET", path: "/", status: 200, headers: [["Content-Type", "application/json"]], body: "", mood: "normal", seconds: 3, times: 0, ...more });

// ---------------------------------------------------------------- what is kept

const pretendIn = (text: string): number => text.split(STAND_IN).length - 1;
/** A `Set-Cookie` keeps its name and what it says about itself; what it holds is replaced. */
const coverHeader = ([name, value]: [string, string]): [string, string] =>
  /^set-cookie$/i.test(name) ? [name, value.replace(/^(\s*[^=;,\s]+=)[^;]*/, `$1${STAND_IN}`)] : value !== STAND_IN && carriesSecret(name, value) ? [name, STAND_IN] : [name, scrubUrl(value, STAND_IN)];
/** The answer as it may be kept: whatever looks like a password or a key replaced, and how many were. */
export function coverGiven(g: Given): { given: Given; covered: number } {
  const body = scrubText(g.body, STAND_IN), headers = g.headers.map(coverHeader), path = scrubUrl(g.path, STAND_IN);
  const covered = Math.max(0, pretendIn(body) - pretendIn(g.body)) + headers.filter((h, i) => h[1] !== g.headers[i]?.[1]).length;
  return { given: { ...g, body, headers, path }, covered };
}

/** Headers of a server's own delivery, which say nothing about the answer, or that this one writes itself. */
const DELIVERY = /^(?:access-control-.*|accept-ranges|age|alt-svc|cf-.*|connection|content-(?:encoding|length|security-policy.*)|cross-origin-.*|date|expect-ct|expires|keep-alive|nel|permissions-policy|pragma|referrer-policy|report-to|reporting-endpoints|server|server-timing|strict-transport-security|te|trailer|transfer-encoding|upgrade|vary|via|x-(?:amz-.*|cache.*|content-type-options|dns-prefetch-control|download-options|envoy-.*|frame-options|permitted.*|powered-by|request-id|served-by|timer|trace.*|xss-protection))$/i;
/** The last answer of a request, as one to keep. A sentence when it cannot be. */
export function fromAnswer(r: Req, a: Answer, was?: Given): { given: Given; covered: number } | { error: string } {
  if (a.base64) return { error: "The last answer is a file, so it cannot be given again. Write one by hand." };
  const body = a.text ?? "";
  if (body.length > MAX_GIVEN) return { error: "The last answer is too long to keep. Write a shorter one by hand." };
  const headers = Object.entries(a.headers).filter(([k, v]) => !DELIVERY.test(k) && v.length < 4000).slice(0, 20) as [string, string][];
  return coverGiven({ ...(was ?? newGiven()), req: r.id, method: r.method, path: "", status: Math.max(200, a.status), headers, body });
}

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
/** What storage holds, if it is one: an older or a broken shape is not used. */
export function readPretend(v: unknown): Pretend | null {
  const p = v as Partial<Pretend> | null | undefined;
  if (!p || !Array.isArray(p.answers)) return null;
  const answers = p.answers.flatMap((g): Given[] => (g && typeof g.id === "string" && Array.isArray(g.headers) ? [{ ...newGiven(), ...g, body: text(g.body, MAX_GIVEN), path: text(g.path, 4000) }] : []));
  return { answers, ...(typeof p.port === "number" ? { port: p.port } : {}) };
}

// ---------------------------------------------------------------- where it answers

/** One part of a path, for the person and for the host. `any`: whatever stands there is taken. */
export type Part = { text: string } | { any: string; name: string; before: string; after: string };
/** A number, a UUID, a long hexadecimal or mixed id: the same request with another one is the same request. */
const ID = /^(?:\d+|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[0-9a-f]{12,}|(?=[^/]*\d)(?=[^/]*[A-Za-z])[A-Za-z0-9_-]{16,})$/i;
const plain = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

export function partsOf(path: string): Part[] {
  return path.split("/").filter(Boolean).map((s) => {
    const first = s.indexOf("{{"), end = s.lastIndexOf("}}"), name = namesIn(s)[0];
    if (first >= 0 && end > first) return { any: name ?? "", name: name ?? "", before: plain(s.slice(0, first)), after: plain(s.slice(end + 2)) };
    return ID.test(s) ? { any: plain(s), name: "", before: "", after: "" } : { text: plain(s) };
  });
}

/** The whole address of a request with the value it starts with in place: `{{base}}/teas` answers at `/v2/teas` when base ends in /v2. */
function whole(url: string, look: Lookup): string {
  const m = /^\s*\{\{\s*([^{}]*?)\s*\}\}/.exec(url), v = m && look(m[1] ?? "");
  return withScheme(m && v ? v.replace(/\/+$/, "") + url.slice(m[0].length) : url.trim());
}
export interface Spot { method: Method; parts: Part[]; query: { name: string; value: string }[] }
/** Where a kept answer answers: where its request goes, or its own address. */
export function spotOf(g: Pick<Given, "method" | "path">, r: Req | undefined, look: Lookup): Spot {
  const url = r ? whole(r.url, look) : `http://x${g.path.startsWith("/") ? "" : "/"}${g.path}`;
  return { method: r ? r.method : g.method, parts: partsOf(splitUrl(url).path), query: readQuery(url).filter((q) => q.name) };
}
/** "/orders/any order", as one text. */
export const sayParts = (parts: Part[]): string => `/${parts.map((p) => ("text" in p ? p.text : p.name ? `${p.before}{{${p.name}}}${p.after}` : p.any)).join("/")}`;

/** One row of the view: a request that can be answered with what is kept for it, or an answer with an address of its own. */
export interface Row { id: string; req?: Req; given?: Given; spot: Spot }
export function rowsOf(c: Collection, p: Pretend, look: Lookup): Row[] {
  const asks = c.requests.filter((r) => !r.page && r.url.trim()), own = p.answers.filter((g) => !g.req);
  return [
    ...asks.map((r): Row => { const given = p.answers.find((g) => g.req === r.id); return { id: r.id, req: r, spot: spotOf({ method: r.method, path: "" }, r, look), ...(given ? { given } : {}) }; }),
    ...own.map((g): Row => ({ id: g.id, given: g, spot: spotOf(g, undefined, look) })),
  ];
}

/** The host's table (CONTRACT § 3.0.5). */
export const tableOf = (rows: readonly Row[]): object[] => rows.flatMap(({ given: g, spot }) => (g ? [{
  id: g.id, method: spot.method, status: g.status, headers: g.headers, body: g.body, mood: g.mood, seconds: g.seconds, times: g.mood === "normal" ? 0 : g.times,
  path: spot.parts.map((p) => ("text" in p ? p.text : { any: p.name, before: p.before, after: p.after, was: p.name ? "" : p.any })),
  query: g.query ? spot.query.map((q) => [q.name, /\{\{|^$/.test(q.value) || secretName(q.name) ? null : q.value]) : [],
}] : []));

/** Is the address of this answer one for the real server? Said beside the address to copy: what a program has to call instead. */
export const serversOf = (c: Collection, look: Lookup): string[] => [...new Set(c.requests.filter((r) => !r.page && r.url.trim()).map((r) => hostOf(whole(r.url, look))).filter((h) => h && !h.includes("{{")))];

// ---------------------------------------------------------------- the calls

/** What the host says of one call. */
export interface Heard { type: string; at?: number; method?: string; target?: string; headers?: [string, string][]; body?: string; bodySize?: number; answer?: string | null; how?: string; why?: string; status?: number | null; seconds?: number | null; id?: string; port?: number; url?: string }
export interface Call { id: string; at: number; method: string; target: string; path: string; headers: [string, string][]; body: string; size: number; answer?: string; how: string; why?: string; status?: number; seconds?: number }
export const MAX_CALLS = 200;

/** A call as it is held and shown: the keys a program sent are covered before anything else sees them. */
export function readCall(e: Heard): Call {
  const target = scrubUrl(e.target ?? "/", DOTS);
  const headers = (e.headers ?? []).map(([k, v]): [string, string] => [k, carriesSecret(k, v) ? DOTS : scrubText(v, DOTS)]);
  return { id: newId("q"), at: e.at ?? 0, method: e.method ?? "GET", target, path: target.replace(/[?#].*$/, ""), headers, body: scrubText(e.body ?? "", DOTS), size: e.bodySize ?? 0, how: e.how ?? "none", ...(e.answer ? { answer: e.answer } : {}), ...(e.why ? { why: e.why } : {}), ...(e.status ? { status: e.status } : {}), ...(e.seconds ? { seconds: e.seconds } : {}) };
}
/** What was said to it, in words. */
export function sayCall(c: Call): { tone: "ok" | "skip" | "bad"; says: string } {
  switch (c.how) {
    case "normal": return { tone: "ok", says: `Answered ${c.status}` };
    case "slow": return { tone: "skip", says: `Answered ${c.status} after ${c.seconds} s` };
    case "fail": return { tone: "skip", says: "Failed on purpose, 500" };
    case "busy": return { tone: "skip", says: "Told to slow down, 429" };
    case "expired": return { tone: "skip", says: "Told the sign-in expired, 401" };
    case "drop": return { tone: "skip", says: "Hung up on" };
    case "broken": return { tone: "skip", says: "Sent broken text" };
    case "down": return { tone: "skip", says: "Everything is down, 503" };
    case "refused": return { tone: "bad", says: c.why === "page" ? "Turned away: a web page called" : "Turned away: it used another name for this address" };
    default: return { tone: "bad", says: `No answer saved for ${c.method} ${c.path}` };
  }
}
/** The row a call is for: one with an answer first, else a request nothing is kept for yet. The host decides what is answered; this only
 *  says where "Add an answer" leads, and whether it is still needed. */
export function rowFor(rows: readonly Row[], c: Pick<Call, "method" | "path">): Row | undefined {
  const got = c.path.split("/").filter(Boolean).map(plain), fit = rows.filter((r) => r.spot.method === c.method && r.spot.parts.length === got.length && r.spot.parts.every((p, i) => { const v = got[i] ?? ""; return "text" in p ? p.text === v : v.startsWith(p.before) && v.endsWith(p.after) && v.length > p.before.length + p.after.length; }));
  return fit.find((r) => r.given && !r.given.query) ?? fit.find((r) => !r.given);
}
/** The answer to write for a call nothing matched: its own address, ready to fill in. */
export const forCall = (c: Call): Given => newGiven({ method: c.method as Method, path: c.path });

// ---------------------------------------------------------------- what a program should have asked

const many = (n: number): string => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
export const sayExpect = (e: Expect): string => (e.op === "exactly" ? (e.n === 0 ? "Should not be called" : `Should be called ${many(e.n)}`) : `Should be called at least ${many(e.n)}`);
/** Does it hold? While it runs, too few calls is only "not yet". */
export function judgeCalls(e: Expect, n: number, running: boolean): { tone: "ok" | "bad" | "none"; says: string } {
  const enough = e.op === "exactly" ? n === e.n : n >= e.n;
  if (enough) return { tone: "ok", says: n === 0 ? "Not called, as expected" : `Called ${many(n)}, as expected` };
  const want = `${e.op === "atLeast" ? "at least " : ""}${many(e.n)}`;
  return n < e.n && running ? { tone: "none", says: `Called ${n} of ${e.n} so far` } : { tone: "bad", says: `${n === 0 ? "Never called" : `Called ${many(n)}`}, expected ${e.n === 0 ? "never" : want}` };
}
