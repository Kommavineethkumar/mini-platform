// Who voted for a card: their names with their pictures, in a small list. It opens from the count's own row in the card's menu,
// and from holding the vote button for a moment, where nobody can hover for the tooltip.
import { useEffect, useMemo, useRef } from "preact/hooks";
import { Popover } from "@mini/kit";
import { facesOf } from "./catchUp";
import { HOLD_PICK_MS } from "./holdPick";
import { stillResting } from "./holdMove";

const WIDTH = 220;

export function WhoVoted({ x, y, voters, votes, hues, onClose }: { x: number; y: number; voters: readonly string[]; /** The card's count: more than its voters where one person may give several. */ votes: number; hues: ReadonlyMap<string, number>; onClose: () => void }) {
  const title = votes === 1 ? "1 vote" : `${votes} votes`;
  return (
    <Popover x={x} y={y} width={WIDTH} role="dialog" label="Who voted" onClose={onClose}>
      <div class="who-voted">
        <strong class="who-voted-n">{title}</strong>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
        <ul role="list" aria-label="Who voted" tabIndex={0}>
          {facesOf(voters, hues, voters.length).map((f, i) => (
            <li key={`${i}-${f.name}`}><span class="who-voted-face" data-peer-hue={f.hue} aria-hidden="true">{f.initials}</span><span class="who-voted-name">{f.name}</span></li>
          ))}
        </ul>
      </div>
    </Popover>
  );
}

/**
 * Holding a button for a moment, with a finger or a mouse: `onHold` runs once with the button, and letting go is not a press of it
 * as well. A move first is a scroll. `on` false leaves the button as it is.
 */
export function useHoldPress(on: boolean, onHold: (el: HTMLElement) => void, visit: object) {
  const now = useRef({ on, onHold, visit });
  now.current = { on, onHold, visit };
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null), held = useRef(false);
  const end = () => { clearTimeout(press.current?.timer); press.current = null; };
  useEffect(() => end, []);
  return useMemo(() => (on ? {
    onPointerDown: (e: PointerEvent) => {
      if (!now.current.on || now.current.visit !== visit) return;
      end();
      held.current = false;
      if (e.button !== 0 || !(e.currentTarget instanceof HTMLElement)) return;
      const el = e.currentTarget;
      const pending: NonNullable<typeof press.current> = { x: e.clientX, y: e.clientY, timer: setTimeout(() => {
        if (press.current !== pending) return;
        end();
        if (!el.isConnected) return;
        held.current = true;
        // A retired hold still consumes its release as before, but cannot ask a new projection to show names.
        if (now.current.on && now.current.visit === visit) now.current.onHold(el);
      }, HOLD_PICK_MS) };
      press.current = pending;
    },
    onPointerMove: (e: PointerEvent) => { const p = press.current; if (p && !stillResting(e.clientX - p.x, e.clientY - p.y)) end(); },
    onPointerUp: end, onPointerCancel: end, onPointerLeave: end,
    // The system's own long-press menu stays away while the button is held.
    onContextMenu: (e: Event) => { if (press.current || held.current) e.preventDefault(); },
    onClickCapture: (e: Event) => { if (!held.current) return; held.current = false; e.preventDefault(); e.stopImmediatePropagation(); },
  } : {}), [on, visit]);
}
