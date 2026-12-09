// The tide line (Tide lab, start-command.md §7 item 10; the "tide" concept in docs/design/mini-vision/command.html):
// toasts that timed out while the person was elsewhere collect in a quiet 2 px line at the window's bottom edge, with a
// count that is a button. The line rises a little as more collect (never under reduced motion: the height just
// changes). Pressing the count opens a small tray: kept notices first, then the rest newest first, the same notice
// said again shown once with how many times. Each keeps its action (Undo) while the action's own window lasts
// (state/store.ts `tideActionLeft`); once it has passed the button goes and the row says so. Triage: Keep holds a notice
// through Clear, Done takes it away (Right arrow is Done, Left arrow is Keep, on a row). Session only: the store keeps
// them in memory (state/store.ts `tide`). Approval requests never collect (they are never timed).
//
// Native pages (drawn above the shell) and the line: the 2 px line itself never holds occlusion (a hold for as long as
// anything is missed would keep the pages as pictures off macOS). The count slides along the bottom edge to the nearest
// spot no native page covers. The open tray holds occlusion whenever it, or a count with nowhere clear to go, overlaps
// a native page, and stays invisible until the pages have made way. At rest, a covered count holds only where the
// desktop lifts the shell over live pages and the reason is liftable (the seam's rules, state/seamsOcclusion.ts).
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Button, Icon } from "@mini/kit";
import { clearTide, dropTideItems, endTideActions, keepTideItems, runTideAction, tide, tideActionLeft, type TideItem } from "../state/store";
import { LIFTABLE_REASONS, desktopHeld, lifted, liftsAtRest, occlude, occluded, snapshots, unliftableHeld, whenOcclusionReady } from "../state/occlusion";
import { overlapsAny, seamHoldWanted, type Box } from "../state/seamsOcclusion";
import "./tideLine.css";

/** How high the line rises: one step per missed notice, up to this many (2 px, then 1 px more each). */
export const TIDE_LEVELS = 5;
export const tideLevel = (n: number) => Math.max(0, Math.min(n, TIDE_LEVELS));
/** The reason the line's hold gives `occlude`. */
export const TIDE_HOLD_REASON = "tide";

/** "just now", "3 min ago", "2 h ago". */
export function agoText(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ago`;
}

/** What is left of an action's window, in words: "8 s", "4 min". */
export function leftText(ms: number): string {
  const s = Math.ceil(Math.max(0, ms) / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.ceil(s / 60);
  return m < 60 ? `${m} min` : `${Math.ceil(m / 60)} h`;
}

/** Whether a missed notice's action can still run at `now` (and for how long), or why not. Null: it never had one. */
export function tideAction(t: Pick<TideItem, "action" | "onAction" | "window" | "actionEndedAt" | "missedAt">, now: number): { live: true; left: number } | { live: false; why: string } | null {
  if (!t.action) return null;
  const left = tideActionLeft(t, now);
  if (left > 0) return { live: true, left };
  const w = t.window;
  const ended = w && "until" in w ? w.until : t.actionEndedAt ?? t.missedAt;
  return { live: false, why: `${t.action} is no longer possible: its time ran out ${agoText(now - ended)}.` };
}

/** One row of the tray: a notice, or the same notice said more than once (none of them with an action still good). */
export interface TideGroup { key: number; ids: number[]; item: TideItem; times: number; kept: boolean }

/** The tray's rows: kept first, then the rest, newest first in each. Notices with the same words and icon and no
 *  live action fold into one row (newest on top). A notice whose action is still good always has its own row. */
export function tideGroups(items: readonly TideItem[], now: number): TideGroup[] {
  const out: TideGroup[] = [];
  const byKey = new Map<string, TideGroup>();
  for (const t of [...items].reverse()) {
    const kept = !!t.kept;
    const live = tideActionLeft(t, now) > 0;
    const k = live ? null : `${kept ? 1 : 0}\u0000${t.icon ?? ""}\u0000${t.text}`;
    const g = k != null ? byKey.get(k) : undefined;
    if (g) { g.ids.push(t.id); g.times++; continue; }
    const row: TideGroup = { key: t.id, ids: [t.id], item: t, times: 1, kept };
    if (k != null) byKey.set(k, row);
    out.push(row);
  }
  return [...out.filter((g) => g.kept), ...out.filter((g) => !g.kept)];
}

/** Where along the bottom edge the count can sit clear of native pages: the centre if it is free, else the free spot
 *  nearest to it, as the count's centre in CSS px. Null when every spot wide enough is covered. `pages` are the native
 *  pages' boxes; only those reaching into the band `[top, bottom)` count. */
export function clearSpot(viewW: number, w: number, top: number, bottom: number, pages: readonly Box[], margin = 8): number | null {
  const half = w / 2 + margin;
  const blocked = pages
    .filter((p) => p.w > 0 && p.h > 0 && p.y < bottom - 0.5 && p.y + p.h > top + 0.5)
    .map((p) => [p.x, p.x + p.w] as const)
    .sort((a, b) => a[0] - b[0]);
  const gaps: [number, number][] = [];
  let at = 0;
  for (const [a, b] of blocked) { if (a > at) gaps.push([at, a]); at = Math.max(at, b); }
  if (at < viewW) gaps.push([at, viewW]);
  const mid = viewW / 2;
  let best: number | null = null;
  for (const [a, b] of gaps) {
    if (b - a < 2 * half) continue;
    const c = Math.min(Math.max(mid, a + half), b - half);
    if (best == null || Math.abs(c - mid) < Math.abs(best - mid)) best = c;
  }
  return best;
}

const countLabel = (n: number) => `${n} missed ${n === 1 ? "notice" : "notices"}`;

const boxOf = (el: Element | null | undefined): Box | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};
const nativePages = (): Box[] => [...document.querySelectorAll("iframe[data-native]")].map(boxOf).filter((b): b is Box => !!b);

/** Places the count clear of native pages and says what still overlaps one. Re-measured on open and close, when the
 *  count changes, on resize, and every 1.5 s (a pane's app can change under the line). */
function usePlacement(root: { current: HTMLDivElement | null }, open: boolean, n: number) {
  const [x, setX] = useState<number | null>(null);
  const [over, setOver] = useState({ count: false, tray: false });
  useLayoutEffect(() => {
    if (!n) return;
    const check = () => {
      const el = root.current;
      if (!el) return;
      const pages = nativePages();
      const count = boxOf(el.querySelector(".tide-count"));
      let covered = false;
      if (count && count.w > 0) {
        const spot = pages.length ? clearSpot(window.innerWidth, count.w, count.y, count.y + count.h, pages) : window.innerWidth / 2;
        covered = spot == null;
        setX(spot == null || Math.abs(spot - window.innerWidth / 2) < 1 ? null : spot);
      }
      const tray = boxOf(el.querySelector(".tide-tray"));
      const trayOver = !!tray && overlapsAny([tray], pages);
      setOver((o) => (o.count === covered && o.tray === trayOver ? o : { count: covered, tray: trayOver }));
    };
    check();
    window.addEventListener("resize", check);
    const t = setInterval(check, 1500);
    return () => { window.removeEventListener("resize", check); clearInterval(t); };
  }, [open, n]);
  return { x, overPage: over.count || (open && over.tray) };
}

/** Holds occlusion while the seam's rules say so (the open tray is its "ledger"); true while it does. */
function useTideHold(open: boolean, overPage: boolean): boolean {
  const release = useRef<(() => void) | null>(null);
  const pics = snapshots.value;
  const wanted = seamHoldWanted({
    overPage, ledgerOpen: open, canLift: liftsAtRest() && LIFTABLE_REASONS.has(TIDE_HOLD_REASON), holding: release.current !== null,
    unliftableHeld: unliftableHeld.value, idle: !occluded.value && !desktopHeld.value && !pics, liftedNow: lifted.value !== null, picturesUp: !!pics?.pages.length,
  });
  useLayoutEffect(() => {
    if (wanted && !release.current) release.current = occlude("tide"); // TIDE_HOLD_REASON, spelled out for frame/popups.audit.test.ts
    else if (!wanted && release.current) { release.current(); release.current = null; }
  }, [wanted]);
  useEffect(() => () => { release.current?.(); release.current = null; }, []);
  return wanted;
}

export function TideLine() {
  const items = tide.value;
  const n = items.length;
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [ready, setReady] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLButtonElement>(null);
  const tray = useRef<HTMLElement>(null);
  const trayId = useId();
  const headId = useId();
  const { x, overPage } = usePlacement(root, open, n);
  const held = useTideHold(open, overPage);

  if (!n && open) setOpen(false);
  const toggle = () => { const t = Date.now(); endTideActions(t); setNow(t); setOpen(!open); };
  const close = (refocus: boolean) => { setOpen(false); if (refocus) count.current?.focus(); };

  // While the tray is open, the actions' windows are read again each second: an Undo shows its time left, and goes
  // (the row saying it ran out) when its window has passed.
  const anyLive = open && items.some((t) => t.onAction);
  useEffect(() => {
    if (!anyLive) return;
    const h = setInterval(() => { const t = Date.now(); endTideActions(t); setNow(t); }, 1000);
    return () => clearInterval(h);
  }, [anyLive]);

  // The open tray stays invisible until the native pages under it have made way (at once when nothing is held).
  useEffect(() => {
    if (!open || !held) { setReady(true); return; }
    let alive = true;
    setReady(false);
    void whenOcclusionReady().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [open, held]);

  // A press outside the line and its tray closes the tray (focus stays where the press put it).
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [open]);

  if (!n) return null;
  const groups = tideGroups(items, now);
  const kept = groups.some((g) => g.kept);
  /** After a row went: focus the row that took its place, else the tray. */
  const after = (index: number) => {
    requestAnimationFrame(() => {
      const rows = tray.current?.querySelectorAll<HTMLElement>(".tide-item");
      if (!rows?.length) return;
      (rows[Math.min(index, rows.length - 1)] ?? tray.current)?.focus();
    });
  };
  const run = (g: TideGroup, index: number) => {
    const t = Date.now();
    if (!runTideAction(g.item.id, t)) { setNow(t); return; }
    after(index);
  };
  const done = (g: TideGroup, index: number) => { dropTideItems(g.ids); after(index); };
  const keep = (g: TideGroup) => keepTideItems(g.ids, !g.kept);
  const style = { "--tide-lv": tideLevel(n), ...(x != null ? { "--tide-x": `${Math.round(x)}px` } : {}) } as JSX.CSSProperties;
  return (
    <div ref={root} class={`tide${open ? " open" : ""}`} style={style} data-over-pages={held ? "" : undefined}
      onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); close(true); } }}>
      <span class="tide-line" aria-hidden="true" />
      <button ref={count} type="button" class="tide-count" aria-expanded={open} aria-controls={open ? trayId : undefined}
        aria-label={countLabel(n)} title={open ? "Hide missed notices" : "Show missed notices"} onClick={toggle}>
        {n} missed
      </button>
      {open && (
        <section ref={tray} id={trayId} class="tide-tray" aria-labelledby={headId} tabIndex={-1} data-waiting={ready ? undefined : ""}>
          <div class="tide-head">
            <h2 id={headId} class="tide-title">Missed while you were away</h2>
            {kept
              ? groups.some((g) => !g.kept) && <Button size="sm" kind="ghost" onClick={() => { clearTide(false); after(0); }}>Clear the rest</Button>
              : <Button size="sm" kind="ghost" onClick={() => { clearTide(); close(false); }}>Clear all</Button>}
          </div>
          <ul class="tide-list">
            {groups.map((g, i) => <TideRow key={g.key} g={g} now={now} onRun={() => run(g, i)} onDone={() => done(g, i)} onKeep={() => keep(g)} />)}
          </ul>
          <p class="tide-hint">On a row, Right arrow is Done and Left arrow is Keep.</p>
        </section>
      )}
    </div>
  );
}

function TideRow({ g, now, onRun, onDone, onKeep }: { g: TideGroup; now: number; onRun: () => void; onDone: () => void; onKeep: () => void }) {
  const whyId = useId();
  const t = g.item;
  const a = tideAction(t, now);
  const meta = [agoText(now - t.missedAt), g.times > 1 ? `${g.times} times` : "", a?.live ? `${t.action} for ${leftText(a.left)} more` : "", g.kept ? "Kept" : ""].filter(Boolean).join(" · ");
  const label = g.times > 1 ? `${t.text} (${g.times} times)` : t.text;
  return (
    <li class={`tide-item${t.icon === "warn" ? " warn" : ""}${g.kept ? " kept" : ""}`} tabIndex={-1} aria-label={label}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (e.key === "ArrowRight") { e.preventDefault(); onDone(); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); onKeep(); }
      }}>
      <span class="tide-ic"><Icon name={t.icon ?? "check"} size={14} /></span>
      <span class="tide-body">
        <span class="tide-text">{t.text}</span>
        <span class="tide-when">{meta}</span>
        {a && !a.live && <span id={whyId} class="tide-why">{a.why}</span>}
      </span>
      {a?.live && <Button size="sm" onClick={onRun}>{t.action}</Button>}
      <button type="button" class="ib tide-keep" aria-pressed={g.kept} aria-label={g.kept ? `Stop keeping: ${t.text}` : `Keep: ${t.text}`}
        title={g.kept ? "Stop keeping" : "Keep"} onClick={onKeep}><Icon name="bookmark" size={12} /></button>
      <button type="button" class="ib tide-x" aria-label={`Done: ${label}`} title="Done" onClick={onDone}><Icon name="check" size={12} /></button>
    </li>
  );
}
