// What a call brought, as whoever asked gets it: the site's JSON as it is, or what a person would read on the page it answered with. What
// lets somebody in is covered on the way, and a sign-in page or an error in place of the answer is said for what it is. Pure.
import { readHtml } from "../../watch/core/page";
import type { RunSaid } from "./pageScript";
import type { AnswerLook, ApiProblem, Done, Effect, Shape } from "./types";

const KEEPS = 40, DEEP = 5;
/** The kinds of things in an answer, named: enough to know what to ask it for, with none of what is in it. */
export function shapeOf(v: unknown, deep = 0): Shape {
  if (v === null || v === undefined) return { type: "empty" };
  if (typeof v === "string") return { type: "text" };
  if (typeof v === "number") return { type: "number" };
  if (typeof v === "boolean") return { type: "yesno" };
  if (Array.isArray(v)) return deep >= DEEP || !v.length ? { type: "list" } : { type: "list", of: v.slice(0, 20).map((x) => shapeOf(x, deep + 1)).reduce(both) };
  if (deep >= DEEP) return { type: "object" };
  // An object with an entry for each id is a list by another name.
  const keys = Object.keys(v), ids = keys.length > 8 && keys.every((k) => /\d/.test(k));
  return ids ? { type: "object", of: shapeOf((v as Record<string, unknown>)[keys[0] as string], deep + 1) } : { type: "object", fields: Object.fromEntries(keys.slice(0, KEEPS).map((k) => [k.slice(0, 80), shapeOf((v as Record<string, unknown>)[k], deep + 1)])) };
}
function both(a: Shape, b: Shape): Shape {
  if (a.type === "empty") return b;
  if (b.type !== a.type || !a.fields || !b.fields) return a;
  const fields = { ...a.fields };
  for (const [k, v] of Object.entries(b.fields)) if (Object.keys(fields).length < KEEPS || k in fields) fields[k] = fields[k] ? both(fields[k] as Shape, v) : v;
  return { ...a, fields };
}
/** `{orders: [{id, total}], next}`: a shape in one line. */
export function shapeLine(s: Shape | undefined, max = 400): string {
  const say = (x: Shape, deep: number): string => (x.type === "object" ? (x.fields && deep < 4 ? `{${Object.entries(x.fields).slice(0, 14).map(([k, v]) => { const t = say(v, deep + 1); return t ? `${k}: ${t}` : k; }).join(", ")}}` : "{…}") : x.type === "list" ? (x.of ? `[${say(x.of, deep + 1)}]` : "[]") : "");
  const t = s ? say(s, 0) : "";
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

const DOOR = /(?:access|refresh|id|auth|session|api|bearer|private)[-_]?(?:token|key|secret)|csrf|xsrf|session[-_]?(?:id|key)|secret$|passw|passphrase|^(?:jwt|authorization|cookie|sid|jsessionid|phpsessid)$/i;
/** Any token but the one that only says where the next page of a list begins. */
const TOKEN = /token$/i, NEXT = /(?:page|next|prev(?:ious)?|cursor|continu\w*|sync|offset)[-_]?token$/i, JWT = /^[\w-]{16,}\.[\w-]{16,}\.[\w-]*$/;
/** The answer without what would let its reader in as the person. */
export function covered(v: unknown, name = ""): unknown {
  if (typeof v === "string") return ((DOOR.test(name) || (TOKEN.test(name) && !NEXT.test(name))) && v.length > 5) || JWT.test(v) ? "…" : v;
  if (Array.isArray(v)) return v.map((x) => covered(x, name));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, covered(x, k)]));
  return v;
}

export type Answered = { ok: true; status: number; data: unknown } | { ok: false; problem: ApiProblem; status?: number; done: Done; says?: string; data?: unknown; retryAfter?: number };

const SIGN_IN = /\/(?:log-?in|sign-?in|auth|sso|session|account\/login|oauth2?|saml)(?:[/?#.]|$)|^https?:\/\/(?:login|signin|auth|accounts?|sso|id)\./i;
const parse = (t: string): unknown => { try { return JSON.parse(t.replace(/^\)\]\}',?\s*/, "")); } catch { return undefined; } };
/** The site's own words for what it did not like. */
function saidWhy(v: unknown): string | undefined {
  const o = Array.isArray(v) ? v[0] : v;
  if (!o || typeof o !== "object") return undefined;
  for (const k of ["message", "error_description", "detail", "title", "error", "errors", "reason"]) {
    const x = (o as Record<string, unknown>)[k];
    if (typeof x === "string" && x.trim()) return x.trim().slice(0, 300);
    if (x && typeof x === "object") { const deep = saidWhy(x); if (deep) return deep; }
  }
  return undefined;
}

/** What the runner said, against what the call answers when all is well. */
export function answered(r: RunSaid, look: AnswerLook, effect: Effect): Answered {
  const done = (landed: boolean): Done => (effect === "read" ? "no" : landed ? "yes" : "no");
  if (!r.ok) {
    if (r.lost !== undefined) return { ok: false, problem: "site_changed", done: "no", says: `The page no longer has “${r.lost}”, which this call needs.` };
    // A read that goes first was refused: the call itself was never sent.
    if (r.status) return { ok: false, problem: r.status === 401 || r.status === 403 ? "signed_out" : r.status === 429 ? "slow_down" : r.status >= 500 ? "site_error" : "site_changed", status: r.status, done: "no" };
    return { ok: false, problem: r.late ? "slow" : r.offline ? "offline" : "site_error", done: r.sent && effect === "change" ? "unknown" : "no" };
  }
  // Only the first answer to a change says what became of it. One that led on to another page may have done it before.
  const undone: Done = effect === "change" && r.moved_on ? "unknown" : "no", status = r.status ?? 0, text = r.text ?? "", json = /json/.test(r.type ?? "") || (/^\s*[[{)]/.test(text) && !/html/.test(r.type ?? "")) ? parse(text) : undefined, wait = Number(r.wait);
  const no = (problem: ApiProblem, d: Done, says?: string): Answered => ({ ok: false, problem, status, done: d, ...(says ? { says } : {}), ...(json !== undefined ? { data: covered(json) } : {}), ...(Number.isFinite(wait) && wait > 0 ? { retryAfter: Math.min(wait, 86_400) } : {}) });
  if (status === 429) return no("slow_down", undone);
  if (status === 401 || status === 419) return no("signed_out", undone);
  if (status === 404 || status === 410) return no(json !== undefined ? "refused" : "site_changed", undone, saidWhy(json));
  if (status >= 500) return no("site_error", effect === "change" ? "unknown" : "no", saidWhy(json));
  const page = /html/.test(r.type ?? "") || (!r.type && /^\s*</.test(text));
  // Where it was led to counts, not the name of the site it was sent to: `account.shop.example` answers from there when all is well.
  const door = page && ((!!r.moved_on && SIGN_IN.test(r.url ?? "")) || (/<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(text) && look.kind !== "page"));
  // A sign-in in place of the answer. Most sites did nothing with the call then, but nobody can tell.
  if (door) return no("signed_out", effect === "change" && status < 400 ? "unknown" : undone);
  if (status === 403) return no("refused", undone, saidWhy(json));
  if (status >= 400) return no("refused", undone, saidWhy(json) ?? (page ? firstWords(text, r.url) : text.slice(0, 200).trim() || undefined));
  // GraphQL says "200" and then what went wrong.
  const bad = (Array.isArray(json) ? json : [json]).map((x) => (x && typeof x === "object" ? (x as { errors?: unknown; data?: unknown }) : {})).find((x) => Array.isArray(x.errors) && x.errors.length && nothing(x.data));
  // Without `data` it was turned down before it began. With an empty one it had begun, and something in it failed.
  if (bad) return no(/unauth|not logged|sign.?in|session/i.test(saidWhy(bad.errors) ?? "") ? "signed_out" : "refused", effect === "change" && (bad.data !== undefined || Array.isArray(json)) ? "unknown" : undone, saidWhy(bad.errors));
  if (r.big) return { ok: false, problem: "too_large", status, done: done(true) };
  if (look.kind === "json") {
    if (json === undefined) return text.trim() || effect === "read" ? { ok: false, problem: "site_changed", status, done: done(true) } : { ok: true, status, data: null };
    // None of the names it always had: another answer than the one that was learned.
    if (effect === "read" && look.keys?.length && json && typeof json === "object" && !Array.isArray(json) && !look.keys.some((k) => k in json)) return { ok: false, problem: "site_changed", status, done: "no", data: covered(json) };
    return { ok: true, status, data: covered(json) };
  }
  if (json !== undefined) return { ok: true, status, data: covered(json) };
  if (page) { const p = readHtml(text, r.url ?? ""); return { ok: true, status, data: { title: p.title, text: p.lines.join("\n").slice(0, 60_000) } }; }
  return { ok: true, status, data: text ? text.slice(0, 200_000) : null };
}
/** Of what was asked for, none came. */
const nothing = (data: unknown): boolean => data === null || data === undefined || (typeof data === "object" && !Array.isArray(data) && Object.values(data).every((x) => x === null));
const firstWords = (html: string, url = ""): string | undefined => readHtml(html, url).lines.slice(0, 3).join(" ").slice(0, 300) || undefined;
