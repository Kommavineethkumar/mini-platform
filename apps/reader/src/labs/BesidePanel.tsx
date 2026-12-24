// "Keep a page beside" (Labs, `labsPageBeside`): one page of the open PDF held at the right of the pages, or under them in a
// narrow window, while the person reads on. It is drawn by the page view's own PageView through the app's one render queue, so
// its words can be selected and it follows the reading colours. State: useBeside.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import type { PdfDocument } from "../pdf";
import type { DocState } from "../session";
import { MAX_FIT, PAD, sizeOf, type PageBox, type Size } from "../view/layout";
import { PageView } from "../view/PageView";
import { SHARE } from "./useBeside";
import type { LabsApi } from "./useReaderLabs";

/** The least a page is drawn across, however thin the pane: below it the pane scrolls sideways. */
const MIN_WIDTH = 160;
/** Right after the page being read, before its neighbours. */
const PRIORITY = 1;

/** The page fitted to the pane's width, turned as the pages are. */
export function besideBox(page: number, size: Size, turned: boolean, width: number): PageBox {
  const w = turned ? size.h : size.w, h = turned ? size.w : size.h;
  const across = Math.min(MAX_FIT, Math.max(MIN_WIDTH, width - 2 * PAD)), scale = across / (w > 0 ? w : 612);
  return { page, row: 0, x: Math.max(PAD, (width - across) / 2), y: PAD, w: across, h: h * scale, scale };
}

export function BesidePanel({ api, s, narrow }: { api: LabsApi; s: DocState; narrow: boolean }) {
  const { deps, beside } = api, { kept, share } = beside;
  const root = useRef<HTMLElement>(null), body = useRef<HTMLElement>(null), field = useRef<HTMLInputElement>(null);
  const [width, setWidth] = useState(0);
  const [sizes, setSizes] = useState<ReadonlyMap<number, Size>>(() => new Map());
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  // The stage and the toolbar make room for the pane, so its share is set on the frame they are all in.
  useLayoutEffect(() => {
    const frame = root.current?.closest<HTMLElement>(".reader");
    frame?.style.setProperty("--beside-share", `${share}%`);
    return () => { frame?.style.removeProperty("--beside-share"); };
  }, [share]);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const doc: PdfDocument | null = deps.session.doc;
  const box = besideBox(kept.page, sizeOf(sizes, kept.page), s.rotation % 180 === 90, width);
  const known = sizes.has(kept.page) && width > 0;
  // Each page put here starts where it is to start: its top, or where it was being read when the two were swapped.
  const placed = useRef(-1);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || placed.current === kept.visit) return;
    el.scrollTop = kept.y > 0 ? PAD + kept.y * box.h : 0;
    if (known) placed.current = kept.visit;
  }, [kept.visit, known, box.h]);

  const label = (n: number) => (s.model ?? s.preview)?.pages[n - 1]?.label || String(n);
  const show = (n: number) => {
    if (n < 1 || n > s.pages || n === kept.page) return;
    beside.show(n);
    deps.say(`Page ${label(n)} is kept beside`);
  };
  const commit = () => {
    const el = field.current;
    if (!el) return;
    const n = /^\s*\d+\s*$/.test(el.value) ? Number(el.value) : Number.NaN;
    if (n >= 1) show(Math.min(s.pages, n));
    el.value = String(n >= 1 ? Math.min(s.pages, n) : kept.page);
  };
  useLayoutEffect(() => { if (field.current) field.current.value = String(kept.page); }, [kept.visit]);
  const same = kept.page === s.page;

  return (
    <aside ref={root} class="side labs beside" tabIndex={-1} aria-label="Kept page" data-mini-region="kept-page" data-mini-region-label="Kept page"
      onKeyDown={(e) => {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          if (e.repeat) return;
          if (field.current) field.current.value = String(kept.page); // a number half typed is dropped, not gone to as focus leaves
          api.close();
          return;
        }
        if (e.altKey || e.ctrlKey || e.metaKey || e.target === field.current) return;
        // With the focus in here, the keys that turn pages turn this one, and the keys that scroll scroll it.
        const dir = ["ArrowRight", "n", "]"].includes(e.key) ? 1 : ["ArrowLeft", "p", "["].includes(e.key) ? -1 : 0;
        if (dir) { e.preventDefault(); show(kept.page + dir); }
        if (dir || ["Home", "End", "PageUp", "PageDown", "ArrowUp", "ArrowDown", " "].includes(e.key)) e.stopPropagation();
      }}>
      <div class="side-head beside-head">
        <button type="button" class="tool plain" aria-label="Previous page, kept page" title="Previous page" disabled={kept.page <= 1} onClick={() => show(kept.page - 1)}><Icon name="up" size={14} /></button>
        <span class="beside-no">
          <input ref={field} type="text" inputMode="numeric" defaultValue={String(kept.page)} aria-label={`Kept page, 1 to ${s.pages}`}
            onFocus={(e) => e.currentTarget.select()} onBlur={commit}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); commit(); } }} />
          <span>of {s.pages}</span>
        </span>
        <button type="button" class="tool plain" aria-label="Next page, kept page" title="Next page" disabled={kept.page >= s.pages} onClick={() => show(kept.page + 1)}><Icon name="down" size={14} /></button>
        <Button size="sm" class="beside-swap" icon="sync" disabled={same} title={same ? "Both sides show the same page" : "Read this page and keep the other one here"}
          onClick={() => { const el = body.current; beside.swap(el && box.h > 0 ? Math.min(1, Math.max(0, (el.scrollTop - PAD) / box.h)) : 0); }}>Swap</Button>
        <button type="button" class="tool plain" aria-label="Close kept page" title="Close (Esc)" onClick={api.close}><Icon name="x" size={14} /></button>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a pane that scrolls takes focus, so the keyboard can scroll it */}
      <section ref={body} class="beside-body" tabIndex={0} aria-label={`Page ${label(kept.page)}, kept beside`}>
        {doc && width > 0 && <div class="beside-page" data-mini-region="off" style={{ width: `${box.w + 2 * PAD}px`, height: `${box.h + 2 * PAD}px` }}>
          <PageView key={`${s.generation}:${kept.page}`} doc={doc} box={box} rotation={s.rotation} live label={label(kept.page)} queue={deps.queue} gen={s.generation} priority={PRIORITY} slot="beside"
            onSize={(n, size) => setSizes((m) => new Map(m).set(n, size))} />
        </div>}
      </section>
      {/* Last, so it lies over the pane's edge without a layer of its own. */}
      <Divider narrow={narrow} share={share} onResize={beside.resize} />
    </aside>
  );
}

/** The edge between the pages and the kept page: drag it, or focus it and use the arrow keys. */
function Divider({ narrow, share, onResize }: { narrow: boolean; share: number; onResize(share: number): void }) {
  const [dragging, setDragging] = useState(false);
  const at = (e: PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).closest(".reader")?.getBoundingClientRect();
    if (r && r.width > 0 && r.height > 0) onResize(100 * (narrow ? (r.bottom - e.clientY) / r.height : (r.right - e.clientX) / r.width));
  };
  const end = () => setDragging(false);
  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be a control; this separator is dragged and takes keys
    <div class="beside-split" role="separator" tabIndex={0} aria-label="Size of the kept page" aria-orientation={narrow ? "horizontal" : "vertical"}
      aria-valuenow={Math.round(share)} aria-valuemin={SHARE.min} aria-valuemax={SHARE.max} aria-valuetext={`${Math.round(share)} percent`} data-dragging={dragging ? "" : undefined}
      onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId); setDragging(true); }}
      onPointerMove={(e) => { if (dragging) at(e); }} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onDblClick={() => onResize(SHARE.start)}
      onKeyDown={(e) => {
        const more = narrow ? "ArrowUp" : "ArrowLeft", less = narrow ? "ArrowDown" : "ArrowRight";
        const to = e.key === more ? share + SHARE.step : e.key === less ? share - SHARE.step : e.key === "Home" ? SHARE.min : e.key === "End" ? SHARE.max : null;
        if (to === null || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        onResize(to);
      }} />
  );
}
