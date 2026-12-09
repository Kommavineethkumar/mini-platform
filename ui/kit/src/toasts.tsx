// Stacked, actionable toasts. Up to `max` show as a stack (newest in front), the rest fold behind it; hovering or
// focusing the stack fans it out. Each toast can carry inline actions (Approve / Deny …), is dismissed with its
// close button, a sideways swipe or Esc while it has focus. Timers belong to the owner (it removes items).
import type { ComponentChildren, JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "./components";

export interface ToastAction { label: string; kind?: "" | "primary" | "danger" | "ghost"; run: () => void | Promise<unknown> }
export interface StackToast {
  id: string | number;
  text: ComponentChildren;
  sub?: ComponentChildren;
  icon?: string;
  kind?: "neutral" | "ok" | "agent" | "needs" | "warn" | "danger";
  actions?: ToastAction[];
  /** Pulse a "needs you" ring around the icon. */
  attention?: boolean;
}

const GAP = 8;

/** The whole message as a tooltip: a toast shows two or three lines, and a long one is otherwise unreadable past the ellipsis. */
export function clampedTitle(t: Pick<StackToast, "text" | "sub">): string | undefined {
  const parts = [t.text, t.sub].filter((p): p is string | number => typeof p === "string" || typeof p === "number").map(String);
  const all = parts.join("\n");
  return all.length > 60 ? all : undefined;
}

export function ToastStack({ items, onDismiss, max = 3, label = "Notifications", center }: { items: StackToast[]; onDismiss: (id: StackToast["id"]) => void; max?: number; label?: string; center?: boolean }) {
  const [open, setOpen] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const refs = useRef(new Map<string, HTMLElement>());
  const order = [...items].reverse(); // newest first = front
  const latest = useRef({ order, heights });
  latest.current = { order, heights };
  // scrollHeight forces layout, so it is read only when the toasts or their content change (`contentKey`) or a card
  // resizes (the observer: a width, density or text-scale change, a folded toast opening out). Without an observer,
  // on every render.
  const [measure] = useState(() => () => {
    const { order, heights } = latest.current;
    const next: Record<string, number> = {};
    let changed = false;
    for (const t of order) {
      // scrollHeight: the natural height, also while a folded toast is squeezed to the front one's height
      const h = refs.current.get(String(t.id))?.scrollHeight ?? 44;
      next[String(t.id)] = h;
      if (heights[String(t.id)] !== h) changed = true;
    }
    if (changed || Object.keys(heights).length !== order.length) { latest.current.heights = next; setHeights(next); }
  });
  const observed = typeof ResizeObserver === "function";
  // The shell rebuilds the item objects on every render, so content is compared by value where it is a primitive.
  const contentKey = order.flatMap((t) => [t.id, t.text, t.sub, t.actions?.map((a) => a.label).join("\n")]);
  useLayoutEffect(measure, observed ? contentKey : undefined);
  const ids = order.map((t) => String(t.id)).join("\n");
  useLayoutEffect(() => {
    if (!observed || !ids) return;
    // Measured in the next frame: new heights resize the folded cards, and doing that inside the observer's own
    // callback would raise "ResizeObserver loop completed with undelivered notifications".
    let frame = 0;
    const ro = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); });
    for (const el of refs.current.values()) ro.observe(el);
    return () => { cancelAnimationFrame(frame); ro.disconnect(); };
  }, [observed, ids, measure]);
  // A toast that is removed while it holds the focus (its own Approve was pressed from the keyboard) sends no focusout,
  // and one removed from under the pointer no mouseleave: when the set of toasts changes, a stack that neither the
  // pointer nor the focus is in folds back, instead of staying fanned out over the page.
  const stack = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = stack.current;
    if (open && el && !el.matches(":hover") && !el.contains(document.activeElement)) setOpen(false);
  }, [ids]);
  // The live region stays mounted while empty: screen readers announce what is added to a region that already exists,
  // and often miss a region that arrives together with its first toast. Unnamed while empty, so it is no landmark.
  if (!order.length) { if (open) setOpen(false); return <section class="mini-toasts" aria-live="polite" style={{ height: 0, pointerEvents: "none" }} />; }
  let y = 0;
  const ys = order.map((t) => { const v = y; y += (heights[String(t.id)] ?? 44) + GAP; return v; });
  const total = Math.max(0, y - GAP);
  const hidden = Math.max(0, order.length - max);
  const fh = heights[String(order[0]!.id)] ?? 44;
  return (
    <section ref={stack} class={`mini-toasts${open ? " open" : ""}${center ? " center" : ""}`} aria-label={label} aria-live="polite"
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
      onFocusIn={() => setOpen(true)} onFocusOut={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOpen(false); }}
      style={{ height: open ? Math.min(total, innerHeight - 32) : 0, pointerEvents: open ? "auto" : "none" }}>
      {hidden > 0 && <span class="more" aria-hidden="true" style={{ bottom: (heights[String(order[0]!.id)] ?? 44) + 6 + Math.min(max - 1, order.length - 1) * 10 }}>{hidden} more</span>}
      {order.map((t, i) => (
        <ToastCard key={t.id} t={t} i={i} y={ys[i]!} hidden={!open && i >= max} behind={!open && i > 0} fh={fh} z={100 - i}
          refFn={(el) => { if (el) refs.current.set(String(t.id), el); else refs.current.delete(String(t.id)); }}
          onDismiss={() => onDismiss(t.id)} />
      ))}
    </section>
  );
}

function ToastCard({ t, i, y, z, hidden, behind, fh, refFn, onDismiss }: { t: StackToast; i: number; y: number; z: number; hidden: boolean; behind: boolean; fh: number; refFn: (el: HTMLElement | null) => void; onDismiss: () => void }) {
  const [busy, setBusy] = useState<number | null>(null);
  const [leaving, setLeaving] = useState<0 | 1 | -1>(0);
  const drag = useRef<{ x0: number; dx: number; id: number } | null>(null);
  const el = useRef<HTMLElement | null>(null);
  const leave = (dir: 1 | -1 = 1) => { setLeaving(dir); setTimeout(onDismiss, 150); };
  const run = async (a: ToastAction, n: number) => {
    setBusy(n);
    try { await a.run(); } finally { setBusy(null); }
  };
  const onDown = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    drag.current = { x0: e.clientX, dx: 0, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current; if (!d || !el.current) return;
    d.dx = e.clientX - d.x0;
    el.current.classList.add("dragging");
    el.current.style.transform = `translate(${d.dx}px, ${-y}px)`;
    el.current.style.opacity = String(Math.max(0.2, 1 - Math.abs(d.dx) / 220));
  };
  const onUp = () => {
    const d = drag.current; drag.current = null;
    if (!d || !el.current) return;
    el.current.classList.remove("dragging");
    el.current.style.opacity = "";
    if (Math.abs(d.dx) > 80) { el.current.style.transform = `translate(${Math.sign(d.dx) * 120}%, ${-y}px)`; leave(d.dx > 0 ? 1 : -1); }
    else el.current.style.transform = "";
  };
  const icon = t.icon ?? (t.kind === "warn" || t.kind === "danger" ? "warn" : t.kind === "agent" || t.kind === "needs" ? "agent" : "check");
  return (
    <div ref={(e) => { el.current = e; refFn(e); }} class={`mini-toast ${t.kind ?? "neutral"}${t.actions?.length ? " acts" : ""}${hidden ? " hidden" : ""}${behind ? " behind" : ""}${leaving ? " leaving" : ""}`} role="status" tabIndex={-1}
      aria-hidden={hidden ? "true" : undefined} inert={behind || hidden ? true : undefined}
      style={{ "--i": i, "--y": y, zIndex: z, ...(behind ? { height: fh, overflow: "hidden" } : {}), ...(leaving ? { transform: `translate(${leaving * 110}%, ${-y}px)` } : {}) } as JSX.CSSProperties}
      onPointerDown={onDown as any} onPointerMove={onMove as any} onPointerUp={onUp} onPointerCancel={onUp}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); leave(); } }}>
      <span class={`ti${t.attention ? " mini-attn" : ""}`} style={t.attention ? { borderRadius: 999 } : undefined}><Icon name={icon} size={15} /></span>
      <span class="tt" title={clampedTitle(t)}>{t.text}{t.sub && <span class="ts">{t.sub}</span>}</span>
      {t.actions && t.actions.length > 0 && (
        <span class="ta">
          {t.actions.map((a, n) => <Button key={a.label} size="sm" kind={a.kind ?? ""} disabled={busy !== null} onClick={() => void run(a, n)}>{busy === n ? "…" : a.label}</Button>)}
        </span>
      )}
      <button type="button" class="ib tx" aria-label="Dismiss" title="Dismiss" onClick={() => leave()}><Icon name="x" size={13} /></button>
    </div>
  );
}
