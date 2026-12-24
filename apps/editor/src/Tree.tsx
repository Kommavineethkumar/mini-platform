import { FsEntry } from "@mini/sdk";
import { Button, Icon, Spinner } from "@mini/kit";
import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import { fileIcon } from "./fileIcon";
import { FileName } from "./fileName";
import { useFolds } from "./motion";
import { dirname, join } from "./paths";
import type { TreeMarks } from "./commit/model";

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
  /** What git says of the files (Labs, commit/): said in words on the row. */
  marks?: TreeMarks;
}

/** Whether the row of `path` is drawn: every folder above it is open and read. */
function drawn(path: string, p: Props): boolean {
  for (let at = path; ; at = dirname(at)) {
    const dir = dirname(at);
    if (!p.dirs[dir]?.entries?.some((e) => join(dir, e.name) === at)) return false;
    if (!dir) return true;
    if (!p.expanded.has(dir)) return false;
  }
}

function Level({ dir, depth, p }: { dir: string; depth: number; p: Props & { stop?: string } }) {
  const st = p.dirs[dir];
  // A line of words in the list starts where the rows' icons start; at the top level there is nothing to line up with.
  const notePad = dir ? 24 + inset(depth) : 8;
  if (!st) return null;
  if (!st.entries && !st.error) return <div class="tree-note" style={{ paddingLeft: notePad }}><Spinner color="var(--muted)" /></div>;
  return (
    <>
      {st.error && <div class="tree-note" style={{ paddingLeft: notePad }}>
        <span role="status">{st.entries ? "Showing last loaded files. " : ""}{st.error}</span>
        {dir && p.onRetry && <Button size="sm" kind="ghost" label={`Retry reading ${dir}`} onClick={() => p.onRetry?.(dir)}>Retry</Button>}
      </div>}
      {st.entries?.map((e, i, all) => {
        const path = join(dir, e.name);
        const isDir = e.kind === "dir";
        const open = isDir && p.expanded.has(path);
        return (
          <div key={path}>
            <button type="button" class="trow" role="treeitem" aria-level={depth + 1} aria-posinset={i + 1} aria-setsize={all.length} data-path={path} tabIndex={path === p.stop ? 0 : -1} aria-expanded={isDir ? open : undefined} aria-current={path === p.active || (isDir && path === p.selectedDir && !p.active) ? "true" : undefined}
              style={{ paddingLeft: 8 + inset(depth) }} onClick={(e) => (isDir ? (p.onToggle(path), p.onSelectDir(path)) : p.onBeside && (e.metaKey || e.ctrlKey) ? p.onBeside(path) : p.onOpen(path))} title={path}>
              <span class="chev">{isDir && <Icon name={open ? "down" : "right"} size={10} />}</span>
              <Icon name={isDir ? "folder" : fileIcon(e.name)} size={14} />
              <span class="t"><FileName name={e.name} /></span>
              {p.marks && <GitMark path={path} open={open} marks={p.marks} />}
              {p.dirty.has(path) && <span class="dirty" aria-label="Unsaved changes" />}
            </button>
            {open && <div class="tree-kids" style={{ "--guide-x": `${13 + inset(depth)}px` }}>
              {p.dirs[path]?.loading && !p.dirs[path]?.entries ? <div class="tree-note" style={{ paddingLeft: 24 + inset(depth + 1) }}><Spinner color="var(--muted)" /></div> : <Level dir={path} depth={depth + 1} p={p} />}
            </div>}
          </div>
        );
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

function moveTreeFocus(e: JSX.TargetedKeyboardEvent<HTMLDivElement>, toggle: Props["onToggle"]): void {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  if (!(e.target instanceof HTMLButtonElement)) return;
  // Only expanded rows are mounted. Moving focus leaves opening files and toggling folders to activation.
  const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="treeitem"]')];
  const current = rows.indexOf(e.target);
  const path = e.target.dataset.path;
  if (current === -1 || !path) return;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    const expanded = e.target.getAttribute("aria-expanded");
    if (e.key === "ArrowRight") {
      if (expanded === "false") toggle(path);
      else if (expanded === "true") {
        const firstChild = rows[current + 1];
        const childPath = firstChild?.dataset.path;
        if (childPath && dirname(childPath) === path) firstChild.focus();
      }
    } else if (expanded === "true") toggle(path);
    else {
      const parent = dirname(path);
      if (parent) rows.find(row => row.dataset.path === parent)?.focus();
    }
    return;
  }
  const next = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : current + (e.key === "ArrowDown" ? 1 : -1);
  e.preventDefault();
  rows[next]?.focus();
}

export const Tree = memo(function Tree(p: Props) {
  // The tree is one Tab stop however many files it lists: the row last focused, else the open file's, else the first.
  const [at, setAt] = useState<string | null>(null);
  useEffect(() => { setAt(null); }, [p.active]);
  const first = p.dirs[""]?.entries?.[0]?.name;
  const stop = [at, p.active].find((path) => path !== null && drawn(path, p)) ?? first;
  const root = useRef<HTMLDivElement>(null);
  const { dirs, expanded, onToggle } = p;
  const pressed = useFolds(root, (path) => !expanded.has(path) ? "" : dirs[path]?.entries ? `files:${dirs[path].entries.length}` : dirs[path]?.error ? "error" : "reading");
  p = { ...p, stop, onToggle: (path) => { pressed(path); onToggle(path); } } as Props;
  return <div ref={root} class="tree" role="tree" aria-label="Files" onKeyDown={e => moveTreeFocus(e, p.onToggle)}
    onFocusIn={e => { const path = (e.target as HTMLElement).dataset.path; if (path) setAt(path); }} data-mini-region="file-tree/list" data-mini-region-label="File list"><Level dir="" depth={0} p={p} /></div>;
});
