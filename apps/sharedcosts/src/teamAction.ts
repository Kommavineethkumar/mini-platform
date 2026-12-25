// "Add the pizza to Flat 4", for a group a team shares, asked of the agent: the same actions the open app runs on it (shared.ts), with
// the team's rooms opened for this one request (teamRooms.ts). Everybody in the group sees it, so Mini asks the person first. A
// person's own group is changed by the worker's own actions, without a question.
import { mini, type MiniCollab } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import { refuse, whichGroup } from "./store";
import { TeamGroups } from "./teamRooms";
import worker, { type Actions } from "./worker";

type Shared = "sharedcosts.cost.add.v1" | "sharedcosts.cost.update.v1" | "sharedcosts.payment.add.v1";
/** What an agent asks for, and the app's own action that does it. */
export const TEAM_ACTIONS = {
  "sharedcosts.team.cost.add.v1": "sharedcosts.cost.add.v1",
  "sharedcosts.team.cost.update.v1": "sharedcosts.cost.update.v1",
  "sharedcosts.team.payment.add.v1": "sharedcosts.payment.add.v1",
} as const satisfies Record<string, Shared>;
export interface TeamSaved { message: string; place: string; entry: Actions[Shared]["output"]["entry"]; group: Actions[Shared]["output"]["group"] }

const REACH_MS = 10_000;
const NOT_REACHED = "Mini cannot reach your team just now. Nothing was changed. Try again when you are online.";
const within = <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(refuse(NOT_REACHED, "conflict")), REACH_MS); })]).finally(() => clearTimeout(timer));
};

/** The group the input means. An entry is named by its id, which starts with its group's. */
async function groupIn(ctx: WorkerCtx, input: { group?: unknown; id?: unknown }) {
  if (input.id === undefined) return whichGroup(ctx, input.group);
  if (typeof input.id !== "string" || !input.id.includes(".")) throw refuse("Give the entry's id, from sharedcosts.costs.list.v1.");
  return whichGroup(ctx, input.id.split(".")[0]);
}

export async function changeShared(action: keyof typeof TEAM_ACTIONS, input: unknown): Promise<TeamSaved> {
  const collab = (mini as { collab?: MiniCollab }).collab, asked = (typeof input === "object" && input ? input : {}) as { group?: unknown; id?: unknown };
  if (!collab) throw refuse("This Mini cannot share costs.");
  const rooms = new TeamGroups({ cap: mini.cap, invoke: (a, i) => mini.call(a, i), collab, onActive: (cb) => { cb(true); return () => {}; }, changed: () => {}, tell: () => {}, did: () => {} });
  const stop = rooms.start();
  try {
    if (rooms.personal) throw refuse(`There is no team in a personal workspace. For the person’s own group use ${TEAM_ACTIONS[action]}.`, "not_found");
    await within(rooms.listRead);
    // Without a connection the change would wait, and the person was told that it is there.
    if (rooms.offline) throw refuse(NOT_REACHED, "conflict");
    if (!rooms.canWrite) throw refuse(`The person can look at what ${rooms.place} shares, not change it.`, "conflict");
    const group = await groupIn(rooms.ctx(), asked);
    if (!rooms.copies.has(group.id)) throw refuse(`“${group.name}” is the person's own group, not a shared one. Use ${TEAM_ACTIONS[action]}.`);
    const run = worker[TEAM_ACTIONS[action]] as (input: unknown, ctx: WorkerCtx) => Promise<Actions[Shared]["output"]>;
    const { entry, group: now, message } = await within(rooms.run((ctx) => run({ ...asked, ...(asked.id === undefined ? { group: group.id } : {}) }, ctx)));
    return { message: `${message.replace(/\.?$/, ".")} Everyone in ${rooms.place} can see it.`, place: rooms.place, entry, group: now };
  } finally { stop(); }
}
