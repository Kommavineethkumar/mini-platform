import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { collabScopeKey } from "@mini/types";
import { askedOf, askProblem, needsOf } from "./askHelp";
import { daysAsked, daysAway, readSaid } from "./away";
import { awayId, dayNow, daysProblem, KEY, REMIND_BEFORE, ROOM as DAYS_ROOM, showsFrom, type CheckinDay, type DaysEntry, type DaysValue } from "./checkinDays";
import { bare, type Context, type Health, personal, readiness, type Signoff, type Update } from "./core";
import { type Cap, dropReminder, readReminder, type RemindInput, setReminder, SHOW } from "./dayReminder";
import { reminderWords } from "./dayStatus";
import { dayString } from "./days";
import { type Handover, type HandEntry, type HandValue, handProblem, handoversOf, ROOM as HAND_ROOM } from "./handover";
import { handList, type HandList } from "./handList";
import { goalsWidget, type GoalsWidget } from "./goalWidget";
import { highlightProblem, momentsOf, readSeen, ROOM as GOOD_ROOM, type HighlightEntry, type HighlightValue } from "./highlights";
import { goalsOf, goalsProblem, ROOM as GOALS_ROOM, type GoalEntry, type GoalsValue } from "./goals";
import { listGoals, ownGoals, sayOwnGoal, type GoalsIn, type GoalsOut, type SayIn, type SayOut } from "./ownGoals";
import { listHighlights, ownMoments, setOwnHighlight, type HighlightsIn, type HighlightsOut, type SetIn, type SetOut } from "./ownHighlights";
import { LIST_EVENTS, meetProblem, whereOf } from "./meet";
import { openBlockers, RECENT_MS, type RoomEntry, type RoomValue, ROOM as WAY_ROOM, wayKey, wayProblem } from "./openBlockers";
import { blockersOf } from "./replies";
import { isGoing, KEY as ROUND_KEY, ROOM as ROUND_ROOM, type RoundEntry, roundProblem, type RoundValue, written } from "./round";
import { dueNow, ME, OWN_WORDS, readOwn, setOwn } from "./remindMe";
import { deleteCheckin, listCheckins, type ListIn, type ListOut, restoreCheckin, type Undo, updateOwn, type UpdateIn } from "./ownActions";
import { board, guardedInvoke, key as keyOf, makeDraft, milestones, post, projectPeople, reachesBack, readFurther, signs, updates, updatesUntil, type Client } from "./service";
import { approveRun, checkKv, listCheckIds, listChecks, previewCheck, removeCheck, runCheck, runsKv, saveCheckFromPreview, setPaused, type CheckEnv } from "./projectcheck-service";
import type { CheckFilters, CheckRun, ProjectCheck } from "./projectcheck";
import { answerReminder, removeReminder, runReminder, setReminder as keepReminder, type AnswerOutput, type RemindEnv, type RunOutput, type SetOutput } from "./remindRun";
import { offsetFor, placeId, readWhen, whenWords, type Answer, type Reminder } from "./remind";
import type { SinceDraft } from "./sinceLast";
import { asSignoffs, checklistOf, linePrefix, ROOM, signProblem, type SignEntry, type SignValue } from "./signoffs";
import { isTimeZone } from "./zone";
import { type Ended, LOOKED, type Looked, readLooked, type Wait, waitsOf } from "./waits";
import { type CheckinWidget, type Release, type Thanked, type Weekly, checkIsHere, checkinWidget } from "./widget";

/** Batch KV reads via `storage.kv/getMany` (chunked at 500 keys), falling back to `get` on test doubles without `getMany`. */
async function readKvMany(ctx: WorkerCtx, keys: readonly string[]): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  if (!keys.length) return out;
  const unique = keys.length === 1 ? keys : [...new Set(keys)];
  const getOne = async (key: string) => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value;
  for (let i = 0; i < unique.length; i += 500) {
    const slice = unique.slice(i, i + 500);
    if (slice.length === 1) {
      out.set(slice[0], await getOne(slice[0]));
      continue;
    }
    let values: Record<string, unknown> | undefined;
    try {
      const r = await ctx.cap<{ values?: Record<string, unknown> }>("storage.kv", "getMany", { keys: slice });
      if (r && typeof r === "object" && r.values && typeof r.values === "object") values = r.values;
    } catch {
      values = undefined;
    }
    if (values) {
      for (const k of slice) out.set(k, Object.hasOwn(values, k) ? values[k] : undefined);
    } else {
      const fallback = await Promise.all(slice.map(getOne));
      for (let j = 0; j < slice.length; j++) out.set(slice[j], fallback[j]);
    }
  }
  return out;
}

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
  away: async (c, me, feed) => {
    const entries = await roomCopy<DaysValue>(ctx, c, DAYS_ROOM, id => id === KEY || (id.startsWith("a:") && id.endsWith(`~${me}`)), daysProblem), plan = entries?.find(e => e.id === KEY)?.value;
    const now = Date.now(), notToday = plan?.kind === "days" && !!entries?.some(e => e.id === awayId(dayNow(plan, now).day, me) && e.by === me);
    return notToday || isAway(clientFor(ctx), c, feed, me, dayString(now), now);
  } });
/** Entries read from one room; with more than this nothing is said of what it holds. */
const READ_CAP = 200;
/** One entry of a room as this device keeps it. `pending`: written here and not sent yet. */
interface Kept<V> { id: string; value: V; by: string; seq: number; at: number; pending?: true }
type Problem = (id: string, value: unknown) => string | null;
interface Copy { ids: string[]; read<V>(wanted: (id: string) => boolean, problem: Problem, me?: string): Promise<Kept<V>[] | null> }
/**
 * One of the project's shared rooms from this device's copy, which the page keeps while it has the room open. A worker cannot open
 * the room itself. Null when there is no copy to go by. With `me`, what this person pressed offline counts too, although it waits
 * to be sent: they have answered, and are not asked again.
 */
async function openCopy(ctx: WorkerCtx, c: Context, room: string): Promise<Copy | null> {
  if (!c.account) return null;
  const prefix = `collab/v1/t/${collabScopeKey(c.project ? "project" : "workspace", { account: c.account, ...(c.org ? { orgId: c.org } : {}), workspaceId: c.workspace, ...(c.project ? { projectId: c.project } : {}) })}/${room}`;
  const keys = (await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: `${prefix}/` }))?.keys ?? [];
  if (!keys.includes(`${prefix}/meta`)) return null;
  const accessKey = `${prefix}/access-removed`;
  if (keys.includes(accessKey) && (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: accessKey }))?.value === true) return null;
  const at = `${prefix}/e/`, unsent = keys.filter(k => k.startsWith(`${prefix}/q2/`));
  return {
    ids: keys.flatMap(k => k.startsWith(at) ? [k.slice(at.length)] : []),
    async read<V>(wanted: (id: string) => boolean, problem: Problem, me?: string) {
      const some = keys.filter(k => k.startsWith(at) && wanted(k.slice(at.length)));
      if (some.length > READ_CAP || (me && unsent.length > READ_CAP)) return null;
      const toRead = me && unsent.length ? [...some, ...unsent] : some;
      const values = await readKvMany(ctx, toRead);
      const found: Kept<V>[] = [];
      for (const k of some) {
        const id = k.slice(at.length);
        const r = values.get(k) as { value?: unknown; by?: unknown; seq?: unknown; at?: unknown; tomb?: unknown } | null | undefined;
        if (r && r.tomb !== true && typeof r.by === "string" && typeof r.seq === "number" && typeof r.at === "number" && !problem(id, r.value)) {
          found.push({ id, value: r.value as V, by: r.by, seq: r.seq, at: r.at });
        }
      }
      if (!me || !unsent.length) return found;
      const now = new Map(found.map(e => [e.id, e]));
      const writes: { id: string; op: { op?: unknown; id?: unknown; value?: unknown } }[] = [];
      for (const k of unsent) {
        const w = values.get(k) as { id?: unknown; op?: { op?: unknown; id?: unknown; value?: unknown } } | null | undefined;
        if (w && typeof w.id === "string" && w.op) writes.push({ id: w.id, op: w.op });
      }
      writes.sort((x, y) => x.id < y.id ? -1 : 1);
      for (const { op } of writes) {
        if (typeof op.id !== "string" || !wanted(op.id)) continue;
        if (op.op === "del") now.delete(op.id);
        else if (op.op === "set" && !problem(op.id, op.value)) now.set(op.id, { id: op.id, value: op.value as V, by: me, seq: Number.MAX_SAFE_INTEGER, at: Date.now(), pending: true });
      }
      return [...now.values()];
    },
  };
}
const roomCopy = async <V>(ctx: WorkerCtx, c: Context, room: string, wanted: (id: string) => boolean, problem: Problem): Promise<Kept<V>[] | null> =>
  await (await openCopy(ctx, c, room))?.read<V>(wanted, problem) ?? null;
/** The shared checklist of one milestone. Without a copy, what the person kept for themselves is never taken for the project's. */
async function sharedCopy(ctx: WorkerCtx, c: Context, milestone: string): Promise<Signoff[] | null> {
  const line = linePrefix(milestone);
  const entries: SignEntry[] | null = await roomCopy<SignValue>(ctx, c, ROOM, id => id.startsWith(line) || id.startsWith(`s:${line}`), signProblem);
  return entries && asSignoffs(checklistOf(entries, milestone, "", () => undefined, Date.now()).lines);
}
/** Whether this person says in Schedule that they are away on a check-in day (away.ts). Whatever cannot be read says nothing, and they are reminded as before. */
async function isAway(client: Client, c: Context, feed: Update[], me: string, day: string, now: number): Promise<boolean> {
  try {
    const said = readSaid(await client.invoke<unknown>(LIST_EVENTS, daysAsked(dayString(now))));
    return said.length > 0 && !!daysAway(said, await projectPeople(client, c).catch(() => null), feed, me).on(me, day);
  } catch { return false; }
}
/**
 * The person's own reminder on a check-in day (dayReminder.ts), run by the host's timer half an hour before. It shows one line in
 * Mini, and nothing when they have checked in, said "Not today", are away, or the time has passed. The timer goes when the days are gone.
 */
async function remind(ctx: WorkerCtx, input: RemindInput, now: number): Promise<{ shown: boolean }> {
  const c = ctx.context as Context, client = clientFor(ctx), who = input.who ?? "", no = { shown: false };
  const cap = (name: string, op: string, args: Record<string, unknown>) => ctx.cap<unknown>(name, op, args);
  if (personal(c)) return ctx.actor.kind === "app" ? remindOwn(c, client, cap, now) : no;
  if (!c.project || !who) return no;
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
  if (bare(me.user?.id) !== who) return no;
  const has = (list: Update[]) => written(list, day.opens).some(u => u.who === who), feed = await updatesUntil(client, c, list => has(list) || reachesBack(list, day.opens));
  if (has(feed) || await isAway(client, c, feed, who, day.day, now)) return no;
  await client.invoke(SHOW, { text: reminderWords(input.place || "your project", day, isTimeZone(input.zone) ? input.zone : plan.zone).slice(0, 300) });
  return { shown: true };
}
/** The reminder of somebody on their own (remindMe.ts): one line at the time they chose, unless they have checked in that day. */
async function remindOwn(c: Context, client: Client, cap: Cap, now: number): Promise<{ shown: boolean }> {
  const own = await readOwn(cap, c);
  if (!own) return { shown: false };
  await setOwn(cap, c, own.plan, now);
  if (!dueNow(own.plan, await updates(client, c), now)) return { shown: false };
  await client.invoke(SHOW, { text: OWN_WORDS });
  return { shown: true };
}
// In a workspace of one's own there is one reminder to check in: the line under Recent check-ins (OwnReminder.tsx, remindMe.ts).
// Asked for by an action, it is that one which is set or stopped, so that two never ring.
const capOf = (ctx: WorkerCtx): Cap => (name, op, args) => ctx.cap<unknown>(name, op, args);
const zoneNow = (): string => { try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; return isTimeZone(z) ? z : "UTC"; } catch { return "UTC"; } };
const ownAsReminder = (c: Context, when: { days: number[]; time: string }, now: number): Reminder => ({ id: placeId(c), place: { workspace: c.workspace, name: "" }, ...when, offset: offsetFor(when, now) });
async function setOwnAsked(ctx: WorkerCtx, c: Context, input: { days?: unknown; time?: unknown }): Promise<SetOutput> {
  const when = readWhen(input.days, input.time), now = Date.now();
  if (typeof when === "string") throw Object.assign(new Error(when), { code: "invalid_input" });
  await setOwn(capOf(ctx), c, { ...when, zone: zoneNow() }, now);
  return { reminder: ownAsReminder(c, when, now), words: whenWords(when) };
}
async function dropOwnAsked(ctx: WorkerCtx, c: Context): Promise<{ removed: Reminder | null }> {
  const cap = capOf(ctx), had = await readOwn(cap, c);
  if (!had) return { removed: null };
  await dropReminder(cap, c, ME);
  return { removed: ownAsReminder(c, had.plan, Date.now()) };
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
  "checkin.handovers.list.v1": { input: Record<string, never>; output: HandList };
  "checkin.goals.list.v1": { input: GoalsIn | undefined; output: GoalsOut };
  "checkin.goal.say.v1": { input: SayIn & { takeBack?: string }; output: SayOut };
  "checkin.highlights.list.v1": { input: HighlightsIn | undefined; output: HighlightsOut };
  "checkin.highlight.set.v1": { input: SetIn; output: SetOut };
  "checkin.post.v1": { input: { done?: string; next?: string; blockers?: string; health: Health }; output: { update: unknown } };
  "checkin.list.v1": { input: ListIn | undefined; output: ListOut };
  "checkin.update.v1": { input: UpdateIn; output: { checkin: Update; undo?: Undo } };
  "checkin.delete.v1": { input: { id: string; expectedMark?: string }; output: { deleted: true; id: string; undo: Undo } };
  "checkin.restore.v1": { input: { id: string }; output: { checkin: Update; undo: Undo } };
  "checkin.widget.latest.v1": { input: Record<string, never>; output: CheckinWidget };
  "checkin.widget.goals.v1": { input: Record<string, never>; output: GoalsWidget };
};
const wayOrNot: Problem = (id, v) => wayProblem(id, v) && askProblem(id, v) && meetProblem(id, v);
const afterKey = (id: string): string => id.slice(2).split("~")[0] ?? "";
/**
 * What waits for this person in a shared project (waits.ts), as far as this device's copy of its rooms knows. The check-ins are read
 * fresh, so what they no longer list is not waited for. Who the person is, is the Portal's word, and it is asked only when
 * something in the copy may be theirs.
 */
async function waitsHere(ctx: WorkerCtx, client: Client, c: Context, newest: Update[], now: number): Promise<Wait[]> {
  const open = (room: string) => openCopy(ctx, c, room).catch(() => null);
  const [way, hand, days, going, kept] = await Promise.all([open(WAY_ROOM), open(HAND_ROOM), open(DAYS_ROOM), open(ROUND_ROOM), client.get<unknown>(keyOf(c, LOOKED)).catch(() => null)]);
  const planned = await days?.read<DaysValue>(id => id === KEY, daysProblem), plan = planned?.find(e => e.id === KEY)?.value, there = (kept as Partial<Looked> | null)?.zone, zone = isTimeZone(there) ? there : plan?.kind === "days" ? plan.zone : "UTC";
  const on = plan?.kind === "days" ? dayNow(plan, now) : undefined, shows = !!on && now >= showsFrom(on, zone);
  const round = (await going?.read<RoundValue>(id => id === ROUND_KEY, roundProblem) as RoundEntry[] | null | undefined)?.find(e => isGoing(e, false, now));
  if (!way?.ids.some(id => /^[qm]:/.test(id)) && !hand?.ids.some(id => id.startsWith("h:")) && !shows && !round) return [];
  const me = bare((await client.request<{ user?: { id?: string } }>("GET", "me")).user?.id);
  if (!me) return [];
  const feed = await readFurther(client, c, newest, list => reachesBack(list, now - RECENT_MS)).catch(() => newest);
  const looked: Looked | null = readLooked(kept, me), names = new Map(written(feed, -Infinity).map(u => [u.who, u.author?.name.trim() ?? ""])), nameOf = (id: string) => names.get(id);
  // What I was asked about, and my own blockers that were brought to a meeting. A key has no "~" in it (wayKey), and after it comes whose entry it is.
  const own = new Set(written(feed, -Infinity).filter(u => u.who === me).flatMap(u => blockersOf(u).map(b => wayKey(me, b.words))));
  const about = new Set(way?.ids.flatMap(id => (id.startsWith("q:") && id.endsWith(`~${me}`)) || (id.startsWith("m:") && own.has(afterKey(id))) ? [afterKey(id)] : []));
  const entries: RoomEntry[] = (about.size && await way?.read<RoomValue>(id => about.has(afterKey(id)), wayOrNot, me)) || [];
  const list = entries.length ? openBlockers(feed, entries, me, nameOf, now).open : [];
  const ended = list.flatMap((b): Ended[] => { const over = b.mine ? whereOf(b, entries, me, nameOf, now).over : undefined; return over ? [{ b, over }] : []; });
  const handed: HandEntry[] = await hand?.read<HandValue>(id => id.startsWith("h:") || (id.startsWith("a:") && id.endsWith(`~${me}`)), handProblem, me) ?? [], today = dayString(now);
  const hands: Handover[] = handoversOf(handed, me, nameOf, today);
  const said = shows ? await days?.read<DaysValue>(id => id === awayId(on.day, me), daysProblem, me) : [];
  const still: CheckinDay | undefined = shows && !said?.some(e => e.by === me) && !written(feed, on.opens).some(u => u.who === me && u.createdAt < on.to) ? on : undefined;
  const day = still && looked?.canWrite && !looked.uncounted && !await isAway(client, c, feed, me, still.day, now) ? still : undefined;
  return waitsOf({ me, now, today, zone, looked, needs: needsOf(list, b => askedOf(b, entries, me, nameOf)), ended, hands, ...(round ? { round } : {}), ...(day ? { day } : {}) });
}
/** Thanks this person has not seen yet, by this device's copy of the project's highlights and what the page showed them last. */
async function thankedHere(ctx: WorkerCtx, client: Client, c: Context): Promise<Thanked | undefined> {
  const copy = await openCopy(ctx, c, GOOD_ROOM);
  // Without any thanks nobody is asked who the person is.
  if (!copy?.ids.some(id => id.startsWith("t:"))) return undefined;
  const me = bare((await client.request<{ user?: { id?: string } }>("GET", "me")).user?.id);
  if (!me) return undefined;
  const since = readSeen((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: keyOf(c, `highlights-seen:${encodeURIComponent(me)}`) }))?.value, Date.now());
  const entries = (await copy.read<HighlightValue>(id => id.startsWith("t:") && !id.endsWith(`~${me}`), highlightProblem) ?? []).filter(e => e.at > since && e.id.endsWith(`~${e.by}`)).flatMap(e => e.value.kind === "thanks" && e.value.to === me ? [{ at: e.at, v: e.value }] : []).sort((a, b) => b.at - a.at);
  const [first] = entries, names = [...new Set(entries.map(e => e.v.name.trim() || "A teammate"))];
  if (!first) return undefined;
  return { title: `${names.length > 2 ? `${names[0]} and ${names.length - 1} others` : names.join(" and ")} thanked you`, words: first.v.text.trim() ? `“${first.v.text.trim()}”` : first.v.line ? `For ${first.v.line}` : "For a check-in", at: first.at };
}
/** Who has what of a teammate who is away, by this device's copy of what they handed over (handList.ts). */
async function handedHere(ctx: WorkerCtx): Promise<HandList> {
  const c = ctx.context as Context, today = dayString(Date.now());
  const copy = personal(c) || !c.project ? null : await openCopy(ctx, c, HAND_ROOM);
  if (!copy) return handList(null, today);
  if (!copy.ids.some(id => id.startsWith("h:"))) return handList([], today);
  const me = bare((await clientFor(ctx).request<{ user?: { id?: string } }>("GET", "me")).user?.id);
  const entries: HandEntry[] | null = await copy.read<HandValue>(() => true, handProblem, me);
  return handList(entries && handoversOf(entries, me, () => undefined, today), today);
}
/** What was marked and thanked for: one's own, or a project's by this device's copy of it (ownHighlights.ts). */
async function highlightsHere(ctx: WorkerCtx, input: HighlightsIn | undefined): Promise<HighlightsOut> {
  const c = ctx.context as Context, client = clientFor(ctx);
  if (personal(c) || !c.project) return listHighlights(await ownMoments(client, c), input);
  const copy = await openCopy(ctx, c, GOOD_ROOM);
  if (!copy) return listHighlights(null, input);
  const [me, feed] = await Promise.all([client.request<{ user?: { id?: string } }>("GET", "me").then(r => bare(r.user?.id)), updates(client, c).catch(() => null)]);
  // The room holds up to 2,000, and one read gives up to 200, so they are read in parts.
  const entries: HighlightEntry[] = [], ids = copy.ids.filter(id => /^[ht]:/.test(id));
  for (let i = 0; i < ids.length; i += READ_CAP) { const some = new Set(ids.slice(i, i + READ_CAP)); entries.push(...await copy.read<HighlightValue>(id => some.has(id), highlightProblem) ?? []); }
  return listHighlights(momentsOf(entries, { feed, me, shared: true, nameOf: () => undefined }), input);
}
/** The goals: one's own, or a project's by this device's copy of its rooms (ownGoals.ts). */
async function goalsHere(ctx: WorkerCtx, input: GoalsIn | undefined): Promise<GoalsOut> {
  const c = ctx.context as Context, client = clientFor(ctx), now = Date.now();
  if (personal(c) || !c.project) { const own = await ownGoals(client, c); return listGoals(own.goals, input, own.seen, now); }
  const [copy, way] = await Promise.all([openCopy(ctx, c, GOALS_ROOM), openCopy(ctx, c, WAY_ROOM).catch(() => null)]);
  if (!copy) return listGoals(null, input, { feed: null, open: null, shared: true }, now);
  const [me, feed, people] = await Promise.all([client.request<{ user?: { id?: string } }>("GET", "me").then(r => bare(r.user?.id)), updatesUntil(client, c, list => reachesBack(list, now - RECENT_MS)).catch(() => null), projectPeople(client, c).catch(() => null)]);
  const entries: GoalEntry[] = [];
  for (let i = 0; i < copy.ids.length; i += READ_CAP) { const some = new Set(copy.ids.slice(i, i + READ_CAP)); entries.push(...await copy.read<GoalsValue>(id => some.has(id), goalsProblem, me) ?? []); }
  const names = new Map(people?.map(p => [p.id, p.name])), nameOf = (id: string) => names.get(id);
  const cleared: RoomEntry[] | null = await way?.read<RoomValue>(id => /^[ch]:/.test(id), wayProblem).catch(() => null) ?? null;
  return listGoals(goalsOf(entries, { feed, me, shared: true, nameOf }), input, { feed, open: feed && cleared ? openBlockers(feed, cleared, me, nameOf, now).open : null, shared: true }, now);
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
async function weeklyHere(ctx: WorkerCtx, client: Client, c: Context): Promise<Weekly[]> {
  try {
    const env: CheckEnv = { client, now: () => Date.now() };
    const ids = (await listCheckIds(env)).slice(0, 20);
    if (!ids.length) return [];
    const keys: string[] = [];
    for (const id of ids) keys.push(checkKv(id), runsKv(id));
    const values = await readKvMany(ctx, keys);
    const out: Weekly[] = [];
    for (const id of ids) {
      const check = (values.get(checkKv(id)) as ProjectCheck | null | undefined) ?? null;
      if (check && checkIsHere(check, c)) {
        const runs = (values.get(runsKv(id)) as CheckRun[] | null | undefined) ?? [];
        out.push({ check, runs });
      }
    }
    return out;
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
  async "checkin.handovers.list.v1"(_input, ctx) { return handedHere(ctx); },
  async "checkin.goals.list.v1"(input, ctx) { return goalsHere(ctx, input); },
  async "checkin.goal.say.v1"(input, ctx) { return sayOwnGoal(clientFor(ctx), ctx.context as Context, input, Date.now(), crypto.randomUUID()); },
  async "checkin.highlights.list.v1"(input, ctx) { return highlightsHere(ctx, input); },
  async "checkin.highlight.set.v1"(input, ctx) { return setOwnHighlight(clientFor(ctx), ctx.context as Context, input); },
  async "checkin.list.v1"(input, ctx) { return listCheckins(clientFor(ctx), ctx.context as Context, input); },
  async "checkin.update.v1"(input, ctx) { return updateOwn(clientFor(ctx), ctx.context as Context, input); },
  async "checkin.delete.v1"(input, ctx) { return deleteCheckin(clientFor(ctx), ctx.context as Context, input); },
  async "checkin.restore.v1"(input, ctx) { return restoreCheckin(clientFor(ctx), ctx.context as Context, input); },
  async "checkin.post.v1"(input, ctx) {
    const update = await post(clientFor(ctx), ctx.context as Context, { done: input.done ?? "", next: input.next ?? "", blockers: input.blockers ?? "", health: input.health });
    await answerReminder(remindEnvFor(ctx), ctx.context as Context, "posted").catch(() => { /* the check-in is posted; a card that stays only asks once more */ });
    return { update };
  },
  async "checkin.remind.set.v1"(input, ctx) { const c = ctx.context as Context; return personal(c) ? setOwnAsked(ctx, c, input) : keepReminder(remindEnvFor(ctx), c, input); },
  async "checkin.remind.off.v1"(_input, ctx) { const c = ctx.context as Context; return personal(c) ? dropOwnAsked(ctx, c) : removeReminder(remindEnvFor(ctx), c); },
  async "checkin.remind.run.v1"(input, ctx) { return runReminder(remindEnvFor(ctx), ctx.context as Context, input); },
  async "checkin.remind.answer.v1"(input, ctx) {
    if (!["write", "later", "posted", "dismissed"].includes(input?.answer)) throw Object.assign(new Error("Answer with write, later, posted or dismissed."), { code: "invalid_input" });
    return answerReminder(remindEnvFor(ctx), ctx.context as Context, input.answer);
  },
  async "checkin.widget.latest.v1"(_input, ctx) {
    // Asked for directly: `guardedInvoke` first reads every action installed, which alone takes most of a widget run's 50 ms.
    const c = ctx.context as Context, client: Client = { ...clientFor(ctx), invoke: <T>(action: string, input: unknown) => ctx.invoke<T>(action, input) }, shared = !personal(c) && !!c.project;
    const [feed, release, weekly] = await Promise.all([updates(client, c), releaseOf(ctx, client, c), weeklyHere(ctx, client, c)]);
    const now = Date.now(), [waits, thanked] = shared ? await Promise.all([waitsHere(ctx, client, c, feed, now).catch(() => []), thankedHere(ctx, client, c).catch(() => undefined)]) : [[], undefined];
    return checkinWidget({ feed, shared, waits, ...(thanked ? { thanked } : {}), weekly, release, now });
  },
  async "checkin.widget.goals.v1"(_input, ctx) {
    const c = ctx.context as Context, now = Date.now();
    return goalsWidget(await goalsHere(ctx, undefined), { shared: !personal(c) && !!c.project, today: dayString(now), now });
  },
});
