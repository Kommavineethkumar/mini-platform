// Undo together (Labs; history.ts): the Changes panel. A side panel the person can leave open while they work: Undo and
// Redo for their own steps, the shelf of removed cards anyone can put back, and a tape of what everyone did, newest at
// the top, each row in its person's colour. Pointing at a row lights its card on the board.
import { useEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Button, Icon, peerHue, Sheet } from "@mini/kit";
import { agoText, listed, sayStep, type Shelf, type Step } from "./history";
import type { Change } from "./useHistory";
import { oneLine } from "./model";
import { isAnonCard } from "./namesOff";
import "./history.css";

export const HISTORY_TITLE = "Changes";

/** The kit's word for the key that goes with Z on this computer. */
const mod = (): string => (typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘" : "Ctrl+");

/** Lights a card on the board for as long as its row is pointed at. */
function peek(id: string | null, on: boolean) {
  if (!id) return;
  const el = document.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
  el?.classList.toggle("history-peek", on);
}

export function HistoryPanel({ changes, shelf, undone, steps, canUndo, canRedo, readonly, said, laneTitle, textOf, onUndo, onRedo, onUndoStep, onPutBack, onClose }: {
  changes: readonly Change[]; shelf: readonly Shelf[]; undone: ReadonlySet<Step>; steps: readonly Step[];
  canUndo: boolean; canRedo: boolean; readonly: boolean; said: string | null;
  laneTitle: (lane: string) => string; textOf: (id: string) => string | undefined;
  onUndo: () => void; onRedo: () => void; onUndoStep: (s: Step) => void; onPutBack: (s: Shelf) => void; onClose: () => void;
}) {
  // The times say "just now" and then move on by themselves.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  // Whatever row was lit goes dark when the panel closes.
  const lit = useRef<string | null>(null);
  useEffect(() => () => peek(lit.current, false), []);
  const point = (id: string | null) => {
    if (lit.current !== id) { peek(lit.current, false); lit.current = id; peek(id, true); }
  };
  const rows = changes.map((c) => ({ c, s: sayStep(c.step, laneTitle, textOf) })).filter((r) => listed(r.s));
  const k = mod();

  return (
    <Sheet title={HISTORY_TITLE} sub="Undo takes back only what you did. Anything someone changed after you stays." modal={false} width={380} onClose={onClose}>
      <div class="history">
        {!readonly && (
          <div class="history-keys">
            <Button size="sm" icon="undo" disabled={!canUndo} onClick={onUndo}>Undo</Button>
            <Button size="sm" icon="redo" disabled={!canRedo} onClick={onRedo}>Redo</Button>
            <span class="history-hint muted"><kbd class="kbd">{k}Z</kbd> <kbd class="kbd">{k === "⌘" ? "⇧⌘Z" : "Ctrl+Y"}</kbd></span>
          </div>
        )}
        <p class="history-said" role="status" aria-live="polite">{said ?? ""}</p>

        {shelf.length > 0 && (
          <section class="history-shelf" aria-label="Removed cards">
            <h3 class="history-h">Removed cards</h3>
            <ul>
              {shelf.map((s, i) => {
                const card = s.items[0]?.value;
                const text = card?.t === "card" ? oneLine(card.text, 80) : "A card";
                return (
                  <li key={s.card} class="shelf-card" style={{ "--tilt": `${((i % 3) - 1) * 1.2}deg` } as JSX.CSSProperties}>
                    <span class="shelf-text">{text}</span>
                    <span class="shelf-meta muted">
                      {card?.t === "card" && isAnonCard(card) ? "Removed" : `${s.by.name} removed it`} {agoText(s.at, now)}
                      {card?.t === "card" ? ` · from ${laneTitle(card.lane)}` : ""}
                    </span>
                    {!readonly && <Button size="sm" onClick={() => onPutBack(s)} label={`Put back ${text}`}>Put back</Button>}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section class="history-tape" aria-label="What changed">
          <h3 class="history-h">While you were here</h3>
          {rows.length === 0 ? (
            <p class="muted history-empty">Changes to cards show here as people make them, newest first.</p>
          ) : (
            <ol>
              {rows.map(({ c, s }) => {
                const mine = c.who.me;
                const back = undone.has(c.step);
                const can = mine && !back && !readonly && steps.includes(c.step);
                return (
                  <li key={c.key} class={`tape-row${mine ? " mine" : ""}${back ? " undone" : ""}`} data-peer-hue={c.who.hue !== undefined ? peerHue(c.who.hue) : undefined}
                    onPointerEnter={() => point(s.id)} onPointerLeave={() => point(null)} onFocusIn={() => point(s.id)} onFocusOut={() => point(null)}>
                    <span class="tape-dot" aria-hidden="true">{c.who.name.slice(0, 1).toUpperCase()}</span>
                    <span class="tape-what">
                      <b>{c.who.name}</b> {s.what}{s.card && <> <q>{s.card}</q></>}
                      <span class="tape-when muted"> · {back ? "taken back" : agoText(c.at, now)}</span>
                    </span>
                    {can && (
                      <button type="button" class="tape-undo" onClick={() => onUndoStep(c.step)} aria-label={`Undo: ${s.what}${s.card ? ` ${s.card}` : ""}`} title="Undo this">
                        <Icon name="history" size={14} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>
    </Sheet>
  );
}
