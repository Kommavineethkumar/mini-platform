// Screens (docs/design/builder-screens.md): which screens a page has and what each shows, read from the page itself so they can be
// changed by hand (core/screensEdit.ts). Only a page Mini composed (core/ready/compose.ts) that still draws its screens from the
// VIEWS constant of its script can be read; for any other the answer is null and the change is asked for in the chat.
// A screen that was made by hand is `madeView({ ... })` there, plain data; the others came with the app, with rules of their own.
// Pure: no DOM, no Preact.
import { type FieldRow, kindLabel } from "./fieldRows";
import { readFields } from "./fieldsEdit";

/** What a screen is drawn as in the page. `soon` is a list of what comes up, under headings by date. */
export type ScreenKind = "list" | "board" | "month" | "summary" | "soon";

/** What a screen shows, in the few choices a person makes. */
export interface Shows {
  kind: ScreenKind;
  table: string;
  /** The field it goes by: the lanes of a board, the bars of a summary, or the one whose words `only` picks for a list. */
  by?: string;
  /** The date it goes by: a calendar, what comes up, a summary by month, or a list of what is dated in the next `days`. */
  date?: string;
  only?: readonly (string | boolean)[];
  days?: number;
  /** The number a summary adds up. Absent: how many there are. */
  sum?: string;
}
export interface Screen {
  /** Its name in the page. A new one's starts with "new". */
  id: string;
  /** The word on its tab. */
  name: string;
  shows: Shows;
  /** It came with the app: only what a board or a calendar goes by can be changed here. */
  own?: boolean;
}
export interface ScreenTable { name: string; one: string; many: string; fields: readonly FieldRow[] }
export interface AppScreens { screens: readonly Screen[]; tables: readonly ScreenTable[] }

// ---- the VIEWS constant --------------------------------------------------------------------------------

export interface Entry { key: string; /** The whole of it, with its name and any comment above it. */ text: string; value: string }

/** The end of the string, template, comment or pattern that starts at `i`, or `i` when none does. `before`: the last sign that counts. */
function skip(s: string, i: number, before: string): number {
  const c = s[i], two = s.slice(i, i + 2);
  if (two === "//") { const n = s.indexOf("\n", i); return n < 0 ? s.length : n; }
  if (two === "/*") { const n = s.indexOf("*/", i + 2); return n < 0 ? s.length : n + 2; }
  if (c === "/" && (before === "" || "(,=:[!&|?{};>+".includes(before))) {
    for (let k = i + 1, set = false; k < s.length && s[k] !== "\n"; k++) {
      if (s[k] === "\\") k++;
      else if (s[k] === "[") set = true;
      else if (s[k] === "]") set = false;
      else if (s[k] === "/" && !set) return k + 1;
    }
    return s.length;
  }
  if (c !== '"' && c !== "'" && c !== "`") return i;
  for (let k = i + 1; k < s.length; k++) {
    if (s[k] === "\\") k++;
    else if (s[k] === c) return k + 1;
    else if (c === "`" && s[k] === "$" && s[k + 1] === "{") k = closing(s, k + 1) - 1;
    if (k < i) return s.length;
  }
  return s.length;
}

/** Just after the bracket that closes the one at `at`; -1 when nothing does. `each` hears of every comma right inside it. */
function closing(s: string, at: number, each?: (comma: number) => void): number {
  let depth = 0, before = "";
  for (let i = at; i < s.length;) {
    const past = skip(s, i, before);
    if (past > i) { if (s[i] !== "/" || !["/", "*"].includes(s[i + 1] ?? "")) before = '"'; i = past; continue; }
    const c = s[i] as string;
    if ("({[".includes(c)) depth++;
    else if (")}]".includes(c) && --depth === 0) return i + 1;
    else if (c === "," && depth === 1) each?.(i);
    if (/\S/.test(c)) before = c;
    i++;
  }
  return -1;
}

const KEY = /^((?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*)([A-Za-z_$][\w$]*|"[^"\\]+")\s*:\s*/;
/** The entries of the object that opens at `at`, and where it ends. Null when it has anything but plain `name: value` pairs. */
export function entriesOf(s: string, at: number): { entries: Entry[]; end: number } | null {
  const cuts: number[] = [];
  const end = closing(s, at, (i) => cuts.push(i));
  if (s[at] !== "{" || end < 0) return null;
  const entries: Entry[] = [];
  let from = at + 1;
  for (const cut of [...cuts, end - 1]) {
    const text = s.slice(from, cut).trim();
    from = cut + 1;
    if (!text && cut === end - 1) continue;
    const m = KEY.exec(text);
    if (!m) return null;
    entries.push({ key: (m[2] as string).replace(/"/g, ""), text, value: text.slice(m[0].length) });
  }
  return { entries, end };
}

/** Where the entries of `const VIEWS` stand in the page. */
export function viewsIn(html: string): { at: number; end: number; entries: Entry[] } | null {
  const start = "\nconst VIEWS = {", i = html.indexOf(start);
  if (i < 0 || html.indexOf(start, i + 1) >= 0) return null;
  const at = i + start.length - 1, got = entriesOf(html, at);
  return got && { at, ...got };
}

/** Script that is only data (names without quotes, commas at the end of a line) as the data it is. */
function dataOf(text: string): unknown {
  try { return JSON.parse(text.replace(/"(?:[^"\\]|\\.)*"|[A-Za-z_$][\w$]*(?=\s*:)|,(?=\s*[}\]])/g, (m) => (m[0] === '"' ? m : m === "," ? "" : `"${m}"`))); } catch { return undefined; }
}

const MADE = /^madeView\((\{[\s\S]*\})\)$/;
/** What a screen shows, from its entry. `own`: it is not one that was made by hand. */
function showsOf(e: Entry): { shows: Shows; own: boolean } | null {
  const made = MADE.exec(e.value)?.[1];
  if (made) {
    const d = dataOf(made) as (Record<string, unknown> & { only?: Record<string, unknown>[] }) | undefined;
    if (!d || typeof d.table !== "string" || !["list", "board", "month", "summary"].includes(d.kind as string)) return null;
    const word = (k: string) => (typeof d[k] === "string" ? { [k]: d[k] as string } : {});
    const only = Array.isArray(d.only) && typeof d.by === "string" ? d.only.map((x) => x?.[d.by as string]).filter((x): x is string | boolean => typeof x === "string" || typeof x === "boolean") : [];
    return { own: false, shows: { kind: (d.soon === true ? "soon" : d.kind) as ScreenKind, table: d.table, ...word("by"), ...word("date"), ...word("sum"), ...(only.length ? { only } : {}), ...(typeof d.days === "number" ? { days: d.days } : {}) } };
  }
  const parts = e.value.startsWith("{") ? entriesOf(e.value, 0) : null;
  if (!parts || parts.end !== e.value.length) return null;
  const said = (k: string) => /^"([^"\\]*)"$/.exec(parts.entries.find((p) => p.key === k)?.value ?? "")?.[1];
  const kind = said("kind"), table = said("table"), by = said("by"), date = said("date");
  if (!table || !(kind === "list" || kind === "board" || kind === "month" || kind === "summary")) return null;
  return { own: true, shows: { kind, table, ...(kind === "board" && by ? { by } : {}), ...(kind === "month" && date ? { date } : {}) } };
}

// ---- the markup ------------------------------------------------------------------------------------------

/** What the page's script has while it draws its screens, tabs and lists the way compose.ts wrote them (core/ready/app.txt). */
const DRAWS = [
  "\nconst DRAW = { list: drawList", "function drawList(name, v) {", "\n// ---- A record's own page ", "DRAW[v.kind](view, v)",
  'for (const tab of document.querySelectorAll("[data-view]")) tab.addEventListener("click", () => show(tab.dataset.view));',
  'for (const section of document.querySelectorAll("[data-tab]")) section.hidden = !!page || section.dataset.tab !== view;',
  'for (const [name, v] of Object.entries(VIEWS)) if (v.kind === "list") startList(name, v);',
];

export interface Piece { id: string; at: number; end: number; text: string }
/** The tab list and the sections of a page, with where they stand. Null when they are not as compose.ts writes them. */
export function markupIn(html: string): { nav: { at: number; end: number; open: string; tabs: Piece[] } | null; sections: Piece[] } | null {
  const body = html.indexOf("<body"), script = html.indexOf("<script", body);
  if (body < 0 || script < 0) return null;
  const main = html.slice(0, script);
  const sections: Piece[] = [];
  for (const m of main.matchAll(/<section\b[^>]*\bdata-tab="([^"]+)"[^>]*>/g)) {
    let depth = 0;
    const rest = /<(\/?)section\b[^>]*>/g;
    rest.lastIndex = m.index;
    for (let t = rest.exec(main); t; t = rest.exec(main)) {
      depth += t[1] ? -1 : 1;
      if (depth) continue;
      sections.push({ id: m[1] as string, at: m.index, end: rest.lastIndex, text: main.slice(m.index, rest.lastIndex) });
      break;
    }
  }
  const navs = [...main.matchAll(/(<nav\b[^>]*\bclass="[^"]*\bview-tabs\b[^"]*"[^>]*>)([\s\S]*?)<\/nav>/g)];
  if (navs.length > 1 || (main.match(/\bdata-view="/g) ?? []).length !== (navs[0]?.[2]?.match(/\bdata-view="/g) ?? []).length) return null;
  const n = navs[0];
  if (!n) return { nav: null, sections };
  const from = n.index + (n[1] as string).length;
  const tabs = [...(n[2] as string).matchAll(/<button\b[^>]*\bdata-view="([^"]+)"[^>]*>[\s\S]*?<\/button>/g)].map((b) => ({ id: b[1] as string, at: from + b.index, end: from + b.index + b[0].length, text: b[0] }));
  return { nav: { at: n.index, end: n.index + n[0].length, open: n[1] as string, tabs }, sections };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", nbsp: " " };
const wordsIn = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, e: string) => ENTITIES[e] ?? "").replace(/\s+/g, " ").trim();
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

interface Declared { added?: string[]; was?: Record<string, Record<string, string>> }
/** What Fields wrote beside the fields of each table (docs/design/builder-fields.md): which were added, and the old words of a choice. */
export function declaredIn(html: string): Record<string, Declared> {
  try { return JSON.parse(/<script\b[^>]*\sdata-mini-tables(?=[\s=>])[^>]*>([\s\S]*?)<\/script/i.exec(html)?.[1] ?? "{}") as Record<string, Declared>; } catch { return {}; }
}

/** A list's words as the choice has them now: one that was typed over since is the new one, and one that is gone is gone. */
function wordsNow(s: Shows, t: ScreenTable, was: Record<string, string> = {}): Shows {
  const f = t.fields.find((x) => x.id === s.by);
  if (!s.only || f?.type !== "choice") return s;
  return { ...s, only: s.only.map((w) => (typeof w === "string" && Object.hasOwn(was, w) ? (was[w] as string) : w)).filter((w) => f.options?.some((o) => o.word === w)) };
}

/** An app's screens in the order of their tabs, and the lists it keeps. Null when they cannot be changed by hand safely. */
export function readScreens(html: string): AppScreens | null {
  const views = DRAWS.every((d) => html.includes(d)) ? viewsIn(html) : null;
  const page = views && markupIn(html), fields = page && readFields(html);
  if (!views || !page || !fields?.byHand) return null;
  // The list the app is about comes first: a new screen shows that one.
  const main = /\nconst MAIN = "(\w+)";/.exec(html)?.[1];
  const tables: ScreenTable[] = fields.tables.map((t) => ({ name: t.name, one: t.one, many: t.many, fields: t.rows })).sort((a, b) => Number(b.name === main) - Number(a.name === main));
  const ids = page.nav ? page.nav.tabs.map((t) => t.id) : views.entries.map((e) => e.key);
  const same = (l: readonly string[]) => l.length === ids.length && new Set(l).size === l.length && l.every((x) => ids.includes(x));
  if (!ids.length || !same(views.entries.map((e) => e.key)) || !same(page.sections.map((s) => s.id)) || (!page.nav && ids.length > 1)) return null;
  const screens: Screen[] = [], said = declaredIn(html);
  for (const id of ids) {
    const got = showsOf(views.entries.find((e) => e.key === id) as Entry), table = tables.find((t) => t.name === got?.shows.table);
    if (!got || !table) return null;
    const label = wordsIn((page.nav?.tabs.find((t) => t.id === id)?.text ?? "").replace(/^<button\b[^>]*>/, ""));
    screens.push({ id, name: label || capital(table.many), shows: wordsNow(got.shows, table, said[table.name]?.was?.[got.shows.by ?? ""]), ...(got.own ? { own: true } : {}) });
  }
  return { screens, tables };
}

// ---- in words ----------------------------------------------------------------------------------------------

const list = (all: readonly string[], or = "or") => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} ${or} ${all[all.length - 1]}`);
/** What a screen shows, for the panel, the map and the chat: "tasks whose Status is Open or Waiting". */
export function showsWords(s: Shows, tables: readonly ScreenTable[]): string {
  const t = tables.find((x) => x.name === s.table), many = t?.many ?? "records";
  const label = (f?: string) => t?.fields.find((x) => x.id === f)?.label.trim() || kindLabel("date");
  if (s.kind === "board") return `${many} by ${label(s.by)}; drag one to move it`;
  if (s.kind === "month") return `${many} on a calendar by ${label(s.date)}`;
  if (s.kind === "soon") return `${many} by ${label(s.date)}, for the next ${s.days ?? 30} days`;
  if (s.kind === "summary") return `${s.sum ? `${label(s.sum)} of ${many} added up` : `how many ${many} there are`}, by ${s.date ? `month of ${label(s.date)}` : label(s.by)}`;
  if (s.only?.length) return `${many} whose ${label(s.by)} is ${list(s.only.map((w) => (w === true ? "yes" : w === false ? "no" : w)))}`;
  if (s.days) return `${many} with ${label(s.date)} in the next ${s.days} days`;
  return `all ${many}`;
}

/** What the screens that were made by hand show, by their name in the page: no plan says it. */
export function madeAbout(html: string): Map<string, string> {
  if (!html.includes("madeView({")) return new Map();
  const got = readScreens(html);
  return new Map((got?.screens ?? []).filter((s) => !s.own).map((s) => [s.id, capital(showsWords(s.shows, got?.tables ?? []))]));
}
