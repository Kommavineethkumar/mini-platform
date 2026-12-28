// What came of a meeting, as rows of the one section it shares with its agenda (TalkView.tsx holds the state and writes): the line
// under a point, a decision of its own, a next step, and the small form for one.
import { Fragment } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Field, IconButton, MenuItem, MenuSep, Popover, Select, formatShortcut } from "@mini/kit";
import { dueSaid, lineProblem, stepDone, stepDue, taskSaid, type Decided, type NextStep } from "./cameOfIt";
import { OWN_ESCAPE } from "./EditLine";
import type { Person } from "./model";
import { cut, oneLine } from "./talk";

const MENU_WIDTH = 220;

/** The words that were written, with who wrote them last. */
export function OutcomeLine({ came, me }: { came: Decided; me: string }) {
  return <p class="talk-came"><span class="sr-only">What came of it: </span><bdi class="talk-came-text">{came.text}</bdi> <span class="who-more">· <bdi>{came.by === me ? "You" : came.name}</bdi></span></p>;
}

export interface RowItem { icon: string; words: string; run: () => void; shortcut?: string }
/** The button at the end of a row with what can be done there, a line between groups; none at all when there is nothing. */
export function RowMenu({ label, name, groups }: { label: string; name: string; groups: RowItem[][] }) {
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
  const shown = groups.filter((g) => g.length > 0);
  if (shown.length === 0) return null;
  return (
    <>
      <IconButton icon="more" label={label} title="More" haspopup="menu" expanded={!!open} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setOpen(open ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
      }} />
      {open && (
        <Popover x={open.x} y={open.y} width={MENU_WIDTH} label={name} onClose={() => setOpen(null)}>
          {shown.map((items, g) => (
            <Fragment key={items[0]?.words}>
              {g > 0 && <MenuSep />}
              {items.map((i) => <MenuItem key={i.words} icon={i.icon} shortcut={i.shortcut && formatShortcut(i.shortcut)} onClick={() => { setOpen(null); i.run(); }}>{i.words}</MenuItem>)}
            </Fragment>
          ))}
        </Popover>
      )}
    </>
  );
}

/** A decision with no point in this list: made on its own, or its point is gone or went on to the next time. */
export function DecisionRow({ came, me, canWrite, onEdit, onRemove }: { came: Decided; me: string; canWrite: boolean; onEdit: () => void; onRemove: () => void }) {
  return (
    <>
      <div class="talk-point">
        {came.about && <p class="talk-about"><bdi>{came.about}</bdi></p>}
        <OutcomeLine came={came} me={me} />
      </div>
      {canWrite && <RowMenu label={`More for “${cut(came.text, 60)}”`} name="What to do with this decision" groups={[[{ icon: "edit", words: "Change it", run: onEdit }, { icon: "trash", words: "Remove it", run: onRemove }]]} />}
    </>
  );
}

export function StepRow({ step, me, canWrite, host, board, making, from, onMake, onOpen, onEdit, onRemove, onFinish }: {
  step: NextStep; me: string; canWrite: boolean; /** This person runs the meeting. */ host: boolean;
  /** A task can be made here. */ board: boolean; /** This window is making it. */ making: boolean;
  /** Which earlier time it is of, where that is not plain. */ from?: string | undefined;
  onMake: () => void; onOpen: (task: string) => void; /** Left out where the step is of an earlier time: it is changed there. */ onEdit?: () => void; onRemove?: () => void; /** Ticks it off, or takes that back. */ onFinish?: ((done: boolean) => void) | undefined;
}) {
  const { task } = step, mine = step.by === me, name = cut(step.text, 60), on = task?.state === "made" ? task.on : undefined, due = stepDue(step), said = taskSaid(on);
  return (
    <>
      <div class="talk-point">
        <p class={`talk-step-words${stepDone(step) ? " done" : ""}`}><bdi>{step.text}</bdi> <span class="who-more">· <bdi>{step.who.id === me ? "You" : step.who.name}</bdi>{due && `, by ${dueSaid(due)}`}{from && `, from ${from}`}</span></p>
        {step.done ? <p class="who-say">Done. <bdi>{step.done.by === me ? "You" : step.done.name}</bdi> ticked it off.</p>
          : task?.state === "made" ? <Button size="sm" kind="ghost" icon={on?.done ? "check" : "kanban"} label={`${said}. Open “${name}”`} onClick={() => onOpen(task.id)}>{said}</Button>
          : making ? <p class="who-say">Making the task…</p>
          : task ? <p class="who-say"><bdi>{task.name}</bdi> is making this a task.</p>
          : canWrite && board && <Button size="sm" kind="ghost" icon="plus" label={`Make “${name}” a task`} title="Everyone here can see the Board" onClick={onMake}>Make it a task</Button>}
      </div>
      {canWrite && <RowMenu label={`More for “${name}”`} name="What to do with this step" groups={[onFinish && (step.done || !on?.done) ? [step.done ? { icon: "refresh", words: "Not done after all", run: () => onFinish(false) } : { icon: "check", words: "It is done", run: () => onFinish(true) }] : [], [
        // Once it is a task, the task is what people go by.
        ...(onEdit && mine && !task && !making ? [{ icon: "edit", words: "Edit", run: onEdit }] : []),
        ...(onRemove && (mine || host) && !making && task?.state !== "making" ? [{ icon: "trash", words: mine ? "Remove" : "Remove for everyone", run: onRemove }] : []),
      ]]} />}
    </>
  );
}

export interface StepDraft { text: string; who: Person; due: string }

/** What, who and by when. The words are the only thing that has to be typed. */
export function StepForm({ start, people, me, onSave, onClose, onDraft, onType }: {
  start: StepDraft | null; people: readonly Person[]; me: string;
  /** False when it was not kept: the form stays as it is. */
  onSave: (step: StepDraft) => Promise<boolean>; onClose: () => void; /** What is typed so far, so closing the dialog does not lose it. */ onDraft?: (text: string) => void;
  /** The same, for a step that is there already: a teammate can take it away meanwhile. */
  onType?: (text: string) => void;
}) {
  const box = useRef<HTMLFieldSetElement>(null);
  const [text, setText] = useState(start?.text ?? "");
  const [who, setWho] = useState(start?.who.id ?? people[0]?.id ?? me);
  const [due, setDue] = useState(start?.due ?? "");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const input = () => box.current?.querySelector<HTMLInputElement>("input");
  // The whole form, its button too, is in sight above the dialog's foot.
  useLayoutEffect(() => { input()?.focus(); box.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  const person = people.find((p) => p.id === who), problem = lineProblem(text), editing = !!start?.text && !onDraft;
  const now = useRef(text);
  const typed = (t: string) => { now.current = t; setText(t); onDraft?.(t); onType?.(t); };
  const save = async () => {
    const words = oneLine(text);
    if (!words || problem || !person || sending.current) return;
    sending.current = true;
    setBusy(true);
    const kept = await onSave({ text: words, who: person, due });
    sending.current = false;
    setBusy(false);
    // Ready for the next one. What was typed while this one went stays.
    if (kept && !editing) { if (oneLine(now.current) === words) typed(""); setDue(""); input()?.focus(); }
    // The pressed button was off for a moment, which drops the focus.
    else if (!kept && (!document.activeElement || document.activeElement === document.body)) input()?.focus();
  };
  return (
    <fieldset ref={box} class="talk-add" aria-label={editing ? "Change this step" : "Add a next step"} {...{ [OWN_ESCAPE]: "" }}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); onClose(); } }}>
      <Field ariaLabel="What happens next" value={text} onInput={typed} onEnter={() => void save()} placeholder="What happens next" error={problem ?? undefined} />
      <div class="talk-who">
        <Select label="Who does it" value={who} options={people.map((p) => ({ value: p.id, label: p.id === me ? "You" : p.name }))} onChange={setWho} />
        <Field label="By (optional)" type="date" value={due} onInput={setDue} />
      </div>
      <div class="talk-foot">
        <Button size="sm" disabled={busy || !oneLine(text) || !!problem || !person} onClick={() => void save()}>{editing ? "Save" : "Add"}</Button>
        <Button size="sm" kind="ghost" onClick={onClose}>{editing ? "Cancel" : "Done"}</Button>
        <span class="who-say">Everyone here sees it, with your name.</span>
      </div>
    </fieldset>
  );
}
