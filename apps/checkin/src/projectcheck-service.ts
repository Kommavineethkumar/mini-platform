// Prompt 34: running a recurring project check (see `projectcheck.ts` for the rules). Everything the check keeps is the
// owner's, on their host: the check and its run ledger in the app's storage, its timing in a host schedule entry. The
// portal holds only what is shared: the published digest (once per period, `POST /projects/{p}/check-digests`) and who
// opened it (`/project-updates/{id}/seen`).
import { bare, cut, explain, personal, type Context, type Task } from "./core";
import {
  canRun, checkKey, CHECK_KIND, describeSchedule, gatherInputs, HOST_WINDOW_MS, hostEntry, isPerson, missedPeriods, mockProvider, normalizeFilters, periodOf,
  scopeHash, sortMembers, upsertRun, validateSchedule, widenedBy,
  type CheckFilters, type CheckRun, type CheckSchedule, type DigestProvider, type FailStage, type Member, type ProjectCheck,
} from "./projectcheck";
import { wasRefused } from "./checkinReceipt";
import { doneOf, type BoardAnswer, type Client } from "./service";

export interface HostSchedule { set(entry: ReturnType<typeof hostEntry>): Promise<void>; remove(id: string): Promise<void> }
export type Actor = { kind: string; appId?: string };
const PERSON_ONLY = (what: string) => Object.assign(new Error(`Only the owner, in person, can ${what}.`), { code: "forbidden" });
export interface CheckEnv {
  client: Client;
  now: () => number;
  schedule?: HostSchedule;
  provider?: (c: ProjectCheck) => DigestProvider;
  newId?: () => string;
}

const enc = encodeURIComponent;
export const CHECKS_KEY = "checkin:checks";
export const checkKv = (id: string) => `checkin:check:${id}`;
export const runsKv = (id: string) => `checkin:check-runs:${id}`;

/** A portal refusal that means "this person may not do this here (any more)", not "try again later". */
export function accessLost(e: unknown): boolean {
  const x = e as { status?: number; code?: string } | null;
  return x?.status === 401 || x?.status === 403 || x?.status === 404 || ["forbidden", "not_found", "unauthorized", "unauthenticated"].includes(x?.code ?? "");
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export async function listCheckIds(env: CheckEnv): Promise<string[]> { return (await env.client.get<string[]>(CHECKS_KEY)) ?? []; }
export async function loadCheck(env: CheckEnv, id: string): Promise<ProjectCheck | null> { return env.client.get<ProjectCheck>(checkKv(id)); }
export async function loadRuns(env: CheckEnv, id: string): Promise<CheckRun[]> { return (await env.client.get<CheckRun[]>(runsKv(id))) ?? []; }
/**
 * Changes one kept value from what it is at that moment, so that two windows and a wake of the host never write over each other. `to` can be
 * asked again when it changed meanwhile, and answers undefined to leave it. Answers what is kept now.
 */
async function change<T>(env: CheckEnv, k: string, to: (was: T | null) => T | undefined): Promise<T | null> {
  const { client } = env;
  if (!client.history) { const was = await client.get<T>(k), next = to(was); if (next !== undefined) await client.set(k, next); return next ?? was; }
  for (let attempt = 0; attempt < 10; attempt++) {
    const values = (await client.history("getMany", { keys: [k] }))?.values;
    if (!values || typeof values !== "object") break;
    const present = Object.hasOwn(values, k), was = (values[k] ?? null) as T | null, next = to(was);
    if (next === undefined) return was;
    const r = await client.history("compareExchange", { key: k, expected: present ? { present, value: values[k] } : { present }, replacement: { present: true, value: next } });
    if (r?.swapped === true) return next;
  }
  throw new Error("Mini could not keep what changed in this check. Try again.");
}
/** One that was removed stays removed: null. */
const changeCheck = (env: CheckEnv, id: string, to: (c: ProjectCheck) => ProjectCheck | undefined) => change<ProjectCheck>(env, checkKv(id), c => (c ? to(c) : undefined));
const changeRuns = async (env: CheckEnv, id: string, to: (runs: CheckRun[]) => CheckRun[] | undefined): Promise<CheckRun[]> => (await change<CheckRun[]>(env, runsKv(id), runs => to(runs ?? []))) ?? [];
/** A run that took so long that the week was begun again says nothing about it any more; a wake that was counted meanwhile stays counted. */
const saveRun = (env: CheckEnv, id: string, run: CheckRun) => changeRuns(env, id, runs => {
  const has = runs.find(r => r.period === run.period);
  return has && has.attempts > run.attempts ? undefined : upsertRun(runs, { ...run, duplicateWakes: Math.max(run.duplicateWakes, has?.duplicateWakes ?? 0) });
});
const hostEntryKey = (e: ReturnType<typeof hostEntry>) => `${e.enabled ? 1 : 0}|${e.daily}|${e.days.join(",")}|${e.tzOffsetMinutes}|${e.label}`;
const unschedule = async (env: CheckEnv, id: string) => { try { await env.schedule?.remove(`pc.${id}`.slice(0, 64)); } catch { /* nothing scheduled */ } };
/** Sets the host's entry for a check as it is kept. One that was paused, changed or removed in another window while the host was told is told again. */
async function syncHost(env: CheckEnv, c: ProjectCheck): Promise<string | undefined> {
  if (!env.schedule) return undefined;
  for (let is: ProjectCheck = c, again = false, n = 0; n < 5; n++) {
    const entry = hostEntry(is, env.now()), key = hostEntryKey(entry);
    if (is.hostSyncKey === key && !again) return undefined;
    try { await env.schedule.set(entry); } catch (e) { return `The schedule was not updated: ${message(e)}`; }
    const same = (x: ProjectCheck) => hostEntryKey(hostEntry(x, env.now())) === key;
    const kept = await changeCheck(env, c.id, x => (same(x) ? { ...x, hostSyncKey: key } : undefined));
    if (!kept) { await unschedule(env, c.id); return undefined; }
    if (same(kept)) return undefined;
    is = kept; again = true;
  }
  return "The schedule was not updated: the check kept changing.";
}

interface Live { owner: Member; audience: Member[]; tasks: Task[]; doneColumn: string }
/** Reads, as whoever is signed in, who they are, who can open the project (and so read a digest), and its board. */
async function readProject(client: Client, project: string, withBoard: boolean): Promise<Omit<Live, "tasks" | "doneColumn"> & Partial<Live>> {
  // Everyone the portal lets open the project (org admins, workspace and project members), not only its member list.
  const [meRes, readersRes, boardRes] = await Promise.all([
    client.request<{ user: { id: string; name: string } }>("GET", "me"),
    client.request<{ readers: { userId: string; name: string }[] }>("GET", `projects/${enc(project)}/check-digests/audience`),
    withBoard ? client.request<BoardAnswer>("GET", `projects/${enc(project)}/board`) : Promise.resolve(null),
  ]);
  const me = meRes.user;
  const audience = sortMembers(readersRes.readers.map(m => ({ userId: m.userId, name: m.name })));
  if (!boardRes) return { owner: { userId: me.id, name: me.name }, audience };
  return { owner: { userId: me.id, name: me.name }, audience, tasks: boardRes.tasks, doneColumn: doneOf(boardRes.board) };
}

// ------------------------------------------------------------------------------------------------- preview and save

export interface CheckInput { schedule: Partial<CheckSchedule>; filters?: Partial<CheckFilters>; title?: string }
/** What the check would read and who would read its result, before anything is saved or scheduled. */
export async function previewCheck(env: CheckEnv, ctx: Context, input: CheckInput) {
  if (personal(ctx) || !ctx.org || !ctx.project) throw Object.assign(new Error("A recurring check needs a project in a team workspace."), { code: "conflict" });
  const schedule = validateSchedule(input.schedule), filters = normalizeFilters(input.filters);
  const project = bare(ctx.project);
  const live = await readProject(env.client, project, true);
  const now = env.now();
  const draft = draftCheck(ctx, live.owner, live.audience, schedule, filters, input.title, now, "preview");
  const gathered = gatherInputs(live.tasks!, live.doneColumn!, now, schedule.timeZone, filters);
  const digest = await mockProvider("mock").write({ check: draft, period: periodOf(now, schedule.timeZone), gathered });
  return {
    check: draft, gathered, digest, audience: live.audience, scopeHash: scopeHash(draft.scope), when: describeSchedule(draft, now),
    definitions: {
      testTask: `An open task labelled ${filters.testLabels.map(l => `"${l}"`).join(" or ")} whose due date is before today (${schedule.timeZone}).`,
      staleReview: `An open task in ${filters.reviewColumns.map(c => `"${c}"`).join(" or ")}, or waiting for approval, that has not changed for ${filters.staleDays} days.`,
      audience: "Everyone who can open the project (its members, the workspace's members and the organisation's admins) can read a published digest in the project's updates.",
      delivery: "Published as a project update inside Mini. Nothing is mailed, messaged or sent to a webhook.",
    },
  };
}

function draftCheck(ctx: Context, owner: Member, audience: Member[], schedule: CheckSchedule, filters: CheckFilters, title: string | undefined, now: number, id: string): ProjectCheck {
  return {
    id, kind: CHECK_KIND, title: cut((title ?? "").trim(), 80) || "Weekly test and review check", owner,
    scope: { account: ctx.account, org: bare(ctx.org), workspace: bare(ctx.workspace), project: bare(ctx.project), audience, filters },
    schedule, status: "active", target: "project_update", provider: "mock", createdAt: now, updatedAt: now,
  };
}

/**
 * Saves and schedules the check the owner previewed. `previewHash` must be the scope the preview showed: if the members
 * changed in between, the owner previews again rather than scheduling for people they did not see.
 */
export async function saveCheckFromPreview(env: CheckEnv, ctx: Context, input: CheckInput & { previewHash: string; id?: string }, actor: Actor = { kind: "user" }) {
  if (!isPerson(actor)) throw PERSON_ONLY("schedule or change a recurring check");
  const p = await previewCheck(env, ctx, input);
  if (p.scopeHash !== input.previewHash) throw Object.assign(new Error("The project's members changed since the preview. Preview again."), { code: "preview_stale" });
  const now = env.now();
  const existing = input.id ? await loadCheck(env, input.id) : null;
  if (existing && existing.owner.userId !== p.check.owner.userId) throw Object.assign(new Error("Only the check's owner can change it."), { code: "not_owner" });
  const id = existing?.id ?? env.newId?.() ?? `${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  // Keep the approval only while it covers exactly this scope: a new audience, project or filters asks the owner again
  // (the next run waits for approval). Saving never un-pauses a check: resuming and approving do.
  const made = (was: ProjectCheck | null): ProjectCheck => ({
    ...p.check, id, createdAt: was?.createdAt ?? now, updatedAt: now, approval: was?.approval?.scopeHash === p.scopeHash ? was.approval : undefined, provider: was?.provider ?? "mock",
    ...(was ? { status: was.status, pausedReason: was.pausedReason, activeSince: was.activeSince, hostSyncKey: was.hostSyncKey } : {}),
  });
  const check = (await change<ProjectCheck>(env, checkKv(id), made)) ?? made(null);
  const note = await syncHost(env, check);
  await change<string[]>(env, CHECKS_KEY, ids => (ids?.includes(id) ? undefined : [...ids ?? [], id]));
  return { check, when: describeSchedule(check, now), note };
}

export async function setPaused(env: CheckEnv, id: string, paused: boolean, actor: Actor = { kind: "user" }) {
  if (!paused && !isPerson(actor)) throw PERSON_ONLY("resume a recurring check");
  const c = await loadCheck(env, id);
  if (!c) throw Object.assign(new Error("No such check."), { code: "not_found" });
  const now = env.now();
  if (!paused) {
    // Resuming after a lost access proves the access is back; a widened scope is resumed by approving it.
    if (c.pausedReason === "scope_widened") throw Object.assign(new Error("The audience grew. Approve the held run to resume."), { code: "approval_needed" });
    const live = await readProject(env.client, c.scope.project, false);
    if (live.owner.userId !== c.owner.userId) throw Object.assign(new Error(`Only ${c.owner.name} can resume this check.`), { code: "not_owner" });
  }
  // Weeks that passed while paused are not "missed": the ledger restarts from now.
  const next = await changeCheck(env, id, is => {
    if (!paused && is.pausedReason !== c.pausedReason) throw Object.assign(new Error("This check changed in another window. Look at it again before resuming."), { code: "conflict" });
    return { ...is, status: paused ? "paused" : "active", pausedReason: paused ? "owner" : undefined, updatedAt: now, ...(paused ? {} : { activeSince: now }) };
  });
  if (!next) throw Object.assign(new Error("No such check."), { code: "not_found" });
  const note = await syncHost(env, next);
  return { check: next, when: describeSchedule(next, now), note };
}

export async function removeCheck(env: CheckEnv, id: string, actor: Actor = { kind: "user" }) {
  if (!isPerson(actor)) throw PERSON_ONLY("remove a recurring check");
  await env.client.set(checkKv(id), null);
  await env.client.set(runsKv(id), []);
  await change<string[]>(env, CHECKS_KEY, ids => (ids?.includes(id) ? ids.filter(x => x !== id) : undefined));
  await unschedule(env, id);
  return { removed: true };
}

// ------------------------------------------------------------------------------------------------- a run

type Trigger = CheckRun["trigger"];
export interface RunResult { run: CheckRun | null; duplicate?: boolean; missed?: string[]; note?: string; unknown?: boolean; retryUnavailable?: boolean }
interface RunInput { checkId: string; scheduledFor?: number; trigger?: Trigger; retryPeriod?: string }

const activeSince = (c: ProjectCheck) => c.activeSince ?? c.createdAt;

/** Writes down the weeks that passed with no run. Safe to call on every wake and every open. */
export async function recordMissed(env: CheckEnv, c: ProjectCheck, excluding?: string): Promise<{ missed: string[]; runs: CheckRun[] }> {
  if (c.status !== "active") return { missed: [], runs: await loadRuns(env, c.id) };
  let missed: ReturnType<typeof missedPeriods> = [];
  const next = await changeRuns(env, c.id, runs => {
    missed = missedPeriods(c, runs, activeSince(c), env.now(), excluding);
    return missed.length ? missed.reduce((all, m) => upsertRun(all, { period: m.period, scheduledFor: m.scheduledFor, status: "missed", trigger: "ledger", startedAt: env.now(), finishedAt: env.now(), attempts: 0, duplicateWakes: 0, note: "The window passed while Mini was closed, asleep or paused; it was not run late." }), runs) : undefined;
  });
  return { missed: missed.map(m => m.period), runs: next };
}

/**
 * One window of a check: the host's wake (`scheduledFor`), the owner's "Run now", or a retry. Idempotent per week. Whatever
 * the outcome, the host entry is set again afterwards for the offset at the next window (and off while paused).
 */
export async function runCheck(env: CheckEnv, input: RunInput): Promise<RunResult> {
  const r = await runWindow(env, input);
  if (r.unknown || r.retryUnavailable) return r;
  const c = await loadCheck(env, input.checkId);
  const note = c ? await syncHost(env, c) : undefined;
  return note ? { ...r, note } : r;
}

async function runWindow(env: CheckEnv, input: RunInput): Promise<RunResult> {
  const saved = await loadCheck(env, input.checkId);
  if (!saved) { await unschedule(env, input.checkId); return { run: null, unknown: true }; }
  let c = saved;
  const now = env.now(), trigger: Trigger = input.trigger ?? "schedule";
  // The host's own time, which is never older than what it keeps (18 hours). Any other would run, and publish, a week that is not this one.
  const due = input.scheduledFor, at = typeof due === "number" && due > now - 2 * HOST_WINDOW_MS && due <= now + 60_000 ? due : now;
  const retryPeriod = trigger === "retry" ? input.retryPeriod : undefined;
  const exactRetry = retryPeriod !== undefined;
  if (trigger === "retry" && !exactRetry && !Number.isFinite(input.scheduledFor)) return { run: null, retryUnavailable: true };
  const period = retryPeriod ?? periodOf(at, c.schedule.timeZone);
  const { missed, runs } = exactRetry ? { missed: [], runs: await loadRuns(env, c.id) } : await recordMissed(env, c, period);
  const existing = runs.find(r => r.period === period);
  if (exactRetry && (!existing?.failure?.retryable || (existing.status !== "failed" && existing.status !== "publishing"))) {
    return { run: null, retryUnavailable: true };
  }
  if (c.status === "paused" && trigger === "schedule") {
    if (existing) return { run: existing, duplicate: true, missed };
    const run: CheckRun = { period, scheduledFor: at, status: "skipped_paused", trigger, startedAt: now, finishedAt: now, attempts: 0, duplicateWakes: 0, note: c.pausedReason === "owner_access_lost" ? "Paused: the owner lost access to the project." : c.pausedReason === "scope_widened" ? "Paused: the audience grew and waits for the owner's approval." : "Paused by the owner." };
    await changeRuns(env, c.id, all => (all.some(r => r.period === period) ? undefined : upsertRun(all, run)));
    return { run, missed };
  }
  // The week is taken in one step with the look at it: of a wake and "Run now", or two windows, at the same moment one runs it.
  let resume: CheckRun | undefined, duplicate = false;
  const begun = (existing: CheckRun | undefined): CheckRun => {
    duplicate = canRun(existing, now, trigger) === "duplicate";
    if (duplicate) return { ...existing!, duplicateWakes: existing!.duplicateWakes + 1 };
    resume = existing?.status === "publishing" && existing.digest ? existing : undefined;
    return { period, scheduledFor: existing?.scheduledFor ?? at, status: "running", trigger, startedAt: now, attempts: (existing?.attempts ?? 0) + 1, duplicateWakes: existing?.duplicateWakes ?? 0, ...(resume ? { digest: resume.digest, gathered: resume.gathered } : {}) };
  };
  const mine = (all: CheckRun[]) => all.find(r => r.period === period);
  let run = mine(await changeRuns(env, c.id, all => upsertRun(all, begun(mine(all)))))!;
  if (duplicate) return { run, duplicate: true, missed };
  const finish = async (patch: Partial<CheckRun>) => { run = { ...run, ...patch, finishedAt: env.now() }; await saveRun(env, c.id, run); return run; };
  const fail = (stage: FailStage, e: unknown) => finish({ status: "failed", failure: { stage, message: message(e), retryable: true } });
  const lose = async (stage: FailStage, why: string) => {
    await pauseFor(env, c, "owner_access_lost");
    return finish({ status: "blocked_access", failure: { stage, message: why, retryable: false } });
  };

  // 1. Is the owner still the one signed in here, and may they still see the project? Who would read the result?
  let live: Awaited<ReturnType<typeof readProject>>;
  try { live = await readProject(env.client, c.scope.project, !resume); }
  catch (e) { return { run: accessLost(e) ? await lose("access", `${c.owner.name} can no longer open the project: ${message(e)}`) : await fail("gather", e), missed }; }
  if (live.owner.userId !== c.owner.userId) return { run: await lose("access", `Signed in as ${live.owner.name}, not the check's owner ${c.owner.name}. Nothing was gathered.`), missed };
  const hash = scopeHash({ ...c.scope, audience: live.audience });
  run = { ...run, audience: live.audience, scopeHash: hash };

  // 2. Gather and write the digest (a resumed publication keeps the digest it was about to publish).
  if (!resume) {
    const gathered = gatherInputs(live.tasks!, live.doneColumn!, now, c.schedule.timeZone, c.scope.filters);
    run = { ...run, gathered };
    try { run = { ...run, digest: await (env.provider ?? (x => mockProvider(x.provider)))(c).write({ check: c, period, gathered }) }; }
    catch (e) { return { run: await fail("provider", e), missed }; }
  }

  // The owner can pause, change or remove the check while it gathers. What they did then holds, and is not written over below.
  const stands = await loadCheck(env, c.id);
  if (!stands) { await env.client.set(runsKv(c.id), []); return { run: null, unknown: true }; }
  if (stands.status === "paused" && c.status !== "paused") return { run: await finish({ status: "skipped_paused", note: "Paused by the owner while it ran. Nothing was published." }), missed };
  const read = (x: ProjectCheck) => JSON.stringify([x.schedule.timeZone, normalizeFilters(x.scope.filters)]);
  if (read(stands) !== read(c)) return { run: await fail("gather", new Error("The check was changed while it ran. Nothing was published.")), missed };
  c = stands;

  // 3. The owner approves the first publication, and any that would reach someone the approval did not cover.
  if (!c.approval) return { run: await finish({ status: "awaiting_approval", note: "The first digest waits for the owner's approval before it is published to the project." }), missed };
  if (c.approval.scopeHash !== hash) {
    const added = widenedBy(c.scope.audience, live.audience);
    if (added.length) {
      await pauseFor(env, c, "scope_widened");
      return { run: await finish({ status: "held_scope", widenedBy: added, note: `${added.map(m => m.name).join(", ")} joined the project since the owner approved. Held until the owner approves again.` }), missed };
    }
    // Only fewer readers: still within what was approved. Narrow the pinned audience to match.
    await changeCheck(env, c.id, x => (x.updatedAt === stands.updatedAt && x.approval ? { ...x, scope: { ...x.scope, audience: live.audience }, approval: { ...x.approval, scopeHash: hash }, updatedAt: now } : undefined));
    run = { ...run, note: "Some members left the project since the approval; the digest reaches fewer people." };
  }
  return { run: await publish(env, c, run, (r) => finish(r)), missed };
}

async function pauseFor(env: CheckEnv, c: ProjectCheck, reason: "owner_access_lost" | "scope_widened") {
  // As it is now: one the owner removed meanwhile does not come back.
  const paused = await changeCheck(env, c.id, now => ({ ...now, status: "paused", pausedReason: reason, updatedAt: env.now() }));
  if (paused) await syncHost(env, paused);
}

async function publish(env: CheckEnv, c: ProjectCheck, run: CheckRun, finish: (p: Partial<CheckRun>) => Promise<CheckRun>): Promise<CheckRun> {
  await saveRun(env, c.id, { ...run, status: "publishing" });
  try {
    const r = await env.client.request<{ update: { id: string } | null; publication: { updateId: string; createdAt: number }; created: boolean }>("POST", `projects/${enc(c.scope.project)}/check-digests`, {
      checkKey: checkKey(c), period: run.period, title: run.digest!.title, body: run.digest!.body, health: run.digest!.health,
    });
    return finish({ status: "published", failure: undefined, publication: { updateId: r.publication.updateId, publishedAt: r.publication.createdAt, created: r.created } });
  } catch (e) {
    if (accessLost(e)) {
      await pauseFor(env, c, "owner_access_lost");
      return finish({ status: "blocked_access", failure: { stage: "publish", message: `${c.owner.name} can no longer publish to the project: ${message(e)}`, retryable: false } });
    }
    // Read and turned down for what it says (a task's name that looks like a secret): the same digest would be turned down every
    // time, so a retry gathers a new one.
    if (wasRefused(e) && (e as { status?: number; code?: string }).status !== 429 && (e as { code?: string }).code !== "rate_limited") {
      return finish({ status: "failed", failure: { stage: "publish", message: explain(e).slice(0, 300), retryable: true } });
    }
    // The answer may have been lost after the portal published: stay `publishing`, so a retry finishes the same period
    // (the portal returns the first update for it, never a second one).
    return finish({ status: "publishing", failure: { stage: "publish", message: `Waiting to reconnect: ${message(e)}`, retryable: true } });
  }
}

/** The owner approves a run that waits for them (the first publication, or a grown audience), as themselves. */
export async function approveRun(env: CheckEnv, input: { checkId: string; period: string; reviewedScopeHash?: string }, actor: Actor) {
  if (!isPerson(actor)) throw PERSON_ONLY("approve a publication");
  const before = await loadCheck(env, input.checkId);
  if (!before) throw Object.assign(new Error("No such check."), { code: "not_found" });
  const readStamp = async () => (await loadRuns(env, before.id)).find(r => r.period === input.period);
  const run = await readStamp();
  if (!run || !["awaiting_approval", "held_scope"].includes(run.status) || !run.digest) throw Object.assign(new Error("That run is not waiting for approval."), { code: "not_waiting" });
  const staleReview = () => Object.assign(new Error("The audience shown in this pane is out of date. Review the current audience before approving."), { code: "approval_stale" });
  const reviewed = input.reviewedScopeHash;
  if (reviewed !== undefined && (!reviewed || reviewed !== run.scopeHash)) throw staleReview();
  const live = await readProject(env.client, before.scope.project, false);
  if (reviewed !== undefined) {
    const latest = await readStamp();
    if (latest?.scopeHash !== reviewed || latest.status !== run.status || latest.attempts !== run.attempts) throw staleReview();
  }
  // A pause, removal, or edit while Portal loads the audience invalidates the review.
  const changed = () => Object.assign(new Error("This check changed. Refresh it before approving."), { code: "approval_stale" });
  const c = await loadCheck(env, before.id);
  if (!c || c.updatedAt !== before.updatedAt || c.status !== before.status || c.pausedReason !== before.pausedReason) throw changed();
  if (live.owner.userId !== c.owner.userId) throw Object.assign(new Error(`Only ${c.owner.name} can approve this check.`), { code: "not_owner" });
  const hash = scopeHash({ ...c.scope, audience: live.audience });
  if (hash !== run.scopeHash) {
    // The approval must cover exactly what will be published: show the new audience first.
    const updated = { ...run, audience: live.audience, scopeHash: hash, widenedBy: widenedBy(c.scope.audience, live.audience) };
    await saveRun(env, c.id, updated);
    throw Object.assign(new Error("The project's members changed since this run. Review the audience again, then approve."), { code: "scope_changed", run: updated });
  }
  const now = env.now();
  const reopened = c.pausedReason === "scope_widened";
  const approved = await changeCheck(env, c.id, x => {
    if (x.updatedAt !== c.updatedAt || x.status !== c.status || x.pausedReason !== c.pausedReason) throw changed();
    return { ...x, scope: { ...x.scope, audience: live.audience }, approval: { scopeHash: hash, approvedAt: now }, ...(reopened ? { status: "active" as const, pausedReason: undefined, activeSince: now } : {}), updatedAt: now };
  });
  if (!approved) throw changed();
  const note = approved.status !== c.status ? await syncHost(env, approved) : undefined;
  const finish = async (patch: Partial<CheckRun>) => { const r = { ...run, trigger: "approve" as const, widenedBy: undefined, ...patch, finishedAt: env.now() }; await saveRun(env, c.id, r); return r; };
  return { run: await publish(env, approved, run, finish), note };
}

// ------------------------------------------------------------------------------------------------- reading it back

export interface Seen { count: number; names: string[] | null }
/** Every check of this workspace with when it runs next, its runs, and who saw each published digest. */
export async function listChecks(env: CheckEnv) {
  const ids = await listCheckIds(env);
  const items = await Promise.all(ids.map(async (id) => {
    const c = await loadCheck(env, id);
    if (!c) return null;
    // Opening the app is a chance to move the host entry to the offset at the next window (daylight saving, a new zone).
    const [{ runs }] = await Promise.all([recordMissed(env, c), syncHost(env, c)]);
    const seen: Record<string, Seen> = {};
    const published = runs.filter(r => r.publication).slice(0, 6);
    await Promise.all(published.map(async (r) => {
      try {
        const s = await env.client.request<{ count: number; seen: { name: string }[] | null }>("GET", `project-updates/${enc(r.publication!.updateId)}/seen`);
        seen[r.period] = { count: s.count, names: s.seen ? s.seen.map(x => x.name) : null };
      } catch { /* the portal is unreachable: say nothing rather than "nobody" */ }
    }));
    return { check: c, when: describeSchedule(c, env.now()), runs, seen };
  }));
  return { checks: items.filter((x): x is NonNullable<typeof x> => x !== null) };
}

/** Sets every active check's host entry again for the offset at its next window (daylight saving, a new zone). */
export async function resyncSchedules(env: CheckEnv): Promise<number> {
  const ids = await listCheckIds(env);
  const results = await Promise.all(ids.map(async (id) => {
    const c = await loadCheck(env, id);
    return c && !(await syncHost(env, c)) ? 1 : 0;
  }));
  return results.reduce<number>((sum, x) => sum + x, 0);
}
