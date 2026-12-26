import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { EmptyPanel, Icon, Kbd, formatShortcut, isApplePlatform, useFocusScope, useExit } from "@mini/kit";
import { fileIcon } from "./fileIcon";
import { placesInText } from "@mini/kit/src/places";
import { withProject } from "./desk/DeskViews";
import { OfProject } from "./desk/FindViews";
import type { Finding } from "./desk/finding";
import { useGiveBack } from "./keyboard";
import { FileName } from "./fileName";
import { filesFirst, findFiles, type FileHit } from "./lineRef";
import { basename, dirname } from "./paths";

/** Open the row's file in its own project. */
const THERE = "Mod+Alt+Enter";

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
 * `desk`: the projects of the workspace (Labs, ./desk/finding.ts): the files of the one shown come first, and a file of another says so.
 * `current`: the file in front, which ":12" goes to. A place in what was typed or pasted ("src/a.ts:12", lineRef.ts) goes with the file.
 */
export function QuickOpen({ files, open, current, truncated, loading, error, onRetry, onNames, held, onLibrary, onPlaces, onNew, onPick, onBeside, desk, onClose }: { files: string[]; open: string[]; current?: { path: string; name: string }; truncated: boolean; loading: boolean; error?: string; onRetry?(): void; /** Find a name in the project instead (Labs): "@" as the first letter. */ onNames?(q: string): void; held?: string; onLibrary?(): void; /** Several lines were pasted that name places in files (./pasted): list those instead. */ onPlaces?(text: string): void; /** Make the file that was looked for and is not there. */ onNew?(name: string): void; onPick(p: string, at?: { line: number; column?: number }): void; /** Keep it beside the file being edited (Labs): ⌘/Ctrl with Enter or a press. */ onBeside?(p: string): void; desk?: Finding; onClose(): void }) {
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
  const mine = desk?.mine;
  const results = useMemo((): FileHit[] => {
    // While held, only the open tabs: the folder's index is stale and is not read again until the folder is put back.
    const pool = held ? open : files;
    if (q.trim()) return findFiles(pool, q, currentPath, undefined, mine);
    if (held) return open.map((path) => ({ path, score: 0, positions: [] as number[] }));
    return filesFirst(files, open, undefined, mine).map((path) => ({ path, score: 0, positions: [] as number[] }));
  }, [q, files, open, held, currentPath, mine]);
  /** What was typed, when it can be the name of a new file: not a line, a name to find or a folder. */
  const fresh = /^[^@:]+$/.test(q.trim()) && !/[\\/]$/.test(q.trim()) ? q.trim() : "";
  const selected = Math.min(i, results.length - 1);
  const activeId = selected >= 0 ? `${listId}-${selected}` : undefined;
  const activePath = results[selected]?.path;
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [activeId, activePath]);

  // How many files match, said once the typing pauses; the row the arrow keys are on is read by itself.
  const [found, setFound] = useState("");
  const asked = q.trim(), count = results.length, waiting = !held && (loading || !!error);
  useEffect(() => {
    if (!asked || waiting) return;
    const t = setTimeout(() => setFound(count === 0 ? "No matching files" : count === 1 ? "1 matching file" : `${count} matching files`), 500);
    return () => clearTimeout(t);
  }, [asked, count, waiting]);

  /** `there`: in the project the file is in, for one of another project. Mini goes there with it. */
  const pick = ({ path, line, column }: FileHit, e: MouseEvent | KeyboardEvent, there = e.altKey && (e.metaKey || e.ctrlKey)) => {
    // If typing reached the input before the menu repainted, the old row is not a reviewed result.
    if (dismissed.current || picked.current || composing.current || input.current?.value !== q) return;
    picked.current = true;
    const of = there ? desk?.otherOf(path) : null;
    if (desk && of) { desk.openThere(of, path, line ? { line, ...(column ? { column } : {}) } : undefined); dismiss(); }
    else if (onBeside && (e.metaKey || e.ctrlKey)) onBeside(path); else if (line) onPick(path, { line, ...(column ? { column } : {}) }); else onPick(path);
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
    const index = Math.min(selection.current, results.length - 1);
    if (e.key === "Escape") { e.preventDefault(); dismiss(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setI(Math.max(0, Math.min(results.length - 1, index + 1))); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setI(Math.max(0, index - 1)); }
    else if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); setI(Math.max(0, Math.min(results.length - 1, index + (e.key === "PageDown" ? 10 : -10)))); }
    // On a button under the list (New file, Retry), Enter presses that button.
    else if (e.key === "Enter" && !(e.target as HTMLElement).closest("button")) { e.preventDefault(); if (e.repeat) return; const r = results[index]; if (r) pick(r, e); }
  };

  return (
    <>
      <div class="qo-scrim" aria-hidden="true" onClick={dismiss} />
      <div ref={root} class="qo" role="dialog" aria-label="Quick open" onKeyDown={key}>
        <div class="qo-in"><Icon name="file" size={14} /><input ref={input} role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={activeId} aria-label="Go to file" placeholder="File name, or name:12 for line 12" value={q} onPaste={paste} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(e) => { composing.current = false; changeQuery(e.currentTarget.value); }} onInput={(e) => changeQuery(e.currentTarget.value)} /></div>
        {held && <EmptyPanel size="compact" icon="lock" title={held} attrs={{ "data-access-taken": "quick-open" }} action={onLibrary ? { label: "Open in Library", onClick: onLibrary } : undefined} />}
        <div class="sr-only" role="status">{found}</div>
        <div ref={list} class="qo-list" id={listId} role="listbox" aria-label="Files">
          {results.map((r, n) => {
            const name = r.path === current?.path ? current.name : basename(r.path), dir = dirname(r.path), off = r.path.length - name.length;
            const pos = new Set(r.positions), of = desk?.otherOf(r.path);
            return (
              <div key={r.path} class="res" role="option" title={withProject(r.path, of ?? null)} data-of={of ? "" : undefined} aria-keyshortcuts={of ? `${isApplePlatform() ? "Meta" : "Control"}+Alt+Enter` : undefined} id={`${listId}-${n}`} aria-selected={n === selected} onMouseMove={() => setI(n)} onClick={(e) => pick(r, e)}>
                <Icon name={fileIcon(name)} size={14} />
                <span class="n"><FileName name={name} part={(text, at) => <Hl text={text} pos={pos} offset={off + at} />} /></span>
                {dir && <span class="d"><bdi><Hl text={dir} pos={pos} offset={0} /></bdi></span>}
                <OfProject of={of}>{of && n === selected ? (
                  // Not a stop of its own: the row says the key, and this is for the pointer.
                  <button type="button" class="desk-of-n desk-of-go" tabIndex={-1} aria-hidden="true" title={`Go to ${of.name || "its project"} and open it there`}
                    onClick={(e) => { e.stopPropagation(); pick(r, e, true); }}><span>Open in {of.name || "its project"}</span> <Kbd>{formatShortcut(THERE)}</Kbd></button>
                ) : undefined}</OfProject>
                {r.line && <span class="at num">Line {r.line}</span>}
              </div>
            );
          })}
          {!held && error && <EmptyPanel size="compact" kind="error" title="Could not index workspace files" body={error}
            action={onRetry ? { label:"Retry file index", icon:"refresh", onClick:() => { input.current?.focus(); onRetry(); } } : undefined} />}
          {/* Said under the open tabs too: until the list is built they looked like the only files there are. */}
          {!held && !error && (loading || !results.length) && <EmptyPanel size="inline" icon={null} title={loading ? "Indexing files…" : noMatch(q, !!current)}
            action={!loading && onNew && fresh ? { label: `New file “${fresh}”`, icon: "plus", onClick: () => { dismissed.current = true; onNew(fresh); } } : undefined} />}
          {held && !results.length && q.trim() && <EmptyPanel size="inline" icon={null} title={`No open file matches “${q}”.`} />}
          {!held && truncated && <EmptyPanel size="inline" icon={null} title={`Only the first ${files.length.toLocaleString()} files are indexed.`} />}
        </div>
        {/* The two editor keys wait in the tooltip so the footer stays at three hints; Go to line is also in the path bar's More menu. */}
        <div class="qo-foot" title={`${formatShortcut("Mod+G")} go to line · ${formatShortcut("Mod+F")} find in this file`}><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> open {onBeside && <><Kbd>{formatShortcut("Mod+Enter")}</Kbd> beside </>}{onNames && <><Kbd>@</Kbd> find a name </>}<Kbd>esc</Kbd> close</div>
      </div>
    </>
  );
}
