// A PDF's cover: its first page (covers.ts), or, until there is a picture and for a PDF that has none, a sheet of paper with its title
// in a colour of its own. Asks for the picture when it comes into sight.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Covers } from "./covers";
import { HUES } from "./model";

/** The same colour for the same PDF, always. */
export function hueOf(path: string): (typeof HUES)[number] {
  let h = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.charCodeAt(i), 0x01000193);
  return HUES[(h >>> 0) % HUES.length] ?? HUES[0];
}

export function Cover({ path, title, covers, small }: { path: string; title: string; covers: Covers | null; /** In a row of a list: too small for words. */ small?: boolean }) {
  const el = useRef<HTMLSpanElement>(null), [, paint] = useState(0);
  useEffect(() => {
    if (!covers) return;
    const off = covers.listen(path, () => paint((n) => n + 1)), box = el.current;
    if (typeof IntersectionObserver === "undefined" || !box) { covers.want(path); return off; }
    const eye = new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) { covers.want(path); eye.disconnect(); } }, { rootMargin: "240px" });
    eye.observe(box);
    return () => { off(); eye.disconnect(); };
  }, [covers, path]);
  const picture = covers?.at(path);
  return (
    <span ref={el} class="cover" data-hue={picture ? undefined : hueOf(path)} data-small={small ? "" : undefined} aria-hidden="true">
      {picture ? <img src={picture.src} alt="" draggable={false} decoding="async" /> : <span class="cover-paper">{!small && <span dir="auto">{title}</span>}</span>}
    </span>
  );
}
