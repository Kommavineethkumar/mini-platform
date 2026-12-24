// Asking the team, or changing one's own question: the words, two to six answers, one or several, and until when. Once somebody
// has answered, only when it closes can change. What is typed for a new question and left stays for the next time in the same
// workspace, and never follows the person to another one.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, Select } from "@mini/kit";
import { DAYS_MAX, dayValue, endOfDay } from "../core/notices";
import { ANSWERS_MAX, ANSWERS_MIN, ASK_MAX, answersProblem, boxesOf, closeChoices, closesAt, sameWords, type OpenUntil } from "../core/questions";
import { plain } from "../core/teamToday";
import { questions } from "../questionsState";
import { modal, useStore } from "./ctx";
import { useSameTeam } from "./teamSheet";

type Bad = "ask" | "day" | number | null;

export function QuestionDialog({ id }: { /** One's own question to change (its entry's id). */ id?: string }) {
  const store = useStore();
  const team = useMemo(() => questions(store), [store]);
  useEffect(() => team.hold(), [team]);
  const now = store.minute.value, opened = useMemo(() => team.time(), [team]);
  // The question as it was when this opened: what is saved is decided against it.
  const [was, setWas] = useState(() => (id ? team.find(id) : undefined));
  const [form, setForm] = useState(() => {
    const from = was ? { ask: was.ask, answers: was.answers.map((a) => a.text), many: was.many } : id ? null : team.draft.peek();
    const at = was ? boxesOf(was.until) : { day: dayValue(endOfDay(opened, 1) - 1), time: "" };
    const answers = from?.answers ?? [];
    return { ask: from?.ask ?? "", answers: [...answers, ...Array<string>(Math.max(0, ANSWERS_MIN - answers.length)).fill("")], many: from?.many ?? false, until: (was ? "day" : "tomorrow") as OpenUntil, ...at };
  });
  const [problem, setProblem] = useState<{ what: Bad; why: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null), saved = useRef(false);
  useSameTeam(team, saved, "The workspace changed, so your question was not asked.", !id || !!was);

  // Somebody can answer while this is open: from then on the words stay.
  const live = id ? team.find(id) : undefined, kept = !!live?.people;
  const set = (v: Partial<typeof form>) => { setForm((f) => ({ ...f, ...v })); setProblem(null); };
  const focus = (name: string) => box.current?.querySelector<HTMLElement>(`[name="question-${name}"]`)?.focus();
  const refuse = (what: Exclude<Bad, null>, why: string) => { setProblem({ what, why }); focus(typeof what === "number" ? `answer-${what}` : what); };
  const close = (keep: boolean) => {
    const words = { ask: form.ask, answers: form.answers, many: form.many };
    if (!id && !saved.current) team.draft.value = keep && (form.ask.trim() || form.answers.some((a) => a.trim())) ? words : null;
    modal.value = null;
  };
  const add = () => { const n = form.answers.length; set({ answers: [...form.answers, ""] }); setTimeout(() => focus(`answer-${n}`), 0); };
  /** Enter goes on to the next answer, and makes room for one. */
  const next = (i: number) => { if (i + 1 < form.answers.length) focus(`answer-${i + 1}`); else if (i + 1 < ANSWERS_MAX && form.answers[i]?.trim()) add(); };
  const save = async () => {
    if (busy) return;
    const at = team.time(), ask = plain(form.ask, ASK_MAX);
    let words = { ask, answers: form.answers.map((a) => a.trim()).filter(Boolean), many: form.many };
    if (kept && live) words = { ask: live.ask, answers: live.answers.map((a) => a.text), many: live.many };
    else {
      if (!ask) return refuse("ask", "Write the question first.");
      if ([...form.ask.trim()].length > ASK_MAX) return refuse("ask", `Keep the question to ${ASK_MAX} characters.`);
      const bad = answersProblem(form.answers);
      if (bad) return refuse(bad.at, bad.why);
    }
    // A question that keeps its day and time keeps its moment, also when it was asked in another time zone.
    const had = was && boxesOf(was.until), stays = had && form.until === "day" && form.day === had.day && form.time === had.time && was.until > at;
    const until = stays ? was.until : closesAt(form.until, form.day, form.time, at);
    if (until === null) return refuse("day", `Choose a time from now to ${new Date(endOfDay(at, DAYS_MAX) - 1).toLocaleDateString(undefined, { day: "numeric", month: "long" })}.`);
    setBusy(true); setProblem(null);
    const why = await (was ? team.edit(was, { ...words, until }) : team.ask({ ...words, until }));
    setBusy(false);
    if (why) { setProblem({ what: null, why }); setWas((w) => (w && id ? team.find(id) ?? w : w)); return; }
    saved.current = true;
    close(false);
  };

  const full = id ? null : team.noRoom(), title = id ? "Change your question" : "Ask the team";
  if (full && !saved.current && !busy) return (
    <Dialog title={title} width={440} onClose={() => close(true)} footer={<Button kind="primary" onClick={() => close(true)}>Close</Button>}><p class="nd-say">{full}</p></Dialog>
  );
  const err = (what: Bad) => (problem && problem.what !== null && problem.what === what ? problem.why : undefined);
  const dropped = kept && live && !sameWords(live, { ...form, answers: form.answers.filter((a) => a.trim()) });
  return (
    <Dialog title={title} width={480} onClose={() => close(true)}
      sub={`Everyone in ${team.place()} sees it at the top of their Dashboard, and who chose what.`}
      footer={<><Button kind="ghost" onClick={() => close(false)}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy} onClick={() => void save()}>{id ? "Save" : "Ask"}</Button></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only listens for ⌘↵ in the boxes inside it */}
      <div class="nd" ref={box} onKeyDownCapture={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing && !e.repeat) { e.preventDefault(); e.stopPropagation(); void save(); } }}>
        {kept && live ? (
          <>
            <p class="nd-asked" dir="auto">{live.ask}</p>
            <ul class="nd-kept">{live.answers.map((a, i) => <li key={i} dir="auto">{a.text}</li>)}</ul>
            <p class="nd-say" role="status">{dropped ? "Somebody answered while you were changing this, so the question and its answers stay as they were. You can still change when it closes." : "Somebody has answered, so the question and its answers stay as they are. You can change when it closes."}</p>
          </>
        ) : (
          <>
            <Field label="Question" name="question-ask" value={form.ask} placeholder="Where for lunch on Friday?" error={err("ask")} onInput={(ask) => set({ ask })} onEnter={() => focus("answer-0")} />
            <fieldset class="nd-list">
              <legend class="lbl">Answers</legend>
              {form.answers.map((a, i) => (
                <Field key={i} ariaLabel={`Answer ${i + 1}`} name={`question-answer-${i}`} value={a} placeholder={`Answer ${i + 1}`} error={err(i)} onInput={(v) => set({ answers: form.answers.map((x, j) => (j === i ? v : x)) })} onEnter={() => next(i)} />
              ))}
              {form.answers.length < ANSWERS_MAX && <span class="nd-add"><Button size="sm" kind="ghost" icon="plus" onClick={add}>Add an answer</Button></span>}
            </fieldset>
            <Checkbox checked={form.many} onChange={(many) => set({ many })} label="People can choose more than one" />
          </>
        )}
        <div class="nd-until nd-when">
          <Select label="Open until" value={form.until} options={closeChoices(now)} onChange={(until) => set({ until })} />
          {form.until === "day" && (
            <>
              <Field label="Day" name="question-day" type="date" value={form.day} error={err("day")} onInput={(day) => set({ day })} />
              <Field label="Time (optional)" name="question-time" type="time" value={form.time} hint={form.time ? undefined : "The end of the day"} onInput={(time) => set({ time })} />
            </>
          )}
        </div>
        {problem && problem.what === null && <p class="nd-problem" role="alert">{problem.why}</p>}
        {team.offline.value && <p class="nd-say" role="status">{`You are offline. ${id ? "Your change is sent" : "Your question goes up"} when Mini is back online.`}</p>}
      </div>
    </Dialog>
  );
}
