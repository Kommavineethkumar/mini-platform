// "Copy as call" (labs.copycall), the call stream: which action calls this window made itself. The shell's own `api.invoke`
// notes the invocation id the host answers with, so the Activity page can say "This window" beside a call it made and tell it
// apart from one that came from a terminal. Ids only, never an input or an output, in this window's memory only (a reload
// forgets them). A leaf: it imports nothing, so the API client may use it.

/** How many ids are kept; the oldest go first. */
export const WINDOW_CALLS_MAX = 2000;

const ids = new Set<string>();

/** Note an invocation id the host gave this window for one of its calls. */
export function noteWindowCall(invocation: unknown): void {
  if (typeof invocation !== "string" || !invocation || invocation.length > 200) return;
  ids.delete(invocation);
  ids.add(invocation);
  while (ids.size > WINDOW_CALLS_MAX) {
    const first = ids.values().next().value;
    if (first === undefined) break;
    ids.delete(first);
  }
}

/** Did this window make the call with this invocation id (since it last opened)? */
export function isWindowCall(invocation: unknown): boolean {
  return typeof invocation === "string" && ids.has(invocation);
}

/** For tests. */
export function resetWindowCallsForTest(): void {
  ids.clear();
}
