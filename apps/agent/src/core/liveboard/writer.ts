// Live board: writing to Canvas. Writes are coalesced (one in flight, at most one more queued, always the newest doc) and
// never fail the run: Canvas missing, its pane closed, a refusal or an error only records why the board is behind.
import type { AgentPlatform, InvokeResponse, Mode, RunContext } from "../types";
import { APPLY_ACTION, type ApplyInput, type ApplyOutput, type ApplyResult } from "./types";

/** Runs `write` soon after `schedule()`, once for any number of calls made before it starts, and again if more came while it ran. */
export class Coalescer {
  private running: Promise<void> | undefined;
  private dirty = false;
  constructor(private readonly write: () => Promise<void>) {}

  schedule(): void {
    this.dirty = true;
    if (!this.running) this.running = this.drain();
  }

  private async drain(): Promise<void> {
    await Promise.resolve(); // changes made in the same tick go out as one write
    while (this.dirty) {
      this.dirty = false;
      try { await this.write(); } catch { /* the write reports its own failure; nothing here may reach the run */ }
    }
    this.running = undefined;
  }

  /** Wait for the writes under way, up to `timeoutMs` (a slow Canvas does not hold a finished run). */
  async flush(timeoutMs = 4000): Promise<void> {
    const running = this.running;
    if (!running) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([running, new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
    if (timer) clearTimeout(timer);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const MAX_WAIT_ROUNDS = 3;
/** The person or a rule said no. */
const REFUSED = new Set(["forbidden", "denied_by_rule", "request_denied", "capability_not_granted", "capability_not_declared", "unauthenticated"]);
/** Canvas is not installed, its view is not open, or it did not answer in time. */
const ABSENT = new Set(["not_found", "timeout", "request_expired", "unsupported_role"]);

function reasonFor(code: string | undefined, fallback: NonNullable<ApplyResult["reason"]> = "denied"): NonNullable<ApplyResult["reason"]> {
  if (code && REFUSED.has(code)) return "denied";
  if (code && ABSENT.has(code)) return "unavailable";
  return code ? "error" : fallback;
}

export interface ApplyDeps {
  p: Pick<AgentPlatform, "invoke" | "waitRequest">;
  runId: string;
  mode: Mode;
  context?: RunContext;
  now: () => number;
  signal?: AbortSignal;
}

/** One `canvas.liveboard.apply.v1` call: what Canvas answered, or why the board was not written. Never throws. */
export async function applyToCanvas(deps: ApplyDeps, input: ApplyInput): Promise<{ result: ApplyResult; output?: ApplyOutput }> {
  const fail = (reason: NonNullable<ApplyResult["reason"]>, error?: string) => ({ result: { at: deps.now(), applied: false, reason, ...(error ? { error: error.slice(0, 300) } : {}) } });
  try {
    let res: InvokeResponse = await deps.p.invoke(APPLY_ACTION, input, deps.runId, deps.mode, deps.context);
    // The host may ask the person first (a local write in "ask" mode): wait for the answer, off the run's own path.
    for (let round = 0; res.status === "pending" && res.request && round < MAX_WAIT_ROUNDS; round++) {
      const w = await deps.p.waitRequest(res.request, deps.signal);
      if (w.status === "pending") continue;
      if (w.status === "denied") return fail("denied");
      if (w.status !== "allowed") return fail("unavailable", "The request to draw on the board expired.");
      res = w.result ?? (await deps.p.invoke(APPLY_ACTION, input, deps.runId, deps.mode, deps.context));
      if (!w.result) break;
    }
    if (res.status === "pending") return fail("unavailable", "Still waiting for permission to draw on the board.");
    if (res.status === "denied") return fail(reasonFor(res.error?.code), res.error?.message);
    const out = isRecord(res.output) ? res.output : {};
    if (out.applied !== true) return fail("unavailable", "The board is not open.");
    return {
      result: { at: deps.now(), applied: true },
      output: { applied: true, ...(typeof out.frame === "string" ? { frame: out.frame } : {}), ...(typeof out.link === "string" ? { link: out.link } : {}) },
    };
  } catch (e) {
    const code = isRecord(e) && typeof e.code === "string" ? e.code : undefined;
    return fail(reasonFor(code, "error"), e instanceof Error ? e.message : String(e));
  }
}
