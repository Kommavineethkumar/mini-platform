/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the list, which has the focus */
// See how a file got here (Labs, `labsHistory`): files that changed, with counts, and what changed in the one the list is on. The body
// of a commit's page (CommitPage.tsx) and of Compare (ComparePage.tsx).
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { GitDiffFile } from "@mini/types";
import { Button, Empty, Icon, IconButton } from "@mini/kit";
import { DiffView } from "../DiffView";
import type { DiffRow } from "../diff";
import { fileIcon } from "../fileIcon";
import { FileName } from "../fileName";
import { fsx } from "../files";
import { basename, dirname, join } from "../paths";
import type { FileChange } from "./asks";
import { count, FILE_WORD, partsOf } from "./model";
import { Again, Busy, FileCounts, listKeys, Middle, useAnswer, useList, wrongWords } from "./parts";
import type { History } from "./useHistory";

/** Rows drawn at most. More files than this are counted, not listed. */
export const MOST_FILES = 2_000;
const wordOf = (f: GitDiffFile): string => (f.untracked ? "new" : f.oldPath ? "renamed" : f.status ? FILE_WORD[f.status] : "changed");

export function ChangedList({ history, repo, of, files, more = 0, sum, first, label, none, head, top, change, today: lineNow, at, note, shown, wide }: {
  history: History; repo: string;
  /** What is shown, in one string: the change of a file is asked again when it is another. */
  of: string;
  files: readonly GitDiffFile[];
  /** How many files there are besides these. */
  more?: number;
  sum: { additions: number; deletions: number };
  /** Begin at this file. */
  first?: string;
  /** Said of the list: "Files this commit changed". */
  label: string;
  /** In place of the list when it is empty. */
  none: ComponentChildren;
  head: ComponentChildren; top: ComponentChildren;
  change(f: GitDiffFile): Promise<FileChange>;
  /** Where line `line` of the newer side of `f` is in the file today. */
  today?(f: GitDiffFile, line: number): Promise<number>;
  /** The commit a file's own history begins at. */
  at?: string;
  /** Said over what changed in `f`. */
  note?(f: GitDiffFile): string | undefined;
  shown: boolean; wide: boolean;
}) {
  const [at_, setAt] = useState<string | null>(first ?? null), [reading, setReading] = useState(!wide && !!first);
  const list = useRef<HTMLDivElement>(null), root = useRef<HTMLDivElement>(null), body = useRef<HTMLElement>(null), id = useId();
  const i = Math.max(0, files.findIndex((f) => f.path === at_)), f = files[i], showsList = wide || !reading || !f;
  const wants = f && (wide || reading) && !f.binary ? f : undefined, key = wants ? `${of}\0${wants.path}` : null;
  const diff = useAnswer(key, () => change(f as GitDiffFile), 50);
  const path = f ? join(repo, f.path) : null, is = useAnswer(path, async () => { const st = await fsx.stat(path ?? "").catch(() => null); return !!st && st.exists !== false && st.kind === "file"; });
  const here = is.of === path ? is.got : undefined;
  const onScroll = useList(list, i, files.length, null);
  const step = useCallback((by: number) => { const to = files[Math.max(0, Math.min(files.length - 1, i + by))]; if (to) setAt(to.path); }, [files, i]);

  const ready = files.length > 0;
  useLayoutEffect(() => { if (shown && showsList) (ready ? list.current : root.current)?.focus({ preventScroll: true }); }, [ready, shown, showsList]);
  useLayoutEffect(() => { if (shown && !wide && reading) body.current?.focus({ preventScroll: true }); }, [shown, wide, reading]);
  useEffect(() => { body.current?.scrollTo?.({ top: 0, left: 0 }); }, [diff.of]);

  /** The file as it is today, at what changed first, wherever that is by now. */
  const openIt = async () => {
    if (!path || !f) return;
    let line = partsOf(diff.of === key ? diff.got?.rows ?? [] : [])[0]?.b;
    if (line && lineNow) try { line = await lineNow(f, line); } catch { /* the line as it was then is near enough */ }
    await history.openAt(path, line);
  };
  const read = () => { if (wide) body.current?.focus({ preventScroll: true }); else setReading(true); };
  const keys = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (e.key === "Escape" && !wide && reading) { e.preventDefault(); setReading(false); return; }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); step(e.key === "ArrowDown" ? 1 : -1); return; }
    if (e.target === list.current) listKeys(e, { at: i, count: files.length, list, to: (n) => setAt(files[n]?.path ?? null), enter: read });
  };
  const nothing = diff.of === key ? diff.got?.none : undefined, rows: DiffRow[] = diff.got?.rows ?? [], said = f && note?.(f);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the list, heard in one place
    <div ref={root} class="hi-page" tabIndex={-1} onKeyDown={keys}>
      {showsList && head}
      <div class="hi-sides">
        {showsList && (
          <div class="hi-list-side">
            {top}
            {files.length > 0 && <div class="hi-sum"><span>{more > 0 ? `The first ${files.length.toLocaleString("en-US")} of ${count(files.length + more, "file")}` : count(files.length, "file")}</span><FileCounts f={{ ...sum, binary: false }} /></div>}
            {files.length ? (
              <div ref={list} class="hi-list files" id={id} role="listbox" aria-label={label} tabIndex={0} aria-activedescendant={`${id}-${i}`} onScroll={onScroll}>
                {files.map((x, n) => (
                  <div key={x.path} id={`${id}-${n}`} class={`hi-file${x.status === "deleted" ? " gone" : ""}`} role="option" aria-selected={n === i} title={x.oldPath ? `${x.oldPath} → ${x.path}` : x.path} aria-label={`${x.path}, ${x.oldPath ? `renamed from ${x.oldPath}` : wordOf(x)}${x.binary ? "" : `, ${count(x.additions, "line")} added, ${x.deletions.toLocaleString("en-US")} removed`}`} onClick={() => { setAt(x.path); setReading(true); }}>
                    <Icon name={fileIcon(basename(x.path))} size={14} />
                    <span class="hi-file-n"><span class="n"><FileName name={basename(x.path)} /></span><span class="d">{dirname(x.path)}</span></span>
                    <FileCounts f={x} /><span class="hi-kind">{wordOf(x) === "changed" ? "" : wordOf(x)}</span>
                  </div>
                ))}
              </div>
            ) : none}
          </div>
        )}
        {(wide || reading) && f && (
          <div class="hi-read">
            <div class="hi-bar file">
              {!wide && <IconButton icon="left" label="Back to the list" onClick={() => setReading(false)} />}
              <span class="hi-path" title={f.path}><b><FileName name={basename(f.path)} /></b><span class="d">{f.oldPath ? `was ${f.oldPath}` : dirname(f.path)}</span></span>
              <FileCounts f={f} />
              <span class="hi-acts">
                <IconButton icon="up" label="Previous file" shortcut="Alt+ArrowUp" size={14} disabled={i <= 0} onClick={() => step(-1)} />
                <IconButton icon="down" label="Next file" shortcut="Alt+ArrowDown" size={14} disabled={i >= files.length - 1} onClick={() => step(1)} />
                {!f.untracked && <Button size="sm" kind="ghost" onClick={() => history.show({ kind: "file", path: join(repo, f.path), ...(at ? { at } : {}) }, { over: true })}>History</Button>}
                {here ? <Button size="sm" onClick={() => void openIt()}>Open the file</Button> : here === false && <span class="hi-quiet">Not in the folder now</span>}
              </span>
            </div>
            {said && <p class="hi-note">{said}</p>}
            <section ref={body} class="hi-body-pane" tabIndex={-1} aria-label={`What changed in ${basename(f.path)}`} aria-busy={!!key && diff.of !== key}>
              {f.binary ? <Middle><Empty icon="file" title="Its lines can't be shown" sub="It is a picture or another kind of file that has no lines, or it is very large." /></Middle>
                : diff.error && diff.of === key ? <Middle><Empty icon="warn" title="Can't show this change" sub={wrongWords(diff.error)} action={<Again of={diff.error} onClick={diff.again} />} /></Middle>
                : !diff.got ? <Busy label="Reading the change" />
                : nothing ? <Middle><Empty icon="file" title={nothing === "renamed" ? "Only its name changed" : nothing === "mode" ? "Only its permissions changed" : nothing === "same" ? "It reads the same now" : "The file is empty"} sub={f.oldPath ? `It was ${f.oldPath}.` : undefined} /></Middle>
                : <DiffView rows={rows} label={`What changed in ${basename(f.path)}`} note={diff.got.cut ? "This change is very long, so only its first part is shown." : undefined} />}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
