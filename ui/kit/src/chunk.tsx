// Automatic scroll-ahead chunking and eager lookahead triggers for long lists, tables and streams.
// Keeps first paint sub-millisecond by mounting an initial viewport-plus chunk and seamlessly loading
// subsequent chunks ahead of scroll via IntersectionObserver (no manual "Show more" clicks needed).
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

/** Default initial rows/items painted immediately on frame 0 (fills >1.5 screens in <2 ms). */
export const DEFAULT_CHUNK_INITIAL = 60;
/** Default incremental chunk size added seamlessly as the user approaches the sentinel. */
export const DEFAULT_CHUNK_STEP = 60;
/** Default eager lookahead margin so the next chunk arrives before the user ever sees the edge. */
export const DEFAULT_LOOKAHEAD_MARGIN = "480px 0px";

export interface ScrollAheadOptions {
  /** Whether the sentinel is active (e.g. more local items or another server page exists). */
  enabled: boolean;
  /** IntersectionObserver root element, or null/undefined for the viewport. */
  root?: Element | null;
  /** Eager lookahead margin around the scroll viewport (default `"480px 0px"`). */
  rootMargin?: string;
}

/**
 * Observe a sentinel element and invoke `onReach` automatically whenever it enters the lookahead zone.
 * Guards async callbacks against concurrent overlapping calls and degrades safely when
 * `IntersectionObserver` is unavailable.
 */
export function useScrollAhead(
  onReach: () => unknown,
  { enabled, root = null, rootMargin = DEFAULT_LOOKAHEAD_MARGIN }: ScrollAheadOptions,
) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const cbRef = useRef(onReach);
  cbRef.current = onReach;
  const busyRef = useRef(false);

  const fire = useCallback(() => {
    if (busyRef.current) return;
    const res = cbRef.current();
    if (res && typeof (res as Promise<unknown>).then === "function") {
      busyRef.current = true;
      void (res as Promise<unknown>).finally(() => {
        busyRef.current = false;
      });
    }
  }, []);

  useEffect(() => {
    if (!enabled || !node || typeof IntersectionObserver !== "function") return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            fire();
            break;
          }
        }
      },
      { root: root ?? null, rootMargin, threshold: 0 },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [enabled, node, root, rootMargin, fire]);

  return setNode;
}

export interface AutoChunkOptions {
  /** Initial number of items to mount on frame 0 (default 60; 0 disables chunking and shows all). */
  initial?: number;
  /** How many more items to mount each time the sentinel enters lookahead (default 60). */
  step?: number;
  /** Eager lookahead margin (default `"480px 0px"`). */
  rootMargin?: string;
  /** Optional scroll root element. */
  root?: Element | null;
  /** Reset visible count back to `initial` whenever this key changes (e.g. search/filter key). */
  resetKey?: unknown;
  /** Ensure at least this many items are mounted (e.g. for a deep-linked/selected row index + 1). */
  minShown?: number;
  /** Optional async/sync callback when the user approaches the end of currently loaded items (cursor pagination). */
  onEndReached?: () => unknown;
  /** Whether more remote/server pages exist beyond `total` (triggers `onEndReached`). */
  hasMoreRemote?: boolean;
}

export interface AutoChunkResult {
  /** Number of items from `[0..total)` to render right now. */
  shown: number;
  /** True when more local items remain unmounted OR `hasMoreRemote` is true. */
  hasMore: boolean;
  /** Callback ref to attach to a sentinel element near the end of the list. */
  sentinelRef: (el: HTMLElement | null) => void;
  /** Imperatively reveal at least `count` items (e.g. keyboard navigation). */
  ensureShown: (count: number) => void;
  /** Advance by one chunk (used automatically by the sentinel). */
  loadMore: () => unknown;
}

/**
 * Progressive auto-chunking hook for large lists and tables.
 * Mounts only `initial` items on frame 0 and expands automatically ahead of scroll.
 */
export function useAutoChunk(total: number, opts: AutoChunkOptions = {}): AutoChunkResult {
  const initial = opts.initial ?? DEFAULT_CHUNK_INITIAL;
  const step = Math.max(1, opts.step ?? DEFAULT_CHUNK_STEP);
  const disabled = initial <= 0;
  const minNeeded = Math.max(disabled ? total : initial, opts.minShown ?? 0);
  const [limit, setLimit] = useState<number>(() => minNeeded);
  const prevReset = useRef(opts.resetKey);

  // Reset synchronously during render when filter/resetKey changes so the first paint after a filter
  // change never flashes thousands of stale rows.
  if (prevReset.current !== opts.resetKey) {
    prevReset.current = opts.resetKey;
    if (limit !== minNeeded) setLimit(minNeeded);
  }

  useEffect(() => {
    if (disabled) return;
    if (opts.minShown && opts.minShown > limit) {
      setLimit(opts.minShown);
    }
  }, [disabled, opts.minShown, limit]);

  const shown = disabled ? total : Math.min(total, Math.max(limit, minNeeded));
  const hasMoreLocal = !disabled && shown < total;
  const hasMore = hasMoreLocal || Boolean(opts.hasMoreRemote && opts.onEndReached);

  const onEndRef = useRef(opts.onEndReached);
  onEndRef.current = opts.onEndReached;
  const hasMoreRemoteRef = useRef(Boolean(opts.hasMoreRemote));
  hasMoreRemoteRef.current = Boolean(opts.hasMoreRemote);

  const loadMore = useCallback(() => {
    if (!disabled && shown < total) {
      const next = Math.min(total, shown + step);
      setLimit((prev) => Math.max(prev, next));
      // Eagerly prefetch the next remote chunk once local buffer nears exhaustion.
      if (next >= total && hasMoreRemoteRef.current && onEndRef.current) {
        return onEndRef.current();
      }
      return;
    }
    if (hasMoreRemoteRef.current && onEndRef.current) {
      return onEndRef.current();
    }
  }, [disabled, shown, total, step]);

  const ensureShown = useCallback((count: number) => {
    if (disabled) return;
    setLimit((prev) => (count > prev ? count : prev));
  }, [disabled]);

  const sentinelRef = useScrollAhead(loadMore, {
    enabled: hasMore,
    root: opts.root,
    rootMargin: opts.rootMargin,
  });

  return { shown, hasMore, sentinelRef, ensureShown, loadMore };
}

/**
 * Zero-footprint invisible sentinel that triggers `onReach` ahead of scroll.
 * Place at the bottom (or top, for reverse-chronological chat threads) of a list.
 */
export function AutoChunkSentinel({
  onReach,
  enabled = true,
  root,
  rootMargin = DEFAULT_LOOKAHEAD_MARGIN,
}: {
  onReach: () => unknown;
  enabled?: boolean;
  root?: Element | null;
  rootMargin?: string;
}) {
  const ref = useScrollAhead(onReach, { enabled, root, rootMargin });
  if (!enabled) return null;
  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-auto-chunk-sentinel=""
      style={{ height: 1, width: "100%", pointerEvents: "none", flexShrink: 0 }}
    />
  );
}
