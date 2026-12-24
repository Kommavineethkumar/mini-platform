// Write beside the preview (Labs, `labsBeside`): the laid-out page next to the text. It follows the text a moment after an
// edit, the two scroll together by what they hold (model.ts), a press on the page puts the caret at its source, and a task
// ticked here is ticked in the text as one Undo step. The text itself is the editor's own, untouched by any of this.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { Empty } from "@mini/kit";
import { loadedEditorCore } from "../editorCoreLazy";
import { renderMarkdown } from "../markdown";
import type { StainMark } from "../stainMarks";
import { heightOfLine, heldPart, lineAtHeight, placeInSource, readingPoint, type Scroller, scrollFor, type Spot, spotsOf, STEP, tickLine, wordAt } from "./model";
import type { Beside } from "./useBeside";

/** The page follows the text at most this often, and never takes more than about a third of the time. */
const FOLLOW_MS = 110;
/** A side keeps the lead this long after its last scroll, so what it moves on the other side does not come back at it. */
const LEAD_MS = 180;

type Side = "text" | "page";
const measureOf = (el: HTMLElement): Scroller => ({ top: el.scrollTop, view: el.clientHeight, all: el.scrollHeight });

/** The line (with its part) at a height of the text's scroller, wrapped and folded lines as they are drawn. */
function textLineAt(v: EditorView, y: number): number {
  const b = v.lineBlockAtHeight(y - v.documentPadding.top), doc = v.state.doc;
  const first = doc.lineAt(b.from).number, last = doc.lineAt(b.to).number;
  const part = b.height > 0 ? Math.min(1, Math.max(0, (y - v.documentPadding.top - b.top) / b.height)) : 0;
  return first + part * (last + 1 - first);
}
function textHeightOf(v: EditorView, line: number): number {
  const doc = v.state.doc;
  if (line >= doc.lines + 1) return v.scrollDOM.scrollHeight;
  const n = Math.min(doc.lines, Math.max(1, Math.floor(line))), b = v.lineBlockAt(doc.line(n).from);
  const first = doc.lineAt(b.from).number, last = doc.lineAt(b.to).number;
  return v.documentPadding.top + b.top + ((line - first) / (last + 1 - first)) * b.height;
}

/** Where in `el`'s own words the point is, when the browser can say. */
function pressedIn(el: Element, x: number, y: number): ReturnType<typeof wordAt> {
  const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null; caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const p = d.caretPositionFromPoint?.(x, y), r = p ? null : d.caretRangeFromPoint?.(x, y);
  const node = p?.offsetNode ?? r?.startContainer, offset = p?.offset ?? r?.startOffset ?? 0;
  if (!node || !el.contains(node)) return null;
  if (node.nodeType !== Node.TEXT_NODE) return null;
  // The word is looked for in its own piece of text, so two table cells side by side never read as one word.
  const ahead = document.createRange();
  ahead.setStart(el, 0);
  ahead.setEndBefore(node);
  return wordAt(node.textContent ?? "", offset, ahead.toString());
}

export function BesidePane({ name, view, beside, onLink, stain }: {
  name: string; view: () => EditorView | null; beside: Beside; onLink: (href: string) => void; stain?: readonly StainMark[];
}) {
  const page = useRef<HTMLElement>(null);
  const [doc, setDoc] = useState<Text | undefined>(() => view()?.state.doc);
  const link = useRef(onLink);
  link.current = onLink;

  // Everything the two sides know about each other. Plain values in one ref: none of it is drawn.
  const s = useRef({
    lead: "text" as Side, until: 0,
    /** Where a side was last put from here: its scroll event for that is not the person's. */
    put: { text: Number.NaN, page: Number.NaN },
    spots: null as Spot[] | null,
    /** How far the page is from where the text would have it (a press, a line kept in sight), let go as the text scrolls. */
    off: 0,
    timer: undefined as ReturnType<typeof setTimeout> | undefined, asked: 0, cost: 0, typed: false,
  }).current;

  const spots = (): Spot[] => {
    if (s.spots) return s.spots;
    const el = page.current;
    if (!el) return [];
    const zero = el.getBoundingClientRect().top - el.scrollTop;
    const rows = [...el.querySelectorAll<HTMLElement>("[data-line]")].map((b) => {
      const r = b.getBoundingClientRect();
      return { line: Number(b.dataset.line), end: Number(b.dataset.end), top: r.top - zero, bottom: r.bottom - zero };
    });
    s.spots = spotsOf(rows, view()?.state.doc.lines ?? 1, el.scrollHeight);
    return s.spots;
  };
  const place = (side: Side, el: HTMLElement, top: number) => { el.scrollTop = top; s.put[side] = el.scrollTop; };
  /** Where the page belongs for how far down the text is. */
  const wanted = (v: EditorView, el: HTMLElement): number => {
    const at = readingPoint(measureOf(v.scrollDOM));
    return scrollFor(heightOfLine(spots(), textLineAt(v, at.y)), at.part, measureOf(el));
  };
  const pageFollows = () => { const v = view(), el = page.current; if (v && el) place("page", el, wanted(v, el) + s.off); };
  const textFollows = () => {
    const v = view(), el = page.current;
    if (!v || !el) return;
    const at = readingPoint(measureOf(el));
    place("text", v.scrollDOM, scrollFor(textHeightOf(v, lineAtHeight(spots(), at.y)), at.part, measureOf(v.scrollDOM)));
    s.off = 0;
  };
  /** Take the text as it is now, keeping the page where it is beside it. */
  const refresh = () => {
    clearTimeout(s.timer);
    s.timer = undefined;
    const v = view(), el = page.current;
    if (!v || !el) return;
    s.off = el.scrollTop - wanted(v, el);
    s.asked = performance.now();
    setDoc(v.state.doc);
  };

  const onTick = (line: number, checked: boolean, box: HTMLInputElement) => {
    const v = view(), core = loadedEditorCore();
    const now = v && line <= v.state.doc.lines ? v.state.doc.line(line) : undefined;
    // The page can be a moment behind the text: a box whose line moved meanwhile ticks nothing and is drawn again.
    const same = now && doc && line <= doc.lines && doc.line(line).text === now.text;
    const next = same ? tickLine(now.text, checked) : null;
    if (!v || !core || !now || next === null) { box.checked = !checked; refresh(); return; }
    core.replaceDocOnce(v, v.state.sliceDoc(0, now.from) + next + v.state.sliceDoc(now.to));
    refresh();
  };
  const tick = useRef(onTick);
  tick.current = onTick;

  const text = useMemo(() => doc?.toString() ?? "", [doc]);
  const body = useMemo(() => renderMarkdown(text, {
    lines: true, onLink: (href) => link.current(href), onTick: (line, checked, box) => tick.current(line, checked, box), ...(stain ? { stain } : {}),
  }), [text, stain]);

  // The page has just been laid out again: back to the same place beside the text, and the line being written in sight.
  useLayoutEffect(() => {
    const v = view(), el = page.current;
    s.spots = null;
    if (!v || !el) return;
    pageFollows();
    if (s.typed && v.hasFocus) {
      const head = v.state.selection.main.head, l = v.state.doc.lineAt(head), a = spots();
      const top = heightOfLine(a, l.number), y = top + (l.length ? (head - l.from) / l.length : 0) * (heightOfLine(a, l.number + 1) - top);
      const room = Math.min(48, el.clientHeight / 4);
      if (y < el.scrollTop + room / 2) place("page", el, y - room);
      else if (y > el.scrollTop + el.clientHeight - room) place("page", el, y - el.clientHeight + room * 1.5);
      s.off = el.scrollTop - wanted(v, el);
    }
    s.typed = false;
    if (s.asked) { s.cost = performance.now() - s.asked; s.asked = 0; }
  }, [body]);

  useEffect(() => {
    const v = view(), el = page.current;
    if (!v || !el) return;
    const text = v.scrollDOM;
    const lead = (side: Side) => { s.lead = side; s.until = performance.now() + LEAD_MS; };
    const scrolled = (side: Side) => () => {
      const at = side === "text" ? text : el;
      if (Math.abs(at.scrollTop - s.put[side]) < 1.5) return;
      if (s.lead !== side && performance.now() < s.until) return;
      lead(side);
      s.put[side] = Number.NaN;
      if (side === "page") { textFollows(); return; }
      s.off = Math.abs(s.off) < 1 ? 0 : s.off * 0.6;
      pageFollows();
    };
    const pressed = (e: MouseEvent) => {
      const target = e.target as Element | null, now = view();
      if (e.defaultPrevented || e.button !== 0 || !now || !target?.closest || target.closest("a,button,input")) return;
      const picked = document.getSelection();
      if (picked && !picked.isCollapsed && el.contains(picked.anchorNode)) return; // words picked to copy, not a press
      const block = target.closest<HTMLElement>("[data-line]");
      const line = Number(block?.dataset.line), end = Number(block?.dataset.end), d = now.state.doc, core = loadedEditorCore();
      if (!block || !core || !(line >= 1) || line > d.lines) return;
      const from = d.line(line).from, source = d.sliceString(from, d.line(Math.min(d.lines, Math.max(line, end))).to);
      const pos = from + placeInSource(source, pressedIn(block, e.clientX, e.clientY));
      lead("page"); // the text may have to move to show the spot; what was pressed stays under the pointer
      now.dispatch({ selection: core.EditorSelection.cursor(pos), effects: core.EditorView.scrollIntoView(pos, { y: "nearest", yMargin: 48 }) });
      now.focus();
    };
    // Undo and Redo from the page (after a tick, say) are the text's own.
    const keys = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase(), now = view(), core = loadedEditorCore();
      if (!(e.metaKey || e.ctrlKey) || e.altKey || !now || !core || (k !== "z" && k !== "y")) return;
      e.preventDefault();
      (k === "y" || e.shiftKey ? core.redo : core.undo)(now);
    };
    const offs: (() => void)[] = [];
    const on = <E extends Event>(at: HTMLElement, type: string, fn: (e: E) => void) => {
      at.addEventListener(type, fn as EventListener, { passive: type !== "keydown" && type !== "click" });
      offs.push(() => at.removeEventListener(type, fn as EventListener));
    };
    for (const side of ["text", "page"] as const) {
      const at = side === "text" ? text : el;
      for (const type of ["wheel", "pointerdown", "touchstart", "keydown"]) on(at, type, () => lead(side));
      on(at, "scroll", scrolled(side));
    }
    on(el, "click", pressed);
    on(el, "keydown", keys);
    offs.push(beside.onEdit(() => {
      s.typed = true;
      s.timer ??= setTimeout(refresh, Math.max(FOLLOW_MS, s.cost * 2));
    }));
    // A side got wider or narrower, or the page grew: the heights are measured again and the page goes back beside the text.
    const ro = new ResizeObserver(() => { s.spots = null; if (s.lead === "text" || performance.now() > s.until) pageFollows(); });
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => { for (const off of offs) off(); ro.disconnect(); clearTimeout(s.timer); s.timer = undefined; };
  }, []);

  // ------------------------------------------------------------------ the divider
  const move = (part: number, keep: boolean, area: HTMLElement) => {
    const next = heldPart(part, area.clientWidth);
    // While it is dragged only the style moves; the Editor hears about it once, at the end.
    area.style.setProperty("--beside-part", String(next));
    if (keep) beside.setPart(next, true);
  };
  const drag = (e: PointerEvent) => {
    const bar = e.currentTarget as HTMLElement, area = bar.parentElement;
    if (e.button !== 0 || !area) return;
    e.preventDefault();
    bar.focus();
    bar.setPointerCapture?.(e.pointerId);
    const box = area.getBoundingClientRect();
    let last = beside.part;
    const moved = (m: PointerEvent) => { last = (m.clientX - box.left) / box.width; move(last, false, area); };
    const over = () => {
      bar.removeEventListener("pointermove", moved);
      bar.removeEventListener("pointerup", over);
      bar.removeEventListener("pointercancel", over);
      move(last, true, area);
    };
    bar.addEventListener("pointermove", moved);
    bar.addEventListener("pointerup", over);
    bar.addEventListener("pointercancel", over);
  };
  const keyed = (e: KeyboardEvent) => {
    const area = (e.currentTarget as HTMLElement).parentElement;
    const to = e.key === "ArrowLeft" ? beside.part - STEP : e.key === "ArrowRight" ? beside.part + STEP : e.key === "Home" ? 0 : e.key === "End" ? 1 : e.key === "Enter" ? 0.5 : undefined;
    if (to === undefined || !area) return;
    e.preventDefault();
    move(to, true, area);
  };
  const share = Math.round(beside.part * 100);

  return <>
    {/* biome-ignore lint/a11y/useSemanticElements: a divider the person moves is a focusable separator, which <hr> cannot be */}
    <div class="beside-bar" role="separator" aria-orientation="vertical" aria-label="Width of the text" tabIndex={0}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} aria-valuetext={`Text ${share}%, preview ${100 - share}%`} title="Drag to change the widths. Double-click for equal halves."
      onPointerDown={drag} onKeyDown={keyed} onDblClick={(e) => { const area = e.currentTarget.parentElement; if (area) move(0.5, true, area); }} />
    <div class="ed-pane beside-page">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a part that scrolls must be reachable to scroll it from the keyboard */}
      <section ref={page} class="pane-body" aria-label={`Preview of ${name}`} tabIndex={0}>
        {text.trim() ? <div class="md">{body}</div> : <div class="center"><Empty icon="doc" title="Nothing to preview yet" sub="The page shows here as you write." /></div>}
      </section>
    </div>
  </>;
}
