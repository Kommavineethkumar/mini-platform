// The part that "Hand over my work" (HandMany.tsx) and "Back to work" (BackToWork.tsx) share: several tasks done one after
// another in a dialog, with what happened to each, stopping half way, trying the rest again, and a note that did not go out.
// What is done to one task is handSeveral.ts's; here is the state around it and how it is drawn.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useRef, useState, type MutableRef } from "preact/hooks";
import { Button, Icon, Spinner } from "@mini/kit";
import { countOf, inTurn, tasksWord, type Count, type Step, type Steps } from "./handSeveral";
import "./handMany.css";

/** What the footer asks before the dialog closes. */
type Asking = "" | "discard" | "stop" | "unsent";
type Unsent = Extract<Step, { at: "unsent" }>;
export interface StepRun<J> {
  /** What was pressed for, or null while the person still chooses. */
  jobs: J[] | null;
  steps: Steps; count: Count; running: boolean; asking: Asking;
  head: RefObject<HTMLDivElement>; live: MutableRef<boolean>;
  ask: (next: Asking) => void;
  /** Once per choice: a second press does nothing. */
  start: (jobs: J[]) => void;
  rest: () => void; stop: () => void;
  sendNote: (job: J) => void;
  /** Closes, or asks first. `dirty`: something was chosen that closing would lose. */
  leave: (dirty: boolean) => void;
  /** Back to choosing, once everything has ended. */
  reset: () => void;
}

export function useStepRun<J extends { id: string }>(p: {
  /** One task. `again`: an earlier try may have arrived. */
  one: (job: J, again: boolean) => Promise<{ step: Step; goOn: boolean }>;
  /** Its note alone, once more. */
  note: (job: J, was: Unsent) => Promise<Step>;
  /** The run ended with something changed. */
  onChanged: () => void;
  onClose: () => void;
  /** The dialog was closed meanwhile, and these notes did not go out. */
  onLate: (unsent: J[]) => void;
}): StepRun<J> {
  const [jobs, setJobs] = useState<J[] | null>(null);
  const [steps, paintSteps] = useState<Steps>({});
  const [running, setRunning] = useState(false);
  const [asking, paintAsking] = useState<Asking>("");
  const live = useRef(true), busy = useRef(false), begun = useRef(false), stepsNow = useRef<Steps>({}), retried = useRef(new Set<string>());
  /** The run waits here while the person is asked whether to stop. */
  const gate = useRef<{ asking: boolean; stop: boolean; go?: () => void }>({ asking: false, stop: false });
  const head = useRef<HTMLDivElement>(null);
  useEffect(() => {
    live.current = true;
    // The task that is on its way still gets its note; the ones after it are not begun.
    return () => { live.current = false; gate.current.go?.(); };
  }, []);

  const say = (id: string, step: Step) => { stepsNow.current = { ...stepsNow.current, [id]: step }; if (live.current) paintSteps(stepsNow.current); };
  const ask = (next: Asking) => { gate.current.asking = next === "stop"; paintAsking(next); if (!gate.current.asking) { gate.current.go?.(); delete gate.current.go; } };
  const run = async (list: J[]) => {
    if (busy.current || !list.length) return;
    busy.current = true;
    gate.current = { asking: false, stop: false };
    const by = new Map(list.map((j) => [j.id, j]));
    for (const id of by.keys()) say(id, { at: "waiting" });
    setRunning(true);
    requestAnimationFrame(() => { if (live.current) head.current?.focus({ preventScroll: true }); });
    const may = async () => {
      if (gate.current.asking && live.current) await new Promise<void>((go) => { gate.current.go = go; });
      return live.current && !gate.current.stop;
    };
    await inTurn([...by.keys()], async (id) => {
      const again = retried.current.has(id);
      retried.current.add(id);
      return p.one(by.get(id) as J, again);
    }, say, may);
    busy.current = false;
    const end = countOf(stepsNow.current);
    if (!live.current) { if (end.unsent) p.onLate(list.filter((j) => stepsNow.current[j.id]?.at === "unsent")); return; }
    setRunning(false);
    ask("");
    if (end.done || end.unsent) p.onChanged();
  };
  const sendNote = async (job: J) => {
    const was = stepsNow.current[job.id];
    if (busy.current || was?.at !== "unsent") return;
    busy.current = true;
    say(job.id, { at: "working" });
    const now = await p.note(job, was);
    say(job.id, now);
    busy.current = false;
    if (live.current) head.current?.focus({ preventScroll: true });
    else if (now.at === "unsent") p.onLate([job]);
  };
  const count = countOf(steps);
  return {
    jobs, steps, count, running, asking, head, live, ask,
    start: (list) => { if (begun.current || !list.length) return; begun.current = true; setJobs(list); void run(list); },
    rest: () => void run((jobs ?? []).filter((j) => { const s = steps[j.id]; return s?.at === "kept" && s.retry; })),
    stop: () => { gate.current.stop = true; ask(""); },
    sendNote: (job) => void sendNote(job),
    leave: (dirty) => {
      if (asking) { ask(""); return; }
      if (running) { ask("stop"); return; }
      if (jobs ? count.unsent > 0 : dirty) { ask(jobs ? "unsent" : "discard"); return; }
      if (!busy.current) p.onClose();
    },
    reset: () => { if (busy.current) return; begun.current = false; retried.current.clear(); stepsNow.current = {}; paintSteps({}); setJobs(null); },
  };
}

/** The footer from the press on, and the questions before closing. Undefined while the person still chooses. */
export function stepFooter<J>(run: StepRun<J>, o: { /** "2 tasks not handed over yet." */ left: (n: number) => string; onClose: () => void; /** Beside "Done". */ more?: ComponentChildren }): ComponentChildren {
  const { asking, count, ask } = run;
  if (asking === "discard") return <><span class="hm-told" role="alert">Discard what you chose?</span><Button onClick={() => ask("")}>Keep choosing</Button><Button kind="danger" onClick={o.onClose}>Discard</Button></>;
  if (asking === "stop") return <><span class="hm-told" role="alert">{count.left ? `${o.left(count.left)} Stop here?` : "Stop here?"}</span><Button onClick={() => ask("")}>Keep going</Button><Button kind="danger" onClick={run.stop}>Stop</Button></>;
  if (asking === "unsent") return <><span class="hm-told" role="alert">{count.unsent === 1 ? "One note was not sent." : `${count.unsent} notes were not sent.`} Close all the same?</span><Button onClick={() => ask("")}>Go back</Button><Button kind="danger" onClick={o.onClose}>Close without sending</Button></>;
  if (run.running) return <Button onClick={() => run.leave(false)}>Stop</Button>;
  if (!run.jobs) return undefined;
  return <>{count.retry > 0 ? <Button onClick={run.rest}>Try {tasksWord(count.retry)} again</Button> : o.more}<Button kind="primary" onClick={() => run.leave(false)}>Done</Button></>;
}

/** What is read for one task at each step. */
export interface StepWords { waiting: string; working: string; done: string; /** The task went, its note did not. */ unsent: string; /** The same, and somebody else has it by now. */ gone: ComponentChildren; kept: string }
export function StepRow({ title, step, words, busy, onNote }: { title: string; step: Step; words: StepWords; busy: boolean; onNote: () => void }) {
  return (
    <li class="hm-row">
      <span class="hm-title">{title}</span>
      <div class="hm-state" data-at={step.at}>
        {step.at === "done" ? <Icon name="check" size={14} /> : step.at === "working" ? <Spinner label="" /> : step.at === "waiting" ? null : <Icon name="warn" size={14} />}
        <span class="hm-why">{step.at === "waiting" ? words.waiting : step.at === "working" ? words.working : step.at === "done" ? words.done
          : step.at === "kept" ? <><b>{step.unsure ? "Not confirmed." : words.kept}</b> {step.why}</>
          : step.gone ? words.gone
          : <><b>{words.unsent}</b> {step.error}</>}</span>
      </div>
      {step.at === "unsent" && !step.gone && <div class="hm-pick"><Button size="sm" disabled={busy} label={`Send the note again: ${title}`} onClick={onNote}>Send the note again</Button></div>}
    </li>
  );
}
/** Every task that was pressed for, under how far it is. */
export function StepList<J extends { id: string }>({ run, doing, end, title, words }: { run: StepRun<J>; /** "Handing over" */ doing: string; end: string; title: (job: J) => string; words: (job: J) => StepWords }) {
  const jobs = run.jobs ?? [];
  return (
    <div class="hm-form">
      <div ref={run.head} tabIndex={-1} class="hm-head" role="status">{run.running ? `${doing} ${Math.min(jobs.length, jobs.length - run.count.left + 1)} of ${jobs.length}` : end}</div>
      <ul class="hm-rows" aria-label="Tasks">{jobs.map((j) => <StepRow key={j.id} title={title(j)} step={run.steps[j.id] ?? { at: "waiting" }} words={words(j)} busy={run.running} onNote={() => run.sendNote(j)} />)}</ul>
    </div>
  );
}
