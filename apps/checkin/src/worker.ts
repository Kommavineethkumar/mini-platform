import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { collabScopeKey } from "@mini/types";
import { askedOf, askProblem, type Need, needsOf } from "./askHelp";
import { awayId, dayNow, daysProblem, KEY, REMIND_BEFORE, ROOM as DAYS_ROOM, type DaysEntry, type DaysValue } from "./checkinDays";
import { bare, type Context, type Health, personal, readiness, type Signoff, type Update } from "./core";
import { dropReminder, readReminder, type RemindInput, setReminder, SHOW } from "./dayReminder";
import { reminderWords } from "./dayStatus";
import { openBlockers, type RoomEntry, type RoomValue, ROOM as WAY_ROOM, wayProblem } from "./openBlockers";
import { written } from "./round";
import { board, guardedInvoke, makeDraft, milestones, post, signs, updates, type Client } from "./service";
import { approveRun, listCheckIds, listChecks, loadCheck, loadRuns, previewCheck, removeCheck, runCheck, saveCheckFromPreview, setPaused, type CheckEnv } from "./projectcheck-service";
import type { CheckFilters } from "./projectcheck";
import { answerReminder, removeReminder, runReminder, setReminder as keepReminder, type AnswerOutput, type RemindEnv, type RunOutput, type SetOutput } from "./remindRun";
import type { Answer } from "./remind";
import type { SinceDraft } from "./sinceLast";
import { asSignoffs, checklistOf, linePrefix, ROOM, signProblem, type SignEntry, type SignValue } from "./signoffs";
import { isTimeZone } from "./zone";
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
/** What a reminder to check in needs from the host: its own times, and a card at the top of Mini. */
const remindEnvFor = (ctx: WorkerCtx): RemindEnv => ({ client: clientFor(ctx), now: () => Date.now(), schedule: (op, args) => ctx.cap("schedule", op, args), notify: (op, args) => ctx.cap("notify", op, args),
  away: async (c, me) => {
    const entries = await roomCopy<DaysValue>(ctx, c, DAYS_ROOM, id => id === KEY || (id.startsWith("a:") && id.endsWith(`~${me}`)), daysProblem), plan = entries?.find(e => e.id === KEY)?.value;
    return plan?.kind === "days" && !!entries?.some(e => e.id === awayId(dayNow(plan, Date.now()).day, me) && e.by === me);
  } });
/** Entries read from one room; with more than this nothing is said of what it holds. */
const READ_CAP = 200;
/**
 * What one of the project's shared rooms holds, from this device's copy, which the page keeps while it has the room open. A worker
 * cannot open the room itself. Null when there is no copy to go by.
 */
async function roomCopy<V>(ctx: WorkerCtx, c: Context, room: string, wanted: (id: string) => boolean, problem: (id: string, value: unknown) => string | null): Promise<{ id: string; value: V; by: string; seq: number; at: number }[] | null> {
  if (!c.account) return null;
  const prefix = `collab/v1/t/${collabScopeKey(c.project ? "project" : "workspace", { account: c.account, ...(c.org ? { orgId: c.org } : {}), workspaceId: c.workspace, ...(c.project ? { projectId: c.project } : {}) })}/${room}`;
  const get = async (key: string) => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value;
  const keys = (await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: `${prefix}/` }))?.keys ?? [];
  if (!keys.includes(`${prefix}/meta`) || await get(`${prefix}/access-removed`) === true) return null;
  const at = `${prefix}/e/`, some = keys.filter(k => k.startsWith(at) && wanted(k.slice(at.length)));
  if (some.length > READ_CAP) return null;
  return (await Promise.all(some.map(async k => {
    const id = k.slice(at.length), r = await get(k) as { value?: unknown; by?: unknown; seq?: unknown; at?: unknown; tomb?: unknown } | null | undefined;
    return r && r.tomb !== true && typeof r.by === "string" && typeof r.seq === "number" && typeof r.at === "number" && !problem(id, r.value) ? [{ id, value: r.value as V, by: r.by, seq: r.seq, at: r.at }] : [];
  }))).flat();
}
/** The shared checklist of one milestone. Without a copy, what the person kept for themselves is never taken for the project's. */
async function sharedCopy(ctx: WorkerCtx, c: Context, milestone: string): Promise<Signoff[] | null> {
  const line = linePrefix(milestone);
  const entries: SignEntry[] | null = await roomCopy<SignValue>(ctx, c, ROOM, id => id.startsWith(line) || id.startsWith(`s:${line}`), signProblem);
  return entries && asSignoffs(checklistOf(entries, milestone, "", () => undefined, Date.now()).lines);
}
/**
 * The person's own reminder on a check-in day (dayReminder.ts), run by the host's timer half an hour before. It shows one line in
 * Mini, and nothing when they have checked in, said "Not today", or the time has passed. The timer goes when the days are gone.
 */
async function remind(ctx: WorkerCtx, input: RemindInput, now: number): Promise<{ shown: boolean }> {
  const c = ctx.context as Context, client = clientFor(ctx), who = input.who ?? "", no = { shown: false };
  if (personal(c) || !c.project || !who) return no;
  const cap = (name: string, op: string, args: Record<string, unknown>) => ctx.cap<unknown>(name, op, args);
  if (ctx.actor.kind !== "app" || !await readReminder(cap, c, who)) return no;
  const entries: DaysEntry[] | null = await roomCopy<DaysValue>(ctx, c, DAYS_ROOM, id => id === KEY || id.startsWith("a:") && id.endsWith(`~${who}`), daysProblem);
  const plan = entries?.find(e => e.id === KEY)?.value;
  if (!entries || plan?.kind !== "days") { await dropReminder(cap, c, who); return no; }
  await setReminder(cap, c, plan, { ...input, who }, now);
  const day = dayNow(plan, now);
  // A minute early, as the host's clock may be read a moment before this one.
  if (now < day.by - (REMIND_BEFORE + 1) * 60_000 || now >= day.by) return no;
  if (entries.some(e => e.id === awayId(day.day, who) && e.by === who)) return no;
  const me = await client.request<{ user?: { id?: string } }>("GET", "me");
  if (bare(me.user?.id) !== who || written(await updates(client, c), day.opens).some(u => u.who === who)) return no;
  await client.invoke(SHOW, { text: reminderWords(input.place || "your project", day, isTimeZone(input.zone) ? input.zone : plan.zone).slice(0, 300) });
  return { shown: true };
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
  "checkin.remind.set.v1": { input: { days: number[]; time: string }; output: SetOutput };
  "checkin.remind.off.v1": { input: Record<string, never>; output: { removed: unknown } };
  "checkin.remind.run.v1": { input: { id: string; again?: boolean; scheduledFor?: number; tries?: number }; output: RunOutput };
  "checkin.remind.answer.v1": { input: { answer: Answer }; output: AnswerOutput };
  "checkin.days.remind.v1": { input: RemindInput; output: { shown: boolean } };
  "checkin.draft.v1": { input: Record<string, never>; output: SinceDraft };
  "checkin.post.v1": { input: { done?: string; next?: string; blockers?: string; health: Health }; output: { update: unknown } };
  "checkin.widget.latest.v1": { input: Record<string, never>; output: CheckinWidget };
};
/**
 * The blockers a teammate asked this person about and that still wait for a word from them (askHelp.ts), as far as this device's
 * copy of the project's list knows. The check-ins are read fresh, so what they no longer list is not waited for.
 */
async function needsHere(ctx: WorkerCtx, client: Client, c: Context, feed: Update[], now: number): Promise<Need[]> {
  const read = (wanted: (id: string) => boolean): Promise<RoomEntry[] | null> => roomCopy<RoomValue>(ctx, c, WAY_ROOM, wanted, (id, v) => wayProblem(id, v) && askProblem(id, v));
  const ids: string[] = [];
  if (!await read(id => { if (id.startsWith("q:")) ids.push(id); return false; }) || !ids.length) return [];
  const me = bare((await client.request<{ user?: { id?: string } }>("GET", "me")).user?.id);
  // A key has no "~" in it (wayKey), and after it comes whose entry it is.
  const mine = new Set(me ? ids.filter(id => id.endsWith(`~${me}`)).map(id => id.slice(2, -me.length - 1)) : []);
  if (!mine.size) return [];
  const entries = await read(id => mine.has(id.slice(2).split("~")[0] ?? ""));
  return entries ? needsOf(openBlockers(feed, entries, me, () => undefined, now).open, b => askedOf(b, entries, me, () => undefined)) : [];
}
/** How far the next release is, for the widget. A board that cannot be read costs that one line, not the check-ins. */
async function releaseOf(ctx: WorkerCtx, client: Client, c: Context): Promise<Release | undefined> {
  // The board is read only when there is a release to say something of: for most people there is none.
  const next = await milestones(client, c).then((ms) => ms[0], () => undefined);
  if (!next) return undefined;
  const tasksOf = await board(client, c).catch(() => null);
  if (!tasksOf) return { id: next.id, title: next.title, words: "Its tasks can't be read right now" };
  const tasks = personal(c) ? tasksOf.tasks : tasksOf.tasks.filter((t) => t.milestoneId === next.id);
  const mine = personal(c), list = mine ? await signs(client, c, next.id) : await sharedCopy(ctx, c, next.id).catch(() => null);
  const r = readiness(tasks, list ?? [], tasksOf.doneColumn);
  // The copy is as old as the last look at Release gates here, so the widget never calls a shared release ready outright.
  const words = !r.ready ? `${r.done} of ${r.total} tasks complete${!mine && list && r.unsigned ? `, ${r.unsigned} not signed` : ""}`
    : mine ? "Ready for release" : list ? "Ready when you last looked" : "Tasks complete. Check the sign-offs";
  return { id: next.id, title: next.title, words };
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
  async "checkin.days.remind.v1"(input, ctx) { return remind(ctx, input, Date.now()); },
  async "checkin.draft.v1"(_input, ctx) { return makeDraft(clientFor(ctx), ctx.context as Context); },
  async "checkin.post.v1"(input, ctx) {
    const update = await post(clientFor(ctx), ctx.context as Context, { done: input.done ?? "", next: input.next ?? "", blockers: input.blockers ?? "", health: input.health });
    await answerReminder(remindEnvFor(ctx), ctx.context as Context, "posted").catch(() => { /* the check-in is posted; a card that stays only asks once more */ });
    return { update };
  },
  async "checkin.remind.set.v1"(input, ctx) { return keepReminder(remindEnvFor(ctx), ctx.context as Context, input); },
  async "checkin.remind.off.v1"(_input, ctx) { return removeReminder(remindEnvFor(ctx), ctx.context as Context); },
  async "checkin.remind.run.v1"(input, ctx) { return runReminder(remindEnvFor(ctx), ctx.context as Context, input); },
  async "checkin.remind.answer.v1"(input, ctx) {
    if (!["write", "later", "posted", "dismissed"].includes(input?.answer)) throw Object.assign(new Error("Answer with write, later, posted or dismissed."), { code: "invalid_input" });
    return answerReminder(remindEnvFor(ctx), ctx.context as Context, input.answer);
  },
  async "checkin.widget.latest.v1"(_input, ctx) {
    // Asked for directly: `guardedInvoke` first reads every action installed, which alone takes most of a widget run's 50 ms.
    const c = ctx.context as Context, client: Client = { ...clientFor(ctx), invoke: <T>(action: string, input: unknown) => ctx.invoke<T>(action, input) }, shared = !personal(c) && !!c.project;
    const [feed, release, weekly] = await Promise.all([updates(client, c), releaseOf(ctx, client, c), weeklyHere(client, c)]);
    const now = Date.now(), needs = shared ? await needsHere(ctx, client, c, feed, now).catch(() => []) : [];
    return checkinWidget({ feed, shared, needs, weekly, release, now });
  },
});
