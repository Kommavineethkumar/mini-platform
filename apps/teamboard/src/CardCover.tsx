// A cover drawn (covers.ts): the band on a card, and the larger one at the top of an open task.
import { createContext } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { colorHue } from "./core";
import { coverWords, type Cover, type CoverEntry } from "./covers";
import "./covers.css";

/** The covers of the board, by task, for its cards. */
export const CoverBy = createContext<ReadonlyMap<string, CoverEntry>>(new Map());

/** The colour, pattern or picture, filling the box it is in. What it is in words stands beside it, so it is hidden from a screen reader. */
export function CoverArt({ cover }: { cover: Cover }) {
  const src = cover.kind === "picture" ? cover.src : "", [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  if (cover.kind === "paint") return <span class="cv-art" aria-hidden="true" data-pattern={cover.pattern} style={{ "--cv-hue": colorHue(cover.color) } as Record<string, string>} />;
  if (broken) return <span class="cv-art cv-broken" aria-hidden="true" title="This picture cannot be shown"><Icon name="image" size={16} /></span>;
  return <img class="cv-art" src={src} alt="" aria-hidden="true" decoding="async" draggable={false} data-part={cover.part} onError={() => setBroken(true)} />;
}

/** The band across the top of a card. */
export function CardCover({ taskId }: { taskId: string }) {
  const cover = useContext(CoverBy).get(taskId);
  return cover ? <span class="t-cover" data-kind={cover.kind}><CoverArt cover={cover} /></span> : null;
}
/** What the cover is, for a screen reader: after everything else the card says, so that its title comes first. */
export function CardCoverWords({ taskId }: { taskId: string }) {
  const cover = useContext(CoverBy).get(taskId);
  return cover ? <span class="sr-only">. {coverWords(cover)}</span> : null;
}
