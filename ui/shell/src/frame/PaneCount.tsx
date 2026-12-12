// The 1, 2, 3 pane buttons. The top band shows one of them (split, or back to one pane) beside the layout menu, and the layout menu
// (LayoutPicker.tsx) shows all three at its top. Mod+1, Mod+2 and Mod+3 do the same from anywhere.
import { useTooltip } from "@mini/kit";
import { anchorOf, slowUse } from "../state/firstHints";
import { layout, maxPanes, setMode } from "../state/store";

/** One pane-count button: the kit tooltip with the shortcut as keycaps (the OS `title` carries the same words in "native" mode).
 *  In the layout menu (`inMenu`) it is a menu radio item, so the menu's keyboard and screen-reader rules hold. */
export function PaneCountButton({ m, on, inMenu = false }: { m: 1 | 2 | 3; on: boolean; inMenu?: boolean }) {
  const label = `${m} pane${m > 1 ? "s" : ""}`;
  const disabled = m > maxPanes.value;
  const { anchor, tip } = useTooltip({ label, shortcut: `Mod+${m}`, disabled });
  const picked = layout.value.mode === m;
  const state: { role?: "menuitemradio"; "aria-checked"?: boolean; "aria-pressed"?: boolean } =
    inMenu ? { role: "menuitemradio", "aria-checked": picked } : { "aria-pressed": picked };
  return (
    <>
      <button type="button" class="ib" aria-label={label} {...state} {...anchor}
        disabled={disabled} onClick={(e) => { const was = layout.value.mode; setMode(m); if (m > 1 && m !== was) slowUse("split", anchorOf(e.currentTarget)); }} data-on={on ? "1" : undefined}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="2" y="3" width="12" height="10" rx="1.6" />{m >= 2 && <path d="M8 3v10" />}{m === 3 && <path d="M5 3v10M11 3v10" />}
        </svg>
      </button>
      {tip}
    </>
  );
}
