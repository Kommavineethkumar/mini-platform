// What a day plan is made from (dayPlan.ts), read from the Board and Capital by Schedule's worker. Both are only read. An app that is
// not here is not asked and nothing is said of it; one that did not answer is said, so that a plan never looks complete when it is not.
import { isTeamWorkspace } from "@mini/types/workspace";
import type { WorkerCtx } from "@mini/sdk/worker";
import type { PlanSources } from "./dayPlan";
import { dayKey } from "./model";
import { boardRows, capitalOverlays } from "./overlays";

const TODAY = "teamboard.today.list.v1", TASKS = "teamboard.tasks.list.v1", BACKLOG = "capital.backlog.list.v1", HOURS = "capital.hour.list.v1";
/** The most rows of one list that are looked at. */
const ROWS = 500;

const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const rows = (x: unknown, key: string): Record<string, unknown>[] | null => { const list = rec(x)[key]; return Array.isArray(list) ? list.slice(0, ROWS).map(rec) : null; };
const text = (x: unknown): string => (typeof x === "string" ? x : "");
const minutesOr = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 60);

/** The tasks picked for today on the Board, without the ones that are done. */
export function pickedIn(answer: unknown, today: string): PlanSources["picked"] {
  const list = rec(answer).day === today ? rows(answer, "tasks") : null;
  return list && list.flatMap((t) => (t.done !== true && text(t.id) && text(t.title) ? [{ id: text(t.id), title: text(t.title), minutes: minutesOr(t.minutes) }] : []));
}
/** The person's own tasks: a bot's on their own board is not theirs to find time for. */
export function boardIn(answer: unknown): PlanSources["board"] {
  const list = boardRows(answer);
  return list && { rows: list.filter((t) => !/^(?:bot|agent):/.test(t.assignee)), waiting: new Set((rows(answer, "tasks") ?? []).flatMap((t) => (t.blocked === true ? [text(t.id)] : []))) };
}
export function backlogIn(answer: unknown): PlanSources["backlog"] {
  // The newest first, as its Backlog page has them.
  const list = rows(answer, "backlog")?.sort((a, b) => text(b.createdAt).localeCompare(text(a.createdAt)));
  return list ? list.flatMap((t) => (t.status === "open" && text(t.id) && text(t.title) ? [{ id: text(t.id), title: text(t.title), minutes: minutesOr(t.minutes) }] : [])) : null;
}

export async function readPlanSources(ctx: Pick<WorkerCtx, "cap" | "invoke" | "context">, input: unknown): Promise<PlanSources> {
  const none: PlanSources = { picked: null, board: null, backlog: null, planned: [], trouble: [] };
  let here: ReadonlySet<string>;
  try {
    const listing = await ctx.cap<unknown>("actions.invoke", "list", {}), list = Array.isArray(listing) ? listing : rec(listing).actions;
    here = new Set((Array.isArray(list) ? list : []).flatMap((a) => (text(rec(a).id) ? [text(rec(a).id)] : [])));
  } catch { return { ...none, trouble: ["Schedule could not look in the Board and Capital, so only the schedule itself was read."] }; }
  const today = dayKey(Date.now()), date = text(rec(input).date) || today;
  const ask = async <T>(action: string, what: object, read: (answer: unknown) => T | null): Promise<T | null | "missing"> => {
    if (!here.has(action)) return "missing";
    try { return read(await ctx.invoke(action, what)); } catch { return null; }
  };
  const [picked, board, backlog, hours] = await Promise.all([
    ask(TODAY, {}, (a) => pickedIn(a, today) ?? []),
    ask(TASKS, { ...(isTeamWorkspace(ctx.context) ? { assignee: "me" } : {}), limit: ROWS }, boardIn),
    ask(BACKLOG, {}, backlogIn),
    ask(HOURS, { date }, capitalOverlays),
  ]);
  const got = <T>(x: T | null | "missing"): T | null => (x === "missing" ? null : x);
  return {
    picked: got(picked), board: got(board), backlog: got(backlog), planned: (got(hours) ?? []).filter((i) => i.detail === "Planned hour"),
    trouble: [
      board === null ? "The Board did not answer, so its tasks are not in this plan." : "",
      backlog === null || hours === null ? "Capital did not answer, so its hours and backlog were not looked at." : "",
    ].filter(Boolean),
  };
}
