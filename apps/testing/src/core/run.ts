// Sending one request and running a collection from top to bottom. The host call, the clock and the screen are handed in, so
// the view and the worker run the very same thing.
import { type CheckResult, evaluate, gotLine, sentence, statusWords, subjectFor } from "./checks";
import { getAt, plainOf, rawAt } from "./json";
import { build } from "./request";
import { scrubText } from "./secrets";
import type { Answer, Collection, Req, ValueSet, Wire, WireAnswer } from "./types";
import { type Lookup, lookIn } from "./values";

export interface Deps { send: (w: Wire) => Promise<WireAnswer>; now: () => number }
/** passed, failed (a check did not hold), error (no answer came), blocked (not sent: something is missing). */
export type State = "passed" | "failed" | "error" | "blocked";
export interface Outcome {
  id: string; state: State; at: number; ms?: number; status?: number; checks: CheckResult[];
  /** Why it did not pass, as the end of a sentence: "expected 201, got 500". */
  why?: string;
  /** The host's own words when no answer came, and the kind of trouble. */
  error?: { text: string; code?: string; kind: Trouble };
  missing?: string[]; lost?: string[]; answer?: Answer; kept: { name: string; value: string }[]; unkept: string[];
}
export type Trouble = "refused" | "timeout" | "certificate" | "unknownSite" | "notAllowed" | "other";

/** How many bytes a base64 text stands for. */
const b64Size = (s: string): number => Math.max(0, Math.floor((s.length * 3) / 4) - (s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0));
/** A pair of surrogates is four bytes: two for each half. */
const utf8Size = (s: string): number => { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); n += c < 0x80 ? 1 : c < 0x800 || (c >= 0xd800 && c < 0xe000) ? 2 : 3; } return n; };

export function answerOf(a: WireAnswer, tookMs: number): Answer {
  return {
    status: a.status, url: a.url, headers: a.headers ?? {}, ...(a.bodyBase64 !== undefined ? { base64: a.bodyBase64 } : { text: a.body ?? "" }),
    ms: Math.round(a.elapsedMs ?? tookMs), size: a.size ?? (a.bodyBase64 !== undefined ? b64Size(a.bodyBase64) : utf8Size(a.body ?? "")), redirects: a.redirects ?? [],
  };
}

export function troubleOf(e: unknown): { text: string; code?: string; kind: Trouble } {
  const x = e as { message?: unknown; code?: unknown } | null, text = typeof x?.message === "string" ? x.message : "No answer came.", code = typeof x?.code === "string" ? x.code : undefined;
  const kind: Trouble = code === "timeout" || code === "request_expired" || /timed? ?out|did not answer within/i.test(text) ? "timeout"
    : /certificate|UnknownIssuer|self.?signed|tls|ssl/i.test(text) ? "certificate"
    : /refused|ECONNREFUSED/i.test(text) ? "refused"
    : /resolve|lookup|dns|name or service|nodename|ENOTFOUND|HostNotFound|host not found/i.test(text) ? "unknownSite"
    : code === "forbidden" || code === "request_denied" || code === "denied_by_rule" || code === "capability_not_granted" ? "notAllowed" : "other";
  return { text, ...(code ? { code } : {}), kind };
}
export const TROUBLE_WHY: Record<Trouble, string> = {
  refused: "nothing answered at that address", timeout: "no answer came in time", certificate: "the site's certificate could not be checked",
  unknownSite: "no site has that name", notAllowed: "it was not allowed to be sent", other: "no answer came",
};

export async function runOne(r: Req, look: Lookup, deps: Deps): Promise<Outcome> {
  const at = deps.now(), none = { id: r.id, at, checks: [], kept: [], unkept: [] };
  const built = build(r, look);
  if (!built.ok) {
    const { missing, lost, problem } = built;
    const why = problem ? `it was not sent: ${problem.replace(/\.$/, "").replace(/^[A-Z]/, (c) => c.toLowerCase())}`
      : missing.length ? `it was not sent: ${list(missing)} ${missing.length === 1 ? "has" : "have"} no value` : `it was not sent: ${list(lost)} was not kept`;
    return { ...none, state: "blocked", why, missing, lost, ...(problem ? { error: { text: problem, kind: "other" as const } } : {}) };
  }
  let answer: Answer;
  const from = deps.now();
  try { answer = answerOf(await deps.send(built.wire), deps.now() - from); } catch (e) {
    const error = troubleOf(e);
    return { ...none, state: "error", error, why: TROUBLE_WHY[error.kind], ms: Math.round(deps.now() - from) };
  }
  return { ...judge(r, answer), at };
}

/** An answer held to a request's checks. Used again, without sending, each time a check is changed. */
export function judge(r: Req, answer: Answer): Outcome {
  const s = subjectFor(answer), checks = r.checks.map((c) => evaluate(c, s)), kept: Outcome["kept"] = [], unkept: string[] = [];
  for (const k of r.keeps) {
    const raw = s.json && getAt(s.json.value, k.path) !== undefined ? rawAt(answer.text ?? "", k.path) : undefined;
    if (raw === undefined || raw === "null") unkept.push(k.name); else kept.push({ name: k.name, value: plainOf(raw) });
  }
  const base = { id: r.id, at: 0, ms: answer.ms, status: answer.status, checks, answer, kept, unkept };
  const bad = checks.find((c) => !c.ok);
  if (bad) return { ...base, state: "failed", why: whyOf(r, bad) };
  // With no checks of its own, a request passes when the server says it went well.
  if (!r.checks.length && answer.status >= 400) return { ...base, state: "failed", why: `expected a success, got ${answer.status}` };
  if (unkept.length) return { ...base, state: "failed", why: `the answer had nothing to keep as ${list(unkept)}` };
  return { ...base, state: "passed" };
}
function whyOf(r: Req, bad: CheckResult): string {
  const c = r.checks.find((x) => x.id === bad.id);
  return c && c.on !== "status" && c.on !== "time" ? `${c.on === "header" ? `header ${c.name}` : c.on === "text" ? "the answer" : sentenceSubject(c)} should be ${bad.expected}, got ${bad.got}`.replace(/should be (it to be there|something with|“[^”]*” somewhere)/, "expected $1") : gotLine(bad);
}
const sentenceSubject = (c: Req["checks"][number]): string => sentence({ ...c, op: "exists", lost: false }).replace(/ is there$/, "");
export const list = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export interface Hooks { start?: (id: string) => void; done?: (o: Outcome) => void; stopped?: () => boolean }
export interface RunResult { outcomes: Outcome[]; ms: number; at: number; stopped: boolean; kept: Record<string, string> }

/** Every request in turn. A failure stops nothing unless the collection says so. What is kept starts empty: nothing left from before is used. */
export async function runAll(c: Collection, set: ValueSet | undefined, deps: Deps, hooks: Hooks = {}): Promise<RunResult> {
  const at = deps.now(), outcomes: Outcome[] = [], kept: Record<string, string> = {};
  let stopped = false;
  for (const r of c.requests) {
    if (hooks.stopped?.()) { stopped = true; break; }
    hooks.start?.(r.id);
    const o = await runOne(r, lookIn(set, kept), deps);
    if (hooks.stopped?.()) { stopped = true; break; }
    for (const k of o.kept) kept[k.name] = k.value;
    outcomes.push(o);
    hooks.done?.(o);
    if (c.stopOnFail && o.state !== "passed") break;
  }
  return { outcomes, ms: Math.round(deps.now() - at), at, stopped, kept };
}

export const nameOf = (r: Pick<Req, "name" | "url">, or: string): string => r.name.trim() || or;
type Named = { id: string; name: string };
/** "7 of 8 passed. Create order failed: expected 201, got 500." */
export function summary(names: readonly Named[], outcomes: readonly Outcome[]): string {
  const passed = outcomes.filter((o) => o.state === "passed").length, bad = outcomes.filter((o) => o.state !== "passed"), n = outcomes.length;
  if (!n) return "Nothing was run.";
  const head = bad.length ? `${passed} of ${n} passed.` : n === 1 ? "The one request passed." : n === 2 ? "Both passed." : `All ${n} passed.`;
  const left = names.length - n, first = bad[0];
  const skipped = left > 0 ? ` ${left} not run.` : "";
  if (!first) return head + skipped;
  return `${head} ${names.find((x) => x.id === first.id)?.name ?? "A request"} failed: ${first.why}.${bad.length > 1 ? ` ${bad.length - 1} more failed.` : ""}${skipped}`;
}

/** The run as text for a bug report. Nothing secret is in it: values at secret places are never repeated, and the rest is swept once more. */
export function report(c: Collection, res: Pick<RunResult, "outcomes" | "ms" | "at">, o: { set?: string; when: string; name: (r: Req) => string }): string {
  const names = c.requests.map((r) => ({ id: r.id, name: o.name(r) }));
  const lines = [`${c.name}: ${summary(names, res.outcomes)}`, `${o.when}${o.set ? `, ${o.set}` : ""}, took ${res.ms >= 1000 ? `${(res.ms / 1000).toFixed(1)} s` : `${res.ms} ms`}`, ""];
  for (const x of res.outcomes) {
    const r = c.requests.find((q) => q.id === x.id);
    if (!r) continue;
    const word = x.state === "passed" ? "Passed" : x.state === "blocked" ? "Not sent" : "Failed";
    lines.push(`${word}  ${o.name(r)}  (${r.method}${x.status ? `, ${x.status} ${statusWords(x.status)}` : ""}${x.ms !== undefined ? `, ${x.ms} ms` : ""})`);
    if (x.state === "passed") continue;
    const bad = x.checks.filter((k) => !k.ok);
    for (const k of bad) { const chk = r.checks.find((q) => q.id === k.id); lines.push(`    ${chk ? sentence(chk) : "Check"}: ${gotLine(k)}`); }
    if (!bad.length && x.why) lines.push(`    ${x.why.replace(/^[a-z]/, (l) => l.toUpperCase())}`);
  }
  return scrubText(`${lines.join("\n").trim()}\n`);
}
