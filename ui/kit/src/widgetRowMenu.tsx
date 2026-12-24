// The other things to do with one row of a widget (`items[].more`): a small "More" button at the row's end and a menu behind it. The
// same menu opens by a right click or the context-menu key anywhere on the row, so "not now" is one press away and the row stays calm.
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { Icon, MenuItem, Popover } from "./components";
import { ICONS } from "./icons";
import { textScaleNow } from "./widgetFit";
import type { WgAction } from "./widgets";

/** Most entries drawn, as the contract has it (`ROW_MORE_MAX`). */
export const ROW_MORE_MAX = 4;
/** Narrower than the narrowest sidebar, so the menu stands beside its own row. */
const NARROW = 200, GAP = 4;
/** With a day beside a label, wide enough to read both at the usual text size. */
const WIDE = 256;

export interface RowMenu {
  /** For the row's element: marks it as one with a menu, and opens the menu by a right click or the context-menu key. */
  row: { "data-etc"?: ""; onContextMenu?: (e: MouseEvent) => void };
  /** The button and, while it is open, the menu. */
  menu: ComponentChildren;
}

/** `run` left out: the widget is only to look at (a preview, a shared screen), and there is no menu. */
export function useRowMenu(more: readonly WgAction[] | undefined, title: string, run: ((a: WgAction) => unknown) | undefined): RowMenu {
  const [at, setAt] = useState<{ x: number; y: number; from: HTMLElement | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const list = (more ?? []).slice(0, ROW_MORE_MAX);
  if (!run || !list.length) return { row: {}, menu: null };
  const width = list.some((a) => a.hint) ? Math.round(WIDE * Math.max(1, textScaleNow())) : NARROW;
  const under = () => {
    const el = btn.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setAt({ x: getComputedStyle(el).direction === "rtl" ? r.left : r.right - width, y: r.bottom + GAP, from: el });
  };
  const pick = async (a: WgAction) => {
    setAt(null);
    if (busy) return;
    setBusy(true);
    try { await run(a); } finally { setBusy(false); }
  };
  return {
    row: {
      "data-etc": "",
      onContextMenu: (e) => {
        e.preventDefault(); e.stopPropagation();
        if (!e.clientX && !e.clientY) { under(); return; }
        // Focus goes back to what had it on the row, else to the row's own button.
        const li = e.currentTarget as HTMLElement, now = document.activeElement;
        setAt({ x: e.clientX, y: e.clientY, from: now instanceof HTMLElement && li.contains(now) ? now : btn.current });
      },
    },
    menu: (
      <>
        <button ref={btn} type="button" class="wv-etc" aria-label={`More for ${title}`} title="More" aria-haspopup="menu" aria-expanded={!!at} aria-busy={busy || undefined}
          onClick={(e) => { e.stopPropagation(); if (at) setAt(null); else under(); }}>
          <Icon name="more" size={14} />
        </button>
        {at && (
          <Popover x={at.x} y={at.y} width={width} label={`More for ${title}`} from={at.from} onClose={() => setAt(null)}>
            {list.map((a) => <MenuItem key={`${a.id}-${a.label}`} icon={a.icon && a.icon in ICONS ? a.icon : undefined} sub={a.hint} onClick={() => void pick(a)}>{a.label}</MenuItem>)}
          </Popover>
        )}
      </>
    ),
  };
}
