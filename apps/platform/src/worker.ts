// The platform's capabilities as plain actions, so an agent reaches them through the dispatcher (rules, approvals, activity log).
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { CAPABILITY_GUIDE, capabilityGuide, type CapabilityGuide, type LauncherChange, type LauncherSettings, type LauncherShownList } from "@mini/types";
import { REMINDER_ACTION, REMINDER_PREFIX, STORE_PREFIX, bareKey, bounded, clip, coded, commandRun, modelAnswer, newProject, projectPackages, projectRun, projectTry, reminderAgain, reminderAt, reminderDue, reminderId, reminderWait, reminderWhen, skipOf, stillSkipping, type Skip, type Again, shortenRequest, storeKey, storeValue, trialReady, webRequest } from "./core";
import { logAnswer, logPlan, type LogAsk, noProject } from "./commits";
import { notForOtherApps } from "./teamCallers";
import { joinDiscussion, listItems, readDiscussion, type Asked, type TeamDiscussion, type TeamItems, type TeamQuestion } from "./team";
import { readAbout, type ReminderAbout } from "@mini/types/reminderAbout";
import { nextMoment } from "@mini/types/reminderDays";
import { remindersWidget } from "./remindersWidget";
import { itemsFind, itemsLink, itemsLinked, itemsUnlink, type AskedItem, type Found, type Linked, type Made } from "./linkedItems";
import { teamItem, type TeamItemAnswer } from "./teamItem";
import { CLOCK_KEY, cityOf, readCities, withCity, withoutCity, worldClock, type City } from "./worldClock";
import { explainWord, teamKnows, type Explained, type TeamKnows } from "./teamKnows";
import { teamPeople, type TeamPeople } from "./teamPeople";
import { answerQuestion, askQuestion, closeQuestion, reopenQuestion, teamQuestions, type TeamQuestions } from "./teamQuestion";
import { correctMessage, sendMessage, takeBackMessage, teamMessages, type TeamMessages } from "./teamMessages";
import { waitForAnswer, type TeamAnswer } from "./teamWait";
import { askAbout, teamWaiting, type Waiting } from "./teamWaiting";
import { recap, type TeamRecap } from "./teamRecap";
import { teamScreen } from "./teamScreen";
import type { LauncherAnswer } from "@mini/types/launcher";
import { searchTeam, type TeamFound } from "./teamSearch";
import { callOffMeeting, moveMeeting, type CalledOff, type Moved } from "./teamMeetingChange";
import { answerMeeting, teamMeetings, type Answered, type Meetings } from "./teamMeetings";
import { invite, teamTimes, type Invited, type TimesFound } from "./teamTimes";
import { noteForAway, type Noted } from "./teamCover";
import { addGoal, linkGoal, teamGoals, type TeamGoals } from "./teamGoals";
import { clearStatus, setStatus, type StatusSet } from "./teamStatus";
import { decide, finish, handOver, keepOnShelf, reply, takeOffShelf, undecide, type ItemInput } from "./teamWrite";

type Empty = Record<string, never>;
type Json = Record<string, unknown>;
type Reminder = { id: string; text: string; when: string; nextAt: number | null; /** How it repeats, as `set` takes it. */ every?: string; daily?: string; days?: number[]; /** With a moment: again each month or year, on this day of the month. */ repeats?: "month" | "year"; day?: number; timeZone?: string; /** Its next time was left out, and `nextAt` is the one after it. */ skipped?: true; /** What it is about, to open again. */ about?: ReminderAbout };

type ProgramInput = { command: string; args?: string[]; cwd?: string; timeoutMs?: number };
type Ran = { code: number | null; stdout: string; stderr: string; timedOut: boolean; truncated: boolean };
type ProgramOutput = Ran & { putBack?: string[]; note?: string };
type Process = { code: number | null; stdout?: string; stderr?: string; timedOut?: boolean; truncated?: { stdout?: boolean; stderr?: boolean } };
const ran = (r: Process): Ran => {
  const out = clip(r.stdout ?? ""), err = clip(r.stderr ?? "");
  return { code: r.code ?? null, stdout: out.text, stderr: err.text, timedOut: r.timedOut === true, truncated: out.truncated || err.truncated || r.truncated?.stdout === true || r.truncated?.stderr === true };
};

export type Actions = {
  "platform.guide.v1": { input: { capability?: string }; output: { capabilities: CapabilityGuide[] } };
  "platform.web.fetch.v1": { input: { method?: string; url: string; headers?: Record<string, string>; body?: string }; output: { status: number; headers: Json; body: string; truncated: boolean; binary: boolean } };
  "platform.command.run.v1": { input: ProgramInput; output: ProgramOutput };
  "platform.command.online.v1": { input: ProgramInput; output: ProgramOutput };
  "platform.command.outside.v1": { input: ProgramInput; output: ProgramOutput };
  "platform.project.new.v1": { input: { name: string; title?: string; stack: string }; output: { folder: string; files: string; readme: string } };
  "platform.project.run.v1": { input: { folder: string; command: string; args?: string[]; timeoutMs?: number }; output: Ran };
  "platform.project.packages.v1": { input: { folder: string; packages?: string[] }; output: Ran };
  "platform.project.language.v1": { input: { language: "node" | "python" }; output: { ready: boolean; label: string; version: string } };
  "platform.project.try.v1": { input: { folder: string; keep?: boolean; stop?: boolean }; output: { running: boolean; url?: string; version?: string; note?: string } };
  "platform.git.status.v1": { input: Empty; output: Json };
  "platform.git.diff.v1": { input: { staged?: boolean; paths?: string[]; stat?: boolean }; output: Json };
  "platform.git.log.v1": { input: LogAsk; output: Json };
  "platform.git.commit.v1": { input: { message: string; paths?: string[]; all?: boolean }; output: Json };
  "platform.notify.v1": { input: { text: string }; output: { shown: boolean } };
  "platform.store.get.v1": { input: { key: string }; output: { key: string; value: unknown; found: boolean } };
  "platform.store.list.v1": { input: { prefix?: string }; output: { keys: string[] } };
  "platform.store.set.v1": { input: { key: string; value: unknown }; output: { saved: boolean } };
  "platform.store.delete.v1": { input: { key: string }; output: { deleted: boolean } };
  "platform.model.list.v1": { input: Empty; output: Json };
  "platform.model.ask.v1": { input: { prompt: string; system?: string; maxTokens?: number; model?: string }; output: { answer: string } };
  "platform.text.shorten.v1": { input: { text: string; level?: string; kind?: string }; output: { text: string; level: string; words: number; sourceWords: number; unchanged: boolean } };
  "platform.activity.recent.v1": { input: { limit?: number }; output: { items: unknown[] } };
  "platform.launcher.get.v1": { input: Empty; output: { settings: LauncherSettings; commands: Json[] } };
  "platform.launcher.update.v1": { input: { changes: LauncherChange[] }; output: { settings: LauncherSettings } };
  "platform.launcher.open.v1": { input: { row?: string; query?: string }; output: { shown: boolean } };
  "platform.launcher.show.v1": { input: LauncherShownList; output: { shown: boolean } };
  "platform.reminder.set.v1": { input: { id?: string; text: string; at?: string; inMinutes?: number; every?: string; daily?: string; days?: number[]; tzOffsetMinutes?: number; repeats?: "month" | "year"; day?: number; timeZone?: string; skip?: boolean; about?: ReminderAbout }; output: Reminder & { /** It was there already, so nothing was added. */ already?: true; undo?: Undo | null } };
  "platform.reminder.list.v1": { input: Empty; output: { reminders: Reminder[] } };
  "platform.widget.reminders.v1": { input: Empty; output: ReturnType<typeof remindersWidget> };
  "platform.reminder.remove.v1": { input: { id: string }; output: { removed: boolean; undo?: Undo } };
  "platform.widget.clock.v1": { input: Empty; output: ReturnType<typeof worldClock> };
  "platform.clock.add.v1": { input: { city: string; label?: string; first?: boolean; at?: number }; output: { cities: City[] } };
  "platform.clock.remove.v1": { input: { zone: string; label?: string }; output: { cities: City[] } };
  "platform.reminder.fire.v1": { input: { id: string; due?: boolean }; output: { shown: boolean } };
  "platform.items.linked.v1": { input: AskedItem; output: Linked };
  "platform.items.find.v1": { input: { query: string; app?: string; limit?: number }; output: Found };
  "platform.items.link.v1": { input: { item: AskedItem; to: AskedItem[] }; output: Made };
  "platform.items.unlink.v1": { input: { ids: string[] }; output: Awaited<ReturnType<typeof itemsUnlink>> };
  "platform.team.items.v1": { input: { show?: string; person?: string; limit?: number }; output: TeamItems };
  "platform.team.item.v1": { input: { link?: string; app?: string; key?: string; messages?: number }; output: TeamItemAnswer };
  "platform.team.people.v1": { input: { limit?: number }; output: TeamPeople };
  "platform.team.recap.v1": { input: { since?: string; hours?: number; person?: string }; output: TeamRecap };
  "platform.team.search.v1": { input: { query: string; person?: string; limit?: number }; output: TeamFound };
  "platform.team.screen.v1": { input: { query?: string; filter?: string }; output: LauncherAnswer };
  "platform.team.discussion.read.v1": { input: Asked & { limit?: number; before?: number }; output: TeamDiscussion };
  "platform.team.discussion.join.v1": { input: Asked; output: { joined: boolean } };
  "platform.team.discussion.reply.v1": { input: ItemInput & { text: string; mention?: string[]; replyTo?: number; answering?: string }; output: { sent: true; seq: number; notReached?: string[]; note?: string } };
  "platform.team.discussion.decide.v1": { input: ItemInput & { text: string; seq?: number; was?: string }; output: { changed: boolean; seq?: number; note?: string } };
  "platform.team.discussion.undecide.v1": { input: ItemInput & { text: string; seq: number }; output: { changed: boolean; note?: string } };
  "platform.team.questions.v1": { input: { show?: string; limit?: number }; output: TeamQuestions };
  "platform.team.question.ask.v1": { input: ItemInput & { text: string; answers: string[]; several?: boolean; closes?: string }; output: { asked: true; seq: number; note?: string } };
  "platform.team.question.answer.v1": { input: ItemInput & { seq: number; text: string; pick: string[] }; output: { changed: boolean; question: TeamQuestion; note?: string } };
  "platform.team.messages.v1": { input: { with?: string; conversation?: string; limit?: number; before?: number }; output: TeamMessages };
  "platform.team.message.send.v1": { input: { to: string; conversation?: string; text: string; mention?: string[]; replyTo?: number; answering?: string }; output: { sent: true; to: string; conversation: string; seq: number } };
  "platform.team.message.correct.v1": { input: { to: string; conversation?: string; app?: string; key?: string; seq: number; was: string; text: string; mention?: string[] }; output: { changed: boolean; seq: number } };
  "platform.team.message.takeback.v1": { input: { to: string; conversation?: string; app?: string; key?: string; seq: number; was: string }; output: { changed: boolean; seq: number } };
  "platform.team.waiting.v1": { input: { person?: string; people?: string[]; limit?: number }; output: Waiting };
  "platform.team.task.ask.v1": { input: { task: string; title: string; to: string; text: string }; output: { asked: true; to: string; after: number } };
  "platform.team.wait.v1": { input: { conversation?: string; app?: string; key?: string; task?: string; after: number; people?: number; from?: string; seconds?: number }; output: TeamAnswer };
  "platform.team.question.close.v1": { input: ItemInput & { seq: number; text: string }; output: { changed: boolean; question: TeamQuestion; note?: string } };
  "platform.team.question.reopen.v1": { input: ItemInput & { seq: number; text: string; closes?: string }; output: { changed: boolean; question: TeamQuestion; note?: string } };
  "platform.team.item.handover.v1": { input: ItemInput & { to: string; note?: string }; output: { to: string; told: boolean; note?: string } };
  "platform.team.item.done.v1": { input: ItemInput & { note?: string }; output: { changed: boolean; note?: string } };
  "platform.team.discussion.resolve.v1": { input: ItemInput & { note?: string }; output: { changed: boolean; note?: string } };
  "platform.team.shelf.keep.v1": { input: ItemInput & { note?: string }; output: { kept: boolean; note?: string } };
  "platform.team.shelf.remove.v1": { input: ItemInput; output: { removed: boolean } };
  "platform.team.words.read.v1": { input: { about?: string; limit?: number }; output: TeamKnows };
  "platform.team.words.explain.v1": { input: { title: string; text: string }; output: Explained };
  "platform.team.status.set.v1": { input: { text: string; until: string; cover?: string; note?: string }; output: StatusSet };
  "platform.team.cover.note.v1": { input: { to: string; text: string }; output: Noted };
  "platform.team.goals.v1": { input: { limit?: number }; output: TeamGoals };
  "platform.team.goal.add.v1": { input: { title: string; due?: string; work?: string[] }; output: { added: true; goal: string; done: number; total: number } };
  "platform.team.goal.link.v1": { input: { goal: string; title: string; work: string[] }; output: { linked: number; goal: string; done: number; total: number } };
  "platform.team.times.v1": { input: { people: string[]; minutes?: number; from?: string }; output: TimesFound };
  "platform.team.meeting.invite.v1": { input: { to: string[]; title: string; start: string; minutes: number; note?: string; anyway?: boolean }; output: Invited };
  "platform.team.meetings.v1": { input: { show?: "all" | "asks"; person?: string; days?: number; limit?: number }; output: Meetings };
  "platform.team.meeting.answer.v1": { input: { event: string; title: string; start: string; answer: string; note?: string }; output: Answered };
  "platform.team.meeting.move.v1": { input: { event: string; title: string; to: string[]; was: string; start: string; minutes: number; anyway?: boolean }; output: Moved };
  "platform.team.meeting.cancel.v1": { input: { event: string; title: string; to: string[]; start: string; onlyThisTime?: boolean }; output: CalledOff };
  "platform.team.status.clear.v1": { input: Record<string, never>; output: { cleared: true; coverEnded?: string; workspaces: string[]; notReached?: string[] } };
};

type Schedule = { id: string; action: string; describe?: string; nextAt?: number | null; tzOffsetMinutes?: number; input?: { id?: string } };
const text = (v: unknown, what: string, max: number): string => {
  if (typeof v !== "string" || !v.trim()) throw coded("invalid_input", `${what} is required.`);
  if (v.length > max) throw coded("invalid_input", `${what} is longer than ${max} characters.`);
  return v;
};
const scheduleId = (id: string) => `reminder-${id}`;
type Kept = { text?: string; /** A one-time reminder: its moment, unix ms. */ at?: number; /** One that repeats: as it was asked for. */ every?: string; daily?: string; days?: number[]; tzOffsetMinutes?: number; /** With `at`, its next time. */ again?: Again; /** With `every` or `daily`: the one time it does not show. */ skip?: Skip; about?: ReminderAbout };
const repeats = (k: { every?: string; daily?: string; days?: number[] } | null | undefined) => ({ ...(k?.every ? { every: k.every } : {}), ...(k?.daily ? { daily: k.daily } : {}), ...(k?.daily && k.days ? { days: k.days } : {}) });
/** A reminder's words, short enough for a line about it. */
const nameOf = (t: string) => ([...t].length > 40 ? `${[...t].slice(0, 39).join("").trimEnd()}…` : t);
type Undo = { action: string; input: Record<string, unknown>; title: string };
/** A moment written with its own distance from UTC, which is how a reminder that comes again says what time of day it means. */
const written = (at: number, ahead: number) => `${new Date(at + ahead * 60_000).toISOString().slice(0, 19)}${ahead < 0 ? "-" : "+"}${String(Math.floor(Math.abs(ahead) / 60)).padStart(2, "0")}:${String(Math.abs(ahead) % 60).padStart(2, "0")}`;
/** Puts a reminder back as it was. Not a daily one from before its distance from UTC was kept: it would come at another time. */
const asItWas = (id: string, k: Kept | null | undefined): Undo | undefined => (!k?.text || (k.at === undefined && !k.every && (!k.daily || k.tzOffsetMinutes === undefined)) ? undefined : {
  action: "platform.reminder.set.v1", title: `Bring back “${nameOf(k.text)}”`,
  input: {
    id, text: k.text, ...(k.at === undefined ? { ...repeats(k), ...(k.daily ? { tzOffsetMinutes: k.tzOffsetMinutes } : {}) } : { at: written(k.at, typeof k.again?.zone === "number" ? k.again.zone : 0) }),
    ...(k.again ? { repeats: k.again.repeats, day: k.again.day, ...(typeof k.again.zone === "string" ? { timeZone: k.again.zone } : {}) } : {}), ...(k.skip && k.skip.at > Date.now() ? { skip: true } : {}), ...(k.about ? { about: k.about } : {}),
  },
});
/** A reminder for a moment, as it is answered: once, or with how it comes again. */
const forMoment = (id: string, words: string, at: number, again?: Again | null, about?: ReminderAbout): Reminder => ({
  id, text: words, when: again ? `Every ${again.repeats}` : "Once", nextAt: at,
  ...(again ? { repeats: again.repeats, day: again.day, ...(typeof again.zone === "string" ? { timeZone: again.zone } : {}) } : {}),
  ...(about ? { about } : {}),
});
/** Set the timer of a one-time reminder. A moment missed while Mini was closed is shown when it is open again. */
const waitFor = (ctx: WorkerCtx, id: string, words: string, at: number) =>
  ctx.cap("schedule", "set", { id: scheduleId(id), action: REMINDER_ACTION, input: { id }, label: words.slice(0, 80), every: reminderWait(at, Date.now()), catchUp: true });

async function remindersOf(ctx: WorkerCtx): Promise<Reminder[]> {
  const r = await ctx.cap<{ schedules?: Schedule[] }>("schedule", "list", {});
  const reminders: Reminder[] = [];
  for (const s of r.schedules ?? []) {
    const id = s.input?.id;
    if (s.action !== REMINDER_ACTION || !id) continue;
    const kept = await ctx.cap<{ value: Kept | null }>("storage.kv", "get", { key: REMINDER_PREFIX + id });
    const at = kept.value?.at, skip = kept.value?.skip, left = typeof s.nextAt === "number" && stillSkipping(skip, s.nextAt) ? { nextAt: skip.next, skipped: true as const } : {};
    reminders.push(at ? forMoment(id, kept.value?.text ?? "", at, kept.value?.again, readAbout(kept.value?.about)) : { id, text: kept.value?.text ?? "", when: s.describe ?? "", nextAt: s.nextAt ?? null, ...left, ...repeats(kept.value), ...(readAbout(kept.value?.about) ? { about: readAbout(kept.value?.about) } : {}) });
  }
  return reminders;
}

/** The reminder that is there with these words for this time. `slack`: how far apart two moments counted from now may be. */
async function alreadySet(ctx: WorkerCtx, asked: Kept, slack: number): Promise<Reminder | undefined> {
  const how = (k: Kept) => JSON.stringify([k.text, k.every, k.daily, k.days, k.tzOffsetMinutes, k.again && [k.again.repeats, k.again.day, k.again.zone], readAbout(k.about)]);
  for (const r of await remindersOf(ctx)) {
    if (r.text !== asked.text) continue;
    const { value } = await ctx.cap<{ value: Kept | null }>("storage.kv", "get", { key: REMINDER_PREFIX + r.id });
    if (value && how(value) === how(asked) && (asked.at === undefined ? value.at === undefined : value.at !== undefined && Math.abs(value.at - asked.at) <= slack)) return r;
  }
  return undefined;
}

const citiesOf = async (ctx: WorkerCtx): Promise<City[]> => readCities((await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: CLOCK_KEY })).value);

/** In the window, and as the computer's own notification when Mini is not in front: a reminder nobody sees is no reminder. */
const tell = (ctx: WorkerCtx, words: string, about?: ReminderAbout) => ctx.cap("notify", "toast", { text: `Reminder: ${words}`, deliver: true, ...(about ? { view: { viewId: "reminder", params: { about } } } : {}) });

async function program(ctx: WorkerCtx, op: "runClosed" | "runOnline" | "run", input: ProgramInput): Promise<ProgramOutput> {
  const r = await ctx.cap<Process & { putBack?: string[]; note?: string }>("host.process", op, commandRun(input));
  return { ...ran(r), ...(r.putBack?.length ? { putBack: r.putBack, ...(r.note ? { note: r.note } : {}) } : {}) };
}

export default defineWorker<Actions>(notForOtherApps({
  async "platform.guide.v1"(input) {
    if (input.capability == null || input.capability === "") return { capabilities: Object.values(CAPABILITY_GUIDE) };
    const one = capabilityGuide(input.capability);
    if (!one) throw coded("invalid_input", `There is no capability ${input.capability}. The capabilities are: ${Object.keys(CAPABILITY_GUIDE).join(", ")}.`);
    return { capabilities: [one] };
  },

  async "platform.web.fetch.v1"(input, ctx) {
    const r = await ctx.cap<{ status: number; headers?: Json; body?: string; bodyBase64?: string }>("net.fetch", "request", webRequest(input));
    const body = clip(r.body ?? "");
    return { status: r.status, headers: r.headers ?? {}, body: body.text, truncated: body.truncated, binary: r.body == null && r.bodyBase64 != null };
  },

  // One action for each reach, so a yes to the narrow one never covers a wider one.
  "platform.command.run.v1": (input, ctx) => program(ctx, "runClosed", input),
  "platform.command.online.v1": (input, ctx) => program(ctx, "runOnline", input),
  "platform.command.outside.v1": (input, ctx) => program(ctx, "run", input),

  // An app (docs/design/advanced-apps.md) as a folder of files, built the way a coding agent works.
  async "platform.project.new.v1"(input, ctx) {
    const p = newProject(input);
    const r = ran(await ctx.cap<Process>("host.process", "run", { command: "mini", args: ["app", "new", p.name, "--stack", p.stack, "--title", p.title], timeoutMs: 30_000 }));
    if (r.code !== 0) throw coded("invalid_input", (r.stderr || r.stdout).trim() || "The project could not be made.");
    const readme = await ctx.cap<Process>("host.process", "run", { command: "cat", args: [`${p.name}/README.md`] });
    return { folder: p.name, files: r.stdout, readme: readme.stdout ?? "" };
  },
  async "platform.project.run.v1"(input, ctx) {
    return ran(await ctx.cap<Process>("host.process", "confined", projectRun(input)));
  },
  async "platform.project.packages.v1"(input, ctx) {
    return ran(await ctx.cap<Process>("host.process", "confined", projectPackages(input)));
  },

  async "platform.project.language.v1"(input, ctx) {
    if (input.language !== "node" && input.language !== "python") throw coded("invalid_input", "language must be node or python.");
    return ctx.cap("host.process", "runtime", { name: input.language });
  },
  async "platform.project.try.v1"(input, ctx) {
    const start = projectTry(input), key = `trial:${start.cwd}`;
    // One trial of a project at a time: the last one ends before the next starts, so it always shows the newest build.
    const last = (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value;
    if (typeof last === "string") {
      await ctx.cap("host.process", "kill", { taskId: last }).catch(() => undefined);
      await ctx.cap("storage.kv", "delete", { key });
    }
    if (input.stop === true) return { running: false };
    const { taskId } = await ctx.cap<{ taskId: string }>("host.process", "confinedStart", start);
    await ctx.cap("storage.kv", "set", { key, value: taskId });
    for (let i = 0; i < 80; i++) {
      const [{ data }, { state }] = await Promise.all([ctx.cap<{ data: string }>("host.process", "read", { taskId }), ctx.cap<{ state: string }>("host.process", "status", { taskId })]);
      const ready = trialReady(data);
      if (ready) return { running: true, ...ready, note: "Open it with browser.check_url.v1, then use it as a person would: click, type, and look at the picture after each step. It is empty, apart from the person's own Mini, and ends after two hours." };
      if (state !== "running") throw coded("invalid_input", `The app did not start:\n${clip(data).text.trim()}`);
      await new Promise((done) => setTimeout(done, 250));
    }
    await ctx.cap("host.process", "kill", { taskId });
    throw coded("invalid_input", "The app did not start in 20 seconds.");
  },

  async "platform.git.status.v1"(_input, ctx) {
    return ctx.cap<Json>("host.git", "status", {});
  },
  async "platform.git.diff.v1"(input, ctx) {
    const r = await ctx.cap<Json>("host.git", "diff", { staged: input.staged === true, stat: input.stat === true, ...(input.paths?.length ? { paths: input.paths } : {}) });
    if (typeof r.patch === "string") { const c = clip(r.patch); return { ...r, patch: c.text, truncated: r.truncated === true || c.truncated }; }
    return r;
  },
  async "platform.git.log.v1"(input, ctx) {
    const plan = logPlan(input, Date.now());
    return logAnswer(await ctx.cap<Json>("host.git", "log", { limit: plan.ask }).catch((e: unknown) => { throw noProject(e); }), plan);
  },
  async "platform.git.commit.v1"(input, ctx) {
    const message = text(input.message, "A commit message", 5000);
    const paths = input.paths ?? [];
    if (paths.length && input.all) throw coded("invalid_input", "Give either paths or all, not both.");
    if (paths.length) await ctx.cap("host.git", "stage", { paths });
    return ctx.cap<Json>("host.git", "commit", input.all ? { message, all: true } : { message });
  },

  async "platform.notify.v1"(input, ctx) {
    await ctx.cap("notify", "toast", { text: text(input.text, "The message", 300) });
    return { shown: true };
  },

  async "platform.store.get.v1"(input, ctx) {
    const r = await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: storeKey(input.key) });
    return { key: input.key, value: r.value ?? null, found: r.value != null };
  },
  async "platform.store.list.v1"(input, ctx) {
    const r = await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: STORE_PREFIX + (typeof input.prefix === "string" ? input.prefix : "") });
    return { keys: (r.keys ?? []).map(bareKey) };
  },
  async "platform.store.set.v1"(input, ctx) {
    await ctx.cap("storage.kv", "set", { key: storeKey(input.key), value: storeValue(input.value) });
    return { saved: true };
  },
  async "platform.store.delete.v1"(input, ctx) {
    await ctx.cap("storage.kv", "delete", { key: storeKey(input.key) });
    return { deleted: true };
  },

  async "platform.model.list.v1"(_input, ctx) {
    return ctx.cap<Json>("model", "models", {});
  },
  async "platform.model.ask.v1"(input, ctx) {
    const args: Json = { messages: [{ role: "user", content: text(input.prompt, "A prompt", 100_000) }], maxTokens: bounded(input.maxTokens, 800, 1, 4000) };
    if (input.system) args.system = text(input.system, "The system text", 20_000);
    if (input.model) args.model = text(input.model, "The model", 200);
    return { answer: modelAnswer(await ctx.cap("model", "complete", args)) };
  },

  async "platform.text.shorten.v1"(input, ctx) {
    const req = shortenRequest(input);
    const r = await ctx.cap<{ text?: string; level?: string; words?: number; sourceWords?: number; unchanged?: boolean }>("condense", "text", req);
    return { text: r.text ?? "", level: r.level ?? req.level, words: r.words ?? 0, sourceWords: r.sourceWords ?? 0, unchanged: r.unchanged === true };
  },

  async "platform.activity.recent.v1"(input, ctx) {
    const r = await ctx.cap<{ items?: unknown[] } | unknown[]>("activity.read", "list", { limit: bounded(input.limit, 20, 1, 100) });
    return { items: Array.isArray(r) ? r : r.items ?? [] };
  },

  // The host checks every change and says who made a command (CONTRACT § 3.17), so nothing is repeated here.
  async "platform.launcher.get.v1"(_input, ctx) {
    return ctx.cap("shell.launcher", "get", {});
  },
  async "platform.launcher.update.v1"(input, ctx) {
    return ctx.cap("shell.launcher", "update", { changes: input.changes });
  },
  async "platform.launcher.open.v1"(input, ctx) {
    await ctx.cap("shell.launcher", "open", { row: input.row, query: input.query });
    return { shown: true };
  },
  async "platform.launcher.show.v1"(input, ctx) {
    await ctx.cap("shell.launcher", "show", { title: input.title, note: input.note, items: input.items });
    return { shown: true };
  },

  async "platform.reminder.set.v1"(input, ctx) {
    const words = text(input.text, "The reminder text", 300);
    if (input.at && input.inMinutes !== undefined) throw coded("invalid_input", "Say when only once: at or inMinutes.");
    const first = input.inMinutes === undefined ? reminderAt(input.at, Date.now()) : Date.now() + bounded(input.inMinutes, 5, 1, 1440) * 60_000;
    if (first !== null && (input.every || input.daily)) throw coded("invalid_input", "Say when only once: at, every or daily.");
    const again = reminderAgain(input, first);
    if (input.skip === true && first !== null && again?.repeats !== "month") throw coded("invalid_input", "skip goes with every, daily or a reminder for every month.");
    // One for every month is kept by its next moment, so leaving that out is moving it on by one.
    const at = first !== null && again && input.skip === true ? nextMoment(first, again.repeats, again.zone, first, again.day, again.minute) : first;
    const when = at === null ? reminderWhen(input) : null;
    const about = readAbout(input.about);
    if (input.about != null && !about) throw coded("invalid_input", "about is what the reminder opens: the app, and its params or a web address.");
    const value: Kept = { text: words, ...(about ? { about } : {}), ...(at === null ? { ...repeats(when), ...(when?.tzOffsetMinutes === undefined ? {} : { tzOffsetMinutes: when.tzOffsetMinutes }) } : { at, ...(again ? { again } : {}) }) };
    // Asked for again with the same words for the same time: one is enough, and the answer is the one that is there.
    const same = input.id || input.skip === true ? undefined : await alreadySet(ctx, value, input.inMinutes === undefined ? 0 : 60_000);
    if (same) return { ...same, already: true, undo: null };
    const id = reminderId(input.id, Date.now());
    const was = input.id ? (await ctx.cap<{ value?: Kept | null }>("storage.kv", "get", { key: REMINDER_PREFIX + id })).value : null;
    const back = was?.text ? asItWas(id, was) : { action: "platform.reminder.remove.v1", input: { id }, title: `Take off “${nameOf(words)}”` };
    const undo = back ? { undo: back } : {};
    await ctx.cap("storage.kv", "set", { key: REMINDER_PREFIX + id, value });
    if (at !== null) {
      await waitFor(ctx, id, words, at);
      return { ...forMoment(id, words, at, again, about), ...undo };
    }
    const r = await ctx.cap<{ schedule?: Schedule }>("schedule", "set", { id: scheduleId(id), action: REMINDER_ACTION, input: { id }, label: words.slice(0, 80), ...when });
    // Set again with the same times, the host keeps its next one: that is the one left out.
    const due = r.schedule?.nextAt, skip = input.skip === true && when && typeof due === "number" ? skipOf(when, due, when.tzOffsetMinutes ?? r.schedule?.tzOffsetMinutes ?? 0) : null;
    if (skip) await ctx.cap("storage.kv", "set", { key: REMINDER_PREFIX + id, value: { ...value, skip } });
    return { id, text: words, when: r.schedule?.describe ?? when?.every ?? when?.daily ?? "", nextAt: skip?.next ?? due ?? null, ...(skip ? { skipped: true as const } : {}), ...repeats(when), ...(about ? { about } : {}), ...undo };
  },
  async "platform.reminder.list.v1"(_input, ctx) {
    return { reminders: await remindersOf(ctx) };
  },
  async "platform.widget.reminders.v1"(_input, ctx) {
    return remindersWidget(await remindersOf(ctx));
  },
  async "platform.widget.clock.v1"(_input, ctx) {
    return worldClock(await citiesOf(ctx));
  },
  async "platform.clock.add.v1"(input, ctx) {
    const city = cityOf(text(input.city, "The city", 80)), label = typeof input.label === "string" ? input.label.replace(/\s+/g, " ").trim().slice(0, 40) : "";
    const place = input.first === true ? 0 : Number.isSafeInteger(input.at) && Number(input.at) >= 0 ? input.at : undefined;
    const cities = withCity(await citiesOf(ctx), label ? { ...city, label } : city, place, !!label);
    await ctx.cap("storage.kv", "set", { key: CLOCK_KEY, value: cities });
    return { cities };
  },
  async "platform.clock.remove.v1"(input, ctx) {
    const cities = withoutCity(await citiesOf(ctx), text(input.zone, "The time zone", 64), input.label);
    await ctx.cap("storage.kv", "set", { key: CLOCK_KEY, value: cities });
    return { cities };
  },
  async "platform.reminder.remove.v1"(input, ctx) {
    const id = reminderId(text(input.id, "The reminder id", 40), 0);
    const was = await ctx.cap<{ value: Kept | null }>("storage.kv", "get", { key: REMINDER_PREFIX + id });
    const r = await ctx.cap<{ removed?: boolean }>("schedule", "remove", { id: scheduleId(id) });
    await ctx.cap("storage.kv", "delete", { key: REMINDER_PREFIX + id });
    const undo = r.removed === true ? asItWas(id, was?.value) : undefined;
    return { removed: r.removed === true, ...(undo ? { undo } : {}) };
  },
  async "platform.reminder.fire.v1"(input, ctx) {
    const id = reminderId(text(input.id, "The reminder id", 40), 0);
    const kept = await ctx.cap<{ value: Kept | null }>("storage.kv", "get", { key: REMINDER_PREFIX + id });
    if (!kept.value?.text) return { shown: false };
    const { text: words, at, again } = kept.value, about = readAbout(kept.value.about);
    // Only the timer moves a one-time reminder on: shown by hand, it still comes at its time.
    const timer = ctx.actor.kind === "app";
    if (at && timer && !reminderDue(at, Date.now())) {
      await waitFor(ctx, id, words, at);
      return { shown: false };
    }
    if (timer && stillSkipping(kept.value.skip, Date.now())) return { shown: false };
    // An open window counts a timer down to the second and says when it is over; it moves a reminder on only once its time has come.
    const over = timer || (input.due === true && !!at && at <= Date.now() + 1_000);
    if (input.due === true && !over) return { shown: false };
    if (!at || !over) {
      await tell(ctx, words, about);
      return { shown: true };
    }
    // Two windows and the timer can all come for it: the one that takes it off is the one that shows it.
    const gone = await ctx.cap<{ removed?: boolean } | null>("schedule", "remove", { id: scheduleId(id) });
    if (gone?.removed === false) return { shown: false };
    try {
      await tell(ctx, words, about);
    } catch (e) {
      await waitFor(ctx, id, words, Date.now());
      throw e;
    }
    if (again) {
      // Months it missed while Mini was closed are one reminder, not one each.
      const next = nextMoment(at, again.repeats, again.zone, Date.now(), again.day, again.minute);
      await ctx.cap("storage.kv", "set", { key: REMINDER_PREFIX + id, value: { text: words, at: next, again, ...(about ? { about } : {}) } });
      await waitFor(ctx, id, words, next);
      return { shown: true };
    }
    await ctx.cap("storage.kv", "delete", { key: REMINDER_PREFIX + id });
    return { shown: true };
  },

  "platform.team.items.v1": (input, ctx) => listItems(ctx, input),
  "platform.team.item.v1": (input, ctx) => teamItem(ctx, input),
  "platform.items.linked.v1": (input, ctx) => itemsLinked(ctx, input),
  "platform.items.find.v1": (input, ctx) => itemsFind(ctx, input),
  "platform.items.link.v1": (input, ctx) => itemsLink(ctx, input),
  "platform.items.unlink.v1": (input, ctx) => itemsUnlink(ctx, input),
  "platform.team.people.v1": (input, ctx) => teamPeople(ctx, input),
  "platform.team.words.read.v1": (input, ctx) => teamKnows(ctx, input),
  "platform.team.words.explain.v1": (input, ctx) => explainWord(ctx, input),
  "platform.team.recap.v1": (input, ctx) => recap(ctx, input),
  "platform.team.search.v1": (input, ctx) => searchTeam(ctx, input),
  "platform.team.screen.v1": (input, ctx) => teamScreen(ctx, input),
  "platform.team.discussion.read.v1": (input, ctx) => readDiscussion(ctx, input),
  "platform.team.discussion.join.v1": (input, ctx) => joinDiscussion(ctx, input),
  "platform.team.discussion.reply.v1": (input, ctx) => reply(ctx, input),
  "platform.team.discussion.decide.v1": (input, ctx) => decide(ctx, input),
  "platform.team.discussion.undecide.v1": (input, ctx) => undecide(ctx, input),
  "platform.team.questions.v1": (input, ctx) => teamQuestions(ctx, input),
  "platform.team.question.ask.v1": (input, ctx) => askQuestion(ctx, input),
  "platform.team.question.answer.v1": (input, ctx) => answerQuestion(ctx, input),
  "platform.team.messages.v1": (input, ctx) => teamMessages(ctx, input),
  "platform.team.message.send.v1": (input, ctx) => sendMessage(ctx, input),
  "platform.team.message.correct.v1": (input, ctx) => correctMessage(ctx, input),
  "platform.team.message.takeback.v1": (input, ctx) => takeBackMessage(ctx, input),
  "platform.team.waiting.v1": (input, ctx) => teamWaiting(ctx, input),
  "platform.team.task.ask.v1": (input, ctx) => askAbout(ctx, input),
  "platform.team.wait.v1": (input, ctx) => waitForAnswer(ctx, input),
  "platform.team.question.close.v1": (input, ctx) => closeQuestion(ctx, input),
  "platform.team.question.reopen.v1": (input, ctx) => reopenQuestion(ctx, input),
  "platform.team.item.handover.v1": (input, ctx) => handOver(ctx, input),
  "platform.team.item.done.v1": (input, ctx) => finish(ctx, "done", input),
  "platform.team.discussion.resolve.v1": (input, ctx) => finish(ctx, "resolve", input),
  "platform.team.shelf.keep.v1": (input, ctx) => keepOnShelf(ctx, input),
  "platform.team.shelf.remove.v1": (input, ctx) => takeOffShelf(ctx, input),
  "platform.team.status.set.v1": (input, ctx) => setStatus(ctx, input),
  "platform.team.cover.note.v1": (input, ctx) => noteForAway(ctx, input),
  "platform.team.goals.v1": (input, ctx) => teamGoals(ctx, input),
  "platform.team.goal.add.v1": (input, ctx) => addGoal(ctx, input),
  "platform.team.goal.link.v1": (input, ctx) => linkGoal(ctx, input),
  "platform.team.times.v1": (input, ctx) => teamTimes(ctx, input),
  "platform.team.meeting.invite.v1": (input, ctx) => invite(ctx, input),
  "platform.team.meetings.v1": (input, ctx) => teamMeetings(ctx, input),
  "platform.team.meeting.answer.v1": (input, ctx) => answerMeeting(ctx, input),
  "platform.team.meeting.move.v1": (input, ctx) => moveMeeting(ctx, input),
  "platform.team.meeting.cancel.v1": (input, ctx) => callOffMeeting(ctx, input),
  "platform.team.status.clear.v1": (_input, ctx) => clearStatus(ctx),
}));
