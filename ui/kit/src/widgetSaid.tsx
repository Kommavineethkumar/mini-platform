// A line of a widget in the words it has room for (widgetSay.ts), measured where it stands. The whole is always there: as the tooltip,
// and for a screen reader.
import type { ComponentChildren, RefObject } from "preact";
import { textWidth, useFit } from "./widgetFit";
import { sayIn } from "./widgetSay";

/** What has room in `box`, whose words are `px` tall at the usual text size; `after` stands behind them. Unmeasured: the whole. */
export function useSaid(box: RefObject<HTMLElement>, px: number): (text: string, after?: string) => string {
  const fit = useFit(box), wide = textWidth(fit);
  return (text, after = "") => (fit.width && wide ? sayIn(text, (s) => wide(s + after, px * fit.scale) <= fit.width) : text);
}

export function Said({ text, said }: { text: string; said: string }): ComponentChildren {
  if (said === text) return text;
  return <><span aria-hidden="true">{said}</span><span class="sr-only">{text}</span></>;
}
