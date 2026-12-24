// "Hear my day" (Labs) asks the apps that know something of today, each through the read action it already offers to any app, and only
// where that action is here now. Mini checks every call as it checks all others: where it asks the person first, the question waits in
// Requests and the rundown says so. Nothing of Voice goes out: the inputs hold today's date and "me".
import { mini } from "@mini/sdk";
import { isPersonalWorkspaceId } from "@mini/types/workspace";
import { dayKey, type Answer, type DayAnswers, type DayApp } from "../core/myDay";

/** An app that takes longer than this does not hold up the others. */
export const DAY_WAIT_MS = 4000;

const ASKS: Record<DayApp, { action: string; input: (now: number) => Record<string, unknown> }> = {
  schedule: { action: "schedule.events.list.v1", input: (now) => ({ from: dayKey(now), to: dayKey(now), limit: 50 }) },
  // A personal board is all the person's own; on a team's only what is theirs.
  teamboard: { action: "teamboard.tasks.list.v1", input: () => ({ limit: 500, ...(isPersonalWorkspaceId(mini.context?.workspace) ? {} : { assignee: "me" }) }) },
  focus: { action: "focus.session.status.v1", input: () => ({}) },
  checkin: { action: "checkin.widget.latest.v1", input: () => ({}) },
};

async function one(app: DayApp, now: number): Promise<Answer> {
  const { action, input } = ASKS[app];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Answer>((ok) => { timer = setTimeout(() => ok({ quiet: true }), DAY_WAIT_MS); });
  // `invoke`, not `call`: it never sits waiting for a person to answer an approval.
  const asked = mini.invoke(action, input(now)).then((r): Answer => (r.status === "ok" ? { got: r.output } : r.status === "pending" ? { waits: true } : { no: true }), (): Answer => ({ quiet: true }));
  try { return await Promise.race([asked, late]); } finally { clearTimeout(timer); }
}

/** Ask them all. Throws when it cannot be told which apps are here, or when the person went to another workspace meanwhile. */
export async function askDay(now: number): Promise<DayAnswers> {
  const workspace = mini.context?.workspace;
  const here = new Set((await mini.actions.list()).map((a: { id?: string }) => a.id));
  const apps = (Object.keys(ASKS) as DayApp[]).filter((k) => here.has(ASKS[k].action));
  const said = await Promise.all(apps.map(async (k) => [k, await one(k, now)] as const));
  if (mini.context?.workspace !== workspace) throw new Error("moved");
  return Object.fromEntries(said);
}
