// The parts of a shared document's review that say whose turn it is: asking teammates and telling them of a new revision (for
// whoever shares the document), what changed and the answer (for whoever looks), and one note with its replies. The rules and
// the words are in ../docRound.ts, the reads and writes in ../docRoundApi.ts; DocumentReviews.tsx puts them on the page.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Icon, LinkButton, Pill, TextArea, ago } from "@mini/kit";
import { changesBetween, type Changes } from "../docChanges";
import { noteWhere, type ReviewDetail, type ReviewNote } from "../docReview";
import { answererOf, dealtBody, LINE_MAX, STILL_OPEN, tellWords, whoWords, type NoteState, type Person, type Says, type Standing } from "../docRound";
import { NotSent, notSentWords, readChoices, sendAnswer, sendAsk, sendReply, type ReviewTeam } from "../docRoundApi";
import { ErrorState, LoadingRows, useResource } from "../kitx";
import { answered } from "../moves";
import * as api from "../portal";
import { isoDay } from "../projects";
import { plural } from "../util";
import { Under } from "./answerParts";
import "./docRound.css";

/** What was typed, kept while this page is open: closing a box, a new revision or a send that failed loses nothing. */
const drafts = new Map<string, string>();
/** Test hook. */
export const forgetDrafts = () => drafts.clear();
/** `start`: what the box holds before anybody types in it. */
export function useDraft(key: string, start = ""): [string, (text: string) => void] {
  const [text, paint] = useState(() => drafts.get(key) ?? start);
  return [text, (next) => { if (next !== start && (next || start)) drafts.set(key, next); else drafts.delete(key); paint(next); }];
}
export const keyOf = (t: ReviewTeam, ...about: string[]) => JSON.stringify([t.account, t.me.id, ...about]);

/** One send at a time, whatever is pressed meanwhile; `done` runs only when it went. A send that found something newer shows it. */
export function useSend(refresh: () => Promise<unknown>) {
  // `stale`: how many sends were refused because something newer is there. The person has been told, so the next one is about that.
  const [state, set] = useState<{ busy: boolean; problem: string; stale: number }>({ busy: false, problem: "", stale: 0 });
  const sending = useRef(false), live = useRef(true);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const send = async (go: () => Promise<void>, done?: () => void) => {
    if (sending.current) return;
    sending.current = true;
    set((s) => ({ ...s, busy: true, problem: "" }));
    let problem = "", stale = 0;
    try {
      await go();
      answered();
      if (live.current) done?.();
      await refresh();
    } catch (e) {
      problem = notSentWords(e);
      if (e instanceof NotSent && e.stale) { stale = 1; await refresh(); }
    } finally {
      sending.current = false;
      if (live.current) set((s) => ({ busy: false, problem, stale: s.stale + stale }));
    }
  };
  return { ...state, send, clear: () => set((s) => (s.problem ? { ...s, problem: "" } : s)) };
}
export const Problem = ({ children }: { children?: string }) => (children ? <p class="pt-answer-notice" role="alert">{children}</p> : null);

/** Puts the keyboard into a box that a press has opened. */
export function useEnter() {
  const at = useRef<HTMLDivElement>(null);
  const enter = (sel: string) => at.current?.querySelector<HTMLElement>(sel)?.focus({ preventScroll: false });
  return { at, enter };
}

// ---------------------------------------------------------------- the author: ask, and tell

export interface TurnProps { team: ReviewTeam; detail: ReviewDetail; st: Standing; refresh: () => Promise<unknown> }

/** Who is asked to look, or (`tell`) who hears that the new revision is ready and what changed in it. */
export function AskForm({ team, detail, st, refresh, tell: first, onClose }: TurnProps & { tell?: readonly Person[] | undefined; onClose: () => void }) {
  const { id } = detail.review;
  // The box keeps what it was opened for, also when a teammate changes the round meanwhile. A newer revision is written about once
  // the person has heard of it.
  const [tell] = useState(first), [latest, setLatest] = useState(st.latest);
  const res = useResource(() => readChoices(team), [team.project, team.me.id], false, ["members"]);
  const before = tell ?? (st.reviewers.length ? st.reviewers : undefined);
  const [picked, pick] = useState<ReadonlySet<string>>(() => new Set((before ?? []).map((p) => p.id)));
  const [changed, setChanged] = useDraft(keyOf(team, id, "changed"));
  const { busy, problem, stale, send, clear } = useSend(refresh);
  useEffect(() => { if (stale) setLatest(st.latest); }, [stale]);
  const { at, enter } = useEnter();
  const ready = !!res.data;
  useEffect(() => { if (ready) enter(tell ? "textarea" : "input"); }, [ready]);
  // Somebody told before who may not answer any more is not in the list, so they are not counted either.
  const known = new Map(st.reviewers.map((r) => [r.id, r]));
  const people = (res.data ?? []).filter((p) => picked.has(p.id)).map((p) => ({ ...p, seen: known.get(p.id)?.seen ?? 0 }));
  const rows = tell ? (res.data ?? []).filter((p) => known.has(p.id)) : res.data ?? [];
  const open = tell ? st.reviewers.filter((r) => picked.has(r.id) && r.open) : [];
  const label = tell ? tellWords(people, latest) : `Ask ${whoWords(people)}`;
  const day = st.ask?.day && !st.closed && st.ask.day >= isoDay() ? st.ask.day : undefined;
  const go = () => {
    if (people.length) void send(() => sendAsk(team, id, latest, people, { ...(tell ? { changed } : {}), was: st.ask?.at ?? 0, ...(day ? { day } : {}) }), () => { setChanged(""); onClose(); });
  };
  return (
    <div ref={at}><Under label={tell ? "Tell them it is ready" : "Ask for a review"} onClose={onClose}>
      {!res.data ? (res.error ? <ErrorState error={res.error} onRetry={() => void res.reload()} read /> : <LoadingRows rows={2} />)
        : !rows.length ? <p>{tell ? "Those who looked before are no longer in this project." : "Nobody else in this project can answer a review yet."}</p> : <>
          {tell && <TextArea label={`What changed in revision ${latest}? (optional)`} rows={2} value={changed} maxLength={LINE_MAX} disabled={busy} onInput={(v) => { setChanged(v); clear(); }} />}
          {(!tell || rows.length > 1) && <fieldset class="pt-doc-people"><legend class="lbl">{tell ? "Who to tell" : "Who should look at it?"}</legend>
            <div class={rows.length > 7 ? "pt-doc-many" : undefined}>{rows.map((p) => <Checkbox key={p.id} label={p.name} sub={p.sub} checked={picked.has(p.id)} disabled={busy} onChange={(on) => { clear(); pick((was) => { const next = new Set(was); if (on) next.add(p.id); else next.delete(p.id); return next; }); }} />)}</div>
          </fieldset>}
          {open.length > 0 && <p class="muted">{open.map((r) => `${plural(r.open, "note")} from ${r.name} ${r.open === 1 ? "is" : "are"} still open.`).join(" ")}</p>}
        </>}
      <Problem>{problem}</Problem>
      <div class="pt-answer-foot">
        <span class="muted">{people.length ? `${whoWords(people)} will see it under Needs you on Portal’s Home. Everyone in the project can see who was asked.` : ""}</span>
        <Button size="sm" kind="ghost" onClick={onClose}>Close</Button>
        <Button size="sm" kind="primary" disabled={!people.length || busy} busy={busy} onClick={go}>{busy ? "Sending…" : people.length ? label : "Choose who to ask"}</Button>
      </div>
    </Under></div>
  );
}

// ---------------------------------------------------------------- the reviewer: what changed, and the answer

/** Changed places listed before the document itself is the better place for the rest. */
const PLACES = 5;

/** What is different since the revision this person looked at last, or that nothing is. `from`: 0 when they never looked. */
export function WhatChanged({ detail, st, from }: { detail: ReviewDetail; st: Standing; from: number }) {
  const { id } = detail.review, { latest } = st;
  const sha = (n: number) => detail.revisions?.find((r) => r.revision === n)?.sha256;
  const res = useResource(async (): Promise<Changes> => {
    const [was, now] = await Promise.all([api.documentRevisionText(id, from), api.documentRevisionText(id, latest)]);
    return changesBetween(was, now, !!sha(from) && sha(from) === sha(latest));
  }, [id, from, latest], !from || from >= latest, []);
  const said = st.ask?.ready?.rev === latest && st.ask.by.id ? st.ask : undefined;
  if (from >= latest) return <p class="pt-doc-same">Nothing has changed since you looked. This is still revision {latest}.</p>;
  if (!from && !said) return null;
  return (
    <section class="pt-doc-changed" aria-label="What changed">
      <h4>{from ? `What changed since you looked at revision ${from}` : `New in revision ${latest}`}</h4>
      {said && <p>{said.by.name}: “{said.ready?.line}”</p>}
      {from > 0 && (res.error ? <p class="muted">Mini could not compare the two revisions. <LinkButton size="inline" onClick={() => void res.reload()}>Try again</LinkButton></p>
        : !res.data ? <LoadingRows rows={1} /> : <ChangeList c={res.data} latest={latest} />)}
    </section>
  );
}
function ChangeList({ c, latest }: { c: Changes; latest: number }) {
  const [all, setAll] = useState(false);
  if (c.kind === "same") return <p>Nothing. Revision {latest} is the same file.</p>;
  if (c.kind === "layout") return <p>The words are the same. Pictures or layout may be different: open it to see.</p>;
  if (c.kind === "unknown") return <p>Some pages have no text, so Mini cannot say what changed on them. Open it to see.</p>;
  const shown = all ? c.changes : c.changes.slice(0, PLACES), rest = c.changes.length - shown.length;
  return <>
    <ul class="pt-doc-changes">
      {shown.map((x, i) => <li key={i}>
        <span class="muted">Page {x.page}</span>
        {x.was && <div><span class="muted">Was: </span><del>{x.was}</del></div>}
        {x.now && <div><span class="muted">{x.was ? "Now: " : "Added: "}</span><ins>{x.now}</ins></div>}
        {!x.now && <div class="muted">Taken out.</div>}
      </li>)}
    </ul>
    {(rest > 0 || all) && <LinkButton onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${plural(rest, "more change")}`}</LinkButton>}
  </>;
}

/** "Looks good" or "Needs changes…" for the newest revision, and what was said, once the Portal has it. */
export function Decide({ team, detail, st, refresh }: TurnProps) {
  const { id } = detail.review;
  // The answer is about the revision that was here when the person came. A newer one waits until they say that they go on to it.
  const [latest, setLatest] = useState(st.latest), newer = st.latest > latest;
  const look = st.reviewers.find((r) => r.id === team.me.id)?.look;
  const author = st.ask?.by.name ?? detail.review.createdBy?.name ?? "The author";
  const [again, setAgain] = useState(false), [writing, setWriting] = useState(false);
  const [why, setWhy] = useDraft(keyOf(team, id, "why")), [asked, setAsked] = useState(false);
  const { busy, problem, stale, send, clear } = useSend(refresh);
  const { at, enter } = useEnter();
  const goOn = () => { setLatest(st.latest); setAgain(false); };
  // An answer that was refused for it has said so already.
  useEffect(() => { if (stale) goOn(); }, [stale]);
  useEffect(() => { if (writing) enter("textarea"); }, [writing]);
  const give = (says: Says) => void send(() => sendAnswer(team, id, latest, says, why), () => { setWhy(""); setWriting(false); setAgain(false); setAsked(false); });
  const moved = newer && <div class="pt-doc-newer"><p role="status">Revision {st.latest} was shared while you were here. See what changed, then answer.</p>
    <Button size="sm" kind="primary" disabled={busy} onClick={() => { goOn(); clear(); }}>Answer for revision {st.latest}</Button></div>;
  // The review was finished while something was being written: the words stay, and there is nobody to send them to.
  if (st.closed && !writing) return null;
  if (look && !again && !newer) return (
    <div class="pt-doc-mine" ref={at}>
      <p role="status"><Icon name={look.says === "good" ? "check" : "edit"} size={13} /> <b>{look.says === "good" ? "You said it looks good." : "You asked for changes."}</b>{look.line && <> “{look.line}”</>}
        <span class="muted"> {author} can see it · {ago(look.at)}</span></p>
      <LinkButton onClick={() => { setAgain(true); if (look.says === "changes" && !why) setWhy(look.line); }}>Change your answer</LinkButton>
    </div>
  );
  const missing = asked && !why.trim() ? `Say what needs to change, so ${author} knows what to do.` : undefined;
  return (
    <section class="pt-doc-mine" aria-label="Your answer" ref={at}>
      {moved || <p>How does revision {latest} look? <span class="muted">{author} and everyone in the project can see your answer.</span></p>}
      {writing ? <Under label="What needs to change" onClose={() => setWriting(false)}>
        <TextArea label="What needs to change?" rows={2} required value={why} maxLength={LINE_MAX} disabled={busy} {...(missing ? { error: missing } : {})} onInput={(v) => { setWhy(v); clear(); }} />
        <Problem>{problem || (st.closed ? `${author} has finished this review, so it takes no more answers. You can still leave a note in Reader.` : "")}</Problem>
        <div class="pt-answer-foot">
          <Button size="sm" kind="ghost" onClick={() => setWriting(false)}>Close</Button>
          <Button size="sm" kind="primary" busy={busy} disabled={busy || newer || st.closed} onClick={() => { if (why.trim()) give("changes"); else { setAsked(true); enter("textarea"); } }}>{busy ? "Sending…" : `Tell ${author} it needs changes`}</Button>
        </div>
      </Under> : !newer && <>
        <Problem>{problem}</Problem>
        <div class="pt-doc-acts">
          <Button size="sm" kind="primary" icon="check" busy={busy} disabled={busy} onClick={() => give("good")}>{busy ? "Sending…" : "Looks good"}</Button>
          <Button size="sm" disabled={busy} onClick={() => setWriting(true)}>Needs changes…</Button>
          {again && <Button size="sm" kind="ghost" disabled={busy} onClick={() => setAgain(false)}>Keep my answer</Button>}
        </div>
      </>}
    </section>
  );
}

// ---------------------------------------------------------------- one note

/** Replies sent with the same words use the same id until they have gone, so a lost answer never makes two. */
const requests = new Map<string, string>();
const requestFor = (key: string): string => { let id = requests.get(key); if (!id) { id = crypto.randomUUID(); requests.set(key, id); } return id; };

export interface NoteProps {
  n: ReviewNote; detail: ReviewDetail; st?: Standing | undefined; /** Left out for someone who may only read. */ team?: ReviewTeam | undefined;
  /** May share a new revision, so may say that a note is dealt with. */ author: boolean;
  refresh: () => Promise<unknown>;
  /** The way to the passage. */ reader: ComponentChildren;
  state: NoteState;
  /** It was written while the person had the review open. */ fresh?: boolean;
}
/** A note, what was answered, and whether it is dealt with. `lines`, `act` and `panel`: what came of the note, a button beside Reply and its box (NoteTask.tsx). */
export function NoteItem({ n, detail, st, team, author, refresh, reader, state, fresh, lines, act, panel }: NoteProps & { lines?: ComponentChildren; act?: ComponentChildren; panel?: ComponentChildren }) {
  const { id } = detail.review, mine = !!team && n.author.id === team.me.id;
  const [replying, setReplying] = useState(false);
  const [text, setText] = useDraft(team ? keyOf(team, id, n.id) : "");
  const { busy, problem, send, clear } = useSend(refresh);
  const { at, enter } = useEnter();
  useEffect(() => { if (replying) enter("textarea"); }, [replying]);
  const say = (body: string, keepText = false) => {
    if (!team) return;
    const key = keyOf(team, id, n.id, body);
    void send(() => sendReply(team, id, n.id, body, requestFor(key)), () => { requests.delete(key); if (!keepText) { setText(""); setReplying(false); } });
  };
  const answerer = st && answererOf(n, st.sharers), settles = author || mine;
  return (
    <div class="pt-doc-note" data-open-note={state.open ? "" : undefined} ref={at}>
      <div class="pt-doc-note-head">
        <span><b>{mine ? "You" : n.author.name}</b> <span class="muted">{noteWhere(n)}</span>{fresh && <> <Pill kind="progress">New</Pill></>}</span>
        {!state.open ? <Pill kind="ok">Dealt with</Pill> : mine && st ? <span class="muted">{answerer ? `${answerer} answered` : "Not answered yet"}</span> : null}
      </div>
      {n.anchor.quote && <blockquote>“{n.anchor.quote}”</blockquote>}
      <p>{n.body}</p>
      {n.replies.map((r) => <p key={r.id} class="pt-doc-reply"><b>{team && r.author.id === team.me.id ? "You" : r.author.name}</b> {r.body}</p>)}
      {lines}
      {!replying && <Problem>{problem}</Problem>}
      {replying && team && <Under label={`Reply to ${mine ? "your note" : n.author.name}`} onClose={() => setReplying(false)}>
        <TextArea label={mine ? "Add to your note" : `Reply to ${n.author.name}`} rows={2} value={text} maxLength={3900} disabled={busy} onInput={(v) => { setText(v); clear(); }} />
        <Problem>{problem}</Problem>
        <div class="pt-answer-foot">
          <Button size="sm" kind="ghost" onClick={() => setReplying(false)}>Close</Button>
          {settles && state.open && <Button size="sm" disabled={busy || !text.trim()} onClick={() => say(dealtBody(text))}>Send and mark dealt with</Button>}
          <Button size="sm" kind="primary" busy={busy} disabled={busy || !text.trim()} onClick={() => say(text.trim())}>{busy ? "Sending…" : "Send reply"}</Button>
        </div>
      </Under>}
      {panel}
      <div class="pt-doc-acts">
        {team && !replying && <Button size="sm" disabled={busy} label={`Reply to the note from ${mine ? "you" : n.author.name}: ${n.body.slice(0, 60)}`} onClick={() => setReplying(true)}>Reply</Button>}
        {team && !replying && settles && <Button size="sm" kind="ghost" busy={busy} disabled={busy} onClick={() => say(state.open ? dealtBody() : STILL_OPEN, true)}>{state.open ? "Mark dealt with" : "Open again"}</Button>}
        {act}
        {reader}
      </div>
    </div>
  );
}
