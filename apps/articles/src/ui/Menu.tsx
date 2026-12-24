// The "More" button of a bar: one menu, opened under it, for what most people rarely need.
import { Button, IconButton, Popover } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";

const WIDTH = 268;
export function MoreMenu({ label = "More", text, children }: { label?: string; /** Written on the button instead of the three dots, where a second menu is near. */ text?: string; children: (close: () => void) => ComponentChildren }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = () => setAt(null);
  const show = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ x: Math.max(8, r.right - WIDTH), y: r.bottom + 4 });
  };
  return (
    <>
      {text ? <Button kind="ghost" size="sm" haspopup="menu" expanded={!!at} onClick={show}>{text}</Button> : <IconButton icon="more" label={label} haspopup="menu" expanded={!!at} onClick={show} />}
      {at && <Popover x={at.x} y={at.y} width={WIDTH} label={label} onClose={close}>{children(close)}</Popover>}
    </>
  );
}
