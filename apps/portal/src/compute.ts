// Shared compute pools (Prompt 53): the shapes the portal returns, the readings the screen needs from them, and the
// checks that run before a request leaves the app. No I/O here, so it is all testable on its own.

export interface ComputeKind { kind: string; does: string }
export interface ComputeCounts { queued: number; running: number; done: number; failed: number }

export interface ComputeRunner {
  id: string; name: string; status: string; kinds: string[]; accepts: ComputeKind[]; refuses: string[];
  needsCleanup: boolean; online: boolean; lastSeen: number;
}
/** A runner as a team that was given the pool sees it: its name, state and what it takes, nothing else. */
export interface ComputeRunnerBrief { name: string; status: string; kinds: string[]; online: boolean }
export interface ComputeTeam { id: string; name: string; maxConcurrent: number; maxQueued: number; termsRef?: string | null; counts: ComputeCounts }
export interface ComputeShare { maxConcurrent: number; maxQueued: number; counts: ComputeCounts }

interface PoolBase { id: string; name: string; status: string; maxQueue: number; leaseMs: number; accepts: ComputeKind[]; refuses: string[] }
export interface OwnedPool extends PoolBase { teams: ComputeTeam[]; runners: ComputeRunner[]; queued: number }
export interface GrantedPool extends PoolBase { owner: string; queueDepth: number; share: ComputeShare; runners: ComputeRunnerBrief[] }
export interface ComputePools { owned: OwnedPool[]; granted: GrantedPool[] }

const waitLabels = {
  team_limit: "Waiting for a slot in your team’s share",
  no_eligible_runner: "Waiting: no ready runner here accepts this kind of job. It will not run elsewhere.",
  no_recent_runner: "Waiting for a compatible runner to check in",
  runner_cleanup: "Waiting for compatible runners to finish cleanup",
  runners_in_use: "Waiting for a compatible runner to become available",
  awaiting_claim: "Queued for a runner to pick up",
} as const;
type WaitDetail = keyof typeof waitLabels;

export interface ComputeJob {
  id: string; poolId: string; kind: string; state: string; attempts: number; maxAttempts: number;
  ahead: number; waiting: string | null; waitDetail?: WaitDetail; result: unknown; error: string | null; inputHash: string; cleanedUp: boolean;
  createdAt: number; startedAt?: number | null; finishedAt?: number | null;
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const counts = (c: any): ComputeCounts => ({ queued: n(c?.queued), running: n(c?.running), done: n(c?.done), failed: n(c?.failed) });
const base = (p: any): PoolBase => ({
  id: String(p?.id ?? ""), name: String(p?.name ?? ""), status: String(p?.status ?? "open"), maxQueue: n(p?.maxQueue), leaseMs: n(p?.leaseMs),
  accepts: arr<ComputeKind>(p?.accepts), refuses: arr<string>(p?.refuses),
});

/** `GET /orgs/{o}/compute/pools`. */
export function normPools(r: any): ComputePools {
  return {
    owned: arr<any>(r?.owned).map((p) => ({
      ...base(p), queued: n(p?.queued),
      teams: arr<any>(p?.teams).map((t) => ({ id: String(t?.id ?? ""), name: String(t?.name ?? ""), maxConcurrent: n(t?.maxConcurrent), maxQueued: n(t?.maxQueued), termsRef: t?.termsRef ?? null, counts: counts(t?.counts) })),
      runners: arr<any>(p?.runners).map((x) => ({
        id: String(x?.id ?? ""), name: String(x?.name ?? ""), status: String(x?.status ?? ""), kinds: arr<string>(x?.kinds), accepts: arr<ComputeKind>(x?.accepts),
        refuses: arr<string>(x?.refuses), needsCleanup: x?.needsCleanup === true, online: x?.online === true, lastSeen: n(x?.lastSeen),
      })),
    })),
    granted: arr<any>(r?.granted).map((p) => ({
      ...base(p), owner: String(p?.owner ?? ""), queueDepth: n(p?.queueDepth),
      share: { maxConcurrent: n(p?.share?.maxConcurrent), maxQueued: n(p?.share?.maxQueued), counts: counts(p?.share?.counts) },
      runners: arr<any>(p?.runners).map((x) => ({ name: String(x?.name ?? ""), status: String(x?.status ?? ""), kinds: arr<string>(x?.kinds), online: x?.online === true })),
    })),
  };
}

export function normJob(j: any): ComputeJob {
  return {
    id: String(j?.id ?? ""), poolId: String(j?.poolId ?? ""), kind: String(j?.kind ?? ""), state: String(j?.state ?? ""), attempts: n(j?.attempts), maxAttempts: n(j?.maxAttempts),
    ahead: n(j?.ahead), waiting: typeof j?.waiting === "string" ? j.waiting : null,
    waitDetail: typeof j?.waitDetail === "string" && Object.hasOwn(waitLabels,j.waitDetail) ? j.waitDetail as WaitDetail : undefined,
    result: j?.result ?? null, error: typeof j?.error === "string" ? j.error : null,
    inputHash: String(j?.inputHash ?? ""), cleanedUp: j?.cleanedUp === true, createdAt: n(j?.createdAt), startedAt: j?.startedAt ?? null, finishedAt: j?.finishedAt ?? null,
  };
}

// ---------------------------------------------------------------- readings

/** Whether a team may use more of its share right now, as the one reading the screen shows: "2 of 3 running". */
export function shareLine(s: { maxConcurrent: number; maxQueued: number; counts: ComputeCounts }): string {
  return `${s.counts.running} of ${s.maxConcurrent} running · ${s.counts.queued} of ${s.maxQueued} waiting`;
}
export const shareFull = (s: ComputeShare): boolean => s.counts.queued >= s.maxQueued;

/** What a runner is doing, in words. */
export function runnerState(r: { status: string; online: boolean; needsCleanup?: boolean }): { label: string; tone: "ok" | "warn" | "danger" | "neutral" } {
  if (r.status === "drained") return { label: "Takes no new jobs", tone: "neutral" };
  if (r.status === "draining") return { label: "Finishing up", tone: "warn" };
  if (!r.online) return { label: "Offline", tone: "danger" };
  if (r.needsCleanup) return { label: "Cleaning up", tone: "warn" };
  return { label: "Ready", tone: "ok" };
}

/** Why a job is where it is, in words for the person who submitted it. */
export function jobStateLine(j: ComputeJob): string {
  switch (j.state) {
    case "queued":
      if (j.waitDetail) return waitLabels[j.waitDetail];
      if (j.waiting === "no_eligible_runner") return "Waiting: no runner here takes this kind of job. It is not run anywhere else.";
      return j.ahead > 0 ? `Waiting · ${j.ahead} of your team's jobs ahead` : "Waiting for a free runner";
    case "leased": return j.attempts > 1 ? `Running · attempt ${j.attempts} of ${j.maxAttempts}` : "Running";
    case "done": return "Done";
    case "cancelled": return j.error === "grant_removed" ? "Cancelled: your team's access to this pool was removed" : "Cancelled";
    case "failed": return j.error === "lease_expired" ? "Failed: the runner stopped answering on the last attempt" : `Failed${j.error ? `: ${j.error}` : ""}`;
    default: return j.state;
  }
}
export const jobIsOpen = (j: ComputeJob): boolean => j.state === "queued" || j.state === "leased";

/** What each kind of job is called on the screen; one this version does not know keeps its own name. */
export const kindName = (kind: string): string => (kind === "data.summarize" ? "Number summary" : kind === "mock.complete" ? "Test prompt" : kind);
export const OP_NAME: Record<SummarizeOp, string> = { sum: "Total", mean: "Average", min: "Smallest", max: "Largest", count: "How many there are" };

/** A finished job's result as a person reads it: the number or the words. `null` for a shape only its Technical details can show. */
export function resultWords(result: unknown): string | null {
  if (typeof result === "number") return result.toLocaleString(undefined, { maximumFractionDigits: 6 });
  if (typeof result === "string") return result.trim() || null;
  if (!result || typeof result !== "object") return null;
  const { value, completion } = result as { value?: unknown; completion?: unknown };
  return typeof value === "number" || typeof value === "string" ? resultWords(value) : resultWords(typeof completion === "string" ? completion : null);
}

/** `429` carries `detail.retryAfterMs`: how long to wait before the team's share has room. Whole seconds, at least 1. */
export function retryAfterSeconds(detail: unknown): number | null {
  const ms = (detail as { retryAfterMs?: unknown } | null | undefined)?.retryAfterMs;
  return typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? Math.max(1, Math.ceil(ms / 1000)) : null;
}

// ---------------------------------------------------------------- forms

export const MAX_PROMPT_CHARS = 4000;
export const MAX_VALUES = 10_000;
export const SUMMARIZE_OPS = ["sum", "mean", "min", "max", "count"] as const;
export type SummarizeOp = (typeof SUMMARIZE_OPS)[number];

/** Parses a list of numbers separated by commas, spaces or new lines. `null` when any entry is not a finite number. */
export function parseNumbers(text: string): number[] | null {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  const out: number[] = [];
  for (const p of parts) {
    if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(p)) return null;
    const v = Number(p);
    if (!Number.isFinite(v)) return null;
    out.push(v);
  }
  return out;
}

export type JobDraft = { kind: "data.summarize"; values: string; op: SummarizeOp } | { kind: "mock.complete"; prompt: string };

/** The job body to send, or the sentence that says what to fix. The server checks again; this only saves the round trip. */
export function jobBody(d: JobDraft): { body: { kind: string; input: Record<string, unknown> } } | { error: string } {
  if (d.kind === "data.summarize") {
    const values = parseNumbers(d.values);
    if (values === null) return { error: "Enter numbers only, separated by commas, spaces or new lines." };
    if (values.length === 0) return { error: "Enter at least one number." };
    if (values.length > MAX_VALUES) return { error: `A job takes at most ${MAX_VALUES.toLocaleString("en-US")} numbers.` };
    return { body: { kind: d.kind, input: { values, op: d.op } } };
  }
  const prompt = d.prompt.trim();
  if (!prompt) return { error: "Write a test prompt first." };
  if ([...prompt].length > MAX_PROMPT_CHARS) return { error: `A prompt is limited to ${MAX_PROMPT_CHARS} characters.` };
  return { body: { kind: d.kind, input: { prompt } } };
}

export interface GrantDraft { team: string; maxConcurrent: string; maxQueued: string }

/** Validates a grant against the pool: shares of the queue may not add up to more than the pool holds. */
export function grantBody(d: GrantDraft, pool: { maxQueue: number; teams: { id: string; maxQueued: number }[] }, existingTeamId?: string): { body: { team: string; maxConcurrent: number; maxQueued: number } } | { error: string } {
  const team = d.team.trim();
  if (!team) return { error: "Name the team's organisation." };
  const c = Number(d.maxConcurrent), q = Number(d.maxQueued);
  if (!Number.isInteger(c) || c < 1 || c > 32) return { error: "Running at once must be a whole number from 1 to 32." };
  if (!Number.isInteger(q) || q < 1 || q > pool.maxQueue) return { error: `Waiting must be a whole number from 1 to the pool's bound (${pool.maxQueue}).` };
  const others = pool.teams.filter((t) => t.id !== existingTeamId).reduce((sum, t) => sum + t.maxQueued, 0);
  if (others + q > pool.maxQueue) return { error: `The shares would add up to ${others + q} but the pool holds ${pool.maxQueue}. Free ${others + q - pool.maxQueue} first.` };
  return { body: { team, maxConcurrent: c, maxQueued: q } };
}

/** How much of the queue is not yet promised to a team. */
export const unallocated = (pool: { maxQueue: number; teams: { maxQueued: number }[] }): number => pool.maxQueue - pool.teams.reduce((s, t) => s + t.maxQueued, 0);

// ---------------------------------------------------------------- summary strip (PTL-17)

export interface ComputeSummary { runnersOnline: number; runners: number; running: number; queued: number }

/**
 * The strip above the pools: runners online of all the runners in pools this organisation owns or was given (a drained
 * runner is not counted as online), and this team's own jobs running and waiting, from the same pools and jobs reads.
 */
export function computeSummary(pools: ComputePools, jobs: readonly ComputeJob[]): ComputeSummary {
  const all = [...pools.owned.flatMap((p) => p.runners), ...pools.granted.flatMap((p) => p.runners)];
  return {
    runners: all.length,
    runnersOnline: all.filter((r) => r.online && r.status !== "drained").length,
    running: jobs.filter((j) => j.state === "leased").length,
    queued: jobs.filter((j) => j.state === "queued").length,
  };
}
