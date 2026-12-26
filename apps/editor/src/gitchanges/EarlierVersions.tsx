/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the panel, from the list that has the focus */
// Earlier versions of this file (Labs, `labsGitChanges`): the commits that touched it, one of them compared with the text in the
// editor, and that version put into the editor as one Undo step, or copied. The old text is worked out as the last commit's is
// (gitRead.ts), and where that can't be done exactly it says so. It only reads git, and it saves nothing.
import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { createPortal } from "preact/compat";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { GitCommit } from "@mini/types";
import { Button, Empty, EmptyPanel, Icon, IconButton, Kbd, formatShortcut, Spinner, useFocusScope } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { collapse, diffLines, diffStats, splitLines } from "../diff";
import { DiffView } from "../DiffView";
import { useGiveBack } from "../keyboard";
import { basename } from "../paths";
import { gitHere } from "../repos/here";
import "./review.css";
import { textIn } from "./gitRead";
import { specOf, whyNot } from "./model";

/** Commits read at once; the next ones come on a press. */
const PAGE = 50, MOST = 500;

const when = (at: number): string => {
  const d = new Date(at), year = d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" as const };
  return at > 0 && !Number.isNaN(d.getTime()) ? d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...year }) : "";
};
const subjectOf = (c: GitCommit): string => c.subject.trim() || "No message";

/** The text `path` had in commit `c`, or in words why it can't be shown. */
export async function versionText(path: string, c: Pick<GitCommit, "sha">): Promise<{ text: string } | { why: string }> {
  const got = await textIn(path, c.sha);
  if (!got) return { why: "The file kept changing while it was read. Try again in a moment." };
  if (got.absent) return { why: "The file was taken out in this version, so there is no text to compare with." };
  if (got.text !== null) return { text: got.text };
  const part = got.patch.now ?? got.patch.gone;
  return { why: part?.binary ? "It is not text now, or was not text in this version." : part?.cut ? "So much has changed since that the older text can't be worked out exactly." : "The older text can't be worked out exactly from what git says, so it is not shown." };
}

/** All of the text becomes `text`, as one Undo step of its own. Only the part that differs is replaced, so the caret and the marks elsewhere stay. */
export function putText(view: EditorView, text: string): void {
  const was = view.state.doc.toString(), next = splitLines(text).join("\n");
  let head = 0, tail = 0;
  const most = Math.min(was.length, next.length);
  while (head < most && was[head] === next[head]) head++;
  while (tail < most - head && was[was.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  if (head === was.length && head === next.length) return;
  view.dispatch({ changes: { from: head, to: was.length - tail, insert: next.slice(head, next.length - tail) }, annotations: isolateHistory.of("full"), userEvent: "input.version" });
}

/** `onUsed`: a version is in the editor now. `unsaved`: the text in the editor has edits that are not saved. */
export function EarlierVersions({ path, view, unsaved, onUsed, onClose }: { path: string; view: EditorView; unsaved: boolean; onUsed(when: string): void; onClose(): void }) {
  const [list, setList] = useState<GitCommit[] | null>(null), [more, setMore] = useState(false), [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE), [at, setAt] = useState(0), [open, setOpen] = useState<GitCommit | null>(null), [tries, again] = useState(0);
  const name = basename(path);
  useEffect(() => {
    let here = true;
    setError(null);
    gitHere.log({ paths: [specOf(path)], limit: limit + 1 }).then((found) => { if (here) { setList(found.slice(0, limit)); setMore(found.length > limit); } },
      (e: unknown) => { if (here) setError(whyNot(e).words); });
    return () => { here = false; };
  }, [path, limit, tries]);
  return open ? <Version key={open.sha} path={path} name={name} commit={open} view={view} unsaved={unsaved} onUsed={onUsed} onBack={() => setOpen(null)} />
    : <Commits name={name} list={list} error={error} at={at} onAt={setAt} onPick={(i) => { setAt(i); setOpen(list?.[i] ?? null); }} onMore={more && limit < MOST ? () => setLimit((n) => n + PAGE) : undefined} onAgain={() => again((n) => n + 1)} onClose={onClose} />;
}

function Commits({ name, list, error, at, onAt, onPick, onMore, onAgain, onClose }: {
  name: string; list: GitCommit[] | null; error: string | null; at: number;
  onAt(i: number): void; onPick(i: number): void; onMore?: () => void; onAgain(): void; onClose(): void;
}) {
  const root = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), id = useId();
  const rows = list ?? [], i = Math.min(at, Math.max(0, rows.length - 1)), has = rows.length > 0;
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useLayoutEffect(() => { (box.current ?? root.current)?.focus({ preventScroll: true }); }, [has]);
  useEffect(() => { box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [i, has]);
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (!has || e.target !== box.current) return;
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : null;
    if (to !== null) { e.preventDefault(); onAt(Math.max(0, Math.min(rows.length - 1, to))); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) onPick(i); }
  };
  return (
    <>
      <div class="qo-scrim" aria-hidden="true" onClick={onClose} />
      <div ref={root} class="qo fif gitc" role="dialog" aria-label={`Earlier versions of ${name}`} tabIndex={-1} onKeyDown={key}>
        <div class="qo-in"><Icon name="history" size={14} /><h2>Earlier versions of {name}</h2></div>
        {!list && !error && <div class="gitc-wait"><Spinner size={14} color="var(--muted)" label="Reading the earlier versions" /></div>}
        {error && <EmptyPanel size="compact" icon="warn" title={error} action={{ label: "Try again", onClick: onAgain }} />}
        {list && !has && !error && <EmptyPanel size="compact" icon="info" title="This file has not been committed yet, so it has no earlier versions" />}
        {has && <div ref={box} class="qo-list" role="listbox" aria-label="Earlier versions, the newest first" tabIndex={0} aria-activedescendant={`${id}-${i}`}>
          {rows.map((c, n) => (
            <div key={c.sha} id={`${id}-${n}`} class="fif-file pick ver" role="option" aria-selected={n === i} aria-label={`${subjectOf(c)}, ${c.author}, ${when(c.at)}`} title={`${subjectOf(c)}\n${c.short}`} onMouseMove={() => { if (n !== i) onAt(n); }} onClick={() => onPick(n)}>
              <span class="n">{subjectOf(c)}</span><span class="d">{c.author}</span><span class="gitc-kind when">{when(c.at)}</span><span class="gitc-kind short">{c.short}</span>
            </div>
          ))}
        </div>}
        <div class="qo-foot">
          {has && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> compare with now </>}<Kbd>esc</Kbd> close
          {onMore && <Button size="sm" class="gitc-ask" onClick={onMore}>Show older ones</Button>}
        </div>
      </div>
    </>
  );
}

function Version({ path, name, commit, view, unsaved, onUsed, onBack }: { path: string; name: string; commit: GitCommit; view: EditorView; unsaved: boolean; onUsed(when: string): void; onBack(): void }) {
  const root = useRef<HTMLElement>(null), body = useRef<HTMLElement>(null);
  const [got, setGot] = useState<{ text: string } | { why: string } | null>(null);
  useEffect(() => { body.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    let here = true;
    versionText(path, commit).then((v) => { if (here) setGot(v); }, (e: unknown) => { if (here) setGot({ why: whyNot(e).words }); });
    return () => { here = false; };
  }, [path, commit]);
  const text = got && "text" in got ? got.text : null, doc = view.state.doc;
  const rows = useMemo(() => (text === null ? [] : collapse(diffLines(text, doc.toString()), 3, true)), [text, doc]), stats = diffStats(rows);
  const time = when(commit.at);
  const copy = () => void copyText(text ?? "").then((ok) => { if (ok) mini.ui.toast("Copied this version of the file"); else mini.ui.toastError("Could not copy this version. Your browser did not allow it."); });
  const use = () => { if (text !== null) { putText(view, text); onUsed(time); } };
  // Over the whole column, as the review is, although the list opens over the text.
  const column = view.dom.closest(".col");
  return column && createPortal(
    <section ref={root} class="rv" aria-label={`An earlier version of ${name}`} onKeyDown={(e) => { if (!e.defaultPrevented && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onBack(); } }}>
      <div class="rv-bar">
        <IconButton icon="left" label="Back to the versions" shortcut="Escape" onClick={onBack} />
        <h2 title={subjectOf(commit)}><Icon name="history" size={14} /><span class="n">{subjectOf(commit)}</span></h2>
        {text !== null && <span class="rv-acts">
          <Button size="sm" kind="ghost" icon="copy" onClick={copy}>Copy</Button>
          {rows.length > 0 && <Button size="sm" kind="primary" title="Replaces the text in the editor. Undo takes it back." onClick={use}>Use this version</Button>}
        </span>}
      </div>
      <div class="rv-what">
        <span>{[commit.author, time].filter(Boolean).join(", ")}</span>
        {rows.length > 0 && <span class="num"><span class="add">+{stats.added.toLocaleString("en-US")}</span> <span class="del">−{stats.removed.toLocaleString("en-US")}</span></span>}
        <span class="s">This version → {name} now{unsaved ? ", with your unsaved edits" : ""}</span>
      </div>
      <section ref={body} class="rv-body" tabIndex={-1} aria-label={`Changes to ${name} since this version`}>
        {!got ? <div class="center"><Spinner color="var(--muted)" /></div>
          : "why" in got ? <div class="center"><Empty icon="info" title="This version can't be shown" sub={got.why} /></div>
          : rows.length ? <DiffView rows={rows} label={`Changes to ${name} since this version`} />
          : <div class="center"><Empty icon="check" title="This version reads the same as the file now" /></div>}
      </section>
    </section>, column);
}
