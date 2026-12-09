// Ambient rim (Labs, `labs.rim`; docs/design/mini-vision/command.html#ambient): the light on the edge of a busy pane. The rules are
// state/rim.ts, the live state state/rimStore.ts.
//
// Where it is drawn. App frames sit in the frame layer above the panes (z 1) and native pages are drawn by the desktop above the whole
// shell, so a pane's body is never the shell's to paint. The light is a ring on the pane box under the frame layer: only the part in
// the shell's own chrome shows, along the pane header's top edge and corners, and nothing ever lands on a page, native or not. A view
// alone on the stage has no header (the top bar names it), so its light runs along the bottom edge of the top bar instead.
import { Icon } from "@mini/kit";
import { RIM_ICON, RIM_WORD, type RimKind } from "../state/rim";
import { rimPanes, rimStrength } from "../state/rimStore";
import "./rim.css";

/** The words a pane's accessible name adds while it is lit (", Working"), or "". */
export function rimLabel(id: string): string {
  const k = rimPanes.value.get(id);
  return k ? `, ${RIM_WORD[k]}` : "";
}

function Glyph({ kind }: { kind: RimKind }) {
  return <span class="rim-glyph" title={RIM_WORD[kind]} aria-hidden="true"><Icon name={RIM_ICON[kind]} size={10} /></span>;
}

/** The ring inside a pane. `here`: the focused pane of several, whose light is dimmed (you are already looking at it). */
export function PaneRim({ id, here }: { id: string; here?: boolean }) {
  const kind = rimPanes.value.get(id);
  const strength = rimStrength.value;
  if (!kind || !strength) return null;
  return (
    <div class="pane-rim" data-rim={kind} data-strength={strength} data-here={here ? "" : undefined} aria-hidden="true">
      <Glyph kind={kind} />
    </div>
  );
}

/** The top bar's edge for the one view on the stage (it has no header of its own), with the glyph beside its name. */
export function BandRim({ id }: { id: string }) {
  const kind = rimPanes.value.get(id);
  const strength = rimStrength.value;
  if (!kind || !strength) return null;
  return (
    <>
      <span class="band-rim-glyph" data-rim={kind}><Glyph kind={kind} /><span class="sr-only">{RIM_WORD[kind]}</span></span>
      <div class="band-rim" data-rim={kind} data-strength={strength} aria-hidden="true" />
    </>
  );
}
