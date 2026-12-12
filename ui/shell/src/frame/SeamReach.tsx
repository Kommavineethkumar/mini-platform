// Living seams, the drag glow (docs/design/mini-vision/shell.html#living-seams: "drag glow needs a pointer"), only with the
// lab on. While a pane's frame has a drag under way, each seam a drop from it could cross shows a soft lit hairline: the
// dividers beside that pane and, where it borders the dock, the dock's top edge (state/seamDivider.ts `seamReach`). It is a
// picture only: it takes no press, says nothing to a screen reader (the drop itself is announced by the seam it crosses),
// names no content, and goes out when the drag ends or drops. Under reduced motion it appears without fading in. A divider
// that only a drop into a pane further away would cross (round sixty-six, `far`) glows more quietly.
import "./seam.css";

export function SeamReach({ edge, far, style }: { edge?: "dock"; far?: boolean; style: Record<string, string | number> }) {
  return <div class="seam-reach" data-edge={edge} data-far={far ? "" : undefined} style={style} aria-hidden="true" />;
}
