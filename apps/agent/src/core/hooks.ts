/** Bound user callbacks even when their implementation ignores cancellation. */
export async function boundedHook<T>(fn: () => T | PromiseLike<T>, signal?: AbortSignal, timeoutMs = 5000): Promise<T> {
  if (signal?.aborted) throw new Error("Hook aborted");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([Promise.resolve().then(fn), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Hook timed out")), Math.min(30000, Math.max(1, timeoutMs)));
      abort = () => reject(new Error("Hook aborted"));
      signal?.addEventListener("abort", abort, { once: true });
    })]);
  } finally {
    if (timer) clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

export class StopHookRetries {
  private retries = 0;
  accept(result: { decision?: string; reason?: string } | void): string | undefined {
    if (result?.decision !== "continue" || !result.reason || this.retries >= 3) return undefined;
    this.retries++;
    return result.reason;
  }
}
