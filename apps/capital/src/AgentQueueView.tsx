import { mini } from "@mini/sdk";
import { useState } from "preact/hooks";
import { explain, type Row } from "./core";
import { DryGhost, type DryMark } from "./BarDryRun";

/** A task's status in plain words (the statuses `task.update` accepts); an unknown one shows as it is. */
const TASK_WORDS: Record<string, string> = { inbox: "Inbox", queued: "Queued", running: "Running", needs_input: "Needs input", completed: "Completed", cancelled: "Cancelled" };

export function AgentQueueView({dryMark = null, tasks, act, onError}: {dryMark?: DryMark | null; tasks: Row[]; act: (action: string, input: object) => Promise<boolean>; onError: (error: string) => void}) {
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  async function handoff(task: Row) {
    try {
      const result = await mini.intents.send({intent:"ask.agent", data:{prompt:`${String(task.title)}\n\n${String(task.instructions ?? "")}`}});
      if (!result.ok) throw new Error(result.status === "error" ? result.error?.message ?? "Agent handoff failed" : "Agent handoff cancelled");
      await act("task.update", {id:task.id, status:"running"});
    } catch (error) { onError(explain(error)); }
  }
  return <section><h2>Agent queue</h2><form class="top-form" onSubmit={e => {e.preventDefault(); void act("task.queue", {title,instructions});}}>
    <label>Task<input required value={title} onInput={e => setTitle(e.currentTarget.value)}/></label>
    <label>Instructions<textarea value={instructions} onInput={e => setInstructions(e.currentTarget.value)}/></label>
    <button type="submit" class="primary">Queue task</button></form>
    {tasks.length === 0 && !dryMark?.ghost && <p class="quiet">No tasks queued yet.</p>}{dryMark?.ghost && <DryGhost ghost={dryMark.ghost}/>}{tasks.map(task => <article key={task.id} class={dryMark?.id === task.id ? "dry-mark" : undefined}><strong>{String(task.title)}</strong><p>{TASK_WORDS[String(task.status)] ?? String(task.status)}{task.statusMessage ? ` · ${String(task.statusMessage)}` : ""}</p>{task.status !== "completed" && task.status !== "cancelled" && <button type="button" onClick={() => void handoff(task)}>Hand to Agent</button>}</article>)}
  </section>;
}
