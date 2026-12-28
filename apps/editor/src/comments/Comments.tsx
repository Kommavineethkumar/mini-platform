// Comments on a line (Labs, `labsComments`), what is drawn: the panel beside the text, the people who have the file open, and
// the count in the status bar. All of it is drawn from desk.ts, and words from teammates are only ever drawn as text.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ago, agoInline, Banner, Button, Dialog, EmptyPanel, formatShortcut, IconButton, MenuItem, Popover, PresenceStack, Segmented, Spinner, TextArea, useExit, useListMotion, useMakesRoom, useUnfold } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { DiffView } from "../DiffView";
import { ChangesList } from "../looks/ChangesList";
import type { Looks } from "../looks/desk";
import { useOpened } from "../motion";
import { basename } from "../paths";
import { Mentioning, Words } from "./Mentioning";
import type { Desk, Elsewhere, Here, Snap, Unsent } from "./desk";
import type { Anchor } from "./anchor";
import { appliedWords, count, countWords, drawn, linesWords, MAX_TEXT, nameOf, type Note, notesOf, type Reader, type Thread } from "./model";
import { mayHoldSecret } from "./policy";
import { notHere } from "./sharedFile";
import { TaskForm } from "./TaskForm";
import { MAY_OPEN } from "./task";
import { linesOf, noteOn, ONLY_SUGGESTED, rowsOf, toSend, WHY } from "./suggest";
import { COMMENT_KEY, NEXT_KEY, NEXT_NEW_KEY, PREVIOUS_KEY } from "./useComments";

function useSnap(desk: Desk): Snap {
  const [snap, set] = useState(desk.snap);
  useEffect(() => { set(desk.snap); return desk.subscribe(() => set(desk.snap)); }, [desk]);
  return snap;
}

/** Quoted lines as they stand in a file: never as markup, and a line break of the last one is not a line. */
function Lines({ text, cut, dim, label }: { text: string; cut?: boolean | undefined; dim?: boolean; label?: string }) {
  const words = `${drawn(text)}${cut ? "…" : ""}`;
  if (!label) return <pre class={`ed-cm-lines${dim ? " dim" : ""}`}>{words}</pre>;
  // biome-ignore lint/a11y/noNoninteractiveTabindex: long lines scroll here, and must be reachable to scroll from the keyboard
  return <section class="ed-cm-quote" aria-label={label}><pre class="ed-cm-lines" tabIndex={0}>{words}</pre></section>;
}

/** A box for words, with its buttons: a new comment, a reply, an edit. Mod+Enter sends; Escape is the caller's. */
function Writing({ desk, snap, kind, of, had, label, value, onInput, verb, busy, onSend, onCancel, placeholder, rows = 3, blocked, optional, beside, children }: {
  desk: Desk; snap: Snap; /** What is being written, as the desk keeps its draft. */ kind: "new" | "reply" | "edit"; of: string; /** Whom the words named before an edit. */ had?: Note["to"];
  label: string; value: string; onInput(text: string): void; verb: string; busy: boolean; onSend(): void; onCancel?: () => void; placeholder?: string; rows?: number; blocked?: boolean;
  /** There is something to send without words too: a suggestion. */
  optional?: boolean; /** Another button for the same row, at its start. */ beside?: ComponentChildren; children?: ComponentChildren;
}) {
  const box = useRef<HTMLDivElement>(null), left = MAX_TEXT - value.length, ready = (optional || !!value.trim()) && left >= 0 && !busy && !blocked;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are heard from the text box and the buttons inside
    <div ref={box} class="ed-cm-write" onKeyDown={(e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); e.stopPropagation(); if (ready && !e.repeat) onSend(); }
      else if (e.key === "Escape" && onCancel && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onCancel(); }
    }}>
      <Mentioning desk={desk} snap={snap} value={value} onInput={onInput} onPick={(p) => desk.pick(kind, of, p)} to={desk.named(kind, of, value, had)}>
        <TextArea ariaLabel={label} value={value} rows={rows} maxLength={MAX_TEXT} onInput={onInput} {...(placeholder ? { placeholder } : {})} />
      </Mentioning>
      {children}
      <div class="ed-cm-acts">
        {beside}
        {onCancel && <Button size="sm" kind="ghost" onClick={onCancel}>Cancel</Button>}
        {/* It is off while it sends, and then has nothing to send: the keyboard goes to the box, as after the shortcut. */}
        <Button size="sm" kind="primary" disabled={!ready} title={formatShortcut("Mod+Enter")} onClick={() => { box.current?.querySelector("textarea")?.focus({ preventScroll: true }); onSend(); }}>{busy ? "Sending…" : verb}</Button>
      </div>
    </div>
  );
}

/** Whether a suggestion being written can go with the words, and whether it is enough without them. */
const sends = (suggest: string | null, a: Pick<Anchor, "quote" | "cut">) => ({ stops: suggest !== null && !!noteOn(suggest, a)?.stops, alone: toSend(suggest, a.quote) !== undefined });

/** Other lines in place of the quoted ones: a button until it is asked for, then a box with the lines to change. Tab leaves the box, as any other. */
function Suggesting({ value, anchor, onInput }: { value: string | null; anchor: Pick<Anchor, "quote" | "cut" | "line" | "to">; onInput(text: string | null): void }) {
  const box = useRef<HTMLDivElement>(null), note = value === null ? null : noteOn(value, anchor);
  useMakesRoom(box, value === null ? "" : "lines");
  const focus = (what: string) => requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(what)?.focus());
  if (value === null) return (
    <div ref={box} class="ed-cm-suggest">
      {anchor.cut ? <p class="ed-cm-note">To suggest a change, choose fewer lines.</p> : <Button size="sm" kind="ghost" icon="edit" onClick={() => { onInput(anchor.quote); focus("textarea"); }}>Suggest a change</Button>}
    </div>
  );
  return (
    <div ref={box} class="ed-cm-suggest">
      <TextArea mono label="Suggested lines" value={value} rows={Math.min(12, Math.max(3, linesOf(value).length + 1))} onInput={onInput} {...(note?.stops ? { error: note.words } : note ? { hint: note.words } : {})} />
      {value.split("\n").some(mayHoldSecret) && <p class="ed-cm-warn" role="alert">One of the suggested lines looks like it holds a password or a key. Teammates would see it.</p>}
      <Button size="sm" kind="ghost" onClick={() => { onInput(null); focus("button"); }}>Remove suggestion</Button>
    </div>
  );
}

/** What a comment suggests: the lines before and after, a way to put them into this copy, and who did. */
function Suggestion({ desk, snap, here, suggest }: { desk: Desk; snap: Snap; here: Here; suggest: string }) {
  const { thread: t, fit } = here, can = fit?.can ? fit : null;
  const before = can?.before ?? linesOf(t.anchor.quote), after = can?.after ?? linesOf(suggest);
  const done = t.applied.some((a) => a.mine && !a.old), next = snap.canWrite && !t.resolved ? "Resolve the comment if nothing is left to do." : null;
  const why = !fit || fit.can ? null : done ? next : WHY[fit.why], copy = drawn(after.join("\n"));
  // With words hidden or turned round, what is drawn would not be what is written: `fit` says no to those, and Copy takes what is drawn.
  const rows = rowsOf(before, after).map((r) => ({ ...r, text: drawn(r.text) }));
  return (
    <div class="ed-cm-suggested">
      <DiffView rows={rows} label={after.length ? "Suggested change" : "Suggested: delete these lines"} />
      {appliedWords(t.applied).map((w) => <p key={w} class="ed-cm-note">{w}</p>)}
      {why && <p class="ed-cm-note">{why}</p>}
      {(copy || (can && snap.canWrite)) && <div class="ed-cm-acts">
        {copy && <Button size="sm" kind="ghost" onClick={() => void copyText(copy).then((ok) => desk.copied(ok))}>Copy</Button>}
        {can && snap.canWrite && <Button size="sm" title="Put these lines into your copy" disabled={snap.busy} onClick={() => void desk.apply(t)}>Apply</Button>}
      </div>}
    </div>
  );
}

function Composer({ desk, snap }: { desk: Desk; snap: Snap }) {
  const c = snap.compose;
  if (!c) return null;
  const { anchor } = c, send = sends(c.suggest, anchor), where = linesWords(anchor.line, anchor.to);
  return (
    <section class="ed-cm-new" aria-label="New comment">
      <h3>Comment on {where.toLowerCase()}</h3>
      <div class="ed-cm-sent">
        {anchor.above.length > 0 && <Lines dim text={[...anchor.above].reverse().join("\n")} />}
        <Lines text={anchor.quote} cut={anchor.cut} label={`${where} as teammates will see ${anchor.to > anchor.line ? "them" : "it"}`} />
        {anchor.below.length > 0 && <Lines dim text={anchor.below.join("\n")} />}
      </div>
      <p class="ed-cm-note" data-tells>Teammates in {snap.team} will see your comment, this file's path (<bdi>{c.path}</bdi>){c.suggest === null ? " and these lines" : ", these lines and the lines you suggest"}.</p>
      {c.secret && <p class="ed-cm-warn" role="alert">One of these lines looks like it holds a password or a key. Teammates would see it.</p>}
      <Writing desk={desk} snap={snap} kind="new" of={c.path} label="Your comment" value={c.text} onInput={(t) => desk.typeCompose(t)} verb="Post comment" busy={snap.busy} onSend={() => void desk.post()} onCancel={() => desk.cancelCompose(true)} placeholder={send.alone ? "Write a comment, if you like" : "Write a comment"} blocked={snap.full || send.stops} optional={send.alone}>
        <Suggesting value={c.suggest} anchor={anchor} onInput={(t) => desk.typeSuggest(t)} />
      </Writing>
    </section>
  );
}

/** One person's words. `first`: they are the comment itself, which may suggest a change. */
function Said({ desk, snap, here, note, first, onDelete }: { desk: Desk; snap: Snap; here: Here; note: Note; first?: Thread | undefined; onDelete(): void }) {
  const [text, setText] = useState<string | null>(null), [suggest, setSuggest] = useState<string | null>(null), box = useRef<HTMLLIElement>(null);
  // Words that only stand in for a suggestion are not the person's own, so they are not there to edit.
  const own = first && first.suggest !== null && note.text === ONLY_SUGGESTED ? "" : note.text, send = first ? sends(suggest, first.anchor) : { stops: false, alone: false };
  const start = () => { setText(desk.draft("edit", note.key) || own); if (first) setSuggest(desk.suggestDraft("edit", note.key, first.anchor) ?? first.suggest); requestAnimationFrame(() => box.current?.querySelector("textarea")?.focus()); };
  useMakesRoom(box, text === null ? "" : "edit", ":scope > .ed-cm-write");
  const stop = () => { setText(null); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(".mini-ib")?.focus()); };
  return (
    <li ref={box} data-flip-key={note.key} class="ed-cm-said">
      <div class="ed-cm-by">
        <b>{note.mine ? "You" : nameOf(note.by)}</b>
        <time dateTime={new Date(note.at).toISOString()} title={new Date(note.at).toLocaleString()}>{ago(note.at)}</time>
        {note.edited && <span>Edited</span>}
        {note.pending && <span>Not sent yet</span>}
        {!note.mine && note.at > here.upTo && <span class="ed-cm-tag">New</span>}
        {note.mine && snap.canWrite && text === null && <span class="ed-cm-own">
          <IconButton icon="edit" size={13} label="Edit" onClick={start} />
          <IconButton icon="trash" size={13} label="Delete" onClick={onDelete} />
        </span>}
      </div>
      {text === null ? <p class="ed-cm-words"><Words note={note} /></p>
        : <Writing desk={desk} snap={snap} kind="edit" of={note.key} had={note.to} label="Edit your words" value={text} onInput={(t) => { setText(t); desk.keepDraft("edit", note.key, t); }} verb="Save" busy={snap.busy} onCancel={stop} onSend={() => void desk.edit(note, text, first && suggest).then((ok) => { if (ok && !desk.draft("edit", note.key)) stop(); })} blocked={send.stops} optional={send.alone}>
          {first && <Suggesting value={suggest} anchor={first.anchor} onInput={(t) => setSuggest(desk.keepSuggest("edit", note.key, first.anchor.quote, t))} />}
        </Writing>}
      {first && first.suggest !== null && text === null && <Suggestion desk={desk} snap={snap} here={here} suggest={first.suggest} />}
    </li>
  );
}

/** What else can be done with an open comment. */
function ThreadMenu({ desk, thread, onTask }: { desk: Desk; thread: Thread; onTask?: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), pick = (fn: () => void) => () => { setAt(null); fn(); };
  return <>
    <IconButton icon="more" size={14} label="More for this comment" expanded={!!at} onClick={(e: MouseEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); desk.lookForBoard(); setAt(at ? null : { x: Math.max(8, b.right - 200), y: b.bottom + 6 }); }} />
    {at && <Popover x={at.x} y={at.y} width={200} label="More for this comment" onClose={() => setAt(null)}>
      {onTask && <MenuItem icon="kanban" onClick={pick(onTask)}>Make a task</MenuItem>}
      <MenuItem icon="link" onClick={pick(() => desk.copyCommentLink(thread.id))}>Copy link</MenuItem>
    </Popover>}
  </>;
}

function ThreadCard({ desk, snap, here, onDelete, onTask }: { desk: Desk; snap: Snap; here: Here; onDelete(note: Note): void; onTask(t: Thread): void }) {
  const { thread: t } = here, on = snap.active === t.id, id = useId(), notes = notesOf(t), task = desk.taskOf(t);
  const [reply, setReply] = useState(() => desk.draft("reply", t.id));
  const first = t.first ? drawn(t.first.text) : "This comment was deleted";
  const settle = <span class="ed-cm-end">
    {snap.canWrite && <Button size="sm" icon={t.resolved ? "refresh" : "check"} disabled={snap.busy} onClick={() => void desk.resolve(t, !t.resolved)}>{t.resolved ? "Reopen" : "Resolve"}</Button>}
    <ThreadMenu desk={desk} thread={t} {...(snap.canWrite && snap.board && !task ? { onTask: () => onTask(t) } : {})} />
  </span>;
  const card = useRef<HTMLLIElement>(null), said = useRef<HTMLOListElement>(null), before = useUnfold(card, on);
  useListMotion(said, notes.map((n) => n.key));
  return (
    <li ref={card} data-flip-key={t.id} class="ed-cm-thread" data-on={on ? "true" : undefined} data-thread={t.id}>
      <button type="button" class="ed-cm-head" aria-expanded={on} aria-controls={on ? id : undefined} onClick={() => { before(); desk.toggle(t.id); }}>
        <span class="ed-cm-top">
          <span class="ed-cm-line">{here.line === null ? `Was ${linesWords(t.anchor.line, t.anchor.to).toLowerCase()}` : linesWords(here.line, here.to)}</span>
          {t.forMe && <span class="ed-cm-tag">For you</span>}
          {here.fresh > 0 && !on && <span class="ed-cm-tag">{here.fresh === 1 ? "New" : `${here.fresh} new`}</span>}
          {/* Open, each person's words say who wrote them. */}{!on && <span class="ed-cm-who">{t.first?.mine ? "You" : nameOf(t.by)}</span>}
        </span>
        {!on && <span class="ed-cm-peek">{first}</span>}
        {!on && t.suggest !== null && first !== ONLY_SUGGESTED && <span class="ed-cm-more">{ONLY_SUGGESTED}</span>}
        {!on && t.replies.length > 0 && <span class="ed-cm-more">{count(t.replies.length, "reply", "replies")}</span>}
        {!on && task?.state === "made" && <span class="ed-cm-more">Task made</span>}
      </button>
      {here.line === null && !on && <Lines text={t.anchor.quote} cut={t.anchor.cut} />}
      {on && <div id={id} class="ed-cm-open">
        {t.suggest === null && (here.line === null || here.changed) && <>
          {here.changed && <p class="ed-cm-note">This line has changed since the comment. It said:</p>}
          <Lines text={t.anchor.quote} cut={t.anchor.cut} label="The lines this comment is about" />
        </>}
        <ol ref={said} class="ed-cm-notes">
          {!t.first && <li class="ed-cm-said"><p class="ed-cm-note">{nameOf(t.by)} deleted the first comment.</p></li>}
          {notes.map((n) => <Said key={n.key} desk={desk} snap={snap} here={here} note={n} first={n === t.first ? t : undefined} onDelete={() => onDelete(n)} />)}
        </ol>
        {t.resolved && <p class="ed-cm-note">Resolved by {nameOf(t.resolved.by)}, {agoInline(t.resolved.at)}</p>}
        {task && <div class="ed-cm-task">
          <p class="ed-cm-note">{task.state === "made" ? `Task made by ${task.by.id === desk.me?.id ? "you" : nameOf(task.by)}` : `${task.by.id === desk.me?.id ? "You are" : `${nameOf(task.by)} is`} making a task from this`}</p>
          {task.task && <Button size="sm" kind="ghost" {...(MAY_OPEN ? { label: "Open the task on the Board" } : {})} title={drawn(task.title)} onClick={() => desk.openTask(task.task ?? "")}>{MAY_OPEN ? "Open" : "Copy link to task"}</Button>}
        </div>}
        {snap.canWrite && !t.resolved && <Writing desk={desk} snap={snap} kind="reply" of={t.id} label="Your reply" rows={2} value={reply} placeholder="Write a reply" verb="Reply" busy={snap.busy} blocked={snap.full} beside={settle}
          onInput={(text) => { setReply(text); desk.keepDraft("reply", t.id, text); }} onSend={() => void desk.reply(t.id, reply).then((ok) => { if (ok) setReply(desk.draft("reply", t.id)); })} />}
        {(!snap.canWrite || t.resolved) && <div class="ed-cm-acts">{settle}</div>}
      </div>}
    </li>
  );
}

function Threads({ list, ...rest }: { desk: Desk; snap: Snap; list: Here[]; label: string; onDelete(h: Here, note: Note): void; onTask(t: Thread): void }) {
  const box = useRef<HTMLUListElement>(null);
  // Open and Resolved, and another file, are other comments.
  useListMotion(box, list.map((h) => h.thread.id), { view: `${rest.snap.front} ${rest.snap.tab}`, selector: ":scope > [data-flip-key]" });
  return <ul ref={box} class="ed-cm-list" aria-label={rest.label}>{list.map((h) => <ThreadCard key={h.thread.id} desk={rest.desk} snap={rest.snap} here={h} onDelete={(n) => rest.onDelete(h, n)} onTask={rest.onTask} />)}</ul>;
}

/** "For you", and how many when there are more. */
const forYou = (n: number): string => (n === 1 ? "For you" : `${n} for you`);

const NextNew = ({ desk }: { desk: Desk }) => <Button size="sm" kind="ghost" title={formatShortcut(NEXT_NEW_KEY)} onClick={() => desk.nextNew()}>Next new comment</Button>;

function Others({ list, fresh, desk }: { list: Elsewhere[]; fresh: number; desk: Desk }) {
  if (!list.length) return null;
  return (
    <section>
      <div class="ed-cm-others">
        <h3>In other files</h3>
        {fresh > 0 && <><span class="ed-cm-tag">{fresh} new</span><NextNew desk={desk} /></>}
      </div>
      <ul class="ed-cm-files">
        {list.map((o) => {
          const at = o.path.lastIndexOf("/");
          return (
            <li key={o.path}><button type="button" class="ed-cm-file" title={o.path} onClick={() => void desk.goOther(o.path)}>
              <span class="ed-cm-name"><b>{drawn(o.path.slice(at + 1))}</b>{at > 0 && <span>{drawn(o.path.slice(0, at))}</span>}</span>
              {o.mine > 0 && <span class="ed-cm-tag">{forYou(o.mine)}</span>}
              <span class="ed-cm-count">{o.open ? countWords(o.open, o.fresh) : `${o.fresh} new`}</span>
            </button></li>
          );
        })}
      </ul>
    </section>
  );
}

function NotSent({ list, desk, busy, after }: { list: Unsent[]; desk: Desk; busy: boolean; /** One was dealt with, and its buttons may be gone. */ after(): void }) {
  if (!list.length) return null;
  return (
    <section>
      <h3>Not sent</h3>
      <p class="ed-cm-note">These could not be shared. They are kept on this device until you choose.</p>
      <ul class="ed-cm-list">
        {list.map((u) => <li key={u.key} class="ed-cm-thread ed-cm-unsent">
          <p class="ed-cm-words">{u.words || u.what}</p>
          <div class="ed-cm-acts"><Button size="sm" kind="ghost" onClick={() => void desk.letGo(u.key).then(after)}>Let it go</Button><Button size="sm" disabled={busy} onClick={() => void desk.sendAgain(u.key).then(after)}>Try again</Button></div>
        </li>)}
      </ul>
    </section>
  );
}

/** Replies that were being written when their comment was deleted: to copy, or to put away. */
function LeftReplies({ list, desk }: { list: Snap["left"]; desk: Desk }) {
  if (!list.length) return null;
  return (
    <section class="ed-cm-left">
      <h3>Not sent</h3>
      <ul class="ed-cm-list">
        {list.map((x) => <li key={x.of} class="ed-cm-kept ed-cm-unsent">
          <p class="ed-cm-note">Your reply to a comment that was deleted.</p>
          <p class="ed-cm-words">{x.text}</p>
          <div class="ed-cm-acts"><Button size="sm" kind="ghost" onClick={() => desk.putAway(x.of)}>Put away</Button><Button size="sm" icon="copy" onClick={() => void copyText(x.text).then((ok) => desk.copied(ok))}>Copy</Button></div>
        </li>)}
      </ul>
    </section>
  );
}

export function CommentsPanel({ desk, compact, looks }: { desk: Desk; compact: boolean; /** Changes teammates should look at, at its top. */ looks: Looks | null }) {
  const snap = useSnap(desk), root = useRef<HTMLElement>(null), title = useRef<HTMLHeadingElement>(null), page = useRef<HTMLDivElement>(null);
  useOpened(root);
  useExit(root);
  useMakesRoom(page, snap.compose ? "new" : "", ":scope > .ed-cm-new");
  const [ask, setAsk] = useState<{ what: "delete"; here: Here; note: Note } | { what: "clear" } | null>(null);
  const [tasking, setTasking] = useState<string | null>(null);
  // A comment is about the text, which an open change covers.
  useEffect(() => { if (snap.active || snap.compose) looks?.close(); }, [snap.active, !!snap.compose]);
  // The form is about one comment of one place: leaving the place puts it away.
  useEffect(() => setTasking(null), [desk, snap.team]);
  // Asked for by a key, a mark or a menu: the focus goes to what was asked for, and only then.
  useLayoutEffect(() => {
    if (!snap.asked || !snap.focus) return;
    const t = requestAnimationFrame(() => {
      const el = root.current;
      const to = snap.focus === "compose" ? el?.querySelector<HTMLElement>(".ed-cm-new textarea") : snap.focus === "resolve" ? el?.querySelector<HTMLElement>('.ed-cm-thread[data-on="true"] .ed-cm-end button') : snap.focus === "thread" ? el?.querySelector<HTMLElement>('.ed-cm-thread[data-on="true"] .ed-cm-head') : title.current;
      to?.focus({ preventScroll: true });
      to?.closest(".ed-cm-thread, .ed-cm-new")?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(t);
  }, [snap.asked]);

  const stay = () => requestAnimationFrame(() => { const at = document.activeElement; if (!at || at === document.body || at.matches(":disabled")) title.current?.focus({ preventScroll: true }); });

  const away = snap.away, open = snap.here.filter((h) => !h.thread.resolved), resolved = snap.here.filter((h) => h.thread.resolved);
  const list = away ? away.list.filter((h) => !h.thread.resolved || h.fresh > 0 || snap.active === h.thread.id) : snap.tab === "resolved" && resolved.length ? resolved : open;
  const placed = list.filter((h) => h.line !== null), missing = list.filter((h) => h.line === null);
  const onDelete = (here: Here, note: Note) => setAsk({ what: "delete", here, note });
  const onTask = (t: Thread) => setTasking(t.id), asked = tasking ? [...snap.here.map((h) => h.thread), ...(away?.list.map((h) => h.thread) ?? [])].find((t) => t.id === tasking) : undefined;
  const keys = (e: JSX.TargetedKeyboardEvent<HTMLElement>) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); e.stopPropagation(); desk.closePanel(); } };
  const file = snap.front ? drawn(basename(snap.front)) : null;

  let body: JSX.Element;
  if (snap.error) body = <EmptyPanel size="inline" kind="error" title="Comments could not be opened" body="Check your connection, then try again." action={{ label: "Try again", icon: "refresh", onClick: () => void desk.enter(true) }} />;
  else if (snap.shut) body = <EmptyPanel size="inline" icon="lock" title="You can no longer read these comments" body={`Ask someone who looks after ${snap.team} if you still need them.`} />;
  else if (snap.loading) body = <p class="ed-cm-note" role="status"><Spinner color="var(--muted)" /> Loading comments…</p>;
  else body = <>
    {snap.offline && <p class="ed-cm-note">You are offline. {snap.canWrite ? "What you write is sent when you are back online." : "New comments show when you are back online."}</p>}
    {!snap.canWrite && <p class="ed-cm-note">You can read comments here, but not write them.</p>}
    {snap.canWrite && snap.near && <Banner tone="warn" role="note" {...(snap.clearable ? { action: <Button size="sm" onClick={() => setAsk({ what: "clear" })}>Clear old ones</Button> } : {})}>
      {snap.full ? "There is no room for more comments." : "The space for comments is almost used up."} {snap.clearable ? `${count(snap.clearable, "comment")} resolved over a month ago can be cleared.` : "Comments can be cleared a month after they are resolved."}
    </Banner>}
    <Composer desk={desk} snap={snap} />
    <NotSent list={snap.unsent} desk={desk} busy={snap.busy} after={stay} />
    <LeftReplies list={snap.left} desk={desk} />
    {looks && !away && !snap.compose && <ChangesList looks={looks} onOpen={(c) => looks.open(c.id)} />}
    {away ? <section>
      <h3>{drawn(basename(away.path))}</h3>
      <p class="ed-cm-note">{notHere(away.path)}. {list.length ? "These are its comments." : "It has no open comments."}</p>
      <Threads desk={desk} snap={snap} list={list} label={`Comments on ${drawn(basename(away.path))}`} onDelete={onDelete} onTask={onTask} />
      {(snap.elsewhere > 0 || snap.here.some((h) => h.fresh > 0)) && <div class="ed-cm-acts"><NextNew desk={desk} /></div>}
    </section> : <>
      {resolved.length > 0 && !snap.compose && <Segmented label="Which comments" items={[{ value: "open", label: `Open ${open.length}` }, { value: "resolved", label: `Resolved ${resolved.length}` }]} value={snap.tab} onChange={(v) => desk.pickTab(v)} />}
      {placed.length > 0 && <Threads desk={desk} snap={snap} list={placed} label={`Comments on ${file}`} onDelete={onDelete} onTask={onTask} />}
      {!list.length && !snap.compose && (file === null
        ? <EmptyPanel size="inline" icon="chat" title="No file to comment on" body="Open a file from this project to comment on its lines." />
        : <EmptyPanel size="inline" icon="chat" title={resolved.length ? "Nothing open in this file" : "No comments in this file"} {...(snap.canWrite ? { body: `Go to a line and press ${formatShortcut(COMMENT_KEY)}.` } : {})} />)}
      {missing.length > 0 && <section>
        <h3>Not in your copy of this file</h3>
        <p class="ed-cm-note">The lines these are about are different here, or not here at all.</p>
        <Threads desk={desk} snap={snap} list={missing} label="Comments on lines that are not in your copy" onDelete={onDelete} onTask={onTask} />
      </section>}
      <Others list={snap.others} fresh={snap.elsewhere} desk={desk} />
      {snap.here.length > 0 && <p class="ed-cm-note ed-cm-foot">Teammates can see that you have this file open, and which line you are on. Its name can also show beside yours in Here now.</p>}
    </>}
  </>;

  return (
    <aside ref={root} class="ed-comments" aria-label="Comments" onKeyDown={keys} data-mini-region="comments" data-mini-region-label="Comments">
      <div class="ed-cm-bar">
        {away && <IconButton icon="left" size={14} label="Back to the open file" onClick={() => desk.back()} />}
        <h2 ref={title} tabIndex={-1}>Comments</h2>
        {compact && <CommentPeople desk={desk} max={2} />}
        {!away && open.some((h) => h.line !== null) && <>
          <IconButton icon="up" size={14} label="Previous comment" shortcut={PREVIOUS_KEY} onClick={() => desk.step(-1)} />
          <IconButton icon="down" size={14} label="Next comment" shortcut={NEXT_KEY} onClick={() => desk.step(1)} />
        </>}
        {snap.canWrite && snap.front && !away && !snap.compose && <IconButton icon="plus" size={14} label="Comment on this line" shortcut={COMMENT_KEY} onClick={() => desk.compose()} />}
        <IconButton icon="x" size={14} label="Close comments" onClick={() => desk.closePanel()} />
      </div>
      <div ref={page} class="ed-cm-body">{body}</div>
      {ask?.what === "delete" && <Dialog title={ask.note === ask.here.thread.first ? "Delete this comment?" : "Delete this reply?"} width={380} onClose={() => setAsk(null)}
        sub={ask.note === ask.here.thread.first && ask.here.thread.replies.length ? "Your words go for everyone. The replies stay." : "It goes for everyone. This can't be undone."}
        footer={<><Button onClick={() => setAsk(null)}>Cancel</Button><Button kind="danger" onClick={() => { const { here, note } = ask; setAsk(null); void desk.remove(here.thread, note); }}>Delete</Button></>} />}
      {ask?.what === "clear" && <Dialog title={`Clear ${count(snap.clearable, "old comment")}?`} width={400} onClose={() => setAsk(null)}
        sub={`These were resolved over a month ago. They and their replies go for everyone in ${snap.team}. This can't be undone.`}
        footer={<><Button onClick={() => setAsk(null)}>Cancel</Button><Button kind="danger" onClick={() => { setAsk(null); void desk.clearOld(); }}>Clear them</Button></>} />}
      {tasking && snap.team && <TaskForm key={tasking} desk={desk} team={snap.team} id={tasking} thread={asked ?? null} canWrite={snap.canWrite} onClose={() => { setTasking(null); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('.ed-cm-thread[data-on="true"] .ed-cm-end .mini-ib')?.focus()); }} />}
    </aside>
  );
}

const haveOpen = (readers: Reader[]): string => (readers.length === 1 ? `${readers[0]?.name ?? "A teammate"} has this file open` : `${readers.length} teammates have this file open`);

/** Who else has the file open, by its name. A press lists them, each with their line. */
export function CommentPeople({ desk, max = 3 }: { desk: Desk; max?: number }) {
  const { readers } = useSnap(desk), [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!readers.length) return null;
  const words = haveOpen(readers);
  return <>
    <button type="button" class="ed-cm-people" aria-haspopup="menu" aria-expanded={!!at} aria-label={words} title={words}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: Math.max(8, r.right - 220), y: r.bottom + 6 }); }}>
      <span aria-hidden="true"><PresenceStack peers={readers.slice(0, max)} max={max} /></span>
      {readers.length > max && <span aria-hidden="true">+{readers.length - max}</span>}
    </button>
    {at && <Popover x={at.x} y={at.y} width={220} label={words} onClose={() => setAt(null)}>
      {readers.map((r) => <MenuItem key={r.id} sub={linesWords(r.line, r.line)} onClick={() => { setAt(null); desk.goTo(r); }}>{r.name}</MenuItem>)}
    </Popover>}
  </>;
}

/** "3 comments, 1 new" in the status bar, which opens the panel. Also says, once, what arrived. */
export function CommentCount({ desk }: { desk: Desk }) {
  const snap = useSnap(desk);
  const open = snap.here.filter((h) => !h.thread.resolved).length, fresh = snap.here.reduce((n, h) => n + h.fresh, 0), other = snap.elsewhere;
  const words = open || fresh ? (open ? countWords(open, fresh) : `${fresh} new`) : other ? `${count(other, "new comment")} in other files` : null;
  const more = (open || fresh) && other ? `, ${other} new in other files` : "";
  return <>
    {words && <button type="button" class="sb ed-comments-count" aria-expanded={snap.open} title={`${snap.open ? "Close comments" : "Show comments"}${more}`} onClick={() => desk.togglePanel()}>{words}<span class="ed-cm-else">{more}</span></button>}
    <span class="sr-only" role="status">{snap.said}</span>
  </>;
}
