// Ambient rim (Labs, `labs.rim`; docs/design/mini-vision/command.html#ambient): the light on the edge of a busy pane. The rules are
// state/rim.ts, the live state state/rimStore.ts.
//
// Where it is drawn. App frames sit in the frame layer above the panes (z 1) and native pages are drawn by the desktop above the whole
// shell, so a pane's body is never the shell's to paint. The light is a flat line on the bottom edge of the pane's own header, whole at
// any width. (It was a ring round the pane; only the part over the header showed, a glowing half frame that a split doubled.) A view
// alone on the stage has no header (the top bar names it), so its line runs along the bottom edge of the top bar instead.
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

/**
 * The line under a pane's header: no height of its own, placed after the head, whatever its height. `here`: the focused pane of several,
 * whose line is dimmed (you are already looking at it). `mark`: the head has no place for the mark (a frame's own head), so the line
 * carries it.
 */
export function PaneRim({ id, here, mark }: { id: string; here?: boolean; mark?: boolean }) {
  const kind = rimPanes.value.get(id);
  const strength = rimStrength.value;
  if (!kind || !strength) return null;
  return (
    <div class="pane-rim" data-rim={kind} data-strength={strength} data-here={here ? "" : undefined} aria-hidden="true">
      {mark && <Glyph kind={kind} />}
    </div>
  );
}

/** The mark in a pane's own header, after its words, where it covers none of them. The pane's accessible name says the word. */
export function PaneRimMark({ id }: { id: string }) {
  const kind = rimPanes.value.get(id);
  if (!kind || !rimStrength.value) return null;
  return <span class="rim-mark" data-rim={kind} aria-hidden="true"><Glyph kind={kind} /></span>;
}

/** The top bar's edge for the one view on the stage (it has no header of its own), with the glyph beside its name. */
export function BandRim({ id }: { id: string }) {
  const kind = rimPanes.value.get(id);
  const strength = rimStrength.value;
  if (!kind || !strength) return null;
  return (
    <>
      <span class="rim-mark" data-rim={kind}><Glyph kind={kind} /><span class="sr-only">{RIM_WORD[kind]}</span></span>
      <div class="band-rim" data-rim={kind} data-strength={strength} aria-hidden="true" />
    </>
  );
}
