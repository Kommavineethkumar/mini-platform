// A collection as a file someone else can read and open, and a file read back. A file never holds a secret, a Vault key's name
// or a past result. Reading trusts nothing: every field is checked, sizes are held, and nothing is kept until the person says so.
import { labelOf, nameFor, readQuery, writeQuery } from "./address";
import { type Json, parseJson, placeOf, sayPlace } from "./json";
import { sentence } from "./checks";
import { NO_BODY, NO_SIGN_IN, OPTIONS, newCollection, newReq } from "./request";
import { scrubCollection, scrubSet, secretValue } from "./secrets";
import { type Body, type Check, type Collection, METHODS, type Method, type NamedValue, type Pair, type Path, type Req, type SignIn, type ValueSet, newId } from "./types";
import { namesOfAll } from "./values";

export const FILE_ENDING = ".tests.json";
export const MAX_FILE = 4 * 1024 * 1024;
const MAX = { requests: 500, pairs: 200, checks: 200, name: 120, text: 512 * 1024, url: 8000 };

export function fileName(name: string): string {
  const base = name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ").replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
  return `${[...base].slice(0, 60).join("").trim() || "Collection"}${FILE_ENDING}`;
}

const pairOut = (p: Pair) => ({ name: p.name, value: p.value, ...(p.off ? { off: true } : {}), ...(p.lost ? { leftOut: true } : {}) });

/** The file's text, and what was left out of it, each in words. */
export function writeFile(live: Collection, set?: ValueSet): { name: string; text: string; left: string[] } {
  const all = scrubCollection(live), c = { ...all, requests: all.requests.filter((r) => !r.page) }, left: string[] = [], used = namesOfAll(c), kept = new Set(c.requests.flatMap((r) => r.keeps.map((k) => k.name)));
  const say = (s: string) => { if (!left.includes(s)) left.push(s); };
  for (const r of all.requests) if (r.page) say(`The page check ${labelOf(r)}, which stays in your Browser`);
  const requests = c.requests.map((r) => {
    const title = r.name || nameFor(r.url), was = live.requests.find((x) => x.id === r.id);
    for (const h of r.headers) if (h.lost) say(`The value of ${h.name} in ${title}`);
    if (r.signIn.item) say(`The Vault key for ${title}`);
    else if (r.signIn.lost) say(`The ${r.signIn.as === "basic" ? "password" : "key"} for ${title}`);
    if (r.body.lost || r.body.fields.some((f) => f.lost)) say(`A password or key in the body of ${title}`);
    if (was && was.url !== r.url) say(`A password or key in the address of ${title}`);
    return {
      name: title, method: r.method, address: r.url,
      ...(r.headers.length ? { headers: r.headers.map(pairOut) } : {}),
      ...(r.body.kind === "form" ? { body: { kind: "form", fields: r.body.fields.map(pairOut), ...(r.body.lost ? { leftOut: true } : {}) } } : r.body.kind !== "none" ? { body: { kind: r.body.kind, text: r.body.text, ...(r.body.lost ? { leftOut: true } : {}) } } : {}),
      ...(r.signIn.as !== "none" ? { signIn: { as: r.signIn.as, ...(r.signIn.name ? { name: r.signIn.name } : {}), ...(r.signIn.user && !r.signIn.item ? { user: r.signIn.user } : {}), ...(r.signIn.secret ? { value: r.signIn.secret } : { leftOut: true }) } } : {}),
      ...(r.checks.length ? { checks: r.checks.map((k) => ({ says: sentence(k), on: k.on, ...(k.path ? { path: k.path } : {}), ...(k.name ? { name: k.name } : {}), op: k.op, ...(k.kind ? { kind: k.kind } : {}), ...(k.value ? { value: k.value } : {}), ...(k.lost ? { leftOut: true } : {}) })) } : {}),
      ...(r.keeps.length ? { keep: r.keeps.map((k) => ({ name: k.name, path: k.path })) } : {}),
      ...(r.ignore?.length ? { mayDiffer: r.ignore } : {}),
      ...(r.options.follow ? {} : { followRedirects: false }), ...(r.options.ownCertificate ? { ownCertificate: true } : {}), ...(r.options.timeoutMs !== OPTIONS.timeoutMs ? { timeoutMs: r.options.timeoutMs } : {}),
    };
  });
  const safe = set ? scrubSet(set).values.filter((v) => used.includes(v.name) && !kept.has(v.name)) : [];
  for (const v of safe) if (v.lost) say(`The value ${v.name}`);
  const values = safe.map((v) => ({ name: v.name, value: v.value, ...(v.lost ? { leftOut: true } : {}) }));
  return { name: fileName(c.name), text: `${JSON.stringify({ format: "mini.tests", version: 1, name: c.name, ...(c.stopOnFail ? { stopAtFirstFailure: true } : {}), ...(values.length ? { values } : {}), requests }, null, 2)}\n`, left };
}

// ---------------------------------------------------------------- reading

type Obj = { [k: string]: Json };
const obj = (v: Json | undefined): Obj => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const arr = (v: Json | undefined, max: number): Json[] => (Array.isArray(v) ? v.slice(0, max) : []);
const str = (v: Json | undefined, max: number): string => (typeof v === "string" ? v.slice(0, max) : typeof v === "number" || typeof v === "boolean" ? String(v) : "");
/** One line, without characters a person could not see. */
const line = (v: Json | undefined, max: number): string => str(v, max).replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim();
const method = (v: Json | undefined): Method => { const m = str(v, 20).toUpperCase(); return (METHODS as readonly string[]).includes(m) ? m as Method : "GET"; };
const pairIn = (v: Json): Pair => { const o = obj(v), lost = o.leftOut === true; return { id: newId("p"), name: line(o.name, 300), value: lost ? "" : str(o.value, 16_000), ...(o.off === true ? { off: true } : {}), ...(lost ? { lost: true } : {}) }; };
const pathIn = (v: Json | undefined): Path => arr(v, 60).filter((k): k is string | number => typeof k === "string" || (typeof k === "number" && Number.isInteger(k) && k >= 0));

export interface Opened { collection: Collection; values: NamedValue[]; notes: string[]; from: "mini" | "postman" }
export type FileRead = { ok: true; opened: Opened } | { ok: false; error: string };

export function readFile(text: string): FileRead {
  if (text.length > MAX_FILE) return { ok: false, error: "That file is too large to open here." };
  const v = parseJson(text.replace(/^\uFEFF/, ""));
  if (!v) return { ok: false, error: "That file is not a collection: it is not JSON." };
  const f = obj(v.value), schema = str(obj(f.info).schema, 300);
  if (f.format === "mini.tests") return f.version === 1 ? { ok: true, opened: ours(f) } : { ok: false, error: "That file was made by a newer Mini. Update Mini, then open it again." };
  if (/collection\/v2\./.test(schema)) return { ok: true, opened: postman(f) };
  if (/collection\/v1/.test(schema)) return { ok: false, error: "That file is in Postman's old format. Export it from Postman as version 2.1, then open it again." };
  return { ok: false, error: "That file is not a collection from Tests or Postman." };
}

const OPS: Record<Check["on"], Check["op"][]> = { status: ["is", "success"], time: ["within"], text: ["contains"], header: ["is", "contains", "exists"], body: ["is", "contains", "type", "atLeast", "exists", "missing"] };
function checkIn(v: Json): Check | null {
  const o = obj(v), on = str(o.on, 20) as Check["on"], op = str(o.op, 20) as Check["op"], ops = Object.hasOwn(OPS, on) ? OPS[on] : undefined;
  if (!ops?.includes(op)) return null;
  const path = pathIn(o.path), kind = str(o.kind, 20);
  return { id: newId("k"), on, op, value: str(o.value, 4000), ...(on === "body" ? { path, at: placeOf(path) } : {}), ...(on === "header" ? { name: line(o.name, 300) } : {}), ...(["text", "number", "flag", "nothing", "json"].includes(kind) ? { kind: kind as Check["kind"] } : on === "body" && op === "is" ? { kind: "text" as const } : {}), ...(o.leftOut === true ? { lost: true } : {}) };
}

function ours(f: Obj): Opened {
  const notes: string[] = [], all = Array.isArray(f.requests) ? f.requests.length : 0;
  if (all > MAX.requests) notes.push(`Only the first ${MAX.requests} of ${all} requests are opened.`);
  const requests = arr(f.requests, MAX.requests).map((x) => {
    const o = obj(x), b = obj(o.body), s = obj(o.signIn), kind = str(b.kind, 10), as = str(s.as, 10), url = line(o.address, MAX.url), timeout = Number(o.timeoutMs);
    const body: Body = kind === "form" ? { kind, text: "", fields: arr(b.fields, MAX.pairs).map(pairIn) } : kind === "json" || kind === "text" ? { kind, text: str(b.text, MAX.text), fields: [] } : { ...NO_BODY };
    if (b.leftOut === true) body.lost = true;
    const signIn: SignIn = ["bearer", "basic", "header", "query"].includes(as) ? { as: as as SignIn["as"], name: line(s.name, 300), user: line(s.user, 500), secret: s.leftOut === true ? "" : str(s.value, 4000), ...(s.leftOut === true ? { lost: true } : {}) } : { ...NO_SIGN_IN };
    return newReq({
      name: line(o.name, MAX.name) || nameFor(url), method: method(o.method), url, headers: arr(o.headers, MAX.pairs).map(pairIn), body, signIn,
      checks: arr(o.checks, MAX.checks).flatMap((k) => checkIn(k) ?? []),
      keeps: arr(o.keep, 50).flatMap((k) => { const q = obj(k), name = line(q.name, 60), path = pathIn(q.path); return name && path.length ? [{ id: newId("v"), name, path, at: placeOf(path) }] : []; }),
      ...(arr(o.mayDiffer, 100).some((k) => typeof k === "string") ? { ignore: arr(o.mayDiffer, 100).flatMap((k) => (typeof k === "string" && k ? [k.slice(0, 500)] : [])) } : {}),
      options: { follow: o.followRedirects !== false, ownCertificate: o.ownCertificate === true, timeoutMs: timeout >= 1000 && timeout <= 120_000 ? timeout : OPTIONS.timeoutMs },
    });
  });
  const c = newCollection(line(f.name, MAX.name) || "Opened collection", requests);
  if (f.stopAtFirstFailure === true) c.stopOnFail = true;
  return { collection: c, values: valuesIn(f.values, "name"), notes, from: "mini" };
}
const valuesIn = (v: Json | undefined, key: string): NamedValue[] => arr(v, 200).flatMap((x) => { const o = obj(x), name = line(o[key], 60).replace(/[{}]/g, ""), lost = o.leftOut === true; return name ? [{ id: newId("n"), name, value: lost ? "" : str(o.value, 16_000), ...(lost ? { lost: true } : {}) }] : []; });

/** A Postman 2.x collection: folders are flattened into names, scripts are left out and said. */
function postman(f: Obj): Opened {
  const notes: string[] = [], note = (s: string) => { if (!notes.includes(s)) notes.push(s); }, requests: Req[] = [];
  const auth = (v: Json | undefined): SignIn | null => {
    const o = obj(v), type = str(o.type, 20);
    if (!type) return null;
    const get = (k: string) => str(arr(o[type], 20).map(obj).find((x) => x.key === k)?.value, 4000) || str(obj(o[type])[k], 4000);
    if (type === "noauth") return { ...NO_SIGN_IN };
    if (type === "bearer") return { as: "bearer", name: "", user: "", secret: get("token") };
    if (type === "basic") return { as: "basic", name: "", user: get("username"), secret: get("password") };
    if (type === "apikey") return { as: get("in") === "query" ? "query" : "header", name: get("key"), user: "", secret: get("value") };
    note(`Signing in with ${type} cannot be carried over. Set up Sign-in for those requests.`);
    return null;
  };
  const pairs = (v: Json | undefined): Pair[] => arr(v, MAX.pairs).map((x) => { const o = obj(x); return { id: newId("p"), name: line(o.key, 300), value: str(o.value, 16_000), ...(o.disabled === true ? { off: true } : {}) }; }).filter((p) => p.name);
  const walk = (items: Json | undefined, folder: string, over: SignIn | null, depth: number): void => {
    for (const x of arr(items, 2000)) {
      const o = obj(x), name = line(o.name, MAX.name);
      if (arr(o.event, 20).some((e) => arr(obj(obj(e).script).exec, 5000).some((l) => str(l, 200).trim()))) note("Scripts are left out. Send a request, then press a value in its answer to make a check of it.");
      if (Array.isArray(o.item)) { if (depth < 12) walk(o.item, folder ? `${folder} / ${name}` : name, auth(o.auth) ?? over, depth + 1); continue; }
      if (requests.length >= MAX.requests) { note(`Only the first ${MAX.requests} requests are opened.`); return; }
      const r = typeof o.request === "string" ? { url: o.request } as Obj : obj(o.request), u = r.url;
      let url = typeof u === "string" ? u : str(obj(u).raw, MAX.url);
      for (const p of arr(obj(u).variable, 50)) { const q = obj(p), k = str(q.key, 100); if (k) url = url.replace(new RegExp(`/:${k.replace(/[^\w-]/g, "")}(?=[/?#]|$)`), `/${str(q.value, 500) || `{{${k}}}`}`); }
      if (obj(u).query && arr(obj(u).query, 200).some((q) => obj(q).disabled === true)) url = writeQuery(url, readQuery(url));
      const b = obj(r.body), mode = str(b.mode, 20);
      let body: Body = { ...NO_BODY };
      if (mode === "raw") { const text = str(b.raw, MAX.text), lang = str(obj(obj(b.options).raw).language, 20); body = text ? { kind: lang === "json" || /^\s*[[{]/.test(text) ? "json" : "text", text, fields: [] } : body; }
      else if (mode === "urlencoded") body = { kind: "form", text: "", fields: pairs(b.urlencoded) };
      else if (mode === "graphql") { const g = obj(b.graphql), vars = parseJson(str(g.variables, MAX.text) || "{}")?.value ?? {}; body = { kind: "json", text: JSON.stringify({ query: str(g.query, MAX.text), variables: vars }, null, 2), fields: [] }; }
      else if (mode === "formdata" || mode === "file") note("Requests that send files cannot be carried over whole: their files are left out.");
      requests.push(newReq({ name: (folder ? `${folder} / ${name}` : name).slice(0, MAX.name) || nameFor(url), method: method(r.method), url: url.trim().slice(0, MAX.url), headers: pairs(r.header), body, signIn: auth(r.auth) ?? (over ? { ...over } : { ...NO_SIGN_IN }) }));
    }
  };
  walk(f.item, "", auth(f.auth), 0);
  return { collection: newCollection(line(obj(f.info).name, MAX.name) || "From Postman", requests), values: valuesIn(f.variable, "key"), notes, from: "postman" };
}

/** What a look-over says of what came along: secrets in the file itself are pointed out. */
export const holdsSecrets = (o: Opened): boolean => {
  const c = scrubCollection(o.collection);
  return c.requests.some((r, i) => { const w = o.collection.requests[i]; return !!w && (r.headers.some((h, j) => h.value !== w.headers[j]?.value) || r.signIn.secret !== w.signIn.secret || r.body.text !== w.body.text || r.url !== w.url); }) || o.values.some((v) => v.value !== "" && secretValue(v.name, v.value));
};
export const placeWords = sayPlace;
