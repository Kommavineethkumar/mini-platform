// The polls of a workspace or project (docs/design/collaboration-framework.md, "A poll for everyone"): what is open, with the answers to
// press, what closed lately, and the form that asks everybody here something.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Field, Fieldset, ListRow, Segmented, Select, Skeleton, Waiting } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { POLLS_MAX, canReopen, type Counted } from "@mini/types/teamPolls";
import { useRowMotion } from "../pages/common/hooks";
import { announce } from "../state/announce";
import { askedRoom, loadAsked } from "../state/askedRoom";
import { canMakeTask, openTask } from "../state/itemTask";
import { STANDS, nextMoved, readNext, standsOf } from "../state/lookBackStore";
import { QUESTION_MAX, closeChoices, readyQuestion } from "../state/itemQuestionLogic";
import { waitsWords } from "../state/pollWaits";
import { YES_NO, askPoll, closePoll, closePolls, draftIn, dropPoll, keepDraftIn, makeOfPoll, mayAnswer, pollsHere, pollsSheet, reopenPoll, sawPolls, taskWords, type PollDraft } from "../state/pollsStore";
import { placeName, placeWord } from "../state/starters";
import { randomWord } from "../state/starterValues";
import { eventTaps, toast } from "../state/store";
import { focusFrontView } from "./focusReturn";
import { PlaceTask } from "./PlaceTask";
import { PollCard } from "./PollCard";
import { AnswerFields } from "./QuestionAnswers";
import { useWhoCanAnswer } from "./useWhoCanAnswer";
import "./teamSheet.css";
import "./polls.css";

export function PollsDialog() {
  const it = pollsSheet.value;
  return it ? <Sheet key={it.scope.key} scope={it.scope} at={it.at} asking={!!it.ask} /> : null;
}

/** A new one closes by itself, a week from now at most, so that no poll is forgotten. */
const blank = (): PollDraft => ({ id: randomWord(12), text: "", answers: ["", ""], several: false, closes: closeChoices(Date.now()).at(-1)?.id ?? "" });
const OVER = 5;
/** The keyboard goes to the list itself, when what was pressed is gone. */
const LIST = "list";

function Sheet({ scope, at, asking }: { scope: CollabScope; at?: string; asking: boolean }) {
  const place = placeName(scope), word = placeWord(scope), may = mayAnswer(scope);
  const [form, setForm] = useState(asking && may), [draft, setDraft] = useState<PollDraft>(() => draftIn(scope) ?? blank());
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>(), [all, setAll] = useState(false);
  /** The closed poll a task is being made of. */
  const [task, setTask] = useState<string | null>(null), asOf = useRef<Counted>();
  const live = useRef(true), box = useRef<HTMLDivElement>(null), go = useRef(form ? ".poll-words input" : at ? `[data-poll="${at}"] .poll-q` : "");
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { if (go.current && box.current) { const el = go.current === LIST ? box.current : box.current.querySelector<HTMLElement>(go.current); if (el) { go.current = ""; el.focus(); } } });
  const polls = pollsHere(scope), failed = askedRoom.value?.scope.key === scope.key && askedRoom.value.status === "failed";
  // What came of them is on screen now, so Home need not say it.
  const ended = (polls?.over ?? []).map((c) => c.poll.key).join(" ");
  useEffect(() => { if (polls && !form) sawPolls(scope, polls.over); }, [ended, form]);

  // The tasks as the board has them: read when there are any, and again when one moves.
  const tasks = (polls?.over ?? []).flatMap((c) => c.made?.map((m) => m.task) ?? []).join(" ");
  useEffect(() => { if (tasks) void readNext(scope); }, [scope.key, tasks]);
  useEffect(() => { eventTaps.add(nextMoved); return () => { eventTaps.delete(nextMoved); }; }, []);

  // Who a poll of one's own still waits for. Nothing is said without the lists of the place.
  const asked = useWhoCanAnswer(scope, may && !!polls?.open.some((c) => c.poll.by === scope.self?.id));

  const change = (d: Partial<PollDraft>) => { const next = { ...draft, ...d }; setDraft(next); keepDraftIn(scope, next); setError(undefined); };
  /** Do something to a poll of one's own; the reason stands in the dialog when it did not get in. */
  const act = async (what: () => Promise<unknown>, then = "") => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try { const at = await what(); go.current = typeof at === "string" ? at : then; } catch (e) { if (live.current) setError((e as Error).message); else toast((e as Error).message, { icon: "warn" }); } finally { if (live.current) setBusy(false); }
  };
  const undo = (what: () => Promise<void>, said: string) => () => { what().then(() => announce(said), (e: Error) => toast(e.message, { icon: "warn" })); };
  const ask = () => act(async () => {
    const until = closeChoices(Date.now()).find((c) => c.id === draft.closes)?.until, key = await askPoll(scope, draft, scope.self?.name || "A teammate", until);
    keepDraftIn(scope, null);
    if (live.current) { setDraft(blank()); setForm(false); }
    toast(`Everyone in ${place} can answer now`, { action: "Undo", undo: true, onAction: undo(async () => { await dropPoll(scope, key); }, "The poll is taken out.") });
    return `[data-poll="${key}"] .poll-q`;
  });
  const close = (c: Counted) => act(async () => {
    await closePoll(scope, c.poll.key);
    toast("The poll is closed.", { action: "Undo", undo: true, onAction: undo(() => reopenPoll(scope, c.poll.key), "The poll is open again.") });
  }, `[data-poll="${c.poll.key}"] .poll-q`);
  const drop = (c: Counted) => act(async () => {
    const { undo: back } = await dropPoll(scope, c.poll.key);
    toast("The poll is taken out.", { action: "Undo", undo: true, onAction: undo(back, "The poll is back.") });
  }, LIST);

  // What somebody is typing stays up when a teammate opens the poll again or takes it out: making the task says what happened.
  const from = may && task ? (polls?.over.find((c) => c.poll.key === task) ?? (asOf.current?.poll.key === task ? asOf.current : undefined)) : undefined;
  asOf.current = from;
  // A poll that is closed, or opened again, travels to its other list.
  useRowMotion(box, polls && !from && !(form && may) ? [...polls.open, ...(all ? polls.over : polls.over.slice(0, OVER))].map((c) => c.poll.key) : undefined);
  if (from) {
    const back = () => { setError(undefined); go.current = `[data-poll="${from.poll.key}"] .poll-q`; setTask(null); };
    return <PlaceTask scope={scope} place={place} words={taskWords(from)} hint="Book the room for Tuesday" busy={busy} error={error} box={box} shut={busy ? undefined : closePolls} onBack={back}
      onMake={(title, who) => void act(async () => {
        const why = await makeOfPoll(scope, from, title, who);
        if (why) throw new Error(`Not made. ${why}`);
        announce(who ? `Task made for ${who.name}.` : "Task made.");
        if (live.current) setTask(null);
        return `[data-poll="${from.poll.key}"] .poll-q`;
      })} />;
  }
  if (form && may) {
    const ready = readyQuestion(draft.text, draft.answers, draft.several), times = closeChoices(Date.now());
    return (
      <Dialog title={`Ask everyone in ${place}`} sub="They see it on Home and in their inbox, and answer there." width={520} onClose={busy ? undefined : closePolls} footer={<>
        <Button onClick={() => { setError(undefined); setForm(false); go.current = LIST; }} disabled={busy}>Back</Button>
        <Button kind="primary" busy={busy} disabled={busy || !("question" in ready)} onClick={() => void ask()}>Ask</Button>
      </>}>
        <div ref={box} class="poll-form">
          <div class="poll-words"><Field label="Question" value={draft.text} disabled={busy} placeholder="Which day suits you for the review?" onInput={(text) => change({ text: [...text].slice(0, QUESTION_MAX).join("") })} /></div>
          <Fieldset legend="Answers" class="poll-part">
            <AnswerFields answers={draft.answers} readOnly={busy} onChange={(answers) => change({ answers })} />
            {draft.answers.every((a) => !a.trim()) && <Button class="flush" size="sm" kind="ghost" disabled={busy} onClick={() => change({ answers: [...YES_NO] })}>Use Yes and No</Button>}
          </Fieldset>
          <Segmented kind="choice" label="How many answers a person can pick" value={draft.several ? "several" : "one"} onChange={(v) => change({ several: v === "several" })} items={[{ value: "one", label: "One answer" }, { value: "several", label: "Several" }]} />
          <Select label="Closes" value={times.some((c) => c.id === draft.closes) ? draft.closes : ""} disabled={busy} onChange={(closes) => change({ closes })} options={[...times.map((c) => ({ value: c.id, label: c.label })), { value: "", label: "When I close it" }]} />
          <p class="poll-line" role="status" data-tells>{"why" in ready && ready.why ? ready.why : `Everyone in ${place} sees who picked what.`}</p>
          <ErrorNote error={error} />
        </div>
      </Dialog>
    );
  }
  const full = (polls?.open.length ?? 0) >= POLLS_MAX, over = all ? (polls?.over ?? []) : (polls?.over ?? []).slice(0, OVER), more = (polls?.over.length ?? 0) - over.length;
  const board = canMakeTask(scope), open = (id: string, title: string) => { if (openTask(scope, id)) { closePolls(); focusFrontView(); } else toast(`“${title}” could not be opened here`, { icon: "warn" }); };
  const made = (c: Counted) => c.made && (
    <ul class="team-list poll-made" aria-label="Tasks made of it">{c.made.map((m) => { const s = standsOf(m, scope); return (
      <li key={m.key} data-done={s.is === "done" ? "" : undefined}><ListRow icon={s.is === "done" ? "check" : "kanban"} title={s.title} wrap sub={STANDS[s.is]} {...(s.is !== "gone" && board ? { onClick: () => open(m.task, s.title) } : {})} /></li>
    ); })}</ul>
  );
  const own = (c: Counted) => {
    const mine = may && c.poll.by === scope.self?.id, make = board && !c.tally.open && c.tally.people > 0 && !c.made, wait = mine && waitsWords(c, asked, scope.self?.id);
    return (mine || make) && <>{wait && <p class="poll-line" data-poll-waits="">{wait}</p>}<div class="poll-acts">
      {make && <Button size="sm" kind="ghost" icon="kanban" disabled={busy} label={`Make a task: ${c.poll.question.text}`} onClick={() => { setError(undefined); go.current = "input"; setTask(c.poll.key); }}>Make a task…</Button>}
      {mine && <>{c.tally.open ? <Button size="sm" kind="ghost" disabled={busy} label={`Close the poll: ${c.poll.question.text}`} onClick={() => void close(c)}>Close the poll</Button>
        : canReopen(c.poll, Date.now()) && <Button size="sm" kind="ghost" disabled={busy || full} label={`Open again: ${c.poll.question.text}`} onClick={() => void act(() => reopenPoll(scope, c.poll.key), `[data-poll="${c.poll.key}"] .poll-q`)}>Open again</Button>}
      <Button size="sm" kind="ghost" disabled={busy} label={`Take out: ${c.poll.question.text}`} onClick={() => void drop(c)}>Take out</Button></>}
    </div></>;
  };
  return (
    <Dialog title={`Polls in ${place}`} sub="Quick questions for everyone here." width={520} onClose={busy ? undefined : closePolls} footer={<>
      <Button onClick={closePolls} disabled={busy}>Close</Button>
      {may && polls && <Button kind="primary" icon="plus" disabled={busy || full} title={full ? `${POLLS_MAX} polls are the most at one time` : undefined} onClick={() => { setError(undefined); go.current = ".poll-words input"; setForm(true); }}>Ask a poll</Button>}
    </>}>
      {!polls ? (failed
        ? <Empty icon="warn" title={`Mini could not read this ${word}`} sub="Check your connection, then try again." action={<Button onClick={() => void loadAsked(scope)}>Try again</Button>} />
        : <Waiting class="poll-form" role="status" aria-label={`Reading the polls in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
      ) : (
        <div ref={box} class="poll-lists" tabIndex={-1}>
          {failed && <div class="sheet-old" role="status"><span>What people picked may not be up to date.</span><Button size="sm" onClick={() => void loadAsked(scope)}>Try again</Button></div>}
          {polls.open.length ? <ul class="poll-list" aria-label="Open polls">{polls.open.map((c) => <li key={c.poll.key} data-flip-key={c.poll.key}><PollCard c={c} scope={scope}>{own(c)}</PollCard></li>)}</ul>
            : <Empty icon="chat" title={over.length ? "No poll is open" : "No polls yet"} sub={may ? "Ask one question and let everyone pick an answer." : `Someone who can change this ${word} can ask one.`} />}
          {full && may && <p class="poll-line">{POLLS_MAX} polls are the most at one time.</p>}
          {over.length > 0 && (
            <section class="poll-over" aria-labelledby="poll-over">
              <h3 id="poll-over">Closed lately</h3>
              <ul class="poll-list">{over.map((c) => <li key={c.poll.key} data-flip-key={c.poll.key}><PollCard c={c} scope={scope} heading="h4">{made(c)}{own(c)}</PollCard></li>)}</ul>
              {more > 0 && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show {more} more</Button>}
            </section>
          )}
          <ErrorNote error={error} />
        </div>
      )}
    </Dialog>
  );
}
