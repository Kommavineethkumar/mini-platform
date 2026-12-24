// "Up next into tasks" (Labs, this app's `labsNextToTasks` setting, off by default). After a check-in is posted, its Up next
// lines that match no open task can be put on the board. Pure: NextToTasks.tsx asks and draws.
//
// A line never becomes two tasks. Each has a retry key, under which Mini runs one call only and says so when asked again; and
// when an answer is lost, the board is read for the task before anything more is sent.
import { parseCheckin, withoutNote } from "./checkinBody";
import type { Task, Update } from "./core";
import { isCalled, stateOf, taskFor, type BoardTasks } from "./boardTasks";

export const CREATE_ACTION = "teamboard.task.create.v1";
const TITLE_MAX = 200;

export interface NextLine {
  id: string; title: string; notes?: string;
  /** Which attempt is next: it rises only after one that is known to have made nothing. */
  attempt: number;
}

const openTasks = (board: BoardTasks): Task[] => board.tasks.filter(t => stateOf(t, board) !== "done");

/** The open task that is this line by name, whoever added it. */
export const onBoard = (line: Pick<NextLine, "title">, board: BoardTasks): string | null => openTasks(board).find(t => isCalled(t, line.title))?.id ?? null;

/** The posted Up next lines that match no open task, as the tasks they would become. */
export function linesToAdd(posted: Update, board: BoardTasks): NextLine[] {
  const open = openTasks(board);
  return (parseCheckin(posted.body)?.next ?? []).flatMap((e, i): NextLine[] => {
    if (taskFor(e.lines[0] ?? e.text, open)) return [];
    const whole = withoutNote(e.text), long = [...whole].length > TITLE_MAX;
    const title = long ? `${[...whole].slice(0, TITLE_MAX - 1).join("").trimEnd()}…` : whole, notes = [...(long ? [whole] : []), ...e.more].join("\n");
    return [{ id: `${posted.id}:${i}`, title, ...(notes ? { notes } : {}), attempt: 0 }];
  });
}

export const createInput = (line: NextLine, due: string): Record<string, unknown> =>
  ({ title: line.title, ...(line.notes ? { notes: line.notes } : {}), ...(due ? { due } : {}), assignee: "me" });
/** The key Mini keeps a receipt under for one attempt at one line. */
export const createKey = (line: Pick<NextLine, "id">, attempt: number): string => `checkin.next:${line.id}:${attempt}`;

type Answer =
  | { is: "made"; task?: string }
  /** The earlier attempt under this key failed: nothing was made, so the next key may be tried. */
  | { is: "again" }
  /** A rule of the person's asks first: wait for the answer to this request. */
  | { is: "ask"; request: string }
  /** Mini cannot say whether it was made. `over`: that attempt has ended, so what the board says now is final. */
  | { is: "unsure"; over?: true }
  | { is: "refused"; why: string };

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
/** Failures after which the task may still be there: the answer was lost on the way back. */
const LOST = new Set(["timeout", "upstream_error", "network_error"]);

function readFailure(e: unknown): Answer {
  const { code, message } = rec(e) as { code?: unknown; message?: unknown }, said = message ?? (e instanceof Error ? e.message : undefined);
  // A failure without a code came from the way there or back, not from the Board.
  if (code === undefined || LOST.has(String(code))) return { is: "unsure" };
  return { is: "refused", why: typeof said === "string" && said ? said : "The Board did not say why." };
}

/** What Mini's answer to one attempt means (`actions.invoke/invoke`, CONTRACT § 4 "Retry key"). */
export function readAnswer(answer: unknown): Answer {
  const o = rec(answer);
  if (o.status === "ok") { const id = rec(rec(o.output).task).id; return { is: "made", ...(typeof id === "string" && id ? { task: id } : {}) }; }
  if (o.status === "pending" && typeof o.request === "string") return { is: "ask", request: o.request };
  const detail = rec(rec(o.error).detail);
  if (detail.reason === "already_ran") return detail.outcome === "ok" ? { is: "made" } : LOST.has(String(detail.errorCode)) ? { is: "unsure", over: true } : { is: "again" };
  if (["in_progress", "outcome_unknown", "idempotency_key_reused"].includes(String(detail.reason))) return { is: "unsure" };
  return readFailure(o.error);
}

export interface AddWays {
  send(input: Record<string, unknown>, key: string): Promise<unknown>;
  /** The board as it is now; it throws when it cannot be read. */
  read(): Promise<BoardTasks>;
  /** The person's answer to a request a rule of theirs raised. */
  answered(request: string): Promise<"allowed" | "denied" | "none">;
  /** Whether the same project is still in front. */
  still(): boolean;
}
export type Outcome =
  | { is: "added"; task?: string }
  | { is: "unsure" }
  | { is: "refused"; why: string; attempt: number }
  | { is: "stopped" };

/** Puts one line on the board, unless it is there: someone may have added it, or an earlier press did (`asked`) and the answer was lost. */
export async function addLine(line: NextLine, due: string, asked: boolean, ways: AddWays): Promise<Outcome> {
  const find = async () => { try { return onBoard(line, await ways.read()); } catch { return undefined; } };
  const before = await find();
  if (before) return { is: "added", task: before };
  if (before === undefined) return asked ? { is: "unsure" } : { is: "refused", why: "The board could not be read. Try again in a moment.", attempt: line.attempt };
  for (let attempt = line.attempt; attempt < line.attempt + 20;) {
    if (!ways.still()) return { is: "stopped" };
    const got = await ways.send(createInput(line, due), createKey(line, attempt)).then(readAnswer, readFailure);
    if (got.is === "again") { attempt++; continue; }
    if (got.is === "refused") return { ...got, attempt: attempt + 1 };
    if (got.is === "ask") {
      const said = await ways.answered(got.request);
      if (said === "allowed") continue;
      return { is: "refused", why: said === "denied" ? "You did not allow it." : "It was not answered in time.", attempt };
    }
    if (got.is === "made" && got.task) return { is: "added", task: got.task };
    const there = await find();
    if (there) return { is: "added", task: there };
    if (got.is === "made") return { is: "added" };
    return got.over && there === null ? { is: "refused", why: "It did not reach the board.", attempt: attempt + 1 } : { is: "unsure" };
  }
  return { is: "unsure" };
}
