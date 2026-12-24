// Comments on a line (Labs, `labsComments`), what is drawn: the panel beside the text, the people who have the file open, and
// the count in the status bar. All of it is drawn from desk.ts, and words from teammates are only ever drawn as text.
import type { JSX } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ago, Banner, Button, Dialog, EmptyPanel, formatShortcut, IconButton, MenuItem, Popover, PresenceStack, Segmented, Spinner, TextArea } from "@mini/kit";
import { basename } from "../paths";
import type { Desk, Elsewhere, Here, Snap, Unsent } from "./desk";
import { count, countWords, drawn, linesWords, MAX_TEXT, nameOf, type Note, notesOf, type Reader } from "./model";
import { COMMENT_KEY, NEXT_KEY, PREVIOUS_KEY } from "./useComments";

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
function Writing({ label, value, onInput, verb, busy, onSend, onCancel, placeholder, rows = 3, blocked }: {
  label: string; value: string; onInput(text: string): void; verb: string; busy: boolean; onSend(): void; onCancel?: () => void; placeholder?: string; rows?: number; blocked?: boolean;
}) {
  const left = MAX_TEXT - value.length, ready = !!value.trim() && left >= 0 && !busy && !blocked;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are heard from the text box and the buttons inside
    <div class="ed-cm-write" onKeyDown={(e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); e.stopPropagation(); if (ready && !e.repeat) onSend(); }
      else if (e.key === "Escape" && onCancel && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onCancel(); }
    }}>
      <TextArea ariaLabel={label} value={value} rows={rows} maxLength={MAX_TEXT} onInput={onInput} {...(placeholder ? { placeholder } : {})} {...(left < 200 ? { hint: `${count(Math.max(0, left), "letter")} left` } : {})} />
      <div class="ed-cm-acts">
        {onCancel && <Button size="sm" kind="ghost" onClick={onCancel}>Cancel</Button>}
        <Button size="sm" kind="primary" disabled={!ready} title={formatShortcut("Mod+Enter")} onClick={onSend}>{busy ? "Sending…" : verb}</Button>
      </div>
    </div>
  );
}

function Composer({ desk, snap }: { desk: Desk; snap: Snap }) {
  const c = snap.compose;
  if (!c) return null;
  const { anchor } = c, where = linesWords(anchor.line, anchor.to);
  return (
    <section class="ed-cm-new" aria-label="New comment">
      <h3>Comment on {where.toLowerCase()}</h3>
      <div class="ed-cm-sent">
        {anchor.above.length > 0 && <Lines dim text={[...anchor.above].reverse().join("\n")} />}
        <Lines text={anchor.quote} cut={anchor.cut} label={`${where} as teammates will see ${anchor.to > anchor.line ? "them" : "it"}`} />
        {anchor.below.length > 0 && <Lines dim text={anchor.below.join("\n")} />}
      </div>
      <p class="ed-cm-note">Teammates in {snap.team} will see your comment, this file's path (<bdi>{c.path}</bdi>) and these lines.</p>
      {c.secret && <p class="ed-cm-warn" role="alert">One of these lines looks like it holds a password or a key. Teammates would see it.</p>}
      <Writing label="Your comment" value={c.text} onInput={(t) => desk.typeCompose(t)} verb="Post comment" busy={snap.busy} onSend={() => void desk.post()} onCancel={() => desk.cancelCompose(true)} placeholder="Write a comment" blocked={snap.full} />
    </section>
  );
}

function Said({ desk, snap, here, note, onDelete }: { desk: Desk; snap: Snap; here: Here; note: Note; onDelete(): void }) {
  const [text, setText] = useState<string | null>(null), box = useRef<HTMLLIElement>(null);
  const start = () => { setText(desk.draft("edit", note.key) || note.text); requestAnimationFrame(() => box.current?.querySelector("textarea")?.focus()); };
  const stop = () => { setText(null); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(".mini-ib")?.focus()); };
  return (
    <li ref={box} class="ed-cm-said">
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
      {text === null ? <p class="ed-cm-words">{drawn(note.text)}</p>
        : <Writing label="Edit your words" value={text} onInput={(t) => { setText(t); desk.keepDraft("edit", note.key, t); }} verb="Save" busy={snap.busy} onCancel={stop} onSend={() => void desk.edit(note, text).then((ok) => { if (ok) stop(); })} />}
    </li>
  );
}

function ThreadCard({ desk, snap, here, onDelete }: { desk: Desk; snap: Snap; here: Here; onDelete(note: Note): void }) {
  const { thread: t } = here, on = snap.active === t.id, id = useId(), notes = notesOf(t);
  const [reply, setReply] = useState(() => desk.draft("reply", t.id));
  const first = t.first ? drawn(t.first.text) : "This comment was deleted";
  return (
    <li class="ed-cm-thread" data-on={on ? "true" : undefined} data-thread={t.id}>
      <button type="button" class="ed-cm-head" aria-expanded={on} aria-controls={on ? id : undefined} onClick={() => desk.toggle(t.id)}>
        <span class="ed-cm-top">
          <span class="ed-cm-line">{here.line === null ? `Was ${linesWords(t.anchor.line, t.anchor.to).toLowerCase()}` : linesWords(here.line, here.to)}</span>
          {here.fresh > 0 && !on && <span class="ed-cm-tag">{here.fresh === 1 ? "New" : `${here.fresh} new`}</span>}
          <span class="ed-cm-who">{t.first?.mine ? "You" : nameOf(t.by)}</span>
        </span>
        {!on && <span class="ed-cm-peek">{first}</span>}
        {!on && t.replies.length > 0 && <span class="ed-cm-more">{count(t.replies.length, "reply", "replies")}</span>}
      </button>
      {here.line === null && !on && <Lines text={t.anchor.quote} cut={t.anchor.cut} />}
      {on && <div id={id} class="ed-cm-open">
        {(here.line === null || here.changed) && <>
          {here.changed && <p class="ed-cm-note">This line has changed since the comment. It said:</p>}
          <Lines text={t.anchor.quote} cut={t.anchor.cut} label="The lines this comment is about" />
        </>}
        <ol class="ed-cm-notes">
          {!t.first && <li class="ed-cm-said"><p class="ed-cm-note">{nameOf(t.by)} deleted the first comment.</p></li>}
          {notes.map((n) => <Said key={n.key} desk={desk} snap={snap} here={here} note={n} onDelete={() => onDelete(n)} />)}
        </ol>
        {t.resolved && <p class="ed-cm-note">Resolved by {nameOf(t.resolved.by)}, {ago(t.resolved.at)}</p>}
        {snap.canWrite && !t.resolved && <Writing label="Your reply" rows={2} value={reply} placeholder="Write a reply" verb="Reply" busy={snap.busy} blocked={snap.full}
          onInput={(text) => { setReply(text); desk.keepDraft("reply", t.id, text); }} onSend={() => void desk.reply(t.id, reply).then((ok) => { if (ok) setReply(""); })} />}
        {snap.canWrite && <div class="ed-cm-acts"><Button size="sm" icon={t.resolved ? "refresh" : "check"} disabled={snap.busy} onClick={() => void desk.resolve(t, !t.resolved)}>{t.resolved ? "Reopen" : "Resolve"}</Button></div>}
      </div>}
    </li>
  );
}

function Threads({ list, ...rest }: { desk: Desk; snap: Snap; list: Here[]; label: string; onDelete(h: Here, note: Note): void }) {
  return <ul class="ed-cm-list" aria-label={rest.label}>{list.map((h) => <ThreadCard key={h.thread.id} desk={rest.desk} snap={rest.snap} here={h} onDelete={(n) => rest.onDelete(h, n)} />)}</ul>;
}

function Others({ list, desk }: { list: Elsewhere[]; desk: Desk }) {
  if (!list.length) return null;
  return (
    <section>
      <h3>In other files</h3>
      <ul class="ed-cm-files">
        {list.map((o) => {
          const at = o.path.lastIndexOf("/");
          return (
            <li key={o.path}><button type="button" class="ed-cm-file" title={o.path} onClick={() => void desk.goOther(o.path)}>
              <span class="ed-cm-name"><b>{drawn(o.path.slice(at + 1))}</b>{at > 0 && <span>{drawn(o.path.slice(0, at))}</span>}</span>
              <span class="ed-cm-count">{o.open ? countWords(o.open, o.fresh) : `${o.fresh} new`}</span>
            </button></li>
          );
        })}
      </ul>
    </section>
  );
}

function NotSent({ list, desk, busy }: { list: Unsent[]; desk: Desk; busy: boolean }) {
  if (!list.length) return null;
  return (
    <section>
      <h3>Not sent</h3>
      <p class="ed-cm-note">These could not be shared. They are kept on this device until you choose.</p>
      <ul class="ed-cm-list">
        {list.map((u) => <li key={u.key} class="ed-cm-thread ed-cm-unsent">
          <p class="ed-cm-words">{u.words || u.what}</p>
          <div class="ed-cm-acts"><Button size="sm" kind="ghost" onClick={() => void desk.letGo(u.key)}>Let it go</Button><Button size="sm" disabled={busy} onClick={() => void desk.sendAgain(u.key)}>Try again</Button></div>
        </li>)}
      </ul>
    </section>
  );
}

export function CommentsPanel({ desk, compact }: { desk: Desk; compact: boolean }) {
  const snap = useSnap(desk), root = useRef<HTMLElement>(null), title = useRef<HTMLHeadingElement>(null);
  const [ask, setAsk] = useState<{ what: "delete"; here: Here; note: Note } | { what: "clear" } | null>(null);
  // Asked for by a key, a mark or a menu: the focus goes to what was asked for, and only then.
  useLayoutEffect(() => {
    if (!snap.asked || !snap.focus) return;
    const t = requestAnimationFrame(() => {
      const el = root.current;
      const to = snap.focus === "compose" ? el?.querySelector<HTMLElement>(".ed-cm-new textarea") : snap.focus === "thread" ? el?.querySelector<HTMLElement>('.ed-cm-thread[data-on="true"] .ed-cm-head') : title.current;
      to?.focus({ preventScroll: true });
      to?.closest(".ed-cm-thread, .ed-cm-new")?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(t);
  }, [snap.asked]);

  const away = snap.away, open = snap.here.filter((h) => !h.thread.resolved), resolved = snap.here.filter((h) => h.thread.resolved);
  const list = away ? away.list.filter((h) => !h.thread.resolved) : snap.tab === "resolved" && resolved.length ? resolved : open;
  const placed = list.filter((h) => h.line !== null), missing = list.filter((h) => h.line === null);
  const onDelete = (here: Here, note: Note) => setAsk({ what: "delete", here, note });
  const keys = (e: JSX.TargetedKeyboardEvent<HTMLElement>) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); e.stopPropagation(); desk.closePanel(); } };
  const file = snap.front ? drawn(basename(snap.front)) : null;

  let body: JSX.Element;
  if (snap.error) body = <EmptyPanel size="inline" kind="error" title="Comments could not be opened" body="Check your connection, then try again." action={{ label: "Try again", icon: "refresh", onClick: () => void desk.enter(true) }} />;
  else if (snap.shut) body = <EmptyPanel size="inline" icon="lock" title="You can no longer read these comments" body={`Ask someone who looks after ${snap.team} if you still need them.`} />;
  else if (snap.loading) body = <p class="ed-cm-note" role="status"><Spinner color="var(--muted)" /> Loading comments…</p>;
  else body = <>
    {snap.offline && <p class="ed-cm-note">You are offline. {snap.canWrite ? "What you write is sent when you are back." : "New comments show when you are back."}</p>}
    {!snap.canWrite && <p class="ed-cm-note">You can read comments here, but not write them.</p>}
    {snap.canWrite && snap.near && <Banner tone="warn" role="note" {...(snap.clearable ? { action: <Button size="sm" onClick={() => setAsk({ what: "clear" })}>Clear old ones</Button> } : {})}>
      {snap.full ? "There is no room for more comments." : "The space for comments is almost used up."} {snap.clearable ? `${count(snap.clearable, "comment")} resolved over a month ago can be cleared.` : "Comments can be cleared a month after they are resolved."}
    </Banner>}
    <Composer desk={desk} snap={snap} />
    <NotSent list={snap.unsent} desk={desk} busy={snap.busy} />
    {away ? <section>
      <h3>{drawn(basename(away.path))}</h3>
      <p class="ed-cm-note">This file isn't in your copy of the project, so it can't be opened here. These are its comments.</p>
      <Threads desk={desk} snap={snap} list={list} label={`Comments on ${drawn(basename(away.path))}`} onDelete={onDelete} />
    </section> : <>
      {resolved.length > 0 && !snap.compose && <Segmented label="Which comments" items={[{ value: "open", label: `Open ${open.length}` }, { value: "resolved", label: `Resolved ${resolved.length}` }]} value={snap.tab} onChange={(v) => desk.pickTab(v)} />}
      {placed.length > 0 && <Threads desk={desk} snap={snap} list={placed} label={`Comments on ${file}`} onDelete={onDelete} />}
      {!list.length && !snap.compose && (file === null
        ? <EmptyPanel size="inline" icon="chat" title="No file to comment on" body="Open a file from this project to comment on its lines." />
        : <EmptyPanel size="inline" icon="chat" title={resolved.length ? "Nothing open in this file" : "No comments in this file"} {...(snap.canWrite ? { body: `Go to a line and press ${formatShortcut(COMMENT_KEY)}.` } : {})} />)}
      {missing.length > 0 && <section>
        <h3>Not in your copy of this file</h3>
        <p class="ed-cm-note">The lines these are about are different here, or not here at all.</p>
        <Threads desk={desk} snap={snap} list={missing} label="Comments on lines that are not in your copy" onDelete={onDelete} />
      </section>}
      <Others list={snap.others} desk={desk} />
      {snap.here.length > 0 && <p class="ed-cm-note ed-cm-foot">Teammates can see that you have this file open, and which line you are on.</p>}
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
      <div class="ed-cm-body">{body}</div>
      {ask?.what === "delete" && <Dialog title={ask.note === ask.here.thread.first ? "Delete this comment?" : "Delete this reply?"} width={380} onClose={() => setAsk(null)}
        sub={ask.note === ask.here.thread.first && ask.here.thread.replies.length ? "Your words go for everyone. The replies stay." : "It goes for everyone. This can't be undone."}
        footer={<><Button onClick={() => setAsk(null)}>Cancel</Button><Button kind="danger" onClick={() => { const { here, note } = ask; setAsk(null); void desk.remove(here.thread, note); }}>Delete</Button></>} />}
      {ask?.what === "clear" && <Dialog title={`Clear ${count(snap.clearable, "old comment")}?`} width={400} onClose={() => setAsk(null)}
        sub={`These were resolved over a month ago. They and their replies go for everyone in ${snap.team}. This can't be undone.`}
        footer={<><Button onClick={() => setAsk(null)}>Cancel</Button><Button kind="danger" onClick={() => { setAsk(null); void desk.clearOld(); }}>Clear them</Button></>} />}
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
  const open = snap.here.filter((h) => !h.thread.resolved).length, fresh = snap.here.reduce((n, h) => n + h.fresh, 0), other = snap.others.reduce((n, o) => n + o.fresh, 0);
  const words = open || fresh ? (open ? countWords(open, fresh) : `${fresh} new`) : other ? `${count(other, "new comment")} in other files` : null;
  return <>
    {words && <button type="button" class="sb ed-comments-count" aria-expanded={snap.open} title={snap.open ? "Close comments" : "Show comments"} onClick={() => desk.togglePanel()}>{words}</button>}
    <span class="sr-only" role="status">{snap.said}</span>
  </>;
}
