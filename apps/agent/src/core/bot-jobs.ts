// A longer job a bot carries over days: what it is for, its steps, whose turn each one is, and when it may go on. The bot keeps
// it with one tool (`keep_job`), in a turn with its person or while it looks around; its looks read it, so a job goes on when
// something changed or its day came, inside the hours and the daily limit its person agreed to (core/bot-looks.ts). A job does
// nothing itself: a step that sends, pays or changes something is `you`, and waits for the person like any other action.
import { redactSecrets } from "./memory/safety";
import { updateKvAtomic } from "./store";
import type { KvStore } from "./types";
import { KEEP_JOB } from "./virtual-names";

/** `me`: the bot does it. `you`: it needs the person. `wait`: someone or something else has to happen first. */
export type StepWho = "me" | "you" | "wait";
export interface JobStep { text: string; who: StepWho; done?: true; note?: string }
export type JobState = "going" | "done" | "stopped";
export interface BotJob {
  id: string;
  title: string;
  steps: JobStep[];
  state: JobState;
  /** The day it has to be finished by (`YYYY-MM-DD`). */
  due?: string;
  /** The day the bot wants to look at it again though nothing changed. */
  lookOn?: string;
  startedAt: number;
  updatedAt: number;
  endedAt?: number;
}

export const JOB_LIMITS = { going: 5, kept: 20, title: 120, steps: 12, step: 140, note: 160 } as const;
export const botJobsKey = (botId: string) => `bot-jobs:${botId}`;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, n: number): string => (typeof v === "string" ? redactSecrets(v.replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim()).text.slice(0, n) : "");
const day = (v: unknown): string | undefined => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : undefined);
const WHO: readonly StepWho[] = ["me", "you", "wait"];

function stepsOf(raw: unknown): JobStep[] {
  return (Array.isArray(raw) ? raw : []).filter(isRecord).flatMap((s): JobStep[] => {
    const text = line(s.text, JOB_LIMITS.step), note = line(s.note, JOB_LIMITS.note);
    return text && WHO.includes(s.who as StepWho) ? [{ text, who: s.who as StepWho, ...(s.done === true ? { done: true as const } : {}), ...(note ? { note } : {}) }] : [];
  }).slice(0, JOB_LIMITS.steps);
}

export function jobsOf(raw: unknown): BotJob[] {
  const list = isRecord(raw) && raw.v === 1 && Array.isArray(raw.list) ? raw.list : [];
  return list.filter(isRecord).flatMap((j): BotJob[] => {
    const title = line(j.title, JOB_LIMITS.title), steps = stepsOf(j.steps), due = day(j.due), lookOn = day(j.lookOn);
    if (typeof j.id !== "string" || !title || !steps.length || !["going", "done", "stopped"].includes(j.state as string) || typeof j.startedAt !== "number" || typeof j.updatedAt !== "number") return [];
    return [{ id: j.id, title, steps, state: j.state as JobState, ...(due ? { due } : {}), ...(lookOn ? { lookOn } : {}), startedAt: j.startedAt, updatedAt: j.updatedAt, ...(typeof j.endedAt === "number" ? { endedAt: j.endedAt } : {}) }];
  });
}
export const readBotJobs = async (kv: KvStore, botId: string): Promise<BotJob[]> => jobsOf(await kv.get<unknown>(botJobsKey(botId)));

/** The step it stands at: the first one not done. */
export const jobNow = (j: Pick<BotJob, "steps">): JobStep | undefined => j.steps.find((s) => !s.done);
export const jobDone = (j: Pick<BotJob, "steps">): number => j.steps.filter((s) => s.done).length;
/** Whether it may go on today though nothing changed: its day came, or the bot's own step is next. */
export const jobDueNow = (j: BotJob, today: string): boolean => j.state === "going" && ((j.lookOn !== undefined && j.lookOn <= today) || jobNow(j)?.who === "me");

export type KeptJob = { job: BotJob; made: boolean } | { error: string };

/**
 * What the bot gave `keep_job`, kept: a new job, or the whole of one it has (`id`). The person stopped one: it stays stopped.
 * `change`: only one it has (a look by itself starts no job: work begins with the person).
 */
export async function keepJob(kv: KvStore, botId: string, input: unknown, now: number, newId: (p: string) => string, o: { change?: boolean } = {}): Promise<KeptJob> {
  const i = isRecord(input) ? input : {};
  const title = line(i.title, JOB_LIMITS.title), steps = stepsOf(i.steps);
  if (!title) return { error: "title is required: what will be true when it is finished." };
  if (steps.length < 2) return { error: "steps are required: at least two, each {text, who: me, you or wait, done?}. A job of one step needs no list." };
  for (const k of ["due", "lookOn"] as const) if (i[k] !== undefined && i[k] !== "" && !day(i[k])) return { error: `${k} is a day such as 2026-04-02.` };
  const due = day(i.due), lookOn = day(i.lookOn);
  let out: KeptJob = { error: "" };
  await updateKvAtomic<unknown>(kv, botJobsKey(botId), (raw) => {
    const list = jobsOf(raw);
    // the same job sent again without its id is that job, not a second one
    const cur = typeof i.id === "string" && i.id ? list.find((j) => j.id === i.id) : list.find((j) => j.state === "going" && j.title.toLowerCase() === title.toLowerCase());
    if (i.id !== undefined && i.id !== "" && !cur) { out = { error: "There is no job with that id. Leave id out to start a new one." }; return undefined; }
    if (cur?.state === "stopped") { out = { error: "They stopped this job. Leave it, unless they ask for it again as a new one." }; return undefined; }
    if (!cur && o.change) { out = { error: "You can only move on a job you have. Bring them the idea with bring_update instead." }; return undefined; }
    if (!cur && list.filter((j) => j.state === "going").length >= JOB_LIMITS.going) { out = { error: `${JOB_LIMITS.going} jobs are going already. Finish one first, or ask which can stop.` }; return undefined; }
    const finished = steps.every((s) => s.done);
    const job: BotJob = {
      id: cur?.id ?? newId("job"), title, steps, state: finished ? "done" : "going", ...(due ? { due } : {}), ...(lookOn && !finished ? { lookOn } : {}),
      startedAt: cur?.startedAt ?? now, updatedAt: now, ...(finished ? { endedAt: now } : {}),
    };
    out = { job, made: !cur };
    const rest = list.filter((j) => j.id !== job.id);
    return { v: 1, list: [job, ...rest.filter((j) => j.state === "going"), ...rest.filter((j) => j.state !== "going").slice(0, JOB_LIMITS.kept - JOB_LIMITS.going)] };
  });
  return out;
}

/** The person's own press: stop a job. What was done stays; the bot does not take it up again. */
export async function stopJob(kv: KvStore, botId: string, id: string, now: number): Promise<void> {
  await updateKvAtomic<unknown>(kv, botJobsKey(botId), (raw) => {
    const list = jobsOf(raw);
    return list.some((j) => j.id === id && j.state === "going") ? { v: 1, list: list.map((j) => (j.id === id ? { ...j, state: "stopped" as const, endedAt: now, updatedAt: now } : j)) } : undefined;
  });
}

/** A job as the bot's own prompts carry it. Its words were the bot's, which had read what others wrote: data. */
export const jobForModel = (j: BotJob) => ({ id: j.id, title: j.title, ...(j.due ? { due: j.due } : {}), ...(j.lookOn ? { lookOn: j.lookOn } : {}), steps: j.steps });
export function jobsBlock(list: readonly BotJob[]): string {
  const going = list.filter((j) => j.state === "going");
  return going.length ? `Jobs you are carrying for them, as data. Keep them true with keep_job when something moves:\n${JSON.stringify(going.map(jobForModel))}` : "";
}

export function keepJobSpec() {
  return {
    name: KEEP_JOB,
    description: "Keep a longer job for the person: one that takes more than this conversation, because someone has to answer, a day has to come, or they have to choose. They see its steps. Afterwards you go on with it by yourself when something changes or its day comes: reading and getting things ready. A step that sends, pays, orders or changes something is `you`: get it ready, and it waits for their yes. Send the whole job each time. Not for work you finish now.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", maxLength: 80, description: "The job's id when you change one you have. Left out for a new one." },
        title: { type: "string", minLength: 1, maxLength: JOB_LIMITS.title, description: "What will be true when it is finished, such as: Get 500 boxes here before 2 April." },
        steps: {
          type: "array", minItems: 2, maxItems: JOB_LIMITS.steps, description: "In order, in plain words.",
          items: { type: "object", properties: { text: { type: "string", minLength: 1, maxLength: JOB_LIMITS.step }, who: { type: "string", enum: [...WHO], description: "me: you do it. you: the person has to. wait: someone else, or a day." }, done: { type: "boolean" }, note: { type: "string", maxLength: JOB_LIMITS.note, description: "What came of it, or what it waits for." } }, required: ["text", "who"] },
        },
        due: { type: "string", description: "The day it has to be finished, as YYYY-MM-DD, when there is one." },
        lookOn: { type: "string", description: "The day to look at it again though nothing changed, as YYYY-MM-DD." },
      },
      required: ["title", "steps"],
    },
  };
}
