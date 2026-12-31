/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list (or the field over it) keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the panel, from the list that has the focus */
// Changed since your last commit (Labs, `labsGitChanges`): the panel More or its shortcut opens over the text, in the look of
// Find in files. Files another app asked for (`show.changes`) come first, the rest behind one row. Review looks at them one after
// another (ReviewPane.tsx). A press opens a file at its first change; a deleted one shows what was in it, here. It writes nothing to git.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, formatShortcut, Icon, IconButton, Kbd, useExit, useFocusScope, Spinner, Waiting } from "@mini/kit";
import { fileIcon } from "../fileIcon";
import { useGiveBack } from "../keyboard";
import { useSwapped } from "../motion";
import { basename, dirname } from "../paths";
import { RepoChoice } from "../repos/RepoChoice";
import { useRepoDir } from "../repos/useRepoHere";
import { CommitDiff } from "./CommitDiff";
import { sameWords } from "./gitFeed";
import { type ChangedFile, filesLabel, kindWords, reviewable, totals } from "./model";
import type { GitChanges } from "./useGitChanges";

/** A longer list than this can be narrowed down by typing. */
const FILTER_FROM = 20;
/** Rows drawn at once; typing finds the rest. */
const MAX_ROWS = 500;
/** Stands for the row "Other changes" where a path would be: no file is called this. */
const FOLD = "\0others";

/** `unsaved`: an open file has edits that are not saved, which the list can't know of. */
export function ChangedFiles({ git, front, unsaved, onOpen, onLibrary, onCommit }: {
  git: GitChanges; front: string | null; unsaved: boolean;
  onOpen(file: ChangedFile): void;
  onLibrary(): void;
  /** On to the commit; undefined where the Editor has no place for that. */
  onCommit?: () => void;
}) {
  const dir = useRepoDir();
  const { why, look } = git, all = git.files, asked = git.asked?.paths.size ? git.asked.paths : null;
  const first = asked ? all.filter((f) => asked.has(f.path)) : [], split = first.length > 0 && first.length < all.length;
  const files = split ? [...first, ...all.filter((f) => !asked?.has(f.path))] : all;
  /** The row that opens the others, while they are behind it. */
  const [others, setOthers] = useState(false);
  const [q, setQ] = useState(""), [at, setAt] = useState<string | null>(front), [gone, setGone] = useState<ChangedFile | null>(null);
  const root = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), id = useId();
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useExit(root);
  useSwapped(root, gone?.path ?? "", ":scope > :not(.qo-in, .qo-foot)");

  const filter = files.length > FILTER_FROM || !!q, words = q.trim().toLowerCase();
  const found = words ? files.filter((f) => f.path.toLowerCase().includes(words) || f.from?.toLowerCase().includes(words)) : split && !others ? first : files, rows = found.slice(0, MAX_ROWS);
  const folded = split && !others && !words ? files.length - first.length : 0;
  // The choice stays on its file while the list moves under it.
  const i = folded && at === FOLD ? rows.length : Math.max(0, rows.findIndex((f) => f.path === at)), has = rows.length > 0;
  const nameAt = (n: number) => rows[n]?.path ?? (folded ? FOLD : null);
  const total = rows.length + (folded ? 1 : 0), same = asked && git.counted ? asked.size - first.length : 0;
  const loading = !git.listed && !why, sum = totals(files);

  // The keyboard is in the list, or in the field over it; in the panel itself while there is neither.
  useLayoutEffect(() => { if (!gone) (input.current ?? list.current ?? root.current)?.focus({ preventScroll: true }); }, [gone, filter, has || filter]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [i, rows.length]);

  const pick = (f: ChangedFile | undefined) => { if (!f) return; setAt(f.path); if (f.kind === "deleted") setGone(f); else onOpen(f); };
  const unfold = () => { setAt(files[first.length]?.path ?? null); setOthers(true); };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (gone) setGone(null); else if (q) setQ(""); else git.close(); return; }
    if (gone || !has || (e.target !== list.current && e.target !== input.current)) return;
    const typing = e.target === input.current;
    const page = Math.max(1, Math.floor((list.current?.clientHeight ?? 280) / 28) - 1);
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "PageDown" ? i + page : e.key === "PageUp" ? i - page : !typing && e.key === "Home" ? 0 : !typing && e.key === "End" ? total - 1 : null;
    if (to !== null) { e.preventDefault(); setAt(nameAt(Math.max(0, Math.min(total - 1, to)))); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) { if (i >= rows.length) unfold(); else pick(rows[i]); } }
  };

  const done = look.queue.length - look.left, checked = look.counted && (done > 0 || look.queue.some((f) => look.looked.has(f.path)));
  const active = has ? `${id}-${i}` : undefined;
  return (
    <>
      <div class="qo-scrim" aria-hidden="true" onClick={git.close} />
      <div ref={root} class="qo fif gitc" role="dialog" aria-label={gone ? `What was in ${gone.path}` : "Changed since your last commit"} tabIndex={-1} onKeyDown={key}>
        <div class="qo-in">
          {gone ? <IconButton icon="left" size={14} label="Back to the list" onClick={() => setGone(null)} /> : <Icon name="branch" size={14} />}
          <h2 title={gone?.path}>{gone ? basename(gone.path) : "Changed since your last commit"}</h2>
          {gone ? <span class="gitc-branch">Deleted</span> : git.listed && (dir ? <RepoChoice class="gitc-branch" branch={git.branch ?? "No branch"} /> : <span class="gitc-branch" title={git.branch ? `The branch you are on: ${git.branch}` : undefined}><Icon name="branch" size={12} style={{ flex: "none" }} /><span class="gitc-name">{git.branch ?? "No branch"}</span></span>)}
        </div>
        {gone ? <div class="gitc-gone"><CommitDiff git={git} path={gone.path} name={basename(gone.path)} stamp="" /></div> : <>
          {filter && <div class="qo-in"><Icon name="search" size={14} /><input ref={input} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={active} aria-label="Find a changed file" placeholder="Type part of a file's name" value={q} spellcheck={false} autocomplete="off" onInput={(e) => { setQ(e.currentTarget.value); setAt(null); }} /></div>}
          <div class="fif-status" role="status">
            {files.length > 0 && <>{filesLabel(files.length)}{sum && <> <span class="num"><span class="add">+{sum.added.toLocaleString("en-US")}</span> <span class="del">−{sum.removed.toLocaleString("en-US")}</span></span></>}{checked && <span class="gitc-done">{look.left ? `${done} of ${look.queue.length} looked at` : "All looked at"}</span>}{unsaved && ". Edits you have not saved are not in here."}</>}
            {same > 0 && files.length > 0 && <div>{sameWords(same, first.length > 0)}</div>}
          </div>
          <span class="sr-only" role="status">{!words || loading ? "" : has ? `${filesLabel(found.length)} found` : `No changed file matches “${q.trim()}”.`}</span>
          {loading && <Waiting class="gitc-wait"><Spinner size={14} color="var(--muted)" label="Reading what changed" /></Waiting>}
          {why && <EmptyPanel size="compact" icon={why.kind === "access" ? "lock" : why.kind === "failed" ? "warn" : "info"} title={why.words}
            action={why.kind === "access" ? { label: "Open in Library", onClick: onLibrary } : why.kind === "failed" ? { label: "Try again", onClick: () => void git.refresh() } : undefined} />}
          {git.listed && !why && !files.length && <EmptyPanel size="compact" icon="check" title="Nothing has changed since your last commit" />}
          {words && !has && <EmptyPanel size="inline" icon={null} title={`No changed file matches “${q.trim()}”.`} />}
          {has && <div ref={list} class="qo-list" id={id} role="listbox" aria-label="Changed files" tabIndex={filter ? -1 : 0} aria-activedescendant={active}>
            {split && !words && <div class="gitc-head" role="presentation">{git.asked?.title ?? "What you came to see"}</div>}
            {rows.map((f, n) => {
              const tick = look.looked.get(f.path);
              const name = basename(f.path.replace(/\/$/, "")), dir = dirname(f.path.replace(/\/$/, "")), here = f.path === front, kind = kindWords(f);
              const count = f.added === undefined ? "" : `, ${f.added} added, ${f.removed ?? 0} removed`;
              const row = (
                <div key={f.path} id={`${id}-${n}`} class={`fif-file pick${f.kind === "deleted" ? " gone" : ""}`} role="option" aria-selected={n === i} aria-label={`${f.path}, ${kind}${here ? ", the file you are in" : ""}${count}${tick === "looked" ? ", looked at" : tick ? ", changed since you looked" : ""}`} title={f.path} onMouseMove={() => { if (n !== i) setAt(f.path); }} onClick={() => pick(f)}>
                  <Icon name={f.kind === "folder" ? "folder" : fileIcon(name)} size={14} /><span class="n">{name}</span><span class="d">{dir}</span>
                  {here && <span class="gitc-here">This file</span>}
                  <span class="gitc-kind" data-kind={f.kind}>{tick === "moved" ? "Changed since you looked" : kind}</span>
                  {tick === "looked" && <span class="gitc-tick" title="Looked at"><Icon name="check" size={12} color="var(--ok-ink)" /></span>}
                  <span class="gitc-num num">{f.added === undefined ? null : <><span class="add">+{f.added.toLocaleString("en-US")}</span> <span class="del">−{(f.removed ?? 0).toLocaleString("en-US")}</span></>}</span>
                </div>
              );
              return split && !words && n === first.length ? [<div key={FOLD} class="gitc-head" role="presentation">Other changes</div>, row] : row;
            })}
            {folded > 0 && <div id={`${id}-${rows.length}`} class="fif-file pick gitc-fold" role="option" aria-selected={i === rows.length} onMouseMove={() => { if (i !== rows.length) setAt(FOLD); }} onClick={unfold}>
              <Icon name="right" size={14} /><span class="n">Other changes</span><span class="d">{filesLabel(folded)}</span>
            </div>}
            {found.length > rows.length && <EmptyPanel size="inline" icon={null} title={`The first ${MAX_ROWS} of ${found.length.toLocaleString("en-US")}. Type to find the rest.`} />}
          </div>}
        </>}
        <div class="qo-foot">
          {gone ? <><Kbd>esc</Kbd> back to the list</> : <>{has && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> open </>}<Kbd>esc</Kbd> close</>}
          {!gone && reviewable(files).length > 0 && <Button size="sm" icon="agent" class="gitc-ask" disabled={git.handing} title="Puts the changes in the Agent's box, for you to read and send" onClick={() => void git.review()}>Review with the Agent</Button>}
          {!gone && look.queue.length > 0 && look.counted && <Button size="sm" kind={look.left ? "primary" : ""} class="gitc-ask" title="Look at one file after another, and tick what looks fine" onClick={() => git.startReview()}>{!look.left ? "Look again" : done ? "Go on reviewing" : "Review"}</Button>}
          {!gone && look.queue.length > 0 && look.counted && !look.left && onCommit && <Button size="sm" kind="primary" class="gitc-ask" onClick={onCommit}>Go on to commit</Button>}
        </div>
      </div>
    </>
  );
}
