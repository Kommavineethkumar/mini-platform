// What an app made in Builder says of the records it shares, and what one of them holds (state/appRecords.ts reads and writes them;
// CONTRACT § 5, "Records of the team's own apps"). An app's declaration and every entry of its rooms were written by somebody else:
// what is not in the expected shape is left out. Pure.
import { APP_RECORDS, appValue, appWords, isAppId, isFieldName, isRecordId, type AppField, type AppFieldType, type AppFieldValue, type AppRecordKind, type AppRecord } from "@mini/types/appRecords";
import { optionsNow, readSays, type Says, withWas } from "@mini/types/recordSays";
import { timesHere } from "@mini/types/recordTimes";
import type { CoreEntry } from "./coreRooms";

/** An action as the app's manifest has it. */
interface Said { id?: unknown; input?: unknown; output?: unknown }
/** A kind of record an app can share, and the key of its rooms where the app says it (an older build does not). */
export interface Declared { kind: AppRecordKind; key?: string; moved?: Earlier; /** What fits its fields, and what its options were called before. */ says?: Says }
/** The names that fields had before, the last one first: what people put in then is still kept under those. */
export type Earlier = Readonly<Record<string, readonly string[]>>;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const TYPES: ReadonlySet<string> = new Set<AppFieldType>(["text", "long", "number", "date", "datetime", "yesno", "choice"]);
const KEY = /^[a-z0-9]{2,16}$/, IN_USE = /\/([a-z0-9]{2,16})\.t-$/, REMEMBERED = /^team\/v1\/([a-z0-9]{2,16})\//;
export const roomKey = (v: unknown): string | undefined => (typeof v === "string" && KEY.test(v) ? v : undefined);
const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
/** "takenBy" is "taken by". */
const split = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_+/g, " ").toLowerCase().trim();
const props = (schema: unknown): Record<string, unknown> => (isObj(schema) && isObj(schema.properties) ? schema.properties : {});

/** The kinds of record an app declares with a way to change them for everyone (apps/builder/src/core/app/records.ts). */
export function declaredKinds(app: string, name: string, actions: unknown): Declared[] {
  if (!isAppId(app) || !Array.isArray(actions)) return [];
  const all = new Map((actions as Said[]).flatMap((a) => (isObj(a) && typeof a.id === "string" ? [[a.id, a as Said] as const] : [])));
  return [...all].flatMap(([id, list]): Declared[] => {
    const stem = /^(.+)\.list\.v1$/.exec(id)?.[1], shared = stem && all.get(`${stem}.change-shared.v1`), said = isObj(list.output) ? list.output["x-record"] : undefined;
    if (!stem || !shared || !isObj(said) || !isObj(said.fields) || !isFieldName(said.table) || !isFieldName(said.title)) return [];
    const takes = props(shared.input), add = all.get(`${stem}.add.v1`)?.input, needed = isObj(add) && Array.isArray(add.required) ? add.required : [];
    const moved = Object.fromEntries(Object.entries(isObj(said.moved) ? said.moved : {}).slice(0, APP_RECORDS.fields).filter(([f]) => isFieldName(f)).map(([f, olds]) => [f, Array.isArray(olds) ? olds.filter(isFieldName).slice(0, 8) : []]));
    const fields = Object.entries(said.fields).slice(0, APP_RECORDS.fields).flatMap(([field, type]): AppField[] => {
      if (!isFieldName(field) || typeof type !== "string") return [];
      const elsewhere = Array.isArray(said.elsewhere) && said.elsewhere.includes(field);
      const takesIt = isObj(takes[field]) ? takes[field] : undefined, about = typeof takesIt?.description === "string" ? takesIt.description : "";
      const options = type === "choice" && Array.isArray(takesIt?.enum) ? takesIt.enum.filter((o): o is string => typeof o === "string" && !!o.trim()).slice(0, APP_RECORDS.options) : [];
      return [{
        name: field, words: lower(appWords(/^[^:(]*/.exec(about)?.[0])) || split(field), type: TYPES.has(type) && moved[field]?.length !== 0 ? (type as AppFieldType) : "other", ...(options.length ? { options } : {}),
        ...(needed.includes(field) ? { required: true } : {}),
        // Worked out by the app, a value no two records may share, or a record of another app: only the app itself can tell what may stand there.
        ...(!takesIt || elsewhere || moved[field]?.length === 0 || about.includes("(no two may have the same)") ? { fixed: true } : {}),
      }];
    });
    const appName = appWords(name), one = lower(appWords(said.one)), many = lower(appWords(said.many)), key = roomKey(isObj(shared.output) ? shared.output["x-shared"] : undefined);
    if (!appName || !one || !many || !fields.some((f) => f.name === said.title)) return [];
    const says = readSays(said.says, fields);
    return [{ kind: { app, appName, table: said.table, one, many, title: said.title, fields: withWas(fields, says) }, ...(key ? { key } : {}), ...(Object.keys(moved).length ? { moved } : {}), ...(says ? { says } : {}) }];
  });
}

/** The key in what the app's page remembers on this device (sdk/js/src/teamRecords.ts): where its shared records are, else the last place it knew. */
export function rememberedKey(inUse: unknown, keys: readonly string[]): string | undefined {
  const at = isObj(inUse) && typeof inUse.at === "string" ? IN_USE.exec(inUse.at)?.[1] : undefined;
  return at ?? keys.flatMap((k) => REMEMBERED.exec(k)?.[1] ?? [])[0];
}

/** Whether the records are shared, and who uses them: by name, and each of them also when they are not in the workspace any more. */
export function readSharing(entries: readonly CoreEntry[]): { on: boolean; people: string[]; who: { id: string; name: string }[] } {
  let on = false;
  const people = new Map<string, string>(), who: { id: string; name: string }[] = [];
  for (const e of entries) {
    if (!isObj(e.value)) continue;
    if (e.id === "sharing") on = e.value.on === true;
    else if (e.id.startsWith("p-")) { const name = appWords(e.value.name, 80); if (name) { people.set(name.toLowerCase(), name); who.push({ id: e.id.slice(2), name }); } }
  }
  return { on, people: [...people.values()], who };
}

// A field with another name than before. The app reads what was put in under the old one until something later is put in under the new
// one, and a version from before the change keeps writing the old one (apps/builder/src/core/app/records.ts `recordTools`, `found` and
// `along`): `~~new` holds what the old name said when the new one was written. The same rules, for values of the same kind.
const mark = (name: string): string => `~~${name}`;
const sign = (v: unknown): string => {
  const s = JSON.stringify(v ?? null);
  if (s.length <= 40) return s;
  let sum = 7;
  for (let i = 0; i < s.length; i++) sum = (Math.imul(sum, 31) + s.charCodeAt(i)) | 0;
  return `${s.length}:${sum}`;
};

/** The entry with every field and every option under the name it has now. */
export function settled(e: CoreEntry, { kind, moved, says }: { kind: { fields: readonly { name: string; options?: readonly string[] }[] }; moved?: Earlier; says?: Says }): CoreEntry {
  if (!isObj(e.value)) return e;
  // Its times on this person's clock (sdk/types/recordTimes.ts).
  const kept = timesHere(e.value), value = { ...kept };
  if (!moved) { const now = optionsNow(says, kept); return now === e.value ? e : { ...e, value: now }; }
  /** What a new record starts with: nobody put that in. */
  const start = (v: unknown, name: string) => v === undefined || v === null || v === false || (typeof v === "string" && (!v.trim() || v === kind.fields.find((f) => f.name === name)?.options?.[0]));
  const found = (name: string, [old, ...older]: readonly string[]): unknown => {
    const own = kept[name], was = old === undefined ? undefined : found(old, older);
    if (was === undefined || (own !== undefined && kept[mark(name)] === sign(was))) return own;
    return start(own, name) || kept[mark(name)] !== undefined ? was : own;
  };
  for (const [name, olds] of Object.entries(moved)) { const v = found(name, olds); if (v !== undefined) value[name] = v; }
  return { ...e, value: optionsNow(says, value) };
}
/** What goes with `fields` under the names they had before, so a version of the app from then shows the same. */
export function alongside(fields: Readonly<Record<string, unknown>>, moved: Earlier | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, v] of Object.entries(fields)) {
    let here = name;
    for (const old of moved?.[name] ?? []) { out[old] = v; out[mark(here)] = sign(v); here = old; }
  }
  return out;
}

/** A record as it travels: the fields a list can show. Null for the app's own examples, and for what is no record. */
export function toRecord(kind: AppRecordKind, e: CoreEntry): AppRecord | null {
  if (!isObj(e.value) || e.value.demo === true || !isRecordId(e.id)) return null;
  const fields: Record<string, AppFieldValue> = {};
  for (const f of kind.fields) {
    if (f.type === "other") continue;
    // A record of another app is kept with its name, and is read by it.
    const kept = e.value[f.name], v = f.fixed && f.type === "text" && isObj(kept) ? (kept.name ?? "") : kept, value = appValue(v);
    if (value !== undefined) fields[f.name] = value;
    // A field added after the record was made: the app shows its first choice.
    else if (f.type === "choice" && v === undefined && f.options?.[0]) fields[f.name] = f.options[0];
  }
  return { id: e.id, fields };
}

/** The last day of a month is not the same in all of them: 2026-02-31 is no day. */
const isDay = (s: string): boolean => { const d = new Date(`${s}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };
const an = (word: string): string => (/^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`);

/** A change as the app itself would keep it, or a sentence on why it can't be. */
export function checkedFields(kind: AppRecordKind, fields: Readonly<Record<string, AppFieldValue>>): { ok: true; fields: Record<string, unknown> } | { ok: false; says: string } {
  const out: Record<string, unknown> = {}, no = (says: string) => ({ ok: false as const, says });
  for (const [name, v] of Object.entries(fields)) {
    const f = kind.fields.find((x) => x.name === name);
    if (!f) return no(`${kind.appName} does not keep that any more. Open the ${kind.one} there.`);
    if (f.fixed || f.type === "other") return no(`Change the ${f.words} in ${kind.appName}.`);
    const line = typeof v === "string" ? v.trim() : v;
    if (line === "") {
      if (f.required || f.type === "yesno" || f.type === "choice") return no(`${/^[aeiou]/i.test(kind.one) ? "An" : "A"} ${kind.one} needs ${an(f.words)}.`);
      out[name] = f.type === "text" || f.type === "long" ? "" : null;
      continue;
    }
    const fits = f.type === "yesno" ? typeof line === "boolean" : f.type === "number" ? typeof line === "number"
      : typeof line === "string" && (f.type === "choice" ? !!f.options?.includes(line) : f.type === "date" ? isDay(line) : f.type === "datetime" ? isDay(line.slice(0, 10)) && /^T([01]\d|2[0-3]):[0-5]\d$/.test(line.slice(10)) : true);
    if (!fits) return no(`${kind.appName} can't keep that as the ${f.words}.`);
    out[name] = line;
  }
  return { ok: true, fields: out };
}
/** The same value, however an empty one is written. */
export const sameValue = (a: unknown, b: unknown): boolean => (a ?? "") === (b ?? "");
/** Which of the fields to change is not what the person saw. */
export const movedOn = (kind: AppRecordKind, value: CoreEntry, expect: Readonly<Record<string, AppFieldValue>> | undefined): AppField | undefined => {
  const now = expect && toRecord(kind, value)?.fields;
  return now ? kind.fields.find((f) => expect[f.name] !== undefined && !sameValue(now[f.name], expect[f.name])) : undefined;
};
