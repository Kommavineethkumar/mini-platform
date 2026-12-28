// "Move or copy to another workspace" (docs/design/move-work.md), Board's five steps (sdk/types/moveWork.ts says when each is asked).
// A personal board is read and written on this device. A project's is the portal's: it is asked as the person, so it decides what they
// may do in either place, and nothing of it is ever deleted. Every step can be asked twice: what one move brought carries its token.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type BackInput, changedSince, type GiveInput, isMoveToken, type LeaveInput, type MoveParcel, moverOnly, readTake, type StepOutput, type TakeInput, type TakeOutput, type UntakeInput, usedThere } from "@mini/types/moveWork";
import { boardOrNothing, partKey, readKept, withOdd } from "./boardParts";
import { type BoardBody, bodyOf, broughtBy, bundleFrom, bundleOf, type Bundle, byOf, columnsIn, type ExportPreview, freeName, joinInto, ownBody, parcelOf, projectMark, projectParcel, PROJECT_TASKS, putBack, stateOf, takeOut, type Way, withoutThem } from "./moveModel";
import { bare, type BoardData, type Ctx, type Milestone, type Task } from "./core";
import { isBoardKey } from "./linkedTasks";
import { personalBoard, personalKey, type KvStore } from "./personal";
import { boardApi, type PortalClient } from "./portal";

export type MoveActions = {
  "teamboard.move.give.v1": { input: GiveInput; output: MoveParcel };
  "teamboard.move.take.v1": { input: TakeInput; output: TakeOutput };
  "teamboard.move.leave.v1": { input: LeaveInput; output: StepOutput };
  "teamboard.move.back.v1": { input: BackInput; output: StepOutput };
  "teamboard.move.untake.v1": { input: UntakeInput; output: StepOutput };
};
export interface MoveParts {
  isPersonal(ctx: WorkerCtx): boolean;
  portal(ctx: WorkerCtx): PortalClient;
  /** This device's storage, where a change of the person's board is followed by what is kept about it. */
  store(ctx: WorkerCtx): KvStore;
}

const DONE: StepOutput = { done: true };
const refuse = (code: string, message: string) => Object.assign(new Error(message), { code });
const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;
const badToken = () => refuse("invalid_input", "That is not something Mini can bring back.");

/** The person's board as it was before a move took its tasks: its own value, with the parts it names left where they are. */
const keptKey = (workspace: string, token: string) => `personal:board-moved:${bare(workspace) || "default"}:${token}`;
/** What a move put here or took from here, on this device: what tells the project it made from any other, and how one stood before. */
const tookKey = (token: string) => `board.move.took:${token}`, leftKey = (token: string) => `board.move.left:${token}`;
/** `before`: the projects that were there. `project`: the one it became, once the portal has said so. */
interface Took { v: 1; name: string; before: string[]; project?: string }
interface Left { v: 1; project: string; status: string }
interface Project { id: string; name: string; slug?: string; status?: string; description?: string }

const enc = encodeURIComponent;
const projectIn = (c: PortalClient, id: string) => c.request<{ project?: Project }>("GET", `/projects/${enc(id)}`).then((r) => r.project ?? null);
const projectsOf = (c: PortalClient, ctx: WorkerCtx) => c.request<{ projects?: Project[] }>("GET", `/workspaces/${enc(bare(ctx.context.workspace))}/projects`).then((r) => r.projects ?? []);
const boardOf = (c: PortalClient, ctx: WorkerCtx, project?: string): Promise<BoardData> => boardApi(c, { ...(ctx.context as Ctx), project }).board();
const milestonesOf = (c: PortalClient, scope: string) => c.request<{ milestones?: Milestone[] }>("GET", `${scope}/milestones`).then((r) => r.milestones ?? []);
/** The workspaces that take part in a project of this one. A Portal that does not know of that has none. */
const alsoIn = (c: PortalClient, id: string) => c.request<{ shares?: { status?: string; workspaceName?: string | null }[] }>("GET", `/projects/${enc(id)}/shares`)
  .then((r) => (r.shares ?? []).filter((s) => s.status === "active").map((s) => s.workspaceName || "Another workspace"), (e) => { if (codeOf(e) === "not_found") return []; throw e; });
/** A project as it is now, and what tells whether it changed. */
async function standing(c: PortalClient, ctx: WorkerCtx, id: string): Promise<{ project: Project; data: BoardData; mark: string }> {
  const [project, data, milestones] = await Promise.all([projectIn(c, id), boardOf(c, ctx, id), milestonesOf(c, `/projects/${enc(id)}`)]);
  if (!project) throw refuse("not_found", "That project is no longer here.");
  return { project, data, mark: projectMark(data, milestones, project) };
}
/** Sets a project's status only while it is still as it was seen, so a teammate's own choice is never undone. */
const setStatus = (c: PortalClient, id: string, from: string | undefined, to: string) => c.request("PATCH", `/projects/${enc(id)}`, { status: to, ...(from ? { base: { status: from } } : {}) });

export function moveActions(at: MoveParts): { [K in keyof MoveActions]: (input: MoveActions[K]["input"], ctx: WorkerCtx) => Promise<MoveActions[K]["output"]> } {
  /** The person's board here, all of it, or an error: half a board is never moved. */
  async function own(ctx: WorkerCtx) {
    const key = personalKey(ctx.context.workspace), store = at.store(ctx), kept = await readKept(store, key);
    boardOrNothing(kept);
    const more = (kept.raw as { more?: string[] } | null)?.more ?? [];
    if (more.some((id) => !kept.parts.has(id))) throw refuse("conflict", "A part of your board can’t be read, so it stays here.");
    return { key, store, kept };
  }
  const myBoard = (ctx: WorkerCtx) => personalBoard(at.store(ctx), ctx.context as Ctx);
  const projectHere = (ctx: WorkerCtx): string => bare(ctx.context.project);
  /** The project a move made here, also when the answer that said so was lost: it has the name that was free then, and was not there before. */
  const madeBy = (took: Took | null | undefined, there: readonly Project[]): Project | undefined =>
    (took ? there.find((p) => (took.project ? p.id === took.project : p.name === took.name && !took.before.includes(p.id))) : undefined);

  async function giveTeam(ctx: WorkerCtx): Promise<MoveParcel> {
    const c = at.portal(ctx), project = projectHere(ctx);
    if (!project) {
      const data = await boardOf(c, ctx);
      if (!data.tasks.length) throw refuse("conflict", "There are no tasks on this board to take along.");
      const milestones = await milestonesOf(c, `/workspaces/${enc(bare(ctx.context.workspace))}`), ids = new Set(data.tasks.map((t) => t.id)), used = new Set(data.tasks.map((t) => t.milestoneId));
      return parcelOf({
        v: 1, is: "tasks", tasks: data.tasks, comments: [], columns: columnsIn(data.board), milestones: milestones.filter((m) => used.has(m.id)),
        deps: data.tasks.flatMap((t) => (t.blockedBy ?? []).filter((b) => ids.has(b.id)).map((b) => ({ taskId: t.id, dependsOn: b.id }))),
      }, true);
    }
    let preview: ExportPreview;
    try { preview = await c.request<ExportPreview>("GET", `/projects/${enc(project)}/export`); }
    catch (e) { throw codeOf(e) === "forbidden" ? refuse("forbidden", "Only someone who manages this project can move or copy its board.") : e; }
    const [{ project: p, data, mark }, shared] = await Promise.all([standing(c, ctx, project), alsoIn(c, project)]);
    return projectParcel({ id: project, name: p.name, alsoIn: shared, status: p.status, columns: columnsIn(data.board), tasks: data.tasks as Task[], mark }, preview);
  }

  /** A new project there, in one request of the portal's import: whatever stops it leaves none, and asking again finds the one that is. */
  async function takeTeam(ctx: WorkerCtx, ask: TakeInput, body: BoardBody): Promise<TakeOutput> {
    if (body.is === "tasks" && body.tasks.length > PROJECT_TASKS) throw refuse("too_large", "This board has more tasks than a team’s board can hold.");
    const c = at.portal(ctx), store = at.store(ctx), key = tookKey(ask.token), took = await store.get<Took>(key), there = await projectsOf(c, ctx);
    const answer = async (id: string): Promise<TakeOutput> => {
      const now = await standing(c, ctx, id), ws = ctx.context.workspace, account = ws.slice(0, ws.lastIndexOf("/") + 1);
      return { key: "board", title: now.project.name, mark: now.mark, project: account + id };
    };
    const made = madeBy(took, there);
    if (made) return answer(made.id);
    const way: Way = { from: ask.from, words: !ask.from.account, ids: new Map() }, now = Date.now();
    const name = freeName(body.is === "project" ? ask.parcel.title : ask.fromName ? `${ask.fromName} board` : "My board", there);
    let bundle: Bundle, people: Record<string, string | null> = {};
    if (body.is === "tasks") bundle = bundleOf(body, way, name, ask.token, now);
    else {
      const got = bundleFrom(await c.request("POST", `/projects/${enc(body.id)}/export`, { artifactIds: [] }), body, way, ask.token, now);
      if (!got) throw refuse("conflict", "The project could not be read. Try again.");
      ({ bundle, people } = got);
    }
    // Written down first: when the answer is lost, this is how the next try, or the way back, finds what came.
    const note: Took = { v: 1, name, before: there.map((p) => p.id) };
    await store.set(key, note);
    let id: string | undefined;
    try { id = (await c.request<{ project?: { id?: string } }>("POST", `/workspaces/${enc(bare(ctx.context.workspace))}/project-imports`, { bundle, identityMap: people, name })).project?.id; }
    catch (e) {
      if (codeOf(e) === "forbidden") throw refuse("forbidden", "You can’t make a project in that workspace. Ask someone who manages it.");
      if (/is not a member of the destination/i.test(String((e as Error)?.message))) throw refuse("conflict", "Someone who made a decision in this project has left the organisation, so it can’t be taken along.");
      throw e;
    }
    if (!id) throw refuse("upstream_error", "The portal did not say whether the board arrived.");
    await store.set(key, { ...note, project: id });
    return answer(id);
  }

  return {
    async "teamboard.move.give.v1"(input, ctx) {
      moverOnly(ctx);
      if (!isBoardKey(input.key)) throw refuse("not_found", "That board is no longer here.");
      if (!at.isPersonal(ctx)) return giveTeam(ctx);
      const { kept } = await own(ctx), body = kept.state ? ownBody(kept.state) : null;
      if (!body?.tasks.length) throw refuse("conflict", "There are no tasks on your board to take along yet.");
      return parcelOf(body, false);
    },

    async "teamboard.move.take.v1"(input, ctx) {
      moverOnly(ctx);
      const ask = readTake(input, ctx.context), body = bodyOf(ask.parcel.body);
      if (!body) throw refuse("invalid_input", "That is not a board.");
      if (!at.isPersonal(ctx)) {
        if (ask.team !== true) throw refuse("conflict", "A board in a team workspace is for everyone in it.");
        return takeTeam(ctx, ask, body);
      }
      if (body.is !== "tasks") throw refuse("forbidden", "A team’s board can’t come to a personal workspace.");
      const by = byOf(ask.token);
      return myBoard(ctx).change((s, now) => {
        const before = broughtBy(s, by);
        const same = before.tasks.length ? before.tasks.every((t) => t.brought?.key === `mini:${t.id}`) : joinInto(s, ctx.context.workspace, now, body, by, ask.from);
        return { key: "mine:board", title: "Your board", mark: stateOf(broughtBy(s, by)), ...(same ? { parts: true as const } : {}) };
      });
    },

    async "teamboard.move.leave.v1"(input, ctx) {
      moverOnly(ctx);
      if (!isMoveToken(input.token)) throw badToken();
      if (!at.isPersonal(ctx)) {
        const c = at.portal(ctx), store = at.store(ctx), id = projectHere(ctx), key = leftKey(input.token);
        if (!id) throw refuse("conflict", "The workspace keeps its own board.");
        if (await store.get<Left>(key) && (await projectIn(c, id))?.status === "archived") return DONE;
        const now = await standing(c, ctx, id), status = now.project.status ?? "active";
        if (now.mark !== input.mark) throw changedSince("board");
        if (status === "archived") return DONE;
        const [other] = await alsoIn(c, id);
        if (other) throw refuse("conflict", `${other} takes part in this project, so it stays here.`);
        await store.set(key, { v: 1, project: id, status } satisfies Left);
        await setStatus(c, id, status, "archived");
        return DONE;
      }
      const { key, store, kept } = await own(ctx), to = keptKey(ctx.context.workspace, input.token);
      if (await store.get(to)) return DONE;
      const body = kept.state && ownBody(kept.state);
      if (!kept.state || !body || stateOf(body) !== input.mark) throw changedSince("board");
      // The board as it was stays whole under a name of its own, written together with the one its tasks left.
      const next = withOdd(withoutThem(kept.state, body), kept, [...kept.parts.keys()]);
      const swapped = store.swapMany ? await store.swapMany(key, kept.raw, { [key]: next, [to]: kept.raw }, []) : false;
      if (!swapped) throw changedSince("board");
      return DONE;
    },

    async "teamboard.move.back.v1"(input, ctx) {
      moverOnly(ctx);
      if (!isMoveToken(input.token)) throw badToken();
      const store = at.store(ctx);
      if (!at.isPersonal(ctx)) {
        const key = leftKey(input.token), left = await store.get<Left>(key);
        if (!left) return DONE;
        const c = at.portal(ctx), status = (await projectIn(c, left.project))?.status;
        // Somebody opened it again since: that is as good as back.
        if (status === "archived") await setStatus(c, left.project, "archived", left.status);
        await store.delete?.(key);
        return DONE;
      }
      const from = keptKey(ctx.context.workspace, input.token), raw = await store.get<{ more?: string[] }>(from), key = personalKey(ctx.context.workspace);
      if (!raw) return DONE;
      const was = await readKept({ get: <T,>(k: string) => (k === key ? Promise.resolve(raw as T) : store.get<T>(k)) }, key), old = was.state;
      if (!old || (raw.more ?? []).some((id) => !was.parts.has(id))) throw refuse("conflict", "The board as it was can’t be read. It is still kept.");
      await myBoard(ctx).change((s) => { putBack(s, old); });
      // Only now that all of it is on the board again.
      for (const k of [from, ...(raw.more ?? []).map((id) => partKey(key, id))]) await store.delete?.(k);
      return DONE;
    },

    async "teamboard.move.untake.v1"(input, ctx) {
      moverOnly(ctx);
      if (!isMoveToken(input.token)) throw badToken();
      if (at.isPersonal(ctx)) {
        const by = byOf(input.token);
        await myBoard(ctx).change((s) => {
          const here = broughtBy(s, by);
          if (here.tasks.length && input.mark !== undefined && stateOf(here) !== input.mark) throw usedThere("board");
          takeOut(s, by);
        });
        return DONE;
      }
      const c = at.portal(ctx), store = at.store(ctx), key = tookKey(input.token), took = await store.get<Took>(key), made = took && madeBy(took, await projectsOf(c, ctx));
      if (made && made.status !== "archived") {
        const now = await standing(c, ctx, made.id);
        if (input.mark !== undefined && now.mark !== input.mark) throw usedThere("board");
        // Put away, never deleted: whoever manages the workspace can still open it.
        await setStatus(c, made.id, now.project.status, "archived");
      }
      if (took) await store.delete?.(key);
      return DONE;
    },
  };
}
