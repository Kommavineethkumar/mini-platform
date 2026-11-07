import type { ActionInfo, ModelInfo } from "../core/types";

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

/** "provider::model" so the same model id from two providers stays distinct. */
export const modelKey = (m: { provider?: string; id: string }) => (m.provider ? `${m.provider}::${m.id}` : m.id);
export function parseModelKey(k: string | undefined): { provider?: string; model?: string } {
  if (!k) return {};
  const i = k.indexOf("::");
  return i < 0 ? { model: k } : { provider: k.slice(0, i), model: k.slice(i + 2) };
}

/** The context window of the model a run will use: the chosen one, else the host's default model. */
export function windowFor(models: ModelInfo[], provider?: string, model?: string): number | undefined {
  const m = model ? models.find((x) => x.id === model && (!provider || x.provider === provider)) ?? models.find((x) => x.id === model) : models.find((x) => x.default) ?? models[0];
  return m?.contextWindow;
}
