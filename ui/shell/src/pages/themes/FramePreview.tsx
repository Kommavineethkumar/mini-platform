// One theme pack as a person would see it: the shell's own page, loaded in an iframe at the size of their window and scaled
// down to a card. The iframe is the real thing (state/packPreview.ts), so the pack's frame has its real `:root` and width and
// nothing is rescoped. The preview never takes a click or a key: it is a picture of the pack, not a copy of the app.
import { useEffect, useRef, useState } from "preact/hooks";
import type { PreviewMode } from "../../state/packPreview";
import { packStrength, type PackStrength } from "../../state/packStrength";
import "./themes.css";

/** The gap between two neighbouring windows in the gallery's row, in pixels. */
export const PREVIEW_GAP = 48;

export interface FramePreviewProps {
  packId: string;
  mode: PreviewMode;
  /** How much the window is scaled down, at most 1. */
  scale: number;
  /** Where the window stands in the row: the one in the middle, or its neighbour on either side. */
  offset: -1 | 0 | 1;
  /** The pack's name: what the iframe is called for a screen reader. */
  title: string;
  /** What a click on a neighbour does; the one in the middle takes no click. */
  onPick?: () => void;
}

/** The size of the window the preview imitates. Follows a resize one frame later, and a burst of resizes counts once. */
export function useWindowSize(): { w: number; h: number } {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setSize({ w: window.innerWidth, h: window.innerHeight }));
    };
    window.addEventListener("resize", on);
    return () => { window.removeEventListener("resize", on); cancelAnimationFrame(raf); };
  }, []);
  return size;
}

export function FramePreview({ packId, mode, scale, offset, title, onPick }: FramePreviewProps) {
  const { w, h } = useWindowSize();
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  // The first mode goes in the address, so the page never shows the wrong one first; later ones arrive as a message, not a reload.
  const first = useRef(mode);
  const strength = packStrength.value;
  const firstStrength = useRef(strength);
  const tell = (m: PreviewMode) => {
    frame.current?.contentWindow?.postMessage({ type: "mini-preview-mode", mode: m }, window.location.origin);
  };
  const tellStrength = (v: PackStrength) => {
    frame.current?.contentWindow?.postMessage({ type: "mini-preview-strength", strength: v }, window.location.origin);
  };
  useEffect(() => { if (loaded.current) tell(mode); }, [mode]);
  useEffect(() => { if (loaded.current) tellStrength(strength); }, [strength]);
  const width = w * scale;
  const step = width + PREVIEW_GAP;
  const src = `${window.location.pathname}?${new URLSearchParams({ preview: packId, mode: first.current, strength: firstStrength.current })}`;
  return (
    <div class="th-win" data-preview-box data-offset={offset} data-pack={packId}
      aria-hidden={offset !== 0 ? "true" : undefined}
      style={{ width, height: h * scale, left: `calc(50% - ${width / 2}px)`, transform: `translateX(${offset * step}px)` }}>
      <iframe ref={frame} class="th-frame" src={src} title={title} tabIndex={-1} inert loading="eager"
        style={{ width: w, height: h, transform: `scale(${scale})` }}
        onLoad={() => { loaded.current = true; tell(mode); tellStrength(strength); }} />
      {offset !== 0 && onPick && <button type="button" class="th-pick" tabIndex={-1} aria-label={`Show ${title}`} onClick={onPick} />}
    </div>
  );
}
