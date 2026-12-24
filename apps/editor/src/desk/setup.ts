// How the workspace's projects are set up, side by side (Labs: `labs.projectdesk`; docs/design/projects.md, "In the Editor"): what a cell of
// the grid says, and for settings written as JSON what differs, by key, in plain words. Pure; ./setupFiles does the reading.
import { diffLines, splitLines } from "../diff";
import { basename } from "../paths";
import { setupRank } from "./setupNames";
import { twinName } from "./twins";

// ---------------------------------------------------------------- JSON as a tsconfig has it

/** The value of a JSON text, comments and a comma after the last item allowed. Undefined when it is not one. */
export function readSettings(text: string): { value: unknown } | undefined {
  let out = "", i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  /** Where a comma stands in `out` that may turn out to be one too many. */
  let comma = -1;
  while (i < text.length) {
    const c = text[i] ?? "", from = i;
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"' && text[i] !== "\n"; i++) if (text[i] === "\\") i++;
      out += text.slice(from, ++i);
      comma = -1;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) return undefined;
      i = end + 2;
      out += " ";
    } else {
      if ((c === "}" || c === "]") && comma >= 0) out = `${out.slice(0, comma)} ${out.slice(comma + 1)}`;
      if (c === ",") comma = /[[{,]\s*$/.test(out.slice(-200)) ? -1 : out.length; else if (!/\s/.test(c)) comma = -1;
      out += c;
      i++;
    }
  }
  try { return { value: JSON.parse(out) as unknown }; } catch { return undefined; }
}

/** Files whose settings are compared by key when they read as JSON. */
export const holdsSettings = (rel: string): boolean => /\.(?:json|jsonc|json5)$/.test(rel) || /^\.(?:eslintrc|prettierrc)$/.test(basename(rel));

// ---------------------------------------------------------------- what differs, by key

/** One difference: both values, a few words in their place, or what only one of the two has. */
export type SettingLine =
  | { kind: "both"; key: string; ours: string; theirs: string }
  | { kind: "note"; key: string; note: string }
  | { kind: "only"; side: "ours" | "theirs"; what: string; count: number };
export interface SettingDiff { lines: SettingLine[]; /** Settings that differ. */ count: number }

const VALUE_MAX = 48, NAMED = 3, DEEP = 60;
type Group = Record<string, unknown>;
const isGroup = (v: unknown): v is Group => typeof v === "object" && v !== null && !Array.isArray(v);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Alike whatever the order of the keys. The order in a list counts: it does for the tools that read it. */
function alike(a: unknown, b: unknown, deep = 0): boolean {
  if (a === b) return true;
  if (deep > DEEP) throw new RangeError("too deep");
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => alike(v, b[i], deep + 1));
  if (!isGroup(a) || !isGroup(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && alike(a[k], b[k], deep + 1));
}

const shape = (v: unknown): string => (Array.isArray(v) ? plural(v.length, "item") : plural(Object.keys(v as Group).length, "setting"));
/** A value for the eye. `quoted`: a text that would read like something else. */
function show(v: unknown, quoted = false): string {
  if (typeof v === "string") return quoted || !v.trim() ? JSON.stringify(v) : v.replace(/\s+/g, " ");
  const text = JSON.stringify(v);
  return typeof v === "object" && v !== null && text.length > VALUE_MAX ? shape(v) : text.replace(/","/g, '", "');
}
/** Both values, short, and never cut before the place where they part. */
function pair(a: unknown, b: unknown): [string, string] {
  const quoted = typeof a !== typeof b && String(a) === String(b), x = show(a, quoted), y = show(b, quoted);
  let same = 0;
  while (same < x.length && same < y.length && x[same] === y[same]) same++;
  const from = same > VALUE_MAX - 12 ? same - 12 : 0;
  const cut = (s: string) => `${from ? "…" : ""}${s.length - from > VALUE_MAX ? `${s.slice(from, from + VALUE_MAX - 1)}…` : s.slice(from)}`;
  return [cut(x), cut(y)];
}

const NOUNS: Record<string, readonly [one: string, many: string]> = {
  scripts: ["script", "scripts"], dependencies: ["dependency", "dependencies"], devDependencies: ["dev dependency", "dev dependencies"], peerDependencies: ["peer dependency", "peer dependencies"],
  compilerOptions: ["compiler option", "compiler options"], tasks: ["task", "tasks"], rules: ["rule", "rules"],
};
/** What only one of the two has in one group: named with its value when it is one, counted when there are several. */
function onlyLine(side: "ours" | "theirs", at: readonly string[], had: readonly [string, unknown][]): SettingLine {
  const [first] = had;
  // A whole group that the other lacks is told by what is in it.
  if (had.length === 1 && first && at.length < DEEP && isGroup(first[1]) && Object.keys(first[1]).length) return onlyLine(side, [...at, first[0]], Object.entries(first[1]));
  return { kind: "only", side, what: onlyWords(at, had), count: had.length };
}
function onlyWords(at: readonly string[], had: readonly [string, unknown][]): string {
  const [first] = had;
  if (had.length === 1 && first) return `${[...at, first[0]].join(".")}: ${pair(first[1], "")[0]}`;
  const noun = at.length === 1 ? NOUNS[at[0] ?? ""] : undefined, names = had.slice(0, NAMED).map(([k]) => k), more = had.length - names.length;
  const list = more ? `${names.join(", ")} and ${more} more` : names.join(", ").replace(/, ([^,]*)$/, " and $1");
  return `${plural(had.length, ...(noun ?? (["setting", "settings"] as const)))}${at.length && !noun ? ` in ${at.join(".")}` : ""}: ${list}`;
}

/** Said last for a package.json: every project has its own. */
const OWN = new Set(["name", "version", "description", "author", "repository", "homepage", "bugs"]);

/** What differs between two values, or null when nothing does. Throws on one nested past all sense. */
export function settingDiff(ours: unknown, theirs: unknown, rel = ""): SettingDiff | null {
  const both: SettingLine[] = [], own: SettingLine[] = [], only = { ours: [] as SettingLine[], theirs: [] as SettingLine[] };
  const walk = (a: unknown, b: unknown, at: readonly string[]) => {
    if (alike(a, b)) return;
    if (at.length > DEEP) throw new RangeError("too deep");
    if (isGroup(a) && isGroup(b)) {
      const had = (x: Group, y: Group) => Object.keys(x).filter((k) => !Object.hasOwn(y, k)).map((k): [string, unknown] => [k, x[k]]), mine = had(a, b), other = had(b, a);
      for (const k of Object.keys(a)) if (Object.hasOwn(b, k)) walk(a[k], b[k], [...at, k]);
      if (mine.length) only.ours.push(onlyLine("ours", at, mine));
      if (other.length) only.theirs.push(onlyLine("theirs", at, other));
      return;
    }
    const key = at.join(".") || "Everything", list = basename(rel) === "package.json" && at.length > 0 && OWN.has(at[0] ?? "") ? own : both;
    if (Array.isArray(a) && Array.isArray(b)) {
      const word = (v: unknown) => JSON.stringify(v), sorted = (v: unknown[]) => v.map(word).sort().join("\n");
      if (a.length === b.length && sorted(a) === sorted(b)) { list.push({ kind: "note", key, note: `the same ${plural(a.length, "item")} in another order` }); return; }
      if (a.length === b.length && Math.max(word(a).length, word(b).length) > VALUE_MAX) { list.push({ kind: "note", key, note: `${a.filter((v, i) => !alike(v, b[i])).length} of ${plural(a.length, "item")} not the same` }); return; }
    }
    const [x, y] = pair(a, b);
    list.push({ kind: "both", key, ours: x, theirs: y });
  };
  walk(ours, theirs, []);
  const lines = [...both, ...only.ours, ...only.theirs, ...own];
  return lines.length ? { lines, count: lines.reduce((n, l) => n + (l.kind === "only" ? l.count : 1), 0) } : null;
}

/** Lines drawn below a row for each project. */
export const LINES_MAX = 8;
/** The first few, and what the rest come to. */
export function fewLines(d: SettingDiff): { lines: SettingLine[]; more: string } {
  const lines = d.lines.length > LINES_MAX ? d.lines.slice(0, LINES_MAX - 1) : d.lines;
  const left = d.count - lines.reduce((n, l) => n + (l.kind === "only" ? l.count : 1), 0);
  return { lines, more: left > 0 ? `and ${plural(left, "more difference")}` : "" };
}
/** A line as one sentence. */
export const lineWords = (l: SettingLine, ours: string, theirs: string): string =>
  l.kind === "both" ? `${l.key}: ${l.ours} · ${l.theirs}` : l.kind === "note" ? `${l.key}: ${l.note}` : `Only in ${l.side === "ours" ? ours : theirs}: ${l.what}`;

// ---------------------------------------------------------------- two texts

export type Compared =
  | { kind: "same" }
  /** The same settings; only their order, the spacing or the comments are others. */
  | { kind: "written" }
  | { kind: "differs"; settings?: SettingDiff; /** Lines only this one has, and only the other. */ added: number; removed: number };

export function compareTexts(rel: string, ours: string, theirs: string): Compared {
  if (ours === theirs || splitLines(ours).join("\n") === splitLines(theirs).join("\n")) return { kind: "same" };
  let settings: SettingDiff | null | undefined;
  if (holdsSettings(rel)) {
    const a = readSettings(ours), b = readSettings(theirs);
    try { if (a && b) settings = settingDiff(a.value, b.value, rel); } catch { /* nested past all sense: by its lines */ }
    if (settings === null) return { kind: "written" };
  }
  let added = 0, removed = 0;
  if (!settings) for (const r of diffLines(theirs, ours)) { if (r.kind === "add") added++; else if (r.kind === "del") removed++; }
  return { kind: "differs", ...(settings ? { settings } : {}), added, removed };
}

// ---------------------------------------------------------------- the grid

/** Why a file that is there is not compared. */
export type Skipped = "large" | "many" | "text" | "unread";
export type Cell =
  | Compared
  | { kind: "missing" }
  /** Of the projects side by side only this one has it. */
  | { kind: "only" }
  /** It is here, and there is nothing in the project compared with to hold against it; or this is that project. */
  | { kind: "has" }
  | { kind: "reading" }
  | { kind: "skipped"; why: Skipped }
  /** The project's folder could not be listed. */
  | { kind: "unknown" };

/** A project's files as they were listed: null while it is being asked, "unread" when it can't be. */
export type Listed = ReadonlyMap<string, unknown> | "unread" | null;
/** One row a setup file that any of them has, in the order of the list. */
export function setupRows(listed: readonly Listed[]): string[] {
  const all = new Set<string>();
  for (const l of listed) if (l && l !== "unread") for (const rel of l.keys()) all.add(rel);
  return [...all].sort((a, b) => setupRank(a) - setupRank(b) || a.length - b.length || (a < b ? -1 : 1));
}
export const hasIt = (l: Listed | undefined, rel: string): boolean => !!l && l !== "unread" && l.has(rel);

/** What each project's cell of a row says. `base`: the one compared with. `compare` is asked only for two files that are both there. */
export function setupCells(rel: string, listed: readonly Listed[], base: number, compare: (column: number) => Compared | { kind: "reading" } | { kind: "skipped"; why: Skipped }): Cell[] {
  const holders = listed.filter((l) => hasIt(l, rel)).length, sure = listed.every((l) => l !== null && l !== "unread");
  return listed.map((l, i): Cell => {
    if (l === null) return { kind: "reading" };
    if (l === "unread") return { kind: "unknown" };
    if (!l.has(rel)) return { kind: "missing" };
    if (holders === 1 && sure) return { kind: "only" };
    return i === base || !hasIt(listed[base], rel) ? { kind: "has" } : compare(i);
  });
}

export const CELL_WORDS: Record<Cell["kind"], string> = {
  same: "Same", written: "Same, written differently", differs: "Differs", missing: "Missing", only: "Only here", has: "Has it", reading: "Reading…", skipped: "Not compared", unknown: "Not read",
};
export const SKIPPED_WORDS: Record<Skipped, string> = {
  large: "It is too large to compare here", many: "There are too many files to compare at once", text: "It can't be shown as text", unread: "It could not be read",
};
/** The few signs after "Differs": how many settings, or the lines the way the Diff view counts them. */
export const countWords = (c: Compared & { kind: "differs" }): string => (c.settings ? plural(c.settings.count, "setting") : `+${c.added} −${c.removed}`);

/** Where a missing file would be copied from: the project compared with when it has it, else the first that does. -1 for nowhere. */
export function copySource(rel: string, listed: readonly Listed[], to: number, base: number): number {
  if (to !== base && hasIt(listed[base], rel)) return base;
  return listed.findIndex((l, i) => i !== to && hasIt(l, rel));
}
/** Never among several at once: its name and version are the project's own. */
export const OWN_FILE = "package.json";
/** What `to` lacks of what `from` has, to copy in one go. */
export function lackedFrom(listed: readonly Listed[], rows: readonly string[], to: number, from: number): string[] {
  const mine = listed[to];
  return to === from || !mine || mine === "unread" ? [] : rows.filter((rel) => rel !== OWN_FILE && !mine.has(rel) && hasIt(listed[from], rel));
}

/** "Copy the 5 files Trip lacks". */
export const lacksWords = (n: number, who: string): string => (n === 1 ? `Copy the file ${who} lacks` : `Copy the ${n} files ${who} lacks`);
export const whoWords = (p: { name: string }, here: boolean): string => p.name || (here ? "this project" : twinName(p));

/** What became of a copy, whole: what went over, what was there after all, and what went wrong. */
export interface Copied { done: string[]; there: string[]; failed: { rel: string; why: string }[] }
export function copiedWords(c: Copied, to: string): string {
  const files = (list: readonly string[]) => (list.length === 1 ? basename(list[0] ?? "") : `${list.length} files`), say: string[] = [];
  if (c.done.length) say.push(`Copied ${files(c.done)} to ${to}.`);
  if (c.there.length) say.push(`${c.there.length === 1 ? `${files(c.there)} was` : `${files(c.there)} were`} already there and stayed as ${c.there.length === 1 ? "it was" : "they were"}.`);
  if (c.failed.length) say.push(`Could not copy ${files(c.failed.map((f) => f.rel))} to ${to}. ${c.failed[0]?.why ?? ""}`.trim());
  return say.join(" ");
}
