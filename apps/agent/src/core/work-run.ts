// One task a bot was given, run to its end (docs/design/company-and-federation.md § 2): the work is portal state, moved by
// compare-and-set (`claimed → running → done | failed | waiting_owner`), and only from the claim this device holds. Through
// the work gate (core/work.ts): someone else's task waits for the owner to start it; a run that stopped for an approval nobody
// could give here waits for the owner; a report going to people other than the owner waits for the owner's yes. A report that
// may go out is posted on the task as the bot (`via` its name) in the same step as the move to done, so it lands only while this
// device holds the claim; then the task moves to review if its board has a review column. While a run goes on (waiting on
// approvals too) this device renews its claim, and a run whose claim another device took back is stopped. The same steps run
// headless in the worker (the host router) and in the Agent view (the owner's Start).
import { addressParts, type BotAddress } from "@mini/types";
import type { Conversation, KvStore, RunStatus, WorkTrigger } from "./types";
import { registerLease } from "./work-lease";
import { checkBotRateLimit } from "./bot-engine";
import { sha256Hex } from "./store";
import { TASK_ASSIGN_TOOL } from "./virtual-names";
import { MAX_AT_ONCE_DEFER_MS, boardHold, ownBotId, reportBody, resolveRules, startsNow, taskGate, taskPrompt, type WorkError, type WorkState, type WorkTask, type WorkWait } from "./work";

/** The portal, as the bot's owner: only their own bots' tasks. */
export interface WorkPortal {
  task(id: string): Promise<WorkTask>;
  queue(): Promise<WorkTask[]>;
  /**
   * One compare-and-set; `report` with `to: "done"` is posted on the task as the bot in the same step, or not at all; with
   * `to: "waiting_owner", wait: "result"` it is the report that waits, kept on the portal for the owner's devices alone.
   */
  move(id: string, m: { from: WorkState; to: WorkState; host: string; wait?: WorkWait; code?: WorkError; report?: { body: string; via: string }; run?: string; reportHash?: string; deferUntil?: number }): Promise<WorkTask>;
  /** Decline only the reviewed held report; never translate this into a generic work move. */
  declineReport?(id: string, host: string, reviewed: HeldReportReview): Promise<WorkTask>;
  /** This host's claim goes on (`conflict` once another host holds it). */
  renew(id: string, host: string): Promise<void>;
  /** Brings the card to `column` as the bot (`via`), so the portal records the bot, not its owner, and keeps it from closing the work out. */
  column(id: string, column: string, via: string): Promise<void>;
}

/** How long work given back over the bot's runs per hour waits at least, and at most (the portal's limit). */
const MIN_DEFER_MS = 30_000;
const MAX_DEFER_MS = 60 * 60_000 - 1_000;

/** How often a run renews its claim: well inside the portal's 15 minutes before a claim may be taken back. */
export const RENEW_EVERY_MS = 60_000;

export interface WorkRunResult {
  runId: string;
  status: RunStatus;
  text: string;
  error?: string;
  /** It stopped for an approval nobody could give where it ran. */
  needsOwner?: boolean;
}

export interface WorkHost {
  portal: WorkPortal;
  kv: KvStore;
  /** The signed-in owner's user id on the portal. */
  owner: string;
  /** The bot as stored on this device. */
  bot(id: string): Promise<Conversation | undefined>;
  /**
   * One run of the bot on the task, in the task's own chat (core/work.ts `workChat`), held to Ask, memory off. `signal` aborts
   * it when this device no longer holds the task.
   */
  run(bot: Conversation, prompt: string, trigger: WorkTrigger, signal: AbortSignal, task: WorkTask): Promise<WorkRunResult>;
  now?(): number;
  /** Tests: how often the claim is renewed (default `RENEW_EVERY_MS`). */
  renewEveryMs?: number;
}

export type WorkOutcome =
  | { outcome: "done"; runId?: string }
  | { outcome: "failed"; error: string; runId?: string }
  | { outcome: "waiting"; wait: WorkWait; runId?: string }
  | { outcome: "skipped"; reason: string };

/**
 * A report held for the owner's yes. The portal keeps it, for the owner's devices alone, by `runId` and `hash` (of `text`):
 * any of them shows, edits and posts it, only the report waiting there now can be posted, and one turned down on any device
 * never is. The device that ran it keeps a copy too (`work-held:<task>`), for a portal that does not keep the text.
 */
export interface HeldReport { taskId: string; botId: string; runId: string; text: string; hash: string; at: number }
export type HeldReportReview = { run: string; hash: string };
export const heldKey = (taskId: string) => `work-held:${taskId}`;
export const reportHash = (text: string) => sha256Hex(text);

/** A late reply belongs to one run. Even an identical report can belong to a newer one. */
async function dropHeld(kv: KvStore, taskId: string, reviewed: HeldReportReview): Promise<void> {
  const key = heldKey(taskId);
  const cached = await kv.get<HeldReport>(key).catch(() => undefined);
  if (cached?.runId === reviewed.run && cached.hash === reviewed.hash) {
    await kv.compareExchange?.(key, cached, undefined).catch(() => undefined);
  }
}

/**
 * The report waiting for the owner on `t`: the portal's copy when it sends it (and its hash holds), else this device's when it
 * is the one waiting. A queue snapshot can predate a new report, so reading it never removes local data.
 */
export async function heldReport(kv: KvStore, t: Pick<WorkTask, "id" | "work" | "assignee">): Promise<HeldReport | undefined> {
  const waiting = t.work?.state === "waiting_owner" && t.work.wait === "result" ? t.work.held : undefined;
  const p = t.assignee ? addressParts(t.assignee) : null;
  if (!waiting || p?.kind !== "bot") return undefined;
  if (typeof waiting.body === "string" && reportHash(waiting.body) === waiting.hash) {
    return { taskId: t.id, botId: p.bot, runId: waiting.run, text: waiting.body, hash: waiting.hash, at: 0 };
  }
  const held = await kv.get<HeldReport>(heldKey(t.id)).catch(() => undefined);
  if (!held || held.taskId !== t.id || held.botId !== p.bot || held.runId !== waiting.run || held.hash !== waiting.hash) return undefined;
  return typeof held.text === "string" && reportHash(held.text) === held.hash ? held : undefined;
}

/** A new run can replace this report while the portal is acknowledging its completion. */
async function clearReviewed(kv: KvStore, taskId: string, reviewed: HeldReportReview) {
  const key = heldKey(taskId);
  const cached = await kv.get<HeldReport>(key).catch(() => undefined);
  if (cached?.runId === reviewed.run && cached.hash === reviewed.hash) {
    await kv.compareExchange?.(key, cached, undefined).catch(() => undefined);
  }
}

/** What went wrong with a task's work in detail, on the device it ran on: the portal keeps only a code. */
export interface WorkDetail { code: WorkError; detail: string; at: number }
export const detailKey = (taskId: string) => `work-detail:${taskId}`;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const code = (e: unknown) => (e && typeof e === "object" ? (e as { code?: unknown }).code : undefined);
/** Another device moved the work meanwhile: nothing more is this one's to do. */
const moved = (e: unknown) => code(e) === "conflict" || code(e) === "not_found";
/** The portal refused to start the work: a task it depends on is not done (`409`, `reason: blocked_by_dependencies`). */
const blockedErr = (e: unknown) => {
  const d = e && typeof e === "object" ? (e as { detail?: { reason?: unknown; blockers?: unknown } }).detail : undefined;
  return d?.reason === "blocked_by_dependencies" ? (Array.isArray(d.blockers) ? d.blockers : []) : null;
};
/** Why a blocked task waits, naming the unfinished tasks it depends on that the owner may read. */
export function blockedReason(blockers: unknown[]): string {
  const names = blockers.map((b) => (b && typeof b === "object" ? (b as { title?: unknown }).title : undefined)).filter((x): x is string => typeof x === "string" && !!x);
  const list = names.map((n) => `“${n}”`).join(", ");
  return names.length ? `It is blocked until ${list} ${names.length > 1 ? "are" : "is"} done.` : "It is blocked by a task that is not done yet.";
}

/** The review column of a board, if it has one that the task has not passed. */
export function reviewColumn(t: Pick<WorkTask, "column" | "columns">): string | null {
  const cols = t.columns ?? [];
  const i = cols.findIndex((c) => c.id === "review" || /\breview\b/i.test(c.name));
  if (i < 0) return null;
  const at = cols.findIndex((c) => c.id === t.column);
  return at >= 0 && at >= i ? null : cols[i].id;
}

/** The work done with its report, in one step the portal takes only from `from` as it holds it; then to review. */
async function finish(h: WorkHost, t: WorkTask, from: WorkState, host: string, via: string, body: string, fence: Record<string, unknown> = {}): Promise<void> {
  await h.portal.move(t.id, { from, to: "done", host, report: { body, via: via.slice(0, 60) }, ...fence });
  const review = reviewColumn(t);
  if (review) await h.portal.column(t.id, review, via.slice(0, 60)).catch(() => undefined);
}

// Portal permits takeover after 15 minutes. Budget one minute for transport and clock
// differences. Count from the request start, never the arrival of a delayed response.
const CLAIM_WINDOW_MS = 14 * 60_000;
function keepClaim(h: WorkHost, taskId: string, host: string, ac: AbortController, started: number) {
  const clock = () => h.now?.() ?? Date.now();
  let until = started + CLAIM_WINDOW_MS;
  let lost = false, stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const every = h.renewEveryMs ?? RENEW_EVERY_MS;
  const stop = () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    if (deadline !== undefined) clearTimeout(deadline);
  };
  const expire = () => {
    if (lost) return;
    lost = true;
    stop();
    ac.abort();
  };
  const expired = () => {
    if (clock() >= until) expire();
    return lost;
  };
  // Independent of the renewal promise. A partition can leave it unresolved indefinitely.
  const arm = () => {
    if (deadline !== undefined) clearTimeout(deadline);
    if (!expired()) deadline = setTimeout(expire, Math.max(0, until - clock()));
  };
  const beat = async () => {
    if (stopped || expired()) return;
    const sent = clock();
    try {
      await h.portal.renew(taskId, host);
      if (stopped || expired()) return;
      until = sent + CLAIM_WINDOW_MS;
      arm();
    } catch (e) {
      if (stopped) return;
      if (moved(e)) { expire(); return; }
      // A transient error is retried within the last confirmed window only.
    }
    if (!stopped && !expired()) timer = setTimeout(() => void beat(), every);
  };
  arm();
  if (!stopped) timer = setTimeout(() => void beat(), every);
  return { stop, get lost() { return expired(); } };
}

const LOST = "This device could no longer confirm its claim on the task. No report was posted.";
const NOT_ACCEPTED = "Your rules for this bot say it never takes work like this (Bot settings, Work rules).";

/**
 * Run a task this device claimed (`claimed` with `host`). `started`: the owner pressed Start, so work someone else gave the
 * bot runs now; it still reports to others only with the owner's yes.
 */
export async function runTask(h: WorkHost, taskId: string, host: string, o: { started?: boolean } = {}): Promise<WorkOutcome> {
  const t = await h.portal.task(taskId);
  if (t.work?.state !== "claimed" || t.work.host !== host) return { outcome: "skipped", reason: "This device does not hold the task." };
  const move = (to: WorkState, extra: { wait?: WorkWait; code?: WorkError; deferUntil?: number } = {}) => h.portal.move(taskId, { from: t.work!.state, to, host, ...extra });
  const at = () => h.now?.() ?? Date.now();
  const changed: WorkOutcome = { outcome: "skipped", reason: "This task moved before this device could record the outcome. Check the task for its current status." };
  const confirmed = async (request: Promise<WorkTask>) => {
    try {
      await request;
      return true;
    } catch (e) {
      if (moved(e)) return false;
      throw e;
    }
  };
  const waitForOwner = async (request: Promise<WorkTask>, wait: WorkWait, runId?: string): Promise<WorkOutcome> =>
    await confirmed(request) ? { outcome: "waiting", wait, ...(runId ? { runId } : {}) } : changed;

  // A failure goes to the portal as a code; its detail is kept here, for the owner.
  const fail = async (code: WorkError, detail: string, via: (to: WorkState, extra: { code: WorkError }) => Promise<WorkTask>, runId?: string, lost?: () => boolean): Promise<WorkOutcome> => {
    const error = detail.slice(0, 400);
    await h.kv.set(detailKey(taskId), { code, detail: error, at: at() } satisfies WorkDetail).catch(() => undefined);
    if (lost?.()) return { outcome: "skipped", reason: LOST };
    if (!await confirmed(via("failed", { code }))) return changed;
    return { outcome: "failed", error, ...(runId ? { runId } : {}) };
  };
  const botId = ownBotId(t.assignee, h.owner);
  const bot = botId ? await h.bot(botId) : undefined;
  if (!bot?.bot || !botId) return fail("bot_missing", "That bot is not on the device that took the task.", move);
  // A task it depends on is not done: the claim goes back to the queue (no run is counted), and nothing starts it when the
  // blocker is done; the owner's next pull, or their Start, does.
  const giveBack = async (blockers: unknown[]): Promise<WorkOutcome> => {
    await move("queued").catch(() => undefined);
    return { outcome: "skipped", reason: blockedReason(blockers) };
  };
  if (t.blocked) return giveBack(t.blockedBy?.filter((b) => !b.done) ?? []);
  const address = (t.bot?.address ?? t.assignee) as BotAddress;
  // the owner's rules for this bot decide, for everyone who shaped the task; work it never takes is not run, even on Start
  const rules = resolveRules(bot);
  if (taskGate(t, address, rules).start === "never") return fail("not_accepted", NOT_ACCEPTED, (to, x) => move(to, x));
  if (!startsNow(taskGate(t, address, rules), o.started)) {
    return waitForOwner(move("waiting_owner", { wait: "start" }), "start");
  }
  // AGT-50 · The owner's limits on board tasks: a task without the bot's tag waits for their Start; over "at most N at once",
  // the claim goes back to the queue for a while. Both only hold back work that would start on its own.
  const runningNow = async () => (await h.portal.queue()).filter((x) => x.id !== taskId && x.work?.state === "running" && (x.bot?.address ?? x.assignee) === address).length;
  const hold = await boardHold(t, rules, o.started, runningNow).catch(() => "busy" as const);
  if (hold === "tag") {
    return waitForOwner(move("waiting_owner", { wait: "start" }), "start");
  }
  if (hold === "busy") {
    await move("queued", { deferUntil: at() + MAX_AT_ONCE_DEFER_MS }).catch(() => undefined);
    return { outcome: "skipped", reason: `${bot.title} already runs as many board tasks as its limit allows (${rules.maxAtOnce} at once): this one waits in the queue.` };
  }
  // The bot's own limits hold for tasks as for mail and triggers: an open circuit fails the task (its owner resets the bot and
  // tries again); over its runs per hour, the claim goes back to the queue, deferred until the bot may run again, so no host
  // takes it again at once.
  if (bot.botHealth?.circuitOpen && !o.started) return fail("circuit_open", "The bot stopped running by itself after repeated failures. Reset it in the bot's settings, then try again.", move);
  const rate = await checkBotRateLimit(h.kv, bot, at(), { consume: true });
  if (!rate.allowed) {
    const deferUntil = at() + Math.min(MAX_DEFER_MS, Math.max(MIN_DEFER_MS, rate.retryAfterMs ?? MIN_DEFER_MS));
    await move("queued", { deferUntil }).catch(() => undefined);
    return { outcome: "skipped", reason: "The bot is over its runs per hour: the task waits in the queue until it may run again." };
  }
  // The task as the run starts is what it runs on and what decides it: an edit since the claim counts.
  let now: WorkTask;
  const sentAt = at();
  try {
    now = await h.portal.move(taskId, { from: "claimed", to: "running", host });
  } catch (e) {
    const blockers = blockedErr(e);
    if (blockers) return giveBack(blockers);
    if (moved(e)) return { outcome: "skipped", reason: "The work moved meanwhile." };
    throw e;
  }
  const running = (to: WorkState, extra: { wait?: WorkWait; code?: WorkError } = {}) => h.portal.move(taskId, { from: "running", to, host, ...extra });
  const startExpired = () => at() >= sentAt + CLAIM_WINDOW_MS;
  if (startExpired()) return { outcome: "skipped", reason: LOST };
  const gate = taskGate(now, address, rules);
  if (gate.start === "never") return fail("not_accepted", NOT_ACCEPTED, running, undefined, startExpired);
  // an edit since the claim that took the bot's tag away counts too
  if (!startsNow(gate, o.started) || (await boardHold(now, { ...(rules.tag ? { tag: rules.tag } : {}) }, o.started, async () => 0)) === "tag") {
    return waitForOwner(running("waiting_owner", { wait: "start" }), "start");
  }
  const trigger: WorkTrigger = { taskId, bot: address, botName: bot.title, depth: now.depth, own: gate.from === "owner", workspaceId: now.workspaceId, projectId: now.projectId };
  const ac = new AbortController();
  const claim = keepClaim(h, taskId, host, ac, sentAt);
  if (claim.lost) return { outcome: "skipped", reason: LOST };
  const release = registerLease(trigger, () => !claim.lost);
  let r: WorkRunResult;
  try {
    r = await h.run(bot, taskPrompt(now, address, bot.botMayAssign ? { assignTool: TASK_ASSIGN_TOOL } : {}), trigger, ac.signal, now);
  } catch (e) {
    if (claim.lost) return { outcome: "skipped", reason: LOST };
    return fail("not_started", `The run could not start: ${errText(e)}`, running, undefined, () => claim.lost);
  } finally {
    release();
    claim.stop();
  }
  if (claim.lost) return { outcome: "skipped", reason: LOST };
  if (r.needsOwner) {
    return waitForOwner(running("waiting_owner", { wait: "approval" }), "approval", r.runId);
  }
  if (r.status !== "done") {
    const code: WorkError = r.status === "stopped" ? "run_stopped" : "run_failed";
    return fail(code, r.error ?? (code === "run_stopped" ? "The run stopped early." : "The run failed."), running, r.runId, () => claim.lost);
  }
  if (gate.results === "ask") {
    const text = reportBody(r.text);
    const hash = reportHash(text);
    const held = { taskId, botId, runId: r.runId, text, hash, at: at() } satisfies HeldReport;
    const key = heldKey(taskId);
    if (h.kv.compareExchange) {
      const before = await h.kv.get<HeldReport>(key);
      if (claim.lost || !await h.kv.compareExchange(key, before, held)) return { outcome: "skipped", reason: LOST };
    } else await h.kv.set(key, held);
    if (claim.lost) {
      await dropHeld(h.kv, taskId, { run: r.runId, hash });
      return { outcome: "skipped", reason: LOST };
    }
    try {
      // the portal keeps it for the owner's devices alone, so any of them can show, edit and post it
      await h.portal.move(taskId, { from: "running", to: "waiting_owner", host, wait: "result", run: r.runId, reportHash: hash, report: { body: text, via: bot.title.slice(0, 60) } });
    } catch (e) {
      if (moved(e)) {
        await clearReviewed(h.kv, taskId, { run: r.runId, hash });
        return { outcome: "skipped", reason: LOST };
      }
      throw e;
    }
    return { outcome: "waiting", wait: "result", runId: r.runId };
  }
  try {
    await finish(h, now, "running", host, bot.title, reportBody(r.text));
  } catch (e) {
    if (moved(e)) return { outcome: "skipped", reason: LOST };
    throw e;
  }
  return { outcome: "done", runId: r.runId };
}

/** The owner starts work that waits for them: claimed here, then run (the view, where approvals can be answered). */
export async function startWaiting(h: WorkHost, taskId: string, host: string): Promise<WorkOutcome> {
  const t = await h.portal.task(taskId);
  if (t.work?.state !== "waiting_owner" || t.work.wait === "result") return { outcome: "skipped", reason: "It no longer waits to be started." };
  try {
    await h.portal.move(taskId, { from: "waiting_owner", to: "claimed", host });
  } catch (e) {
    const blockers = blockedErr(e);
    if (blockers) return { outcome: "skipped", reason: blockedReason(blockers) };
    if (moved(e)) return { outcome: "skipped", reason: "It was started meanwhile." };
    throw e;
  }
  return runTask(h, taskId, host, { started: true });
}

/** The longest report a task takes (the portal's comment limit). */
export const MAX_REPORT = 4000;

/**
 * The owner lets a held report go: `text`, what they read (and perhaps edited) of it, is posted on the task as the bot as given
 * (less the surrounding whitespace a comment never keeps), and the work is done. Only the report waiting now, from this device,
 * can be let go.
 */
export async function postHeld(h: WorkHost, taskId: string, host: string, text: string, reviewed?: HeldReportReview): Promise<WorkOutcome> {
  const body = typeof text === "string" ? text.trim() : "";
  if (!body || body.length > MAX_REPORT) throw Object.assign(new Error(`A report is 1–${MAX_REPORT} characters.`), { code: "invalid_input" });
  const cached = reviewed ? undefined : await h.kv.get<HeldReport>(heldKey(taskId)).catch(() => undefined);
  const t = await h.portal.task(taskId);
  if (reviewed && (reviewed.run !== t.work?.held?.run || reviewed.hash !== t.work?.held?.hash)) {
    return { outcome: "skipped", reason: "The held report changed. Review the current report before posting." };
  }
  if (t.work?.state !== "waiting_owner" || t.work.wait !== "result") {
    if (cached && (t.work?.state === "done" || t.work?.state === "failed")) {
      await h.kv.compareExchange?.(heldKey(taskId), cached, undefined).catch(() => undefined);
    }
    return { outcome: "skipped", reason: "No report waits for you on this task." };
  }
  const held = await heldReport(h.kv, t);
  if (!held) return { outcome: "skipped", reason: "The report waiting is on the device that ran the task (this portal does not keep it)." };
  const bot = await h.bot(held.botId);
  // One step, for this run's report only: posted once, and done only if it is posted (a report that fails to post still waits).
  try {
    await finish(h, t, "waiting_owner", host, bot?.title ?? t.bot?.name ?? "Bot", body, { run: held.runId, reportHash: held.hash });
  } catch (e) {
    if (moved(e)) return { outcome: "skipped", reason: "The task moved meanwhile." };
    throw e;
  }
  await clearReviewed(h.kv, taskId, { run: held.runId, hash: held.hash });
  return { outcome: "done", runId: held.runId };
}

/** The owner turns work down: it fails with their reason, and any held report is dropped. */
export async function declineWaiting(h: WorkHost, taskId: string, host: string, reviewed?: HeldReportReview): Promise<WorkOutcome> {
  if (reviewed) {
    if (!h.portal.declineReport) return { outcome: "skipped", reason: "This Portal cannot safely turn down a reviewed report." };
    try { await h.portal.declineReport(taskId, host, reviewed); }
    catch (e) {
      if (code(e) === "conflict") return { outcome: "skipped", reason: "This report is no longer waiting. Check now to see the current report." };
      if (code(e) === "not_found") return { outcome: "skipped", reason: "Could not turn down this report safely. Check now; this Portal may need an update." };
      return { outcome: "skipped", reason: "Could not confirm that this report was turned down. Use Check now before trying again." };
    }
    await clearReviewed(h.kv, taskId, reviewed);
  } else {
    const task = await h.portal.task(taskId);
    if (task.work?.state !== "waiting_owner" || task.work.wait === "result") {
      return { outcome: "skipped", reason: "The task changed. Review the current work before turning it down." };
    }
    try { await h.portal.move(taskId, { from: "waiting_owner", to: "failed", host, code: "declined" }); }
    catch (e) {
      if (moved(e)) return { outcome: "skipped", reason: "The task moved meanwhile." };
      throw e;
    }
  }
  return { outcome: "failed", error: "Its owner turned it down." };
}

/** What the Work page says about one task. */
export function workLine(t: Pick<WorkTask, "work">): string {
  const w = t.work;
  if (!w) return "No work";
  switch (w.state) {
    case "queued": return "Queued";
    case "claimed": return "Taken by a device";
    case "running": return "Working on it";
    case "done": return "Done";
    case "failed": return `Failed${w.error ? `: ${w.error}` : ""}`;
    case "waiting_owner":
      return w.wait === "result" ? "Report waits for your yes" : w.wait === "approval" ? "Stopped for your approval" : "Waits for you to start it";
  }
}
