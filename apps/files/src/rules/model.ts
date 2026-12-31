// Folder rules (Labs, `labsRules`): what a rule is, whether a file fits it, and what would be done with the file. Pure: the engine that acts
// (engine.ts, in the worker), the preview and the page all ask here, so what a person is shown is what happens.
import { contentHash, formatBytes, TRASH_DIR } from "../core";
import { isMarkId, nameOf as markName, type MarkId, type Names } from "../flags/model";
import { isKeptDir } from "../keepfolder/keep";
import { GROUPS, groupOf, type Group } from "../look/item";
import { splitEnding } from "../pick/names";
import { joinPath, parentPath, pathSafety, requireLeafName } from "../policy";
import { fold, inUse, kindOf, monthOf } from "../tidy/plan";

export const RULES_LAB = "labsRules";
export const RULES_KEY = "files:rules", STATE_KEY = "files:rules:state", LOCK_KEY = "files:rules:lock", RUN_PREFIX = "files:rules:run:", SEEN_PREFIX = "files:rules:seen:";
export const seenKey = (folder: string): string => SEEN_PREFIX + contentHash(folder);
export const MAX_RULES = 60, MAX_WORDS = 8;
/** So many failures one after the other, and the rule rests until the person turns it on again. */
export const MAX_FAILS = 3;
export const RUNS_KEPT = 60, RUNS_KEPT_MS = 30 * 86_400_000;

export interface When { /** Any of these kinds. */ kinds?: Group[]; /** Any of these words in the name. */ words?: string[]; /** Larger than this. */ mb?: number; /** Not changed for so many days. */ days?: number }
export type Into = "month" | "year" | "kind";
export type Then =
  | { do: "move" | "copy"; to: string; /** Into a folder of its own inside that one. */ into?: Into }
  | { do: "rename"; pattern: string }
  | { do: "mark"; mark: MarkId };
export interface Rule { id: string; folder: string; on: boolean; /** When it was last turned on or changed. */ at: number; when: When; act: Then }
export interface RuleState { fails: number; pausedAt?: number; why?: string; did?: number; last?: number }
export type States = Record<string, RuleState>;
export interface Seen {
  v: 1; folder: string; at: number;
  /** Names that were here before, or that no rule had anything to do with. */
  known: string[];
  /** Files that came in and are not settled yet. */
  wait: Record<string, Waiting>;
  /** What a rule took out of here: when the person puts the same file back, it stays. */
  went: [name: string, size: number, sec: number][];
}
export interface Waiting { size: number; sec: number; since: number; tries?: number; next?: number; /** Rules that are done with it. */ done?: string[] }
export type Did = "moved" | "copied" | "renamed" | "marked";
export interface Entry { rule: string; say: string; why: string; name: string; from: string; did?: Did; to?: string; error?: string; size?: number; mtime?: number; mark?: MarkId; markAt?: number; made?: string[]; undone?: true; /** Begun, and Mini closed before it could say how it went. */ begun?: true }
export interface Run { id: string; at: number; folder: string; /** The person pressed "Run on what is here". */ asked?: true; entries: Entry[] }

/** A kind in a sentence, and as the word a name can take. */
export const KIND_WORDS: Readonly<Record<Group, readonly [one: string, name: string]>> = {
  pictures: ["a picture", "Picture"], documents: ["a document", "Document"], tables: ["a spreadsheet", "Spreadsheet"], sound: ["a sound", "Sound"], video: ["a video", "Video"],
  code: ["a code file", "Code"], packed: ["a zip file", "Archive"], other: ["a file of another kind", "File"],
};
const isText = (v: unknown): v is string => typeof v === "string";
const num = (v: unknown, most: number): number | undefined => typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(v, most) : undefined;
const isGroup = (v: unknown): v is Group => isText(v) && Object.hasOwn(GROUPS, v);
const INTO: readonly unknown[] = ["month", "year", "kind"];

export function cleanWhen(raw: unknown): When {
  const w = (raw ?? {}) as Record<keyof When, unknown>, kinds = Array.isArray(w.kinds) ? [...new Set(w.kinds.filter(isGroup))] : [];
  const words = Array.isArray(w.words) ? [...new Set(w.words.filter(isText).map((x) => x.replace(/\s+/g, " ").trim().slice(0, 60)).filter(Boolean))].slice(0, MAX_WORDS) : [], mb = num(w.mb, 1_000_000), days = num(w.days, 3650);
  return { ...(kinds.length ? { kinds } : {}), ...(words.length ? { words } : {}), ...(mb ? { mb } : {}), ...(days ? { days: Math.ceil(days) } : {}) };
}
function cleanThen(raw: unknown): Then | undefined {
  const t = raw as Record<string, unknown> | null;
  if ((t?.do === "move" || t?.do === "copy") && isText(t.to)) return { do: t.do, to: t.to, ...(INTO.includes(t.into) ? { into: t.into as Into } : {}) };
  if (t?.do === "rename" && isText(t.pattern)) return { do: "rename", pattern: t.pattern.slice(0, 120) };
  return t?.do === "mark" && isMarkId(t.mark) ? { do: "mark", mark: t.mark } : undefined;
}
/** The rules as stored, in their order. One this Files cannot read is left out here and stays where it is stored (`changed`). */
export function readRules(raw: unknown): Rule[] {
  const list = (raw as { rules?: unknown } | null)?.rules;
  return (Array.isArray(list) ? list : []).flatMap((r): Rule[] => {
    const act = cleanThen(r?.act);
    return isText(r?.id) && isText(r.folder) && act ? [{ id: r.id, folder: r.folder, on: r.on === true, at: typeof r.at === "number" ? r.at : 0, when: cleanWhen(r.when), act }] : [];
  });
}
/** What to store for these rules in place of `raw`: a rule that could not be read stays, at the end. */
export function storedRules(raw: unknown, rules: readonly Rule[]): { v: 1; rules: unknown[] } {
  const list = (raw as { rules?: unknown } | null)?.rules, known = new Set(readRules(raw).map((r) => r.id));
  return { v: 1, rules: [...rules, ...(Array.isArray(list) ? list : []).filter((r) => !known.has((r as { id?: string } | null)?.id ?? ""))] };
}
export const readStates = (raw: unknown): States => { const s = (raw as { rules?: unknown } | null)?.rules; return s && typeof s === "object" && !Array.isArray(s) ? s as States : {}; };
export const isPaused = (rule: Rule, states: States): boolean => (states[rule.id]?.pausedAt ?? 0) > rule.at;
export function readRun(raw: unknown): Run | undefined {
  const r = raw as Run | null;
  return r && isText(r.id) && isText(r.folder) && typeof r.at === "number" && Array.isArray(r.entries) ? r : undefined;
}
/** A folder moved: the same run with every place in it as it is now, or nothing when it was not about that folder. */
export function movedRun(run: Run, moved: (path: string) => string): Run | undefined {
  const next: Run = { ...run, folder: moved(run.folder), entries: run.entries.map((e) => ({ ...e, from: moved(e.from), ...(e.to ? { to: moved(e.to) } : {}), ...(e.made ? { made: e.made.map(moved) } : {}) })) };
  return JSON.stringify(next) === JSON.stringify(run) ? undefined : next;
}
export const inTrash = (path: string): boolean => path === TRASH_DIR || path.startsWith(`${TRASH_DIR}/`);

// ---- does it fit
export interface FileNow { name: string; size: number; mtime?: number | null }
const DAY = 86_400_000;
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** `later`: only its age is missing, so it will fit when it has stood long enough. */
export function fits(when: When, file: FileNow, now: number): { yes: boolean; later?: boolean; why: string } {
  const why: string[] = [], group = groupOf(file.name), stem = fold(splitEnding(file.name, "file")[0]);
  if (when.kinds) { if (!when.kinds.includes(group)) return { yes: false, why: "" }; why.push(KIND_WORDS[group][0]); }
  if (when.words) { const word = when.words.find((w) => stem.includes(fold(w)) || (w.startsWith(".") && fold(file.name).endsWith(fold(w)))); if (!word) return { yes: false, why: "" }; why.push(`“${word}” in its name`); }
  if (when.mb) { if (file.size <= when.mb * 1024 * 1024) return { yes: false, why: "" }; why.push(`larger than ${sizeWords(when.mb)}`); }
  if (when.days) { if (typeof file.mtime !== "number" || now - file.mtime < when.days * DAY) return { yes: false, later: typeof file.mtime === "number", why: "" }; why.push(`not changed for ${plural(when.days, "day")}`); }
  return { yes: true, why: why.join(", ") || "a new file" };
}
export const sizeWords = (mb: number): string => formatBytes(mb * 1024 * 1024).replace(/\.0 /, " ");

// ---- names
export const TOKENS = [{ token: "{name}", label: "Its name" }, { token: "{date}", label: "Date" }, { token: "{year}", label: "Year" }, { token: "{month}", label: "Month" }, { token: "{kind}", label: "Kind" }] as const;
const two = (n: number) => String(n).padStart(2, "0");
/** The new name by a pattern, ending kept; the same name when the file is named that way already, so a rule never names a file twice. */
export function newName(pattern: string, file: FileNow, now: number): string {
  const [stem, ending] = splitEnding(file.name, "file"), day = new Date(typeof file.mtime === "number" && file.mtime > 0 ? file.mtime : now);
  const year = String(day.getFullYear()), month = two(day.getMonth() + 1), said: Record<string, string> = { "{date}": `${year}-${month}-${two(day.getDate())}`, "{year}": year, "{month}": month, "{kind}": KIND_WORDS[groupOf(file.name)][1] };
  const parts = pattern.split(/(\{[a-z]+\})/), quote = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  const literal = parts.map((p) => said[p] ?? p);
  // "2026-12-26 Scan 2" fits "{date} {name}" already, and so does a name that got a number because the first was taken.
  if (new RegExp(`^${literal.map((p) => p === "{name}" ? ".+" : quote(p)).join("")}(?: \\d+)?$`, "u").test(stem) && literal.some((p) => p !== "{name}" && p)) return file.name;
  const next = literal.map((p) => p === "{name}" ? stem : p).join("").replace(/\s+/g, " ").trim();
  return next ? next + ending : file.name;
}
/** Where a file goes: the folder of the rule, or one inside it by its month, year or kind. Nothing when the file has no date or kind to go by. */
export function placeFor(act: Extract<Then, { to: string }>, file: FileNow): string | undefined {
  if (!act.into) return act.to;
  const month = monthOf(file.mtime), sub = act.into === "kind" ? kindOf(file.name) : act.into === "month" ? month : month.slice(0, 4);
  return sub ? joinPath(act.to, sub) : undefined;
}

// ---- what would happen
export interface Step { rule: Rule; why: string; to?: string; name?: string }
export interface Plan { steps: Step[]; /** A rule may still have something to do with it: when it is older, or when a rule that rests is on again. */ stay: boolean }
/** Every rule once for each file, in their order. A file that is moved has left the folder, so the rules after that have no say. */
export function planFor(rules: readonly Rule[], file: FileNow, folder: string, now: number, { states = {}, done = [] }: { states?: States; done?: readonly string[] } = {}): Plan {
  const steps: Step[] = [];
  let name = file.name, stay = false;
  for (const rule of rules) {
    if (done.includes(rule.id)) continue;
    const at = { ...file, name }, fit = fits(rule.when, at, now);
    if (!fit.yes) { stay ||= !!fit.later; continue; }
    // What comes after a rule that rests waits with it, so the order holds.
    if (isPaused(rule, states)) return { steps, stay: true };
    const { act } = rule;
    if (act.do === "rename") { const next = newName(act.pattern, at, now); if (next !== name) { steps.push({ rule, why: fit.why, name: next }); name = next; } continue; }
    if (act.do === "mark") { steps.push({ rule, why: fit.why }); continue; }
    const to = placeFor(act, at);
    if (to === undefined || fold(to) === fold(folder)) continue;
    steps.push({ rule, why: fit.why, to });
    if (act.do === "move") return { steps, stay: false };
  }
  return { steps, stay };
}

/** The files a rule may act on: loose files in the folder itself, not one another app is still writing. */
export const mayAct = (e: { name: string; kind: string; hidden?: boolean; blocked?: boolean }, folder: string): boolean => e.kind === "file" && !e.hidden && !e.blocked && !e.name.startsWith(".") && !e.name.includes("\\") && !inUse(e.name) && !pathSafety(joinPath(folder, e.name)).blocked;
/** A download keeps a second file beside the one it is filling. */
export const arriving = (name: string, beside: ReadonlySet<string>): boolean => [".crdownload", ".part", ".partial", ".download", ".tmp"].some((end) => beside.has(name + end));

// ---- a rule that can't be right
export function problemOf(rule: Pick<Rule, "folder" | "act">): string {
  const { act, folder } = rule;
  if (act.do === "rename") {
    if (!act.pattern.trim()) return "Write the new name.";
    if (act.pattern.trim() === "{name}") return "This keeps the name as it is.";
    try { requireLeafName(newName(act.pattern, { name: "Name.txt", size: 1, mtime: 1 }, 1)); } catch { return "A name can't have / or \\ in it, or begin with a dot."; }
    return newName(act.pattern, { name: "Name.txt", size: 1, mtime: 1 }, 1).startsWith(".") ? "A name that begins with a dot is hidden." : "";
  }
  if (act.do === "mark") return "";
  if (inTrash(act.to) || isKeptDir(act.to)) return "That folder is Files' own. Choose another one.";
  if (pathSafety(act.to).blocked) return "Files keeps that folder closed. Choose another one.";
  if (fold(act.to) === fold(folder) && !act.into) return "The files are in this folder already. Choose another one.";
  return "";
}

// ---- in words
export const placeWords = (path: string): string => path ? path.slice(path.lastIndexOf("/") + 1) : "Workspace";
const listed = (words: readonly string[], last: string): string => words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;
/** A pattern as a person reads it: "(date) (its name)". */
export const patternWords = (pattern: string): string => pattern.replace(/\{(name|date|year|month|kind)\}/g, (_, t: string) => t === "name" ? "(its name)" : `(${t})`);
const INTO_WORDS: Record<Into, string> = { month: "by month", year: "by year", kind: "by kind" };
export function whenWords(when: When): string {
  const what = when.kinds ? listed(when.kinds.map((k) => KIND_WORDS[k][0]), "or") : "a file";
  const more = [when.words && `has ${listed(when.words.map((w) => `“${w}”`), "or")} in its name`, when.mb && `is larger than ${sizeWords(when.mb)}`, when.days && `has not changed for ${plural(when.days, "day")}`].filter((x): x is string => !!x);
  return `${what}${more.length ? ` that ${listed(more, "and")}` : ""}`;
}
export function thenWords(act: Then, names: Names = {}, folder?: string): string {
  if (act.do === "rename") return `rename it to “${patternWords(act.pattern)}”`;
  if (act.do === "mark") return `mark it “${markName(act.mark, names)}”`;
  if (act.into && act.to === folder) return `${act.do} it into a folder here, ${INTO_WORDS[act.into]}`;
  return `${act.do} it to ${placeWords(act.to)}${act.into ? `, ${INTO_WORDS[act.into]}` : ""}`;
}
export const ruleWords = (rule: Pick<Rule, "when" | "act"> & { folder?: string }, names?: Names): string => `When ${whenWords(rule.when)} arrives, ${thenWords(rule.act, names, rule.folder)}`;
/** A place as seen from the folder the rule is for: "Pictures/2026-12 December", or the whole path when it is elsewhere. */
const under = (place: string, folder: string): string => !place ? "Workspace" : folder && place.startsWith(`${folder}/`) ? place.slice(folder.length + 1) : place;
export const didWords = (e: Entry): string => {
  const name = `“${e.name}”`, to = e.to ?? "", other = to && to.slice(to.lastIndexOf("/") + 1) !== e.name ? ` as “${to.slice(to.lastIndexOf("/") + 1)}”` : "";
  if (e.error) return `${name} stayed. ${e.error}`;
  if (e.begun) return `${name} was begun when Mini closed. Look whether it is where you want it.`;
  return e.did === "renamed" ? `Renamed ${name} to “${to.slice(to.lastIndexOf("/") + 1)}”` : e.did === "marked" ? `Marked ${name}` : `${e.did === "copied" ? "Copied" : "Moved"} ${name} to ${under(parentPath(to), parentPath(e.from))}${other}`;
};
export function runWords(run: Pick<Run, "entries">): string {
  const n = (did: Did) => run.entries.filter((e) => e.did === did).length, stayed = run.entries.filter((e) => e.error || e.begun).length;
  const parts = [[n("moved"), "moved"], [n("copied"), "copied"], [n("renamed"), "renamed"], [n("marked"), "marked"]].flatMap(([k, w]) => k ? [`${plural(k as number, "file")} ${w}`] : []);
  if (stayed) parts.push(`${plural(stayed, "file")} stayed`);
  return parts.join(", ") || "Nothing to do";
}

// ---- ready-made
export interface Ready { key: string; icon: string; title: string; sub: string; make: (folder: string) => Pick<Rule, "when" | "act"> }
export const READY: readonly Ready[] = [
  { key: "kind", icon: "layers", title: "Sort by kind", sub: "Pictures, documents, music and the rest each go in a folder", make: (folder) => ({ when: {}, act: { do: "move", to: folder, into: "kind" } }) },
  { key: "pictures", icon: "image", title: "Pictures by month", sub: "New pictures go in Pictures, a folder for each month", make: (folder) => ({ when: { kinds: ["pictures"] }, act: { do: "move", to: joinPath(folder, "Pictures"), into: "month" } }) },
  { key: "invoices", icon: "doc", title: "Invoices and receipts", sub: "By the words in their names", make: (folder) => ({ when: { words: ["invoice", "receipt"] }, act: { do: "move", to: joinPath(folder, "Invoices") } }) },
  { key: "large", icon: "download", title: "Very large files", sub: "Larger than 500 MB go in a folder of their own", make: (folder) => ({ when: { mb: 500 }, act: { do: "move", to: joinPath(folder, "Large files") } }) },
  { key: "old", icon: "clock", title: "Files left for a month", sub: "What nobody changed for 30 days goes in Older", make: (folder) => ({ when: { days: 30 }, act: { do: "move", to: joinPath(folder, "Older") } }) },
  { key: "date", icon: "edit", title: "The date first", sub: "Puts the day in front of each name", make: () => ({ when: {}, act: { do: "rename", pattern: "{date} {name}" } }) },
];
