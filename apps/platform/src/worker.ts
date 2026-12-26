// The platform's capabilities as plain actions, so an agent reaches them through the dispatcher (rules, approvals, activity log).
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { CAPABILITY_GUIDE, capabilityGuide, type CapabilityGuide, type LauncherChange, type LauncherSettings, type LauncherShownList } from "@mini/types";
import { STORE_PREFIX, bareKey, bounded, clip, coded, commandRun, modelAnswer, newProject, projectPackages, projectRun, projectTry, shortenRequest, storeKey, storeValue, trialReady, webRequest } from "./core";
import { logAnswer, logPlan, type LogAsk, noProject } from "./commits";
import { notForOtherApps } from "./teamCallers";
import { joinDiscussion, listItems, readDiscussion, type Asked, type TeamDiscussion, type TeamItems, type TeamQuestion } from "./team";
import { USUAL, laterTimes, type Came, type Done, type LaterTimes, type Watch } from "./reminderKeep";
import { addReminder, beforeEvening, changeReminder, changeTimer, doneOf, doneReminder, fireReminder, moveReminder, remindersOf, removeReminder, restoreReminder, setWatch, startTimer, waitingOf, watchOf, type Reminder, type SetInput } from "./reminders";
import { remindersWidget } from "./remindersWidget";
import { timersWidget } from "./timersWidget";
import { itemsFind, itemsLink, itemsLinked, itemsUnlink, type AskedItem, type Found, type Linked, type Made } from "./linkedItems";
import { teamItem, type TeamItemAnswer } from "./teamItem";
import { CLOCK_KEY, cityOf, clockBack, citiesOver, readCities, withCity, withoutCity, worldClock, type City } from "./worldClock";
import { explainWord, teamKnows, type Explained, type TeamKnows } from "./teamKnows";
import { teamPeople, type TeamPeople } from "./teamPeople";
import { answerQuestion, askQuestion, closeQuestion, reopenQuestion, teamQuestions, type TeamQuestions } from "./teamQuestion";
import { correctMessage, sendMessage, takeBackMessage, teamMessages, type TeamMessages } from "./teamMessages";
import { waitForAnswer, type TeamAnswer } from "./teamWait";
import { askAbout, teamWaiting, type Waiting } from "./teamWaiting";
import { recap, type TeamRecap } from "./teamRecap";
import { teamScreen } from "./teamScreen";
import type { LauncherAnswer } from "@mini/types/launcher";
import { readSettings, setSettings, type SettingsAsked, type SettingsRead, type SettingsSet } from "./settings";
import { searchTeam, type TeamFound } from "./teamSearch";
import { callOffMeeting, moveMeeting, type CalledOff, type Moved } from "./teamMeetingChange";
import { answerMeeting, teamMeetings, type Answered, type Meetings } from "./teamMeetings";
import { invite, teamTimes, type Invited, type TimesFound } from "./teamTimes";
import { noteForAway, type Noted } from "./teamCover";
import { addNote, answerPoll, askPoll, teamLooks, teamPolls, type AskedPoll, type TeamLooks, type TeamPolls } from "./teamAsked";
import { addGoal, linkGoal, teamGoals, type TeamGoals } from "./teamGoals";
import { clearStatus, setStatus, type StatusSet } from "./teamStatus";
import { decide, finish, handOver, keepOnShelf, reply, takeOffShelf, undecide, type ItemInput } from "./teamWrite";

type Empty = Record<string, never>;
type Json = Record<string, unknown>;
type Answer<F extends (...a: never[]) => unknown> = Awaited<ReturnType<F>>;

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
  "platform.settings.get.v1": { input: Empty; output: SettingsRead };
  "platform.settings.set.v1": { input: SettingsAsked; output: SettingsSet };
  "platform.reminder.set.v1": { input: SetInput; output: Answer<typeof changeReminder> };
  "platform.reminder.add.v1": { input: Parameters<typeof addReminder>[1]; output: Answer<typeof addReminder> };
  "platform.reminder.list.v1": { input: Empty; output: { reminders: Reminder[]; came?: Came[]; done?: Done[]; stopwatch?: Watch; later?: LaterTimes } };
  "platform.widget.reminders.v1": { input: Empty; output: ReturnType<typeof remindersWidget> };
  "platform.widget.timers.v1": { input: Empty; output: ReturnType<typeof timersWidget> };
  "platform.reminder.remove.v1": { input: { id: string }; output: Answer<typeof removeReminder> };
  "platform.reminder.done.v1": { input: { id: string }; output: Answer<typeof doneReminder> };
  "platform.reminder.move.v1": { input: { id: string; to: string }; output: Answer<typeof moveReminder> };
  "platform.reminder.restore.v1": { input: Parameters<typeof restoreReminder>[1]; output: Answer<typeof restoreReminder> };
  "platform.timer.start.v1": { input: Parameters<typeof startTimer>[1]; output: Answer<typeof startTimer> };
  "platform.timer.change.v1": { input: Parameters<typeof changeTimer>[1]; output: Answer<typeof changeTimer> };
  "platform.stopwatch.set.v1": { input: Parameters<typeof setWatch>[1]; output: Watch };
  "platform.widget.clock.v1": { input: Empty; output: ReturnType<typeof worldClock> };
  "platform.clock.add.v1": { input: { city: string; label?: string; first?: boolean; at?: number }; output: { cities: City[]; undo?: ReturnType<typeof clockBack> } };
  "platform.clock.remove.v1": { input: { zone: string; label?: string }; output: { cities: City[]; undo?: ReturnType<typeof clockBack> } };
  "platform.reminder.fire.v1": { input: { id: string; due?: boolean; again?: boolean; summary?: boolean }; output: { shown: boolean } };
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
  "platform.team.polls.v1": { input: { limit?: number }; output: TeamPolls };
  "platform.team.poll.ask.v1": { input: { text: string; answers: string[]; several?: boolean; closes?: string }; output: { asked: true; poll: string } };
  "platform.team.poll.answer.v1": { input: { poll: string; text: string; pick: string[] }; output: { changed: boolean; poll: AskedPoll; note?: string } };
  "platform.team.lookbacks.v1": { input: { limit?: number }; output: TeamLooks };
  "platform.team.lookback.note.v1": { input: { look: string; about: string; part: string; text: string }; output: { added: true; about: string } };
  "platform.team.times.v1": { input: { people: string[]; minutes?: number; from?: string }; output: TimesFound };
  "platform.team.meeting.invite.v1": { input: { to: string[]; title: string; start: string; minutes: number; note?: string; anyway?: boolean }; output: Invited };
  "platform.team.meetings.v1": { input: { show?: "all" | "asks"; person?: string; days?: number; limit?: number }; output: Meetings };
  "platform.team.meeting.answer.v1": { input: { event: string; title: string; start: string; answer: string; note?: string }; output: Answered };
  "platform.team.meeting.move.v1": { input: { event: string; title: string; to: string[]; was: string; start: string; minutes: number; anyway?: boolean }; output: Moved };
  "platform.team.meeting.cancel.v1": { input: { event: string; title: string; to: string[]; start: string; onlyThisTime?: boolean }; output: CalledOff };
  "platform.team.status.clear.v1": { input: Record<string, never>; output: { cleared: true; coverEnded?: string; workspaces: string[]; notReached?: string[] } };
};

const text = (v: unknown, what: string, max: number): string => {
  if (typeof v !== "string" || !v.trim()) throw coded("invalid_input", `${what} is required.`);
  if (v.length > max) throw coded("invalid_input", `${what} is longer than ${max} characters.`);
  return v;
};

const storedCities = async (ctx: WorkerCtx): Promise<unknown> => (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: CLOCK_KEY })).value;
const citiesOf = async (ctx: WorkerCtx): Promise<City[]> => readCities(await storedCities(ctx));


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

  async "platform.settings.get.v1"(_input, ctx) {
    return readSettings(ctx);
  },
  async "platform.settings.set.v1"(input, ctx) {
    return setSettings(input, ctx);
  },

  "platform.reminder.set.v1": (input, ctx) => changeReminder(ctx, input),
  "platform.reminder.add.v1": (input, ctx) => addReminder(ctx, input),
  async "platform.reminder.list.v1"(_input, ctx) {
    const reminders = await remindersOf(ctx), came = await waitingOf(ctx), done = await doneOf(ctx), stopwatch = await watchOf(ctx), later = laterTimes(ctx.settings);
    return { reminders, ...(later.evening !== USUAL.evening || later.morning !== USUAL.morning ? { later } : {}), ...(came.length ? { came } : {}), ...(done.length ? { done } : {}), ...(stopwatch ? { stopwatch } : {}) };
  },
  async "platform.widget.reminders.v1"(_input, ctx) {
    const now = Date.now(), times = laterTimes(ctx.settings);
    return remindersWidget(await remindersOf(ctx), await waitingOf(ctx), now, beforeEvening(now, times), times);
  },
  async "platform.widget.timers.v1"(_input, ctx) {
    return timersWidget(await remindersOf(ctx), await waitingOf(ctx), await watchOf(ctx));
  },
  async "platform.widget.clock.v1"(_input, ctx) {
    return worldClock(await citiesOf(ctx));
  },
  async "platform.clock.add.v1"(input, ctx) {
    const city = cityOf(text(input.city, "The city", 80)), label = typeof input.label === "string" ? input.label.replace(/\s+/g, " ").trim().slice(0, 40) : "";
    const place = input.first === true ? 0 : Number.isSafeInteger(input.at) && Number(input.at) >= 0 ? input.at : undefined;
    const stored = await storedCities(ctx), had = readCities(stored), cities = withCity(had, label ? { ...city, label } : city, place, !!label);
    await ctx.cap("storage.kv", "set", { key: CLOCK_KEY, value: citiesOver(stored, cities) });
    const undo = clockBack(had, cities);
    return { cities, ...(undo === undefined ? {} : { undo }) };
  },
  async "platform.clock.remove.v1"(input, ctx) {
    const stored = await storedCities(ctx), had = readCities(stored), cities = withoutCity(had, text(input.zone, "The time zone", 64), input.label);
    await ctx.cap("storage.kv", "set", { key: CLOCK_KEY, value: citiesOver(stored, cities) });
    const undo = clockBack(had, cities);
    return { cities, ...(undo === undefined ? {} : { undo }) };
  },
  "platform.reminder.remove.v1": (input, ctx) => removeReminder(ctx, input),
  "platform.reminder.done.v1": (input, ctx) => doneReminder(ctx, input),
  "platform.reminder.move.v1": (input, ctx) => moveReminder(ctx, input),
  "platform.reminder.restore.v1": (input, ctx) => restoreReminder(ctx, input),
  "platform.reminder.fire.v1": (input, ctx) => fireReminder(ctx, input),
  "platform.timer.start.v1": (input, ctx) => startTimer(ctx, input),
  "platform.timer.change.v1": (input, ctx) => changeTimer(ctx, input),
  "platform.stopwatch.set.v1": (input, ctx) => setWatch(ctx, input),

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
  "platform.team.polls.v1": (input, ctx) => teamPolls(ctx, input),
  "platform.team.poll.ask.v1": (input, ctx) => askPoll(ctx, input),
  "platform.team.poll.answer.v1": (input, ctx) => answerPoll(ctx, input),
  "platform.team.lookbacks.v1": (input, ctx) => teamLooks(ctx, input),
  "platform.team.lookback.note.v1": (input, ctx) => addNote(ctx, input),
  "platform.team.times.v1": (input, ctx) => teamTimes(ctx, input),
  "platform.team.meeting.invite.v1": (input, ctx) => invite(ctx, input),
  "platform.team.meetings.v1": (input, ctx) => teamMeetings(ctx, input),
  "platform.team.meeting.answer.v1": (input, ctx) => answerMeeting(ctx, input),
  "platform.team.meeting.move.v1": (input, ctx) => moveMeeting(ctx, input),
  "platform.team.meeting.cancel.v1": (input, ctx) => callOffMeeting(ctx, input),
  "platform.team.status.clear.v1": (_input, ctx) => clearStatus(ctx),
}));
