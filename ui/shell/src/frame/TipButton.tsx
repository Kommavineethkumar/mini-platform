// A button of the top bar with the kit's tip (kit/src/tooltip.tsx), as the icon buttons beside it have: the operating system's own
// `title` came up late, in another look, and over the menu the button had just opened. In "native" mode it keeps the `title`.
import type { ComponentChildren, JSX, Ref } from "preact";
import { useTooltip } from "@mini/kit";

type Props = Omit<JSX.HTMLAttributes<HTMLButtonElement>, "title" | "ref" | "onPointerEnter" | "onPointerLeave" | "onPointerDown"> & {
  /** What the tip says: the control's name, or more than its name. Nothing: no tip. */
  tip?: string;
  /** The key that does the same ("Mod+N"), shown after the words. */
  shortcut?: string;
  /** Something else already hangs under the button: the tip stays out of its way. */
  hush?: boolean;
  btnRef?: (el: HTMLButtonElement | null) => void;
  children?: ComponentChildren;
  [data: `data-${string}`]: unknown;
};

export function TipButton({ tip: words, shortcut, hush, btnRef, children, onFocus, onBlur, ...rest }: Props) {
  const { anchor: { ref, title, ...a }, tip } = useTooltip({ label: words ?? "", shortcut, disabled: !words || hush });
  // The name says it already, unless the tip has a key or other words.
  const described = [rest["aria-describedby"], (shortcut || words !== rest["aria-label"]) && a["aria-describedby"]].filter(Boolean).join(" ") || undefined;
  return (
    <>
      <button type="button" {...rest} {...a} title={words ? title : undefined} aria-describedby={described}
        ref={((el: HTMLButtonElement | null) => { ref(el); btnRef?.(el); }) as Ref<HTMLButtonElement>}
        onFocus={(e) => { a.onFocus(e); onFocus?.(e); }} onBlur={(e) => { a.onBlur(); onBlur?.(e); }}>{children}</button>
      {tip}
    </>
  );
}
