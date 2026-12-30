// How a note's pictures look: in the text (one, or a row of neighbours equally tall), small under the text while writing, and
// large on a press.
import { mini } from "@mini/sdk";
import { Button, Dialog, Icon, IconButton, Portal, Spinner } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { pictureName, rowsOf, shapeOf, type NotePicture } from "./model";
import { useNear, usePicture, useShade } from "./shown";
import "./pictures.css";

export type OpenPicture = (picture: NotePicture) => void;
const nameOf = (p: NotePicture): string => p.label || pictureName(p.path);

/** One picture in the note's text. Its frame holds its place, with its name, until it is read. */
function Figure({ picture, open }: { picture: NotePicture; open: OpenPicture | undefined }) {
  const box = useRef<HTMLSpanElement>(null);
  const [shown, again] = usePicture(picture.path, useNear(box)), src = useShade(shown);
  const name = nameOf(picture);
  const says = shown.kind === "ready" && shown.drawing ? `Open the drawing ${name}` : `Show ${name} large`;
  const { ratio, widest } = shown.kind === "ready" ? shapeOf(shown.w, shown.h) : shapeOf(0, 0);
  return (
    <span ref={box} class={`md-pic ${shown.kind}`} style={{ "--ratio": String(ratio), "--widest": `${widest}px` }}>
      {shown.kind === "ready" && !open ? <img src={src || undefined} alt={name} draggable={false} decoding="async" /> : shown.kind === "ready" && open ? (
        <button type="button" class="md-pic-open" title={name} aria-label={says} onClick={() => open(picture)}><img src={src || undefined} style={src ? undefined : { aspectRatio: String(ratio) }} alt={name} draggable={false} decoding="async" /></button>
      ) : (
        <span class="md-pic-frame">
          <Icon name="image" size={16} />
          <span class="md-pic-name">{name}</span>
          {shown.kind === "gone" && <span class="md-pic-words">{shown.words}</span>}
          {shown.kind === "gone" && shown.retry && <Button size="sm" onClick={again}>Try again</Button>}
        </span>
      )}
    </span>
  );
}

/** The pictures of neighbouring lines, as the text shows them. Without `open` they are only looked at: nothing to press. */
export function PictureBlock({ pictures, line, open }: { pictures: NotePicture[]; line: number | undefined; open?: OpenPicture }) {
  return (
    <div class="md-pics" data-block-line={line}>
      {rowsOf(pictures).map((row, i) => <div key={i} class={`md-pics-row of-${row.length}`}>{row.map((p, k) => <Figure key={`${k}:${p.path}`} picture={p} open={open} />)}</div>)}
    </div>
  );
}

/** A picture among words (in a list, a table, a sentence): small, so the line stays a line. */
export function PictureInLine({ picture, open }: { picture: NotePicture; open?: OpenPicture }) {
  return <SmallPicture picture={picture} open={open} class="md-pic-small" />;
}

function SmallPicture({ picture, open, class: extra, lit }: { picture: NotePicture; open?: OpenPicture | undefined; class: string; lit?: boolean }) {
  const box = useRef<HTMLButtonElement & HTMLSpanElement>(null);
  const [shown, again] = usePicture(picture.path, useNear(box)), src = useShade(shown);
  const name = nameOf(picture), gone = shown.kind === "gone";
  if (!open) return <span ref={box} class={`${extra} ${shown.kind}`}>{shown.kind === "ready" ? <img src={src || undefined} alt={name} draggable={false} decoding="async" /> : <><Icon name="image" size={14} /><span class="sr-only">{name}</span></>}</span>;
  // One that is not here has nothing larger to show: a press looks again, and its tip says what is wrong.
  return (
    <button ref={box} type="button" class={`${extra} ${shown.kind}${shown.kind === "ready" && shown.drawing ? " drawn" : ""}${lit ? " lit" : ""}`} title={gone ? `${name}. ${shown.words}` : name} aria-label={gone ? `${name}. ${shown.words}` : shown.kind === "ready" && shown.drawing ? `Open the drawing ${name}` : `Show ${name} large`}
      onClick={(e) => { e.preventDefault(); if (gone) again(); else open(picture); }}>
      {shown.kind === "ready" ? <img src={src || undefined} alt="" draggable={false} decoding="async" /> : <Icon name="image" size={14} />}
    </button>
  );
}

/** A picture that is being kept, or was not; or a drawing that was not finished. */
export interface PictureJob { id: number | string; words: string; failed: boolean; /** Nothing went wrong, and nothing is being done: it waits. */ waits?: boolean; action?: { label: string; run: () => void }; second?: { label: string; run: () => void }; close?: () => void }

/** Under the text: the note's pictures while it is written (the text itself shows only their names), and what is being kept. */
export function PictureStrip({ pictures, at, jobs, shared, open }: { pictures: readonly NotePicture[]; at: string | null; jobs: readonly PictureJob[]; shared: boolean; open: OpenPicture }) {
  const row = useRef<HTMLDivElement>(null);
  const count = useRef(pictures.length);
  // A picture just added comes into view at its end of the row; the one the caret is on is kept in view.
  useEffect(() => {
    const more = pictures.length > count.current;
    count.current = pictures.length;
    const el = row.current;
    if (!el) return;
    const lit = el.querySelector<HTMLElement>(".lit");
    if (lit) { if (lit.offsetLeft < el.scrollLeft) el.scrollLeft = lit.offsetLeft; else if (lit.offsetLeft + lit.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = lit.offsetLeft + lit.offsetWidth - el.clientWidth; }
    else if (more) el.scrollLeft = el.scrollWidth;
  }, [pictures.length, at]);
  if (!pictures.length && !jobs.length) return null;
  return (
    <section class="note-pics" aria-label="Pictures in this note" data-mini-region="editor/pictures" data-mini-region-label="Pictures">
      {pictures.length > 0 && (
        <div class="note-pics-row" ref={row}>
          {pictures.map((p) => <SmallPicture key={p.path} picture={p} open={open} class="note-pic" lit={p.path === at} />)}
          {shared && <span class="note-pics-shared">Kept on this computer. Others see the name, not the picture.</span>}
        </div>
      )}
      {jobs.map((j) => (
        <div key={j.id} class={`note-pics-job${j.failed ? " failed" : ""}`} role={j.failed ? "alert" : undefined}>
          {j.waits ? <Icon name="edit" size={13} /> : j.failed ? <Icon name="warn" size={13} /> : <Spinner color="currentColor" />}
          <span class="note-pics-words">{j.words}</span>
          {j.action && <Button size="sm" onClick={j.action.run}>{j.action.label}</Button>}
          {j.second && <Button size="sm" kind="ghost" onClick={j.second.run}>{j.second.label}</Button>}
          {j.close && <IconButton icon="x" size={13} label="Dismiss" onClick={j.close} />}
        </div>
      ))}
    </section>
  );
}

/** On the "Save to Notes" sheet: the picture that goes above the text, small. `show` false (the switch is off) names it only. */
export function CapturedPicture({ picture, show }: { picture: NotePicture; show: boolean }) {
  const [shown] = usePicture(picture.path, show), src = useShade(shown);
  const name = nameOf(picture);
  return (
    <figure class={`capture-picture ${shown.kind}`}>
      {show && shown.kind === "ready" ? <img src={src || undefined} alt="" draggable={false} /> : <Icon name="image" size={16} />}
      <figcaption><span>{name}</span>{show && shown.kind === "gone" ? <span class="muted">{shown.words}</span> : !show && <span class="muted">Goes into the note</span>}</figcaption>
    </figure>
  );
}

/** A picture on its own, as large as the window lets it be, or at its own size to read what is small in it. */
export function LargePicture({ picture, among, onMove, onClose, onChange }: { picture: NotePicture; among: readonly NotePicture[]; onMove: OpenPicture; onClose: () => void; /** Change a drawing. Absent where the note cannot be changed. */ onChange?: ((p: NotePicture) => void) | undefined }) {
  const [shown, again] = usePicture(picture.path), src = useShade(shown);
  const [full, setFull] = useState(false);
  const [larger, setLarger] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const name = nameOf(picture), n = among.findIndex((p) => p.path === picture.path);
  const before = among[n - 1], after = n < 0 ? undefined : among[n + 1];
  // The keyboard stays on the button (or the picture) it pressed, so the picture that came is said.
  const [said, setSaid] = useState("");
  const move = (to: NotePicture | undefined) => { if (to) { setFull(false); setSaid(`${nameOf(to)}, ${among.indexOf(to) + 1} of ${among.length}`); onMove(to); } };

  const natural = shown.kind === "ready" ? shown.w : 0;
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || !natural) { setLarger(false); return; }
    const look = () => { const img = el.querySelector("img"); if (img && !full) setLarger(natural > img.clientWidth + 1); };
    look();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => ro.disconnect();
  }, [natural, full, picture.path]);
  // At its own size the place that was pressed stays under the pointer's part of the window.
  useLayoutEffect(() => {
    const el = stage.current, at = press.current ?? { x: .5, y: 0 };
    press.current = null;
    if (el && full) { el.scrollLeft = at.x * el.scrollWidth - el.clientWidth / 2; el.scrollTop = at.y * el.scrollHeight - el.clientHeight / 2; }
  }, [full]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (full || e.metaKey || e.ctrlKey || e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    move(e.key === "ArrowLeft" ? before : after);
  };
  // The keyboard is on one of the buttons around the picture, so the arrows are heard in the whole dialog and not in the picture alone.
  const key = useRef(onKeyDown); key.current = onKeyDown;
  useEffect(() => {
    const heard = (e: KeyboardEvent) => { if (!e.defaultPrevented && e.target instanceof Element && (e.target === document.body || e.target.closest(".pic-large"))) key.current(e); };
    window.addEventListener("keydown", heard);
    return () => window.removeEventListener("keydown", heard);
  }, []);
  return (
    <Portal><Dialog class="pic-large" width={1200} title={name} label={name} onClose={onClose}
      sub={among.length > 1 && n >= 0 ? `${n + 1} of ${among.length}` : undefined}
      footer={<>
        <Button kind="ghost" icon="folder" onClick={() => { onClose(); mini.ui.openView({ app: "dev.mini.files", view: "main", params: { path: picture.path } }); }}>Show in Files</Button>
        {onChange && shown.kind === "ready" && shown.drawing && <Button icon="edit" onClick={() => onChange(picture)}>Change drawing</Button>}
        <span class="pic-large-space" />
        {larger && <Button onClick={() => setFull(!full)}>{full ? "Fit" : "Actual size"}</Button>}
        {among.length > 1 && <><IconButton icon="left" label="Previous picture" disabled={!before} onClick={() => move(before)} /><IconButton icon="right" label="Next picture" disabled={!after} onClick={() => move(after)} /></>}
      </>}>
      <div class="sr-only" role="status">{said}</div>
      <div ref={stage} class={`pic-stage${full ? " full" : ""}${larger ? " larger" : ""}`} {...(full ? { tabIndex: 0, role: "group", "aria-label": `${name} at actual size` } : {})}>
        {shown.kind === "ready" ? (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the button under it does the same from the keyboard
          <img src={src || undefined} style={full && shown.drawing ? { width: shown.w } : undefined} alt={name} draggable={false} onClick={(e) => {
            if (!larger) return;
            const r = e.currentTarget.getBoundingClientRect();
            press.current = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
            setFull(!full);
          }} />
        ) : shown.kind === "waiting" ? <Spinner /> : (
          <div class="pic-stage-gone"><Icon name="image" size={20} /><span>{shown.words}</span>{shown.retry && <Button size="sm" onClick={again}>Try again</Button>}</div>
        )}
      </div>
    </Dialog></Portal>
  );
}
