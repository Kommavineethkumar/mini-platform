// Sending one request and running a collection from top to bottom. The host call, the clock and the screen are handed in, so
// the view and the worker run the very same thing.
import { type CheckResult, evaluate, fillCheck, gotLine, sentence, statusWords, subjectFor } from "./checks";
import { labelOf } from "./address";
import { getAt, plainOf, rawAt } from "./json";
import { type PageAnswer, type PageStep, fillBlanks, whyNotRun } from "./pages";
import { build } from "./request";
import { scrubText, secretName } from "./secrets";
import type { Answer, Collection, PageRef, Req, ValueSet, Wire, WireAnswer } from "./types";
import { type Lookup, lookIn, namesIn } from "./values";

export interface Deps {
  send: (w: Wire) => Promise<WireAnswer>;
  /** Runs a page check in the Browser. Absent where there is none to ask. */
  page?: (check: string, values: Record<string, string>, stopped?: () => boolean) => Promise<PageAnswer>;
  now: () => number;
  /** Checks may compare with a value (`{{expected}}`): Labs, "Run once for each row". */
  fillChecks?: boolean;
}
/** passed, failed (a check did not hold), error (no answer came), blocked (not sent: something is missing), notrun (a page check
 *  the Browser could not run: neither a pass nor a failure). */
export type State = "passed" | "failed" | "error" | "blocked" | "notrun";
export interface Outcome {
  id: string; state: State; at: number; ms?: number; status?: number; checks: CheckResult[];
  /** Why it did not pass, as the end of a sentence: "expected 201, got 500". */
  why?: string;
  /** The host's own words when no answer came, and the kind of trouble. */
  error?: { text: string; code?: string; kind: Trouble };
  missing?: string[]; lost?: string[]; answer?: Answer; kept: { name: string; value: string }[]; unkept: string[];
  /** What a page check did, step by step. */
  page?: { said: string; steps: PageStep[]; picture: boolean };
}
/** The kinds of trouble with words of their own (`WORDS` in ui/NoAnswer.tsx). */
export type Trouble = "refused" | "timeout" | "certificate" | "unknownSite" | "tooLarge"
  | "saidNo" | "noReply" | "locked" | "keyGone" | "keyKind" | "insecure" | "notOwn" | "packed" | "keyPassedOn" | "never" | "elsewhere" | "rule" | "older" | "notAllowed" | "other";

/** How many bytes a base64 text stands for. */
const b64Size = (s: string): number => Math.max(0, Math.floor((s.length * 3) / 4) - (s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0));
/** A pair of surrogates is four bytes: two for each half. */
const utf8Size = (s: string): number => { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); n += c < 0x80 ? 1 : c < 0x800 || (c >= 0xd800 && c < 0xe000) ? 2 : 3; } return n; };

/** A mark some servers put before their text says how it is written, and is no part of it: JSON after one is JSON. */
export function answerOf(a: WireAnswer, tookMs: number): Answer {
  return {
    status: a.status, url: a.url, headers: a.headers ?? {}, ...(a.bodyBase64 !== undefined ? { base64: a.bodyBase64 } : { text: (a.body ?? "").replace(/^\uFEFF/, "") }),
    ms: Math.round(a.elapsedMs ?? tookMs), size: a.size ?? (a.bodyBase64 !== undefined ? b64Size(a.bodyBase64) : utf8Size(a.body ?? "")), redirects: a.redirects ?? [],
  };
}

const REASONS: Record<string, Trouble> = {
  certificate: "certificate", vault_locked: "locked", insecure_send: "insecure", own_certificate_public: "notOwn", not_own_network: "notOwn", packed_answer: "packed",
  secret_in_redirect: "keyPassedOn", blocked_address: "never", other_server: "elsewhere", older_mini: "older",
};
/** What went wrong, from the host's `detail.reason` where it gives one, else from its code, else from its words. */
export function troubleOf(e: unknown): { text: string; code?: string; kind: Trouble } {
  const x = e as { message?: unknown; code?: unknown; detail?: { reason?: unknown } | null } | null, text = typeof x?.message === "string" ? x.message : "No answer came.", code = typeof x?.code === "string" ? x.code : undefined, reason = x?.detail?.reason;
  // What the site is called says nothing about what went wrong: the host writes it in backquotes ("could not reach `ssl.shop.test`: …").
  const words = text.replace(/`[^`]*`/g, "");
  const kind: Trouble = typeof reason === "string" && Object.hasOwn(REASONS, reason) ? REASONS[reason] ?? "other"
    : code === "request_denied" ? "saidNo" : code === "request_expired" ? "noReply" : code === "denied_by_rule" ? "rule"
    : code === "not_found" && /vault/i.test(text) ? "keyGone" : code === "invalid_input" && /saved (?:login|keys)/i.test(text) ? "keyKind"
    : code === "forbidden" || code === "capability_not_granted" || code === "capability_not_declared" ? "notAllowed"
    : code === "timeout" || /timed? ?out|did not answer within/i.test(words) ? "timeout"
    : /larger than 10 MB/.test(words) ? "tooLarge"
    : /certificate|UnknownIssuer|self.?signed|tls|ssl/i.test(words) ? "certificate"
    : /refused|ECONNREFUSED/i.test(words) ? "refused"
    : /resolve|lookup|dns|name or service|nodename|ENOTFOUND|HostNotFound|host not found|no such address/i.test(words) ? "unknownSite" : "other";
  return { text, ...(code ? { code } : {}), kind };
}
/** Kinds where the request never went out, and nothing is wrong with the server. */
const HELD: ReadonlySet<Trouble> = new Set(["saidNo", "noReply", "locked", "keyGone", "keyKind", "insecure", "notOwn", "rule", "older", "notAllowed", "never"]);
export const heldBack = (o: Pick<Outcome, "state" | "error">): boolean => o.state === "blocked" || (o.state === "error" && !!o.error && HELD.has(o.error.kind));
export const TROUBLE_WHY: Record<Trouble, string> = {
  refused: "nothing answered at that address", timeout: "no answer came in time", certificate: "the site's certificate could not be checked", unknownSite: "no site has that name",
  tooLarge: "the answer was too large", saidNo: "it was not sent, because you did not allow it", noReply: "it was not sent, because Mini's question had no answer", locked: "it was not sent, because Vault is locked",
  keyGone: "it was not sent, because its key is no longer in Vault", keyKind: "it was not sent, because its key does not fit this sign-in", insecure: "it was not sent, because a saved key needs https", notOwn: "it was not sent, because that server is not on your own network",
  packed: "the answer could not be checked for your key", keyPassedOn: "the site tried to pass your key on", never: "Mini does not connect to that address", elsewhere: "it led to a server you were not asked about, so Mini stopped", rule: "one of your rules blocks it", older: "it was not sent, because this Mini is too old to add a saved key",
  notAllowed: "it was not allowed to be sent", other: "no answer came",
};

export async function runOne(r: Req, look: Lookup, deps: Deps, stopped?: () => boolean): Promise<Outcome> {
  const at = deps.now(), none = { id: r.id, at, checks: [], kept: [], unkept: [] };
  if (r.page) return runPage(r.id, r.page, look, deps, stopped);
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
  return { ...judge(r, answer, deps.fillChecks ? look : undefined), at };
}

async function runPage(id: string, p: PageRef, look: Lookup, deps: Deps, stopped?: () => boolean): Promise<Outcome> {
  const at = deps.now(), none = { id, at, checks: [], kept: [], unkept: [] }, { values, missing, secret } = fillBlanks(p, look);
  if (secret.length) return { ...none, state: "blocked", why: `it was not run: ${list(secret)} would type a password or key into a page`, error: { text: `${list(secret)} would type a password or key into a page. Leave that to the page check: the Browser stops there and waits for you to type it.`.replace(/^./, (c) => c.toUpperCase()), kind: "other" } };
  if (missing.length) return { ...none, state: "blocked", why: `it was not run: ${list(missing)} ${missing.length === 1 ? "has" : "have"} no value`, missing, lost: [] };
  if (!deps.page) return { ...none, state: "notrun", why: whyNotRun({ code: "not_found" }) };
  let a: PageAnswer;
  try { a = await deps.page(p.check, values, stopped); } catch (e) { return { ...none, state: "notrun", why: whyNotRun(e) }; }
  const said = a.said.replace(/\.$/, "");
  return { ...none, state: a.ok ? "passed" : "failed", ms: a.ms, page: { said: a.said, steps: a.steps, picture: a.picture }, kept: Object.entries(a.kept).map(([name, value]) => ({ name, value })), ...(a.ok ? {} : { why: said ? said.replace(/^Failed at (step \d+)/, "$1").replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()) : "a step did not work" }) };
}

/** An answer held to a request's checks. Used again, without sending, each time a check is changed. */
export function judge(r: Req, answer: Answer, look?: Lookup): Outcome {
  const s = subjectFor(answer), checks = r.checks.map((c) => {
    if (!look) return evaluate(c, s);
    const { check, missing } = fillCheck(c, look), res = evaluate(check, s);
    // What stands for a password is compared, and never repeated.
    return missing.length ? { ...res, ok: false, expected: `the value of ${list(missing)}`, got: `none for ${missing.length === 1 ? "it" : "them"}` } : namesIn(c.value).some(secretName) ? { ...res, expected: `the value of ${list(namesIn(c.value))}`, got: res.ok ? res.got : "something else" } : res;
  }), kept: Outcome["kept"] = [], unkept: string[] = [];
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

/** Every request and page check in turn. A failure stops nothing unless the collection says so. What is kept starts empty: nothing left from before is used. */
export async function runAll(c: Collection, set: ValueSet | undefined, deps: Deps, hooks: Hooks = {}, lookFor: (kept: Record<string, string>) => Lookup = (kept) => lookIn(set, kept)): Promise<RunResult> {
  const at = deps.now(), outcomes: Outcome[] = [], kept: Record<string, string> = {};
  let stopped = false;
  for (const r of c.requests) {
    if (hooks.stopped?.()) { stopped = true; break; }
    hooks.start?.(r.id);
    const o = await runOne(r, lookFor(kept), deps, hooks.stopped);
    if (hooks.stopped?.()) { stopped = true; break; }
    for (const k of o.kept) kept[k.name] = k.value;
    outcomes.push(o);
    hooks.done?.(o);
    if (c.stopOnFail && o.state !== "passed" && o.state !== "notrun") break;
  }
  return { outcomes, ms: Math.round(deps.now() - at), at, stopped, kept };
}

type Named = { id: string; name: string };
/** "7 of 8 passed. Create order failed: expected 201, got 500. Sign up was not run: page checks are switched off in the Browser." */
export function summary(names: readonly Named[], outcomes: readonly Outcome[]): string {
  const passed = outcomes.filter((o) => o.state === "passed").length, bad = outcomes.filter((o) => o.state !== "passed" && o.state !== "notrun"), un = outcomes.filter((o) => o.state === "notrun"), n = outcomes.length;
  if (!n) return "Nothing was run.";
  const name = (o: Outcome) => names.find((x) => x.id === o.id)?.name ?? "A request";
  const head = passed < n ? `${passed} of ${n} passed.` : n === 1 ? "The one test passed." : n === 2 ? "Both passed." : `All ${n} passed.`;
  const left = names.length - n, first = bad[0], none = un[0], parts = [head];
  const failed = first ? [`${name(first)} failed: ${first.why}.`, ...(bad.length > 1 ? [`${bad.length - 1} more failed.`] : [])] : [];
  const unrun = none ? [un.length === 1 ? `${name(none)} was not run: ${none.why}.` : `${un.length} page checks were not run: ${none.why}.`] : [];
  // In the order they came: what was not run may be why the next one failed.
  parts.push(...(none && first && outcomes.indexOf(none) < outcomes.indexOf(first) ? [...unrun, ...failed] : [...failed, ...unrun]));
  if (left > 0) parts.push(`${left} not run.`);
  return parts.join(" ");
}

/** The run as text for a bug report. Nothing secret is in it: values at secret places are never repeated, and the rest is swept once more. */
export function report(c: Collection, res: Pick<RunResult, "outcomes" | "ms" | "at">, o: { set?: string; when: string }): string {
  const names = c.requests.map((r) => ({ id: r.id, name: labelOf(r) }));
  const lines = [`${c.name}: ${summary(names, res.outcomes)}`, `${o.when}${o.set ? `, ${o.set}` : ""}, took ${res.ms >= 1000 ? `${(res.ms / 1000).toFixed(1)} s` : `${res.ms} ms`}`, ""];
  for (const x of res.outcomes) {
    const r = c.requests.find((q) => q.id === x.id);
    if (!r) continue;
    const word = x.state === "passed" ? "Passed" : x.state === "notrun" || (x.state === "blocked" && r.page) ? "Not run" : heldBack(x) ? "Not sent" : "Failed";
    lines.push(`${word}  ${labelOf(r)}  (${r.page ? "page check" : r.method}${x.status ? `, ${x.status} ${statusWords(x.status)}` : ""}${x.ms !== undefined ? `, ${x.ms} ms` : ""})`);
    if (x.state === "passed") continue;
    const bad = x.checks.filter((k) => !k.ok);
    for (const k of bad) { const chk = r.checks.find((q) => q.id === k.id); lines.push(`    ${chk ? sentence(chk) : "Check"}: ${gotLine(k)}`); }
    for (const [i, p] of (x.page?.steps ?? []).entries()) if (p.state === "failed") lines.push(`    Step ${i + 1}, ${p.say}${p.note ? `: ${p.note}` : ""}`);
    if (!bad.length && x.why) lines.push(`    ${x.why.replace(/^[a-z]/, (l) => l.toUpperCase())}`);
  }
  return scrubText(`${lines.join("\n").trim()}\n`);
}
