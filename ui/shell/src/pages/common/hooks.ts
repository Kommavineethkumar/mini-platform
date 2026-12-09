import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { effect, untracked } from "@preact/signals";
import { humanError } from "./errors";
import { visibleInterval } from "../../state/visibleInterval";

export interface Loaded<T> {
  data: T | undefined;
  error: string | undefined;
  /** The error itself, beside its plain words (`error`), for cards that read its code (ErrorState's `cause`). */
  cause?: unknown;
  loading: boolean;
  reload: () => Promise<void>;
  set: (v: T) => void;
}

/** Load async data on mount and when `deps` change. Late results from stale calls are dropped. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []): Loaded<T> {
  const [state, setState] = useState<{ data?: T; error?: string; cause?: unknown; loading: boolean }>({ loading: true });
  const seq = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const run = useCallback(async () => {
    const id = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await fnRef.current();
      if (id === seq.current) setState({ data, loading: false });
    } catch (e) {
      if (id === seq.current) setState((s) => ({ data: s.data, error: humanError(e), cause: e, loading: false }));
    }
  }, []);
  useEffect(() => {
    void run();
    return () => { seq.current++; };
  }, deps);
  return { data: state.data, error: state.error, cause: state.cause, loading: state.loading, reload: run, set: (v: T) => setState({ data: v, loading: false }) };
}

/** Run `cb` whenever `read()` (which reads one or more signals) changes. The first run is skipped. */
export function useWatch(read: () => unknown, cb: () => void) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    let first = true;
    return effect(() => {
      read();
      if (first) { first = false; return; }
      untracked(() => ref.current());
    });
  }, []);
}

/** Wraps a mutating call: tracks `busy` and a plain-words `error`.
 *  `run` resolves to the call's result, to `true` when the call succeeded without a result (void calls, 204s),
 *  and to `undefined` only when it failed, so `if (ok !== undefined)` means "it worked" for every call. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(undefined);
    try {
      const v = await fn();
      return v === undefined ? (true as unknown as T) : v;
    } catch (e) {
      setError(humanError(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

/** Re-render every `ms` while `active` (countdowns). Returns the current time. */
export function useNow(ms = 1000, active = true): number {
  const [now, setNow] = useState(Date.now());
  // Nobody reads the clock while the window is hidden; it catches up as soon as it is shown.
  useEffect(() => active ? visibleInterval(() => setNow(Date.now()), ms) : undefined, [ms, active]);
  return now;
}

/**
 * Calls `fn` every `ms` while `active` and the window can be seen (`visibleInterval`): nothing while hidden, and at once on return
 * if a period has passed. A call still in flight is not doubled, so a slow request never stacks up behind the timer.
 */
export function useVisiblePoll(fn: () => unknown, ms: number, active = true): void {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    if (!active) return;
    let busy = false;
    const done = () => { busy = false; };
    return visibleInterval(() => {
      if (busy) return;
      busy = true;
      try { void Promise.resolve(latest.current()).then(done, done); } catch { done(); }
    }, ms);
  }, [ms, active]);
}
