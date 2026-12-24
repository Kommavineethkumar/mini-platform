// One thing beside its copy, under one dividing line or side by side: a picture (ComparePicture.tsx) or a page of a PDF
// (smallpdf/ComparePages.tsx). Both are drawn at the original's own size, so what was lost shows where it was lost.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Segmented, Spinner } from "@mini/kit";

type Mode = "line" | "beside";
const clamp = (value: number, size: number, room: number) => size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, value));

export interface Both { was: Blob; now: Blob; /** Shown close at once, with this place in the middle: 0 to 1 each way. */ near?: { x: number; y: number } }

/** `open` is asked once for each `pair`. */
export function CompareStage({ name, words, pair, open }: {
  /** What it is, for a screen reader. */
  name: string;
  words: { whole: string; close: string; both: string };
  /** Another one stands for another two to compare. */
  pair?: string | number;
  open: () => Promise<Both>;
}) {
  const [urls, setUrls] = useState<{ was: string; now: string } | "failed">();
  const [mode, setMode] = useState<Mode>("line");
  const [close, setClose] = useState(false);
  const [line, setLine] = useState(50);
  const [full, setFull] = useState<{ w: number; h: number }>();
  const [room, setRoom] = useState({ w: 0, h: 0 });
  /** Where the middle of the view is in the picture, 0 to 1 each way. */
  const [at, setAt] = useState({ x: 0.5, y: 0.5 });
  const stage = useRef<HTMLDivElement>(null), held = useRef<{ x: number; y: number; from: typeof at; moved: boolean }>();
  const ask = useRef(open);
  ask.current = open;

  useEffect(() => {
    let live = true;
    setUrls(undefined);
    const mine: string[] = [], url = (blob: Blob) => { const made = URL.createObjectURL(blob); mine.push(made); return made; };
    void ask.current().then(({ was, now, near }) => { if (!live) return; if (near) { setAt(near); setClose(true); } setUrls({ was: url(was), now: url(now) }); }, () => { if (live) setUrls("failed"); });
    return () => { live = false; for (const one of mine) URL.revokeObjectURL(one); };
    // biome-ignore lint/correctness/useExhaustiveDependencies: asked again only for another pair, not each time it is drawn
  }, [pair]);
  useLayoutEffect(() => {
    const box = stage.current;
    if (!box) return;
    const measure = () => setRoom({ w: box.clientWidth, h: box.clientHeight });
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(box);
    return () => seen.disconnect();
  }, []);

  const pane = mode === "beside" ? { w: (room.w - 1) / 2, h: room.h } : room;
  const fit = full && pane.w > 0 ? Math.min(1, pane.w / full.w, pane.h / full.h) : 1, real = 1 / (globalThis.devicePixelRatio || 1), scale = close ? Math.max(fit, real) : fit;
  const w = (full?.w ?? 0) * scale, h = (full?.h ?? 0) * scale, x = clamp(pane.w / 2 - at.x * w, w, pane.w), y = clamp(pane.h / 2 - at.y * h, h, pane.h), larger = real > fit;
  /** Move the view by so many dots, from where it really is and not from beyond an edge. */
  const move = (dx: number, dy: number, from = { x: (pane.w / 2 - x) / w, y: (pane.h / 2 - y) / h }) => { if (w && h) setAt({ x: Math.min(1, Math.max(0, from.x + dx / w)), y: Math.min(1, Math.max(0, from.y + dy / h)) }); };
  const picturePlace = { width: w, height: h, transform: `translate(${x}px, ${y}px)` }, loaded = urls && urls !== "failed" ? urls : undefined;
  const shown = (url: string, alt: string, first?: boolean) => <img class="ready-full" src={url} alt={alt} draggable={false} style={picturePlace} onError={() => setUrls("failed")}
    onLoad={first ? (e) => { const img = e.currentTarget as HTMLImageElement; setFull({ w: img.naturalWidth, h: img.naturalHeight }); } : undefined} />;

  return <>
    <div class="ready-tools">
      <Segmented kind="choice" label="How to compare" value={mode} onChange={setMode} items={[{ value: "line", label: "Dividing line" }, { value: "beside", label: "Side by side" }]} />
      {larger && <Button size="sm" onClick={() => setClose(!close)}>{close ? words.whole : words.close}</Button>}
    </div>
    {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys move the picture under the view, as dragging does */}
    {/* biome-ignore lint/a11y/useSemanticElements: a group of two pictures, not of form fields */}
    <div ref={stage} class={`ready-stage ${mode}`} role="group" tabIndex={0} aria-label={close && larger ? `${words.both}. Arrow keys move them.` : words.both} data-moves={larger ? close ? "close" : "far" : undefined}
      onPointerDown={(e) => { if (e.button !== 0 || e.target instanceof HTMLInputElement) return; stage.current?.setPointerCapture?.(e.pointerId); held.current = { x: e.clientX, y: e.clientY, from: { x: (pane.w / 2 - x) / w, y: (pane.h / 2 - y) / h }, moved: false }; }}
      onPointerMove={(e) => { const from = held.current; if (!from || (!from.moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 4)) return; from.moved = true; move(from.x - e.clientX, from.y - e.clientY, from.from); }}
      onPointerUp={(e) => {
        const from = held.current;
        held.current = undefined;
        if (!from || from.moved || !larger || !stage.current) return;
        // A press goes close to that very place, and another one back to the whole picture.
        const box = stage.current.getBoundingClientRect(), px = e.clientX - box.left, py = e.clientY - box.top, inPane = mode === "beside" && px > pane.w ? px - pane.w - 1 : px;
        if (!close && w && h) setAt({ x: Math.min(1, Math.max(0, (inPane - x) / w)), y: Math.min(1, Math.max(0, (py - y) / h)) });
        setClose(!close);
      }} onPointerCancel={() => { held.current = undefined; }}
      onKeyDown={(e) => {
        const by = ({ ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] } as Record<string, [number, number]>)[e.key];
        if (!by || e.target !== e.currentTarget || !(close && larger)) return;
        e.preventDefault(); move(...by);
      }}>
      {loaded && <>
        <div class="ready-side was" style={mode === "line" ? { clipPath: `inset(0 ${100 - line}% 0 0)` } : undefined}>{shown(loaded.was, `The original of ${name}`, true)}</div>
        <div class="ready-side now" style={mode === "line" ? { clipPath: `inset(0 0 0 ${line}%)` } : undefined}>{shown(loaded.now, `The copy of ${name}`)}</div>
        <span class="ready-tag was" aria-hidden="true">Original</span><span class="ready-tag now" aria-hidden="true">Copy</span>
        {mode === "line" && <>
          <span class="ready-line" aria-hidden="true" style={{ transform: `translateX(${(line / 100) * room.w}px)` }}><i><Icon name="left" size={12} /><Icon name="right" size={12} /></i></span>
          <input type="range" class="ready-handle" min={0} max={100} step={1} value={line} aria-label="Dividing line" aria-valuetext={`${line}% original`} onInput={(e) => setLine(Number(e.currentTarget.value))} />
        </>}
      </>}
      {!urls && <div class="ready-loading"><Spinner /> Opening both…</div>}
      {urls === "failed" && <div class="ready-loading" role="alert">Files could not show them together.</div>}
    </div>
  </>;
}
