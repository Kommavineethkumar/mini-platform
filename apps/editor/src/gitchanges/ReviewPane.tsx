// Review one file after another (Labs, `labsGitChanges`): in place of the text, one changed file against the last commit in the
// Diff view's rows, under a slim bar. A line is always chosen: the keys and a press move it, Edit here opens the file at it, and
// a note for the Agent is about it. At the end, what is left and the notes. Its keys work only while the keyboard is in here.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, formatShortcut, Icon, IconButton, Kbd } from "@mini/kit";
import type { DiffRow } from "../diff";
import { diffStats } from "../diff";
import { fileIcon } from "../fileIcon";
import { basename, dirname } from "../paths";
import "./review.css";
import { DiffView } from "../DiffView";
import { CommitDiff } from "./CommitDiff";
import { type ChangedFile, kindWords, opens } from "./model";
import { lineWords, MAX_NOTE_CHARS, MAX_NOTES, notesLabel, placeOfNote } from "./notes";
import { type PutBack, PutBackButton, PutBackLine, usePutBack } from "./putBack";
import type { Review } from "./useReview";
import type { Compared, GitChanges } from "./useGitChanges";

type Looks = Pick<Review, "file" | "queue" | "place" | "step" | "looked" | "left" | "others" | "ended" | "notes" | "fine" | "undo" | "note" | "dropNote" | "end" | "start" | "widen" | "leave" | "sendNotes">;
/**
 * What is gone through: the changes since the last commit, or with `than` those since something else, such as the run a command
 * last passed in (../since). Those are looked at to find one, so there is nothing to tick off and no note to write: `acts` stands there.
 */
export interface Reviewed extends Pick<GitChanges, "files" | "asked" | "refresh" | "toList" | "compare" | "head" | "listed"> {
  look: Looks;
  than?: { label: string; /** Files that are not listed. */ more: number; from: string; close: string; words: { since: string; failed: string }; acts: ComponentChildren; back: PutBack };
}

const NONE: DiffRow[] = [];
const changed = (r: DiffRow | undefined): boolean => r?.kind === "add" || r?.kind === "del";
/** Where each change begins: the first of a run of added and removed lines. */
export const changeStarts = (rows: readonly DiffRow[]): number[] => rows.flatMap((r, i) => (changed(r) && !changed(rows[i - 1]) ? [i] : []));
/** The line of the file as it is now that row `i` stands at: its own, or for a line that went the one after it. */
export function lineAtRow(rows: readonly DiffRow[], i: number): number | undefined {
  for (const r of rows.slice(i)) if (r.kind !== "gap" && r.b) return r.b;
  for (const r of rows.slice(0, i).reverse()) if (r.kind !== "gap" && r.b) return r.b;
  return undefined;
}
/** The key pressed, by its letter; by its place on a keyboard whose letters are not a to z. */
const letter = (e: KeyboardEvent): string => (/^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.key.length === 1 && /^Key[A-Z]$/.test(e.code) ? (e.code[3] ?? "").toLowerCase() : e.key);

/** `unsaved`: the open files with edits that are not saved, which the comparison leaves out. */
export function ReviewPane({ git, unsaved, onEdit, onCommit }: { git: Reviewed; unsaved: ReadonlySet<string>; onEdit(file: ChangedFile, line?: number): void; /** On to the commit; undefined where the Editor has no place for that. */ onCommit?: () => void }) {
  const { look, than } = git, { file, queue } = look, path = file?.path;
  const root = useRef<HTMLElement>(null), body = useRef<HTMLElement>(null), field = useRef<HTMLInputElement>(null), top = useRef<HTMLHeadingElement>(null);
  const [now, setNow] = useState<{ path: string; is: Compared } | null>(null);
  const [cursor, setCursor] = useState<{ path: string; row: number } | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const shown = now && now.path === path ? now.is : undefined, rows = shown?.rows ?? NONE;
  const starts = useMemo(() => changeStarts(rows), [rows]), stats = diffStats(rows);
  const row = rows.length ? Math.min(cursor && cursor.path === path ? cursor.row : starts[0] ?? 0, rows.length - 1) : -1;
  const line = rows[row], change = starts.filter((i) => i <= row).length;
  const name = path === undefined ? "" : basename(path), dir = path === undefined ? "" : dirname(path);
  const state = path === undefined ? undefined : look.looked.get(path);
  const place = path === undefined || !file || file.secret ? null : placeOfNote(path, rows, row);
  const mine = look.notes.filter((n) => n.path === path), here = place ? mine.filter((n) => n.where === place.where) : [];

  const agent = usePutBack({ run: git.asked?.run, file, stamp: git.files, unsaved: path !== undefined && unsaved.has(path), changed: () => void git.refresh() }), back = than?.back ?? agent;

  // The keyboard is in here from the start, and when what had it went away.
  useEffect(() => { if (!root.current?.contains(document.activeElement)) (body.current ?? top.current)?.focus({ preventScroll: true }); }, [path, look.ended, back.said, !!back.offer]);
  useEffect(() => { setWriting(null); setCursor(null); body.current?.scrollTo?.({ top: 0 }); }, [path]);
  useEffect(() => { if (writing !== null) field.current?.focus(); }, [writing !== null]);

  // The chosen line and the ones with a note are marked on the rows themselves, so moving does not draw thousands of them again.
  useLayoutEffect(() => {
    const box = body.current, list = box?.querySelector(".diff")?.children;
    if (!box || !list) return;
    const noted = new Set(mine.map((n) => n.where));
    for (let i = 0; i < list.length; i++) {
      const el = list[i] as HTMLElement, note = !!path && noted.size > 0 && noted.has(placeOfNote(path, rows, i)?.where ?? "");
      if (i === row) el.dataset.at = "true"; else if (el.dataset.at) delete el.dataset.at;
      if (note) el.dataset.note = "true"; else if (el.dataset.note) delete el.dataset.note;
    }
    const el = list[row]?.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (!el || !cursor) return;
    const pad = Math.min(el.height * 4, b.height / 3);
    if (el.top < b.top + pad) box.scrollTop -= b.top + pad - el.top; else if (el.bottom > b.bottom - pad) box.scrollTop += el.bottom - b.bottom + pad;
  }, [row, rows, path, look.notes]);

  const goRow = (to: number | undefined) => { if (path !== undefined && to !== undefined && rows[to] && rows[to]?.kind !== "gap") setCursor({ path, row: to }); };
  const stepRow = (dir: 1 | -1) => { let i = row + dir; while (rows[i]?.kind === "gap") i += dir; goRow(i); };
  const stepChange = (dir: 1 | -1) => goRow(dir > 0 ? starts.find((i) => i > row) : [...starts].reverse().find((i) => i < row));
  // The button can't be pressed until the next file is read, and a button that can't be pressed takes no keys: they go to the text.
  const fine = () => { if (state === "looked" && path !== undefined) look.undo(path); else if (shown) look.fine(shown.mark); body.current?.focus({ preventScroll: true }); };
  const editable = !!file && opens(file) && !file.noLines;
  const add = () => {
    const words = writing?.trim();
    if (words && place) look.note({ ...place, words: words.slice(0, MAX_NOTE_CHARS) });
    setWriting(null);
    body.current?.focus({ preventScroll: true });
  };

  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    const at = e.target as Element, typing = !!at.closest("input, textarea");
    const done = (fn: () => void) => { e.preventDefault(); e.stopPropagation(); fn(); };
    if (e.key === "Escape") { done(() => { if (writing !== null || back.rows) { setWriting(null); if (back.rows) back.leave(); body.current?.focus({ preventScroll: true }); } else git.toList(); }); return; }
    if (typing) { if (e.key === "Enter" && !e.repeat) done(add); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = letter(e);
    if (k === "j") done(() => look.step(1));
    else if (k === "k") done(() => look.step(-1));
    else if (!file) return;
    else if (k === "n") done(() => stepChange(1));
    else if (k === "p") done(() => stepChange(-1));
    else if (k === "ArrowDown" && row >= 0) done(() => stepRow(1));
    else if (k === "ArrowUp" && row >= 0) done(() => stepRow(-1));
    else if (k === "Enter" && !than && !at.closest("button") && state !== "looked") done(() => { if (!e.repeat) fine(); });
  };
  const press = (e: MouseEvent) => {
    const el = (e.target as Element).closest?.(".diff > .dr");
    if (el?.parentElement) goRow([...el.parentElement.children].indexOf(el));
  };

  const count = <span class="rv-of" role="status">{file ? `File ${look.place} of ${queue.length}${than?.more ? `, ${than.more.toLocaleString("en-US")} more not listed` : ""}` : `${queue.length - look.left} of ${queue.length} looked at`}</span>;
  const said = !line || line.kind === "gap" ? "" : `${lineWords(line)}${line.kind === "add" ? ", added" : ""}: ${line.text.trim() || "empty"}`;
  return (
    <section ref={root} class="rv" aria-label={than?.label ?? "Review what changed"} onKeyDown={key}>
      <div class="rv-bar">
        <IconButton icon="left" label={than?.close ?? "Back to the list"} shortcut="Escape" onClick={git.toList} />
        {file ? <>
          <h2 title={path}><Icon name={fileIcon(name)} size={14} /><span class="n">{name}</span><span class="d">{dir}</span></h2>
          {count}
          <IconButton icon="up" size={14} label="Previous file" shortcut="K" disabled={look.place <= 1} onClick={() => look.step(-1)} />
          <IconButton icon="down" size={14} label="Next file" shortcut="J" disabled={look.place >= queue.length} onClick={() => look.step(1)} />
          <span class="rv-acts">
            {editable && <Button size="sm" kind="ghost" icon="edit" onClick={() => onEdit(file, row < 0 ? undefined : lineAtRow(rows, row))}>Edit here</Button>}
            {than?.acts}
            {!than && !file.secret && !file.noLines && look.notes.length < MAX_NOTES && <Button size="sm" kind="ghost" icon="agent" disabled={!place || writing !== null} title="Write a line about the marked line. Nothing is sent until you send it." onClick={() => setWriting("")}>Tell the Agent</Button>}
            {!than && <Button size="sm" kind={state === "looked" ? "" : "primary"} icon="check" pressed={state === "looked" ? true : undefined} disabled={!shown} title={state === "looked" ? "You looked at this change. Press to take the tick off." : "Ticks this file and goes on to the next one"} onClick={fine}>{state === "looked" ? "Looked at" : mine.length ? "Done with this file" : "Looks fine"}</Button>}
          </span>
        </> : <><h2>Review what changed</h2>{count}</>}
      </div>
      {file ? <>
        <div class="rv-what">
          {state === "moved" && <strong>Changed since you looked</strong>}
          <span>{kindWords(file)}</span>
          {rows.length > 0 && <span class="num"><span class="add">+{stats.added.toLocaleString("en-US")}</span> <span class="del">−{stats.removed.toLocaleString("en-US")}</span></span>}
          <span class="s">{than?.from ?? "Last commit"} → saved file{unsaved.has(file.path) ? ", without your unsaved edits" : ""}</span>
          {starts.length > 1 && <span class="c num">Change {Math.max(1, change)} of {starts.length}</span>}
          <PutBackButton to={back} />
        </div>
        <PutBackLine to={back} secret={file.secret} />
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the arrows move the same mark (key above) */}
        <section ref={body} class="rv-body" tabIndex={-1} aria-label={`Changes to ${name}`} onClick={press}>
          {back.rows ? <DiffView rows={back.rows} label={`What putting ${name} back would change`} /> : <CommitDiff key={file.path} git={git} path={file.path} from={file.from} name={name} stamp={git.files} words={than?.words} onShown={(is) => setNow(is ? { path: file.path, is } : null)} />}
        </section>
        <p class="sr-only" role="status">{cursor ? said : ""}</p>
        {file.secret && <p class="rv-note">This file may hold passwords or keys, so no line of it can go to the Agent.</p>}
        {writing === null && here.map((n) => <div key={n.id} class="rv-note"><Icon name="agent" size={14} /><span class="w">Your note: {n.words}</span><IconButton icon="x" size={14} label="Remove this note" onClick={() => { look.dropNote(n.id); body.current?.focus({ preventScroll: true }); }} /></div>)}
        {writing !== null && place && line && line.kind !== "gap" && <div class="rv-note write">
          <span class="on">{lineWords(line)}</span>
          <input ref={field} aria-label={`Tell the Agent about ${place.where}`} placeholder="What should the Agent know or change here?" maxLength={MAX_NOTE_CHARS} value={writing} onInput={(e) => setWriting(e.currentTarget.value)} />
          <Button size="sm" disabled={!writing.trim()} onClick={add}>Add note</Button>
          <IconButton icon="x" size={14} label="Do not write a note" onClick={() => { setWriting(null); body.current?.focus({ preventScroll: true }); }} />
        </div>}
      </> : <><PutBackLine to={back} secret={false} /><End git={git} title={top} onCommit={onCommit} /></>}
      {file && <div class="rv-foot">
        <span class="rv-keys"><Kbd>J</Kbd><Kbd>K</Kbd> file <Kbd>N</Kbd><Kbd>P</Kbd> change <Kbd>↑↓</Kbd> line {than ? <><Kbd>esc</Kbd> close</> : <><Kbd>{formatShortcut("Enter")}</Kbd> looks fine <Kbd>esc</Kbd> list</>}</span>
        {look.notes.length > 0 && <Button size="sm" kind="ghost" icon="agent" class="rv-notes" onClick={look.end}>{notesLabel(look.notes.length)} for the Agent</Button>}
      </div>}
    </section>
  );
}

/** The end of the review: what is left to look at, and the notes, which go to the Agent's box on a press. */
function End({ git, title, onCommit }: { git: Reviewed; title: { current: HTMLHeadingElement | null }; onCommit?: () => void }) {
  const { look } = git, { queue, left, notes, others } = look, [busy, setBusy] = useState(false);
  const none = git.listed && !queue.length;
  const send = async () => { setBusy(true); try { await look.sendNotes(); } finally { setBusy(false); } };
  return (
    <div class="rv-end">
      <Icon name={left ? "eye" : "check"} size={20} />
      <h3 ref={title} tabIndex={-1}>{none ? "Nothing has changed since your last commit" : left ? `${left} ${left === 1 ? "file" : "files"} left to look at` : "All looked at"}</h3>
      {!none && !left && others > 0 && <p>{others === 1 ? "1 other file changed too." : `${others} other files changed too.`}</p>}
      {notes.length > 0 && <ul aria-label="Your notes for the Agent">
        {notes.map((n) => <li key={n.id}><span class="w">{n.words}</span><span class="d">{n.where}</span><IconButton icon="x" size={14} label={`Remove the note on ${n.where}`} onClick={() => { look.dropNote(n.id); title.current?.focus(); }} /></li>)}
      </ul>}
      <div class="rv-acts">
        {notes.length > 0 && <Button kind={left ? "" : "primary"} icon="agent" disabled={busy} title="Puts them in the Agent's box, for you to read and send" onClick={() => void send()}>Send {notesLabel(notes.length)} to the Agent</Button>}
        {left > 0 && <Button kind="primary" onClick={() => look.start()}>Go on reviewing</Button>}
        {!left && others > 0 && <Button onClick={look.widen}>Review the {others === 1 ? "other file" : "other files"}</Button>}
        {!left && !none && onCommit && <Button kind={notes.length ? "" : "primary"} onClick={onCommit}>Go on to commit</Button>}
        {!left && <Button kind={notes.length || (onCommit && !none) ? "ghost" : "primary"} onClick={look.leave}>Done</Button>}
      </div>
    </div>
  );
}
