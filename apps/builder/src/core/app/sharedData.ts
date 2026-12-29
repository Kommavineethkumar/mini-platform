// Live shared data for generated HTML apps (`shared.data` / `sharedData`, CONTRACT § 3.21, developer/shared-data.md).
//
// Two sides, both optional and switched on only when the page uses them:
//   1. Offering data (`manifest.sharedData` + worker `"shared.data.host.v1"`):
//      - Every table in `data-mini-tables` is offered by itself, with the fields that name and describe a record: not long texts, files
//        or how to reach a person. `"shareData": { id?, title?, description?, fields?, kind? }` says it otherwise, `false` keeps it out.
//      - Each such set says what kind of record its rows are (recordKinds.ts), so an app made by somebody else can find it (sharedRecords.ts).
//      - Or declare `<script type="application/json" data-mini-shared>[{ id, title, description, from, fields }]</script>`.
//      Declaring sets shares nothing until the person approves each reading app in Mini.
//   2. Consuming live data (`capability: "shared.data"` + `mini.shared`):
//      - `await mini.shared.list()` lists sets offered by apps on this Mini.
//      - `await mini.shared.read(app, set)` reads rows once (Mini asks the person the first time).
//      - `const stop = mini.shared.watch(app, set, onRows, onProblem?)` streams live updates as the offering app changes
//        its data, renewing the lease while visible and tearing down cleanly when stopped.
//
// Pure: no DOM at module level, no Preact. `sharedDataHost` and `bootSharedData` are serialised with `toString()`, so
// neither may reference anything outside its own body.
import type { RepairProblem } from "./prompt";
import { timesHere } from "@mini/types/recordTimes";
import { JOINED_FROM } from "./joined";
import { attrsOf } from "./look";
import { kindOf, tableKind } from "./recordKinds";
import { plainSource, RECORD_LIMITS, RECORD_PREFIX, recordTools, type TableField, type TableSpec } from "./records";

export const SHARED_ATTR = "data-mini-shared";
/** `mini.shared` as a call or feature check, never `somemini.shared` or `x.mini.shared`. */
export const SHARED_USE = /(?<![\w$.])mini\s*\.\s*shared(?![\w$])/;
export const SHARED_REASON = "Read live data shared by your other Mini apps. Mini asks you for each one.";

export const SHARED_LIMITS = {
  sets: 12,
  fields: 24,
  namesMax: 300,
  titleMax: 60,
  descMax: 200,
  rowsMax: 500,
  textMax: 500,
  maxWatch: 6,
} as const;

export type SharedFieldKind = "text" | "number" | "date" | "time" | "flag";
const FIELD_KINDS = new Set<SharedFieldKind>(["text", "number", "date", "time", "flag"]);
const SET_ID_RE = /^[a-z][a-zA-Z0-9-]{0,39}$/;
const APP_ID_RE = /^[a-z0-9.-]{3,100}$/;
const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const TYPE_RE = /(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const JS_TYPES = new Set(["", "text/javascript", "application/javascript", "module", "text/ecmascript", "application/ecmascript"]);

export interface SharedFieldSpec {
  id: string;
  name: string;
  kind: SharedFieldKind;
  /** Original property key in the record/localStorage item when it differs from `id` (stripped from manifest). */
  source?: string;
  /** The value is the id of a record of this app's own table: the reader gets that record's name. */
  names?: { table: string; title: string };
  /** A choice's earlier words and what they are now. */
  was?: Record<string, string>;
}

export interface SharedRecordSpec {
  kind: string;
  one: string;
  /** The field of the set that names a record. */
  name: string;
  table: string;
}

export interface SharedSetSpec {
  id: string;
  title: string;
  description: string;
  fields: SharedFieldSpec[];
  from: { kind: "table"; table: string } | { kind: "ls"; key: string };
  record?: SharedRecordSpec;
}

/** A set offered by another installed app on this Mini (from `shared.data/list` or manifest `sharedData`). */
export interface ListedSharedSet {
  app: string;
  appName: string;
  set: string;
  title: string;
  description: string;
  fields: { id: string; name: string; kind: SharedFieldKind }[];
  record?: { kind: string; one: string; name: string; table?: string } | null;
  allowed?: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const clean = (v: unknown, max: number): string =>
  typeof v === "string"
    ? v
        // biome-ignore lint/suspicious/noControlCharactersInRegex: strips control characters from shared text metadata
        .replace(/[\u0000-\u001f\u007f<>]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";

const toContractId = (raw: string): string => {
  const s = raw
    .trim()
    .replace(/_/g, "-")
    .replace(/[^a-zA-Z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (!s) return "";
  const first = s[0]!.toLowerCase();
  const body = `${first}${s.slice(1)}`;
  return /^[a-z]/.test(body) ? body : `f-${body}`.slice(0, 40);
};

const humanLabel = (name: string): string => {
  const words = name
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])(?![A-Z])/g, (_all, before: string, next: string) => `${before} ${next.toLowerCase()}`)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
};

const tableFieldKind = (field: TableField): SharedFieldKind | null => {
  if (field.type === "file") return null;
  if (field.type === "number") return "number";
  if (field.type === "date") return "date";
  if (field.type === "datetime") return "time";
  if (field.type === "yesno") return "flag";
  return "text";
};

export function runnableScripts(html: string): string {
  const out: string[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = m[1] ?? "";
    if (/(?:^|\s)src(?:\s*=|\s|$)/i.test(attrs)) continue;
    const t = TYPE_RE.exec(attrs);
    const mime = (t?.[1] ?? t?.[2] ?? t?.[3] ?? "").trim().toLowerCase();
    if (JS_TYPES.has(mime)) out.push(m[2] ?? "");
  }
  return out.join("\n");
}

export function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/[^\n]*/g, "$1 ");
}

/** Fields that say how to reach or pay a person, or what only they should tell. Offered only when the app names them itself. */
const PERSONAL = /(?:^|[^a-z])(?:e-?mail|phone|mobile|tel|whatsapp|address|birth(?:day|date)?|dob|salary|wage|pay|iban|bank|account|card|passport|ssn|tax|password|passcode|pin|secret|token|health|medical|diagnosis|allerg(?:y|ies)|private)(?![a-z])/i;
/** The same for a field that is called this and nothing more: "Contact next" is a date, "Contact" is somebody's number. */
const PERSONAL_NAME = /^\s*(?:contacts?(?: details| info| number)?|food|diet|dietary needs|medicines?|medication|symptoms?)\s*$/i;
const isPersonal = (name: string): boolean => PERSONAL.test(name) || PERSONAL_NAME.test(name);
const describesIt = (f: TableField): boolean => f.type !== "long" && f.type !== "email" && !isPersonal(humanLabel(f.name)) && !isPersonal(f.label ?? "")
  // Under another name it still holds what people put in before.
  && !(f.moved ?? []).some((o) => o.type === "email" || isPersonal(humanLabel(o.name)));

/** What the rows of a set from `table` are, when the set has the field that names one. */
function recordOf(table: TableSpec, fields: readonly SharedFieldSpec[], said?: string): SharedRecordSpec | undefined {
  const name = fields.find((f) => (f.source ?? f.id) === table.title);
  const kind = said ? kindOf(said) : tableKind(table);
  return name && kind ? { kind, one: clean(table.one, SHARED_LIMITS.titleMax) || kind, name: name.id, table: table.name } : undefined;
}

/** What the worker has to know of a table's field to give its value in words. */
const saysMore = (f: TableField, tables: readonly TableSpec[]): Pick<SharedFieldSpec, "names" | "was"> => {
  const to = f.type === "link" ? tables.find((t) => t.name === f.table) : undefined;
  return { ...(to ? { names: { table: to.name, title: to.title } } : {}), ...(f.was ? { was: f.was } : {}) };
};

/** What a set holds, for the question Mini asks about it: "The name, city and stage of each customer." */
function whatIsIn(fields: readonly SharedFieldSpec[], table: TableSpec): string {
  const said = fields.slice(0, 4).map((f) => lowerFirst(f.name));
  const last = fields.length > 4 ? "more" : (said.pop() ?? "");
  return `The ${said.length ? `${said.join(", ")} and ` : ""}${last} of each ${table.one || "record"}.`.slice(0, SHARED_LIMITS.descMax);
}
/** "Due date" in the middle of a sentence; a name in capitals stays as it is. */
const lowerFirst = (s: string) => (/^[A-Z][^A-Z]*$/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** A table as a contract-valid `SharedSetSpec`: as its `shareData` says, or by itself. Trims field names within `NAMES_MAX`. */
function setFromTable(table: TableSpec, tables: readonly TableSpec[]): SharedSetSpec | null {
  const opt = table.shareData;
  if (opt === false) return null;
  const cfg = isObject(opt) ? opt : {};
  const id = toContractId(typeof cfg.id === "string" && cfg.id.trim() ? cfg.id : table.name);
  if (!SET_ID_RE.test(id)) return null;
  const title = clean(cfg.title, SHARED_LIMITS.titleMax) || humanLabel(table.many || table.name).slice(0, SHARED_LIMITS.titleMax);
  const description = clean(cfg.description, SHARED_LIMITS.descMax);
  const wanted = Array.isArray(cfg.fields) ? cfg.fields.filter((f): f is string => typeof f === "string") : null;
  const asked = wanted && wanted.length > 0 ? table.fields.filter((f) => wanted.includes(f.name)) : opt ? table.fields : table.fields.filter((f) => f.name === table.title || describesIt(f));
  // The name of a record comes first, so that it is never the one the limits leave out. What is worked out is kept nowhere to be read.
  const pool = asked.filter((f) => !f.works).sort((a, b) => Number(b.name === table.title) - Number(a.name === table.title));
  const fields: SharedFieldSpec[] = [];
  const seen = new Set<string>();
  let totalNameLen = 0;
  for (const f of pool) {
    if (fields.length >= SHARED_LIMITS.fields) break;
    const kind = tableFieldKind(f);
    if (!kind) continue;
    const fid = toContractId(f.name);
    if (!SET_ID_RE.test(fid) || seen.has(fid)) continue;
    const name = clean(f.label || humanLabel(f.name), SHARED_LIMITS.titleMax) || fid;
    if (totalNameLen + name.length + 2 > SHARED_LIMITS.namesMax) break;
    totalNameLen += name.length + 2;
    seen.add(fid);
    fields.push({ id: fid, name, kind, ...(fid !== f.name ? { source: f.name } : {}), ...saysMore(f, tables) });
  }
  if (!fields.length) return null;
  const record = recordOf(table, fields, cfg.kind);
  return { id, title, description: description || whatIsIn(fields, table), fields, from: { kind: "table", table: table.name }, ...(record ? { record } : {}) };
}

/** Reads every offered shared data set: tables that say how (`shareData`), then any `<script type="application/json" data-mini-shared>` block,
 * then every other table, as far as there is room: nobody asked for those, so nothing about them is a problem. */
export function readOfferedSharedData(html: string, tables: readonly TableSpec[]): { sets: SharedSetSpec[]; problems: string[] } {
  const sets: SharedSetSpec[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  const tableIn = (name: string) => tables.find((t) => t.name === name);

  for (const table of tables) {
    if (!table.shareData) continue;
    const spec = setFromTable(table, tables);
    if (!spec) {
      problems.push(`Table "${table.name}" has shareData enabled, but has no shareable scalar fields.`);
      continue;
    }
    if (seen.has(spec.id)) {
      problems.push(`Shared data set id "${spec.id}" is declared twice.`);
      continue;
    }
    if (sets.length >= SHARED_LIMITS.sets) {
      problems.push(`An app can offer at most ${SHARED_LIMITS.sets} shared data sets.`);
      break;
    }
    seen.add(spec.id);
    sets.push(spec);
  }

  let blockCount = 0;
  for (const m of html.matchAll(SCRIPT_RE)) {
    if (!attrsOf(m[1] ?? "").has(SHARED_ATTR)) continue;
    blockCount += 1;
    if (blockCount > 1) {
      problems.push(`There are multiple ${SHARED_ATTR} blocks. Keep all shared data sets in one block.`);
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(m[2] ?? "");
    } catch (err) {
      problems.push(`The ${SHARED_ATTR} block is not valid JSON (${err instanceof Error ? err.message : String(err)}).`);
      continue;
    }
    const list: unknown[] = Array.isArray(raw)
      ? raw
      : isObject(raw)
        ? Object.entries(raw).map(([id, def]) => (isObject(def) ? { id, ...def } : def))
        : [];
    if (!list.length) {
      problems.push(`The ${SHARED_ATTR} block must be a non-empty JSON array of shared data sets.`);
      continue;
    }
    for (const item of list) {
      if (sets.length >= SHARED_LIMITS.sets) {
        problems.push(`An app can offer at most ${SHARED_LIMITS.sets} shared data sets.`);
        break;
      }
      if (!isObject(item)) {
        problems.push(`Each entry in ${SHARED_ATTR} must be an object with id, title, description, from and fields.`);
        continue;
      }
      const id = typeof item.id === "string" ? item.id.trim() : "";
      if (!SET_ID_RE.test(id)) {
        problems.push(`Shared data id "${clean(id, 40)}" must start with a lowercase letter and use only letters, digits or dashes.`);
        continue;
      }
      if (seen.has(id)) {
        problems.push(`Shared data set "${id}" is declared twice.`);
        continue;
      }
      const title = clean(item.title, SHARED_LIMITS.titleMax);
      const description = clean(item.description, SHARED_LIMITS.descMax);
      if (!title || !description) {
        problems.push(`Shared data set "${id}" needs a short title (<= ${SHARED_LIMITS.titleMax} chars) and description (<= ${SHARED_LIMITS.descMax} chars).`);
        continue;
      }
      const rawFrom = typeof item.from === "string" ? item.from.trim() : "";
      let from: SharedSetSpec["from"] | null = null;
      if (rawFrom.startsWith("ls:") && rawFrom.length > 3) {
        from = { kind: "ls", key: rawFrom.slice(3) };
      } else if (rawFrom && tables.some((t) => t.name === rawFrom.toLowerCase())) {
        from = { kind: "table", table: rawFrom.toLowerCase() };
      } else {
        problems.push(`Shared data set "${id}" needs "from" set to a table name from data-mini-tables or "ls:<localStorageKey>".`);
        continue;
      }
      const rawFields = Array.isArray(item.fields) ? item.fields : [];
      if (!rawFields.length || rawFields.length > SHARED_LIMITS.fields) {
        problems.push(`Shared data set "${id}" needs 1 to ${SHARED_LIMITS.fields} fields.`);
        continue;
      }
      const fields: SharedFieldSpec[] = [];
      const seenFields = new Set<string>();
      let namesLen = 0;
      let badField = false;
      for (const rf of rawFields) {
        if (!isObject(rf)) {
          badField = true;
          problems.push(`Every field in shared data set "${id}" must be { id, name, kind }.`);
          break;
        }
        const fid = typeof rf.id === "string" ? rf.id.trim() : "";
        const fname = clean(rf.name, SHARED_LIMITS.titleMax);
        const fkind = typeof rf.kind === "string" ? (rf.kind.trim() as SharedFieldKind) : ("text" as SharedFieldKind);
        if (!SET_ID_RE.test(fid) || seenFields.has(fid) || !fname || !FIELD_KINDS.has(fkind)) {
          badField = true;
          problems.push(`Shared data set "${id}" has an invalid field "${clean(fid, 40)}". Use kind text, number, date, time or flag.`);
          break;
        }
        namesLen += fname.length + 2;
        seenFields.add(fid);
        const source = typeof rf.source === "string" && rf.source.trim() ? rf.source.trim() : undefined;
        const field = from.kind === "table" ? tableIn(from.table)?.fields.find((f) => f.name === (source ?? fid)) : undefined;
        fields.push({ id: fid, name: fname, kind: fkind, ...(source && source !== fid ? { source } : {}), ...(field ? saysMore(field, tables) : {}) });
      }
      if (badField) continue;
      if (namesLen > SHARED_LIMITS.namesMax) {
        problems.push(`Shared data set "${id}" has field names that are too long together (max ${SHARED_LIMITS.namesMax} characters combined).`);
        continue;
      }
      seen.add(id);
      const table = from.kind === "table" ? tableIn(from.table) : undefined;
      const record = table ? recordOf(table, fields, typeof item.record === "string" ? item.record : undefined) : undefined;
      sets.push({ id, title, description, fields, from, ...(record ? { record } : {}) });
    }
  }

  for (const table of tables) {
    if (table.shareData !== undefined || sets.length >= SHARED_LIMITS.sets) continue;
    if (sets.some((s) => s.from.kind === "table" && s.from.table === table.name)) continue;
    const spec = setFromTable(table, tables);
    if (spec && !seen.has(spec.id)) {
      seen.add(spec.id);
      sets.push(spec);
    }
  }

  return { sets, problems };
}

/**
 * Whether the person's other apps can use a table, and what they get of it, for its switch (ui/FieldsPanel.tsx). Null when there is
 * nothing to switch: it has only personal fields and long texts, or the app offers it in a block of its own (`data-mini-shared`).
 */
export function tableOffer(html: string, tables: readonly TableSpec[], name: string): { on: boolean; says: string } | null {
  const fromIt = (shareData?: TableSpec["shareData"]) => readOfferedSharedData(html, tables.map((t) => (t.name === name ? { ...t, shareData } : t))).sets.find((s) => s.from.kind === "table" && s.from.table === name);
  if (fromIt(false)) return null;
  const now = tables.find((t) => t.name === name)?.shareData;
  const set = fromIt(now === false ? undefined : now);
  return set ? { on: now !== false, says: set.description } : null;
}

/** Contract-valid `manifest.sharedData` entries for an HTML app, or empty when it offers none. */
export function sharedDataManifest(tables: readonly TableSpec[], html: string): Record<string, unknown>[] {
  return readOfferedSharedData(html, tables).sets.map((s) => ({
    id: s.id,
    title: s.title,
    description: s.description,
    fields: s.fields.map(({ id, name, kind }) => ({ id, name, kind })),
    ...(s.record ? { record: s.record } : {}),
  }));
}

interface SharedWorkerCfg {
  ls: string;
  rec: string;
  joined: string;
  teamKey?: string;
  rowsMax: number;
  textMax: number;
  sets: SharedSetSpec[];
}

/** Self-contained QuickJS worker snippet implementing `"shared.data.host.v1"`, or null when the app offers no sets. */
export function sharedDataWorkerSource(tables: readonly TableSpec[], html: string, lsPrefix = "ls:", teamKey?: string): string | null {
  const sets = readOfferedSharedData(html, tables).sets;
  if (!sets.length) return null;
  const cfg: SharedWorkerCfg = {
    ls: lsPrefix,
    rec: RECORD_PREFIX,
    joined: JOINED_FROM,
    ...(teamKey ? { teamKey } : {}),
    rowsMax: SHARED_LIMITS.rowsMax,
    textMax: SHARED_LIMITS.textMax,
    sets,
  };
  const data = JSON.stringify(cfg).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  // A field with another name than before is read by the same rules as in the app (records.ts, "A field that changed").
  const from = tables.filter((t) => t.fields.some((f) => f.moved) && sets.some((s) => s.from.kind === "table" && (s.from.table === t.name || s.fields.some((f) => f.names?.table === t.name))));
  const read = from.length ? `{tables:${JSON.stringify(from).replace(/</g, "\\u003c")},tools:(${recordTools.toString()})(${JSON.stringify(RECORD_LIMITS)},null,null,${plainSource(from)})}` : "undefined";
  return `(${sharedDataHost.toString()})(${data},${read},(${timesHere.toString()}))`;
}

/** Serialised into worker.js — must not reference anything outside its own body. */
function sharedDataHost(cfg: SharedWorkerCfg, moved?: { tables: TableSpec[]; tools: Pick<ReturnType<typeof recordTools>, "read"> }, here: (value: Record<string, unknown>) => Record<string, unknown> = timesHere) {
  const coerce = (val: unknown, kind: string): string | number | boolean | null => {
    if (val === null || val === undefined) return null;
    if (kind === "text") {
      // A record of another app (`{ ref, name }`) goes by its name.
      const s = Array.isArray(val) ? val.map((x) => String(x ?? "").trim()).filter(Boolean).join(", ") : typeof val === "object" ? String((val as { name?: unknown }).name ?? "") : String(val);
      // biome-ignore lint/suspicious/noControlCharactersInRegex: strips control characters from shared row values
      const out = s.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, cfg.textMax);
      return out || null;
    }
    if (kind === "number") {
      const n = typeof val === "number" ? val : typeof val === "string" && val.trim() !== "" ? Number(val) : NaN;
      return Number.isFinite(n) ? n : null;
    }
    if (kind === "date") {
      const s = typeof val === "string" ? val.trim() : "";
      const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
      return m ? m[1]! : null;
    }
    if (kind === "time") {
      if (typeof val === "number" && Number.isFinite(val)) return Math.round(val);
      if (typeof val === "string" && val.trim()) {
        const ms = Date.parse(val.trim());
        return Number.isFinite(ms) ? ms : null;
      }
      return null;
    }
    if (kind === "flag") {
      if (typeof val === "boolean") return val;
      if (val === "true" || val === 1) return true;
      if (val === "false" || val === 0) return false;
      return null;
    }
    return null;
  };
  return {
    "shared.data.host.v1": async (
      input: unknown,
      ctx: {
        cap(c: string, op: string, args?: Record<string, unknown>): Promise<unknown>;
        context?: { account?: string; workspace?: string; project?: string };
      },
    ) => {
      const setId = input && typeof input === "object" ? String((input as { set?: unknown }).set ?? "") : "";
      const spec = cfg.sets.find((s) => s.id === setId);
      if (!spec) throw Object.assign(new Error("This app has no such data."), { code: "not_found" });
      const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
      const kept = async (key: string): Promise<unknown> => ((await ctx.cap("storage.kv", "get", { key })) as { value?: unknown } | null)?.value;
      const under = async (prefix: string, max: number): Promise<[string, unknown][]> => {
        const listed = (await ctx.cap("storage.kv", "list", { prefix })) as { keys?: unknown } | null;
        const keys = Array.isArray(listed?.keys) ? listed.keys.filter((k): k is string => typeof k === "string").slice(0, max) : [];
        const out: [string, unknown][] = [];
        for (let i = 0; i < keys.length; i += 500) {
          const got = (await ctx.cap("storage.kv", "getMany", { keys: keys.slice(i, i + 500) })) as { values?: Record<string, unknown> } | null;
          for (const [key, val] of Object.entries(got?.values ?? {})) out.push([key.slice(prefix.length), val]);
        }
        return out;
      };
      /** A room of the app. "away": the Portal can't be reached. "no": it lets this person see none of it. */
      const room = async (name: string): Promise<Record<string, unknown>[] | "away" | "no"> => {
        try {
          const got = await ctx.cap("collab.room", "read", { room: name, scope: "workspace" });
          return isObj(got) && got.live === true && Array.isArray(got.entries) ? got.entries.filter(isObj).filter((e) => e.tomb !== true) : "no";
        } catch (e) {
          const code = isObj(e) || e instanceof Error ? String((e as { code?: unknown }).code ?? "") : "";
          const detail = (e as { detail?: { code?: unknown } } | null)?.detail;
          // An explicit role-scoped read refusal is not a choice to use private records, nor an empty table.
          if (code === "request_denied" || (code === "forbidden" && detail?.code === "collab_forbidden")) throw e;
          return code === "forbidden" || code === "not_found" ? "no" : "away";
        }
      };
      /**
       * Where the shared copy is on this device, when shared records are what this person sees in the app itself: they joined, and
       * nobody stopped sharing since. Null: their own records. The app keeps both marks (sdk/js/src/teamRecords.ts), but it may
       * have been closed when somebody stopped, so the Portal is asked too.
       */
      const sharedAt = async (): Promise<string | null> => {
        if (!cfg.teamKey || !ctx.context?.account) return null;
        const mark = await kept("team/v1/in-use");
        const at = isObj(mark) && typeof mark.at === "string" ? mark.at : "";
        const start = "collab/v1/t/", end = `/${cfg.teamKey}.t-`;
        if (!at.startsWith(start) || !at.endsWith(end)) return null;
        const said = await room(`${cfg.teamKey}.sharing`);
        if (said === "away") return at;
        const now = said === "no" ? null : said.find((e) => e.id === "sharing")?.value;
        if (!isObj(now) || now.on !== true) return null;
        const known = await kept(`team/v1/${cfg.teamKey}/${at.slice(start.length, -end.length)}`);
        const choice = isObj(known) && isObj(known.choice) ? known.choice : null;
        return choice?.using === "team" && choice.round === now.at ? at : null;
      };
      let where: Promise<string | null> | undefined;
      const recordsOf = async (table: string, max: number): Promise<Record<string, unknown>[]> => {
        where ??= sharedAt();
        const at = await where;
        if (at) {
          const current = async (offline = false) => {
            const mark = await kept("team/v1/in-use");
            if (!isObj(mark) || mark.at !== at) throw new Error("The shared records changed while being read. Open the app to check them.");
            if (offline && await kept(`${at}${table}/access-removed`) === true) {
              throw Object.assign(new Error("These shared records are not available here."), { code: "forbidden", detail: { code: "collab_forbidden" } });
            }
          };
          await current();
          const out = new Map<string, Record<string, unknown>>();
          const put = (id: unknown, value: unknown, time: unknown) => {
            if (typeof id === "string" && isObj(value) && value.demo !== true) out.set(id, { ...here(value), id, updatedAt: time });
          };
          const live = await room(`${cfg.teamKey}.t-${table}`);
          if (live === "no") return [];
          await current(live === "away");
          if (live !== "away") for (const e of live) put(e.id, e.value, e.at);
          // No connection: the copy on this device, as the app itself shows it, only before a known read refusal.
          else for (const [id, e] of await under(`${at}${table}/e/`, 20000)) if (isObj(e) && e.tomb !== true) put(id, e.value, e.at);
          // What this person changed and is still on its way.
          await current(live === "away");
          const waiting = await under(`${at}${table}/q2/`, 5000);
          await current(live === "away");
          for (const [, draft] of waiting.sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
            const op = isObj(draft) && isObj(draft.op) ? draft.op : null;
            if (op?.op === "del") out.delete(String(op.id));
            else if (op?.op === "set") put(op.id, op.value, Date.now());
          }
          return [...out.values()];
        }
        const out: Record<string, unknown>[] = [];
        for (const [id, val] of await under(`${cfg.rec}${table}:`, max)) {
          if (!isObj(val) || val.demo === true) continue;
          out.push(typeof val.id === "string" ? val : { ...val, id });
        }
        return out;
      };
      let rawRows: Record<string, unknown>[] = [];
      const seen = (name: string, saved: Record<string, unknown>): Record<string, unknown> => { const t = moved?.tables.find((x) => x.name === name); return (t && moved?.tools.read(t, saved)) || saved; };
      // The names of the records other tables' rows are linked to, by table and id.
      const named: Record<string, Map<string, unknown>> = {};
      if (spec.from.kind === "table") {
        rawRows = await recordsOf(spec.from.table, cfg.rowsMax * 2);
        rawRows.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
        for (const f of spec.fields) {
          if (!f.names) continue;
          const { table, title } = f.names;
          named[table] ??= new Map((await recordsOf(table, 5000)).map((rec) => [String(rec.id), seen(table, rec)[title]]));
        }
      } else {
        const got = (await ctx.cap("storage.kv", "get", { key: cfg.ls + spec.from.key })) as { value?: unknown } | null;
        let parsed: unknown = got?.value ?? null;
        if (typeof parsed === "string") {
          try {
            parsed = JSON.parse(parsed);
          } catch {
            parsed = null;
          }
        }
        const arr = Array.isArray(parsed)
          ? parsed
          : parsed && typeof parsed === "object"
            ? Array.isArray((parsed as { items?: unknown }).items)
              ? (parsed as { items: unknown[] }).items
              : Array.isArray((parsed as { rows?: unknown }).rows)
                ? (parsed as { rows: unknown[] }).rows
                : []
            : [];
        rawRows = arr.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x));
      }
      const rows = rawRows.slice(0, cfg.rowsMax).map((saved) => {
        const rec = spec.from.kind === "table" ? seen(spec.from.table, saved) : saved;
        const row: Record<string, string | number | boolean | null> = {};
        for (const f of spec.fields) {
          let value = rec[f.source ?? f.id];
          if (f.names) value = named[f.names.table]?.get(String(value));
          if (f.was && typeof value === "string" && Object.hasOwn(f.was, value)) value = f.was[value];
          row[f.id] = coerce(value, f.kind);
        }
        if (spec.record && typeof rec.id === "string") row._id = rec.id;
        // Joined from others: what another app keeps of those is this one now.
        if (spec.record && Array.isArray(rec[cfg.joined])) return { ...row, _was: rec[cfg.joined] };
        return row;
      });
      return { rows };
    },
  };
}

// ---- consuming `shared.data` (`mini.shared`) --------------------------------------------------------------------------

export interface UsedSharedSets {
  pairs: { app: string; set: string }[];
  usesList: boolean;
  dynamic: boolean;
}

const CALL_RE = /(?<![\w$.])mini\s*\.\s*shared\s*\.\s*(read|watch|list)\s*\(([^)]*)\)/g;
const LITERAL_PAIR_RE = /^\s*(?:"([^"\\]+)"|'([^'\\]+)'|`([^`$\\]+)`)\s*,\s*(?:"([^"\\]+)"|'([^'\\]+)'|`([^`$\\]+)`)/;

/** Scans runnable scripts for `mini.shared.list()`, `mini.shared.read(app, set)` and `mini.shared.watch(app, set, fn)`. */
export function usedSharedSets(html: string): UsedSharedSets {
  const code = stripComments(runnableScripts(html));
  const pairs: { app: string; set: string }[] = [];
  const seen = new Set<string>();
  let usesList = false;
  let dynamic = false;
  for (const m of code.matchAll(CALL_RE)) {
    const fn = m[1];
    if (fn === "list") {
      usesList = true;
      continue;
    }
    const pair = LITERAL_PAIR_RE.exec(m[2] ?? "");
    if (!pair) {
      dynamic = true;
      continue;
    }
    const app = pair[1] ?? pair[2] ?? pair[3] ?? "";
    const set = pair[4] ?? pair[5] ?? pair[6] ?? "";
    const key = `${app}:${set}`;
    if (!seen.has(key)) {
      seen.add(key);
      pairs.push({ app, set });
    }
  }
  return { pairs, usesList, dynamic };
}

/** True when runnable scripts call or test `mini.shared`. */
export const usesSharedDataRead = (html: string): boolean => SHARED_USE.test(stripComments(runnableScripts(html)));

/** Manifest capability entry when the page reads live shared data from other apps. */
export const sharedDataCapability = (html: string): Record<string, unknown>[] =>
  usesSharedDataRead(html) ? [{ id: "shared.data", reason: SHARED_REASON }] : [];

/** Plain-language summary lines shown in PublishMenu / About this app. */
export function sharedDataNotes(tables: readonly TableSpec[], html: string): string[] {
  const out: string[] = [];
  const offered = readOfferedSharedData(html, tables).sets;
  if (offered.length > 0) {
    const titles = offered.slice(0, 3).map((s) => lowerFirst(s.title));
    const last = offered.length > 3 ? "more" : (titles.pop() ?? "");
    out.push(`Your other apps can use its ${titles.length ? `${titles.join(", ")} and ` : ""}${last}. Mini asks you about each app first.`);
  }
  if (usesSharedDataRead(html)) {
    out.push("It can read what your other apps share. Mini asks you about each one.");
  }
  return out;
}

/** Validates both offered (`data-mini-shared` / `shareData`) and consumed (`mini.shared`) shared data in `html`. */
export function sharedDataProblems(html: string, tables: readonly TableSpec[], knownSets?: readonly ListedSharedSet[], beforeHtml?: string): RepairProblem[] {
  const out: RepairProblem[] = [];
  for (const message of readOfferedSharedData(html, tables).problems) {
    out.push({ code: "app.shared", message });
  }
  if (!usesSharedDataRead(html)) return out;
  const used = usedSharedSets(html);
  const kept = new Set(beforeHtml ? usedSharedSets(beforeHtml).pairs.map((p) => `${p.app}:${p.set}`) : []);
  if (used.dynamic && !used.usesList) {
    out.push({
      code: "app.shared",
      message: 'Pass literal app and set ids to mini.shared.read("dev.mini.app", "set") or mini.shared.watch("dev.mini.app", "set", fn), or pick from await mini.shared.list().',
    });
  }
  for (const pair of used.pairs) {
    if (!APP_ID_RE.test(pair.app) || !SET_ID_RE.test(pair.set)) {
      out.push({
        code: "app.shared",
        message: `mini.shared("${pair.app}", "${pair.set}") does not name a valid Mini app id and shared set id.`,
      });
      continue;
    }
    if (knownSets && knownSets.length > 0 && !kept.has(`${pair.app}:${pair.set}`) && !knownSets.some((k) => k.app === pair.app && k.set === pair.set)) {
      const choices = knownSets.slice(0, 6).map((k) => `"${k.app}", "${k.set}" (${k.title})`).join("; ");
      out.push({
        code: "app.shared",
        message: `"${pair.app}" / "${pair.set}" is not among the shared data sets on this Mini. Available: ${choices}.`,
      });
    }
  }
  return out;
}

// ---- page boot (`mini.shared`) ----------------------------------------------------------------------------------------

/** Page boot script adding `mini.shared` via `__mb.plug` when the page uses `mini.shared`. */
export function sharedDataBootSource(html: string): string {
  if (!usesSharedDataRead(html)) return "";
  return `\n(${bootSharedData.toString()})(window,${JSON.stringify({ maxWatch: SHARED_LIMITS.maxWatch })},(${sharedDataCalls.toString()}));`;
}

interface SharedEventMsg {
  watchId?: string;
  changed?: boolean;
  ended?: boolean;
}

export interface SharedBootHost {
  cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>;
  onSharedEvent?(fn: (ev: SharedEventMsg) => void): () => void;
  dump?: unknown;
}

/** Serialised into the page — must not reference anything outside its own body. */
function bootSharedData(win: Window & { __mb?: unknown }, cfg: { maxWatch: number }, makeCalls: typeof sharedDataCalls) {
  const mb = win.__mb as { plug?: (fn: (host: unknown) => Record<string, unknown>) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  mb.plug((given) => {
    const host = given as SharedBootHost | null;
    return host ? { shared: Object.freeze(makeCalls(win.document, host, cfg)) } : {};
  });
}

/**
 * List, read and watch over `shared.data`, for `mini.shared` and `mini.records` (sharedRecords.ts).
 * Serialised into the page — must not reference anything outside its own body.
 */
export function sharedDataCalls(doc: Document, host: SharedBootHost, cfg: { maxWatch: number }) {
  const preview = typeof host.dump === "function";
  const previewAnswer = (app: string, set: string) => ({
    app,
    appName: app.split(".").pop() || app,
    set,
    title: set,
    rows: [],
    at: Date.now(),
    changedAt: Date.now(),
  });
  const list = async () => {
    if (preview) return [];
    const res = (await host.cap("shared.data", "list", {})) as { sets?: unknown } | null;
    return Array.isArray(res?.sets) ? res.sets : [];
  };
  const read = async (app: unknown, set: unknown) => {
    const a = String(app ?? "").trim();
    const s = String(set ?? "").trim();
    if (!a || !s) throw new Error("Give the app id and shared set id.");
    if (preview) return previewAnswer(a, s);
    return host.cap("shared.data", "read", { app: a, set: s });
  };
  const active = new Set<() => void>();
  const watch = (
    app: unknown,
    set: unknown,
    onRows: (answer: unknown) => void,
    onProblem?: (says: string, why: string) => void,
  ): (() => void) => {
    const a = String(app ?? "").trim();
    const s = String(set ?? "").trim();
    if (!a || !s || typeof onRows !== "function") return () => {};
    if (preview) {
      queueMicrotask(() => {
        try {
          onRows(previewAnswer(a, s));
        } catch {
          // Preview callback error surfaces via window error listener if thrown synchronously.
        }
      });
      return () => {};
    }
    if (active.size >= cfg.maxWatch) {
      onProblem?.(`At most ${cfg.maxWatch} live shared data feeds can be watched at once.`, "failed");
      return () => {};
    }
    let watchId: string | null = null;
    let over = false;
    let done = false;
    let starting = false;
    let turn = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hidden = () => doc.visibilityState === "hidden" || doc.documentElement.hasAttribute("data-frame-hidden");
    const problem = (e: unknown, fallbackWhy = "failed") => {
      if (over) return;
      const msg = e instanceof Error && e.message ? e.message : typeof e === "string" ? e : "The shared data could not be read.";
      const code = (e as { code?: unknown } | null)?.code;
      const reason = String((e as { detail?: { reason?: unknown } } | null)?.detail?.reason);
      const why = reason === "source_unavailable" ? "source_unavailable" : code === "request_denied" || ["said_no", "not_let", "not_allowed_yet"].includes(reason) ? "said_no" : ["not_offered", "app_missing", "app_off", "kind_gone", "changed"].includes(reason) ? "gone" : fallbackWhy;
      onProblem?.(msg, why);
    };
    const refresh = async () => {
      const mine = ++turn;
      try {
        const data = await read(a, s);
        if (!over && !done && mine === turn) onRows(data);
      } catch (e) {
        if (mine === turn && !done) problem(e);
      }
    };
    const renew = (leaseMs: number) => {
      clearTimeout(timer);
      const wait = Math.max(5000, Math.floor((Number(leaseMs) || 60_000) / 2));
      timer = setTimeout(async () => {
        if (over || watchId === null) return;
        if (hidden()) {
          watchId = null;
          return;
        }
        try {
          const next = (await host.cap("shared.data", "watch", { watchId })) as { leaseMs?: number } | null;
          renew(next?.leaseMs ?? leaseMs);
        } catch {
          if (!over && !done) {
            watchId = null;
            void start();
          }
        }
      }, wait);
    };
    const start = async () => {
      if (over || done || watchId !== null || starting || hidden()) return;
      starting = true;
      const mine = ++turn;
      try {
        const w = (await host.cap("shared.data", "watch", { app: a, set: s })) as {
          watchId?: string;
          leaseMs?: number;
          data?: unknown;
          problem?: { says?: string; code?: string };
        } | null;
        if (over) {
          if (w?.watchId) void host.cap("shared.data", "unwatch", { watchId: w.watchId }).catch(() => undefined);
          return;
        }
        watchId = typeof w?.watchId === "string" ? w.watchId : null;
        if (watchId) renew(w?.leaseMs ?? 60_000);
        if (mine !== turn) return;
        if (w?.data) onRows(w.data);
        else if (w?.problem?.says) onProblem?.(w.problem.says, w.problem.code === "source_unavailable" ? "source_unavailable" : "failed");
      } catch (e) {
        problem(e);
      } finally {
        starting = false;
      }
    };
    const offEv = host.onSharedEvent?.((ev) => {
      if (over || watchId === null || ev.watchId !== watchId) return;
      if (ev.ended) {
        watchId = null;
        done = true;
        clearTimeout(timer);
        onProblem?.("This is not shared with this app any more.", "stopped");
        return;
      }
      void refresh();
    });
    const onVis = () => {
      if (!hidden()) void start();
    };
    doc.addEventListener("visibilitychange", onVis);
    // Mini marks the page of an app in a tab that is not on screen, which raises no event of its own.
    const Observer = (doc.defaultView as unknown as { MutationObserver?: typeof MutationObserver } | null)?.MutationObserver;
    const seen = Observer ? new Observer(onVis) : null;
    seen?.observe(doc.documentElement, { attributes: true, attributeFilter: ["data-frame-hidden"] });
    const stop = () => {
      if (over) return;
      over = true;
      active.delete(stop);
      clearTimeout(timer);
      offEv?.();
      doc.removeEventListener("visibilitychange", onVis);
      seen?.disconnect();
      if (watchId !== null) void host.cap("shared.data", "unwatch", { watchId }).catch(() => undefined);
    };
    active.add(stop);
    void start();
    return stop;
  };
  return { list, read, watch };
}

// ---- dynamic prompt guidance (injected in engine.ts only when relevant) -----------------------------------------------

const SHARE_INTENT = /\b(?:share(?:d)?\s+data|(?:to|with|from|for|by|in|out of|away from)\s+(?:my\s+|your\s+|the\s+|any\s+)?other\s+apps?|live\s+data\s+(?:from|with|to)\s+other|expose\s+(?:to|for)\s+other\s+apps|other\s+apps?\s+can\s+(?:read|watch|subscribe)|mini\.shared|shareData|data-mini-shared)\b/i;

/** Concise guidance for offering and consuming live `shared.data`, injected only when relevant. */
export function sharedDataPromptText(ask: string | undefined, knownSets: readonly ListedSharedSet[] = [], beforeHtml?: string): string {
  const already = Boolean(beforeHtml && (beforeHtml.includes(SHARED_ATTR) || beforeHtml.includes('"shareData"') || usesSharedDataRead(beforeHtml)));
  const wanted = Boolean(ask && SHARE_INTENT.test(ask));
  // Sets without a kind of record are named here; a kind has its own words (recordsPrompt.ts).
  const said = ` ${(ask ?? "").toLowerCase()} `;
  const named = knownSets.filter((s) => !s.record && [s.appName, s.title].some((name) => name.length > 2 && said.includes(name.toLowerCase())));
  if (!already && !wanted && named.length === 0) return "";
  const shown = already || wanted ? knownSets : named;
  const lines = [
    "LIVE SHARED DATA BETWEEN MINI APPS",
    '- Each table in `<script type="application/json" data-mini-tables>` is offered to the person\'s other apps by itself, as its kind of record, without long texts, files and personal fields. To say it differently, add `"shareData": { "fields": ["name", "date"], "description": "One short sentence." }` to the table; `"shareData": false` keeps the table to this app. Rows that are not in a table: `<script type="application/json" data-mini-shared>[{"id":"items","title":"Items","description":"Short sentence.","from":"ls:myKey","fields":[{"id":"name","name":"Name","kind":"text"}]}]</script>` (field kinds: text, number, date, time, flag). Offering shares nothing until the person approves each reading app.',
    '- Read live data shared by another app with `mini.shared.watch(appId, setId, function (data) { ... }, function (says, why) { ... })` (returns a stop function) or once with `await mini.shared.read(appId, setId)`, or discover sets with `await mini.shared.list()`. Always guard: `if (typeof mini !== "undefined" && mini.shared)`.',
  ];
  if (shown.length > 0) {
    lines.push("Shared sets currently offered on this Mini:");
    for (const s of shown.slice(0, 12)) {
      const f = s.fields.map((x) => `${x.id}:${x.kind}`).join(", ");
      lines.push(`- ${s.app} / ${s.set} (${s.appName} — ${s.title}): ${s.description} [${f}]`);
    }
  }
  return lines.join("\n");
}
