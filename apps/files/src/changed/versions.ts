// What changed since your last commit (Labs, `labsGitMarks`): one file in two states, line by line. Git gives a file only as a
// patch against the one on disk, so an older text is worked out by taking that patch back out of it; where the two do not fit
// exactly, that is said and nothing is guessed. It only reads.
import { mini } from "@mini/sdk";
import type { GitCommit } from "@mini/types";
import { patchOf, readPatch, textBefore, type PathPatch } from "@mini/kit/src/gitPatch";
import { answerText, compareLines, readText, type Row } from "../compare/compare";
import { bytesOf, LIMITS, textOf } from "../compare/read";
import { formatBytes } from "../core";
import { WORKSPACE } from "../policy";
import { specOf, type Change } from "./model";

/** Rows to draw and what they come to, or why there are none. */
export type Compared =
  | { rows: Row[]; places: number; added: number; removed: number; line: string; more: string }
  | { rows?: undefined; title: string; note?: string };

const TOO_LONG = `Files shows what changed in files up to ${formatBytes(LIMITS.text)}.`;
const NOT_KNOWN: Compared = { title: "What changed can't be shown line by line", note: "What git says does not fit the file as it is now." };
const NOT_TEXT: Compared = { title: "Its lines can't be compared", note: "It is not text now, or was not then." };
const LONG: Compared = { title: "Too long to compare here", note: TOO_LONG };

const patchFor = async (path: string, base: string, from?: string): Promise<PathPatch> => {
  const d = await mini.git.diff({ base, includeUntracked: true, paths: (from ? [path, from] : [path]).map(specOf) });
  return patchOf(readPatch(d.patch ?? "", d.truncated), path);
};
/** Whether a commit holds the file at all: git says nothing of a file that it leaves out. */
const committed = async (path: string): Promise<boolean> => (await mini.git.log({ paths: [specOf(path)], limit: 1 })).length > 0;

type Disk = { text: string } | { not: Compared } | undefined;
/** The file on disk, nothing when it is not there, or why it is not read. */
async function onDisk(path: string): Promise<Disk> {
  const at = `${WORKSPACE}/${path}`;
  const stat = await mini.fs.stat(at).catch((e) => { if ((e as { code?: string })?.code === "not_found") return undefined; throw e; });
  if (!stat || stat.exists === false || stat.kind !== "file") return undefined;
  if (stat.size > LIMITS.text) return { not: LONG };
  const text = textOf(bytesOf(await mini.fs.read(at, { encoding: "base64" })));
  return text === undefined ? { not: NOT_TEXT } : { text };
}

/** Two texts, or that a side has no file, as rows. `left` and `right` are what they are called in a sentence. */
function between(before: string | undefined, after: string | undefined, left: string, right: string): Compared {
  const a = readText(before ?? ""), b = readText(after ?? "");
  if (Math.max(a.lines.length, b.lines.length) > LIMITS.lines) return { title: "Too long to compare here", note: `Files shows what changed in files of up to ${LIMITS.lines.toLocaleString("en-US")} lines.` };
  const rows = compareLines(a.lines, b.lines), answer = answerText(a, b, rows, left, right);
  if (!answer.places) return { title: before === after ? "No changes" : answer.line, ...(before === after ? {} : { note: answer.more }) };
  let added = 0, removed = 0;
  for (const row of rows) { if (row.kind === "changed" || row.kind === "right") added++; if (row.kind === "changed" || row.kind === "left") removed++; }
  return { rows, places: answer.places, added, removed, line: answer.line, more: answer.more };
}

/** A changed file against the last commit. `draft`: the text being written here, which is not on disk yet. */
export async function sinceCommit(change: Pick<Change, "path" | "from" | "mark">, draft?: string): Promise<Compared> {
  const { path, from } = change, left = "your last commit", right = "the file now";
  // The patch and the text must be of one moment, so the text is read before and after.
  for (let tries = 0; tries < 2; tries++) {
    const disk = await onDisk(path);
    if (disk && "not" in disk) return disk.not;
    const p = await patchFor(path, "HEAD", from), then = await onDisk(path);
    if (then && "not" in then) return then.not;
    if (disk?.text !== then?.text) continue;
    const part = p.now ?? p.gone;
    if (!part && !(await committed(path))) return { title: "Not in your last commit", note: "Git leaves this file out, so there is nothing to compare it with." };
    if (part?.binary) return NOT_TEXT;
    if (part?.cut) return LONG;
    const before = textBefore(disk?.text ?? "", p);
    if (before === null) return NOT_KNOWN;
    const now = draft ?? disk?.text, was = before === "new" ? undefined : before;
    if (was === now) return part?.renamed ? { title: "Only its name changed" } : part?.mode ? { title: "Only its permissions changed" } : { title: "No changes since your last commit" };
    if (!now && !was) return { title: disk ? "The file is new and empty" : "The file was empty" };
    const made = between(was, now, left, right);
    if (!made.rows || (was !== undefined && now !== undefined)) return made;
    return { ...made, line: now === undefined ? "Deleted since your last commit" : "New since your last commit", more: "" };
  }
  return { title: "The file is still changing", note: "Open What changed again in a moment." };
}

/** What one commit did to `path`: the file after it against the file before it. */
export async function inCommit(path: string, commit: Pick<GitCommit, "sha" | "parents">): Promise<Compared> {
  const disk = await onDisk(path);
  if (disk && "not" in disk) return disk.not;
  /** The file in a commit: undefined when it was not there, null when it can't be told. */
  const at = async (rev: string): Promise<string | undefined | null | { not: Compared }> => {
    const p = await patchFor(path, rev), part = p.now ?? p.gone;
    if (!part) return disk?.text;
    if (part.binary) return { not: NOT_TEXT };
    if (part.cut) return { not: LONG };
    const text = textBefore(disk?.text ?? "", p);
    return text === "new" ? undefined : text;
  };
  const [parent] = commit.parents;
  const [after, before] = await Promise.all([at(commit.sha), parent ? at(parent) : undefined]);
  for (const side of [after, before]) { if (side === null) return NOT_KNOWN; if (typeof side === "object") return side.not; }
  if (typeof before === "object" || typeof after === "object") return NOT_KNOWN; // for the types: both are known here
  if (before === after) return { title: "No line changed in this commit", note: "It may have changed the file's name or its permissions." };
  if (!before && !after) return { title: before === undefined ? "This commit added the file, empty" : "This commit deleted the file, which was empty" };
  const made = between(before, after, "the version before", "this commit");
  if (!made.rows) return made;
  if (before === undefined) return { ...made, line: "This commit added the file", more: parent ? "It may have had another name before." : "Git has no commit before this one here." };
  if (after === undefined) return { ...made, line: "This commit deleted the file", more: "" };
  return made;
}
