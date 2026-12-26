// The Study panel's More menus: one in its foot for the whole study, one on each card. The kit's menu, opened by its button and
// placed so it stays inside the pane.
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { Icon, Popover } from "@mini/kit";

const WIDTH = 248;

export function MoreMenu({ label, up = false, children }: {
  /** What it is more of, for a screen reader: "More for this excerpt". */
  label: string;
  /** Opens above its button, at the foot of the panel. */
  up?: boolean;
  /** The rows; each closes the menu itself. */
  children(close: () => void): ComponentChildren;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = () => { setAt(null); button.current?.focus({ preventScroll: true }); };
  return (
    <>
      <button ref={button} type="button" class="tool plain" aria-label={label} title="More" aria-haspopup="menu" aria-expanded={at !== null}
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          setAt((open) => (open ? null : { x: Math.max(8, Math.min(r.right - WIDTH, innerWidth - WIDTH - 8)), y: up ? r.top - 4 : r.bottom + 4 }));
        }}><Icon name="more" size={14} /></button>
      {at && <Popover x={at.x} y={at.y} width={WIDTH} up={up} label={label} onClose={close}>{children(close)}</Popover>}
    </>
  );
}
