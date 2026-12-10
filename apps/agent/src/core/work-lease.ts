import type { AgentPlatform, WorkTrigger } from "./types";

// Trigger copies travel through the worker, child runs and checkpoints. Only this process can
// validate the live claim. Reusing a task ID in another attempt must never revive an old copy.
const leases = new Map<string, { taskId: string; valid: () => boolean }>();

export function registerLease(trigger: WorkTrigger, valid: () => boolean): () => void {
  const id = globalThis.crypto.randomUUID();
  trigger.leaseId = id;
  leases.set(id, { taskId: trigger.taskId, valid });
  return () => { leases.delete(id); };
}

export function assertWorkLease(work?: WorkTrigger): void {
  if (!work?.leaseId) return;
  const lease = leases.get(work.leaseId);
  if (!lease || lease.taskId !== work.taskId || !lease.valid()) {
    throw Object.assign(new Error("The task claim expired before this operation could start."), { code: "work_lease_lost" });
  }
}

/**
 * A sleeping computer can resume an approval promise before its overdue timers run. Check the
 * clock at the actual platform call, after any asynchronous checkpoint, approval or bot-claim
 * writes. In-flight work can still settle and cleanup (e.g. cancelling an approval) stays available.
 */
export function withWorkLease(p: AgentPlatform, trigger?: WorkTrigger): AgentPlatform {
  if (!trigger?.leaseId) return p;
  const work = { ...trigger };
  assertWorkLease(work);
  const guard = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    assertWorkLease(work);
    return call(...args);
  };
  const platform = Object.create(p) as AgentPlatform;
  platform.complete = async function* (req, signal) {
    assertWorkLease(work);
    yield* p.complete(req, signal);
  };
  platform.invoke = guard(p.invoke.bind(p));
  if (p.ask) platform.ask = guard(p.ask.bind(p));
  if (p.bgStart) platform.bgStart = guard(p.bgStart.bind(p));
  if (p.createWorktree) platform.createWorktree = guard(p.createWorktree.bind(p));
  if (p.runHookCommand) platform.runHookCommand = guard(p.runHookCommand.bind(p));
  if (p.work) platform.work = { members: p.work.members.bind(p.work), subtask: guard(p.work.subtask.bind(p.work)) };
  if (p.mail) platform.mail = {
    address: p.mail.address.bind(p.mail), send: guard(p.mail.send.bind(p.mail)), reply: guard(p.mail.reply.bind(p.mail)),
  };
  return platform;
}
