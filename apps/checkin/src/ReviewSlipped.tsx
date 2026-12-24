// Step 2 of the weekly review: what slipped. Each task gets a day, a later week or no date, in one or two presses, and every change
// says what happened and can be taken back.
import { useRef, useState } from "preact/hooks";
import { Button, LinkButton, MenuItem, Popover } from "@mini/kit";
import { plusDays } from "./days";
import { useFocusNext } from "./keepFocus";
import { dayLoad, dayName, type DayAhead, type Slip } from "./review";
import { Card, openTask, Settled } from "./reviewParts";
import type { BoardMoves, Move } from "./useBoardMoves";

/** `where`: whose board the dates are on, when others see them. `days`: every day still to come of the coming week, with what is on it. */
export function ReviewSlipped({ slips, moves, canMove, days, schedule, ahead, monday, where, onProblem }: {
  slips: readonly Slip[]; moves: BoardMoves; canMove: boolean; days: readonly DayAhead[]; schedule: boolean; ahead: string; monday: string; where: string; onProblem(text: string): void;
}) {
  const [menu, setMenu] = useState<{ slip: Slip; x: number; y: number } | null>(null), root = useRef<HTMLDivElement>(null);
  const { focusOn } = useFocusNext(root);
  const later = plusDays(ahead, 7), decided = (s: Slip) => { const m = moves.moves.get(s.task.id); return !!m && m.is !== "failed"; };
  const left = slips.filter(s => !decided(s)), done = slips.filter(s => moves.moves.get(s.task.id)?.is === "done");
  const to = (s: Slip, day: string): Move => ({ task: s.task, to: { due: day }, said: `Moved to ${dayName(day)}` });
  const letGo = (s: Slip): Move => (s.task.due ? { task: s.task, to: { due: null }, said: "No date now, and still on the board" } : { task: s.task, to: null, said: "Left on the board without a date" });
  /** Focus goes on to the next task that waits, else to the way on. */
  const decide = (s: Slip, m: Move) => {
    const next = left[left.indexOf(s) + 1] ?? left.find(x => x !== s);
    focusOn(next ? `[data-row="${CSS.escape(next.task.id)}"] button` : `[data-row="${CSS.escape(s.task.id)}"] button`, true);
    moves.move([m]);
  };
  return <div ref={root} class="rev-stack">
    <Card title={slips.length === 1 ? "1 task" : `${slips.length} tasks`} side={!canMove ? undefined
      : left.length > 1 ? <Button size="sm" title={dayName(monday)} onClick={() => { focusOn(".rev-all button", true); moves.move(left.map(s => to(s, monday))); }}>{left.length === slips.length ? "Next Monday for all" : "Next Monday for the rest"}</Button>
        : done.length > 1 && !left.length ? <span class="rev-all"><Button size="sm" disabled={moves.busy} onClick={() => { focusOn(".rev-card-head button", true); moves.undo(done.map(s => s.task.id)); }}>Undo all</Button></span> : undefined}>
      <ul class="rev-rows">{slips.map(s => {
        const m = moves.moves.get(s.task.id), { title } = s.task;
        return <li key={s.task.id} data-row={s.task.id} class="rev-row rev-slip" data-settled={m?.is === "done" ? "" : undefined}>
          <span class="rev-text"><span dir="auto">{title}</span><span class="rev-note">{s.why}</span></span>
          {m && m.is !== "failed" ? m.is === "done" ? <Settled said={m.said} name={title} onUndo={() => { focusOn(`[data-row="${CSS.escape(s.task.id)}"] button`); moves.undo([s.task.id]); }} />
            : <span class="rev-note">{m.is === "undoing" ? "Taking it back…" : m.is === "waiting" ? "Waiting its turn…" : "Changing the date…"}</span>
            : canMove ? <span class="rev-acts">
              <Button size="sm" haspopup="menu" expanded={menu?.slip === s} label={`This coming week: ${title}`} onClick={e => {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setMenu(menu ? null : { slip: s, x: r.left, y: r.bottom + 4 });
              }}>This coming week</Button>
              <Button size="sm" kind="ghost" label={`Later: ${title}`} title={dayName(later)} onClick={() => decide(s, to(s, later))}>Later</Button>
              <Button size="sm" kind="ghost" label={`Let it go: ${title}`} onClick={() => decide(s, letGo(s))}>Let it go</Button>
            </span> : <LinkButton label={`Open ${title}`} onClick={() => openTask(s.task.id, onProblem)}>Open task</LinkButton>}
          {m?.problem && <span class="rev-problem" role="alert">{m.is === "failed" ? `Not changed. ${m.problem}` : m.problem}</span>}
        </li>;
      })}</ul>
    </Card>
    {(left.length > 0 || !canMove) && <p class="rev-note">{canMove ? `Later is ${dayName(later)}. Let it go takes the date away, and the task stays.${where ? ` Dates change on ${where}, where everyone can see them.` : ""}` : "Dates cannot be changed from here. Open a task to change its own."}</p>}
    {menu && <Popover x={menu.x} y={menu.y} width={260} label={`A day for ${menu.slip.task.title}`} onClose={() => setMenu(null)}>
      {days.map(d => <MenuItem key={d.day} sub={dayLoad(d, schedule)} onClick={() => { const { slip } = menu; setMenu(null); setTimeout(() => decide(slip, to(slip, d.day))); }}>{dayName(d.day)}</MenuItem>)}
    </Popover>}
    <p class="sr-only" aria-live="polite">{moves.heard}</p>
  </div>;
}
