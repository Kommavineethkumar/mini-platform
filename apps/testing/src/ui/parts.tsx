// Small pieces the whole view shares.
import { Icon, IconButton, Popover, Spinner } from "@mini/kit";
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

export type Tone = "ok" | "bad" | "none" | "busy" | "skip";
const GLYPH = { ok: "check", bad: "x", skip: "minus", none: "" } as const;
/** How something went, as a shape and not only a colour. The words stand beside it, so it is silent. */
export function Mark({ tone, size = 16 }: { tone: Tone; size?: number }) {
  if (tone === "busy") return <span class="ts-mark" style={{ width: size, height: size }} aria-hidden="true"><Spinner size={size - 4} color="var(--progress)" /></span>;
  const icon = GLYPH[tone];
  return <span class="ts-mark" data-tone={tone} style={{ width: size, height: size }} aria-hidden="true">{icon && <Icon name={icon} size={2 * Math.round(size * 0.35)} stroke={2.6} />}</span>;
}

/** Width of an element, followed. Starts from the window so the first paint is already the right shape. */
export function useWidth(ref: RefObject<HTMLElement>): number {
  const [w, setW] = useState(() => (typeof window === "undefined" ? 1000 : window.innerWidth));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => { const n = el.clientWidth; if (n) setW(n); };
    read();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export interface Spot { x: number; y: number; up?: boolean }
export const spotOf = (el: Element, width: number): Spot => {
  const b = el.getBoundingClientRect(), x = Math.max(8, Math.min(b.left, window.innerWidth - width - 8));
  return b.bottom + 260 > window.innerHeight && b.top > window.innerHeight / 2 ? { x, y: b.top - 4, up: true } : { x, y: b.bottom + 4 };
};

/** A "More" button and its menu. The rows get `close` so each can shut the menu before it acts. */
export function More({ label, icon = "more", width = 232, children }: { label: string; icon?: string; width?: number; children: (close: () => void) => ComponentChildren }) {
  const [at, setAt] = useState<Spot | null>(null), close = () => setAt(null);
  return (
    <>
      <IconButton icon={icon} label={label} haspopup="menu" expanded={!!at} onClick={(e) => { const el = e.currentTarget as HTMLElement, b = el.getBoundingClientRect(); setAt(at ? null : { ...spotOf(el, width), x: Math.max(8, Math.min(b.right - width, window.innerWidth - width - 8)) }); }} />
      {at && <Popover x={at.x} y={at.y} up={at.up} width={width} label={label} onClose={close}>{children(close)}</Popover>}
    </>
  );
}

/** `words` once what was waited for is there, for a screen reader: a result takes the place of the wait, which only the eye sees. Empty for one that was there before, or when nobody waits any more. */
export function useCame(waiting: boolean, what: unknown, words: string): string {
  const waited = useRef(false), was = useRef<unknown>(undefined);
  if (waiting) { waited.current = true; was.current = what; }
  return waiting || !waited.current || !what || what === was.current ? "" : words;
}

/** Seconds since `from`, once it has taken longer than one. */
export function Waiting({ from, what = "Waiting for an answer" }: { from: number; what?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState !== "hidden") setNow(Date.now()); }, 500); return () => clearInterval(t); }, []);
  const s = Math.floor((now - from) / 1000);
  return <span class="num">{s >= 2 ? `${what}, ${s} s` : what}</span>;
}

export const sayBytes = (n: number): string => (n < 1000 ? `${n} B` : n < 1_000_000 ? `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)} KB` : `${(n / 1_000_000).toFixed(1)} MB`);

export const whenOf = (at: number): string => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(at);
