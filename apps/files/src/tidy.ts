// Tidy a folder, for the actions (files.tidy.*, files.large.v1): what would go where, what is left and why, and the words for
// it. The sheet (tidy/) groups with the same tables, so a folder tidied by hand and one tidied by a recipe end up alike. Pure.
import { sayDate } from "@mini/sdk/days";
import { formatBytes } from "./core";
import { fold, inUse, kindOf, looksLikeCode, looseFiles, monthOf, MONTHS, packageOf, plural, PROJECT_ENDING, standing, type Entry } from "./tidy/plan";

export type TidyBy = "kind" | "month" | "kindAndMonth";
export interface TidyAsk { path: string; by: TidyBy; olderThanDays?: number }
export interface TidyGroup { folder: string; count: number; bytes: number; examples: string[] }
export interface TidyLeft { reason: string; count: number }
export interface TidyPlan { path: string; by: TidyBy; groups: TidyGroup[]; count: number; bytes: number; left: TidyLeft[]; text: string; digest: string }
/** One file and the folder it goes in, both by name: `folder` is under the tidied one ("Pictures", "Pictures/2026-03 March"). */
export interface TidyMove { name: string; folder: string; bytes: number }

/** One tidy moves at most this many files, so it ends in good time; the next one takes the rest. */
export const MAX_TIDY_FILES = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Folders a summary names before it only counts the rest. */
const LINES = 12;

const bad = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });

/** "12.4 MB", and "1.2 GB" for what a person would call gigabytes. */
export const sizeWords = (bytes: number) => bytes / 1024 / 1024 < 1023.95 ? formatBytes(bytes) : `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
/** A name as part of one line. */
const line = (name: string) => name.replace(/\s+/g, " ");
export const placeWords = (path: string) => path ? `“${line(path.split("/").at(-1) ?? path)}”` : "the workspace folder";
/** A sentence's first word. */
const first = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function checkBy(value: unknown): TidyBy {
  if (value === "kind" || value === "month" || value === "kindAndMonth") return value;
  throw bad('"by" must be kind, month or kindAndMonth.');
}
/** A whole or part number from 0 up, or nothing. 0 means no limit. */
export function checkNumber(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null || value === 0) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw bad(`"${field}" must be a number, 0 or more.`);
  return value;
}

/** Files that make a folder part of a project even when they lie further up. `.git` alone does not: notes are kept in git too. */
const BUILT = new Set(["package.json", "cargo.toml", "pyproject.toml", "go.mod", "pom.xml", "build.gradle", "composer.json", "gemfile", "build.gradle.kts", "pubspec.yaml", "package.swift", "mix.exs"]);
const CAN_BREAK = "Moving its files can stop it from working";
/** What lies in each folder over one, the nearest first. */
export type Above = readonly { path: string; names: readonly string[] }[];
/** What this folder is that keeps it from being tidied, as one sentence, or nothing. */
function whatItIs(path: string, entries: readonly Entry[], above: Above): string | undefined {
  const made = packageOf(path);
  if (made) return made === path ? `${first(placeWords(path))} belongs to an app.` : `${first(placeWords(path))} is inside ${placeWords(made)}, which belongs to an app.`;
  if (looksLikeCode(entries)) return `${first(placeWords(path))} looks like the folder of a code project.`;
  const project = above.find((folder) => folder.names.some((name) => BUILT.has(name.toLowerCase()) || PROJECT_ENDING.test(name)));
  return project && `${first(placeWords(path))} is part of the code project in ${placeWords(project.path)}.`;
}
/** Why this folder is not tidied, in words, or nothing: once something was asked to move its files, and (`leaveWords`) before that. */
export const tidyRefusal = (path: string, entries: readonly Entry[], above: Above = []): string | undefined => {
  const is = whatItIs(path, entries, above);
  return is && `${is} ${CAN_BREAK}, so nothing was moved.`;
};
export const leaveWords = (path: string, entries: readonly Entry[], above: Above = []): string | undefined => {
  const is = whatItIs(path, entries, above);
  return is && `${is} ${CAN_BREAK}, so Files leaves them where they are.`;
};
/** Why a file that is there keeps its name: the words both Undos and both ways to tidy use. */
export const GONE = "It is no longer where the tidy put it";
export const NAME_USED = "Another file has its old name now";
export const alreadyIn = (folder: string) => `Already in “${line(folder)}”`;

const byName = (a: { name: string }, b: { name: string }) => fold(a.name) < fold(b.name) ? -1 : fold(a.name) > fold(b.name) ? 1 : a.name < b.name ? -1 : 1;

/** What a tidy of `entries` (everything directly in the folder) would do. */
export function tidyPlan(ask: TidyAsk, entries: readonly Entry[], now: number, hash: (text: string) => string): { plan: TidyPlan; moves: TidyMove[] } {
  const left = new Map<string, number>(), leave = (reason: string) => { left.set(reason, (left.get(reason) ?? 0) + 1); };
  const moves: TidyMove[] = [];
  // Looked up once for each folder, not once for each file: tens of thousands of files go into a few folders.
  const known = new Map<string, Entry | undefined>(), stands = (name: string) => { if (!known.has(name)) known.set(name, standing(entries, name)); return known.get(name); };
  const days = ask.olderThanDays, home = fold(ask.path.split("/").at(-1) ?? "");
  for (const entry of entries) if (entry.kind === "file" && !entry.hidden && !entry.name.startsWith(".")) {
    if (entry.blocked) leave("Files keeps these closed");
    else if (inUse(entry.name)) leave("Still in use by another app");
  }
  for (const file of looseFiles(entries).sort(byName)) {
    const kind = kindOf(file.name), month = monthOf(file.mtime);
    if (ask.by !== "month" && !kind) { leave("Not a kind Files sorts"); continue; }
    if ((ask.by !== "kind" || days) && !month) { leave("No date to go by"); continue; }
    if (days && now - (file.mtime ?? now) < days * DAY_MS) { leave(`Changed in the last ${days === 1 ? "day" : `${days} days`}`); continue; }
    const top = ask.by === "month" ? month : kind, there = stands(top);
    // A picture in "Pictures" is where it belongs. By both, the month alone would be a new idea, so it stays too.
    if (fold(top) === home) { leave(`${first(placeWords(ask.path))} is its folder already`); continue; }
    if (there && (there.kind !== "dir" || there.blocked)) { leave(`Something else here is called “${line(there.name)}”`); continue; }
    if (moves.length >= MAX_TIDY_FILES) { leave(`Over the ${MAX_TIDY_FILES} files one tidy moves, so tidy again for these`); continue; }
    // A folder that is there keeps the name it has, "pictures" too.
    const folder = there?.name ?? top;
    moves.push({ name: file.name, folder: ask.by === "kindAndMonth" ? `${folder}/${month}` : folder, bytes: file.size });
  }
  const groups = groupMoves(moves), bytes = moves.reduce((n, move) => n + move.bytes, 0);
  const rest = [...left].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
  const head = moves.length ? `${plural(moves.length, "file")} in ${placeWords(ask.path)} can go into ${plural(groups.length, "folder")} (${sizeWords(bytes)}).` : `Nothing to tidy in ${placeWords(ask.path)}.`;
  return {
    moves,
    plan: {
      path: ask.path, by: ask.by, groups, count: moves.length, bytes, left: rest,
      text: [head, ...groupLines(groups), ...leftLines(rest, "stays", "stay")].join("\n"),
      digest: hash(JSON.stringify([ask.path, ask.by, moves.map((move) => [move.name, move.folder, move.bytes])])),
    },
  };
}

/** The folders of these moves in the order they came up, kinds and months alike by name. */
export function groupMoves(moves: readonly TidyMove[]): TidyGroup[] {
  const by = new Map<string, TidyGroup>();
  for (const move of moves) {
    const group = by.get(move.folder) ?? { folder: move.folder, count: 0, bytes: 0, examples: [] };
    group.count++; group.bytes += move.bytes;
    if (group.examples.length < 3) group.examples.push(move.name);
    by.set(move.folder, group);
  }
  return [...by.values()].sort((a, b) => a.folder < b.folder ? -1 : 1);
}

export function groupLines(groups: readonly TidyGroup[]): string[] {
  const shown = groups.length > LINES + 1 ? groups.slice(0, LINES) : groups;
  const lines = shown.map((group) => `- ${group.folder.replace("/", ", ")}: ${plural(group.count, "file")}`);
  if (shown.length < groups.length) lines.push(`- ${groups.length - shown.length} more folders`);
  return lines;
}

export function leftLines(left: readonly TidyLeft[], one: string, many: string): string[] {
  const n = left.reduce((sum, item) => sum + item.count, 0);
  return n ? [`${plural(n, `file ${one} where it is`, `files ${many} where they are`)}:`, ...left.map((item) => `- ${item.reason}: ${item.count}`)] : [];
}

export interface Skipped { name: string; reason: string }
/** Names listed in an answer before the rest are only counted. */
export const LISTED = 20;
const skipLines = (skipped: readonly Skipped[], count: number) => [
  ...skipped.slice(0, 5).map((item) => `- ${line(item.name)}: ${item.reason}`),
  ...(count > Math.min(5, skipped.length) ? [`- ${count - Math.min(5, skipped.length)} more`] : []),
];
const TRACKING = "Some saved bookmarks, Recent entries, or checkpoints may still use the old place.";

export function appliedText(path: string, moves: readonly TidyMove[], numbered: number, skipped: readonly Skipped[], skippedCount: number, left: readonly TidyLeft[], untracked: boolean): string {
  const groups = groupMoves(moves), bytes = moves.reduce((n, move) => n + move.bytes, 0);
  return [
    moves.length ? `Moved ${plural(moves.length, "file")} in ${placeWords(path)} into ${plural(groups.length, "folder")} (${sizeWords(bytes)}).`
      : skippedCount ? `Nothing was moved in ${placeWords(path)}.` : `Nothing to tidy in ${placeWords(path)}.`,
    ...groupLines(groups),
    ...(numbered ? [`${numbered === 1 ? "1 file has a number in its name now, because the name was" : `${numbered} files have a number in their names now, because the names were`} taken.`] : []),
    ...(skippedCount ? [`${plural(skippedCount, "file")} could not be moved:`, ...skipLines(skipped, skippedCount)] : []),
    ...leftLines(left, "stayed", "stayed"),
    ...(untracked ? [TRACKING] : []),
  ].join("\n");
}

export function undoneText(path: string, putBack: number, left: readonly Skipped[], leftCount: number, removed: number, kept: readonly string[], untracked: boolean): string {
  return [
    putBack ? `Put ${plural(putBack, "file")} back in ${placeWords(path)}.` : leftCount ? "Nothing was put back." : "Everything was back already.",
    ...(leftCount ? [`${plural(leftCount, "file")} could not be put back:`, ...skipLines(left, leftCount)] : []),
    ...(removed ? [`Took away ${plural(removed, "empty folder")}.`] : []),
    ...(kept.length ? [`${plural(kept.length, "folder stays, because it is", "folders stay, because they are")} not empty: ${kept.map((folder) => folder.replace("/", ", ")).join("; ")}.`] : []),
    ...(untracked ? [TRACKING] : []),
  ].join("\n");
}

export interface LargeAsk { path: string; minMb?: number; olderThanDays?: number; limit: number }
export interface LargeFile { path: string; name: string; bytes: number; modifiedAt: number | null }
const dayWords = (at: number) => { const date = new Date(at); return sayDate(date.getDate(), MONTHS[date.getMonth()] ?? "", date.getFullYear()); };

/** The files that match, the biggest first, or the longest untouched first when only their age was asked about. */
export function largeFiles(ask: LargeAsk, all: readonly LargeFile[], whole: boolean, now: number): { files: LargeFile[]; count: number; bytes: number; text: string } {
  const least = (ask.minMb ?? 0) * 1024 * 1024, days = ask.olderThanDays;
  const oldest = !!days && !ask.minMb;
  const match = all.filter((file) => file.bytes >= least && (!days || (!!file.modifiedAt && now - file.modifiedAt >= days * DAY_MS)))
    .sort((a, b) => (oldest ? (a.modifiedAt ?? 0) - (b.modifiedAt ?? 0) : 0) || b.bytes - a.bytes || (a.path < b.path ? -1 : 1));
  const files = match.slice(0, ask.limit), bytes = match.reduce((n, file) => n + file.bytes, 0);
  const that = [ask.minMb ? `of ${ask.minMb} MB or more` : "", days ? `not changed for ${days === 1 ? "a day" : `${days} days`}` : ""].filter(Boolean).join(" and ");
  const head = !match.length ? `No files${that ? ` ${that}` : ""} in ${placeWords(ask.path)}.`
    : `${plural(match.length, "file")}${that ? ` ${that}` : ""} in ${placeWords(ask.path)}, ${sizeWords(bytes)} in all.${files.length < match.length ? ` The ${oldest ? "oldest" : "biggest"}${files.length > 1 ? ` ${files.length}` : ""}:` : ""}`;
  const lines = files.map((file) => `- ${line(ask.path && file.path.startsWith(`${ask.path}/`) ? file.path.slice(ask.path.length + 1) : file.path)}, ${sizeWords(file.bytes)}${file.modifiedAt ? `, last changed ${dayWords(file.modifiedAt)}` : ""}`);
  return { files, count: match.length, bytes, text: [head, ...lines, ...(whole ? [] : ["This is not everything: the folder holds more than Files looks through at once."])].join("\n") };
}

