// One picture in an article. Its place is kept before it loads, so the words under it do not jump. It loads when it is near.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { keptPicture } from "../api";
import type { Block } from "../core/types";
import { loadPicture } from "../view/pictures";

type Img = Extract<Block, { t: "img" }>;
interface Got { src: string; w?: number; h?: number }

/** A picture kept with the page first; else from its address, through the host. Null: a counter pixel, or it could not be read. */
async function fetchPicture(block: Img, pageId?: string): Promise<Got | null> {
  const kept = pageId !== undefined && block.pic !== undefined ? await keptPicture(pageId, block.pic) : null;
  return kept ? { src: kept, ...(block.w && block.h ? { w: block.w, h: block.h } : {}) } : loadPicture(block.src);
}

export function Picture({ block, pageId, shape }: { block: Img; pageId?: string; /** Drawn in this shape, cut at its edges, as wide as the text. */ shape?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [got, setGot] = useState<Got | null | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver !== "function") { setNear(true); return; }
    const seen = new IntersectionObserver((all) => { if (all.some((e) => e.isIntersecting)) { setNear(true); seen.disconnect(); } }, { rootMargin: "900px 0px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let live = true;
    fetchPicture(block, pageId).then((p) => { if (live) setGot(p); }, () => { if (live) setGot(null); });
    return () => { live = false; };
  }, [near, block.src, block.pic, pageId]);

  if (got === null && !block.alt && !block.caption) return null;
  const w = got?.w ?? block.w, h = got?.h ?? block.h;
  return (
    <figure ref={ref} class="pic" data-state={got ? "here" : got === null ? "none" : "coming"}>
      {got === null
        ? <p class="pic-none">{block.alt ? `Picture not shown: ${block.alt}` : "Picture not shown"}</p>
        : (
          <span class="pic-frame" style={{ aspectRatio: shape ?? (w && h ? `${w} / ${h}` : "3 / 2"), ...(w && !shape ? { maxWidth: `${w}px` } : {}) }}>
            {got && <img src={got.src} alt={block.alt} width={w} height={h} decoding="async" />}
          </span>
        )}
      {block.caption && <figcaption dir="auto">{block.caption}</figcaption>}
    </figure>
  );
}
