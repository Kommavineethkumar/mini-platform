// The picture of what is worked on, over the parts of the work: drawn with the board kit of this task, with the readings of its targets on
// the parts that show them. Each part can be pressed, to read all of it and to say something to the Agent about it.
import { IconButton, Pill } from "@mini/kit";
import { KINDS, stateWords, type CardFace } from "@mini/boardkit";
import { asImage, kitPicture, type Picture } from "@mini/boardkit/still";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { livePicture } from "../../../core/harness/picture";
import type { WorkState } from "../../../core/harness/types";
import { Card, type CardHost } from "./Cards";
import { useDark } from "./kitArt";

/** How large it stands on the canvas: its words are then as large as those of the cards under it. */
const SCALE = 0.74;

export function WorkPicture({ h, w }: { h: CardHost; w: WorkState }) {
  const dark = useDark(), [folded, setFolded] = useState(false), [open, setOpen] = useState<string>();
  const board = useMemo(() => livePicture(w), [w.picture, w.shows, w.targets]);
  const drawn = useMemo((): Picture | undefined => { try { return board && kitPicture(board, { ...board.kit, objects: w.kit?.objects ?? [] }, { dark, goal: false }); } catch { return undefined; } }, [board, w.kit, dark]);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) card.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [open]);
  if (!board || !drawn) return null;
  const parts = board.picture.parts, part = parts.find((p) => p.id === open), said = (id: string) => (w.talk ?? []).filter((t) => t.on === `part:${id}`).length, tag = (p: (typeof parts)[number]) => p.tag || board.kit?.words?.[p.kind] || KINDS[p.kind]?.tag || "Part";
  const spot = open ? drawn.spots?.get(open) : undefined;
  return (
    <section class="dk-picture" aria-label="What is worked on">
      <div class="dk-picture-top">
        <IconButton icon={folded ? "right" : "down"} size={12} label={folded ? "Show the picture of the work" : "Fold the picture of the work"} expanded={!folded} onClick={() => setFolded(!folded)} />
        <h2>{board.picture.title ?? "What is worked on"}</h2><span class="muted dk-small">{board.goal}</span>
      </div>
      {!folded && (
        <div class="dk-picture-row">
          <div class="dk-drawing" style={{ width: `${drawn.w * SCALE}px`, height: `${drawn.h * SCALE}px` }}>
            <img src={asImage(drawn)} width={drawn.w * SCALE} height={drawn.h * SCALE} alt={`${parts.map((p) => p.title).join(", ")}.`} draggable={false} />
            {parts.map((p) => { const b = drawn.spots?.get(p.id), n = said(p.id); return b && (
              <button key={p.id} type="button" class="dk-spot" aria-expanded={open === p.id} aria-label={[p.title, p.value, p.note, n ? `${n} said here` : ""].filter(Boolean).join(". ")}
                style={{ left: `${b.x * SCALE}px`, top: `${b.y * SCALE}px`, width: `${b.w * SCALE}px`, height: `${(b.h + 5) * SCALE}px` }} onClick={() => setOpen(open === p.id ? undefined : p.id)}>
                {n > 0 && <span class="dk-spot-n" aria-hidden="true">{n}</span>}
              </button>); })}
          {part && spot && (
              <div class="dk-part-card" ref={card} style={{ left: `${Math.max(0, Math.min(spot.x * SCALE, drawn.w * SCALE - 262))}px`, top: `${(spot.y + spot.h) * SCALE + 12}px` }}>
                <Card key={part.id} h={h} id={`part:${part.id}`} kind={tag(part)} title={part.title} say tools={<>{part.state && <Pill>{stateWords({ ...part, as: "part" } as CardFace)}</Pill>}<IconButton icon="x" size={11} label={`Close ${part.title}`} onClick={() => setOpen(undefined)} /></>}>
                  <h3 class="dk-title">{part.title}</h3>
                  {part.value && <p><b>{part.value}</b></p>}
                  {part.note && <p>{part.note}</p>}
                  {Object.entries(part.facts ?? {}).map(([k, v]) => <div key={k} class="dk-bar-top"><span class="muted">{k}</span><b>{v}</b></div>)}
                  {part.why && <p class="muted dk-small">{part.why}</p>}
                  {part.source && <p class="muted dk-small">From {part.source}</p>}
                </Card>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
