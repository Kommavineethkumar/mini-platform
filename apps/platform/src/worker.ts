// The platform's capabilities as plain actions, so an agent reaches them through the dispatcher (rules, approvals, activity log).
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { CAPABILITY_GUIDE, capabilityGuide, type CapabilityGuide, type LauncherChange, type LauncherSettings, type LauncherShownList } from "@mini/types";
import { REMINDER_ACTION, REMINDER_PREFIX, STORE_PREFIX, bareKey, bounded, clip, coded, commandRun, modelAnswer, reminderAt, reminderDue, reminderId, reminderWait, reminderWhen, shortenRequest, storeKey, storeValue, webRequest } from "./core";
import { logAnswer, logPlan, type LogAsk } from "./commits";
import { joinDiscussion, listItems, readDiscussion, type Asked, type TeamDiscussion, type TeamItems } from "./team";
import { remindersWidget } from "./remindersWidget";
import { teamItem, type TeamItemAnswer } from "./teamItem";
import { CLOCK_KEY, cityOf, readCities, withCity, withoutCity, worldClock, type City } from "./worldClock";
import { teamPeople, type TeamPeople } from "./teamPeople";
import { recap, type TeamRecap } from "./teamRecap";
import { teamScreen } from "./teamScreen";
import type { LauncherAnswer } from "@mini/types/launcher";
import { searchTeam, type TeamFound } from "./teamSearch";
import { clearStatus, setStatus, type StatusSet } from "./teamStatus";
import { decide, finish, handOver, keepOnShelf, reply, takeOffShelf, undecide, type ItemInput } from "./teamWrite";

type Empty = Record<string, never>;
type Json = Record<string, unknown>;
type Reminder = { id: string; text: string; when: string; nextAt: number | null; /** How it repeats, as `set` takes it. */ every?: string; daily?: string };

type ProgramInput = { command: string; args?: string[]; cwd?: string; timeoutMs?: number };
type ProgramOutput = { code: number | null; stdout: string; stderr: string; timedOut: boolean; truncated: boolean; putBack?: string[]; note?: string };
export type Actions = {
  "platform.guide.v1": { input: { capability?: string }; output: { capabilities: CapabilityGuide[] } };
  "platform.web.fetch.v1": { input: { method?: string; url: string; headers?: Record<string, string>; body?: string }; output: { status: number; headers: Json; body: string; truncated: boolean; binary: boolean } };
  "platform.command.run.v1": { input: ProgramInput; output: ProgramOutput };
  "platform.command.online.v1": { input: ProgramInput; output: ProgramOutput };
  "platform.command.outside.v1": { input: ProgramInput; output: ProgramOutput };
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
  "platform.reminder.set.v1": { input: { id?: string; text: string; at?: string; inMinutes?: number; every?: string; daily?: string; tzOffsetMinutes?: number }; output: Reminder };
  "platform.reminder.list.v1": { input: Empty; output: { reminders: Reminder[] } };
  "platform.widget.reminders.v1": { input: Empty; output: ReturnType<typeof remindersWidget> };
  "platform.reminder.remove.v1": { input: { id: string }; output: { removed: boolean } };
  "platform.widget.clock.v1": { input: Empty; output: ReturnType<typeof worldClock> };
  "platform.clock.add.v1": { input: { city: string; label?: string; first?: boolean }; output: { cities: City[] } };
  "platform.clock.remove.v1": { input: { zone: string; label?: string }; output: { cities: City[] } };
  "platform.reminder.fire.v1": { input: { id: string; due?: boolean }; output: { shown: boolean } };
  "platform.team.items.v1": { input: { show?: string; person?: string; limit?: number }; output: TeamItems };
  "platform.team.item.v1": { input: { link?: string; app?: string; key?: string; messages?: number }; output: TeamItemAnswer };
  "platform.team.people.v1": { input: { limit?: number }; output: TeamPeople };
  "platform.team.recap.v1": { input: { since?: string; hours?: number; person?: string }; output: TeamRecap };
  "platform.team.search.v1": { input: { query: string; person?: string; limit?: number }; output: TeamFound };
  "platform.team.screen.v1": { input: { query?: string }; output: LauncherAnswer };
  "platform.team.discussion.read.v1": { input: Asked & { limit?: number; before?: number }; output: TeamDiscussion };
  "platform.team.discussion.join.v1": { input: Asked; output: { joined: boolean } };
  "platform.team.discussion.reply.v1": { input: ItemInput & { text: string; mention?: string[] }; output: { sent: true; seq: number; notReached?: string[]; note?: string } };
  "platform.team.discussion.decide.v1": { input: ItemInput & { text: string; seq?: number }; output: { changed: boolean; seq?: number; note?: string } };
  "platform.team.discussion.undecide.v1": { input: ItemInput & { text: string; seq: number }; output: { changed: boolean; note?: string } };
  "platform.team.item.handover.v1": { input: ItemInput & { to: string; note?: string }; output: { to: string; told: boolean; note?: string } };
  "platform.team.item.done.v1": { input: ItemInput & { note?: string }; output: { changed: boolean; note?: string } };
  "platform.team.discussion.resolve.v1": { input: ItemInput & { note?: string }; output: { changed: boolean; note?: string } };
  "platform.team.shelf.keep.v1": { input: ItemInput & { note?: string }; output: { kept: boolean; note?: string } };
  "platform.team.shelf.remove.v1": { input: ItemInput; output: { removed: boolean } };
  "platform.team.status.set.v1": { input: { text: string; until: string }; output: StatusSet };
  "platform.team.status.clear.v1": { input: Record<string, never>; output: { cleared: true; workspaces: string[]; notReached?: string[] } };
};

type Schedule = { id: string; action: string; describe?: string; nextAt?: number | null; input?: { id?: string } };
const text = (v: unknown, what: string, max: number): string => {
  if (typeof v !== "string" || !v.trim()) throw coded("invalid_input", `${what} is required.`);
  if (v.length > max) throw coded("invalid_input", `${what} is longer than ${max} characters.`);
  return v;
};
const scheduleId = (id: string) => `reminder-${id}`;
type Kept = { text?: string; /** A one-time reminder: its moment, unix ms. */ at?: number; /** One that repeats: as it was asked for. */ every?: string; daily?: string };
const repeats = (k: { every?: string; daily?: string } | null | undefined) => ({ ...(k?.every ? { every: k.every } : {}), ...(k?.daily ? { daily: k.daily } : {}) });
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
    const at = kept.value?.at;
    reminders.push({ id, text: kept.value?.text ?? "", when: at ? "Once" : s.describe ?? "", nextAt: at ?? s.nextAt ?? null, ...(at ? {} : repeats(kept.value)) });
  }
  return reminders;
}

const citiesOf = async (ctx: WorkerCtx): Promise<City[]> => readCities((await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: CLOCK_KEY })).value);

/** In the window, and as the computer's own notification when Mini is not in front: a reminder nobody sees is no reminder. */
const tell = (ctx: WorkerCtx, words: string) => ctx.cap("notify", "toast", { text: `Reminder: ${words}`, deliver: true });

async function program(ctx: WorkerCtx, op: "runClosed" | "runOnline" | "run", input: ProgramInput): Promise<ProgramOutput> {
  const r = await ctx.cap<{ code: number | null; stdout?: string; stderr?: string; timedOut?: boolean; truncated?: { stdout?: boolean; stderr?: boolean }; putBack?: string[]; note?: string }>("host.process", op, commandRun(input));
  const out = clip(r.stdout ?? ""), err = clip(r.stderr ?? "");
  return {
    code: r.code ?? null, stdout: out.text, stderr: err.text, timedOut: r.timedOut === true,
    truncated: out.truncated || err.truncated || r.truncated?.stdout === true || r.truncated?.stderr === true,
    ...(r.putBack?.length ? { putBack: r.putBack, ...(r.note ? { note: r.note } : {}) } : {}),
  };
}

export default defineWorker<Actions>({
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
    return logAnswer(await ctx.cap<Json>("host.git", "log", { limit: plan.ask }), plan);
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
    const at = input.inMinutes === undefined ? reminderAt(input.at, Date.now()) : Date.now() + bounded(input.inMinutes, 5, 1, 1440) * 60_000;
    if (at !== null && (input.every || input.daily)) throw coded("invalid_input", "Say when only once: at, every or daily.");
    const when = at === null ? reminderWhen(input) : null;
    const id = reminderId(input.id, Date.now());
    await ctx.cap("storage.kv", "set", { key: REMINDER_PREFIX + id, value: { text: words, ...(at === null ? repeats(when) : { at }) } });
    if (at !== null) {
      await waitFor(ctx, id, words, at);
      return { id, text: words, when: "Once", nextAt: at };
    }
    const r = await ctx.cap<{ schedule?: Schedule }>("schedule", "set", { id: scheduleId(id), action: REMINDER_ACTION, input: { id }, label: words.slice(0, 80), ...when });
    return { id, text: words, when: r.schedule?.describe ?? when?.every ?? when?.daily ?? "", nextAt: r.schedule?.nextAt ?? null, ...repeats(when) };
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
    const cities = withCity(await citiesOf(ctx), label ? { ...city, label } : city, input.first === true);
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
    const r = await ctx.cap<{ removed?: boolean }>("schedule", "remove", { id: scheduleId(id) });
    await ctx.cap("storage.kv", "delete", { key: REMINDER_PREFIX + id });
    return { removed: r.removed === true };
  },
  async "platform.reminder.fire.v1"(input, ctx) {
    const id = reminderId(text(input.id, "The reminder id", 40), 0);
    const kept = await ctx.cap<{ value: Kept | null }>("storage.kv", "get", { key: REMINDER_PREFIX + id });
    if (!kept.value?.text) return { shown: false };
    const { text: words, at } = kept.value;
    // Only the timer moves a one-time reminder on: shown by hand, it still comes at its time.
    const timer = ctx.actor.kind === "app";
    if (at && timer && !reminderDue(at, Date.now())) {
      await waitFor(ctx, id, words, at);
      return { shown: false };
    }
    // An open window counts a timer down to the second and says when it is over; it moves a reminder on only once its time has come.
    const over = timer || (input.due === true && !!at && at <= Date.now() + 1_000);
    if (input.due === true && !over) return { shown: false };
    if (!at || !over) {
      await tell(ctx, words);
      return { shown: true };
    }
    // Two windows and the timer can all come for it: the one that takes it off is the one that shows it.
    const gone = await ctx.cap<{ removed?: boolean } | null>("schedule", "remove", { id: scheduleId(id) });
    if (gone?.removed === false) return { shown: false };
    try {
      await tell(ctx, words);
    } catch (e) {
      await waitFor(ctx, id, words, Date.now());
      throw e;
    }
    await ctx.cap("storage.kv", "delete", { key: REMINDER_PREFIX + id });
    return { shown: true };
  },

  "platform.team.items.v1": (input, ctx) => listItems(ctx, input),
  "platform.team.item.v1": (input, ctx) => teamItem(ctx, input),
  "platform.team.people.v1": (input, ctx) => teamPeople(ctx, input),
  "platform.team.recap.v1": (input, ctx) => recap(ctx, input),
  "platform.team.search.v1": (input, ctx) => searchTeam(ctx, input),
  "platform.team.screen.v1": (input, ctx) => teamScreen(ctx, input),
  "platform.team.discussion.read.v1": (input, ctx) => readDiscussion(ctx, input),
  "platform.team.discussion.join.v1": (input, ctx) => joinDiscussion(ctx, input),
  "platform.team.discussion.reply.v1": (input, ctx) => reply(ctx, input),
  "platform.team.discussion.decide.v1": (input, ctx) => decide(ctx, input),
  "platform.team.discussion.undecide.v1": (input, ctx) => undecide(ctx, input),
  "platform.team.item.handover.v1": (input, ctx) => handOver(ctx, input),
  "platform.team.item.done.v1": (input, ctx) => finish(ctx, "done", input),
  "platform.team.discussion.resolve.v1": (input, ctx) => finish(ctx, "resolve", input),
  "platform.team.shelf.keep.v1": (input, ctx) => keepOnShelf(ctx, input),
  "platform.team.shelf.remove.v1": (input, ctx) => takeOffShelf(ctx, input),
  "platform.team.status.set.v1": (input, ctx) => setStatus(ctx, input),
  "platform.team.status.clear.v1": (_input, ctx) => clearStatus(ctx),
});
