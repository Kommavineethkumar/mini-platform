// The picture of a post on the front page and on a card. Its place is there from the start, so nothing jumps; it is asked for only once
// it stays near the view for a moment, and when it does not come, the first letter of its site stands there instead.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { keptPicture } from "../../api";
import { loadPicture } from "../../view/pictures";

/** Asked for this far before it comes into sight, and not while it only flies past. */
const NEAR = "400px 0px", STAYS_MS = 120;
/** The longest side of a picture on a card: about 360 px wide on a screen with two pixels to each. */
const CARD_SIDE = 720;
/** One that did not come is not asked for again at once, however often the page is drawn. */
const AGAIN_MS = 5 * 60_000;
const failed = new Map<string, number>();

interface Got { src: string; /** Too small for its place: it is not blown up. */ small?: boolean }
async function get(src: string, big: boolean, kept?: { page: string; n: number }): Promise<Got | null> {
  const own = kept ? await keptPicture(kept.page, kept.n) : null;
  if (own) return { src: own };
  if (navigator.onLine === false || Date.now() - (failed.get(src) ?? 0) < AGAIN_MS) return null;
  const p = await loadPicture(src, big ? undefined : CARD_SIDE).catch(() => null);
  if (p) { failed.delete(src); return { src: p.src, small: p.w < (big ? 480 : 200) || p.w > p.h * 3.2 }; }
  failed.set(src, Date.now());
  return null;
}

export interface ShotProps {
  src: string;
  /** The name of the site, for the letter. */
  site: string;
  big?: boolean;
  /** Kept with a saved copy of the post: shown without asking the site, and without a connection. */
  kept?: { page: string; n: number } | undefined;
  /** The whole of it matters: the cover of a show. */
  whole?: boolean;
  offline: boolean;
}
export function Shot({ src, site, big = false, kept, whole, offline }: ShotProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [got, setGot] = useState<Got | null | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver !== "function") { setNear(true); return; }
    let t: ReturnType<typeof setTimeout> | undefined;
    const seen = new IntersectionObserver((all) => {
      clearTimeout(t);
      if (all.at(-1)?.isIntersecting) t = setTimeout(() => { setNear(true); seen.disconnect(); }, STAYS_MS);
    // The list scrolls inside the window: without it as the root, its edge would be where "near" ends.
    }, { root: el.closest(".scroll"), rootMargin: NEAR });
    seen.observe(el);
    return () => { clearTimeout(t); seen.disconnect(); };
  }, []);
  useEffect(() => {
    if (!near || got) return;
    let live = true;
    void get(src, big, kept).then((p) => { if (live) setGot(p); }, () => { if (live) setGot(null); });
    return () => { live = false; };
    // Asked again when the connection is back.
  }, [near, src, offline, kept?.page, kept?.n]);
  return (
    <span ref={ref} class="shot" data-state={got ? "here" : got === null ? "none" : "coming"} data-whole={whole || got?.small ? "" : undefined} aria-hidden="true">
      {got ? <img src={got.src} alt="" decoding="async" draggable={false} onError={() => setGot(null)} /> : got === null && <span class="shot-letter">{[...site.trim()][0]?.toLocaleUpperCase() ?? ""}</span>}
    </span>
  );
}
/** For tests: as when Articles is opened anew. */
export const forgetFailed = (): void => failed.clear();
