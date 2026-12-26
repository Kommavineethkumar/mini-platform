// What can be done with the part that is selected, in a small bar by it: how many things a copy has of its own and a way back to
// the original, and for an original how many copies follow it. The rest is behind More. It steps aside while the board moves.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Button, IconButton, MenuItem, Popover } from "@mini/kit";
import { useBoardMoving } from "./ColourBar";
import type { Rect } from "./model";
import { PartGlyph } from "./PartPicture";
import type { Part } from "./parts";
import { dockRoom, inSight, screenBounds } from "./recolour";
import type { Viewport } from "./tools";
import type { PartHere } from "./useParts";

export interface PartActs { part: Part | undefined; edit(): void; reset(): void; detach(): void; adopt(): void; place(): void }
const HIGH = 36, GAP = 10, MARGIN = 8;

export function PartBar({ here, changes, name, copies, known, canEdit, acts, box, vp, stage, openPanel }: {
  here: PartHere; changes: number; name: string; copies: number; /** The library has been read. */ known: boolean; canEdit: boolean; acts: PartActs | null;
  box: Rect | undefined; vp: Viewport; stage: { readonly current: HTMLDivElement | null }; openPanel(): void;
}): ComponentChildren {
  const moving = useBoardMoving(stage, vp);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // As wide as its words are, so it is measured: it never runs out of sight at the side.
  const [wide, setWide] = useState(330), measure = (e: HTMLDivElement | null) => { if (e?.offsetWidth) setWide(e.offsetWidth); };
  const el = stage.current, sel = box && screenBounds([box], vp);
  if (!acts || !sel || !el || moving || !inSight(sel, { w: el.clientWidth, h: el.clientHeight })) return null;
  const gone = known && !here.part, foot = el.clientHeight - dockRoom(el) - HIGH - MARGIN;
  // Under the selection, as the colours go over it; where the colours had to come under it too, one row further.
  const top = Math.max(MARGIN, Math.min(sel.y + sel.h + GAP + (sel.y - 30 < 44 ? 46 : 0), foot));
  const left = Math.max(MARGIN, Math.min(sel.x + sel.w / 2 - wide / 2, el.clientWidth - wide - MARGIN));
  const said = gone ? "Not in Parts any more" : here.copy ? (changes ? `${changes} ${changes === 1 ? "change" : "changes"}` : "Same as the original") : copies ? `${copies} ${copies === 1 ? "copy" : "copies"} here` : "Original";
  return (
    <div ref={measure} class="part-bar" role="group" aria-label={here.copy ? `Copy of ${here.part?.title ?? name}` : `Original of ${here.part?.title ?? name}`} style={{ left, top, maxWidth: el.clientWidth - 2 * MARGIN }} onMouseDown={(e) => { if (e.target instanceof HTMLElement && !e.target.closest("[role=menu]")) e.preventDefault(); }}>
      <span class="part-bar-mark" title={here.copy ? "A linked copy" : "The original: every copy follows it"}><PartGlyph copy={here.copy} /></span>
      <span class="part-bar-words"><b>{here.part?.title ?? name}</b><span class="part-bar-said">{said}</span></span>
      {here.copy && changes > 0 && canEdit && <Button size="sm" kind="ghost" onClick={() => acts.reset()}>Reset</Button>}
      {here.copy && !gone && <Button size="sm" kind="ghost" onClick={acts.edit}>Edit original</Button>}
      {here.copy && gone && canEdit && <Button size="sm" kind="ghost" onClick={acts.detach}>Detach</Button>}
      {!here.copy && !gone && canEdit && <Button size="sm" kind="ghost" onClick={acts.place}>Place a copy</Button>}
      {!gone && <IconButton icon="more" label="More for this part" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 230, y: r.bottom + 4 }); }} />}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={230} label="Part" onClose={() => setMenu(null)}>
          <MenuItem icon="grid" onClick={() => { setMenu(null); openPanel(); }}>Show in Parts</MenuItem>
          {here.copy && canEdit && here.part && <MenuItem icon="puzzle" onClick={() => { setMenu(null); acts.adopt(); }}>Make this the original</MenuItem>}
          {canEdit && here.copy && <MenuItem icon="split" onClick={() => { setMenu(null); acts.detach(); }}>Detach copy</MenuItem>}
        </Popover>
      )}
    </div>
  );
}
