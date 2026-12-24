// The quiet line under a meeting that is over (followUp.ts, Labs): plan a follow-up, make tasks of the next steps, and send what came of it.
import { useId } from "preact/hooks";
import { Button } from "@mini/kit";

export interface TaskMaking { /** The next steps that are no tasks yet. */ count: number; make: () => void; busy: boolean }

export function AfterMeeting({ onFollowUp, tasks, onSend }: { tasks?: TaskMaking | undefined; onFollowUp?: (() => void) | undefined; onSend?: (() => void) | undefined }) {
  const id = useId();
  if (!onFollowUp && !onSend && !tasks) return null;
  return (
    <section class="who after-meeting" aria-labelledby={id}>
      <h3 class="lbl who-head" id={id}>After it</h3>
      <div class="talk-quiet">
        {onFollowUp && <Button type="button" size="sm" icon="cal" onClick={onFollowUp} title="Opens the New event form with the same people">Plan a follow-up</Button>}
        {tasks && <Button type="button" size="sm" icon="kanban" busy={tasks.busy} onClick={tasks.make} title="Everyone here can see the Board">Make {tasks.count} tasks</Button>}
        {onSend && <Button type="button" size="sm" kind="ghost" icon="send" onClick={onSend}>Send what came of it…</Button>}
      </div>
    </section>
  );
}
