// "The bar knows the pane", a dry run in Files' pane (CONTRACT § 5, "A dry run in the pane"; hub command.html#bar: "Arrow
// through them: the result is previewed in the pane before you commit", and "Preview needs every app to render a dry run").
// Notes and Terminal draw theirs; this is Files'. While the command bar is open over Files and the person arrows onto one of
// Files' own actions that changes something (rename, create, write, restore a checkpoint, keep a checkpoint, bookmark), the
// shell asks Files to draw what it would do. Those actions run without a confirm step (they stay inside the workspace), so
// the dry run is the look before Return: which name a rename gives, which lines a write or a restore changes, whether the
// name is already taken.
//
// Pure: worked out here only from what the view already holds (the folder on screen, the open file's text, the checkpoints
// and comparison the person opened, the bookmarks). Nothing is read from disk or storage, written, stored or sent. Return in
// the bar runs the action as before, through the usual path.
//
// Since one undo came to Files (undo.ts), the strip also says whether Undo in the bar can take the change back (`dryUndo`),
// so the look before the press says what the safety net after it is.
//
// Round two hundred and ninety-three (Stain): a restore's lines are drawn from the comparison the person opened in Checkpoints,
// read backwards (`changeFromDiff`'s `reverse`). That comparison runs from the checkpoint to the file as it is now, so its
// added lines ("+") are what came into the file since, what a write from elsewhere through `files.write.v1` brought in, and in
// the dry run they are the lines the restore takes away ("−"); its removed lines ("-") are what the file held before, the
// person's earlier text, and in the dry run they are the lines the restore brings back ("+"). So the lines a restore takes away
// are read through comparisonShown.ts first, as the Checkpoints sheet and "Restore this checkpoint?" draw them (round two
// hundred and ninety), with each card or routing number's digits hidden in place before a long line is cut; the lines it
// brings back stay as written. Only what is drawn: `ctx.inspected` and what the restore sends and writes are as Files gave them.
//
// Round two hundred and ninety-six (Stain): the checkpoint's name in the sentence for the bar (and in the strip's caption,
// BarDryRun.tsx) is drawn with a card or routing number masked before it is cut (checkpointName.ts); `run.label` keeps it as
// Files gave it. A name typed into the bar's own form for Keep a checkpoint is the person's own and is shown as typed.
import { comparisonShown } from "./comparisonShown";
import { checkpointNameShown } from "./checkpointName";
import { unifiedDiff, type Checkpoint, type FileEntry } from "./core";
import { joinPath, normalizePath, parentPath, pathSafety, requireLeafName } from "./policy";

/** A request as the SDK hands it over (`mini.bar.onPreview`). */
export interface DryAsk { action: string; input: Readonly<Record<string, string | number | boolean>> }

/** What the view holds now, read when the shell asks. */
export interface FilesDryContext {
  /** The folder on screen, workspace-relative ("" for the workspace folder). */
  folder: string;
  /** Its listing, or null while it loads or no folder is shown. */
  entries: readonly FileEntry[] | null;
  /** The file open in the preview. */
  selection: string | null;
  /** That file's own text as last read, when it is text. */
  text: string | undefined;
  /** The open file has edits that are not saved. */
  dirty: boolean;
  bookmarks: readonly string[];
  /** The checkpoints the view listed (when Checkpoints was opened). */
  checkpoints: readonly Checkpoint[];
  /** The comparison the person opened for one checkpoint: the checkpoint's text against the file as it was then. */
  inspected: { id: string; diff: string } | null;
}

/** One changed line: added (+) or taken away (−). */
export interface DryLine { sign: "+" | "-"; text: string }
/** The lines a write or a restore would change, as far as Files can tell from what it holds. */
export interface DryChange { added: number; removed: number; lines: DryLine[]; more: number }

export type FilesDryRun =
  | { kind: "rename"; from: string; to: string; dir: boolean; state: "ok" | "same" | "taken" | "missing" | "unseen" }
  | { kind: "create"; path: string; lines: number; state: "ok" | "taken" | "unseen" }
  | { kind: "write"; path: string; lines: number; state: "change" | "same" | "new" | "replace" | "unseen" | "large"; change: DryChange | null; checkpoint: boolean; dirty: boolean }
  | { kind: "restore"; id: string; path: string | null; knownFile: boolean; label: string | null; at: number | null; change: DryChange | null; dirty: boolean }
  | { kind: "checkpoint"; path: string; name: string; state: "ok" | "folder" }
  | { kind: "bookmark"; path: string; add: boolean; state: "ok" | "already" | "absent" | "full" }
  | { kind: "refused"; action: string; path: string | null; problem: string };

/** The most changed lines a dry run shows; the rest are counted. */
export const DRY_LINES = 6;
/** Files keeps at most this many folder bookmarks; one added past it is dropped (worker `files.bookmark.add.v1`). */
export const MAX_BOOKMARKS = 30;
/** The comparison stops at this many lines a side (`unifiedDiff`); past it Files says it is too long to compare here. */
const DIFF_LINES = 600;
const NAME_MAX = 40;
const LINE_MAX = 160;
const LABEL_MAX = 120;

const HIDDEN = /[\p{Cc}\p{Cf}]/gu;
/** A name as the bar shows it: one line, invisible characters made visible, long names cut in the middle. */
const short = (s: string, n = NAME_MAX): string => {
  const t = s.replace(HIDDEN, "�");
  if (t.length <= n) return t;
  const tail = Math.min(12, Math.floor((n - 1) / 3));
  return `${t.slice(0, n - tail - 1)}…${t.slice(t.length - tail)}`;
};
const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1) || "the workspace folder";
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
/** The first of `tries` that fits in a label. */
const fitLabel = (...tries: string[]): string => tries.find((t) => t.length <= LABEL_MAX) ?? short(tries[tries.length - 1] ?? "", LABEL_MAX);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Lines a text holds, a last line ending in Return not counted twice. */
export function lineCount(text: string): number {
  if (!text) return 0;
  const parts = text.split(/\r\n|\r|\n/);
  return parts[parts.length - 1] === "" ? parts.length - 1 : parts.length;
}

/** A workspace path as the worker would take it, or the reason it would refuse it. */
function safePath(input: unknown): { path: string } | { problem: string } {
  try {
    const path = normalizePath(input);
    const safety = pathSafety(path);
    return safety.blocked ? { problem: safety.reason ?? "This path is blocked." } : { path };
  } catch (e) { return { problem: message(e) }; }
}

/** The entry at `path` in the folder on screen, `undefined` when that folder is on screen but holds no such entry, or null when Files cannot tell. */
function onScreen(ctx: FilesDryContext, path: string): FileEntry | undefined | null {
  if (!ctx.entries || parentPath(path) !== ctx.folder) return null;
  return ctx.entries.find((e) => e.path === path);
}

/** What changes from `before` to `after`, read from the same comparison Checkpoints shows, or null when it is too long to tell here. */
export function changeOf(before: string, after: string): DryChange | null {
  if (lineCount(before) > DIFF_LINES || lineCount(after) > DIFF_LINES) return null;
  // An empty text holds no lines, but the comparison writes it as one empty line, which would count as a line changed.
  if ((before === "") !== (after === "")) {
    const rows = (before || after).split("\n");
    if (rows[rows.length - 1] === "") rows.pop();
    const sign = before === "" ? "+" : "-";
    return changeFromDiff(["--- checkpoint", "+++ current", ...rows.map((row) => `${sign}${row}`)].join("\n"), false);
  }
  return changeFromDiff(unifiedDiff(before, after, DIFF_LINES), false);
}

/**
 * The changed lines in a comparison as `unifiedDiff` writes it ("+" in the second text, "-" in the first), or null when it
 * says it is too large or was cut short. With `reverse` the sides swap: a checkpoint's comparison read as a restore.
 */
export function changeFromDiff(diff: string, reverse: boolean): DryChange | null {
  const rows = diff.split("\n");
  if (rows[0] !== "--- checkpoint" || rows[1] !== "+++ current") return null;
  if (rows[rows.length - 1] === "… diff truncated") return null;
  let added = 0, removed = 0;
  const lines: DryLine[] = [];
  for (const row of rows.slice(2)) {
    const c = row[0];
    if (c !== "+" && c !== "-") continue;
    const sign: "+" | "-" = (c === "+") !== reverse ? "+" : "-";
    if (sign === "+") added++; else removed++;
    if (lines.length < DRY_LINES) lines.push({ sign, text: short(row.slice(1).replace(/\r$/, "").replace(/\t/g, "  "), LINE_MAX) });
  }
  return { added, removed, lines, more: added + removed - lines.length };
}

const changeWords = (c: DryChange): string => c.added && c.removed ? `${plural(c.added, "line", "lines")} added, ${c.removed.toLocaleString("en-US")} taken away`
  : c.added ? `${plural(c.added, "line", "lines")} added` : `${plural(c.removed, "line", "lines")} taken away`;

const refused = (action: string, path: string | null, problem: string, what: string) => ({
  run: { kind: "refused", action, path, problem } as FilesDryRun,
  label: fitLabel(`Files would refuse this ${what}: ${problem.replace(/\.$/, "")}`, `Files would refuse this ${what}`),
});

function renameRun(ask: DryAsk, ctx: FilesDryContext) {
  const rawPath = str(ask.input.path), rawName = str(ask.input.name);
  if (!rawPath || !rawName) return null;
  const p = safePath(rawPath);
  if ("problem" in p) return refused(ask.action, null, p.problem, "rename");
  const from = p.path;
  if (!from) return refused(ask.action, null, "The workspace folder itself cannot be renamed.", "rename");
  let name: string;
  try { name = requireLeafName(rawName); } catch (e) { return refused(ask.action, from, message(e), "rename"); }
  const to = joinPath(parentPath(from), name);
  const there = onScreen(ctx, from);
  const dir = there?.kind === "dir";
  const old = short(baseName(from)), next = short(name);
  let state: "ok" | "same" | "taken" | "missing" | "unseen" = there === null ? "unseen" : there === undefined ? "missing" : "ok";
  if (to === from) state = "same";
  else if (state === "ok" && ctx.entries?.some((e) => e.name === name)) state = "taken";
  const run: FilesDryRun = { kind: "rename", from, to, dir, state };
  const label = state === "same" ? fitLabel(`“${old}” already has that name, so nothing would change`)
    : state === "taken" ? fitLabel(`“${next}” is already in this folder, so nothing would be renamed`)
      : state === "missing" ? fitLabel(`No “${old}” in the folder on screen, so the rename would likely fail`)
        : dir ? fitLabel(`The folder “${old}” would be renamed “${next}”, with everything in it`, `The folder “${old}” would be renamed “${next}”`)
          : fitLabel(`“${old}” would be renamed “${next}”, in the same folder`, `“${old}” would be renamed “${next}”`);
  return { run, label };
}

function createRun(ask: DryAsk, ctx: FilesDryContext) {
  const rawPath = str(ask.input.path);
  if (!rawPath) return null;
  const p = safePath(rawPath);
  if ("problem" in p) return refused(ask.action, null, p.problem, "new file");
  try { requireLeafName(p.path.split("/").at(-1) ?? ""); } catch (e) { return refused(ask.action, p.path, message(e), "new file"); }
  const content = typeof ask.input.content === "string" ? ask.input.content : "";
  const lines = lineCount(content);
  const there = onScreen(ctx, p.path);
  const state = there === null ? "unseen" : there ? "taken" : "ok";
  const name = short(baseName(p.path));
  const folder = parentPath(p.path);
  const where = folder ? `in “${short(baseName(folder))}”` : "in the workspace folder";
  const holds = lines ? `with ${plural(lines, "line", "lines")}` : "empty";
  const label = state === "taken" ? fitLabel(`“${name}” is already in this folder, so nothing would be created`)
    : fitLabel(`“${name}” would be created ${where}, ${holds}`, `“${name}” would be created, ${holds}`);
  return { run: { kind: "create", path: p.path, lines, state } as FilesDryRun, label };
}

function writeRun(ask: DryAsk, ctx: FilesDryContext) {
  const rawPath = str(ask.input.path);
  if (!rawPath || typeof ask.input.content !== "string") return null;
  const p = safePath(rawPath);
  if ("problem" in p) return refused(ask.action, null, p.problem, "write");
  if (!p.path) return refused(ask.action, null, "The workspace folder is not a file.", "write");
  const content = ask.input.content;
  const lines = lineCount(content);
  const checkpoint = ask.input.checkpoint !== false;
  const open = ctx.selection === p.path && ctx.text !== undefined;
  const dirty = ctx.selection === p.path && ctx.dirty;
  const there = onScreen(ctx, p.path);
  const name = short(baseName(p.path));
  if (there?.kind === "dir") return refused(ask.action, p.path, `${baseName(p.path)} is a folder, not a file.`, "write");
  let state: "change" | "same" | "new" | "replace" | "unseen" | "large";
  let change: DryChange | null = null;
  if (open) {
    if (ctx.text === content) state = "same";
    else { change = changeOf(ctx.text as string, content); state = change ? "change" : "large"; }
  } else state = there === null ? "unseen" : there ? "replace" : "new";
  const run: FilesDryRun = { kind: "write", path: p.path, lines, state, change, checkpoint: checkpoint && state !== "new", dirty };
  const holds = lines ? plural(lines, "line", "lines") : "nothing";
  const label = state === "same" ? fitLabel(`“${name}” already holds this text, so nothing in it would change`)
    : state === "change" && change ? fitLabel(`“${name}” would change: ${changeWords(change)}`)
      : state === "large" ? fitLabel(`“${name}” would be replaced; it is too long to compare here`)
        : state === "new" ? fitLabel(`“${name}” would be created with ${holds}`)
          : state === "replace" ? fitLabel(`“${name}” would be replaced with ${holds}`)
            : fitLabel(`“${name}” would be written with ${holds}`);
  return { run, label };
}

function restoreRun(ask: DryAsk, ctx: FilesDryContext) {
  const id = str(ask.input.id)?.trim();
  if (!id) return null;
  const cp = ctx.checkpoints.find((c) => c.id === id) ?? null;
  // The comparison's added lines, which the restore would take away, are masked before they are read and cut (see the header).
  const change = cp && ctx.inspected?.id === id ? changeFromDiff(comparisonShown(ctx.inspected.diff), true) : null;
  const knownFile = !!cp && (onScreen(ctx, cp.path)?.kind === "file" || (ctx.selection === cp.path && ctx.text !== undefined));
  const run: FilesDryRun = { kind: "restore", id, path: cp?.path ?? null, knownFile, label: cp?.label ?? null, at: cp?.createdAt ?? null, change, dirty: !!cp && ctx.selection === cp.path && ctx.dirty };
  if (!cp) return { run, label: fitLabel(`Files lists no checkpoint “${short(id)}” here; open Checkpoints to see what it would put back`, "Files lists no checkpoint with that id here") };
  // The checkpoint's name in the sentence for the bar, masked before it is cut (checkpointName.ts, round two hundred and ninety-six).
  const name = short(baseName(cp.path)), as = short(checkpointNameShown(cp.label), 30);
  const label = change
    ? (change.added || change.removed ? fitLabel(`“${name}” would go back to “${as}”: ${changeWords(change)}`, `“${name}” would go back to “${as}”`) : fitLabel(`“${name}” already matches “${as}”, so nothing in it would change`))
    : fitLabel(`“${name}” would go back to the checkpoint “${as}”`, `“${name}” would go back to a checkpoint`);
  return { run, label };
}

function checkpointRun(ask: DryAsk, ctx: FilesDryContext) {
  const rawPath = str(ask.input.path);
  if (!rawPath) return null;
  const p = safePath(rawPath);
  if ("problem" in p) return refused(ask.action, null, p.problem, "checkpoint");
  if (!p.path) return refused(ask.action, null, "The workspace folder is not a file.", "checkpoint");
  const label = (typeof ask.input.label === "string" ? ask.input.label.trim().slice(0, 100) : "") || "Checkpoint";
  const there = onScreen(ctx, p.path);
  const name = short(baseName(p.path));
  if (there?.kind === "dir") return { run: { kind: "checkpoint", path: p.path, name: label, state: "folder" } as FilesDryRun, label: fitLabel(`“${name}” is a folder; Files keeps checkpoints of files only`) };
  return { run: { kind: "checkpoint", path: p.path, name: label, state: "ok" } as FilesDryRun, label: fitLabel(`A checkpoint of “${name}” as it is now would be kept, named “${short(label, 30)}”`, `A checkpoint of “${name}” would be kept`) };
}

function bookmarkRun(ask: DryAsk, ctx: FilesDryContext, add: boolean) {
  const rawPath = typeof ask.input.path === "string" ? ask.input.path : null;
  if (rawPath === null) return null;
  const p = safePath(rawPath);
  if ("problem" in p) return refused(ask.action, null, p.problem, "bookmark");
  const has = ctx.bookmarks.includes(p.path);
  const state = add ? (has ? "already" : ctx.bookmarks.length >= MAX_BOOKMARKS ? "full" : "ok") : (has ? "ok" : "absent");
  const name = p.path ? `“${short(baseName(p.path))}”` : "the workspace folder";
  const label = state === "already" ? fitLabel(`${name} is already bookmarked, so nothing would change`)
    : state === "absent" ? fitLabel(`${name} isn't bookmarked, so nothing would change`)
      : state === "full" ? fitLabel(`Files keeps ${MAX_BOOKMARKS} bookmarks at most, so ${name} would not be kept`)
        : add ? fitLabel(`${name} would join the folder bookmarks`) : fitLabel(`${name} would leave the folder bookmarks`);
  return { run: { kind: "bookmark", path: p.path, add, state } as FilesDryRun, label };
}

/**
 * What Files would show for `ask`, and one plain sentence for the bar, or null when there is nothing to draw: an action
 * Files does not dry-run (its reads, searches and widgets draw nothing) or nothing typed yet.
 */
export function filesDryRun(ask: DryAsk, ctx: FilesDryContext): { run: FilesDryRun; label: string } | null {
  switch (ask.action) {
    case "files.rename.v1": return renameRun(ask, ctx);
    case "files.create.v1": return createRun(ask, ctx);
    case "files.write.v1": return writeRun(ask, ctx);
    case "files.checkpoint.restore.v1": return restoreRun(ask, ctx);
    case "files.checkpoint.create.v1": return checkpointRun(ask, ctx);
    case "files.bookmark.add.v1": return bookmarkRun(ask, ctx, true);
    case "files.bookmark.remove.v1": return bookmarkRun(ask, ctx, false);
    default: return null;
  }
}

/** How the file list marks a dry run: the row it touches (and its new name, for a rename), or a ghost row for a new file. */
export interface DryRowMark { path: string; ghost: boolean; name: string | null }
export function dryRowMark(run: FilesDryRun | null, folder: string): DryRowMark | null {
  if (!run) return null;
  switch (run.kind) {
    case "rename": return run.state === "ok" ? { path: run.from, ghost: false, name: baseName(run.to) } : run.state === "taken" || run.state === "same" ? { path: run.from, ghost: false, name: null } : null;
    case "create": return run.state === "ok" && parentPath(run.path) === folder ? { path: run.path, ghost: true, name: baseName(run.path) } : run.state === "taken" ? { path: run.path, ghost: false, name: null } : null;
    case "write": return run.state === "new" && parentPath(run.path) === folder ? { path: run.path, ghost: true, name: baseName(run.path) } : { path: run.path, ghost: false, name: null };
    case "restore": return run.path ? { path: run.path, ghost: false, name: null } : null;
    case "checkpoint": return { path: run.path, ghost: false, name: null };
    default: return null;
  }
}

const NEW_UNDO = "For 10 minutes, Undo in the bar can move the new file to Trash, if nothing else changes it first.";
/**
 * Whether Undo in the bar could take the change back (undo.ts), or null when there is nothing to say (nothing would change,
 * or Files would refuse). The undo is kept only for a change run from the bar, the only place this strip shows.
 */
export function dryUndo(run: FilesDryRun): string | null {
  switch (run.kind) {
    case "rename": return run.state === "ok" || run.state === "unseen" ? "For 10 minutes, Undo in the bar can rename it back, if the old name is still free." : null;
    case "create": return run.state === "taken" ? null : NEW_UNDO;
    case "write":
      if (run.state === "same") return null;
      if (run.state === "new") return NEW_UNDO;
      if (!run.checkpoint) return "With no checkpoint kept first, Undo in the bar can't take this write back.";
      return run.state === "unseen"
        ? "If the file is already there, Undo in the bar can put it back from that checkpoint for 10 minutes, if nothing else changes it first."
        : "For 10 minutes, Undo in the bar can put it back from that checkpoint, if nothing else changes it first.";
    case "restore":
      if (!run.path || (run.change && !run.change.added && !run.change.removed)) return null;
      return run.knownFile
        ? "For 10 minutes, Undo in the bar can put the file back as it is now, if nothing else changes it first."
        : "If the file still exists, Undo in the bar can put it back as it is now for 10 minutes, if nothing else changes it first. Undo can't take a recreated file away.";
    case "checkpoint": return null;
    case "bookmark": return run.state === "ok" ? `For 10 minutes, Undo in the bar can ${run.add ? "remove the bookmark again" : "bookmark it again"}.` : null;
    case "refused": return null;
  }
}
