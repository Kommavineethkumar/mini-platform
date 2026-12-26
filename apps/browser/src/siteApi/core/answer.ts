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

const DOOR = /(?:access|refresh|id|auth|session|csrf|xsrf|api|bearer)[-_]?(?:token|key|secret)|^(?:token|jwt|password|secret|authorization|cookie|sid)$/i, JWT = /^[\w-]{16,}\.[\w-]{16,}\.[\w-]*$/;
/** The answer without what would let its reader in as the person. */
export function covered(v: unknown, name = ""): unknown {
  if (typeof v === "string") return (DOOR.test(name) && v.length > 5) || JWT.test(v) ? "…" : v;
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
  const status = r.status ?? 0, text = r.text ?? "", json = /json/.test(r.type ?? "") || (/^\s*[[{)]/.test(text) && !/html/.test(r.type ?? "")) ? parse(text) : undefined, wait = Number(r.wait);
  const no = (problem: ApiProblem, d: Done, says?: string): Answered => ({ ok: false, problem, status, done: d, ...(says ? { says } : {}), ...(json !== undefined ? { data: covered(json) } : {}), ...(Number.isFinite(wait) && wait > 0 ? { retryAfter: Math.min(wait, 86_400) } : {}) });
  if (status === 429) return no("slow_down", "no");
  if (status === 401 || status === 419) return no("signed_out", "no");
  if (status === 404 || status === 410) return no(json !== undefined ? "refused" : "site_changed", "no", saidWhy(json));
  if (status >= 500) return no("site_error", effect === "change" ? "unknown" : "no", saidWhy(json));
  const page = /html/.test(r.type ?? "") || (!r.type && /^\s*</.test(text));
  const door = page && (SIGN_IN.test(r.url ?? "") || (/<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(text) && look.kind !== "page"));
  // Sent on to the sign-in in place of the answer: the site did nothing with the call.
  if (door) return no("signed_out", "no");
  if (status === 403) return no("refused", "no", saidWhy(json));
  if (status >= 400) return no("refused", "no", saidWhy(json) ?? (page ? firstWords(text, r.url) : text.slice(0, 200).trim() || undefined));
  // GraphQL says "200" and then what went wrong.
  const errors = json && typeof json === "object" && !Array.isArray(json) ? (json as { errors?: unknown; data?: unknown }) : null;
  if (errors && Array.isArray(errors.errors) && errors.errors.length && (errors.data === null || errors.data === undefined)) return no(/unauth|not logged|sign.?in|session/i.test(saidWhy(errors.errors) ?? "") ? "signed_out" : "refused", "no", saidWhy(errors.errors));
  if (r.big) return { ok: false, problem: "too_large", status, done: done(true) };
  if (look.kind === "json") {
    if (json === undefined) return text.trim() || effect === "read" ? { ok: false, problem: "site_changed", status, done: done(true) } : { ok: true, status, data: null };
    // None of the names it always had: another answer than the one that was learned.
    if (effect === "read" && look.keys?.length && json && typeof json === "object" && !Array.isArray(json) && !look.keys.some((k) => k in json)) return { ok: false, problem: "site_changed", status, done: "no", data: covered(json) };
    return { ok: true, status, data: covered(json) };
  }
  if (json !== undefined) return { ok: true, status, data: covered(json) };
  if (page) { const p = readHtml(text, r.url ?? ""); return { ok: true, status, data: { title: p.title, text: p.lines.join("\n").slice(0, 60_000), address: r.url } }; }
  return { ok: true, status, data: text ? text.slice(0, 200_000) : null };
}
const firstWords = (html: string, url = ""): string | undefined => readHtml(html, url).lines.slice(0, 3).join(" ").slice(0, 300) || undefined;
