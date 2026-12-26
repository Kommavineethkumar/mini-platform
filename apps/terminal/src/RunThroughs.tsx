// In a runbook that is open (RunbookPanel.tsx): the notes people left on its steps, the field to add one, and the earlier
// run-throughs, each a line that opens to read. What stands in the field when Share is pressed is what goes; nothing has left this
// device before that.
import { Button, Disclosure, ErrorNote, LinkButton, TextArea } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { stepsWord } from "./runbook";
import type { TeamNote, TeamRun, TeamRunbook, TeamStep } from "./runbookRoom";
import { STEP_NOTE_MAX, coverNote, dayWord, notesWord, secretsInNote, spanWords, tidyNote } from "./runThrough";
import { useSecretAsk, useSend } from "./ShareDialog";

/** A note that is not shared yet, and the step it is for. */
export interface NoteDraft { step: string; text: string }
/** What a person may do with notes. */
export interface NoteActs {
  /** The workspace or project. */
  team: string;
  offline: boolean;
  /** The words written before that were not shared. They stay on this device. */
  kept(): NoteDraft | undefined;
  /** Every change, so closing the runbook does not lose the words; null once they are shared or thrown away. */
  onWrite(d: NoteDraft | null): void;
  /** Rejects with words for the screen. */
  onShare(step: string, text: string): Promise<void>;
  onTake(step: string): void;
}

/** "Sam and Vic", "you", "Sam, Vic and 2 more", for the middle of a line. */
export function Names({ of }: { of: readonly string[] }) {
  const more = of.length > 3 ? of.length - 2 : 0, shown = more ? of.slice(0, 2) : of;
  return <>{shown.map((by, i) => <>{i > 0 && (i === shown.length - 1 && !more ? " and " : ", ")}<bdi>{by === "You" ? "you" : by}</bdi></>)}{more > 0 && ` and ${more} more`}</>;
}

export function StepNotes(p: {
  step: TeamStep;
  n: number;
  acts?: NoteActs | undefined;
  /** My note on this step is being written. */
  open: boolean;
  /** A note is being written somewhere: another would push its words out. */
  busy: boolean;
  when(t: TeamNote): string;
  onOpen(on: boolean): void;
}) {
  const { step: s, acts, open } = p, mine = s.notes.find((x) => x.mine), box = useRef<HTMLDivElement>(null);
  // The keyboard goes to the field when it opens and back to where it was opened from.
  const was = useRef(open);
  useLayoutEffect(() => {
    if (was.current === open) return;
    was.current = open;
    box.current?.querySelector<HTMLElement>(open ? ".inp" : ".notewrite")?.focus();
  }, [open]);
  if (!acts && !s.notes.length && !s.last.length) return null;
  return (
    <div class="bookcmd booknotes" ref={box}>
      {s.last.map((x) => <p key={`${x.by}\n${x.text}`} class="booklast">Last time, <bdi>{x.by === "You" ? "you" : x.by}</bdi>: <span dir="auto">{x.text}</span></p>)}
      {s.notes.map((x) => !(open && x.mine) && (
        <div key={x.who}>
          <p class="sharenote" dir="auto">{x.text}</p>
          <div class="bookfacts">
            <span><bdi>{x.by}</bdi>, {p.when(x)}</span>
            {x.mine && acts && !p.busy && <>
              <LinkButton class="notewrite" label={`Change your note on step ${p.n}`} onClick={() => p.onOpen(true)}>Change</LinkButton>
              <LinkButton tone="danger" label={`Take back your note on step ${p.n}`} onClick={() => acts.onTake(s.id)}>Take back</LinkButton>
            </>}
          </div>
        </div>
      ))}
      {acts && !mine && !p.busy && <LinkButton class="notewrite" tone="muted" label={`Add a note to step ${p.n}`} onClick={() => p.onOpen(true)}>Add a note</LinkButton>}
      {acts && open && <NoteForm {...acts} step={s.id} n={p.n} was={mine?.text} onDone={() => p.onOpen(false)} />}
    </div>
  );
}

function NoteForm(p: NoteActs & { step: string; n: number; /** My note as it is shared now. */ was: string | undefined; onDone(): void }) {
  const [text, setText] = useState(() => { const kept = p.kept(); return (kept?.step === p.step ? kept.text : p.was) ?? ""; });
  const { busy, error, send } = useSend();
  const change = (next: string) => { setText(next); p.onWrite(next && next !== p.was ? { step: p.step, text: next } : null); };
  const { asks, banner } = useSecretAsk(secretsInNote(text), text, coverNote(text) !== text ? () => change(coverNote(text)) : null);
  const done = () => { p.onWrite(null); p.onDone(); };
  return (
    <div class="noteform">
      <TextArea label={`Your note on step ${p.n}`} placeholder="What was different this time?" rows={2} maxLength={STEP_NOTE_MAX} value={text} onInput={change} />
      <div class="sharefacts">
        <p>Everyone in {p.team} can read it. Your name and the time go with it.</p>
        {p.offline && <p>You are offline. It goes out when you are back online.</p>}
      </div>
      {banner}
      <ErrorNote error={error} />
      <div class="suggestfoot">
        <Button size="sm" onClick={done}>Cancel</Button>
        <Button size="sm" kind="primary" icon={p.was ? undefined : "share"} busy={busy} disabled={busy || asks || !tidyNote(text) || tidyNote(text) === p.was} onClick={() => { void send(async () => { await p.onShare(p.step, text); done(); }); }}>{p.was ? "Save for" : "Share with"} {p.team}</Button>
      </div>
    </div>
  );
}

/** Its step or its runbook went while it was written. */
export const UnsentNote = ({ text, onDrop }: { text: string; onDrop(): void }) => (
  <section class="bookunsent" aria-label="A note you did not share">
    <p class="bookfacts">The step you wrote this note on has changed or is gone. It was not shared.</p>
    <p class="sharenote" dir="auto">{text}</p>
    <LinkButton tone="danger" onClick={onDrop}>Throw it away</LinkButton>
  </section>
);

export function EarlierRuns({ book, now, onForget }: { book: TeamRunbook; now: number; /** Only for whoever wrote the runbook. */ onForget?: ((run: string) => void) | undefined }) {
  /** What the step says today, when that is what it said then. */
  const words = (r: TeamRun, i: number) => { const text = book.steps.find((s) => s.id === r.steps[i]?.id)?.text; return text ? `${i + 1}. ${text}` : `Step ${i + 1}, which has changed since`; };
  const run = (r: TeamRun) => {
    const all = r.steps.length, day = dayWord(r.ended, now), notes = r.notes.length + r.left, skipped = r.steps.flatMap((s, i) => (s.done ? [] : [i]));
    return (
      <Disclosure title={<>{day.replace(/^./, (c) => c.toUpperCase())}, by <Names of={r.people.map((x) => x.by)} />, {r.done === all ? `all ${stepsWord(all)}` : `${r.done} of ${stepsWord(all)}`}{notes > 0 && `, ${notesWord(notes)}`}</>}>
        <div class="bookrun">
          <p>{spanWords(r.began, r.ended, now)}. {r.people.map((x, i) => <>{i > 0 && ", "}<bdi>{x.by}</bdi> ticked {x.ticked}</>)}.</p>
          {skipped.length > 0 && <div><h4>Not ticked</h4><ul>{skipped.map((i) => <li key={i} dir="auto">{words(r, i)}</li>)}</ul></div>}
          {notes > 0 && <div><h4>Notes</h4><ul>
            {r.notes.map((x) => <li key={`${x.step} ${x.by} ${x.text}`}><span dir="auto">{x.text}</span><span class="bookwho"><bdi>{x.by}</bdi>, on <bdi>{words(r, x.step)}</bdi></span></li>)}
            {r.left > 0 && <li class="bookwho">{notesWord(r.left)} did not fit.</li>}
          </ul></div>}
          <div class="bookfacts">
            <span>{r.waiting ? "Not sent yet" : <>Kept by <bdi>{r.by === "You" ? "you" : r.by}</bdi></>}</span>
            {onForget && <LinkButton tone="danger" onClick={() => onForget(r.run)}>Remove for everyone</LinkButton>}
          </div>
        </div>
      </Disclosure>
    );
  };
  return (
    <section class="bookruns" aria-label="Earlier run-throughs">
      <h3>Earlier run-throughs</h3>
      <ul>{book.earlier.map((r) => <li key={r.run}>{run(r)}</li>)}</ul>
    </section>
  );
}
