import { mini } from "@mini/sdk";
import { Empty, Icon, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Act, explain, type Row, type ShownRow } from "./core";
import { MoreMenu, type MoreItem } from "./MoreMenu";
import { DryGhost, type DryMark } from "./BarDryRun";
import { filterCounts, matchesFilter, matchesTitle, QUEUE_FILTERS, type QueueFilter, timeAgo } from "./agentQueueFilters";
import { isTyping } from "./backlogFind";
import { focusSoon } from "./focusSoon";
import { useRowStops } from "./rowStops";
import { useShownRow } from "./showRow";
import "./BacklogFind.css";
import "./agentQueue.css";

/** A task's status in the words of the filters above the list (the statuses `task.update` accepts); an unknown one shows as it is. */
const TASK_WORDS: Record<string, string> = { inbox: "Waiting", queued: "Waiting", running: "Running", needs_input: "Needs input", completed: "Completed", cancelled: "Cancelled" };

export function AgentQueueView({dryMark = null, showRow = null, tasks, act, onError}: {dryMark?: DryMark | null; showRow?: ShownRow | null; tasks: Row[]; act: Act; onError: (error: string) => void}) {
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
  // What is over goes under what is still to do.
  const over = (task: Row) => task.status === "completed" || task.status === "cancelled";
  const shown = tasks.filter(task => matchesFilter(task, filter) && matchesTitle(task, query)).sort((a, b) => Number(over(a)) - Number(over(b)));
  const list = useRef<HTMLElement>(null);
  useRowStops(list);
  useShownRow(list, showRow, shown, () => { setFilter("all"); setQuery(""); });
  useListMotion(list, shown.map(task => String(task.id)), { view: `${filter}|${query}` });
  const searching = query.trim() !== "";
  // Chips only once there is something to sort; a group with nothing in it stays out unless it is the one chosen.
  const chips = QUEUE_FILTERS.filter(f => f.id === "all" || f.id === filter || counts[f.id] > 0);
  const emptyWords = QUEUE_FILTERS.find(f => f.id === filter)?.empty ?? "";
  const titleBox = useRef<HTMLInputElement>(null);
  // Words written for the next one while this one was being saved are not cleared with it.
  const typedNow = useRef({ title, instructions });
  typedNow.current = { title, instructions };
  async function queue() {
    if (!await act("task.queue", {title,instructions})) return;
    if (typedNow.current.title === title) setTitle(""); if (typedNow.current.instructions === instructions) setInstructions(""); titleBox.current?.focus();
  }
  /** The button goes with what it did, and with a filter on the whole row: the keyboard goes on to the row that took its place. */
  const goOn = (at: number) => focusSoon(() => { const rows = list.current?.querySelectorAll<HTMLElement>("article:not([inert])") ?? []; return (rows[Math.min(at, rows.length - 1)] ?? list.current)?.querySelector<HTMLElement>("button, input"); });
  const setStatus = async (task: Row, status: "completed" | "cancelled" | "inbox", note: string) => {
    const at = shown.indexOf(task);
    if (await act("task.update", {id:task.id, status}, `${note} “${String(task.title)}”`)) goOn(at);
  };
  const [editing, setEditing] = useState("");
  /** Back to the row that was edited, where its menu is. */
  const endEdit = (id: string) => { setEditing(""); focusSoon(() => [...list.current?.querySelectorAll<HTMLElement>("article:not([inert])") ?? []].find(r => r.dataset.row === id)?.querySelector<HTMLElement>(".ib")); };
  async function save(task: Row, words: { title?: string; instructions?: string }) {
    if (!Object.keys(words).length || await act("task.update", {id:task.id, ...words}, `Changed “${words.title ?? String(task.title)}”`)) endEdit(String(task.id));
  }
  /** Whether the Agent has it already: then the next step is saying it is done, not handing it over again. */
  const handed = (task: Row) => task.status === "running" || task.status === "needs_input";
  const taskItems = (task: Row): MoreItem[] => over(task)
    ? [{label:"Put back in the queue", onSelect:() => void setStatus(task, "inbox", "Reopened")}]
    : [
      {label:"Edit", onSelect:() => setEditing(String(task.id))},
      handed(task) ? {label:"Hand to Agent again", onSelect:() => void handoff(task)} : {label:"Mark complete", onSelect:() => void setStatus(task, "completed", "Completed")},
      {label:"Cancel task", danger:true, onSelect:() => void setStatus(task, "cancelled", "Cancelled")},
    ];
  async function handoff(task: Row) {
    try {
      const result = await mini.intents.send({intent:"ask.agent", data:{prompt:`${String(task.title)}\n\n${String(task.instructions ?? "")}`}});
      if (!result.ok) throw new Error(result.status === "error" ? result.error?.message ?? "Agent handoff failed" : "Agent handoff cancelled");
      const at = shown.indexOf(task);
      if (await act("task.update", {id:task.id, status:"running"})) goOn(at);
    } catch (error) { onError(explain(error)); }
  }
  return <section ref={list}><h2>Agent queue</h2><form class="top-form" onSubmit={e => {e.preventDefault(); void queue();}}>
    <label>Task<input ref={titleBox} required value={title} onInput={e => setTitle(e.currentTarget.value)}/></label>
    <label>Instructions<textarea value={instructions} onInput={e => setInstructions(e.currentTarget.value)}/></label>
    <button type="submit" class="primary">Queue task</button></form>
    {tasks.length > 0 && <div class="backlog-find aq-find"><label class="backlog-search"><span class="sr-only">Search tasks</span><Icon name="search" size={14}/><input ref={search} type="search" placeholder="Search tasks" value={query} onInput={e => setQuery(e.currentTarget.value)} onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); if (query) setQuery(""); else e.currentTarget.blur(); } }}/>
      {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: a drawn key hint, not a control; read out it became part of the field's name. */}
      <kbd class="kbd" aria-hidden="true" title="Press / to search">/</kbd></label><span class="backlog-count aq-count" aria-live="polite">{searching || filter !== "all" ? <>{`${shown.length} of ${tasks.length}`}<span class="sr-only"> tasks shown</span></> : `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`}</span></div>}
    {(chips.length > 2 || filter !== "all") && <ul class="aq-chips" aria-label="Show tasks">{chips.map(f => <li key={f.id}><button type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}<span class="aq-n">{counts[f.id]}</span></button></li>)}</ul>}
    {tasks.length === 0 && !dryMark?.ghost && <Empty icon="agent" title={<>No tasks yet{" "}</>} sub="Write one down here, then press Hand to Agent when you want the Agent to start on it." />}
    {tasks.length > 0 && shown.length === 0 && <p class="quiet aq-empty">{searching ? "No task title matches your search." : emptyWords}{" "}<button type="button" class="aq-all" onClick={() => { setFilter("all"); setQuery(""); search.current?.focus(); }}>Show all</button></p>}
    {dryMark?.ghost && <DryGhost ghost={dryMark.ghost}/>}{shown.map(task => <article key={task.id} data-row={String(task.id)} data-flip-key={String(task.id)} class={`cap-row${dryMark?.id === task.id ? " dry-mark" : ""}`}>{editing === task.id ? <TaskEdit task={task} onSave={words => void save(task, words)} onCancel={() => endEdit(String(task.id))}/> : <><div class="row-main"><strong>{String(task.title)}</strong><p>{TASK_WORDS[String(task.status)] ?? String(task.status)}{task.statusMessage ? ` · ${String(task.statusMessage)}` : ""}{timeAgo(task.updatedAt ?? task.createdAt) && <span class="aq-age" title={`Last changed ${new Date(String(task.updatedAt ?? task.createdAt)).toLocaleString()}`}>{` · ${timeAgo(task.updatedAt ?? task.createdAt)}`}</span>}</p></div><div class="row-acts">{over(task) ? null : handed(task)
      ? <button type="button" aria-label={`Mark complete: ${String(task.title)}`} onClick={() => void setStatus(task, "completed", "Completed")}>Mark complete</button>
      : <button type="button" aria-label={`Hand to Agent: ${String(task.title)}`} onClick={() => void handoff(task)}>Hand to Agent</button>}{" "}
      <MoreMenu label={`More for ${String(task.title)}`} items={taskItems(task)}/></div></>}</article>)}
  </section>;
}

/** One task as a small form in its own place in the list. Enter in the title saves and Escape leaves it as it was. */
function TaskEdit({ task, onSave, onCancel }: { task: Row; onSave: (words: { title?: string; instructions?: string }) => void; onCancel: () => void }) {
  // The list can be read again while this is open, so what was changed is told from the task as it was opened.
  const [was] = useState({ title: String(task.title ?? ""), instructions: String(task.instructions ?? "") });
  const [title, setTitle] = useState(was.title), [instructions, setInstructions] = useState(was.instructions), box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); box.current?.select(); }, []);
  return <form aria-label={`Edit ${was.title}`} onSubmit={e => { e.preventDefault(); onSave({ ...(title.trim() !== was.title ? { title: title.trim() } : {}), ...(instructions !== was.instructions ? { instructions } : {}) }); }}
    onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
    <label>Task<input ref={box} required value={title} onInput={e => setTitle(e.currentTarget.value)}/></label>
    <label>Instructions<textarea value={instructions} onInput={e => setInstructions(e.currentTarget.value)}/></label>
    <div class="form-acts"><button type="submit" class="primary">Save</button><button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}
