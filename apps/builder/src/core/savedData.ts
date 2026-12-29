// Saved data in Builder (docs/design/builder-saved-data.md): what an app has saved, read from a preview's storage, and changes to it
// that never write over what came in meanwhile. The rules for a value are the ones the made app has itself (`recordTools`), and what
// an act on many comes to is worked out by the same code as in its Records window (`recordBulk`).
//
// An act is a list of `Move`s (records.ts), and `ValueMove`s for what an app keeps outside its tables. Applying one looks at what is
// there now: only the fields it is about are written, and what someone else changed since stays. Undo is the same, backwards.
// Pure: no DOM, no Preact.
import { SAMPLES_KEY } from "./app/sampleRecords";
import { recordBulk } from "./app/bulk";
import { type AppRecord, type Move, RECORD_LIMITS, RECORD_PREFIX, recordTools, NUMBERS_KEY, SEEDED_KEY, type TableField, type TableSpec } from "./app/records";

export const tools = recordTools(RECORD_LIMITS);
export type Kv = Record<string, unknown>;
/** The records of each table, oldest first. */
export type Rows = ReadonlyMap<string, AppRecord[]>;
export type Bulk = ReturnType<typeof recordBulk>;
export const bulkOf = (tables: readonly TableSpec[], rowsOf: (table: string) => AppRecord[]): Bulk => recordBulk(tools, tables, rowsOf);

/** What was left as it was, and why, in words. */
export interface Left { name: string; message: string }
/** One value outside the tables: how it was and how it is. Undefined: it is not there. */
export interface ValueMove { key: string; from: unknown; to: unknown }
export interface Applied {
  /** What was really done, which is what Undo takes back. */
  moves: Move[];
  values: ValueMove[];
  left: Left[];
  /** Records that got another id on the way (put back into an app in Mini). */
  ids: Map<string, string>;
  /** It broke off: what is in `moves` was done, the rest was not. */
  broke?: string;
}
export const nothing = (): Applied => ({ moves: [], values: [], left: [], ids: new Map() });

/** One thing the person did here, to be taken back. */
export interface Act { id: number; words: string; at: number; moves: Move[]; values: ValueMove[] }

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const label = (f: TableField) => capital(tools.say(f));
export const titled = (s: string) => capital(s);
export const num = (n: number) => n.toLocaleString();
export const count = (n: number, t: Pick<TableSpec, "one" | "many">) => `${num(n)} ${n === 1 ? t.one : t.many}`;
export const an = (word: string) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
export const nameOf = (t: TableSpec, r: AppRecord) => tools.called(t, r) || `${titled(t.one)} without a name`;

// ---- records ------------------------------------------------------------------------------------------

/** The records in a storage. `odd`: ones that could not be read, which are never touched. */
export function readRows(tables: readonly TableSpec[], kv: Kv): { rows: Map<string, AppRecord[]>; odd: number } {
  const rows = new Map(tables.map((t) => [t.name, [] as AppRecord[]]));
  const specs = new Map(tables.map((t) => [t.name, t]));
  let odd = 0;
  for (const key of Object.keys(kv)) {
    if (!key.startsWith(RECORD_PREFIX)) continue;
    const cut = key.indexOf(":", RECORD_PREFIX.length);
    const t = specs.get(key.slice(RECORD_PREFIX.length, cut));
    if (!t) continue;
    const r = tools.read(t, kv[key]);
    if (r && r.id === key.slice(cut + 1)) rows.get(t.name)?.push(r);
    else odd++;
  }
  for (const list of rows.values()) list.sort(tools.order);
  return { rows, odd };
}

/** The end of a long text that the app's list action cut short (records.ts `show`). */
const CUT = "…";
const cutShort = (v: unknown): v is string => typeof v === "string" && v.length === RECORD_LIMITS.preview + 1 && v.endsWith(CUT);
export const isCut = (t: TableSpec, r: AppRecord) => t.fields.some((f) => f.type === "long" && cutShort(r[f.name]));

/** The same value. A text that came cut short is the same as the whole of it. */
export function alike(a: unknown, b: unknown): boolean {
  if (a === b || (tools.blank(a) && tools.blank(b))) return true;
  if (typeof a === "string" && typeof b === "string") return (cutShort(a) && b.startsWith(a.slice(0, -1))) || (cutShort(b) && a.startsWith(b.slice(0, -1)));
  return JSON.stringify(a) === JSON.stringify(b);
}
const kept = (t: TableSpec) => t.fields.filter((f) => !f.works);
/** Two records say the same in every field. */
export const sameRecord = (t: TableSpec, a: AppRecord, b: AppRecord) => kept(t).every((f) => alike(a[f.name], b[f.name]));
/** The fields a change is about. */
export const changedFields = (t: TableSpec, m: Move) => (m.from && m.to ? kept(t).filter((f) => !alike(m.from?.[f.name], m.to?.[f.name])) : []);

type Now = (table: string, id: string) => AppRecord | undefined;

/** The moves as they can be made now. What was changed or deleted elsewhere since `from` was read is left as it is, and said. */
export function fitMoves(tables: readonly TableSpec[], moves: readonly Move[], now: Now): { moves: Move[]; left: Left[] } {
  const out: Move[] = [];
  const left: Left[] = [];
  for (const m of moves) {
    const t = tables.find((x) => x.name === m.table);
    const r = m.to ?? m.from;
    if (!t || !r) continue;
    const here = now(t.name, r.id);
    if (!m.from) {
      if (here) left.push({ name: nameOf(t, here), message: "is there already." });
      else out.push(m);
      continue;
    }
    if (!here) {
      if (m.to) left.push({ name: nameOf(t, m.from), message: "was deleted elsewhere in the meantime." });
      continue;
    }
    if (!m.to) {
      if (sameRecord(t, here, m.from)) out.push({ table: t.name, from: here, to: null });
      else left.push({ name: nameOf(t, here), message: "was changed elsewhere in the meantime, so it was not deleted." });
      continue;
    }
    const fields = changedFields(t, m);
    const clash = fields.filter((f) => !alike(here[f.name], m.from?.[f.name]) && !alike(here[f.name], m.to?.[f.name]));
    if (clash.length > 0) {
      left.push({ name: nameOf(t, here), message: `has another ${tools.or(clash.map((f) => tools.say(f))).replace(" or ", " and ")} now, set elsewhere in the meantime. That was kept.` });
      continue;
    }
    const mine = fields.filter((f) => !alike(here[f.name], m.to?.[f.name]));
    if (mine.length > 0) out.push({ table: t.name, from: here, to: { ...here, ...tools.along(t, Object.fromEntries(mine.map((f) => [f.name, m.to?.[f.name]])), here), updatedAt: Date.now() } });
  }
  return { moves: out, left };
}

/** What takes `done` back. A field that was changed again since stays, and so does a record that others now need. `kept`: how many. */
export function undoMoves(tables: readonly TableSpec[], done: readonly Move[], rows: Rows): { moves: Move[]; kept: number } {
  const byId = new Map(tables.map((t) => [t.name, new Map((rows.get(t.name) ?? []).map((r) => [r.id, r]))]));
  const back: Move[] = [];
  let stays = 0;
  for (const m of done) {
    const t = tables.find((x) => x.name === m.table);
    if (!t) { stays++; continue; }
    const here = byId.get(t.name)?.get((m.to ?? m.from)?.id ?? "");
    if (!m.to) {
      // It was deleted. Someone may have given what only one may have to another since.
      const taken = !here && m.from && t.fields.some((f) => f.unique && !tools.blank(m.from?.[f.name]) && (rows.get(t.name) ?? []).some((r) => tools.same(String(r[f.name] ?? ""), String(m.from?.[f.name]))));
      if (here || taken) stays++;
      else back.push({ table: t.name, from: null, to: m.from });
    } else if (!m.from) {
      if (here && sameRecord(t, here, m.to)) back.push({ table: t.name, from: here, to: null });
      else if (here) stays++;
    } else if (!here) stays++;
    else {
      const fields = changedFields(t, m);
      const mine = fields.filter((f) => alike(here[f.name], m.to?.[f.name]));
      if (mine.length > 0) back.push({ table: t.name, from: here, to: { ...here, ...tools.along(t, Object.fromEntries(mine.map((f) => [f.name, m.from?.[f.name]])), here), updatedAt: Date.now() } });
      if (mine.length < fields.length) stays++;
    }
  }
  // A record that was added and has since been linked to by others stays, or their link would lead nowhere.
  const going = new Set(back.flatMap((m) => (m.to ? [] : [`${m.table}:${m.from?.id}`])));
  const after = new Map(back.flatMap((m) => (m.to ? [[`${m.table}:${m.to.id}`, m.to] as const] : [])));
  const needed = new Set<string>();
  if (going.size > 0)
    for (const o of tables)
      for (const f of o.fields) {
        if (f.type !== "link") continue;
        for (const r of rows.get(o.name) ?? []) {
          if (going.has(`${o.name}:${r.id}`)) continue;
          const at = `${f.table}:${String((after.get(`${o.name}:${r.id}`) ?? r)[f.name] ?? "")}`;
          if (going.has(at)) needed.add(at);
        }
      }
  const moves = back.filter((m) => m.to || !needed.has(`${m.table}:${m.from?.id}`));
  return { moves, kept: stays + back.length - moves.length };
}

/** The most a preview takes: it holds everything in one page. */
const TRY_MAX = 4_500_000;

/** Makes the moves in a preview's storage. Everything else in it stays as it is. */
export function applyToKv(tables: readonly TableSpec[], kv: Kv, moves: readonly Move[], values: readonly ValueMove[] = []): { kv: Kv; done: Applied } {
  const specs = new Map(tables.map((t) => [t.name, t]));
  const now: Now = (table, id) => {
    const t = specs.get(table);
    const saved = kv[`${RECORD_PREFIX}${table}:${id}`];
    return t && saved !== undefined ? (tools.read(t, saved) ?? undefined) : undefined;
  };
  const fit = fitMoves(tables, moves, now);
  const next: Kv = { ...kv };
  for (const m of fit.moves) {
    const key = `${RECORD_PREFIX}${m.table}:${(m.to ?? m.from)?.id}`;
    if (m.to) next[key] = m.to;
    else delete next[key];
  }
  // The person has data of their own now, also when they delete the last of it: the app's examples do not come back over it.
  if (fit.moves.length > 0) next[SEEDED_KEY] = "1";
  const done = nothing();
  for (const v of values) {
    if (!alike(kv[v.key], v.from)) { done.left.push({ name: valueName(v.key), message: "was changed by the app in the meantime. That was kept." }); continue; }
    if (v.to === undefined) delete next[v.key];
    else next[v.key] = v.to;
    done.values.push(v);
  }
  const adds = fit.moves.filter((m) => !m.from);
  if (adds.length > 0) {
    const { rows } = readRows(tables, next);
    for (const t of tables) if ((rows.get(t.name)?.length ?? 0) > RECORD_LIMITS.rows) throw new Error(`An app can keep ${num(RECORD_LIMITS.rows)} ${t.many}. Remove some first.`);
    if (JSON.stringify(next).length > TRY_MAX) throw new Error("This is more than can be kept for trying the app here. Bring in fewer rows, or put them into the app in your Mini.");
  }
  done.moves = fit.moves;
  done.left.unshift(...fit.left);
  return { kv: next, done };
}

/** After records got other ids: the acts from before are about the new ones. */
export function withIds(acts: readonly Act[], tables: readonly TableSpec[], ids: ReadonlyMap<string, string>): Act[] {
  if (ids.size === 0) return [...acts];
  const links = new Map(tables.map((t) => [t.name, t.fields.filter((f) => f.type === "link")]));
  const one = (table: string, r: AppRecord | null): AppRecord | null => {
    if (!r) return r;
    const out: AppRecord = { ...r, id: ids.get(r.id) ?? r.id };
    for (const f of links.get(table) ?? []) if (typeof out[f.name] === "string") (out as Record<string, unknown>)[f.name] = ids.get(out[f.name] as string) ?? out[f.name];
    return out;
  };
  return acts.map((a) => ({ ...a, moves: a.moves.map((m) => ({ table: m.table, from: one(m.table, m.from), to: one(m.table, m.to) })) }));
}

/** The records of other tables that link to this one: "3 invoices". */
export function linkedTo(tables: readonly TableSpec[], t: TableSpec, id: string, rows: Rows): { table: TableSpec; field: TableField; records: AppRecord[] }[] {
  return tables.flatMap((o) => o.fields.flatMap((f) => {
    if (f.type !== "link" || f.table !== t.name) return [];
    const records = (rows.get(o.name) ?? []).filter((r) => r[f.name] === id);
    return records.length > 0 ? [{ table: o, field: f, records }] : [];
  }));
}

/** What a page's form gives, as a new record of `t` or as a change to `from`. Throws what is wrong, for the person. */
export function makeRecord(tables: readonly TableSpec[], t: TableSpec, given: Record<string, unknown>, from: AppRecord | null, rows: Rows): AppRecord {
  const maps = new Map<string, Map<string, AppRecord>>();
  const over = (name: string) => {
    let m = maps.get(name);
    if (!m) { m = new Map((rows.get(name) ?? []).map((r) => [r.id, r])); maps.set(name, m); }
    return tools.over(m);
  };
  const fields = tools.rules(t, tools.make([...tables], t, given, from, over, true), from);
  const now = Date.now();
  const last = rows.get(t.name)?.at(-1)?.createdAt ?? 0;
  return from ? { ...from, ...fields, updatedAt: now } : { ...fields, id: tools.id(), createdAt: Math.max(now, last < now + 60_000 ? last + 1 : now), updatedAt: now } as AppRecord;
}

// ---- what an app keeps outside its tables ------------------------------------------------------------

/** Marks that Mini and the app set for themselves. */
const MARKS = new Set([SEEDED_KEY, SAMPLES_KEY, NUMBERS_KEY]);
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
/** `raw`: words kept as they are, not as JSON. */
export interface PlainValue { key: string; name: string; value: Json; raw: boolean }

export const valueName = (key: string): string => {
  const said = key.replace(/^app[:._-]/i, "").replace(/[:._/-]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/\s+/g, " ").trim();
  return capital(said ? said.toLowerCase() : key);
};

function parsed(saved: unknown): { value: Json; raw: boolean } {
  if (typeof saved !== "string") return { value: (saved ?? null) as Json, raw: false };
  try { return { value: JSON.parse(saved) as Json, raw: false }; } catch { return { value: saved, raw: true }; }
}
export const readValues = (kv: Kv): PlainValue[] =>
  Object.keys(kv).filter((k) => !/^(tb|tb-once|tb-undo|team):/.test(k) && !MARKS.has(k)).sort().map((key) => ({ key, name: valueName(key), ...parsed(kv[key]) }));

/** One value in few words: "12 items", "Yes", "Weekly". */
export function valueWords(v: Json): string {
  if (v === null || v === "") return "Nothing";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return num(v);
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.length === 0 ? "Empty list" : v.every((x) => typeof x !== "object" || x === null) ? v.slice(0, 6).map(valueWords).join(", ") + (v.length > 6 ? ` and ${num(v.length - 6)} more` : "") : `${num(v.length)} ${v.length === 1 ? "item" : "items"}`;
  const n = Object.keys(v).length;
  return n === 0 ? "Empty" : `${num(n)} ${n === 1 ? "detail" : "details"}`;
}

export type Path = (string | number)[];
/** A single thing inside a value, which can be changed without its shape changing. */
export interface Leaf { path: Path; name: string; value: null | boolean | number | string }
export interface Group { name: string; leaves: Leaf[] }
const GROUPS = 200;

/** A value as groups of single things: an item of a list each, or one for all. */
export function groupsOf(v: Json): { groups: Group[]; more: number } {
  const leaves = (x: Json, path: Path, names: string[]): Leaf[] => {
    if (x === null || typeof x !== "object") return [{ path, name: names.join(", ") || "Value", value: x }];
    return Object.entries(x).flatMap(([k, y]) => leaves(y as Json, [...path, Array.isArray(x) ? Number(k) : k], [...names, Array.isArray(x) ? num(Number(k) + 1) : names.length ? valueName(k).toLowerCase() : valueName(k)]));
  };
  if (!Array.isArray(v) || v.every((x) => x === null || typeof x !== "object")) return { groups: [{ name: "", leaves: leaves(v, [], []).slice(0, 500) }], more: 0 };
  const called = (x: Json, i: number) => {
    const o = x && typeof x === "object" && !Array.isArray(x) ? x : {};
    const said = ["name", "title", "text", "label"].map((k) => o[k]).find((s) => typeof s === "string" && s.trim());
    return typeof said === "string" ? said.slice(0, 80) : `Item ${num(i + 1)}`;
  };
  return { groups: v.slice(0, GROUPS).map((x, i) => ({ name: called(x, i), leaves: leaves(x, [i], []) })), more: Math.max(0, v.length - GROUPS) };
}

/** `v` with one single thing changed to `to`, which must be of the kind that is there. Nothing around it changes. */
export function withLeaf(v: Json, path: Path, to: Leaf["value"]): Json {
  const [at, ...rest] = path;
  if (at === undefined) {
    if (v !== null && typeof v === "object") throw new Error("This holds several things. Change them one by one.");
    if (v !== null && typeof v !== typeof to) throw new Error(typeof v === "number" ? "This must be a number." : "This must stay the kind of value it is.");
    return to;
  }
  if (v === null || typeof v !== "object" || !Object.hasOwn(v, at)) throw new Error("This is not there any more.");
  if (Array.isArray(v)) return v.map((x, i) => (i === at ? withLeaf(x, rest, to) : x));
  return { ...v, [at]: withLeaf(v[at] as Json, rest, to) };
}

/** The value back as the app keeps it: as text in its storage. */
export const savedAs = (p: PlainValue, value: Json, was: unknown): unknown => (typeof was !== "string" ? value : p.raw && typeof value === "string" ? value : JSON.stringify(value));

/** Whether an app has something to see here: tables, or words it keeps itself. */
export const keepsData = (html: string, tables: number): boolean => tables > 0 || /\blocalStorage\b/.test(html);
