// "Get one thing from a page", the live half: what the person's press starts, and what becomes of the row in the Answers list. The page
// is read by the worker (worker.ts), out of sight; only the page they are on is read in its own tab, as they see it. On a schedule the
// page watcher keeps going without this view and writes the row itself (show.ts).
import { signal } from "@preact/signals";
import { isWorking, removeJob, addJob, patchJob, type Job } from "../core/jobs";
import { tabShowing } from "../core/openQuote";
import { isWebUrl } from "../core/url";
import { capturePageActionSource, isCurrentPageActionSource } from "../integrations";
import { changeJob, changeJobs, jobs } from "../jobs";
import { quietToast } from "../live";
import { isVisible, mini } from "../mini";
import { answersScripts, evalIn, type PageInfo } from "../pages";
import { tabs, uid } from "../state";
import { activate, openTab } from "../tabActions";
import { everyWords } from "../watch/core/cadence";
import { problemWords } from "../watch/core/trouble";
import { READ_SCRIPT, readAnswer, watchUrl } from "../watch/core/page";
import type { Check, Watch } from "../watch/core/types";
import { jobOfWatch, notRead, onTop, saidBy } from "./core/job";
import type { PageAnswer, Speak } from "./core/types";

export interface Asked { url: string; title: string; ask: string; /** The page's own tab, when they ask about the page in front of them. */ tabId?: string; every?: "hour" | "day" | "week"; at?: string; speak?: Speak }
/** The form, and what it starts from. Null while it is closed. */
export const answerPanel = signal<Partial<Asked> | null>(null);

const ANSWER = "browser.page.answer.v1", CREATE = "browser.watch.create.v1", EDIT = "browser.watch.edit.v1", CHECK = "browser.watch.check.v1", REMOVE = "browser.watch.remove.v1";
/** Kept once the person said that their AI service may read pages for this. */
const YES_KEY = "browser.pageAnswer.model";
export const NEEDS_MODEL = "Mini can’t find this by itself. Your AI service can read the page’s text and look for it.";
export const NO_MODEL = "Mini needs an AI service to find this. Add one in Settings › Agent › Models, then try again.";
const LOST = "The Browser was closed before this was finished.";
/** Longer than a page and a model may take together. */
const LOST_MS = 240_000;
/** Days a repeated answer goes on before it says that it ended. */
const DAYS = 366;

const yes = async (): Promise<boolean> => (await mini.kv.get<unknown>(YES_KEY).catch(() => undefined)) === true;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const wordsOf = (e: unknown): string => { const m = (e as Error | null)?.message; return (typeof m === "string" && m.trim() ? m.trim() : "That did not work.").slice(0, 400); };

/** Whether the menu offers it on this tab: a web page of the person's own. */
export const canAsk = (tab: { url: string; agent?: boolean; private?: boolean } | null | undefined, page: PageInfo | undefined): boolean =>
  !!tab && !tab.agent && !tab.private && isWebUrl(tab.url) && !(page?.failed || page?.elsewhere || page?.askEngine);

// ---------------------------------------------------------------- the page in front

/** What the open tab shows once its text holds still, or nothing when it cannot be read or moved on: then it is loaded out of sight. */
async function readTab(tabId: string, url: string, most = 12_000): Promise<unknown> {
  const source = capturePageActionSource(tabId);
  if (!source || source.private || !answersScripts(tabId)) return undefined;
  let last = -1, raw: unknown;
  for (const from = Date.now(); Date.now() - from < most; await wait(400)) {
    raw = await Promise.race([evalIn<unknown>(tabId, READ_SCRIPT).catch(() => undefined), wait(5_000)]);
    const now = capturePageActionSource(tabId), r = readAnswer(raw);
    if (now?.url !== source.url || now.wvId !== source.wvId) return undefined;
    if (r && watchUrl(r.url) !== watchUrl(url)) return undefined;
    if (r?.ready && r.size > 0 && r.size === last) break;
    last = r?.size ?? -1;
  }
  const r = readAnswer(raw);
  return r && r.size > 0 && (isCurrentPageActionSource(source) || capturePageActionSource(tabId)?.url === source.url) ? raw : undefined;
}

// ---------------------------------------------------------------- asking

/** Rows this view is waiting for. */
const mine = new Map<string, Asked>();

/** Start it. The form closes and the card takes over. Answers why it cannot be started, or null. */
export async function askPage(o: Asked): Promise<string | null> {
  const ask = o.ask.trim(), url = watchUrl(o.url);
  if (!ask || !url) return "Say what you want, and from which page.";
  const job: Job = { id: uid("p"), ask, state: "working", startedAt: Date.now(), on: { url, title: o.title || url } };
  try { await changeJobs((list) => addJob(list, job)); } catch { return "Mini couldn’t save that. Try again."; }
  void run(job, { ...o, ask, url });
  return null;
}

async function run(job: Job, o: Asked): Promise<void> {
  mine.set(job.id, o);
  try {
    const allowModel = await yes();
    if (o.every) await onSchedule(job, o, allowModel);
    else {
      const page = o.tabId ? await readTab(o.tabId, o.url) : undefined;
      const r = await mini.call<{ needs: "model" } | { needs?: undefined; answer: PageAnswer; page: { title: string }; visitor: boolean }>(ANSWER, { url: o.url, ask: o.ask, allowModel, ...(page ? { page } : {}) });
      await settle(job.id, (j) => (r.needs ? notRead(j, allowModel ? NO_MODEL : NEEDS_MODEL, Date.now(), allowModel ? undefined : "model") : saidBy(j, { said: r.answer, title: r.page.title, visitor: r.visitor }, Date.now())));
    }
  } catch (e) { await settle(job.id, (j) => notRead(j, wordsOf(e), Date.now())); } finally { mine.delete(job.id); }
}

/** Once and now, then again by itself: a page watch that brings the answer. Its first look is the first answer. */
async function onSchedule(job: Job, o: Asked, allowModel: boolean): Promise<void> {
  const speak = o.speak ?? "different";
  const { watch, created } = await mini.call<{ watch: Watch; created: boolean; check?: Check }>(CREATE, { url: o.url, ask: o.ask, every: o.every, ...(o.at ? { at: o.at } : {}), answer: speak, tell: "notice", days: DAYS, allowModel });
  const repeat = { watch: watch.id, when: everyWords(watch.every, watch.at), speak: watch.rule.kind === "answer" ? watch.rule.speak : speak };
  if (!created) {
    const had = jobOfWatch(jobs.peek(), watch.id);
    if (had) {
      await changeJobs((list) => { const now = list.find((j) => j.id === had.id); if (!now) return list; const { seen: _s, ...rest } = now; return onTop(removeJob(list, job.id), rest); });
      quietToast("Mini already brings you this. Stop it first to change when.");
      return;
    }
  }
  await settle(job.id, (j) => fromWatch({ ...j, repeat }, watch, allowModel));
}

/** What a look of its watch left, as the row shows it. */
function fromWatch(j: Job, w: Watch, allowed: boolean): Job {
  if (w.problem) {
    const model = w.problem.code === "no_model";
    return notRead(j, model ? (allowed ? NO_MODEL : NEEDS_MODEL) : problemWords(w.problem.code), Date.now(), model && !allowed ? "model" : undefined);
  }
  return w.answer ? saidBy(j, { said: w.answer, title: w.title, visitor: true }, Date.now()) : notRead(j, "Mini will look again in a few minutes.", Date.now());
}

/** Keep how it ended. A row that was removed or stopped meanwhile stays that way. */
async function settle(id: string, end: (j: Job) => Job): Promise<void> {
  let done: Job | undefined;
  await changeJob(id, (j) => { done = isWorking(j) && !j.stopping ? end(j) : undefined; return done ?? (j.stopping ? stopped(j) : j); }).catch(() => { done = undefined; });
  if (done && !isVisible()) void mini.notify?.toast({ text: done.said ? "The answer you asked the Browser for is ready." : "Mini could not read the page you asked about.", action: "Show", view: { viewId: "main" }, deliver: true }).catch(() => {});
}
const stopped = (j: Job): Job => { const { stopping: _s, ...rest } = j; return { ...rest, state: "stopped", endedAt: Date.now(), seen: true }; };

// ---------------------------------------------------------------- on the card and the page

/** The person looked at this answer: it does not wait on Page updates, and no summary says it again. */
export function lookedAt(job: Job): void {
  if (job.repeat) void mini.call("browser.watch.seen.v1", { ids: [job.repeat.watch], seen: true }).catch(() => {});
}

const failed = () => mini.ui.toastError("That did not work. Try again.");
const working = (j: Job): Job => { const { problem: _p, needs: _n, seen: _s, endedAt: _e, ...rest } = j; return { ...rest, state: "working", startedAt: Date.now() }; };

/** Look again now: the same row, with its last answer until there is a new one. */
export async function askAgain(job: Job): Promise<void> {
  if (!job.on || mine.has(job.id)) return;
  try { await changeJob(job.id, working); } catch { failed(); return; }
  const o: Asked = { url: job.on.url, title: job.on.title, ask: job.ask };
  if (!job.repeat) { await run(job, o); return; }
  mine.set(job.id, o);
  try {
    const r = await mini.call<{ watch: Watch; check: Check }>(CHECK, { id: job.repeat.watch });
    const allowed = await yes();
    await settle(job.id, (j) => fromWatch(j, r.watch, allowed));
  } catch (e) { await settle(job.id, (j) => notRead(j, wordsOf(e), Date.now())); } finally { mine.delete(job.id); }
}

/** The person's yes: from now on their AI service reads the pages they ask about. Kept, so it is asked once. */
export async function letModelRead(job: Job): Promise<void> {
  try {
    await mini.kv.set(YES_KEY, true);
    if (job.repeat) await mini.call(EDIT, { id: job.repeat.watch, allowModel: true });
  } catch { failed(); return; }
  await askAgain(job);
}

/** Stop bringing it. What it said last stays on the list. */
export async function stopRepeating(job: Job): Promise<boolean> {
  if (!job.repeat) return true;
  try {
    await mini.call(REMOVE, { id: job.repeat.watch });
    await changeJob(job.id, (j) => { const { repeat: _r, ...rest } = j; return rest; });
    return true;
  } catch { failed(); return false; }
}

/** Stop waiting for one that is under way. The page may still be read, but nothing comes of it. */
export const stopAsking = (job: Job): Promise<void> => changeJob(job.id, (j) => (isWorking(j) ? (j.said ? { ...stopped(j), state: "done" } : stopped(j)) : j)).catch(failed);

/** Open the page where the answer stands: in the tab that shows it already, else in a new one. */
export async function openAtAnswer(url: string, said?: PageAnswer): Promise<void> {
  const quote = said?.parts[0]?.line.replace(/^…|…$/g, "") ?? "", there = tabShowing(url, tabs.peek().tabs);
  if (there) await activate(there.id);
  const id = there?.id ?? await openTab(url);
  if (id && quote) await (await import("../passageOpen")).showPassage(id, quote);
}

/** Rows whose view was closed while the page was read never end by themselves: say so once their time is over. */
export async function endLost(): Promise<void> {
  const now = Date.now(), lost = jobs.peek().filter((j) => j.on && isWorking(j) && !mine.has(j.id) && now - j.startedAt > LOST_MS);
  if (lost.length) await changeJobs((list) => lost.reduce((l, x) => patchJob(l, x.id, (j) => (isWorking(j) ? notRead(j, LOST, now) : j)), list)).catch(() => {});
}
