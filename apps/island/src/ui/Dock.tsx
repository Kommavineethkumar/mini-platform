// The docked island: a pill in the middle of the top bar showing the most important activity, small icons for the next few, and a card
// that opens on click with every entry, its actions, and its detail. The shell has put the list in order; this draws it and reports
// what the person did. The size it needs goes to the shell (`island.dock`), which puts this frame's box over the bar's middle slot.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon } from "@mini/kit";
import type { PresentedActivity } from "@mini/sdk/island";
import { DOCK, describe, dockSize, iconFor, needsTick, pill, split } from "../model/present";

export interface DockProps {
  items: PresentedActivity[];
  max: number;
  voiceUp: boolean;
  voiceButton: boolean;
  onStartVoice(): void;
  /** Lets the shell (Esc, a click outside) close the card. */
  collapse: { current: (() => void) | null };
}

const tintVar = (t: string) => (t === "ok" ? "var(--ok-ink)" : t === "warn" ? "var(--warn-ink)" : t === "danger" ? "var(--danger-ink)" : t === "agent" ? "var(--agent-ink)" : "var(--accent)");

function Face({ a, now }: { a: PresentedActivity; now: number }) {
  const p = pill(a, now);
  const icon = iconFor(a);
  const dot = a.kind === "recording" || a.kind === "call";
  return (
    <>
      {dot && p.live ? <span class="d-rec" aria-hidden="true" /> : <span class="d-ic" style={{ color: tintVar(p.tint) }}><Icon name={p.ended ? (a.icon ?? "check") : icon} size={13} /></span>}
      <span class="d-title" style={p.stale ? { opacity: 0.6 } : undefined}>{p.title}</span>
      {p.trailing && <span class="d-num" style={{ color: tintVar(p.tint) }}>{p.trailing}</span>}
      {p.progress !== undefined && <span class="d-line" aria-hidden="true"><i style={{ width: `${Math.round(p.progress * 100)}%` }} /></span>}
      {p.progress === undefined && p.live && a.kind === "progress" && <span class="d-line ind" aria-hidden="true"><i /></span>}
    </>
  );
}

export function Dock(p: DockProps) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const inner = useRef<HTMLDivElement>(null);
  const { shown, more, all } = useMemo(() => split(p.items, p.max, p.voiceUp), [p.items, p.max, p.voiceUp]);
  const top = shown[0];
  const rest = shown.slice(1);

  // `visible` turns false while the voice surface hides the dock (its `hidden` wrapper takes this box away; the ResizeObserver
  // below sees it). The clock ticks only while something on screen counts time, and is armed on that boolean, not on every new
  // list: a list change refreshes `now` once, and showing the dock again refreshes it at once (`immediate`).
  const [visible, setVisible] = useState(true);
  const tick = visible && needsTick(all);
  useEffect(() => { setNow(Date.now()); }, [all]);
  useEffect(() => (tick ? mini.activeInterval(() => setNow(Date.now()), 1000, { immediate: true, resume: "always" }) : undefined), [tick]);
  useEffect(() => { p.collapse.current = () => setOpen(false); return () => { p.collapse.current = null; }; }, []);
  useEffect(() => { if (!all.length) setOpen(false); }, [all.length]);
  // The card is a dialog: Escape closes it (a click outside is the shell's `island.collapse`). A layout effect, so the key is
  // handled from the moment the card is on screen (a passive effect runs a frame later: a quick Escape would be lost).
  useLayoutEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Tell the shell how big we want to be: the pill alone, or the pill with its card. Nothing to show: nothing.
  const empty = false; // with nothing running the pill says "Mini", like the built-in island
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    let raf = 0, last = "";
    const report = () => {
      raf = 0;
      setVisible(el.getClientRects().length > 0);
      const r = el.getBoundingClientRect();
      const sz = empty ? { w: 0, h: 0 } : dockSize(open ? Math.max(r.width, DOCK.cardW) : r.width, r.height);
      const key = `${sz.w}x${sz.h}`;
      if (key !== last) { last = key; mini.island.dock(sz.w, sz.h); }
    };
    const ro = new ResizeObserver(() => { if (!raf) raf = requestAnimationFrame(report); });
    ro.observe(el);
    report();
    return () => { ro.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [empty, open]);

  const act = (op: "action" | "open" | "dismiss", a: PresentedActivity, action?: string) => { if (op !== "dismiss") setOpen(false); mini.island.act(op, a.key, action); };

  return (
    <div class="dock" data-open={open ? "1" : undefined} data-empty={empty ? "1" : undefined}>
      <div ref={inner} class="dock-in">
        {/* Under Liquid Glass the pill is a glass capsule like the band's others (main.tsx tracks it; the card is opaque). */}
        <div class="pill-wrap" data-glass="" data-glass-id="pill" data-glass-depth="1">
          {top ? (
            <button type="button" class="pill" aria-haspopup="dialog" aria-expanded={open} aria-label={`${describe(top, now)}. ${open ? "Close" : "Open"} activity`} data-urgent={top.priority === "urgent" ? "1" : undefined} onClick={() => setOpen((o) => !o)}>
              <Face a={top} now={now} />
              {(rest.length > 0 || more > 0) && (
                <span class="d-more" aria-hidden="true">
                  {rest.map((x) => <span key={x.key} class="d-dot" title={x.title}><Icon name={iconFor(x)} size={11} /></span>)}
                  {more > 0 && <span class="d-n">+{more}</span>}
                </span>
              )}
            </button>
          ) : (
            <span class="pill idle" aria-label="Mini is idle"><Icon name="agent" size={13} /><span class="d-title">Mini</span></span>
          )}
          {p.voiceButton && p.voiceUp && <button type="button" class="vbtn" aria-label="Start voice" onClick={p.onStartVoice}><Icon name="mic" size={13} />{!top && <span>Voice</span>}</button>}
        </div>
        {open && all.length > 0 && (
          <div class="card" role="dialog" aria-label="Activity">
            {all.map((a) => {
              const pl = pill(a, now);
              const actions = a.endedAt ? [] : a.actions ?? [];
              return (
                <div class="row" key={a.key} data-stale={a.stale ? "1" : undefined} data-ended={a.endedAt ? "1" : undefined}>
                  <button type="button" class="row-main" onClick={() => act("open", a)} aria-label={describe(a, now)}>
                    <span class="d-ic" style={{ color: tintVar(pl.tint) }}><Icon name={iconFor(a)} size={14} /></span>
                    <span class="row-text"><span class="row-app">{a.appName}</span><span class="row-title">{a.title}</span>{a.subtitle && <span class="row-sub">{a.subtitle}</span>}</span>
                    <span class="row-end">{a.stale ? "Out of date" : pl.trailing || (pl.progress !== undefined ? `${Math.round(pl.progress * 100)}%` : "")}</span>
                  </button>
                  {pl.progress !== undefined && <span class="row-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pl.progress * 100)} aria-label="Progress"><i style={{ width: `${Math.round(pl.progress * 100)}%` }} /></span>}
                  {actions.map((x) => <button key={x.id} type="button" class="act" disabled={x.disabled} onClick={() => act("action", a, x.id)}>{x.label}</button>)}
                  <button type="button" class="x" aria-label={`Dismiss ${a.title}`} onClick={() => act("dismiss", a)}><Icon name="x" size={12} /></button>
                  {a.expanded?.body && <div class="row-body">{a.expanded.body}</div>}
                  {a.expanded?.rows?.map((r) => <div class="row-kv" key={r.label}><span>{r.label}</span><span>{r.value}</span></div>)}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export { DOCK };
