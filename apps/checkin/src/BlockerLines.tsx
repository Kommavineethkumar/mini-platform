// The blockers of the person's own latest check-in, each with "Make a task" and, once it is one, "Open task". See useLineTasks.ts.
// "Bring up in a meeting…" puts one on the list of one of the person's next meetings (the kit's bringUp.tsx).
// Until the Board is known to be here and has been read, or Schedule and Notes are, and whenever none is, the blockers show as they always did (`plain`).
import { useId, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { mini } from "@mini/sdk";
import { LinkButton, useBringUp } from "@mini/kit";
import { bareLine } from "./checkinBody";
import { personal, type Context } from "./core";
import type { Client } from "./service";
import { blockerRows, boardWords, lineKey, taskInput } from "./blockerTasks";
import { useLineTasks, type LineTasks } from "./useLineTasks";

/** `glance`: only this many lines show, without bullets. */
export function BlockerLines({ body, ctx, client, fresh, glance, plain }: { body: string; ctx: Context; client: Client; fresh: unknown; glance?: number; plain: ComponentChildren }) {
  const id = useId(), lines = useLineTasks({ ctx, client, fresh }), { board, doing } = lines, bringUp = useBringUp(mini);
  if (!board && !bringUp.can) return <>{plain}</>;
  const rows = blockerRows(body, glance).map(r => ({ ...r, task: board && r.entry && lines.taskOf(r.entry) }));
  return <div class="blocker-lines">
    {rows.map((r, i) => {
      const { entry, task } = r, busy = entry && doing[lineKey(entry.text)];
      return <div key={i} class="blocker-line">
        <p id={`${id}-${i}`}>{(glance === undefined ? r.lines : [bareLine(r.lines[0] ?? ""), ...r.lines.slice(1)]).join("\n")}</p>
        {entry && <span class="blocker-does">
          {bringUp.can && <LinkButton tone="muted" haspopup="menu" describedBy={`${id}-${i}`} onClick={e => {
            const at = e.currentTarget instanceof Element ? e.currentTarget.getBoundingClientRect() : null;
            bringUp.ask({ text: taskInput(entry).title, from: { app: "dev.mini.checkin", label: "Check-ins" } }, { x: at?.left ?? 0, y: (at?.bottom ?? 0) + 4 });
          }}>Bring up in a meeting…</LinkButton>}
          {board && (task || board.mayAdd) && <LinkButton describedBy={`${id}-${i}`} busy={!!busy} onClick={() => { if (task) lines.open(task); else void lines.make([entry]); }}>
            {busy === "asking" ? "Waiting for your OK…" : busy === "making" ? "Making the task…" : busy === "removing" ? "Taking it back…" : task ? "Open task" : "Make a task"}</LinkButton>}
        </span>}
      </div>;
    })}
    {bringUp.menu}
    {board?.mayAdd && rows.some(r => r.entry && !r.task) && <p class="muted lab-small">{boardWords({ personal: personal(ctx), project: !!ctx.project, name: board.name })}</p>}
    {board && <LineTasksSaid lines={lines} />}
  </div>;
}

/** What the last press did, with its undo, and what went wrong. */
export function LineTasksSaid({ lines }: { lines: LineTasks }) {
  const words = useRef<HTMLParagraphElement>(null);
  return <><p class="muted lab-small blocker-said" ref={words} tabIndex={-1}><span role="status">{lines.said}</span>
      {lines.undo > 0 && <LinkButton onClick={() => { words.current?.focus(); void lines.takeBack(); }}>Undo</LinkButton>}</p>
    {lines.problems.length > 0 && <div role="alert" class="blocker-problem lab-small">{lines.problems.map(p => <p key={p.text}>{p.text}</p>)}</div>}</>;
}
