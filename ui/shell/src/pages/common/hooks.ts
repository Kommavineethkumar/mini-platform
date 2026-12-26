import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ACTED_MS, SETTLE_SM, personActed, settle, useListMotion, useMakesRoom, useSettle, type ListMotionOptions } from "@mini/kit";
import { effect, untracked } from "@preact/signals";
import { humanError } from "./errors";
import { visibleInterval } from "../../state/visibleInterval";
import { connection } from "../../state/connection";

export interface Loaded<T> {
  data: T | undefined;
  error: string | undefined;
  /** The error itself, beside its plain words (`error`), for cards that read its code (ErrorState's `cause`). */
  cause?: unknown;
  loading: boolean;
  reload: () => Promise<void>;
  set: (v: T) => void;
}

/** Least time between two automatic tries, and how long after the network comes back the second one waits (it is rarely usable at once). */
export const RETRY_GAP_MS = 2000;

/**
 * While `failing`, try again by itself when the way back may be open: the window's `online` event, the shell's own connection
 * going from reconnecting to online, the window getting focus, or the page becoming visible. `retry` should do its work without
 * showing a loading state (a failed try must change nothing the person sees). Never while the browser says it is offline, at
 * most once per RETRY_GAP_MS, and one more try a little after `online`, because the first often meets a network not yet usable.
 */
export function useRetryWhenBack(failing: boolean, retry: () => Promise<unknown>) {
  const ref = useRef(retry);
  ref.current = retry;
  useEffect(() => {
    if (!failing) return;
    let last = 0, busy = false, later: ReturnType<typeof setTimeout> | undefined;
    const go = async () => {
      if (busy || Date.now() - last < RETRY_GAP_MS) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      busy = true; last = Date.now();
      try { await ref.current(); } catch { /* a failed try shows nothing new */ } finally { busy = false; }
    };
    const back = () => { void go(); clearTimeout(later); later = setTimeout(() => void go(), RETRY_GAP_MS + 100); };
    const seen = () => { if (document.visibilityState === "visible") void go(); };
    window.addEventListener("online", back);
    window.addEventListener("focus", seen);
    document.addEventListener("visibilitychange", seen);
    let first = true;
    const stop = effect(() => { const c = connection.value; if (first) { first = false; return; } if (c === "online") untracked(back); });
    return () => { window.removeEventListener("online", back); window.removeEventListener("focus", seen); document.removeEventListener("visibilitychange", seen); stop(); clearTimeout(later); };
  }, [failing]);
}

const LOAD_CACHE_MAX = 64;
const LOAD_CACHE_DEFAULT_TTL_MS = 30_000;
const loadCache = new Map<string, { data: unknown; at: number }>();

/** Drop cached `useLoad` snapshots (all, or those starting with `prefix`). */
export function invalidateLoadCache(prefix?: string): void {
  if (!prefix) { loadCache.clear(); return; }
  for (const k of loadCache.keys()) {
    if (k.startsWith(prefix)) loadCache.delete(k);
  }
}

function readLoadCache<T>(key: string | undefined, ttlMs: number): T | undefined {
  if (!key) return undefined;
  const hit = loadCache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > ttlMs) { loadCache.delete(key); return undefined; }
  // Refresh LRU order.
  loadCache.delete(key);
  loadCache.set(key, hit);
  return hit.data as T;
}

function writeLoadCache(key: string | undefined, data: unknown): void {
  if (!key) return;
  if (loadCache.has(key)) loadCache.delete(key);
  loadCache.set(key, { data, at: Date.now() });
  while (loadCache.size > LOAD_CACHE_MAX) {
    const oldest = loadCache.keys().next().value;
    if (oldest === undefined) break;
    loadCache.delete(oldest);
  }
}

export interface LoadOptions {
  /** Optional SWR cache key so revisiting a view paints cached data on frame 0 while revalidating. */
  cacheKey?: string;
  /** Maximum age in ms for cached data hydration (default 30s). */
  ttlMs?: number;
}

/** Load async data on mount and when `deps` change. Late results from stale calls are dropped.
 *  A load that failed tries again by itself when the connection returns or the window is focused (`useRetryWhenBack`). */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = [], opts?: LoadOptions): Loaded<T> {
  const cacheKey = opts?.cacheKey;
  const ttlMs = opts?.ttlMs ?? LOAD_CACHE_DEFAULT_TTL_MS;
  const [state, setState] = useState<{ data?: T; error?: string; cause?: unknown; loading: boolean }>(() => {
    const cached = readLoadCache<T>(cacheKey, ttlMs);
    return cached !== undefined ? { data: cached, loading: true } : { loading: true };
  });
  const seq = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const keyRef = useRef(cacheKey);
  keyRef.current = cacheKey;
  const run = useCallback(async () => {
    const id = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await fnRef.current();
      writeLoadCache(keyRef.current, data);
      if (id === seq.current) setState({ data, loading: false });
    } catch (e) {
      if (id === seq.current) setState((s) => ({ data: s.data, error: humanError(e), cause: e, loading: false }));
    }
  }, []);
  useEffect(() => {
    const cached = readLoadCache<T>(cacheKey, ttlMs);
    if (cached !== undefined) {
      setState((s) => (s.data === undefined ? { data: cached, loading: true } : s));
    }
    void run();
    return () => { seq.current++; };
  }, deps);
  // The same load without a loading state: what is on screen (the error) stays until an answer replaces it.
  const quietly = useCallback(async () => {
    const id = ++seq.current;
    try {
      const data = await fnRef.current();
      writeLoadCache(keyRef.current, data);
      if (id === seq.current) setState({ data, loading: false });
    } catch { /* still failing: the error already shown stays as it is */ }
  }, []);
  useRetryWhenBack(state.error !== undefined, quietly);
  return {
    data: state.data,
    error: state.error,
    cause: state.cause,
    loading: state.loading,
    reload: run,
    set: (v: T) => { writeLoadCache(keyRef.current, v); setState({ data: v, loading: false }); },
  };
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

/**
 * Content replaced inside a surface that stays (a settings section, a tab's panel, a detail pane) settles into place when `key`
 * changes after the first render: the kit's `useSettle` with the smaller step. Key it on the person's own choice (a tab, a
 * section, a picked item), never on live data or typing.
 */
export function useSettleSm(ref: RefObject<HTMLElement | null>, key: unknown): void {
  useSettle(ref, key, SETTLE_SM);
}

/**
 * A detail beside its list settles into place when another item is shown because of a press: the picked one, or the next one after
 * the shown one was removed. An item that comes up while the person types in a search, or by itself, is simply there.
 */
export function useSettlePicked(ref: RefObject<HTMLElement | null>, id: string | undefined): void {
  const last = useRef({ id, n: 0 });
  if (last.current.id !== id) last.current = { id, n: last.current.n + (personActed() ? 1 : 0) };
  useSettleSm(ref, last.current.n);
}

/** "Show 4 more" and "Show fewer" under a list that shows its `first` rows: the rest drops in, and what is under the list goes down with it, and back. */
export function useMoreRows(list: RefObject<HTMLElement | null>, all: boolean, first: number, /** Which of the rows can be more: one that always stands last is not. */ of = ""): void {
  useMakesRoom(list, all ? "all" : "", `:scope > ${of}:nth-child(n + ${first + 1})`);
}

const NO_ROWS: readonly string[] = [];

/** What stands after the element in `ref` settles, the small step, when a press changed `key`: a choice above a page of cards that brings other cards. */
export function useSettleBelow(ref: RefObject<HTMLElement | null>, key: string): void {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    if (!personActed()) return;
    for (let el = ref.current?.nextElementSibling; el; el = el.nextElementSibling) if (el instanceof HTMLElement) settle(el, SETTLE_SM);
  }, [key]);
}

/** The figures in words, taken out: "45%" and "46%" are the same words, so a line that counts by itself does not blink. */
const sameWords = (a: string, b: string) => a.replace(/\d+/g, "#") === b.replace(/\d+/g, "#");
/** What new words start from: they can be read in their first frame, also a warning. */
const WORDS_FROM = 0.35;

/**
 * Words that say what a choice does ("On: requests reach you outside Mini.") come up where the old ones stood when a press changed
 * them. They stand still, since they are about to be read, and nothing plays for a line that changes by itself or only counts.
 */
export function useNewWords(ref: RefObject<HTMLElement | null>, words: string | undefined): void {
  const last = useRef(words);
  // The press that opened the page is no answer to give: what is read next takes the place of a stand-in.
  const drawn = useRef(performance.now());
  useLayoutEffect(() => {
    const was = last.current;
    last.current = words;
    if (was === undefined || words === undefined || sameWords(was, words) || !personActed(Math.min(ACTED_MS, performance.now() - drawn.current))) return;
    if (ref.current) settle(ref.current, { scale: 1, opacity: WORDS_FROM });
  }, [words]);
}

/**
 * The kit's `useListMotion` for a page of the shell. `keys` is undefined until the rows have been read once: a page opens on a
 * press in this same document, so its first rows would otherwise arrive as if they had been added (`ready`). `off` keeps one
 * change still (a request that came by itself).
 */
export function useRowMotion(ref: RefObject<HTMLElement | null>, keys: readonly string[] | undefined, { off, ...opts }: ListMotionOptions & { off?: boolean } = {}): void {
  useListMotion(ref, keys ?? NO_ROWS, { ...opts, ready: keys !== undefined, still: off });
}
