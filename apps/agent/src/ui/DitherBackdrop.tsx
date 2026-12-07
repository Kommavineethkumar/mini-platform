// The Agent's artwork: sunlight falling through a forest canopy behind the chat, and the small ocean orb on the hero
// card. Both are ordered-dithered (8×8 Bayer) onto a small palette and painted once: the backdrop again only when the
// pane changes size, so an idle view costs nothing. Where a 2D canvas is not available the CSS gradients behind the
// canvases (agent.css, `.ag-dither` and `.hero-orb`) stand in. They also stand in while the painters (`ditherArt.ts`,
// loaded once a real 2D canvas exists) arrive, and for good if that load fails.
import { useEffect, useRef } from "preact/hooks";
import type { DitherVariant } from "./ditherArt";

export type { DitherVariant };

type DitherArt = typeof import("./ditherArt");

/** One art pixel covers this many CSS pixels; the canvas is scaled up with `image-rendering: pixelated`. */
export const DITHER_CELL = 4;

/** The painters once loaded, so later mounts paint straight away. */
let art: DitherArt | null = null;
/** The painters' import in flight; shared by every canvas waiting on it, and forgotten if it fails so a later mount tries again. */
let artLoad: Promise<DitherArt> | null = null;

function loadArt(): Promise<DitherArt> {
  if (!artLoad) {
    artLoad = import("./ditherArt").then(
      (loaded) => {
        art = loaded;
        return loaded;
      },
      (error: unknown) => {
        artLoad = null;
        throw error;
      },
    );
  }
  return artLoad;
}

/**
 * Draw with the painters: now if they are loaded, else once they arrive, unless `live()` says the canvas has gone by
 * then. A failed load draws nothing and leaves the CSS gradient.
 */
function withArt(live: () => boolean, draw: (loaded: DitherArt) => void): void {
  if (art) {
    draw(art);
    return;
  }
  loadArt().then(
    (loaded) => {
      if (live()) draw(loaded);
    },
    () => {
      // the painters did not load: the CSS gradient stays, and the next mount tries again
    },
  );
}

/** How long the pane's size must hold still before the backdrop is painted again. */
const RESIZE_SETTLE_MS = 120;

/** Bounded cache of rendered backdrops per `(variant, cols, rows)` so toggling hero↔thread is instant. */
const ditherCache = new Map<string, ImageData>();
const MAX_DITHER_CACHE = 4;

export function DitherBackdrop({ variant }: { variant: DitherVariant }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const variantRef = useRef(variant);
  const paintedRef = useRef("");
  const paintRef = useRef<(() => void) | null>(null);
  variantRef.current = variant;
  useEffect(() => {
    const canvas = ref.current;
    const host = canvas?.parentElement;
    if (!canvas || !host) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      // no canvas here: the CSS gradient stays
    }
    if (!ctx) return;
    const pen = ctx;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sizes: ResizeObserver | undefined;
    withArt(() => live, ({ paintDither }) => {
      const paint = () => {
        if (!live) return;
        const cols = Math.ceil(host.clientWidth / DITHER_CELL), rows = Math.ceil(host.clientHeight / DITHER_CELL);
        // The variant at paint time: a change while the painters loaded is painted, not the one at mount.
        const curVariant = variantRef.current;
        const key = `${curVariant}:${cols}x${rows}`;
        if (!cols || !rows || paintedRef.current === key) return;
        paintedRef.current = key;
        if (canvas.width !== cols) canvas.width = cols;
        if (canvas.height !== rows) canvas.height = rows;
        let image = ditherCache.get(key);
        if (!image) {
          image = pen.createImageData(cols, rows);
          paintDither(image.data, cols, rows, curVariant);
          if (ditherCache.size >= MAX_DITHER_CACHE) {
            const oldest = ditherCache.keys().next().value;
            if (oldest !== undefined) ditherCache.delete(oldest);
          }
          ditherCache.set(key, image);
        }
        pen.putImageData(image, 0, 0);
      };
      paintRef.current = paint;
      paint();
      if (typeof ResizeObserver === "undefined") return;
      // A resize repaints once the size has settled (the canvas stretches until then); nothing else ever wakes this up.
      sizes = new ResizeObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(paint, RESIZE_SETTLE_MS);
      });
      sizes.observe(host);
    });
    return () => {
      live = false;
      paintRef.current = null;
      sizes?.disconnect();
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    paintRef.current?.();
  }, [variant]);
  return <div class={`ag-dither ${variant}`} aria-hidden="true" data-mini-region="off"><canvas ref={ref} /></div>;
}

// ---------------------------------------------------------------- the hero orb

/** The orb is this many art pixels across; its canvas is drawn at `.hero-orb`'s size. */
export const ORB_SIZE = 30;

/** The agent's mark on the hero card. Without a 2D canvas the CSS gradient of `.hero-orb` is what shows. */
export function HeroOrb() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      // no canvas here: the CSS gradient stays
    }
    if (!ctx) return;
    const pen = ctx;
    let live = true;
    withArt(() => live, ({ paintOrb }) => {
      const image = pen.createImageData(ORB_SIZE, ORB_SIZE);
      paintOrb(image.data, ORB_SIZE);
      pen.putImageData(image, 0, 0);
    });
    return () => {
      live = false;
    };
  }, []);
  return <span class="hero-orb" aria-hidden="true"><canvas ref={ref} width={ORB_SIZE} height={ORB_SIZE} /></span>;
}
