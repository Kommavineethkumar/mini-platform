// From what the recorder noted to calls a person can choose from: which are worth having, what each is called, what may be filled in, and
// whether it only looks or changes something. By rules, without a model. Pure.
import { shapeOf } from "./answer";
import { API_LIMITS, isSlot, type AnswerLook, type ApiCall, type ApiInput, type Body, type Effect, type InputKind, type Place, type Send, type Val } from "./types";

/** One call as pageScript.ts `take` answers it, still unchecked. */
export interface Noted {
  n: number; t: number; from: "load" | "act"; method: string; origin: string; path: Val[]; query: [string, Val][]; headers: [string, Val][]; body?: Body; cookies: Send["cookies"];
  places: Record<string, Place>; hid: string[]; odd?: string; by?: string; typed?: { label: string; value: string }[]; status?: number; type?: string; ms?: number; end?: string; json?: string; text?: string; big?: boolean;
}
export interface SeenForm {
  to: string; method: string; multi: boolean; button: string; label: string; odd: string; submit?: [string, string]; places: Record<string, Place>;
  fields: ({ name: string; hidden: true; value: Val } | { name: string; hidden?: undefined; label: string; type: string; value: string; choices?: string[]; on?: string; must?: boolean })[];
}
/** A call to choose. `call.inputs` holds everything that can be filled in; `on` those that Mini would. */
export interface Candidate { key: string; call: ApiCall; on: string[]; /** What came back when the page asked. */ sample?: unknown; sampleText?: string; /** Why it can't be used, in words. */ cannot?: string; score: number; at: number }

// ------------------------------------------------------------------ words

const CUT = /[^\p{L}\p{N}]+/u;
export const slug = (s: string, or = "call"): string => (s.normalize("NFKD").replace(/\p{M}/gu, "").replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase().split(CUT).filter((w) => /^[a-z\d]+$/.test(w)).join("_").replace(/^\d+_?/, "").slice(0, API_LIMITS.name).replace(/_+$/, "") || or);
/** "orderId" and "order_id" as "Order ID". */
export function human(s: string): string {
  const w = s.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/[_\-.[\]]+/g, " ").replace(/\s+/g, " ").trim().split(" ").map((x) => (/^(?:id|url|sku|iban|vat)$/i.test(x) ? x.toUpperCase() : x.toLowerCase()));
  const t = w.join(" ").slice(0, API_LIMITS.title);
  return t.charAt(0).toUpperCase() + t.slice(1);
}
const single = (w: string): string => (/ies$/i.test(w) ? w.replace(/ies$/i, "y") : /(?:ss|us|is|news)$/i.test(w) ? w : w.replace(/s$/i, ""));

// ------------------------------------------------------------------ what a call is

const NOISE = /(?:^|\/)(?:log|logs|logging|metrics?|telemetry|analytics|collect|beacon|events?\/track|track(?:ing)?|pixel|ping|heartbeat|health|keepalive|rum|vitals|sentry|csp-report|impressions?|config(?:uration)?|feature-?flags?|flags|experiments?|i18n|locales?|translations?)(?:\/|$)/i;
const READS = /(?:^|\/|[-_])(?:search|query|queries|list|lookup|suggest(?:ions?)?|autocomplete|typeahead|filter|find|facets|preview|estimate|quote|check|validate|availability|calculate|count)(?:\/|$|[-_.])/i;
/** A look at such an address is more than a look. */
const ACTS = /(?:^|\/|[-_])(?:log-?out|sign-?out|delete|remove|cancel|unsubscribe|confirm|approve|accept|decline|pay|purchase|checkout|send|publish|disable|deactivate|reset|vote|like|follow|unfollow|add|create|update|save|submit)(?:\/|$|[-_.])/i;
const words = (path: readonly Val[]): string[] => path.flatMap((p) => (typeof p === "string" && p && !isId(p) && !/^(?:api|v\d+(?:\.\d+)?|rest|ajax|rpc|json|internal|public|services?|gateway|bff|_next|data|web|site|en|en-us)$/i.test(p) ? [p.replace(/\.\w{2,5}$/, "")] : []));
const isId = (s: string): boolean => /^\d+$/.test(s) || /^[\da-f]{8}-[\da-f]{4}-/i.test(s) || (/\d/.test(s) && s.length >= 6 && !/^[a-z]+-[a-z-]+$/i.test(s)) || /^[\da-f]{16,}$/i.test(s);

interface Graph { name: string; query?: string; effect: Effect }
/** What a GraphQL text does: the first word of each of its definitions, with all that stands in braces, texts and remarks left out. Not plainly a look: a change. */
export function graphEffect(q: string): Effect {
  let t = q.replace(/"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"/g, "0").replace(/#[^\n]*/g, "");
  for (let was = ""; was !== t; ) { was = t; t = t.replace(/\([^(){}]*\)/g, " ").replace(/\{[^{}]*\}/g, ";"); }
  const all = t.split(";"), rest = all.pop()?.trim(), kinds = all.map((d) => /^[\s,\uFEFF]*(\w*)/.exec(d)?.[1] ?? "?");
  return !rest && !/[{}()]/.test(t) && kinds.some((k) => k === "" || k === "query") && kinds.every((k) => k === "" || k === "query" || k === "fragment") ? "read" : "change";
}
const LOOKS = /^(?:get|search|find|fetch|query)(?=[A-Z_]|$)|Query$/, plainLook = (name: string): boolean => LOOKS.test(name) && !ACTS.test(`/${human(name).replace(/ /g, "/")}/`);
/** A GraphQL call says in its text whether it looks or changes. Several at once are a change when one of them is. */
export function graphOf(body: Body | undefined): Graph | null {
  if (body?.kind !== "json" || !body.value || typeof body.value !== "object" || isSlot(body.value)) return null;
  if (Array.isArray(body.value)) {
    const all = body.value.map((value) => graphOf({ kind: "json", value }));
    return all.length && all.every((g) => g) ? { name: (all as Graph[]).map((g) => g.name).filter(Boolean).slice(0, 3).join(" "), effect: (all as Graph[]).some((g) => g.effect === "change") ? "change" : "read" } : null;
  }
  const b = body.value as Record<string, Val>, q = typeof b.query === "string" ? b.query : undefined, op = typeof b.operationName === "string" ? b.operationName : "";
  // A search box sends {query: "rope"} too: a text of GraphQL has braces.
  if (q !== undefined && !op && !q.includes("{")) return null;
  if (q === undefined && !(op && ("variables" in b || "extensions" in b)) && !("variables" in b && ["id", "doc_id", "docId", "documentId", "queryId", "hash", "extensions"].some((k) => k in b))) return null;
  const m = q ? /(?:^|[}\s])(?:query|mutation|subscription)\s+(\w+)/.exec(q) : null, name = op || m?.[1] || "";
  // Without its text only its name can tell. One that is not plainly a look counts as a change.
  const effect: Effect = q ? graphEffect(q) : plainLook(name) ? "read" : "change";
  return { name, ...(q ? { query: q } : {}), effect };
}
export function effectOf(c: Pick<Noted, "method" | "path" | "body" | "query">): Effect {
  const g = graphOf(c.body);
  if (g) return g.effect;
  const path = `/${c.path.filter((p): p is string => typeof p === "string").join("/")}`, act = c.query.some(([k, v]) => /^(?:action|do|cmd|op)$/i.test(k) && typeof v === "string" && ACTS.test(`/${v}/`));
  const text = (k: string): string | undefined => { const v = c.query.find((x) => x[0] === k)?.[1]; return typeof v === "string" ? v : undefined; }, asked = text("query"), op = text("operationName");
  if (/^(?:GET|HEAD)$/.test(c.method)) return ACTS.test(path) || act || (asked?.includes("{") && graphEffect(asked) === "change") || (op && ACTS.test(`/${human(op).replace(/ /g, "/")}/`)) ? "change" : "read";
  // Sent, and still a look: only when that is what the address ends with. "check-in" is not a check.
  const last = c.path.filter((p): p is string => typeof p === "string" && !!p && !isId(p)).pop() ?? "";
  return c.method === "POST" && READS.test(`/${last}/`) && !/check-?(?:in|out)/i.test(last) && !ACTS.test(path) && !/graphql/i.test(path) ? "read" : "change";
}

/** Calls to one place are one call: the same method, address without its ids, and GraphQL name. */
export function keyOf(c: Pick<Noted, "method" | "origin" | "path" | "body" | "query">): string {
  const g = graphOf(c.body), act = c.query.filter(([k]) => /^(?:action|do|cmd|op|method)$/i.test(k)).map(([, v]) => String(v)).join();
  return `${c.method} ${c.origin}/${c.path.map((p) => (typeof p === "string" && !isId(p) ? p : "*")).join("/")}${act ? `?${act}` : ""}${g ? ` ${g.name || g.query?.slice(0, 80)}` : ""}`;
}

export function titleOf(c: Noted, effect: Effect, searches: boolean): string {
  const g = graphOf(c.body), said = (c.by ?? "").replace(/\s+/g, " ").trim(), label = said.length >= 2 && said.length <= 40 && /\p{L}/u.test(said) && !/^(?:ok|yes|no|submit|go|next|continue|close|save|send|done|confirm)$/i.test(said) ? said : "";
  if (g?.name) return human(g.name.replace(/(?:Query|Mutation)$/, "")) || "Call";
  const w = words(c.path), last = human(w[w.length - 1] ?? ""), ends = typeof c.path[c.path.length - 1] === "string" && isId(c.path[c.path.length - 1] as string), one = ends ? single(last) : last;
  if (effect === "change") {
    if (label) return label;
    const verb = ACTS.test(`/${w[w.length - 1] ?? ""}/`), prev = human(w[w.length - 2] ?? "").toLowerCase();
    if (verb) return `${last}${prev ? ` ${single(prev)}` : ""}`;
    const how = c.method === "DELETE" ? "Delete" : c.method === "PUT" || c.method === "PATCH" ? "Change" : "Send";
    return last ? `${how} ${single(last.toLowerCase())}` : label || "Send";
  }
  if (!last) return "Read the page";
  return searches && !/search|suggest|find/i.test(last) ? `Search ${last.toLowerCase()}` : one;
}

// ------------------------------------------------------------------ what may be filled in

/** Every value in what is sent, with where it stands. */
type Spot = { where: string; name: string; value: string | number | boolean; put: (v: Val) => void; id: boolean };
function spots(send: Send): Spot[] {
  const out: Spot[] = [], g = graphOf(send.body);
  send.path.forEach((p, i) => { if (typeof p === "string" && p) { const before = send.path[i - 1]; out.push({ where: `path.${i}`, name: isId(p) && typeof before === "string" ? `${single(before)}_id` : typeof before === "string" && !isId(before) ? before : "part", value: p, id: isId(p), put: (v) => { send.path[i] = v; } }); } });
  send.query.forEach((q, i) => { if (typeof q[1] === "string") out.push({ where: `query.${i}`, name: q[0], value: q[1], id: isId(q[1]), put: (v) => { (send.query[i] as [string, Val])[1] = v; } }); });
  const b = send.body;
  if (b && (b.kind === "form" || b.kind === "multipart")) b.value.forEach((q, i) => { if (typeof q[1] === "string") out.push({ where: `body.${i}`, name: q[0], value: q[1], id: isId(q[1]), put: (v) => { (b.value[i] as [string, Val])[1] = v; } }); });
  if (b?.kind === "json") {
    const walk = (v: Val, path: string[], set: (n: Val) => void): void => {
      if (out.length > 200 || path.length > 8) return;
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") { const name = [...path].reverse().find((p) => !/^\d+$/.test(p)) ?? "value"; out.push({ where: `body.${path.join(".")}`, name, value: v, id: isId(String(v)), put: set }); return; }
      if (Array.isArray(v)) v.slice(0, 20).forEach((x, i) => { walk(x, [...path, String(i)], (n) => { v[i] = n; }); });
      else if (v && typeof v === "object" && !isSlot(v)) for (const k of Object.keys(v)) if (!(g && !path.length && /^(?:query|operationName|extensions|id|doc_id)$/.test(k))) walk((v as Record<string, Val>)[k] as Val, [...path, k], (n) => { (v as Record<string, Val>)[k] = n; });
    };
    walk(b.value, [], (n) => { b.value = n; });
  }
  return out;
}
const ASKS = /^(?:q|query|search|term|keywords?|text|s|filter|from|to|date|start|end|since|until|page|offset|limit|cursor|sort|order|name|title|message|comment|body|note|quantity|qty|amount|email|status|category|location|city|code)$/i;
/** Technical values nobody would fill in. */
const FIXED = /^(?:client|platform|source|version|locale|lang(?:uage)?|format|callback|type|kind|ref(?:errer)?|utm_\w+|variant|device|channel|app|tz|timezone|currency|operationname|include|fields|expand|region|country)$/i;
const kindOf = (v: string | number | boolean): InputKind => (typeof v === "boolean" ? "yesno" : typeof v === "number" ? "number" : "text");

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const sendOf = (c: Noted): Send => copy({ method: c.method, origin: c.origin, path: c.path, query: c.query, headers: c.headers, ...(c.body ? { body: c.body } : {}), cookies: c.cookies });

/** Whether the place can be found at any address of the site, or only on the page itself. */
const anywhere = (p: Place): boolean => p.in === "cookie" || p.in === "local" || p.in === "new" || p.in === "answer";

export interface Heard { url: string; title: string; calls: readonly Noted[]; forms: readonly SeenForm[]; /** A site known for ads or counting visitors. */ tracker?: (host: string) => boolean }

const hostOf = (o: string): string => { try { return new URL(o).host; } catch { return ""; } };
const siteTail = (h: string): string => h.replace(/:\d+$/, "").split(".").slice(-2).join(".");

export function candidates(h: Heard): Candidate[] {
  const by = new Map<string, Noted[]>(), pageHost = hostOf(h.url);
  for (const c of h.calls) {
    const host = hostOf(c.origin);
    if (c.method === "OPTIONS" || c.method === "HEAD" || h.tracker?.(host) || NOISE.test(`/${c.path.filter((p) => typeof p === "string").join("/")}`)) continue;
    // A read that did not work teaches nothing. A change that the site refused may be a wrong value, so it is kept.
    if (!c.status || c.status >= 500 || (c.status >= 400 && effectOf(c) === "read")) continue;
    if (/javascript|css|image|font|video|audio/.test(c.type ?? "")) continue;
    const k = keyOf(c), had = by.get(k);
    if (had) had.push(c); else by.set(k, [c]);
  }
  const all = h.calls, made = [...by].map(([key, list]) => fromCalls(key, list, all, h, pageHost));
  for (const f of h.forms) { const c = fromForm(f, h); if (c && !made.some((m) => m?.key === c.key)) made.push(c); }
  const names = new Set<string>();
  return made.filter((c): c is Candidate => !!c).sort((a, b) => b.score - a.score || b.at - a.at).slice(0, 40).map((c) => {
    let name = c.call.name;
    for (let i = 2; names.has(name); i++) name = `${c.call.name}_${i}`;
    names.add(name);
    return { ...c, call: { ...c.call, name } };
  });
}

function inputsFrom(send: Send, list: readonly Noted[], typed: readonly { label: string; value: string }[], effect: Effect): { inputs: ApiInput[]; on: string[]; answers: Map<string, string> } {
  const inputs: ApiInput[] = [], on: string[] = [], ids = new Set<string>(), answers = new Map<string, string>();
  const others = list.slice(0, -1).map((c) => new Map(spots(sendOf(c)).map((s) => [s.where, s.value])));
  const found = spots(send), graph = graphOf(send.body);
  for (const s of found) {
    const text = String(s.value);
    if (text === "" && s.where.startsWith("path") || text.length > 2000 || text === "…" || (graph && s.where === "body.query")) continue;
    const said = typed.find((t) => t.value === text && text.length > 0), varies = others.some((o) => o.has(s.where) && o.get(s.where) !== s.value);
    if (s.where.startsWith("path") && !s.id && !varies && !said) continue;
    const label = said?.label && said.label.length > 1 ? said.label : human(s.name);
    let id = slug(said?.label && said.label.length <= 30 ? said.label : s.name, "value");
    for (let i = 2; ids.has(id); i++) id = `${id.replace(/_\d+$/, "")}_${i}`;
    if (inputs.length >= API_LIMITS.inputs) break;
    ids.add(id);
    const kind = kindOf(s.value), seen = [...new Set([text, ...others.flatMap((o) => (o.has(s.where) ? [String(o.get(s.where))] : []))])];
    inputs.push({ id, name: label.slice(0, API_LIMITS.name), kind, example: text, ...(effect === "read" ? { optional: true as const } : {}), ...(varies && seen.length > 1 && seen.length <= 8 && seen.every((x) => /^[a-z][a-z_ -]{1,30}$/i.test(x)) && !said ? {} : {}) });
    if (said || varies || (s.id && !FIXED.test(s.name)) || ASKS.test(s.name)) on.push(id);
    answers.set(id, text);
    s.put({ $mini: "in", id, ...(kind === "text" ? {} : { as: kind }) });
  }
  return { inputs, on, answers };
}

/** Lead every place in an answer to a read that goes first, and give those reads. Null when one cannot be had again. */
function withBefore(at: Record<string, Place>, all: readonly Noted[], depth = 0): { at: Record<string, Place>; before: ApiCall["before"] } | null {
  const before: ApiCall["before"] = [], out: Record<string, Place> = {};
  for (const [id, p] of Object.entries(at)) {
    if (p.in !== "answer") { out[id] = p; continue; }
    const c = all.find((x) => String(x.n) === p.call), name = `r${p.call}`;
    if (!c || depth > 1 || effectOf(c) !== "read" || c.hid.length || c.odd) return null;
    if (!before.some((b) => b.id === name)) {
      const more = withBefore(c.places, all, depth + 1);
      if (!more) return null;
      // Its own places keep apart from this call's.
      const send = JSON.parse(JSON.stringify(sendOf(c)).replace(/("\$mini":"at","id":")/g, `$1${name}_`)) as Send;
      for (const b of more.before) if (!before.some((x) => x.id === b.id)) before.push(b);
      for (const [k, v] of Object.entries(more.at)) out[`${name}_${k}`] = v;
      before.push({ id: name, send });
    }
    out[id] = { ...p, call: name };
  }
  return before.length <= API_LIMITS.before ? { at: out, before } : null;
}

function answerLook(c: Noted): { look: AnswerLook; sample?: unknown; text?: string } {
  if (c.json !== undefined) {
    let v: unknown;
    try { v = JSON.parse(c.json); } catch { v = undefined; }
    return { look: { kind: "json", shape: shapeOf(v), ...(v && typeof v === "object" && !Array.isArray(v) ? { keys: Object.keys(v).slice(0, 40) } : {}) }, sample: v };
  }
  if (/html/.test(c.type ?? "")) return { look: { kind: "page" }, ...(c.text ? { text: c.text } : {}) };
  return c.text ? { look: { kind: "text" }, text: c.text } : { look: { kind: c.big ? "json" : "none" } };
}

function fromCalls(key: string, list: Noted[], all: readonly Noted[], h: Heard, pageHost: string): Candidate | null {
  const good = [...list].sort((a, b) => a.t - b.t), last = good[good.length - 1] as Noted, effect = effectOf(last), send = sendOf(last);
  const typed = good.flatMap((c) => c.typed ?? []).reverse(), { inputs, on } = inputsFrom(send, good, typed, effect);
  const searches = inputs.some((i) => on.includes(i.id) && /^(?:q|query|search|term|keywords?)$/i.test(i.id) || typed.some((t) => t.value === i.example && /search|find/i.test(t.label)));
  const title = titleOf(last, effect, searches).slice(0, API_LIMITS.title), { look, sample, text } = answerLook(last), place = withBefore(last.places, all);
  const cannot = last.odd === "file" ? "It sends a file, which Mini can’t fill in yet." : last.odd ? "It sends something Mini can’t read." : last.hid.length ? `The page sends its own “${human(last.hid[0] as string)}”, and Mini can’t find where it keeps it.` : place ? undefined : "It needs an answer that can’t be had again.";
  const at = place?.at ?? {}, host = hostOf(last.origin), near = host === pageHost || siteTail(host) === siteTail(pageHost);
  const score = (last.by && effect === "change" ? 60 : 0) + (last.from === "act" ? 30 : 0) + (look.kind === "json" ? 25 : 0) + (near ? 15 : -40) + (inputs.some((i) => on.includes(i.id)) ? 10 : 0) + (good.length > 6 && last.from !== "act" ? -20 : 0) - (cannot ? 80 : 0) + (sample && typeof sample === "object" && JSON.stringify(sample).length > 300 ? 10 : 0);
  return {
    key, on, score, at: last.t, ...(cannot ? { cannot } : {}), ...(sample !== undefined ? { sample } : {}), ...(text ? { sampleText: text } : {}),
    call: { name: slug(title), title, effect, inputs, send, at, before: place?.before ?? [], page: h.url, light: Object.values(at).every(anywhere), answer: look, madeAt: last.t },
  };
}

function fromForm(f: SeenForm, h: Heard): Candidate | null {
  let u: URL;
  try { u = new URL(f.to); } catch { return null; }
  const page = new URL(h.url), get = f.method !== "POST";
  // A form that leaves the site is another site's business, and a page may not read its answer.
  if (u.origin !== page.origin || !f.fields.some((x) => !x.hidden)) return null;
  const inputs: ApiInput[] = [], ids = new Set<string>(), rows: [string, Val][] = [];
  const text = `${f.button} ${f.label}`, effect: Effect = get && !ACTS.test(u.pathname) ? "read" : !get && READS.test(u.pathname) && !ACTS.test(u.pathname) ? "read" : "change";
  for (const x of f.fields) {
    if (x.hidden) { rows.push([x.name, x.value]); continue; }
    if (inputs.length >= API_LIMITS.inputs) return null;
    const label = x.label || human(x.name);
    let id = slug(label.length <= 30 ? label : x.name, "value");
    for (let i = 2; ids.has(id); i++) id = `${id.replace(/_\d+$/, "")}_${i}`;
    ids.add(id);
    inputs.push({ id, name: label.slice(0, API_LIMITS.name), kind: "text", example: x.value.slice(0, 400), ...(x.choices?.length ? { choices: x.choices.slice(0, 60) } : x.on ? { choices: ["", x.on] } : {}), ...(effect === "read" || !x.must ? { optional: true as const } : {}) });
    rows.push([x.name, { $mini: "in", id }]);
  }
  if (f.submit) rows.push(f.submit);
  const path = u.pathname.split("/").slice(1), send: Send = { method: get ? "GET" : "POST", origin: u.origin, path, query: get ? rows : [...u.searchParams], headers: [], ...(get ? {} : { body: { kind: f.multi ? "multipart" as const : "form" as const, value: rows } }), cookies: "same-origin" };
  const said = [f.button, f.label].find((t) => t && !/^(?:submit|go|ok|send|save)$/i.test(t)) ?? (words(path).length ? `${effect === "read" ? "Search" : "Send"} ${human(words(path).slice(-1)[0] as string).toLowerCase()}` : f.button || "Send the form");
  const title = said.slice(0, API_LIMITS.title), cannot = f.odd === "file" ? "It sends a file, which Mini can’t fill in yet." : f.odd ? "Its address holds a sign-in, which Mini doesn’t keep." : undefined;
  return {
    key: `${send.method} ${u.origin}/${path.join("/")}`, on: inputs.map((i) => i.id), score: 20 + (/search/i.test(text) ? 5 : 0) - (cannot ? 80 : 0), at: 0, ...(cannot ? { cannot } : {}),
    call: { name: slug(title), title, effect, inputs, send, at: f.places, before: [], page: h.url, light: !Object.keys(f.places).length, answer: { kind: "page" }, madeAt: Date.now() },
  };
}
