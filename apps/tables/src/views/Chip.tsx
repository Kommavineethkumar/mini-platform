// A value of a column in its colour (hues.ts). The words always stand in it, so the colour is never the only sign of it.
import type { ComponentChildren } from "preact";
import "./Chip.css";

export function Chip({ hue, children }: { hue: number | null; children: ComponentChildren }) {
  return <span class="v-chip" data-cut-tip="" style={hue === null ? undefined : { "--chip-h": `var(--peer-${hue})` }}><i aria-hidden="true" />{children}</span>;
}
