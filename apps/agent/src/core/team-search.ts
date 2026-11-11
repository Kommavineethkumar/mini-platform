// Independent teams coordinate through separate in-memory forums. This is not a sandbox:
// the caller must isolate member execution, enforce read-only tools and enforce token/cost limits.
export interface ForumMessage { member: number; text: string }
export interface TeamForum {
  post(text: string): void;
  read(): ForumMessage[];
}
export interface TeamMemberContext {
  team: number;
  member: number;
  forum: TeamForum;
  signal: AbortSignal;
  /** Allocation for the runner to enforce; this module cannot meter an injected callback. */
  tokenBudget: number;
}
export interface TeamSearchOptions<T> {
  teams: number;
  members: number;
  timeoutMs: number;
  /** Maximum allocation across members, not a guarantee about actual provider billing. */
  tokenBudget: number;
  signal?: AbortSignal;
  runMember(context: TeamMemberContext): Promise<T>;
  onCandidate?(candidate: T, context: { team: number; member: number }): void;
  /** Must independently validate and score a candidate; invalid candidates return valid: false. */
  verify?(candidate: T, context: { team: number; signal: AbortSignal }): Promise<{ valid: false } | { valid: true; score: number }>;
}
export type TeamSearchResult<T> =
  | { status: "ok"; candidate: T; team: number; score: number; errors: string[] }
  | { status: "no_valid_candidate" | "error" | "aborted" | "timeout"; errors: string[] };

const MAX_TEAMS = 4;
const MAX_MEMBERS = 4;
const MAX_TIMEOUT_MS = 120_000;
const MAX_TOKENS = 200_000;
const MAX_MESSAGES = 100;
const MAX_MESSAGE_CHARS = 4_000;

function bounded(name: string, value: number, max: number) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new RangeError(`${name} must be an integer between 1 and ${max}`);
}

/**
 * Every member submits a candidate; all members run concurrently and may use their
 * team's forum while running. Verifier errors fail the search rather than claiming a best result.
 * Cancellation is cooperative: callbacks ignoring the signal may continue after this returns.
 */
export async function teamSearch<T>(options: TeamSearchOptions<T>): Promise<TeamSearchResult<T>> {
  const { teams, members, timeoutMs, tokenBudget, signal, runMember, verify, onCandidate } = options;
  bounded("teams", teams, MAX_TEAMS);
  bounded("members", members, MAX_MEMBERS);
  bounded("timeoutMs", timeoutMs, MAX_TIMEOUT_MS);
  bounded("tokenBudget", tokenBudget, MAX_TOKENS);
  if (tokenBudget < teams * members) throw new RangeError("tokenBudget must allocate at least one token per member");
  if (signal?.aborted) return { status: "aborted", errors: [] };

  const controller = new AbortController();
  let interrupted: "aborted" | "timeout" | undefined;
  let wake!: () => void;
  const stopped = new Promise<void>((resolve) => { wake = resolve; });
  const stop = (reason: "aborted" | "timeout") => {
    if (interrupted) return;
    interrupted = reason;
    controller.abort();
    wake();
  };
  const onAbort = () => stop("aborted");
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => stop("timeout"), timeoutMs);
  const errors: string[] = [];
  const allocation = Math.floor(tokenBudget / (teams * members));
  const message = (e: unknown) => e instanceof Error ? e.message : String(e);
  try {
    // ponytail: in-memory forums are bounded and private by closure, not process isolation.
    const candidates: { candidate: T; team: number; member: number; score: number }[] = [];
    const jobs = Array.from({ length: teams }, (_, team) => {
      const messages: ForumMessage[] = [];
      return Array.from({ length: members }, async (_, member) => {
        const forum: TeamForum = {
          post(text) {
            if (controller.signal.aborted) throw new Error("Team search stopped");
            if (typeof text !== "string" || text.length > MAX_MESSAGE_CHARS || messages.length >= MAX_MESSAGES) throw new RangeError("Forum limit exceeded");
            messages.push({ member, text });
          },
          read: () => messages.map((entry) => ({ ...entry })),
        };
        let candidate: T;
        try { candidate = await runMember({ team, member, forum, signal: controller.signal, tokenBudget: allocation }); }
        catch (e) { if (!controller.signal.aborted) errors.push(`Team ${team} member ${member}: ${message(e)}`); return; }
        if (controller.signal.aborted) return;
        onCandidate?.(candidate, { team, member });
        if (!verify) return;
        try {
          const result = await verify(candidate, { team, signal: controller.signal });
          if (!result.valid || controller.signal.aborted) return;
          if (!Number.isFinite(result.score)) throw new Error("Verifier returned a non-finite score");
          candidates.push({ candidate, team, member, score: result.score });
        } catch (e) {
          if (!controller.signal.aborted) errors.push(`Team ${team} verifier: ${message(e)}`);
          throw e;
        }
      });
    }).flat();
    const completed = Promise.allSettled(jobs);
    const finished = await Promise.race([completed, stopped.then(() => undefined)]);
    if (!finished) return { status: interrupted!, errors: [...errors] };
    if (finished.some((item) => item.status === "rejected")) return { status: "error", errors: [...errors] };
    candidates.sort((a, b) => b.score - a.score || a.team - b.team || a.member - b.member);
    if (!candidates.length) return { status: errors.length ? "error" : "no_valid_candidate", errors: [...errors] };
    return { status: "ok", ...candidates[0], errors: [...errors] };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
