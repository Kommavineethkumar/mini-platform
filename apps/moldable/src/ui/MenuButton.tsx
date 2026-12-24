import { useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, IconButton, Popover } from "@mini/kit";

interface Props {
  label: string; icon: string; /** Show only the icon (the label stays as its name). */ iconOnly?: boolean;
  /** Make the text button the screen's primary (default: a plain button). */ kind?: "primary";
  /** The menu's width; 200 fits rows of two or three words. */ width?: number;
  children(close: () => void): ComponentChildren;
}

/** A button that opens a menu of `MenuItem`s below it. */
export function MenuButton({ label, icon, iconOnly, kind, width = 200, children }: Props) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const open = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ x: r.left, y: r.bottom + 4 });
  };
  const close = () => setAt(undefined);
  return (
    <>
      {iconOnly
        ? <IconButton icon={icon} label={label} haspopup="menu" expanded={!!at} onClick={open} />
        : <Button kind={kind} icon={icon} haspopup="menu" expanded={!!at} onClick={open}>{label}</Button>}
      {at && <Popover x={at.x} y={at.y} width={width} label={label} onClose={close}>{children(close)}</Popover>}
    </>
  );
}
