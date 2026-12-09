// The tide line (Tide lab, start-command.md §7 item 10; the "tide" concept in docs/design/mini-vision/command.html):
// toasts that timed out while the person was elsewhere collect in a quiet 2 px line at the window's bottom edge, with a
// count that is a button. The line rises a little as more collect (never under reduced motion: the height just
// changes). Pressing the count opens a small tray, newest first, each with its action while it is still good (Undo only
// while its window lasts; an action that ran out is shown disabled with why), and Clear all. Session only: the store
// keeps them in memory (state/store.ts `tide`). Approval requests never collect (they are never timed).
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Button, Icon } from "@mini/kit";
import { clearTide, dropTideItem, tide, type TideItem } from "../state/store";
import { occlude } from "../state/occlusion";
import { intersects, toWindowRect } from "./rect";
import "./tideLine.css";

/** How high the line rises: one step per missed notice, up to this many (2 px, then 1 px more each). */
export const TIDE_LEVELS = 5;
export const tideLevel = (n: number) => Math.max(0, Math.min(n, TIDE_LEVELS));

/** "just now", "3 min ago", "2 h ago". */
export function agoText(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ago`;
}

/** Whether a missed notice's action can still run at `now`, and if not, why (shown beside the disabled button). */
export function tideAction(t: Pick<TideItem, "action" | "onAction" | "actionUntil">, now: number): { live: true } | { live: false; why: string } | null {
  if (!t.action) return null;
  if (!t.onAction) return { live: false, why: `${t.action} has nothing to run any more.` };
  if (t.actionUntil != null && now < t.actionUntil) return { live: true };
  return { live: false, why: `${t.action} is no longer possible: its time ran out ${agoText(now - (t.actionUntil ?? now))}.` };
}

const countLabel = (n: number) => `${n} missed ${n === 1 ? "notice" : "notices"}`;

export function TideLine() {
  const items = tide.value;
  const n = items.length;
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const root = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLButtonElement>(null);
  const tray = useRef<HTMLElement>(null);
  const trayId = useId();
  const headId = useId();

  if (!n && open) setOpen(false);
  const toggle = () => { setNow(Date.now()); setOpen(!open); };
  const close = (refocus: boolean) => { setOpen(false); if (refocus) count.current?.focus(); };

  // While the tray is open, the actions' windows are read again each second, so an Undo turns disabled when it ends.
  const anyLive = open && items.some((t) => t.actionUntil != null && t.actionUntil > now);
  useEffect(() => {
    if (!anyLive) return;
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, [anyLive]);

  // A press outside the line and its tray closes the tray (focus stays where the press put it).
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [open]);

  // The tray occludes native pages only when it actually overlaps one, like the toasts (frame/Overlays.tsx).
  useLayoutEffect(() => {
    const el = tray.current;
    if (!open || !el) return;
    const box = toWindowRect(el.getBoundingClientRect());
    const over = [...document.querySelectorAll<HTMLIFrameElement>("iframe[data-native]")].some((f) => intersects(box, toWindowRect(f.getBoundingClientRect())));
    return over ? occlude("tide") : undefined;
  }, [open]);

  if (!n) return null;
  const order = [...items].reverse(); // newest first
  const after = () => { if (tide.peek().length) tray.current?.focus(); };
  const run = (t: TideItem) => {
    const a = tideAction(t, Date.now());
    if (!a?.live) { setNow(Date.now()); return; }
    t.onAction?.();
    dropTideItem(t.id);
    after();
  };
  return (
    <div ref={root} class={`tide${open ? " open" : ""}`} style={{ "--tide-lv": tideLevel(n) } as JSX.CSSProperties}
      onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); close(true); } }}>
      <span class="tide-line" aria-hidden="true" />
      <button ref={count} type="button" class="tide-count" aria-expanded={open} aria-controls={open ? trayId : undefined}
        aria-label={countLabel(n)} title={open ? "Hide missed notices" : "Show missed notices"} onClick={toggle}>
        {n} missed
      </button>
      {open && (
        <section ref={tray} id={trayId} class="tide-tray" aria-labelledby={headId} tabIndex={-1}>
          <div class="tide-head">
            <h2 id={headId} class="tide-title">Missed while you were away</h2>
            <Button size="sm" kind="ghost" onClick={() => { clearTide(); close(false); }}>Clear all</Button>
          </div>
          <ul class="tide-list">
            {order.map((t) => <TideRow key={t.id} t={t} now={now} onRun={() => run(t)} onDrop={() => { dropTideItem(t.id); after(); }} />)}
          </ul>
        </section>
      )}
    </div>
  );
}

function TideRow({ t, now, onRun, onDrop }: { t: TideItem; now: number; onRun: () => void; onDrop: () => void }) {
  const whyId = useId();
  const a = tideAction(t, now);
  return (
    <li class={`tide-item${t.icon === "warn" ? " warn" : ""}`}>
      <span class="tide-ic"><Icon name={t.icon ?? "check"} size={14} /></span>
      <span class="tide-body">
        <span class="tide-text">{t.text}</span>
        <span class="tide-when">{agoText(now - t.missedAt)}</span>
        {a && !a.live && <span id={whyId} class="tide-why">{a.why}</span>}
      </span>
      {a && <Button size="sm" disabled={!a.live} describedBy={a.live ? undefined : whyId} onClick={onRun}>{t.action}</Button>}
      <button type="button" class="ib tide-x" aria-label={`Remove: ${t.text}`} title="Remove" onClick={onDrop}><Icon name="x" size={12} /></button>
    </li>
  );
}
