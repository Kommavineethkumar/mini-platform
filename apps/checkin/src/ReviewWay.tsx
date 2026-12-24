// Step 3 of the weekly review: what is in the way. The person's own open blockers and their blocked tasks: a blocker can become a
// task (useLineTasks.ts, the one way this app makes them), and either can be marked solved.
import { useRef, useState } from "preact/hooks";
import { Button, LinkButton } from "@mini/kit";
import { LineTasksSaid } from "./BlockerLines";
import { boardWords, lineKey } from "./blockerTasks";
import { personal, type Context } from "./core";
import { useFocusNext } from "./keepFocus";
import type { Obstacle } from "./review";
import { Card, openTask, Settled } from "./reviewParts";
import type { Client } from "./service";
import type { BoardMoves } from "./useBoardMoves";
import { useLineTasks } from "./useLineTasks";

/** `solve`: marks it solved, or takes that back; answers with words when it could not. `shared`: who else sees that, "Launch". */
export function ReviewWay({ list, solved, solve, moves, ctx, client, fresh, shared, onProblem }: {
  list: readonly Obstacle[]; solved(o: Obstacle): boolean; solve(o: Obstacle, on: boolean): Promise<string | null>; moves: BoardMoves; ctx: Context; client: Client; fresh: unknown; shared: string; onProblem(text: string): void;
}) {
  const lines = useLineTasks({ ctx, client, fresh }), root = useRef<HTMLDivElement>(null), { focusOn } = useFocusNext(root);
  const [problem, setProblem] = useState<Record<string, string>>({});
  const press = async (o: Obstacle, on: boolean) => {
    focusOn(`[data-row="${CSS.escape(o.key)}"] ${on ? ".rev-settled button" : ".rev-solve"}`);
    setProblem(({ [o.key]: _, ...rest }) => rest);
    const failed = await solve(o, on);
    if (failed) setProblem(all => ({ ...all, [o.key]: failed }));
  };
  const makes = list.some(o => o.entry && !o.task && !solved(o) && !lines.taskOf(o.entry));
  return <div ref={root} class="rev-stack">
    <Card title={list.length === 1 ? "1 thing" : `${list.length} things`}>
      <ul class="rev-rows">{list.map(o => {
        const task = o.task?.id ?? (o.entry && lines.taskOf(o.entry)), doing = o.entry && lines.doing[lineKey(o.entry.text)], move = o.task && !o.entry ? moves.moves.get(o.task.id) : undefined;
        const working = move && ["waiting", "working", "undoing"].includes(move.is), wrong = problem[o.key] ?? (move?.is === "failed" ? `Not changed. ${move.problem ?? ""}` : move?.problem);
        return <li key={o.key} data-row={o.key} class="rev-row rev-slip" data-settled={solved(o) ? "" : undefined}>
          <span class="rev-text"><span dir="auto">{o.text}</span><span class="rev-note">{o.why}</span></span>
          {working ? <span class="rev-note">Changing it on the board…</span> : solved(o) ? <Settled said="Solved" name={o.text} onUndo={() => void press(o, false)} /> : <span class="rev-acts">
            {task ? <LinkButton tone="muted" label={`Open the task: ${o.text}`} onClick={() => openTask(task, onProblem)}>Open task</LinkButton>
              : o.entry && lines.board && <Button size="sm" busy={!!doing} label={`Make a task: ${o.text}`} onClick={() => { if (o.entry && !doing) void lines.make([o.entry], () => ({ assignee: "me" })); }}>{doing === "asking" ? "Waiting for your OK…" : doing ? "Making the task…" : "Make a task"}</Button>}
            {(o.entry || o.label) && <Button size="sm" class="rev-solve" label={`Mark solved: ${o.text}`} onClick={() => void press(o, true)}>Mark solved</Button>}
          </span>}
          {wrong && <span class="rev-problem" role="alert">{wrong}</span>}
        </li>;
      })}</ul>
      <LineTasksSaid lines={lines} />
    </Card>
    {(shared || (makes && lines.board)) && <p class="rev-note">{[shared && `Everyone in ${shared} sees when something is solved.`, makes && lines.board && boardWords({ personal: personal(ctx), project: !!ctx.project, name: lines.board.name })].filter(Boolean).join(" ")}</p>}
    <p class="sr-only" aria-live="polite">{moves.heard}</p>
  </div>;
}
