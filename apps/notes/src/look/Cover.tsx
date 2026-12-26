// A cover as it is drawn anywhere: a colour, a gradient or a pattern by its name (look.css), or a picture of the workspace with
// the part of it that was chosen. It says nothing by itself; what stands on it or beside it does.
import { useRef } from "preact/hooks";
import { Icon } from "@mini/kit";
import { useNear } from "../pictures/shown";
import { isPictureCover } from "./model";
import { useThumb } from "./thumbs";
import "./look.css";

export function Cover({ cover, at = 50, class: extra = "" }: { cover: string; at?: number | undefined; class?: string }) {
  if (isPictureCover(cover)) return <PictureCover path={cover} at={at} class={extra} />;
  return <span class={`look-cover ${extra}`} data-cover={cover} aria-hidden="true" />;
}

function PictureCover({ path, at, class: extra }: { path: string; at: number; class: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const shown = useThumb(path, useNear(box));
  return (
    <span ref={box} class={`look-cover look-picture ${shown.kind} ${extra}`} aria-hidden="true" title={shown.kind === "gone" ? shown.words : undefined}>
      {shown.kind === "ready" ? <img src={shown.url} alt="" draggable={false} decoding="async" style={{ objectPosition: `50% ${at}%` }} /> : shown.kind === "gone" && <Icon name="image" size={14} />}
    </span>
  );
}
