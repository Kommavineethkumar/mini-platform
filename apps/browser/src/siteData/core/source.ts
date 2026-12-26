// A source from outside: one an app carries with it, one that was kept, one another version of Mini wrote. It is read as a stranger's
// text, field by field; whatever is not exactly what a source may be is refused, so nothing but data is ever in one. Pure.
import { readPartRef } from "../../core/pagePart";
import { cellText } from "../../core/pageTables";
import { readTableRef } from "../../watch/table/ref";
import { hostOf, mayAsk } from "./address";
import { DATA_LIMITS as L, FEED_PARTS, FIELD_KINDS, leastEvery, type Block, type Field, type Input, type Live, type Look, type Path, type Source, type Version, type Way } from "./types";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const words = (v: unknown, max: number): string => (typeof v === "string" ? cellText(v, max).replace(/\s+/g, " ").trim() : "");
const count = (v: unknown, max: number, or = 0): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : or);
export const ID = /^[a-z][a-z0-9_]{0,39}$/;

function readPath(v: unknown): Path | null {
  if (!Array.isArray(v) || v.length > 16) return null;
  return v.every((s) => (typeof s === "string" && s.length > 0 && s.length <= 200) || (typeof s === "number" && Number.isInteger(s) && s >= 0 && s < 100_000)) ? (v as Path) : null;
}
function readBlock(v: unknown): Block | null {
  const b = rec(v), text = (k: string) => (typeof b?.[k] === "string" && (b[k] as string).length <= 200 ? (b[k] as string) : null);
  if (!b || Object.keys(b).length !== 1) return null;
  const id = text("id"), ld = text("ld"), name = text("name");
  return id ? { id } : ld !== null && "ld" in b ? { ld } : name ? { name } : typeof b.n === "number" && Number.isInteger(b.n) && b.n >= 0 && b.n < 200 ? { n: b.n } : null;
}
const readPick = <T>(v: unknown, fields: readonly Field[], one: (x: unknown) => T | null): Record<string, T> | null => {
  const p = rec(v);
  if (!p) return null;
  const out: Record<string, T> = {};
  for (const f of fields) if (Object.hasOwn(p, f.id)) { const x = one(p[f.id]); if (x === null) return null; out[f.id] = x; }
  return Object.keys(out).length ? out : null;
};
const spot = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 300 ? v : null);

export function readWay(v: unknown, fields: readonly Field[], inputs: readonly Input[]): Way | null {
  const w = rec(v), url = w?.url;
  if (!w || !mayAsk(url, inputs)) return null;
  const drawn = w.drawn === true ? { drawn: true as const } : {};
  switch (w.from) {
    case "json": { const rows = readPath(w.rows), pick = readPick(w.pick, fields, readPath); return rows && pick ? { from: "json", url, rows, pick } : null; }
    case "inside": { const rows = readPath(w.rows), pick = readPick(w.pick, fields, readPath), block = readBlock(w.block); return rows && pick && block ? { from: "inside", url, block, rows, pick } : null; }
    case "feed": { const pick = readPick(w.pick, fields, (x) => (FEED_PARTS as readonly unknown[]).includes(x) ? (x as string) : null); return pick ? { from: "feed", url, pick } : null; }
    case "table": { const table = readTableRef(w.table), pick = readPick(w.pick, fields, spot); return table && pick ? { from: "table", url, table, pick, ...drawn } : null; }
    case "list": { const r = rec(w.row), box = spot(r?.box), item = spot(r?.item), pick = readPick(w.pick, fields, spot); return box && item && pick ? { from: "list", url, row: { box, item }, pick, ...drawn } : null; }
    case "part": { const part = readPartRef(w.part); return part ? { from: "part", url, part, ...drawn } : null; }
    default: return null;
  }
}
export function readField(v: unknown): Field | null {
  const f = rec(v), name = words(f?.name, 60);
  if (!f || typeof f.id !== "string" || !ID.test(f.id) || !name || !(FIELD_KINDS as readonly unknown[]).includes(f.kind)) return null;
  const unit = words(f.unit, 24);
  return { id: f.id, name, kind: f.kind as Field["kind"], ...(unit ? { unit } : {}), ...(f.some === true ? { some: true } : {}) };
}
function readInput(v: unknown): Input | null {
  const i = rec(v), name = words(i?.name, 60), example = words(i?.example, L.inputText);
  if (!i || typeof i.id !== "string" || !ID.test(i.id) || !name || !example) return null;
  const choices = Array.isArray(i.choices) ? i.choices.slice(0, L.choices).map((c) => words(c, L.inputText)).filter(Boolean) : [];
  return { id: i.id, name, example, ...(choices.length ? { choices } : {}) };
}
function readLook(v: unknown, fields: readonly Field[]): Look {
  const l = rec(v), had = rec(l?.had);
  return { few: count(l?.few, L.rows), many: count(l?.many, L.rows), had: Object.fromEntries(fields.map((f) => [f.id, count(had?.[f.id], 100)])), keys: Array.isArray(l?.keys) ? l.keys.filter((k): k is string => typeof k === "string").slice(0, 200).map((k) => k.slice(0, 200)) : [] };
}
const unique = <T extends { id: string }>(list: (T | null)[]): T[] | null => (list.some((x) => !x) || new Set(list.map((x) => x?.id)).size !== list.length ? null : (list as T[]));

/** What of a source says where its data is and what it is: the part an app can carry. */
export interface Recipe { name: string; page: string; ways: Way[]; fields: Field[]; inputs: Input[]; look: Look; one?: true; every: number }
export function readRecipe(v: unknown): Recipe | null {
  const s = rec(v);
  if (!s || !Array.isArray(s.fields) || !Array.isArray(s.ways) || JSON.stringify(s).length > 60_000) return null;
  const fields = s.fields.length <= L.fields ? unique(s.fields.map(readField)) : null, inputs = Array.isArray(s.inputs) ? (s.inputs.length <= L.inputs ? unique(s.inputs.map(readInput)) : null) : [];
  const name = words(s.name, L.name);
  if (!fields?.length || !inputs || !name || !mayAsk(s.page, inputs)) return null;
  const ways = s.ways.slice(0, 5).map((w) => readWay(w, fields, inputs));
  if (!ways.length || ways.some((w) => !w)) return null;
  const all = ways as Way[], least = Math.min(...all.map(leastEvery));
  return { name, page: s.page, ways: all, fields, inputs, look: readLook(s.look, fields), ...(s.one === true ? { one: true } : {}), every: Math.max(least, Math.round(count(s.every, 31 * 1440, 60)) || 60) };
}
function readVersion(v: unknown, inputs: readonly Input[]): Version | null {
  const o = rec(v), fields = Array.isArray(o?.fields) ? unique(o.fields.map(readField)) : null;
  if (!o || !fields?.length || !Array.isArray(o.ways)) return null;
  const ways = o.ways.map((w) => readWay(w, fields, inputs)).filter((w): w is Way => !!w);
  return ways.length ? { at: count(o.at, 8.64e15), ways, fields, look: readLook(o.look, fields), why: o.why === "changed" || o.why === "mended" ? o.why : "made" } : null;
}
/** A kept source, or null when it is none any more. */
export function readSource(v: unknown): Source | null {
  const s = rec(v), r = readRecipe(v), o = rec(s?.owner);
  if (!s || !r || typeof s.id !== "string" || !/^d_[a-z0-9]{6,40}$/.test(s.id)) return null;
  const kind = o?.kind === "agent" || o?.kind === "app" ? o.kind : "person", appId = typeof o?.appId === "string" ? o.appId.slice(0, 100) : undefined;
  if (kind === "app" && !appId) return null;
  const past = Array.isArray(s.past) ? s.past.slice(0, L.past).map((p) => readVersion(p, r.inputs)).filter((p): p is Version => !!p) : [];
  return { v: 1, id: s.id, ...r, agent: s.agent !== false, owner: { kind, ...(appId ? { appId } : {}) }, past, createdAt: count(s.createdAt, 8.64e15), changedAt: count(s.changedAt, 8.64e15), ...(typeof s.mendedAt === "number" ? { mendedAt: count(s.mendedAt, 8.64e15) } : {}), ...(live(s.live, r.fields) ?? {}), ...(s.shy === true ? { shy: true } : {}) };
}
function live(v: unknown, fields: readonly Field[]): { live: Live } | null {
  const l = rec(v);
  return l && fields.some((f) => f.id === l.field) ? { live: { field: l.field as string, ...(typeof l.key === "string" && l.key ? { key: l.key.slice(0, 200) } : {}) } } : null;
}
export const siteOf = (s: Pick<Source, "page">): string => hostOf(s.page);
/** All sites a source asks: the page's own and those its data comes from. */
export const sitesOf = (s: Pick<Source, "page" | "ways">): string[] => [...new Set([hostOf(s.page), ...s.ways.map((w) => hostOf(w.url))])].filter(Boolean);
