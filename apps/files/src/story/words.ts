// About this file (Labs): what is known about a file as short sentences, newest first, and the one honest line under them. Pure.
import { fileIcon, TRASH_DIR } from "../core";
import { parentPath } from "../policy";
import { siteOf, type Origin } from "./origin";

export type Go =
  | { kind: "page"; url: string } | { kind: "note"; id: string; line?: string } | { kind: "task"; id: string }
  | { kind: "file"; path: string; words?: string } | { kind: "versions" } | { kind: "shared"; id: string };
/** `strong` parts are the names in the sentence. */
export type Part = string | { strong: string };
export interface Line { key: string; icon: string; parts: Part[]; sub?: string; go?: Go; /** What pressing it does, for its tooltip. */ act?: string }

/** Something that points to the file. */
export type Use =
  | { kind: "note"; id: string; title: string; words: string; line?: string; /** Several files have this name, and it does not say which. */ unsure?: number }
  | { kind: "file"; path: string; words: string; find?: string; unsure?: number }
  | { kind: "task"; id: string; title: string; column: string; done: boolean; /** Its link has the name the file had before. */ old?: string };
export interface Shared { id: string; team: string; at: number; by?: string }
export interface Known {
  path: string; now: number; size?: number; mtime?: number;
  origin: Origin | null;
  uses: readonly Use[];
  versions: readonly number[];
  shared: readonly Shared[];
  copies: readonly string[];
  /** Files that were made from this one. */
  made: readonly { path: string; at: number }[];
  /** Whether a file is there now. */
  there: (path: string) => boolean;
}

export const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const strong = (text: string): Part => ({ strong: `“${text}”` });
const DAY = 86_400_000;
const midnight = (at: number) => { const d = new Date(at); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const format = (at: number, how: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", how).format(at);
/** "today", "Tuesday", "12 December", "12 December 2025". `on` puts the small word before it where it needs one. */
export function dayWords(at: number, now: number, on = "on "): string {
  const days = Math.round((midnight(now) - midnight(at)) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${on}${format(at, { weekday: "long" })}`;
  return `${on}${format(at, { day: "numeric", month: "long", ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) })}`;
}
export const placeWords = (path: string) => (path ? `“${path}”` : "the workspace folder");
export const listed = (items: readonly string[]): string => (items.length < 2 ? items[0] ?? "" : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const some = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const APPS: Record<string, string> = { "dev.mini.notes": "Notes", "dev.mini.browser": "the Browser", "dev.mini.reader": "the Reader", "dev.mini.recipes": "Recipes", "dev.mini.remote": "your phone", "dev.mini.tables": "Tables", "dev.mini.creative": "Creative", "dev.mini.canvas": "Canvas" };
const HOW: Record<NonNullable<Origin["how"]>, (of: Part[]) => Part[]> = {
  copy: (of) => ["Copied from ", ...of], keep: (of) => ["Made from ", ...of], ready: (of) => ["A copy of ", ...of, " made ready to send"], edit: (of) => ["An edited copy of ", ...of],
  pages: (of) => ["Made from the pages of ", ...of], photos: (of) => ["Made from ", ...of], unpack: (of) => ["Unpacked from ", ...of], pack: (of) => ["A zip of ", ...of],
};
const ICON: Record<NonNullable<Origin["how"]>, string> = { copy: "copy", keep: "doc", ready: "image", edit: "image", pages: "layers", photos: "doc", unpack: "box", pack: "box" };
/** The disk's time and ours may be a moment apart. */
const SAME = 2 * 60_000;

const inTrash = (path: string) => path.startsWith(`${TRASH_DIR}/`);
function originLine({ origin, now, size, mtime, there }: Known): Line | undefined {
  if (!origin?.at) return undefined;
  const when = dayWords(origin.at, now), changed = origin.size !== undefined && size !== undefined && origin.size !== size;
  const still = mtime !== undefined && !changed && Math.abs(mtime - origin.at) < SAME ? "Not changed since" : changed ? "It has changed since" : "";
  const sub = (...words: string[]) => { const said = words.filter(Boolean).join(" · "); return said ? { sub: said } : {}; };
  if (origin.url) {
    const site = siteOf(origin.url);
    return { key: "origin", icon: "globe", parts: ["Saved from ", origin.title && origin.title.toLowerCase() !== site ? strong(origin.title) : { strong: site }, ` ${when}`], ...sub(origin.title ? site : "", still), go: { kind: "page", url: origin.url }, act: "Open the page" };
  }
  const [first] = origin.of ?? [];
  if (origin.how && origin.of && first) {
    const names = origin.of.slice(0, origin.more || origin.of.length > 3 ? 2 : 3), more = origin.of.length - names.length + (origin.more ?? 0);
    const parts = names.flatMap((path, i): Part[] => [...(i ? [i === names.length - 1 && !more ? " and " : ", "] : []), strong(leaf(path))]);
    const gone = origin.of.length === 1 && !there(first) ? inTrash(first) ? "That file is in Trash" : "That file is no longer there" : "";
    return { key: "origin", icon: ICON[origin.how], parts: [...HOW[origin.how]([...parts, ...(more ? [` and ${more} more`] : [])]), ` ${when}`], ...sub(gone, still), ...(there(first) ? { go: { kind: "file" as const, path: first }, act: `Show ${leaf(first)}` } : {}) };
  }
  if (origin.by === "agent") return { key: "origin", icon: "agent", parts: [`Written by the Agent ${when}`], ...sub(still) };
  if (origin.by === "computer") return { key: "origin", icon: "upload", parts: [`Added from this computer ${when}`], ...sub(still) };
  const app = origin.by && APPS[origin.by];
  return app ? { key: "origin", icon: "upload", parts: [origin.by === "dev.mini.remote" ? `Sent here from your phone ${when}` : `Put here by ${app} ${when}`], ...sub(still) } : undefined;
}

function useLine(use: Use, here: string): Line {
  const unsure = "unsure" in use && use.unsure ? `${use.unsure} files have this name, so it may mean another` : "";
  if (use.kind === "task") {
    return { key: `task:${use.id}`, icon: "kanban", parts: ["On the task ", strong(use.title)], sub: use.old ? `Its link still has the old name, ${use.old}` : use.done ? "Done" : use.column, go: { kind: "task", id: use.id }, act: "Open the task" };
  }
  const go: Go = use.kind === "note" ? { kind: "note", id: use.id, ...(use.line ? { line: use.line } : {}) } : { kind: "file", path: use.path, ...(use.find ? { words: use.find } : {}) };
  return {
    key: use.kind === "note" ? `note:${use.id}` : `file:${use.path}`, icon: use.kind === "note" ? "note" : fileIcon({ kind: "file", name: use.path }),
    parts: use.kind === "note" ? ["In the note ", strong(use.title)] : ["In ", strong(leaf(use.path)), ...(parentPath(use.path) !== here ? [` in ${leaf(parentPath(use.path)) || "the workspace folder"}`] : [])],
    ...(unsure || use.words ? { sub: unsure || use.words } : {}), go, act: use.kind === "note" ? "Open the note" : `Show ${leaf(use.path)}`,
  };
}

const USES_SHOWN = 12;
/** What uses it first, for that is true today; then what happened to it, newest first; where it came from is mostly the last. */
export function linesOf(known: Known): Line[] {
  const { origin, now, mtime, versions, shared, copies, made, path } = known, dated: { at: number; line: Line }[] = [];
  const lines = known.uses.slice(0, USES_SHOWN).map((use) => useLine(use, parentPath(path))), more = known.uses.length - lines.length;
  if (more > 0) lines.push({ key: "more", icon: "more", parts: [`And ${more} more`] });
  if (copies.length) {
    const [only] = copies, where = (copy: string) => (parentPath(copy) ? leaf(parentPath(copy)) : "the workspace folder");
    const beside = only && copies.length === 1 && parentPath(only) === parentPath(path), at = [...new Set(copies.map(where))];
    lines.push({ key: "copies", icon: "copy", parts: copies.length === 1 && only ? ["One of 2 copies that are the same. The other is ", ...(beside ? [strong(leaf(only)), " beside it"] : ["in ", { strong: where(only) }])]
      : [`One of ${copies.length + 1} copies that are the same. The others are in ${listed(at.length > 3 ? [...at.slice(0, 3), "other folders"] : at)}`], ...(only ? { go: { kind: "file" as const, path: only }, act: `Show ${only}` } : {}) });
  }
  for (const one of shared) dated.push({ at: one.at, line: { key: `shared:${one.id}`, icon: "users", parts: one.by ? ["Saved from the files ", { strong: one.by }, ` shared with ${one.team}`] : ["Shared with ", { strong: one.team }, ` ${dayWords(one.at, now)}`], go: { kind: "shared", id: one.id }, act: "Open Shared files" } });
  for (const one of made.slice(0, 3)) dated.push({ at: one.at, line: { key: `made:${one.path}`, icon: fileIcon({ kind: "file", name: one.path }), parts: [strong(leaf(one.path)), ` was made from it ${dayWords(one.at, now)}`], go: { kind: "file", path: one.path }, act: `Show ${leaf(one.path)}` } });
  const from = originLine(known), last = versions[0];
  if (from && origin?.at) dated.push({ at: origin.at, line: from });
  // A file nobody touched since it came says so in the line about that.
  if (mtime && (!origin?.at || !from || Math.abs(mtime - origin.at) >= SAME || last)) {
    dated.push({ at: Math.max(mtime, 1), line: { key: "changed", icon: "clock", parts: [`Last changed ${dayWords(mtime, now)}`], ...(last ? { sub: versions.length === 1 ? `1 earlier version is kept, from ${dayWords(last, now, "")}` : `${some(versions.length, "earlier version")} are kept, the last from ${dayWords(last, now, "")}`, go: { kind: "versions" as const }, act: "Compare with an earlier version" } : {}) } });
  }
  for (const [i, was] of (origin?.was ?? []).slice(-2).entries()) {
    const other = leaf(was.path) !== leaf(path);
    dated.push({ at: was.until, line: { key: `was:${i}`, icon: other ? "edit" : "folder", parts: other ? ["It was called ", strong(leaf(was.path)), ` until ${dayWords(was.until, now, "")}`] : [`It was in ${placeWords(parentPath(was.path))} until ${dayWords(was.until, now, "")}`] } });
  }
  return [...lines, ...dated.sort((a, b) => b.at - a.at).map((d) => d.line)];
}

/** What was looked through, and what could not be. */
export interface Looked { files: number; /** Text files there were no more room or time for. */ left: number; notes: "yes" | "no" | "none"; tasks: "yes" | "no" | "none"; disk: boolean }
export interface Verdict { said: string; sub: string; used: boolean }
export function verdictOf(uses: readonly Use[], looked: Looked): Verdict {
  const sure = uses.filter((use) => !("unsure" in use && use.unsure)), count = (kind: Use["kind"]) => sure.filter((use) => use.kind === kind).length, maybe = uses.length - sure.length;
  const what = [count("note") && some(count("note"), "note"), count("task") && some(count("task"), "task"), count("file") && some(count("file"), "file")].filter((words): words is string => !!words);
  const places = [looked.notes === "yes" && "your notes", looked.tasks === "yes" && "your tasks", looked.disk && looked.files > 0 && some(looked.files, "text file")].filter((words): words is string => !!words);
  const not = [looked.notes === "no" && "your notes", looked.tasks === "no" && "your tasks", !looked.disk && "the files here", looked.disk && looked.left > 0 && `${looked.left.toLocaleString("en-US")} more text files`].filter((words): words is string => !!words);
  return {
    used: uses.length > 0,
    said: what.length ? `${listed(what)} ${sure.length === 1 ? "points" : "point"} to it` : maybe ? `${maybe === 1 ? "One place names" : `${maybe} places name`} a file called this` : not.length ? "Nothing found that uses it" : "Nothing Mini knows of uses it",
    sub: [places.length ? `Looked in ${listed(places)}.` : "", not.length ? `Could not look in ${listed(not)}.` : ""].filter(Boolean).join(" "),
  };
}

// ---- the line after a file was renamed, moved or put in Trash

/** A text or task whose link no longer leads there. `can`: Files is able to put the new place in. */
export type Broken =
  | { kind: "note"; id: string; title: string; count: number; can: boolean; line?: string; /** The words it was found by, to read it again. */ word: string }
  | { kind: "file"; path: string; count: number; can: boolean }
  | { kind: "task"; id: string; title: string; count: number; can: false };
export const nameOfBroken = (b: Broken) => (b.kind === "file" ? leaf(b.path) : b.title);
/** "“Lisbon plan” links to plan.pdf", for what was renamed or moved, or is in Trash. */
export function brokenWords(broken: readonly Broken[], moved: readonly { from: string; to: string | null }[]): string {
  const [first, second] = broken, [one] = moved;
  if (!first || !one) return "";
  const who = broken.length === 1 ? `${first.kind === "task" ? "The task " : ""}“${nameOfBroken(first)}” links` : broken.length === 2 && second ? `“${nameOfBroken(first)}” and “${nameOfBroken(second)}” link` : `“${nameOfBroken(first)}” and ${broken.length - 1} more link`;
  const it = moved.length > 1 ? "files you just moved" : `“${leaf(one.to ?? one.from)}”`;
  if (moved.every((m) => m.to === null)) return `${who} to ${moved.length > 1 ? "files that are" : `${it}, which is`} in Trash now.`;
  return `${who} to ${it} by ${moved.length > 1 ? "their" : "its"} old ${moved.length > 1 || leaf(one.from) === leaf(one.to ?? "") ? "place" : "name"}.`;
}
export const mendLabel = (links: number) => (links === 1 ? "Update the link" : `Update ${links.toLocaleString("en-US")} links`);
/** What came of it. `left`: those whose link is as it was, with the reason. */
export function mendedWords(done: readonly Broken[], left: readonly { what: Broken; why: string }[], tasks: readonly Broken[] = []): string {
  const links = done.reduce((n, b) => n + b.count, 0), [first] = done, [miss] = left;
  const did = !first ? "" : done.length === 1 ? `Updated ${links === 1 ? "the link" : `${links} links`} in “${nameOfBroken(first)}”.` : `Updated ${some(links, "link")} in ${some(done.length, "place")}.`;
  const not = !miss ? "" : left.length === 1 ? `“${nameOfBroken(miss.what)}” is as it was. ${miss.why}` : `${left.length} are as they were. ${miss.why}`;
  const [task] = tasks, on = !task ? "" : tasks.length === 1 ? `The task “${nameOfBroken(task)}” still has the old one.` : `${tasks.length} tasks still have the old one.`;
  return [did, not, on].filter(Boolean).join(" ");
}
