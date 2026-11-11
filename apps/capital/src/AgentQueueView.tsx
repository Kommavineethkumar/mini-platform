import { mini } from "@mini/sdk";
import { useState } from "preact/hooks";
import type { Row } from "./core";

export function AgentQueueView({tasks, act, onError}: {tasks: Row[]; act: (action: string, input: object) => Promise<boolean>; onError: (error: string) => void}) {
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  async function handoff(task: Row) {
    try {
      const result = await mini.intents.send({intent:"ask.agent", data:{prompt:`${String(task.title)}\n\n${String(task.instructions ?? "")}`}});
      if (!result.ok) throw new Error(result.status === "error" ? result.error?.message ?? "Agent handoff failed" : "Agent handoff cancelled");
      await act("task.update", {id:task.id, status:"running"});
    } catch (error) { onError(String(error)); }
  }
  return <section><h2>Agent queue</h2><form onSubmit={e => {e.preventDefault(); void act("task.queue", {title,instructions});}}>
    <label>Task<input required value={title} onInput={e => setTitle(e.currentTarget.value)}/></label>
    <label>Instructions<textarea value={instructions} onInput={e => setInstructions(e.currentTarget.value)}/></label>
    <button>Queue task</button></form>
    {tasks.map(task => <article key={task.id}><strong>{String(task.title)}</strong><p>{String(task.status)} · {String(task.statusMessage ?? "")}</p><button onClick={() => void handoff(task)}>Hand to Agent</button></article>)}
  </section>;
}
