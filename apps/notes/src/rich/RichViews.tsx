// Boxes, formulas and diagrams in the preview. A box can be opened and closed by whoever reads; its kind and how it starts are
// changed from its menu by whoever may write, and that is one line of the note (box.ts). What can't be drawn shows what was
// written, with why.
import { h, type ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { BOX_KINDS, OFFERED, boxName, boxTitle, withHead, type BoxHead, type Fold } from "./box";
import { drawDiagram } from "./diagram";
import { CannotDraw, type El } from "./el";
import { mathOf } from "./mathml";
import "./rich.css";

/** Write line `line` of the note anew: `was` is what it says where the preview was drawn. */
export type ChangeLine = (line: number, was: string, now: string, said: string) => void;

const nodes = (n: El | string): ComponentChildren => (typeof n === "string" ? n : h(n.t, n.a ?? {}, ...(n.c ?? []).map(nodes)));

/** `draw`, or why it can't: only what Notes itself says it can't draw is caught. */
function drawn<T>(draw: () => T): { ok: T } | { why: string } {
  try { return { ok: draw() }; } catch (e) { if (e instanceof CannotDraw) return { why: e.message }; throw e; }
}

function Written({ text, why, what, line }: { text: string; why: string; what: string; line: number | undefined }) {
  return (
    <figure class="rich-written" data-block-line={line}>
      <pre class="md-code" tabIndex={0} aria-label={`What is written for this ${what}`}><code>{text}</code></pre>
      <figcaption>This {what} can’t be drawn. {why}</figcaption>
    </figure>
  );
}

/** A formula among words. */
export function MathInLine({ tex, written }: { tex: string; written: string }) {
  const got = drawn(() => mathOf(tex, false));
  return "ok" in got ? <span class="rich-math" data-tex={tex}>{nodes(got.ok)}</span> : <code class="rich-odd" title={`This formula can’t be drawn. ${got.why}`}>{written}<span class="sr-only"> This formula can’t be drawn. {got.why}</span></code>;
}
/** A formula on lines of its own. */
export function MathBlock({ tex, line }: { tex: string; line: number | undefined }) {
  const got = drawn(() => mathOf(tex, true));
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a long one scrolls, so the keyboard has to reach it
  return "ok" in got ? <div class="rich-math-block" data-tex={tex} data-block-line={line} role="group" aria-label="Formula" tabIndex={0}>{nodes(got.ok)}</div> : <Written text={tex} why={got.why} what="formula" line={line} />;
}

export function DiagramView({ source, line }: { source: string; line: number | undefined }) {
  const [text, setText] = useState(false), got = drawn(() => drawDiagram(source));
  if (!("ok" in got)) return <Written text={source} why={got.why} what="diagram" line={line} />;
  return (
    <figure class="rich-diagram" data-block-line={line} data-mermaid={source}>
      <span class="rich-tool"><IconButton size={14} icon={text ? "image" : "code"} label={text ? "Show the diagram" : "Show its text"} onClick={() => setText(!text)} /></span>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a wide one scrolls, so the keyboard has to reach it */}
      <div class="rich-scroll" tabIndex={0} role="group" aria-label={got.ok.kind}>{text ? <pre class="md-code"><code>{source}</code></pre> : nodes(got.ok.svg)}</div>
      {got.ok.left && !text && <figcaption>{got.ok.left}</figcaption>}
    </figure>
  );
}

export function KindMark({ look, size = 16 }: { look: string; size?: number }) {
  const kind = BOX_KINDS.find((k) => k.id === look);
  return kind ? <svg class="rich-mark" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{kind.draw.map((d) => <path key={d} d={d} />)}</svg> : null;
}

export interface BoxViewProps {
  head: BoxHead;
  title: ComponentChildren;
  children: ComponentChildren;
  /** Something is under the title. */
  filled: boolean;
  /** Its first line in the note, and that line as written. */
  line: number | undefined;
  written: string;
  /** Absent where the note can't be changed. */
  onChange?: ChangeLine;
}

export function BoxView({ head, title, children, filled, line, written, onChange }: BoxViewProps) {
  const folds = head.fold !== "", [open, setOpen] = useState(head.fold !== "-"), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const id = useId(), body = useRef<HTMLDivElement>(null), more = useRef<HTMLSpanElement>(null), plain = head.look === "details", name = boxName(head);
  // Written another way since: it stands as that says.
  useEffect(() => { setOpen(head.fold !== "-"); }, [head.fold]);
  // Words looked for on the page are found in a closed part too, which opens then.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    if (open) el.removeAttribute("hidden"); else el.setAttribute("hidden", "until-found");
    const found = () => setOpen(true);
    el.addEventListener("beforematch", found);
    el.addEventListener("rich-open", found);
    return () => { el.removeEventListener("beforematch", found); el.removeEventListener("rich-open", found); };
  }, [open, filled]);
  const change = (to: { word?: string; fold?: Fold }, said: string) => {
    setMenu(null);
    more.current?.querySelector("button")?.focus({ preventScroll: true });
    const now = line === undefined ? null : withHead(written, to);
    if (now && now !== written && line !== undefined) onChange?.(line, written, now, said);
  };
  const says = <><KindMark look={head.look} />{head.title && !plain && <span class="sr-only">{name}: </span>}<span class="rich-title" dir="auto">{title ?? boxTitle(head)}</span></>;
  return (
    <section class={`rich-box ${head.look}${folds ? " folds" : ""}${open ? "" : " closed"}`} data-box={head.word} data-block-line={line} aria-label={plain ? undefined : name}>
      <div class="rich-head">
        {folds
          ? <button type="button" class="rich-fold" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}><svg class="rich-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>{says}</button>
          : <div class="rich-says">{says}</div>}
        {onChange && line !== undefined && <span ref={more} class="rich-tool"><IconButton size={14} icon="more" label={plain ? "Change this part" : "Change this box"} haspopup="menu" expanded={!!menu} onClick={(e: MouseEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: b.right - 220, y: b.bottom + 4 }); }} /></span>}
      </div>
      <div ref={body} id={id} class="rich-body">{filled ? children : folds && <p class="md-faint">Nothing in here yet.</p>}</div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} label={plain ? "This part" : "This box"} onClose={() => { setMenu(null); more.current?.querySelector("button")?.focus({ preventScroll: true }); }}>
          {!plain && OFFERED.map((k) => (
            <MenuItem key={k.id} check={k.id === head.look} onClick={() => change({ word: k.id }, `The box is now ${k.label}`)}><span class={`rich-kind ${k.id}`}><KindMark look={k.id} size={14} />{k.label}</span></MenuItem>
          ))}
          {!plain && <MenuSep />}
          {!plain && <MenuItem check={!folds} onClick={() => change({ fold: "" }, "The box is always open")}>Always open</MenuItem>}
          <MenuItem check={head.fold === "+"} onClick={() => change({ fold: "+" }, "It starts open")}>Starts open</MenuItem>
          <MenuItem check={head.fold === "-"} onClick={() => change({ fold: "-" }, "It starts closed")}>Starts closed</MenuItem>
        </Popover>
      )}
    </section>
  );
}
