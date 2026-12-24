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
//
// The dock's top edge (round twenty-six): the hub's "the dock's top edge counts as a seam". Given a `DockSeam`
// (state/seamDivider.ts `dockSeam`), the same mark lies along the horizontal hairline above the dock, its count at the
// left end and its ledger opening upward over the panes above. Its rows name panes by `names` (the dock is "Terminal
// (dock)"), and everything else (Go to where it came from, Undo, Take the change, Clear seams) works as on a divider.
//
// A screen reader hears each new crossing of a drawn seam once ("Link dropped from Browser into Notes."), kinds only,
// several close together spoken as one: the hub's live region.
//
// The bead (round twenty-eight): the same new crossing also sends one small dot across the seam the way it went (left to
// right, right to left, down into the dock or up out of it), so the traffic has a direction at a glance. It is drawn only
// for a crossing that just happened, never for history a mark shows again, and not at all under reduced motion; the glow
// and the ledger stay. Kinds only, like everything here.
//
// What the Agent moved (round thirty-one, state/seamsAgent.ts): an action the Agent called in the app of the pane across
// the seam is a crossing too. Its row says it in the app's own words for that action ("The Agent changed Notes: Update a
// note (you said yes to it)", "The Agent read from Notes: Search notes"), never what it put in or got back.
//
// What the Agent carried (round forty-three): in one run it read from the app of one pane and then changed the app of
// another, wherever the Agent itself sits. The seam between those two panes lists it ("The Agent read from Browser, then
// changed Notes: Read the page, then Update a note"), with its bead, glow and live region, and Go to where it came from
// focuses the pane it read from. No Undo: the change is the app's, and only the app can take it back.
//
// What a cable moved (round forty-six): the hub's "the seam is the ledger of what cables and the agent moved", with its
// "undo one item". A Patch cable's crossing (cablesStore.ts) is on the seam with the id the cable's own list gave it, never
// the words. While that list still holds it as landed, the row offers Undo, and only that press runs the cable's own Undo
// (`cable.undo` to the pane it went into, the words kept by the cable store as before). Either Undo, here or in the cable's
// list, marks the row "Taken back out"; a refusal shows the app's reason beside the row. Unplugging the cable, or Patch
// cables going off, forgets its list, and the row then offers no Undo (what crossed stays where it landed).
//
// Every seam a crossing went over (round forty-eight): a crossing between panes that are not neighbours (left and right of
// three columns, or the first column's dock and the second column) is on each divider between them. Its row names both
// ends ("Link dropped from Browser into Notes") and the line names every pane that crossed by side ("Browser and Editor →
// Notes"); Go to where it came from, Undo and Take the change work as for any row. A screen reader hears it once: the
// marks it is on say the same sentence under one key.
//
// Earlier crossings (round fifty-eight, state/seamDivider.ts `foldRows`): the ledger opens on the latest four, plus any
// earlier crossing that changed where it came from (the count's dot always leads to a row). "Show 2 earlier crossings"
// lists every crossing of that seam the session log still holds, each with Go to where it came from, Undo and Take the
// change as on any row, in a list that scrolls inside the ledger; "Show only the latest" folds it again, and so does
// closing the ledger. Rows only: nothing new is kept and nothing acts without its own press.
//
// Across an empty slot (round sixty-eight): a crossing between two panes with an empty slot between them is drawn on each
// divider between them, each naming the nearest pane on its sides, its rows naming both ends as for panes further apart.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { announce } from "../state/announce";
import { crossings as cableCrossings, undoCrossing as undoCableCrossing } from "../state/cablesStore";
import { labSeams } from "../state/labs";
import { desktopHeld, lifted, liftsAtRest, occlude, occluded, snapshots, unliftableHeld } from "../state/occlusion";
import {
  actionTitleWords, agentOtherSide, agentRowLine, carryRowLine, dockLedgerLine, dockLedgerRows, crossedFar, earlierLine, foldRows, kindsLine, ledgerLine, ledgerRows, namesLine, quietIn, rowLine, rowLineBoth, rowLineFrom, sessionLine, spanLedgerLine,
  type DividerSeam, type DockSeam, type LedgerRow, type ShownPane,
} from "../state/seamDivider";
import { clearSeams, seamLog, seamTotal } from "../state/seamsSession";
import { overlapsAny, SEAM_HOLD_REASON, seamHoldWanted, type Box } from "../state/seamsOcclusion";
import { takeChange } from "../state/seamTake";
import { undoCrossing } from "../state/seamUndo";
import { visibleInterval } from "../state/visibleInterval";
import { appById, deliverParams, focusView } from "../state/store";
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
    const stop = visibleInterval(check, 1500);
    return () => { window.removeEventListener("resize", check); stop(); };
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

/** What tells one divider's mark from another's: its two panes, and its place when it sits beside an empty slot. */
export function seamKey(d: Pick<DividerSeam, "left" | "right" | "gap" | "index">): string {
  return d.gap ? `${d.left}|${d.right}@${d.index}` : `${d.left}|${d.right}`;
}

/** Go to the pane a crossing came from; with a place its app gave, ask that app to show it (`view.params`). */
export function goToSource(row: Pick<LedgerRow, "source" | "place">): void {
  focusView(row.source);
  if (row.place) deliverParams(row.source, row.place);
  focusFrontView();
}

/** One crossing's kind in words, for Undo's label. */
const CONTENT_WORD: Record<LedgerRow["content"], string> = { text: "text", link: "link", file: "file", image: "picture", change: "change", read: "read", carry: "change" };

/** The title the app of pane `pane` gives action `action` in its manifest, fit for a row; "" when it declares none. */
export function actionTitleIn(shown: readonly ShownPane[], pane: string, action: string | undefined): string {
  if (!action) return "";
  const app = shown.find((p) => p.id === pane)?.appId;
  const def = app ? appById.value.get(app)?.manifest.actions?.find((a) => a.id === action) : undefined;
  return actionTitleWords(def?.title);
}

/** Which way the bead runs for a crossing from `side`: out of the left pane runs right, out of the dock runs up. */
export function beadDirection(side: LedgerRow["side"]): "ltr" | "rtl" | "up" | "down" {
  return side === "left" ? "ltr" : side === "right" ? "rtl" : side === "dock" ? "up" : "down";
}

/** A crossing this recent is news for the live region; an older one is history the mark only shows. */
const HEARD_WITHIN_MS = 3000;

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

/** A mark's words for a seam: who is on each side, its ledger line, its rows' pane names, and each row in words. */
interface SeamWords { between: string; line: string; nameOf: (pane: string) => string; rowOf: (r: LedgerRow) => string; heardOf: (r: LedgerRow) => string }

function wordsOf(seam: DividerSeam | DockSeam, leftName: string, rightName: string, names: Readonly<Record<string, string>>, at: string, shown: readonly ShownPane[]): SeamWords {
  const dock = "edge" in seam;
  const div = seam as DividerSeam;
  // A divider names its two neighbours as given; a pane further off (a crossing that went over it) by `names`.
  const nameOf = dock ? (pane: string) => names[pane] ?? "a pane"
    : (pane: string) => (pane === div.left ? leftName : pane === div.right ? rightName : names[pane] ?? "a pane");
  // Between the two neighbours a row names the side it came from; between panes further apart, or over an empty slot, both ends.
  const near = (r: LedgerRow) => !div.gap && ((r.source === div.left && r.target === div.right) || (r.source === div.right && r.target === div.left));
  const plainRow = dock ? (r: LedgerRow) => rowLineFrom(r, nameOf(r.source))
    : (r: LedgerRow) => (near(r) ? rowLine(r, leftName, rightName) : rowLineBoth(r, nameOf(r.source), nameOf(r.target)));
  // The Agent's own crossings say what it did in the other pane's app, by that app's title for the action.
  const agentRow = (r: LedgerRow) => {
    if (r.content === "carry") return carryRowLine(r, nameOf(r.source), nameOf(r.target), actionTitleIn(shown, r.source, r.readAction), actionTitleIn(shown, r.target, r.action));
    const other = agentOtherSide(r);
    return agentRowLine(r, nameOf(other), actionTitleIn(shown, other, r.action));
  };
  const rowOf = (r: LedgerRow) => (r.kind === "agent" ? agentRow(r) : plainRow(r));
  const heardOf = (r: LedgerRow) => (r.kind === "agent" || (!dock && !near(r)) ? `${rowOf(r)}.` : `${plainRow(r)} into ${nameOf(r.target)}.`);
  if (dock) {
    const d = seam as DockSeam;
    const dockName = nameOf(d.dock);
    const withNames = d.with.map(nameOf);
    return { between: `${dockName} and ${namesLine(withNames)}`, line: dockLedgerLine(d, dockName, withNames, at), nameOf, rowOf, heardOf };
  }
  // Something went over this divider between panes further apart: the line names every pane that crossed it, by side.
  const line = crossedFar(div) ? spanLedgerLine(div, nameOf, at) : ledgerLine(div, leftName, rightName, at);
  return { between: `${leftName} and ${rightName}`, line, nameOf, rowOf, heardOf };
}

export function SeamMark({ seam, leftName = "", rightName = "", names = {}, style, shown = [] }: {
  seam: DividerSeam | DockSeam; leftName?: string; rightName?: string;
  /** What to call each pane by layout item: at the dock's edge, every pane there (`dockNames`); on a divider, panes beyond its two neighbours (`paneNames`). */
  names?: Readonly<Record<string, string>>;
  style: Record<string, string | number>; shown?: readonly ShownPane[];
}) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const open = !dismissed && (hover || focus || pinned);
  const dock = "edge" in seam ? seam : null;
  const id = dock ? "seam-ledger-dock" : `seam-ledger-${(seam as DividerSeam).index}`;
  const kinds = kindsLine(seam);
  // Two dividers beside one empty slot name the same two panes, so each keeps its own count by its place.
  const pair = dock ? `dock|${dock.dock}` : seamKey(seam as DividerSeam);
  const was = useMemo(() => { const w = shownCount.get(pair); shownCount.set(pair, seam.count); return w; }, [pair, seam.count]);
  const fresh = was !== seam.count;
  const ref = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLButtonElement>(null);
  const words = wordsOf(seam, leftName, rightName, names, clock(seam.lastAt), shown);
  const overPage = useOverPage(ref, open, `${pair}|${words.between}|${JSON.stringify(style)}`);
  const held = useSeamHold(open, overPage);
  // Every crossing of this seam the log still holds, latest first; folded, the latest few and any that changed since.
  const all = (dock ? dockLedgerRows(seamLog.value, dock, shown, Number.MAX_SAFE_INTEGER) : ledgerRows(seamLog.value, seam as DividerSeam, shown, Number.MAX_SAFE_INTEGER)).rows;
  const folded = foldRows(all);
  const [unfolded, setUnfolded] = useState(false);
  // Each opening starts folded: the latest first.
  useEffect(() => { if (!open) setUnfolded(false); }, [open]);
  const rows = unfolded ? all : folded.rows;
  const more = folded.more;
  const changed = all.filter((r) => r.changed).length;
  // The live region: a count that grew says its newest crossing, kinds only, when that crossing just happened (a mark
  // drawn for older crossings, after a layout change, says nothing). Several close together are spoken once, the latest.
  const newest = rows[0];
  const recent = !!newest && Math.abs(Date.now() - newest.at) < HEARD_WITHIN_MS;
  const isNews = fresh && (was === undefined || seam.count > was) && recent && !!newest && !newest.undone;
  const heard = isNews && newest ? words.heardOf(newest) : "";
  const bead = isNews && newest ? beadDirection(newest.side) : null;
  useEffect(() => { if (heard) announce(heard, { key: "seams", coalesceMs: 800 }); }, [heard, seam.count]);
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
  // A cable's crossing goes back through the cable's own Undo, which says the outcome to screen readers itself.
  const [cableUndoing, setCableUndoing] = useState<ReadonlySet<string>>(new Set());
  const undoCable = async (id: string) => {
    setCableUndoing((u) => new Set(u).add(id));
    try { await undoCableCrossing(id); }
    finally { setCableUndoing((u) => { const next = new Set(u); next.delete(id); return next; }); }
  };
  const clear = () => {
    // The mark goes with the log, so the keyboard moves to this divider's grip first.
    const grip = dock ? ref.current?.parentElement?.querySelector<HTMLElement>(".grip.h") : ref.current?.parentElement?.querySelectorAll<HTMLElement>(".grip.v")[(seam as DividerSeam).index];
    grip?.focus();
    clearSeams();
    announce("The list of what moved is cleared for this window.");
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape from the count or any ledger button closes the ledger; the controls inside are buttons
    <div ref={ref} class="seam-mark" style={style} data-seam={dock ? "dock" : (seam as DividerSeam).index} data-edge={dock ? "dock" : undefined} data-over-pages={held ? "" : undefined} data-quiet={quiet ? "" : undefined}
      data-changed={changed ? "" : undefined} onKeyDown={(e) => onKey(e as KeyboardEvent)}>
      {/* Keyed on the count: a new crossing draws the line afresh, which plays its one glow. */}
      <span key={seam.count} class={`seam-line${fresh ? " fresh" : ""}`} aria-hidden="true" />
      {/* The bead: one dot across the seam the way the newest crossing went; keyed on the count so each crossing plays once. */}
      {bead && <span key={`bead:${seam.count}`} class="seam-bead" data-dir={bead} aria-hidden="true" />}
      <button ref={badgeRef} type="button" class="seam-badge" aria-label={`Between ${words.between}: ${seam.count} moved this session${changed ? `, ${changed} changed where ${changed === 1 ? "it" : "they"} came from` : ""}`}
        aria-describedby={`${id}-line`} aria-expanded={open} aria-controls={id}
        data-open={open ? "" : undefined}
        onPointerDown={(e) => e.stopPropagation()} onDblClick={(e) => e.stopPropagation()}
        onMouseEnter={enter} onMouseLeave={leave}
        onClick={() => { setDismissed(false); setPinned((p) => !p); }}>
        <Icon name="move" size={11} /><span class="n">{seam.count}</span>
      </button>
      {/* biome-ignore lint/a11y/useSemanticElements: a small panel of buttons beside the count, not a form; the approval card is a role="group" div the same way */}
      <div id={id} role="group" aria-label={`What moved between ${words.between}`} class="seam-ledger" hidden={!open}
        onMouseEnter={enter} onMouseLeave={leave} onPointerDown={(e) => e.stopPropagation()}>
        <div id={`${id}-line`} class="lg-line">{words.line}</div>
        {kinds && <div class="lg-sub">{kinds}</div>}
        {rows.length > 0 && (
          <ul id={`${id}-rows`} class="lg-rows" data-all={unfolded && more > 0 ? "" : undefined}>
            {rows.map((r, i) => {
              const line = words.rowOf(r);
              const from = words.nameOf(r.source);
              const to = words.nameOf(r.target);
              const key = r.landing ? `${r.target}|${r.landing}` : "";
              const waiting = !!key && (undoing.has(key) || taking.has(key));
              const canTake = !!r.changed && !!r.lift && !!key && !r.undone;
              const cx = r.cable ? cableCrossings.value.find((x) => x.id === r.cable) : undefined;
              const cableDone = !!r.cable && (!!r.undone || cx?.state === "undone");
              const cableUndo = !!r.cable && !cableDone && cx?.state === "landed";
              const cableWaiting = !!r.cable && cableUndoing.has(r.cable);
              const note = key ? undoNotes[key] : cableUndo ? cx?.note : undefined;
              return (
                <li key={`${r.at}:${i}`} class="lg-row" data-by={r.kind === "agent" ? "agent" : undefined}>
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
                  {cableDone && <span class="lg-done">Taken back out</span>}
                  {cableUndo && r.cable && (
                    <button type="button" class="lg-undo" data-cable="" aria-label={`Undo: take this ${CONTENT_WORD[r.content]} back out of ${to}`} aria-disabled={cableWaiting ? "true" : undefined}
                      onClick={() => { if (!cableWaiting && r.cable) void undoCable(r.cable); }}>
                      {cableWaiting ? "Undoing" : "Undo"}
                    </button>
                  )}
                  {r.changed && <span class="lg-changed">Changed where it came from</span>}
                  {canTake && (
                    <button type="button" class="lg-take" aria-label={`Take the change: replace this ${CONTENT_WORD[r.content]} in ${to} with how it reads in ${from} now`} aria-disabled={waiting ? "true" : undefined}
                      onClick={() => { if (!waiting) void take(r, from, to); }}>
                      {taking.has(key) ? "Taking the change" : "Take the change"}
                    </button>
                  )}
                  {note && !r.undone && !cableWaiting && <span class="lg-undo-note">{note}</span>}
                </li>
              );
            })}
          </ul>
        )}
        {more > 0 && (
          <button type="button" class="lg-more" aria-expanded={unfolded} aria-controls={`${id}-rows`} onClick={() => setUnfolded((u) => !u)}>
            {unfolded ? "Show only the latest" : earlierLine(more)}
          </button>
        )}
        <div class="lg-foot">
          <span class="lg-total">{sessionLine(total)}</span>
          <button type="button" class="lg-clear" onClick={clear}>Clear this list</button>
        </div>
        <div class="lg-note">Kinds only, never what crossed.</div>
      </div>
    </div>
  );
}
