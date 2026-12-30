// Fields (docs/design/builder-fields.md): what an app keeps, changed by hand, with no model. A page that Mini composed
// (core/ready/compose.ts) reads its fields from its own declaration as it runs, so a change here is a change of that one block, and
// everything a model, Edit text or Style did to the page stays as it is. Only a choice's word that was typed over also changes where
// the app's script says it. Whatever is done, no record is touched: a new name is a label over the same field, a new word is read in
// place of the old one, and a field that is taken away is marked hidden and can come back.
//
// Any other page with tables can be shown, but not changed here: its script draws its fields in a way this cannot know, so the same
// change is written as an ask for the model (`fieldsModelAsk`). Pure: no DOM, no Preact.
import { type FieldType, readField, readTables, type TableField, type TableSpec, TABLES_ATTR, typeWord } from "./app/records";
import { fittingRules } from "./app/fieldRules";
import { tableOffer } from "./app/sharedData";
import { type FieldRow, type FieldWord, kindLabel, KINDS, looksFor, type RowSide, rowProblem, usedRows, workWords } from "./fieldRows";
import { type WorkSide, workText } from "./app/worked";
import { fittingRules as fittingActs, readRules, type RuleField, type RuleSet } from "@mini/types/recordRules";
import { tablesText, WEBSITE } from "./ready/declare";

export interface TableRows {
  /** The table's name in the declaration. */
  name: string;
  one: string;
  many: string;
  rows: readonly FieldRow[];
  /** Fields that were taken away. Each can come back. */
  hidden: readonly FieldRow[];
  /** Whether the person's other apps can use it, and what they get of it. Absent: there is nothing to switch (`tableOffer`). */
  offer?: { on: boolean; says: string };
  /** What a record does by itself (sdk/types/recordRules.ts), as it is written there. One that is left out of `next` goes. */
  acts?: readonly { id: string; when: string; sets: readonly string[] }[];
}
export interface AppFields {
  tables: readonly TableRows[];
  /** Mini composed the page and can change its fields itself. False: the model has to. */
  byHand: boolean;
}

const BLOCK = new RegExp(`(<script\\b[^>]*\\s${TABLES_ATTR}(?=[\\s=>])[^>]*>)([\\s\\S]*?)(</script\\s*>)`, "i");
/** What a composed page has in its script when it still draws its fields from the declaration (core/ready/app.txt). */
const DRAWS = [
  "const keeps = (table) => tableFields(table, {", "...keeps(v.table).added(r)", "keeps(table).lines(r, about.facts)", "keeps(table).lines(r, about.texts, true)",
  'fields($("editor-fields"), table,', "// ---- What this app keeps", "\n// ---- Records ", "\n// ---- Views ",
];
/** Words the shared part of the script uses for something else: a choice's word is changed there only beside its field. */
export const SHARED_WORDS: ReadonlySet<string> = new Set(["About this", "Amounts are in", "Average", "Back", "Cancel", "Choose a name", "Close", "Comment", "Count", "Currency", "Does not repeat", "Edit", "Friday", "Late", "Later", "Leave", "Look there", "New", "NFKD", "Next 7 days", "No", "No date", "Nobody is away", "Nobody yet", "Not set", "Nothing here", "Nothing yet", "This month", "Today", "Tomorrow", "Undo", "What somebody changed since stays", "Yes", "Yesterday",
  // The currencies an app with amounts can show (`money`, core/ready/app.txt).
  ..."USD CAD AUD NZD GBP INR JPY CNY KRW BRL MXN ZAR NGN KES CHF SEK NOK DKK PLN TRY IDR PHP SGD AED EUR".split(" ")]);

export type Def = Record<string, unknown> & { fields: Record<string, string>; title?: string; labels?: Record<string, string>; hidden?: string[]; added?: string[]; was?: Record<string, Record<string, string>>; moved?: Record<string, string | string[]>; shareData?: unknown; rules?: Record<string, unknown>; checks?: unknown; defaults?: unknown };

/** The declaration as it is written, by table; null when it cannot be written again safely. */
export function declared(html: string): Record<string, Def> | null {
  if ((html.match(new RegExp(BLOCK.source, "gi")) ?? []).length !== 1) return null;
  try { return JSON.parse(BLOCK.exec(html)?.[2] ?? "") as Record<string, Def>; } catch { return null; }
}

/** The page with its tables declared as `defs` has them; the rest stays letter for letter. */
export const declare = (html: string, defs: Record<string, Def>): string => html.replace(BLOCK, (_m, open: string, _b, close: string) => `${open}\n${tablesText(defs)}\n${close}`);

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const plainName = (key: string) => capital(key.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase());
const same = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what is taken out
const tidy = (s: string) => s.replace(/[<>|\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

/** Kinds a field the app's own script uses may become, and still be read as it was. */
const FITS: Partial<Record<FieldType, readonly FieldType[]>> = { text: ["text", "long"], long: ["long"], email: ["email", "text"], url: ["url", "text"] };

/** Why a field has to stay: something in the app goes by it. */
function staysFor(html: string, tables: readonly TableSpec[], t: TableSpec, f: TableField, added: boolean): string | undefined {
  if (f.name === t.title) return `It names each ${t.one}`;
  if (f.type === "link") return `It joins ${t.many} to ${tables.find((x) => x.name === f.table)?.many ?? "another list"}`;
  if (new RegExp(`\\b(?:by|date|end|sum): "${f.name}"`).test(html)) return "A screen goes by it";
  // Without it the box in front of each row would be there and do nothing.
  if (new RegExp(`\\btick: \\(r?\\) => \\(\\{[^\\n]*?\\b${f.name}: `).test(html)) return "Ticking one off sets it";
  if (f.name === t.repeats?.date || f.name === t.repeats?.status) return `It says when the next ${t.one} comes`;
  // The app's own script was written for a value that is always there.
  if (f.required && !added) return "The app needs it";
  return undefined;
}

const wordsOf = (f: TableField): FieldWord[] => (f.options ?? []).map((word) => ({ id: `${f.name}|${word}`, word }));

function rowOf(html: string, tables: readonly TableSpec[], t: TableSpec, f: TableField, added: boolean): FieldRow {
  const side = (s: WorkSide): RowSide => ("number" in s ? { typed: String(s.number) } : s);
  // What people typed in a field is still there: it never becomes one that is worked out, nor the other way round.
  if (f.works?.op === "numbered") return { id: f.name, label: f.label ?? plainName(f.name), type: "numbered", kinds: [] };
  if (f.works) return { id: f.name, label: f.label ?? plainName(f.name), type: "worked", kinds: ["worked"], work: { a: side(f.works.a), op: f.works.op, b: side(f.works.b) } };
  // Its words are Mini's own (sdk/types/recordRepeat.ts): it has another name, or it goes.
  if (f.repeat) return { id: f.name, label: f.label ?? plainName(f.name), type: "choice", kinds: [], fixed: true, kindWords: "How often it comes back" };
  const kinds = added && f.type !== "link" && f.type !== "record" ? KINDS.map((k) => k.type) : FITS[f.type] ?? [];
  const stays = staysFor(html, tables, t, f, added);
  return {
    id: f.name, label: f.label ?? plainName(f.name), type: f.many ? "files" : f.type, kinds,
    ...(f.options ? { options: wordsOf(f) } : {}), ...(f.required ? { required: true } : {}), ...(f.unique ? { unique: true } : {}),
    ...(f.type === "link" ? { kindWords: `From ${tables.find((x) => x.name === f.table)?.many ?? "another list"}` } : {}),
    ...(f.type === "record" ? { kind: f.kind, kindWords: "From another app" } : {}),
    ...(stays ? { stays } : {}),
  };
}

/** The fields that say when the next one comes: no rule may set those. */
const turning = (t: TableSpec): string[] => (t.repeats ? [t.repeats.field, t.repeats.date, t.repeats.status] : []);
/** What a table does by itself, in words: "When Status becomes In progress", and "Taken by: whoever changed it, if empty". */
function actsOf(t: TableSpec, raw: unknown): NonNullable<TableRows["acts"]> {
  const fields = [...t.fields, ...(t.hidden ?? [])], named = (name: string) => { const f = fields.find((x) => x.name === name); return f?.label ?? plainName(name); };
  const said = ({ field, empty, to }: RuleSet): string => {
    const day = (n: number, unit: string, of?: string) => {
      const some = `${Math.abs(n)} ${unit === "workday" ? "working day" : unit}${Math.abs(n) === 1 ? "" : "s"}`;
      return of ? (n === 0 ? `the day of ${named(of)}` : `${some} ${n < 0 ? "before" : "after"} ${named(of)}`) : n === 0 ? "that day" : `${some} later`;
    };
    const what = "me" in to ? "whoever changed it" : "same" in to ? `the same as ${named(to.same)}` : "day" in to ? day(to.day.n, to.day.unit, to.day.of)
      : to.value === true ? "Yes" : to.value === false ? "No" : to.value === null || to.value === "" ? "emptied" : String(to.value);
    return `${named(field)}: ${what}${empty ? ", if empty" : ""}`;
  };
  return Object.entries(raw && typeof raw === "object" ? raw : {}).flatMap(([id, sets]) => {
    const rule = readRules({ [id]: sets }, t.name, fields as RuleField[], new Set((t.hidden ?? []).map((f) => f.name)), turning(t)).rules[0];
    return rule ? [{ id, when: `When ${named(rule.field)} becomes ${rule.is === true ? "Yes" : rule.is === false ? "No" : rule.is}`, sets: rule.set.map(said) }] : [];
  });
}

/** What an app keeps, as rows to edit. Null when it keeps no lists, or says them in a way that cannot be read. */
export function readFields(html: string): AppFields | null {
  const { tables, problems } = readTables(html);
  const raw = declared(html);
  if (!raw || tables.length === 0 || problems.length > 0) return null;
  return {
    byHand: DRAWS.every((d) => html.includes(d)) && Object.keys(raw).every((k) => k === k.toLowerCase()),
    tables: tables.map((t) => {
      const added = new Set(raw[t.name]?.added ?? []);
      const row = (f: TableField) => rowOf(html, tables, t, f, added.has(f.name));
      const offer = tableOffer(html, tables, t.name), acts = actsOf(t, raw[t.name]?.rules);
      return { name: t.name, one: t.one, many: t.many, rows: t.fields.map(row), hidden: (t.hidden ?? []).map(row), ...(offer ? { offer } : {}), ...(acts.length ? { acts } : {}) };
    }),
  };
}

/** A field's name for a new label: "Date of birth" is `dateOfBirth`. `no` says which are taken. */
export function fieldKey(label: string, no: (key: string) => boolean): string {
  const parts = label.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w.toLowerCase());
  const said = parts.map((w, i) => (i ? capital(w) : w)).join("").replace(/^\d+/, "").slice(0, 28);
  const base = /^[a-z]/i.test(said) ? said.charAt(0).toLowerCase() + said.slice(1) : "field";
  for (let n = 1; ; n++) {
    const key = n === 1 ? base : `${base}${n}`;
    if (typeof readField("t", key, "text") !== "string" && !no(key)) return key;
  }
}

/** The kind as the declaration writes it. */
function typeText(row: FieldRow, words: readonly string[], was: TableField | undefined, keyOf: (id: string) => string): string {
  if (row.type === "worked") {
    const side = (s: RowSide | undefined): WorkSide => (s && "field" in s ? { field: keyOf(s.field) } : s && "typed" in s ? { number: Number(s.typed.trim()) } : { today: true });
    return workText({ a: side(row.work?.a), op: row.work?.op ?? "plus", b: side(row.work?.b) });
  }
  if (row.type === "numbered") return was?.works ? workText(was.works) : "text";
  if (row.type === "choice") return `choice: ${words.join(" | ")}`;
  const need = row.required && row.type !== "yesno" && row.type !== "file" && row.type !== "files" ? "!" : "";
  if (row.type === "link") return `link${need}: ${was?.table ?? ""}`;
  if (row.type === "record") return `record${need}: ${was?.kind ?? looksFor(row)}`;
  return `${row.type}${need}${row.unique ? " unique" : ""}`;
}

export type FieldsResult = { html: string } | { problem: string };

/** The words of a choice after a change: what each is, and which old ones now read as another. */
function wordChange(was: TableField | undefined, row: FieldRow): { words: string[]; before: Record<string, string>; renamed: [string, string][]; problem?: string } {
  const now = (row.options ?? []).map((o) => ({ from: was?.options?.find((w) => `${was.name}|${w}` === o.id), word: tidy(o.word) })).filter((o) => o.word);
  const renamed = now.flatMap((o): [string, string][] => (o.from !== undefined && o.from !== o.word ? [[o.from, o.word]] : []));
  const before: Record<string, string> = { ...was?.was };
  for (const [from, to] of renamed) {
    for (const k of Object.keys(before)) if (before[k] === from) before[k] = to;
    before[from] = to;
  }
  for (const o of now) {
    const old = Object.keys(before).find((k) => same(k) === same(o.word));
    if (old === undefined) continue;
    // Its own old word again: it goes by it as it did. Another's: what says it is already read as that other one.
    if (before[old] !== o.word) return { words: [], before: {}, renamed: [], problem: `“${o.word}” is what “${before[old]}” was called before, and what people put in still says it. Choose another word.` };
    if (old === o.word) delete before[old];
  }
  const left = new Set(now.map((o) => o.word));
  for (const k of Object.keys(before)) if (!left.has(before[k] as string)) delete before[k];
  return { words: now.map((o) => o.word), before, renamed };
}

/** A word as script, safe inside any kind of quotes. */
const asScript = (s: string) => JSON.stringify(s).replace(/['`$<]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const markup = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The page with a choice's word changed where the script says it: `r.stage === "Won"`, the order of a list, a label's colour. Null
 * when another choice of the app has the same word, or a filter is called that: then nothing here can tell whose word is meant.
 */
export function followWord(html: string, tables: readonly TableSpec[], field: TableField, from: string, to: string): string | null {
  const others = tables.flatMap((t) => [...t.fields, ...(t.hidden ?? [])]).filter((f) => f !== field && f.options?.some((o) => same(o) === same(from)));
  if (html.includes(`data-filter="${markup(from)}"`)) return null;
  const w = `(["'\`])${esc(from)}`, said = asScript(to);
  const beside = new RegExp(`(\\.${field.name}\\s*[!=]==?\\s*|\\b${field.name}:\\s*)${w}\\2`, "g");
  const anywhere = new RegExp(`(?<!\\b(?:label|caption|tickWord|empty|title|one|many|a): )${w}\\1`, "g");
  const key = /^[A-Za-z_$][\w$]*$/.test(from) ? new RegExp(`([{,]\\s*)${esc(from)}(?=\\s*:)`, "g") : null;
  const own = (part: string) => { const next = part.replace(anywhere, () => said); return key ? next.replace(key, (_m, a: string) => a + said) : next; };
  const near = (part: string) => part.replace(beside, (_m, a: string) => a + said);
  const start = html.indexOf("// ---- What this app keeps"), records = html.indexOf("\n// ---- Records ", start);
  const views = html.indexOf("\n// ---- Views ", records), sample = html.indexOf("\n// ---- Examples ", records);
  if (start < 0 || records < 0 || views < 0) return null;
  // An app made from a list of one's own has no examples.
  const shown = sample < 0 ? views : sample;
  const rest = (part: string) => (SHARED_WORDS.has(from) ? near(part) : own(near(part)));
  const parts = [html.slice(0, start), html.slice(start, records), html.slice(records, shown), html.slice(shown, views), html.slice(views)] as const;
  if (others.length) {
    // The other field may say it too: only what stands beside this one's name is changed, and only if that is all there is.
    if (others.some((o) => o.name === field.name)) return null;
    const next = near(parts[1]);
    const left = next.replace(new RegExp(`\\b(?:${others.map((o) => o.name).join("|")})(?:\\s*[!=]==?|:)\\s*${w}\\1`, "g"), "");
    return new RegExp(`${w}\\1`).test(left) ? null : parts[0] + next + near(parts[2]) + near(parts[3]) + near(parts[4]);
  }
  // What an empty list says may name it: "moves here when its status is Done".
  const head = parts[0].replace(/<div class="panel empty"[\s\S]*?<\/div>/g, (m) => m.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(markup(from))}(?![\\p{L}\\p{N}])`, "gu"), () => markup(to)));
  return head + own(parts[1]) + rest(parts[2]) + own(parts[3]) + rest(parts[4]);
}

/** Whether the app's script gives a field this word: a tick, or a button for what comes next. Its examples do not count. */
function setsWord(html: string, field: string, word: string): boolean {
  const start = html.indexOf("// ---- What this app keeps"), script = html.slice(start).replace(/\n\/\/ ---- Examples [\s\S]*?(?=\n\/\/ ---- Views )/, "");
  return start >= 0 && new RegExp(`\\b${field}: [^\\n,}]*"${esc(word)}"`).test(script);
}

/**
 * The page with its fields as `next` has them. `taken`: names of fields that earlier versions had with another kind (`${table}.${name}
 * ${kind}`), so that a new field never reads what one of those left in the records. Says what is wrong instead when a row does not work.
 */
export function applyFields(html: string, next: readonly TableRows[], taken: ReadonlySet<string> = new Set()): FieldsResult {
  const now = readFields(html), raw = declared(html), { tables } = readTables(html);
  if (now && onlyDeclared(now.tables, next)) return applyDeclared(html, next);
  if (!now?.byHand || !raw) return { problem: "This app draws its fields in a way of its own." };
  let page = html;
  const defs: Record<string, Def> = { ...raw };
  for (const t of tables) {
    const to = next.find((x) => x.name === t.name), def = raw[t.name];
    if (!to || !def) continue;
    const rows = usedRows(to.rows);
    for (const r of rows) { const wrong = rowProblem(r, rows); if (wrong) return { problem: wrong }; }
    const known = [...t.fields, ...(t.hidden ?? [])];
    const fields: Record<string, string> = {}, labels: Record<string, string> = { ...def.labels }, was: Record<string, Record<string, string>> = { ...def.was };
    const added = [...(def.added ?? [])], starts = { ...(def.defaults as Record<string, unknown> | undefined) };
    const used = new Set(known.map((f) => f.name.toLowerCase()));
    // Every name first: one that is worked out may use a field further down.
    const keys = new Map<string, string>();
    for (const r of rows) {
      const key = known.find((f) => f.name === r.id)?.name ?? fieldKey(tidy(r.label), (k) => used.has(k.toLowerCase()) || [...taken].some((x) => x.startsWith(`${t.name}.${k} `) && x !== `${t.name}.${k} ${r.type}`));
      used.add(key.toLowerCase());
      keys.set(r.id, key);
    }
    const keyOf = (id: string) => keys.get(id) ?? id;
    for (const r of rows) {
      const old = known.find((f) => f.name === r.id), key = keyOf(r.id);
      if (!old) added.push(key);
      const label = tidy(r.label);
      if (label && label !== plainName(key)) labels[key] = label; else delete labels[key];
      const choice = r.type === "choice" && !old?.repeat ? wordChange(old, r) : undefined;
      if (choice?.problem) return { problem: choice.problem };
      const needed = choice && old?.options?.find((w) => !(r.options ?? []).some((o) => o.id === `${old.name}|${w}` && tidy(o.word)) && setsWord(html, old.name, w));
      if (needed) return { problem: `“${needed}” has to stay: the app sets it by itself. It can have another word.` };
      if (choice && Object.keys(choice.before).length) was[key] = choice.before; else delete was[key];
      const kind = typeText(r, choice?.words ?? [], old, keyOf);
      fields[key] = old && (old.repeat || kind === typeText(rowOf(html, tables, t, old, false), old.options ?? [], old, (id) => id)) ? (def.fields[key] as string) : kind;
      for (const [from, word] of choice?.renamed ?? []) {
        const got = old && followWord(page, tables, old, from, word);
        if (!got) return { problem: `“${from}” cannot be changed by hand in this app: something else in it has the same name. Ask for the change in the chat.` };
        page = got;
        if (starts[key] === from) starts[key] = word;
      }
    }
    const hidden = known.filter((f) => !(f.name in fields)).map((f) => f.name);
    for (const name of hidden) fields[name] = def.fields[name] as string;
    // A field shown under its old name again is a field of its own from here on (records.ts `moved`).
    const olds = (v: string | string[]) => [v].flat().filter((o) => { const name = o.split(":")[0]?.trim() ?? ""; return hidden.includes(name) || !(name in fields); });
    const moved = def.moved && Object.fromEntries(Object.entries(def.moved).map(([k, v]) => [k, olds(v)] as const).filter(([, v]) => v.length).map(([k, v]) => [k, v.length === 1 ? v[0] : v]));
    const some = (o: object) => (Object.keys(o).length ? o : undefined);
    const { fields: _f, labels: _l, hidden: _h, added: _a, was: _w, moved: _m, shareData, ...said } = def, gone = ended(now.tables.find((x) => x.name === t.name), to);
    // What a field is checked for and starts with stays, as far as it still fits what the field is now.
    const asIs = Object.entries(fields).flatMap(([name, text]) => { const f = readField(t.name, name, text); return typeof f === "string" ? [] : [f]; });
    const fitting = fittingRules({ checks: def.checks, defaults: starts }, asIs);
    const kept = offers(to) === offers(now.tables.find((x) => x.name === t.name)) ? shareData : offers(to) ? undefined : false;
    defs[t.name] = { ...said, ...fitting, ...(gone.length ? { rules: actsLeft(def.rules, gone) } : {}), shareData: kept, labels: some(labels), hidden: hidden.length ? hidden : undefined, was: some(was), added: added.length ? added : undefined, moved: moved && some(moved), fields } as Def;
  }
  // A first web address needs the button that opens one.
  if (next.some((t) => t.rows.some((r) => r.type === "url")) && !page.includes("function website(")) page = page.replace("\n// ---- Records ", () => `\n${WEBSITE}\n\n// ---- Records `);
  // What happens by itself goes on without the words and fields that went. One that is hidden keeps its part, and does it again once it is back.
  const ruled = Object.entries(defs).filter(([, d]) => d.rules);
  if (ruled.length > 0) {
    for (const [name, d] of ruled) defs[name] = { ...d, rules: undefined } as Def;
    const bare = readTables(declare(page, defs)).tables;
    for (const [name, d] of ruled) {
      const t = bare.find((x) => x.name === name.toLowerCase());
      const rules = t && fittingActs(d.rules, [...t.fields, ...(t.hidden ?? [])], new Set(), turning(t));
      if (rules) defs[name] = { ...defs[name], rules } as Def;
    }
  }
  const out = declare(page, defs);
  const read = readTables(out), lost = tables.find((t) => t.repeats && t.fields.some((f) => f.repeat && fieldsLeft(out, t.name).has(f.name)) && !read.tables.find((x) => x.name === t.name)?.repeats);
  if (lost?.repeats) {
    const called = (name?: string) => { const f = lost.fields.find((x) => x.name === name); return f?.label ?? plainName(name ?? ""); };
    return { problem: `“${called(lost.repeats.field)}” needs “${called(lost.repeats.date)}”, and a word of “${called(lost.repeats.status)}” for one that is finished, like Done. Keep both, or hide “${called(lost.repeats.field)}” too.` };
  }
  const wrong = read.problems[0];
  return wrong ? { problem: wrong } : { html: JSON.stringify(defs) === JSON.stringify(raw) && page === html ? html : out };
}

/** The fields of a table that the page shows. */
const fieldsLeft = (html: string, table: string): Set<string> => { const d = declared(html)?.[table]; return new Set(Object.keys(d?.fields ?? {}).filter((f) => !d?.hidden?.includes(f))); };

const offers = (t: TableRows | undefined): boolean => t?.offer?.on !== false;
/** What a list no longer does by itself. */
const ended = (was: TableRows | undefined, to: TableRows) => (was?.acts ?? []).filter((a) => !to.acts?.some((x) => x.id === a.id));
/** The rules of a declaration without the ones that were taken away. */
const actsLeft = (rules: Def["rules"], gone: readonly { id: string }[]): Def["rules"] => {
  const left = Object.entries(rules ?? {}).filter(([id]) => !gone.some((a) => a.id === id));
  return left.length > 0 ? Object.fromEntries(left) : undefined;
};
/** Whether what other apps can use and what happens by itself is all that changed: those are in the declaration alone, so any page can have it done here. */
export const onlyDeclared = (from: readonly TableRows[], to: readonly TableRows[]): boolean =>
  fieldsChanged(from, to) && !fieldsChanged(from, to.map((t) => { const was = from.find((x) => x.name === t.name); return { ...t, offer: was?.offer, acts: was?.acts }; }));
/** The page with each list open to the person's other apps, or not, and doing by itself what is left of that, as `next` has it. The rest of the page stays as it is, letter for letter. */
export function applyDeclared(html: string, next: readonly TableRows[]): FieldsResult {
  const now = readFields(html), raw = declared(html);
  if (!now || !raw) return { problem: "What this app keeps cannot be read." };
  const defs: Record<string, Def> = { ...raw };
  for (const t of now.tables) {
    const to = next.find((x) => x.name === t.name), def = raw[t.name];
    if (!to || !def) continue;
    const gone = ended(t, to), put = { ...def };
    if (gone.length > 0) put.rules = actsLeft(def.rules, gone);
    if (offers(to) !== offers(t)) put.shareData = offers(to) ? undefined : false;
    defs[t.name] = put;
  }
  return { html: declare(html, defs) };
}

/** Every field each kept version of an app has or had, for `applyFields`. */
export function takenIn(pages: readonly string[]): Set<string> {
  return new Set(pages.flatMap((p) => readTables(p).tables.flatMap((t) => [...t.fields, ...(t.hidden ?? [])].map((f) => `${t.name}.${f.name} ${f.works ? (f.works.op === "numbered" ? "numbered" : "worked") : typeWord(f)}`))));
}

interface Said { short: string; whole: string }
/** Each change from one state of the rows to another, for the chat and for the model. */
function changesOf(from: readonly TableRows[], to: readonly TableRows[]): Said[] {
  return to.flatMap((t) => {
    const was = from.find((x) => x.name === t.name);
    if (!was) return [];
    const at = from.length > 1 ? ` in ${t.many}` : "", rows = usedRows(t.rows), out: Said[] = [];
    const wordList = (r: FieldRow) => (r.options ?? []).map((o) => tidy(o.word)).filter(Boolean);
    for (const r of rows) {
      const old = was.rows.find((x) => x.id === r.id), back = was.hidden.find((x) => x.id === r.id), name = tidy(r.label);
      if (!old && !back) {
        if (r.type === "worked") {
          out.push({ short: `add ${name}, worked out${at}`, whole: `Add a field “${name}” to ${t.many} that is worked out by itself: ${workWords(r.work, rows)}. Show it wherever the others show, but not in the form.` });
          continue;
        }
        const words = r.type === "choice" ? ` (${wordList(r).join(", ")})` : "";
        out.push({ short: `add ${name}${at}`, whole: `Add a field “${name}” to ${t.many}, of the kind ${kindLabel(r.type).toLowerCase()}${words}${r.required ? ", which must be filled in" : ""}${r.unique ? ", with no two the same" : ""}.` });
        continue;
      }
      if (back) out.push({ short: `show ${name} again${at}`, whole: `Show the field “${name}” of ${t.many} again.` });
      const o = (old ?? back) as FieldRow;
      if (tidy(o.label) !== name) out.push({ short: `rename ${tidy(o.label)} to ${name}${at}`, whole: `Call the field “${tidy(o.label)}” of ${t.many} “${name}” on screen, and keep what people put in it.` });
      if (o.type !== r.type) out.push({ short: `make ${name} ${kindLabel(r.type).toLowerCase()}${at}`, whole: `Make the field “${name}” of ${t.many} ${kindLabel(r.type).toLowerCase()}.` });
      if (r.type === "worked" && workWords(o.work, rows) !== workWords(r.work, rows)) out.push({ short: `work out ${name} as ${workWords(r.work, rows)}${at}`, whole: `The field “${name}” of ${t.many} is now worked out like this: ${workWords(r.work, rows)}.` });
      if (Boolean(o.required) !== Boolean(r.required) || Boolean(o.unique) !== Boolean(r.unique)) out.push({ short: `change what ${name} asks for${at}`, whole: `The field “${name}” of ${t.many} ${r.required ? "must" : "need not"} be filled in${r.unique ? ", and no two may be the same" : ""}.` });
      if (r.type !== "choice" || o.type !== "choice") continue;
      const words = wordList(r), had = wordList(o);
      const renamed = (r.options ?? []).flatMap((w) => { const b = o.options?.find((x) => x.id === w.id); return b && tidy(w.word) && tidy(b.word) !== tidy(w.word) ? [[tidy(b.word), tidy(w.word)] as const] : []; });
      const news = (r.options ?? []).filter((w) => tidy(w.word) && !o.options?.some((x) => x.id === w.id)).map((w) => tidy(w.word));
      const gone = (o.options ?? []).filter((w) => !r.options?.some((x) => x.id === w.id && tidy(x.word))).map((w) => tidy(w.word));
      const parts = [...renamed.map(([a, b]) => `${a} is now ${b}`), ...news.map((n) => `add ${n}`), ...gone.map((g) => `without ${g}`)];
      if (parts.length) out.push({ short: `in ${name}, ${parts.join(", ")}`, whole: `The words of “${name}” of ${t.many} are now, in order: ${words.join(", ")}.${renamed.map(([a, b]) => ` “${a}” becomes “${b}”, also in what people put in.`).join("")}` });
      else if (words.join("|") !== had.join("|")) out.push({ short: `change the order of ${name}${at}`, whole: `The words of “${name}” of ${t.many} are now, in order: ${words.join(", ")}.` });
    }
    for (const o of was.rows) if (!rows.some((r) => r.id === o.id)) out.push({ short: `hide ${tidy(o.label)}${at}`, whole: `Do not show the field “${tidy(o.label)}” of ${t.many} any more, and keep what people put in it.` });
    const order = (l: readonly FieldRow[]) => l.filter((r) => rows.some((x) => x.id === r.id) && was.rows.some((x) => x.id === r.id)).map((r) => r.id).join();
    if (offers(t) !== offers(was)) out.push(offers(t) ? { short: `let your other apps use ${t.many}`, whole: `Offer ${t.many} to my other apps.` } : { short: `keep ${t.many} away from your other apps`, whole: `Keep ${t.many} away from my other apps.` });
    for (const a of ended(was, t)) out.push({ short: `do nothing by itself ${a.when.replace(/^When/, "when")}${at}`, whole: `In ${t.many}, do nothing by itself any more ${a.when.replace(/^When/, "when")}.` });
    if (order(rows) !== order(was.rows)) out.push({ short: `change the order of the fields${at}`, whole: `Show the fields of ${t.many} in this order: ${rows.map((r) => tidy(r.label)).join(", ")}.` });
    return out;
  });
}

/** Whether there is anything to keep. */
export const fieldsChanged = (from: readonly TableRows[], to: readonly TableRows[]): boolean => changesOf(from, to).length > 0;
/** The step's words in the chat: "Change what it keeps: add Birthday, rename Phone to Mobile". */
export const fieldsAsk = (from: readonly TableRows[], to: readonly TableRows[]): string => `Change what it keeps: ${changesOf(from, to).map((c) => c.short).join(", ")}`;
/** The same change for the model, whole sentences for the chat box. The person reads them and sends them. */
export const fieldsModelAsk = (from: readonly TableRows[], to: readonly TableRows[]): string => changesOf(from, to).map((c) => c.whole).join("\n");
/** What the chat says under the step, so it is clear that no model ran and nothing was lost. */
export const FIELDS_SAY = "Changed in place. What people put in is kept.";
