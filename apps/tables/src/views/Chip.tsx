// TEMP until the shared one is on main.
import type { ComponentChildren } from "preact";
export const Chip = ({ hue, children }: { hue: number | null; children: ComponentChildren }) => <span class="v-chip" style={{ display: "inline-flex", padding: "0 6px", borderRadius: 6, fontSize: "var(--fs-sm)", background: hue === null ? "var(--fill2)" : `color-mix(in srgb, var(--peer-${hue}) 16%, transparent)`, color: "var(--ink)" }}>{children}</span>;
