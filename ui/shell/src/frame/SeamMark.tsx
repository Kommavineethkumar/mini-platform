// Living seams, the drawn seam (docs/design/mini-vision/shell.html#living-seams, mock screen 56), only with the lab on.
// On the divider between two side-by-side panes that something crossed this session: a quiet tint on the hairline, a
// brief glow when the count grows (none under reduced motion) and a small count button. Hovering or focusing the button,
// or pressing it (touch), shows the ledger: "Browser → Notes: 2 links, 1 file, last at 10:42". Kinds and counts only,
// never what crossed. The mark is the grip's sibling in the grid, not its child, and lets every press through except on
// its button, so the divider still resizes from anywhere else and its keys stay the grip's. The rules: state/seamDivider.ts.
//
// Over native pages (which the desktop draws above the shell) the mark holds occlusion so the count and the open ledger
// show above the page: always while the ledger is open, and at rest only where the desktop lifts the shell over live
// pages (state/seamsOcclusion.ts says when). While it holds, it draws above the occlusion pictures.
//
// Round fifteen, a ledger to act on: the ledger lists the latest crossings of this divider, each with "Go to where it came
// from" (focuses the pane it came from and, when that pane's app said where it was lifted, hands the app its own place back
// with `view.params`, which it already takes; only on the person's press), the session's total, and "Clear seams", which
// forgets the window's seam log. A seam with nothing new for SEAM_QUIET_MS fades toward a plain hairline until it is
// hovered, focused or crossed again. Still kinds and counts only, never what crossed.
//
// Undo one item (state/seamUndo.ts): a crossing whose receiving app said where it put it (a landing token, ids only) has
// "Undo" on its row. Only that press asks that one pane to take it back out; the app answers, and the row then says it was
// taken back out, or why not.
//
// A living source (state/seamTake.ts): when the app it came from says the passage changed there since, the row says
// "Changed where it came from", the count carries a dot and the seam does not go quiet. Where the receiving app can swap
// it (a landing), the row offers "Take the change"; only that press carries the passage as it is now from the one pane to
// the other. Without the press, nothing moves.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { announce } from "../state/announce";
import { labSeams } from "../state/labs";
import { desktopHeld, lifted, liftsAtRest, occlude, occluded, snapshots, unliftableHeld } from "../state/occlusion";
import { changedCount, kindsLine, ledgerLine, ledgerRows, quietIn, rowLine, sessionLine, type DividerSeam, type LedgerRow, type ShownPane } from "../state/seamDivider";
import { clearSeams, seamLog, seamTotal } from "../state/seamsSession";
import { overlapsAny, SEAM_HOLD_REASON, seamHoldWanted, type Box } from "../state/seamsOcclusion";
import { takeChange } from "../state/seamTake";
import { undoCrossing } from "../state/seamUndo";
import { deliverParams, focusView } from "../state/store";
import { focusFrontView } from "./focusReturn";
import "./seam.css";

/** The count each divider last showed, so a mark drawn again (after a drag, a layout switch) does not glow as if something had just crossed. */
const shownCount = new Map<string, number>();
// Turning the lab off forgets the log (seamsSession.ts), and with it what the marks showed.
labSeams.subscribe((on) => { if (!on) shownCount.clear(); });

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const boxOf = (el: Element | null): Box | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

/** Whether the mark's count, or its open ledger, sits over a native page (pages sit over `iframe[data-native]`). */
export function markOverPages(mark: Element): boolean {
  const boxes = [boxOf(mark.querySelector(".seam-badge")), boxOf(mark.querySelector(".seam-ledger:not([hidden])"))].filter((b): b is Box => !!b);
  const pages = [...mark.ownerDocument.querySelectorAll("iframe[data-native]")].map(boxOf).filter((b): b is Box => !!b);
  return overlapsAny(boxes, pages);
}

/** Re-measured when the ledger opens or closes, on resize, and every 1.5 s (a pane's app can change under a mark). */
function useOverPage(ref: RefObject<HTMLDivElement>, open: boolean, at: string): boolean {
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const check = () => { const el = ref.current; if (el) setOver(markOverPages(el)); };
    check();
    window.addEventListener("resize", check);
    const t = setInterval(check, 1500);
    return () => { window.removeEventListener("resize", check); clearInterval(t); };
  }, [open, at]);
  return over;
}

/** Holds occlusion while state/seamsOcclusion.ts says so; true while it does. */
function useSeamHold(open: boolean, overPage: boolean): boolean {
  const release = useRef<(() => void) | null>(null);
  const pics = snapshots.value;
  const wanted = seamHoldWanted({
    overPage, ledgerOpen: open, canLift: liftsAtRest(), holding: release.current !== null, unliftableHeld: unliftableHeld.value,
    idle: !occluded.value && !desktopHeld.value && !pics, liftedNow: lifted.value !== null, picturesUp: !!pics?.pages.length,
  });
  useLayoutEffect(() => {
    if (wanted && !release.current) release.current = occlude(SEAM_HOLD_REASON);
    else if (!wanted && release.current) { release.current(); release.current = null; }
  }, [wanted]);
  useEffect(() => () => { release.current?.(); release.current = null; }, []);
  return wanted;
}

/** Go to the pane a crossing came from; with a place its app gave, ask that app to show it (`view.params`). */
export function goToSource(row: Pick<LedgerRow, "source" | "place">): void {
  focusView(row.source);
  if (row.place) deliverParams(row.source, row.place);
  focusFrontView();
}

/** One crossing's kind in words, for Undo's label. */
const CONTENT_WORD: Record<LedgerRow["content"], string> = { text: "text", link: "link", file: "file", image: "picture" };

/** How long a pointer may be off both the count and the ledger before the ledger closes (the gap between them). */
const HOVER_GRACE_MS = 200;

/** True once `lastAt` is SEAM_QUIET_MS behind, re-checked when that time comes. */
function useQuiet(lastAt: number): boolean {
  const [now, setNow] = useState(() => Date.now());
  const left = quietIn(lastAt, now);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setNow(Date.now()), left + 50);
    return () => clearTimeout(t);
  }, [lastAt, left > 0]);
  useEffect(() => { setNow(Date.now()); }, [lastAt]);
  return quietIn(lastAt, now) <= 0;
}

export function SeamMark({ seam, leftName, rightName, style, shown = [] }: { seam: DividerSeam; leftName: string; rightName: string; style: Record<string, string | number>; shown?: readonly ShownPane[] }) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const open = !dismissed && (hover || focus || pinned);
  const id = `seam-ledger-${seam.index}`;
  const kinds = kindsLine(seam);
  const pair = `${seam.left}|${seam.right}`;
  const fresh = useMemo(() => { const was = shownCount.get(pair); shownCount.set(pair, seam.count); return was !== seam.count; }, [pair, seam.count]);
  const ref = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLButtonElement>(null);
  const overPage = useOverPage(ref, open, `${pair}|${leftName}|${rightName}|${JSON.stringify(style)}`);
  const held = useSeamHold(open, overPage);
  const { rows, more } = ledgerRows(seamLog.value, seam, shown);
  const changed = changedCount(seamLog.value, seam, shown);
  // A change where something came from is news: the seam stays awake until it is taken or the crossing is undone.
  const quiet = useQuiet(seam.lastAt) && !open && changed === 0;
  const total = seamTotal.value;
  // Undo one item: rows waiting for their pane's answer, and the answer that said no, by `target|landing`.
  const [undoing, setUndoing] = useState<ReadonlySet<string>>(new Set());
  const [undoNotes, setUndoNotes] = useState<Readonly<Record<string, string>>>({});
  // Take the change: rows waiting for both panes' answers, by `target|landing`.
  const [taking, setTaking] = useState<ReadonlySet<string>>(new Set());

  // Hover covers the count and the ledger: leaving one for the other within the grace keeps it open.
  const hoverOff = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enter = () => { if (hoverOff.current) { clearTimeout(hoverOff.current); hoverOff.current = null; } setHover(true); };
  const leave = () => {
    if (hoverOff.current) clearTimeout(hoverOff.current);
    hoverOff.current = setTimeout(() => { hoverOff.current = null; setHover(false); setDismissed(false); }, HOVER_GRACE_MS);
  };
  useEffect(() => () => { if (hoverOff.current) clearTimeout(hoverOff.current); }, []);

  // Focus anywhere in the mark (the count or a ledger button) keeps the ledger open; leaving the mark closes it.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onIn = () => setFocus(true);
    const onOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (next && el.contains(next)) return;
      setFocus(false); setPinned(false); setDismissed(false);
    };
    el.addEventListener("focusin", onIn);
    el.addEventListener("focusout", onOut);
    return () => { el.removeEventListener("focusin", onIn); el.removeEventListener("focusout", onOut); };
  }, []);

  const close = (toBadge: boolean) => { setPinned(false); setDismissed(true); if (toBadge) badgeRef.current?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !open) return;
    e.preventDefault(); e.stopPropagation();
    close(e.target !== badgeRef.current);
  };
  const go = (r: LedgerRow) => { close(false); setHover(false); goToSource(r); };
  const undo = async (r: LedgerRow, toName: string) => {
    if (!r.landing) return;
    const key = `${r.target}|${r.landing}`;
    setUndoing((u) => new Set(u).add(key));
    setUndoNotes((n) => { const { [key]: _, ...rest } = n; return rest; });
    const out = await undoCrossing({ target: r.target, landing: r.landing }, toName);
    setUndoing((u) => { const next = new Set(u); next.delete(key); return next; });
    if (out.ok) announce(`Taken back out of ${toName}.`);
    else { setUndoNotes((n) => ({ ...n, [key]: out.note })); announce(out.note); }
  };
  const take = async (r: LedgerRow, fromName: string, toName: string) => {
    if (!r.landing || !r.lift) return;
    const sourceApp = shown.find((p) => p.id === r.source)?.appId;
    const targetApp = shown.find((p) => p.id === r.target)?.appId;
    if (!sourceApp || !targetApp) return;
    const key = `${r.target}|${r.landing}`;
    setTaking((u) => new Set(u).add(key));
    setUndoNotes((n) => { const { [key]: _, ...rest } = n; return rest; });
    const out = await takeChange({ source: r.source, sourceApp, lift: r.lift, target: r.target, targetApp, landing: r.landing }, { from: fromName, to: toName });
    setTaking((u) => { const next = new Set(u); next.delete(key); return next; });
    if (out.ok) announce(`Took the change into ${toName}.`);
    else { setUndoNotes((n) => ({ ...n, [key]: out.note })); announce(out.note); }
  };
  const clear = () => {
    // The mark goes with the log, so the keyboard moves to this divider's grip first.
    const grip = ref.current?.parentElement?.querySelectorAll<HTMLElement>(".grip.v")[seam.index];
    grip?.focus();
    clearSeams();
    announce("Seams cleared for this window.");
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape from the count or any ledger button closes the ledger; the controls inside are buttons
    <div ref={ref} class="seam-mark" style={style} data-seam={seam.index} data-over-pages={held ? "" : undefined} data-quiet={quiet ? "" : undefined}
      data-changed={changed ? "" : undefined} onKeyDown={(e) => onKey(e as KeyboardEvent)}>
      {/* Keyed on the count: a new crossing draws the line afresh, which plays its one glow. */}
      <span key={seam.count} class={`seam-line${fresh ? " fresh" : ""}`} aria-hidden="true" />
      <button ref={badgeRef} type="button" class="seam-badge" aria-label={`Seam between ${leftName} and ${rightName}: ${seam.count} crossed this session${changed ? `, ${changed} changed where ${changed === 1 ? "it" : "they"} came from` : ""}`}
        aria-describedby={`${id}-line`} aria-expanded={open} aria-controls={id}
        data-open={open ? "" : undefined}
        onPointerDown={(e) => e.stopPropagation()} onDblClick={(e) => e.stopPropagation()}
        onMouseEnter={enter} onMouseLeave={leave}
        onClick={() => { setDismissed(false); setPinned((p) => !p); }}>
        <Icon name="move" size={11} /><span class="n">{seam.count}</span>
      </button>
      {/* biome-ignore lint/a11y/useSemanticElements: a small panel of buttons beside the count, not a form; the approval card is a role="group" div the same way */}
      <div id={id} role="group" aria-label={`Seam ledger, ${leftName} and ${rightName}`} class="seam-ledger" hidden={!open}
        onMouseEnter={enter} onMouseLeave={leave} onPointerDown={(e) => e.stopPropagation()}>
        <div id={`${id}-line`} class="lg-line">{ledgerLine(seam, leftName, rightName, clock(seam.lastAt))}</div>
        {kinds && <div class="lg-sub">{kinds}</div>}
        {rows.length > 0 && (
          <ul class="lg-rows">
            {rows.map((r, i) => {
              const line = rowLine(r, leftName, rightName);
              const from = r.side === "left" ? leftName : rightName;
              const to = r.side === "left" ? rightName : leftName;
              const key = r.landing ? `${r.target}|${r.landing}` : "";
              const waiting = !!key && (undoing.has(key) || taking.has(key));
              const canTake = !!r.changed && !!r.lift && !!key && !r.undone;
              const note = key ? undoNotes[key] : undefined;
              return (
                <li key={`${r.at}:${i}`} class="lg-row">
                  <span class="lg-what">{line}, {clock(r.at)}</span>
                  <button type="button" class="lg-go" aria-label={`Go to where it came from: ${from}${r.place ? ", the place it was taken from" : ""}`} onClick={() => go(r)}>
                    Go to where it came from
                  </button>
                  {r.landing && (r.undone
                    ? <span class="lg-done">Taken back out</span>
                    : (
                      <button type="button" class="lg-undo" aria-label={`Undo: take this ${CONTENT_WORD[r.content]} back out of ${to}`} aria-disabled={waiting ? "true" : undefined}
                        onClick={() => { if (!waiting) void undo(r, to); }}>
                        {undoing.has(key) ? "Undoing" : "Undo"}
                      </button>
                    ))}
                  {r.changed && <span class="lg-changed">Changed where it came from</span>}
                  {canTake && (
                    <button type="button" class="lg-take" aria-label={`Take the change: replace this ${CONTENT_WORD[r.content]} in ${to} with how it reads in ${from} now`} aria-disabled={waiting ? "true" : undefined}
                      onClick={() => { if (!waiting) void take(r, from, to); }}>
                      {taking.has(key) ? "Taking the change" : "Take the change"}
                    </button>
                  )}
                  {note && !r.undone && <span class="lg-undo-note">{note}</span>}
                </li>
              );
            })}
          </ul>
        )}
        {more > 0 && <div class="lg-sub lg-more">{more === 1 ? "1 earlier crossing" : `${more} earlier crossings`}</div>}
        <div class="lg-foot">
          <span class="lg-total">{sessionLine(total)}</span>
          <button type="button" class="lg-clear" onClick={clear}>Clear seams</button>
        </div>
        <div class="lg-note">Kinds only, never what crossed.</div>
      </div>
    </div>
  );
}
