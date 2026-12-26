// Quick reactions (Labs, cheer.ts): the small row of six reactions that opens at your pointer when you press E, and the
// reactions that float up from people's pointers on the board. Both live in the stage, over the board.
import { useLeaving } from "@mini/kit";
import type { JSX } from "preact";
import { useEffect, useImperativeHandle, useRef, useState } from "preact/hooks";
import { CHEERS, cheerKey, newBursts, type Burst } from "./cheer";
import type { Pt } from "./tools";

/** How long a burst is on screen, as it rises and fades. Matches `--dur-loop`, which the rise is timed by. */
export const BURST_MS = 1600;
/** At most this many bursts are on screen at once; the oldest go first. */
export const BURST_MAX = 24;

/** What the board asks of the picker: open it at the pointer. False when it cannot open. */
export interface CheerHandle { open(): boolean }

/** The row of reactions, at the pointer. A number key or a click sends one; Escape or a press elsewhere closes it. */
export function CheerPicker({ handle, canvasRef, send }: {
  handle: { current: CheerHandle | null };
  canvasRef: { current: HTMLCanvasElement | null };
  /** Send reaction `r` from stage point `at`. */
  send: (r: number, at: Pt) => void;
}): JSX.Element | null {
  const [at, setAt] = useState<Pt | null>(null);
  const pointer = useRef<Pt | null>(null), row = useRef<HTMLDivElement | null>(null), leaves = useLeaving(row);
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const move = (e: PointerEvent) => { const b = el.getBoundingClientRect(); pointer.current = { x: e.clientX - b.left, y: e.clientY - b.top }; };
    el.addEventListener("pointermove", move);
    return () => el.removeEventListener("pointermove", move);
  }, [canvasRef.current]);
  useImperativeHandle(handle, () => ({
    open() {
      const el = canvasRef.current;
      if (!el) return false;
      setAt(pointer.current ?? { x: el.clientWidth / 2, y: el.clientHeight / 2 });
      return true;
    },
  }), []);
  const close = (refocus: boolean) => { setAt(null); if (refocus) canvasRef.current?.focus(); };
  useEffect(() => {
    if (!at) return;
    row.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const away = (e: PointerEvent) => { if (!row.current?.contains(e.target as Node)) close(false); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [at]);
  if (!at) return null;
  const pick = (r: number) => { send(r, at); close(true); };
  const onKeyDown = (e: KeyboardEvent) => {
    const r = cheerKey(e);
    if (r !== null && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); pick(r); return; }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); return; }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const all = [...(row.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])], i = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(i + (e.key === "ArrowLeft" ? all.length - 1 : 1)) % all.length]?.focus();
    }
  };
  return (
    <div ref={leaves} class="cheer-picker" role="toolbar" aria-label="Quick reactions" style={{ left: at.x, top: at.y }} onKeyDown={onKeyDown}>
      {CHEERS.map((c, i) => (
        <button key={c.label} type="button" class="cheer-pick" aria-label={`${c.label} (${i + 1})`} title={`${c.label} (${i + 1})`} onClick={() => pick(i)}>
          <span aria-hidden="true">{c.glyph}</span>
        </button>
      ))}
    </div>
  );
}

/** Lets the board play your own reaction at once, without waiting for presence to come back. */
export interface BurstHandle { play(b: Burst): void }

/** The reactions rising from people's pointers: each one plays once, then is gone. */
export function CheerBursts({ peers, vp, handle }: {
  peers: Parameters<typeof newBursts>[0];
  vp: { x: number; y: number; zoom: number };
  handle: { current: BurstHandle | null };
}): JSX.Element {
  const [shown, setShown] = useState<Burst[]>([]);
  const seen = useRef(new Map<string, number>()), first = useRef(true);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const add = (bs: Burst[]) => {
    if (!bs.length) return;
    setShown((was) => [...was, ...bs].slice(-BURST_MAX));
    for (const b of bs) {
      const t = setTimeout(() => { timers.current.delete(t); setShown((was) => was.filter((x) => x.key !== b.key)); }, BURST_MS);
      timers.current.add(t);
    }
  };
  useImperativeHandle(handle, () => ({ play: (b) => add([b]) }), []);
  useEffect(() => { add(newBursts(peers, seen.current, first.current)); first.current = false; }, [peers]);
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);
  const latest = shown[shown.length - 1];
  return (
    <div class="cheer-layer">
      {shown.map((b) => <BurstMark key={b.key} b={b} x={(b.x - vp.x) * vp.zoom} y={(b.y - vp.y) * vp.zoom} />)}
      {/* A fresh burst can repeat the same words; replace its announcement without remounting the live region. */}
      <p class="sr-only" role="status">{latest && <span key={latest.key}>{`${latest.who}: ${CHEERS[latest.r]?.label ?? ""}`}</span>}</p>
    </div>
  );
}

function BurstMark({ b, x, y }: { b: Burst; x: number; y: number }): JSX.Element {
  const ref = useRef<HTMLSpanElement | null>(null);
  // It starts at the pointer and, a frame later, rises and fades by a transition (none with reduced motion).
  useEffect(() => {
    const id = requestAnimationFrame(() => ref.current?.setAttribute("data-go", ""));
    return () => cancelAnimationFrame(id);
  }, []);
  return <span ref={ref} class="cheer-burst" data-hue={b.hue % 8} aria-hidden="true" style={{ left: x, top: y }}>{CHEERS[b.r]?.glyph}</span>;
}
