import type { FsEntry } from "@mini/sdk";
import { Button, createTypeahead, Icon, isApplePlatform, matchTypeahead, Spinner, typeaheadChar, useRowWindow, type RowWindow } from "@mini/kit";
import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { fileIcon } from "./fileIcon";
import { FileName } from "./fileName";
import { useListPlace } from "./desk/listPlace";
import type { ListPlace } from "./desk/treeHome";
import { useFolds } from "./motion";
import { basename, dirname, join } from "./paths";
import type { TreeMarks } from "./commit/changes";

/** How far in a level starts. Past the fourth a step is smaller, so the names of a deep folder keep room to be read. */
const inset = (depth: number): number => Math.min(depth, 4) * 14 + Math.max(0, depth - 4) * 8;

export interface DirState { entries?: FsEntry[]; loading?: boolean; error?: string }

interface Props {
  dirs: Record<string, DirState>;
  expanded: Set<string>;
  active: string | null;
  dirty: Set<string>;
  selectedDir: string;
  onToggle(path: string): void;
  onRetry?(path: string): void;
  onOpen(path: string): void;
  /** Keep a file beside the one being edited (Labs): ⌘/Ctrl with the press. */
  onBeside?(path: string): void;
  onSelectDir(path: string): void;
  /** Delete on a row (Command+Delete on a Mac too): to Trash. Absent where Files, which keeps Trash, is not there. */
  onTrash?(path: string): void;
  /** What git says of the files (Labs, commit/): said in words on the row. */
  marks?: TreeMarks;
  /** A row that is about to be given the keyboard (a file just renamed), so it is drawn however far away it is. */
  keep?: string | null;
  /** The folder whose files are the top level, when it is not the workspace's (Labs, desk/treeHome.ts), and what the list is called then. */
  root?: string;
  label?: string;
  /** Where the list was left, kept for when it comes back (Labs, desk/). */
  place?: ListPlace;
}

/** Longer trees draw the rows near what is in sight. Each long name is measured to be cut in its middle, so rows here are dear. */
const LONG_TREE = 120;
const ROW_SIZE = { pitch: 26, gap: 0 };
const measureRow = (tree: HTMLElement) => { const h = tree.querySelector(".trow")?.getBoundingClientRect().height; return h ? { pitch: h, gap: 0 } : undefined; };

type Drawing = Props & { stop?: string; win: RowWindow; sizes: Map<string, number> };

/** How many rows are under each folder that is open and read (a line of words counts as one), by its path. */
function treeSizes(p: Pick<Props, "dirs" | "expanded">, root: string): Map<string, number> {
  const out = new Map<string, number>();
  const size = (dir: string): number => {
    const st = p.dirs[dir];
    let n = 0;
    if (st && !st.entries && !st.error) n = 1;
    else if (st) {
      if (st.error) n++;
      else if (st.entries?.length === 0) n = 1;
      for (const e of st.entries ?? []) { n++; if (e.kind === "dir") { const path = join(dir, e.name); if (p.expanded.has(path)) n += size(path); } }
    }
    out.set(dir, n);
    return n;
  };
  size(root);
  return out;
}

/** Every row's path from the top down, drawn or not: what the arrow keys walk. */
function treePaths(p: Pick<Props, "dirs" | "expanded" | "root">): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of p.dirs[dir]?.entries ?? []) {
      const path = join(dir, e.name);
      out.push(path);
      if (e.kind === "dir" && p.expanded.has(path)) walk(path);
    }
  };
  walk(p.root ?? "");
  return out;
}

/** Whether the row of `path` is drawn: every folder above it is open and read. */
function drawn(path: string, p: Props): boolean {
  for (let at = path; ; at = dirname(at)) {
    const dir = dirname(at);
    if (!p.dirs[dir]?.entries?.some((e) => join(dir, e.name) === at)) return false;
    if (dir === (p.root ?? "")) return true;
    if (!dir || !p.expanded.has(dir)) return false;
  }
}

/** `at`: how many rows of the tree are above this folder's own. */
function Level({ dir, depth, at, p }: { dir: string; depth: number; at: number; p: Drawing }) {
  const st = p.dirs[dir];
  const { win } = p;
  // A line of words in the list starts where the rows' icons start; at the top level there is nothing to line up with.
  const notePad = depth ? 24 + inset(depth) : 8;
  if (!st) return null;
  if (!st.entries && !st.error) return <div class="tree-note" style={{ paddingLeft: notePad }}><Spinner color="var(--muted)" /></div>;
  // In a long tree, the rows out of sight are one empty block as tall as they are. A folder is drawn when anything in it is.
  let row = at + (st.error ? 1 : 0), left = 0;
  const kept = (path: string, isOpen: boolean) => [p.stop, p.keep].some((k) => k && (k === path || (isOpen && k.startsWith(`${path}/`))));
  const room = (key: string) => { const h = win.room(left, false); left = 0; return <div key={`skip:${key}`} aria-hidden="true" style={{ height: `${h}px` }} />; };
  return (
    <>
      {st.error && <div class="tree-note" style={{ paddingLeft: notePad }}>
        <span role="status">{st.entries ? "Showing last loaded files. " : ""}{st.error}</span>
        {dir && p.onRetry && <Button size="sm" kind="ghost" label={`Retry reading ${dir}`} onClick={() => p.onRetry?.(dir)}>Retry</Button>}
      </div>}
      {st.entries?.flatMap((e, i, all) => {
        const path = join(dir, e.name);
        const isDir = e.kind === "dir";
        const open = isDir && p.expanded.has(path);
        const first = row, size = 1 + (open ? p.sizes.get(path) ?? 0 : 0);
        row += size;
        const end = win.long && i === all.length - 1;
        if (win.long && (first >= win.to || row <= win.from) && !kept(path, open)) { left += size; return end ? [room("end")] : []; }
        return [
          win.long && left > 0 && room(first >= win.from && first < win.to ? "in" : path),
          <div key={path}>
            <button type="button" class="trow" role="treeitem" aria-level={depth + 1} aria-posinset={i + 1} aria-setsize={all.length} data-path={path} tabIndex={path === p.stop ? 0 : -1} aria-expanded={isDir ? open : undefined} aria-current={path === p.active || (isDir && path === p.selectedDir && !p.active) ? "true" : undefined}
              style={{ paddingLeft: 8 + inset(depth) }} onClick={(e) => (isDir ? (p.onToggle(path), p.onSelectDir(path)) : p.onBeside && (e.metaKey || e.ctrlKey) ? p.onBeside(path) : p.onOpen(path))} title={path}>
              <span class="chev">{isDir && <Icon name={open ? "down" : "right"} size={10} />}</span>
              <Icon name={isDir ? "folder" : fileIcon(e.name)} size={14} />
              <span class="t"><FileName name={e.name} current={path === p.active} /></span>
              {p.marks && <GitMark path={path} open={open} marks={p.marks} />}
              {p.dirty.has(path) && <span class="dirty" aria-label="Unsaved changes" />}
            </button>
            {open && <div class="tree-kids" style={{ "--guide-x": `${13 + inset(depth)}px` }}>
              {p.dirs[path]?.loading && !p.dirs[path]?.entries ? <div class="tree-note" style={{ paddingLeft: 24 + inset(depth + 1) }}><Spinner color="var(--muted)" /></div> : <Level dir={path} depth={depth + 1} at={first + 1} p={p} />}
            </div>}
          </div>,
          end && room("end"),
        ];
      })}
      {!st.error && st.entries?.length === 0 && <div class="tree-note" style={{ paddingLeft: notePad }}>Empty folder</div>}
    </>
  );
}

/** The word for a changed file, and for a closed folder how many changed files it holds. */
function GitMark({ path, open, marks }: { path: string; open: boolean; marks: TreeMarks }) {
  const word = marks.files.get(path), inside = open ? 0 : marks.folders.get(path) ?? 0;
  if (word) return <span class={`gmark ${word}`}><span class="sr-only">, </span>{word}</span>;
  return inside ? <span class="gmark"><span class="sr-only">, </span><span aria-hidden="true">{inside}</span><span class="sr-only">{inside} changed inside</span></span> : null;
}

/** The path a key moves the keyboard to, if it does. Moving leaves opening files and toggling folders to activation. */
function treeKey(e: JSX.TargetedKeyboardEvent<HTMLDivElement>, p: Pick<Props, "dirs" | "expanded" | "onToggle" | "root">): string | undefined {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  if (!(e.target instanceof HTMLButtonElement)) return;
  const path = e.target.dataset.path;
  const rows = treePaths(p), current = path ? rows.indexOf(path) : -1;
  if (current === -1 || !path) return;
  e.preventDefault();
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    const expanded = e.target.getAttribute("aria-expanded");
    if (e.key === "ArrowRight") {
      if (expanded === "false") p.onToggle(path);
      const child = expanded === "true" ? rows[current + 1] : undefined;
      return child && dirname(child) === path ? child : undefined;
    }
    if (expanded === "true") p.onToggle(path);
    else return dirname(path) === (p.root ?? "") ? undefined : dirname(path);
    return;
  }
  return rows[e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : current + (e.key === "ArrowDown" ? 1 : -1)];
}

/** Type the first letters of a name to go to it, as in a file list everywhere else. The letters typed within half a second are one word. */
const typed = createTypeahead();
function typedRow(e: JSX.TargetedKeyboardEvent<HTMLDivElement>, p: Pick<Props, "dirs" | "expanded" | "root">): string | undefined {
  const ch = e.defaultPrevented || e.repeat || e.keyCode === 229 ? null : typeaheadChar(e), path = (e.target as HTMLElement).dataset?.path;
  if (ch === null || !path) return;
  const rows = treePaths(p), to = matchTypeahead(rows.map(basename), typed.push(ch), rows.indexOf(path));
  if (to < 0) return;
  e.preventDefault();
  return rows[to];
}

export const Tree = memo(function Tree(p: Props) {
  // The tree is one Tab stop however many files it lists: the row last focused, else the open file's, else the first.
  const { root = "", place } = p;
  const [at, setAt] = useState<string | null>(place?.at ?? null), was = useRef(p.active);
  /** The list came back with no place of its own to go to, or the open file changed: its row is brought into sight once it is drawn (its folder may still be read), unless the person scrolls first. */
  const show = useRef<string | null>(place ? null : p.active);
  useEffect(() => { if (was.current !== p.active) { was.current = p.active; show.current = p.active; setAt(null); } }, [p.active]);
  if (place) place.at = at;
  const first = p.dirs[root]?.entries?.[0]?.name;
  const stop = [at, p.active].find((path) => path !== null && drawn(path, p)) ?? (first && join(root, first));
  const box = useRef<HTMLDivElement>(null);
  const rowOf = (path: string | undefined) => (path === undefined ? null : box.current?.querySelector<HTMLElement>(`.trow[data-path="${CSS.escape(path)}"]`) ?? null);
  const { dirs, expanded, onToggle } = p;
  const pressed = useFolds(box, (path) => !expanded.has(path) ? "" : dirs[path]?.entries ? `files:${dirs[path].entries.length}` : dirs[path]?.error ? "error" : "reading");
  p = { ...p, onToggle: (path) => { pressed(path); onToggle(path); } };
  const sizes = treeSizes(p, root);
  /** Where the keyboard goes once the row is drawn: one the arrows reached, or the row that had it when others took their places. */
  const next = useRef<{ path: string; scroll: boolean }>();
  const win = useRowWindow(box, { count: sizes.get(root) ?? 0, over: LONG_TREE, guess: ROW_SIZE, measure: measureRow,
    onLeave: () => { const path = (document.activeElement as HTMLElement | null)?.dataset?.path; if (path && box.current?.contains(document.activeElement)) next.current ??= { path, scroll: false }; } });
  useListPlace(box, place, rowOf);
  useLayoutEffect(() => {
    const to = next.current, row = rowOf(to?.path);
    if (!to || !row) return;
    next.current = undefined;
    if (document.activeElement !== row) row.focus({ preventScroll: !to.scroll });
  });
  useEffect(() => {
    const row = show.current && !next.current ? rowOf(show.current) : null;
    if (!row) return;
    show.current = null;
    row.scrollIntoView?.({ block: "nearest" });
  });
  const onKey = (e: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
    const on = (e.target as HTMLElement).dataset?.path;
    if (p.onTrash && on && !e.defaultPrevented && !e.repeat && !e.altKey && !e.shiftKey && !e.ctrlKey && (e.metaKey ? isApplePlatform() && e.key === "Backspace" : e.key === "Delete")) { e.preventDefault(); p.onTrash(on); return; }
    const path = treeKey(e, p) ?? typedRow(e, p);
    if (path === undefined) return;
    const row = rowOf(path);
    if (row) row.focus();
    else { next.current = { path, scroll: true }; setAt(path); }
  };
  return <div ref={box} class="tree" role="tree" aria-label={p.label ?? "Files"} onKeyDown={onKey} onWheel={() => { show.current = null; }}
    onFocusIn={e => { const path = (e.target as HTMLElement).dataset.path; if (path) setAt(path); }} data-mini-region="file-tree/list" data-mini-region-label="File list"><Level dir={root} depth={0} at={0} p={{ ...p, keep: p.keep ?? place?.seek, stop, win, sizes }} /></div>;
});
