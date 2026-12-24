// From a row of the recap to its card on the board: a press on the row, or the button the keyboard finds in it. The words stay
// text that can be selected and copied, so the row itself is no button, and a press that ends a selection goes nowhere.
import type { ComponentChildren, JSX } from "preact";
import { IconButton } from "@mini/kit";
import { oneLine } from "./model";

export const SHOW_ON_BOARD = "Show on the board";
const PRESSABLE = "a, button, input, select, textarea, summary";

export function RecapRow({ id, text, onGo, class: cls, style, children }: {
  id: string; text: string; /** Goes to the card; absent, the row is only read. */ onGo?: (id: string) => void;
  class: string; style?: JSX.CSSProperties; children: ComponentChildren;
}) {
  if (!onGo) return <li class={cls} style={style}>{children}</li>;
  const press = (e: MouseEvent) => {
    const row = e.currentTarget as HTMLElement, on = e.target as Element, picked = row.ownerDocument.getSelection();
    if (e.defaultPrevented || on.closest(PRESSABLE) || (picked && !picked.isCollapsed && row.contains(picked.anchorNode))) return;
    onGo(id);
  };
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the button in the row does the same from the keyboard
    <li class={`${cls} recap-go`} style={style} title={SHOW_ON_BOARD} onClick={press}>
      {children}
      <span class="recap-go-key"><IconButton icon="eye" size={14} label={`${SHOW_ON_BOARD}: ${oneLine(text, 60)}`} onClick={() => onGo(id)} /></span>
    </li>
  );
}
