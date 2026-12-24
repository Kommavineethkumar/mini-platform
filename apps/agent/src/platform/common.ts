import type { ActionInfo, AskResult, CallOutcome, KvStore, ModelInfo, ProviderGroup, Run, WaitResult } from "../core/types";

const FALLBACK_READ_LIMIT = 8;
const REFUSED_READS = new Set([
  "forbidden", "unauthorized", "unauthenticated", "denied_by_rule", "request_denied",
  "capability_not_granted", "capability_not_declared", "rate_limited",
]);

/** Keep reads ordered across hosts. A confirmed unsupported operation needs only one probe per platform. */
export function batchKvReader(
  batch: (keys: readonly string[]) => Promise<{ values?: unknown } | undefined>,
  get: (key: string) => Promise<unknown>,
): NonNullable<KvStore["getMany"]> {
  let unsupported = false;
  return async (keys) => {
    const out: unknown[] = [];
    for (let i = 0; i < keys.length; i += 500) {
      const chunk = keys.slice(i, i + 500);
      let values: unknown;
      if (!unsupported) {
        try {
          values = (await batch(chunk))?.values;
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
          if (REFUSED_READS.has(code)) throw error;
          // Native unknown_op reports invalid_input with the operation in backticks.
          if (/^storage\.kv has no operation (?:`getMany`|getMany)\.?$|^Unknown capability op storage\.kv\/getMany\b/i.test(message)) unsupported = true;
          else if (code === "invalid_input") throw error;
        }
      }
      if (Array.isArray(values)) {
        // A partial positional reply cannot tell us which key was skipped.
        if (values.length === chunk.length && chunk.every((_, j) => Object.hasOwn(values, j))) {
          out.push(...values.map((value) => value ?? undefined));
          continue;
        }
      } else if (values && typeof values === "object") {
        const entries = values as Record<string, unknown>;
        out.push(...chunk.map((key) => Object.hasOwn(entries, key) ? entries[key] ?? undefined : undefined));
        continue;
      }
      for (let j = 0; j < chunk.length; j += FALLBACK_READ_LIMIT) {
        const group = chunk.slice(j, j + FALLBACK_READ_LIMIT);
        out.push(...await Promise.all(group.map((key) => get(key))));
      }
    }
    return out;
  };
}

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

const ENDED = / · (?:done|failed|stopped)$/;
/**
 * The last line of a run whose chat is on screen names that chat, not the message that started the run. The shell holds back
 * its "Agent finished" notice for the chat in front, and knows that chat by the title of its view (ui/shell
 * state/agentAttention.ts `chatInFront`); a chat's second message has other words than its title. `nameOnScreen` answers the
 * title of the run's chat while the person can see it. Any other line is as it came.
 */
export function endedText(text: string, runs: Iterable<Run>, nameOnScreen: (run: Run) => string | undefined): string {
  const m = ENDED.exec(text);
  if (!m) return text;
  const title = text.slice(0, m.index);
  let run: Run | undefined;
  for (const r of runs) if (r.title === title) run = r;
  const name = run && nameOnScreen(run);
  return name ? `${name}${m[0]}` : text;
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
      ...(m.local === true ? { local: true } : {}),
      ...(m.gateway === true ? { gateway: true } : {}),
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

/** The model a run will use: the chosen one, else the host's default model. */
export function modelFor(models: ModelInfo[], provider?: string, model?: string): ModelInfo | undefined {
  return model ? models.find((x) => x.id === model && (!provider || x.provider === provider)) ?? models.find((x) => x.id === model) : models.find((x) => x.default) ?? models[0];
}
/** Its context window. */
export const windowFor = (models: ModelInfo[], provider?: string, model?: string): number | undefined => modelFor(models, provider, model)?.contextWindow;

/** The request id out of what `actions.invoke/ask` returns (`{request}`: an id or the request itself). */
export function requestId(v: unknown): string | undefined {
  const r = v && typeof v === "object" ? (v as { request?: unknown }).request : undefined;
  if (typeof r === "string") return r;
  if (r && typeof r === "object" && typeof (r as { id?: unknown }).id === "string") return (r as { id: string }).id;
  return undefined;
}

const CALL_STATES = ["not_started", "running", "done", "unknown"] as const;
/** The host's word on how a call went. Anything it did not plainly say is no word at all. */
export function asCallOutcome(v: unknown): CallOutcome | undefined {
  const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const state = CALL_STATES.find((s) => s === r.state);
  if (!state || (state === "done" && r.outcome !== "ok" && r.outcome !== "error")) return undefined;
  return { state, ...(state === "done" ? { outcome: r.outcome as "ok" | "error" } : {}), ...(typeof r.errorCode === "string" ? { errorCode: r.errorCode.slice(0, 60) } : {}) };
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

/**
 * Who decided a settled request, from its record's `decidedBy` (CONTRACT A3): `"user"` is the person, on whichever of
 * their devices or chats they answered; `"org:<id>"` is an admin of their organization. Anything else, or a request
 * that is not settled, says nothing about who decided it.
 */
export function decidedByOf(req: Record<string, unknown> | undefined, status: WaitResult["status"]): WaitResult["decidedBy"] {
  if (status !== "allowed" && status !== "denied") return undefined;
  const by = req?.decidedBy;
  if (by === "user") return "person";
  if (typeof by === "string" && by.startsWith("org:") && by.length > 4) return "admin";
  return undefined;
}

/** Pull the answer object out of a request body (`answer {choiceId?, text?}`). */
export function answerOf(req: Record<string, unknown>): WaitResult["answer"] {
  const a = req.answer;
  if (!a || typeof a !== "object") return undefined;
  const o = a as Record<string, unknown>;
  return { ...(typeof o.choiceId === "string" ? { choiceId: o.choiceId } : {}), ...(typeof o.text === "string" ? { text: o.text.slice(0, 2000) } : {}) };
}

/**
 * Stain (labs): the input of an action request the host rewrote while it waited, because the person swapped a page's address
 * for one of theirs on the card (`actions.invoke/swap`, counted in `detail.stainSwaps`). The approval is bound to this input,
 * so the run calls with it. Undefined for any other request.
 */
export function swappedInputOf(req: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  const detail = req?.detail;
  if (!detail || typeof detail !== "object") return undefined;
  const d = detail as Record<string, unknown>;
  const input = d.input;
  return typeof d.stainSwaps === "number" && d.stainSwaps > 0 && input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : undefined;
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
