// A failed page check as a task: the dialog that shows what goes, and the lines under a result (add it, the task it became, and
// saying there that the check passes again). What a press does is ../task.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { isTeamWorkspace } from "@mini/types/workspace";
import { Banner, Button, BusyButton, Checkbox, Dialog, Disclosure, ErrorNote, Field, mayWriteHere, TextArea } from "@mini/kit";
import { TITLE_MAX, typedTitle, WORDS_MAX, placeOf } from "../core/task";
import type { LastRun } from "../core/store";
import { checks, runs, tasks } from "../checks";
import { addCheckTask, askTask, closeTaskAsk, leaveUnsaid, openTask, sayPasses, saying, STALE, taskAsk, taskStale, taskWords, waiting, type TaskAsk } from "../task";
import { offers } from "../run";
import { mini } from "../../mini";

const failed = (r: LastRun | undefined): r is LastRun => !!r && !r.ok && !r.stopped;
/** Whether "Add another task…" belongs in the check's More menu: it has a task, and fails at another place now. */
export const canAddAnother = (id: string): boolean => {
  const last = runs.value[id]?.last, t = tasks.value[id];
  return failed(last) && mayWriteHere(mini) && (t ? t.failedAt !== placeOf(last) : false);
};

/** Under a result. The offer to say that it passes again waits while a better way to find a step is offered: one notice at a time. */
export function TaskLine({ id, last }: { id: string; last: LastRun }) {
  const t = tasks.value[id], s = saying.value[id], offered = (offers.value[id] ?? []).length > 0;
  const said = !!s?.done && s.at === last.at;
  return <>
    {t && (
      <div class="pc-task">
        <span class="pc-note" title={t.title}>Task: {t.title}</span>
        {t.id && <Button size="sm" kind="ghost" label={`Open the task ${t.title}`} onClick={() => { if (t.id) openTask(t.id); }}>Open</Button>}
      </div>
    )}
    {!t && failed(last) && mayWriteHere(mini) && (waiting.value[id] === last.at
      ? <p class="pc-note">The task is waiting for your answer in Requests.</p>
      : <div><Button size="sm" icon="kanban" haspopup="dialog" onClick={() => void askTask(id)}>Add a task…</Button></div>)}
    {t?.id && last.ok && !offered && mayWriteHere(mini) && (
      <Banner tone="ok" title="This passes again." onDismiss={s?.busy ? undefined : () => leaveUnsaid(id)} dismissLabel="Leave the task as it is"
        action={<BusyButton size="sm" busy={!!s?.busy} onClick={() => void sayPasses(id)}>Say so on the task</BusyButton>} />
    )}
    {t?.id && last.ok && s?.problem && s.at === last.at && <ErrorNote error={s.problem} />}
    {said && !t && <p class="pc-note" role="status">Said on the task.</p>}
  </>;
}

export function TaskDialog({ a }: { a: TaskAsk }) {
  const [title, setTitle] = useState(a.title), [words, setWords] = useState(""), [withPicture, setWith] = useState(true);
  void checks.value; void runs.value;
  const busy = !!a.busy, stale = busy ? null : taskStale(a), team = isTeamWorkspace(mini.context);
  // Said at the top, and brought into sight: with a picture the dialog is longer than its window, and "Add task" is always in reach.
  const sorry = useRef<HTMLDivElement>(null);
  useEffect(() => { if (stale || a.problem) sorry.current?.scrollIntoView?.({ block: "nearest" }); }, [stale, a.problem]);
  // The panel can go on to a run, or to nothing, with this open: then it is closed for good.
  useEffect(() => closeTaskAsk, []);
  // Read at the press: the dialog's Escape keeps the way to close it was opened with.
  const close = () => { if (!taskAsk.peek()?.busy) closeTaskAsk(); };
  const add = (picture: boolean) => { if (!stale) void addCheckTask(title, words, picture); };
  return (
    <Dialog title="Add a task" width={480} first="textarea" onClose={close} sub={`This is what the task will say.${team ? " Everyone who sees the board sees it." : ""}`}
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button><BusyButton kind="primary" busy={busy} disabled={!!stale || !typedTitle(title)} onClick={() => add(withPicture)}>Add task</BusyButton></>}>
      <div class="pc-ask">
        {(stale || a.problem) && (
          <div ref={sorry} class="pc-ask-sorry">
            <ErrorNote error={stale ? STALE[stale] : a.problem?.text ?? ""} />
            {!stale && a.problem?.without && <Button size="sm" onClick={() => { setWith(false); add(false); }}>Add without the picture</Button>}
          </div>
        )}
        <Field label="Title" value={title} disabled={busy} onInput={(v) => setTitle(v.slice(0, TITLE_MAX))} onEnter={() => add(withPicture)} />
        <TextArea label="Your own words" rows={2} value={words} maxLength={WORDS_MAX} disabled={busy} onInput={setWords} hint="Optional. They come before the report." />
        {a.shot && <>
          <Checkbox checked={withPicture} disabled={busy} onChange={setWith} label="Add the picture" sub={`It is kept in Files on this computer, in its Pictures folder, and the task says where.${team ? " Teammates see the words and not the picture." : ""}`} />
          {withPicture && <img class="pc-ask-shot" src={`data:${a.shot.mime};base64,${a.shot.data}`} alt="The page where the check failed" />}
        </>}
        <Disclosure title="The report that goes with it"><pre class="pc-report">{taskWords(a, words, withPicture).report}</pre></Disclosure>
      </div>
    </Dialog>
  );
}
