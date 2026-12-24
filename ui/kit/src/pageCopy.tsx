// Draws a still copy of a part of a web page (@mini/types/pageCopy): every element is made here from checked data, inside a shadow
// root, so Mini's styles don't reach in and nothing of the page's reaches out. It is a picture made of boxes: it takes no pointer,
// no focus and no selection, and `contain` keeps every box inside it.
import { useLayoutEffect, useRef } from "preact/hooks";
import type { CopyBox, CopyShape, PageCopy as Copy } from "@mini/types/pageCopy";
import "./pageCopy.css";

const SVG = "http://www.w3.org/2000/svg";

function shape(s: CopyShape): SVGElement {
  const el = document.createElementNS(SVG, s.t);
  for (const [k, v] of Object.entries(s.a)) el.setAttribute(k, v);
  return el;
}
function build(b: CopyBox, styles: Copy["styles"]): HTMLElement | SVGElement {
  let el: HTMLElement | SVGElement;
  if (b.svg) {
    el = document.createElementNS(SVG, "svg");
    if (b.vb) el.setAttribute("viewBox", b.vb);
    for (const s of b.svg) el.appendChild(shape(s));
  } else if (b.img) {
    const img = document.createElement("img");
    img.src = b.img; img.alt = ""; img.draggable = false;
    el = img;
  } else {
    el = document.createElement("span");
    for (const k of b.c ?? []) el.appendChild(typeof k === "string" ? document.createTextNode(k) : build(k, styles));
  }
  for (const [k, v] of Object.entries(styles[b.s] ?? {})) el.style.setProperty(k, v);
  return el;
}

/** How much a part is scaled to fit `width`: up to `most` (by default never up), and never below a third, where nothing could be read. */
export const copyScale = (w: number, width: number, most = 1): number => Math.max(1 / 3, Math.min(most, width / w));

/** A copy, no wider than `width` and no taller than `height` (what is past that is cut off). */
export function PageCopyView({ copy, width, height, most, label }: { copy: Copy; width: number; height: number; /** How far it may be scaled up. */ most?: number; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const scale = copyScale(copy.w, width, most);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    const page = document.createElement("div");
    page.setAttribute("style", `all:initial;display:block;box-sizing:border-box;width:${copy.w}px;height:${copy.h}px;transform-origin:0 0;transform:scale(${scale});position:relative;overflow:hidden`);
    const css = document.createElement("style");
    css.textContent = "*{box-sizing:border-box}";
    const body = build(copy.root, copy.styles);
    // The part stands on its own here: where it stood on the page does not matter.
    for (const [k, v] of [["position", "relative"], ["inset", "0"], ["margin", "0"], ["transform", "none"], ["width", `${copy.w}px`], ["height", `${copy.h}px`]] as const) body.style.setProperty(k, v);
    page.appendChild(body);
    root.replaceChildren(css, page);
  }, [copy, scale]);
  return <div ref={ref} class="mini-pagecopy" role="img" aria-label={label} style={{ width: `${Math.min(width, copy.w * scale)}px`, height: `${Math.min(height, copy.h * scale)}px`, background: copy.bg || undefined }} />;
}

/** The words in a copy, in order, for a screen reader. */
export function copyText(b: CopyBox, max = 300): string {
  const out: string[] = [];
  const walk = (x: CopyBox): void => { for (const k of x.c ?? []) { if (typeof k === "string") out.push(k); else walk(k); } };
  walk(b);
  return out.join(" ").replace(/\s+/g, " ").trim().slice(0, max);
}
