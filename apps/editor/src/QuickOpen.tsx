import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { EmptyPanel, Icon, Kbd, formatShortcut, useFocusScope, useExit } from "@mini/kit";
import { fileIcon } from "./fileIcon";
import { placesInText } from "@mini/kit/src/places";
import { useGiveBack } from "./keyboard";
import { FileName } from "./fileName";
import { findFiles, type FileHit } from "./lineRef";
import { compareIn } from "./history/compare";
import { commitIdIn } from "./history/model";
import { basename, dirname } from "./paths";

/** Nothing found: with only a line typed, what is missing is an open file, or the number. */
const noMatch = (typed: string, open: boolean): string => {
  const line = /^\s*:(\d*)/.exec(typed);
  if (!line) return `No file matches “${typed}”.`;
  return !open ? "Open a file first, then type : and a line number." : line[1] ? `No file matches “${typed}”.` : "Type a line number after the colon.";
};

function Hl({ text, pos, offset }: { text: string; pos: Set<number>; offset: number }) {
  const out: preact.ComponentChild[] = [];
  let run = "", on = false;
  const flush = () => { if (run) out.push(on ? <b>{run}</b> : run); run = ""; };
  for (let i = 0; i < text.length; i++) { const h = pos.has(i + offset); if (h !== on) { flush(); on = h; } run += text[i]; }
  flush();
  return <>{out}</>;
}

/**
 * `held`: the folder was taken back on Mini's map (accessTaken.ts `folderTakenLine`), so the list shows that one calm line with
 * Open in Library (`onLibrary`) in place of the folder's index. The open tabs need no read of the folder, so they are still
 * listed under it and can be picked as usual; nothing else is.
 * `current`: the file in front, which ":12" goes to. A place in what was typed or pasted ("src/a.ts:12", lineRef.ts) goes with the file.
 */
export function QuickOpen({ files, open, current, truncated, loading, error, onRetry, onNames, onCommit, held, onLibrary, onPlaces, onPick, onBeside, onClose }: { files: string[]; open: string[]; current?: { path: string; name: string }; truncated: boolean; loading: boolean; error?: string; onRetry?(): void; /** Find a name in the project instead (Labs): "@" as the first letter. */ onNames?(q: string): void; /** The commit with a pasted id, or two points to compare ("compare main") (Labs, ./history): its line in the list, or null where there is none. */ onCommit?(id: string): Promise<{ title: string; sub: string; go(): void } | null>; held?: string; onLibrary?(): void; /** Several lines were pasted that name places in files (./pasted): list those instead. */ onPlaces?(text: string): void; onPick(p: string, at?: { line: number; column?: number }): void; /** Keep it beside the file being edited (Labs): ⌘/Ctrl with Enter or a press. */ onBeside?(p: string): void; onClose(): void }) {
  const [q, setQ] = useState("");
  const [i, renderSelection] = useState(0);
  const selection = useRef(0);
  const setI = (next: number) => { selection.current = next; renderSelection(next); };
  const changeQuery = (next: string) => { if (next.startsWith("@")) onNames?.(next.slice(1)); setQ(next); setI(0); };
  const input = useRef<HTMLInputElement>(null);
  const picked = useRef(false);
  const dismissed = useRef(false);
  const dismiss = () => {
    if (dismissed.current) return;
    dismissed.current = true;
    onClose();
  };
  const composing = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  // Tab stays in the panel (it used to walk on into the page behind it, where Escape no longer closed the panel).
  const root = useRef<HTMLDivElement>(null);
  useExit(root);
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useEffect(() => { input.current?.focus(); }, []);
  const currentPath = current?.path;
  const results = useMemo((): FileHit[] => {
    // While held, only the open tabs: the folder's index is stale and is not read again until the folder is put back.
    const pool = held ? open : files;
    if (q.trim()) return findFiles(pool, q, currentPath);
    if (held) return open.map((path) => ({ path, score: 0, positions: [] as number[] }));
    const seen = new Set(open);
    return [...open, ...files.filter((f) => !seen.has(f)).slice(0, 30)].map((path) => ({ path, score: 0, positions: [] as number[] }));
  }, [q, files, open, held, currentPath]);
  const id = onCommit ? commitIdIn(q) ?? (compareIn(q) ? q.trim() : null) : null, [commit, setCommit] = useState<{ id: string; title: string; sub: string; go(): void } | null>(null), hit = commit && commit.id === id ? commit : null;
  useEffect(() => {
    if (!id || !onCommit) return;
    let here = true;
    const t = setTimeout(() => { void onCommit(id).then((c) => { if (here) setCommit(c && { ...c, id }); }); }, 120);
    return () => { here = false; clearTimeout(t); };
  }, [id, !!onCommit]);
  // A commit stands alone under what was pasted: no file is called that, or it is listed below.
  const total = results.length + (hit ? 1 : 0), first = hit ? 1 : 0;
  const selected = Math.min(i, total - 1);
  const activeId = selected >= 0 ? `${listId}-${selected}` : undefined;
  const activePath = results[selected - first]?.path;
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [activeId, activePath]);

  // How many files match, said once the typing pauses; the row the arrow keys are on is read by itself.
  const [found, setFound] = useState("");
  const asked = q.trim(), count = results.length, waiting = !held && (loading || !!error);
  useEffect(() => {
    if (!asked || waiting) return;
    const t = setTimeout(() => setFound(hit ? hit.title : count === 0 ? "No matching files" : count === 1 ? "1 matching file" : `${count} matching files`), 500);
    return () => clearTimeout(t);
  }, [asked, count, waiting, !!hit]);

  const pick = ({ path, line, column }: FileHit, e: MouseEvent | KeyboardEvent) => {
    // If typing reached the input before the menu repainted, the old row is not a reviewed result.
    if (dismissed.current || picked.current || composing.current || input.current?.value !== q) return;
    picked.current = true;
    if (onBeside && (e.metaKey || e.ctrlKey)) onBeside(path); else if (line) onPick(path, { line, ...(column ? { column } : {}) }); else onPick(path);
  };
  // A field drops the line breaks of what is pasted, so a trace or a log is caught before that.
  const paste = (e: ClipboardEvent) => {
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!onPlaces || !/\S.*[\r\n]\s*\S/.test(text) || !placesInText(text).places.length) return;
    e.preventDefault();
    onPlaces(text);
  };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
    const index = Math.min(selection.current, total - 1);
    if (e.key === "Escape") { e.preventDefault(); dismiss(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setI(Math.max(0, Math.min(total - 1, index + 1))); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setI(Math.max(0, index - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (e.repeat) return; if (hit && index === 0) { hit.go(); return; } const r = results[index - first]; if (r) pick(r, e); }
  };

  return (
    <>
      <div class="qo-scrim" onClick={dismiss} />
      <div ref={root} class="qo" role="dialog" aria-label="Quick open" onKeyDown={key}>
        <div class="qo-in"><Icon name="file" size={14} /><input ref={input} role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={activeId} aria-label="Go to file" placeholder="File name, or name:12 for line 12" value={q} onPaste={paste} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(e) => { composing.current = false; changeQuery(e.currentTarget.value); }} onInput={(e) => changeQuery(e.currentTarget.value)} /></div>
        {held && <EmptyPanel size="compact" icon="lock" title={held} attrs={{ "data-access-taken": "quick-open" }} action={onLibrary ? { label: "Open in Library", onClick: onLibrary } : undefined} />}
        <div class="sr-only" role="status">{found}</div>
        <div ref={list} class="qo-list" id={listId} role="listbox" aria-label="Files">
          {/* biome-ignore lint/a11y/useFocusableInteractive: the field keeps the focus, as for the files below */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: Enter in the field opens it */}
          {hit && <div class="res" role="option" id={`${listId}-0`} aria-selected={selected === 0} title={hit.title} onMouseMove={() => setI(0)} onClick={hit.go}><Icon name="history" size={14} /><span class="n said">{hit.title}</span><span class="at num">{hit.sub}</span></div>}
          {results.map((r, k) => {
            const n = k + first;
            const name = r.path === current?.path ? current.name : basename(r.path), dir = dirname(r.path), off = r.path.length - name.length;
            const pos = new Set(r.positions);
            return (
              <div key={r.path} class="res" role="option" title={r.path} id={`${listId}-${n}`} aria-selected={n === selected} onMouseMove={() => setI(n)} onClick={(e) => pick(r, e)}>
                <Icon name={fileIcon(name)} size={14} />
                <span class="n"><FileName name={name} part={(text, at) => <Hl text={text} pos={pos} offset={off + at} />} /></span>
                {dir && <span class="d"><bdi><Hl text={dir} pos={pos} offset={0} /></bdi></span>}
                {r.line && <span class="at num">Line {r.line}</span>}
              </div>
            );
          })}
          {!held && error && <EmptyPanel size="compact" kind="error" title="Could not index workspace files" body={error}
            action={onRetry ? { label:"Retry file index", icon:"refresh", onClick:() => { input.current?.focus(); onRetry(); } } : undefined} />}
          {/* Said under the open tabs too: until the list is built they looked like the only files there are. */}
          {!held && !error && !hit && (loading || !results.length) && <EmptyPanel size="inline" icon={null} title={loading ? "Indexing files…" : noMatch(q, !!current)} />}
          {held && !results.length && q.trim() && <EmptyPanel size="inline" icon={null} title={`No open file matches “${q}”.`} />}
          {!held && truncated && <EmptyPanel size="inline" icon={null} title={`Only the first ${files.length.toLocaleString()} files are indexed.`} />}
        </div>
        {/* The two editor keys wait in the tooltip so the footer stays at three hints; Go to line is also in the path bar's More menu. */}
        <div class="qo-foot" title={`${formatShortcut("Mod+G")} go to line · ${formatShortcut("Mod+F")} find in this file`}><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> open {onBeside && <><Kbd>{formatShortcut("Mod+Enter")}</Kbd> beside </>}{onNames && <><Kbd>@</Kbd> find a name </>}<Kbd>esc</Kbd> close</div>
      </div>
    </>
  );
}
