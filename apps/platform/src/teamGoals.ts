// What the team is working toward (docs/design/project-starters.md, "Goals"), for an agent: how far each goal is, by the work it is
// linked to, and adding one for the person after asking them. That a goal is reached is a person's word, so no agent says it.
import type { WorkerCtx } from "@mini/sdk/worker";
import { GOALS_MAX, GOAL_TITLE, LINKS_MAX, cleanGoal, farOf, goalDay, goalId, goalLine, goalValue, goalsOf, oldGoals, workOf, type Goal, type Piece, type Work } from "@mini/types/teamGoals";
import { bounded, coded } from "./core";
import { BOARD, TEAM_WORDS, linkTo, placeOf, portal, readRoom, refusedFor, roomPath, type Place, type Untrusted } from "./team";
import { agentName, flat, newId, type OpsAnswer } from "./teamWrite";

export interface GoalWork { title: string; milestone?: true; due?: string; late?: true; link?: string }
export interface GoalNow { goal: string; title: string; due?: string; late?: true; /** Pieces of work that are finished, of all. */ done: number; total: number; left: GoalWork[]; more?: number; via?: string }
export interface TeamGoals { goals: GoalNow[]; reached: { goal: string; title: string; on: string }[]; untrusted: Untrusted }

/** The person's own day: a goal is late when that day is over for them. */
const today = (): string => { const d = new Date(), two = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const dated = (day: string | null | undefined): { due?: string; late?: true } => (day ? { due: day, ...(day < today() ? { late: true as const } : {}) } : {});

/** The board and the milestones. Without both a goal would say that nothing is done, so one that does not answer fails the read. */
async function workHere(ctx: WorkerCtx, at: Place): Promise<Work> {
  const path = `${at.kind}s/${encodeURIComponent(at.id)}`, [board, marks] = await Promise.all([portal(ctx, "GET", `${path}/board`), portal(ctx, "GET", `${path}/milestones`)]);
  return workOf(board, marks);
}
const pieceOf = (at: Place, p: Piece): GoalWork => ({ title: p.title, ...(p.kind === "milestone" ? { milestone: true as const } : linkTo(at, { app: BOARD, key: `task:${p.id}` })), ...dated(p.due) });

export async function teamGoals(ctx: WorkerCtx, input: { limit?: unknown }): Promise<TeamGoals> {
  const limit = bounded(input.limit, 10, 1, 50), at = await placeOf(ctx), { open, reached } = goalsOf((await readRoom(ctx, at, "goals")).entries, Date.now());
  const work = open.length ? await workHere(ctx, at) : workOf(null, null);
  const row = (g: Goal): GoalNow => {
    const far = farOf(g, work), left = far.pieces.filter((p) => !p.done);
    return { goal: g.id, title: g.title, ...dated(g.day), done: far.done, total: far.total, left: left.slice(0, limit).map((p) => pieceOf(at, p)), ...(left.length > limit ? { more: left.length - limit } : {}), ...(g.via ? { via: g.via } : {}) };
  };
  return { goals: open.map(row), reached: reached.map((g) => ({ goal: g.id, title: g.title, on: new Date(g.reached ?? 0).toISOString() })), untrusted: TEAM_WORDS };
}

/** The tasks and milestones the person was shown by name. A name that is not there, or that two have, is not guessed. */
function workNamed(names: unknown, work: Work): { tasks: string[]; milestones: string[] } {
  const out = { tasks: [] as string[], milestones: [] as string[] };
  for (const n of Array.isArray(names) ? names : []) {
    const name = flat(String(n)), same = (x: { title: string }) => flat(x.title).toLowerCase() === name.toLowerCase();
    const tasks = [...work.tasks.values()].filter(same), marks = [...work.milestones.values()].filter(same);
    if (tasks.length + marks.length > 1) throw coded("conflict", `More than one piece of work here is called “${name}”. The person can link the right one in Mini, under Goals.`);
    if (tasks[0]) out.tasks.push(tasks[0].id); else if (marks[0]) out.milestones.push(marks[0].id); else throw coded("not_found", `No task or milestone here is called “${name}”. Give its title as it stands on the board.`);
  }
  return out;
}

/** Whether the first of these changes was kept. */
async function write(ctx: WorkerCtx, at: Place, ops: object[]): Promise<boolean> {
  let r: OpsAnswer | null;
  try { r = await portal<OpsAnswer>(ctx, "POST", `${roomPath(at, "goals")}/ops`, { session: `platform-${newId()}`, ops }); } catch (e) {
    throw refusedFor(e, "read_only") || (e as { status?: number }).status === 403 ? coded("forbidden", `${at.me.name} may look at the goals here but not change them.`) : e;
  }
  return !!r?.applied?.some((a) => a.i === 0);
}

export async function addGoal(ctx: WorkerCtx, input: { title?: unknown; due?: unknown; work?: unknown }): Promise<{ added: true; goal: string; done: number; total: number }> {
  const title = goalLine(input.title, GOAL_TITLE), due = goalDay(input.due);
  // What is kept is what the card showed, whole.
  if (!title || title !== String(input.title).trim()) throw coded("invalid_input", `title must be one line of 1 to ${GOAL_TITLE} characters.`);
  if (input.due !== undefined && !due) throw coded("invalid_input", "due must be a day, like 2027-01-15.");
  const at = await placeOf(ctx), [room, work] = await Promise.all([readRoom(ctx, at, "goals"), workHere(ctx, at)]), { open } = goalsOf(room.entries, Date.now());
  if (open.some((g) => flat(g.title).toLowerCase() === flat(title).toLowerCase())) throw coded("conflict", `“${title}” is a goal here already.`);
  if (open.length >= GOALS_MAX) throw coded("conflict", `${GOALS_MAX} goals are the most at one time. The person can say in Mini that one is reached, or take one out.`);
  const words = cleanGoal({ title, day: due, ...workNamed(input.work, work) }), id = newId(), via = agentName(ctx.actor);
  const old = oldGoals(room.entries, Date.now()).map((g) => ({ op: "del" as const, id: goalId(g.id), ifSeq: g.seq }));
  const add = { op: "set" as const, id: goalId(id), value: goalValue({ ...words, ...(via ? { via } : {}), pos: Math.max(0, ...open.map((g) => g.pos)) + 1 }), ifSeq: 0 };
  if (!(await write(ctx, at, [add, ...old]))) throw coded("conflict", "The goal was not kept, because somebody changed the goals at the same time. Try again.");
  const far = farOf(words, work);
  return { added: true, goal: id, done: far.done, total: far.total };
}

/** Links more of the work here to a goal. It only adds: what somebody linked stays, and so do the goal's own words. */
export async function linkGoal(ctx: WorkerCtx, input: { goal?: unknown; title?: unknown; work?: unknown }): Promise<{ linked: number; goal: string; done: number; total: number }> {
  const at = await placeOf(ctx), [room, work] = await Promise.all([readRoom(ctx, at, "goals"), workHere(ctx, at)]), g = goalsOf(room.entries, Date.now()).open.find((x) => x.id === input.goal);
  if (!g) throw coded("not_found", "That goal is not here, or it is reached. platform.team.goals.v1 lists the goals.");
  // The title is what the person said yes to, so it has to be this goal's.
  if (flat(g.title) !== flat(String(input.title))) throw coded("conflict", `That goal is called “${g.title}” now. Read the goals again before you link work to it.`);
  const named = workNamed(input.work, work), words = cleanGoal({ ...g, tasks: [...g.tasks, ...named.tasks], milestones: [...g.milestones, ...named.milestones] });
  const linked = words.tasks.length - g.tasks.length + words.milestones.length - g.milestones.length;
  if (!linked) throw coded("conflict", g.tasks.length >= LINKS_MAX || g.milestones.length >= LINKS_MAX ? `${LINKS_MAX} pieces of work are the most for one goal.` : "That work is linked to this goal already.");
  const change = { op: "set" as const, id: goalId(g.id), value: goalValue({ ...words, ...(g.via ? { via: g.via } : {}), pos: g.pos }), ifSeq: g.seq };
  if (!(await write(ctx, at, [change]))) throw coded("conflict", "Nothing was linked, because somebody changed this goal at the same time. Read the goals and try again.");
  const far = farOf(words, work);
  return { linked, goal: g.id, done: far.done, total: far.total };
}
