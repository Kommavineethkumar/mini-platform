import type { ActionInfo, AskResult, ModelInfo, ProviderGroup, Run, WaitResult } from "../core/types";

const STEP_BUDGET = / · (\d+) of (\d+)$/;
const clip = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * The activity line shown for a run in Mini's island (topbar) and on its sidebar row. The loop reports progress as
 * "N of maxSteps", which read as "always something out of 25" although nobody planned 25 steps: say what the run is
 * doing instead (the step it is running, or that it is working out the next one), from the latest copy of the run.
 */
export function islandText(text: string, runs: Iterable<Run>): string {
  const m = STEP_BUDGET.exec(text);
  if (!m) return text;
  const title = text.slice(0, m.index);
  let run: Run | undefined;
  for (const r of runs) if (r.title === title) run = r;
  const steps = run?.steps ?? [];
  let last: Run["steps"][number] | undefined;
  for (let i = steps.length - 1; i >= 0 && !last; i--) if (steps[i]!.kind === "tool") last = steps[i];
  if (!last) return `${title} · working`;
  return last.status === "running" ? `${title} · ${clip(last.title)}` : `${title} · deciding the next step`;
}

/** Stop iterating as soon as the signal aborts, even while waiting for the next chunk. */
export async function* abortable<T>(it: AsyncIterable<T>, signal?: AbortSignal): AsyncGenerator<T> {
  const iter = it[Symbol.asyncIterator]();
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<IteratorResult<T>>((resolve) => {
    if (!signal) return;
    onAbort = () => resolve({ done: true, value: undefined as never });
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    for (;;) {
      const r = await Promise.race([iter.next(), aborted]);
      if (r.done) return;
      yield r.value;
    }
  } finally {
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    try {
      await iter.return?.();
    } catch {
      // ignore
    }
  }
}

export function asActions(v: unknown): ActionInfo[] {
  const list = Array.isArray(v) ? v : v && typeof v === "object" && Array.isArray((v as { actions?: unknown }).actions) ? (v as { actions: unknown[] }).actions : [];
  return list.filter((a): a is ActionInfo => !!a && typeof (a as ActionInfo).id === "string" && typeof (a as ActionInfo).appId === "string");
}

export function asModels(v: unknown): ModelInfo[] {
  const list = Array.isArray(v) ? v : v && typeof v === "object" && Array.isArray((v as { models?: unknown }).models) ? (v as { models: unknown[] }).models : [];
  return list
    .filter((m): m is Record<string, unknown> => !!m && typeof m === "object" && typeof (m as { id?: unknown }).id === "string")
    .map((m) => ({
      id: m.id as string,
      name: typeof m.name === "string" ? m.name : undefined,
      provider: typeof m.provider === "string" ? m.provider : undefined,
      providerKind: typeof m.kind === "string" ? m.kind : undefined,
      contextWindow: typeof m.contextWindow === "number" ? m.contextWindow : undefined,
      default: m.default === true,
    }));
}

/** The providers next to `models` in the model cap's answer (an older host sends none: `[]`). */
export function asProviderGroups(v: unknown): ProviderGroup[] {
  const list = v && typeof v === "object" && Array.isArray((v as { providers?: unknown }).providers) ? (v as { providers: unknown[] }).providers : [];
  return list
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object" && typeof (p as { id?: unknown }).id === "string")
    .map((p) => ({
      id: p.id as string,
      name: typeof p.name === "string" && p.name ? p.name : undefined,
      kind: typeof p.kind === "string" ? p.kind : undefined,
      available: p.available !== false,
      reason: typeof p.reason === "string" && p.reason ? p.reason : undefined,
    }));
}

export { modelKey, parseModelKey } from "../core/tools";

/** The context window of the model a run will use: the chosen one, else the host's default model. */
export function windowFor(models: ModelInfo[], provider?: string, model?: string): number | undefined {
  const m = model ? models.find((x) => x.id === model && (!provider || x.provider === provider)) ?? models.find((x) => x.id === model) : models.find((x) => x.default) ?? models[0];
  return m?.contextWindow;
}

/** The request id out of what `actions.invoke/ask` returns (`{request}`: an id or the request itself). */
export function requestId(v: unknown): string | undefined {
  const r = v && typeof v === "object" ? (v as { request?: unknown }).request : undefined;
  if (typeof r === "string") return r;
  if (r && typeof r === "object" && typeof (r as { id?: unknown }).id === "string") return (r as { id: string }).id;
  return undefined;
}

/** What a decided question means: an answer, a cancel (deny), or nobody answered in time. */
export function askResultOf(w: WaitResult): AskResult {
  if (w.status === "denied") return { status: "cancelled" };
  if (w.status === "expired") return { status: "expired" };
  return { status: "answered", choiceId: w.answer?.choiceId, text: w.answer?.text };
}

const WAIT_STATUSES: readonly WaitResult["status"][] = ["allowed", "denied", "expired", "pending"];

/**
 * A host's request status as a wait result. Anything the host did not clearly settle (missing, unknown, malformed) is
 * still pending: only an explicit `denied` or `expired` proves the action will not run, so nothing else may stand in for one.
 */
export function asWaitStatus(v: unknown): WaitResult["status"] {
  return WAIT_STATUSES.includes(v as WaitResult["status"]) ? (v as WaitResult["status"]) : "pending";
}

/** Pull the answer object out of a request body (`answer {choiceId?, text?}`). */
export function answerOf(req: Record<string, unknown>): WaitResult["answer"] {
  const a = req.answer;
  if (!a || typeof a !== "object") return undefined;
  const o = a as Record<string, unknown>;
  return { ...(typeof o.choiceId === "string" ? { choiceId: o.choiceId } : {}), ...(typeof o.text === "string" ? { text: o.text.slice(0, 2000) } : {}) };
}

/** Ask through `actions.invoke/ask`, then wait for the person. Shared by the view and the worker platforms. */
export async function askAndWait(
  callAsk: (args: Record<string, unknown>) => Promise<unknown>,
  wait: (id: string, signal?: AbortSignal) => Promise<WaitResult>,
  task: string,
  q: { prompt: string; choices?: unknown; allowText?: boolean; waitFor?: unknown },
  onRequest: (id: string) => void,
  signal?: AbortSignal,
): Promise<AskResult> {
  const r = await callAsk({ task, prompt: q.prompt, ...(q.choices ? { choices: q.choices } : {}), ...(q.allowText !== undefined ? { allowText: q.allowText } : {}), ...(q.waitFor ? { waitFor: q.waitFor } : {}) });
  const id = requestId(r);
  if (!id) throw Object.assign(new Error("Mini did not return a request for the question."), { code: "internal" });
  onRequest(id);
  // Questions expire with the run or after 30 minutes (CONTRACT § 4), so this ends on its own.
  for (;;) {
    if (signal?.aborted) return { status: "cancelled" };
    const w = await wait(id, signal);
    if (w.status !== "pending") return askResultOf(w);
  }
}
