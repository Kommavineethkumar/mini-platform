// A page's links as anchors over its text layer. An anchor has no `href`, so the webview never follows a link by itself:
// a click or Enter hands its target to `onLink`. Only geometry is inline (it is data); every visual rule is the stylesheet's.
import type { JSX } from "preact";
import type { LinkTarget, PageLink, Rect } from "./links";

/** A link's box in percent of the layer, which covers the page box. */
export interface LinkBox { left: number; top: number; width: number; height: number }

export interface LinkLayerProps {
  links: PageLink[];
  toBox(rect: Rect): LinkBox;
  onLink(t: LinkTarget): void;
}

const LAYER_STYLE = { position: "absolute", left: "0", top: "0", width: "100%", height: "100%" };

const boxStyle = (b: LinkBox) =>
  ({ position: "absolute", left: `${b.left}%`, top: `${b.top}%`, width: `${b.width}%`, height: `${b.height}%` });

export function LinkLayer({ links, toBox, onLink }: LinkLayerProps): JSX.Element {
  return (
    <div class="linkLayer" style={LAYER_STYLE}>
      {links.map((l, i) => (
        <a key={i} role="link" tabIndex={0} title={l.title} aria-label={l.title} style={boxStyle(toBox(l.rect))}
          onClick={(e) => { e.preventDefault(); onLink(l.target); }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            // Enter is the link's alone: it must not also reach the Reader's window-level shortcuts.
            e.preventDefault();
            e.stopPropagation();
            onLink(l.target);
          }} />
      ))}
    </div>
  );
}
