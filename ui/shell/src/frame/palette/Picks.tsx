// Picking several found things in the launcher: the state and its keys (`usePicks`), the strip that shows what is held, the
// check mark on a picked row and the foot while something is held. The rules are in picks.ts.
//
// Keys: Shift with an arrow draws a range from the selected row, Mod+Shift+X takes the selected row in or out, and Mod+A picks
// everything found, but only when it has no text left to select: an empty field, or one whose words are all selected already.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, Kbd, formatShortcut, modPressed } from "@mini/kit";
import type { CrossHit } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import { keyIs } from "../picker/keys";
import type { GroupMenu } from "./groupMenu";
import { NO_PICKS, PICKS_MAX, drop, extend, foundOf, isPicked, pickAll, refreshed, spanTo, toggle, type Picks } from "./picks";
import "./picks.css";

export const PICK_KEY = "Mod+Shift+X";
/** Things named in the strip; the rest are behind its count. */
const CHIPS_MAX = 3;

/** Was the last mouse move only the list moving under a pointer at rest (the strip coming in, a scroll)? The browser sends one
 *  then too, and it must not take the selection off the row the keyboard is on. A move with no place is a script's. */
function useStillPointer(): () => boolean {
  const last = useRef<{ x: number; y: number; still: boolean }>({ x: 0, y: 0, still: false });
  useEffect(() => {
    const see = (e: MouseEvent) => { const p = last.current, x = e.screenX, y = e.screenY; last.current = { x, y, still: (x !== 0 || y !== 0) && x === p.x && y === p.y }; };
    window.addEventListener("mousemove", see, true);
    return () => window.removeEventListener("mousemove", see, true);
  }, []);
  return () => last.current.still;
}

export function usePicks({ items, at, off, until, move, say }: {
  /** The rows in the list, and the selected one. */
  items: readonly PaletteItem[]; at: number;
  off: boolean;
  /** Nothing is held past a change of this: the workspace, or the floating launcher being shown again. */
  until: string;
  move: (at: number) => void; say: (text: string) => void;
}) {
  const still = useStillPointer();
  const [state, set] = useState<Picks>(NO_PICKS);
  // What is held now, for a press that comes from a menu drawn before the last change.
  const now = useRef(state);
  const put = (next: Picks) => { now.current = next; set(next); };
  useEffect(() => { put(NO_PICKS); }, [until, off]);
  const held = off ? NO_PICKS.held : state.held;
  const rows = items.map(foundOf);
  // A held thing that is found again is held as it is now.
  useEffect(() => { put(refreshed(now.current, rows)); }, [items]);
  const take = (next: Picks, said = "", wanted = false) => {
    const full = wanted && next.held.length === PICKS_MAX && now.current.held.length === PICKS_MAX;
    put(next);
    say(full ? `At most ${PICKS_MAX} things can be picked.` : `${said}${next.held.length ? `${next.held.length} picked.` : "Nothing is picked."}`);
  };
  const letGo = (h: CrossHit) => take(drop(now.current, h.id), `Let go of ${h.title}. `);
  const flip = (h: CrossHit) => { if (isPicked(now.current, h.id)) letGo(h); else take(toggle(now.current, h), `Picked ${h.title}. `, true); };
  return {
    held, still,
    on: held.length > 0,
    has: (it: PaletteItem): boolean => isPicked(state, foundOf(it)?.id) && !off,
    canPick: (it: PaletteItem | undefined): boolean => !off && !!foundOf(it),
    clear: () => take(NO_PICKS),
    drop: letGo,
    /** A press that picks. True when it was one. */
    key: (e: KeyboardEvent, field: HTMLInputElement | null): boolean => {
      if (off) return false;
      const stop = () => { e.preventDefault(); e.stopPropagation(); return true; };
      const here = rows[at];
      if (keyIs(PICK_KEY, e)) { if (!e.repeat) { if (here) flip(here); else say("Only things you find can be picked."); } return stop(); }
      if ((keyIs("Shift+ArrowDown", e) || keyIs("Shift+ArrowUp", e)) && here) {
        const next = extend(now.current, rows, at, e.key === "ArrowDown" ? 1 : -1);
        if (next) { take(next.picks, "", next.picks.held.length === held.length); move(next.at); }
        return stop();
      }
      if (keyIs("Mod+A", e) && !e.repeat && field && field.selectionStart === 0 && field.selectionEnd === field.value.length && rows.some(Boolean)) { take(pickAll(now.current, rows), "", true); return stop(); }
      return false;
    },
    /** A press on a row that picks instead of opening it: with Mod or Shift held, and any press on a found thing while some are held. */
    click: (e: MouseEvent, it: PaletteItem, i: number): boolean => {
      const h = off ? null : foundOf(it);
      if (!h || !(held.length || modPressed(e) || e.shiftKey)) return false;
      // The pointer has moved the selection here already, so a range begins at the thing picked last.
      const last = now.current.span?.lead ?? now.current.held[now.current.held.length - 1]?.id, from = e.shiftKey && last ? rows.findIndex((r) => r?.id === last) : -1;
      if (from >= 0) take(spanTo(now.current, rows, from, i)); else flip(h);
      move(i);
      return true;
    },
  };
}
export type PicksState = ReturnType<typeof usePicks>;

/** Keeps the keyboard in the field, and a drag of Shift from selecting the rows' words. */
export const keepField = (e: MouseEvent): void => { if (e.shiftKey || modPressed(e)) e.preventDefault(); };

export const PickMark = () => <span class="pal-pick" aria-hidden="true"><Icon name="check" size={14} /></span>;

/** What is held, under the field: how many, the first few by name with a way to let each go, and Clear. */
export function PicksStrip({ picks, menu, back }: { picks: PicksState; menu: GroupMenu; back: () => void }) {
  const shown = picks.held.slice(0, CHIPS_MAX), more = picks.held.length - shown.length;
  return (
    <section class="pal-picks" aria-label="Picked things">
      <button type="button" class="pal-picks-count" aria-haspopup="dialog" onClick={menu.see}>{picks.held.length} picked</button>
      <span class="pal-picks-list">
        {shown.map((h) => (
          <span key={h.id} class="pal-seed" title={h.title}>
            <span class="pal-seed-text">{h.title}</span>
            <button type="button" class="pal-seed-x" aria-label={`Let go of ${h.title}`} onClick={() => { picks.drop(h); back(); }}><Icon name="x" size={11} /></button>
          </span>
        ))}
        {more > 0 && <button type="button" class="pal-picks-more" aria-haspopup="dialog" onClick={menu.see}>{more} more</button>}
      </span>
      <button type="button" class="pal-picks-more" onClick={() => { picks.clear(); back(); }}>Clear</button>
    </section>
  );
}

/** The foot's hints and its buttons while something is held. */
export function PicksFoot({ menu }: { menu: GroupMenu }) {
  const still = (e: MouseEvent) => e.preventDefault();
  return (
    <>
      <span class="pal-tip pal-pick-tip"><Kbd>{formatShortcut(PICK_KEY)}</Kbd> pick or let go</span>
      <span class="pal-tip-esc"><Kbd>esc</Kbd> let go of all</span>
      <button type="button" class="pal-foot-main" tabIndex={-1} onMouseDown={still} onClick={menu.main}><span class="pal-foot-word">{menu.word}</span> <Kbd>{formatShortcut("Enter")}</Kbd></button>
      <button type="button" tabIndex={-1} onMouseDown={still} onClick={menu.open}>Actions <Kbd>{formatShortcut("Mod+K")}</Kbd></button>
    </>
  );
}
