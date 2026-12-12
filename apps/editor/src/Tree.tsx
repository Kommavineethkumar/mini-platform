import { FsEntry } from "@mini/sdk";
import { Icon, Spinner } from "@mini/kit";
import type { JSX } from "preact";
import { memo } from "preact/compat";
import { join } from "./paths";

export interface DirState { entries?: FsEntry[]; loading?: boolean; error?: string }

interface Props {
  dirs: Record<string, DirState>;
  expanded: Set<string>;
  active: string | null;
  dirty: Set<string>;
  selectedDir: string;
  onToggle(path: string): void;
  onOpen(path: string): void;
  onSelectDir(path: string): void;
}

function Level({ dir, depth, p }: { dir: string; depth: number; p: Props }) {
  const st = p.dirs[dir];
  if (!st) return null;
  if (st.error) return <div class="tree-note" style={{ paddingLeft: 12 + depth * 14 }}>{st.error}</div>;
  if (!st.entries) return <div class="tree-note" style={{ paddingLeft: 12 + depth * 14 }}><Spinner /></div>;
  return (
    <>
      {st.entries.map((e) => {
        const path = join(dir, e.name);
        const isDir = e.kind === "dir";
        const open = isDir && p.expanded.has(path);
        return (
          <div key={path}>
            <button type="button" class="trow" role="treeitem" aria-expanded={isDir ? open : undefined} aria-current={path === p.active || (isDir && path === p.selectedDir && !p.active) ? "true" : undefined}
              style={{ paddingLeft: 8 + depth * 14 }} onClick={() => (isDir ? (p.onToggle(path), p.onSelectDir(path)) : p.onOpen(path))} title={path}>
              <span class="chev">{isDir && <Icon name={open ? "down" : "right"} size={10} />}</span>
              <Icon name={isDir ? "folder" : "file"} size={14} />
              <span class="t">{e.name}</span>
              {p.dirty.has(path) && <span class="dirty" aria-label="Unsaved changes" />}
            </button>
            {open && (p.dirs[path]?.loading && !p.dirs[path]?.entries ? <div class="tree-note" style={{ paddingLeft: 30 + depth * 14 }}><Spinner /></div> : <Level dir={path} depth={depth + 1} p={p} />)}
          </div>
        );
      })}
      {st.entries.length === 0 && <div class="tree-note" style={{ paddingLeft: 12 + depth * 14 }}>Empty folder</div>}
    </>
  );
}

function moveTreeFocus(e: JSX.TargetedKeyboardEvent<HTMLDivElement>): void {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
  if (!(e.target instanceof HTMLButtonElement)) return;
  // Only expanded rows are mounted. Moving focus leaves opening files and toggling folders to activation.
  const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="treeitem"]')];
  const current = rows.indexOf(e.target);
  if (current === -1) return;
  const next = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : current + (e.key === "ArrowDown" ? 1 : -1);
  e.preventDefault();
  rows[next]?.focus();
}

export const Tree = memo(function Tree(p: Props) {
  return <div class="tree" role="tree" aria-label="Files" onKeyDown={moveTreeFocus} data-mini-region="file-tree/list" data-mini-region-label="File list"><Level dir="" depth={0} p={p} /></div>;
});
