import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { type Context, type Draft, type Health, personal, readiness } from "./core";
import { board, guardedInvoke, makeDraft, milestones, post, signs, updates, type Client } from "./service";
import { approveRun, listCheckIds, listChecks, loadCheck, loadRuns, previewCheck, removeCheck, runCheck, saveCheckFromPreview, setPaused, type CheckEnv } from "./projectcheck-service";
import type { CheckFilters } from "./projectcheck";
import { type CheckinWidget, type Release, type Weekly, checkIsHere, checkinWidget } from "./widget";
export function clientFor(ctx: WorkerCtx): Client {
  return {
    history: (op, args) => ctx.cap("storage.kv", op, args),
    get: async <T>(key: string) => (await ctx.cap<{ value?: T }>("storage.kv", "get", { key })).value ?? null,
    set: async (key, value) => { await ctx.cap("storage.kv", "set", { key, value }); },
    request: async <T>(method: "GET" | "POST", path: string, body?: unknown) => {
      const r = await ctx.cap<{ status: number; body: any }>("portal.api", "request", { account: ctx.context.account, method, path, body });
      if (r.status < 200 || r.status >= 300) { const e = r.body?.error; throw Object.assign(new Error(e?.message ?? `The portal answered ${r.status}.`), { status: r.status, code: e?.code, detail: e?.detail }); }
      return r.body as T;
    }, invoke: guardedInvoke(() => ctx.cap("actions.invoke", "list", {}), <T,>(action: string, input: unknown) => ctx.invoke<T>(action, input)),
  };
}
/** The recurring project check's surroundings in a worker: the app's storage and the portal as the signed-in person, the host's schedule. */
export function checkEnvFor(ctx: WorkerCtx): CheckEnv {
  return {
    client: clientFor(ctx), now: () => Date.now(),
    schedule: { set: async e => { await ctx.cap("schedule", "set", e); }, remove: async id => { await ctx.cap("schedule", "remove", { id }); } },
  };
}
type ScheduleIn = { weekday: number; time: string; timeZone: string; filters?: Partial<CheckFilters>; title?: string };
const scheduleOf = (i: ScheduleIn) => ({ schedule: { weekday: i.weekday, time: i.time, timeZone: i.timeZone }, filters: i.filters, title: i.title });
type Actions = {
  "checkin.check.preview.v1": { input: ScheduleIn; output: unknown };
  "checkin.check.save.v1": { input: ScheduleIn & { id?: string; previewHash: string }; output: unknown };
  "checkin.check.pause.v1": { input: { checkId: string; paused: boolean }; output: unknown };
  "checkin.check.run.v1": { input: { checkId: string; scheduledFor?: number; trigger?: "manual" | "retry"; retryPeriod?: string }; output: unknown };
  "checkin.check.approve.v1": { input: { checkId: string; period: string; reviewedScopeHash?: string }; output: unknown };
  "checkin.check.list.v1": { input: Record<string, never>; output: unknown };
  "checkin.check.remove.v1": { input: { checkId: string }; output: unknown };
  "checkin.draft.v1": { input: Record<string, never>; output: Draft };
  "checkin.post.v1": { input: { done?: string; next?: string; blockers?: string; health: Health }; output: { update: unknown } };
  "checkin.widget.latest.v1": { input: Record<string, never>; output: CheckinWidget };
};
/** How far the next release is, for the widget. A board that cannot be read costs that one line, not the check-ins. */
async function releaseOf(client: Client, c: Context): Promise<Release | undefined> {
  const [tasksOf, next] = await Promise.all([board(client, c).catch(() => null), milestones(client, c).then((ms) => ms[0], () => undefined)]);
  if (!next) return undefined;
  if (!tasksOf) return { id: next.id, title: next.title, words: "Its tasks can't be read right now" };
  const tasks = personal(c) ? tasksOf.tasks : tasksOf.tasks.filter((t) => t.milestoneId === next.id);
  const r = readiness(tasks, await signs(client, c, next.id), tasksOf.doneColumn);
  return { id: next.id, title: next.title, words: r.ready ? "Ready for release" : `${r.done} of ${r.total} tasks complete` };
}
/** The saved weekly checks of this place with their runs, read as they are: nothing is written down or scheduled from a widget. */
async function weeklyHere(client: Client, c: Context): Promise<Weekly[]> {
  try {
    const env: CheckEnv = { client, now: () => Date.now() };
    const all = await Promise.all((await listCheckIds(env)).slice(0, 20).map(async (id) => ({ check: await loadCheck(env, id), runs: await loadRuns(env, id) })));
    return all.flatMap(({ check, runs }) => (check && checkIsHere(check, c) ? [{ check, runs }] : []));
  } catch { return []; }
}
export default defineWorker<Actions>({
  async "checkin.check.preview.v1"(input, ctx) { return previewCheck(checkEnvFor(ctx), ctx.context as Context, scheduleOf(input)); },
  async "checkin.check.save.v1"(input, ctx) { return saveCheckFromPreview(checkEnvFor(ctx), ctx.context as Context, { ...scheduleOf(input), id: input.id, previewHash: input.previewHash }, ctx.actor); },
  async "checkin.check.pause.v1"(input, ctx) { return setPaused(checkEnvFor(ctx), input.checkId, !!input.paused, ctx.actor); },
  // The host's schedule entry fires this with `scheduledFor` (the window); the owner retries by exact saved period.
  async "checkin.check.run.v1"(input, ctx) { return runCheck(checkEnvFor(ctx), { checkId: input.checkId, scheduledFor: input.scheduledFor, retryPeriod: input.retryPeriod, trigger: input.scheduledFor !== undefined ? "schedule" : input.trigger === "retry" ? "retry" : "manual" }); },
  async "checkin.check.approve.v1"(input, ctx) { return approveRun(checkEnvFor(ctx), { ...input, reviewedScopeHash: input.reviewedScopeHash ?? "" }, ctx.actor); },
  async "checkin.check.list.v1"(_input, ctx) { return listChecks(checkEnvFor(ctx)); },
  async "checkin.check.remove.v1"(input, ctx) { return removeCheck(checkEnvFor(ctx), input.checkId, ctx.actor); },
  async "checkin.draft.v1"(_input, ctx) { return makeDraft(clientFor(ctx), ctx.context as Context); },
  async "checkin.post.v1"(input, ctx) { return { update: await post(clientFor(ctx), ctx.context as Context, { done: input.done ?? "", next: input.next ?? "", blockers: input.blockers ?? "", health: input.health }) }; },
  async "checkin.widget.latest.v1"(_input, ctx) {
    const c = ctx.context as Context, client = clientFor(ctx), shared = !personal(c) && !!c.project;
    const [feed, release, weekly] = await Promise.all([updates(client, c), releaseOf(client, c), weeklyHere(client, c)]);
    return checkinWidget({ feed, shared, weekly, release, now: Date.now() });
  },
});
