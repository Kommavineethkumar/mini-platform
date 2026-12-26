// Crop and resize a picture (Labs): what is chosen beside the picture. Shape, size, and how the copy is written.
import { useEffect, useState } from "preact/hooks";
import { Button, Disclosure, Icon, NumberField, Radio, Segmented } from "@mini/kit";
import { dimsWords, FORMAT_WORDS, LEAST, outSize, ratioOf, setShape, SMALL, typeCrop, viewOf, WEB, type Dims, type Edit, type Format, type Quality, type Rect, type Shape, type Size } from "./model";

/** A number that is typed: what is in the field stays as typed until it is left, and counts as soon as it can. */
function Num({ label, value, least, most, turn, onType, over }: { label: string; value: number; least: number; most: number; /** Counts up when the edit was changed from elsewhere (Undo). */ turn: number; onType: (v: number) => void; /** Said while more than `most` is typed. */ over?: string }) {
  const [typed, setTyped] = useState<number | null>();
  useEffect(() => setTyped(undefined), [turn]);
  return <div class="pe-num" onFocusOut={() => setTyped(undefined)}>
    <NumberField label={label} unit="px" min={least} max={most} step={1} value={typed === undefined ? value : typed} hint={over && typed && typed > most ? over : undefined}
      onInput={(v) => { setTyped(v); if (v !== null && Number.isFinite(v) && v >= least) onType(Math.min(most, Math.round(v))); }} />
  </div>;
}

export function Panel({ source, edit, can, clear, turn, change, notes }: { source: Dims; edit: Edit; can: readonly Format[]; /** Something shines through it. */ clear: boolean; turn: number; notes: readonly { key: string; words: string }[]; change: (next: Edit, tag?: string) => void }) {
  const view = viewOf(source, edit.turn), { crop, size } = edit, out = outSize(crop, size);
  const held = edit.shape === "4:3" || edit.shape === "16:9", tall = held ? edit.tall : view.h > view.w;
  const shapes: { value: Shape; label: string }[] = [
    { value: "free", label: "Free" }, { value: "square", label: "Square" }, { value: "4:3", label: tall ? "3:4" : "4:3" }, { value: "16:9", label: tall ? "9:16" : "16:9" }, { value: "original", label: "Original" },
  ];
  const typed = (set: Partial<Rect>, tag: string) => change({ ...edit, crop: typeCrop(crop, set, view, ratioOf(edit, view)) }, tag);
  const isLong = (px: number) => size.by === "long" && size.px === px;
  const presets: { key: string; label: string; size: Size; on: boolean }[] = [
    { key: "original", label: "Original size", size: { by: "original" }, on: size.by === "original" },
    // One that would not make it smaller is not offered.
    ...[{ key: "web", label: `For the web, ${WEB} px`, px: WEB }, { key: "small", label: `Small, ${SMALL} px`, px: SMALL }]
      .filter(({ px }) => Math.max(crop.w, crop.h) > px || isLong(px)).map(({ key, label, px }) => ({ key, label, size: { by: "long", px } as Size, on: isLong(px) })),
    ...(size.by === "width" || size.by === "height" ? [{ key: "own", label: "Your own size", size, on: true }] : []),
  ];
  const over = "More than this would only blur it.";
  return <div class="pe-panel">
    <section class="pe-group" aria-labelledby="pe-shape">
      <div class="pe-head"><h3 id="pe-shape">Crop to</h3>
        {held && <Button size="sm" kind="ghost" onClick={() => change(setShape(edit, source, edit.shape, !edit.tall))}>{edit.tall ? "Make it wide" : "Make it tall"}</Button>}</div>
      <Segmented kind="choice" label="Shape of the crop" value={edit.shape} items={shapes} onChange={(shape) => change(setShape(edit, source, shape, held ? edit.tall : undefined))} />
      <Disclosure title="Type the numbers">
        <div class="pe-pair">
          <Num label="From the left" value={crop.x} least={0} most={view.w - crop.w} turn={turn} onType={(x) => typed({ x }, "type:x")} />
          <Num label="From the top" value={crop.y} least={0} most={view.h - crop.h} turn={turn} onType={(y) => typed({ y }, "type:y")} />
          <Num label="Crop width" value={crop.w} least={Math.min(LEAST, view.w)} most={view.w} turn={turn} onType={(w) => typed({ w }, "type:w")} />
          <Num label="Crop height" value={crop.h} least={Math.min(LEAST, view.h)} most={view.h} turn={turn} onType={(h) => typed({ h }, "type:h")} />
        </div>
      </Disclosure>
    </section>
    <section class="pe-group" aria-labelledby="pe-size">
      <div class="pe-head"><h3 id="pe-size">Size</h3></div>
      <div role="radiogroup" aria-labelledby="pe-size" class="pe-sizes">
        {presets.map((p) => <Radio key={p.key} name="pe-size" checked={p.on} onChange={() => change({ ...edit, size: p.size })}
          label={<span class="pe-choice"><span>{p.label}</span><span class="pe-dims">{dimsWords(outSize(crop, p.size))}</span></span>} />)}
      </div>
      <div class="pe-pair">
        <Num label="Width" value={out.w} least={1} most={crop.w} turn={turn} over={over} onType={(px) => change({ ...edit, size: { by: "width", px } }, "size:w")} />
        <Num label="Height" value={out.h} least={1} most={crop.h} turn={turn} over={over} onType={(px) => change({ ...edit, size: { by: "height", px } }, "size:h")} />
      </div>
    </section>
    <section class="pe-group" aria-labelledby="pe-format">
      <div class="pe-head"><h3 id="pe-format">Save as</h3></div>
      {can.length > 1 && <Segmented<Format> kind="choice" label="Kind of picture" value={edit.format} items={can.map((value) => ({ value, label: FORMAT_WORDS[value] }))} onChange={(format) => change({ ...edit, format })} />}
      {edit.format === "png" ? <p class="pe-quiet">PNG keeps every pixel as it is. {can.includes("jpeg") && !clear ? "A photo is much smaller as JPEG." : ""}</p>
        : <Segmented<Quality> kind="choice" label="Quality" value={edit.quality} items={[{ value: "small", label: "Smaller file" }, { value: "balanced", label: "Balanced" }, { value: "best", label: "Best" }]} onChange={(quality) => change({ ...edit, quality })} />}
    </section>
    {notes.length > 0 && <ul class="pe-notes">{notes.map((n) => <li key={n.key}><Icon name="info" size={13} />{n.words}</li>)}</ul>}
  </div>;
}
