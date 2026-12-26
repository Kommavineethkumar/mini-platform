// The invoice as it will be printed, on the screen: the same page in a shadow root, so it looks the same in every theme.
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { PAPER_CSS, paperHtml, SCREEN_CSS } from "./paper";
import { w } from "./shared";
import type { Sheet } from "./words";

export function PaperView({ sheet, logo }: { sheet: Sheet; logo: string | null }) {
  const box = useRef<HTMLDivElement>(null), html = useMemo(() => paperHtml(sheet, w, logo), [sheet, logo]);
  useLayoutEffect(() => {
    const el = box.current;
    if (el) (el.shadowRoot ?? el.attachShadow({ mode: "open" })).innerHTML = `<style>${PAPER_CSS}${SCREEN_CSS}</style>${html}`;
  }, [html]);
  return <section class="paper-edge" aria-label={`${sheet.title} ${sheet.number} as it is printed`}><div ref={box} /></section>;
}
