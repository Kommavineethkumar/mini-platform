import type { ComponentChildren } from "preact";
import "./leadTile.css";

/** Wraps the kit Tile that leads a row which opens a feature; under a look that sets `tile-accent` it draws as the accent tile, otherwise as it always did. */
export function LeadTile({ children }: { children?: ComponentChildren }) {
  return <span class="lead-tile">{children}</span>;
}
