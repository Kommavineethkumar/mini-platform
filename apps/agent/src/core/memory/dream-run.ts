// The Dream pass, end to end: decide whether one is due, show the model the notes, read its answer and hand the plan to
// the engine, which checks every change again before it writes (design 6.3).
//
// A pass never throws into the task that set it off and never runs twice at once for the same workspace (each task
// builds its own engine over the same storage, so the guard is by workspace, not by engine). A model that fails
// or says nothing still counts as the day's pass, so a broken provider is asked once a day, not after every task.
import type { CompleteRequest, ModelChunk } from "../types";
import { dreamPrompt, parseDream } from "./dream";
import type { DreamResult, MemoryEngine } from "./engine";
import type { MemoryContext } from "./types";

/** An automatic pass waits until there are this many notes: fewer than that and there is nothing to tidy. */
export const DREAM_MIN_NOTES = 4;
/** A pass that has not answered by now is given up on. */
export const DREAM_TIMEOUT_MS = 90_000;

export type DreamComplete = (req: CompleteRequest, signal?: AbortSignal) => AsyncIterable<ModelChunk>;

export interface DreamRunOptions {
  /** The chat's provider and model; `cfg.dreamModel` replaces the model when it is set. */
  provider?: string;
  model?: string;
  /** A cheaper model for the pass (core/easy-steps.ts), asked for only once there is something to tidy. Not used when `cfg.dreamModel` is set. */
  easy?: () => Promise<{ provider?: string; model: string } | undefined>;
  /** "Tidy now": run even when a pass ran today or there are only a few notes. */
  force?: boolean;
  signal?: AbortSignal;
  now?: () => number;
}

export type DreamSkip = "off" | "not-due" | "few-notes" | "busy" | "nothing";

export interface DreamOutcome {
  /** Why no pass ran, when none did. */
  skipped?: DreamSkip;
  /** What the pass changed, proposed and turned down. */
  result?: DreamResult;
  /** The model call failed; the pass still counts for today. */
  error?: string;
}

const busy = new Set<string>();

async function ask(complete: DreamComplete, req: CompleteRequest, signal: AbortSignal): Promise<string> {
  const stopped = () => new Error("The tidy pass took too long or was stopped.");
  if (signal.aborted) throw stopped();
  let text = "";
  for await (const c of complete(req, signal)) {
    if (signal.aborted) throw stopped();
    const ch = c as { type?: string; text?: string; error?: { message?: string } | string; message?: string };
    if (ch.type === "text" && typeof ch.text === "string") text += ch.text;
    else if (ch.type === "error") {
      const e = ch.error;
      throw new Error(typeof e === "string" ? e : e?.message ?? ch.message ?? "The model returned an error.");
    }
  }
  return text;
}

/** Run one pass if it is due (or forced). Resolves with what happened; never rejects. */
export async function runDream(engine: MemoryEngine, complete: DreamComplete, ctx: MemoryContext, o: DreamRunOptions = {}): Promise<DreamOutcome> {
  const cfg = engine.cfg;
  if (cfg.dream === "off") return { skipped: "off" };
  const key = `${ctx.org ?? ""}\n${ctx.workspace ?? ""}`;
  if (busy.has(key)) return { skipped: "busy" };
  busy.add(key);
  const now = o.now ?? Date.now;
  const run = `dream_${now().toString(36)}`;
  try {
    // The notes go to the model in this pass, so the switch is checked before they are read, not only when the plan is applied.
    if (await engine.off(ctx)) return { skipped: "off" };
    if (!o.force && !(await engine.dreamDue())) return { skipped: "not-due" };
    const pool = await engine.dreamPool(ctx);
    if (!pool.length) return { skipped: "nothing" };
    if (!o.force && pool.length < DREAM_MIN_NOTES) return { skipped: "few-notes" };
    const prompt = dreamPrompt(pool, cfg, now());
    if (!prompt.ids.length) return { skipped: "nothing" };

    const easy = cfg.dreamModel ? undefined : await o.easy?.();
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), DREAM_TIMEOUT_MS);
    const onAbort = () => stop.abort();
    o.signal?.addEventListener("abort", onAbort, { once: true });
    if (o.signal?.aborted) stop.abort();
    let raw = "";
    let error: string | undefined;
    const askWith = (provider: string | undefined, model: string | undefined) => ask(complete, {
      provider,
      model,
      system: prompt.system,
      messages: [{ role: "user", content: prompt.user }],
      maxTokens: cfg.dreamOutputTokens,
      stream: true,
    }, stop.signal);
    try {
      // A cheaper model that fails must not cost the day its pass: the chat's model does it then.
      if (easy) raw = await askWith(easy.provider, easy.model).catch(() => "");
      if (!raw.trim()) raw = await askWith(o.provider, cfg.dreamModel || o.model);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", onAbort);
    }
    // An empty plan still stamps the day, so a failed call is not repeated after every task.
    const plan = error ? { ops: [], pages: {} } : parseDream(raw);
    const result = await engine.dreamApply(plan, ctx, { run, shown: prompt.ids, mode: cfg.dream === "propose" ? "propose" : "apply" });
    return error ? { result, error } : { result };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  } finally {
    busy.delete(key);
  }
}
