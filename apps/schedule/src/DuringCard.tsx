// The body of the card of a meeting that is on (during.ts, Labs). One point, one line to write, and everything else is a press away in
// the event. What is typed stays with the point it was begun on, also when somebody else ticks that one off meanwhile.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field } from "@mini/kit";
import { isCollabPermissionError } from "@mini/sdk";
import { lineProblem, type Decided } from "./cameOfIt";
import type { During } from "./during";
import type { Person } from "./model";
import { StepForm, type StepDraft } from "./OutcomeRows";
import { oneLine, type Meeting, type TalkPoint } from "./talk";
import { writeProblem, wordsBack, type TalkRoomView } from "./TalkView";

/** What is being written: for which point (null: a decision of its own), and over whose words. */
interface Writing { about: TalkPoint | null; was: Decided | null; text: string }
const NEW: Writing = { about: null, was: null, text: "" };

export function DuringCard({ title, meeting, points, during, talk, people, onOpenEvent, onBeside }: {
  title: string; meeting: Meeting; points: readonly TalkPoint[]; during: During; talk: TalkRoomView; /** Who can take a next step, the person first. */ people: readonly Person[]; onOpenEvent: () => void;
  /** Keeps this card in the side panel, beside the call or the board. Left out there. */ onBeside?: (() => void) | undefined;
}) {
  const id = useId(), box = useRef<HTMLDivElement>(null), alive = useRef(true), busy = useRef(false), was = useRef<string | null>(null);
  // Kept beside what the event's dialog keeps: leaving this page for a moment does not lose it.
  const key = `${meeting.event}@${meeting.day}/during`, aboutKey = `${key}/about`, stepKey = `${meeting.event}@${meeting.day}/step`;
  const [writing, setWriting] = useState<Writing>(() => ({ about: points.find((p) => p.id === talk.drafts.get(aboutKey)) ?? null, was: null, text: talk.drafts.get(key) ?? "" }));
  const [stepping, setStepping] = useState(false), [problem, setProblem] = useState<string | null>(null), [said, setSaid] = useState("");
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const { at, after } = during, canWrite = !talk.readOnly;
  const about = writing.text ? writing.about : at, wrong = lineProblem(writing.text);
  // Someone else ticked it off: a screen reader hears where the meeting is now.
  useEffect(() => { const now = at?.id ?? null; if (was.current !== null && was.current !== now) setSaid(at ? `Now: ${at.text}` : "Every point is ticked off."); was.current = now; }, [at?.id]);
  const forget = () => { talk.drafts.delete(key); talk.drafts.delete(aboutKey); };
  const type = (text: string) => {
    setWriting((w) => (w.text ? { ...w, text } : { about: at, was: null, text }));
    if (!text) { forget(); return; }
    // The point it was begun on is kept with it, so the words never end up beside another one.
    if (!talk.drafts.get(key) && at) talk.drafts.set(aboutKey, at.id);
    talk.drafts.set(key, text);
  };
  const run = async (work: () => Promise<void>, failed: string): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    setProblem(null);
    try { await work(); return true; }
    catch (e) { if (alive.current) setProblem(`${failed} ${writeProblem(e)}`); return false; }
    finally { busy.current = false; }
  };
  const keep = async () => {
    const text = oneLine(writing.text), w = { ...writing, about };
    if (!text || wrong) return;
    const ok = await run(async () => {
      try { await talk.decide(meeting, w.about, text, w.was); }
      catch (e) { if (alive.current && !isCollabPermissionError(e)) setWriting({ text: writing.text, ...wordsBack(e, w) }); throw e; }
    }, "That was not saved.");
    if (!ok) return;
    if (oneLine(talk.drafts.get(key) ?? "") === text) forget();
    if (alive.current) { setWriting((now) => (oneLine(now.text) === text ? NEW : now)); setSaid("Written down."); }
  };
  const addStep = async (step: StepDraft) => {
    const ok = await run(() => talk.addStep(meeting, step), "The next step was not added.");
    if (ok && oneLine(talk.drafts.get(stepKey) ?? "") === step.text) talk.drafts.delete(stepKey);
    if (ok && alive.current) setSaid("Added a next step.");
    return ok;
  };
  const me = talk.me?.id ?? "";
  return (
    <div class="during" ref={box}>
      {about ? (
        <div class="du-at">
          <div class="du-words">
            <p class="du-count" id={id}>{about.id === at?.id ? `Point ${during.done + 1} of ${during.count}${during.pace ? ` · ${during.pace}` : ""}` : "What came of"}</p>
            <p class="du-point"><bdi>{about.text}</bdi></p>
            {after && about.id === at?.id && <p class="du-then">Then <bdi>{after.text}</bdi></p>}
          </div>
          {canWrite && about.id === at?.id && !writing.text && <Button size="sm" icon="check" label={`Done with “${about.text}”`} onClick={() => void run(() => talk.tick(about, true), "It was not ticked off.")}>Done</Button>}
        </div>
      ) : during.count > 0 && !at && <p class="du-count">Every point is ticked off.</p>}
      {canWrite && <>
        <div class="du-write">
          <Field ariaLabel={about ? `What came of “${about.text}”` : `A decision of ${title}`} value={writing.text} onInput={type} onEnter={() => void keep()} placeholder={about ? "What came of it" : "Write down a decision"} error={wrong ?? undefined} />
          {writing.text && <Button size="sm" kind="primary" disabled={!oneLine(writing.text) || !!wrong} onClick={() => void keep()}>Write it down</Button>}
        </div>
        {stepping ? (
          <StepForm me={me} people={people} onSave={addStep} onClose={() => { setStepping(false); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(".du-step")?.focus()); }}
            start={{ text: talk.drafts.get(stepKey) ?? "", who: talk.me ?? { id: me, name: "" }, due: "" }}
            onDraft={(text) => { if (text) talk.drafts.set(stepKey, text); else talk.drafts.delete(stepKey); }} />
        ) : <div class="du-foot">
          <Button size="sm" kind="ghost" icon="plus" class="du-step" onClick={() => setStepping(true)}>Next step</Button>
          {during.kept && <Button size="sm" kind="ghost" label={`${during.kept} so far. Open the event`} onClick={onOpenEvent}>{during.kept}</Button>}
          {onBeside && <Button size="sm" kind="ghost" icon="sidebar" onClick={onBeside} title="Stays in the side panel while you are in another app">Keep it beside</Button>}
        </div>}
      </>}
      {during.late && <p class="du-late" role="status">{during.late}</p>}
      {problem && <ErrorNote error={problem} />}
      <p class="sr-only" role="status">{said}</p>
    </div>
  );
}
