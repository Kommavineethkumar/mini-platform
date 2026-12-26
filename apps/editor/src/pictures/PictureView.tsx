// A picture to look at: whole or close, moved with the pointer or the keys, on a ground that shows its see-through parts, and on
// to the next one of its folder. One bar under it says what it is and has every one of these to press.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { Button, Empty, Icon, IconButton, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import { Divider } from "../beside/Divider";
import type { Beside } from "../beside/useBeside";
import { toHostPath } from "../paths";
import { type Box, fitScale, type Ground, kindName, type Look, movedBy, percent, placed, sizeName, stepFrom, WHOLE, zoomedTo } from "./model";
import { type Source, useFilePicture, useSvgPicture } from "./source";
import type { Pictures } from "./usePictures";
import "./pictures.css";

const MOVE = 80, FOLLOW_MS = 120;
const GROUNDS: { ground: Ground; name: string }[] = [{ ground: "checks", name: "Checked ground" }, { ground: "light", name: "Light ground" }, { ground: "dark", name: "Dark ground" }];
/** The ground is dark, so what takes the colour of the words is drawn light. The checks go with the look the Editor has. */
const onDark = (ground: Ground): boolean => ground === "dark" || (ground === "checks" && document.documentElement.classList.contains("dark"));
/** The next picture was asked for from the keyboard: it takes the keys on. */
let goOn = false;

function Stage({ name, path, source, pictures, retry, line, note }: { name: string; path: string; source: Source; pictures: Pictures; retry?: () => void; /** Go to a line of the text beside it. */ line?: (n: number) => void; note?: ComponentChildren }) {
  const root = useRef<HTMLElement>(null), [box, setBox] = useState<Box>({ w: 0, h: 0 }), [own, setOwn] = useState<{ url: string; box: Box }>(), [bad, setBad] = useState(""), [look, setLook] = useState<Look>(WHOLE), [held, setHeld] = useState(false);
  const { ground, around } = pictures, at = around.list.indexOf(path), many = around.list.length > 1 && at >= 0;
  const now = source.kind === "ready" ? source.now : undefined, pic = now?.box ?? (own && own.url === now?.url ? own.box : undefined), grows = !!now?.grows;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => setBox((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    if (goOn) { goOn = false; el.focus({ preventScroll: true }); }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => { setLook(WHOLE); setBad(""); }, [path]);
  const fit = pic ? fitScale(pic, box, grows) : 0, scale = look.scale || fit, spot = pic && fit ? placed(look, pic, box, fit) : undefined, larger = !!spot && (spot.w > box.w + 1 || spot.h > box.h + 1);
  const to = (s: number, on?: { x: number; y: number }) => { if (pic) setLook((was) => zoomedTo(was, s, pic, box, fit, on)); };
  const move = (dx: number, dy: number) => { if (pic) setLook((was) => movedBy(was, dx, dy, pic, box, fit)); };
  const step = (dir: 1 | -1) => { const next = many ? around.list[(at + dir + around.list.length) % around.list.length] : undefined; if (next) { goOn = !!root.current?.closest(".pic")?.contains(document.activeElement); pictures.show(path, next); } };
  const flip = (on?: { x: number; y: number }) => { if (look.scale) setLook(WHOLE); else to(Math.abs(fit - 1) < 0.01 ? 2 : 1, on); };
  const live = useRef({ to, move, scale, larger });
  live.current = { to, move, scale, larger };
  const inBox = (e: { clientX: number; clientY: number }) => { const b = root.current?.getBoundingClientRect(); return { x: e.clientX - (b?.left ?? 0), y: e.clientY - (b?.top ?? 0) }; };
  // Heard without waiting (not passive), so a pinch makes the picture larger and not the whole window.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const { to, move, scale, larger } = live.current;
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); to(scale * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.012), inBox(e)); }
      else if (larger) { e.preventDefault(); move(e.shiftKey && !e.deltaX ? -e.deltaY : -e.deltaX, e.shiftKey && !e.deltaX ? 0 : -e.deltaY); }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  /** One finger or the mouse moves it, two make it larger. */
  const touch = useRef(new Map<number, { x: number; y: number }>());
  const moved = (e: PointerEvent) => {
    const was = touch.current.get(e.pointerId), is = inBox(e);
    if (!was) return;
    const other = [...touch.current].find(([id]) => id !== e.pointerId)?.[1];
    touch.current.set(e.pointerId, is);
    if (!other) { move(is.x - was.x, is.y - was.y); return; }
    const far = (p: { x: number; y: number }) => Math.max(8, Math.hypot(p.x - other.x, p.y - other.y));
    to(live.current.scale * (far(is) / far(was)), { x: (is.x + other.x) / 2, y: (is.y + other.y) / 2 });
  };
  const let_ = (e: PointerEvent) => { touch.current.delete(e.pointerId); if (!touch.current.size) setHeld(false); };
  const key = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const way = ({ ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[e.key];
    if (way && larger) move(way[0] * MOVE, way[1] * MOVE);
    else if (many && (e.key === "ArrowRight" || e.key === "PageDown" || e.key === "ArrowLeft" || e.key === "PageUp")) step(e.key === "ArrowRight" || e.key === "PageDown" ? 1 : -1);
    else if (e.key === "+" || e.key === "=") to(stepFrom(scale, 1));
    else if (e.key === "-" || e.key === "_") to(stepFrom(scale, -1));
    else if (e.key === "0") setLook(WHOLE);
    else if (e.key === "1") to(1);
    else if (e.key === "b" || e.key === "B") pictures.setGround(GROUNDS[(GROUNDS.findIndex((g) => g.ground === ground) + 1) % GROUNDS.length]?.ground ?? "checks");
    else return;
    e.preventDefault();
  };
  const failed = source.kind === "failed" ? source.why : bad && bad === now?.url ? "The file may be damaged, or of a kind that can't be drawn here." : "";
  const says = [pic ? `${Math.round(pic.w * 10) / 10} × ${Math.round(pic.h * 10) / 10}` : "", kindName(name), now?.bytes === undefined ? "" : sizeName(now.bytes)].filter(Boolean);
  return <div class="pic">
    {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the picture is moved and made larger with the keys */}
    <section ref={root} class={`pic-stage on-${ground}${larger ? " larger" : ""}${held ? " held" : ""}`} aria-label={`Picture ${name}`} tabIndex={0} onKeyDown={key}
      onPointerDown={(e) => { if (e.button || !spot || (e.target as Element).closest("button")) return; e.currentTarget.setPointerCapture?.(e.pointerId); touch.current.set(e.pointerId, inBox(e)); setHeld(true); }}
      onPointerMove={moved} onPointerUp={let_} onPointerCancel={let_} onDblClick={(e) => { if (spot && !(e.target as Element).closest("button")) flip(inBox(e)); }}>
      {failed ? <div class="center pic-none"><Empty icon="image" title={source.kind === "failed" && !retry ? "Nothing to draw yet" : "This picture can't be shown"} sub={failed}
        action={retry && <span class="pic-acts">{source.kind === "failed" && source.may && <Button size="sm" icon="refresh" onClick={retry}>Try again</Button>}<Button size="sm" icon="folder" onClick={() => void mini.intents.send({ intent: "show.file", data: { path: toHostPath(path) } }).catch(() => {})}>Show in Files</Button></span>} /></div>
        : now ? <img key={retry ? now.url : "live"} src={now.url} alt={name} draggable={false} class={`${spot ? "in" : ""}${!grows && scale >= 3 ? " dots" : ""}`} style={spot ? { left: `${spot.left}px`, top: `${spot.top}px`, width: `${spot.w}px`, height: `${spot.h}px` } : undefined}
          onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; setOwn({ url: now.url, box: { w: Math.max(1, w), h: Math.max(1, h) } }); setBad(""); }} onError={() => setBad(now.url)} />
          : <span class="pic-wait"><Spinner size={18} label={`Reading ${name}`} /></span>}
      {source.kind === "ready" && source.wrong && <p class="pic-wrong" role="status"><Icon name="info" size={13} /><span>{source.wrong.line ? <>Not finished near {line ? <button type="button" onClick={() => line(source.wrong?.line ?? 1)}>line {source.wrong.line}</button> : `line ${source.wrong.line}`}. This is the last drawing.</> : "Not a whole drawing now. This is the last one."}</span></p>}
    </section>
    <div class="pic-bar" role="toolbar" aria-label="Picture">
      {many && <span class="pic-set">
        <IconButton icon="left" size={14} label="Previous picture in this folder" onClick={() => step(-1)} />
        <span class="pic-n">{at + 1} of {around.list.length}</span>
        <IconButton icon="right" size={14} label="Next picture in this folder" onClick={() => step(1)} />
      </span>}
      <span class="pic-says">{says.map((s) => <span key={s}>{s}</span>)}{note}</span>
      <span class="pic-set pic-zoom">
        <IconButton icon="minus" size={14} label="Smaller" shortcut="-" disabled={!spot} onClick={() => to(stepFrom(scale, -1))} />
        <button type="button" class="pic-percent" disabled={!spot} title={look.scale ? "Show all of it (0)" : "Actual size (1)"} aria-label={`${percent(scale)}. ${look.scale ? "Show all of it" : "Actual size"}`} onClick={() => flip()}>{spot ? percent(scale) : ""}</button>
        <IconButton icon="plus" size={14} label="Larger" shortcut="+" disabled={!spot} onClick={() => to(stepFrom(scale, 1))} />
        <IconButton icon="fit" size={14} label="Show all of it" shortcut="0" active={!look.scale} disabled={!spot} onClick={() => setLook(WHOLE)} />
        <button type="button" class="pic-one" aria-pressed={!!look.scale && Math.abs(scale - 1) < 0.005} disabled={!spot} title="Actual size (1)" aria-label="Actual size" onClick={() => to(1)}>1:1</button>
      </span>
      <fieldset class="pic-grounds"><legend class="sr-only">Ground</legend>
        {GROUNDS.map((g) => <button key={g.ground} type="button" class={`on-${g.ground}`} aria-pressed={ground === g.ground} aria-label={g.name} title={`${g.name} (B)`} onClick={() => pictures.setGround(g.ground)} />)}
      </fieldset>
    </div>
  </div>;
}

/** A picture file, in place of the text. */
export function FilePicture({ path, name, stamp, pictures }: { path: string; name: string; stamp: number; pictures: Pictures }) {
  const { again, ...source } = useFilePicture(path, stamp, onDark(pictures.ground));
  return <div class="ed-pane"><Stage name={name} path={path} source={source} pictures={pictures} retry={again} /></div>;
}

/** An SVG as its text draws it now, alone or beside its code. */
export function SvgPicture({ path, name, view, beside, side, pictures }: { path: string; name: string; view: () => EditorView | null; beside: Beside; /** Beside its code. */ side: boolean; pictures: Pictures }) {
  const [doc, setDoc] = useState<Text | undefined>(() => view()?.state.doc), source = useSvgPicture(doc?.toString() ?? "", onDark(pictures.ground));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => { timer = undefined; setDoc(view()?.state.doc); };
    read();
    const off = beside.onEdit(() => { timer ??= setTimeout(read, FOLLOW_MS); });
    return () => { off(); clearTimeout(timer); };
  }, [path]);
  const line = (n: number) => { const v = view(); if (!v) return; const at = v.state.doc.line(Math.min(n, v.state.doc.lines)).from; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); };
  return <>
    {side && <Divider beside={pictures} label="Width of the text" sides={["Text", "drawing"]} />}
    <div class={side ? "ed-pane beside-page" : "ed-pane"}><Stage name={name} path={path} source={source} pictures={pictures} {...(side ? { line } : {})} /></div>
  </>;
}
