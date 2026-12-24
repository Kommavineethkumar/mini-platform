// A script in a thread of its own, so one that never lets go (a pattern that searches for ever, say) is ended from outside and the
// window stays free. Where no thread can be started the script runs in the window, with the same engine and the same limits.
import { runHere, STOPPED, THINK_MS, TOO_LONG, type ScriptEnd, type ScriptEngine } from "./script-engine";
import type { FromThread, ToThread } from "./script-worker";

/** The engine's own limit ends a script first; this is for one that does not give the engine a turn. */
const GRACE_MS = 1_000;

export interface Thread { postMessage(m: ToThread): void; terminate(): void; onmessage: ((e: { data: FromThread }) => void) | null; onerror: ((e: unknown) => void) | null }

export const threadEngine = (start: () => Thread | Promise<Thread>): ScriptEngine => async (source, read, { thinkMs = THINK_MS, signal } = {}) => {
  if (signal?.aborted) return { ok: false, error: STOPPED };
  let thread: Thread;
  try { thread = await start(); } catch { return runHere(source, read, { thinkMs, signal }); }
  let timer: ReturnType<typeof setTimeout> | undefined, left = thinkMs + GRACE_MS, from = 0, reads = 0, began = false;
  let stop = (): void => undefined;
  const end = await new Promise<ScriptEnd | undefined>((resolve) => {
    // Its clock runs while the script thinks, not while it waits for a read.
    const go = () => { from = Date.now(); timer = setTimeout(() => resolve({ ok: false, error: TOO_LONG }), left); };
    const hold = () => { clearTimeout(timer); left -= Date.now() - from; };
    stop = () => resolve({ ok: false, error: STOPPED });
    signal?.addEventListener("abort", stop, { once: true });
    thread.onerror = () => resolve(began ? { ok: false, error: "The script could not be run." } : undefined);
    thread.onmessage = ({ data }) => {
      began = true;
      if ("end" in data) return resolve(data.end);
      if (!reads++) hold();
      const back = (m: ToThread) => { if (!--reads) go(); thread.postMessage(m); };
      read(data.tool, data.input).then((value) => back({ id: data.id, value }), (e: unknown) => back({ id: data.id, error: e instanceof Error ? e.message : String(e) }));
    };
    go();
    thread.postMessage({ run: source, thinkMs });
  });
  clearTimeout(timer);
  signal?.removeEventListener("abort", stop);
  thread.onmessage = thread.onerror = null;
  thread.terminate();
  return end ?? runHere(source, read, { thinkMs, signal });
};

/** The window's own: the engine is bundled in, and started from a `blob:` address like the PDF reader's. */
export const inThread = threadEngine(async () => {
  const { default: Start } = await import("./script-worker?worker&inline");
  return new Start({ name: "script" }) as unknown as Thread;
});
