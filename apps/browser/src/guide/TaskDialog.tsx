// Make a how-to guide (Labs, `labsGuide`): "Add as a task…". What the board would get, as it would get it, before anything goes.
import { useEffect, useRef, useState } from "preact/hooks";
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, Field } from "@mini/kit";
import { isTeamWorkspace } from "@mini/types/workspace";
import { mini } from "../mini";
import { addAsTask, closeTask, saveToNotes, setTask, taskAsIs, type GuideState } from "./live";
import { titleOf } from "./out";

export function TaskDialog({ g, task }: { g: GuideState; task: NonNullable<GuideState["task"]> }) {
  // Who sees the board changes with the workspace, also while this is open.
  const [at, setAt] = useState(() => mini.context), said = useRef<HTMLDivElement>(null);
  useEffect(() => mini.on("context", setAt), []);
  const problem = g.problem;
  // The list can be long and scrolled down when the answer comes.
  useEffect(() => { if (problem) said.current?.scrollIntoView?.({ block: "nearest" }); }, [problem]);
  const busy = g.busy === "task", now = g.history.now, plan = taskAsIs(g), pictures = now.steps.some((s) => s.shot && !s.bare);
  const add = () => void addAsTask();
  return (
    <Dialog title="Add as a task" sub={isTeamWorkspace(at) ? "Everyone who sees the board sees this." : "It goes on your board, with steps to tick."} width={440} onClose={closeTask}
      footer={<>
        <span class="gd-task-far" role="status">{busy && g.far ? `Keeping picture ${g.far.n} of ${g.far.of}…` : ""}</span>
        <Button disabled={busy} onClick={closeTask}>Cancel</Button>
        {plan.fits
          ? <BusyButton kind="primary" icon="kanban" busy={busy} disabled={busy || !plan.steps.length} onClick={add}>Add task</BusyButton>
          : <Button kind="primary" icon="note" onClick={() => { closeTask(); void saveToNotes(); }}>Save to Notes</Button>}
      </>}>
      <div class="gd-task">
        {problem && (
          <div ref={said} class="gd-task-sorry">
            <ErrorNote error={problem.text} />
            {problem.bare && <Button size="sm" onClick={() => { setTask({ pictures: false }); add(); }}>Add without the pictures</Button>}
          </div>
        )}
        {!plan.fits && <ErrorNote error="This guide is too long for one task. Save it to Notes, or make it shorter first." />}
        <Field label="Title" value={task.title} onInput={(title) => setTask({ title })} disabled={busy} placeholder={titleOf(now)} />
        {pictures && plan.fits && (
          <Checkbox checked={task.pictures && !plan.noRoom} disabled={busy || plan.noRoom} onChange={(on) => setTask({ pictures: on })} label="Add the pictures"
            sub={plan.noRoom ? "The steps leave no room in the task to say where the pictures are. Save the guide to Notes to keep them together."
              : `They are kept in Files on this computer, in its Pictures folder. The task says where.${isTeamWorkspace(at) ? " Teammates see the words and not the pictures." : ""}`} />
        )}
        {plan.page && <p class="gd-task-page"><span class="lbl">Page</span><span dir="auto">{plan.page.title}</span><span class="muted">{plan.page.address}</span></p>}
        <div>
          <span class="lbl" id="gd-task-steps">{plan.steps.length === 1 ? "1 step to tick" : `${plan.steps.length} steps to tick`}</span>
          {plan.steps.length > 0
            ? <ul class="gd-ticks" aria-labelledby="gd-task-steps">{plan.steps.map((s, i) => <li key={i}><span dir="auto">{s.words}{s.picture && <span class="muted"> (with its picture’s place in Files)</span>}</span></li>)}</ul>
            : <p class="gd-ask">No step says what to do yet. Write one first.</p>}
        </div>
      </div>
    </Dialog>
  );
}
