// Rows in JSON: finding the lists in an answer nobody described, and reading them again by the path that was found. Pure; JSON of a site is
// data and nothing in it is run.
import { DATA_LIMITS, type Block, type Path } from "./types";
import { isNothing, type Raw } from "./value";

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const isObj = (v: unknown): v is Record<string, Json> => !!v && typeof v === "object" && !Array.isArray(v);
const scalar = (v: unknown): v is string | number | boolean | null => v === null || typeof v !== "object";

/** For a list that is written as names with values (`{"INR": 84.9, "EUR": 0.92}`): the name and the value of each. */
export const KEY = "$key", OF = "$value";

/** What stands at a path, or undefined. Only a member the JSON itself has: never one every object is born with. */
export function at(v: unknown, path: Path): Json | undefined {
  let now: unknown = v;
  for (const step of path) {
    if (typeof step === "number") { if (!Array.isArray(now)) return undefined; now = now[step]; }
    else if (isObj(now) && Object.hasOwn(now, step)) now = now[step];
    else return undefined;
  }
  return now as Json | undefined;
}
/** The rows at a path: the items of a list, the entries of a list of names, or the one thing itself. */
export function rowsAt(v: unknown, path: Path, one?: boolean): Json[] | undefined {
  const here = at(v, path);
  if (one) return isObj(here) ? [here] : undefined;
  if (Array.isArray(here)) return here;
  return isObj(here) ? Object.entries(here).map(([k, x]) => ({ [KEY]: k, [OF]: x })) : undefined;
}
/** One field of a row. A short list of words is one value ("Drama, Comedy"). */
export function cell(row: unknown, path: Path): Raw {
  const v = at(row, path);
  if (Array.isArray(v)) return v.every((x) => scalar(x) && x !== null) ? v.slice(0, 20).join(", ") : undefined;
  return scalar(v) ? v : undefined;
}

export interface JsonSet { path: Path; rows: Json[]; one?: true }
const WALK = 150_000, SETS = 40;
/** Every list of things in it, the outer before the inner, and single things that say a lot. */
export function setsIn(json: unknown): JsonSet[] {
  const out: JsonSet[] = [], queue: { v: unknown; path: Path }[] = [{ v: json, path: [] }];
  let seen = 0;
  for (let i = 0; i < queue.length && seen < WALK && out.length < SETS; i++) {
    const { v, path } = queue[i] as (typeof queue)[number];
    if (path.length > 12) continue;
    if (Array.isArray(v)) {
      const things = v.filter((x) => isObj(x) || Array.isArray(x));
      if (v.length >= 2 && things.length >= v.length * 0.8) out.push({ path, rows: v as Json[] });
      // Lists inside the things of a list differ from one to the next: only the first few are looked into.
      for (const [n, x] of v.slice(0, 3).entries()) { seen++; if (!scalar(x)) queue.push({ v: x, path: [...path, n] }); }
    } else if (isObj(v)) {
      const entries = Object.entries(v);
      seen += entries.length;
      const vals = entries.map(([, x]) => x), nums = vals.filter((x) => typeof x === "number").length, objs = vals.filter(isObj);
      // Names with a figure each, or with a thing of the same make each.
      if (entries.length >= 5 && (nums >= entries.length * 0.9 || (objs.length >= entries.length * 0.9 && alike(objs)))) out.push({ path, rows: entries.map(([k, x]) => ({ [KEY]: k, [OF]: x })) });
      else if (vals.filter((x) => scalar(x) && !isNothing(x as Raw)).length >= 3) out.push({ path, rows: [v], one: true });
      for (const [k, x] of entries.slice(0, 200)) if (!scalar(x)) queue.push({ v: x, path: [...path, k] });
    }
  }
  return out;
}
const alike = (objs: Record<string, Json>[]): boolean => {
  const first = Object.keys(objs[0] ?? {});
  return first.length > 1 && objs.slice(0, 20).every((o) => first.filter((k) => Object.hasOwn(o, k)).length >= first.length * 0.6);
};

/** The places in the rows where a plain value stands, up to three steps in. */
export function leavesOf(rows: readonly Json[]): Path[] {
  const found = new Map<string, Path>();
  const walk = (v: Json, path: Path): void => {
    if (found.size >= 120) return;
    if (scalar(v) || (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string"))) { if (path.length) found.set(JSON.stringify(path), path); return; }
    if (path.length >= 3) return;
    if (Array.isArray(v)) { for (const [i, x] of v.slice(0, 8).entries()) walk(x, [...path, i]); return; }
    for (const [k, x] of Object.entries(v as Record<string, Json>).slice(0, 80)) walk(x, [...path, k]);
  };
  for (const r of rows.slice(0, 20)) walk(r, []);
  return [...found.values()];
}

/** "currentPrice" as "Current price"; the name before it too when it says too little alone ("Team name"). */
export function nameOfPath(path: Path, twice = false): string {
  const words = path.filter((p): p is string => typeof p === "string" && p !== OF);
  const last = words[words.length - 1] ?? "", before = words[words.length - 2], place = path[path.length - 1];
  if (last === KEY) return "Name";
  if (!last) return typeof place === "number" ? `Value ${place + 1}` : "Value";
  const plain = human(last), short = before && twice || before && !/^(?:attributes|properties|data|node|item|fields|values?|content|details?|info)$/i.test(before) && /^(?:id|name|title|value|text|amount|label|url|code|type|count|raw|display|formatted|short|full|min|max|date|time)$/i.test(last);
  return (short ? `${human(before)} ${plain.toLowerCase()}` : plain) + (typeof place === "number" ? ` ${place + 1}` : "");
}
export const human = (s: string): string => {
  const t = s.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/[_\-.:/@#]+/g, " ").replace(/\s+/g, " ").trim();
  return (/^[A-Z\d ]+$/.test(t) && t.length <= 5 ? t : t.toLowerCase().replace(/^\p{L}/u, (c) => c.toUpperCase())).slice(0, 60);
};

// ------------------------------------------------------------------ JSON inside a page

export interface Inside { block: Block; json: Json }
const SCRIPT = /<script\b([^>]{0,600})>/gi, ATTR = (name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i");
const attr = (attrs: string, name: string): string => { const m = ATTR(name).exec(attrs); return m?.[1] ?? m?.[2] ?? m?.[3] ?? ""; };
/** From an opening brace or bracket to the one that closes it. */
export function balanced(s: string, from: number, max = DATA_LIMITS.jsonBytes): string | null {
  let depth = 0, quoted = false;
  for (let i = from; i < s.length && i - from < max; i++) {
    const c = s.charCodeAt(i);
    if (quoted) { if (c === 92) i++; else if (c === 34) quoted = false; continue; }
    if (c === 34) quoted = true;
    else if (c === 123 || c === 91) depth++;
    else if (c === 125 || c === 93) { if (--depth === 0) return s.slice(from, i + 1); }
  }
  return null;
}
const parse = (s: string): Json | undefined => { try { const v = JSON.parse(s) as Json; return v && typeof v === "object" ? v : undefined; } catch { return undefined; } };
const typesOf = (v: Json): string => { const o = Array.isArray(v) ? v[0] : v, t = isObj(o) ? o["@type"] ?? (Array.isArray(o["@graph"]) ? "@graph" : undefined) : undefined; return typeof t === "string" ? t : Array.isArray(t) && typeof t[0] === "string" ? t[0] : ""; };
const NAMED = /(?:^|[;\s])(?:window\.|self\.|globalThis\.|var\s+|let\s+|const\s+)?([A-Za-z_$][\w$.]{1,60}|\["[\w$-]{1,60}"\])\s*=\s*(?=[{[])/g;

/** Every piece of JSON a page's text holds: data for search engines, a script of data, what a script gives a name to. `only` stops at that one. */
export function blocksIn(html: string, only?: Block): Inside[] {
  const out: Inside[] = [];
  let n = -1, left: number = DATA_LIMITS.jsonBytes;
  SCRIPT.lastIndex = 0;
  for (let m = SCRIPT.exec(html); m && out.length < 24 && left > 0; m = SCRIPT.exec(html)) {
    const from = m.index + m[0].length, end = html.indexOf("</script", from), attrs = m[1] ?? "";
    if (end < 0) break;
    SCRIPT.lastIndex = end;
    const type = attr(attrs, "type").toLowerCase(), id = attr(attrs, "id"), size = end - from;
    if (size < 20 || size > left || attr(attrs, "src")) continue;
    if (/json/.test(type) && type !== "importmap") {
      n++;
      const ld = /ld\+json/.test(type);
      if (only && !("id" in only && id === only.id) && !("n" in only && n === only.n) && !("ld" in only && ld)) continue;
      const json = parse(html.slice(from, end).trim().replace(/^<!--|-->$/g, ""));
      if (json === undefined) continue;
      left -= size;
      const block: Block = ld ? { ld: typesOf(json) } : id ? { id } : { n };
      if (only && "ld" in only && (block as { ld: string }).ld !== only.ld) continue;
      out.push({ block: only ?? block, json });
      if (only) return out;
    } else if (!type || /javascript|module/.test(type)) {
      if (only && !("name" in only)) continue;
      const text = html.slice(from, end);
      NAMED.lastIndex = 0;
      for (let k = NAMED.exec(text), tries = 0; k && tries < 12; k = NAMED.exec(text), tries++) {
        const name = (k[1] ?? "").replace(/^\["|"\]$/g, "").replace(/^(?:window|self|globalThis)\./, "");
        if (only && only.name !== name) continue;
        const piece = balanced(text, k.index + k[0].length);
        const json = piece && piece.length > 40 ? parse(piece) : undefined;
        if (json === undefined) continue;
        left -= piece?.length ?? 0;
        NAMED.lastIndex = k.index + k[0].length + (piece?.length ?? 0);
        out.push({ block: { name }, json });
        if (only) return out;
      }
    }
  }
  return only && "ld" in only ? out.slice(0, 1) : out;
}
