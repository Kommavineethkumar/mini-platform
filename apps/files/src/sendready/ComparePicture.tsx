// Pictures ready to send (Labs): one picture beside its copy, and what became of what it said.
import { Button, Icon, IconButton, Sheet } from "@mini/kit";
import { formatBytes } from "../core";
import { kindOf } from "./blocks";
import { CompareStage } from "./CompareStage";
import type { Outcome } from "./plan";
import type { Chosen } from "./useWork";

const blob = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: `image/${kindOf(bytes) ?? "jpeg"}` });

export function ComparePicture({ picture, made, said, dated, place, original, copy, onBack, onClose, onBefore, onNext }: {
  picture: Chosen; made: Extract<Outcome, { made: unknown }>["made"];
  /** What the original gives away, or nothing. */
  said: string;
  /** The copy keeps the date. */
  dated: boolean;
  /** "2 of 6", or nothing for one alone. */
  place: string;
  original: () => Promise<Uint8Array>; copy: () => Promise<Uint8Array>;
  onBack: () => void; onClose: () => void; onBefore?: () => void; onNext?: () => void;
}) {
  return <Sheet title={picture.name} sub={`${formatBytes(picture.size)} becomes ${formatBytes(made.size)}`} width={960} scrim onClose={onClose} footer={<>
    <Button icon="left" onClick={onBack}>Back</Button><span class="toolbar-grow" />
    {place && <span class="ready-place"><IconButton icon="left" label="Picture before" disabled={!onBefore} onClick={onBefore} /><span class="num">{place}</span><IconButton icon="right" label="Next picture" disabled={!onNext} onClick={onNext} /></span>}
  </>}>
    <CompareStage name={picture.name} words={{ whole: "Whole picture", close: "Real size", both: "The two pictures" }} open={async () => { const was = blob(await original()); return { was, now: blob(await copy()) }; }} />
    <div class="ready-told">
      {said && <p class="ready-was"><b>The original</b> {said}.</p>}
      <p class="ready-out"><Icon name="check" size={15} />{said ? dated ? "The copy says only the date." : "The copy says none of it." : "Neither says anything about you."} {made.how === "private" ? "Not one dot of the picture changed." : `It is ${made.w.toLocaleString("en-US")} × ${made.h.toLocaleString("en-US")}.`}</p>
    </div>
  </Sheet>;
}
