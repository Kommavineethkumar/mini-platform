// A saved website API read back, as strictly from Mini's own storage as from anywhere: every part is a kind Mini knows, no address leaves
// the ones it was learned with, and what a caller gives can only stand where a blank is. Pure.
import { API_LIMITS, isSlot, type AnswerLook, type ApiCall, type ApiInput, type Body, type Place, type Send, type Shape, type SiteApi, type Val } from "./types";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !/[\0]/.test(v);
const NAME = /^[a-z][a-z\d_]{0,59}$/, ID = /^[\w-]{1,60}$/;
const originOk = (v: unknown): v is string => { if (!str(v, 300)) return false; try { const u = new URL(v); return /^https?:$/.test(u.protocol) && u.origin === v; } catch { return false; } };
const pathOk = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 12 && v.every((p) => str(p, 200));

export function readPlace(v: unknown): Place | null {
  const p = rec(v);
  if (!p) return null;
  switch (p.in) {
    case "cookie": return str(p.name, 200) ? { in: "cookie", name: p.name, ...(p.dec === true ? { dec: true } : {}) } : null;
    case "local": case "session": return str(p.key, 300) && (p.path === undefined || pathOk(p.path)) ? { in: p.in, key: p.key, ...(p.path ? { path: p.path as string[] } : {}) } : null;
    case "meta": return str(p.name, 200) ? { in: "meta", name: p.name } : null;
    case "field": return str(p.name, 200) && (p.form === undefined || str(p.form, 2000)) ? { in: "field", name: p.name, ...(p.form ? { form: p.form as string } : {}) } : null;
    case "json": return pathOk(p.path) && (p.id === undefined || str(p.id, 200)) ? { in: "json", ...(p.id ? { id: p.id as string } : {}), path: p.path } : null;
    case "global": return pathOk(p.path) && p.path.length > 0 ? { in: "global", path: p.path } : null;
    case "text": return str(p.before, 80) && p.before.length > 2 && str(p.after, 8) && p.after.length > 0 ? { in: "text", before: p.before, after: p.after } : null;
    case "answer": return str(p.call, 40) && pathOk(p.path) ? { in: "answer", call: p.call, path: p.path } : null;
    case "new": return p.as === "uuid" || p.as === "ms" || p.as === "s" ? { in: "new", as: p.as } : null;
    default: return null;
  }
}
/** What is sent, with nothing in it but words, numbers and blanks that are known. */
function readVal(v: unknown, blanks: { in: Set<string>; at: Set<string> }, deep = 0): Val | undefined {
  if (v === null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) return v;
  if (typeof v === "string") return v.length <= API_LIMITS.bodyBytes ? v : undefined;
  if (deep > 14) return undefined;
  if (Array.isArray(v)) { const l = v.map((x) => readVal(x, blanks, deep + 1)); return l.length <= 2000 && l.every((x) => x !== undefined) ? (l as Val[]) : undefined; }
  const o = rec(v);
  if (!o) return undefined;
  if ("$mini" in o) {
    if (o.$mini === "in" && typeof o.id === "string" && blanks.in.has(o.id)) return { $mini: "in", id: o.id, ...(o.as === "number" || o.as === "yesno" ? { as: o.as } : {}) };
    if (o.$mini === "at" && typeof o.id === "string" && blanks.at.has(o.id)) return { $mini: "at", id: o.id, ...(str(o.before, 40) && o.before ? { before: o.before } : {}), ...(str(o.after, 40) && o.after ? { after: o.after } : {}) };
    return undefined;
  }
  const out: Record<string, Val> = {};
  for (const [k, x] of Object.entries(o)) { const y = readVal(x, blanks, deep + 1); if (y === undefined || k.length > 300) return undefined; out[k] = y; }
  return out;
}
const HEADER = /^[a-z\d!#$%&'*+.^_`|~-]{1,80}$/, NOT_HEADERS = /^(?:cookie|host|origin|referer|content-length|connection|proxy-.*|sec-.*)$/;
function readSend(v: unknown, blanks: { in: Set<string>; at: Set<string> }): Send | null {
  const s = rec(v);
  if (!s || !str(s.method, 10) || !/^(?:GET|POST|PUT|PATCH|DELETE)$/.test(s.method) || !originOk(s.origin) || !Array.isArray(s.path) || s.path.length > 40 || !Array.isArray(s.query) || s.query.length > 60 || !Array.isArray(s.headers) || s.headers.length > 40) return null;
  const pair = (x: unknown): [string, Val] | null => { if (!Array.isArray(x) || !str(x[0], 300)) return null; const y = readVal(x[1], blanks); return y === undefined || (y !== null && typeof y === "object" && !isSlot(y)) ? null : [x[0], y]; };
  const path = s.path.map((p) => (typeof p === "string" || isSlot(p) ? readVal(p, blanks) : undefined)), query = s.query.map(pair), headers = s.headers.map(pair);
  if (path.some((p) => p === undefined) || query.some((q) => !q) || headers.some((h) => !h || !HEADER.test(h[0]) || NOT_HEADERS.test(h[0]))) return null;
  let body: Body | undefined;
  const b = rec(s.body);
  if (s.body !== undefined) {
    if (!b || JSON.stringify(b).length > API_LIMITS.bodyBytes) return null;
    if (b.kind === "json") { const value = readVal(b.value, blanks); if (value === undefined) return null; body = { kind: "json", value }; }
    else if ((b.kind === "form" || b.kind === "multipart") && Array.isArray(b.value)) { const value = b.value.map(pair); if (value.length > 200 || value.some((x) => !x)) return null; body = { kind: b.kind, value: value as [string, Val][] }; }
    else if (b.kind === "text" && str(b.value, 4000)) body = { kind: "text", value: b.value };
    else return null;
    if (s.method === "GET") return null;
  }
  return { method: s.method, origin: s.origin, path: path as Val[], query: query as [string, Val][], headers: headers as [string, Val][], ...(body ? { body } : {}), cookies: s.cookies === "omit" || s.cookies === "include" ? s.cookies : "same-origin" };
}
function readShape(v: unknown, deep = 0): Shape | undefined {
  const s = rec(v);
  if (!s || deep > 6 || !["object", "list", "text", "number", "yesno", "empty"].includes(s.type as string)) return undefined;
  const of = readShape(s.of, deep + 1), f = rec(s.fields), fields = f ? Object.fromEntries(Object.entries(f).slice(0, 40).flatMap(([k, x]) => { const y = readShape(x, deep + 1); return y ? [[k.slice(0, 80), y]] : []; })) : undefined;
  return { type: s.type as Shape["type"], ...(fields ? { fields } : {}), ...(of ? { of } : {}) };
}
const readLook = (v: unknown): AnswerLook => {
  const a = rec(v), shape = readShape(a?.shape), keys = Array.isArray(a?.keys) ? a.keys.filter((k): k is string => str(k, 200)).slice(0, 40) : [];
  return { kind: a?.kind === "json" || a?.kind === "page" || a?.kind === "text" ? a.kind : "none", ...(shape ? { shape } : {}), ...(keys.length ? { keys } : {}) };
};
function readInput(v: unknown): ApiInput | null {
  const i = rec(v);
  if (!i || !str(i.id, 60) || !NAME.test(i.id) || !str(i.name, 80) || !i.name.trim() || !str(i.example, 4000)) return null;
  const choices = Array.isArray(i.choices) ? i.choices.filter((c): c is string => str(c, 400)).slice(0, 60) : [];
  return { id: i.id, name: i.name, kind: i.kind === "number" || i.kind === "yesno" ? i.kind : "text", example: i.example, ...(choices.length ? { choices } : {}), ...(i.optional === true ? { optional: true } : {}) };
}
export function readCall(v: unknown): ApiCall | null {
  const c = rec(v);
  if (!c || !str(c.name, 60) || !NAME.test(c.name) || !str(c.title, 80) || !c.title.trim() || (c.effect !== "read" && c.effect !== "change") || !str(c.page, 4000) || !Array.isArray(c.inputs) || c.inputs.length > API_LIMITS.inputs) return null;
  const inputs = c.inputs.map(readInput), places = Object.entries(rec(c.at) ?? {}), at: Record<string, Place> = {};
  if (inputs.some((i) => !i) || new Set(inputs.map((i) => i?.id)).size !== inputs.length || places.length > API_LIMITS.places) return null;
  for (const [id, p] of places) { const q = readPlace(p); if (!q || !str(id, 80)) return null; at[id] = q; }
  const blanks = { in: new Set(inputs.map((i) => (i as ApiInput).id)), at: new Set(Object.keys(at)) }, send = readSend(c.send, blanks), list = Array.isArray(c.before) ? c.before : [];
  // What goes first is sent as it was learned: a caller fills in nothing there, and it may only look.
  const before = list.map((b) => { const r = rec(b), s = readSend(r?.send, { in: new Set(), at: blanks.at }); return s && str(r?.id, 40) && ID.test(r.id) ? { id: r.id, send: s } : null; });
  if (!send || before.length > API_LIMITS.before || before.some((b) => !b)) return null;
  let light = c.light === true;
  try { if (!/^https?:$/.test(new URL(c.page).protocol)) return null; } catch { return null; }
  if (Object.values(at).some((p) => p.in !== "cookie" && p.in !== "local" && p.in !== "new" && p.in !== "answer")) light = false;
  return { name: c.name, title: c.title, effect: c.effect, inputs: inputs as ApiInput[], send, at, before: before as ApiCall["before"], page: c.page, light, answer: readLook(c.answer), madeAt: typeof c.madeAt === "number" ? c.madeAt : 0 };
}
export function readApi(v: unknown): SiteApi | null {
  const a = rec(v), as = rec(a?.as);
  if (!a || !str(a.id, 200) || !/^[a-z\d.-]+(?::\d+)?(?:-\d+)?$/.test(a.id) || !str(a.uid, 64) || !/^[\w-]{12,}$/.test(a.uid) || !str(a.name, 80) || !a.name.trim() || !originOk(a.origin) || !as || !Array.isArray(a.calls)) return null;
  const calls = a.calls.map(readCall).filter((c): c is ApiCall => !!c && c.page.startsWith(`${a.origin as string}/`)), num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  if (as.who !== "person" && as.who !== "agent") return null;
  return {
    v: 1, id: a.id, uid: a.uid, name: a.name, origin: a.origin, as: as.who === "agent" ? { who: "agent" } : { who: "person", ...(str(as.profile, 32) && /^[a-z\d-]+$/.test(as.profile) ? { profile: as.profile } : {}) },
    ...(str(a.engine, 80) && a.engine ? { engine: a.engine } : {}), agent: a.agent === true, calls: calls.filter((c, i) => calls.findIndex((x) => x.name === c.name) === i).slice(0, API_LIMITS.calls), createdAt: num(a.createdAt), changedAt: num(a.changedAt),
  };
}

// ------------------------------------------------------------------ choosing and filling in

/** Every blank of a call filled with its example except those in `keep`. */
export function withInputs(call: ApiCall, keep: readonly { id: string; name?: string }[]): ApiCall {
  const kept = new Map(keep.map((k) => [k.id, k])), of = new Map(call.inputs.map((i) => [i.id, i]));
  const put = (v: Val): Val => {
    if (Array.isArray(v)) return v.map(put);
    if (isSlot(v)) { const i = v.$mini === "in" && !kept.has(v.id) ? of.get(v.id) : undefined; return i ? typed(i, i.example) : v; }
    return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, put(x)])) : v;
  };
  const s = call.send, two = (l: [string, Val][]): [string, Val][] => l.map(([k, v]) => [k, put(v)]), body: Body | undefined = s.body?.kind === "json" ? { kind: "json", value: put(s.body.value) } : s.body?.kind === "form" || s.body?.kind === "multipart" ? { kind: s.body.kind, value: two(s.body.value) } : s.body;
  return { ...call, inputs: call.inputs.filter((i) => kept.has(i.id)).map((i) => ({ ...i, ...(kept.get(i.id)?.name ? { name: (kept.get(i.id)?.name as string).slice(0, API_LIMITS.name) } : {}) })), send: { ...s, path: s.path.map(put), query: two(s.query), headers: two(s.headers), ...(body ? { body } : {}) } };
}
const typed = (i: ApiInput, v: string): Val => (i.kind === "number" ? Number(v) : i.kind === "yesno" ? v === "true" : v);

/** What the caller gave, checked. A look takes the example for what was left out; a change never guesses. Throws a sentence. */
export function inputsOf(given: unknown, call: ApiCall): Record<string, Val> {
  if (given !== undefined && given !== null && !rec(given)) throw new Error("input is an object with a value for each of the call’s inputs.");
  const g = rec(given) ?? {}, out: Record<string, Val> = {}, known = call.inputs.map((i) => i.id), odd = Object.keys(g).find((k) => !known.includes(k));
  if (odd !== undefined) throw new Error(known.length ? `There is no input “${odd.slice(0, 60)}”. The inputs are ${known.join(", ")}.` : "This call takes no input.");
  for (const i of call.inputs) {
    const v = g[i.id];
    if (v === undefined || v === null) {
      if (!i.optional) throw new Error(`“${i.id}” is needed: ${i.name}.`);
      out[i.id] = typed(i, call.effect === "read" ? i.example : "");
      continue;
    }
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") throw new Error(`“${i.id}” must be ${i.kind === "number" ? "a number" : i.kind === "yesno" ? "true or false" : "text"}.`);
    const s = String(v);
    if (s.length > API_LIMITS.text || (i.kind === "number" && (s.trim() === "" || !Number.isFinite(Number(s)))) || (i.kind === "yesno" && !/^(?:true|false)$/.test(s))) throw new Error(`“${i.id}” must be ${i.kind === "number" ? "a number" : i.kind === "yesno" ? "true or false" : `text of at most ${API_LIMITS.text} characters`}.`);
    if (i.choices && !i.choices.includes(s)) throw new Error(`“${i.id}” must be one of ${i.choices.slice(0, 20).map((c) => c || "nothing").join(", ")}.`);
    // A part of the address: one step of it, and never a way up.
    if (/^\.{0,2}$/.test(s.trim()) && call.send.path.some((p) => isSlot(p) && p.id === i.id)) throw new Error(`“${i.id}” must not be empty.`);
    out[i.id] = typed(i, s);
  }
  return out;
}
/**
 * What is sent, for the question before something is changed: every input, whole, by its name. A value can't look like the next input: its own
 * quotation marks are made plain, and it stands between “ and ”.
 */
export const inputLines = (call: ApiCall, input: Record<string, Val>): { name: string; value: string }[] => call.inputs.map((i) => ({ name: i.name, value: String(input[i.id] ?? "").replace(/\s+/g, " ").replace(/[“”„‟]/g, "\"") }));
/** `Order number: “1042” · Reason: “Too late”`. */
export const inputLine = (call: ApiCall, input: Record<string, Val>): string => inputLines(call, input).map((x) => `${x.name}: ${x.value.trim() ? `“${x.value}”` : "nothing"}`).join(" · ");
/** Every site a call reaches, the page's own first. */
export const hostsOf = (api: Pick<SiteApi, "origin" | "calls">): string[] => [...new Set([api.origin, ...api.calls.flatMap((c) => [c.send.origin, ...c.before.map((b) => b.send.origin)])])].map((o) => new URL(o).host);
