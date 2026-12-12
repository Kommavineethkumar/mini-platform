// "The bar knows the pane", a dry run in the Editor's pane (CONTRACT § 5, "A dry run in the pane"; hub command.html#bar:
// "Arrow through them: the result is previewed in the pane before you commit", and "Preview needs every app to render a dry
// run"). Notes, Terminal, Files and the Browser draw theirs; this is the Editor's. While the command bar is open over the
// Editor and the person arrows onto "Write a workspace file" or "Open a file in the editor", the shell asks the Editor to
// draw what it would do. A write runs with no confirm step and keeps no checkpoint first (the worker writes straight to
// disk), so the dry run is the look before Return: which lines of the file change, whether the file is new, whether its
// folder is missing, and what happens to unsaved edits in an open tab. An open says which tab comes forward and which line
// the cursor lands on.
//
// Pure: worked out only from what the view already holds (the open tabs, each tab's text as last saved or loaded and as
// edited, the folders listed in the file tree). Nothing is read from disk, written, stored or sent. Return in the bar runs
// the action as before, through the usual path.
import { diffLines } from "./diff";
import { basename, dirname, relPath } from "./paths";
import { keepable } from "./undo";

/** A request as the SDK hands it over (`mini.bar.onPreview`). */
export interface DryAsk { action: string; input: Readonly<Record<string, string | number | boolean>> }

/** One open tab, as the dry run needs it. */
export interface DryTab { path: string; kind: "text" | "binary" | "large"; dirty: boolean; draft?: boolean }

/** What the view holds now, read when the shell asks. */
export interface EditorDryContext {
  tabs: readonly DryTab[];
  /** The tab in front. */
  active: string | null;
  /** An open text tab's file as last saved or loaded, or undefined. */
  saved(path: string): string | undefined;
  /** An open text tab's text as edited now, or undefined. */
  buffer(path: string): string | undefined;
  /** The folder listings the file tree holds, by workspace-relative folder ("" for the workspace folder). */
  dirs: Readonly<Record<string, { entries?: readonly { name: string; kind: string }[] } | undefined>>;
}

/** One changed line: added (+) or taken away (−). */
export interface DryLine { sign: "+" | "-"; text: string }
/** The lines a write would change. */
export interface DryChange { added: number; removed: number; lines: DryLine[]; more: number }

export type WriteState = "change" | "same" | "large" | "replace" | "new" | "newdirs" | "nofolder" | "unseen";
export type OpenState = "front" | "switch" | "new" | "missing" | "unseen";
/**
 * Whether the bar's Undo could put the file back after the write (undo.ts): "yes" when the view holds the text it would keep,
 * "large" when that text is too large to keep, "maybe" when the view can't see the file, "new" for a file the write would
 * create (nothing to put back), and null when nothing would change or the write would fail.
 */
export type WriteUndo = "yes" | "large" | "maybe" | "new" | null;

export type EditorDryRun =
  | { kind: "write"; path: string; lines: number; state: WriteState; change: DryChange | null; open: boolean; dirty: boolean; undo: WriteUndo }
  | { kind: "open"; path: string; state: OpenState; line: number | null; lastLine: number | null; lineText: string | null }
  | { kind: "refused"; action: string; path: string | null; problem: string };

/** The most changed lines a dry run shows; the rest are counted. */
export const DRY_LINES = 6;
/** Past this many lines a side the Editor does not compare here: a dry run redraws on every arrow press. */
const COMPARE_LINES = 4000;
const NAME_MAX = 40;
const LINE_MAX = 160;
const LABEL_MAX = 120;

const HIDDEN = /[\p{Cc}\p{Cf}]/gu;
/** A name as the bar shows it: one line, invisible characters made visible, long names cut in the middle. */
export const short = (s: string, n = NAME_MAX): string => {
  const t = s.replace(HIDDEN, "�");
  if (t.length <= n) return t;
  const tail = Math.min(12, Math.floor((n - 1) / 3));
  return `${t.slice(0, n - tail - 1)}…${t.slice(t.length - tail)}`;
};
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

/** A workspace path as the Editor would take it, or the reason it would refuse it (the same `relPath` the worker uses). */
function safePath(input: string): { path: string } | { problem: string } {
  try {
    const path = relPath(input);
    return path ? { path } : { problem: "That is the workspace folder, not a file." };
  } catch (e) { return { problem: message(e) }; }
}

/**
 * Whether the file tree can tell that `path` is there: its entry kind, "absent" when its folder is listed without it,
 * "nofolder" when a listed folder above it lacks the next folder down, or null when no listed folder can tell.
 */
export function whereIs(dirs: EditorDryContext["dirs"], path: string): string | "absent" | "nofolder" | null {
  const parent = dirname(path);
  const own = dirs[parent]?.entries;
  if (own) return own.find((e) => e.name === basename(path))?.kind ?? "absent";
  // The parent folder is not listed: look up the tree for a listed folder that says whether the next folder down is there.
  let child = parent;
  while (child) {
    const up = dirname(child);
    const listed = dirs[up]?.entries;
    if (listed) {
      const e = listed.find((x) => x.name === basename(child));
      return !e ? "nofolder" : e.kind !== "dir" ? "nofolder" : null;
    }
    child = up;
  }
  return null;
}

/** What changes from `before` to `after`, or null when either is too long to compare here. */
export function changeOf(before: string, after: string): DryChange | null {
  if (lineCount(before) > COMPARE_LINES || lineCount(after) > COMPARE_LINES) return null;
  // The same comparison the Diff view draws; a last line ending in Return is not a change of its own.
  const rows = diffLines(before.replace(/\r?\n$/, ""), after.replace(/\r?\n$/, ""));
  let added = 0, removed = 0;
  const lines: DryLine[] = [];
  for (const r of rows) {
    if (r.kind === "ctx") continue;
    const sign = r.kind === "add" ? "+" : "-";
    if (sign === "+") added++; else removed++;
    if (lines.length < DRY_LINES) lines.push({ sign, text: short(r.text.replace(/\t/g, "  "), LINE_MAX) });
  }
  return { added, removed, lines, more: added + removed - lines.length };
}

export const changeWords = (c: DryChange): string => c.added && c.removed ? `${plural(c.added, "line", "lines")} added, ${c.removed.toLocaleString("en-US")} taken away`
  : c.added ? `${plural(c.added, "line", "lines")} added` : c.removed ? `${plural(c.removed, "line", "lines")} taken away` : "only the line ending at the end changes";

const refused = (action: string, path: string | null, problem: string, what: string) => ({
  run: { kind: "refused", action, path, problem } as EditorDryRun,
  label: fitLabel(`The Editor would refuse this ${what}: ${problem.replace(/\.$/, "")}`, `The Editor would refuse this ${what}`),
});

const openTab = (ctx: EditorDryContext, path: string): DryTab | undefined => ctx.tabs.find((t) => !t.draft && t.path === path);

function writeRun(ask: DryAsk, ctx: EditorDryContext) {
  const rawPath = str(ask.input.path);
  if (!rawPath || typeof ask.input.content !== "string") return null;
  const p = safePath(rawPath);
  if ("problem" in p) return refused(ask.action, null, p.problem, "write");
  const path = p.path, content = ask.input.content, lines = lineCount(content);
  const name = short(basename(path));
  const tab = openTab(ctx, path);
  const there = whereIs(ctx.dirs, path);
  if (there === "dir") return refused(ask.action, path, `${basename(path)} is a folder, not a file.`, "write");
  const before = tab?.kind === "text" ? ctx.saved(path) : undefined;
  let state: WriteState;
  let change: DryChange | null = null;
  if (before !== undefined) {
    if (before === content) state = "same";
    else { change = changeOf(before, content); state = change ? "change" : "large"; }
  } else if (tab) state = "replace";
  else if (there === "absent") state = "new";
  else if (there === "nofolder") state = ask.input.createDirs === true ? "newdirs" : "nofolder";
  else state = there === null ? "unseen" : "replace";
  const dirty = !!tab && (tab.dirty || (tab.kind === "text" && ctx.buffer(path) !== undefined && ctx.buffer(path) !== before));
  const undo: WriteUndo = state === "change" || state === "large" ? (keepable(before) ? "yes" : "large")
    : state === "replace" || state === "unseen" ? "maybe" : state === "new" || state === "newdirs" ? "new" : null;
  const run: EditorDryRun = { kind: "write", path, lines, state, change, open: !!tab, dirty, undo };
  const holds = lines ? plural(lines, "line", "lines") : "nothing";
  const folder = short(basename(dirname(path)) || "the workspace folder");
  const label = state === "same" ? fitLabel(`“${name}” already holds this text, so nothing in it would change`)
    : state === "change" && change ? fitLabel(`“${name}” would change: ${changeWords(change)}`, `“${name}” would change`)
      : state === "large" ? fitLabel(`“${name}” would be replaced; it is too long to compare here`)
        : state === "new" ? fitLabel(`“${name}” would be created with ${holds}`)
          : state === "newdirs" ? fitLabel(`“${name}” would be created with ${holds}, and its folder made`)
            : state === "nofolder" ? fitLabel(`There is no folder “${folder}”, so writing “${name}” would fail`, `Its folder is missing, so writing “${name}” would fail`)
              : state === "replace" ? fitLabel(`“${name}” would be replaced with ${holds}`)
                : fitLabel(`“${name}” would be written with ${holds}`);
  return { run, label };
}

/** A whole number from 1, as `editor.open.v1` takes `line` (anything else is not a line). */
const lineOf = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : null);

function openRun(ask: DryAsk, ctx: EditorDryContext) {
  const rawPath = str(ask.input.path);
  if (!rawPath) return null;
  const p = safePath(rawPath);
  if ("problem" in p) return refused(ask.action, null, p.problem, "open");
  const path = p.path, name = short(basename(path));
  const tab = openTab(ctx, path);
  const there = tab ? "file" : whereIs(ctx.dirs, path);
  if (there === "dir") return refused(ask.action, path, `${basename(path)} is a folder, not a file.`, "open");
  const state: OpenState = tab ? (ctx.active === path ? "front" : "switch") : there === "absent" || there === "nofolder" ? "missing" : there === null ? "unseen" : "new";
  const line = lineOf(ask.input.line);
  const text = tab?.kind === "text" ? ctx.buffer(path) : undefined;
  const all = text === undefined ? null : text.split(/\r\n|\r|\n/);
  const lastLine = all ? Math.max(1, all.length) : null;
  const at = line && lastLine ? Math.min(line, lastLine) : null;
  const lineText = at && all ? short((all[at - 1] ?? "").replace(/\t/g, "  ").trim(), LINE_MAX) : null;
  const run: EditorDryRun = { kind: "open", path, state, line, lastLine, lineText };
  const where = !line ? "" : lastLine && line > lastLine ? `, at its last line (${lastLine.toLocaleString("en-US")})` : `, at line ${line.toLocaleString("en-US")}`;
  const label = state === "front" ? fitLabel(line ? `“${name}” is already in front; the cursor would go to line ${Math.min(line, lastLine ?? line).toLocaleString("en-US")}` : `“${name}” is already in front, so nothing would change`)
    : state === "switch" ? fitLabel(`“${name}” is already open; its tab would come to the front${where}`, `Its open tab would come to the front${where}`)
      : state === "missing" ? fitLabel(`No “${name}” in the folder the Editor shows, so it would likely fail to open`, `No “${name}” in that folder`)
        : fitLabel(`“${name}” would open in a new tab${where}`, `It would open in a new tab${where}`);
  return { run, label };
}

/**
 * What the Editor would show for `ask`, and one plain sentence for the bar, or null when there is nothing to draw: an
 * action the Editor does not dry-run (its reads and widgets draw nothing), a review (it is an object, so the shell never
 * sends one) or nothing typed yet.
 */
export function editorDryRun(ask: DryAsk, ctx: EditorDryContext): { run: EditorDryRun; label: string } | null {
  switch (ask.action) {
    case "editor.write.v1": return writeRun(ask, ctx);
    case "editor.open.v1": return openRun(ask, ctx);
    default: return null;
  }
}

/** The tab strip's part of a dry run: the open tab it touches, or a ghost tab for a file that would open in a new one. */
export function dryTabMark(run: EditorDryRun | null): { path: string; ghost: boolean } | null {
  if (!run || run.kind === "refused") return null;
  if (run.kind === "open") return run.state === "new" || run.state === "unseen" ? { path: run.path, ghost: true } : run.state === "missing" ? null : { path: run.path, ghost: false };
  return run.open ? { path: run.path, ghost: false } : null;
}
