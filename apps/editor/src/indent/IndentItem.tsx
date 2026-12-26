// "Spaces: 4" or "Tabs" in the status bar. The menu behind it loads with the first press.
import { useRef, useState } from "preact/hooks";
import { lazyModule } from "../lazy";
import { indentLabel } from "./detect";
import type { IndentMenuProps } from "./IndentMenu";
import type { IndentNow } from "./keep";

const LazyIndentMenu = lazyModule(() => import("./IndentMenu").then((m) => m.IndentMenu));
const BY: Record<IndentNow["by"], string> = {
  you: "You chose this for this file.", project: "This project's settings say so.", file: "Read from this file.", language: "Usual for this kind of file.",
};

export function IndentItem({ now, ...rest }: { now: IndentNow | null } & Omit<IndentMenuProps, "x" | "y" | "now" | "onClose">) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  if (!now) return null;
  return <>
    <button ref={button} type="button" class="sb pick indent" aria-haspopup="menu" aria-expanded={!!at} title={`How lines are indented. ${BY[now.by]}`}
      onClick={() => { const r = button.current?.getBoundingClientRect(); if (r) setAt(at ? null : { x: r.left, y: r.top }); }}>{indentLabel(now.indent)}</button>
    {at && <LazyIndentMenu {...rest} now={now} x={at.x} y={at.y} onClose={() => { setAt(null); button.current?.focus(); }} />}
  </>;
}
