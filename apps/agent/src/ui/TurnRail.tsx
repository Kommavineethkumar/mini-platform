// A rail of dashes down the left edge of a long chat, one per message you sent. Hovering or focusing one swells it and its
// neighbours (a dock magnifier), shows what that turn said, and a click jumps the thread to it. It works from the
// conversation's items, not the DOM, so turns the thread has windowed out are still on it (the jump mounts them back).
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ConvItem } from "../core/types";
import { scrollToItem } from "./scrollItem";

/** The rail keeps the latest turns only: more dashes than this stop being individually pointable. */
export const TURN_RAIL_MAX = 25;
/** The component's own floor: fewer turns than this need no map at all. */
export const TURN_RAIL_MIN = 2;
/** The chat shows the rail from this many messages up: two or three grey dashes beside a short chat read as a glitch. */
export const TURN_RAIL_SHOWS_AT = 6;
/** Dash widths in px by distance from the pointed one (the rest sit at the last). */
export const TURN_DASH_WIDTHS = [26, 20, 15, 11] as const;
/** The pane width below which the rail would sit over the thread's text: the 760px column, the rail and its gutter on both sides. */
export const TURN_RAIL_PANE_MIN = 864;
const PREVIEW_CHARS = 240;

export type RailTurn = { id: string; n: number; text: string };

/** The turns the rail draws: your messages, numbered from the start of the chat, latest `TURN_RAIL_MAX`. */
export function railTurns(items: readonly ConvItem[]): { turns: RailTurn[]; total: number } {
  const all: RailTurn[] = [];
  for (const it of items) if (it.kind === "user") all.push({ id: it.id, n: all.length + 1, text: it.text });
  return { turns: all.slice(-TURN_RAIL_MAX), total: all.length };
}

/** Is this chat long enough for the chat to draw the rail? Counts without building the turns, as it is asked on every render. */
export function longEnoughForRail(items: readonly ConvItem[]): boolean {
  let n = 0;
  for (const it of items) if (it.kind === "user" && ++n >= TURN_RAIL_SHOWS_AT) return true;
  return false;
}

export const dashWidth = (distance: number) => TURN_DASH_WIDTHS[Math.min(distance, TURN_DASH_WIDTHS.length - 1)] ?? 11;

const gist = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return "(attachment only)";
  return t.length > PREVIEW_CHARS ? `${t.slice(0, PREVIEW_CHARS - 1)}…` : t;
};

export function TurnRail({ items }: { items: readonly ConvItem[] }) {
  const { turns, total } = railTurns(items);
  const [hover, setHover] = useState<string>();
  const [at, setAt] = useState<string>();
  const [focused, setFocused] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // A button a mouse click focuses is not a keyboard visit: only focus that did not come from a pointer shows the card.
  const pointerDown = useRef<string>();
  const releasePointer = (id: string) => { if (pointerDown.current === id) pointerDown.current = undefined; };
  // Incoming messages can move a retained turn without sending another focus or hover event.
  const hovered = turns.findIndex(turn => turn.id === hover);
  const selected = turns.findIndex(turn => turn.id === at);
  const tab = selected < 0 ? turns.length - 1 : selected;
  useLayoutEffect(() => {
    if (hover !== undefined && hovered < 0) setHover(undefined);
    if (selected < 0 && focused) setFocused(false);
  }, [hover, hovered, selected, focused]);
  if (total < TURN_RAIL_MIN) return null;
  const active = hovered >= 0 ? hovered : focused && selected >= 0 ? selected : null;
  const move = (to: number) => {
    const next = Math.max(0, Math.min(turns.length - 1, to));
    // The keyboard now owns the preview, even if its chosen dash already has DOM focus.
    setHover(undefined);
    setFocused(true);
    setAt(turns[next]?.id);
    (list.current?.children[next]?.firstElementChild as HTMLElement | undefined)?.focus();
  };
  return (
    <nav class="ag-turnrail" aria-label={`Your ${total} messages in this chat`}>
      <ul ref={list} onPointerLeave={() => setHover(undefined)}>
        {turns.map((t, i) => (
          <li key={t.id} onPointerEnter={() => setHover(t.id)}>
            <button type="button" tabIndex={i === tab ? 0 : -1} aria-label={`Message ${t.n}: ${gist(t.text)}`}
              onPointerDown={() => { pointerDown.current = t.id; }}
              onPointerUp={() => releasePointer(t.id)}
              onPointerCancel={() => releasePointer(t.id)}
              onClick={(e) => { releasePointer(t.id); scrollToItem(t.id); if (e.detail > 0) setFocused(false); }}
              onFocus={() => {
                const fromPointer = pointerDown.current === t.id;
                pointerDown.current = undefined;
                if (!fromPointer) setHover(undefined);
                setAt(t.id);
                setFocused(!fromPointer);
              }}
              onBlur={() => setFocused(false)}
              onKeyDown={(e) => {
                // Leave modified keys to workspace shortcuts or the platform.
                if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
                const k = e.key;
                if (k === "ArrowUp" || k === "ArrowDown" || k === "Home" || k === "End") {
                  e.preventDefault();
                  move(k === "Home" ? 0 : k === "End" ? turns.length : i + (k === "ArrowUp" ? -1 : 1));
                }
              }}>
              <span class="ag-turnrail-dash" style={{ width: `${dashWidth(active === null ? 3 : Math.abs(i - active))}px` }} />
            </button>
            {active === i && (
              <div class="ag-turnrail-pop" aria-hidden="true">
                <div class="ag-turnrail-card">
                  <span class="ag-turnrail-n">Message {t.n} of {total}</span>
                  <span class="ag-turnrail-text">{gist(t.text)}</span>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
