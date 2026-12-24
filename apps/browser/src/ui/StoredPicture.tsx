import { useEffect, useState } from "preact/hooks";
import { loadPicture, pictureNow } from "../collections";
import type { CardPicture } from "../core/collections";

/** A card's small picture: read when it is first drawn, a quiet surface until then and when there is none. Decoration: the name beside it says what it is. */
export function StoredPicture({ pic, class: cls }: { pic: CardPicture; class?: string }) {
  const [src, setSrc] = useState<string | undefined>(() => pictureNow(pic.id));
  useEffect(() => {
    let here = true;
    setSrc(pictureNow(pic.id));
    void loadPicture(pic.id).then((data) => { if (here) setSrc(data ?? undefined); });
    return () => { here = false; };
  }, [pic.id]);
  return src ? <img class={cls} src={src} alt="" width={pic.w} height={pic.h} draggable={false} decoding="async" /> : <span class={cls} aria-hidden="true" />;
}
