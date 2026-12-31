// Records: the things a generated app keeps lists of, as real tables (docs/design/builder-app-records.md).
//
// The app declares its tables once, in a data block of its own page:
//
//   <script type="application/json" data-mini-tables>
//   { "leads": { "one": "lead", "title": "company",
//                "fields": { "company": "text!", "stage": "choice: New | Talking | Won", "value": "number", "contact": "link: contacts" } } }
//   </script>
//
// and works with them through `mini.table("leads")`. From the same block the package gains, per table, five actions the
// Agent and other apps can call (list, add, change, remove, bring in many), so what the app keeps is not locked inside its page. No code the
// model wrote runs in them: the worker reads the declaration and checks every value against it, as the page does.
//
// Like surfaces.ts this is one plain script on both sides, serialised with `toString()`: none of `recordTools`,
// `kvRecordStore`, `bootRecords` and `recordActions` may reference anything outside its own body.
// Pure: no DOM at module level, no Preact.
import { plainLong } from "@mini/types/plainLong";
import { timesHere } from "@mini/types/recordTimes";
import { REPEAT_OPTIONS, type RepeatPlan, repeatPlanOf, type RepeatRules, repeatRules, type Rolled } from "@mini/types/recordRepeat";
import { readSteps, type Step, STEP_KEY, type StepNote, stepPlanOf, type StepNow, type StepRules, stepRules } from "@mini/types/recordSteps";
import { readRules as readActs, type RecordRule, rulesText, type RuleTools, ruleTools } from "@mini/types/recordRules";
import { IMPORT_ROWS, type rowTaker } from "./bring";
import type { PageRecords } from "./jobs";
import type { PageSaving } from "./runtime";
import type { SaveQueue } from "./saving";
import { FILE_LIMITS, FILE_PREFIX, FILE_USE, fileKeeper, FILES_BUILD_TEXT, FILES_PLAN_TEXT, hasFiles } from "./files";
import { fileViewer } from "./fileView";
import { DRAFT_LIMITS, DRAFT_PREFIX, draftKeeper } from "./drafts";
import { type FieldRules, fieldSays, mustGive, readRules, startsItself } from "./fieldRules";
import { askedInput, askedOutput, type recordSums, type recordUndo, recordUndoId, sumFields, UNDO_PREFIX, undoManifestAction, undoOutput } from "./asked";
import { BROUGHT_IN } from "./broughtIn";
import { type Hand, type HandIo, handKeeper } from "./hand";
import { JOINED_FROM } from "./joined";
import { MADE_LINKS_BUILD_TEXT } from "./madeLinks";
import { kindOf } from "./recordKinds";
import { SAMPLES_KEY, sampleMarksSource, sampleShelf } from "./sampleRecords";
import { type ActedMaker, actedSource } from "./acted";
import { type QuickAsk, type QuickPageIo, type QuickPlans, quickPlans, quickSource } from "./quickActs";
import { quickTexts, tongueOf } from "./quickTongue";
import { type YoursIo, type YoursPage, yoursSource } from "./yours";
import { OPEN_RECORD_BUILD_TEXT } from "./openRecord";
import { STEPS_BUILD_TEXT } from "./steps";
import { type TeamViews, VIEW_LIMITS, viewKeeper } from "./views";
import { NEEDS_BUILD_TEXT, needsMarks } from "./needs";
import { RECORD_LINK_TEXT } from "./sharedRecordLinks";
import { REPORT_PREFIX, type ReportStore } from "./reports";
import { readNumbered, readWork, settleWork, type Sum, type Work, WORK_OPS, type WorkSide } from "./worked";

/** The attribute that marks the declaration block. */
export const TABLES_ATTR = "data-mini-tables";
/** kv prefix of a record: `tb:<table>:<id>`. Outside `ls:`, so the app's localStorage never sees one. */
export const RECORD_PREFIX = "tb:";
/** localStorage key that says the person has records of their own, so examples are not shown again (smoke.ts `FRESH_SEED`). */
export const SEEDED_KEY = "app:seeded";
/** The highest number each table ever gave a record (docs/design/builder-record-numbers.md): one that was removed does not come again. */
export const NUMBERS_KEY = "app:numbers";

export const RECORD_LIMITS = {
  tables: 8,
  fields: 30,
  options: 24,
  /**
   * Records one table may hold. Measured with two linked tables both this full, eight fields a record: Mini gives the page a table
   * in 1.8 s, all() and a change with its onChange take 13 ms each, and the worker answers in about 1 s of its 64 MB. With 50,000 a
   * table takes 10 s and the worker runs out of memory.
   */
  rows: 20_000,
  /** Characters of one record as JSON. */
  record: 64_000,
  text: 500,
  long: 20_000,
  list: 100,
  /** Pictures or files in one "files" field. */
  files: 12,
  /** Records one list action answers with, unless the caller asks for fewer or more. */
  page: 50,
  pageMax: 200,
  /** Characters of a long text in a list of several records. */
  preview: 600,
} as const;

export const FIELD_TYPES = ["text", "long", "number", "date", "datetime", "yesno", "choice", "link", "email", "url", "list", "file", "record"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
/** The words a declaration may use: "files" is a "file" field that holds several (`TableField.many`). */
export const TYPE_WORDS: readonly string[] = [...FIELD_TYPES, "files"];
/** A field's kind as a declaration writes it. */
export const typeWord = (f: Pick<TableField, "type" | "many">): string => (f.type === "file" && f.many ? "files" : f.type);
/** The kinds a model is told of in the list of them. `record` has its own line, where other apps' records are explained (sharedRecordLinks.ts). */
export const PLAIN_TYPES: readonly string[] = TYPE_WORDS.filter((t) => t !== "record");

/** What a `record` field keeps: which record of another app, and its name when it was picked. `ref` is "" for a name nobody linked. */
export interface OtherRecord {
  /** "<app id>/<shared set>/<record id>" (docs/design/builder-app-record-links.md). */
  ref: string;
  name: string;
}

export interface TableField {
  name: string;
  /** What the person calls it, when its name cannot say it: "Müşteri no.", "SKU". From the table's "labels". */
  label?: string;
  type: FieldType;
  required: boolean;
  /** `choice`: the words it can be, in order. The first is what a new record gets when nothing is given. */
  options?: string[];
  /** `file`: it holds several, as a list. */
  many?: true;
  /** `link`: the table its value is a record of. */
  table?: string;
  /** `record`: what the record of another app is, in the one word such apps share ("customer"). Its value is an `OtherRecord`. */
  kind?: string;
  /** No two records have the same value: "text! unique". Blanks are not compared. */
  unique?: boolean;
  /** `choice`: words it had before and the ones they are now. A record that says an old one is read with the new one. */
  was?: Record<string, string>;
  /**
   * The names it had before, the last one first, each with the kind it had then ("moved" of the table). What people put in under an old
   * name is read as this field, and what is put in here is kept under the old name too, so that people who have an earlier version of
   * the app, and the maker who puts one back, see it there (docs/design/builder-updates.md, "When a field changes").
   */
  moved?: TableField[];
  /**
   * How it works itself out from other fields (worked.ts); `type` is then what comes of it. Never kept, never given: `work` fills it
   * in as a record is read. Whatever sets fields has to pass one of these over.
   */
  works?: Work;
  /** `choice`: how often the record comes back once it is finished, and what of it starts empty then. Read into `TableSpec.repeats`. */
  repeat?: { date?: string; clear: string[] };
  /** What fits, beside its kind: "checks" of the table (fieldRules.ts). Held where someone gives a value, never of what comes in from a file. */
  rules?: FieldRules;
  /** What a new record starts with: "defaults" of the table. "today", "in 7 days", "me", "last", or the value itself. */
  start?: string | number | boolean;
}

export interface TableSpec {
  /** Lower case: the name in storage keys and action ids. */
  name: string;
  /** One of them, in words: "lead". */
  one: string;
  /** Many of them, in words: "leads". */
  many: string;
  /** The field that names a record. */
  title: string;
  fields: TableField[];
  /** Fields a person took away by hand: records keep what is in them, the app reads them as empty, and nothing else sees them. */
  hidden?: TableField[];
  /** How its records come back when they are finished (sdk/types/recordRepeat.ts). Absent: they do not. */
  repeats?: RepeatPlan;
  /** What is to be done before one of its records is finished (sdk/types/recordSteps.ts). Absent: only what people add to a record. */
  steps?: Step[];
  /** What a record does by itself when a field becomes something (sdk/types/recordRules.ts). Absent: nothing. */
  rules?: RecordRule[];
  /** The link that says whose part each of its records is ("partOf": a comment's "bug"): they go and come back with that one. */
  partOf?: string;
  /** Who sees the records. Absent: this Mini only. Reserved for shared tables; nothing reads another value yet. */
  share?: string;
  /**
   * How other Mini apps may find this table and ask to read it (`sharedData.ts`). Absent: as Mini offers it by itself. `false`: not at all.
   */
  shareData?: boolean | { id?: string; title?: string; description?: string; fields?: string[]; kind?: string };
}

/** A plain record: its fields, and three values Mini keeps. Times are ms. */
export type AppRecord = Record<string, unknown> & { id: string; createdAt: number; updatedAt: number };

// ---- reading the declaration ----------------------------------------------------------------------

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
/** What a record of another app is called: one of them, in one word. */
const NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const TYPE_RE = /^([a-z]+)\s*(!?)\s*(?::\s*([\s\S]*?))?\s*(!?)$/i;
/** The word after a type that has nothing after a ":", so a choice may still have a word "unique" in it. */
const UNIQUE_RE = /^([a-z]+\s*!?)\s+unique\s*(!?)$/i;
const UNIQUE_TYPES: readonly FieldType[] = ["text", "number", "date", "datetime", "email", "url"];
/** Names Mini gives a record itself, and the ones the list action's own input uses. */
const TAKEN = new Set(["id", "createdat", "updatedat", "demo", "find", "limit", "skip", "sort", "descending", "__proto__", "constructor", "prototype"]);

export interface TablesRead {
  tables: TableSpec[];
  /** What is wrong with the declaration, in words the model can act on. A table with a problem is left out. */
  problems: string[];
  /** True when the page has a declaration block at all. */
  declared: boolean;
}

const words = (name: string) => name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase().trim();
const plain = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The tables `html` declares, and what is wrong with the declaration. */
export function readTables(html: string): TablesRead {
  const blocks: string[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) if (/(?:^|\s)data-mini-tables(?=[\s=]|$)/i.test(m[1] ?? "")) blocks.push(m[2] ?? "");
  if (blocks.length === 0) return { tables: [], problems: [], declared: false };
  const problems: string[] = [];
  if (blocks.length > 1) problems.push(`There are ${blocks.length} ${TABLES_ATTR} blocks. Keep one, with every table in it.`);
  let raw: unknown;
  try {
    raw = JSON.parse(blocks[0] ?? "");
  } catch (err) {
    return { tables: [], problems: [...problems, `The ${TABLES_ATTR} block is not valid JSON (${err instanceof Error ? err.message : String(err)}). Use double quotes, no comments and no trailing commas.`], declared: true };
  }
  if (!isObject(raw)) return { tables: [], problems: [...problems, `The ${TABLES_ATTR} block must be one JSON object: { "<table>": { "one", "title", "fields" } }.`], declared: true };

  const tables: TableSpec[] = [];
  for (const [given, def] of Object.entries(raw)) {
    if (tables.length >= RECORD_LIMITS.tables) {
      problems.push(`An app can have at most ${RECORD_LIMITS.tables} tables.`);
      break;
    }
    const name = given.toLowerCase();
    if (!NAME_RE.test(given)) {
      problems.push(`"${plain(given, 40)}" cannot be a table name. Use one word of letters and digits, like "leads".`);
      continue;
    }
    if (tables.some((t) => t.name === name)) {
      problems.push(`The table "${given}" is declared twice.`);
      continue;
    }
    if (!isObject(def) || !isObject(def.fields) || Object.keys(def.fields).length === 0) {
      problems.push(`The table "${given}" needs "fields": { "<field>": "<type>" }.`);
      continue;
    }
    const fields: TableField[] = [];
    for (const [field, type] of Object.entries(def.fields).slice(0, RECORD_LIMITS.fields)) {
      const read = readField(given, field, type);
      if (typeof read === "string") {
        problems.push(read);
        continue;
      }
      const label = isObject(def.labels) && Object.hasOwn(def.labels, field) ? plain(def.labels[field], 60) : "";
      if (label) read.label = label;
      fields.push(read);
    }
    if (Object.keys(def.fields).length > RECORD_LIMITS.fields) problems.push(`The table "${given}" has too many fields: at most ${RECORD_LIMITS.fields}.`);
    const settled = settleWork(fields);
    for (const f of [...fields]) {
      const got = settled.get(f.name);
      if (!got) continue;
      if ("type" in got) f.type = got.type;
      else {
        fields.splice(fields.indexOf(f), 1);
        problems.push(workProblem(given, f.name, got.wrong, got.at));
      }
    }
    const numbered = fields.filter((f) => f.works?.op === "numbered");
    for (const f of numbered.slice(1)) {
      fields.splice(fields.indexOf(f), 1);
      problems.push(`The table "${given}" numbers its records twice: "${numbered[0]?.name}" and "${f.name}". Keep one.`);
    }
    // What a person changed by hand (core/fieldsEdit.ts). None of it can break an app: a part that does not fit is passed over.
    const was = isObject(def.was) ? def.was : {};
    for (const f of fields) {
      const before = Object.hasOwn(was, f.name) ? was[f.name] : null;
      if (f.options && isObject(before)) {
        const known = Object.entries(before).filter((e): e is [string, string] => typeof e[1] === "string" && f.options?.includes(e[1]) === true && !f.options.includes(e[0]));
        if (known.length) f.was = Object.fromEntries(known);
      }
    }
    problems.push(...readMoved(given, def, fields), ...readRules(plain(given, 40), def, fields));
    const away = new Set(Array.isArray(def.hidden) ? def.hidden : []);
    const hidden = fields.filter((f) => away.has(f.name) && f.name !== def.title);
    const seen = fields.filter((f) => !hidden.includes(f));
    if (!seen.some((f) => !f.works)) continue;
    const often = fields.filter((f) => f.repeat);
    let repeats: RepeatPlan | undefined;
    if (often.length > 1) problems.push(`The table "${given}" says twice how often a record comes back: "${often[0]?.name}" and "${often[1]?.name}". Keep one.`);
    else if (often[0]) {
      const at = `"${plain(given, 40)}.${often[0].name}"`;
      const got = repeatPlanOf(fields, often[0], at);
      if (typeof got === "string") { if (!hidden.includes(often[0])) problems.push(got); }
      // Without a field that somebody took away by hand the records just stop coming back.
      else if (![got.field, got.date, got.status].some((name) => hidden.some((f) => f.name === name))) repeats = got;
    }
    const steps = readSteps(def.steps);
    if (def.steps !== undefined) {
      if (!steps.length) problems.push(`"steps" of the table "${given}" must be a list of short texts: ["Photos taken", "Client told"].`);
      else if (!stepPlanOf(fields)) problems.push(`The table "${given}" has "steps" but no way to say that one is finished: give it a choice "status" with an option "Done" that is not its first, or a yesno "done".`);
    }
    const acts = readActs(def.rules, plain(given, 40), fields, new Set(hidden.map((f) => f.name)), repeats ? [repeats.field, repeats.date, repeats.status] : []);
    problems.push(...acts.problems);
    fields.splice(0, fields.length, ...seen);
    // A field that was taken away by hand no longer says anything about another one.
    for (const f of fields) if (f.rules?.all.some((o) => "field" in o.to && away.has(o.to.field))) delete f.rules;
    const wanted = typeof def.title === "string" ? def.title : "";
    const own = fields.filter((f) => !f.works);
    const title = own.find((f) => f.name === wanted) ?? own.find((f) => f.type === "text" && f.required) ?? own.find((f) => f.type === "text") ?? own[0];
    if (wanted && title?.name !== wanted) problems.push(`"title" of the table "${given}" must be one of its fields${fields.some((f) => f.name === wanted) ? ", and not one that is worked out" : ""}.`);
    const partOf = fields.find((f) => f.name === def.partOf && f.type === "link")?.name;
    if (def.partOf !== undefined && !partOf) problems.push(`"partOf" of the table "${given}" must be one of its "link!" fields: the one that says what its records belong to.`);
    const share = plain(def.share, 20);
    const rawShareData = def.shareData;
    const shareData =
      typeof rawShareData === "boolean"
        ? rawShareData
        : isObject(rawShareData)
          ? {
              ...(typeof rawShareData.id === "string" && rawShareData.id.trim() ? { id: rawShareData.id.trim() } : {}),
              ...(typeof rawShareData.title === "string" && rawShareData.title.trim() ? { title: rawShareData.title.trim() } : {}),
              ...(typeof rawShareData.description === "string" && rawShareData.description.trim() ? { description: rawShareData.description.trim() } : {}),
              ...(typeof rawShareData.kind === "string" && rawShareData.kind.trim() ? { kind: rawShareData.kind.trim() } : {}),
              ...(Array.isArray(rawShareData.fields) ? { fields: rawShareData.fields.filter((x): x is string => typeof x === "string") } : {}),
            }
          : undefined;
    tables.push({
      name,
      one: plain(def.one, 40) || words(given).replace(/ies$/, "y").replace(/s$/, "") || given,
      many: plain(def.many, 40) || words(given),
      title: title?.name ?? "",
      fields,
      ...(hidden.length ? { hidden } : {}),
      ...(repeats ? { repeats } : {}),
      ...(steps.length && stepPlanOf(fields) ? { steps } : {}),
      ...(acts.rules.length ? { rules: acts.rules } : {}),
      ...(partOf ? { partOf } : {}),
      ...(share ? { share } : {}),
      ...(shareData !== undefined ? { shareData } : {}),
    });
  }
  for (const t of tables) {
    t.fields = t.fields.filter((f) => {
      if (f.type !== "link" || tables.some((o) => o.name === f.table)) return true;
      problems.push(`"${t.name}.${f.name}" links to "${f.table}", which is not a table of this app.`);
      return false;
    });
  }
  return { tables, problems, declared: true };
}

/** Fields that have another name than before: "moved" of a table, {"mobile": "phone: text"}. Gives them their old names; answers what is wrong. */
function readMoved(table: string, def: Record<string, unknown>, fields: TableField[]): string[] {
  const out: string[] = [];
  const taken = new Set<string>();
  const hidden = new Set(Array.isArray(def.hidden) ? def.hidden : []);
  for (const [name, said] of Object.entries(isObject(def.moved) ? def.moved : {})) {
    const at = `"moved" of the table "${plain(table, 40)}"`;
    const f = fields.find((x) => x.name === name);
    if (!f || f.works) {
      out.push(`${at} names "${plain(name, 40)}", which ${f ? "is worked out, so nothing can move there" : "is not one of its fields"}. Write {"<new field>": "<old field>: <its old type>"}.`);
      continue;
    }
    const olds: TableField[] = [];
    for (const one of (Array.isArray(said) ? said : [said]).slice(0, 8)) {
      const [old = "", ...type] = typeof one === "string" ? one.split(":") : [];
      const read = readField(table, old.trim(), type.join(":").trim() || (def.fields as Record<string, unknown>)[name]);
      if (typeof read === "string") {
        out.push(read);
        break;
      }
      if (taken.has(read.name)) {
        out.push(`${at} takes "${read.name}" twice. A field can move to one other field.`);
        break;
      }
      if (fields.some((x) => x.name === read.name && !hidden.has(x.name))) {
        out.push(`"${plain(table, 40)}.${read.name}" moved to "${name}", so take "${read.name}" out of "fields" and use "${name}" in the script.`);
        break;
      }
      // Neither can be made of anything else, nor anything of them.
      const fixed = (x: TableField) => x.type === "file" || x.type === "link";
      if ((fixed(read) || fixed(f)) && (read.type !== f.type || read.table !== f.table)) {
        out.push(`"${plain(table, 40)}.${read.name}" cannot move to "${name}": a ${fixed(read) ? read.type : f.type} stays one, to the same list. Keep both fields.`);
        break;
      }
      taken.add(read.name);
      olds.push(read);
    }
    if (olds.length > 0) f.moved = olds;
  }
  return out;
}

/** Why a worked-out field cannot be, for the model. */
function workProblem(table: string, name: string, wrong: "gone" | "kind" | "circle" | "sides", by = ""): string {
  const at = `"${plain(table, 40)}.${name}"`;
  if (wrong === "circle") return by === name ? `${at} is worked out from itself. Use another field.` : `${at} and "${by}" are worked out from each other. One of them needs another field.`;
  if (wrong === "gone") return `${at} is worked out from "${by}", which the table does not have.`;
  return wrong === "kind" ? `${at} cannot be worked out from "${by}": plus, minus, times and divided by take numbers, days until takes dates, days after, days before and months after take a number and then a date, and joined with takes words.` : `${at} needs a field on one side at least, and "today" stands only where a date can.`;
}

/** One field from its name and type, or what is wrong with it. `free`: an input of a tool (tools.ts), which may use any name. */
export function readField(table: string, name: string, type: unknown, free = false): TableField | string {
  const at = `"${plain(table, 40)}.${plain(name, 40)}"`;
  if (!NAME_RE.test(name)) return `${at} cannot be a field name. Use letters and digits, like "followUp".`;
  if (!free && TAKEN.has(name.toLowerCase())) return `${at} is a name Mini uses itself. Choose another.`;
  if (!free && typeof type === "string" && /^\s*worked\b/.test(type)) {
    const works = readWork(type);
    return works ? { name, type: "number", required: false, works } : `${at} cannot be worked out like that. Write it as "worked: price times amount", with one of ${WORK_OPS.join(", ")} between two fields, or a field and a number or today.`;
  }
  if (!free && typeof type === "string" && /^\s*numbered\b/.test(type)) {
    const works = readNumbered(type);
    return works ? { name, type: "text", required: false, works } : `${at} cannot be numbered like that. Write the first one: "numbered: INV-0001".`;
  }
  const only = typeof type === "string" ? UNIQUE_RE.exec(type.trim()) : null;
  const m = only ? TYPE_RE.exec(`${only[1]}${only[2]}`) : typeof type === "string" ? TYPE_RE.exec(type.trim()) : null;
  const kind = m?.[1]?.toLowerCase();
  if (m && kind === "repeat" && !free) {
    const [date = "", ...clear] = (m[3] ?? "").split("|").map((o) => plain(o, 40));
    return { name, type: "choice", required: false, options: [...REPEAT_OPTIONS], repeat: { ...(date ? { date } : {}), clear: clear.filter(Boolean) } };
  }
  if (!m || !TYPE_WORDS.includes(kind ?? "")) return `${at} has the type "${plain(String(type), 60)}". Use one of ${TYPE_WORDS.join(", ")}, with "!" when it is required.`;
  const field: TableField = { name, type: (kind === "files" ? "file" : kind) as FieldType, ...(kind === "files" ? { many: true as const } : {}), required: m[2] === "!" || m[4] === "!" };
  const more = (m[3] ?? "").trim();
  if (only) {
    if (free) return `${at} is not kept in a table, so it cannot be unique.`;
    if (!UNIQUE_TYPES.includes(field.type)) return `${at} cannot be unique: only ${UNIQUE_TYPES.join(", ")} can.`;
    field.unique = true;
  }
  // The Agent, an import and a tool have no file to give, so a record is never refused for the lack of one.
  if (field.type === "file") {
    if (free) return `${at} is a file. A tool takes and gives plain values only.`;
    field.required = false;
  }
  if (kind === "record") {
    if (free) return `${at} is a record of another app. A tool takes and gives plain values only: use text for its name.`;
    // "client" here and "customer" there are one kind (recordKinds.ts).
    const what = kindOf(more);
    if (!what) return `${at} is a record of another app, so name what it is, in one word for one of them: "record: customer".`;
    field.kind = what;
  }
  if (kind === "choice") {
    const options = [...new Set(more.split("|").map((o) => plain(o, 60)).filter(Boolean))].slice(0, RECORD_LIMITS.options);
    if (options.length < 2) return `${at} is a choice, so list what it can be: "choice: New | Talking | Won".`;
    field.options = options;
  }
  if (kind === "link") {
    if (!NAME_RE.test(more)) return `${at} is a link, so name the table it links to: "link: contacts".`;
    field.table = more.toLowerCase();
  }
  return field;
}

/** The tables of an app's page (without the ones that could not be read). */
export const tablesOf = (html: string): TableSpec[] => readTables(html).tables;

/** kv prefix of which apps the person looks in for a kind of record: `{ apps: [{ app, set, appName }] }`. */
export const OTHERS_PREFIX = "records/v1/";

/** `mini.table` as a call or a test, never `somemini.table`. */
export const TABLE_USE = /(?<![\w$.])mini\s*\.\s*table(?![\w$])/;

/** The planner's line about tables (platform.ts `BUILT_IN`). */
export const RECORDS_PLAN_TEXT = `everything the person keeps several of (tasks, leads, claims, contacts, notes) goes in a table: name it, give each field a type, say which field names a record, and link tables where one thing belongs to another. A thing kept in another of their own apps (a customer) is a field "record: customer": Mini looks it up, shows and opens it. Plan no table for it. Types: ${PLAIN_TYPES.join(", ")}; a choice lists its words in order, first one the default; a text or number can be unique (SKU, serial number); Mini can number each (INV-0042). Say which numbers and dates fit (0 or more, end after start) and what a new record starts with (today, their name, the last one): Mini checks and fills those in, and keeps a form that was not saved. Work that comes back has a field for how often; Mini adds the next. When one reaches a stage, Mini can set a person, a date or a next step: plan which. The Agent and other apps can then find, add, change and remove those records, also while the app is closed: plan nothing for that. Mini's own Records button does import, export, lists on paper and backup: plan none. Totals are worked out from the records, never kept. Examples show only until the person adds a first record of their own, then the examples of every table go and do not come back: so a worked example either changes the examples, or adds a record (a tick or a payment kept in a table is one) and counts only what was added. ${FILES_PLAN_TEXT} A web address is a url field, which a button can open with mini.open; link is only for another record of this app. At most ${RECORD_LIMITS.tables} tables, each of ${RECORD_LIMITS.rows.toLocaleString("en")} records. Settings and single values stay in localStorage.`;

/** What a planner may promise a team (docs/design/builder-team-data.md). */
export const TEAM_PLAN_TEXT = `- A team: the person can share an app's tables with their Mini workspace, and then everyone in it sees and changes the same records. Mini draws the line that turns this on and asks each teammate, so plan no sharing, invites or sign-in. When the request is for a team or a department (requests, leave, expenses, a pipeline, stock), plan for it: everything people keep together is in tables, with fields for who it is for, who does it and its status; Mini adds who added each record by itself and knows the names of the teammates who use the app, to suggest when giving work to someone: show that name. The app opens with one's own work. Settings and anything saved outside a table stay with each person. Who only looks, who adds and who changes everything is said in Mini, for the whole app: plan no roles or permissions. No record is hidden from some of them, so never plan pay, health or other private facts about people in such an app, and do not promise that only some may do a step. It has to work just as well for one person before anything is shared.`;

/** How the builder writes tables (prompt.ts, the system prompt). */
export const RECORDS_BUILD_TEXT = `RECORDS (what the person keeps several of)
Declare the tables once, before the app's script. A type is one of ${PLAIN_TYPES.join(", ")}; "!" right after it: must be given ("text!", "link!: clients"). A choice left out is its first word. No "!" on a time the app fills in; createdAt is there. "text! unique": no two the same (a SKU). "numbered: INV-0001": Mini numbers each, once; never set it:
<script type="application/json" ${TABLES_ATTR}>
{"contacts":{"one":"contact","title":"name","fields":{"name":"text!","email":"email"}},
 "leads":{"one":"lead","title":"company","fields":{"company":"text!","stage":"choice: New | Talking | Won","value":"number","followUp":"date","contact":"link: contacts","notes":"long"},
  "checks":{"value":"0 or more"},"defaults":{"followUp":"in 7 days"}}}
</script>
"checks": "1 to 5", "today or later", "after start" (a field), "3 to 20 characters". "defaults", for a new one: a value, "today", "me" (their name) or "last" (as before). Mini's forms check and keep drafts: write neither.
In the script (not async; Mini saves):
- const leads = mini.table("leads"); leads.all() -> copies, oldest first: id, createdAt, updatedAt and the fields. Empty is "" for text, null for a number, date or link, [] for a list or files. date is "YYYY-MM-DD", datetime "YYYY-MM-DDTHH:MM", yesno true or false, a link the other record's id (contacts.get(lead.contact) may be null).
- leads.get(id); leads.add({ company: "Acme" }) -> it; leads.update(id, { stage: "Won" }) sets only those; leads.remove(id) -> the record; leads.restore(record) is its Undo. A change's: leads.restore(was, saved), from get() before and update(); null: changed since, theirs stays. null or "" clears one not required; a choice keeps its word. People remove with mini.removeRecord("leads", id, (undo) => ...): it says what breaks. A "link!" to it stops that, so a table of parts (comments, lines, payments, history) says "partOf": "lead", its "link!" field: they go and come back with it.
- add and update throw an Error saying what does not fit: show err.message. Your own form saves with leads.update(id, values, opened), the record as it opened: what others changed stays.
- Work that comes back (the rent): "repeats": "repeat: due | outcome" in a table with a status or a yesno "done". First the date that moves on, then what the next starts without. It is a choice of ${REPEAT_OPTIONS.map((o) => `"${o}"`).join(", ")}. Mini adds the next once one is finished: show open ones apart. table.next(id) -> the one that followed, or null.
- What a stage does by itself, beside "fields": "rules": {"stage: Won": {"owner": "me", "followUp": "in 3 days", "note?": "Call"}} ("?": if empty; "me": who changed it; also "same as askedBy", "2 days before due"). Mini says why, with Undo. leads.why(id) -> { text, undo() } or null, for its page.
${STEPS_BUILD_TEXT}
- leads.onChange(render): after every change, by anyone: never call it yourself. A table holds ${RECORD_LIMITS.rows.toLocaleString("en")} records: call all() once a redraw.
- Show a long text with el.append(mini.long(lead.notes)): headings, lists, links, names.
- leads.examples([{ company: "Birch Dental", stage: "Talking" }]) shows examples until the person has a record of their own: demo: true, never saved. Give 4 to 8 that differ, linked tables first, with ids. A log (check-ins, payments, changes) has up to 300, over the last two months, so charts and streaks have something to show; never with add().
${FILES_BUILD_TEXT}
- Mini's Records button imports, exports and backs up: write none.
${OPEN_RECORD_BUILD_TEXT}
${RECORD_LINK_TEXT}
- Never store a total. Worked out in a record: "total": "worked: price times amount" (or plus, minus, divided by, joined with; "today days until due"; "terms days after sent" is a date). Of a list: leads.total("value", list) -> { sum, average, text: "1,240 (2 have no value)" }. leads.reason(lead, "total") -> why it is empty: show that. No settings in a table, no records in localStorage. On a "storage" event load() the settings and redraw, saving nothing. Changing an app: a new field is empty on old records, a word taken out of a choice stays; to rename one, change "fields" and add beside it "moved": {"mobile": "phone: text"} (new name: old name and type): its values stay. Another type keeps what fits it.
- Mini lets the person share the records with their workspace, at the top or in an empty <div data-mini-team></div>: write no sharing or sign-in, never say only they see them. A shared record also has addedBy (a name) and mine: a "Mine" filter is r.mine !== false. Declare neither.
${NEEDS_BUILD_TEXT}
- mini.people() -> [{ name, me }], who uses the shared records, or []. Suggest these (<datalist>) for who does it, as text.
- A record's page has buttons for mini.comments("leads", id) -> { count, open(), hand?, history? }: "Comment", "Hand over", "History"; of mini.links("leads", id) -> { task, approval, board?(), approve?(), answer?() }: "Add to the Board", "Ask for approval", "Answer", beside task.column, approval.state ("asked", "approved", "changes") and approval.lines (who answered); of mini.reminder("leads", id) -> { line, remind?() }: "Reminders", beside line. Each can be null. mini.handed((table, id, name) => ...) runs after: put name in who does it (null: taken back). Call mini.viewing("leads", id) as it opens, mini.viewing() on close.
${MADE_LINKS_BUILD_TEXT}`;

/** What is wrong with an app's tables: the declaration itself, and uses in the script that it does not cover. */
export function tableProblems(html: string, script: string): string[] {
  const read = readTables(html);
  const out = [...read.problems];
  const known = new Set(read.tables.map((t) => t.name));
  const uses = TABLE_USE.test(script);
  if (FILE_USE.test(script) && !hasFiles(read.tables)) out.push('The script uses mini.keepFile(), mini.fileUrl() or mini.viewFile(), but no table has a field of type "file" or "files". Declare one, like "receipt": "file".');
  if (uses && !read.declared) {
    out.push(`The script uses mini.table(), but the page declares no tables. Add <script type="application/json" ${TABLES_ATTR}>{ "<table>": { "one": "...", "title": "...", "fields": { ... } } }</script> before the app's script.`);
    return out;
  }
  if (read.problems.length === 0) {
    for (const m of script.matchAll(/(?<![\w$.])mini\s*\.\s*table\s*\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|`([^`$\n]*)`)\s*\)/g)) {
      const name = m[1] ?? m[2] ?? m[3] ?? "";
      if (!known.has(name.toLowerCase())) out.push(`The script uses mini.table("${plain(name, 40)}"), which the ${TABLES_ATTR} block does not declare.`);
    }
  }
  if (read.declared && read.tables.length > 0 && !uses) out.push("The page declares tables, but the script never calls mini.table(), so nothing is kept in them.");
  return [...new Set(out)];
}

// ---- checking a value: shared by the page and the worker --------------------------------------------

/** The records of a table, and the quick way to one by its id where there is one. */
type RowList = Iterable<AppRecord> & { get?(id: string): AppRecord | undefined };
type Rows = (table: string) => RowList;
/** Who has a value that only one record may have, other than the record `but`. */
type Held = (f: TableField, value: unknown, but?: string) => AppRecord | undefined;

/**
 * What both sides do with a record, so the page and the Agent keep the same rules. Everything that does not fit is an
 * Error whose message is a plain sentence for the person. Serialised into both.
 */
export function recordTools(limits: typeof RECORD_LIMITS, rules: RepeatRules | null = null, acts: RuleTools | null = null, plainer: typeof plainLong | null = plainLong, words: readonly string[] | null = null, steps: StepRules | null = null) {
  /** A field as a person reads it: its label, else its name in words. */
  const say = (f: string | Pick<TableField, "name" | "label">) =>
    typeof f !== "string" && f.label ? f.label : (typeof f === "string" ? f : f.name).replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase();
  const two = (n: number) => String(n).padStart(2, "0");
  // The number of a record, for Mini alone to set, and the one its owner had for it before it was shared (sdk/js/src/teamNumbers.ts).
  const noMark = "~:no";
  const askMark = "~:ask";
  const or = (list: string[]) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`);
  const text = (v: unknown, max: number, lines: boolean): string => {
    let out = "";
    for (const ch of String(v)) {
      const c = ch.codePointAt(0) ?? 0;
      out += (c < 32 && !(lines && (c === 10 || c === 9))) || c === 127 ? " " : ch;
    }
    return (lines ? out : out.replace(/\s+/g, " ")).trim().slice(0, max);
  };
  const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
  const empty = (f: TableField): unknown =>
    f.type === "choice" ? (f.options?.[0] ?? "") : f.type === "yesno" ? false : f.type === "list" || f.many ? [] : f.type === "number" || f.type === "date" || f.type === "datetime" || f.type === "link" || f.type === "file" || f.type === "record" ? null : "";
  /** A long text without its marks (sdk/types/plainLong.ts). Nothing in the page makes it plain where no table has one. */
  const plain = (v: unknown, file?: boolean): string => (plainer ? plainer(String(v ?? ""), file) : String(v ?? ""));
  const title = (t: TableSpec, r: Record<string, unknown>): string => {
    const v = plainer && typeof r[t.title] === "string" && t.fields.some((f) => f.name === t.title && f.type === "long") ? plain(r[t.title]) : r[t.title];
    // A record named after a record of another app says that one's name.
    return v === null || v === undefined ? "" : text(typeof v === "object" && !Array.isArray(v) ? ((v as { name?: unknown }).name ?? "") : v, 120, false);
  };
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

  /** Of records that come back, the newest of each row of them (`nextId`): what was finished before it goes by the same name and is another time. */
  const newest = (t: TableSpec, rows: AppRecord[]): AppRecord[] => {
    if (!rules || !t.repeats) return rows;
    const last = new Map<string, { n: number; r: AppRecord }>();
    for (const r of rows) {
      const m = /^(.+)_r(\d{1,6})$/.exec(r.id), first = m?.[1] ?? r.id, n = Number(m?.[2] ?? 1);
      if (n > (last.get(first)?.n ?? 0)) last.set(first, { n, r });
    }
    // In a copy of an app its records have new ids, which say nothing of what came after what: the only one still to do is the one meant.
    const plan = t.repeats, titles = new Map<string, AppRecord[]>();
    for (const { r } of last.values()) {
      const k = title(t, r).trim().toLowerCase() || r.id, had = titles.get(k);
      if (had) had.push(r); else titles.set(k, [r]);
    }
    return Array.from(titles.values()).flatMap((alike) => {
      const open = alike.length < 2 ? alike : alike.filter((r) => !plan.done.includes((r as Record<string, unknown>)[plan.status] as string | boolean));
      return open.length === 1 ? open : alike;
    });
  };
  /** The record `wanted` names: its id, or its title when only one record has it. */
  const pick = (t: TableSpec, rows: RowList, wanted: unknown): AppRecord => {
    const key = text(wanted ?? "", 200, false);
    if (!key) throw new Error(`Say which ${t.one}.`);
    const direct = rows.get?.(key);
    if (direct) return direct;
    // Ids first: reading every title of a large table is what takes time.
    if (!rows.get) for (const r of rows) if (r.id === key) return r;
    const numbered = t.fields.some((f) => f.works?.op === "numbered");
    const all: AppRecord[] = [];
    for (const r of rows) {
      // A number is one record's alone: "INV-0042", with or without the name behind it.
      if (numbered && numberOf(t, r) && (same(numberOf(t, r), key) || same(called(t, r), key))) return r;
      if (same(title(t, r), key)) all.push(r);
    }
    const named = newest(t, all);
    if (named.length > 1) throw new Error(`There are ${named.length} ${t.many} called "${key}". Use the id of the right one.`);
    const only = named[0];
    if (!only) throw new Error(`There is no ${t.one} called "${key}".`);
    return only;
  };

  const day = (v: unknown): string | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(String(v).trim());
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? `${m[1]}-${m[2]}-${m[3]}` : null;
  };

  /** A box for a date takes "26" for the year 26: nobody means that one. */
  const century = (v: unknown): string => String(v).trim().replace(/^00(\d\d)(?=-)/, (_, y: string) => `${Number(y) < 70 ? 20 : 19}${y}`);
  /** `whole`: words that do not fit are refused rather than cut. */
  const value = (tables: TableSpec[], f: TableField, v: unknown, rowsOf: Rows, whole = false): unknown => {
    const name = say(f);
    const fits = (words: string, max: number, what = `The ${name}`) => {
      if (whole && words.length > max) throw new Error(`${what} can have up to ${max.toLocaleString("en-US")} characters. This has ${words.length.toLocaleString("en-US")}.`);
      return words.slice(0, max);
    };
    if (f.type === "number") {
      let s = typeof v === "number" ? String(v) : String(v).replace(/[\s$€£₹]/g, "").replace(/^−/, "-");
      const comma = s.lastIndexOf(",");
      // "12,50" and "1.234,50" are written with a decimal comma. One comma before three digits parts thousands, as in "1,234", and so do several.
      if (comma >= 0) s = comma > s.lastIndexOf(".") && s.indexOf(",") === comma && (s.includes(".") || !/^[-+]?[1-9]\d{0,2},\d{3}$/.test(s)) ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
      const n = s ? Number(s) : Number.NaN;
      if (!Number.isFinite(n)) throw new Error(`The ${name} must be a number.`);
      return n;
    }
    if (f.type === "yesno") {
      if (typeof v === "boolean") return v;
      const s = String(v).trim().toLowerCase();
      if (["yes", "true", "1", "on"].includes(s)) return true;
      if (["no", "false", "0", "off"].includes(s)) return false;
      throw new Error(`The ${name} must be yes or no.`);
    }
    if (f.type === "date") {
      const d = v instanceof Date && !Number.isNaN(v.getTime()) ? `${v.getFullYear()}-${two(v.getMonth() + 1)}-${two(v.getDate())}` : day(century(v));
      if (!d) throw new Error(`The ${name} must be a date like 2026-03-31.`);
      return d;
    }
    if (f.type === "datetime") {
      const s = v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString() : typeof v === "number" ? new Date(v).toISOString() : century(v);
      const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::[\d.]+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
      if (!m || !day(m[1])) throw new Error(`The ${name} must be a date and time like 2026-03-31T14:30.`);
      if (!m[4]) return `${m[1]}T${m[2]}:${m[3]}`;
      const d = new Date(s);
      return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
    }
    if (f.type === "choice") {
      const found = (f.options ?? []).find((o) => same(o, String(v))) ?? f.was?.[String(v)];
      if (typeof found !== "string") throw new Error(`"${text(v, 60, false)}" is not ${/^[aeiou]/i.test(name) ? "an" : "a"} ${name}. Use ${or(f.options ?? [])}.`);
      return found;
    }
    if (f.type === "link") {
      const t = tables.find((o) => o.name === f.table);
      if (!t) throw new Error(`The ${name} cannot be set.`);
      return pick(t, rowsOf(t.name), v && typeof v === "object" ? (v as { id?: unknown }).id : v).id;
    }
    if (f.type === "record") {
      // Words are a name, unless they start with a ref; a ref may have its name behind it.
      const said = typeof v === "string" ? /^([a-z0-9-]+(?:\.[a-z0-9-]+)+\/[a-z][a-zA-Z0-9-]{0,39}\/\S{1,100})(?:\s+(.+))?$/.exec(v.trim()) : null;
      const k = (typeof v === "object" ? v : said ? { ref: said[1], name: said[2] } : { name: v }) as { ref?: unknown; name?: unknown };
      const ref = typeof k.ref === "string" && /^[a-z0-9.-]{3,100}\/[a-z][a-zA-Z0-9-]{0,39}\/[^\s/][^\s]{0,99}$/.test(k.ref) ? k.ref : "";
      const called = fits(text(k.name ?? "", Number.POSITIVE_INFINITY, false), 200);
      if (!ref && !called) throw new Error(`Say which ${name}.`);
      return { ref, name: called };
    }
    if (f.type === "file" && f.many) {
      const all = (Array.isArray(v) ? v : [v]).map((k) => value(tables, { ...f, many: undefined }, k, rowsOf, whole) as { id: string });
      const once = all.filter((k, i) => all.findIndex((o) => o.id === k.id) === i);
      if (whole && once.length > limits.files) throw new Error(`The ${name} can hold up to ${limits.files}. This has ${once.length}.`);
      return once.slice(0, limits.files);
    }
    if (f.type === "file") {
      const k = (typeof v === "object" ? v : {}) as { id?: unknown; name?: unknown; type?: unknown; size?: unknown };
      if (typeof k.id !== "string" || !/^[a-z0-9]{8,40}$/.test(k.id)) throw new Error(`The ${name} must be a file, kept with mini.keepFile() first.`);
      return { id: k.id, name: text(k.name ?? "File", 120, false), type: text(k.type ?? "", 100, false), size: typeof k.size === "number" ? k.size : 0 };
    }
    if (f.type === "list") {
      const items = (Array.isArray(v) ? v : String(v).split(/[,\n]/)).map((i) => fits(text(i, Number.POSITIVE_INFINITY, false), limits.text, `Each of the ${name}`)).filter(Boolean);
      if (whole && items.length > limits.list) throw new Error(`The ${name} can hold up to ${limits.list}. This has ${items.length}.`);
      return items.slice(0, limits.list);
    }
    if (f.type === "email") {
      const s = text(v, 254, false);
      if (!/^[^\s@]+@[^\s@]+$/.test(s)) throw new Error(`The ${name} must be an email address, like name@example.com.`);
      return s;
    }
    if (typeof v === "object") throw new Error(`The ${name} must be text.`);
    return fits(text(v, Number.POSITIVE_INFINITY, f.type === "long"), f.type === "long" ? limits.long : limits.text);
  };

  const placesOf = (n: number) => {
    const [digits, tens] = String(n).split("e");
    return Math.max(0, (digits?.split(".")[1] ?? "").length - Number(tens ?? 0));
  };
  /** 0.1 + 0.2 is 0.3: a sum has no more places than what went into it. */
  const near = (n: number, most: number) => (most < 13 ? Number(n.toFixed(most)) : n);
  /** What never ends (10 / 3) is rounded only as it is shown, so a sum that goes on from it stays right. */
  const shown = (v: unknown) => {
    if (typeof v !== "number" || Number.isInteger(v) || String(Math.abs(v)).replace(/e.*$/, "").replace(".", "").replace(/^0+/, "").length < 15) return v;
    return Math.abs(v) >= 1 ? Number(v.toFixed(2)) : Number(v.toPrecision(4));
  };
  /** One of `words`, with the names of fields in it as the app shows them. */
  const because = (at: number, names: readonly string[]) => (words?.[at] ?? "–").replace("{0}", () => names.map((n) => n.charAt(0).toLocaleUpperCase() + n.slice(1)).join(words?.[6] ?? ", "));
  /**
   * The fields that work themselves out (worked.ts), each with its value and, where it has none, why in a few words ("Price is
   * empty"). The one place where that is done, for the page, the Agent, jobs and what is saved as a spreadsheet. `only`: just that field.
   */
  const sums = (t: Pick<TableSpec, "fields">, r: Record<string, unknown>, only?: string) => {
    const got = new Map<string, { v: unknown; why: string; lacks: string[] }>();
    const now = new Date();
    const midnight = (v: unknown) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(typeof v === "string" ? v : "");
      return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    };
    /** So many days or months from a day; the 31st of a shorter month is its last day. */
    const shift = (day: number, by: number, months: boolean): string | null => {
      const d = new Date(day);
      if (months) {
        const date = d.getUTCDate();
        d.setUTCDate(1);
        d.setUTCMonth(d.getUTCMonth() + by);
        d.setUTCDate(Math.min(date, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
      } else d.setUTCDate(d.getUTCDate() + by);
      const year = d.getUTCFullYear();
      return year >= 1000 && year <= 9999 ? d.toISOString().slice(0, 10) : null;
    };
    const name = (f: string) => say(t.fields.find((x) => x.name === f) ?? f);
    const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
    // One of `words` (workWords.ts) in an app in another language, else the English text.
    const told = (at: number, en: string, ...of: string[]) => (words ? because(at, of) : en);
    const side = (s: WorkSide): { v: unknown; why: string; lacks: string[] } => {
      if ("number" in s) return { v: s.number, why: "", lacks: [] };
      if ("today" in s) return { v: `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`, why: "", lacks: [] };
      const f = t.fields.find((x) => x.name === s.field);
      if (!f) return { v: null, why: told(1, `${upper(name(s.field))} is not kept here any more`, name(s.field)), lacks: [] };
      return f.works ? of(f.name, f.works) : { v: r[f.name], why: "", lacks: blank(r[f.name]) ? [f.name] : [] };
    };
    const of = (field: string, w: Work): { v: unknown; why: string; lacks: string[] } => {
      const had = got.get(field);
      if (had) return had;
      if (w.op === "numbered") {
        // A copy that the app holds has it under the field's name only.
        const no = r[noMark] ?? r[field];
        const given = { v: typeof no === "string" ? no : "", why: no ? "" : r.demo === true ? "An example has no number" : "It gets its number when Mini reaches the workspace", lacks: [] };
        got.set(field, given);
        return given;
      }
      const { a, op, b }: Sum = w;
      const x = side(a);
      const y = side(b);
      let v: unknown = null;
      let why = "";
      if (op === "joined with") v = [x.v, y.v].filter((p) => !blank(p)).map((p) => String(shown(p))).join(" ");
      else if (op === "days until") {
        const from = midnight(x.v);
        const to = midnight(y.v);
        if (from !== null && to !== null) v = Math.round((to - from) / 86_400_000);
      } else if (op === "days after" || op === "days before" || op === "months after") {
        const from = midnight(y.v);
        if (typeof x.v === "number" && from !== null) {
          v = shift(from, Math.round(op === "days before" ? -x.v : x.v), op === "months after");
          if (v === null) why = told(5, "That date is too far away");
        }
      } else if (typeof x.v === "number" && typeof y.v === "number") {
        const most = Math.max(placesOf(x.v), placesOf(y.v));
        const n = op === "plus" ? near(x.v + y.v, most) : op === "minus" ? near(x.v - y.v, most) : op === "times" ? near(x.v * y.v, placesOf(x.v) + placesOf(y.v)) : x.v / y.v;
        if (Number.isFinite(n)) v = n + 0;
        else why = op === "divided by" && y.v === 0 ? ("field" in b ? told(2, `${upper(name(b.field))} is 0, and nothing can be divided by 0`, name(b.field)) : told(3, "Nothing can be divided by 0")) : told(4, "The answer is too large");
      }
      const lacks = blank(v) ? [...new Set([...x.lacks, ...y.lacks])] : [];
      if (blank(v) && !why) {
        const empty = lacks.map(name);
        why = x.why || y.why || (empty.length ? told(0, upper(empty.length > 1 ? `${empty.slice(0, -1).join(", ")} and ${empty[empty.length - 1]} are empty` : `${empty[0]} is empty`), ...empty) : "");
      }
      const out = { v, why: blank(v) ? why : "", lacks };
      got.set(field, out);
      return out;
    };
    for (const f of t.fields) if (f.works && (only === undefined || f.name === only)) of(f.name, f.works);
    return got;
  };
  /** The number of a record, "" while it has none or its table gives none. */
  const numberOf = (t: Pick<TableSpec, "fields">, r: Record<string, unknown>): string => {
    const f = t.fields.find((x) => x.works?.op === "numbered");
    const no = f && (r[noMark] ?? r[f.name]);
    return typeof no === "string" ? no : "";
  };
  /** What Mini says of a record: its number before its name, "INV-0042 Harbor Coffee". */
  const called = (t: TableSpec, r: Record<string, unknown>): string => `${numberOf(t, r)} ${title(t, r)}`.trim();
  /** How the records of a table are numbered: the text of one, and what a text says. Null for a table without numbers. */
  const numbers = (t: Pick<TableSpec, "fields">) => {
    const w = t.fields.find((x) => x.works?.op === "numbered")?.works;
    if (w?.op !== "numbered") return null;
    /** Each year has numbers of its own where the lead says the year. */
    const lead = (at: number) => w.lead.replace("YYYY", String(new Date(at).getFullYear()));
    const read = (no: unknown): { lead: string; n: number } | null => {
      const m = /^(.*?)(\d{1,12})$/s.exec(typeof no === "string" ? no : "");
      return m ? { lead: m[1] ?? "", n: Number(m[2]) } : null;
    };
    return { lead, read, first: w.first, text: (lead: string, n: number) => `${lead}${String(n).padStart(w.width, "0")}` };
  };
  /**
   * Numbers for a person's own records: each of `all` that has none gets the next, oldest first, and of two with the same one the
   * later. `high`: the highest that was ever given, by lead, so that one that was removed never comes again; it is moved on here.
   * Answers the records that changed. Shared records get theirs from the workspace instead (sdk/js/src/teamNumbers.ts).
   */
  const giveNumbers = (t: TableSpec, all: readonly AppRecord[], high: Record<string, number>): AppRecord[] => {
    const by = numbers(t);
    if (!by) return [];
    const taken = new Set<string>();
    const want: AppRecord[] = [];
    for (const r of Array.from(all).sort(order)) {
      const no = r[noMark];
      const at = by.read(no);
      if (at) high[at.lead] = Math.max(high[at.lead] ?? 0, at.n);
      if (r.demo === true) continue;
      if (typeof no === "string" && no && !taken.has(no)) taken.add(no);
      else want.push(r);
    }
    return want.map((r) => {
      const lead = by.lead(r.createdAt || Date.now());
      const n = Math.max((high[lead] ?? by.first - 1) + 1, by.first);
      high[lead] = n;
      const { [askMark]: _ask, ...rest } = r;
      return { ...rest, [noMark]: by.text(lead, n) } as AppRecord;
    });
  };
  /** The record with the fields that work themselves out filled in; the same record when its table has none. Nothing here goes into what is kept. */
  const work = <R extends Record<string, unknown>>(t: Pick<TableSpec, "fields">, r: R): R => {
    if (!t.fields.some((f) => f.works)) return r;
    const got = sums(t, r);
    return { ...r, ...Object.fromEntries(t.fields.flatMap((f) => (f.works ? [[f.name, shown(got.get(f.name)?.v)]] : []))) };
  };
  /** Why a field that works itself out is empty in this record, in a few words; "" when it is not, or when it is another field. */
  const unworked = (t: Pick<TableSpec, "fields">, r: Record<string, unknown>, field: string): string => sums(t, r, field).get(field)?.why ?? "";
  /**
   * What the numbers of one field come to over these records, which have their worked-out fields filled in. `missing`: how many have
   * none. It only ever counts what it is given, so nobody gets a sum of records they do not see.
   */
  const total = (field: string, list: Iterable<Record<string, unknown>>) => {
    let most = 0;
    let sum = 0;
    let lost = 0;
    let least: number | null = null;
    let largest: number | null = null;
    let count = 0;
    let missing = 0;
    for (const r of list) {
      const v = r[field];
      if (typeof v !== "number" || !Number.isFinite(v)) {
        missing++;
        continue;
      }
      count++;
      most = Math.max(most, placesOf(v));
      // What a long sum would lose at its end is kept beside it (Neumaier).
      const next = sum + v;
      lost += Math.abs(sum) >= Math.abs(v) ? sum - next + v : v - next + sum;
      sum = next;
      least = least === null || v < least ? v : least;
      largest = largest === null || v > largest ? v : largest;
    }
    const whole = near(sum + lost, most);
    const fine = Number.isFinite(whole);
    return { sum: fine ? whole + 0 : null, average: count && fine ? near(whole / count, Math.max(most, 2)) : null, lowest: least, highest: largest, count, missing };
  };
  /** Whether the numbers of a field are worth adding up, better averaged (a rating, days left, the price of one), or neither (a year, a number that is a name). */
  const adding = (t: Pick<TableSpec, "fields">, f: TableField): "sum" | "average" | "" => {
    const name = f.type === "number" ? say(f.name) : "";
    if (!name || /^(year|month|order|position|rank|index|number|phone|zip|postcode|latitude|longitude)$|\b(id|no|nr)$/.test(name)) return "";
    if (f.works?.op === "days until" || f.works?.op === "divided by" || /\b(rating|score|stars|grade|age|percent|percentage|rate|temp|temperature|weight|height|level|speed|average)\b/.test(name)) return "average";
    const each = /\b(price|cost|fee)\b/.test(name) && t.fields.some((o) => o.works?.op === "times" && "field" in o.works.a && "field" in o.works.b && [o.works.a.field, o.works.b.field].includes(f.name));
    return each ? "average" : "sum";
  };
  /** Choices that are all kinds of money, whatever the field is called: "EUR", "₹", "USD ($)". */
  const moneys = (options: readonly string[] | undefined) => {
    const known = new Intl.DisplayNames("en", { type: "currency", fallback: "none" });
    return (options?.length ?? 0) > 1 && options?.every((o) => { const m = /^(?:\p{Sc}|([A-Z]{3})(?:\s*\(?\p{Sc}\)?)?|\p{Sc}\s*\(?([A-Z]{3})\)?)$/u.exec(o.trim()), code = m?.[1] ?? m?.[2]; return m !== null && (!code || known.of(code) !== undefined); }) === true;
  };
  /** The field that says which money a record's amounts are in, where an app keeps more than one kind. */
  const moneyIn = (t: Pick<TableSpec, "fields">) => t.fields.find((f) => ["choice", "text"].includes(f.type) && !f.works && ([f.name, f.label ?? ""].some((n) => /(?:currency|währung|waehrung|devise|moneda|moeda|valuta|waluta|para ?birimi|валюта|mata ?uang|loại tiền|tiền tệ|मुद्रा|நாணயம்|కరెన్సీ|عملة|通貨|통화|币种|货币)$/i.test(n.trim())) || moneys(f.options)));
  /** Whether a number is an amount of money: not how many, how long or how good. */
  const isMoney = (t: Pick<TableSpec, "fields">, f: TableField, deep = 0): boolean => /price|amount|cost|total|value|fee|budget|sum|paid|pay|revenue|income|expense|salary|rent|bill|invoice|deposit|balance|spen[dt]|charge|tax|preis|betrag|kosten|summe|umsatz|gebühr|miete|rechnung|prix|montant|co[uû]t|valeur|loyer|facture|precio|importe|monto|valor|factura|pre[cç]o|custo|fatura|prezzo|importo|fattura|bedrag|prijs|pris(?!m|o)|belopp|kostnad|cena|kwota|koszt|fiyat|tutar|ücret|цен|сумм|стоим|harga|biaya|giá|tiền|कीमत|राशि|मूल्य|விலை|தொகை|ధర|సొమ్ము|سعر|مبلغ|تكلفة|金額|価格|料金|费用|金额|价|가격|금액|비용/i.test(`${f.name} ${f.label ?? ""}`)
    || (deep < 8 && !!f.works && f.works.op !== "days until" && f.works.op !== "numbered" && [f.works.a, f.works.b].some((x) => { const o = "field" in x ? t.fields.find((y) => y.name === x.field) : undefined; return o?.type === "number" && isMoney(t, o, deep + 1); }));
  /** What each currency comes to, the most used first: "250 EUR", "4,000 INR". Empty where the amounts are in one, for only those are one number. */
  const apart = (t: Pick<TableSpec, "fields">, f: TableField, list: readonly Record<string, unknown>[], figure = (got: ReturnType<typeof total>) => got.sum, lang?: string): string[] => {
    const by = f.type === "number" && isMoney(t, f) ? moneyIn(t) : undefined, kinds = new Map<string, { name: string; of: Record<string, unknown>[] }>();
    if (!by) return [];
    for (const r of list) {
      if (typeof r[f.name] !== "number") continue;
      const name = String(r[by.name] ?? "").trim(), had = kinds.get(name.toLowerCase());
      if (had) had.of.push(r); else kinds.set(name.toLowerCase(), { name, of: [r] });
    }
    return kinds.size < 2 ? [] : [...kinds.values()].sort((a, b) => b.of.length - a.of.length || (a.name < b.name ? -1 : 1))
      .map((k) => `${figure(total(f.name, k.of))?.toLocaleString(lang, { maximumFractionDigits: 10 }) ?? "–"} ${k.name}`.trim());
  };
  /** In place of a total that is none, in an app that is not in English: why, or only the sign for it where Mini has no words of its language. */
  const noTotal = (f: TableField, got: { count: number }): string => (words ? because(got.count > 0 ? 4 : 0, [say(f)]) : "–");
  /** A total in words: "1,240", and how many have none: "1,240 (2 have no price)". */
  const totalWords = (f: TableField, got: { sum: number | null; count: number; missing: number }, each: readonly string[] = []): string => {
    if (got.count === 0) return `No ${say(f)} yet`;
    return `${each.length > 0 ? each.join(", ") : got.sum === null ? "Too large to add up" : got.sum.toLocaleString(undefined, { maximumFractionDigits: 10 })}${got.missing > 0 ? ` (${got.missing.toLocaleString()} ${got.missing === 1 ? "has" : "have"} no ${say(f)})` : ""}`;
  };
  /** What a table of the app's own script can ask about its numbers, in the page and in a job. */
  const counting = (t: TableSpec, all: () => AppRecord[]) => {
    // An app in another language gets the number and what is empty, with none of these English words around them (builder-app-languages.md).
    const lang = (globalThis as { document?: { documentElement?: { lang?: string } } }).document?.documentElement?.lang ?? "";
    // A job has no page to ask, so there the words it was given say it.
    const english = !words && (!lang || /^en\b/i.test(lang));
    return {
      /** What a number field comes to over some of the records, or all of them. */
      total: (field: unknown, list?: unknown) => {
        const f = t.fields.find((x) => x.name === field && x.type === "number");
        if (!f) throw new Error(`The ${t.many} have no number called "${String(field)}".`);
        const rows = Array.isArray(list) ? list : all(), got = total(f.name, rows), each = apart(t, f, rows);
        // Euros and rupees are no number together: the words say what each comes to.
        if (each.length > 0) return { ...got, sum: null, average: null, lowest: null, highest: null, text: english ? totalWords(f, got, each) : each.join(", ") };
        return { ...got, text: english ? totalWords(f, got) : got.count > 0 && got.sum !== null ? got.sum.toLocaleString(undefined, { maximumFractionDigits: 10 }) : noTotal(f, got) };
      },
      /** Why a field that is worked out is empty in this record, or "". */
      reason: (record: unknown, field: unknown) => {
        if (!record || typeof record !== "object") return "";
        if (english || words) return unworked(t, record as AppRecord, String(field));
        const got = sums(t, record as AppRecord, String(field)).get(String(field));
        return !got?.why ? "" : got.lacks.length > 0 ? `${got.lacks.map((n) => say(t.fields.find((f) => f.name === n) ?? n)).join(", ")}: –` : "–";
      },
    };
  };
  /** Throws when `name` is a field that works itself out: what someone gives for it would be lost without a word. */
  const settable = (t: TableSpec, name: string) => {
    const f = t.fields.find((x) => x.name === name);
    if (f?.works?.op === "numbered") throw new Error(`Mini gives each ${t.one} its ${say(f)}, once, so it cannot be set.`);
    if (f?.works) throw new Error(`The ${say(f)} of ${/^[aeiou]/i.test(t.one) ? "an" : "a"} ${t.one} is worked out from its other fields, so it cannot be set.`);
  };

  // ---- A field that changed (docs/design/builder-updates.md, "When a field changes") ----
  // Two values stand beside a field in the record, for Mini alone. `~name`: what was put in while the field was of another kind, for as
  // long as nobody puts in something else. `~~name`: what stood under the field's old name when this value was last read or written, so
  // that a change made since by someone with the earlier version is seen as one.
  const kept = (name: string) => `~${name}`;
  const mark = (name: string) => `~~${name}`;
  const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  /** What stands for a value: short ones as they are, long ones by their length and a sum. */
  const sign = (v: unknown): string => {
    const s = JSON.stringify(v ?? null);
    if (s.length <= 40) return s;
    let sum = 7;
    for (let i = 0; i < s.length; i++) sum = (Math.imul(sum, 31) + s.charCodeAt(i)) | 0;
    return `${s.length}:${sum}`;
  };
  /** Whether `v` is a record of another app: `{ ref, name }`. */
  const far = (v: unknown): boolean => !!v && typeof v === "object" && typeof (v as { ref?: unknown }).ref === "string";
  /** Whether `v` is kept the way the kind of `f` keeps a value. */
  const native = (f: TableField, v: unknown): boolean =>
    f.type === "number" ? typeof v === "number" : f.type === "yesno" ? typeof v === "boolean" : f.type === "list" ? Array.isArray(v)
      : f.type === "file" || f.type === "record" ? !!v && typeof v === "object" && Array.isArray(v) === !!f.many && far(v) === (f.type === "record")
        : f.type === "date" ? /^\d{4}-\d\d-\d\d$/.test(typeof v === "string" ? v : "") : f.type === "datetime" ? /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(typeof v === "string" ? v : "")
          : typeof v === "string";
  /** `v`, put in as another kind, as a value of `f`. Undefined when it cannot be one: it is never guessed at. */
  const turn = (f: TableField, v: unknown): unknown => {
    if (v === undefined || native(f, v)) return v;
    if (blank(v)) return f.type === "choice" ? "" : empty(f);
    // One file and several of them: the one is the first of several, and several show the first as the one.
    if (f.type === "file" && typeof v === "object" && !far(v)) return f.many ? [v] : native({ ...f, many: true }, v) ? (v as unknown[])[0] : undefined;
    if (f.type === "file" || (typeof v === "object" && !Array.isArray(v) && !far(v))) return undefined;
    // A record of another app reads as its name, and a name can stand where one is looked for.
    if (f.type === "record" ? typeof v !== "string" : far(v) && f.type !== "text" && f.type !== "long" && f.type !== "list") return undefined;
    const said = far(v) ? String((v as { name?: unknown }).name ?? "") : Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);
    // A word that is none of the choices shows as it is, as one that can no longer be chosen does.
    if (f.type === "choice") return said;
    // "12 kg", "+44 20" and "1,5" are not numbers that everyone reads the same way.
    if (f.type === "number" && !/^[$€£₹]?\s*-?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{2,3})*,\d{3})(?:\.\d+)?$/.test(said.trim())) return undefined;
    if ((f.type === "yesno" || f.type === "date" || f.type === "datetime") && typeof v === "number" && !(f.type === "yesno" && (v === 0 || v === 1))) return undefined;
    try {
      return value([], f, f.type === "datetime" && /^\d{4}-\d\d-\d\d$/.test(said) ? `${said}T00:00` : said, () => [], true);
    } catch {
      return undefined;
    }
  };
  /** The value of `f` in what is kept, looking at the names it had before; undefined when nothing says one. */
  const found = (f: TableField, r: Record<string, unknown>, olds: readonly TableField[] = f.moved ?? []): unknown => {
    const own = r[f.name];
    const [old, ...older] = olds;
    const was = old && found(old, r, older);
    if (!old || was === undefined || (own !== undefined && r[mark(f.name)] === sign(was))) return own;
    // Both were fields of their own for a while: what was put in here is the later one.
    if (own !== undefined && r[mark(f.name)] === undefined && !blank(own) && !equal(own, empty(f))) return own;
    return turn(f, was) ?? empty(f);
  };
  /** Where a record holds more of `f` than its own value. */
  const beside = (f: TableField): string[] => [kept(f.name), mark(f.name), ...(f.moved ?? []).flatMap((o) => [o.name, mark(o.name)])];
  /**
   * What goes with the fields of `out` under the names they had before, and what no longer holds of them. Only for a field whose value is
   * another one than in `from`: a record that is saved for something else keeps every word that was put in. A value that an Undo puts
   * back has with it again what it had in `was`.
   */
  const along = (t: Pick<TableSpec, "fields">, out: Record<string, unknown>, from: Record<string, unknown> | null, was?: AppRecord): Record<string, unknown> => {
    for (const f of t.fields) {
      if (f.works || !(f.name in out)) continue;
      const olds = f.moved ?? [];
      for (const k of beside(f)) delete out[k];
      if (from && equal(out[f.name], from[f.name])) continue;
      if (was && equal(out[f.name], was[f.name])) {
        for (const k of beside(f)) if (was[k] !== undefined) out[k] = was[k];
        continue;
      }
      const said = from?.[kept(f.name)];
      if (from && !blank(said)) {
        // Several files, kept by a later version of the app, where this one shows the first: only that one changes, the others stay.
        const id = (k: unknown) => (k as { id?: unknown } | null)?.id;
        const others = f.type === "file" && !f.many && Array.isArray(said) ? said.filter((k) => id(k) !== undefined && id(k) !== id(from[f.name]) && id(k) !== id(out[f.name])) : [];
        out[kept(f.name)] = others.length > 0 ? [...(blank(out[f.name]) ? [] : [out[f.name]]), ...others].slice(0, limits.files) : null;
      }
      let here = f;
      for (const [i, old] of olds.entries()) {
        const v = turn(old, out[here.name]);
        // An old name that cannot say it keeps what it said, and the mark says that this value is the later one.
        const fits = v !== undefined && (equal(turn(here, v), out[here.name]) || (here.type === "record" && (old.type === "text" || old.type === "long")));
        out[old.name] = fits ? v : ((from && found(old, from, olds.slice(i + 1))) ?? empty(old));
        out[mark(here.name)] = sign(out[old.name]);
        if (!fits) break;
        here = old;
      }
    }
    return out;
  };

  /** The files of a field that holds several, after two changes to `was`; undefined where there is nothing to join, or too many. */
  const bothFiles = (f: TableField, was: unknown, mine: unknown, there: unknown): unknown[] | undefined => {
    if (!f.many || !Array.isArray(was) || !Array.isArray(mine) || !Array.isArray(there) || equal(was, there)) return undefined;
    const has = (list: unknown[], k: unknown) => list.some((o) => (o as { id?: unknown } | null)?.id === (k as { id?: unknown } | null)?.id);
    const out = [...there.filter((k) => has(mine, k) || !has(was, k)), ...mine.filter((k) => !has(was, k) && !has(there, k))];
    return out.length > limits.files ? undefined : out;
  };

  const oldNames = new WeakMap<object, Set<string>>();
  /** What stands in a record beside its fields, for Mini alone. */
  const aside = (r: Record<string, unknown>, t?: Pick<TableSpec, "fields">): string[] => {
    // Asked for every record at each redraw: which names are old ones is worked out once for each table.
    let olds = t && oldNames.get(t.fields);
    if (!olds) {
      olds = new Set((t?.fields ?? []).flatMap((f) => (f.moved ?? []).map((o) => o.name)));
      if (t) oldNames.set(t.fields, olds);
    }
    const found: string[] = [];
    for (const k in r) if (k.startsWith("~") || k === "_auto" || olds.has(k)) found.push(k);
    return found;
  };
  /** A record of its own for whoever asks: nothing they do to it reaches the one that is kept. With `t`, what works itself out is in it. */
  const copy = (r: AppRecord, t?: TableSpec): AppRecord => {
    const out: Record<string, unknown> = { ...(t ? work(t, r) : r) };
    if (t) for (const k of aside(out, t)) delete out[k];
    for (const k in out) {
      const v = out[k];
      if (v === null || typeof v !== "object") continue;
      // Most are lists of words. An app asks for every record at each redraw, and going through JSON for them is most of that.
      out[k] = Array.isArray(v) && v.every((x) => x === null || typeof x !== "object") ? v.slice() : JSON.parse(JSON.stringify(v));
    }
    // A record of another app put straight into a page's words reads as its name.
    for (const f of t?.fields ?? []) if (f.type === "record" && out[f.name]) Object.defineProperty(out[f.name], "toString", { value: function (this: { name?: unknown }) { return String(this.name ?? ""); } });
    return out as AppRecord;
  };
  /** A table kept by id, as `Rows` hands it out. */
  const over = (rows: Map<string, AppRecord>): RowList => ({ get: (k: string) => rows.get(k), [Symbol.iterator]: () => rows.values() });

  /**
   * Finds who has a unique value without reading the whole table for each record of an import. `note` hears of every record
   * that is kept; one that changed or went is not taken out, but looked at again before it counts.
   */
  const holder = (t: TableSpec, rows: () => Map<string, AppRecord>) => {
    const only = t.fields.filter((f) => f.unique);
    let seen: Map<string, string[]> | null = null;
    const key = (f: TableField, v: unknown) => `${f.name}:${String(v).trim().toLowerCase()}`;
    const put = (r: AppRecord) => {
      for (const f of only) {
        if (blank(r[f.name])) continue;
        const ids = seen?.get(key(f, r[f.name]));
        if (!ids) seen?.set(key(f, r[f.name]), [r.id]);
        else if (!ids.includes(r.id)) ids.push(r.id);
      }
    };
    const find: Held = (f, v, but) => {
      if (!seen) {
        seen = new Map();
        for (const r of rows().values()) put(r);
      }
      for (const id of seen.get(key(f, v)) ?? []) {
        const r = rows().get(id);
        if (r && id !== but && same(String(r[f.name]), String(v))) return r;
      }
      return undefined;
    };
    return {
      find,
      note: (r: AppRecord) => {
        if (seen) put(r);
      },
      again: () => {
        seen = null;
      },
    };
  };

  /** Why `r` cannot go: records of other tables that must have one ("link!") still point at it. "" when nothing does. */
  const needed = (tables: TableSpec[], t: TableSpec, r: AppRecord, rowsOf: Rows): string => {
    const has: string[] = [];
    let all = 0;
    for (const other of tables) {
      const links = other.name === t.name ? [] : other.fields.filter((f) => f.type === "link" && f.required && f.table === t.name);
      if (links.length === 0) continue;
      let n = 0;
      for (const o of rowsOf(other.name)) if (links.some((f) => o[f.name] === r.id)) n += 1;
      if (n > 0) has.push(`${n} ${n === 1 ? other.one : other.many}`);
      all += n;
    }
    if (all === 0) return "";
    const list = has.length < 2 ? has.join("") : `${has.slice(0, -1).join(", ")} and ${has[has.length - 1]}`;
    return `"${title(t, r) || t.one}" still has ${list}, so it was not removed. Remove ${all === 1 ? "that" : "those"} first, or give ${all === 1 ? "it" : "them"} another ${t.one}.`;
  };

  /**
   * The fields of `input`, checked: over an empty record when `from` is null, over that record otherwise. `whole` is for a page,
   * where a person is there to read that their text is too long; a job or a tool, with nobody there, keeps what fits.
   * `held` finds who has a unique value; without it the table is read. `tell` hears what is wrong with each field, instead of
   * the first of them being thrown: what is wrong is then empty in what comes back. `was` is for an Undo: the record as it was.
   */
  const make = (tables: TableSpec[], t: TableSpec, input: unknown, from: AppRecord | null, rowsOf: Rows, whole = false, held?: Held, tell?: (name: string, why: string) => void, was?: AppRecord): Record<string, unknown> => {
    const no = (f: TableField, err: unknown) => {
      if (!tell) throw err;
      tell(f.name, err instanceof Error ? err.message : String(err));
    };
    const given = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const f of t.fields) {
      if (f.works) continue;
      const has = Object.hasOwn(given, f.name) && given[f.name] !== undefined;
      if (!has && from) {
        out[f.name] = from[f.name] === undefined ? empty(f) : from[f.name];
        continue;
      }
      // What is as it was, or was, is not looked at: it may be from before the field was needed, or was of this kind.
      const old = [from, was].find((r) => r && r[f.name] !== undefined && (equal(given[f.name], r[f.name]) || (blank(given[f.name]) && blank(r[f.name]))));
      if (old) {
        out[f.name] = old[f.name];
        continue;
      }
      // A word that is no longer in the list shows as an empty menu in a form: saving that form keeps the word, never the first option.
      if (f.type === "choice" && from && from[f.name] !== undefined && (blank(given[f.name]) || given[f.name] === from[f.name])) {
        out[f.name] = from[f.name];
        continue;
      }
      if (!has || blank(given[f.name])) {
        if (f.required && f.type !== "choice" && f.type !== "yesno") no(f, new Error(say(f) === t.one ? `Write what the ${t.one} is.` : say(f).endsWith("?") ? `Answer “${say(f).charAt(0).toUpperCase()}${say(f).slice(1)}”` : /^(who|what|when|where|which|why|how)\b/i.test(say(f)) ? `Say ${say(f)}.` : `Give the ${say(f)} of the ${t.one}.`));
        out[f.name] = empty(f);
        continue;
      }
      try {
        out[f.name] = value(tables, f, given[f.name], rowsOf, whole);
      } catch (err) {
        no(f, err);
        out[f.name] = empty(f);
      }
    }
    for (const f of t.fields) {
      const v = out[f.name];
      // A value the record already had is not looked at: older records may share one from before the field was unique.
      if (!f.unique || blank(v) || [from, was].some((r) => r && !blank(r[f.name]) && same(String(r[f.name]), String(v)))) continue;
      const scan: Held = (_f, _v, but) => {
        for (const r of rowsOf(t.name)) if (r.id !== but && (r.demo === true) === (from?.demo === true) && !blank(r[f.name]) && same(String(r[f.name]), String(v))) return r;
        return undefined;
      };
      const other = (held ?? scan)(f, v, from?.id);
      if (other) no(f, new Error(`There is already ${/^[aeiou]/i.test(t.one) ? "an" : "a"} ${t.one} with the ${say(f)} "${text(v, 60, false)}"${f.name !== t.title && title(t, other) ? `: ${title(t, other)}` : ""}${old(other) ? ", which is archived" : ""}.`));
    }
    if (!tell && JSON.stringify(out).length > limits.record) throw new Error(`This ${t.one} is too long to keep.`);
    return along(t, out, from, was);
  };

  const clock = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
  /**
   * `out`, what `make` made, held against the table's "checks" (fieldRules.ts). Only what is new: a record that has been as it is
   * for long, or a day that has passed since, is not in the way of changing something else on it. Nor is it in the way of an Undo:
   * `was` is the record before its last change here, and what it had then it may have again.
   */
  const fits = <R extends Record<string, unknown>>(t: TableSpec, out: R, from: AppRecord | null, tell?: (name: string, why: string, step?: true) => void, was?: AppRecord): R => {
    const heard = new Set<string>();
    for (const f of t.fields)
      for (const { op, to, length } of f.rules?.all ?? []) {
        const v = out[f.name];
        const other = "field" in to ? t.fields.find((o) => o.name === to.field) : undefined;
        const w = "number" in to ? to.number : other ? out[other.name] : "field" in to ? null : clock(new Date());
        if (blank(v) || blank(w) || heard.has(f.name)) continue;
        if ([from, was].some((r) => r && equal(v, r[f.name]) && (!other || equal(w, r[other.name])))) continue;
        const words = typeof v === "string" && !length;
        // A day against a moment: the day alone counts.
        const most = words ? Math.min(v.length, String(w).length) : 0;
        const a = length ? String(v).length : words ? v.slice(0, most) : Number(v);
        const b = words ? String(w).slice(0, most) : Number(w);
        if (op === ">=" ? a >= b : op === ">" ? a > b : op === "<=" ? a <= b : a < b) continue;
        heard.add(f.name);
        const name = `The ${say(f)}`;
        const [low, high] = f.rules?.all ?? [];
        const number = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 20 });
        const than = "number" in to ? number(to.number) : other ? `the ${say(other)}` : words && String(v).length > 10 ? "now" : "today";
        let why: string;
        if (length) why = low && high && "number" in low.to && "number" in high.to ? `${name} takes ${number(low.to.number)} to ${number(high.to.number)} characters. This has ${number(Number(a))}.` : `${name} takes ${op === ">=" ? "at least" : op === ">" ? "more than" : op === "<=" ? "at most" : "fewer than"} ${than} characters. This has ${number(Number(a))}.`;
        else if (low && high && "number" in low.to && "number" in high.to) why = `${name} must be from ${number(low.to.number)} to ${number(high.to.number)}.`;
        else if (words) why = op === ">=" ? `${name} cannot be before ${than}.` : op === ">" ? `${name} must be after ${than}.` : op === "<=" ? `${name} cannot be after ${than}.` : `${name} must be before ${than}.`;
        else why = op === ">=" ? (other ? `${name} cannot be less than ${than}.` : `${name} must be ${than} or more.`) : op === ">" ? `${name} must be more than ${than}.` : op === "<=" ? (other ? `${name} cannot be more than ${than}.` : `${name} must be ${than} or less.`) : `${name} must be less than ${than}.`;
        if (!tell) throw Object.assign(new Error(why), { check: f.name });
        tell(f.name, why);
      }
    const open = steps?.left(t.name, from, out, was) ?? [];
    if (steps && open.length > 0) {
      const at = steps.plan(t.name)?.status ?? "", why = steps.why(t.one, open);
      // Last, so that a window with the steps (steps.ts) comes when nothing else is in the way.
      if (!tell) throw Object.assign(new Error(why), { check: at, steps: true });
      tell(at, why, true);
    }
    return out;
  };
  /**
   * What the table would not take of a record as it stands: it is from before a field was needed, or had its check or its kind. Nothing
   * is in the way of that; a form says it beside the field. `was` is what was put in while the field was of another kind. A day that
   * has passed since, a file and a record that was removed are no fault of it.
   */
  const older = (tables: TableSpec[], t: TableSpec, r: AppRecord, rowsOf: Rows, held?: Held): Record<string, { message: string; was: string }> => {
    const out: Record<string, { message: string; was: string }> = {};
    const put = (f: TableField | undefined) => {
      const was = f && r[kept(f.name)];
      return f && !blank(was) && typeof was !== "object" && (blank(r[f.name]) || r[f.name] === empty(f)) ? was : undefined;
    };
    const tell = (name: string, message: string) => void (out[name] ??= { message, was: text(put(t.fields.find((f) => f.name === name)) ?? "", 80, false) });
    const given = Object.fromEntries(t.fields.filter((f) => blank(r[f.name]) || !["file", "link", "record"].includes(f.type)).map((f) => [f.name, put(f) ?? r[f.name]]));
    const fields = t.fields.map((f) => ({ ...f, rules: f.rules && { ...f.rules, all: f.rules.all.filter(({ to }) => "number" in to || "field" in to) } }));
    fits({ ...t, fields }, make(tables, t, given, { id: r.id, demo: r.demo } as unknown as AppRecord, rowsOf, false, held, tell), null, (name, message, step) => { if (!step) tell(name, message); });
    return out;
  };
  /**
   * `given` with what the table's "defaults" start a new record with, where nothing is said of a field. `me` and `last` are known
   * in the page: whoever is there, and the record added before this one. A field that is given as empty stays so.
   */
  const start = (t: TableSpec, given: unknown, me = "", last: Record<string, unknown> | null = null): Record<string, unknown> => {
    const out = { ...(given && typeof given === "object" ? given : {}) } as Record<string, unknown>;
    for (const f of t.fields) {
      if (f.start === undefined || f.works || out[f.name] !== undefined) continue;
      let v: unknown = f.start;
      if (v === "last") v = last?.[f.name];
      else if (v === "me" && f.type === "text") v = me;
      else if (f.type === "date" || f.type === "datetime") {
        const at = new Date();
        at.setDate(at.getDate() + Number(/\d+/.exec(String(v))?.[0] ?? 0));
        v = clock(at).slice(0, f.type === "date" ? 10 : 16);
      }
      if (!blank(v)) out[f.name] = v;
    }
    return out;
  };

  const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  /** Oldest first, so a list keeps its order. */
  const order = (a: AppRecord, b: AppRecord) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  /** A stored value as a record of `t`, or null when it is not one. Fields added since it was saved get their empty value. */
  const read = (t: TableSpec, saved: unknown): AppRecord | null => {
    let v = saved;
    if (typeof v === "string") {
      try {
        v = JSON.parse(v);
      } catch {
        return null;
      }
    }
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    const r = v as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id) return null;
    const at = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
    const out: Record<string, unknown> = { ...r };
    for (const f of t.fields) {
      if (f.works) {
        delete out[f.name];
        continue;
      }
      let v = out[f.name];
      const [old, ...older] = f.moved ?? [];
      const was = old && found(old, r, older);
      if (was !== undefined) {
        v = found(f, r);
        out[mark(f.name)] = sign(was);
      }
      const first = out[kept(f.name)];
      if (v !== undefined && !native(f, v)) {
        // Of another kind than the field is now. What was put in stays beside it, whether or not it could be read as this kind.
        if (!blank(first) && native(f, first)) {
          // A version of the app from before there could be several put in one: it is with the others.
          const one = f.many && !blank(v) && !(first as { id?: unknown }[]).some((k) => k?.id === (v as { id?: unknown }).id) ? turn(f, v) : [];
          v = f.many ? [...((one as unknown[] | undefined) ?? []), ...(first as unknown[])].slice(0, limits.files) : first;
        }
        else {
          if (!blank(v) && blank(first)) out[kept(f.name)] = v;
          v = turn(f, v);
        }
      }
      if (v === undefined) out[f.name] = empty(f);
      else out[f.name] = f.was && typeof v === "string" && typeof f.was[v] === "string" ? f.was[v] : v;
    }
    return { ...out, id: r.id, createdAt: at(r.createdAt), updatedAt: at(r.updatedAt) } as AppRecord;
  };

  /** The fields a record of `t` keeps, the ones that were taken away too. */
  const names = (t: TableSpec) => [...t.fields, ...(t.hidden ?? [])].filter((f) => !f.works).map((f) => f.name);
  /** `r`, made from `to` by more than what was given: what that set goes under the names those fields had before as well. */
  const spread = (t: TableSpec, r: AppRecord, to: AppRecord): AppRecord => (r === to ? r : { ...r, ...along(t, Object.fromEntries(t.fields.filter((f) => !f.works && !equal(r[f.name], to[f.name])).map((f) => [f.name, r[f.name]])), to) });
  /**
   * The record with what it does by itself (sdk/types/recordRules.ts), beside what was changed in it. `me`: who changed it, by name. A new
   * one has no `from`, and `given` is what was filled in. `quiet`: something is put back, so nothing starts.
   */
  const act = (t: TableSpec, from: AppRecord | null, to: AppRecord, me = "", given: unknown = null, quiet = false): AppRecord => {
    if (!acts || !t.rules?.length) return to;
    if (quiet) return from ? acts.quiet(from, to) : to;
    const filled = given && typeof given === "object" ? Object.entries(given).filter(([, v]) => !blank(v)).map(([k]) => k) : [];
    const types = Object.fromEntries(t.fields.map((f) => [f.name, f.type]));
    // What the table's "checks" would not take from a person is not put in either: the change itself goes through.
    const no = new Set<string>();
    for (;;) {
      const out = acts.act(t.rules.map((r) => ({ ...r, set: r.set.filter((s) => !no.has(s.field)) })), types, from, to, me, filled), had = no.size;
      if (out !== to)
        fits(t, out, to, (name) => {
          no.add(name);
          for (const { to: side } of t.fields.find((f) => f.name === name)?.rules?.all ?? []) if ("field" in side) no.add(side.field);
        });
      if (no.size === had) return spread(t, out, to);
    }
  };
  /** What a change of a record comes to: what it does by itself, and where records come back (sdk/types/recordRepeat.ts) the next one, or that one gone again. */
  const roll = (t: TableSpec, from: AppRecord, to: AppRecord, there: (id: string) => AppRecord | undefined, me = "", quiet = false): Rolled<AppRecord> => {
    /** The next one is another record, so it gets a number of its own. */
    const fresh = ({ [noMark]: _no, [askMark]: _ask, ...r }: AppRecord) => r as AppRecord;
    // The next one starts from the record as people filled it in.
    const got: Rolled<AppRecord> = rules ? rules.roll(t.repeats, names(t), acts ? acts.plain(from) : from, to, there) : { to };
    // The next one has the same steps to do, and one where somebody has begun with them stays.
    if (steps && got.next) got.next = { ...got.next, ...steps.again(to) };
    if (steps && got.drop && steps.of(t.name, there(got.drop) ?? null)?.some((s) => s.at !== null)) { got.to = got.stays ?? to; delete got.drop; delete got.stays; }
    const done = (r: AppRecord) => act(t, from, spread(t, r, to), me, null, quiet);
    return { ...got, to: done(got.to), ...(got.next ? { next: spread(t, fresh(got.next), to) } : {}), ...(got.drop ? { stays: done(got.stays ?? to) } : {}) };
  };
  /** When a record was archived and by whom (archived.ts); null where it was not. */
  const old = (r: AppRecord): { at: number; by: string } | null => {
    const v = (r as Record<string, unknown>)["~:old"] as { at?: unknown; by?: unknown } | null | undefined;
    return v && typeof v === "object" && typeof v.at === "number" ? { at: v.at, by: typeof v.by === "string" ? v.by : "" } : null;
  };
  /** The record archived by `by`, or with null brought back. Nothing else about it changes. */
  const shelve = (r: AppRecord, by: string | null): AppRecord => {
    const now = Date.now();
    const { "~:old": _was, ...own } = r as AppRecord & Record<string, unknown>;
    return { ...own, ...(by === null ? {} : { "~:old": { at: now, by } }), updatedAt: now } as AppRecord;
  };
  /** Whether a record of any table points at this one. */
  const linked = (tables: TableSpec[], t: TableSpec, id: string, rowsOf: Rows): boolean =>
    tables.some((o) => {
      const links = o.fields.filter((f) => f.type === "link" && f.table === t.name);
      if (links.length > 0) for (const r of rowsOf(o.name)) if (links.some((f) => r[f.name] === id)) return true;
      return false;
    });
  /** The record made after this one, whether or not it is there. */
  const nextId = (id: string): string => rules?.nextId(id) ?? "";

  return { say, text, or, same, plain, title, pick, blank, empty, value, work, unworked, total, noTotal, adding, moneyIn, isMoney, apart, totalWords, counting, settable, copy, aside, along, beside, bothFiles, over, holder, needed, make, rules: fits, older, start, id, order, read, act, roll, linked, nextId, newest, acts, old, shelve, steps, numberOf, called, numbers, giveNumbers, noMark, askMark };
}
/** `kvRecordStore` for a page or a worker. */
export const recordStoreSource = (): string => `((h,p,q,t)=>(${kvRecordStore.toString()})(h,p,q,t,(${timesHere.toString()})))`;
/** What makes their long texts plain, or "null" where they have none. Whoever writes `recordTools` into an app says one of the two: its own default is only for Builder. */
export const plainSource = (tables: readonly TableSpec[]): string => (tables.some((t) => t.fields.some((f) => f.type === "long")) ? `(${plainLong.toString()})` : "null");
/**
 * The tools as an expression, for the page, the worker and jobs. Tables whose records do not come back bring no rules for it, nor do ones that are never finished. `words`: why
 * there is no answer, in the language of the app (workWords.ts); only where something is counted.
 */
export const recordToolsSource = (tables: readonly TableSpec[], words: readonly string[] | null = null): string => {
  const plans = Object.fromEntries(tables.flatMap((t) => { const plan = stepPlanOf(t.fields, t.steps); return plan ? [[t.name, plan]] : []; }));
  const own = words && tables.some((t) => t.fields.some((f) => f.works || f.type === "number")) ? `,${inScript(words)}` : "";
  const ticks = Object.keys(plans).length ? `${own || ",null"},(${stepRules.toString()})((t)=>(${inScript(plans)})[t],${JSON.stringify(STEP_KEY)})` : own;
  return `(${recordTools.toString()})(${JSON.stringify(RECORD_LIMITS)},${tables.some((t) => t.repeats) ? `(${repeatRules.toString()})()` : "null"},${tables.some((t) => t.rules) ? `(${ruleTools.toString()})()` : "null"},${plainSource(tables)}${ticks})`;
};

// ---- where records are kept --------------------------------------------------------------------------

/**
 * One place records live. The page works over this, so a table can be kept somewhere else later (a shared one) without the
 * app's code changing. `put` and `drop` return at once and are saved together a moment later.
 */
export interface RecordStore {
  load(table: string): Promise<unknown[]>;
  /** `from`: the record as it was before this change, so what someone else changed on it a moment ago is not written over. */
  put(table: string, record: AppRecord, from?: AppRecord): void;
  drop(table: string, id: string): void;
  /** The record after one that comes back. Settled when it is there, also when a teammate who finished the same one made it first. Absent: `put` does it. */
  follow?(table: string, record: AppRecord): Promise<void>;
  /** Saves what is waiting: one try, which never rejects. */
  flush(): Promise<void>;
  /** The same, for a caller that has to know: it rejects while something is not stored. */
  stored?(): Promise<void>;
  /** A change that will not be kept, and why: Mini tells the person, with what they typed. */
  lost?(table: string, record: AppRecord, why: string): void;
  /** A store the workspace shares: one change, settled only when the workspace has it. Null removes. */
  /** Who uses the shared records: for an app that gives work to someone. */
  people?(): { name: string; me: boolean }[];
  /** The teammates' names to choose from in this field, when it is one that says who does something. */
  names?(table: string, field: string): string[];
  /** The teammates whom shared records can be handed to from here, by name. None while they are the person's own, or not to be changed now. */
  handTo?(): string[];
  /** Opens Mini's form to hand these over together. Nothing is sent before the person presses there. */
  handOver?(table: string, ids: readonly string[], to: string): void;
  /** What teammates said about one shared record: how much, and a way to Mini's own comments on it. Null where there are none to have. */
  comments?(table: string, id: string): { count: number; open(): void; hand?(): void; history?(): void } | null;
  /** What Mini's own apps have on one shared record: its task on the Board, and whether it was approved. Null while the records are private. */
  links?(table: string, id: string): RecordLinksHere | null;
  /** The times of a shared record that a teammate wrote on another clock, as they had them ("2026-03-31T10:00+05:30"). Without `id`: not null when any record has one. */
  written?(table: string, id?: string): Record<string, string> | null;
  /** This person handed a shared record on, by the teammate's name, or took it back (null). */
  handed?(fn: (table: string, id: string, to: string | null) => void): void;
  /** When one shared record is due, and a way to choose when to hear. Null for a private one, and where nothing is due. */
  due?(table: string, id: string): RecordDueHere | null;
  /** The days Mini itself reminds somebody of (surfaces.ts leaves them out of the app's own reminders). */
  reminded?(): { title: string; day: string }[] | null;
  /** The person has the page of this record open, or none any more: while records are shared, teammates see who has one open. */
  showing?(on: { table: string; id: string } | null, by: "page" | "sheet"): void;
  /** A list of the page shows these records now, in this order: what a team can go through in a meeting (docs/design/builder-app-meetings.md). */
  listing?(list: { table: string; ids: string[]; el?: Element | null }): void;
  /** The app was opened at a record that is not here. True: it may be in the records a teammate shares, and Mini's line above the app offers those. */
  missing?(on: { table: string; id: string }): boolean;
  changeShared?(table: string, id: string, record: AppRecord | null): Promise<void>;
  /** Whether the records are shared, once that is known: a page Mini opened just now has still to ask. */
  sharedNow?(): Promise<boolean>;
  /** The files kept on this computer: those of records that are shared go along. */
  ownFiles?: ReturnType<typeof fileKeeper>["own"];
  /** The file of a shared record that is not on this computer. Null while the records are private. */
  teamFile?(note: unknown): Promise<string> | null;
  /**
   * Many changes at once, settled when all of them are kept. `saved` hears of each part as it is kept, so that a caller can
   * take back what was, should the rest not go through. `sure` false: no answer came for this part, so it may be kept.
   * The answer: those somebody else changed or removed at the same moment, which are as they have them.
   */
  saveAll?(moves: Move[], saved: (part: Move[], sure?: boolean) => void): Promise<Move[] | void>;
  /** While a workspace shares what this store holds: its name, how many records a table takes, and why nothing can be changed now. */
  sharing?(): { workspace: string; readers?: string; rows: number; problem?: string; me?: { id: string; name: string } } | null;
  /** Whether this person may do that now, to a table's records or to one of them. A store without it holds only their own: always. */
  may?(what: May, table?: string, id?: string): boolean;
  /** The saved views the workspace shares on what this store holds. Null while it is the person's own. */
  views?(): TeamViews | null;
  /** What a new record of the team's can start from (starts.ts), kept like the views. */
  starts?(): TeamViews | null;
  /** The reports the workspace shares on what this store holds. Null while it is the person's own. */
  reports?(): ReportStore | null;
  /** Calls `fn` when a record was changed by anyone, this page included; `record` is null when it is gone. Without `id`: look again at everything. */
  watch(fn: (table?: string, id?: string, record?: unknown) => void): void;
}

/** What `mini.links` gives (sdk/js/src/teamRecordsPage.ts `PageLinks`): `board` opens the task or adds one, `approve` asks a teammate, `answer` opens Mini's own window where they say what they were asked; missing where this person cannot. */
export interface RecordLinksHere {
  task: { title: string; column: string; done: boolean; who?: string } | null;
  approval: { state: "asked" | "approved" | "changes"; by: string; to?: string[]; note?: string; people?: { name: string; said?: "approved" | "changes"; note?: string }[]; lines?: string[]; yours?: true; changed?: true } | null;
  board?(): void;
  approve?(): void;
  answer?(): void;
}
/** What a person may do with shared records: `manage` is to say who can do what (docs/design/builder-team-data.md). */
export type May = "add" | "edit" | "remove" | "manage";

/** What `mini.reminder` gives (sdk/js/src/teamRecordsPage.ts `PageDue`): `line` is "" for a date that says only when something is. */
export interface RecordDueHere { line: string; remind?(): void }

/** One record of a change of many: how it was, and how it will be. Null: it is not there. */
export interface Move {
  table: string;
  from: AppRecord | null;
  to: AppRecord | null;
}

/** Some records of one table, in the order the app's own list shows them. */
export interface SomeRecords {
  table: string;
  ids: string[];
}
/** `mini.several("leads")`: the button that opens Mini's window to select several of what a list shows, and change them together. */
export interface Several {
  key: HTMLButtonElement;
  /** What the list shows now. The button is there only when that is more than one record and this person may change any. */
  look(records: { id?: unknown; demo?: unknown }[]): void;
}

/** The sample records in the app: made-up ones, kept apart from the person's own. */
export interface RecordsSamples {
  count(): number;
  /** Those of one table. The page's own objects: read them, change none. */
  rows(table: string): AppRecord[];
  /** How many of them the person changed. */
  changed(): number;
  /** What the app gave as its examples. */
  starts(table: string): readonly unknown[];
  /** A preview that asked to be filled at the start. */
  asked(): boolean;
  fill(rows: Record<string, AppRecord[]>): void;
  /** They go. With `keep`, those the person changed become records of their own. Answers with what takes it back. */
  clear(keep: boolean): () => void;
}

/** What Mini's own Records panel (recordsPanel.ts) works on: the person's records, never the examples. */
export interface RecordsIo {
  tables: TableSpec[];
  tools: ReturnType<typeof recordTools>;
  /** Oldest first. The page's own objects: read them, change none. */
  rows(table: string): AppRecord[];
  any(table: string): boolean;
  /** Records a table takes. */
  limit(): number;
  sharing(): { workspace: string; /** Who sees them, in words that begin a sentence. */ readers: string; rows: number; problem?: string; me?: { id: string; name: string } } | null;
  may(what: May, table: string, id?: string): boolean;
  /** The teammates' names to choose from in this field; none where it is not for a person, or the records are not shared. */
  names?(table: string, field: string): string[];
  /** The teammates whom records can be handed to, by name, and what opens Mini's form for it. */
  handTo?(): string[];
  handOver?(table: string, ids: readonly string[], to: string): void;
  /**
   * What was saved before something went wrong is taken back. Where somebody else changed one at the same moment, theirs stays:
   * `done` is what was done, `stay` how many are not as asked, `needed` what was not removed because one that stays points to it.
   * `whole`: all of it or nothing, also then. The app redraws once.
   */
  apply(moves: Move[], whole?: boolean): Promise<{ done: Move[]; stay: number; needed: Move[] }>;
  /** The kept files, for an app that has some. */
  file?: { url(kept: unknown): Promise<string>; put(id: string, address: string): void; show(kept: unknown, all?: unknown): boolean };
  /** What shows a long text (longText.ts), for an app that keeps some. */
  long?(text: string): HTMLElement | undefined;
  /** The reports on these records (reports.ts): the person's own, and the workspace's while the records are shared. */
  reports: { own: ReportStore; shared(): ReportStore | null };
  /** The sample records (sampleRecords.ts), which are in none of the above. */
  samples: RecordsSamples;
  /** Calls `fn` after any change, whoever made it. */
  onChange(fn: () => void): void;
  /** What the window itself remembers from one time to the next, on this device. */
  note?: { get(): Promise<unknown>; set(v: unknown): Promise<unknown> };
  /** Opens a record as a press on it in Mini's search does: on the app's own page for one, or in Mini's window. */
  show?(table: string, id: string): void;
  /** Opens "Select several" with these. The window that asks is closed first. */
  select?(some: SomeRecords): void;
  /** The window was closed: back to what opened it. */
  back?(): void;
}

type CapHost = {
  cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>;
  /** Tells when keys of the app's own storage change, by whom ever; null: some changes may have been missed. */
  watch?(fn: (keys: string[] | null) => void): void;
  /** Answers the app's own actions that need the page: `handler: "ui"`. */
  onCommand?(fn: (name: string, args: unknown) => Promise<unknown>): void;
  /** The store to work over when the workspace can share this app's records (runtime.ts `AppHost`). */
  share?(own: RecordStore, tables: string[], words?: Record<string, { one: string; many?: string; title: string; number?: { lead: string; width: number; first: number }; fields?: { name: string; type: string }[]; read?(value: unknown): Record<string, unknown> | null }>): Promise<RecordStore>;
} | null;

/**
 * Reads a table the workspace shares. `live()`: everything read so far came from the workspace itself, not from the copy on this device.
 * `closed()`: the workspace answered that this person may not see it, so nothing is read, not from the copy either.
 * `away()`: it did not answer at all, so what is there cannot be said.
 * `can()`: how far this person goes with them, as the workspace said last ("none", "view", "add", "edit", "manage"); null where it said nothing.
 */
export type SharedReader = ((table: string) => Promise<unknown[]>) & { live(): boolean; can(): Promise<string | null>; closed(): boolean; away(): boolean };

/**
 * Records in the app's own storage, one key each. With `team`, the app's key, shared ones are read from the workspace. Serialised into the page and the worker. `queue` is how a page saves (saving.ts);
 * the worker has none, and writes with calls of its own. `here` puts the times of a shared record on this person's clock.
 */
export function kvRecordStore(host: CapHost, prefix: string, queue?: SaveQueue, team?: string, here: (value: Record<string, unknown>) => Record<string, unknown> = timesHere): Omit<RecordStore, "load"> & { load(table: string, keep?: (saved: unknown) => unknown): Promise<unknown[]>; shared(always?: boolean): Promise<SharedReader | null> } {
  const call = async (op: string, args: Record<string, unknown>) => (host ? host.cap("storage.kv", op, args) : null);
  /** Everything under a key prefix, with its key. `keep` takes what it needs of each as it comes: a worker has little room. */
  const rows = async (start: string, keep: (saved: unknown) => unknown = (v) => v): Promise<[string, unknown][]> => {
    const res = (await call("getPrefix", { prefix: start, limit: 2000 })) as { entries?: Array<{ key: string; value: unknown }> } | null;
    const out = (res?.entries ?? []).filter((r) => typeof r?.key === "string" && r.key.startsWith(start)).map((r): [string, unknown] => [r.key, keep(r.value)]);
    if (out.length < 2000) return out;
    const seen = new Set(out.map(([k]) => k));
    const all = ((await call("list", { prefix: start })) as { keys?: string[] } | null)?.keys ?? [];
    const rest = all.filter((k) => !seen.has(k));
    // A few at a time: one after another, a full table makes the person wait for every trip.
    for (let i = 0; i < rest.length; i += 2000) {
      const parts = [0, 500, 1000, 1500].map((n) => rest.slice(i + n, i + n + 500)).filter((keys) => keys.length > 0);
      const more = (await Promise.all(parts.map((keys) => call("getMany", { keys })))) as Array<{ values?: Record<string, unknown> } | null>;
      for (const res of more) for (const [k, v] of Object.entries(res?.values ?? {})) out.push([k, keep(v)]);
    }
    return out;
  };
  return {
    load: async (table, keep) => (await rows(`${prefix}${table}:`, keep)).map(([, v]) => v),
    /**
     * While shared records are what this person uses: how to read them. Null otherwise; `always` reads them for someone who has not
     * opened the app since a teammate shared them, too. For what runs with no page: the workspace is asked first (`collab.room`,
     * which only reads), and the copy on this device answers while it cannot. Mini's own script keeps the mark (sdk/js/src/teamRecords.ts).
     */
    shared: async (always) => {
      const mark = ((await call("get", { key: "team/v1/in-use" })) as { value?: { at?: unknown } | null } | null)?.value?.at;
      const at = typeof mark === "string" ? mark : "";
      if (!at && !(always && team)) return null;
      // The entry the app's page goes by, too (sdk/js/src/teamRecords.ts). Stopped records stay in their rooms, out of sight, also for who has not
      // opened the app since. While the workspace cannot be asked, it is as it was.
      const switched = team ? ((await host?.cap("collab.room", "read", { room: `${team}.sharing`, scope: "workspace" }).catch(() => null)) as { live?: unknown; entries?: unknown } | null | undefined) : null;
      const says = switched?.live === true && Array.isArray(switched.entries) ? (switched.entries as Array<{ id?: unknown; value?: { on?: unknown } | null } | null>).find((e) => e?.id === "sharing")?.value : null;
      if (says && says.on !== true) return null;
      let copies = 0, closed = false, away = false;
      let said: string | null = null;
      const can = async (): Promise<string | null> => {
        if (said !== null) return said;
        // What the app's page kept of it (sdk/js/src/teamRecords.ts `memoryKey`).
        const [, scope, key] = /^collab\/v1\/t\/(.+)\/([^/]+)\.t-$/.exec(at) ?? [];
        const kept = key ? (((await call("get", { key: `team/v1/${key}/${scope}` })) as { value?: { can?: unknown; seen?: unknown; canWrite?: unknown } | null } | null)?.value ?? null) : null;
        return kept ? (typeof kept.can === "string" ? kept.can : kept.seen === true && kept.canWrite === false ? "view" : null) : null;
      };
      const read = async (table: string): Promise<unknown[]> => {
        // The copy stands in only while the workspace cannot be asked.
        const room = team ? ((await host?.cap("collab.room", "read", { room: `${team}.t-${table}`, scope: "workspace" }).catch((e: { code?: unknown } | null) => {
          if (e?.code === "forbidden") closed = true;
          else if (e?.code !== "not_found") { away = true; return null; }
          return { live: true, entries: [], made: { can: "none" } };
        })) as { live?: unknown; entries?: unknown; role?: unknown; made?: { can?: unknown } | null } | null | undefined) : null;
        if (room?.live === true) said = typeof room.made?.can === "string" ? room.made.can : room.role === "viewer" ? "view" : said;
        if (room?.live === true && Array.isArray(room.entries)) {
          return (room.entries as Array<{ id?: unknown; value?: unknown; at?: unknown } | null>).flatMap((e) =>
            e && typeof e.id === "string" && e.value && typeof e.value === "object" && !Array.isArray(e.value) ? [{ ...here(e.value as Record<string, unknown>), id: e.id, updatedAt: typeof e.at === "number" ? e.at : 0 }] : []);
        }
        copies += 1;
        if (!at || (await can()) === "none") return [];
        const start = `${at}${table}/e/`;
        return (await rows(start)).flatMap(([k, e]) => {
          const kept = e as { value?: unknown; tomb?: true; at?: number } | null;
          return kept && !kept.tomb && kept.value && typeof kept.value === "object" ? [{ ...here(kept.value as Record<string, unknown>), id: k.slice(start.length), updatedAt: kept.at ?? 0 }] : [];
        });
      };
      return Object.assign(read, { live: () => copies === 0, can, closed: () => closed, away: () => away });
    },
    put: (table, record, from) => queue?.put(`${prefix}${table}:${record.id}`, record, from),
    drop: (table, id) => queue?.drop(`${prefix}${table}:${id}`),
    flush: async () => queue?.flush(),
    stored: async () => {
      await queue?.flush();
      if (queue && queue.state().unsaved > 0) throw new Error("Your own records could not all be saved. Try again in a moment.");
    },
    saveAll: async (moves, saved) => {
      if (!queue) throw new Error("Mini could not save them.");
      const at = (m: Move) => `${prefix}${m.table}:${(m.to ?? m.from)?.id}`;
      const byKey = new Map(moves.map((m) => [at(m), m] as const));
      await queue.batch(moves.map((m) => [at(m), m.to, m.from ?? undefined]), (keys, sure) => saved(keys.map((k) => byKey.get(k) as Move), sure));
    },
    watch: (fn) => {
      if (!host || typeof host.watch !== "function") return;
      const waiting = new Set<string>();
      let due: ReturnType<typeof setTimeout> | null = null;
      const later = () => {
        if (!due && Array.from(waiting).some((k) => !queue?.has(k))) due = setTimeout(() => void look(), 30);
      };
      queue?.watch(later);
      const look = async () => {
        due = null;
        const keys = Array.from(waiting).slice(0, 500);
        for (const k of keys) waiting.delete(k);
        later();
        try {
          const res = (await call("getMany", { keys })) as { values?: Record<string, unknown> } | null;
          for (const key of keys) {
            // A change of our own that is still on its way is newer than what is stored: looked at again once that is there.
            if (queue?.has(key)) {
              waiting.add(key);
              continue;
            }
            const cut = key.indexOf(":", prefix.length);
            fn(key.slice(prefix.length, cut), key.slice(cut + 1), res?.values?.[key] ?? null);
          }
        } catch {
          // The next change, or the next look at everything, brings it.
        }
      };
      host.watch((keys) => {
        if (keys === null) return fn();
        for (const k of keys) if (k.startsWith(prefix) && k.indexOf(":", prefix.length) > 0) waiting.add(k);
        later();
      });
    },
  };
}

// ---- the page side ----------------------------------------------------------------------------------

/** What the page knows of records in other apps (sharedRecordLinks.ts): names as they are now. Nothing where the app has no such field. */
export interface OthersKnown {
  /** The name of the record behind a ref, "" when it is not known. */
  nameOf(ref: string): string;
  /** The one record of the kind with this name; null for none, or several. */
  named(name: string): OtherRecord | null;
  /** From now on: calls `fn` when a name became known or changed. */
  onNames(fn: () => void): void;
}

interface RecordBootConfig {
  tables: TableSpec[];
  prefix: string;
  seeded: string;
  /** Where the highest numbers that were given are. */
  numbers: string;
  rows: number;
  views: typeof VIEW_LIMITS;
  /** What a record says of the spreadsheet it came from (broughtIn.ts), and where the window that brings it in keeps its notes. */
  brought: string;
  notes: string;
  /** Where a record says which ones it was joined from (joined.ts). */
  joined: string;
  /** Where the person's own reports are. */
  reports: string;
  shelf: string;
  /** Where the person's choice of the page the app starts with is kept. */
  start: string;
  /** Records of one asked change to shared ones. */
  together: number;
  /** What one press does with a record of each table (quickActs.ts). */
  quick: QuickPlans;
}
type LocalShim = { getItem(key: string): string | null; setItem(key: string, value: string): void };
type Plug = (host: CapHost, local: LocalShim, fail: (err: unknown) => void, mini: () => { records?(kind: string): Partial<OthersKnown>; long?(text: string): HTMLElement }) => Record<string, unknown>;

/**
 * The source the page runs before the app's script when it declares tables, or "" (runtime.ts `appBootSource` appends it).
 * `more` also gets `tools` (openRecord.ts). `panel` is the source of what draws the way into Mini's own Records window (recordsPanel.ts): an installed app has it, a preview does not.
 * `code` is the language of Mini's own words (language.ts `wordsFor`), `words` its list of why a number is missing (workWords.ts).
 */
export function recordBootSource(tables: readonly TableSpec[], more = "", panel = "", code = "", words: readonly string[] | null = null): string {
  if (tables.length === 0) return "";
  const files = hasFiles(tables) ? `(host,queue)=>(${fileKeeper.toString()})(host,${JSON.stringify(FILE_PREFIX)},${JSON.stringify(FILE_LIMITS)},tools.id,queue)` : "null";
  const viewer = files === "null" ? "null" : `(${fileViewer.toString()})`;
  const config: RecordBootConfig = { tables: [...tables], prefix: RECORD_PREFIX, seeded: SEEDED_KEY, numbers: NUMBERS_KEY, rows: RECORD_LIMITS.rows, brought: BROUGHT_IN, joined: JOINED_FROM, notes: "mn:records", reports: REPORT_PREFIX, views: VIEW_LIMITS, shelf: SAMPLES_KEY, start: "app:view:#start", together: SHARED_TOGETHER, quick: quickPlans(tables, tongueOf(code)) };
  return `\n((tools)=>{(${bootRecords.toString()})(window,${inScript(config)},tools,${recordStoreSource()},${files},${actedSource(tables)},${panel || "null"},${viewer},(${needsMarks.toString()}),(${viewKeeper.toString()}),(${sampleShelf.toString()}),${sampleMarksSource()},(host,queue)=>(${draftKeeper.toString()})(host,${JSON.stringify(DRAFT_PREFIX)},${JSON.stringify(DRAFT_LIMITS)},queue),${yoursSource(code)},${quickSource(quickTexts(code))},(${handKeeper.toString()}));${more}})(${recordToolsSource(tables, words)});`;
}

/** JSON inside a script: `<` is escaped so no text in it can close the element. */
function inScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

/** What a page is told of the steps of one record: `mini.steps(table, id)`. */
export interface StepsHere {
  list: StepNow[];
  /** How many are still to do. */
  left: number;
  finished: boolean;
  /** This person may change the record, and so tick and add. */
  can: boolean;
  set(id: string, on: boolean): void;
  add(text: string): void;
  /** Takes away one that was added to this record. */
  drop(id: string): void;
}
/** Adds `mini.table(name)`: every record is read before the app's script starts, so the app reads them without waiting. */
function bootRecords(win: Window & { __mb?: unknown }, cfg: RecordBootConfig, tools: ReturnType<typeof recordTools>, makeStore: typeof kvRecordStore, makeFiles: ((host: CapHost, queue: SaveQueue) => ReturnType<typeof fileKeeper>) | null, makeActed: ActedMaker | null, panel: ((io: RecordsIo) => (table: string) => Several | null) | null, viewer: typeof fileViewer | null, needs: typeof needsMarks, makeViews: typeof viewKeeper, makeShelf: typeof sampleShelf, marks: (io: RecordsIo) => void, makeDrafts: (host: CapHost, queue: SaveQueue) => ReturnType<typeof draftKeeper>, yours: (io: YoursIo) => YoursPage, quickOf: (io: QuickPageIo) => (t: TableSpec, r: AppRecord, o?: QuickAsk) => HTMLElement, makeHand: (io: HandIo) => (table: string) => Hand) {
  const mb = win.__mb as { plug?: (plug: Plug, before?: (host: CapHost) => Promise<void>) => void; saving: PageSaving } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  const { queue, read, no, say } = mb.saving;
  /** What a person asked for, whose refusal is a sentence for them (runtime.ts `no`). */
  const asked = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A): R => {
    try {
      return fn(...args);
    } catch (err) {
      throw no(err);
    }
  };
  const rows = new Map<string, Map<string, AppRecord>>();
  const examples = new Map<string, Map<string, AppRecord>>();
  const listeners = new Map<string, Set<(records: AppRecord[]) => void>>();
  for (const t of cfg.tables) {
    rows.set(t.name, new Map());
    examples.set(t.name, new Map());
    listeners.set(t.name, new Set());
  }
  /** Per table: who has a unique value, and the time of the last record made, so adding one does not read them all. */
  const held = new Map(cfg.tables.map((t) => [t.name, tools.holder(t, () => rows.get(t.name) as Map<string, AppRecord>)] as const));
  /** Each record that this page changed, as it was before the last time: an Undo may put back what a check of today would refuse. */
  const before = new Map<string, AppRecord>();
  const made = new Map<string, number>();
  const keep = (name: string, r: AppRecord) => {
    rows.get(name)?.set(r.id, r);
    held.get(name)?.note(r);
    made.set(name, Math.max(made.get(name) ?? 0, r.createdAt));
  };
  let store: RecordStore | null = null;
  /** What the page does when this person hands a shared record on (`mini.handed`). */
  const hands: ((table: string, id: string, to: string | null) => void)[] = [];
  /** The first page of shared records, with this person's own (yours.ts). */
  let front: YoursPage | null = null;
  let kept: CapHost = null;
  let files: ReturnType<typeof fileKeeper> | null = null;
  let drafts: ReturnType<typeof draftKeeper> | null = null;
  const fileUrl = (kept: unknown): Promise<string> => (files as NonNullable<typeof files>).url(kept, (note) => store?.teamFile?.(note) ?? null);
  let showing: ReturnType<typeof fileViewer> | null = null;
  const viewFile = (kept: unknown, all?: unknown): boolean => {
    if (!viewer) return false;
    showing ??= viewer(win.document, fileUrl);
    return showing(kept, all);
  };
  let loaded = false;
  let told: (table: string) => void = () => undefined;
  const samples = makeShelf(cfg.shelf, cfg.tables, tools, queue, (table) => told(table));
  /** What the app gave as its examples, also when it does not show them: samples start from these. */
  const starts = new Map<string, unknown[]>();
  const load = async () => {
    for (const t of cfg.tables) {
      const next = ((await store?.load(t.name)) ?? []).map((saved) => tools.read(t, saved)).filter((r): r is AppRecord => r !== null).sort(tools.order);
      rows.set(t.name, new Map(next.map((r) => [r.id, r] as const)));
      held.get(t.name)?.again();
      made.set(t.name, next[next.length - 1]?.createdAt ?? 0);
    }
    loaded = true;
  };

  /** Whoever uses this page, as teammates read the name. "" where Mini gives the app none. */
  const myName = () => store?.people?.().find((p) => p.me)?.name ?? "";
  /** What a change of a record comes to where records come back. One that was made after it stays once anyone has done something with it. */
  const rolled = (t: TableSpec, from: AppRecord, to: AppRecord, rowsOf: (table: string) => ReturnType<typeof tools.over>, quiet = false): Rolled<AppRecord> => {
    const got = tools.roll(t, from, to, (id) => rowsOf(t.name).get?.(id), myName(), quiet);
    // Refused in a moment, by who may do what: then there is no next one either.
    if (got.next && store?.may && !store.may("edit", t.name, from.id)) return { to: tools.act(t, from, to, myName(), null, quiet) };
    if (!got.drop) return got;
    return store?.comments?.(t.name, got.drop)?.count || tools.linked(cfg.tables, t, got.drop, rowsOf) ? { to: got.stays ?? got.to } : got;
  };

  mb.plug(
    (host, local, fail, mini) => {
      /** What the page knows of records of a kind in other apps. Nothing before it has started, or where it does not look. */
      const others = (f: TableField): Partial<OthersKnown> | undefined => (f.kind ? mini()?.records?.(f.kind) : undefined);
      const any = () => Array.from(rows.values()).some((m) => m.size > 0);
      let real = !loaded || any() || local.getItem(cfg.seeded) === "1";
      const settle = () => {
        real = true;
        for (const m of examples.values()) m.clear();
        try {
          if (local.getItem(cfg.seeded) !== "1") local.setItem(cfg.seeded, "1");
        } catch {
          // Only a mark: without it the examples would show again on an app with nothing in it.
        }
      };
      if (any() || samples.size() > 0) settle();
      // Numbers of the person's own records (`giveNumbers`). While the records are shared the workspace gives them.
      const numbered = cfg.tables.filter((t) => tools.numbers(t));
      const high: Record<string, Record<string, number>> = {};
      for (const t of numbered) high[t.name] = {};
      /** How far it went by now: the Agent, or this app on another computer, may have given some since. */
      const readHigh = () => {
        try {
          const saved = numbered.length ? (JSON.parse(local.getItem(cfg.numbers) ?? "{}") as Record<string, Record<string, unknown>> | null) : null;
          for (const t of numbered) for (const [lead, n] of Object.entries(saved?.[t.name] ?? {})) if (typeof n === "number") (high[t.name] as Record<string, number>)[lead] = Math.max(high[t.name]?.[lead] ?? 0, n);
        } catch {
          // Then the records themselves say how far it went.
        }
      };
      const numbering = <R extends AppRecord>(t: TableSpec, r: R): R => {
        const to = high[t.name];
        if (!to || !real || r.demo === true || store?.sharing?.()) return r;
        // One that has its number, as from a copy that was put back, says how far they went.
        readHigh();
        const [given] = tools.giveNumbers(t, [r], to);
        keepHigh();
        return (given as R | undefined) ?? r;
      };
      const keepHigh = () => {
        try {
          const said = JSON.stringify(high);
          if (local.getItem(cfg.numbers) !== said) local.setItem(cfg.numbers, said);
        } catch {
          // Storage is full: the records themselves still say how far it went.
        }
      };
      /** Records without a number get one: from before the table had numbers, or made while the app was closed. Of two alike the later one does. */
      const renumber = () => {
        if (!numbered.length || !real || store?.sharing?.()) return;
        readHigh();
        for (const t of numbered) {
          const own = rows.get(t.name) as Map<string, AppRecord>;
          if (own.size === 0) continue;
          const given = tools.giveNumbers(t, Array.from(own.values()), high[t.name] as Record<string, number>);
          for (const r of given) {
            const from = own.get(r.id);
            keep(t.name, r);
            store?.put(t.name, r, from);
          }
          if (given.length) told(t.name);
        }
        keepHigh();
      };
      let renumbering: ReturnType<typeof setTimeout> | undefined;
      const renumberSoon = () => {
        if (numbered.length && renumbering === undefined) renumbering = setTimeout(() => { renumbering = undefined; renumber(); }, 200);
      };
      const byName = (name: string) => cfg.tables.find((t) => t.name === String(name).toLowerCase());
      /** A name typed for a record of another app is that record, where the page knows just one of that name (sharedRecordLinks.ts). */
      const known = <R extends Record<string, unknown>>(t: TableSpec, r: R): R => {
        const to = r as Record<string, unknown>;
        for (const f of t.fields) {
          const v = f.type === "record" ? (r[f.name] as { ref?: string; name?: string } | null) : null;
          const found = v && !v.ref ? others(f)?.named?.(String(v.name ?? "")) : null;
          if (found) to[f.name] = found;
        }
        return r;
      };
      const live = (name: string) => {
        const own = rows.get(name) as Map<string, AppRecord>;
        return real ? own : (examples.get(name) as Map<string, AppRecord>);
      };
      const isSample = (name: string, id: unknown) => real && samples.of(name).has(String(id)) && !rows.get(name)?.has(String(id));
      /** The id a record goes by now: that of the one it was joined into, when it is not there itself any more. */
      const nowId = (name: string, id: unknown): string => {
        const own = live(name);
        if (id === null || id === undefined || id === "" || own.has(String(id))) return String(id);
        let to = joinedTo.get(name);
        if (!to) {
          to = new Map();
          for (const r of own.values()) if (Array.isArray(r[cfg.joined])) for (const was of r[cfg.joined] as unknown[]) to.set(String(was), r.id);
          joinedTo.set(name, to);
          // Good for one turn: a list with many links that lead nowhere looks through the records once, and a change is seen in the next.
          if (joinedTo.size === 1) void Promise.resolve().then(() => joinedTo.clear());
        }
        return to.get(String(id)) ?? String(id);
      };
      const joinedTo = new Map<string, Map<string, string>>();
      const one = (name: string, id: unknown) => live(name).get(String(id)) ?? (real ? samples.of(name).get(String(id)) : undefined);
      /** A copy for the app, which reads a field that was taken away as one nobody filled in. */
      const copy = (r: AppRecord, t: TableSpec): AppRecord => {
        const out = tools.copy(r, t) as Record<string, unknown>;
        for (const f of t.hidden ?? []) out[f.name] = f.type === "choice" ? "" : tools.empty(f);
        if (cfg.brought in out && aside(t)) delete out[cfg.brought];
        // What a record of another app is called now, where that app says so. What is kept has the name it had.
        for (const f of t.fields) {
          const other = f.type === "record" ? (out[f.name] as { ref?: string; name?: string } | null) : null;
          const now = other?.ref ? others(f)?.nameOf?.(other.ref) : "";
          if (other && now) other.name = now;
          // Written with no connection while a teammate joined the one it is for into another: it belongs to the one that stays.
          if (f.type === "link" && f.table && out[f.name]) out[f.name] = nowId(f.table, out[f.name]);
        }
        return out as AppRecord;
      };
      /** Where a record came from is Mini's to know, unless the app has a field of that name. */
      const aside = (t: TableSpec) => !t.fields.some((f) => f.name === cfg.brought);
      /** Each table in order, put in order again only after a change (`tell`): an app reads a table many times as it draws once. */
      const ordered = new Map<string, { of: Map<string, AppRecord>; list: AppRecord[] }>();
      const inOrder = (name: string) => {
        const of = live(name);
        const had = ordered.get(name);
        if (had && had.of === of) return had.list;
        const list = Array.from(of.values()).sort(tools.order);
        ordered.set(name, { of, list });
        return list;
      };
      const all = (t: TableSpec) => {
        const some = real ? Array.from(samples.of(t.name).values()) : [];
        return (some.length ? [...Array.from(live(t.name).values()), ...some].sort(tools.order) : inOrder(t.name)).filter((r) => !tools.old(r)).map((r) => copy(r, t));
      };
      /** The ones that are out of the way (archived.ts), the last one archived first. */
      const shelf = (t: TableSpec) => Array.from(rowsOf(t.name)).filter((r) => tools.old(r)).sort((a, b) => (tools.old(b)?.at ?? 0) - (tools.old(a)?.at ?? 0));
      /** What removed records held that the app's own copy, which Undo puts back, does not have: fields taken away, and old names. */
      const away = new Map<string, Record<string, unknown>>();
      /** The records that this page removed, for as long as an Undo can bring them back. */
      const removed = new Set<string>();
      /** Changes by someone else that this person was told of while saving their own. */
      const heardOf = new Set<string>();
      const rowsOf = (name: string): RowList => (real && samples.of(name).size > 0 ? tools.over(new Map([...Array.from(samples.of(name)), ...Array.from(live(name))])) : tools.over(live(name)));

      // Listeners hear about every change once per turn, whoever made it, so an app draws from one place.
      const changed = new Set<string>();
      let drawn: () => void = () => undefined;
      let wanted = false;
      let later: ReturnType<typeof setTimeout> | undefined;
      let free = 0;
      const draw = () => {
        const names = Array.from(changed);
        const from = Date.now();
        changed.clear();
        wanted = false;
        clearTimeout(later);
        later = undefined;
        for (const n of names)
          for (const fn of Array.from(listeners.get(n) ?? [])) {
            try {
              fn(all(byName(n) as TableSpec));
            } catch (err) {
              fail(err);
            }
          }
        doing?.look(one);
        drawn();
        // Out of sight, drawing takes a twentieth of the time at most, and what the app shows elsewhere is ten seconds old at most.
        free = Date.now() + Math.min(10_000, Math.max(1_000, (Date.now() - from) * 20));
      };
      /** Every app open in the window works on one thread with the one on screen, so an app out of sight must not draw again for each change made elsewhere. */
      const unseen = () => win.document.visibilityState === "hidden" || win.document.documentElement.hasAttribute("data-frame-hidden");
      const tell = (name: string, elsewhere = false) => {
        ordered.delete(name);
        changed.add(name);
        if (wanted) return;
        const wait = elsewhere && unseen() ? free - Date.now() : 0;
        if (wait > 0) {
          later ??= setTimeout(draw, wait);
          return;
        }
        wanted = true;
        queueMicrotask(draw);
      };
      const tellAll = (elsewhere = false) => {
        for (const t of cfg.tables) tell(t.name, elsewhere);
      };
      // An app stays open for days, and what is due today or late is worked out as it draws: on another day it draws again.
      let day = new Date().toDateString();
      const newDay = () => {
        const now = new Date().toDateString();
        if (now === day || unseen()) return;
        day = now;
        tellAll();
      };
      setInterval(newDay, 60_000);
      const seen = () => {
        if (later !== undefined && !unseen()) draw();
        newDay();
      };
      win.document.addEventListener("visibilitychange", seen);
      const Observer = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
      if (typeof Observer === "function") new Observer(seen).observe(win.document.documentElement, { attributes: true, attributeFilter: ["data-frame-hidden"] });
      // Once the page has all its parts. Looking asks the person nothing: an app they have not chosen is not read.
      queueMicrotask(() => {
        const heard = new Set<string>();
        for (const f of cfg.tables.flatMap((t) => t.fields)) {
          if (f.type !== "record" || !f.kind || heard.has(f.kind)) continue;
          heard.add(f.kind);
          others(f)?.onNames?.(() => {
            for (const t of cfg.tables) if (t.fields.some((o) => o.kind === f.kind)) tell(t.name);
          });
        }
      });
      told = (name) => {
        // Filled in the same app open in another pane.
        if (!real && samples.size() > 0) settle();
        tell(name);
      };

      const save = (t: TableSpec, given: AppRecord, from?: AppRecord, follows = false): AppRecord => {
        const r = numbering(t, given);
        if (!rows.get(t.name)?.has(r.id) && (rows.get(t.name)?.size ?? 0) >= cfg.rows) throw new Error(`This app can keep ${cfg.rows} ${t.many}. Remove some first.`);
        removed.delete(r.id);
        keep(t.name, r);
        files?.saved(t, r);
        if (follows && store?.follow) store.follow(t.name, r).catch(() => undefined);
        else store?.put(t.name, r, from);
        tell(t.name);
        return r;
      };
      const take = (t: TableSpec, r: AppRecord) => {
        live(t.name).delete(r.id);
        removed.add(r.id);
        if (real) store?.drop(t.name, r.id);
        tell(t.name);
      };
      /** An example, or a sample, the person's own record points at becomes theirs, or the link would lead nowhere. */
      const keepLinked = (t: TableSpec, fields: Record<string, unknown>) => {
        for (const f of t.fields) {
          const id = String(fields[f.name]);
          const linked = f.type === "link" ? (examples.get(f.table ?? "")?.get(id) ?? samples.of(f.table ?? "").get(id)) : undefined;
          const to = cfg.tables.find((o) => o.name === f.table);
          if (!linked || !to || rows.get(to.name)?.has(linked.id)) continue;
          const { demo: _demo, [tools.noMark]: _no, ...own } = linked;
          // Kept before what it points at is looked for: two may point at each other.
          save(to, own as AppRecord);
          keepLinked(to, own);
          samples.drop(to.name, id);
        }
      };

      /** What the page says of a record that did something by itself (acted.ts). Null where no table has rules. */
      const doing = makeActed?.(win.document) ?? null;
      const linkName = (name: string, id: string) => { const t = byName(name), r = t && one(t.name, id); return t && r ? tools.title(t, r) : ""; };
      /** Who is there, for a field that starts with them: known while the records are shared. */
      const me = () => store?.people?.().find((p) => p.me)?.name ?? "";
      /** What is wrong with what is typed in a form, a sentence for each field, by the rules of add and update. Nothing is saved. */
      const check = (t: TableSpec, values: unknown, id: unknown): Record<string, string> => {
        const out: Record<string, string> = {};
        const from = one(t.name, id ?? "") ?? null;
        const given = { ...(values && typeof values === "object" ? values : {}) } as Record<string, unknown>;
        // What is as it was is not looked at, as in `change`: it may be from before the rule.
        if (from) for (const f of t.fields) if (JSON.stringify(given[f.name]) === JSON.stringify(from[f.name])) delete given[f.name];
        const tell = (name: string, why: string) => void (out[name] ??= why);
        const made = tools.make(cfg.tables, t, given, from, rowsOf, true, (real || !from) && !(from && isSample(t.name, id)) ? held.get(t.name)?.find : undefined, tell);
        // Steps that are left are told when it is saved, with the steps themselves (steps.ts).
        tools.rules(t, made, from, (name, why, step) => { if (!step || !from) tell(name, why); });
        return out;
      };

      const apis = new Map<string, unknown>();
      const api = (t: TableSpec) => {
        // `opened`: the record as it was when a form opened on it. What the person did not change there is not put back over
        // what a teammate, the Agent or a job wrote since.
        // `back`: something is put back, to this. What the record had it may have again, and nothing starts by it.
        const change = asked((id: unknown, patch: unknown, opened?: unknown, back?: Partial<AppRecord>) => {
          const from = one(t.name, id);
          const sample = isSample(t.name, id);
          if (!from) throw new Error(`This ${t.one} is not there any more.`);
          const given = { ...(patch && typeof patch === "object" ? patch : {}) } as Record<string, unknown>;
          // A record of another app is the same one whatever it is called by now.
          const same = (v: unknown) => JSON.stringify((v as { ref?: unknown } | null | undefined)?.ref || v);
          const had = (opened && typeof opened === "object" ? opened : {}) as Record<string, unknown>;
          // Left alone, so not looked at either: what it points to may be gone by now. A form gives text, also for a number.
          for (const f of t.fields) if (had[f.name] !== undefined && (same(given[f.name]) === same(had[f.name]) || (f.type === "number" && String(given[f.name]) === String(had[f.name])))) delete given[f.name];
          // Two people changed the files of one field: what each added and took away holds.
          const joined = new Set<string>();
          for (const f of t.fields) {
            const both = tools.bothFiles(f, had[f.name], given[f.name], from[f.name]);
            if (both) { given[f.name] = both; joined.add(f.name); }
          }
          const last = before.get(`${t.name}/${from.id}`);
          const was = back && ({ ...last, ...back } as AppRecord);
          const made = tools.make(cfg.tables, t, given, from, rowsOf, true, real && !sample ? held.get(t.name)?.find : undefined, undefined, was);
          // What goes back to how it was is as it was, also a day that has passed since.
          const next = back ? made : tools.rules(t, made, from, undefined, last);
          for (const f of t.fields) if (had[f.name] !== undefined && same(next[f.name]) === same(had[f.name])) next[f.name] = from[f.name];
          tools.along(t, next, from, was);
          // Both changed one field: the person hears once what is there now, and saving again uses theirs.
          const over = t.fields.filter((f) => {
            const [mine, there, was] = [next[f.name], from[f.name], had[f.name]].map(same);
            const heard = `${t.name}/${from.id}/${f.name}/${there}`;
            if (!real || sample || was === undefined || there === was || there === mine || joined.has(f.name) || heardOf.has(heard)) return false;
            heardOf.add(heard);
            return true;
          });
          if (over.length > 0) {
            const now = over.map((f) => {
              const v = from[f.name];
              const text = ["link", "file", "yesno", "date", "datetime"].includes(f.type) ? "" : tools.text(Array.isArray(v) ? v.join(", ") : f.type === "record" ? ((v as { name?: unknown } | null)?.name ?? "") : (v ?? ""), 81, false);
              return `${tools.say(f)}${text ? ` (now “${text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text}”)` : ""}`;
            });
            throw new Error(`Changed since you opened this: ${now.join(", ")}. Save again to use yours instead.`);
          }
          const { to: r, next: after, drop } = rolled(t, from, { ...from, ...(real ? known(t, next) : next), updatedAt: Date.now() } as AppRecord, rowsOf, !!back);
          // The next one first: a table with no room for it says so before anything is changed.
          if (real && after && !sample) save(t, after, undefined, true);
          // An example is tried out in place and stays an example: nothing about it is saved. A sample stays one too, and so does the one after it.
          if (sample) for (const x of after ? [after, r] : [r]) samples.put(t.name, x);
          else if (real) {
            keepLinked(t, next);
            save(t, r, from);
          }
          else {
            for (const x of after ? [r, after] : [r]) examples.get(t.name)?.set(x.id, x);
            tell(t.name);
          }
          const early = drop && live(t.name).get(drop);
          if (early) take(t, early);
          else if (drop && isSample(t.name, drop)) samples.drop(t.name, drop);
          before.set(`${t.name}/${from.id}`, from);
          if (!back) doing?.show(t, from, r, linkName, () => unruled(t, r.id));
          return copy(r, t);
        });
        /** Out of the way, or back. An example is tried out in place, as with any other change. */
        const put = (id: unknown, on: boolean) => {
          const from = one(t.name, id);
          if (!from) throw new Error(`This ${t.one} is not there any more.`);
          if (!!tools.old(from) === on) return copy(from, t);
          const r = tools.shelve(from, on ? me() : null);
          if (isSample(t.name, id)) samples.put(t.name, r);
          else if (real) save(t, r, from);
          else {
            examples.get(t.name)?.set(r.id, r);
            tell(t.name);
          }
          return copy(r, t);
        };
        /** Puts back what the record did by itself, and leaves the change that started it. */
        const unruled = (t: TableSpec, id: string) => {
          const r = one(t.name, id);
          if (!r || !tools.acts) return null;
          const { _auto: _no, ...was } = tools.acts.undo(r);
          return Object.keys(was).length > 0 ? change(id, was, undefined, was) : null;
        };
        return Object.freeze({
          all: () => all(t),
          /** Finished work out of the way: not in `all()` any more, found by `get` and `archived`, brought back as it was. */
          archive: asked((id: unknown) => put(id, true)),
          unarchive: asked((id: unknown) => put(id, false)),
          archived: () => shelf(t).map((r) => copy(r, t)),
          /** When this one was archived and by whom, or null. */
          archivedAt: (id: unknown) => {
            const r = one(t.name, id);
            return r ? tools.old(r) : null;
          },
          get: (id: unknown) => {
            // One that was joined into another is that one now: a link or a hand-over from before still finds it.
            const r = one(t.name, id) ?? one(t.name, nowId(t.name, id));
            return r ? copy(r, t) : null;
          },
          /** The record that came after this one, in a table whose records come back. */
          next: (id: unknown) => {
            const r = t.repeats && one(t.name, tools.nextId(String(id)));
            return r ? copy(r, t) : null;
          },
          add: asked((input: unknown) => {
            const fields = tools.rules(t, tools.make(cfg.tables, t, tools.start(t, input, me()), null, rowsOf, true, held.get(t.name)?.find), null);
            if (!real) {
              keepLinked(t, fields);
              settle();
              tellAll();
            } else keepLinked(t, fields);
            const now = Date.now();
            const last = made.get(t.name) ?? 0;
            // Records made in the same moment keep the order they were made in.
            const r = tools.act(t, null, { ...known(t, fields), id: tools.id(), createdAt: Math.max(now, last < now + 60_000 ? last + 1 : now), updatedAt: now } as AppRecord, myName(), input);
            const got = save(t, r);
            drafts?.saved(t.name, "");
            doing?.show(t, null, got, linkName, () => unruled(t, r.id));
            return copy(got, t);
          }),
          update: asked((id: unknown, patch: unknown, opened?: unknown) => {
            try {
              const r = change(id, patch, opened);
              drafts?.saved(t.name, r.id);
              return r;
            } catch (err) {
              // Only its steps are in the way of what the person just pressed: they come up, to be done there and then (steps.ts).
              if ((err as { steps?: true }).steps && win.navigator?.userActivation?.isActive) (err as { shown?: boolean }).shown = (mini() as { stepsFirst?(table: string, id: string, patch: unknown, opened: unknown): boolean }).stepsFirst?.(t.name, String(id), patch, opened) === true;
              throw err;
            }
          }),
          /** Why fields of this record changed by themselves, in words, with what puts them back. Null when nothing of that stands. */
          why: (id: unknown) => {
            const r = one(t.name, id);
            const text = r && doing ? doing.said(t, r, linkName) : "";
            return r && text ? { text, undo: () => unruled(t, r.id) } : null;
          },
          check: (values: unknown, id?: unknown) => check(t, values, id),
          /** What today's rules would not take of this record as it stands: `{ message, was }` for each field. */
          older: (id: unknown) => {
            const r = one(t.name, id);
            return r ? tools.older(cfg.tables, t, r, rowsOf, real && !isSample(t.name, id) ? held.get(t.name)?.find : undefined) : {};
          },
          /** The least and the most a number or a day can be, for the field itself: the arrows and the calendar stop there. */
          get limits() {
            const now = new Date();
            const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
            return Object.fromEntries(
              t.fields.flatMap((f) => {
                const out: { min?: number | string; max?: number | string } = {};
                for (const { op, to } of f.type === "number" || f.type === "date" ? (f.rules?.all ?? []) : []) if (!("field" in to) && op.length === 2) out[op === ">=" ? "min" : "max"] = "number" in to ? to.number : today;
                return Object.keys(out).length ? [[f.name, out] as const] : [];
              }),
            );
          },
          /** What a form for a new record opens with: `given`, and the "defaults" of the table for the rest. */
          start: (given?: unknown) => {
            const own = Array.from(rows.get(t.name)?.values() ?? []).filter((r) => r.mine !== false).sort(tools.order);
            const out = tools.start(t, given, me(), own[own.length - 1] ?? null);
            for (const f of t.fields) {
              const list = f.type === "link" ? Array.from(live(f.table ?? "")?.values() ?? []).filter((r) => !tools.old(r)) : [];
              // What the last one belonged to may be gone; and where there is only one it can be, that is the one.
              if (f.type === "link" && f.start === "last" && !list.some((r) => r.id === out[f.name])) delete out[f.name];
              if (f.required && list.length === 1 && out[f.name] === undefined) out[f.name] = list[0]?.id;
            }
            return out;
          },
          remove: (id: unknown) => {
            const r = one(t.name, id);
            if (!r) return null;
            if (isSample(t.name, id)) {
              samples.drop(t.name, r.id);
              return copy(r, t);
            }
            const unseen = [...tools.aside(r, t), ...(t.hidden ?? []).map((f) => f.name), ...(aside(t) ? [cfg.brought] : [])].filter((name) => r[name] !== undefined);
            away.set(r.id, Object.fromEntries(unseen.map((name) => [name, r[name]])));
            take(t, r);
            drafts?.saved(t.name, r.id, true);
            return copy(r, t);
          },
          /**
           * Puts back what `remove` returned: the Undo of a removal. With `saved`, what `update` returned, it is the Undo of a change:
           * the record is as before again, unless somebody changed the same fields since or removed it. Then theirs stays, and it is null.
           */
          restore: asked((record: unknown, saved?: unknown) => {
            const r = tools.read(t, record);
            if (!r) throw new Error(`Give the ${t.one} that remove() returned.`);
            const after = saved === undefined ? null : tools.read(t, saved);
            if (after) {
              const from = one(t.name, r.id);
              const is = (a: AppRecord, b: AppRecord, name: string) => JSON.stringify(a[name]) === JSON.stringify(b[name]);
              const mine = t.fields.filter((f) => !is(r, after, f.name));
              if (!from || mine.some((f) => !is(from, after, f.name))) return null;
              const back = change(from.id, Object.fromEntries(mine.map((f) => [f.name, r[f.name]])), undefined, r);
              // Set to come back and finished in one go: taking the finish back gives it the repeat of the next one, which it did not have.
              const again = t.fields.filter((f) => f.repeat && !mine.includes(f) && !is(r, back, f.name));
              return again.length ? change(from.id, Object.fromEntries(again.map((f) => [f.name, r[f.name]])), undefined, r) : back;
            }
            // A teammate put it back already, and may have gone on with it: it stays as they have it.
            const there = removed.has(r.id) && live(t.name).get(r.id);
            if (there) return copy(there, t);
            for (const f of t.hidden ?? []) delete r[f.name];
            Object.assign(r, away.get(r.id));
            if (real && r.demo === true) {
              samples.put(t.name, r, false);
              return copy(r, t);
            }
            // One of the person's own (a scheduled job made it, jobs.ts) ends the examples, as add() does.
            if (!real && r.demo !== true) {
              settle();
              tellAll();
            }
            if (real) save(t, r);
            else {
              examples.get(t.name)?.set(r.id, r);
              tell(t.name);
            }
            return copy(r, t);
          }),
          ...tools.counting(t, () => all(t)),
          onChange: (fn: unknown) => {
            if (typeof fn !== "function") return () => undefined;
            const set = listeners.get(t.name);
            set?.add(fn as (records: AppRecord[]) => void);
            return () => void set?.delete(fn as (records: AppRecord[]) => void);
          },
          /** Shows these until the person has a record of their own. Never saved, and never seen outside the page. */
          examples: (list: unknown) => {
            if (!Array.isArray(list)) return;
            starts.set(t.name, list.slice(0, 300));
            if (real) return;
            const into = examples.get(t.name) as Map<string, AppRecord>;
            const now = Date.now();
            const by = tools.numbers(t);
            list.slice(0, 300).forEach((given, i) => {
              const fields = tools.make(cfg.tables, t, given, null, rowsOf);
              const own = given && typeof given === "object" ? (given as { id?: unknown }).id : undefined;
              const id = typeof own === "string" && own ? own : tools.id();
              into.set(id, { ...fields, id, demo: true, ...(by ? { [tools.noMark]: by.text(by.lead(now), by.first + i) } : {}), createdAt: now - 60_000 + i, updatedAt: now } as AppRecord);
            });
            tell(t.name);
          },
        });
      };

      /**
       * A teammate's earlier version of this app, or of Mini, does not know that a record comes back: one finished there is done and
       * still says how often, which nothing here ever writes. Whoever has the app open then makes the next one, as if it had been
       * finished here. Only of a record that was seen open, or that changed long after it was made: a list of old work brought in from
       * elsewhere stays as it is. A moment later, so one that is opened again at once is left alone.
       */
      const seenOpen = new Set<string>();
      const late = new Map<string, [TableSpec, string]>();
      const often = (t: TableSpec, r: AppRecord) => t.fields.some((f) => f.name === t.repeats?.field && f.options?.[0] !== r[f.name]);
      const isDone = (t: TableSpec, r: AppRecord) => t.repeats?.done.includes(r[t.repeats.status] as string) === true;
      let comes: ReturnType<typeof setTimeout> | null = null;
      const comeBack = () => {
        comes = null;
        const list = Array.from(late.values());
        late.clear();
        if (store?.sharing?.()?.problem) return;
        for (const [t, id] of list) {
          const r = rows.get(t.name)?.get(id);
          if (!r || !t.repeats || !isDone(t, r) || !often(t, r)) continue;
          const { to, next } = rolled(t, { ...r, [t.repeats.status]: t.repeats.open }, r, (n) => tools.over(rows.get(n) ?? new Map<string, AppRecord>()), true);
          if (to === r) continue;
          try {
            // Whose the record is, the next one is too: it is not of whoever happened to look.
            if (next) save(t, { ...next, ...(typeof r.addedById === "string" ? { addedBy: r.addedBy, addedById: r.addedById } : {}) }, undefined, true);
            save(t, { ...to, updatedAt: Date.now() }, r);
          } catch {
            // No room for the next one: the record still says how often.
          }
        }
      };
      const look = () => {
        for (const t of cfg.tables)
          if (t.repeats)
            for (const r of rows.get(t.name)?.values() ?? []) {
              if (!often(t, r) || tools.old(r)) continue;
              const key = `${t.name}/${r.id}`;
              if (!isDone(t, r)) seenOpen.add(key);
              else if (seenOpen.has(key) || r.updatedAt - r.createdAt > 3_600_000) late.set(key, [t, r.id]);
            }
        if (late.size > 0 && !comes) comes = setTimeout(comeBack, 3000);
      };
      look();
      renumber();

      // Changes made elsewhere: the Agent, another app, or this app open in a second pane.
      store?.watch((name, id, saved) => {
        look();
        renumberSoon();
        if (!name || !id) {
          void load().then(() => {
            if (any()) settle();
            tellAll(true);
            look();
          }, () => undefined);
          return;
        }
        const t = byName(name);
        const own = t && rows.get(t.name);
        if (!t || !own) return;
        const next = saved === null || saved === undefined ? null : tools.read(t, saved);
        const now = own.get(id);
        // Our own change comes back with its fields in another order: nothing to draw again for.
        const a = now as Record<string, unknown> | undefined;
        if (next ? a && Object.keys(a).length === Object.keys(next).length && Object.entries(next).every(([k, v]) => JSON.stringify(a[k]) === JSON.stringify(v)) : !now) return;
        if (next) keep(t.name, next);
        else own.delete(id);
        if (next && !real) {
          settle();
          tellAll(true);
        }
        tell(t.name, true);
        look();
      });

      /** One's own examples can be tried out, whatever is shared. `record`: one of the table's, or its id. */
      const may = (what: unknown, t?: TableSpec, record?: unknown): boolean => {
        if (what !== "add" && what !== "edit" && what !== "remove" && what !== "manage") throw new Error('Ask mini.can("add", "edit", "remove" or "manage").');
        const id = record && typeof record === "object" ? (record as { id?: unknown }).id : record;
        // A sample is only this person's, whatever they may do with the shared records.
        if (t && what !== "add" && what !== "manage" && isSample(t.name, id)) return true;
        return store?.may?.(what, t?.name, id === undefined || id === null || id === "" ? undefined : String(id)) ?? true;
      };
      needs(win.document, (what, name, id) => may(what, name === undefined ? undefined : byName(name), id), (fn) => {
        const before = drawn;
        drawn = () => {
          before();
          fn();
        };
      });

      const apply: RecordsIo["apply"] = async (moves, whole) => {
        const at = (m: Move) => rows.get(m.table)?.get((m.from ?? m.to)?.id ?? "") ?? null;
        const show = (m: Move, r: AppRecord | null) => {
          if (r) keep(m.table, r);
          else rows.get(m.table)?.delete((m.from ?? m.to)?.id ?? "");
        };
        const alike = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
        const fields = (m: Move) => byName(m.table)?.fields ?? [];
        const is = (m: Move, r: AppRecord | null) => { const now = at(m); return now && r ? fields(m).every((f) => alike(now[f.name], r[f.name])) : !now && !r; };
        /** What the records are now, for everyone: somebody else may have been first with some. */
        const again = async () => {
          if (!store?.sharing?.()) return;
          await load();
          tellAll(true);
        };
        for (const m of moves) if (m.to) known(byName(m.table) as TableSpec, m.to);
        if (!real && numbered.length) settle();
        for (const m of moves) if (m.to) m.to = numbering(byName(m.table) as TableSpec, m.to);
        // Shown first, so the app draws once and not at every part that is saved.
        for (const m of moves) show(m, m.to);
        if (!real) settle();
        tellAll();
        const kept: Move[] = [];
        const doubt: Move[] = [];
        try {
          if (!store?.saveAll) throw new Error("Mini could not save them.");
          const beaten = (await store.saveAll(moves, (part, sure) => void (sure === false ? doubt : kept).push(...part))) || [];
          if (beaten.length > 0) await again();
          const stay = beaten.filter((m) => !is(m, m.to));
          if (stay.length > 0 && (whole || beaten.length === moves.length)) throw new Error(`Someone else changed ${moves.length > 1 ? "some of them" : "it"} at the same moment.`);
          // What one that stays points to stays with it, and so on.
          const needed: Move[] = [];
          for (const queue = [...stay]; queue.length > 0; ) {
            const m = queue.pop() as Move;
            for (const f of fields(m)) {
              const need = f.type === "link" && moves.find((o) => o.table === f.table && !o.to && o.from?.id === (at(m) ?? m.from)?.[f.name] && !at(o));
              if (need && !needed.includes(need)) queue.push(need), needed.push(need);
            }
          }
          if (needed.length > 0) {
            await store.saveAll(needed.map((m) => ({ table: m.table, from: null, to: m.from })), () => undefined);
            await again();
          }
          const done = moves.filter((m) => !beaten.includes(m) && !needed.includes(m));
          for (const m of done) {
            const t = m.to && byName(m.table);
            if (t && m.to) files?.saved(t, m.to);
          }
          return { done, stay: stay.length, needed };
        } catch (err) {
          await again();
          // Only what this wrote goes back, not what somebody did with it since.
          const back = [...kept, ...doubt].flatMap((m): Move[] => {
            const from = at(m);
            if (!m.from || !m.to || !from) return is(m, m.to) ? [{ table: m.table, from, to: m.from }] : [];
            return [{ table: m.table, from, to: is(m, m.to) ? m.from : ({ ...from, ...Object.fromEntries(fields(m).filter((f) => alike(from[f.name], m.to?.[f.name])).map((f) => [f.name, m.from?.[f.name]])) } as AppRecord) }];
          });
          const why = err instanceof Error ? err.message : String(err);
          try {
            for (const m of moves) if (is(m, m.to)) show(m, m.from);
            tellAll();
            if (back.length > 0) await store?.saveAll?.(back, () => undefined);
            await again();
          } catch {
            // What is still saved is shown again: the page says what is there.
            for (const m of kept) show(m, m.to);
            tellAll();
            await again();
            if (kept.length === 0) throw new Error(`Mini stopped answering, so some of them may have been saved. Look again when it is back. ${why}`);
            throw new Error(`Only ${kept.length} of ${moves.length} records were saved. ${why}`);
          }
          throw new Error(`Nothing was changed. ${why}`);
        }
      };
      const ownReports: ReportStore = {
        async list() {
          const { entries = [] } = ((await kept?.cap("storage.kv", "getPrefix", { prefix: cfg.reports, limit: 200 })) ?? {}) as { entries?: Array<{ key: string; value: unknown }> };
          return entries.map((e) => ({ id: e.key.slice(cfg.reports.length), value: e.value, mine: true }));
        },
        save: async (id, value) => void (await kept?.cap("storage.kv", "set", { key: cfg.reports + id, value })),
        remove: async (id) => void (await kept?.cap("storage.kv", "delete", { key: cfg.reports + id })),
        may: () => true,
        onChange: () => () => undefined,
      };
      // Records that could not be read are not missing: a copy or a clean start would treat them so.
      let several: ((table: string) => Several | null) | null = null;
      /** The person's name while records are shared, for all the rows of one draw. */
      let named: string | null = null;
      const quick = quickOf({
        tables: cfg.tables,
        plans: cfg.quick,
        table: (name) => (mini() as unknown as { table(name: string): ReturnType<QuickPageIo["table"]> }).table(name),
        title: tools.title,
        me: () => {
          if (named === null) {
            const now = store?.sharing?.();
            named = now ? now.me?.name || me() : "";
            queueMicrotask(() => { named = null; });
          }
          return named;
        },
        shared: () => !!store?.sharing?.(),
        can: (table, id) => may("edit", byName(table), id),
      });
      if (loaded) {
        const io: RecordsIo = {
          tables: cfg.tables,
          tools,
          rows: (name) => Array.from(rows.get(name)?.values() ?? []).sort(tools.order),
          any: (name) => (rows.get(name)?.size ?? 0) > 0,
          limit: () => store?.sharing?.()?.rows ?? cfg.rows,
          sharing: () => { const s = store?.sharing?.(); return s ? { readers: `Everyone in ${s.workspace}`, ...s } : null; },
          may: (what, name, id) => store?.may?.(what, name, id) ?? true,
          names: (name, field) => store?.names?.(name, field) ?? [],
          handTo: () => store?.handTo?.() ?? [],
          handOver: (name, ids, to) => store?.handOver?.(name, ids, to),
          apply,
          ...(host ? { note: { get: async () => ((await host.cap("storage.kv", "get", { key: cfg.notes })) as { value?: unknown } | null)?.value, set: (value) => host.cap("storage.kv", "set", { key: cfg.notes, value }) } } : {}),
          long: (text) => mini().long?.(text),
          show: (table, id) => (mini() as { showRecord?(table: string, id: string): void }).showRecord?.(table, id),
          reports: { own: ownReports, shared: () => store?.reports?.() ?? null },
          ...(files ? { file: { url: fileUrl, put: files.put, show: viewFile } } : {}),
          samples: {
            count: samples.size,
            rows: (name) => Array.from(samples.of(name).values()).sort(tools.order),
            changed: () => samples.changed().length,
            starts: (name) => starts.get(name) ?? [],
            asked: samples.asked,
            fill: (made) => {
              if (!real) settle();
              samples.set({ v: 1, rows: made, changed: [] });
            },
            clear: (keep) => {
              const before = samples.state();
              const mine: [TableSpec, AppRecord][] = [];
              if (keep)
                for (const [t, r] of samples.changed()) {
                  const { demo: _demo, ...own } = r;
                  if (rows.get(t.name)?.has(r.id)) continue;
                  keepLinked(t, own);
                  save(t, own as AppRecord);
                }
              for (const t of cfg.tables) for (const r of before.rows[t.name] ?? []) if (rows.get(t.name)?.has(r.id)) mine.push([t, r]);
              samples.set(null);
              return () => {
                for (const [t, r] of mine) {
                  // Changed since: then it is the person's, and stays.
                  if (rows.get(t.name)?.get(r.id)?.updatedAt !== r.updatedAt) continue;
                  rows.get(t.name)?.delete(r.id);
                  store?.drop(t.name, r.id);
                }
                samples.set({ ...before, rows: Object.fromEntries(Object.entries(before.rows).map(([name, list]) => [name, list.filter((r) => !rows.get(name)?.has(r.id))])) });
              };
            },
          },
          onChange: (fn) => {
            const before = drawn;
            drawn = () => {
              before();
              fn();
            };
          },
        };
        several = panel?.(io) ?? null;
        marks(io);
        front = yours({
          tables: cfg.tables,
          tools,
          rows: io.rows,
          shared: () => !!store?.sharing?.(),
          // Who has just joined may not be among the names others can choose yet. The page knows them all the same.
          people: () => {
            const all = store?.people?.() ?? [], me = store?.sharing?.()?.me?.name;
            return !me || all.some((p) => p.me) ? all : [...all, { name: me, me: true }];
          },
          asks: (table, id) => !!(mini() as { links?(table: string, id: string): { approval?: { yours?: unknown } | null } | null }).links?.(table, id)?.approval?.yours,
          quick: (t, r) => quick(t, r, { most: 2 }),
          open: (table, id) => (mini() as { showRecord?(table: string, id: string): void }).showRecord?.(table, id),
          onChange: io.onChange,
          start: { get: () => local.getItem(cfg.start), set: (v) => local.setItem(cfg.start, v) },
        });
      }

      const hand = makeHand({
        rows: (name) => [...Array.from(live(name).values()), ...(real ? Array.from(samples.of(name).values()) : [])],
        one,
        may: (name, id) => may("edit", byName(name), id),
        who: () => store?.sharing?.()?.workspace ?? "",
        put: asked((name: string, next: AppRecord, from: AppRecord) => {
          if (isSample(name, next.id)) samples.put(name, next);
          else if (real) save(byName(name) as TableSpec, next, from);
          else {
            examples.get(name)?.set(next.id, next);
            tell(name);
          }
        }),
      });
      const underNames = (word: "view" | "template") => makeViews(win, local, cfg.views, () => (word === "view" ? store?.views?.() : store?.starts?.()) ?? null, () => store?.sharing?.()?.workspace ?? null, (table) => byName(table)?.fields ?? [], word, (table, name, id) => { const f = byName(table)?.fields.find((x) => x.name === name); return f?.type === "link" && f.table ? nowId(f.table, id) : id; });
      const views = underNames("view"), templates = underNames("template");
      return {
        table: (name: unknown) => {
          const t = byName(String(name));
          if (!t) throw new Error(`This app has no table called "${String(name)}".`);
          if (!apis.has(t.name)) apis.set(t.name, api(t));
          return apis.get(t.name);
        },
        ...(files ? { keepFile: (file: unknown) => files?.keep(file).catch((err) => { throw no(err); }), fileUrl, viewFile } : {}),
        /**
         * For a form of Mini's (blocks.ts `fields`, openRecord.ts): what was typed in it and not saved, kept as it is typed (drafts.ts).
         * Null for an example, which is only tried out. `given`: what a new record is started from.
         */
        draft: (name: unknown, id?: unknown, given?: unknown) => {
          const t = byName(String(name));
          const on = id === undefined || id === null ? "" : String(id);
          if (!t || !drafts || (on && (!real || one(t.name, on)?.demo === true))) return null;
          const from = t.fields.flatMap((f) => {
            const v = f.type === "link" || f.type === "record" ? (given as Record<string, unknown> | null | undefined)?.[f.name] : null;
            return v ? [`${f.name}=${typeof v === "object" ? (v as { ref?: string; name?: string }).ref || (v as { name?: string }).name : String(v)}`] : [];
          });
          const form = drafts.open(t.name, on, from, (v) => files?.saved(t, v as AppRecord));
          const r = on ? one(t.name, on) : null;
          if (!form.kept) return form;
          const kept = { ...form.kept, v: { ...form.kept.v }, w: { ...form.kept.w } };
          // Typed in an earlier version of the app: under the names that fields and words had then.
          for (const f of t.fields) for (const of of [kept.v, kept.w]) {
            const old = f.name in of ? undefined : f.moved?.find((o) => o.name in of && !t.fields.some((x) => x.name === o.name));
            let v = of[old?.name ?? f.name];
            if (f.type === "file" && v && Array.isArray(v) !== !!f.many) v = f.many ? [v] : (v as unknown[])[0] ?? null;
            if (typeof v === "string" && f.was && Object.hasOwn(f.was, v)) v = f.was[v];
            if (v !== undefined) of[f.name] = v;
          }
          if (!r) return { ...form, kept };
          // A teammate changed the files of one field meanwhile: what each added and took away holds, as when it is saved.
          for (const f of t.fields) {
            const both = tools.bothFiles(f, kept.w[f.name], kept.v[f.name], r[f.name]);
            if (both) { kept.v[f.name] = both; kept.w[f.name] = r[f.name]; }
          }
          return { ...form, kept };
        },
        people: () => store?.people?.() ?? [],
        /**
         * For a job or a tool that runs in the page (jobs.ts): the records as they are kept, with what stands beside their fields, and
         * what it changed of them, each over the record as it is by now.
         */
        keptRecords: Object.freeze({
          rows: (name: string) => Array.from(rowsOf(name)),
          save: (changes: Parameters<PageRecords["save"]>[0], onto: Parameters<PageRecords["save"]>[1]) => {
            // One of the person's own ends the examples, as add() does.
            if (!real && changes.some((c) => c.record && c.record.demo !== true)) {
              settle();
              tellAll();
            }
            for (const c of changes) {
              const t = byName(c.table);
              const now = t && (one(t.name, c.id) ?? null);
              const to = t && onto(c, now ?? null);
              if (!t || to === undefined) continue;
              const sample = isSample(t.name, c.id) || to?.demo === true;
              if (sample && real) {
                if (to) samples.put(t.name, to);
                else samples.drop(t.name, c.id);
              } else if (!to) take(t, now as AppRecord);
              else if (real) save(t, to, now ?? undefined);
              else {
                examples.get(t.name)?.set(to.id, to);
                tell(t.name);
              }
            }
          },
        } satisfies PageRecords),
        /** What people do most with a record, as buttons for its row or card (quickActs.ts). */
        quick: (name: unknown, record: unknown, o?: unknown) => {
          const t = byName(String(name));
          if (!t) throw new Error(`This app has no table called "${String(name)}".`);
          const r = record && typeof record === "object" ? (record as AppRecord) : one(t.name, record);
          return quick(t, r ?? ({} as AppRecord), { most: 2, ...(o && typeof o === "object" ? (o as QuickAsk) : {}) });
        },
        // The way from a list to Mini's window for many at once (recordsPanel.ts): Mini's own blocks draw it. Null: there is none.
        several: (name: unknown) => {
          const t = byName(String(name));
          return (t && several && several(t.name)) || null;
        },
        // The saved views of one table's list (views.ts): Mini's own blocks draw them.
        views: (name: unknown) => {
          const t = byName(String(name));
          if (!t) throw new Error(`This app has no table called "${String(name)}".`);
          return views(t.name);
        },
        // What a new record of a table can start from (starts.ts): the form draws it.
        starts: (name: unknown) => {
          const t = byName(String(name));
          if (!t) throw new Error(`This app has no table called "${String(name)}".`);
          return templates(t.name);
        },
        // The order a team gives its records by hand, and what it pinned (hand.ts): Mini's own blocks show and change them.
        hand: (name: unknown) => {
          const t = byName(String(name));
          return t ? hand(t.name) : null;
        },
        can: (what: unknown, name?: unknown, record?: unknown) => {
          const t = name === undefined || name === null ? undefined : byName(String(name));
          if (t === undefined && name !== undefined && name !== null) throw new Error(`This app has no table called "${String(name)}".`);
          return may(what, t, record);
        },
        comments: (name: unknown, id: unknown) => {
          const t = byName(String(name));
          if (!t) throw new Error(`This app has no table called "${String(name)}".`);
          return isSample(t.name, id) ? null : (store?.comments?.(t.name, nowId(t.name, id)) ?? null);
        },
        links: (name: unknown, id: unknown) => {
          const t = byName(String(name));
          if (!t) throw new Error(`This app has no table called "${String(name)}".`);
          return store?.links?.(t.name, nowId(t.name, id)) ?? null;
        },
        // What is to be done before a record is finished, and who did what (steps.ts). Null: one of these is never finished, or it is not there.
        steps: (name: unknown, id: unknown): StepsHere | null => {
          const t = byName(String(name)), rules = tools.steps, r = t && one(t.name, nowId(t.name, id)), list = t && r && rules?.of(t.name, r);
          if (!t || !r || !rules || !list) return null;
          const set = asked((key: string, note: StepNote | null) => {
            const from = one(t.name, r.id);
            if (!from) throw new Error(`This ${t.one} is not there any more.`);
            const to = { ...from, [rules.key(key)]: note, updatedAt: Date.now() } as AppRecord;
            if (isSample(t.name, from.id)) samples.put(t.name, to);
            else if (real) save(t, to, from);
            else {
              examples.get(t.name)?.set(to.id, to);
              tell(t.name);
            }
          });
          return {
            list,
            left: list.filter((s) => s.at === null).length,
            finished: rules.finished(t.name, r),
            can: may("edit", t, r.id),
            set: (key, on) => {
              const s = list.find((x) => x.id === key);
              if (s && (s.at !== null) !== on) set(key, { t: s.text, ...(s.added ? { x: 1 as const } : {}), ...(on ? { by: me(), at: Date.now() } : {}) });
            },
            add: (text) => {
              const t = tools.text(text, 100, false);
              if (t && list.filter((s) => s.added).length < 20) set(tools.id(), { t, x: 1 });
            },
            drop: (key) => set(key, null),
          };
        },
        // For Mini's own parts that show a record or a form (openRecord.ts, blocks.ts): whose time is whose.
        written: (name: unknown, id: unknown) => { const t = byName(String(name)); return (t && store?.written?.(t.name, id === undefined ? undefined : nowId(t.name, id))) || null; },
        // For Mini's own part that opens records (openRecord.ts).
        missing: (name: unknown, id: unknown) => {
          const t = byName(String(name));
          return !!t && (store?.missing?.({ table: t.name, id: String(id) }) ?? false);
        },
        // Before the app is asked to show a record: gives the way back to this person's own page.
        front: () => front?.leave() ?? null,
        handed: (fn: unknown) => { if (typeof fn === "function") hands.push(fn as (table: string, id: string, to: string | null) => void); },
        // For the finder and the ready-made lists: what is on screen now, so that a meeting can go through just that.
        listing: (name: unknown, records: unknown, el?: unknown) => {
          const t = byName(String(name));
          if (t && Array.isArray(records)) store?.listing?.({ table: t.name, ids: records.flatMap((r: { id?: unknown } | null) => (r && typeof r.id === "string" && !isSample(t.name, r.id) ? [r.id] : [])), el: el instanceof Element ? el : null });
        },
        // Not "due": in a job, mini.due is the time it was due.
        reminder: (name: unknown, id: unknown) => {
          const t = byName(String(name));
          if (!t) throw new Error(`This app has no table called "${String(name)}".`);
          return store?.due?.(t.name, String(id)) ?? null;
        },
        // Null while the records are still opening.
        reminded: () => (store ? (store.reminded?.() ?? (store.reminded ? null : [])) : null),
        // `sheet`: Mini's own window of a record (openRecord.ts), which can stand over the page of another one.
        viewing: (name?: unknown, id?: unknown, sheet?: unknown) => {
          const t = name === undefined || name === null ? null : byName(String(name));
          if (t === undefined) throw new Error(`This app has no table called "${String(name)}".`);
          if (sheet !== true) front?.viewing(!!t && !!id);
          store?.showing?.(t && id && !isSample(t.name, id) ? { table: t.name, id: nowId(t.name, id) } : null, sheet === true ? "sheet" : "page");
        },
      };
    },
    async (host) => {
      const own = makeStore(host, cfg.prefix, queue);
      // What the person has of their own does not wait for these, and is not kept from them when these cannot be read.
      await samples.read(host).catch(() => undefined);
      host?.watch?.((keys) => {
        if (keys === null || keys.includes(cfg.shelf)) void samples.read(host).then(() => cfg.tables.forEach((t) => told(t.name)), () => undefined);
      });
      own.lost = (_table, record, why) => say(why, record);
      kept = host;
      files = makeFiles ? makeFiles(host, queue) : null;
      if (files) own.ownFiles = files.own;
      store = own;
      // Without a way to share, or when it fails, the app keeps its records here as it always did.
      // A shared record is stored without its id, which stands beside it: `read` takes none without one.
      if (host && typeof host.share === "function") store = await host.share(own, cfg.tables.map((t) => t.name), Object.fromEntries(cfg.tables.map((t) => [t.name, { one: t.one, many: t.many, title: t.title, ...((w) => (w?.op === "numbered" ? { number: { lead: w.lead, width: w.width, first: w.first } } : {}))(t.fields.find((f) => f.works?.op === "numbered")?.works), fields: t.fields.filter((f) => !f.works).map((f) => ({ name: f.name, type: f.type, ...(f.table ? { table: f.table } : {}), also: tools.beside(f), ...(f.moved?.length ? { was: f.moved.map((x) => x.name) } : {}), ...(f.was ? { renamed: f.was } : {}) })), read: (saved: unknown) => tools.read(t, saved && typeof saved === "object" ? { id: "-", ...saved } : saved) }]))).catch(() => own);
      store.handed?.((table, id, to) => { for (const fn of hands) fn(table, id, to); });
      // Not waited for: the app starts without it.
      if (await read(load)) {
        const own = makeDrafts(host, queue);
        // Without what was typed before, the app is still the app.
        await own.load((name, id) => rows.get(name)?.has(id) === true).then(() => (drafts = own), () => undefined);
        const named = own.files().map((id) => ({ id: "", createdAt: 0, updatedAt: 0, draft: { id } }));
        void files?.sweep(cfg.tables, (name) => [...(rows.get(name)?.values() ?? []), ...named], Date.now()).catch(() => undefined);
      }
      // The Agent's changes to shared records (`recordManifestActions`). Mini asked the person before this is called, and
      // they go out as that person's own: what the person's role does not allow is refused.
      host?.onCommand?.(async (name, args) => {
        const [, table, what] = /\.([a-z0-9_]+)\.(change|change-many|remove)-shared\.v1$/.exec(name) ?? [];
        const t = cfg.tables.find((x) => x.name === table);
        if (!t || !store?.changeShared) throw new Error("These records are not shared.");
        const rowsOf = (n: string) => tools.over(rows.get(n) ?? new Map<string, AppRecord>());
        const own = rowsOf(t.name);
        const { id, ...given } = (args && typeof args === "object" && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
        const now = Date.now();
        if (what === "remove") {
          const gone = tools.pick(t, own, id);
          const why = tools.needed(cfg.tables, t, gone, rowsOf);
          if (why) throw new Error(why);
          await store.changeShared(t.name, gone.id, null);
          return { removed: tools.copy(gone, t) };
        }
        const alike = (a: unknown, b: unknown) => (tools.blank(a) && tools.blank(b)) || JSON.stringify(a) === JSON.stringify(b);
        /** How a record was, only what changed: in the shape that puts it back when it is sent again. */
        const asWas = (from: AppRecord, to: AppRecord) => Object.fromEntries([["id", from.id], ...t.fields.filter((f) => !f.works && !alike(from[f.name], to[f.name])).map((f) => [f.name, from[f.name] ?? null])]);
        if (what === "change-many") {
          const list = given.records;
          if (!Array.isArray(list) || list.length === 0) throw new Error(`Give the ${t.many} to change, as a list.`);
          if (list.length > cfg.together) throw new Error(`Change at most ${cfg.together} shared ${t.many} at a time.`);
          if (!store.saveAll || (store.sharedNow && !(await store.sharedNow()))) throw new Error("These records are not shared.");
          const next = new Map(rows.get(t.name) ?? []);
          const over = (n: string) => (n === t.name ? tools.over(next) : rowsOf(n));
          const taken = tools.holder(t, () => next);
          const moves = new Map<string, Move>();
          const problems: { row: number; message: string }[] = [];
          for (const [i, one] of list.entries()) {
            try {
              const { id: which, ...values } = (one && typeof one === "object" && !Array.isArray(one) ? one : {}) as Record<string, unknown>;
              const from = tools.blank(which) ? null : tools.pick(t, tools.over(next), which);
              // Said here for each record. The workspace holds everybody to it, whatever this page thinks.
              if (!(store.may?.(from ? "edit" : "add", t.name, from?.id) ?? true)) throw new Error(from && store.may?.("add", t.name) ? "Someone else added it, and you may only change the ones you added." : "You can look at these records but not change them.");
              for (const k of Object.keys(values)) tools.settable(t, k);
              const was = from ? before.get(`${t.name}/${from.id}`) : undefined;
              const fields = tools.rules(t, tools.make(cfg.tables, t, from ? values : tools.start(t, values), from, over, false, taken.find, undefined, was), from, undefined, was);
              const item = (from ? { ...from, ...fields, updatedAt: now } : { ...fields, id: tools.id(), createdAt: now + i, updatedAt: now }) as AppRecord;
              const got: Rolled<AppRecord> = from ? rolled(t, from, item, over) : { to: tools.act(t, null, item, myName(), values) };
              for (const r of [got.to, ...(got.next ? [got.next] : [])]) {
                moves.set(r.id, { table: t.name, from: moves.has(r.id) ? (moves.get(r.id)?.from ?? null) : (next.get(r.id) ?? null), to: r });
                next.set(r.id, r);
                taken.note(r);
              }
              const drop = got.drop && next.get(got.drop);
              if (drop) {
                next.delete(drop.id);
                moves.set(drop.id, { table: t.name, from: drop, to: null });
              }
            } catch (err) {
              problems.push({ row: i + 1, message: err instanceof Error ? err.message : String(err) });
            }
          }
          const all = Array.from(moves.values());
          const changed = all.filter((m) => m.from && m.to && !t.fields.every((f) => alike(m.from?.[f.name], m.to?.[f.name])));
          const added = all.filter((m) => !m.from && m.to);
          const go = [...changed, ...added, ...all.filter((m) => m.from && !m.to)];
          if (go.length === 0 && problems.length === list.length) throw new Error(problems.length === 1 || problems.every((p) => p.message === problems[0]?.message) ? (problems[0]?.message ?? "") : `Nothing was changed. ${problems.slice(0, 5).map((p) => `${p.row}: ${p.message}`).join(" ")}`);
          let saved = 0;
          if (go.length)
            await store.saveAll(go, (part, sure) => void (saved += sure === false ? 0 : part.length)).catch((err) => {
              const why = err instanceof Error ? err.message : String(err);
              throw new Error(saved === 0 ? why : `Only ${saved} of ${go.length} ${t.many} were saved. ${why}`);
            });
          for (const m of changed) before.set(`${t.name}/${m.to?.id}`, m.from as AppRecord);
          return { changed: changed.length, added: added.length, leftCount: problems.length, problems, before: changed.map((m) => asWas(m.from as AppRecord, m.to as AppRecord)), addedIds: added.map((m) => m.to?.id) };
        }
        const from = id === undefined || id === "" ? null : tools.pick(t, own, id);
        const was = from ? before.get(`${t.name}/${from.id}`) : undefined;
        const fields = tools.rules(t, tools.make(cfg.tables, t, from ? given : tools.start(t, given), from, rowsOf, false, held.get(t.name)?.find, undefined, was), from, undefined, was);
        const item = (from ? { ...from, ...fields, updatedAt: now } : { ...fields, id: tools.id(), createdAt: now, updatedAt: now }) as AppRecord;
        const { to, next, drop } = from ? rolled(t, from, item, rowsOf) : { to: tools.act(t, null, item, myName(), given) };
        if (next) await store.follow?.(t.name, next);
        await store.changeShared(t.name, to.id, to);
        if (drop) await store.changeShared(t.name, drop, null);
        if (from) before.set(`${t.name}/${from.id}`, from);
        return { item: tools.copy(to, t), ...(next ? { next: tools.copy(next, t) } : {}), ...(from ? { before: asWas(from, to) } : {}) };
      });
    },
  );
}

// ---- the manifest ------------------------------------------------------------------------------------

/** Shared records the Agent changes at one go: each has a line of its own in what the person is asked. */
const SHARED_TOGETHER = 50;
const VERBS = ["list", "add", "update", "remove", "import"] as const;
/** The ids of one table's actions, under the app's own namespace (surfaces.ts `surfaceActionIds`). */
export function recordActionIds(ns: string, table: string): Record<(typeof VERBS)[number], string> {
  return { list: `${ns}.${table}.list.v1`, add: `${ns}.${table}.add.v1`, update: `${ns}.${table}.update.v1`, remove: `${ns}.${table}.remove.v1`, import: `${ns}.${table}.import.v1` };
}

/** What the remove actions say when other records must have one of these. */
const keptBy = (tables: readonly TableSpec[], t: TableSpec): string => {
  const names = tables.filter((o) => o.name !== t.name && o.fields.some((f) => f.type === "link" && f.required && f.table === t.name)).map((o) => o.many);
  return names.length ? ` Refused while it still has ${names.length < 2 ? names[0] : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`}: remove or move those first.` : "";
};
const an = (word: string) => (/^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const named = (f: TableField) => f.label ?? words(f.name);
const titleWords = (t: TableSpec) => t.fields.filter((f) => f.name === t.title).map(named).join() || words(t.title);

/** One field as an input the Agent fills in. */
export function fieldSchema(tables: readonly TableSpec[], f: TableField): Record<string, unknown> {
  const description = `${capital(named(f))}${f.unique ? " (no two may have the same)" : ""}${f.rules ? ` (${f.rules.said})` : ""}${startsItself(f) ? ` (a new one starts with ${typeof f.start === "boolean" ? (f.start ? "yes" : "no") : f.start})` : ""}`;
  switch (f.type) {
    case "number":
      return { type: "number", description };
    case "yesno":
      return { type: "boolean", description };
    case "choice":
      return { type: "string", enum: [...(f.options ?? [])], description };
    case "list":
      return { type: "array", items: { type: "string", maxLength: RECORD_LIMITS.text }, maxItems: RECORD_LIMITS.list, description };
    case "date":
      return { type: "string", format: "date", description: `${description}: a date, YYYY-MM-DD` };
    case "datetime":
      return { type: "string", description: `${description}: local date and time, YYYY-MM-DDTHH:MM` };
    case "link": {
      const to = tables.find((t) => t.name === f.table);
      return { type: "string", description: `${description}: the exact name of ${an(to?.one ?? "record")}, or its id` };
    }
    case "record":
      return { type: "string", description: `${description}: the exact name of ${an(words(f.kind ?? "record"))} kept in another app, or its ref ("${f.name}Ref")` };
    case "long":
      return { type: "string", maxLength: RECORD_LIMITS.long, description };
    default:
      // No `maxLength`: Mini's own forms draw a long one as a box of several lines, and what is too long is cut on saving.
      return { type: "string", description: f.type === "text" ? description : `${description}: ${f.type === "email" ? "an email address" : "a web address"}` };
  }
}

/** What a field takes, in words alone: a schema that says a type would refuse the whole list for one wrong value. */
function fieldHint(tables: readonly TableSpec[], f: TableField): string {
  const s = fieldSchema(tables, f);
  const kind = f.type === "choice" ? `one of ${(f.options ?? []).join(", ")}` : f.type === "number" ? "a number" : f.type === "yesno" ? "true or false" : f.type === "list" ? "a list of words" : "";
  return `${String(s.description)}${kind ? `: ${kind}` : ""}${f.required ? " (needed)" : ""}`;
}

/** One record of a list of them: with its id it is changed, without one it is added. */
const manyFields = (tables: readonly TableSpec[], t: TableSpec, list: string) => ({ id: { type: "string", maxLength: 200, description: `Its id from ${list}, to change that one. Give only the fields that change` }, ...Object.fromEntries(given(t).map((f) => [f.name, { description: fieldHint(tables, f) }])) });

/** The fields an action can set: a file is picked by the person, in the app, and some work themselves out. */
const given = (t: TableSpec) => t.fields.filter((f) => f.type !== "file" && !f.works);

/** One record as the actions answer with it. A link comes with the name of what it links to. */
function recordSchema(t: TableSpec): Record<string, unknown> {
  // When it was added and last changed: Recipes starts on a new or changed one by these (apps/recipes/src/recordLook.ts).
  const properties: Record<string, unknown> = { id: { type: "string" }, createdAt: { type: "integer" }, updatedAt: { type: "integer" } };
  for (const f of t.fields) {
    if (f.type === "file") {
      const one = { name: { type: "string" }, type: { type: "string" }, size: { type: "number", description: "bytes" } };
      properties[f.name] = f.many ? { type: "array", items: { type: "object", properties: one } } : { type: ["object", "null"], properties: one };
      continue;
    }
    properties[f.name] = f.type === "number" ? { type: ["number", "null"] } : f.type === "yesno" ? { type: "boolean" } : f.type === "list" ? { type: "array", items: { type: "string" } } : f.type === "link" || f.type === "date" || f.type === "datetime" ? { type: ["string", "null"] } : { type: "string" };
    if (f.type === "link") properties[`${f.name}Name`] = { type: "string" };
    if (f.type === "record") properties[`${f.name}Ref`] = { type: ["string", "null"], description: "Which record of the other app it is. Null when only its name is known" };
  }
  return { type: "object", properties };
}

/**
 * The table in the words of its declaration, for an app that offers it to the person (sdk/js/src/madeRecords.ts): Recipes' "When a customer
 * is added", a card of a customer in Canvas. `team`: the key its shared records are kept under, for Mini's own window. `elsewhere`: the
 * fields that hold a record of another app. They read as its name; only the app itself can choose another.
 */
const recordWords = (t: TableSpec, team?: string) => ({ table: t.name, one: t.one, many: t.many, title: t.title, fields: Object.fromEntries(t.fields.map((f) => [f.name, f.type === "record" ? "text" : typeWord(f)])), ...(t.fields.some((f) => f.type === "record") ? { elsewhere: t.fields.filter((f) => f.type === "record").map((f) => f.name) } : {}), ...(team ? { team } : {}), ...(t.rules?.length ? { rules: rulesText(t.rules) } : {}), ...(t.repeats ? { repeats: t.repeats } : {}), ...(t.steps ? { steps: Object.fromEntries(t.steps.map((s) => [s.id, s.text])) } : {}), ...earlierNames(t), ...fieldSays(t.fields) });
/**
 * The names its fields had before, the last one first, for Mini's own views that read the shared records themselves
 * (ui/shell/src/state/appRecordsModel.ts). None for a field that was of another kind too: only the app can tell what it holds now.
 */
function earlierNames(t: TableSpec): { moved?: Record<string, string[]> } {
  const words = (f: TableField) => (f.type === "long" || f.type === "record" ? "text" : f.type);
  const all = t.fields.flatMap((f) => (f.moved?.length ? [[f.name, f.moved.every((o) => words(o) === words(f)) ? f.moved.map((o) => o.name) : []] as const] : []));
  return all.length ? { moved: Object.fromEntries(all) } : {};
}

/** The filters a list takes: words, then what each kind of field can be narrowed by. */
function listInput(tables: readonly TableSpec[], t: TableSpec, shares: boolean): Record<string, unknown> {
  const properties: Record<string, unknown> = { find: { type: "string", maxLength: 200, description: `Words to look for in any field` } };
  for (const f of t.fields) {
    const name = capital(named(f));
    if (f.type === "choice" || f.type === "yesno" || f.type === "link" || f.type === "record") properties[f.name] = fieldSchema(tables, f);
    if (f.type === "date" || f.type === "datetime") {
      properties[`${f.name}From`] = { type: "string", description: `${name}: only on or after this date, YYYY-MM-DD` };
      properties[`${f.name}To`] = { type: "string", description: `${name}: only on or before this date, YYYY-MM-DD` };
    }
    if (f.type === "number") {
      properties[`${f.name}Min`] = { type: "number", description: `${name}: at least this` };
      properties[`${f.name}Max`] = { type: "number", description: `${name}: at most this` };
    }
  }
  properties.id = { type: "string", maxLength: 200, description: `Only this ${t.one}, with its full text` };
  properties.sort = { type: "string", enum: [...t.fields.filter((f) => f.type !== "list" && f.type !== "file").map((f) => f.name), "createdAt", "updatedAt"], description: "What to sort by. Without it: oldest first" };
  properties.descending = { type: "boolean", description: "Largest or latest first" };
  properties.limit = { type: "integer", minimum: 1, maximum: RECORD_LIMITS.pageMax, description: `How many to return. Without it: ${RECORD_LIMITS.page}` };
  properties.skip = { type: "integer", minimum: 0, description: "How many to pass over, to read the next page" };
  return { type: "object", properties: { ...askedInput(t, shares), ...properties }, additionalProperties: false };
}

/** What the question before a change says about taking it back (`ActionDef.card`): for the person's own records Undo does it, for a day. */
const UNDOABLE = { card: { undo: { state: "undoable", note: "For a day", windowMs: 86_400_000 } } };
/** For shared ones the answer has the old values, so that they can be set again. It costs nothing, which Mini can't see by itself. */
const SETS_BACK = { card: { undo: { state: "partly", note: "The old values can be set again" }, cost: { free: true } } };

const asTold = recordTools(RECORD_LIMITS);
/** Whether its amounts can be in several currencies, each record saying which. */
const manyMoneys = (t: TableSpec): boolean => !!asTold.moneyIn(t) && t.fields.some((f) => f.type === "number" && asTold.isMoney(t, f));

/** The actions the tables of an app add to its manifest: `ActionDef` in crates/mini-contract/src/lib.rs. */
export function recordManifestActions(ns: string, app: string, tables: readonly TableSpec[], team?: string): Record<string, unknown>[] {
  return [...tables.flatMap((t) => {
    const ids = recordActionIds(ns, t.name);
    const fields = Object.fromEntries(given(t).map((f) => [f.name, fieldSchema(tables, f)]));
    const required = t.fields.filter(mustGive).map((f) => f.name);
    const which = { type: "string", minLength: 1, maxLength: 200, description: `The ${t.one}: its id from ${ids.list}, or its exact ${titleWords(t)} when only one has it` };
    const record = recordSchema(t);
    // The Agent reads this before it picks: once the records are the workspace's the plain change is refused, and the person's OK to it was for nothing.
    const instead = team ? ` When the ${t.many} are shared with the workspace, ${ns}.${t.name}.change-shared.v1 does it.` : "";
    return [
      {
        id: ids.list,
        title: `List ${t.many} in ${app}`,
        description: `The ${t.many} kept in ${app}, with ${t.fields.map(named).join(", ")}. Narrow them with the filters; "total" says how many match. For how many, how much or which most, ask with groupBy${sumFields(t).length ? " or totalOf" : ""}: it adds up all of them.${team ? ` When they are shared, these are the workspace's own, the same for everyone in it, and a name in one may be a teammate's.` : ""}`,
        input: listInput(tables, t, !!team),
        output: { type: "object", "x-record": recordWords(t, team), properties: { items: { type: "array", items: record }, total: { type: "integer" }, note: { type: "string", description: "Said when the records are shared with the workspace: whether they may be older ones, and what this person may not change. Or that some are archived" }, ...askedOutput(t, manyMoneys(t)) } },
        sideEffect: "none",
        handler: "worker",
      },
      {
        id: ids.add,
        title: `Add ${an(t.one)} to ${app}`,
        description: `Keeps a new ${t.one} in ${app}. It shows there at once.${instead}`,
        input: { type: "object", properties: fields, ...(required.length ? { required } : {}), additionalProperties: false, "x-order": Object.keys(fields) },
        output: { type: "object", properties: { item: record, undo: undoOutput } },
        // It writes to the app's own storage: the person is not asked for their own call, an agent is (developer/actions-and-agents.md).
        sideEffect: "local",
        ...UNDOABLE,
        handler: "worker",
      },
      {
        id: ids.update,
        title: `Change ${an(t.one)} in ${app}`,
        description: `Changes the fields given and leaves the rest of the ${t.one} as it is.${instead}`,
        input: { type: "object", properties: { id: which, ...fields }, required: ["id"], additionalProperties: false, "x-order": Object.keys(fields) },
        output: { type: "object", properties: { item: record, undo: undoOutput } },
        sideEffect: "local",
        ...UNDOABLE,
        handler: "worker",
      },
      {
        id: ids.remove,
        title: `Remove ${an(t.one)} from ${app}`,
        description: `Deletes one ${t.one} from ${app}. The answer holds what was removed.${keptBy(tables, t)}`,
        input: { type: "object", properties: { id: which }, required: ["id"], additionalProperties: false },
        output: { type: "object", properties: { removed: record, undo: undoOutput } },
        sideEffect: "destructive",
        ...UNDOABLE,
        handler: "worker",
      },
      {
        id: ids.import,
        title: `Bring many ${t.many} into ${app}`,
        description: `Keeps up to ${IMPORT_ROWS} ${t.many} in one call, for a list or a spreadsheet. With an id a record changes that ${t.one} instead: use it to change many at once. One that does not fit is left out and said in "problems", with its place in the list.`,
        input: {
          type: "object",
          properties: {
            // The worker checks every record and says which do not fit, so one wrong value does not refuse the whole list here.
            records: { type: "array", minItems: 1, maxItems: IMPORT_ROWS, items: { type: "object", properties: manyFields(tables, t, ids.list) }, description: `The ${t.many}` },
            match: { type: "string", enum: given(t).filter((f) => f.type !== "list" && f.type !== "long").map((f) => f.name), description: `The field that says a ${t.one} is here already. Such a one is changed, not added again. Without it, all are added` },
            once: { type: "string", pattern: "^[A-Za-z0-9_-]{8,60}$", description: "A name for this list. The same list sent again under it is not added twice" },
          },
          required: ["records"],
          additionalProperties: false,
        },
        output: { type: "object", properties: { added: { type: "integer" }, updated: { type: "integer" }, skipped: { type: "integer", description: "Already here with the same values" }, problems: { type: "array", items: { type: "object", properties: { row: { type: "integer", description: "Its place in the list, from 1" }, message: { type: "string" } } } }, undo: undoOutput } },
        sideEffect: "local",
        ...UNDOABLE,
        handler: "worker",
      },
    ];
  }), ...(tables.length ? [undoManifestAction(ns, app)] : [])];
}

/**
 * What an app that can share its records adds, per table. Others see the result, so it is not the `local` kind of change the
 * actions above make: the Agent is asked about it in every mode. The open page answers, or one Mini opens out of sight,
 * because only a page has the way to the workspace, and it has it as the person using it (docs/design/builder-team-data.md).
 */
const beforeOutput = { type: "object", description: "Its id and how the changed fields were. To put it back when the person asks, change it to this again" };

export function sharedManifestActions(ns: string, app: string, tables: readonly TableSpec[], key: string): Record<string, unknown>[] {
  return tables.flatMap((t) => {
    const ids = recordActionIds(ns, t.name);
    const fields = Object.fromEntries(given(t).map((f) => [f.name, fieldSchema(tables, f)]));
    const which = { type: "string", minLength: 1, maxLength: 200, description: `The ${t.one}: its id from ${ids.list}, or its exact ${titleWords(t)} when only one has it` };
    const record = recordSchema(t);
    return [
      {
        id: `${ns}.${t.name}.change-shared.v1`,
        title: `Add or change ${an(t.one)} shared in ${app}`,
        description: `Only while the ${t.many} are shared with the workspace. Everyone in it sees the change. With an id it changes the fields given; without one it adds a new ${t.one}.`,
        input: { type: "object", properties: { id: which, ...fields }, additionalProperties: false, "x-order": Object.keys(fields) },
        // `x-shared`: the key of the app's shared rooms. Mini's own views over several apps find its records by it (CONTRACT § 5).
        output: { type: "object", "x-shared": key, properties: { item: record, before: beforeOutput } },
        sideEffect: "external",
        ...SETS_BACK,
        handler: "ui",
        view: "main",
      },
      {
        id: `${ns}.${t.name}.change-many-shared.v1`,
        title: `Add or change many ${t.many} shared in ${app}`,
        description: `Use this for two or more ${t.many} at once, while they are shared with the workspace, so the person is asked once. Everyone in it sees the changes. One that does not fit, or that this person may not change, is left out and said in "problems".`,
        input: {
          type: "object",
          properties: { records: { type: "array", minItems: 1, maxItems: SHARED_TOGETHER, items: { type: "object", properties: manyFields(tables, t, ids.list) }, description: `The ${t.many}` } },
          required: ["records"],
          additionalProperties: false,
        },
        output: { type: "object", "x-shared": key, properties: { changed: { type: "integer" }, added: { type: "integer" }, leftCount: { type: "integer", description: "Left as they were" }, problems: { type: "array", items: { type: "object", properties: { row: { type: "integer", description: "Its place in the list, from 1" }, message: { type: "string" } } } }, before: { type: "array", items: beforeOutput }, addedIds: { type: "array", items: { type: "string" } } } },
        sideEffect: "external",
        ...SETS_BACK,
        handler: "ui",
        view: "main",
      },
      {
        id: `${ns}.${t.name}.remove-shared.v1`,
        title: `Remove ${an(t.one)} shared in ${app}`,
        description: `Only while the ${t.many} are shared with the workspace. It is deleted for everyone in it. The answer holds what was removed.${keptBy(tables, t)}`,
        input: { type: "object", properties: { id: which }, required: ["id"], additionalProperties: false },
        output: { type: "object", properties: { removed: record } },
        sideEffect: "destructive",
        handler: "ui",
        view: "main",
      },
    ];
  });
}

/** What the tables mean for the person, in one or two plain sentences (surfaces.ts `surfaceNotes`). */
export function recordNotes(tables: readonly TableSpec[]): string[] {
  if (tables.length === 0) return [];
  const names = tables.map((t) => t.many);
  const list = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return [`The Agent and your other apps can look up its ${list}. The Agent can also add, change and remove them, and asks you first.`, `Only you see its ${list} until you share them with your workspace, from the line at the top of the app.`, "Records, at the top of the app, brings them in from a spreadsheet, saves them as one, and keeps a copy of everything."];
}

// ---- the worker --------------------------------------------------------------------------------------

export interface RecordWorkerConfig {
  tables: TableSpec[];
  ids: Record<string, Record<(typeof VERBS)[number], string>>;
  prefix: string;
  rows: number;
  page: number;
  pageMax: number;
  /** Characters of records in one answer to Builder's Data, which asks for more than `pageMax` at a time. */
  answer: number;
  preview: number;
  /** Where a record says which ones it was joined from (joined.ts). */
  joined: string;
  importRows: number;
  /** kv prefix of the lists that came in with "once". Outside `prefix`: it is no record. */
  once: string;
  /** kv prefix of what the person chose to look in for each kind of record other apps keep. */
  others: string;
  /** kv key of the highest numbers that were given (`NUMBERS_KEY`, where the page keeps it). */
  numbers: string;
  /** The app's name, for what a refusal says. */
  app: string;
  /** The action that takes a change back, and the kv prefix of what it needs for that (asked.ts). */
  undo: string;
  undone: string;
  /** The key its shared records are kept under (team.ts). Absent for an app that cannot share. */
  team?: string;
}

export function recordWorkerConfig(ns: string, tables: readonly TableSpec[], app: string, team?: string): RecordWorkerConfig {
  return {
    tables: [...tables],
    ids: Object.fromEntries(tables.map((t) => [t.name, recordActionIds(ns, t.name)])),
    prefix: RECORD_PREFIX,
    rows: RECORD_LIMITS.rows,
    page: RECORD_LIMITS.page,
    pageMax: RECORD_LIMITS.pageMax,
    answer: 2_000_000,
    preview: RECORD_LIMITS.preview,
    joined: JOINED_FROM,
    importRows: IMPORT_ROWS,
    once: "tb-once:",
    others: OTHERS_PREFIX,
    numbers: `ls:${NUMBERS_KEY}`,
    app,
    undo: recordUndoId(ns),
    undone: UNDO_PREFIX,
    ...(team ? { team } : {}),
  };
}

interface WorkerCtx {
  /** Who asked, by the host's word. */
  actor?: { kind?: string };
  cap(capability: string, op: string, args?: Record<string, unknown>): Promise<unknown>;
}
type Handler = (input: unknown, ctx: WorkerCtx) => Promise<unknown>;

/**
 * Numbers for what is made with no page open, by the Agent, a job or a tool: `fresh` with numbers, in a table that gives them. `own` is
 * what is there; one there that still has none gets its own when the app is open. `key`: where the highest that were given are kept.
 * Two that make records at the same moment are each told of the other's, so no number is given twice. Serialised into worker.js.
 */
export function numberKeeper(tools: ReturnType<typeof recordTools>, key: string) {
  return async (ctx: WorkerCtx, t: TableSpec, own: readonly AppRecord[], fresh: readonly AppRecord[]): Promise<Map<string, AppRecord>> => {
    if (!tools.numbers(t) || fresh.length === 0) return new Map();
    for (let tries = 1; ; tries++) {
      const saved = ((await ctx.cap("storage.kv", "get", { key })) as { value?: unknown } | null)?.value ?? null;
      let all: Record<string, Record<string, number>> = {};
      try {
        const said = typeof saved === "string" ? JSON.parse(saved) : saved;
        if (said && typeof said === "object") all = said as typeof all;
      } catch {
        // Then the records themselves say how far it went.
      }
      const high = { ...all[t.name] };
      for (const r of own) {
        const at = tools.numbers(t)?.read(r[tools.noMark]);
        if (at) high[at.lead] = Math.max(high[at.lead] ?? 0, at.n);
      }
      const got = tools.giveNumbers(t, fresh, high);
      const now = JSON.stringify({ ...all, [t.name]: high });
      const res = (await ctx.cap("storage.kv", "compareExchange", { key, expected: saved === null ? { present: false } : { present: true, value: saved }, replacement: { present: true, value: now } })) as { swapped?: unknown } | null;
      // After many tries it is written all the same: of two that are alike the page mends the later one.
      if (res?.swapped === false && tries < 20) continue;
      if (res?.swapped !== true) await ctx.cap("storage.kv", "set", { key, value: now });
      return new Map(got.map((r) => [r.id, r]));
    }
  };
}

/** The worker's side of the tables: list, add, update, remove and import over the same keys the page uses. Serialised into worker.js. */
export function recordActions(cfg: RecordWorkerConfig, tools: ReturnType<typeof recordTools>, makeStore: typeof kvRecordStore, takeRows: typeof rowTaker, asked: { sums: ReturnType<typeof recordSums>; undo: ReturnType<typeof recordUndo>; numbers: ReturnType<typeof numberKeeper> }): Record<string, Handler> {
  const table: Record<string, Handler> = {};
  if (cfg.tables.length > 0) table[cfg.undo] = (input, ctx) => asked.undo.run(input, ctx);
  const storeOf = (ctx: WorkerCtx) => makeStore(ctx as unknown as Parameters<typeof kvRecordStore>[0], cfg.prefix, undefined, cfg.team);
  const mayChange = async (ctx: WorkerCtx, t: TableSpec, verb: "change" | "remove") => {
    if (await storeOf(ctx).shared()) throw new Error(`These ${t.many} are shared with the workspace. Open ${cfg.app} to add or change them. The Agent does it with ${String(cfg.ids[t.name]?.list).replace(/list\.v1$/, `${verb}-shared.v1`)}.`);
  };
  const none = new Map<string, AppRecord>();
  /** The records of one kind in the other apps this one was let read, by what the person chose in the app. None when nothing was, or none can be read now. */
  const others = async (ctx: WorkerCtx, kind: string): Promise<Array<{ ref: string; name: string; was: string[] }>> => {
    const kept = ((await ctx.cap("storage.kv", "get", { key: `${cfg.others}${kind}` })) as { value?: { apps?: unknown } | null } | null)?.value?.apps;
    const out: Array<{ ref: string; name: string; was: string[] }> = [];
    for (const s of (Array.isArray(kept) ? kept : []) as Array<{ app?: unknown; set?: unknown }>) {
      try {
        const got = (await ctx.cap("shared.data", "read", { app: s.app, set: s.set })) as { rows?: unknown; record?: { name?: unknown } } | null;
        const by = String(got?.record?.name ?? "");
        for (const row of (Array.isArray(got?.rows) ? got.rows : []) as Array<Record<string, unknown>>) if (row?._id) out.push({ ref: `${s.app}/${s.set}/${row._id}`, name: tools.text(row[by] ?? "", 200, false), was: (Array.isArray(row._was) ? row._was : []).map((id) => `${s.app}/${s.set}/${id}`) });
      } catch {
        // An app that is off or was refused: a name given is kept as a name.
      }
    }
    return out;
  };
  /**
   * What was given for a record of another app, as that record where the name or the ref says which. `sure`: somebody waits for the
   * answer, so what could be two records, or none, is said. An import keeps the name instead.
   */
  const linkOthers = async (ctx: WorkerCtx, t: TableSpec, inputs: Record<string, unknown>[], sure: boolean, from?: AppRecord) => {
    for (const f of t.fields) {
      if (f.type !== "record") continue;
      const asked = inputs.filter((i) => i && typeof i === "object" && !tools.blank(i[f.name]));
      if (asked.length === 0) continue;
      const what = tools.say(f);
      const was = from?.[f.name] as { ref?: string; name?: string } | null | undefined;
      let rows: Array<{ ref: string; name: string; was: string[] }> | null = null;
      for (const i of asked) {
        const v = tools.value(cfg.tables, f, i[f.name], () => []) as { ref: string; name: string };
        // Said again as it is: it stays the record it is.
        if (was && (v.ref ? v.ref === was.ref : tools.same(v.name, String(was.name ?? "")))) {
          i[f.name] = was;
          continue;
        }
        rows ??= await others(ctx, String(f.kind));
        const found = rows.filter((r) => (v.ref ? r.ref === v.ref || r.was.includes(v.ref) : tools.same(r.name, v.name))).map(({ ref, name }) => ({ ref, name }));
        if (sure && v.ref && !v.name && !found[0]) throw new Error(`That ${what} could not be found in the apps ${cfg.app} looks in. Give its name instead.`);
        if (sure && found.length > 1) throw new Error(`There are ${found.length} called "${v.name}". Give the ref of the right one: ${tools.or(found.slice(0, 5).map((r) => r.ref))}.`);
        i[f.name] = found.length === 1 ? found[0] : v.ref && v.name ? v : v.name ? { ref: "", name: v.name } : null;
      }
    }
  };
  /** Every table's records, read once per call and only when needed. */
  const reader = (ctx: WorkerCtx, shared: ((table: string) => Promise<unknown[]>) | null = null) => {
    const load = async (name: string, take: (saved: unknown) => unknown) => (shared ? (await shared(name)).map(take) : storeOf(ctx).load(name, take));
    const spec = (name: string) => cfg.tables.find((o) => o.name === name) as TableSpec;
    /** Of a table that is only linked to: what names a record, and what the checks look at. A worker could not hold several full tables whole. */
    const linked = async (names: string[]) => {
      const map = new Map<string, Map<string, AppRecord>>();
      for (const name of names) {
        const t = spec(name);
        const fields = t.fields.filter((f) => f.name === t.title || f.unique || (f.type === "link" && f.required)).map((f) => f.name);
        const slim = (await load(name, (saved) => {
          const r = tools.read(t, saved);
          return r && Object.fromEntries([["id", r.id], [cfg.joined, r[cfg.joined]], ...fields.map((f) => [f, r[f]])]);
        })) as Array<AppRecord | null>;
        const all = new Map(slim.filter((r): r is AppRecord => r !== null).map((r) => [r.id, r] as const)), was = new Map<string, AppRecord>();
        for (const r of all.values()) for (const id of (r[cfg.joined] as string[] | undefined) ?? []) was.set(id, r);
        // A link to one that was joined into another finds the one that stays, as in the page.
        if (was.size > 0) all.get = (id) => Map.prototype.get.call(all, id) ?? was.get(id);
        map.set(name, all);
      }
      return map;
    };
    const whole = async (name: string): Promise<AppRecord[]> => ((await load(name, (saved) => tools.read(spec(name), saved))) as Array<AppRecord | null>).filter((r): r is AppRecord => r !== null).sort(tools.order);
    return { linked, whole };
  };
  /** What a change comes to where records come back: the next one with it, or that one gone again, unless something belongs to it by now. */
  const turned = async (rows: ReturnType<typeof reader>, t: TableSpec, from: AppRecord, to: AppRecord, own: readonly AppRecord[]): Promise<{ to: AppRecord; next?: AppRecord; drop?: AppRecord }> => {
    const got = tools.roll(t, from, to, (id) => own.find((x) => x.id === id));
    if (!got.drop) return { to: got.to, next: got.next };
    const pointing = new Map<string, readonly AppRecord[]>([[t.name, own]]);
    for (const o of cfg.tables) if (o.name !== t.name && o.fields.some((f) => f.type === "link" && f.table === t.name)) pointing.set(o.name, await rows.whole(o.name));
    return tools.linked(cfg.tables, t, got.drop, (name) => pointing.get(name) ?? []) ? { to: got.stays ?? to } : { to: got.to, next: got.next, drop: own.find((x) => x.id === got.drop) };
  };
  const numbering = asked.numbers;
  for (const t of cfg.tables) {
    const ids = cfg.ids[t.name];
    if (!ids) continue;
    const linkedTo = Array.from(new Set(t.fields.filter((f) => f.type === "link").map((f) => String(f.table))));
    const key = (id: string) => `${cfg.prefix}${t.name}:${id}`;
    const given = (input: unknown) => (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
    const show = (kept: AppRecord, linked: Map<string, Map<string, AppRecord>>, whole: boolean) => {
      const r = tools.work(t, kept);
      const out: Record<string, unknown> = { id: r.id, createdAt: kept.createdAt, updatedAt: kept.updatedAt };
      for (const f of t.fields) {
        const v = r[f.name];
        if (f.type === "file") {
          const said = (k: { name?: unknown; type?: unknown; size?: unknown } | null) => (k ? { name: k.name, type: k.type, size: k.size } : null);
          out[f.name] = Array.isArray(v) ? v.map(said) : said(v as Parameters<typeof said>[0]);
          continue;
        }
        if (f.type === "record") {
          const other = v as { ref?: unknown; name?: unknown } | null;
          out[f.name] = String(other?.name ?? "");
          out[`${f.name}Ref`] = other?.ref || null;
          continue;
        }
        out[f.name] = !whole && f.type === "long" && typeof v === "string" && v.length > cfg.preview ? `${v.slice(0, cfg.preview)}…` : v;
        if (f.type !== "link") continue;
        const to = cfg.tables.find((o) => o.name === f.table);
        const target = v ? linked.get(String(f.table))?.get(String(v)) : undefined;
        out[`${f.name}Name`] = to && target ? tools.title(to, target) : "";
      }
      // Who added a shared record. A field of that name is the app's own.
      if (out.addedBy === undefined && typeof r.addedBy === "string") out.addedBy = r.addedBy;
      if (out.archived === undefined && tools.old(kept)) out.archived = true;
      return out;
    };

    table[ids.list] = async (input, ctx) => {
      const q = given(input);
      const shared = await storeOf(ctx).shared();
      const rows = reader(ctx, shared);
      const linked = await rows.linked(linkedTo);
      const own = (await rows.whole(t.name)).map((r) => tools.work(t, r));
      const may = shared ? await shared.can() : null;
      const fresh = shared ? { note: `These ${t.many} are shared with the workspace.${shared.live() ? "" : ` This is how they were the last time ${cfg.app} was open on this computer.`}${may === "none" ? ` They are not shared with this person any more.` : may === "view" ? " This person can look at them but not change them." : may === "add" ? " This person can add to them and change the ones they added, not other people's." : ""}` } : {};
      const rowsOf = (name: string) => tools.over(linked.get(name) ?? none);
      if (q.id !== undefined && q.id !== "") return { items: [show(tools.pick(t, own, q.id), linked, true)], total: 1, ...fresh };
      const find = tools.text(q.find ?? "", 200, false).toLowerCase().split(" ").filter(Boolean);
      const tests: Array<(r: AppRecord) => boolean> = [];
      for (const f of t.fields) {
        const v = q[f.name];
        if ((f.type === "choice" || f.type === "yesno" || f.type === "link") && v !== undefined && v !== null && v !== "") {
          const want = tools.value(cfg.tables, f, v, rowsOf);
          tests.push((r) => r[f.name] === want);
        }
        if (f.type === "record" && !tools.blank(v)) {
          const want = tools.value(cfg.tables, f, v, rowsOf) as { ref: string; name: string };
          tests.push((r) => {
            const has = r[f.name] as { ref?: string; name?: string } | null;
            return !!has && (want.ref ? has.ref === want.ref : tools.same(String(has.name ?? ""), want.name));
          });
        }
        const from = q[`${f.name}From`];
        const to = q[`${f.name}To`];
        if (f.type === "date" || f.type === "datetime") {
          const day = (d: unknown) => tools.value(cfg.tables, { name: f.name, type: "date", required: false }, d, rowsOf) as string;
          if (from) { const d = day(from); tests.push((r) => typeof r[f.name] === "string" && (r[f.name] as string).slice(0, 10) >= d); }
          if (to) { const d = day(to); tests.push((r) => typeof r[f.name] === "string" && (r[f.name] as string).slice(0, 10) <= d); }
        }
        const min = q[`${f.name}Min`];
        const max = q[`${f.name}Max`];
        if (f.type === "number") {
          if (typeof min === "number") tests.push((r) => typeof r[f.name] === "number" && (r[f.name] as number) >= min);
          if (typeof max === "number") tests.push((r) => typeof r[f.name] === "number" && (r[f.name] as number) <= max);
        }
      }
      // What is asked beside the filters (asked.ts). A field of the app's own, or its filter, keeps the name.
      const names = new Set(t.fields.flatMap((f) => [f.name, `${f.name}From`, `${f.name}To`, `${f.name}Min`, `${f.name}Max`]));
      const ask = (name: string) => (names.has(name) || tools.blank(q[name]) ? undefined : q[name]);
      const missing = t.fields.find((f) => f.name === ask("missing"));
      if (missing) tests.push((r) => tools.blank(r[missing.name]));
      for (const [name, at] of [["created", "createdAt"], ["changed", "updatedAt"]] as const) {
        const day = (d: unknown) => tools.value(cfg.tables, { name: at === "createdAt" ? "day it was added" : "day it was changed", type: "date", required: false }, d, rowsOf) as string;
        const from = ask(`${name}From`) === undefined ? "" : day(ask(`${name}From`));
        const to = ask(`${name}To`) === undefined ? "" : day(ask(`${name}To`));
        if (from) tests.push((r) => asked.sums.dayOf(r[at]) >= from);
        if (to) tests.push((r) => r[at] > 0 && asked.sums.dayOf(r[at]) <= to);
      }
      const who = tools.text(ask("addedBy") ?? "", 200, false).toLowerCase();
      if (who) tests.push((r) => typeof r.addedBy === "string" && ` ${r.addedBy.toLowerCase()} `.includes(` ${who} `));
      let out = own.filter((r) => tests.every((test) => test(r)));
      // Out of the way for the Agent too, unless it looks for something. It hears that there are more. Mini's own search asks for all of them.
      const old = find.length > 0 || q["~:old"] === true ? 0 : out.filter((r) => tools.old(r)).length;
      if (old > 0) out = out.filter((r) => !tools.old(r));
      const more = old > 0 ? { note: [fresh.note, `${old} archived ${old === 1 ? `${t.one} is` : `${t.many} are`} not in this list. Use find to search ${old === 1 ? "it" : "them"} too.`].filter(Boolean).join(" ") } : {};
      if (find.length > 0)
        out = out.filter((r) => {
          const { id: _id, createdAt: _added, updatedAt: _changed, ...words } = show(r, linked, true); // times are numbers: "17" would be found in every one
          for (const f of t.fields) if (f.type === "link") delete words[f.name]; // an id has any letters in it, and the name of the record stands beside it
          for (const f of t.fields) if (f.type === "record") delete words[`${f.name}Ref`];
          const said = Object.values(words).map((v) => [v].flat().map((x) => (x && typeof x === "object" ? String((x as { name?: unknown }).name ?? "") : String(x ?? ""))).join(" ")).join(" ").toLowerCase();
          return find.every((w) => said.includes(w));
        });
      const total = t.fields.find((f) => f.type === "number" && f.name === ask("totalOf"))?.name ?? "";
      const group = ask("groupBy");
      if (total || group !== undefined) {
        const says = {
          ...(total ? { numbers: asked.sums.amounts(t, out, total) } : {}),
          ...(group === undefined ? {} : asked.sums.groupsOf(t, out, String(group), ask("per"), total, (f, id) => { const to = cfg.tables.find((o) => o.name === f.table), r = linked.get(String(f.table))?.get(id); return to && r ? tools.title(to, r) : ""; })),
        };
        // The sums are the answer: the records themselves only when they are asked for too.
        if (q.limit === undefined) return { items: [], total: out.length, ...says, ...fresh, ...more };
        Object.assign(fresh, says);
      }
      const by = typeof q.sort === "string" && (q.sort === "createdAt" || q.sort === "updatedAt" || t.fields.some((f) => f.name === q.sort)) ? q.sort : "";
      const field = t.fields.find((f) => f.name === by);
      if (by)
        out = out
          .map((r) => ({ r, k: field?.type === "choice" ? (field.options ?? []).indexOf(String(r[by])) : field?.type === "link" ? String(show(r, linked, true)[`${by}Name`] ?? "").toLowerCase() : field?.type === "record" ? String((r[by] as { name?: unknown } | null)?.name ?? "").toLowerCase() : typeof r[by] === "string" ? (r[by] as string).toLowerCase() : r[by] }))
          // Records without a value come last either way.
          .sort((a, b) => {
            const none = (k: unknown) => k === null || k === undefined || k === "";
            if (none(a.k) || none(b.k)) return Number(none(a.k)) - Number(none(b.k));
            const n = (a.k as number) < (b.k as number) ? -1 : (a.k as number) > (b.k as number) ? 1 : 0;
            return q.descending === true ? -n : n;
          })
          .map((x) => x.r);
      else if (q.descending === true) out = out.slice().reverse();
      const count = (v: unknown, or: number, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), max) : or);
      const skip = count(q.skip, 0, cfg.rows);
      // Builder's Data shows every record. In pages of 200, a table of 5,000 would be read from storage and sorted 25 times.
      const all = q["~:many"] === true;
      const limit = Math.max(1, count(q.limit, cfg.page, all ? cfg.rows : cfg.pageMax));
      const items: Record<string, unknown>[] = [];
      let size = 0;
      for (const r of out.slice(skip, skip + limit)) {
        const item = show(r, linked, false);
        if (all) size += JSON.stringify(item).length;
        if (items.length > 0 && size > cfg.answer) break;
        items.push(item);
      }
      return { items, total: out.length, ...fresh, ...more };
    };

    /** An input field this table does not have is said, not dropped: the caller may think it was kept. */
    const known = (input: Record<string, unknown>, more: string[]) => {
      for (const k of Object.keys(input)) tools.settable(t, k);
      const settable = t.fields.filter((f) => f.type !== "file" && !f.works);
      const extra = Object.keys(input).filter((k) => !more.includes(k) && !settable.some((f) => f.name === k));
      if (extra.length > 0) throw new Error(`There is no "${tools.text(extra[0], 40, false)}" on the ${t.many}. A field you can set is one of ${tools.or(settable.map((f) => f.name))}.`);
    };

    /** A record in a sentence: by its name, where it is named in words. */
    const nameOf = (r: AppRecord) => (t.fields.some((f) => f.name === t.title && (f.type === "text" || f.type === "long" || f.type === "record")) && tools.text(tools.title(t, r), 60, false)) || `the ${t.one}`;

    /** The record with this id, without reading a table that may hold thousands. Null: it is named in words, or not there. */
    const byId = async (ctx: WorkerCtx, wanted: unknown): Promise<AppRecord | null> => {
      const id = tools.text(wanted ?? "", 200, false);
      return id ? tools.read(t, ((await ctx.cap("storage.kv", "get", { key: key(id) })) as { value?: unknown } | null)?.value ?? null) : null;
    };

    table[ids.add] = async (input, ctx) => {
      const q = given(input);
      known(q, []);
      await mayChange(ctx, t, "change");
      await linkOthers(ctx, t, [q], true);
      const linked = await reader(ctx).linked(Array.from(new Set([...linkedTo, ...(t.fields.some((f) => f.unique) ? [t.name] : [])])));
      const fields = tools.rules(t, tools.make(cfg.tables, t, tools.start(t, q), null, (name) => tools.over(linked.get(name) ?? none)), null);
      const res = (await ctx.cap("storage.kv", "list", { prefix: key("") })) as { keys?: unknown } | null;
      if (Array.isArray(res?.keys) && res.keys.length >= cfg.rows) throw new Error(`This app can keep ${cfg.rows} ${t.many}. Remove some first.`);
      const now = Date.now();
      const made = tools.act(t, null, { ...fields, id: tools.id(), createdAt: now, updatedAt: now } as AppRecord, "", q);
      const numbered = await numbering(ctx, t, tools.numbers(t) ? await reader(ctx).whole(t.name) : [], [made]);
      const r = numbered.get(made.id) ?? made;
      await ctx.cap("storage.kv", "set", { key: key(r.id), value: r });
      const item = show(r, linked, true);
      const named = nameOf(r);
      const way = await asked.undo.keep(ctx, t.name, [{ id: r.id, was: null, now }], `Take ${named} out again`);
      // The person's own call, from Mini's launcher: what Mini says about it, with Undo (CONTRACT "Undo from the bar").
      return { item, ...(ctx.actor?.kind === "user" ? { message: `Added ${named} to ${cfg.app}.` } : {}), ...way };
    };

    table[ids.update] = async (input, ctx) => {
      const q = given(input);
      known(q, ["id"]);
      if (Object.keys(q).filter((k) => k !== "id" && q[k] !== undefined).length === 0) throw new Error(`Say what to change on the ${t.one}.`);
      await mayChange(ctx, t, "change");
      const rows = reader(ctx);
      const linked = await rows.linked(linkedTo);
      const direct = await byId(ctx, q.id);
      // The others are read only where they matter for this one: who has what only one may have, what it links to, what came after it.
      const own = direct && !t.repeats && !t.fields.some((f) => f.unique || (f.type === "link" && f.table === t.name)) ? [direct] : await rows.whole(t.name);
      const from = direct ?? tools.pick(t, own, q.id);
      const { id: _id, ...patch } = q;
      await linkOthers(ctx, t, [patch], true, from);
      const to = { ...from, ...tools.rules(t, tools.make(cfg.tables, t, patch, from, (name) => (name === t.name ? own : tools.over(linked.get(name) ?? none))), from), updatedAt: Date.now() } as AppRecord;
      const { to: r, next: after, drop } = await turned(rows, t, from, to, own);
      const next = after && ((await numbering(ctx, t, own, [after])).get(after.id) ?? after);
      if (next && own.length >= cfg.rows) throw new Error(`This app can keep ${cfg.rows} ${t.many}, and there is no room for the next one. Remove some first.`);
      if (next) await ctx.cap("storage.kv", "setMany", { entries: { [key(next.id)]: next, [key(r.id)]: r } });
      else await ctx.cap("storage.kv", "set", { key: key(r.id), value: r });
      if (drop) await ctx.cap("storage.kv", "delete", { key: key(drop.id) });
      const way = await asked.undo.keep(ctx, t.name, [{ id: r.id, was: from, now: r.updatedAt, to: r }, ...(next ? [{ id: next.id, was: null, now: next.updatedAt }] : []), ...(drop ? [{ id: drop.id, was: drop, now: null }] : [])], `Change ${nameOf(r)} back`);
      return { item: show(r, linked, true), ...(next ? { next: show(next, linked, true) } : {}), ...way };
    };

    table[ids.remove] = async (input, ctx) => {
      await mayChange(ctx, t, "remove");
      const rows = reader(ctx);
      const wanted = given(input).id;
      const r = (await byId(ctx, wanted)) ?? tools.pick(t, await rows.whole(t.name), wanted);
      const needing = cfg.tables.filter((o) => o.name !== t.name && o.fields.some((f) => f.type === "link" && f.required && f.table === t.name)).map((o) => o.name);
      const linked = await rows.linked(Array.from(new Set([...linkedTo, ...needing])));
      const why = tools.needed(cfg.tables, t, r, (name) => tools.over(linked.get(name) ?? none));
      if (why) throw new Error(why);
      await ctx.cap("storage.kv", "delete", { key: key(r.id) });
      return { removed: show(r, linked, true), ...(await asked.undo.keep(ctx, t.name, [{ id: r.id, was: r, now: null }], `Put ${nameOf(r)} back`)) };
    };

    table[ids.import] = async (input, ctx) => {
      const q = given(input);
      const list = Array.isArray(q.records) ? (q.records as unknown[]) : [];
      if (list.length === 0) throw new Error(`Give the ${t.many} to bring in, as "records".`);
      if (list.length > cfg.importRows) throw new Error(`Give at most ${cfg.importRows} ${t.many} at a time, and call again for the rest.`);
      if (q.match !== undefined && !t.fields.some((f) => f.name === q.match && f.type !== "file" && !f.works)) throw new Error(`"match" must be a field of the ${t.many}.`);
      const once = typeof q.once === "string" && /^[\w-]{8,60}$/.test(q.once) ? q.once : "";
      if (q.once !== undefined && !once) throw new Error('"once" is 8 to 60 letters, digits, - or _.');
      await mayChange(ctx, t, "change");
      const seen = `${cfg.once}${t.name}:${once}`;
      const had = once ? ((await ctx.cap("storage.kv", "get", { key: seen })) as { value?: unknown } | null) : null;
      if (had?.value) return { added: 0, updated: 0, skipped: list.length, problems: [] };
      const rows = reader(ctx);
      const linked = await rows.linked(linkedTo.filter((name) => name !== t.name));
      const own = await rows.whole(t.name);
      await linkOthers(ctx, t, list as Record<string, unknown>[], false);
      // With "once" a row always gets the same id: a call that broke off halfway writes over what it had written.
      let row = 0;
      const taker = takeRows(once ? { ...tools, id: () => `${once}-${row}` } : tools, cfg.tables, t, (name) => (name === t.name ? own : Array.from((linked.get(name) ?? none).values())), { limit: cfg.rows, each: true, ids: true, ...(q.match === undefined ? {} : { match: String(q.match) }) });
      list.forEach((item, i) => {
        row = i + 1;
        // The records that came with a copy of the app (takeRecords.ts) also have what stands beside their fields: a number, that one is archived.
        const all = once.startsWith("copy-") && item && typeof item === "object" ? Object.entries(item) : [];
        const beside = all.filter(([k, v]) => /^~:(?:no|old|at|pin|s\..{1,60})$/.test(k) && JSON.stringify(v).length < 1_000);
        const got = taker.take(row, beside.length ? Object.fromEntries(all.filter(([k]) => !k.startsWith("~:"))) : item);
        if (typeof got === "object") Object.assign(got, Object.fromEntries(beside));
      });
      const { added, updated, after, skipped, problems } = taker.done();
      const numbered = await numbering(ctx, t, own, [...added, ...after]);
      const save = [...updated.map((u) => u.to), ...added, ...after].map((r) => numbered.get(r.id) ?? r);
      // A part at a time: one write takes 4 MB.
      for (let i = 0; i < save.length; ) {
        const part: Record<string, AppRecord> = {};
        const from = i;
        for (let size = 0; i < save.length && i - from < 200 && size < 1_500_000; i++) {
          const r = save[i] as AppRecord;
          part[key(r.id)] = r;
          size += JSON.stringify(r).length;
        }
        try {
          await ctx.cap("storage.kv", "setMany", { entries: part });
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err);
          throw new Error(from === 0 ? `Nothing was saved. ${why}` : `Only ${from} of ${save.length} ${t.many} were saved. ${why}`);
        }
      }
      if (once) await ctx.cap("storage.kv", "set", { key: seen, value: Date.now() });
      const parts = [...updated.map((u) => ({ id: u.to.id, was: u.from, now: u.to.updatedAt, to: u.to })), ...[...added, ...after].map((r) => ({ id: r.id, was: null, now: r.updatedAt }))];
      return { added: added.length, updated: updated.length, skipped, problems, ...(await asked.undo.keep(ctx, t.name, parts, `Take back ${parts.length} ${parts.length === 1 ? t.one : t.many}`)) };
    };
  }
  return table;
}
