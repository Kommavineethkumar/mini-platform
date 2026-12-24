// The picture beside setup: Mini's own flower (assets/brand/mini: the same petals, centre and eyes as the app's icon) with
// the apps gathered round it. The flower gains a petal with each step, and an app lights up as it is picked and again as it
// is installed, so what setup has done so far can be seen without reading. It looks at the pointer, or at the field in use,
// and closes its eyes while a password is typed. It draws no part of Mini's window: the real sidebar stands beside the page.
// Decoration only: "Step 3 of 5", the named steps and the list of apps say the same in words, and nothing here takes the
// pointer or the focus.
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";

export const PETALS = 6;

/** Petals open at step `at` of `steps` (1-based, after Welcome). The last one opens when setup is done. */
export function petalsAt(at: number, steps: number): number {
  if (steps <= 0) return PETALS;
  return Math.min(PETALS - 1, Math.max(1, Math.floor((at * PETALS) / (steps + 1))));
}

/** Where the eyes go, in the drawing's own units (the eyes sit in a circle of 18): towards a point, never out of the face. */
export function gaze(from: { x: number; y: number; size: number }, to: { x: number; y: number }): { x: number; y: number } {
  const dx = to.x - from.x, dy = to.y - from.y, d = Math.hypot(dx, dy);
  if (!d || !from.size) return { x: 0, y: 0 };
  const reach = 4.5 * Math.min(1, d / (from.size * 0.6));
  return { x: +((dx / d) * reach).toFixed(2), y: +((dy / d) * reach).toFixed(2) };
}

export function Bloom({ lit, mood = "awake", step }: { lit: number; mood?: "awake" | "busy" | "happy"; step: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current, root = el?.closest<HTMLElement>("[data-onb-page]");
    if (!el || !root) return;
    let raf = 0, last: { x: number; y: number } | undefined;
    const apply = () => {
      raf = 0;
      if (!last) return;
      const r = el.getBoundingClientRect();
      const g = gaze({ x: r.left + r.width / 2, y: r.top + r.height / 2, size: r.width }, last);
      el.style.setProperty("--ex", `${g.x}px`);
      el.style.setProperty("--ey", `${g.y}px`);
    };
    const look = (x: number, y: number) => { last = { x, y }; if (!raf) raf = requestAnimationFrame(apply); };
    const move = (e: PointerEvent) => look(e.clientX, e.clientY);
    const focus = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      el.toggleAttribute("data-shut", t instanceof HTMLInputElement && t.type === "password");
      if (!t?.matches?.("input, textarea, select")) return;
      const b = t.getBoundingClientRect();
      look(b.left + Math.min(b.width, 160), b.top + b.height / 2);
    };
    root.addEventListener("pointermove", move, { passive: true });
    root.addEventListener("focusin", focus);
    return () => { root.removeEventListener("pointermove", move); root.removeEventListener("focusin", focus); if (raf) cancelAnimationFrame(raf); };
  }, []);
  // A field that goes with its step leaves no focusin behind it: each step starts with the eyes open.
  useEffect(() => { ref.current?.toggleAttribute("data-shut", false); }, [step]);
  return (
    <div ref={ref} class="onb-bloom" data-mood={mood} data-petals={lit} aria-hidden="true">
      <svg viewBox="0 0 64 64" focusable="false" aria-hidden="true">
        <defs>
          <linearGradient id="onb-petal" gradientUnits="userSpaceOnUse" x1="22" y1="5" x2="30.5" y2="33.1"><stop offset="0" class="onb-petal-hi" /><stop offset="1" class="onb-petal-lo" /></linearGradient>
        </defs>
        <g class="onb-petals">
          <g class="onb-petals-off">{Array.from({ length: PETALS }, (_, i) => <circle key={i} cx="32" cy="16" r="14" transform={`rotate(${i * 60} 32 32)`} />)}</g>
          {Array.from({ length: PETALS }, (_, i) => (
            <g key={i} transform={`rotate(${i * 60} 32 32)`}><circle class="onb-petal" data-on={i < lit ? "" : undefined} style={{ "--k": i }} cx="32" cy="16" r="14" fill="url(#onb-petal)" /></g>
          ))}
        </g>
        <circle class="onb-core" cx="32" cy="32" r="18" />
        <g class="onb-gaze">
          <g class="onb-eyes"><circle cx="26" cy="31" r="4" /><circle cx="38" cy="31" r="4" /></g>
          <path class="onb-lids" d="M22.5 30.5q3.5 3.5 7 0M34.5 30.5q3.5 3.5 7 0" />
          <path class="onb-smile" d="M22.5 32.5q3.5 -4.5 7 0M34.5 32.5q3.5 -4.5 7 0" />
        </g>
      </svg>
    </div>
  );
}

/** Where app `i` of `n` stands: on one ring while it holds them, then on two, the outer one taking the most. In shares of the ring's box. */
export function ringSpot(i: number, n: number): { x: number; y: number; outer: boolean } {
  const inner = n <= RING_MAX ? n : Math.floor(n * 0.4);
  const outer = i >= inner;
  const count = outer ? n - inner : inner, at = outer ? i - inner : i;
  const r = outer ? 0.5 : n <= RING_MAX ? 0.42 : 0.33;
  const a = (2 * Math.PI * (at + (outer ? 0.5 : 0))) / Math.max(1, count) - Math.PI / 2;
  return { x: +(0.5 + r * Math.cos(a)).toFixed(4), y: +(0.5 + r * Math.sin(a)).toFixed(4), outer };
}
export const RING_MAX = 14;

export interface RingApp { id: string; art: ComponentChildren; state: "off" | "on" | "busy" }

export function Scene({ apps, children }: { apps: RingApp[]; children: ComponentChildren }) {
  return (
    <div class="onb-scene" aria-hidden="true">
      <div class="onb-ring" data-two={apps.length > RING_MAX ? "" : undefined}>
        {children}
        {apps.map((a, i) => {
          const s = ringSpot(i, apps.length);
          return <span key={a.id} class="onb-orbit" data-app-state={a.state} style={{ "--x": s.x, "--y": s.y, "--k": i }}>{a.art}</span>;
        })}
      </div>
    </div>
  );
}
