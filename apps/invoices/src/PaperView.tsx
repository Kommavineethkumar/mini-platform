// The invoice as it will be printed, on the screen: the same page in a shadow root, so it looks the same in every theme.
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { PAPER_CSS, paperHtml, SCREEN_CSS } from "./paper";
import { w } from "./shared";
import type { Sheet } from "./words";

export function PaperView({ sheet, logo }: { sheet: Sheet; logo: string | null }) {
  const html = useMemo(() => paperHtml(sheet, w, logo), [sheet, logo]);
  return <Paper html={html} label={`${sheet.title} ${sheet.number} as it is printed`} />;
}

/** Any paper of the app. */
export function Paper({ html, label }: { html: string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el) (el.shadowRoot ?? el.attachShadow({ mode: "open" })).innerHTML = `<style>${PAPER_CSS}${SCREEN_CSS}</style>${html}`;
  }, [html]);
  return <section class="paper-edge" aria-label={label}><div ref={box} /></section>;
}
