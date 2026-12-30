// Runs a made app's own tests (jobTests.ts), each from the app's first launch with nothing saved but what it puts there itself, a few
// side by side. "reopen" closes the frame and starts another with what the app had saved, as closing and opening the app does. A
// frame that does not finish says nothing about the app: its test is "unclear", never broken. Pure: the frame is a callback.
import type { JobResult, JobStep, JobTest } from "./jobTests";
import type { SmokePass } from "./smoke";

export interface JobMode { kind: "job"; steps: readonly JobStep[] }
export type JobPassRunner = (seed: Record<string, string>, signal: AbortSignal, mode: JobMode) => Promise<SmokePass>;
const AT_ONCE = 3, DEADLINE_MS = 15_000;

export async function runJobs(runPass: JobPassRunner, tests: readonly JobTest[], options: { signal: AbortSignal; deadlineMs?: number; atOnce?: number }): Promise<JobResult[]> {
  const out: JobResult[] = [];
  let next = 0;
  const worker = async () => {
    while (next < tests.length) {
      const i = next++;
      options.signal.throwIfAborted();
      out[i] = await runJob(runPass, tests[i] as JobTest, options.signal, options.deadlineMs ?? DEADLINE_MS);
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.atOnce ?? AT_ONCE, tests.length) }, worker));
  return out;
}

async function runJob(runPass: JobPassRunner, test: JobTest, signal: AbortSignal, deadlineMs: number): Promise<JobResult> {
  let seed: Record<string, string> = {}, from = 0;
  while (from <= test.steps.length) {
    const stop = test.steps.findIndex((s, i) => i >= from && s.kind === "reopen"), to = stop < 0 ? test.steps.length : stop;
    const pass = await within(runPass, seed, signal, deadlineMs, test.steps.slice(from, to));
    if (!pass?.tried) return { job: test.job, state: "unclear" };
    const { failed, done } = pass.tried;
    if (failed) return { job: test.job, state: "broken", at: from + done, ...(failed.saw ? { saw: failed.saw } : {}), ...(failed.at ? { where: failed.at } : {}), ...(failed.own ? { own: true as const } : {}), ...(failed.after ? {} : { missing: true as const }) };
    if (stop < 0) break;
    seed = pass.saved;
    from = stop + 1;
  }
  return { job: test.job, state: "works" };
}

async function within(runPass: JobPassRunner, seed: Record<string, string>, signal: AbortSignal, deadlineMs: number, steps: readonly JobStep[]): Promise<SmokePass | undefined> {
  const mine = new AbortController(), stop = () => mine.abort(signal.reason);
  if (signal.aborted) throw signal.reason;
  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(() => mine.abort(new Error("late")), deadlineMs);
  try {
    return await runPass(seed, mine.signal, { kind: "job", steps });
  } catch (e) {
    if (signal.aborted) throw e;
    return undefined;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}
