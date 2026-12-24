// Jobs from the address field: the store (`browser.jobs`, per workspace), the Agent's run behind each job, and what happens when it
// ends. The pure part is in core/jobs.ts, the card under the page and the Answers page in ui/Jobs.tsx.
//
// A job is an ordinary run of Mini's Agent (`agent.ask.v1`) with nobody looking at it: it opens tabs of its own behind the person's,
// and the person's mode, rules and approvals decide what it may do, as in the Agent. When it has to ask something the card says so
// and leads to its chat. The run is found by what started it (`jobSource`), so it can be followed and stopped, also after this view
// was closed and opened again.
//
// Only a person's press starts one, never an agent action. A private tab starts none: the words and the answer are kept, here and in
// the Agent's chats, and what is typed in a private tab is not.
import { signal } from "@preact/signals";
import { ASK_MAX, JOBS_AT_ONCE, JOB_LOST_MS, PRIVATE_JOB, addJob, endJob, isWorking, jobPrompt, jobSource, pagesOf, patchJob, readAnswer, readJobs, removeJob, type Job, type JobEnd } from "./core/jobs";
import { TAB_WRITE_ATTEMPTS, tabWriter } from "./core/tabStore";
import { KV } from "./core/types";
import { agentSteps } from "./live";
import { isVisible, mini } from "./mini";
import { activeTab, allHistory, flushHistory, tabs, uid } from "./state";
import { closeTab } from "./tabActions";

export const jobs = signal<Job[]>([]);
/** "loading" until the list was read in this workspace; "unavailable" when it could not be, and then nothing is written over it. */
export const jobsStatus = signal<"loading" | "unavailable" | "ready">("loading");
/** Where each working job stands: the step the Agent named, and whether it waits for the person. Only what the run says now; never stored. */
export const jobNow = signal<Readonly<Record<string, { step?: string; waiting?: true }>>>({});

export const BUSY_JOBS = `Mini is already doing ${JOBS_AT_ONCE} jobs. Stop one, or wait for one to finish.`;
const NO_ANSWER = "Mini finished, but gave no answer.";
const LOST = "Mini was closed before this was finished.";
/** How often a running job is asked where it is, while this view is on screen. */
export const LOOK_MS = 1_500;
/** Another view's job gets this long to appear among the Agent's runs before it counts as never taken. */
const UNTAKEN_MS = 120_000;

const ASK = "agent.ask.v1", RUNS = "agent.runs.list.v1", RUN = "agent.run.get.v1", CANCEL = "agent.run.cancel.v1";

// ---------------------------------------------------------------- store

let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};
const workspaceNow = () => mini.context?.workspace;

export function loadJobs(): Promise<void> {
  const ws = workspaceNow();
  return serial(async () => {
    if (workspaceNow() !== ws) return;
    let list: Job[] | undefined;
    try { list = readJobs(await mini.kv.get<unknown>(KV.jobs, ws)); } catch { /* said below */ }
    if (workspaceNow() !== ws) return;
    if (list) jobs.value = list;
    jobsStatus.value = list ? "ready" : "unavailable";
  });
}

/** Change the stored list, on top of what is stored now: another Browser view may have changed it since this one looked. */
export function changeJobs(fn: (list: Job[]) => Job[], ws = workspaceNow()): Promise<void> {
  return serial(async () => {
    const write = tabWriter((cap, op, args) => mini.cap?.(cap, op, { ...args, expectedWorkspace: ws }), (key, value) => mini.kv.set(key, value, ws));
    const same = () => { if (workspaceNow() !== ws) throw new Error("The workspace changed."); };
    for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
      same();
      const raw = await mini.kv.get<unknown>(KV.jobs, ws);
      const cur = readJobs(raw);
      if (!cur) throw new Error("The saved answers could not be read.");
      const next = fn(cur);
      if (next !== cur && !await write(KV.jobs, raw, next)) continue;
      same();
      jobs.value = next;
      jobsStatus.value = "ready";
      return;
    }
    throw new Error("The saved answers kept changing while saving.");
  });
}
export const changeJob = (id: string, fn: (j: Job) => Job) => changeJobs((list) => patchJob(list, id, fn));

// ---------------------------------------------------------------- which run is whose

/** Work for the Agent that is under way. An answer from one page (`on`) has no run: ../pageAnswer/ask.ts looks after it. */
const isRun = (j: Job): boolean => isWorking(j) && !j.on;

/** Every run of a job, helpers it started included, by run id. */
const runs = new Map<string, string>();
const runsOf = (job: Pick<Job, "id" | "runId">): Set<string> => new Set([...(job.runId ? [job.runId] : []), ...[...runs].flatMap(([run, id]) => (id === job.id ? [run] : []))]);
/** The job a run works for, when this view knows it. */
export const jobOfRun = (runId: string | undefined): Job | undefined => {
  if (!runId) return undefined;
  const id = runs.get(runId);
  return jobs.peek().find((j) => j.id === id || j.runId === runId);
};

/** Find the runs of the jobs under way in the Agent's list, by what started them. */
async function learnRuns(): Promise<void> {
  const working = jobs.peek().filter(isRun);
  if (!working.length) return;
  const out = await mini.call<{ runs?: { id?: unknown; conversationId?: unknown; triggerSource?: unknown; parentRunId?: unknown }[] }>(RUNS, { limit: 50 });
  const list = Array.isArray(out?.runs) ? out.runs : [];
  for (const job of working) {
    if (job.runId) { runs.set(job.runId, job.id); continue; }
    const run = list.find((r) => r?.triggerSource === jobSource(job.id));
    if (typeof run?.id !== "string") continue;
    const runId = run.id, chatId = typeof run.conversationId === "string" ? run.conversationId : undefined;
    runs.set(runId, job.id);
    await changeJob(job.id, (j) => ({ ...j, runId, ...(chatId ? { chatId } : {}) }));
  }
  for (const r of list) {
    const of = typeof r?.parentRunId === "string" ? runs.get(r.parentRunId) : undefined;
    if (of && typeof r.id === "string") runs.set(r.id, of);
  }
}

/** Whether a run is a job's. One that has just begun may not be known yet: then the Agent is asked. */
export async function isJobRun(runId: string | undefined): Promise<boolean> {
  if (!runId || jobOfRun(runId)) return !!runId;
  if (!jobs.peek().some((j) => isWorking(j) && !j.runId)) return false;
  await learnRuns().catch(() => {});
  return !!jobOfRun(runId);
}

// ---------------------------------------------------------------- starting and ending

/** Jobs whose `agent.ask.v1` this view is waiting for: their end comes with its answer. */
const asked = new Map<string, AbortController>();
const cancelled = new Set<string>();
const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;
const wordsOf = (e: unknown) => {
  const said = typeof (e as Error | null)?.message === "string" ? (e as Error).message.trim() : "";
  return (codeOf(e) === "not_found" && !(e as { detail?: { runId?: unknown } }).detail?.runId ? "Mini’s Agent is turned off or not installed." : said || "That did not work.").slice(0, 400);
};

/** Start `words` as a job. Says why when it cannot. Answers whether it was started. */
export async function startJob(words: string): Promise<boolean> {
  const ask = words.trim().slice(0, ASK_MAX);
  if (!ask) return false;
  if (activeTab.peek()?.private) { mini.ui.toast(PRIVATE_JOB); return false; }
  const job: Job = { id: uid("j"), ask, state: "working", startedAt: Date.now() };
  let full = false;
  try {
    await changeJobs((list) => {
      full = list.filter((j) => isWorking(j) && !j.on).length >= JOBS_AT_ONCE;
      return full ? list : addJob(list, job);
    });
  } catch { mini.ui.toastError("Couldn’t start that. Try again."); return false; }
  if (full) { mini.ui.toast(BUSY_JOBS); return false; }
  void run(job);
  return true;
}

async function run(job: Job): Promise<void> {
  const stop = new AbortController();
  asked.set(job.id, stop);
  island();
  try {
    const out = await mini.call<{ text?: unknown; status?: unknown; runId?: unknown; conversationId?: unknown }>(ASK, { prompt: jobPrompt(job.ask), triggerSource: jobSource(job.id) }, { signal: stop.signal });
    const ids = { ...(typeof out?.runId === "string" && out.runId ? { runId: out.runId } : {}), ...(typeof out?.conversationId === "string" && out.conversationId ? { chatId: out.conversationId } : {}) };
    if (ids.runId) runs.set(ids.runId, job.id);
    await settle(job.id, () => endOf({ status: out?.status, text: out?.text }, { ...job, ...ids }), ids);
  } catch (e) {
    const now = jobs.peek().find((j) => j.id === job.id);
    if (now?.stopping) { await settle(job.id, () => ({ state: "stopped" })); return; }
    // The call can fail while its run goes on (a dropped connection): then the run says how it ends.
    asked.delete(job.id);
    await learnRuns().catch(() => {});
    const known = jobs.peek().find((j) => j.id === job.id);
    if (known?.runId && await follow(known).catch(() => false)) return;
    await settle(job.id, () => ({ state: "failed", problem: wordsOf(e) }));
  } finally { asked.delete(job.id); island(); }
}

/** How a run that is over ended, as the job keeps it. */
function endOf(r: { status?: unknown; text?: unknown; error?: unknown }, job: Pick<Job, "id" | "runId">): JobEnd {
  const { answer, named } = readAnswer(typeof r.text === "string" ? r.text : "");
  if (r.status === "stopped") return { state: "stopped", ...(answer ? { answer } : {}) };
  if (r.status === "error") return { state: "failed", problem: typeof r.error === "string" && r.error.trim() ? r.error.trim().slice(0, 400) : "That did not work." };
  if (!answer) return { state: "failed", problem: NO_ANSWER };
  const mine = runsOf(job);
  const visits = allHistory.peek().filter((h) => h.by === "agent" && !!h.run && mine.has(h.run));
  return { state: "done", answer, ...pagesOf(visits, named) };
}

/** Keep how a job ended, once: of two views that hear it, the one whose write counts closes the tabs and tells the person. */
async function settle(id: string, end: () => JobEnd, ids: { runId?: string; chatId?: string } = {}): Promise<void> {
  // The last page the job opened may still wait to be written down.
  await flushHistory().catch(() => {});
  const result = end(), at = Date.now();
  let ended: Job | undefined;
  await changeJob(id, (j) => {
    const next = endJob(j, result, at, ids);
    ended = next === j ? undefined : next;
    return next;
  }).catch(() => { ended = undefined; });
  asked.delete(id);
  const { [id]: _gone, ...rest } = jobNow.peek();
  jobNow.value = rest;
  if (!ended) return;
  island(ended);
  await closeJobTabs(ended);
  // On screen the card under the page says it. Elsewhere in Mini, or with no window of Mini in front, a notice does, without the words.
  if (!isVisible() && ended.state !== "stopped") {
    void mini.notify?.toast({ text: ended.state === "done" ? "The answer you asked the Browser for is ready." : "Mini could not finish a job you gave the Browser.", action: "Show", view: { viewId: "main" }, deliver: true }).catch(() => {});
  }
}

/**
 * The tabs a job worked in go when it is over: its pages stand under the answer. One the person is looking at, took over or put
 * somewhere stays, and so do all of them when the job failed, to show where it got stuck.
 */
async function closeJobTabs(job: Job): Promise<void> {
  if (job.state === "failed") return;
  const mine = runsOf(job), { tabs: open, activeId } = tabs.peek();
  for (const t of open) if (t.agent && t.run && mine.has(t.run.id) && t.id !== activeId && t.control !== "person" && !t.pinned && !t.group) await closeTab(t.id).catch(() => {});
}

// ---------------------------------------------------------------- following

interface RunNow { status?: unknown; text?: unknown; error?: unknown; conversationId?: unknown; card?: { waiting?: unknown; steps?: { title?: unknown }[]; current?: unknown } }
/** Ask where a job's run is. Answers false when the Agent does not know it. */
async function follow(job: Job): Promise<boolean> {
  let r: RunNow;
  try { r = await mini.call<RunNow>(RUN, { task: job.runId, card: true }); } catch (e) { if (codeOf(e) === "not_found") return false; throw e; }
  if (r?.status !== "running" && r?.status !== "waiting") {
    // While the ask is still open its own answer says it better: this one holds everything the run wrote on the way.
    if (!asked.has(job.id)) await settle(job.id, () => endOf(r, job), typeof r?.conversationId === "string" ? { chatId: r.conversationId } : {});
    return true;
  }
  const at = typeof r.card?.current === "number" ? r.card.current : -1, title = r.card?.steps?.[at]?.title;
  const step = typeof title === "string" && title ? title : undefined, waiting = r.status === "waiting" || r.card?.waiting === true;
  const was = jobNow.peek()[job.id];
  if (was?.step !== step || !!was?.waiting !== waiting) {
    jobNow.value = { ...jobNow.peek(), [job.id]: { ...(step ? { step } : {}), ...(waiting ? { waiting: true as const } : {}) } };
    island();
  }
  return true;
}

let looking = false;
/** One look at every job under way. Nothing is asked when there is none. */
export async function lookAtJobs(): Promise<void> {
  if (looking || !jobs.peek().some(isRun)) return;
  looking = true;
  try {
    await learnRuns();
    for (const job of jobs.peek().filter(isRun)) {
      const late = Date.now() - job.startedAt > JOB_LOST_MS;
      if (!job.runId) {
        // No run, and no ask of this view: the view that asked was closed before the Agent took the job.
        if (!asked.has(job.id) && (job.stopping || Date.now() - job.startedAt > UNTAKEN_MS)) await settle(job.id, () => (job.stopping ? { state: "stopped" } : { state: "failed", problem: LOST }));
        continue;
      }
      if (job.stopping && !cancelled.has(job.id)) await cancel(job);
      if (!await follow(job) || late) await settle(job.id, () => ({ state: "failed", problem: LOST }));
    }
  } catch { /* the Agent does not answer just now: the next look asks again */ }
  finally { looking = false; }
}

async function cancel(job: Job): Promise<void> {
  if (!job.runId) return;
  cancelled.add(job.id);
  await mini.call(CANCEL, { task: job.runId }).catch(() => { cancelled.delete(job.id); });
}

/** Stop: the run ends at its next step. Until then the card says so. */
export async function stopJob(id: string): Promise<void> {
  const job = jobs.peek().find((j) => j.id === id);
  if (!job || !isWorking(job) || job.stopping) return;
  try { await changeJob(id, (j) => (isWorking(j) ? { ...j, stopping: true } : j)); } catch { mini.ui.toastError("Couldn’t stop that. Try again."); return; }
  asked.get(id)?.abort();
  if (!job.runId) await learnRuns().catch(() => {});
  const known = jobs.peek().find((j) => j.id === id);
  if (known && isWorking(known)) await cancel(known);
}
/** The person pressed Stop on one of a job's tabs: the job is what they stopped. */
export const stopJobOfRun = (runId: string | undefined): void => { const job = jobOfRun(runId); if (job && isWorking(job)) void stopJob(job.id); };

/** What a job is doing, in a few words: the step in its tab, else the one its plan is at. */
export function jobLine(job: Job): string {
  if (job.stopping) return "Stopping…";
  const now = jobNow.value[job.id];
  if (now?.waiting) return "It needs your answer to go on.";
  const mine = runsOf(job);
  const steps = tabs.value.tabs.flatMap((t) => (t.agent && t.run && mine.has(t.run.id) ? agentSteps.value[t.id] ?? [] : [])).filter((s) => s.text);
  return steps.sort((a, b) => b.at - a.at)[0]?.text ?? now?.step ?? "Working on it…";
}
/** The tab a job works in now, to look at it. */
export const jobTab = (job: Job): string | undefined => {
  const mine = runsOf(job);
  return tabs.value.tabs.filter((t) => t.agent && !!t.run && mine.has(t.run.id)).sort((a, b) => b.lastActive - a.lastActive)[0]?.id;
};

// ---------------------------------------------------------------- on the card and the page

const unsaved = () => mini.ui.toastError("Couldn’t save that. Try again.");
/** Put the card away. The answer stays on the Answers page. */
export const putAway = (id: string): Promise<void> => changeJob(id, (j) => (isWorking(j) || j.seen ? j : { ...j, seen: true })).catch(unsaved);
export const forgetJob = (id: string): Promise<void> => changeJobs((list) => (list.some((j) => j.id === id && !isWorking(j)) ? removeJob(list, id) : list)).catch(unsaved);
/** The same words again, as a new job. The old card goes. */
export async function tryAgain(job: Job): Promise<void> { if (await startJob(job.ask)) await forgetJob(job.id); }
/** Go on with it in the Agent: its chat has everything it did, and the next question goes there. */
export function openJobChat(job: Pick<Job, "chatId">): void {
  if (job.chatId) mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "pane", params: { conversationId: job.chatId } });
}

// ---------------------------------------------------------------- the top band

const ISLAND = `jobs.${Math.random().toString(36).slice(2, 8)}`;
let up = false;
let last: Promise<unknown> = Promise.resolve();
const send = (call: () => Promise<unknown> | undefined) => { last = last.then(call).catch(() => {}); };
/** One live entry for this view's jobs, so they can be seen and stopped from anywhere. It never says what was asked: it also shows while Mini is locked. */
function island(ended?: Job): void {
  const now = jobs.peek().filter((j) => isWorking(j) && asked.has(j.id));
  const act = mini.activities;
  if (!act) return;
  if (!now.length) {
    if (!up) return;
    up = false;
    const done = ended?.state === "done";
    // With the Browser on screen the card under the page says it, and the band would only say it again.
    send(() => act.end(ISLAND, !ended || ended.state === "stopped" || isVisible() ? { dismissAfterMs: 0 }
      : { final: { title: done ? "Your answer is ready" : "A job in the Browser did not finish", subtitle: "Open Browser to see it", icon: done ? "check" : "warn", tint: done ? "ok" : "warn" } }));
    return;
  }
  const waits = now.some((j) => jobNow.peek()[j.id]?.waiting);
  const words = {
    title: now.length === 1 ? "Mini is doing a job for you" : `Mini is doing ${now.length} jobs for you`,
    actions: now.length === 1 ? [{ id: "stop", label: "Stop" }] : null, subtitle: waits ? "It needs your answer to go on" : null, staleAt: Date.now() + JOB_LOST_MS,
  };
  if (up) { send(() => act.update(ISLAND, words)); return; }
  up = true;
  send(() => act.start({ id: ISLAND, kind: "agent", icon: "agent", title: words.title, startedAt: Date.now(), staleAt: words.staleAt, ...(words.actions ? { actions: words.actions } : {}), ...(words.subtitle ? { subtitle: words.subtitle } : {}) }));
}

/** Read the list now and when another view changes it, and look after the jobs under way while this view is on screen. Returns the stop. */
export function startJobs(): () => void {
  const load = () => { void loadJobs().then(() => lookAtJobs()); };
  const stops = [
    mini.on?.("context", () => { jobs.value = []; jobNow.value = {}; jobsStatus.value = "loading"; load(); }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => { if (e.appId === mini.app?.id && e.workspace === workspaceNow() && e.key === KV.jobs) void loadJobs(); }),
    mini.activities?.onAction?.((e) => {
      const only = jobs.peek().filter((j) => isWorking(j) && asked.has(j.id));
      if (e.id === ISLAND && e.action === "stop" && only.length === 1 && only[0]) void stopJob(only[0].id);
    }),
    mini.activities?.onDismiss?.((e) => { if (e.id === ISLAND) up = false; }),
    mini.activeInterval?.(() => void lookAtJobs(), LOOK_MS),
  ];
  load();
  return () => { for (const stop of stops) stop?.(); };
}

/** Test seam. */
export function resetJobsForTests(): void {
  jobs.value = []; jobNow.value = {}; jobsStatus.value = "loading";
  runs.clear(); asked.clear(); cancelled.clear(); up = false; looking = false; queue = Promise.resolve(); last = Promise.resolve();
}
