// A request's four cells in its toast, under the Tide lab (command.html#tide: "A request that needs your OK is different
// ... It shows the four-cell card"). The toast draws the card's Line form (TRUST-SPEC 5.11): line 1 "What → Where", line 2
// "Cost · Undo glyph and word", the same two lines the island and the menu bar draw (`lineOf` in state/glanceModel.ts).
// With Tide on, a toast allows once in place only when it shows these lines, so a yes from a toast is always a yes to cells
// the person could read; a card with a cell that is unknown or does not fit offers Review instead. The Approve in a
// toast also keeps the card's click-through guard (TRUST-SPEC 5.10): it is disabled for CLICK_GUARD_MS after the toast
// appears, or after another request slides into its place under the pointer, as the card's own grant buttons are. Nothing
// here answers, hides or times a request.
import "./tideCells.css";
import { fits, lineOf, type GlanceLine } from "../state/glanceModel";
import { CLICK_GUARD_MS, UNDO_GLYPH, cardKey, type ApprovalCard } from "../state/trustModel";

/** The Line form a request's toast shows under Tide, or none (then the toast offers Review only). */
export function toastLine(card: ApprovalCard | undefined): GlanceLine | undefined {
  // The island and the menu bar draw "Not stated" for a Cost that does not fit, and never allow in place on it. A toast
  // that offers Approve must show the card's own Cost, so here a Cost that is known but does not fit means no line.
  if (!card || (!card.cost.unknown && !fits(card.cost))) return undefined;
  return lineOf(card);
}

/** The two lines. The glyph is never alone (its words follow it), and a screen reader hears each cell's name. */
export function TideCells({ line }: { line: GlanceLine }) {
  return (
    <span class="tide-cells" data-tide-cells="">
      <span class="tide-cells-l1" title={`${line.what} → ${line.where}`}>
        <span class="sr-only">What: </span>{line.what} <span aria-hidden="true">→</span><span class="sr-only">. Where: </span> {line.where}
      </span>
      <span class="tide-cells-l2" title={`${line.cost} · ${line.undo}`}>
        <span class="sr-only">Cost: </span>{line.cost} <span aria-hidden="true">·</span><span class="sr-only">. Undo: </span>{" "}
        {/* The sign for "nothing changes" is a dot, and one stands before it already. */}
        {line.undoState !== "readonly" && <><span class="tide-cells-glyph" data-undo={line.undoState} aria-hidden="true">{UNDO_GLYPH[line.undoState]}</span>{" "}</>}{line.undo}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------- the click-through guard for a toast's Approve
/** Request id to what its toast showed, and where, and since when. */
const shown = new Map<string, { key: string; at: number }>();

/**
 * Note the request toasts on screen now: `rows` are [request id, card, place from the front of the stack]. A request whose
 * card or place changed starts its guard again; one no longer shown is forgotten, so a snoozed or held request that comes
 * back is guarded afresh. The place may also say which buttons sit beside Approve (a Go to that came or went,
 * frame/tideAskGoTo.ts), so a change there starts the guard again too.
 */
export function noteShown(rows: readonly (readonly [string, ApprovalCard | undefined, number | string])[], now = Date.now()): void {
  const live = new Set<string>();
  for (const [id, card, place] of rows) {
    live.add(id);
    const key = `${card ? cardKey(card) : ""}\u0000${place}`;
    if (shown.get(id)?.key !== key) shown.set(id, { key, at: now });
  }
  for (const id of [...shown.keys()]) if (!live.has(id)) shown.delete(id);
}

/** Whether a toast's Approve may act: shown, unchanged and in place, for at least CLICK_GUARD_MS. */
export function guardArmed(id: string, now = Date.now()): boolean {
  const s = shown.get(id);
  return !!s && now - s.at >= CLICK_GUARD_MS;
}

/**
 * When the next guard still running ends, or 0 when every toast shown may already act. The stack draws a guarded Approve
 * disabled, so it has to draw again at this moment: nothing else would move it.
 */
export function guardEnds(now = Date.now()): number {
  let end = 0;
  for (const s of shown.values()) {
    const e = s.at + CLICK_GUARD_MS;
    if (e > now && (end === 0 || e < end)) end = e;
  }
  return end;
}

/** Forget every guard (tests, and when Tide goes off). */
export function clearShown(): void {
  shown.clear();
}
