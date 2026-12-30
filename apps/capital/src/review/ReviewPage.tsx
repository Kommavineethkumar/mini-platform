// Looking back on one week, on one page: what it held, three short answers, and where the hours left open go. What is written is
// saved as it is typed; "Finish" moves the hours and marks the week reviewed, with one Undo for all of it. A finished review reads
// as text until Edit is pressed.
import { Button, BusyButton, ErrorNote, Kbd, TextArea } from "@mini/kit";
import { homeWeek } from "@mini/types/region";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Act, ActAll, Row } from "../core";
import { useDayEvents, useLookedAt } from "../day/useDay";
import { focusSoon } from "../focusSoon";
import { MoreMenu } from "../MoreMenu";
import { addDays } from "../planTimes";
import { isTyping } from "../shortcuts";
import { dayOf } from "../todayGlanceModel";
import { weekOf } from "../weekPlan";
import { WeekNav } from "../WeekView";
import { useShares } from "../projects/Shares";
import { useProjects } from "../projects/useProjects";
import { LeftOpen } from "./LeftOpen";
import { ReviewList } from "./ReviewList";
import { ANSWER_MAX, ANSWERS, type Answer, carriedWords, carrySteps, daysBetween, earlierOf, hasWords, isEmptyWeek, lastChange, nextWeek, nextWeekName, type Pick, placesIn, plannedThere, QUESTIONS, rangeWords, reviewOf, reviewText, starters, weekFacts, weekStart, wentWhere, withLine } from "./reviewModel";
import { type Reviews, type UnsavedWords, useReviewWords } from "./useReviews";
import { WeekFacts } from "./WeekFacts";
import "../patterns.css";
import "../patterns-compare.css";
import "./review.css";

/** What is begun and not finished, kept by App while another page is on show: words not saved yet, and where open hours were to go. */
export interface ReviewKeep { unsaved: UnsavedWords; picks: Map<string, Map<string, Pick>> }
export const noReviewKeep = (): ReviewKeep => ({ unsaved: new Map(), picks: new Map() });

const COPIED_MS = 1500;
const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");

interface PageProps {
  /** The first day of the week on show. */ from: string; onWeek: (from: string) => void;
  loaded: boolean; hours: Row[]; /** Its items, to know whether an hour came from one that still waits. */ backlog?: readonly Row[]; held: Reviews; keep: ReviewKeep; workspace: string | undefined; now: Date;
  /** The section it was opened from, which Back goes to. */ backTo: string; onBack: () => void;
  act: Act; actAll: ActAll;
}

export function ReviewPage(props: PageProps) {
  const { from: asked, onWeek, loaded, held, now, backTo, onBack, workspace } = props;
  const today = dayOf(now), current = weekStart(today, homeWeek().first), id = reviewOf(held.reviews, asked)?.id ?? asked;
  const back = useRef<HTMLDivElement>(null), leave = useRef(onBack);
  leave.current = onBack;
  // The button that opened the page went with the page before: the keyboard goes on from the top of this one.
  useEffect(() => focusSoon(() => back.current?.querySelector<HTMLElement>("button")), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || isTyping(e.target) || document.querySelector("dialog[open], [role=menu]")) return;
      e.preventDefault();
      leave.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const turn = (weeks: number) => onWeek(earlierOf(addDays(asked, 7 * weeks), current));
  const nav = <WeekNav days={weekOf([], id, new Date(`${id}T12:00:00`).getDay() || 7)} today={today} ahead={Math.round(daysBetween(current, id) / 7)} latest={asked >= current} turn={turn} onBack={() => onWeek(current)}/>;
  return <div class="rv">
    <div class="rv-top" ref={back}><Button size="sm" kind="ghost" icon="left" onClick={onBack}>Back to {backTo}</Button></div>
    {loaded && held.loaded ? <Week key={`${workspace}|${id}`} {...props} from={id} today={today} nav={nav}/>
      : <section class="rv-facts"><div class="card-head">{nav}</div>
        {held.error ? <div class="rv-trouble"><ErrorNote error={`Your reviews could not be read. ${held.error}`}/><Button size="sm" onClick={() => void held.read()}>Try again</Button></div>
          : <p class="quiet" aria-busy="true">Reading your week…</p>}
      </section>}
    {held.loaded && <ReviewList title="Other reviews" reviews={held.reviews.filter(r => r.id !== id)} today={today} onOpen={week => { onWeek(week); window.scrollTo?.({ top: 0 }); focusSoon(() => back.current?.querySelector<HTMLElement>("button")); }}/>}
  </div>;
}

function Week({ from, hours, backlog = [], held, keep, workspace, now, today, nav, act, actAll }: Omit<PageProps, "loaded" | "onWeek" | "onBack" | "backTo"> & { today: string; nav: ComponentChildren }) {
  const review = held.reviews.find(r => r.id === from), finished = !!review?.finishedAt;
  const facts = useMemo(() => weekFacts(hours, from), [hours, from]), { open } = facts;
  const { words, write, flush, saving, problem } = useReviewWords({ from, review, workspace, unsaved: keep.unsaved, read: held.read });
  const [again, setAgain] = useState(false), writing = !finished || again;
  const key = `${workspace}|${from}`, [picks, setPicksState] = useState<ReadonlyMap<string, Pick>>(keep.picks.get(key) ?? new Map());
  const setPicks = (next: Map<string, Pick>) => { keep.picks.set(key, next); setPicksState(next); };
  const target = nextWeek(from, today), week = nextWeekName(target, today);
  const events = useDayEvents(target > today ? target : today, addDays(target, 6), useLookedAt()), minute = Math.floor(now.getTime() / 60000);
  const places = useMemo(() => placesIn(hours, open.filter(h => picks.get(h.id) === "week" && typeof h.updatedAt === "string"), target, now, homeWeek().off, events), [hours, open, picks, target, minute, events]);
  const { of } = useProjects(), byProject = useShares(hours, from);
  const { steps, carried } = carrySteps(open, picks, places, h => of(h)?.id, h => !!h.backlogId && backlog.some(b => b.id === h.backlogId && b.status === "open"));
  const [busy, setBusy] = useState(false), working = useRef(false), body = useRef<HTMLDivElement>(null);
  const toTop = () => focusSoon(() => body.current?.querySelector<HTMLElement>(".rv-edit"));

  const finish = async () => {
    if (working.current) return;
    working.current = true; setBusy(true);
    try {
      // The words go first: a week is not called reviewed while some of them are only on this page.
      if (!await flush()) return;
      if (finished && !steps.length) { setAgain(false); toTop(); return; }
      const all = [...steps, { action: "review.save", input: { from, finished: true, ...(carried.length ? { carried: [...(review?.carried ?? []), ...carried] } : {}) } }];
      const moved = carriedWords(carried, week), done = await actAll(all, `${finished ? "Saved" : "Finished"} the review of ${rangeWords(from, today)}${moved ? `. ${moved}` : ""}`);
      await held.read();
      if (done === all.length) { keep.picks.delete(key); setPicksState(new Map()); setAgain(false); toTop(); }
    } finally { working.current = false; setBusy(false); }
  };
  const remove = async () => {
    if (!await flush()) return;
    if (await act("review.delete", { from }, `Deleted the review of ${rangeWords(from, today)}`)) { setAgain(false); await held.read(); }
  };

  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(""), copied === "yes" ? COPIED_MS : 6000); return () => clearTimeout(t); }, [copied]);
  const copy = () => {
    const text = reviewText(facts, { ...words, carried: review?.carried }, today, byProject);
    if (!navigator.clipboard?.writeText) { setCopied("no"); return; }
    navigator.clipboard.writeText(text).then(() => setCopied("yes"), () => setCopied("no"));
  };
  const before = lastChange(held.reviews, from), hints = useMemo(() => starters(facts), [facts]);
  const head = <div class="card-head">{nav}<span class="rv-acts">
    {(!isEmptyWeek(facts) || hasWords(words)) && <Button size="sm" icon={copied === "yes" ? "check" : "copy"} onClick={copy}>{copied === "yes" ? "Copied" : "Copy as text"}</Button>}
    {review && <MoreMenu label="More for this review" items={[{ label: "Delete this review", sub: "Your hours stay as they are", danger: true, onSelect: () => void remove() }]}/>}
  </span></div>;
  return <div ref={body}>
    <WeekFacts projects={byProject} facts={facts} today={today} head={head}/>
    <p class="sr-only" role="status">{copied === "yes" ? "Review copied." : ""}</p>
    {copied === "no" && <ErrorNote error="Copying was not possible here. Select the text of the review and copy it by hand."/>}
    {writing ? <form class="rv-form" aria-label="Your review" onSubmit={e => { e.preventDefault(); void finish(); }}
      onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); void finish(); } }}>
      <section class="rv-words" aria-labelledby="rv-words-h">
        <div class="card-head"><h2 id="rv-words-h">In your words</h2><Saved saving={saving}/></div>
        {before && <p class="rv-last"><span>Last time you wanted to change</span><q dir="auto">{before}</q></p>}
        <div class="rv-answers">{ANSWERS.map(a => <AnswerBox key={a} answer={a} words={words[a]} hints={hints[a]} onWrite={v => write({ [a]: v })} onLeave={() => void flush()}/>)}</div>
        {problem && <div class="rv-trouble"><ErrorNote error={`This could not be saved. ${problem} Your words are still here.`}/><Button size="sm" onClick={() => void flush()}>Try again</Button></div>}
      </section>
      {open.length > 0 && <LeftOpen open={open} picks={picks} places={places} setPicks={setPicks} week={week} there={h => plannedThere(hours, h, target)} today={today} now={now} act={act} busy={busy}/>}
      <div class="rv-foot">
        <BusyButton type="submit" kind="primary" busy={busy} busyLabel="Finishing…">{finished ? "Done" : "Finish review"}{carried.length > 0 ? ` and move ${carried.length} ${carried.length === 1 ? "hour" : "hours"}` : ""}</BusyButton>
        <span class="quiet rv-hint"><Kbd>{mac ? "⌘" : "Ctrl"}</Kbd><Kbd>Enter</Kbd></span>
      </div>
    </form> : review && <section class="rv-read" aria-labelledby="rv-read-h">
      <div class="card-head"><h2 id="rv-read-h">Your review</h2><Button size="sm" class="rv-edit" onClick={() => { setAgain(true); focusSoon(() => body.current?.querySelector<HTMLElement>("textarea")); }}>Edit</Button></div>
      <p class="quiet rv-sub">Finished {new Date(review.finishedAt).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}</p>
      {hasWords(words) ? <dl class="rv-answers">{ANSWERS.filter(a => words[a].trim()).map(a => <div key={a}><dt>{QUESTIONS[a].ask}</dt><dd dir="auto">{words[a].trim()}</dd></div>)}</dl> : <p class="quiet">Nothing was written for this week. Press Edit to add it.</p>}
      {review.carried.length > 0 && <><h3>Carried over</h3><ul class="rv-carried">{review.carried.map((c, i) => <li key={i}><span dir="auto">{c.title}</span><span class="quiet">{wentWhere(c, today)}</span></li>)}</ul></>}
      {open.length > 0 && <p class="rv-still">{open.length === 1 ? "1 hour of this week is still open." : `${open.length} hours of this week are still open.`} <Button size="sm" onClick={() => { setAgain(true); focusSoon(() => body.current?.querySelector<HTMLElement>(".rv-left [aria-checked=true]")); }}>Choose where to put {open.length === 1 ? "it" : "them"}</Button></p>}
    </section>}
  </div>;
}

function Saved({ saving }: { saving: string }) {
  return <span class="quiet rv-saved" role="status">{saving === "saving" ? "Saving…" : saving === "saved" ? "Saved" : saving === "failed" ? "Not saved" : ""}</span>;
}

function AnswerBox({ answer, words, hints, onWrite, onLeave }: { answer: Answer; words: string; hints: string[]; onWrite: (words: string) => void; onLeave: () => void }) {
  const box = useRef<HTMLDivElement>(null), { ask, hint } = QUESTIONS[answer], left = hints.filter(h => !words.includes(h));
  const add = (line: string) => {
    onWrite(withLine(words, line));
    requestAnimationFrame(() => { const el = box.current?.querySelector("textarea"); el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); });
  };
  return <div ref={box} class="rv-answer" onFocusOut={e => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) onLeave(); }}>
    <TextArea label={ask} placeholder={hint} rows={4} maxLength={ANSWER_MAX} value={words} onInput={onWrite}/>
    {left.length > 0 && <fieldset class="rv-hints" aria-label={`From your week, for “${ask}”`}>{left.map(h => <button key={h} type="button" class="intent-chip" title={`Add: ${h}`} onClick={() => add(h)}><span aria-hidden="true">+</span><span class="rv-hint-words" dir="auto">{h}</span></button>)}</fieldset>}
  </div>;
}
