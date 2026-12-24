import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { explain, type Row, type ShownRow } from "./core";
import { DryGhost, type DryMark } from "./BarDryRun";
import { filterCounts, matchesFilter, matchesTitle, QUEUE_FILTERS, type QueueFilter, timeAgo } from "./agentQueueFilters";
import { isTyping } from "./backlogFind";
import { useShownRow } from "./showRow";
import "./BacklogFind.css";
import "./agentQueue.css";

/** A task's status in plain words (the statuses `task.update` accepts); an unknown one shows as it is. */
const TASK_WORDS: Record<string, string> = { inbox: "Inbox", queued: "Queued", running: "Running", needs_input: "Needs input", completed: "Completed", cancelled: "Cancelled" };

export function AgentQueueView({dryMark = null, showRow = null, tasks, act, onError}: {dryMark?: DryMark | null; showRow?: ShownRow | null; tasks: Row[]; act: (action: string, input: object) => Promise<boolean>; onError: (error: string) => void}) {
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [filter, setFilter] = useState<QueueFilter>("all");
  const counts = filterCounts(tasks);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || isTyping(document.activeElement) || !search.current) return; e.preventDefault(); search.current.focus(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const shown = tasks.filter(task => matchesFilter(task, filter) && matchesTitle(task, query));
  const list = useRef<HTMLElement>(null);
  useShownRow(list, showRow, shown, () => { setFilter("all"); setQuery(""); });
  const searching = query.trim() !== "";
  // Chips only once there is something to sort; a group with nothing in it stays out unless it is the one chosen.
  const chips = QUEUE_FILTERS.filter(f => f.id === "all" || f.id === filter || counts[f.id] > 0);
  const emptyWords = QUEUE_FILTERS.find(f => f.id === filter)?.empty ?? "";
  async function handoff(task: Row) {
    try {
      const result = await mini.intents.send({intent:"ask.agent", data:{prompt:`${String(task.title)}\n\n${String(task.instructions ?? "")}`}});
      if (!result.ok) throw new Error(result.status === "error" ? result.error?.message ?? "Agent handoff failed" : "Agent handoff cancelled");
      await act("task.update", {id:task.id, status:"running"});
    } catch (error) { onError(explain(error)); }
  }
  return <section ref={list}><h2>Agent queue</h2><form class="top-form" onSubmit={e => {e.preventDefault(); void act("task.queue", {title,instructions});}}>
    <label>Task<input required value={title} onInput={e => setTitle(e.currentTarget.value)}/></label>
    <label>Instructions<textarea value={instructions} onInput={e => setInstructions(e.currentTarget.value)}/></label>
    <button type="submit" class="primary">Queue task</button></form>
    {tasks.length > 0 && <div class="backlog-find aq-find"><label class="backlog-search"><span class="sr-only">Search tasks</span><input ref={search} type="search" placeholder="Search tasks" value={query} onInput={e => setQuery(e.currentTarget.value)} onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); if (query) setQuery(""); else e.currentTarget.blur(); } }}/>
      {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: a drawn key hint, not a control; read out it became part of the field's name. */}
      <kbd class="kbd" aria-hidden="true" title="Press / to search">/</kbd></label><span class="backlog-count aq-count" aria-live="polite">{searching || filter !== "all" ? <>{`${shown.length} of ${tasks.length}`}<span class="sr-only"> tasks shown</span></> : `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`}</span></div>}
    {tasks.length > 0 && <ul class="aq-chips" aria-label="Show tasks">{chips.map(f => <li key={f.id}><button type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}<span class="aq-n">{counts[f.id]}</span></button></li>)}</ul>}
    {tasks.length === 0 && !dryMark?.ghost && <p class="quiet">No tasks queued yet.</p>}
    {tasks.length > 0 && shown.length === 0 && <p class="quiet aq-empty">{searching ? "No task title matches your search." : emptyWords}{" "}<button type="button" class="aq-all" onClick={() => { setFilter("all"); setQuery(""); search.current?.focus(); }}>Show all</button></p>}
    {dryMark?.ghost && <DryGhost ghost={dryMark.ghost}/>}{shown.map(task => <article key={task.id} data-row={String(task.id)} class={dryMark?.id === task.id ? "dry-mark" : undefined}><strong>{String(task.title)}</strong><p>{TASK_WORDS[String(task.status)] ?? String(task.status)}{task.statusMessage ? ` · ${String(task.statusMessage)}` : ""}{timeAgo(task.updatedAt ?? task.createdAt) && <span class="aq-age" title={`Last changed ${new Date(String(task.updatedAt ?? task.createdAt)).toLocaleString()}`}>{` · ${timeAgo(task.updatedAt ?? task.createdAt)}`}</span>}</p>{task.status !== "completed" && task.status !== "cancelled" && <button type="button" aria-label={`Hand to Agent: ${String(task.title)}`} onClick={() => void handoff(task)}>Hand to Agent</button>}</article>)}
  </section>;
}
