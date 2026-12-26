// The 1, 2, 3 pane buttons. The top band shows one of them (split, or back to one pane) beside the layout menu, and the layout menu
// (LayoutPicker.tsx) shows all three at its top. Mod+1, Mod+2 and Mod+3 do the same from anywhere.
import { useTooltip } from "@mini/kit";
import { anchorOf, slowUse } from "../state/firstHints";
import { keyShown } from "../state/shortcuts";
import { layout, maxPanes, setMode } from "../state/store";

/** The top band's one icon size: every band button (the strip, Controls, Edit layout, the sidebar and agent toggles, these, the
 *  layout menu, the inbox, status items) draws its glyph at this optical size inside the 26 px `.ib`, so neighbours match. */
export const BAND_ICON = 16;

/** One pane-count button: the kit tooltip with the shortcut as keycaps (the OS `title` carries the same words in "native" mode).
 *  In the layout menu (`inMenu`) it is a menu radio item, so the menu's keyboard and screen-reader rules hold. */
export function PaneCountButton({ m, on, inMenu = false }: { m: 1 | 2 | 3; on: boolean; inMenu?: boolean }) {
  const label = `${m} pane${m > 1 ? "s" : ""}`;
  const disabled = m > maxPanes.value;
  const { anchor, tip } = useTooltip({ label, shortcut: keyShown(`layoutColumns.${m}`), disabled });
  const picked = layout.value.mode === m;
  const state: { role?: "menuitemradio"; "aria-checked"?: boolean; "aria-pressed"?: boolean } =
    inMenu ? { role: "menuitemradio", "aria-checked": picked } : { "aria-pressed": picked };
  return (
    <>
      <button type="button" class="ib" aria-label={label} {...state} {...anchor}
        disabled={disabled} onClick={(e) => { const was = layout.value.mode; setMode(m); if (m > 1 && m !== was) slowUse("split", anchorOf(e.currentTarget)); }} data-on={on ? "1" : undefined}>
        <svg width={BAND_ICON} height={BAND_ICON} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />{/* The band's button turns from "split" into "back to one pane": its line is always there, and draws itself in or out. */}
          {m < 3 && <path class="pc-line" data-drawn={m === 2 ? "1" : "0"} d="M12 4v16" />}{m === 3 && <path d="M9 4v16M15 4v16" />}
        </svg>
      </button>
      {tip}
    </>
  );
}
