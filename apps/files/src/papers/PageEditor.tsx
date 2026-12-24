// Photos of papers to a PDF (Labs): one page, large. The photo with its four corners, and beside it the page they make.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, IconButton, Segmented, Sheet } from "@mini/kit";
import { lookCloser, pagePicture, type Looked } from "./draw";
import { isConvex, isWhole, WHOLE, type Pt, type Quad, type Raster } from "./geometry";
import { LOOKS, turnPage, type Page, type Setup } from "./plan";

const CORNERS = ["Top left corner", "Top right corner", "Bottom right corner", "Bottom left corner"] as const;
/** The page beside the photo; while a corner moves it is drawn smaller, so it keeps up. */
const PIXELS = 420_000, MOVING_PIXELS = 60_000;
/** The lens over the corner in hand, in px across, and how many times it enlarges. */
const LENS = 100, ZOOM = 3;

export function PageEditor({ page, at, total, small, photo, onChange, onGo, onDone }: {
  page: Page; at: number; total: number; small: Looked | undefined; photo: string;
  onChange: (setup: Setup) => void; onGo: (by: 1 | -1) => void; onDone: () => void;
}) {
  const [close, setClose] = useState<{ small: Raster; photo: string }>();
  const [moving, setMoving] = useState<{ corner: number; quad: Quad }>();
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    // The sheet's own copy shows at once; a sharper one takes its place.
    void lookCloser(page.path, page.name, page.size).then((got) => { if (live) setClose(got); }, () => {});
    return () => { live = false; };
  }, [page.path]);
  const quad = moving?.quad ?? page.setup.quad, from = close?.small ?? small?.small;
  const result = useMemo(() => from && pagePicture(moving && small ? small.small : from, { ...page.setup, quad }, moving ? MOVING_PIXELS : PIXELS), [from, quad, page.setup.turn, page.setup.look, !!moving]);
  const w = from?.w ?? 3, h = from?.h ?? 4, url = close?.photo ?? photo;

  const put = (corner: number, to: Pt, now: Quad): Quad => {
    const next = now.map((p, i) => (i === corner ? { x: Math.min(1, Math.max(0, to.x)), y: Math.min(1, Math.max(0, to.y)) } : p)) as unknown as Quad;
    // A corner cannot cross to the other side of the paper.
    return isConvex(next.map((p) => ({ x: p.x * w, y: p.y * h })) as unknown as Quad) ? next : now;
  };
  const drag = (corner: number) => (e: PointerEvent) => {
    if (e.button !== 0 || !stage.current) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement, box = stage.current.getBoundingClientRect(), start = page.setup.quad[corner] as Pt, off = { x: (e.clientX - box.left) / box.width - start.x, y: (e.clientY - box.top) / box.height - start.y };
    handle.focus();
    handle.setPointerCapture(e.pointerId);
    let now: Quad = page.setup.quad, frame = 0;
    setMoving({ corner, quad: now });
    const move = (m: PointerEvent) => {
      now = put(corner, { x: (m.clientX - box.left) / box.width - off.x, y: (m.clientY - box.top) / box.height - off.y }, now);
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; setMoving({ corner, quad: now }); });
    };
    const end = () => {
      cancelAnimationFrame(frame);
      handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", end); handle.removeEventListener("pointercancel", end);
      setMoving(undefined);
      if (now !== page.setup.quad) onChange({ ...page.setup, quad: now });
    };
    handle.addEventListener("pointermove", move); handle.addEventListener("pointerup", end); handle.addEventListener("pointercancel", end);
  };
  const keys = (corner: number) => (e: KeyboardEvent) => {
    const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const by = e.shiftKey ? 0.02 : 0.003, p = page.setup.quad[corner] as Pt;
    onChange({ ...page.setup, quad: put(corner, { x: p.x + step[0] * by, y: p.y + step[1] * by }, page.setup.quad) });
  };
  const point = moving && (moving.quad[moving.corner] as Pt);
  const box = point && stage.current?.getBoundingClientRect(), auto = page.found, same = auto && JSON.stringify(auto) === JSON.stringify(quad);

  return <Sheet title={`Page ${at + 1} of ${total}`} sub="Drag the four corners to the corners of the paper." width={760} scrim onClose={onDone} footer={<div class="papers-editfoot">
    {total > 1 && <span class="papers-steps"><IconButton icon="left" label="Page before" disabled={at === 0} onClick={() => onGo(-1)} /><IconButton icon="right" label="Next page" disabled={at === total - 1} onClick={() => onGo(1)} /></span>}
    <Button kind="primary" onClick={onDone}>Done</Button>
  </div>}>
    <div class="papers-edit">
      <figure>
        <figcaption>Photo</figcaption>
        <div ref={stage} class="papers-stage" data-moving={moving ? "" : undefined} style={{ aspectRatio: `${w} / ${h}`, "--shape": w / h }}>
          <img src={url} alt="" draggable={false} />
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
            <path class="off" fill-rule="evenodd" d={`M0 0H1V1H0Z M${quad.map((p) => `${p.x} ${p.y}`).join(" L")}Z`} />
            <path class="line" d={`M${quad.map((p) => `${p.x} ${p.y}`).join(" L")}Z`} />
          </svg>
          {quad.map((p, i) => <button key={CORNERS[i]} type="button" class="papers-corner" aria-label={`${CORNERS[i]}. Arrow keys move it`} style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }} onPointerDown={drag(i)} onKeyDown={keys(i)} />)}
          {/* What is under the finger, larger, in the half of the photo it is not in. */}
          {point && box && <span class="papers-lens" aria-hidden="true" data-right={point.x < 0.5 ? "" : undefined} data-low={point.y < 0.5 ? "" : undefined}
            style={{ backgroundImage: `url(${url})`, backgroundSize: `${box.width * ZOOM}px ${box.height * ZOOM}px`, backgroundPosition: `${LENS / 2 - point.x * box.width * ZOOM}px ${LENS / 2 - point.y * box.height * ZOOM}px` }} />}
        </div>
        <div class="papers-acts">
          {auto && !same && <Button size="sm" onClick={() => onChange({ ...page.setup, quad: auto })}>Back to the corners Mini found</Button>}
          {!isWhole(quad) && <Button size="sm" onClick={() => onChange({ ...page.setup, quad: WHOLE })}>Use the whole photo</Button>}
        </div>
      </figure>
      <figure>
        <figcaption>Page in the PDF</figcaption>
        <div class="papers-result">{result ? <img src={result.url} alt={`Page ${at + 1} as it will be`} style={{ aspectRatio: `${result.w} / ${result.h}`, "--shape": result.w / result.h }} /> : <span class="papers-blank"><i class="mini-skel" /></span>}</div>
        <div class="papers-acts">
          <Segmented kind="choice" label="Look of this page" items={LOOKS} value={page.setup.look} onChange={(look) => onChange({ ...page.setup, look })} />
          <Button size="sm" icon="rotate-right" onClick={() => onChange(turnPage(page).setup)}>Turn</Button>
        </div>
      </figure>
    </div>
  </Sheet>;
}
