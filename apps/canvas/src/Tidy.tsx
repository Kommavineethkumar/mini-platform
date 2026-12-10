// The tidy tools' UI: the align and distribute buttons shown when several shapes are selected, their
// keyboard shortcuts, and the keys held during a drag that change how it snaps.

import { useEffect, useRef } from "preact/hooks";
import { ALIGN_MIN, DISTRIBUTE_MIN, type AlignEdge, type DistributeAxis } from "./align";

export type TidyAction = { align: AlignEdge } | { distribute: DistributeAxis };

interface Item { action: TidyAction; label: string; keys: string; code: string; shift: boolean; icon: string }

// Icons are drawn on the kit's 16px grid with its stroke, so they sit with the toolbar's other buttons.
const ITEMS: readonly Item[] = [
  { action: { align: "left" }, label: "Align left", keys: "Alt+A", code: "KeyA", shift: false, icon: '<path d="M2.5 2v12"/><rect x="5" y="4" width="8" height="3" rx=".6"/><rect x="5" y="9" width="5" height="3" rx=".6"/>' },
  { action: { align: "hcenter" }, label: "Align horizontal centres", keys: "Alt+H", code: "KeyH", shift: false, icon: '<path d="M8 2v12"/><rect x="3" y="4" width="10" height="3" rx=".6"/><rect x="5" y="9" width="6" height="3" rx=".6"/>' },
  { action: { align: "right" }, label: "Align right", keys: "Alt+D", code: "KeyD", shift: false, icon: '<path d="M13.5 2v12"/><rect x="3" y="4" width="8" height="3" rx=".6"/><rect x="6" y="9" width="5" height="3" rx=".6"/>' },
  { action: { align: "top" }, label: "Align top", keys: "Alt+W", code: "KeyW", shift: false, icon: '<path d="M2 2.5h12"/><rect x="4" y="5" width="3" height="8" rx=".6"/><rect x="9" y="5" width="3" height="5" rx=".6"/>' },
  { action: { align: "vcenter" }, label: "Align vertical centres", keys: "Alt+V", code: "KeyV", shift: false, icon: '<path d="M2 8h12"/><rect x="4" y="3" width="3" height="10" rx=".6"/><rect x="9" y="5" width="3" height="6" rx=".6"/>' },
  { action: { align: "bottom" }, label: "Align bottom", keys: "Alt+S", code: "KeyS", shift: false, icon: '<path d="M2 13.5h12"/><rect x="4" y="3" width="3" height="8" rx=".6"/><rect x="9" y="6" width="3" height="5" rx=".6"/>' },
  { action: { distribute: "horizontal" }, label: "Distribute horizontally", keys: "Alt+Shift+H", code: "KeyH", shift: true, icon: '<path d="M2.5 2v12M13.5 2v12"/><rect x="6.5" y="4" width="3" height="8" rx=".6"/>' },
  { action: { distribute: "vertical" }, label: "Distribute vertically", keys: "Alt+Shift+V", code: "KeyV", shift: true, icon: '<path d="M2 2.5h12M2 13.5h12"/><rect x="4" y="6.5" width="8" height="3" rx=".6"/>' },
];

const needs = (a: TidyAction) => ("align" in a ? ALIGN_MIN : DISTRIBUTE_MIN);

/** Align and distribute buttons for a selection of `count` top-level shapes; nothing with fewer than two. */
export function TidyBar({ count, onAction }: { count: number; onAction: (a: TidyAction) => void }) {
  if (count < ALIGN_MIN) return null;
  return (
    <span class="group" data-tidy>
      {ITEMS.map((it) => (
        <button key={it.label} type="button" class="ib mini-ib" aria-label={it.label} title={`${it.label} (${it.keys})`} disabled={count < needs(it.action)} onClick={() => onAction(it.action)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={{ flex: "none" }} dangerouslySetInnerHTML={{ __html: it.icon }} />
        </button>
      ))}
    </span>
  );
}

/** The tidy action a key press asks for: Alt with a letter, by physical key so macOS's Option glyphs do not matter. */
export function tidyActionFor(e: { altKey: boolean; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; code: string }): TidyAction | null {
  if (!e.altKey || e.metaKey || e.ctrlKey) return null;
  return ITEMS.find((it) => it.code === e.code && it.shift === e.shiftKey)?.action ?? null;
}

/** Runs `onAction` for the align and distribute shortcuts, when `accepts` says the key press is the canvas's. */
export function useTidyKeys(onAction: (a: TidyAction) => void, accepts: (target: HTMLElement | null) => boolean): void {
  const live = useRef({ onAction, accepts });
  live.current = { onAction, accepts };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = tidyActionFor(e);
      if (!action || !live.current.accepts(e.target as HTMLElement | null)) return;
      e.preventDefault();
      live.current.onAction(action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export interface SnapKeys { mod: boolean; off: boolean }

/** The keys held that change snapping: Cmd/Ctrl (grid only) and backtick (off). Read it at each pointer move. */
export function useSnapKeys(): { readonly current: SnapKeys } {
  const keys = useRef<SnapKeys>({ mod: false, off: false });
  useEffect(() => {
    const k = keys.current;
    const mods = (e: KeyboardEvent | PointerEvent) => { k.mod = e.metaKey || e.ctrlKey; };
    const tick = (e: KeyboardEvent) => e.key === "`" || e.code === "Backquote";
    const down = (e: KeyboardEvent) => { mods(e); if (tick(e)) k.off = true; };
    const up = (e: KeyboardEvent) => { mods(e); if (tick(e)) k.off = false; };
    const blur = () => { k.mod = false; k.off = false; };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("pointermove", mods, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("pointermove", mods, true);
      window.removeEventListener("blur", blur);
    };
  }, []);
  return keys;
}
