// Another app's action that changes something, on the person's press. When a rule asks first, `onWait` says so and the call waits:
// Mini does not run an allowed call by itself, so the very same call is sent once more after Allow. Throws when it did not happen.
import { mini } from "@mini/sdk";

export const WAITS = "It waits for your approval in Mini.";
const codeOf = (e: unknown): unknown => (e as { code?: unknown } | null)?.code;
/** Why it did not happen when the answer in Requests was the reason: `not` says what did not. Else `failed`. */
export const whyNot = (e: unknown, not: string, failed: string): string =>
  (codeOf(e) === "request_denied" ? `${not} You did not allow it.` : codeOf(e) === "request_expired" ? `${not} The request was not answered in time.` : failed).trim();

export async function write(action: string, input: unknown, onWait: () => void, signal?: AbortSignal): Promise<unknown> {
  const r = await mini.invokeOrWait(action, input, { onPending: onWait, ...(signal ? { signal } : {}) });
  if (r.status !== "ok") throw Object.assign(new Error(r.status === "denied" ? r.error?.message : ""), { code: r.status === "denied" ? r.error?.code : undefined });
  return r.output ?? {};
}
