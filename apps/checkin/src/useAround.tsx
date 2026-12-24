// What the Board says around the shared check-ins on screen: which blockers wait for this person (WaitingCard.tsx) and where the
// task of a blocker stands (TaskStanding.tsx). One reading of the Board, asked for only when one of the two has something to say.
import type { ComponentChildren } from "preact";
import { useMemo } from "preact/hooks";
import { useBoardNow, type BoardNow } from "./boardNow";
import type { Context, Update } from "./core";
import type { Client } from "./service";
import { TaskStanding } from "./TaskStanding";
import type { Talk } from "./useTalk";
import { mayWait, waitingForYou, type Waiting } from "./waitingForYou";

export interface Around {
  board: BoardNow | null | undefined;
  waiting: Waiting[];
  /** Where the task of one blocker of this check-in stands, to draw beside its link. */
  stands(u: Update): (task: string, blocker: string) => ComponentChildren;
}

/** `me`: the signed-in person's id. `own`: their latest check-in. `seen`: the page is on screen. */
export function useAround({ on, ctx, client, feed, talk, me, own, seen }: { on: boolean; ctx: Context; client: Client; feed: Update[] | null; talk: Talk; me: string | null; own: string | undefined; seen: boolean }): Around {
  const list = on && talk.ready && feed ? feed : [];
  const made = list.flatMap(u => talk.thread(u.id).tasks.flatMap(t => (t.state === "made" ? [t.task] : [])));
  // Someone who may only look cannot answer, so nothing is asked of them.
  const mine = talk.canWrite ? me : null, may = useMemo(() => !!mine && mayWait(list, mine), [feed, on, talk.ready, mine]);
  const board = useBoardNow(list.length > 0 && (made.length > 0 || may), ctx, client, made);
  return {
    board, waiting: may && mine ? waitingForYou({ feed: list, me: mine, board, thread: talk.thread }) : [],
    stands: u => (task, blocker) => <TaskStanding board={board} task={task} blocker={blocker} me={me} yours={u.id === own} seen={seen} ctx={ctx} client={client} />,
  };
}
