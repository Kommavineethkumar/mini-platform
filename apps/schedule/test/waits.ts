// `mini.invokeOrWait` over a test's own `invoke`, as the SDK does it: a call that waits is told once, and sent once more when it was
// allowed. `answer` is the person's press in Requests.
type Answer = "allowed" | "denied" | "expired";
interface Said { status: string; output?: unknown; error?: { code?: string; message?: string }; request?: string }
interface Options { onPending?: (request: string) => void; signal?: AbortSignal }
const asked: ((a: Answer) => void)[] = [];
export const answer = (a: Answer): void => { const next = asked.shift(); if (!next) throw new Error("nothing waits for an answer"); next(a); };
export const waiting = (): number => asked.length;
export const overInvoke = (invoke: (action: string, input: unknown) => Promise<unknown>) => async (action: string, input: unknown, o: Options = {}): Promise<Said> => {
  const first = (await invoke(action, input)) as Said;
  if (first.status !== "pending") return first;
  o.onPending?.(first.request ?? "r");
  const a = await new Promise<Answer>((ok, no) => { asked.push(ok); o.signal?.addEventListener("abort", () => { asked.splice(asked.indexOf(ok), 1); no(Object.assign(new Error("Cancelled while waiting for a decision."), { code: "timeout" })); }); });
  if (a !== "allowed") return { status: "denied", error: { code: a === "denied" ? "request_denied" : "request_expired", message: "The request was not allowed." } };
  return (await invoke(action, input)) as Said;
};
