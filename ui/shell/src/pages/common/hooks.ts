import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { effect, untracked } from "@preact/signals";
import { humanError } from "./errors";

export interface Loaded<T> {
  data: T | undefined;
  error: string | undefined;
  loading: boolean;
  reload: () => Promise<void>;
  set: (v: T) => void;
}

/** Load async data on mount and when `deps` change. Late results from stale calls are dropped. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []): Loaded<T> {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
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
      if (id === seq.current) setState((s) => ({ data: s.data, error: humanError(e), loading: false }));
    }
  }, []);
  useEffect(() => {
    void run();
    return () => { seq.current++; };
  }, deps);
  return { data: state.data, error: state.error, loading: state.loading, reload: run, set: (v: T) => setState({ data: v, loading: false }) };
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
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms, active]);
  return now;
}
