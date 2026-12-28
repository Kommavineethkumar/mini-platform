// One slide, drawn at one size (1280 by 720) whatever it is shown at: on the stage, small in the overview, and on paper. So a line
// breaks at the same word everywhere. Its words are drawn as Preview draws them (markdown.tsx), in the look of slides.css.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Markdown, MarkdownLine, type PictureDraw } from "../markdown";
import { nameOf, type Slide } from "./model";
import "./slides.css";

export const W = 1280, H = 720;
export type Theme = "light" | "dark" | "cream" | "green";
export const THEMES: { value: Theme; label: string }[] = [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "cream", label: "Cream" }, { value: "green", label: "Green" }];
export interface Drawing { pictures: PictureDraw | undefined; hasNote?: (title: string) => boolean; onLink?: (url: string) => boolean }

/** How large the words may be, from the largest: the first that leaves nothing out is taken. */
const FITS = [1.3, 1.15, 1, 0.92, 0.85, 0.78, 0.7, 0.62, 0.54, 0.46];

export function SlideView({ slide, no, of, name, theme, draw }: { slide: Slide; no: number; of: number; /** The note's title, at the foot of each slide. */ name: string; theme: Theme; draw: Drawing }) {
  const body = useRef<HTMLDivElement>(null);
  const { layout, title, parts, sub } = slide, key = parts.join("\u0001");
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const first = slide.full < 0.42 ? 0 : slide.full < 0.62 ? 1 : 2;
    const settle = () => { for (const f of FITS.slice(first)) { el.style.setProperty("--fit", String(f)); if (![el, ...el.querySelectorAll<HTMLElement>(".s-part, .md-code, .md-table, .rich-math-block")].some((x) => x.scrollHeight > x.clientHeight + 2 || x.scrollWidth > x.clientWidth + 2)) return; } };
    settle();
    let live = true;
    void document.fonts?.ready.then(() => { if (live) settle(); });
    return () => { live = false; };
  }, [key, layout, theme, slide.full, title]);
  const md = (text: string, words = false) => <Markdown text={text} readOnly pictures={draw.pictures} hasNote={draw.hasNote} onLink={draw.onLink} key={words ? "w" : text} />;
  const long = title.length > 90 ? " longest" : title.length > 44 ? " long" : "";
  const heading = title && <h2 class={`s-title${long}`} dir="auto"><MarkdownLine text={title} pictures={undefined} /></h2>;
  const inside = (): ComponentChildren => {
    if (layout === "title") return <div class="s-open">{heading || <h2 class="s-title">Untitled</h2>}{sub && <p class="s-sub" dir="auto"><MarkdownLine text={sub.replace(/\n/g, " ")} /></p>}</div>;
    if (layout === "section") return <div class="s-open">{heading}</div>;
    if (layout === "side") return <><div class="s-words">{heading}<div class="s-body" ref={body}><div class="s-part">{md(parts[1] ?? "")}</div></div></div><div class="s-picture">{md(parts[0] ?? "")}</div></>;
    if (layout === "quote") return <div class="s-body" ref={body}><div class="s-part">{heading}{md(parts[0] ?? "")}{parts[1] && <p class="s-by" dir="auto"><MarkdownLine text={parts[1]} /></p>}</div></div>;
    return <>{heading}<div class={`s-body of-${parts.length}`} ref={body}>{parts.map((p) => <div class="s-part" key={p}>{md(p)}</div>)}</div></>;
  };
  return (
    <div class="slide" data-theme={theme} data-layout={layout} style={{ width: `${W}px`, height: `${H}px` }}>
      {inside()}
      {layout !== "title" && <div class="s-foot" aria-hidden="true"><span>{name}</span><span>{no}{of > 1 ? <i> / {of}</i> : null}</span></div>}
    </div>
  );
}

/** A slide as large as the room there is. */
export function Fitted({ children, class: extra }: { children: ComponentChildren; class: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => setScale(Math.min(el.clientWidth / W, el.clientHeight / H) || 0);
    look();
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return <div ref={box} class={extra}><div class="s-fit" style={{ width: `${W}px`, height: `${H}px`, transform: `translate(-50%, -50%) scale(${scale})` }}>{children}</div></div>;
}

/** A small slide in the overview or beside the notes, as wide as its place. */
export function Thumb(p: Parameters<typeof SlideView>[0]) {
  return <span class="s-thumb" aria-hidden="true" inert title={nameOf(p.slide)}><Fitted class="s-room"><SlideView {...p} /></Fitted></span>;
}
