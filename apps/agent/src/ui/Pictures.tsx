// The pictures of a message: small in the message, and each opens large. A screenshot shown 140 px high said that one was sent, and
// nothing of what is in it.
import { useState } from "preact/hooks";
import { imageSrc } from "./images";
import { lazyModule } from "./lazy";

export interface Picture { label: string; src: string }

interface MaybePicture { kind: string; label: string; mediaType?: string; data?: string }
export const picturesOf = (list: readonly MaybePicture[]): Picture[] => list.flatMap((a) => { const src = imageSrc(a); return src ? [{ label: a.label, src }] : []; });

const LazyLargePicture = lazyModule(() => import("./LargePicture").then((m) => m.LargePicture));

/** Opens one of `pictures` large: what to call with its place, and what to draw. */
export function useLargePicture(pictures: readonly Picture[]) {
  const [at, setAt] = useState<number>();
  const large = at !== undefined && pictures[at] ? <LazyLargePicture pictures={pictures} at={at} onMove={setAt} onClose={() => setAt(undefined)} /> : null;
  return { open: setAt, large };
}

export function SentPictures({ attachments }: { attachments: readonly MaybePicture[] }) {
  const pictures = picturesOf(attachments);
  const { open, large } = useLargePicture(pictures);
  if (!pictures.length) return null;
  return (
    <div class="att-imgs">
      {pictures.map((p, i) => (
        <button key={i} type="button" class="att-img-open" aria-label={`Show ${p.label} large`} title={p.label} onClick={() => open(i)}>
          <img class="att-img" src={p.src} alt={p.label} loading="lazy" draggable={false} />
        </button>
      ))}
      {large}
    </div>
  );
}
