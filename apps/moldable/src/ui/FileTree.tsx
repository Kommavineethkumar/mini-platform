// A lazily loaded folder tree: a folder is listed the first time it is opened.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { DirEntry, Workspace } from "../services";
import { isFolderHeld } from "../accessTaken";
import { IGNORE_DIRS } from "../workspace";

interface Row { path: string; name: string; level: number; dir: boolean; size: number }

const sorted = (entries: DirEntry[]) =>
  entries.filter((e) => !(e.kind === "dir" ? IGNORE_DIRS.has(e.name) : e.name === ".DS_Store"))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1));

/** `held`: the workspace folder is taken back (accessTaken.ts); what was listed stays, and the rest is listed once it comes back. */
interface Props { ws: Workspace; selected?: string; held?: boolean; onSelect(path: string, size: number): void }

export function FileTree({ ws, selected, held, onSelect }: Props) {
  const [dirs, setDirs] = useState<Map<string, DirEntry[]>>(new Map());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [active, setActive] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const loaded = useRef(new Set<string>());

  const load = async (dir: string) => {
    if (loaded.current.has(dir)) return;
    loaded.current.add(dir);
    let entries: DirEntry[];
    try { entries = await ws.list(dir); }
    catch (e) {
      // Taken back: nothing was asked, and the folder is not shown as empty; opening it again once access comes back lists it.
      if (isFolderHeld(e)) { loaded.current.delete(dir); return; }
      entries = [];
    }
    setDirs((d) => new Map(d).set(dir, sorted(entries)));
  };
  useEffect(() => { void load(""); }, []);
  // Showing a file somewhere else (the Spotter, the size map) opens the folders above it.
  useEffect(() => {
    if (!selected) return;
    const parts = selected.split("/").slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join("/"));
    parts.forEach((d) => void load(d));
    setOpen((o) => new Set([...o, ...parts]));
    setActive(selected);
  }, [selected]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    const walk = (dir: string, level: number) => {
      for (const e of dirs.get(dir) ?? []) {
        const path = dir ? `${dir}/${e.name}` : e.name;
        out.push({ path, name: e.name, level, dir: e.kind === "dir", size: e.size });
        if (e.kind === "dir" && open.has(path)) walk(path, level + 1);
      }
    };
    walk("", 1);
    return out;
  }, [dirs, open]);

  const toggle = (path: string, on = !open.has(path)) => {
    if (on) void load(path);
    setOpen((o) => { const n = new Set(o); if (on) n.add(path); else n.delete(path); return n; });
  };
  const activate = (r: Row) => (r.dir ? toggle(r.path) : onSelect(r.path, r.size));
  const focusRow = (i: number) => root.current?.querySelectorAll<HTMLElement>('[role="treeitem"]')[Math.max(0, Math.min(rows.length - 1, i))]?.focus();

  const onKeyDown = (e: KeyboardEvent) => {
    const i = rows.findIndex((r) => r.path === (e.target as HTMLElement).dataset.path);
    const r = rows[i];
    if (!r) return;
    const parent = () => { for (let j = i - 1; j >= 0; j--) if (rows[j].level < r.level) return j; return i; };
    const handled = ({
      ArrowDown: () => focusRow(i + 1), ArrowUp: () => focusRow(i - 1), Home: () => focusRow(0), End: () => focusRow(rows.length - 1),
      ArrowRight: () => { if (r.dir) { if (open.has(r.path)) focusRow(i + 1); else toggle(r.path, true); } },
      ArrowLeft: () => { if (r.dir && open.has(r.path)) toggle(r.path, false); else focusRow(parent()); },
      Enter: () => activate(r), " ": () => activate(r),
    } as Record<string, () => void>)[e.key];
    if (handled) { e.preventDefault(); handled(); }
  };

  if (!rows.length) return <p class="sf-muted">{held ? "The folder's files show here once access comes back." : "This folder is empty."}</p>;
  const tabStop = rows.some((r) => r.path === active) ? active : rows[0].path;
  return (
    <div ref={root} role="tree" aria-label="Files" class="sf-tree" onKeyDown={onKeyDown}>
      {rows.map((r) => (
        <div key={r.path} role="treeitem" data-path={r.path} aria-level={r.level} aria-expanded={r.dir ? open.has(r.path) : undefined}
          aria-selected={r.path === selected} tabIndex={r.path === tabStop ? 0 : -1} class="sf-node" style={{ paddingLeft: 6 + (r.level - 1) * 14 }}
          onFocus={() => setActive(r.path)} onClick={() => activate(r)}>
          <Icon name={r.dir ? (open.has(r.path) ? "down" : "right") : "file"} size={12} />
          <span title={r.name}>{r.name}</span>
        </div>
      ))}
    </div>
  );
}
