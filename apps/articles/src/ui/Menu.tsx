// The "More" button of a bar: one menu, opened under it, for what most people rarely need.
import { Button, IconButton, MenuItem, Popover } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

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

/** Rows that a long menu keeps behind "More…", which shows them in place; a short one has them as they are. */
export function MoreRows({ long, children }: { long: boolean; children: ComponentChildren }) {
  const [all, setAll] = useState(false);
  const revealed = useRef<HTMLDivElement>(null);
  // The keyboard goes to the first row "More…" brought in.
  useLayoutEffect(() => { if (all) revealed.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true }); }, [all]);
  if (!long) return <>{children}</>;
  return all ? <div ref={revealed} style={{ display: "contents" }}>{children}</div> : <MenuItem icon="more" onClick={() => setAll(true)}>More…</MenuItem>;
}
