// The docked island: a pill in the middle of the top bar showing the most important activity, small icons for the next few, and a card
// that opens on click with every entry, its actions, and its detail. While the shell says so (`hold`), a press and hold on the
// pill opens the shell's island control centre instead (model/hold.ts; `island.hold`, a gesture only). The shell has put the list in order; this draws it and reports
// what the person did. The size it needs goes to the shell (`island.dock`), which puts this frame's box over the bar's middle slot.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon, SETTLE_SM, personActed, settle, useListMotion } from "@mini/kit";
import { ISLAND_ADD, ISLAND_PLACE, ISLAND_TIMER, type PresentedActivity } from "@mini/sdk/island";
import { DOCK, cardRows, describe, dockSize, iconFor, needsTick, percentOnly, pill, rowEnd, split } from "../model/present";
import { PillHold, pillPress } from "../model/hold";

export interface DockProps {
  items: PresentedActivity[];
  max: number;
  voiceUp: boolean;
  voiceButton: boolean;
  onStartVoice(): void;
  /** Keep this entry's app off the island from now on (urgent entries still show). */
  onKeepOff?(a: PresentedActivity): void;
  /** Lets the shell (Esc, a click outside) close the card. */
  collapse: { current: (() => void) | null };
  /** The shell says a press and hold on the pill opens its island control centre (`island.state` `hold`, the lab `labs.islandcc`). */
  hold?: boolean;
  /** The shell can start a timer (`island.state` `timers`): with nothing running, a press on the pill offers one. */
  timers?: boolean;
  /** Something can be added to an app made in Builder from here (`island.state` `add`). */
  add?: boolean;
  /** The shell has a page with everything in progress (`island.state` `place`): the card leads to it. */
  place?: boolean;
}

/** The pill's visible-in-the-tooltip and spoken hint while a hold opens the shell's controls (the shell's own island says the same). */
export const HOLD_HINT = "Hold for controls";

const tintVar = (t: string) => (t === "ok" ? "var(--ok-ink)" : t === "warn" ? "var(--warn-ink)" : t === "danger" ? "var(--danger-ink)" : t === "agent" ? "var(--agent-ink)" : "var(--accent-text)");

function Face({ a, now }: { a: PresentedActivity; now: number }) {
  const p = pill(a, now);
  const icon = iconFor(a);
  const dot = a.kind === "recording" || a.kind === "call";
  return (
    <>
      {dot && p.live ? <span class="d-rec" aria-hidden="true" /> : <span class="d-ic" style={{ color: tintVar(p.tint) }}><Icon name={p.ended ? (a.icon ?? "check") : icon} size={14} /></span>}
      <span class="d-title" data-stale={p.stale ? "1" : undefined}>{p.title}</span>
      {p.trailing && <span class="d-num" style={{ color: tintVar(p.tint) }}>{p.trailing}</span>}
      {p.progress !== undefined && !percentOnly(p) && <span class="d-line" aria-hidden="true"><i style={{ width: `${Math.round(p.progress * 100)}%` }} /></span>}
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
  // With nothing running the card offers a timer, where the shell can start one, and to add to an app; an entry that comes or goes closes it.
  const offers = !all.length && (p.timers === true || p.add === true), offer = [...(p.timers ? ["Start a timer"] : []), ...(p.add ? ["Add to an app"] : [])];
  useEffect(() => { setOpen(false); }, [all.length === 0, p.timers]);
  const openAdd = () => { setOpen(false); mini.island.act("open", ISLAND_ADD); };
  // The card opens calm each time: its first rows, and detail only on the first. "Show n more" and a row's details stay
  // open until the card closes.
  const [showAll, setShowAll] = useState(false);
  const [openDetail, setOpenDetail] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { if (!open) { setShowAll(false); setOpenDetail((s) => (s.size ? new Set() : s)); } }, [open]);
  const toggleDetail = (key: string) => setOpenDetail((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });
  // The card is a dialog: Escape closes it (a click outside is the shell's `island.collapse`). A layout effect, so the key is
  // handled from the moment the card is on screen (a passive effect runs a frame later: a quick Escape would be lost).
  useLayoutEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // The keyboard goes back to what opened the card, not away with it.
      if (cardBox.current?.contains(document.activeElement)) face.current?.focus();
      setOpen(false);
    };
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

  // A timer's own buttons (five more minutes, a lap, pause) are pressed again and again: the card stays, and shows what they did.
  const act = (op: "action" | "open" | "dismiss", a: PresentedActivity, action?: string) => { if (op === "open" || (op === "action" && a.kind !== "timer")) setOpen(false); mini.island.act(op, a.key, action); };

  // Press and hold (only while the shell says it opens its controls): the shell is told how the press goes, a gesture only, and
  // the click that ends a held (or dragged) press does not also open the card. Losing focus (the controls take it) lets go.
  const holdOn = p.hold === true;
  const press = useRef<ReturnType<typeof pillPress> | null>(null);
  const holder = useRef<PillHold | null>(null);
  holder.current ??= new PillHold((phase) => mini.island.hold(phase));
  const count = useRef(0);
  count.current = all.length || (offers ? 1 : 0);
  // With nothing running and no timer to offer there is no card: the pill's only press is the hold.
  press.current ??= pillPress(holder.current, () => setOpen((o) => (count.current ? !o : false)));
  const pp = press.current;
  useEffect(() => {
    const hold = holder.current;
    if (!holdOn || !hold) { hold?.cancel(); return; }
    window.addEventListener("blur", pp.lost);
    return () => { window.removeEventListener("blur", pp.lost); hold.cancel(); };
  }, [holdOn]);
  const holdProps = holdOn ? {
    onPointerDown: pp.onPointerDown, onPointerMove: pp.onPointerMove, onPointerUp: pp.onPointerUp, onPointerCancel: pp.onPointerCancel,
    onPointerLeave: pp.onPointerLeave, onContextMenu: pp.onContextMenu, onKeyDown: pp.onKeyDown, onKeyUp: pp.onKeyUp,
  } : {};
  const onPill = () => { if (holdOn) pp.onClick(); else setOpen((o) => !o); };
  const card = cardRows(all, showAll);
  // A dismissed entry fades and the others close up; a row's details and "Show more" push the rows under them. An entry that
  // comes, goes or changes places by itself moves nothing.
  const cardBox = useRef<HTMLDivElement>(null);
  const cardKeys = [...card.rows.map((a) => a.key), ...(card.hidden > 0 ? ["rest"] : [])];
  const cardLayout = [...openDetail].join("\u0001");
  useListMotion(cardBox, cardKeys, { layout: cardLayout });
  // The entry the pill shows was dismissed or ended by a press: the next one settles in its place.
  const face = useRef<HTMLElement | null>(null);
  const faceKey = useRef(top?.key);
  useLayoutEffect(() => {
    if (faceKey.current === top?.key) return;
    faceKey.current = top?.key;
    if (face.current && personActed()) settle(face.current, SETTLE_SM);
  }, [top?.key]);
  // Dismiss and "Keep off the island" go with their row: the keyboard goes on to the row that took its place, else to the pill.
  const goneFrom = useRef<number | null>(null);
  const goes = (i: number) => { goneFrom.current = cardBox.current?.contains(document.activeElement) ? i : null; };
  useLayoutEffect(() => {
    const at = goneFrom.current;
    if (at === null) return;
    goneFrom.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const left = open ? cardBox.current?.querySelectorAll<HTMLElement>(".row:not([data-exit]) button.x") : null;
    (left?.[Math.min(at, left.length - 1)] ?? face.current)?.focus();
  }, [cardKeys.join("\u0001")]);
  const revealFocus = useRef<{ from: HTMLButtonElement; key: string; shown: number } | null>(null);
  const revealed = useRef<HTMLButtonElement>(null);
  const reveal = (event: MouseEvent) => {
    const from = event.currentTarget;
    const target = all[card.rows.length];
    revealFocus.current = target && event.detail === 0 && from instanceof HTMLButtonElement && from.isConnected &&
      from.ownerDocument.hasFocus() && from.ownerDocument.activeElement === from
      ? { from, key: target.key, shown: card.rows.length } : null;
    setShowAll(true);
  };
  useLayoutEffect(() => {
    const request = revealFocus.current;
    revealFocus.current = null;
    const button = revealed.current;
    if (!open || !showAll || !request || request.from.isConnected || !button?.isConnected) return;
    const doc = request.from.ownerDocument;
    // The disclosure is gone; continue with the exact row it exposed, not a newly reordered earlier row.
    if (button.ownerDocument === doc && doc.hasFocus() && (doc.activeElement === doc.body || doc.activeElement === request.from)) {
      button.focus({ preventScroll: true });
    }
  }, [open, showAll]);

  return (
    <div class="dock" data-open={open ? "1" : undefined} data-empty={empty ? "1" : undefined}>
      <div ref={inner} class="dock-in">
        {/* Under Liquid Glass the pill is a glass capsule like the band's others (main.tsx tracks it; the card is opaque). */}
        <div class="pill-wrap" data-glass="" data-glass-id="pill" data-glass-depth="1" data-mini-region="pill" data-mini-region-label="Activity pill">
          {top ? (
            <button type="button" ref={(el) => { face.current = el; }} class="pill" aria-haspopup="dialog" aria-expanded={open} aria-label={`${describe(top, now)}. ${open ? "Close" : "Open"} activity${holdOn ? `. ${HOLD_HINT}` : ""}`}
              title={holdOn ? `Click for every entry. ${HOLD_HINT}.` : undefined} data-urgent={top.priority === "urgent" ? "1" : undefined} data-hold={holdOn ? "1" : undefined}
              {...holdProps} onClick={onPill}>
              <Face a={top} now={now} />
              {(rest.length > 0 || more > 0) && (
                <span class="d-more" aria-hidden="true">
                  {rest.map((x) => <span key={x.key} class="d-dot" title={x.title}><Icon name={iconFor(x)} size={12} /></span>)}
                  {more > 0 && <span class="d-n">+{more}</span>}
                </span>
              )}
            </button>
          ) : (
            holdOn || offers
              // Idle, the pill is still the island: with the shell's controls on it is a button whose only press is the hold.
              ? <button type="button" ref={(el) => { face.current = el; }} class="pill idle" aria-haspopup={offers ? "dialog" : undefined} aria-expanded={offers ? open : undefined}
                  aria-label={["Mini is idle", ...(offers ? offer : []), ...(holdOn ? [HOLD_HINT] : [])].join(". ")} title={[...(offers ? [`Click to ${offer.map((o) => o.toLowerCase()).join(" or ")}`] : []), ...(holdOn ? [HOLD_HINT] : [])].join(". ")}
                  data-hold={holdOn ? "1" : undefined} {...holdProps} onClick={offers || holdOn ? onPill : undefined}><Icon name="agent" size={14} /><span class="d-title">Mini</span></button>
              : <span ref={(el) => { face.current = el; }} class="pill idle" aria-label="Mini is idle"><Icon name="agent" size={14} /><span class="d-title">Mini</span></span>
          )}
          {p.voiceButton && p.voiceUp && <button type="button" class="vbtn" aria-label="Start voice" title={top ? "Start voice" : undefined} data-mini-region="voice-button" data-mini-region-label="Voice button" onClick={p.onStartVoice}><Icon name="mic" size={14} />{!top && <span>Voice</span>}</button>}
        </div>
        {open && offers && (
          <div class="card start" role="dialog" aria-label={offer[0]}>
            {p.timers && <span class="start-t">Start a timer</span>}
            {p.timers && ISLAND_TIMER.minutes.map((m) => <button key={m} type="button" class="act" onClick={() => { setOpen(false); mini.island.act("action", ISLAND_TIMER.key, String(m)); }}>{m} min</button>)}
            {p.timers && <button type="button" class="act" onClick={() => { setOpen(false); mini.island.act("action", ISLAND_TIMER.key, ISLAND_TIMER.stopwatch); }}>Stopwatch</button>}
            {p.timers && <button type="button" class="act quiet" aria-label="Reminders" title="Reminders" onClick={() => { setOpen(false); mini.island.act("open", ISLAND_TIMER.key); }}><Icon name="bell" size={14} /></button>}
            {p.add && <button type="button" class="row-rest" onClick={openAdd}>Add to an app</button>}
          </div>
        )}
        {open && all.length > 0 && (
          <div ref={cardBox} class="card" role="dialog" aria-label="Activity">
            {card.rows.map((a, i) => {
              const pl = pill(a, now);
              const actions = a.endedAt ? [] : a.actions ?? [];
              // At rest a row shows itself and its first two actions (all of a timer's); the rest (more actions, Dismiss, the details toggle) appear on
              // hover or keyboard focus (styles.css). Detail is open on the first row; the others open theirs in place.
              const hasDetail = !!(a.expanded?.body || a.expanded?.rows?.length);
              const detail = i === 0 || openDetail.has(a.key);
              return (
                <div class="row" key={a.key} data-flip-key={a.key} data-stale={a.stale ? "1" : undefined} data-ended={a.endedAt ? "1" : undefined}>
                  <button type="button" class="row-main" ref={a.key === revealFocus.current?.key && i >= revealFocus.current.shown ? revealed : undefined} onClick={() => act("open", a)} aria-label={describe(a, now)} title={a.subtitle ? `${a.title}\n${a.subtitle}` : a.title}>
                    <span class="d-ic" style={{ color: tintVar(pl.tint) }}><Icon name={iconFor(a)} size={14} /></span>
                    <span class="row-text"><span class="row-app">{a.appName}</span><span class="row-title">{a.title}</span>{a.subtitle && <span class="row-sub">{a.subtitle}</span>}</span>
                    <span class="row-end">{rowEnd(pl)}</span>
                  </button>
                  {pl.progress !== undefined && <span class="row-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pl.progress * 100)} aria-label="Progress"><i style={{ width: `${Math.round(pl.progress * 100)}%` }} /></span>}
                  {actions.map((x, j) => <button key={x.id} type="button" class={j < 2 || a.kind === "timer" ? "act" : "act act-more"} disabled={x.disabled} onClick={() => act("action", a, x.id)}>{x.label}</button>)}
                  {hasDetail && i > 0 && (
                    <button type="button" class="row-more" aria-expanded={detail} aria-label={`${detail ? "Hide" : "Show"} details for ${a.title}`} title={detail ? "Hide details" : "Show details"} onClick={() => toggleDetail(a.key)}><Icon name="down" size={12} /></button>
                  )}
                  {p.onKeepOff && a.priority !== "urgent" && <button type="button" class="row-more" aria-label={`Keep ${a.appName} off the island`} title={`Keep ${a.appName} off the island`} onClick={() => { goes(i); p.onKeepOff?.(a); }}><Icon name="eyeoff" size={12} /></button>}
                  <button type="button" class="x" data-quiet={actions.length > 0 ? "1" : undefined} aria-label={`Dismiss ${a.title}`} title="Dismiss" onClick={() => { goes(i); act("dismiss", a); }}><Icon name="x" size={12} /></button>
                  {detail && a.expanded?.body && <div class="row-body">{a.expanded.body}</div>}
                  {detail && a.expanded?.rows?.map((r) => <div class="row-kv" key={r.label}><span>{r.label}</span><span>{r.value}</span></div>)}
                </div>
              );
            })}
            {card.hidden > 0 && <button type="button" class="row-rest" data-flip-key="rest" onClick={reveal}>Show {card.hidden} more</button>}
            {p.place && <button type="button" class="row-rest" onClick={() => { setOpen(false); mini.island.act("open", ISLAND_PLACE); }}>See everything in progress</button>}
            {p.add && <button type="button" class="row-rest" onClick={openAdd}>Add to an app</button>}
          </div>
        )}
      </div>
    </div>
  );
}

export { DOCK };
