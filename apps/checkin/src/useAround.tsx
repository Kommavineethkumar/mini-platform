// What the Board says around the shared check-ins on screen: where the task of a blocker stands (TaskStanding.tsx). One reading
// of the Board, asked for only when a blocker has a task.
import type { ComponentChildren } from "preact";
import { useBoardNow } from "./boardNow";
import type { Context, Update } from "./core";
import type { Client } from "./service";
import { TaskStanding } from "./TaskStanding";
import type { Talk } from "./useTalk";

export interface Around {
  /** Where the task of one blocker of this check-in stands, to draw beside its link. */
  stands(u: Update): (task: string, blocker: string) => ComponentChildren;
}

/** `me`: the signed-in person's id. `own`: their latest check-in. `seen`: the page is on screen. */
export function useAround({ on, ctx, client, feed, talk, me, own, seen }: { on: boolean; ctx: Context; client: Client; feed: Update[] | null; talk: Talk; me: string | null; own: string | undefined; seen: boolean }): Around {
  const list = on && talk.ready && feed ? feed : [];
  const made = list.flatMap(u => talk.thread(u.id).tasks.flatMap(t => (t.state === "made" ? [t.task] : [])));
  const board = useBoardNow(made.length > 0, ctx, client, made);
  return {
    stands: u => (task, blocker) => <TaskStanding board={board} task={task} blocker={blocker} me={me} yours={u.id === own} seen={seen} ctx={ctx} client={client} />,
  };
}
