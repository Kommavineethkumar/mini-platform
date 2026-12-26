// "Your team's own questions": one quiet line beside the check-in days of a shared project. It opens to the questions, with everyone's
// answers to each a press away, who changed them last, and the change of them. See questions.ts and useQuestions.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, IconButton, LinkButton, useFieldId, useListMotion, useMakesRoom } from "@mini/kit";
import { authorId } from "./checkinBody";
import type { Update } from "./core";
import { dateWords, dayWords, onDay } from "./days";
import { useFocusNext } from "./keepFocus";
import { answersTo, bringTogether, MOST, readRows, rowsOf, sameList, WEEKS, type Question, type Row } from "./questions";
import type { Questions } from "./useQuestions";

/** The list being changed. `seen`: the list it began from or was last brought together with, and `over` which one that was. */
interface Draft { rows: Row[]; seen: Question[]; over: number }
/** The project's name as it is written, or the words that stand for it, at the start of a sentence. */
const upper = (s: string): string => s === "this project" ? "This project" : s;
const some = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const freshRow = (): Row => ({ id: crypto.randomUUID(), words: "" });
const HINTS = ["What did you learn?", "Who helped you?", "What went well?"];
/** "Ben changed the questions", "You changed the questions in another window". */
const who = (by: string, did: string) => by === "You" ? `You ${did} in another window` : <><bdi>{by || "Someone"}</bdi> {did}</>;
/** The second click of a double click is no press of its own. */
const once = (go: () => void) => (e: MouseEvent) => { if (e.detail < 2) go(); };

export function QuestionsLine({ questions, feed }: { questions: Questions; feed: Update[] }) {
  const { list, last, place: name, seq, canWrite } = questions;
  const [open, setOpen] = useState(false), [draft, setDraft] = useState<Draft | null>(null), [reading, setReading] = useState<Question | null>(null);
  const [problem, setProblem] = useState<string | null>(null), [saving, setSaving] = useState(false), [said, setSaid] = useState("");
  /** Somebody was first: theirs and mine are brought together as soon as theirs is here. */
  const [clash, setClash] = useState(false), [together, setTogether] = useState<{ by: string; list: Question[] } | null>(null);
  const root = useRef<HTMLDivElement>(null), rowsBox = useRef<HTMLUListElement>(null), busy = useRef(false), id = useFieldId("asks");
  const { focusOn } = useFocusNext(root);
  useListMotion(rowsBox, draft?.rows.map(r => r.id) ?? [], { selector: ":scope > li" });
  // The questions, or the change of them, open under the line, and the check-ins under it follow.
  useMakesRoom(root, draft && (open || !list?.length) ? "edit" : open && list?.length ? "open" : "", ":scope > :is(.who-body, .asks-edit)");
  useEffect(() => {
    if (!clash || !draft || !list || seq === draft.over) return;
    setClash(false);
    setDraft({ rows: bringTogether(draft.rows, draft.seen, list), seen: list, over: seq });
    setTogether({ by: last?.by ?? "", list });
    focusOn(".asks-together", true);
  }, [clash, draft, list, seq]);
  // Whoever may only look by now has nothing to change any more. What they wrote stays, so that it can be copied.
  useEffect(() => { if (questions.ready && !canWrite) setDraft(d => (d && sameList(d.rows.filter(r => r.words.trim()), rowsOf(d.seen)) ? null : d)); }, [questions.ready, canWrite]);
  if (!list || (!list.length && !canWrite && !draft)) return null;

  const begin = () => {
    setProblem(null); setSaid(""); setTogether(null); setClash(false); setOpen(true);
    setDraft({ rows: list.length ? rowsOf(list) : [freshRow()], seen: list, over: seq });
    focusOn(".asks-edit input");
  };
  const close = () => { setDraft(null); setProblem(null); setTogether(null); setClash(false); focusOn(".asks-change", true); };
  const change = (rows: Row[]) => { setProblem(null); setDraft(d => d && { ...d, rows }); };
  const save = async () => {
    if (!draft || busy.current) return;
    const read = readRows(draft.rows, draft.seen);
    if ("problem" in read) { setProblem(read.problem); return; }
    if (!read.list.length && !draft.seen.length) { setProblem("Write a question first."); return; }
    if (sameList(rowsOf(read.list), draft.seen) && seq === draft.over) { close(); return; }
    busy.current = true;
    setSaving(true); setProblem(null);
    const went = await questions.save(read.list, draft.over).finally(() => { busy.current = false; setSaving(false); });
    if (went === "changed") setClash(true);
    else if (went !== "saved") setProblem(went.problem);
    else { close(); setSaid(read.list.length ? `Everyone in ${name} is asked ${read.list.length === 1 ? "this" : "these"} from now on.` : `${upper(name)} has no questions of its own any more.`); }
  };

  const place = <bdi>{name}</bdi>, begins = <bdi>{upper(name)}</bdi>;
  const editor = draft && <fieldset class="asks-edit" aria-label="Choose your team’s own questions" onKeyDown={e => {
    // With something written, only Cancel lets go of it.
    if (e.key === "Escape" && !e.isComposing && sameList(draft.rows.filter(r => r.words.trim()), rowsOf(draft.seen))) { e.stopPropagation(); close(); }
  }}>
    <p class="line-title">Your team’s own questions</p>
    {together ? <p class="asks-note asks-together" role="status" tabIndex={-1}>{together.list.length
        ? <>{who(together.by, "changed the questions")} first. {together.list.length === 1 ? "It is" : "They are"} {together.list.map((q, i) => <>{i > 0 && ", "}“<bdi>{q.words}</bdi>”</>)} now. Yours are put together with that below. Nothing is saved yet: look it over, then save.</>
        : "Someone took the questions away first. What you wrote is still below, and nothing is saved yet."}</p>
      : !saving && seq !== draft.over && <p class="asks-note" role="status">{who(last?.by ?? "", "changed the questions")} just now. When you save, you see both together first.</p>}
    <ul class="asks-rows" ref={rowsBox}>{draft.rows.map((r, i) => {
      const what = r.words.trim() ? `“${r.words.trim()}”` : `question ${i + 1}`;
      const swap = (to: number) => { const rows = [...draft.rows]; rows.splice(to, 0, ...rows.splice(i, 1)); change(rows); setSaid(`${what.replace(/^q/, "Q")} is ${to + 1} of ${rows.length} now.`); focusOn(`[data-ask="${r.id}"] .asks-move button`, true); };
      return <li key={r.id} class="asks-row" data-ask={r.id}>
        <Field ariaLabel={`Question ${i + 1}`} value={r.words} placeholder={HINTS[i]} disabled={saving} onInput={words => change(draft.rows.map(x => (x.id === r.id ? { ...x, words } : x)))} onEnter={() => void save()} />
        {draft.rows.length > 1 && <span class="asks-move"><IconButton icon={i ? "up" : "down"} label={`Move ${what} ${i ? "up" : "down"}`} disabled={saving} onClick={() => swap(i ? i - 1 : 1)} /></span>}
        <IconButton icon="x" label={`Take out ${what}`} disabled={saving} onClick={() => {
          const rows = draft.rows.filter(x => x.id !== r.id), next = rows[Math.min(i, rows.length - 1)];
          change(rows);
          focusOn(next ? `[data-ask="${next.id}"] input` : ".asks-add", true);
        }} />
      </li>;
    })}</ul>
    {draft.rows.length < MOST && <LinkButton class="asks-add" icon="plus" tone="muted" disabled={saving} onClick={() => { const row = freshRow(); change([...draft.rows, row]); focusOn(`[data-ask="${row.id}"] input`, true); }}>Add a question</LinkButton>}
    {!draft.rows.length && <p class="asks-note">{begins} asks nothing of its own any more once you save.</p>}
    <p class="asks-note muted">Everyone in {place} is asked in the check-in form, can leave any of them empty, and sees that you changed them.{draft.seen.length > 0 && " Answers already posted stay as they are."}</p>
    <ErrorNote error={problem} />
    <div class="asks-acts"><Button size="sm" kind="primary" busy={saving} onClick={() => void save()}>{draft.seen.length ? "Save for everyone" : "Ask everyone"}</Button><Button size="sm" kind="ghost" onClick={close}>Cancel</Button></div>
  </fieldset>;
  const status = <span class="sr-only" role="status">{said}</span>;

  if (!list.length) return <div class="who asks" ref={root}>
    {status}{editor ?? <LinkButton class="asks-change" tone="muted" title={`Up to ${MOST} questions of your own, asked in every check-in form in ${name}`} onClick={begin}>Add your team’s own questions</LinkButton>}
  </div>;

  return <div class="who asks" ref={root}>
    {status}
    <button type="button" class="who-line" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen(!open)}>
      <span class="who-chev" aria-hidden="true"><Icon name="right" size={12} /></span><span>{begins} also asks {some(list.length, "question", "questions")}{draft && !open ? ". Your changes are not saved yet" : ""}</span>
    </button>
    <div id={`${id}-body`} class="who-body" hidden={!open}>
      {editor ?? <>
        <ul class="asks-list">{list.map(q => {
          const { count } = answersTo(q, feed, Date.now(), authorId);
          return <li key={q.id} class="asks-item"><span dir="auto">{q.words}</span> {count ? <LinkButton haspopup="dialog" label={`Read ${some(count, "answer", "answers")} to “${q.words}”`} onClick={once(() => setReading(q))}>{some(count, "answer", "answers")}</LinkButton> : <span class="muted">No answers yet</span>}</li>;
        })}</ul>
        {last && <p class="muted"><bdi>{last.by}</bdi> changed {list.length === 1 ? "this" : "these"} last, {onDay(last.at, Date.now())}.</p>}
        {questions.offline && <p class="muted" role="status">You are offline. This is as it was last read here.</p>}
        {canWrite && <Button size="sm" kind="ghost" class="lab-fold asks-change" onClick={begin}>Change questions</Button>}
      </>}
    </div>
    {reading && <Answers question={list.find(q => q.id === reading.id) ?? reading} feed={feed} me={questions.me} onClose={() => setReading(null)} />}
  </div>;
}

/** Everyone's answers to one question, the newest first. */
function Answers({ question, feed, me, onClose }: { question: Question; feed: Update[]; me: string; onClose(): void }) {
  const now = Date.now(), { weeks, since } = answersTo(question, feed, now, authorId);
  return <Dialog title={<span dir="auto">{question.words}</span>} label={question.words} sub={`Answers from the last ${WEEKS} weeks`} width={520} onClose={onClose}>
    <div class="given">
      {!weeks.length && <p class="given-by muted">No answers in these weeks.</p>}
      {weeks.map(w => <section key={w.start}><h3 class="given-week">{w.title}</h3><ul class="given-list">{w.answers.map(a => <li key={a.id}>
        <p class="given-words" dir="auto">{a.text}</p>
        <p class="given-by muted"><bdi>{a.who === me ? "You" : a.name}</bdi>, <time dateTime={new Date(a.at).toISOString()} title={new Date(a.at).toLocaleString()}>{dayWords(a.at, now)}</time>{a.asked && <>, when it read “<bdi>{a.asked}</bdi>”</>}</p>
      </li>)}</ul></section>)}
      {since !== null && <p class="given-by muted">Only the most recent check-ins are loaded, so answers from before {dateWords(since, now)} are not here.</p>}
    </div>
  </Dialog>;
}
