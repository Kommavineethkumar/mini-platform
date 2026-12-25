// "Up next into tasks" (Labs): the quiet line under the form after a check-in is posted, and its short list. A line becomes a task
// the way a blocker does (useLineTasks.ts); this adds which ones, a due date, and that they are the person's own.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, DateField, IconButton } from "@mini/kit";
import { boardWords, lineKey } from "./blockerTasks";
import type { Entry } from "./checkinBody";
import { personal, type Context, type Update } from "./core";
import { linesToAdd } from "./linesToTasks";
import type { Client } from "./service";
import { LineTasksSaid } from "./BlockerLines";
import { useLineTasks } from "./useLineTasks";

/** `onShown`: the offer is on screen and says that the check-in was posted, so nothing else needs to. */
export function NextToTasks({ posted, ctx, client, fresh, onShown, onClose }: { posted: Update; ctx: Context; client: Client; fresh: unknown; onShown(): void; onClose(): void }) {
  const lines = useLineTasks({ ctx, client, fresh, unfinished: true }), { board } = lines;
  // Settled once, when the board was first read: what is added here stays listed, to open.
  const [offered, setOffered] = useState<Entry[]>([]), settled = useRef(false);
  const [left, setLeft] = useState<Record<string, true>>({}), [due, setDue] = useState<Record<string, string>>({}), [open, setOpen] = useState(false);
  const card = useRef<HTMLElement>(null), focusOn = useRef<string>();
  useEffect(() => {
    if (!board || settled.current) return;
    settled.current = true;
    const all = !board.mayAdd ? [] : linesToAdd(posted.body, board).filter(e => !lines.taskOf(e));
    setOffered(all);
    if (all.length) onShown();
  }, [board]);
  const busy = Object.keys(lines.doing).length > 0;
  // When what was pressed is gone, or is off now, focus goes to what took its place.
  useLayoutEffect(() => {
    if (!focusOn.current || busy) return;
    const target = card.current?.querySelector<HTMLElement>(focusOn.current), now = document.activeElement;
    focusOn.current = undefined;
    if (!now || now === document.body || now.matches(":disabled")) target?.focus();
  });
  const n = offered.length;
  if (!n || !board) return null;

  const rows = offered.map(entry => ({ entry, line: lineKey(entry.text), task: lines.taskOf(entry) }));
  const waiting = rows.filter(r => !r.task), added = rows.filter(r => r.task), chosen = waiting.filter(r => !left[r.line]);
  // The date stays as it was sent while Mini cannot say whether the task was made.
  const unsure = new Set(lines.problems.flatMap(p => (p.unsure && p.line ? [p.line] : [])));
  const add = () => {
    focusOn.current = ".next-added button";
    void lines.make(chosen.map(r => r.entry), entry => { const day = due[lineKey(entry.text)]; return { ...(day ? { due: day } : {}), assignee: "me" }; });
  };
  if (!open) return <section class="next-offer" ref={card} aria-label="Up next into tasks">
    <span class="muted" role="status">{`Check-in posted. ${n === 1 ? "1 line in your Up next is not on the board." : `${n} lines in your Up next are not on the board.`}`}</span>
    <Button size="sm" onClick={() => { focusOn.current = "input"; setOpen(true); }}>{n === 1 ? "Make it a task" : "Make them tasks"}</Button>
    <IconButton icon="x" label="Dismiss" onClick={onClose} />
  </section>;
  return <section class="lab-card next-card" ref={card} aria-labelledby="next-title">
    <div class="lab-head"><h2 id="next-title">Up next into tasks</h2><IconButton icon="x" label="Close" onClick={onClose} /></div>
    {waiting.length > 0 && <ul class="lab-list">{waiting.map(({ entry: { text }, line }) => <li key={line} class="next-row">
      <Checkbox checked={!left[line]} disabled={busy} label={text} onChange={picked => setLeft(({ [line]: _, ...rest }) => (picked ? rest : { ...rest, [line]: true }))} />
      <span class="next-due"><span class="muted lab-small" aria-hidden="true">Due</span>
        <DateField ariaLabel={`Due date for ${text} (optional)`} value={due[line] ?? ""} disabled={busy || !!left[line] || unsure.has(line)} width={150} min="1970-01-01" max="2200-12-31" onInput={day => setDue(all => ({ ...all, [line]: day }))} /></span>
    </li>)}</ul>}
    {waiting.length > 0 && <div class="actions"><Button size="sm" busy={busy} disabled={!chosen.length} onClick={add}>{busy ? "Making the tasks…" : chosen.length === 1 ? "Make 1 task" : chosen.length ? `Make ${chosen.length} tasks` : "Make tasks"}</Button>
      {!personal(ctx) && <span class="muted lab-small">{boardWords({ personal: false, project: !!ctx.project, name: board.name })} Each is assigned to you.</span>}</div>}
    {added.length > 0 && <div class="next-added"><h3 class="lab-sub">On the board</h3>
      <ul class="lab-list">{added.map(({ entry, line, task }) => <li key={line}><button type="button" class="standing-row said-row" onClick={() => { if (task) lines.open(task); }}><span>{entry.text}</span><span class="muted lab-small">Open task</span></button></li>)}</ul></div>}
    <LineTasksSaid lines={lines} />
  </section>;
}
