// "Your next steps" (nextSteps.ts, Labs): one list to tick off, over every meeting of this schedule. What was ticked here stays in sight,
// struck through, until the list is closed, so a slip is taken back where it was made.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, EmptyPanel, ErrorNote, Spinner, useListMotion } from "@mini/kit";
import { cameFrom, dueWords, nextSteps, type StepOf } from "./nextSteps";
import type { Person } from "./model";
import { RowMenu } from "./OutcomeRows";
import { cut } from "./talk";
import { writeProblem, type TalkRoomView } from "./TalkView";

export function NextStepsDialog({ talk, me, now, onOpenEvent, onClose }: { talk: TalkRoomView; me: Person; now: number; onOpenEvent: (s: StepOf) => void; onClose: () => void }) {
  const id = useId(), root = useRef<HTMLDivElement>(null), alive = useRef(true);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /** Ticked off while this is open. */
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null), [said, setSaid] = useState("");
  const all = talk.steps(), found = nextSteps(all.map((s) => (ticked.has(s.step.id) ? { ...s, step: { ...s.step, done: null } } : s)), me), canWrite = !talk.readOnly;
  const waits = [...found.mine, ...found.others].some((s) => !s.step.task);
  useEffect(() => { if (canWrite && waits) talk.lookForBoard(); });
  useListMotion(root, [...found.mine, ...found.others].map((s) => s.step.id), { ready: talk.state === "ready" });
  const run = async (s: StepOf, work: () => Promise<string>, failed: string) => {
    if (busy.has(s.step.id)) return;
    setBusy((b) => new Set(b).add(s.step.id));
    setProblem(null);
    try { const what = await work(); if (alive.current) setSaid(what); }
    catch (e) { if (alive.current) setProblem(`${failed} ${writeProblem(e)}`); }
    finally { if (alive.current) setBusy((b) => { const next = new Set(b); next.delete(s.step.id); return next; }); }
  };
  const finish = (s: StepOf, done: boolean) => run(s, async () => {
    if (done) setTicked((t) => new Set(t).add(s.step.id));
    await talk.finishStep(s.step, done);
    return done ? `“${cut(s.step.text, 60)}” is done.` : `“${cut(s.step.text, 60)}” is not done after all.`;
  }, "That was not saved.");
  const make = (s: StepOf) => run(s, async () => {
    const made = await talk.makeTask(s.step, { title: s.title, when: cameFrom(s) });
    if (made.is === "refused") throw new Error(made.why);
    return `“${cut(s.step.text, 60)}” is on the Board.`;
  }, "No task was made.");
  const list = (name: string, steps: readonly StepOf[], others: boolean) => steps.length > 0 && (
    <section aria-labelledby={`${id}-${others ? "o" : "m"}`}>
      <h3 class="lbl" id={`${id}-${others ? "o" : "m"}`}>{name}</h3>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul role="list" class="ns-list" aria-labelledby={`${id}-${others ? "o" : "m"}`}>
        {steps.map((s) => {
          const now_ = all.find((x) => x.step.id === s.step.id)?.step ?? s.step, due = dueWords(s.step.due, now);
          return (
            <li key={s.step.id} class={`ns-row${now_.done ? " done" : ""}`} data-flip-key={s.step.id}>
              <Checkbox checked={!!now_.done} disabled={!canWrite || busy.has(s.step.id)} onChange={(on) => void finish(s, on)}
                label={<span class="ns-words"><bdi>{s.step.text}</bdi></span>}
                sub={<>{others && <><bdi>{s.step.who.name}</bdi> · </>}{due && <><span class={due.late ? "ns-late" : undefined}>{due.text}</span> · </>}<bdi>{cameFrom(s)}</bdi></>} />
              <RowMenu label={`More for “${cut(s.step.text, 60)}”`} name="What to do with this step" groups={[
                [{ icon: "cal", words: "Open the meeting", run: () => onOpenEvent(s) }],
                canWrite && talk.board && !now_.task && !now_.done ? [{ icon: "kanban", words: "Make it a task", run: () => void make(s) }] : [],
              ]} />
            </li>
          );
        })}
      </ul>
    </section>
  );
  const none = found.mine.length + found.others.length === 0;
  return (
    <Dialog title="Your next steps" sub="From the meetings on this schedule" width={480} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <div ref={root} class="next-steps">
        {talk.state === "failed" ? <><p class="who-say" role="status">What came of your meetings could not be loaded.</p><Button size="sm" onClick={talk.retry}>Try again</Button></>
          : talk.state !== "ready" ? <p class="who-say" role="status"><Spinner /> Reading what came of your meetings…</p>
          : none ? <EmptyPanel size="compact" icon={null} title="Nothing waits for you." body="Next steps written down in a meeting come here when they are yours." />
          : <>{list("For you", found.mine, false)}{list("From others", found.others, true)}</>}
        {talk.state === "ready" && found.onBoard > 0 && <p class="who-say">{found.onBoard === 1 ? "1 more of yours is" : `${found.onBoard} more of yours are`} on the Board.</p>}
        {problem && <ErrorNote error={problem} />}
        <p class="sr-only" role="status">{said}</p>
      </div>
    </Dialog>
  );
}
