// Clear out copies (Labs): a picture of a set, read when it comes near the view.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { MAX_PICTURE_BYTES } from "../previews/pictures";
import { usePicture } from "../previews/usePicture";
import type { CopyFile } from "./which";

export function PictureTile({ file }: { file: CopyFile }) {
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver !== "function");
  useEffect(() => {
    if (near || !box.current) return;
    const seen = new IntersectionObserver((all) => { if (all.some((one) => one.isIntersecting)) setNear(true); }, { rootMargin: "200px" });
    seen.observe(box.current);
    return () => seen.disconnect();
  }, [near]);
  const [state, undrawable] = usePicture(near && file.size <= MAX_PICTURE_BYTES ? file.path : null, file.size, { small: true });
  return <span ref={box} class="copies-pic" aria-hidden="true">
    {state.kind === "ready" ? <img src={state.url} alt="" draggable={false} decoding="async" onError={undrawable} /> : <Icon name="image" size={18} />}
  </span>;
}
