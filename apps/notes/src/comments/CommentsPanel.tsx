// Comments on the text (labs), what is drawn: the panel beside the note, and the count in the status bar. Words from teammates
// are only ever drawn as text. It holds nothing itself but what is being asked and typed; useTextComments.ts has the rest.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, EmptyPanel, IconButton, RollingFigures, Segmented, Spinner, ago, formatShortcut, useListMotion, useMakesRoom, useUnfold } from "@mini/kit";
import { useOpened } from "../ui/motion";
import type { Ref } from "../ui/types";
import { Change } from "./Change";
import { SuggestBox } from "./SuggestBox";
import { WHY, inWords, type Fit } from "./suggest";
import { WordsBox } from "./WordsBox";
import { count, countWords, forMe, nameOf, notesOf, piecesOf, shortQuote, draftOf, wordsOf, type Draft, type Here, type Note, type Thread } from "./model";
import { COMMENT_KEY, NEXT_KEY, PREVIOUS_KEY, type TextComments } from "./useTextComments";
import "./comments.css";

/** Words that cannot be sent now, because one may only read here or the comment was resolved, stay in their box to be copied. */
const Stuck = ({ why }: { why: string }) => <p class="nc-note" role="status">{why} Copy your words if you still need them.</p>;
const ONLY_READ = "You can only read here now, so this can't be sent.";

function Said({ c, note, why, open, onDelete }: { c: TextComments; note: Note; /** The reason of a suggestion, which may be left out. */ why: boolean; /** Its thread is not resolved. */ open: boolean; onDelete: () => void }) {
  const own = note.mine && c.canWrite, draft = note.mine ? c.editing(note) : null, row = useRef<HTMLLIElement>(null), was = useRef(false);
  // The keyboard goes back to where it came from.
  useEffect(() => { if (was.current && !draft) row.current?.querySelector<HTMLElement>(".nc-own button")?.focus({ preventScroll: true }); was.current = !!draft; }, [!!draft]);
  return (
    <li ref={row} data-flip-key={note.key} class="nc-said">
      <div class="nc-by">
        <b>{note.mine ? "You" : nameOf(note.by)}</b>
        <time dateTime={new Date(note.at).toISOString()} title={new Date(note.at).toLocaleString()}>{ago(note.at)}</time>
        {note.edited && <span title={`Edited ${new Date(note.edited).toLocaleString()}`}>edited</span>}
        {note.pending && <span>Not sent yet</span>}
        {own && !draft && <span class="nc-own">
          {open && <IconButton icon="edit" size={13} label={why ? "Edit your reason" : "Edit"} onClick={() => c.edit(note, draftOf(note))} />}
          <IconButton icon="trash" size={13} label="Delete" onClick={onDelete} />
        </span>}
      </div>
      {draft && !own && <Stuck why={ONLY_READ} />}
      {draft ? <WordsBox label={why ? "Your reason" : "Your words"} placeholder={why ? "Why (optional)" : "Write something"} verb="Save" rows={2} focus empty={why} draft={draft} people={c.people} busy={c.busy} blocked={!own}
        onDraft={(d) => c.edit(note, d)} onSend={() => void c.saveEdit(note)} onCancel={() => c.edit(note, null)} />
        : note.text && <p class="nc-words">{piecesOf(note, c.me).map((p, i) => ("text" in p ? p.text : <span key={i} class="nc-name" data-me={p.me ? "" : undefined}>@{p.name}</span>))}</p>}
    </li>
  );
}

/** "just now", "yesterday", "3 min ago": a time in the middle of a sentence. */
const agoInWords = (at: number): string => ago(at).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase());
/** How it ended, and by whom. */
function settledWords({ by, at, how }: NonNullable<Thread["resolved"]>, fit: Fit | undefined, me: string): string {
  const mine = by.id === me, when = agoInWords(at);
  // Accepting it was begun and never said to be done: the note itself tells whether the words went in.
  if (how === "accepting" && fit?.can) return `${mine ? "You" : nameOf(by)} began to accept this, ${when}, but the words are not in the note.`;
  return `${how === "declined" ? "Declined" : how ? "Accepted" : "Resolved"} by ${mine ? "you" : nameOf(by)}, ${when}`;
}
/** The same in one word, for a suggestion whose card is closed. */
const outcome = (t: Thread, fit: Fit | undefined): string | null => (!t.resolved?.how || (t.resolved.how === "accepting" && fit?.can) ? null : t.resolved.how === "declined" ? "Declined" : "Accepted");

function ThreadCard({ c, here: { thread: t, at, fit }, onDelete }: { c: TextComments; here: Here; onDelete: (note: Note) => void }) {
  const on = c.active === t.id, id = useId(), reply = c.kept(t.id);
  const write = (d: Draft) => c.keep(t.id, d);
  const mine = forMe(t, c.me), asks = t.suggest !== undefined;
  const typed = !!reply.text.trim(), settled = t.resolved && settledWords(t.resolved, fit, c.me), ended = asks ? outcome(t, fit) : null;
  /** Something of mine here is being changed, and its Save is the main button. */
  const changing = notesOf(t).some((n) => c.editing(n)), settle = <Button size="sm" icon={t.resolved ? "refresh" : "check"} disabled={c.busy} onClick={() => void c.resolve(t, !t.resolved)}>{t.resolved ? "Reopen" : "Resolve"}</Button>;
  const decide = (accept: boolean) => void c.decide(t, accept, reply);
  // On one row with Reply. What they say never changes under the pointer: that the reply goes too is in the box, and in their name.
  const verdict = <>
    <Button size="sm" disabled={c.busy} label={typed ? "Reply and decline" : undefined} title={typed ? "Reply and decline" : undefined} onClick={() => decide(false)}>Decline</Button>
    {c.canChange && fit?.can && <Button size="sm" kind="primary" disabled={c.busy} label={typed ? "Reply and accept" : undefined} title={typed ? "Reply and accept" : inWords(t.about.quote, t.suggest ?? "", 90)} onClick={() => decide(true)}>Accept</Button>}
  </>;
  const card = useRef<HTMLLIElement>(null), said = useRef<HTMLOListElement>(null), before = useUnfold(card, on);
  useListMotion(said, notesOf(t).map((n) => n.key));
  return (
    <li ref={card} data-flip-key={t.id} class="nc-thread" data-on={on ? "" : undefined} data-thread={t.id}>
      <button type="button" class="nc-head" aria-expanded={on} aria-controls={on ? id : undefined} onClick={() => { before(); c.show(on ? null : t.id); }}>
        {t.suggest !== undefined ? <><span class="nc-kind">Suggested change</span><Change was={t.about.quote} now={t.suggest} whole={on} /></> : <span class="nc-quote">{shortQuote(t.about.quote, on ? 240 : 90)}</span>}
        {!on && <span class="nc-peek"><b>{t.first?.mine ? "You" : nameOf(t.by)}</b> {t.first ? wordsOf(t.first, c.me) : "deleted the first comment"}</span>}
        {!on && (t.replies.length > 0 || mine || ended) && <span class="nc-more">{ended && <span>{ended}</span>}{t.replies.length > 0 && <span>{count(t.replies.length, "reply", "replies")}</span>}{mine && <span class="nc-tag">For you</span>}</span>}
      </button>
      {on && <div id={id} class="nc-open">
        {at?.changed && !asks && <p class="nc-note">These words were edited after the comment.</p>}
        <ol ref={said} class="nc-notes">
          {!t.first && <li class="nc-said"><p class="nc-note">{nameOf(t.by)} deleted the first comment.</p></li>}
          {notesOf(t).map((n) => <Said key={n.key} c={c} note={n} why={asks && n === t.first} open={!t.resolved} onDelete={() => onDelete(n)} />)}
        </ol>
        {settled && <p class="nc-note">{settled}</p>}
        {asks && !t.resolved && c.canWrite && fit && !fit.can && <p class="nc-note">{WHY[fit.why]}</p>}
        {typed && (!c.canWrite || !!t.resolved) && <Stuck why={c.canWrite ? "This was resolved before you sent your reply." : ONLY_READ} />}
        {((c.canWrite && !t.resolved) || typed) && <WordsBox label="Your reply" placeholder={asks ? "Reply, or say why with Accept or Decline" : "Write a reply, @ to mention"} verb="Reply" quiet={asks || changing} beside={c.canWrite && !t.resolved && !asks && settle} after={c.canWrite && !t.resolved && asks && verdict} rows={2} draft={reply} people={c.people} busy={c.busy} blocked={c.space.full || !c.canWrite || !!t.resolved}
          onDraft={write} onSend={() => void c.reply(t, reply).then((ok) => { if (ok) write({ text: "", picked: [] }); })} />}
        {/* What was accepted is opened again only where the words it was about stand in the note as they did. */}
        {c.canWrite && t.resolved && (!asks || !t.resolved.how || t.resolved.how === "declined" || fit?.can) && <div class="nc-acts nc-end">{settle}</div>}
      </div>}
    </li>
  );
}

/** `view`: which comments these are, so that Open and Resolved, and another note, are other rows. */
function Threads({ c, list, view, label, onDelete }: { c: TextComments; list: Here[]; view: string; label: string; onDelete: (thread: Thread, note: Note) => void }) {
  const box = useRef<HTMLUListElement>(null);
  useListMotion(box, list.map((h) => h.thread.id), { view, selector: ":scope > [data-flip-key]" });
  return <ul ref={box} class="nc-list" aria-label={label}>{list.map((h) => <ThreadCard key={h.thread.id} c={c} here={h} onDelete={(note) => onDelete(h.thread, note)} />)}</ul>;
}

function NotSent({ c, after }: { c: TextComments; /** One was dealt with, and its buttons may be gone. */ after: () => void }) {
  if (!c.unsent.length) return null;
  return (
    <section>
      <h3>Not sent</h3>
      <p class="nc-note">These could not be shared. They are kept on this device until you choose.</p>
      <ul class="nc-list">
        {c.unsent.map((u) => <li key={u.key} class="nc-thread nc-unsent">
          <p class="nc-words">{u.words || u.what}</p>
          <div class="nc-acts"><Button size="sm" kind="ghost" onClick={() => void c.letGo(u.key).then(after)}>Let it go</Button><Button size="sm" disabled={c.busy} onClick={() => void c.again(u.key).then(after)}>Try again</Button></div>
        </li>)}
      </ul>
    </section>
  );
}

export function CommentsPanel({ comments: c, taRef, previewRef }: { comments: TextComments; taRef: Ref<HTMLTextAreaElement | null>; previewRef: Ref<HTMLElement | null> }) {
  const root = useRef<HTMLElement>(null), title = useRef<HTMLHeadingElement>(null), page = useRef<HTMLDivElement>(null);
  useOpened(root);
  // Someone who may only read now keeps what they had written, and is offered nothing new to write.
  const composes = !!c.compose && (c.canWrite || !!c.compose.draft.text.trim() || (!!c.compose.suggest && c.compose.wording !== c.compose.about.quote));
  useMakesRoom(page, composes ? "new" : "", ":scope > .nc-new");
  const [done, setDone] = useState(false), [ask, setAsk] = useState<{ thread: Thread; note: Note } | "clear" | null>(null);
  const open = c.here.filter((h) => !h.thread.resolved), resolved = c.here.filter((h) => h.thread.resolved);
  // A thread that is asked for is on the list it is on.
  const ended = resolved.find((h) => h.thread.id === c.active)?.thread.resolved, activeDone = !!ended, asked = `${c.active} ${c.asked.times}`, followed = useRef(asked);
  useEffect(() => {
    // One I just closed goes from the list I am working through; the list stays.
    const here = followed.current === asked && ended?.by.id === c.me;
    followed.current = asked;
    if (c.active && !here) setDone(activeDone);
  }, [asked, activeDone]);
  useEffect(() => { if (c.compose) setDone(false); }, [!!c.compose]);
  // Words that a suggestion took out were not lost.
  const shown = done && resolved.length ? resolved : open, lost = (h: Here) => !h.at && !h.thread.resolved?.how, placed = shown.filter((h) => !lost(h)), removed = shown.filter(lost);
  // Asked for by a key or a button: the keyboard goes to what was asked for, and only then.
  useLayoutEffect(() => {
    const what = c.asked.focus;
    if (!what) return;
    const t = requestAnimationFrame(() => {
      const el = root.current;
      const to = (what === "compose" && el?.querySelector<HTMLElement>(".nc-new textarea")) || (what === "thread" && el?.querySelector<HTMLElement>(".nc-thread[data-on] .nc-head")) || title.current;
      to?.focus({ preventScroll: true });
      to?.closest(".nc-thread, .nc-new")?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(t);
  }, [c.asked.times]);
  const back = () => (taRef.current ?? previewRef.current)?.focus({ preventScroll: true });
  const close = () => { c.close(); back(); };
  const stay = () => requestAnimationFrame(() => { const at = document.activeElement; if (!at || at === document.body || at.matches(":disabled")) title.current?.focus({ preventScroll: true }); });
  const list = (hs: Here[], label: string) => <Threads c={c} list={hs} view={`${hs[0]?.thread.note} ${shown === resolved ? "resolved" : "open"}`} label={label} onDelete={(thread, note) => setAsk({ thread, note })} />;
  const how = `Choose words in the note and press ${formatShortcut(COMMENT_KEY)} to comment on them or suggest a change.`;
  return (
    <aside ref={root} class="note-comments" aria-label="Comments on the text" data-mini-region="editor/comments" data-mini-region-label="Comments on the text"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close(); } }}>
      <div class="nc-bar">
        <h2 ref={title} tabIndex={-1}>Comments</h2>
        {open.some((h) => h.at) && <>
          <IconButton icon="up" size={14} label="Previous comment" shortcut={PREVIOUS_KEY} onClick={() => c.step(-1)} />
          <IconButton icon="down" size={14} label="Next comment" shortcut={NEXT_KEY} onClick={() => c.step(1)} />
        </>}
        {c.canWrite && !c.compose && <IconButton icon="plus" size={14} label="Comment on the chosen words" shortcut={COMMENT_KEY} onClick={c.start} />}
        <IconButton icon="x" size={14} label="Close comments" onClick={close} />
      </div>
      <div ref={page} class="nc-body">
        {c.state === "failed" ? <EmptyPanel size="inline" kind="error" title="Comments could not be opened" body="Check your connection, then try again." action={{ label: "Try again", icon: "refresh", onClick: c.retry }} />
          : c.state === "shut" ? <EmptyPanel size="inline" icon="lock" title="You can no longer read these comments" body={`Ask someone who looks after ${c.team} if you still need them.`} />
          : c.state === "loading" ? <p class="nc-note" role="status"><Spinner color="var(--muted)" /> Loading comments…</p>
          : <>
            {c.offline && <p class="nc-note">You are offline. {c.canWrite ? "What you write is sent when you are back." : "New comments show when you are back."}</p>}
            {!c.canWrite && <p class="nc-note">You can read comments here, but not write them.</p>}
            {c.canWrite && c.space.near && <Banner tone="warn" role="note" {...(c.space.old ? { action: <Button size="sm" onClick={() => setAsk("clear")}>Clear old ones</Button> } : {})}>
              {c.space.full ? "There is no room for more comments." : "The space for comments is almost used up."} {c.space.old ? "" : "Comments can be cleared a month after they are resolved."}
            </Banner>}
            {composes && c.compose && <section class="nc-new" aria-label={c.compose.suggest ? "New suggestion" : "New comment"}>
              {!c.canWrite && <Stuck why={ONLY_READ} />}
              <Segmented kind="choice" label="What to write" items={[{ value: "comment", label: "Comment" }, { value: "suggest", label: "Suggest a change" }]} value={c.compose.suggest ? "suggest" : "comment"} onChange={(v) => c.turn(v === "suggest")} />
              <p class="nc-quote">{shortQuote(c.compose.about.quote, 240)}</p>
              {c.compose.suggest ? <SuggestBox compose={c.compose} there={!!c.composeAt && !c.composeAt.changed} busy={c.busy} blocked={c.space.full || !c.canWrite} onWording={c.reword} onWhy={(text) => { if (c.compose) c.write({ ...c.compose.draft, text }); }} onSend={() => void c.post()} onCancel={() => { c.cancel(); back(); }} /> : <>
              {!c.composeAt && <p class="nc-note">These words are no longer in the note. The comment will say what they were.</p>}
              <WordsBox label="Your comment" placeholder="Write a comment, @ to mention" verb="Post comment" rows={3} draft={c.compose.draft} people={c.people} busy={c.busy} blocked={c.space.full || !c.canWrite}
                onDraft={c.write} onSend={() => void c.post()} onCancel={() => { c.cancel(); back(); }} /></>}
              <p class="nc-note">Everyone in {c.team} can read it.</p>
            </section>}
            <NotSent c={c} after={stay} />
            {resolved.length > 0 && <Segmented label="Which comments" items={[{ value: "open", label: `Open ${open.length}` }, { value: "resolved", label: `Resolved ${resolved.length}` }]} value={shown === resolved ? "resolved" : "open"} onChange={(v) => { setDone(v === "resolved"); if (c.active) c.show(null); }} />}
            {placed.length > 0 && list(placed, "Comments on the text")}
            {removed.length > 0 && <section><h3>On text that was removed</h3>{list(removed, "Comments on text that was removed")}</section>}
            {!shown.length && !composes && <EmptyPanel size="inline" icon="chat" title={resolved.length ? "No open comments" : "No comments on the text"} {...(c.canWrite ? { body: how } : {})} />}
          </>}
      </div>
      {ask && ask !== "clear" && <Dialog title={ask.note === ask.thread.first ? ask.thread.suggest !== undefined ? "Delete this suggestion?" : "Delete this comment?" : "Delete this reply?"} width={380} onClose={() => setAsk(null)}
        sub={ask.note === ask.thread.first && ask.thread.replies.length ? "Your words go for everyone. The replies stay." : "It goes for everyone. This can't be undone."}
        footer={<><Button onClick={() => setAsk(null)}>Cancel</Button><Button kind="danger" onClick={() => { const { thread, note } = ask; setAsk(null); void c.remove(thread, note); }}>Delete</Button></>} />}
      {ask === "clear" && <Dialog title="Clear old comments?" width={400} onClose={() => setAsk(null)}
        sub={`Comments resolved over a month ago, and those of notes that were deleted, go for everyone in ${c.team}. This can't be undone.`}
        footer={<><Button onClick={() => setAsk(null)}>Cancel</Button><Button kind="danger" onClick={() => { setAsk(null); void c.clearOld(); }}>Clear them</Button></>} />}
    </aside>
  );
}

/** "3 comments, 1 for you" in the status bar, which opens the panel. */
export function CommentCount({ comments: c }: { comments: TextComments }) {
  if (!c.open) return null;
  return <button type="button" class="nc-count" aria-expanded={c.shown} title={c.shown ? "Close comments on the text" : "Show comments on the text"} onClick={c.toggle}><RollingFigures text={countWords(c.open, c.mine, c.suggested)} /></button>;
}
